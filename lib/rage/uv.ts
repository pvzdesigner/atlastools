import type { ParsedMesh } from "./types";

export type UvDrawOptions = {
  size: number;
  lineColor?: string;
  background?: "transparent" | "dark" | "light";
  grid?: boolean;
  maxTriangles?: number;
  wrap?: boolean;
  layout?: "raw" | "packed";
  showLabels?: boolean;
  padding?: number;
  /** Canvas Y convention. true keeps the legacy ATLAS 1-V projection; false uses Y=V. Weapon preview uses this DirectX/RAGE-style canvas together with CanvasTexture.flipY=false so top-of-image remains V=0. */
  flipV?: boolean;
};

const EPSILON = 1e-7;

type UvPoint = [number, number];

type PackedMesh = {
  mesh: ParsedMesh;
  minU: number;
  minV: number;
  maxU: number;
  maxV: number;
  width: number;
  height: number;
  label: string;
};

/**
 * GTA/RAGE drawables frequently keep texture coordinates outside the 0..1 tile
 * (especially clothing, where V is commonly stored between -1 and 0). The GPU
 * samples those coordinates with texture wrapping. A plain Canvas would draw
 * them outside the image and make a valid UV look empty. This helper maps only
 * out-of-tile values back to the visible texture tile while preserving exact
 * 0/1 edges.
 */
export function wrapUvCoordinate(value: number) {
  if (!Number.isFinite(value)) return 0;
  if (value >= 0 && value <= 1) return value;
  let wrapped = value - Math.floor(value);
  if (Math.abs(wrapped) < EPSILON && value > 0) wrapped = 1;
  return wrapped;
}

/** Convert a RAGE/Three UV V coordinate to Canvas Y space.
 * ATLAS supports two explicit V conventions. Most legacy editors draw 1-V.
 * Weapon skins use the native RAGE/DirectX convention Y=V and upload the live
 * CanvasTexture with flipY=false. Keeping this conversion in one place prevents
 * preview and editor from silently applying opposite vertical transforms.
 */
export function uvVToCanvasWithFlip(value: number, flipV = true) {
  const wrapped = wrapUvCoordinate(value);
  return flipV ? 1 - wrapped : wrapped;
}

export function uvVToCanvas(value: number) {
  return uvVToCanvasWithFlip(value, true);
}

function unwrapTriangle(points: UvPoint[]) {
  // The GPU interpolates the original coordinates before repeat sampling.
  // Wrapping each vertex independently collapses 0/1 borders and invents seams.
  for (const axis of [0, 1] as const) {
    const origin = Math.floor(Math.min(...points.map(point => point[axis])));
    for (const point of points) point[axis] -= origin;
  }
  return points;
}

function addTrianglePath(
  context: CanvasRenderingContext2D,
  points: UvPoint[],
  size: number,
  flipV = true,
) {
  const p0 = points[0];
  const p1 = points[1];
  const p2 = points[2];
  const minX = Math.floor(Math.min(p0[0], p1[0], p2[0]));
  const maxX = Math.floor(Math.max(p0[0], p1[0], p2[0]));
  const minY = Math.floor(Math.min(p0[1], p1[1], p2[1]));
  const maxY = Math.floor(Math.max(p0[1], p1[1], p2[1]));

  // A triangle can cross a wrapped texture seam. Draw nearby tiled copies and
  // let Canvas clip them, instead of drawing a huge diagonal across the UV map.
  for (let tileX = minX - 1; tileX <= maxX + 1; tileX += 1) {
    for (let tileY = minY - 1; tileY <= maxY + 1; tileY += 1) {
      const ax = (p0[0] - tileX) * size;
      const v0 = p0[1] - tileY;
      const v1 = p1[1] - tileY;
      const v2 = p2[1] - tileY;
      const ay = (flipV ? 1 - v0 : v0) * size;
      const bx = (p1[0] - tileX) * size;
      const by = (flipV ? 1 - v1 : v1) * size;
      const cx = (p2[0] - tileX) * size;
      const cy = (flipV ? 1 - v2 : v2) * size;
      if (Math.max(ax, bx, cx) < 0 || Math.min(ax, bx, cx) > size || Math.max(ay, by, cy) < 0 || Math.min(ay, by, cy) > size) continue;
      context.moveTo(ax, ay);
      context.lineTo(bx, by);
      context.lineTo(cx, cy);
      context.closePath();
    }
  }
}

function meshBounds(mesh: ParsedMesh, wrap: boolean) {
  let minU = Number.POSITIVE_INFINITY;
  let minV = Number.POSITIVE_INFINITY;
  let maxU = Number.NEGATIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;

  for (let i = 0; i + 1 < mesh.uvs.length; i += 2) {
    let u = mesh.uvs[i];
    let v = mesh.uvs[i + 1];
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    if (wrap) {
      u = wrapUvCoordinate(u);
      v = wrapUvCoordinate(v);
    }
    minU = Math.min(minU, u);
    minV = Math.min(minV, v);
    maxU = Math.max(maxU, u);
    maxV = Math.max(maxV, v);
  }

  return {
    minU: Number.isFinite(minU) ? minU : 0,
    minV: Number.isFinite(minV) ? minV : 0,
    maxU: Number.isFinite(maxU) ? maxU : 1,
    maxV: Number.isFinite(maxV) ? maxV : 1,
  };
}

function makePackedMeshes(meshes: ParsedMesh[], wrap: boolean) {
  return meshes.map((mesh) => {
    const bounds = meshBounds(mesh, wrap);
    return {
      mesh,
      ...bounds,
      width: Math.max(0.02, bounds.maxU - bounds.minU),
      height: Math.max(0.02, bounds.maxV - bounds.minV),
      label: mesh.name || mesh.textureName || mesh.materialName || "mesh",
    } satisfies PackedMesh;
  });
}

function drawPackedUvMap(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  options: Required<Pick<UvDrawOptions, "size" | "lineColor" | "background" | "maxTriangles" | "wrap">> & Pick<UvDrawOptions, "showLabels" | "padding">,
) {
  const { size, lineColor, background, maxTriangles, wrap, showLabels = true, padding = 0.04 } = options;
  const context = canvas.getContext("2d");
  if (!context) return;

  const validMeshes = meshes.filter(meshHasUsableUv);
  const packed = makePackedMeshes(validMeshes, wrap).sort((a, b) => (b.width * b.height) - (a.width * a.height));
  const count = Math.max(1, packed.length);
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / cols));
  const cellWidth = size / cols;
  const cellHeight = size / rows;
  const padPx = Math.min(cellWidth, cellHeight) * padding;
  const labelSpace = showLabels ? Math.min(28, cellHeight * 0.12) : 0;

  context.clearRect(0, 0, size, size);
  if (background !== "transparent") {
    context.fillStyle = background === "dark" ? "#111315" : "#f5f5f2";
    context.fillRect(0, 0, size, size);
  }

  context.save();
  context.strokeStyle = background === "light" ? "rgba(0,0,0,.08)" : "rgba(255,255,255,.08)";
  context.lineWidth = Math.max(1, size / 2048);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = col * cellWidth;
      const y = row * cellHeight;
      context.strokeRect(x + 0.5, y + 0.5, cellWidth - 1, cellHeight - 1);
    }
  }
  context.restore();

  context.strokeStyle = lineColor;
  context.lineWidth = Math.max(1, size / 1400);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.globalAlpha = 0.92;

  let totalTriangles = 0;
  for (const item of packed) totalTriangles += Math.floor(item.mesh.indices.length / 3);
  const step = Math.max(1, Math.ceil(totalTriangles / Math.max(1, maxTriangles)));
  let triangle = 0;

  for (let index = 0; index < packed.length; index += 1) {
    const item = packed[index];
    const row = Math.floor(index / cols);
    const col = index % cols;
    const x0 = col * cellWidth + padPx;
    const y0 = row * cellHeight + padPx + labelSpace;
    const usableWidth = Math.max(2, cellWidth - padPx * 2);
    const usableHeight = Math.max(2, cellHeight - padPx * 2 - labelSpace);
    const scale = Math.min(usableWidth / item.width, usableHeight / item.height);
    const drawWidth = item.width * scale;
    const drawHeight = item.height * scale;
    const offsetX = x0 + (usableWidth - drawWidth) / 2;
    const offsetY = y0 + (usableHeight - drawHeight) / 2;

    context.beginPath();
    for (let i = 0; i + 2 < item.mesh.indices.length; i += 3, triangle += 1) {
      if (triangle % step !== 0) continue;
      const ia = item.mesh.indices[i] * 2;
      const ib = item.mesh.indices[i + 1] * 2;
      const ic = item.mesh.indices[i + 2] * 2;
      if (ic + 1 >= item.mesh.uvs.length) continue;
      const indices = [ia, ib, ic];
      const points: UvPoint[] = [];
      let valid = true;
      for (const uvIndex of indices) {
        let u = item.mesh.uvs[uvIndex];
        let v = item.mesh.uvs[uvIndex + 1];
        if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
        if (wrap) {
          u = wrapUvCoordinate(u);
          v = wrapUvCoordinate(v);
        }
        const nx = (u - item.minU) / Math.max(EPSILON, item.width);
        const ny = (v - item.minV) / Math.max(EPSILON, item.height);
        points.push([offsetX + nx * drawWidth, offsetY + ny * drawHeight]);
      }
      if (!valid || points.length !== 3) continue;
      context.moveTo(points[0][0], points[0][1]);
      context.lineTo(points[1][0], points[1][1]);
      context.lineTo(points[2][0], points[2][1]);
      context.closePath();
    }
    context.stroke();

    if (showLabels) {
      context.save();
      context.fillStyle = background === "light" ? "rgba(0,0,0,.78)" : "rgba(255,255,255,.82)";
      context.font = `${Math.max(10, Math.min(14, size / 140))}px Inter, Arial, sans-serif`;
      context.textAlign = "left";
      context.textBaseline = "top";
      const label = item.label.length > 28 ? `${item.label.slice(0, 27)}…` : item.label;
      context.fillText(label, col * cellWidth + padPx, row * cellHeight + padPx * 0.45);
      context.restore();
    }
  }

  context.globalAlpha = 1;
}

/** Rasterizes the exact raw UV footprint of one or more meshes.
 * This mask is used by per-part material edits so a color operation does not
 * accidentally repaint every object sharing the same texture dictionary.
 */
export function drawUvMask(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  options: { size: number; wrap?: boolean; maxTriangles?: number; flipV?: boolean },
) {
  const { size, wrap = true, flipV = true, maxTriangles = 300_000 } = options;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, size, size);
  context.fillStyle = "#fff";

  const validMeshes = meshes.filter(meshHasUsableUv);
  const totalTriangles = validMeshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
  const step = Math.max(1, Math.ceil(totalTriangles / Math.max(1, maxTriangles)));
  let triangle = 0;
  let batch = 0;
  context.beginPath();
  for (const mesh of validMeshes) {
    for (let i = 0; i + 2 < mesh.indices.length; i += 3, triangle += 1) {
      if (triangle % step !== 0) continue;
      const ia = mesh.indices[i] * 2;
      const ib = mesh.indices[i + 1] * 2;
      const ic = mesh.indices[i + 2] * 2;
      if (ic + 1 >= mesh.uvs.length) continue;
      let points: UvPoint[] = [
        [mesh.uvs[ia], mesh.uvs[ia + 1]],
        [mesh.uvs[ib], mesh.uvs[ib + 1]],
        [mesh.uvs[ic], mesh.uvs[ic + 1]],
      ];
      if (points.some(([u, v]) => !Number.isFinite(u) || !Number.isFinite(v))) continue;
      if (wrap) {
        unwrapTriangle(points);
        addTrianglePath(context, points, size, flipV);
      } else {
        const scaled = points.map(([u, v]) => [u * size, (flipV ? 1 - v : v) * size] as UvPoint);
        context.moveTo(scaled[0][0], scaled[0][1]);
        context.lineTo(scaled[1][0], scaled[1][1]);
        context.lineTo(scaled[2][0], scaled[2][1]);
        context.closePath();
      }
      batch += 1;
      if (batch >= 5000) { context.fill(); context.beginPath(); batch = 0; }
    }
  }
  context.fill();
}

export function meshHasUsableUv(mesh: ParsedMesh) {
  if (mesh.uvs.length < 6) return false;
  let minU = Number.POSITIVE_INFINITY;
  let minV = Number.POSITIVE_INFINITY;
  let maxU = Number.NEGATIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  let finite = 0;
  const step = Math.max(2, Math.floor(mesh.uvs.length / 512 / 2) * 2);
  for (let i = 0; i + 1 < mesh.uvs.length; i += step) {
    const u = mesh.uvs[i];
    const v = mesh.uvs[i + 1];
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    finite += 1;
    minU = Math.min(minU, u);
    minV = Math.min(minV, v);
    maxU = Math.max(maxU, u);
    maxV = Math.max(maxV, v);
  }
  if (finite < 3) return false;
  return maxU - minU > 1e-5 || maxV - minV > 1e-5;
}

export function drawUvMap(canvas: HTMLCanvasElement, meshes: ParsedMesh[], options: UvDrawOptions) {
  const {
    size,
    lineColor = "#ff6b45",
    background = "dark",
    grid = true,
    maxTriangles = 180_000,
    wrap = true,
    layout = "raw",
    showLabels = false,
    padding = 0.04,
    flipV = true,
  } = options;

  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;

  if (layout === "packed") {
    drawPackedUvMap(canvas, meshes, { size, lineColor, background, maxTriangles, wrap, showLabels, padding });
    return;
  }

  context.clearRect(0, 0, size, size);
  if (background !== "transparent") {
    context.fillStyle = background === "dark" ? "#111315" : "#f5f5f2";
    context.fillRect(0, 0, size, size);
  }

  if (grid) {
    context.save();
    context.strokeStyle = background === "light" ? "rgba(0,0,0,.08)" : "rgba(255,255,255,.07)";
    context.lineWidth = Math.max(1, size / 2048);
    context.beginPath();
    for (let i = 0; i <= 8; i += 1) {
      const p = (i / 8) * size;
      context.moveTo(p, 0);
      context.lineTo(p, size);
      context.moveTo(0, p);
      context.lineTo(size, p);
    }
    context.stroke();
    context.restore();
  }

  context.strokeStyle = lineColor;
  context.lineWidth = Math.max(1, size / 1024);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.globalAlpha = 0.88;

  const validMeshes = meshes.filter(meshHasUsableUv);
  const totalTriangles = validMeshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
  const step = Math.max(1, Math.ceil(totalTriangles / Math.max(1, maxTriangles)));
  let triangle = 0;
  let batched = 0;
  context.beginPath();

  for (const mesh of validMeshes) {
    for (let i = 0; i + 2 < mesh.indices.length; i += 3, triangle += 1) {
      if (triangle % step !== 0) continue;
      const ia = mesh.indices[i] * 2;
      const ib = mesh.indices[i + 1] * 2;
      const ic = mesh.indices[i + 2] * 2;
      if (ic + 1 >= mesh.uvs.length) continue;

      let points: UvPoint[] = [
        [mesh.uvs[ia], mesh.uvs[ia + 1]],
        [mesh.uvs[ib], mesh.uvs[ib + 1]],
        [mesh.uvs[ic], mesh.uvs[ic + 1]],
      ];
      if (
        !Number.isFinite(points[0][0]) || !Number.isFinite(points[0][1]) ||
        !Number.isFinite(points[1][0]) || !Number.isFinite(points[1][1]) ||
        !Number.isFinite(points[2][0]) || !Number.isFinite(points[2][1])
      ) continue;

      if (wrap) {
        unwrapTriangle(points);
        addTrianglePath(context, points, size, flipV);
      } else {
        const scaled = points.map(([u, v]) => [u * size, (flipV ? 1 - v : v) * size] as UvPoint);
        context.moveTo(scaled[0][0], scaled[0][1]);
        context.lineTo(scaled[1][0], scaled[1][1]);
        context.lineTo(scaled[2][0], scaled[2][1]);
        context.closePath();
      }

      batched += 1;
      if (batched >= 4000) {
        context.stroke();
        context.beginPath();
        batched = 0;
      }
    }
  }

  context.stroke();
  context.globalAlpha = 1;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = "image/png") {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Não foi possível gerar a imagem."))), type);
  });
}

type PackedPlacement = PackedMesh & {
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
};

function packedPlacements(meshes: ParsedMesh[], size: number, padding = 0.05, showLabels = true, wrap = true): PackedPlacement[] {
  const packed = makePackedMeshes(meshes.filter(meshHasUsableUv), wrap).sort((a, b) => (b.width * b.height) - (a.width * a.height));
  const count = Math.max(1, packed.length);
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / cols));
  const cellWidth = size / cols;
  const cellHeight = size / rows;
  const padPx = Math.min(cellWidth, cellHeight) * padding;
  const labelSpace = showLabels ? Math.min(28, cellHeight * 0.12) : 0;
  return packed.map((item, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const x0 = col * cellWidth + padPx;
    const y0 = row * cellHeight + padPx + labelSpace;
    const usableWidth = Math.max(2, cellWidth - padPx * 2);
    const usableHeight = Math.max(2, cellHeight - padPx * 2 - labelSpace);
    const scale = Math.min(usableWidth / item.width, usableHeight / item.height);
    const sourceWidth = item.width * scale;
    const sourceHeight = item.height * scale;
    return {
      ...item,
      sourceX: x0 + (usableWidth - sourceWidth) / 2,
      sourceY: y0 + (usableHeight - sourceHeight) / 2,
      sourceWidth,
      sourceHeight,
    };
  });
}

function packedPoint(item: PackedPlacement, u: number, v: number): UvPoint {
  return [item.sourceX + (u - item.minU) / item.width * item.sourceWidth,
    item.sourceY + (1 - (v - item.minV) / item.height) * item.sourceHeight];
}

function drawImageTriangle(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  source: [UvPoint, UvPoint, UvPoint],
  destination: [UvPoint, UvPoint, UvPoint],
  imageWidth: number,
  imageHeight: number,
) {
  const [s0, s1, s2] = source;
  const [d0, d1, d2] = destination;
  const det = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(det) < EPSILON) return;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / det;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / det;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / det;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / det;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / det;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / det;

  context.save();
  context.beginPath();
  context.moveTo(d0[0], d0[1]);
  context.lineTo(d1[0], d1[1]);
  context.lineTo(d2[0], d2[1]);
  context.closePath();
  context.clip();
  context.setTransform(a, b, c, d, e, f);
  context.drawImage(image, 0, 0, imageWidth, imageHeight);
  context.restore();
}

/**
 * Converts one raw GTA UV triangle into one or more visible texture-tile
 * destinations. UVs that cross a 0/1 seam are first unwrapped so they stay a
 * small triangle, then tiled copies are clipped by Canvas. This avoids the
 * classic giant diagonal smear when a door/bumper island straddles a wrapped
 * edge.
 */
function rawUvTriangleDestinations(
  rawUv: [UvPoint, UvPoint, UvPoint],
  width: number,
  height: number,
  wrap = true,
  flipV = true,
): Array<[UvPoint, UvPoint, UvPoint]> {
  if (!wrap) {
    return [[...rawUv.map(([u, v]) => [u * width, (flipV ? 1 - v : v) * height] as UvPoint)] as [UvPoint, UvPoint, UvPoint]];
  }
  const normalized = unwrapTriangle(rawUv.map(([u, v]) => [u, v] as UvPoint)) as [UvPoint, UvPoint, UvPoint];
  const minU = Math.min(...normalized.map((point) => point[0]));
  const maxU = Math.max(...normalized.map((point) => point[0]));
  const minV = Math.min(...normalized.map((point) => point[1]));
  const maxV = Math.max(...normalized.map((point) => point[1]));
  const copies: Array<[UvPoint, UvPoint, UvPoint]> = [];
  for (let tileX = Math.floor(minU) - 1; tileX <= Math.floor(maxU) + 1; tileX += 1) {
    for (let tileY = Math.floor(minV) - 1; tileY <= Math.floor(maxV) + 1; tileY += 1) {
      const shifted = normalized.map(([u, v]) => [u - tileX, v - tileY] as UvPoint) as [UvPoint, UvPoint, UvPoint];
      if (Math.max(...shifted.map((point) => point[0])) < 0 || Math.min(...shifted.map((point) => point[0])) > 1) continue;
      if (Math.max(...shifted.map((point) => point[1])) < 0 || Math.min(...shifted.map((point) => point[1])) > 1) continue;
      copies.push(shifted.map(([u, v]) => [u * width, (flipV ? 1 - v : v) * height] as UvPoint) as [UvPoint, UvPoint, UvPoint]);
    }
  }
  return copies;
}

/**
 * Reprojects artwork painted on the user-friendly packed livery template back
 * onto the vehicle's original GTA UV coordinates. This is what makes the
 * organized template usable in-game instead of being only a visual mock-up.
 */
export function bakePackedArtworkToRawUv(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  artwork: CanvasImageSource,
  options: { size?: number; width?: number; height?: number; artworkWidth: number; artworkHeight: number; padding?: number; wrap?: boolean; flipV?: boolean; showLabels?: boolean; artworkWrap?: boolean },
) {
  const { artworkWidth, artworkHeight, padding = 0.05, wrap = true, flipV = true, showLabels = true, artworkWrap = wrap } = options;
  const width = Math.max(1, Math.round(options.width ?? options.size ?? 1024));
  const height = Math.max(1, Math.round(options.height ?? options.size ?? width));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);

  const placements = packedPlacements(meshes, artworkWidth, padding, showLabels, artworkWrap);
  for (const item of placements) {
    const mesh = item.mesh;
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const vertexIndices = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const rawPoints: UvPoint[] = [];
      const packedPoints: UvPoint[] = [];
      let valid = true;
      for (const vertexIndex of vertexIndices) {
        const uvIndex = vertexIndex * 2;
        let u = mesh.uvs[uvIndex];
        let v = mesh.uvs[uvIndex + 1];
        if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
        rawPoints.push([u, v]);
        if (artworkWrap) { u = wrapUvCoordinate(u); v = wrapUvCoordinate(v); }
        const nx = (u - item.minU) / Math.max(EPSILON, item.width);
        const ny = (v - item.minV) / Math.max(EPSILON, item.height);
        packedPoints.push([item.sourceX + nx * item.sourceWidth, (item.sourceY + ny * item.sourceHeight) * artworkHeight / artworkWidth]);
      }
      if (!valid || rawPoints.length !== 3 || packedPoints.length !== 3) continue;
      for (const destination of rawUvTriangleDestinations(rawPoints as [UvPoint, UvPoint, UvPoint], width, height, wrap, flipV)) {
        drawImageTriangle(context, artwork, packedPoints as [UvPoint, UvPoint, UvPoint], destination, artworkWidth, artworkHeight);
      }
    }
  }
}

export type VehicleSmartUvOptions = {
  size: number;
  lineColor?: string;
  background?: "transparent" | "dark" | "light";
  maxTriangles?: number;
  fill?: boolean;
};

type AxisIndex = 0 | 1 | 2;
type VehicleProjectionZone = "top" | "left" | "right" | "front" | "rear";

type VehicleAxes = {
  length: AxisIndex;
  width: AxisIndex;
  height: AxisIndex;
  mins: [number, number, number];
  maxs: [number, number, number];
  centers: [number, number, number];
};

type VehicleProjectedTriangle = {
  mesh: ParsedMesh;
  vertexIndices: [number, number, number];
  zone: VehicleProjectionZone;
  template: [UvPoint, UvPoint, UvPoint];
};

const VEHICLE_ZONES: Record<VehicleProjectionZone, { x: number; y: number; w: number; h: number; mirrorX?: boolean }> = {
  top:   { x: 0.22, y: 0.035, w: 0.56, h: 0.34 },
  left:  { x: 0.035, y: 0.39, w: 0.455, h: 0.30 },
  right: { x: 0.51, y: 0.39, w: 0.455, h: 0.30, mirrorX: true },
  rear:  { x: 0.055, y: 0.735, w: 0.385, h: 0.22 },
  front: { x: 0.56, y: 0.735, w: 0.385, h: 0.22, mirrorX: true },
};

function vehicleAxes(meshes: ParsedMesh[]): VehicleAxes {
  const mins: [number, number, number] = [Infinity, Infinity, Infinity];
  const maxs: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
      for (let axis = 0 as AxisIndex; axis < 3; axis = (axis + 1) as AxisIndex) {
        const value = mesh.positions[i + axis];
        if (!Number.isFinite(value)) continue;
        mins[axis] = Math.min(mins[axis], value);
        maxs[axis] = Math.max(maxs[axis], value);
      }
    }
  }
  for (let axis = 0 as AxisIndex; axis < 3; axis = (axis + 1) as AxisIndex) {
    if (!Number.isFinite(mins[axis]) || !Number.isFinite(maxs[axis])) {
      mins[axis] = 0;
      maxs[axis] = 1;
    }
  }
  const extents = ([0, 1, 2] as AxisIndex[]).map((axis) => ({ axis, extent: Math.max(EPSILON, maxs[axis] - mins[axis]) }));
  extents.sort((a, b) => b.extent - a.extent);
  const length = extents[0].axis;
  const width = extents[1].axis;
  const height = extents[2].axis;
  const centers: [number, number, number] = [
    (mins[0] + maxs[0]) / 2,
    (mins[1] + maxs[1]) / 2,
    (mins[2] + maxs[2]) / 2,
  ];
  return { length, width, height, mins, maxs, centers };
}

function positionAt(mesh: ParsedMesh, vertexIndex: number): [number, number, number] {
  const base = vertexIndex * 3;
  return [mesh.positions[base] || 0, mesh.positions[base + 1] || 0, mesh.positions[base + 2] || 0];
}

function triangleZone(mesh: ParsedMesh, tri: [number, number, number], axes: VehicleAxes): VehicleProjectionZone {
  const a = positionAt(mesh, tri[0]);
  const b = positionAt(mesh, tri[1]);
  const c = positionAt(mesh, tri[2]);
  const ab: [number, number, number] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac: [number, number, number] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normal: [number, number, number] = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const absLength = Math.abs(normal[axes.length]);
  const absWidth = Math.abs(normal[axes.width]);
  const absHeight = Math.abs(normal[axes.height]);
  const centroid = (a[axes.width] + b[axes.width] + c[axes.width]) / 3;
  const longCentroid = (a[axes.length] + b[axes.length] + c[axes.length]) / 3;

  if (absHeight >= absWidth && absHeight >= absLength) return "top";
  if (absWidth >= absLength) return centroid <= axes.centers[axes.width] ? "left" : "right";
  return longCentroid <= axes.centers[axes.length] ? "rear" : "front";
}

function normalizeAxis(value: number, axis: AxisIndex, axes: VehicleAxes) {
  return (value - axes.mins[axis]) / Math.max(EPSILON, axes.maxs[axis] - axes.mins[axis]);
}

function templatePointForPosition(position: [number, number, number], zone: VehicleProjectionZone, axes: VehicleAxes, size: number): UvPoint {
  const box = VEHICLE_ZONES[zone];
  let u = 0.5;
  let v = 0.5;
  if (zone === "top") {
    u = normalizeAxis(position[axes.width], axes.width, axes);
    v = 1 - normalizeAxis(position[axes.length], axes.length, axes);
  } else if (zone === "left" || zone === "right") {
    u = normalizeAxis(position[axes.length], axes.length, axes);
    v = 1 - normalizeAxis(position[axes.height], axes.height, axes);
  } else {
    u = normalizeAxis(position[axes.width], axes.width, axes);
    v = 1 - normalizeAxis(position[axes.height], axes.height, axes);
  }
  if (box.mirrorX) u = 1 - u;
  const inset = 0.035;
  u = inset + clamp01(u) * (1 - inset * 2);
  v = inset + clamp01(v) * (1 - inset * 2);
  return [(box.x + u * box.w) * size, (box.y + v * box.h) * size];
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.5));
}

function build_projectedVehicleTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 240_000) {
  const valid = meshes.filter((mesh) => mesh.positions.length >= 9 && mesh.indices.length >= 3 && meshHasUsableUv(mesh));
  const axes = vehicleAxes(valid);
  const totalTriangles = valid.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
  const step = Math.max(1, Math.ceil(totalTriangles / Math.max(1, maxTriangles)));
  const output: VehicleProjectedTriangle[] = [];
  let triangleIndex = 0;
  for (const mesh of valid) {
    for (let i = 0; i + 2 < mesh.indices.length; i += 3, triangleIndex += 1) {
      if (triangleIndex % step !== 0) continue;
      const tri: [number, number, number] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      if (tri.some((vertex) => vertex * 3 + 2 >= mesh.positions.length || vertex * 2 + 1 >= mesh.uvs.length)) continue;
      const zone = triangleZone(mesh, tri, axes);
      const template = tri.map((vertex) => templatePointForPosition(positionAt(mesh, vertex), zone, axes, size)) as [UvPoint, UvPoint, UvPoint];
      output.push({ mesh, vertexIndices: tri, zone, template });
    }
  }
  return { axes, triangles: output };
}


type VehiclePartProjectedTriangle = {
  mesh: ParsedMesh;
  vertexIndices: [number, number, number];
  template: [UvPoint, UvPoint, UvPoint];
};

function build_projectedVehiclePartTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 260_000) {
  const valid = meshes.filter((mesh) => mesh.positions.length >= 9 && mesh.indices.length >= 3 && meshHasUsableUv(mesh));
  const axes = vehicleAxes(valid);
  // For one isolated vehicle part, the two largest spatial axes produce a
  // readable orthographic template: doors become side views, roofs/hoods top
  // views, bumpers front/rear views. This intentionally ignores the source UV
  // chaos and only uses the raw UV again when artwork is baked back.
  const xAxis = axes.length;
  const yAxis = axes.width;
  const margin = 0.055;
  const totalTriangles = valid.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
  const step = Math.max(1, Math.ceil(totalTriangles / Math.max(1, maxTriangles)));
  const output: VehiclePartProjectedTriangle[] = [];
  let triangleIndex = 0;
  for (const mesh of valid) {
    for (let i = 0; i + 2 < mesh.indices.length; i += 3, triangleIndex += 1) {
      if (triangleIndex % step !== 0) continue;
      const tri: [number, number, number] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      if (tri.some((vertex) => vertex * 3 + 2 >= mesh.positions.length || vertex * 2 + 1 >= mesh.uvs.length)) continue;
      const template = tri.map((vertex) => {
        const position = positionAt(mesh, vertex);
        const nx = normalizeAxis(position[xAxis], xAxis, axes);
        const ny = normalizeAxis(position[yAxis], yAxis, axes);
        return [
          (margin + clamp01(nx) * (1 - margin * 2)) * size,
          (margin + (1 - clamp01(ny)) * (1 - margin * 2)) * size,
        ] as UvPoint;
      }) as [UvPoint, UvPoint, UvPoint];
      output.push({ mesh, vertexIndices: tri, template });
    }
  }
  return output;
}

/**
 * Creates a clean, full-canvas UV-like template for the currently selected
 * vehicle part from its 3D geometry. Unlike raw UV packing, this remains useful
 * even when the GTA UV islands are scattered or overlap heavily.
 */
export function drawVehiclePartUvTemplate(canvas: HTMLCanvasElement, meshes: ParsedMesh[], options: VehicleSmartUvOptions) {
  const { size, lineColor = "#e9ecef", background = "transparent", maxTriangles = 260_000, fill = true } = options;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, size, size);
  if (background !== "transparent") {
    context.fillStyle = background === "dark" ? "#0b0d0f" : "#f6f6f3";
    context.fillRect(0, 0, size, size);
  }
  const triangles = projectedVehiclePartTriangles(meshes, size, maxTriangles);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.strokeStyle = lineColor;
  context.lineWidth = Math.max(0.8, size / 1800);
  if (fill) context.fillStyle = background === "light" ? "rgba(15,18,20,.055)" : "rgba(255,255,255,.085)";
  let batch = 0;
  context.beginPath();
  for (const item of triangles) {
    const [a, b, c] = item.template;
    context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); context.lineTo(c[0], c[1]); context.closePath();
    batch += 1;
    if (batch >= 3500) {
      if (fill) context.fill();
      context.stroke();
      context.beginPath();
      batch = 0;
    }
  }
  if (fill) context.fill();
  context.stroke();
}

/** Reprojects a selected-part geometry template back into its exact GTA UV. */
export function bakeVehiclePartArtworkToRawUv(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  artwork: CanvasImageSource,
  options: { width: number; height: number; artworkWidth: number; artworkHeight: number; wrap?: boolean; maxTriangles?: number },
) {
  const { width, height, artworkWidth, artworkHeight, wrap = true, maxTriangles = 1_000_000 } = options;
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  const triangles = projectedVehiclePartTriangles(meshes, artworkWidth, maxTriangles);
  for (const item of triangles) {
    const rawUv: UvPoint[] = [];
    let valid = true;
    for (const vertexIndex of item.vertexIndices) {
      const uvIndex = vertexIndex * 2;
      const u = item.mesh.uvs[uvIndex];
      const v = item.mesh.uvs[uvIndex + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
      rawUv.push([u, v]);
    }
    if (!valid || rawUv.length !== 3) continue;
    const source = item.template.map(([x, y]) => [x, y * (artworkHeight / artworkWidth)] as UvPoint) as [UvPoint, UvPoint, UvPoint];
    for (const destination of rawUvTriangleDestinations(rawUv as [UvPoint, UvPoint, UvPoint], canvas.width, canvas.height, wrap, true)) {
      drawImageTriangle(context, artwork, source, destination, artworkWidth, artworkHeight);
    }
  }
}

/**
 * Estimates how hard the source vehicle UV is to paint directly. This is a
 * local heuristic, not a remote ML model. High seam/jump/out-of-range density
 * triggers the ATLAS Smart UV view automatically in Vehicle Workshop → Livery.
 */
export function vehicleUvMessiness(meshes: ParsedMesh[]) {
  let triangles = 0;
  let jumpEdges = 0;
  let outOfRange = 0;
  let uvSamples = 0;
  let tinyTriangles = 0;
  for (const mesh of meshes.filter(meshHasUsableUv)) {
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const ids = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const points: UvPoint[] = [];
      let valid = true;
      for (const vertex of ids) {
        const index = vertex * 2;
        const u = mesh.uvs[index];
        const v = mesh.uvs[index + 1];
        if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
        if (u < 0 || u > 1 || v < 0 || v > 1) outOfRange += 1;
        uvSamples += 1;
        points.push([wrapUvCoordinate(u), wrapUvCoordinate(v)]);
      }
      if (!valid) continue;
      triangles += 1;
      const edges: Array<[UvPoint, UvPoint]> = [[points[0], points[1]], [points[1], points[2]], [points[2], points[0]]];
      for (const [a, b] of edges) {
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.48) jumpEdges += 1;
      }
      const area = Math.abs(
        points[0][0] * (points[1][1] - points[2][1]) +
        points[1][0] * (points[2][1] - points[0][1]) +
        points[2][0] * (points[0][1] - points[1][1])
      ) / 2;
      if (area < 0.000002) tinyTriangles += 1;
    }
  }
  if (!triangles) return 0;
  const seamScore = Math.min(45, (jumpEdges / Math.max(1, triangles * 3)) * 170);
  const rangeScore = Math.min(25, (outOfRange / Math.max(1, uvSamples)) * 120);
  const tinyScore = Math.min(20, (tinyTriangles / triangles) * 80);
  const meshScore = Math.min(10, Math.max(0, meshes.length - 2) * 1.5);
  return Math.round(Math.min(100, seamScore + rangeScore + tinyScore + meshScore));
}

/**
 * Draws a vehicle-friendly template from the 3D geometry itself. Panels are
 * projected into top/left/right/front/rear zones, which produces a template
 * closer to familiar car livery sheets even when the original UV is chaotic.
 */
export function drawSmartVehicleUvTemplate(canvas: HTMLCanvasElement, meshes: ParsedMesh[], options: VehicleSmartUvOptions) {
  const {
    size,
    lineColor = "#e9ecef",
    background = "transparent",
    maxTriangles = 240_000,
    fill = true,
  } = options;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, size, size);
  if (background !== "transparent") {
    context.fillStyle = background === "dark" ? "#0b0d0f" : "#f6f6f3";
    context.fillRect(0, 0, size, size);
  }

  const projected = projectedVehicleTriangles(meshes, size, maxTriangles);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.strokeStyle = lineColor;
  context.lineWidth = Math.max(0.7, size / 2100);
  if (fill) context.fillStyle = background === "light" ? "rgba(15,18,20,.045)" : "rgba(255,255,255,.08)";

  let batch = 0;
  context.beginPath();
  for (const item of projected.triangles) {
    const [a, b, c] = item.template;
    context.moveTo(a[0], a[1]);
    context.lineTo(b[0], b[1]);
    context.lineTo(c[0], c[1]);
    context.closePath();
    batch += 1;
    if (batch >= 3500) {
      if (fill) context.fill();
      context.stroke();
      context.beginPath();
      batch = 0;
    }
  }
  if (fill) context.fill();
  context.stroke();

  const labels: Array<[VehicleProjectionZone, string]> = [["top", "TOP / ROOF"], ["left", "LEFT SIDE"], ["right", "RIGHT SIDE"], ["rear", "REAR"], ["front", "FRONT"]];
  context.save();
  context.font = `600 ${Math.max(10, size / 120)}px Inter, Arial, sans-serif`;
  context.textAlign = "left";
  context.textBaseline = "top";
  context.fillStyle = background === "light" ? "rgba(20,20,20,.45)" : "rgba(255,255,255,.42)";
  for (const [zone, label] of labels) {
    const box = VEHICLE_ZONES[zone];
    context.fillText(label, box.x * size, Math.max(2, (box.y - 0.022) * size));
  }
  context.restore();
}

/**
 * Converts artwork painted on the Smart Vehicle UV template back to the exact
 * original GTA UVs triangle-by-triangle. The YFT's UV layout is not changed,
 * so the exported texture remains compatible with the rest of the vehicle.
 */
export function bakeSmartVehicleArtworkToRawUv(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  artwork: CanvasImageSource,
  options: { size?: number; width?: number; height?: number; artworkWidth: number; artworkHeight: number; wrap?: boolean; maxTriangles?: number; includeMeshIds?: Set<string> | string[] },
) {
  const { artworkWidth, artworkHeight, wrap = true, maxTriangles = 1_000_000, includeMeshIds } = options;
  const width = Math.max(1, Math.round(options.width ?? options.size ?? 1024));
  const height = Math.max(1, Math.round(options.height ?? options.size ?? width));
  const allowedMeshes = includeMeshIds ? (includeMeshIds instanceof Set ? includeMeshIds : new Set(includeMeshIds)) : null;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);

  const projected = projectedVehicleTriangles(meshes, artworkWidth, maxTriangles);
  for (const item of projected.triangles) {
    if (allowedMeshes && !allowedMeshes.has(item.mesh.id)) continue;
    const rawUv: UvPoint[] = [];
    let valid = true;
    for (const vertexIndex of item.vertexIndices) {
      const uvIndex = vertexIndex * 2;
      const u = item.mesh.uvs[uvIndex];
      const v = item.mesh.uvs[uvIndex + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
      rawUv.push([u, v]);
    }
    if (!valid || rawUv.length !== 3) continue;
    const source = item.template.map(([x, y]) => [x, y * (artworkHeight / artworkWidth)] as UvPoint) as [UvPoint, UvPoint, UvPoint];
    for (const destination of rawUvTriangleDestinations(rawUv as [UvPoint, UvPoint, UvPoint], width, height, wrap, true)) {
      drawImageTriangle(context, artwork, source, destination, artworkWidth, artworkHeight);
    }
  }
}

export type ClothingCategory = "frente" | "costas" | "manga_esq" | "manga_dir" | "gola" | "outro";

export type ClothingUvMode = "raw" | "part" | "full" | "smart";

type ClothingAxisIndex = 0 | 1 | 2;

type ClothingAxes = {
  width: ClothingAxisIndex;
  height: ClothingAxisIndex;
  depth: ClothingAxisIndex;
  mins: [number, number, number];
  maxs: [number, number, number];
  centers: [number, number, number];
};

const CLOTHING_ZONES: Record<ClothingCategory, { x: number; y: number; w: number; h: number; mirrorX?: boolean; label: string }> = {
  frente:     { x: 0.28, y: 0.06, w: 0.44, h: 0.55, label: "FRENTE" },
  costas:     { x: 0.28, y: 0.63, w: 0.44, h: 0.33, label: "COSTAS" },
  manga_esq:  { x: 0.03, y: 0.08, w: 0.22, h: 0.50, label: "MANGA ESQ." },
  manga_dir:  { x: 0.75, y: 0.08, w: 0.22, h: 0.50, mirrorX: true, label: "MANGA DIR." },
  gola:       { x: 0.28, y: 0.01, w: 0.44, h: 0.04, label: "GOLA" },
  outro:      { x: 0.02, y: 0.70, w: 0.24, h: 0.28, label: "NÃO CLASSIFICADO" },
};

function clothingAxes(meshes: ParsedMesh[]): ClothingAxes {
  const mins: [number, number, number] = [Infinity, Infinity, Infinity];
  const maxs: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
      for (let axis = 0 as ClothingAxisIndex; axis < 3; axis = (axis + 1) as ClothingAxisIndex) {
        const value = mesh.positions[i + axis];
        if (!Number.isFinite(value)) continue;
        mins[axis] = Math.min(mins[axis], value);
        maxs[axis] = Math.max(maxs[axis], value);
      }
    }
  }
  for (let axis = 0 as ClothingAxisIndex; axis < 3; axis = (axis + 1) as ClothingAxisIndex) {
    if (!Number.isFinite(mins[axis]) || !Number.isFinite(maxs[axis])) {
      mins[axis] = 0;
      maxs[axis] = 1;
    }
  }
  const extents = ([0, 1, 2] as ClothingAxisIndex[]).map((axis) => ({ axis, extent: Math.max(EPSILON, maxs[axis] - mins[axis]) }));
  extents.sort((a, b) => b.extent - a.extent);
  const height = extents[0].axis;
  const width = extents[1].axis;
  const depth = extents[2].axis;
  const centers: [number, number, number] = [
    (mins[0] + maxs[0]) / 2,
    (mins[1] + maxs[1]) / 2,
    (mins[2] + maxs[2]) / 2,
  ];
  return { width, height, depth, mins, maxs, centers };
}

export function classifyClothingPart(mesh: ParsedMesh): ClothingCategory {
  const name = `${mesh.name || ""} ${mesh.materialName || ""} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")}`.toLowerCase();

  if (/(gola|collar|neck|gola_)/.test(name)) return "gola";
  if (/(mang|sleeve|arm|braco|bracosleeve)/.test(name)) {
    if (/(esq|left|(?:^|_)l(?:_|$))/.test(name)) return "manga_esq";
    if (/(dir|right|(?:^|_)r(?:_|$))/.test(name)) return "manga_dir";
  }
  if (/(frente|front|chest|peito|torso_front)/.test(name)) return "frente";
  if (/(costas|back|rear|traseiro|torso_back)/.test(name)) return "costas";

  if (mesh.positions.length < 9) return "outro";
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let sumX = 0, sumY = 0, sumZ = 0, count = 0;
  let avgNx = 0, avgNy = 0, avgNz = 0;
  const normals = mesh.normals;

  const step = Math.max(1, Math.floor(mesh.positions.length / 512 / 3)) * 3;
  for (let i = 0; i + 2 < mesh.positions.length; i += step) {
    const x = mesh.positions[i];
    const y = mesh.positions[i + 1];
    const z = mesh.positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    sumX += x; sumY += y; sumZ += z; count += 1;
    if (normals && i + 2 < normals.length) {
      avgNx += normals[i] || 0;
      avgNy += normals[i + 1] || 0;
      avgNz += normals[i + 2] || 0;
    }
  }

  if (!count) return "outro";
  const cx = sumX / count;
  const cy = sumY / count;
  const cz = sumZ / count;
  const w = maxX - minX;
  const h = maxY - minY;
  const d = maxZ - minZ;

  if (h < Math.max(w, d) * 0.25 && w > Math.max(h, d) * 0.5) return "gola";

  const isThin = Math.min(w, h, d) < Math.max(w, h, d) * 0.22;
  if (isThin && w > h * 0.5 && h > w * 0.3) {
    const leftTally = /(esq|left|le|_l\b|_l_)/.test(name) ? 1 : 0;
    const rightTally = /(dir|right|rd|_r\b|_r_)/.test(name) ? 1 : 0;
    if (leftTally > rightTally) return "manga_esq";
    if (rightTally > leftTally) return "manga_dir";
    if (normals?.length) {
      const mag = Math.max(EPSILON, Math.hypot(avgNx, avgNy, avgNz));
      if ((avgNx / mag) < -0.15) return "manga_esq";
      if ((avgNx / mag) > 0.15) return "manga_dir";
    }
    if (cx < 0) return "manga_esq";
    if (cx > 0) return "manga_dir";
  }

  if (normals?.length) {
    const mag = Math.max(EPSILON, Math.hypot(avgNx, avgNy, avgNz));
    const frontish = (avgNz / mag) > 0.15 || (avgNy / mag) > 0.1;
    const backish = (avgNz / mag) < -0.15 || (avgNy / mag) < -0.1;
    if (frontish && !backish) return "frente";
    if (backish && !frontish) return "costas";
  }

  return "outro";
}

type ClothingProjectedTriangle = {
  mesh: ParsedMesh;
  vertexIndices: [number, number, number];
  category: ClothingCategory;
  template: [UvPoint, UvPoint, UvPoint];
};

function normalizeClothingAxis(value: number, axis: ClothingAxisIndex, axes: ClothingAxes) {
  return (value - axes.mins[axis]) / Math.max(EPSILON, axes.maxs[axis] - axes.mins[axis]);
}

function clothingPositionAt(mesh: ParsedMesh, vertexIndex: number): [number, number, number] {
  const base = vertexIndex * 3;
  return [mesh.positions[base] || 0, mesh.positions[base + 1] || 0, mesh.positions[base + 2] || 0];
}

function clothingTemplatePoint(position: [number, number, number], category: ClothingCategory, axes: ClothingAxes, size: number): UvPoint {
  const box = CLOTHING_ZONES[category];
  let u = 0.5;
  let v = 0.5;
  switch (category) {
    case "frente":
    case "costas":
      u = normalizeClothingAxis(position[axes.width], axes.width, axes);
      v = 1 - normalizeClothingAxis(position[axes.height], axes.height, axes);
      break;
    case "manga_esq":
    case "manga_dir":
      u = 1 - normalizeClothingAxis(position[axes.height], axes.height, axes);
      v = 1 - normalizeClothingAxis(position[axes.depth], axes.depth, axes);
      break;
    case "gola":
      u = normalizeClothingAxis(position[axes.width], axes.width, axes);
      v = normalizeClothingAxis(position[axes.depth], axes.depth, axes);
      break;
    default:
      u = normalizeClothingAxis(position[axes.width], axes.width, axes);
      v = normalizeClothingAxis(position[axes.height], axes.height, axes);
      break;
  }
  if (box.mirrorX) u = 1 - u;
  const inset = category === "gola" ? 0.08 : 0.05;
  u = inset + clamp01(u) * (1 - inset * 2);
  v = inset + clamp01(v) * (1 - inset * 2);
  return [(box.x + u * box.w) * size, (box.y + v * box.h) * size];
}

const clothingIslandCache = new WeakMap<ParsedMesh, ParsedMesh[]>();

/** Connect faces only across edges with the same positions AND original UVs.
 * This keeps material boundaries and UV seams separate without editing source buffers. */
export function clothingUvIslands(mesh: ParsedMesh): ParsedMesh[] {
  const cached = clothingIslandCache.get(mesh);
  if (cached) return cached;
  const count = Math.floor(mesh.indices.length / 3);
  const parent = Int32Array.from({ length: count }, (_, index) => index);
  const find = (value: number): number => {
    while (parent[value] !== value) { parent[value] = parent[parent[value]]; value = parent[value]; }
    return value;
  };
  const edges = new Map<string, number>();
  const vertexKeys = new Map<number, string>();
  const keyFor = (index: number) => {
    let key = vertexKeys.get(index);
    if (key === undefined) {
      key = [mesh.positions[index * 3], mesh.positions[index * 3 + 1], mesh.positions[index * 3 + 2], mesh.uvs[index * 2], mesh.uvs[index * 2 + 1]].map(value => Math.round(value * 1e6)).join(",");
      vertexKeys.set(index, key);
    }
    return key;
  };
  for (let face = 0; face < count; face++) {
    const keys = [0, 1, 2].map(corner => keyFor(mesh.indices[face * 3 + corner]));
    for (let corner = 0; corner < 3; corner++) {
      const a = keys[corner], b = keys[(corner + 1) % 3];
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const other = edges.get(key);
      if (other !== undefined) parent[find(face)] = find(other);
      else edges.set(key, face);
    }
  }
  const groups = new Map<number, number[]>();
  for (let face = 0; face < count; face++) {
    const root = find(face);
    const list = groups.get(root) || [];
    list.push(mesh.indices[face * 3], mesh.indices[face * 3 + 1], mesh.indices[face * 3 + 2]);
    groups.set(root, list);
  }
  const islands = [...groups.values()].map((indices, island) => {
    const remap = new Map<number, number>();
    const positions: number[] = [], uvs: number[] = [], normals: number[] = [];
    const compact = indices.map(index => {
      let local = remap.get(index);
      if (local !== undefined) return local;
      local = remap.size; remap.set(index, local);
      positions.push(...mesh.positions.subarray(index * 3, index * 3 + 3));
      uvs.push(...mesh.uvs.subarray(index * 2, index * 2 + 2));
      if (mesh.normals) normals.push(...mesh.normals.subarray(index * 3, index * 3 + 3));
      return local;
    });
    return { ...mesh, name: `${mesh.name} · ilha ${island + 1}`, positions: new Float32Array(positions), uvs: new Float32Array(uvs), normals: mesh.normals ? new Float32Array(normals) : undefined, indices: new Uint32Array(compact) };
  });
  clothingIslandCache.set(mesh, islands);
  return islands;
}

function build_projectedClothingTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 240_000) {
  const valid = meshes.filter(meshHasUsableUv).flatMap(clothingUvIslands);
  const axes = clothingAxes(valid);
  const categories = new Map<string, ClothingCategory>();
  const triangles: ClothingProjectedTriangle[] = [];
  for (const category of Object.keys(CLOTHING_ZONES) as ClothingCategory[]) {
    const members = valid.filter(mesh => classifyClothingPart(mesh) === category);
    const zone = CLOTHING_ZONES[category];
    // UV-based packing preserves every island's topology, including curved and
    // back-facing triangles which disappear in a planar projection.
    for (const placement of packedPlacements(members, size, 0.06, false, false)) {
      const mesh = placement.mesh;
      categories.set(mesh.id, category);
      for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
        const vertexIndices: [number, number, number] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
        const template = vertexIndices.map(vertex => {
          const u = mesh.uvs[vertex * 2], v = mesh.uvs[vertex * 2 + 1];
          const point = packedPoint(placement, u, v);
          return [zone.x * size + point[0] * zone.w, zone.y * size + point[1] * zone.h] as UvPoint;
        }) as [UvPoint, UvPoint, UvPoint];
        triangles.push({ mesh, vertexIndices, category, template });
      }
    }
  }
  return { axes, triangles, categories };
}

export function drawSmartClothingUvTemplate(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  options: { size: number; lineColor?: string; background?: "transparent" | "dark" | "light"; maxTriangles?: number; fill?: boolean; flipV?: boolean },
) {
  const { size, lineColor = "#e9ecef", background = "transparent", maxTriangles = 240_000, fill = true } = options;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, size, size);
  if (background !== "transparent") {
    context.fillStyle = background === "dark" ? "#0b0d0f" : "#f6f6f3";
    context.fillRect(0, 0, size, size);
  }

  const projected = projectedClothingTriangles(meshes, size, maxTriangles);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.strokeStyle = lineColor;
  context.lineWidth = Math.max(0.7, size / 2100);
  if (fill) context.fillStyle = background === "light" ? "rgba(15,18,20,.045)" : "rgba(255,255,255,.08)";

  const catColors: Record<ClothingCategory, string> = {
    frente: background === "light" ? "rgba(255,107,69,.10)" : "rgba(255,107,69,.14)",
    costas: background === "light" ? "rgba(102,126,234,.10)" : "rgba(102,126,234,.14)",
    manga_esq: background === "light" ? "rgba(34,197,94,.10)" : "rgba(34,197,94,.14)",
    manga_dir: background === "light" ? "rgba(34,197,94,.10)" : "rgba(34,197,94,.14)",
    gola: background === "light" ? "rgba(234,179,8,.10)" : "rgba(234,179,8,.14)",
    outro: background === "light" ? "rgba(156,163,175,.10)" : "rgba(156,163,175,.14)",
  };

  const byCategory = new Map<ClothingCategory, ClothingProjectedTriangle[]>();
  for (const item of projected.triangles) {
    const list = byCategory.get(item.category) || [];
    list.push(item);
    byCategory.set(item.category, list);
  }
  for (const [category, list] of byCategory) {
    context.save();
    if (fill) context.fillStyle = catColors[category];
    let batch = 0;
    context.beginPath();
    for (const item of list) {
      const [a, b, c] = item.template;
      context.moveTo(a[0], a[1]);
      context.lineTo(b[0], b[1]);
      context.lineTo(c[0], c[1]);
      context.closePath();
      batch += 1;
      if (batch >= 3500) {
        if (fill) context.fill();
        context.stroke();
        context.beginPath();
        batch = 0;
      }
    }
    if (fill) context.fill();
    context.stroke();
    context.restore();
  }

  context.save();
  context.font = `600 ${Math.max(10, size / 120)}px Inter, Arial, sans-serif`;
  context.textAlign = "left";
  context.textBaseline = "top";
  context.fillStyle = background === "light" ? "rgba(20,20,20,.45)" : "rgba(255,255,255,.42)";
  for (const [category, box] of Object.entries(CLOTHING_ZONES)) {
    const list = byCategory.get(category as ClothingCategory);
    if (!list || !list.length) continue;
    context.fillText(box.label, box.x * size, Math.max(2, (box.y - 0.022) * size));
  }
  context.restore();
}

type ClothingPartProjectedTriangle = {
  mesh: ParsedMesh;
  vertexIndices: [number, number, number];
  template: [UvPoint, UvPoint, UvPoint];
};

function build_projectedClothingPartTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 260_000) {
  const islands = meshes.filter(meshHasUsableUv).flatMap(clothingUvIslands);
  const output: ClothingPartProjectedTriangle[] = [];
  for (const placement of packedPlacements(islands, size, 0.06, false, false)) {
    const mesh = placement.mesh;
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const vertexIndices: [number, number, number] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      const template = vertexIndices.map(vertex => packedPoint(placement, mesh.uvs[vertex * 2], mesh.uvs[vertex * 2 + 1])) as [UvPoint, UvPoint, UvPoint];
      output.push({ mesh, vertexIndices, template });
    }
  }
  return output;
}

export function drawClothingPartUvTemplate(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  options: { size: number; lineColor?: string; background?: "transparent" | "dark" | "light"; maxTriangles?: number; fill?: boolean },
) {
  const { size, lineColor = "#e9ecef", background = "transparent", maxTriangles = 260_000, fill = true } = options;
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, size, size);
  if (background !== "transparent") {
    context.fillStyle = background === "dark" ? "#0b0d0f" : "#f6f6f3";
    context.fillRect(0, 0, size, size);
  }
  const triangles = projectedClothingPartTriangles(meshes, size, maxTriangles);
  context.lineJoin = "round";
  context.lineCap = "round";
  context.strokeStyle = lineColor;
  context.lineWidth = Math.max(0.8, size / 1800);
  if (fill) context.fillStyle = background === "light" ? "rgba(15,18,20,.055)" : "rgba(255,255,255,.085)";
  let batch = 0;
  context.beginPath();
  for (const item of triangles) {
    const [a, b, c] = item.template;
    context.moveTo(a[0], a[1]); context.lineTo(b[0], b[1]); context.lineTo(c[0], c[1]); context.closePath();
    batch += 1;
    if (batch >= 3500) {
      if (fill) context.fill();
      context.stroke();
      context.beginPath();
      batch = 0;
    }
  }
  if (fill) context.fill();
  context.stroke();
}

export function bakeClothingPartArtworkToRawUv(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  artwork: CanvasImageSource,
  options: { width: number; height: number; artworkWidth: number; artworkHeight: number; wrap?: boolean; maxTriangles?: number },
) {
  const { width, height, artworkWidth, artworkHeight, wrap = true, maxTriangles = 1_000_000 } = options;
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  const triangles = projectedClothingPartTriangles(meshes, artworkWidth, maxTriangles);
  for (const item of triangles) {
    const rawUv: UvPoint[] = [];
    let valid = true;
    for (const vertexIndex of item.vertexIndices) {
      const uvIndex = vertexIndex * 2;
      const u = item.mesh.uvs[uvIndex];
      const v = item.mesh.uvs[uvIndex + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
      rawUv.push([u, v]);
    }
    if (!valid || rawUv.length !== 3) continue;
    const source = item.template.map(([x, y]) => [x, y * (artworkHeight / artworkWidth)] as UvPoint) as [UvPoint, UvPoint, UvPoint];
    for (const destination of rawUvTriangleDestinations(rawUv as [UvPoint, UvPoint, UvPoint], canvas.width, canvas.height, wrap, true)) {
      drawImageTriangle(context, artwork, source, destination, artworkWidth, artworkHeight);
    }
  }
}

export function bakeSmartClothingArtworkToRawUv(
  canvas: HTMLCanvasElement,
  meshes: ParsedMesh[],
  artwork: CanvasImageSource,
  options: { size?: number; width?: number; height?: number; artworkWidth: number; artworkHeight: number; wrap?: boolean; maxTriangles?: number; includeMeshIds?: Set<string> | string[] },
) {
  const { artworkWidth, artworkHeight, wrap = true, maxTriangles = 1_000_000, includeMeshIds } = options;
  const width = Math.max(1, Math.round(options.width ?? options.size ?? 1024));
  const height = Math.max(1, Math.round(options.height ?? options.size ?? width));
  const allowedMeshes = includeMeshIds ? (includeMeshIds instanceof Set ? includeMeshIds : new Set(includeMeshIds)) : null;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);

  const projected = projectedClothingTriangles(meshes, artworkWidth, maxTriangles);
  for (const item of projected.triangles) {
    if (allowedMeshes && !allowedMeshes.has(item.mesh.id)) continue;
    const rawUv: UvPoint[] = [];
    let valid = true;
    for (const vertexIndex of item.vertexIndices) {
      const uvIndex = vertexIndex * 2;
      const u = item.mesh.uvs[uvIndex];
      const v = item.mesh.uvs[uvIndex + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v)) { valid = false; break; }
      rawUv.push([u, v]);
    }
    if (!valid || rawUv.length !== 3) continue;
    const source = item.template.map(([x, y]) => [x, y * (artworkHeight / artworkWidth)] as UvPoint) as [UvPoint, UvPoint, UvPoint];
    for (const destination of rawUvTriangleDestinations(rawUv as [UvPoint, UvPoint, UvPoint], width, height, wrap, true)) {
      drawImageTriangle(context, artwork, source, destination, artworkWidth, artworkHeight);
    }
  }
}

const projectedVehicleTrianglesCache = new WeakMap<ParsedMesh[], Map<string, ReturnType<typeof build_projectedVehicleTriangles>>>();
function projectedVehicleTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 240_000) {
  let layouts = projectedVehicleTrianglesCache.get(meshes);
  if (!layouts) { layouts = new Map(); projectedVehicleTrianglesCache.set(meshes, layouts); }
  const key = `${size}:${maxTriangles}`;
  let layout = layouts.get(key);
  if (!layout) {
    layout = build_projectedVehicleTriangles(meshes, size, maxTriangles);
    if (layouts.size >= 4) layouts.clear();
    layouts.set(key, layout);
  }
  return layout;
}

const projectedVehiclePartTrianglesCache = new WeakMap<ParsedMesh[], Map<string, ReturnType<typeof build_projectedVehiclePartTriangles>>>();
function projectedVehiclePartTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 240_000) {
  let layouts = projectedVehiclePartTrianglesCache.get(meshes);
  if (!layouts) { layouts = new Map(); projectedVehiclePartTrianglesCache.set(meshes, layouts); }
  const key = `${size}:${maxTriangles}`;
  let layout = layouts.get(key);
  if (!layout) {
    layout = build_projectedVehiclePartTriangles(meshes, size, maxTriangles);
    if (layouts.size >= 4) layouts.clear();
    layouts.set(key, layout);
  }
  return layout;
}

const projectedClothingTrianglesCache = new WeakMap<ParsedMesh[], Map<string, ReturnType<typeof build_projectedClothingTriangles>>>();
function projectedClothingTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 240_000) {
  let layouts = projectedClothingTrianglesCache.get(meshes);
  if (!layouts) { layouts = new Map(); projectedClothingTrianglesCache.set(meshes, layouts); }
  const key = `${size}:${maxTriangles}`;
  let layout = layouts.get(key);
  if (!layout) {
    layout = build_projectedClothingTriangles(meshes, size, maxTriangles);
    if (layouts.size >= 4) layouts.clear();
    layouts.set(key, layout);
  }
  return layout;
}

const projectedClothingPartTrianglesCache = new WeakMap<ParsedMesh[], Map<string, ReturnType<typeof build_projectedClothingPartTriangles>>>();
function projectedClothingPartTriangles(meshes: ParsedMesh[], size: number, maxTriangles = 240_000) {
  let layouts = projectedClothingPartTrianglesCache.get(meshes);
  if (!layouts) { layouts = new Map(); projectedClothingPartTrianglesCache.set(meshes, layouts); }
  const key = `${size}:${maxTriangles}`;
  let layout = layouts.get(key);
  if (!layout) {
    layout = build_projectedClothingPartTriangles(meshes, size, maxTriangles);
    if (layouts.size >= 4) layouts.clear();
    layouts.set(key, layout);
  }
  return layout;
}
