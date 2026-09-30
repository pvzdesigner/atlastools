import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { resolveMeshTexture } from "@/lib/rage/texture-target";

export type LiveryView = "top" | "bottom" | "left" | "right" | "front" | "rear";
export type LiveryProjection = {
  uvOverrides: Record<string, Float32Array>;
  viewCounts: Record<LiveryView, number>;
  bounds: { min: [number, number, number]; max: [number, number, number] };
};

const VIEW_RECTS: Record<LiveryView, { x: number; y: number; w: number; h: number }> = {
  top: { x: 0.24, y: 0.04, w: 0.52, h: 0.28 },
  bottom: { x: 0.38, y: 0.78, w: 0.24, h: 0.16 },
  left: { x: 0.04, y: 0.36, w: 0.44, h: 0.23 },
  right: { x: 0.52, y: 0.36, w: 0.44, h: 0.23 },
  front: { x: 0.08, y: 0.64, w: 0.30, h: 0.12 },
  rear: { x: 0.62, y: 0.64, w: 0.30, h: 0.12 },
};

function safeSpan(a: number, b: number) { return Math.max(1e-6, b - a); }
function clamp01(value: number) { return Math.max(0, Math.min(1, value)); }

function projectionView(nx: number, ny: number, nz: number): LiveryView {
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  if (az >= ax && az >= ay) return nz >= 0 ? "top" : "bottom";
  if (ax >= ay) return nx >= 0 ? "right" : "left";
  return ny >= 0 ? "front" : "rear";
}

function boundsOf(meshes: ParsedMesh[]) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const mesh of meshes) for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
    const x = mesh.positions[i], y = mesh.positions[i + 1], z = mesh.positions[i + 2];
    if (!Number.isFinite(x + y + z)) continue;
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) return { min: [-1, -1, -1] as [number, number, number], max: [1, 1, 1] as [number, number, number] };
  return { min: [minX, minY, minZ] as [number, number, number], max: [maxX, maxY, maxZ] as [number, number, number] };
}

function normalizedInRect(view: LiveryView, x: number, y: number, z: number, bounds: ReturnType<typeof boundsOf>) {
  const [minX, minY, minZ] = bounds.min; const [maxX, maxY, maxZ] = bounds.max;
  let a = 0.5, b = 0.5;
  if (view === "top" || view === "bottom") {
    a = (x - minX) / safeSpan(minX, maxX);
    b = (y - minY) / safeSpan(minY, maxY);
    if (view === "bottom") b = 1 - b;
  } else if (view === "left" || view === "right") {
    a = (y - minY) / safeSpan(minY, maxY);
    b = (z - minZ) / safeSpan(minZ, maxZ);
    if (view === "left") a = 1 - a;
  } else {
    a = (x - minX) / safeSpan(minX, maxX);
    b = (z - minZ) / safeSpan(minZ, maxZ);
    if (view === "rear") a = 1 - a;
  }
  const rect = VIEW_RECTS[view];
  const pad = 0.035;
  const u = rect.x + pad * rect.w + clamp01(a) * rect.w * (1 - pad * 2);
  const v = rect.y + pad * rect.h + clamp01(b) * rect.h * (1 - pad * 2);
  return [u, v] as const;
}

export function buildSixViewProjection(meshes: ParsedMesh[], forcedBounds?: LiveryProjection["bounds"]): LiveryProjection {
  const bounds = forcedBounds || boundsOf(meshes);
  const uvOverrides: Record<string, Float32Array> = {};
  const viewCounts: Record<LiveryView, number> = { top: 0, bottom: 0, left: 0, right: 0, front: 0, rear: 0 };
  for (const mesh of meshes) {
    const vertexCount = Math.floor(mesh.positions.length / 3);
    const uvs = new Float32Array(vertexCount * 2);
    for (let i = 0; i < vertexCount; i += 1) {
      const p = i * 3;
      const x = mesh.positions[p], y = mesh.positions[p + 1], z = mesh.positions[p + 2];
      const nx = mesh.normals?.[p] ?? 0, ny = mesh.normals?.[p + 1] ?? 0, nz = mesh.normals?.[p + 2] ?? 1;
      const view = projectionView(nx, ny, nz); viewCounts[view] += 1;
      const [u, v] = normalizedInRect(view, x, y, z, bounds);
      uvs[i * 2] = u; uvs[i * 2 + 1] = v;
    }
    uvOverrides[mesh.id] = uvs;
  }
  return { uvOverrides, viewCounts, bounds };
}

export function isPaintableVehicleMesh(mesh: ParsedMesh) {
  const text = `${mesh.name} ${mesh.drawableName} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")}`.toLowerCase();
  if (/(glass|window|windscreen|windshield|wheel|rim|tire|tyre|interior|seat|steering|dial|light|lamp|headlight|taillight|plate|license|engine|exhaust|brake|caliper|suspension|collision|physics)/.test(text)) return false;
  if (/(body|shell|door|bonnet|hood|roof|boot|trunk|bumper|fender|wing|spoiler|quarter|skirt|chassis|exterior|panel)/.test(text)) return true;
  const triCount = Math.floor(mesh.indices.length / 3);
  return triCount >= 250 && mesh.lod === 0;
}

export function liveryPanelLabel(mesh: ParsedMesh) {
  const value = `${mesh.name} ${mesh.drawableName}`.toLowerCase();
  const labels: Array<[RegExp, string]> = [
    [/door.*(lf|left.*front)|door_dside_f|front.*left.*door/, "Porta dianteira esquerda"],
    [/door.*(rf|right.*front)|door_pside_f|front.*right.*door/, "Porta dianteira direita"],
    [/door.*(lr|left.*rear)|door_dside_r/, "Porta traseira esquerda"],
    [/door.*(rr|right.*rear)|door_pside_r/, "Porta traseira direita"],
    [/(bonnet|hood)/, "Capô"], [/(roof)/, "Teto"], [/(boot|trunk)/, "Porta-malas"],
    [/(bumper.*f|front.*bumper)/, "Para-choque dianteiro"], [/(bumper.*r|rear.*bumper)/, "Para-choque traseiro"],
    [/(fender|wing).*l/, "Paralama esquerdo"], [/(fender|wing).*r/, "Paralama direito"],
    [/(skirt).*l/, "Saia lateral esquerda"], [/(skirt).*r/, "Saia lateral direita"],
    [/(body|shell|chassis)/, "Carroceria"], [/(spoiler)/, "Aerofólio"],
  ];
  for (const [pattern, label] of labels) if (pattern.test(value)) return label;
  return mesh.name || mesh.drawableName || `Mesh ${mesh.id.slice(0, 6)}`;
}

export function preferredBodyTexture(mesh: ParsedMesh, textures: ParsedTexture[]) {
  return resolveMeshTexture(mesh, textures, "vehicle");
}

export function drawLiveryGuide(canvas: HTMLCanvasElement, meshes: ParsedMesh[], uvOverrides: Record<string, Float32Array>) {
  const ctx = canvas.getContext("2d"); if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0c0f12"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = Math.max(0.65, canvas.width / 2600);
  ctx.strokeStyle = "rgba(222,229,234,.48)";
  for (const mesh of meshes) {
    const uvs = uvOverrides[mesh.id]; if (!uvs) continue;
    const seen = new Set<string>();
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const ids = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const edges: Array<[number, number]> = [[ids[0], ids[1]], [ids[1], ids[2]], [ids[2], ids[0]]];
      for (const [a, b] of edges) {
        const key = a < b ? `${a}:${b}` : `${b}:${a}`; if (seen.has(key)) continue; seen.add(key);
        const ax = uvs[a * 2] * canvas.width, ay = (1 - uvs[a * 2 + 1]) * canvas.height;
        const bx = uvs[b * 2] * canvas.width, by = (1 - uvs[b * 2 + 1]) * canvas.height;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
    }
  }
  ctx.strokeStyle = "rgba(255,104,70,.9)"; ctx.lineWidth = Math.max(1, canvas.width / 1800);
  for (const rect of Object.values(VIEW_RECTS)) ctx.strokeRect(rect.x * canvas.width, (1 - rect.y - rect.h) * canvas.height, rect.w * canvas.width, rect.h * canvas.height);
}
