import type { ParsedMesh } from "./types";

function finiteVertex(positions: Float32Array, index: number) {
  const offset = index * 3;
  return offset >= 0 && offset + 2 < positions.length &&
    Number.isFinite(positions[offset]) && Number.isFinite(positions[offset + 1]) && Number.isFinite(positions[offset + 2]);
}

function edgeLength(positions: Float32Array, a: number, b: number) {
  const ao = a * 3, bo = b * 3;
  return Math.hypot(
    positions[ao] - positions[bo],
    positions[ao + 1] - positions[bo + 1],
    positions[ao + 2] - positions[bo + 2],
  );
}

/**
 * Browser preview only. RAGE mod files occasionally contain stale/unreferenced
 * vertices or a handful of pathological triangles. Three.js includes every
 * position attribute value in its bounds, so a single stale vertex can zoom the
 * camera kilometres away even when that vertex is never drawn.
 *
 * This function validates triangles, rejects only extreme edge outliers, then
 * compacts the vertex buffers to the vertices actually referenced by surviving
 * triangles. Source offsets remain untouched on the original parser objects;
 * callers must use the returned mesh only for preview/UV display, never export.
 */
export function sanitizeParsedMeshForPreview(mesh: ParsedMesh, edgeFactor = 16): ParsedMesh {
  const triEdges: number[] = [];
  const validTriangles: Array<[number, number, number, number]> = [];
  const triCount = Math.floor(mesh.indices.length / 3);

  for (let i = 0; i < triCount; i += 1) {
    const o = i * 3;
    const a = mesh.indices[o], b = mesh.indices[o + 1], c = mesh.indices[o + 2];
    if (!finiteVertex(mesh.positions, a) || !finiteVertex(mesh.positions, b) || !finiteVertex(mesh.positions, c)) continue;
    const ab = edgeLength(mesh.positions, a, b);
    const bc = edgeLength(mesh.positions, b, c);
    const ca = edgeLength(mesh.positions, c, a);
    if (![ab, bc, ca].every(Number.isFinite)) continue;
    const max = Math.max(ab, bc, ca);
    if (max <= 1e-9) continue;
    validTriangles.push([a, b, c, max]);
    triEdges.push(max);
  }

  if (!validTriangles.length) return mesh;
  const sorted = [...triEdges].sort((a, b) => a - b);
  const q95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || sorted.at(-1)!;
  const median = sorted[Math.floor(sorted.length / 2)] || q95;
  const threshold = Math.max(q95 * edgeFactor, median * edgeFactor * 2, 1e-6);
  const clean = validTriangles.filter((triangle) => triangle[3] <= threshold);
  const triangles = clean.length >= Math.max(1, Math.floor(validTriangles.length * 0.5)) ? clean : validTriangles;

  const referenced = new Set<number>();
  for (const [a, b, c] of triangles) { referenced.add(a); referenced.add(b); referenced.add(c); }
  const oldToNew = new Map<number, number>();
  const positions = new Float32Array(referenced.size * 3);
  const hasNormals = Boolean(mesh.normals && mesh.normals.length >= mesh.positions.length);
  const normals = hasNormals ? new Float32Array(referenced.size * 3) : undefined;
  const hasUvs = mesh.uvs.length >= (mesh.positions.length / 3) * 2;
  const uvs = new Float32Array(referenced.size * 2);

  let cursor = 0;
  for (const oldIndex of referenced) {
    oldToNew.set(oldIndex, cursor);
    const po = oldIndex * 3, pn = cursor * 3;
    positions[pn] = mesh.positions[po]; positions[pn + 1] = mesh.positions[po + 1]; positions[pn + 2] = mesh.positions[po + 2];
    if (normals && mesh.normals) {
      normals[pn] = mesh.normals[po]; normals[pn + 1] = mesh.normals[po + 1]; normals[pn + 2] = mesh.normals[po + 2];
    }
    const uo = oldIndex * 2, un = cursor * 2;
    if (hasUvs && uo + 1 < mesh.uvs.length) {
      uvs[un] = Number.isFinite(mesh.uvs[uo]) ? mesh.uvs[uo] : 0;
      uvs[un + 1] = Number.isFinite(mesh.uvs[uo + 1]) ? mesh.uvs[uo + 1] : 0;
    }
    cursor += 1;
  }

  const indices = new Uint32Array(triangles.length * 3);
  triangles.forEach(([a, b, c], index) => {
    const o = index * 3;
    indices[o] = oldToNew.get(a)!; indices[o + 1] = oldToNew.get(b)!; indices[o + 2] = oldToNew.get(c)!;
  });

  return { ...mesh, positions, normals, uvs, indices };
}

function medianOf(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a,b)=>a-b);
  const mid = Math.floor(sorted.length/2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
}

/**
 * Clothing preview sanitizer. Some modded YDDs contain a tiny set of validly
 * indexed but spatially corrupted vertices, which produces huge ribbon/spike
 * triangles and ruins camera framing. This second pass builds robust per-axis
 * bounds from median/MAD + central quantiles, discards only triangles whose
 * vertices are extreme spatial outliers, then compacts again. Source data is
 * never changed and must not be used for export.
 */
export function sanitizeClothingMeshForPreview(mesh: ParsedMesh): ParsedMesh {
  const base = sanitizeParsedMeshForPreview(mesh, 7);
  const vertexCount = Math.floor(base.positions.length / 3);
  if (vertexCount < 12 || base.indices.length < 3) return base;

  const axes: number[][] = [[],[],[]];
  for (let i=0;i<vertexCount;i+=1) {
    for (let axis=0;axis<3;axis+=1) {
      const value=base.positions[i*3+axis];
      if (Number.isFinite(value)) axes[axis].push(value);
    }
  }
  const centers = axes.map(medianOf);
  const limits = axes.map((values,axis)=>{
    const sorted=[...values].sort((a,b)=>a-b);
    const q=(p:number)=>sorted[Math.min(sorted.length-1,Math.max(0,Math.floor((sorted.length-1)*p)))]||0;
    const central=Math.max(1e-5,q(.95)-q(.05));
    const deviations=values.map(v=>Math.abs(v-centers[axis]));
    const mad=Math.max(1e-6,medianOf(deviations));
    return Math.max(central*1.85,mad*12,1e-4);
  });
  const inside = (index:number) => {
    const o=index*3;
    return [0,1,2].every(axis=>Math.abs(base.positions[o+axis]-centers[axis])<=limits[axis]);
  };
  const kept:number[]=[];
  for (let i=0;i+2<base.indices.length;i+=3) {
    const a=base.indices[i],b=base.indices[i+1],c=base.indices[i+2];
    if (inside(a)&&inside(b)&&inside(c)) kept.push(a,b,c);
  }
  if (kept.length < Math.max(3, base.indices.length*0.45)) return base;
  return sanitizeParsedMeshForPreview({ ...base, indices:new Uint32Array(kept) }, 7);
}
