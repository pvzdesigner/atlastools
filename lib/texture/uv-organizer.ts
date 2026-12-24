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
  organized?: [OrganizedPoint, OrganizedPoint, OrganizedPoint];
  vertexIndices: [number, number, number];
};

export type UvIsland = {
  id: string;
  triangles: UvTriangle[];
  bounds: { minU: number; minV: number; maxU: number; maxV: number; width: number; height: number };
  packed: { x: number; y: number; width: number; height: number; rotated: boolean };
  label: string;
  meshNames: string[];
  centroid3d?: [number, number, number];
  zone?: "top" | "left" | "right" | "front" | "rear" | "misc";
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
      out.push({ id: id++, meshId: mesh.id, meshName: mesh.name, drawableName: mesh.drawableName, materialName: mesh.materialName, uv: points, positions, vertexIndices: [ia, ib, ic] });
    }
  }
  return out;
}


/** Native UV extraction for destructive/rebuild workflows. Unlike the legacy
 * preview organizer this function NEVER clamps coordinates before analysis. */
function extractNativeUvTriangles(meshes: ParsedMesh[]): UvTriangle[] {
  const out: UvTriangle[] = [];
  let id = 0;
  for (const mesh of meshes) {
    const uv = mesh.uvs, indices = mesh.indices, pos = mesh.positions;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i], ib = indices[i + 1], ic = indices[i + 2];
      const points: [UvPoint, UvPoint, UvPoint] = [ia, ib, ic].map((vertex) => [uv[vertex * 2], uv[vertex * 2 + 1]] as UvPoint) as [UvPoint, UvPoint, UvPoint];
      if (points.some((point) => !Number.isFinite(point[0]) || !Number.isFinite(point[1])) || triArea(points[0], points[1], points[2]) < 1e-9) continue;
      let positions: UvTriangle["positions"];
      if (pos && ic * 3 + 2 < pos.length) positions = [
        [pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]],
        [pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]],
        [pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]],
      ];
      out.push({ id: id++, meshId: mesh.id, meshName: mesh.name, drawableName: mesh.drawableName, materialName: mesh.materialName, uv: points, positions, vertexIndices: [ia, ib, ic] });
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

type LayoutZone = "top" | "left" | "right" | "front" | "rear" | "misc";

function classifyZone(triangles: UvTriangle[], bounds3d?: { min: [number, number, number]; max: [number, number, number] }): LayoutZone {
  const c = centroid3d(triangles);
  if (!c || !bounds3d) return "misc";
  let ax = 0, ay = 0, az = 0, areaSum = 0;
  for (const tri of triangles) {
    if (!tri.positions) continue;
    const [a, b, c3] = tri.positions;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c3[0] - a[0], vy = c3[1] - a[1], vz = c3[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz);
    if (mag < EPS) continue;
    ax += Math.abs(nx) * mag; ay += Math.abs(ny) * mag; az += Math.abs(nz) * mag; areaSum += mag;
  }
  const span = bounds3d.max.map((v, i) => Math.max(EPS, v - bounds3d.min[i])) as [number, number, number];
  const px = (c[0] - bounds3d.min[0]) / span[0];
  const py = (c[1] - bounds3d.min[1]) / span[1];
  const pz = (c[2] - bounds3d.min[2]) / span[2];
  if (areaSum > EPS) {
    if (az >= ax * 0.9 && az >= ay * 0.9) return "top";
    if (ax >= ay && ax >= az * 0.82) return px <= 0.5 ? "left" : "right";
    if (ay >= ax && ay >= az * 0.82) return py <= 0.5 ? "front" : "rear";
  }
  if (pz > 0.72) return "top";
  if (px < 0.42) return "left";
  if (px > 0.58) return "right";
  if (py < 0.35) return "front";
  if (py > 0.65) return "rear";
  return "misc";
}

const ZONE_RECTS: Record<LayoutZone, { x: number; y: number; width: number; height: number }> = {
  left: { x: 0.04, y: 0.03, width: 0.92, height: 0.18 },
  front: { x: 0.01, y: 0.25, width: 0.10, height: 0.22 },
  top: { x: 0.12, y: 0.23, width: 0.76, height: 0.46 },
  rear: { x: 0.89, y: 0.25, width: 0.10, height: 0.22 },
  misc: { x: 0.06, y: 0.70, width: 0.88, height: 0.08 },
  right: { x: 0.04, y: 0.79, width: 0.92, height: 0.18 },
};

function projectPoint(zone: LayoutZone, point: [number, number, number]): [number, number] {
  if (zone === "top") return [point[0], point[1]];
  if (zone === "left") return [point[1], point[2]];
  if (zone === "right") return [-point[1], point[2]];
  if (zone === "front") return [point[0], point[2]];
  if (zone === "rear") return [-point[0], point[2]];
  return [point[0], point[1]];
}

function assignProjectedLayout(groups: UvTriangle[][], zones: LayoutZone[]) {
  const zoneGroups = new Map<LayoutZone, number[]>();
  zones.forEach((zone, index) => { const list = zoneGroups.get(zone) || []; list.push(index); zoneGroups.set(zone, list); });
  const packed: PackedBox[] = new Array(groups.length);
  for (const zone of ["top", "front", "rear", "left", "right", "misc"] as LayoutZone[]) {
    const indices = zoneGroups.get(zone) || [];
    if (!indices.length) continue;
    const rect = ZONE_RECTS[zone];
    const projected = new Map<number, Array<[number, number]>>();
    let minA = Infinity, minB = Infinity, maxA = -Infinity, maxB = -Infinity;
    for (const index of indices) {
      const pts: Array<[number, number]> = [];
      for (const tri of groups[index]) {
        if (!tri.positions) continue;
        for (const p of tri.positions) {
          const xy = projectPoint(zone, p);
          pts.push(xy);
          minA = Math.min(minA, xy[0]); minB = Math.min(minB, xy[1]);
          maxA = Math.max(maxA, xy[0]); maxB = Math.max(maxB, xy[1]);
        }
      }
      projected.set(index, pts);
    }
    const has3d = Number.isFinite(minA) && Number.isFinite(minB) && maxA > minA && maxB > minB;
    if (!has3d) continue;
    const spanA = Math.max(EPS, maxA - minA), spanB = Math.max(EPS, maxB - minB);
    const innerW = rect.width * 0.94, innerH = rect.height * 0.88;
    const scale = Math.min(innerW / spanA, innerH / spanB);
    const usedW = spanA * scale, usedH = spanB * scale;
    const offsetX = rect.x + (rect.width - usedW) * 0.5;
    const offsetY = rect.y + (rect.height - usedH) * 0.5;
    for (const index of indices) {
      for (const tri of groups[index]) {
        if (!tri.positions) continue;
        tri.organized = tri.positions.map((p) => {
          const xy = projectPoint(zone, p);
          const x = offsetX + (xy[0] - minA) * scale;
          const y = offsetY + usedH - (xy[1] - minB) * scale;
          return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))] as OrganizedPoint;
        }) as [OrganizedPoint, OrganizedPoint, OrganizedPoint];
      }
      const pts = groups[index].flatMap((tri) => tri.organized || []);
      if (pts.length) {
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const x = Math.min(...xs), y = Math.min(...ys), x2 = Math.max(...xs), y2 = Math.max(...ys);
        packed[index] = { index, x, y, width: Math.max(0.005, x2 - x), height: Math.max(0.005, y2 - y), rotated: false };
      }
    }
  }
  return packed;
}


export type UvChannelCopyPlan = {
  targetChannel: number;
  sourceChannel: number;
  supportedMeshes: number;
  totalMeshes: number;
  coverage: number;
};

/**
 * ZModeler-style Copy UV planner. GTA paint/livery shaders commonly keep the
 * printable body mapping on UV#1 while the overlay/livery sampler reads UV#2.
 * If the parser proved a target channel > 0 and the meshes expose UV0, copy
 * UV0 into that target channel instead of inventing a new projection.
 */
export function detectUvChannelCopyPlan(meshes: ParsedMesh[]): UvChannelCopyPlan | null {
  if (!meshes.length) return null;
  const targetCounts = new Map<number, number>();
  for (const mesh of meshes) {
    const channel = mesh.uvChannel ?? 0;
    targetCounts.set(channel, (targetCounts.get(channel) || 0) + 1);
  }
  const targetChannel = [...targetCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  if (targetChannel === 0) return null;
  const candidateChannels = Array.from(new Set(meshes.flatMap((mesh) => (mesh.uvSets || []).map((set) => set.channel))))
    .filter((channel) => channel !== targetChannel)
    .sort((a, b) => a - b);
  if (!candidateChannels.length) return null;
  let best: UvChannelCopyPlan | null = null;
  for (const sourceChannel of candidateChannels) {
    const supportedMeshes = meshes.filter((mesh) => (mesh.uvSets || []).some((set) => set.channel === sourceChannel && set.uvs.length === mesh.uvs.length)).length;
    const coverage = supportedMeshes / Math.max(1, meshes.length);
    const plan = { targetChannel, sourceChannel, supportedMeshes, totalMeshes: meshes.length, coverage };
    if (!best || plan.coverage > best.coverage || (plan.coverage === best.coverage && sourceChannel === 0)) best = plan;
  }
  return best && best.coverage >= 0.6 ? best : null;
}

function splitIslandsByOrganized(triangles: UvTriangle[]) {
  const uf = new UnionFind(triangles.length);
  const edgeMap = new Map<string, number[]>();
  triangles.forEach((tri, index) => {
    const points = tri.organized;
    if (!points) return;
    const pairs: Array<[OrganizedPoint, OrganizedPoint]> = [[points[0], points[1]], [points[1], points[2]], [points[2], points[0]]];
    for (const [a, b] of pairs) {
      const ka = `${q(a[0])},${q(a[1])}`;
      const kb = `${q(b[0])},${q(b[1])}`;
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

function organizedBounds(triangles: UvTriangle[]) {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const tri of triangles) for (const point of tri.organized || []) {
    minU = Math.min(minU, point[0]); minV = Math.min(minV, point[1]); maxU = Math.max(maxU, point[0]); maxV = Math.max(maxV, point[1]);
  }
  if (!Number.isFinite(minU)) return { minU: 0, minV: 0, maxU: 1, maxV: 1, width: 1, height: 1 };
  return { minU, minV, maxU, maxV, width: Math.max(EPS, maxU - minU), height: Math.max(EPS, maxV - minV) };
}

/** Build an exact Copy UV layout: current mesh UVs are the destination/livery
 * channel, while organized points are copied from sourceChannel. No reprojection,
 * scaling or shelf packing is introduced. */
export function buildUvChannelCopyLayout(meshes: ParsedMesh[], sourceChannel: number, padding = 0.008): UvOrganizerLayout {
  const triangles: UvTriangle[] = [];
  let id = 0;
  for (const mesh of meshes) {
    const sourceSet = (mesh.uvSets || []).find((set) => set.channel === sourceChannel);
    if (!sourceSet || sourceSet.uvs.length !== mesh.uvs.length) continue;
    const indices = mesh.indices;
    const pos = mesh.positions;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const ia = indices[i], ib = indices[i + 1], ic = indices[i + 2];
      const targetPoints: [UvPoint, UvPoint, UvPoint] = [ia, ib, ic].map((vertex) => [clamp01(mesh.uvs[vertex * 2]), clamp01(mesh.uvs[vertex * 2 + 1])] as UvPoint) as [UvPoint, UvPoint, UvPoint];
      const sourcePoints: [OrganizedPoint, OrganizedPoint, OrganizedPoint] = [ia, ib, ic].map((vertex) => [sourceSet.uvs[vertex * 2], 1 - sourceSet.uvs[vertex * 2 + 1]] as OrganizedPoint) as [OrganizedPoint, OrganizedPoint, OrganizedPoint];
      if (targetPoints.some((point) => !validUv(point))) continue;
      let positions: UvTriangle["positions"];
      if (pos && ic * 3 + 2 < pos.length) positions = [
        [pos[ia * 3], pos[ia * 3 + 1], pos[ia * 3 + 2]],
        [pos[ib * 3], pos[ib * 3 + 1], pos[ib * 3 + 2]],
        [pos[ic * 3], pos[ic * 3 + 1], pos[ic * 3 + 2]],
      ];
      triangles.push({ id: id++, meshId: mesh.id, meshName: mesh.name, drawableName: mesh.drawableName, materialName: mesh.materialName, uv: targetPoints, organized: sourcePoints, positions, vertexIndices: [ia, ib, ic] });
    }
  }
  if (!triangles.length) return { islands: [], padding, utilization: 0, triangleCount: 0 };
  const groups = splitIslandsByOrganized(triangles);
  const g3d = global3dBounds(triangles);
  const islands: UvIsland[] = groups.map((group, index) => {
    const ob = organizedBounds(group);
    return {
      id: `copy-island-${index + 1}`,
      triangles: group,
      // Keep old UV bounds for bake source semantics; packed is only UI metadata.
      bounds: computeBounds(group),
      packed: { x: ob.minU, y: ob.minV, width: ob.width, height: ob.height, rotated: false },
      label: chooseLabel(group, index, g3d),
      meshNames: Array.from(new Set(group.flatMap((t) => [t.meshName, t.drawableName]).filter(Boolean))),
      centroid3d: centroid3d(group),
    };
  });
  const utilization = islands.reduce((sum, island) => sum + island.packed.width * island.packed.height, 0);
  return { islands, padding, utilization, triangleCount: triangles.length };
}

export function buildUvOrganizerLayout(meshes: ParsedMesh[], padding = 0.016): UvOrganizerLayout {
  const triangles = extractUvTriangles(meshes);
  if (!triangles.length) return { islands: [], padding, utilization: 0, triangleCount: 0 };
  const groups = splitIslands(triangles).sort((a, b) => computeBounds(b).width * computeBounds(b).height - computeBounds(a).width * computeBounds(a).height);
  const bounds = groups.map(computeBounds);
  const g3d = global3dBounds(triangles);
  const zones = groups.map((group) => classifyZone(group, g3d));
  const projected = g3d ? assignProjectedLayout(groups, zones) : [];
  const fallback = packBounds(bounds, padding);
  const packed = bounds.map((_, index) => projected[index] || fallback[index]);
  const islands: UvIsland[] = groups.map((group, index) => ({
    id: `island-${index + 1}`,
    triangles: group,
    bounds: bounds[index],
    packed: { x: packed[index].x, y: packed[index].y, width: packed[index].width, height: packed[index].height, rotated: packed[index].rotated },
    label: chooseLabel(group, index, g3d),
    meshNames: Array.from(new Set(group.flatMap((t) => [t.meshName, t.drawableName]).filter(Boolean))),
    centroid3d: centroid3d(group),
    zone: zones[index],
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


export function buildOrganizedUvOverrides(layout: UvOrganizerLayout, meshes: ParsedMesh[]) {
  const meshMap = new Map(meshes.map((mesh) => [mesh.id, mesh]));
  const overrides: Record<string, Float32Array> = {};
  for (const island of layout.islands) {
    for (const tri of island.triangles) {
      const mesh = meshMap.get(tri.meshId);
      if (!mesh || !tri.vertexIndices) continue;
      const next = overrides[mesh.id] || new Float32Array(mesh.uvs);
      for (let i = 0; i < 3; i += 1) {
        const vertexIndex = tri.vertexIndices[i];
        if (vertexIndex * 2 + 1 >= next.length) continue;
        const organized = tri.organized?.[i] || originalUvToPacked(island, tri.uv[i]);
        next[vertexIndex * 2] = organized[0];
        next[vertexIndex * 2 + 1] = 1 - organized[1];
      }
      overrides[mesh.id] = next;
    }
  }
  return overrides;
}

// ---------------------------------------------------------------------------
// RageCore v8.35 · TRUE LIVERY REPACK
// ---------------------------------------------------------------------------
// Unlike the old smart/projected templates, this workflow NEVER derives UVs
// from XYZ positions. It starts from the native livery UV islands and applies
// only rigid 2D island transforms: translate, optional 90° rotation, and ONE
// global uniform scale shared by every island. This keeps island shape and
// texel density intact while making the sheet easier to paint.

export type LiveryRepackZone = "left" | "right" | "top" | "front" | "rear" | "misc";
export type LiveryRepackIslandInfo = {
  id: string;
  label: string;
  zone: LiveryRepackZone;
  meshNames: string[];
  triangleCount: number;
  originalBounds: UvIsland["bounds"];
  packed: UvIsland["packed"];
  ambiguous: boolean;
  confidence: number;
};

export type LiveryRepackPlan = UvOrganizerLayout & {
  resolution: 1024 | 2048 | 4096;
  paddingPxAt2048: number;
  borderPxAt2048: number;
  globalScale: number;
  ambiguousCount: number;
  infos: LiveryRepackIslandInfo[];
};

const TRUE_REPACK_RECTS: Record<LiveryRepackZone, { x: number; y: number; width: number; height: number }> = {
  // Left and right are deliberately next to each other so matching doors and
  // quarter panels are easy to compare/mirror in Photoshop.
  left:  { x: 0.018, y: 0.025, width: 0.468, height: 0.30 },
  right: { x: 0.514, y: 0.025, width: 0.468, height: 0.30 },
  top:   { x: 0.18,  y: 0.35,  width: 0.64,  height: 0.28 },
  front: { x: 0.018, y: 0.66,  width: 0.30,  height: 0.315 },
  rear:  { x: 0.35,  y: 0.66,  width: 0.30,  height: 0.315 },
  misc:  { x: 0.682, y: 0.66,  width: 0.30,  height: 0.315 },
};

function explicitZoneFromText(value: string): { zone: LiveryRepackZone; confidence: number } | null {
  const text = value.toLowerCase();
  if (/(roof|teto|sunroof|bonnet|hood|capo|capô|boot|trunk|porta.?mala)/.test(text)) {
    if (/(roof|teto|sunroof)/.test(text)) return { zone: "top", confidence: 1 };
    if (/(bonnet|hood|capo|capô)/.test(text)) return { zone: "front", confidence: 1 };
    return { zone: "rear", confidence: 1 };
  }
  if (/(front.*bumper|bumper.*front|bumper_f|parachoque.*diante)/.test(text)) return { zone: "front", confidence: 1 };
  if (/(rear.*bumper|bumper.*rear|bumper_r|parachoque.*tras)/.test(text)) return { zone: "rear", confidence: 1 };
  if (/(door_dside|door.*left|left.*door|_l\b|lf\b|lr\b|esq|left|driver)/.test(text)) return { zone: "left", confidence: .96 };
  if (/(door_pside|door.*right|right.*door|_r\b|rf\b|rr\b|dir|right|passenger)/.test(text)) return { zone: "right", confidence: .96 };
  return null;
}

function classifyTrueRepackZone(
  triangles: UvTriangle[],
  bounds3d?: { min: [number, number, number]; max: [number, number, number] },
): { zone: LiveryRepackZone; confidence: number; ambiguous: boolean } {
  const names = Array.from(new Set(triangles.flatMap((tri) => [tri.meshName, tri.drawableName, tri.materialName]).filter(Boolean))).join(" ");
  const explicit = explicitZoneFromText(names);
  if (explicit) return { ...explicit, ambiguous: false };

  const c = centroid3d(triangles);
  if (!c || !bounds3d) return { zone: "misc", confidence: .2, ambiguous: true };
  const span = bounds3d.max.map((v, i) => Math.max(EPS, v - bounds3d.min[i])) as [number, number, number];
  const x = (c[0] - bounds3d.min[0]) / span[0];
  const y = (c[1] - bounds3d.min[1]) / span[1];
  const z = (c[2] - bounds3d.min[2]) / span[2];

  // GTA vehicles are normally authored X=left/right, Y=front/rear, Z=up.
  // Geometry-only classification is intentionally marked ambiguous so the UI
  // can require review instead of pretending an uncertain label is proven.
  if (z > .74 && x > .16 && x < .84) return { zone: "top", confidence: .72, ambiguous: true };
  if (x < .37) return { zone: "left", confidence: .70, ambiguous: true };
  if (x > .63) return { zone: "right", confidence: .70, ambiguous: true };
  if (y < .30) return { zone: "front", confidence: .58, ambiguous: true };
  if (y > .70) return { zone: "rear", confidence: .58, ambiguous: true };
  return { zone: "misc", confidence: .35, ambiguous: true };
}

type TruePackItem = {
  index: number;
  bounds: ReturnType<typeof computeBounds>;
  zone: LiveryRepackZone;
  sortA: number;
  sortB: number;
};

function packTrueZone(
  items: TruePackItem[],
  rect: { x: number; y: number; width: number; height: number },
  scale: number,
  padding: number,
): PackedBox[] | null {
  if (!items.length) return [];
  const ordered = [...items].sort((a, b) => a.sortA - b.sortA || a.sortB - b.sortB || b.bounds.height - a.bounds.height || b.bounds.width - a.bounds.width);
  let x = rect.x + padding;
  let y = rect.y + padding;
  let rowH = 0;
  const maxX = rect.x + rect.width - padding;
  const maxY = rect.y + rect.height - padding;
  const out: PackedBox[] = [];

  for (const item of ordered) {
    // Keep side pieces in the same orientation on both halves of the sheet.
    // Other regions may rotate by 90° only when it materially improves fit.
    const allowRotate = item.zone !== "left" && item.zone !== "right";
    const normal = { width: item.bounds.width * scale, height: item.bounds.height * scale, rotated: false };
    const rotated = { width: item.bounds.height * scale, height: item.bounds.width * scale, rotated: true };
    const candidates = allowRotate
      ? [normal, rotated].sort((a, b) => (a.height - b.height) || (a.width - b.width))
      : [normal];

    let chosen = candidates.find((candidate) => x + candidate.width <= maxX && y + candidate.height <= maxY);
    if (!chosen) {
      x = rect.x + padding;
      y += rowH + padding;
      rowH = 0;
      chosen = candidates.find((candidate) => x + candidate.width <= maxX && y + candidate.height <= maxY);
    }
    if (!chosen) return null;
    out.push({ index: item.index, x, y, width: chosen.width, height: chosen.height, rotated: chosen.rotated });
    x += chosen.width + padding;
    rowH = Math.max(rowH, chosen.height);
  }
  return out;
}

function centroidSort(triangles: UvTriangle[], bounds3d?: { min: [number, number, number]; max: [number, number, number] }) {
  const c = centroid3d(triangles);
  if (!c || !bounds3d) return { a: 0.5, b: 0.5 };
  const span = bounds3d.max.map((v, i) => Math.max(EPS, v - bounds3d.min[i])) as [number, number, number];
  return {
    // Y then Z gives a stable front→rear / low→high order for side pieces.
    a: (c[1] - bounds3d.min[1]) / span[1],
    b: 1 - (c[2] - bounds3d.min[2]) / span[2],
  };
}

/**
 * Build a Photoshop-friendly layout using ONLY native UV island transforms.
 * No XYZ projection, no per-axis stretch, no mesh/normal/index changes.
 */
export function buildTrueLiveryRepackPlan(
  meshes: ParsedMesh[],
  options: { resolution?: 1024 | 2048 | 4096; paddingPxAt2048?: number; borderPxAt2048?: number; zoneOverrides?: Record<string, LiveryRepackZone> } = {},
): LiveryRepackPlan {
  const resolution = options.resolution || 2048;
  const paddingPxAt2048 = Math.max(8, options.paddingPxAt2048 || 8);
  const borderPxAt2048 = Math.max(4, options.borderPxAt2048 || 4);
  // Keep the exact normalized gutter requested for a 2048 sheet. It therefore
  // scales naturally to 4 px at 1K and 16 px at 4K without changing UV space.
  const padding = paddingPxAt2048 / 2048;
  const border = borderPxAt2048 / 2048;

  const triangles = extractNativeUvTriangles(meshes);
  if (!triangles.length) return { islands: [], padding, utilization: 0, triangleCount: 0, resolution, paddingPxAt2048, borderPxAt2048, globalScale: 1, ambiguousCount: 0, infos: [] };
  const groups = splitIslands(triangles);
  const g3d = global3dBounds(triangles);
  const bounds = groups.map(computeBounds);
  const classification = groups.map((group, index) => {
    const forced = options.zoneOverrides?.[`livery-island-${index + 1}`];
    return forced ? { zone: forced, confidence: 1, ambiguous: false } : classifyTrueRepackZone(group, g3d);
  });
  const items: TruePackItem[] = groups.map((group, index) => {
    const sort = centroidSort(group, g3d);
    return { index, bounds: bounds[index], zone: classification[index].zone, sortA: sort.a, sortB: sort.b };
  });

  // One scale for every island = uniform texel density. Search the largest
  // common scale that lets every logical region fit without overlap.
  let low = .02;
  let high = 8;
  let best = new Map<number, PackedBox>();
  for (let iteration = 0; iteration < 42; iteration += 1) {
    const scale = (low + high) / 2;
    const trial = new Map<number, PackedBox>();
    let ok = true;
    for (const zone of ["left", "right", "top", "front", "rear", "misc"] as LiveryRepackZone[]) {
      const zoneItems = items.filter((item) => item.zone === zone);
      const packed = packTrueZone(zoneItems, TRUE_REPACK_RECTS[zone], scale, padding);
      if (!packed) { ok = false; break; }
      for (const box of packed) trial.set(box.index, box);
    }
    if (ok && trial.size === items.length) { best = trial; low = scale; } else high = scale;
  }
  const globalScale = low;
  if (best.size !== items.length) {
    // Deterministic conservative fallback. It still preserves shape/density;
    // callers can refuse export if the layout cannot be represented safely.
    best = new Map<number, PackedBox>();
    for (const zone of ["left", "right", "top", "front", "rear", "misc"] as LiveryRepackZone[]) {
      const packed = packTrueZone(items.filter((item) => item.zone === zone), TRUE_REPACK_RECTS[zone], .02, padding) || [];
      for (const box of packed) best.set(box.index, box);
    }
  }

  const islands: UvIsland[] = groups.map((group, index) => {
    const box = best.get(index);
    const safe = box || { index, x: border, y: border, width: bounds[index].width * .02, height: bounds[index].height * .02, rotated: false };
    return {
      id: `livery-island-${index + 1}`,
      triangles: group,
      bounds: bounds[index],
      packed: {
        x: Math.max(border, Math.min(1 - border - safe.width, safe.x)),
        y: Math.max(border, Math.min(1 - border - safe.height, safe.y)),
        width: safe.width,
        height: safe.height,
        rotated: safe.rotated,
      },
      label: chooseLabel(group, index, g3d),
      meshNames: Array.from(new Set(group.flatMap((triangle) => [triangle.meshName, triangle.drawableName]).filter(Boolean))),
      centroid3d: centroid3d(group),
      zone: classification[index].zone,
    };
  });
  const utilization = islands.reduce((sum, island) => sum + island.packed.width * island.packed.height, 0);
  const infos = islands.map((island, index): LiveryRepackIslandInfo => ({
    id: island.id,
    label: island.label,
    zone: classification[index].zone,
    meshNames: island.meshNames,
    triangleCount: island.triangles.length,
    originalBounds: island.bounds,
    packed: island.packed,
    ambiguous: classification[index].ambiguous,
    confidence: classification[index].confidence,
  }));
  return {
    islands,
    padding,
    utilization,
    triangleCount: triangles.length,
    resolution,
    paddingPxAt2048,
    borderPxAt2048,
    globalScale,
    ambiguousCount: infos.filter((info) => info.ambiguous).length,
    infos,
  };
}

/**
 * Build native UV arrays for the meshes that created a true-repack plan.
 * Values are written back in RAGE UV coordinates; canvas Y is converted once
 * here (V = 1 - canvasY). No second V inversion is performed on export.
 */
export function buildTrueLiveryRepackOverrides(plan: LiveryRepackPlan, meshes: ParsedMesh[]) {
  return buildOrganizedUvOverrides(plan, meshes);
}

/** Lightweight safety checks used both by the UI and export path. */
export function validateTrueLiveryRepackPlan(plan: LiveryRepackPlan) {
  const errors: string[] = [];
  const eps = 1e-6;
  for (const island of plan.islands) {
    const p = island.packed;
    if (p.x < -eps || p.y < -eps || p.x + p.width > 1 + eps || p.y + p.height > 1 + eps) errors.push(`${island.label}: fora do espaço 0–1.`);
    const sx = p.rotated ? p.height / Math.max(EPS, island.bounds.width) : p.width / Math.max(EPS, island.bounds.width);
    const sy = p.rotated ? p.width / Math.max(EPS, island.bounds.height) : p.height / Math.max(EPS, island.bounds.height);
    if (Math.abs(sx - sy) > 1e-4) errors.push(`${island.label}: transformação não uniforme detectada.`);
  }
  for (let i = 0; i < plan.islands.length; i += 1) {
    const a = plan.islands[i].packed;
    for (let j = i + 1; j < plan.islands.length; j += 1) {
      const b = plan.islands[j].packed;
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > eps && overlapY > eps) errors.push(`${plan.islands[i].label} sobrepõe ${plan.islands[j].label}.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export type LiveryRepackTransfer = {
  overrides: Record<string, Float32Array>;
  matchedIslands: number;
  totalIslands: number;
  issues: string[];
};

function comparableLabel(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(parte|mesh|drawable)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Transfers one reviewed high-detail layout to another drawable/LOD that uses
 * the same original UV sheet. Matching is conservative: zone + original UV
 * position/aspect are compared, and the export path can refuse any unresolved
 * island instead of guessing.
 */
export function transferTrueLiveryRepackPlan(plan: LiveryRepackPlan, targetMeshes: ParsedMesh[]): LiveryRepackTransfer {
  const triangles = extractNativeUvTriangles(targetMeshes);
  if (!triangles.length) return { overrides: {}, matchedIslands: 0, totalIslands: 0, issues: ["Nenhuma ilha UV foi encontrada neste drawable/LOD."] };
  const groups = splitIslands(triangles);
  const bounds3d = global3dBounds(triangles);
  const target = groups.map((group, index) => ({
    group,
    bounds: computeBounds(group),
    label: chooseLabel(group, index, bounds3d),
    zone: classifyTrueRepackZone(group, bounds3d).zone,
  }));
  const canonical = plan.islands.map((island) => ({
    island,
    label: comparableLabel(island.label),
    cx: island.bounds.minU + island.bounds.width / 2,
    cy: island.bounds.minV + island.bounds.height / 2,
    aspect: island.bounds.width / Math.max(EPS, island.bounds.height),
  }));
  const used = new Set<string>();
  const overrides: Record<string, Float32Array> = {};
  const issues: string[] = [];
  let matchedIslands = 0;

  const targetOrder = target.map((item, index) => ({ item, index, area: item.bounds.width * item.bounds.height })).sort((a, b) => b.area - a.area);
  for (const { item, index } of targetOrder) {
    const tcx = item.bounds.minU + item.bounds.width / 2;
    const tcy = item.bounds.minV + item.bounds.height / 2;
    const taspect = item.bounds.width / Math.max(EPS, item.bounds.height);
    const tlabel = comparableLabel(item.label);
    const candidates = canonical.filter((candidate) => !used.has(candidate.island.id)).map((candidate) => {
      const zonePenalty = candidate.island.zone === item.zone ? 0 : 6;
      const labelPenalty = tlabel && candidate.label && (tlabel === candidate.label || tlabel.includes(candidate.label) || candidate.label.includes(tlabel)) ? 0 : 1.4;
      const centerPenalty = Math.hypot(tcx - candidate.cx, tcy - candidate.cy) * 5;
      const aspectPenalty = Math.abs(Math.log(Math.max(EPS, taspect) / Math.max(EPS, candidate.aspect))) * 1.8;
      const sizePenalty = Math.abs(Math.log(Math.max(EPS, item.bounds.width * item.bounds.height) / Math.max(EPS, candidate.island.bounds.width * candidate.island.bounds.height))) * .55;
      return { candidate, score: zonePenalty + labelPenalty + centerPenalty + aspectPenalty + sizePenalty };
    }).sort((a, b) => a.score - b.score);
    const best = candidates[0];
    if (!best || best.score > 5.25) {
      issues.push(`${item.label || `Ilha ${index + 1}`}: sem correspondência segura com o layout principal.`);
      continue;
    }

    const packed = best.candidate.island.packed;
    const scaleX = (packed.rotated ? packed.height : packed.width) / Math.max(EPS, item.bounds.width);
    const scaleY = (packed.rotated ? packed.width : packed.height) / Math.max(EPS, item.bounds.height);
    const ratio = Math.max(scaleX, scaleY) / Math.max(EPS, Math.min(scaleX, scaleY));
    if (ratio > 1.08) {
      issues.push(`${item.label || `Ilha ${index + 1}`}: proporção difere do LOD principal (${ratio.toFixed(3)}×); exportação recusada para não deformar UV.`);
      continue;
    }

    used.add(best.candidate.island.id);
    const surrogate: UvIsland = { ...best.candidate.island, bounds: item.bounds, triangles: item.group };
    for (const tri of item.group) {
      const mesh = targetMeshes.find((candidate) => candidate.id === tri.meshId);
      if (!mesh) continue;
      const next = overrides[mesh.id] || new Float32Array(mesh.uvs);
      for (let v = 0; v < 3; v += 1) {
        const vertexIndex = tri.vertexIndices[v];
        const point = originalUvToPacked(surrogate, tri.uv[v]);
        next[vertexIndex * 2] = point[0];
        next[vertexIndex * 2 + 1] = 1 - point[1];
      }
      overrides[mesh.id] = next;
    }
    matchedIslands += 1;
  }

  return { overrides, matchedIslands, totalIslands: groups.length, issues };
}
