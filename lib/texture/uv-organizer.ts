import type { ParsedMesh } from "@/lib/rage/types";

export type UvPoint = [number, number];
export type OrganizedPoint = [number, number]; // x/y in canvas-normalized coordinates (origin top-left)

export type UvTriangle = {
  id: number;
  meshId: string;
  meshName: string;
  drawableName: string;
  materialName: string;
  uv: [UvPoint, UvPoint, UvPoint];
  positions?: [[number, number, number], [number, number, number], [number, number, number]];
};

export type UvIsland = {
  id: string;
  triangles: UvTriangle[];
  bounds: { minU: number; minV: number; maxU: number; maxV: number; width: number; height: number };
  packed: { x: number; y: number; width: number; height: number; rotated: boolean };
  label: string;
  meshNames: string[];
  centroid3d?: [number, number, number];
};

export type UvOrganizerLayout = {
  islands: UvIsland[];
  padding: number;
  utilization: number;
  triangleCount: number;
};

const EPS = 1e-5;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const q = (value: number) => Math.round(value * 100000);
const pointKey = (p: UvPoint) => `${q(p[0])},${q(p[1])}`;

function validUv(p: UvPoint) {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] >= -0.02 && p[0] <= 1.02 && p[1] >= -0.02 && p[1] <= 1.02;
}

function triArea(a: UvPoint, b: UvPoint, c: UvPoint) {
  return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 0.5;
}

export function extractUvTriangles(meshes: ParsedMesh[]): UvTriangle[] {
  const out: UvTriangle[] = [];
  let id = 0;
  for (const mesh of meshes) {
    const uv = mesh.uvs;
    const indices = mesh.indices;
    const pos = mesh.positions;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i], ib = indices[i + 1], ic = indices[i + 2];
      const a = ia * 2, b = ib * 2, c = ic * 2;
      if (c + 1 >= uv.length) continue;
      const points: [UvPoint, UvPoint, UvPoint] = [
        [clamp01(uv[a]), clamp01(uv[a + 1])],
        [clamp01(uv[b]), clamp01(uv[b + 1])],
        [clamp01(uv[c]), clamp01(uv[c + 1])],
      ];
      if (!points.every(validUv) || triArea(points[0], points[1], points[2]) < 1e-9) continue;
      let positions: UvTriangle["positions"];
      if (pos && ic * 3 + 2 < pos.length) {
        positions = [
          [pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]],
          [pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]],
          [pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]],
        ];
      }
      out.push({ id: id++, meshId: mesh.id, meshName: mesh.name, drawableName: mesh.drawableName, materialName: mesh.materialName, uv: points, positions });
    }
  }
  return out;
}

class UnionFind {
  parent: number[];
  rank: number[];
  constructor(size: number) { this.parent = Array.from({ length: size }, (_, i) => i); this.rank = new Array(size).fill(0); }
  find(x: number): number { const p = this.parent[x]; if (p !== x) this.parent[x] = this.find(p); return this.parent[x]; }
  union(a: number, b: number) { let ra = this.find(a), rb = this.find(b); if (ra === rb) return; if (this.rank[ra] < this.rank[rb]) [ra, rb] = [rb, ra]; this.parent[rb] = ra; if (this.rank[ra] === this.rank[rb]) this.rank[ra] += 1; }
}

function computeBounds(triangles: UvTriangle[]) {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const tri of triangles) for (const [u, v] of tri.uv) { minU = Math.min(minU, u); minV = Math.min(minV, v); maxU = Math.max(maxU, u); maxV = Math.max(maxV, v); }
  const width = Math.max(EPS, maxU - minU), height = Math.max(EPS, maxV - minV);
  return { minU, minV, maxU, maxV, width, height };
}

function centroid3d(triangles: UvTriangle[]): [number, number, number] | undefined {
  let x = 0, y = 0, z = 0, count = 0;
  for (const tri of triangles) for (const p of tri.positions || []) { x += p[0]; y += p[1]; z += p[2]; count += 1; }
  return count ? [x / count, y / count, z / count] : undefined;
}

function explicitLabel(text: string) {
  const s = text.toLowerCase();
  const checks: Array<[RegExp, string]> = [
    [/(bonnet|hood|capo|capô)/, "Capô"],
    [/(roof|teto)/, "Teto"],
    [/(boot|trunk|porta.?mala)/, "Porta-malas"],
    [/(bumper.*front|front.*bumper|parachoque.*f)/, "Parachoque dianteiro"],
    [/(bumper.*rear|rear.*bumper|parachoque.*r)/, "Parachoque traseiro"],
    [/(door.*(lf|left|front_l|_l$)|porta.*esq)/, "Porta esquerda"],
    [/(door.*(rf|right|front_r|_r$)|porta.*dir)/, "Porta direita"],
    [/(fender|wing)/, "Paralama"],
    [/(skirt|saia)/, "Saia lateral"],
    [/(mirror|retrovisor)/, "Retrovisor"],
    [/(spoiler|aerofolio|aerofólio)/, "Aerofólio"],
    [/(body|chassis|shell|carroceria)/, "Carroceria"],
  ];
  for (const [pattern, label] of checks) if (pattern.test(s)) return label;
  return "";
}

function chooseLabel(triangles: UvTriangle[], index: number, globalBounds3d?: { min: [number, number, number]; max: [number, number, number] }) {
  const names = Array.from(new Set(triangles.flatMap((t) => [t.meshName, t.drawableName, t.materialName]).filter(Boolean)));
  for (const name of names) { const label = explicitLabel(name); if (label) return label; }
  const c = centroid3d(triangles);
  if (c && globalBounds3d) {
    const span = globalBounds3d.max.map((v, i) => Math.max(EPS, v - globalBounds3d.min[i])) as [number, number, number];
    const nx = (c[0] - globalBounds3d.min[0]) / span[0];
    const ny = (c[1] - globalBounds3d.min[1]) / span[1];
    const nz = (c[2] - globalBounds3d.min[2]) / span[2];
    if (nz > 0.78 && nx > 0.15 && nx < 0.85) return "Teto / superior";
    if (ny < 0.12) return "Extremidade A";
    if (ny > 0.88) return "Extremidade B";
    if (nx < 0.12) return "Lateral esquerda";
    if (nx > 0.88) return "Lateral direita";
  }
  return `Parte ${index + 1}`;
}

function global3dBounds(triangles: UvTriangle[]) {
  let min: [number, number, number] = [Infinity, Infinity, Infinity];
  let max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let found = false;
  for (const tri of triangles) for (const p of tri.positions || []) { found = true; for (let i = 0; i < 3; i += 1) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); } }
  return found ? { min, max } : undefined;
}

function splitIslands(triangles: UvTriangle[]) {
  const uf = new UnionFind(triangles.length);
  // UV islands are connected through shared EDGES, not merely a shared point.
  // Including meshId prevents unrelated meshes that happen to use (0,0)/(1,1)
  // from collapsing into one giant island.
  const edgeMap = new Map<string, number[]>();
  triangles.forEach((tri, index) => {
    const pairs: Array<[UvPoint, UvPoint]> = [[tri.uv[0], tri.uv[1]], [tri.uv[1], tri.uv[2]], [tri.uv[2], tri.uv[0]]];
    for (const [a, b] of pairs) {
      const ka = pointKey(a), kb = pointKey(b);
      const edge = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const key = `${tri.meshId}:${edge}`;
      const list = edgeMap.get(key) || [];
      list.push(index);
      edgeMap.set(key, list);
    }
  });
  for (const ids of edgeMap.values()) for (let i = 1; i < ids.length; i += 1) uf.union(ids[0], ids[i]);
  const groups = new Map<number, UvTriangle[]>();
  triangles.forEach((tri, index) => { const root = uf.find(index); const list = groups.get(root) || []; list.push(tri); groups.set(root, list); });
  return Array.from(groups.values()).filter((group) => group.length > 0);
}

type BoxInput = { index: number; width: number; height: number };
type PackedBox = { index: number; x: number; y: number; width: number; height: number; rotated: boolean };

function tryShelfPack(inputs: BoxInput[], scale: number, padding: number): PackedBox[] | null {
  let x = padding, y = padding, rowHeight = 0;
  const out: PackedBox[] = [];
  for (const input of inputs) {
    const candidates = [
      { width: input.width * scale, height: input.height * scale, rotated: false },
      { width: input.height * scale, height: input.width * scale, rotated: true },
    ].sort((a, b) => a.height - b.height);
    let chosen = candidates.find((c) => x + c.width + padding <= 1 && y + c.height + padding <= 1);
    if (!chosen) {
      x = padding; y += rowHeight + padding; rowHeight = 0;
      chosen = candidates.find((c) => x + c.width + padding <= 1 && y + c.height + padding <= 1);
    }
    if (!chosen) return null;
    out.push({ index: input.index, x, y, width: chosen.width, height: chosen.height, rotated: chosen.rotated });
    x += chosen.width + padding; rowHeight = Math.max(rowHeight, chosen.height);
  }
  return out;
}

function packBounds(bounds: ReturnType<typeof computeBounds>[], padding = 0.016) {
  const boxes = bounds.map((b, index) => ({ index, width: Math.max(0.01, b.width), height: Math.max(0.01, b.height) }))
    .sort((a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height));
  let low = 0.08, high = 4.0, best: PackedBox[] | null = null;
  for (let i = 0; i < 34; i += 1) {
    const mid = (low + high) / 2;
    const packed = tryShelfPack(boxes, mid, padding);
    if (packed) { best = packed; low = mid; } else high = mid;
  }
  if (!best) best = tryShelfPack(boxes, 0.08, padding) || [];
  const byIndex = new Map(best.map((box) => [box.index, box]));
  return bounds.map((_, index) => byIndex.get(index) || { index, x: padding, y: padding, width: 0.1, height: 0.1, rotated: false });
}

export function buildUvOrganizerLayout(meshes: ParsedMesh[], padding = 0.016): UvOrganizerLayout {
  const triangles = extractUvTriangles(meshes);
  if (!triangles.length) return { islands: [], padding, utilization: 0, triangleCount: 0 };
  const groups = splitIslands(triangles);
  const bounds = groups.map(computeBounds);
  const packed = packBounds(bounds, padding);
  const g3d = global3dBounds(triangles);
  const islands: UvIsland[] = groups.map((group, index) => ({
    id: `island-${index + 1}`,
    triangles: group,
    bounds: bounds[index],
    packed: { x: packed[index].x, y: packed[index].y, width: packed[index].width, height: packed[index].height, rotated: packed[index].rotated },
    label: chooseLabel(group, index, g3d),
    meshNames: Array.from(new Set(group.flatMap((t) => [t.meshName, t.drawableName]).filter(Boolean))),
    centroid3d: centroid3d(group),
  }));
  const utilization = islands.reduce((sum, island) => sum + island.packed.width * island.packed.height, 0);
  return { islands, padding, utilization, triangleCount: triangles.length };
}

export function originalUvToPacked(island: UvIsland, point: UvPoint): OrganizedPoint {
  const { bounds, packed } = island;
  const lu = (point[0] - bounds.minU) / Math.max(EPS, bounds.width);
  const lvTop = 1 - ((point[1] - bounds.minV) / Math.max(EPS, bounds.height));
  if (!packed.rotated) return [packed.x + lu * packed.width, packed.y + lvTop * packed.height];
  // 90° clockwise in canvas coordinates.
  return [packed.x + (1 - lvTop) * packed.width, packed.y + lu * packed.height];
}

export function layoutStats(layout: UvOrganizerLayout) {
  return {
    islandCount: layout.islands.length,
    triangleCount: layout.triangleCount,
    utilizationPercent: Math.round(layout.utilization * 100),
  };
}
