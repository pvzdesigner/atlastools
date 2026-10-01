import type { ParsedMesh } from "@/lib/rage/types";

export type LiverySheetView = "left" | "right" | "top" | "front" | "rear" | "bottom";

type Rect = { x: number; y: number; w: number; h: number };

export type LiverySheetPlan = {
  /** One UV pair for every INDEX/CORNER, not every shared vertex. This is the key
   * difference from the old mapper: projection seams are allowed between faces. */
  cornerUvs: Record<string, Float32Array>;
  cornerViews: Record<string, LiverySheetView[]>;
  viewCounts: Record<LiverySheetView, number>;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  includeUnderside: boolean;
};

// Photoshop-friendly layout: full-width side elevations, roof in the middle,
// front/rear beside it. It intentionally resembles a body-template sheet rather
// than a conventional UV pack full of micro-islands.
export const LIVERY_VIEW_RECTS: Record<LiverySheetView, Rect> = {
  left:   { x: 0.035, y: 0.035, w: 0.930, h: 0.205 },
  top:    { x: 0.210, y: 0.285, w: 0.580, h: 0.315 },
  front:  { x: 0.035, y: 0.315, w: 0.145, h: 0.250 },
  rear:   { x: 0.820, y: 0.315, w: 0.145, h: 0.250 },
  bottom: { x: 0.350, y: 0.625, w: 0.300, h: 0.105 },
  right:  { x: 0.035, y: 0.760, w: 0.930, h: 0.205 },
};

const EPS = 1e-8;

function boundsOf(meshes: ParsedMesh[]) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const mesh of meshes) {
    for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
      const x = mesh.positions[i], y = mesh.positions[i + 1], z = mesh.positions[i + 2];
      if (!Number.isFinite(x + y + z)) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
  }
  if (!Number.isFinite(minX)) {
    return { min: [-1, -1, -1] as [number, number, number], max: [1, 1, 1] as [number, number, number] };
  }
  return { min: [minX, minY, minZ] as [number, number, number], max: [maxX, maxY, maxZ] as [number, number, number] };
}

function faceView(a: [number, number, number], b: [number, number, number], c: [number, number, number], normalHint?: [number, number, number]): LiverySheetView {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const sx = normalHint && Math.abs(normalHint[0]) > 1e-5 ? normalHint[0] : nx;
  const sy = normalHint && Math.abs(normalHint[1]) > 1e-5 ? normalHint[1] : ny;
  const sz = normalHint && Math.abs(normalHint[2]) > 1e-5 ? normalHint[2] : nz;
  if (az >= ax && az >= ay) return sz >= 0 ? "top" : "bottom";
  if (ax >= ay) return sx >= 0 ? "right" : "left";
  return sy >= 0 ? "front" : "rear";
}

function projectionAxes(view: LiverySheetView, p: [number, number, number]): [number, number] {
  const [x, y, z] = p;
  switch (view) {
    // GTA vehicle convention: +X right, +Y front, +Z up. The opposite views are
    // mirrored so text/doors are readable as two side elevations in Photoshop.
    case "left": return [-y, z];
    case "right": return [y, z];
    case "top": return [x, y];
    case "bottom": return [x, -y];
    case "front": return [-x, z];
    case "rear": return [x, z];
  }
}

function viewAxisBounds(view: LiverySheetView, bounds: ReturnType<typeof boundsOf>) {
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  switch (view) {
    case "left": return { minA: -maxY, maxA: -minY, minB: minZ, maxB: maxZ };
    case "right": return { minA: minY, maxA: maxY, minB: minZ, maxB: maxZ };
    case "top": return { minA: minX, maxA: maxX, minB: minY, maxB: maxY };
    case "bottom": return { minA: minX, maxA: maxX, minB: -maxY, maxB: -minY };
    case "front": return { minA: -maxX, maxA: -minX, minB: minZ, maxB: maxZ };
    case "rear": return { minA: minX, maxA: maxX, minB: minZ, maxB: maxZ };
  }
}

function mapPoint(view: LiverySheetView, p: [number, number, number], bounds: ReturnType<typeof boundsOf>) {
  const rect = LIVERY_VIEW_RECTS[view];
  const vb = viewAxisBounds(view, bounds);
  const [a, b] = projectionAxes(view, p);
  const spanA = Math.max(EPS, vb.maxA - vb.minA);
  const spanB = Math.max(EPS, vb.maxB - vb.minB);

  // One uniform physical scale for both axes. This avoids the distortion created
  // by independently stretching X/Y to fill a rectangle.
  const innerPad = 0.035;
  const innerW = rect.w * (1 - innerPad * 2);
  const innerH = rect.h * (1 - innerPad * 2);
  const scale = Math.min(innerW / spanA, innerH / spanB);
  const usedW = spanA * scale;
  const usedH = spanB * scale;
  const offX = rect.x + (rect.w - usedW) * 0.5;
  const offY = rect.y + (rect.h - usedH) * 0.5;
  return [offX + (a - vb.minA) * scale, offY + (b - vb.minB) * scale] as [number, number];
}

export function buildPhotoshopLiverySheet(meshes: ParsedMesh[], options?: { includeUnderside?: boolean; forcedBounds?: LiverySheetPlan["bounds"] }): LiverySheetPlan {
  const includeUnderside = Boolean(options?.includeUnderside);
  const bounds = options?.forcedBounds || boundsOf(meshes);
  const cornerUvs: Record<string, Float32Array> = {};
  const cornerViews: Record<string, LiverySheetView[]> = {};
  const viewCounts: Record<LiverySheetView, number> = { left: 0, right: 0, top: 0, front: 0, rear: 0, bottom: 0 };

  for (const mesh of meshes) {
    // indexed-corner UVs: every triangle corner owns its projected coordinate,
    // which means a body vertex can belong to top and side charts simultaneously.
    const out = new Float32Array(mesh.indices.length * 2);
    out.fill(Number.NaN);
    const views: LiverySheetView[] = new Array(Math.floor(mesh.indices.length / 3)).fill("top");
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const ia = mesh.indices[i], ib = mesh.indices[i + 1], ic = mesh.indices[i + 2];
      const pa: [number, number, number] = [mesh.positions[ia * 3], mesh.positions[ia * 3 + 1], mesh.positions[ia * 3 + 2]];
      const pb: [number, number, number] = [mesh.positions[ib * 3], mesh.positions[ib * 3 + 1], mesh.positions[ib * 3 + 2]];
      const pc: [number, number, number] = [mesh.positions[ic * 3], mesh.positions[ic * 3 + 1], mesh.positions[ic * 3 + 2]];
      if (![...pa, ...pb, ...pc].every(Number.isFinite)) continue;
      const hint: [number, number, number] | undefined = mesh.normals && mesh.normals.length >= (Math.max(ia, ib, ic) + 1) * 3
        ? [
            mesh.normals[ia * 3] + mesh.normals[ib * 3] + mesh.normals[ic * 3],
            mesh.normals[ia * 3 + 1] + mesh.normals[ib * 3 + 1] + mesh.normals[ic * 3 + 1],
            mesh.normals[ia * 3 + 2] + mesh.normals[ib * 3 + 2] + mesh.normals[ic * 3 + 2],
          ]
        : undefined;
      const view = faceView(pa, pb, pc, hint);
      views[Math.floor(i / 3)] = view;
      if (view === "bottom" && !includeUnderside) continue;
      const pts = [pa, pb, pc].map((p) => mapPoint(view, p, bounds));
      for (let c = 0; c < 3; c += 1) {
        out[(i + c) * 2] = pts[c][0];
        out[(i + c) * 2 + 1] = pts[c][1];
      }
      viewCounts[view] += 1;
    }
    cornerUvs[mesh.id] = out;
    cornerViews[mesh.id] = views;
  }

  return { cornerUvs, cornerViews, viewCounts, bounds, includeUnderside };
}

function triangleArea2(a: [number, number], b: [number, number], c: [number, number]) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function drawPhotoshopLiveryGuide(canvas: HTMLCanvasElement, meshes: ParsedMesh[], plan: LiverySheetPlan, options?: { transparent?: boolean; labels?: boolean }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!options?.transparent) {
    ctx.fillStyle = "#0a0d0f";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // White printable body-template style: subtle guide areas, no orange frames.
  if (options?.labels) {
    ctx.save();
    for (const [view, rect] of Object.entries(LIVERY_VIEW_RECTS) as Array<[LiverySheetView, Rect]>) {
      if (view === "bottom" && !plan.includeUnderside) continue;
      const x = rect.x * canvas.width;
      const y = (1 - rect.y - rect.h) * canvas.height;
      const w = rect.w * canvas.width;
      const h = rect.h * canvas.height;
      ctx.fillStyle = "rgba(255,255,255,.04)";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "rgba(255,255,255,.62)";
      ctx.font = `${Math.max(11, Math.round(canvas.width / 120))}px sans-serif`;
      ctx.fillText(view.toUpperCase(), x + 8, y + 18);
    }
    ctx.restore();
  }

  // Fill every projected triangle with white, then draw a slightly thicker dark wireframe.
  ctx.lineWidth = Math.max(1.1, canvas.width / 1900);
  for (const mesh of meshes) {
    const corner = plan.cornerUvs[mesh.id];
    if (!corner) continue;
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const a: [number, number] = [corner[i * 2], corner[i * 2 + 1]];
      const b: [number, number] = [corner[(i + 1) * 2], corner[(i + 1) * 2 + 1]];
      const c: [number, number] = [corner[(i + 2) * 2], corner[(i + 2) * 2 + 1]];
      if (![...a, ...b, ...c].every(Number.isFinite) || Math.abs(triangleArea2(a, b, c)) < 1e-10) continue;
      ctx.beginPath();
      ctx.moveTo(a[0] * canvas.width, (1 - a[1]) * canvas.height);
      ctx.lineTo(b[0] * canvas.width, (1 - b[1]) * canvas.height);
      ctx.lineTo(c[0] * canvas.width, (1 - c[1]) * canvas.height);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,.98)";
      ctx.fill();
      ctx.strokeStyle = "rgba(55,55,55,.92)";
      ctx.stroke();
    }
  }
}

function affine(source: [[number, number], [number, number], [number, number]], dest: [[number, number], [number, number], [number, number]]) {
  const [s0, s1, s2] = source, [d0, d1, d2] = dest;
  const den = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(den) < 1e-8) return null;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / den;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / den;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / den;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / den;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  return { a, b, c, d, e, f };
}

/**
 * Paints a clean six-view Photoshop sheet back into the ORIGINAL vehicle UV.
 * Because this inverse-bakes per triangle, the final car needs no remapped YFT:
 * the exported YTD already matches the vehicle's existing UV exactly.
 */
export function bakeSheetIntoOriginalTexture(target: HTMLCanvasElement, sheet: HTMLCanvasElement, mesh: ParsedMesh, plan: LiverySheetPlan) {
  return bakeSheetIntoUv(target, sheet, mesh, plan, mesh.uvs);
}

/** Bake the same organized body sheet into a specific native UV channel.
 * This is used by emissive samplers: the visible template stays the normal
 * body sheet, while the generated emissive texture follows the sampler
 * channel actually used by the vehicle material.
 */
export function bakeSheetIntoUv(target: HTMLCanvasElement, sheet: HTMLCanvasElement, mesh: ParsedMesh, plan: LiverySheetPlan, destinationUvs: Float32Array) {
  const ctx = target.getContext("2d");
  if (!ctx) return 0;
  const corner = plan.cornerUvs[mesh.id];
  if (!corner) return 0;
  let painted = 0;
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const ids = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
    if (ids.some((id) => id * 2 + 1 >= destinationUvs.length)) continue;
    const src = [0, 1, 2].map((c) => [corner[(i + c) * 2] * sheet.width, (1 - corner[(i + c) * 2 + 1]) * sheet.height] as [number, number]) as [[number, number], [number, number], [number, number]];
    if (src.flat().some((v) => !Number.isFinite(v)) || Math.abs(triangleArea2(src[0], src[1], src[2])) < 1e-5) continue;
    const dst = ids.map((id) => [destinationUvs[id * 2] * target.width, (1 - destinationUvs[id * 2 + 1]) * target.height] as [number, number]) as [[number, number], [number, number], [number, number]];
    if (dst.flat().some((v) => !Number.isFinite(v)) || Math.abs(triangleArea2(dst[0], dst[1], dst[2])) < 1e-5) continue;
    const matrix = affine(src, dst);
    if (!matrix) continue;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(dst[0][0], dst[0][1]);
    ctx.lineTo(dst[1][0], dst[1][1]);
    ctx.lineTo(dst[2][0], dst[2][1]);
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(sheet, 0, 0);
    ctx.restore();
    painted += 1;
  }
  return painted;
}
