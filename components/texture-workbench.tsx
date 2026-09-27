"use client";

import JSZip from "jszip";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Circle,
  Copy,
  Crop,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  ImagePlus,
  Layers3,
  Lock,
  MousePointer2,
  PaintBucket,
  Paintbrush,
  Pipette,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  Unlock,
} from "lucide-react";
import { drawUvMap, drawUvMask, wrapUvCoordinate, uvVToCanvasWithFlip } from "@/lib/rage/uv";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";

type BlendMode = "source-over" | "multiply" | "screen" | "overlay" | "lighter" | "soft-light";
export type EditorTool = "paint" | "erase" | "fill" | "eyedropper" | "rect-cut" | "rect-mask" | "move" | "select-box" | "crop" | "mask-brush";
type LayerKind = "bitmap" | "text" | "shape";
type ShapeKind = "rect" | "circle" | "line";
type TextAlignMode = "left" | "center" | "right";

type Layer = {
  id: string;
  name: string;
  canvas: HTMLCanvasElement;
  mask?: HTMLCanvasElement;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  lockAspect: boolean;
  locked?: boolean;
  kind?: LayerKind;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  italic?: boolean;
  textAlign?: TextAlignMode;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shapeKind?: ShapeKind;
  cornerRadius?: number;
};

export type TextureWorkbenchSerializedLayer = {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  lockAspect: boolean;
  locked?: boolean;
  kind?: LayerKind;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  italic?: boolean;
  textAlign?: TextAlignMode;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shapeKind?: ShapeKind;
  cornerRadius?: number;
  file: string;
  maskFile?: string;
  pixelWidth?: number;
  pixelHeight?: number;
};

export type TextureWorkbenchArchive = {
  document: {
    schemaVersion: 1;
    width: number;
    height: number;
    activeId: string | null;
    baseFile?: string;
    uvFlipV?: boolean;
    snapEnabled?: boolean;
    layers: TextureWorkbenchSerializedLayer[];
  };
  files: Array<{ file: string; bytes: Uint8Array }>;
};

export type TextureWorkbenchHandle = {
  exportPng: () => Promise<Blob>;
  exportNormalPng: () => Promise<Blob>;
  exportNormalImageData: (width?: number, height?: number) => ImageData;
  exportImageData: (width?: number, height?: number) => ImageData;
  importImage: (file: File) => void;
  replaceBaseImage: (file: File, preserveUnderlay?: boolean) => void;
  addSolidColor: (color: string, opacity?: number, blend?: BlendMode, maskMeshes?: ParsedMesh[]) => void;
  clear: () => void;
  applyUv: (u: number, v: number, phase?: "start" | "move" | "end") => void;
  getTool: () => EditorTool;
  isDirty: () => boolean;
  exportProjectArchive: () => Promise<TextureWorkbenchArchive>;
  restoreProjectArchive: (archive: TextureWorkbenchArchive) => Promise<void>;
};

type TextureWorkerResponse = { ok: true; rgba: ArrayBuffer } | { ok: false; error: string };

async function decodeTexture(texture: ParsedTexture) {
  const data = texture.data.slice();
  const workerTexture: ParsedTexture = { ...texture, data };
  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    const worker = new Worker(new URL("../workers/texture-decode.worker.ts", import.meta.url), {
      type: "module",
      name: "atlas-texture-workbench",
    });
    const timer = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("Timeout ao decodificar textura."));
    }, 30_000);
    worker.addEventListener(
      "message",
      (event: MessageEvent<TextureWorkerResponse>) => {
        window.clearTimeout(timer);
        worker.terminate();
        const message = event.data;
        if (message.ok) resolve(new Uint8ClampedArray(message.rgba));
        else reject(new Error((message as { ok: false; error: string }).error));
      },
      { once: true },
    );
    worker.addEventListener(
      "error",
      () => {
        window.clearTimeout(timer);
        worker.terminate();
        reject(new Error("Falha ao decodificar textura."));
      },
      { once: true },
    );
    worker.postMessage({ texture: workerTexture }, [data.buffer as ArrayBuffer]);
  });
}

function makeCanvas(width: number, height = width) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Falha ao gerar PNG."))), "image/png"),
  );
}

async function imageCanvasFromBytes(bytes: Uint8Array, width: number, height: number) {
  const blob = new Blob([bytes.slice().buffer], { type: "image/png" });
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return canvas;
  }
  await new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      ctx.drawImage(image, 0, 0, width, height);
      URL.revokeObjectURL(url);
      resolve();
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Falha ao restaurar layer PNG."));
    };
    image.src = url;
  });
  return canvas;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
}

const DEG = Math.PI / 180;

function cloneLayer(layer: Layer): Layer {
  const canvas = makeCanvas(layer.canvas.width, layer.canvas.height);
  canvas.getContext("2d")?.drawImage(layer.canvas, 0, 0);
  const mask = layer.mask ? (() => {
    const m = makeCanvas(layer.mask.width, layer.mask.height);
    m.getContext("2d")?.drawImage(layer.mask, 0, 0);
    return m;
  })() : undefined;
  return { ...layer, canvas, mask };
}

function cloneLayers(layers: Layer[]) {
  return layers.map(cloneLayer);
}

function normalFromCanvas(source: HTMLCanvasElement, depth = 2.2) {
  const output = makeCanvas(source.width, source.height);
  const sourceCtx = source.getContext("2d", { willReadFrequently: true });
  const ctx = output.getContext("2d");
  if (!sourceCtx || !ctx) return output;
  const image = sourceCtx.getImageData(0, 0, source.width, source.height);
  const result = ctx.createImageData(source.width, source.height);
  const alphaAt = (x: number, y: number) =>
    image.data[(clamp(y, 0, source.height - 1) * source.width + clamp(x, 0, source.width - 1)) * 4 + 3] / 255;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const dx = alphaAt(x + 1, y) - alphaAt(x - 1, y);
      const dy = alphaAt(x, y + 1) - alphaAt(x, y - 1);
      let nx = -dx * depth;
      let ny = -dy * depth;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * source.width + x) * 4;
      result.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      result.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      result.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      result.data[i + 3] = Math.round(alphaAt(x, y) * 255);
    }
  }
  ctx.putImageData(result, 0, 0);
  return output;
}

function drawTransformedLayer(ctx: CanvasRenderingContext2D, layer: Layer, width: number, height: number) {
  if (!layer.visible) return;
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.globalCompositeOperation = layer.blend;
  ctx.translate(width / 2 + layer.x * width, height / 2 + layer.y * height);
  ctx.rotate(DEG * layer.rotation);
  ctx.scale(layer.scaleX, layer.scaleY);
  if (layer.mask) {
    const off = makeCanvas(width, height);
    const offCtx = off.getContext("2d");
    if (offCtx) {
      offCtx.drawImage(layer.canvas, 0, 0, width, height);
      offCtx.globalCompositeOperation = "destination-in";
      offCtx.drawImage(layer.mask, 0, 0, width, height);
      ctx.drawImage(off, -width / 2, -height / 2, width, height);
    } else {
      ctx.drawImage(layer.canvas, -width / 2, -height / 2, width, height);
    }
  } else {
    ctx.drawImage(layer.canvas, -width / 2, -height / 2, width, height);
  }
  ctx.restore();
}

function pointToLayerLocal(layer: Layer, x: number, y: number, width: number, height: number) {
  let dx = x - width / 2 - layer.x * width;
  let dy = y - height / 2 - layer.y * height;
  const a = -layer.rotation * DEG;
  const rx = Math.cos(a) * dx - Math.sin(a) * dy;
  const ry = Math.sin(a) * dx + Math.cos(a) * dy;
  dx = rx / (Math.abs(layer.scaleX) < 0.01 ? (layer.scaleX < 0 ? -0.01 : 0.01) : layer.scaleX);
  dy = ry / (Math.abs(layer.scaleY) < 0.01 ? (layer.scaleY < 0 ? -0.01 : 0.01) : layer.scaleY);
  return { x: (dx + width / 2) * layer.canvas.width / width, y: (dy + height / 2) * layer.canvas.height / height };
}

function hexToRgba(hex: string, opacity = 1) {
  const clean = hex.replace("#", "");
  const value = Number.parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255, Math.round(clamp(opacity, 0, 1) * 255)] as const;
}

function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b]
    .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

function floodFill(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  color: readonly [number, number, number, number],
  tolerance = 24,
) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const sx = clamp(Math.floor(x), 0, w - 1);
  const sy = clamp(Math.floor(y), 0, h - 1);
  const image = ctx.getImageData(0, 0, w, h);
  const data = image.data;
  const start = (sy * w + sx) * 4;
  const target = [data[start], data[start + 1], data[start + 2], data[start + 3]];
  if (
    Math.abs(target[0] - color[0]) +
      Math.abs(target[1] - color[1]) +
      Math.abs(target[2] - color[2]) +
      Math.abs(target[3] - color[3]) <
    4
  )
    return;
  const match = (px: number) =>
    Math.abs(data[px] - target[0]) <= tolerance &&
    Math.abs(data[px + 1] - target[1]) <= tolerance &&
    Math.abs(data[px + 2] - target[2]) <= tolerance &&
    Math.abs(data[px + 3] - target[3]) <= tolerance;
  const seen = new Uint8Array(w * h);
  const stack = [sy * w + sx];
  while (stack.length) {
    const p = stack.pop()!;
    if (seen[p]) continue;
    seen[p] = 1;
    const px = p * 4;
    if (!match(px)) continue;
    data[px] = color[0];
    data[px + 1] = color[1];
    data[px + 2] = color[2];
    data[px + 3] = color[3];
    const cx = p % w;
    const cy = (p / w) | 0;
    if (cx > 0) stack.push(p - 1);
    if (cx < w - 1) stack.push(p + 1);
    if (cy > 0) stack.push(p - w);
    if (cy < h - 1) stack.push(p + w);
  }
  ctx.putImageData(image, 0, 0);
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function rerenderProceduralLayer(layer: Layer, width: number, height: number) {
  if (layer.kind !== "text" && layer.kind !== "shape") return;
  const ctx = layer.canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.shadowColor = layer.shadowColor || "transparent";
  ctx.shadowBlur = layer.shadowBlur || 0;
  if (layer.kind === "text") {
    const fontSize = clamp(layer.fontSize ?? Math.round(height * 0.14), 8, Math.max(width, height));
    const fontWeight = layer.fontWeight ?? 800;
    const fontFamily = layer.fontFamily || "Arial";
    const italic = layer.italic ? "italic " : "";
    ctx.font = `${italic}${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.fillStyle = layer.fillColor || "#ffffff";
    ctx.strokeStyle = layer.strokeColor || "#000000";
    ctx.lineWidth = layer.strokeWidth ?? 0;
    ctx.textAlign = (layer.textAlign || "center") as CanvasTextAlign;
    ctx.textBaseline = "middle";
    const lines = (layer.text || "ATLAS").split(/\r?\n/);
    const lineGap = fontSize * 1.12;
    const totalHeight = lineGap * lines.length;
    const baseY = height / 2 - totalHeight / 2 + lineGap / 2;
    const x = layer.textAlign === "left" ? width * 0.16 : layer.textAlign === "right" ? width * 0.84 : width * 0.5;
    lines.forEach((line, index) => {
      const y = baseY + index * lineGap;
      if ((layer.strokeWidth ?? 0) > 0) ctx.strokeText(line, x, y);
      ctx.fillText(line, x, y);
    });
  } else if (layer.kind === "shape") {
    const shapeKind = layer.shapeKind || "rect";
    const fillColor = layer.fillColor || "#ffffff";
    const strokeColor = layer.strokeColor || "#000000";
    const strokeWidth = Math.max(0, layer.strokeWidth ?? 0);
    const padX = width * 0.18;
    const padY = height * 0.24;
    const shapeW = width - padX * 2;
    const shapeH = height - padY * 2;
    ctx.fillStyle = fillColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth;
    if (shapeKind === "rect") {
      drawRoundedRect(ctx, padX, padY, shapeW, shapeH, layer.cornerRadius ?? Math.min(shapeW, shapeH) * 0.08);
    } else if (shapeKind === "circle") {
      ctx.beginPath();
      ctx.ellipse(width / 2, height / 2, shapeW / 2, shapeH / 2, 0, 0, Math.PI * 2);
      ctx.closePath();
    } else {
      ctx.beginPath();
      ctx.moveTo(width * 0.18, height * 0.5);
      ctx.lineTo(width * 0.82, height * 0.5);
    }
    if (shapeKind !== "line") ctx.fill();
    if (strokeWidth > 0 || shapeKind === "line") ctx.stroke();
  }
  ctx.restore();
}

function makeBitmapLayer(id: string, name: string, canvas: HTMLCanvasElement): Layer {
  return {
    id,
    name,
    canvas,
    visible: true,
    opacity: 1,
    blend: "source-over",
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    lockAspect: true,
    kind: "bitmap",
    locked: false,
  };
}

function makeTextLayer(id: string, name: string, width: number, height: number): Layer {
  const layer: Layer = {
    ...makeBitmapLayer(id, name, makeCanvas(width, height)),
    kind: "text",
    text: "ATLAS",
    fontSize: Math.round(height * 0.14),
    fontFamily: "Arial",
    fontWeight: 800,
    italic: false,
    textAlign: "center",
    fillColor: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: 8,
    shadowColor: "#000000",
    shadowBlur: 0,
  };
  rerenderProceduralLayer(layer, width, height);
  return layer;
}

function makeShapeLayer(id: string, name: string, width: number, height: number, shapeKind: ShapeKind): Layer {
  const layer: Layer = {
    ...makeBitmapLayer(id, name, makeCanvas(width, height)),
    kind: "shape",
    shapeKind,
    fillColor: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: shapeKind === "line" ? 24 : 0,
    cornerRadius: Math.round(Math.min(width, height) * 0.05),
    shadowColor: "#000000",
    shadowBlur: 0,
  };
  rerenderProceduralLayer(layer, width, height);
  return layer;
}

function hitTestLayer(layer: Layer, x: number, y: number, width: number, height: number) {
  if (!layer.visible) return false;
  const local = pointToLayerLocal(layer, x, y, width, height);
  if (local.x < 0 || local.y < 0 || local.x >= layer.canvas.width || local.y >= layer.canvas.height) return false;
  const ctx = layer.canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  const pixel = ctx.getImageData(Math.floor(local.x), Math.floor(local.y), 1, 1).data;
  if (layer.mask) {
    const maskAlpha = layer.mask.getContext("2d", { willReadFrequently: true })?.getImageData(Math.floor(local.x), Math.floor(local.y), 1, 1).data[3] ?? 255;
    return pixel[3] * maskAlpha / 255 * layer.opacity > 10;
  }
  return pixel[3] * layer.opacity > 10;
}


function getLayerCorners(layer: Layer, width: number, height: number) {
  const centerX = width / 2 + layer.x * width;
  const centerY = height / 2 + layer.y * height;
  const halfW = (width * layer.scaleX) / 2;
  const halfH = (height * layer.scaleY) / 2;
  const angle = layer.rotation * DEG;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const points = [
    { x: -halfW, y: -halfH },
    { x: halfW, y: -halfH },
    { x: halfW, y: halfH },
    { x: -halfW, y: halfH },
  ];
  return points.map((point) => ({
    x: centerX + point.x * cos - point.y * sin,
    y: centerY + point.x * sin + point.y * cos,
  }));
}

function getLayerBounds(layer: Layer, width: number, height: number) {
  const points = getLayerCorners(layer, width, height);
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
    centerX: (Math.min(...xs) + Math.max(...xs)) / 2,
    centerY: (Math.min(...ys) + Math.max(...ys)) / 2,
    points,
  };
}

function rectsIntersect(a: { minX: number; minY: number; maxX: number; maxY: number }, b: { minX: number; minY: number; maxX: number; maxY: number }) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
export const TextureWorkbench = forwardRef<
  TextureWorkbenchHandle,
  {
    baseTexture?: ParsedTexture;
    meshes?: ParsedMesh[];
    size?: number;
    width?: number;
    height?: number;
    title?: string;
    liveCanvas?: HTMLCanvasElement | null;
    guideCanvas?: HTMLCanvasElement | null;
    baseColor?: string;
    onComposite?: (canvas: HTMLCanvasElement) => void;
    initialDocument?: ImageData | null;
    transparentBase?: boolean;
    layersOnly?: boolean;
    constrainToUv?: boolean;
    compositeThrottleMs?: number;
    uvFlipV?: boolean;
  }
>(
  (
    {
      baseTexture,
      meshes = [],
      size = 1024,
      width,
      height,
      title = "Texture Lab",
      liveCanvas = null,
      guideCanvas = null,
      baseColor = "#22262b",
      onComposite,
      initialDocument = null,
      transparentBase = false,
      layersOnly = false,
      constrainToUv = false,
      compositeThrottleMs = 0,
      uvFlipV = true,
    },
    ref,
  ) => {
    const [canvasDimensions, setCanvasDimensionsInner] = useState({
      width: Math.max(1, Math.round(width ?? size)),
      height: Math.max(1, Math.round(height ?? size)),
    });
    const canvasWidth = canvasDimensions.width;
    const canvasHeight = canvasDimensions.height;
    const canvasMax = Math.max(canvasWidth, canvasHeight);

    const setCanvasDimensions = (newW: number, newH: number) => {
      const w = Math.max(1, Math.round(newW));
      const h = Math.max(1, Math.round(newH));
      setLayers((currentLayers) =>
        currentLayers.map((layer) => {
          const newCanvas = makeCanvas(w, h);
          newCanvas.getContext("2d")?.drawImage(layer.canvas, 0, 0, w, h);
          const newMask = layer.mask ? (() => {
            const m = makeCanvas(w, h);
            m.getContext("2d")?.drawImage(layer.mask, 0, 0, w, h);
            return m;
          })() : undefined;
          const next: Layer = { ...layer, canvas: newCanvas, mask: newMask };
          if (next.kind === "text" || next.kind === "shape") rerenderProceduralLayer(next, w, h);
          return next;
        }),
      );
      setBaseCanvas((prev) => {
        if (!prev) return prev;
        const newBase = makeCanvas(w, h);
        newBase.getContext("2d")?.drawImage(prev, 0, 0, w, h);
        return newBase;
      });
      setCanvasDimensionsInner({ width: w, height: h });
    };

    const displayRef = useRef<HTMLCanvasElement>(null);
    const uvRef = useRef<HTMLCanvasElement | null>(null);
    const dragRef = useRef<{ startX: number; startY: number; layerX: number; layerY: number; layerId: string } | null>(null);
    const rectRef = useRef<{ x: number; y: number } | null>(null);
    const selectionBoxRef = useRef<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);
    const transformHandleRef = useRef<{
      kind: "scale" | "rotate";
      handle: string;
      layerId: string;
      startX: number;
      startY: number;
      startScaleX: number;
      startScaleY: number;
      startRotation: number;
      startCenterX: number;
      startCenterY: number;
    } | null>(null);
    const snapGuideRef = useRef<{ vertical: number[]; horizontal: number[] }>({ vertical: [], horizontal: [] });
    const paintFrameRef = useRef<number | null>(null);
    const paintingRef = useRef(false);
    type HistoryEntry = { layers: Layer[]; base: HTMLCanvasElement | null; width: number; height: number; activeId: string | null };
    const historyRef = useRef<HistoryEntry[]>([]);
    const futureRef = useRef<HistoryEntry[]>([]);
    const dirtyRef = useRef(false);
    const compositeTimerRef = useRef<number | null>(null);
    const pendingCompositeRef = useRef<HTMLCanvasElement | null>(null);

    const [paintRevision, setPaintRevision] = useState(0);
    const [baseCanvas, setBaseCanvas] = useState<HTMLCanvasElement | null>(null);
    const [layers, setLayers] = useState<Layer[]>([]);
    const [activeId, setActiveId] = useState<string | null>(null);
    const [showUv, setShowUv] = useState(true);
    const [uvOpacity, setUvOpacity] = useState(0.55);
    const [brush, setBrush] = useState({ size: 24, color: "#ff6846", opacity: 1 });
    const [tool, setTool] = useState<EditorTool>("paint");
    const [notice, setNotice] = useState("");
    const [historyRevision, setHistoryRevision] = useState(0);
    const [patchDepth, setPatchDepth] = useState(2.2);
    const [snapEnabled, setSnapEnabled] = useState(true);
    const [overlayRevision, setOverlayRevision] = useState(0);
    const [psConnected, setPsConnected] = useState(false);
    const [psAutoSync, setPsAutoSync] = useState(false);

    const projectFileRef = useRef<HTMLInputElement>(null);
    const psFileInputRef = useRef<HTMLInputElement>(null);
    const psHandleRef = useRef<{
      getFile: () => Promise<File>;
      createWritable: () => Promise<{ write: (blob: Blob) => Promise<void>; close: () => Promise<void> }>;
    } | null>(null);
    const psFileStampRef = useRef("");
    const psBusyRef = useRef(false);
    
    const psReplaceModeRef = useRef<"replace" | "layer">("replace");

    const active = useMemo(() => layers.find((layer) => layer.id === activeId), [layers, activeId]);
    const activeRef = useRef<Layer | null>(null);
    activeRef.current = active || null;

    const markDirty = () => {
      dirtyRef.current = true;
    };

    const captureHistory = (): HistoryEntry => {
      const base = baseCanvas ? makeCanvas(baseCanvas.width, baseCanvas.height) : null;
      if (base && baseCanvas) base.getContext("2d")?.drawImage(baseCanvas, 0, 0);
      return { layers: cloneLayers(layers), base, width: canvasWidth, height: canvasHeight, activeId };
    };
    const restoreHistory = (entry: HistoryEntry) => {
      setLayers(cloneLayers(entry.layers));
      setBaseCanvas(entry.base);
      setCanvasDimensionsInner({ width: entry.width, height: entry.height });
      setActiveId(entry.activeId);
    };
    const pushHistory = () => {
      historyRef.current.push(captureHistory());
      if (historyRef.current.length > 24) historyRef.current.shift();
      futureRef.current = [];
      setHistoryRevision((v) => v + 1);
    };

    const undo = () => {
      const previous = historyRef.current.pop();
      if (!previous) return;
      futureRef.current.push(captureHistory());
      restoreHistory(previous);
      setHistoryRevision((v) => v + 1);
      markDirty();
    };

    const redo = () => {
      const next = futureRef.current.pop();
      if (!next) return;
      historyRef.current.push(captureHistory());
      restoreHistory(next);
      setHistoryRevision((v) => v + 1);
      markDirty();
    };

    useEffect(() => {
      historyRef.current = [];
      futureRef.current = [];
      dirtyRef.current = false;
      setHistoryRevision((v) => v + 1);
      setLayers([]);
      setActiveId(null);

      if (initialDocument) {
        const source = makeCanvas(initialDocument.width, initialDocument.height);
        source.getContext("2d")?.putImageData(initialDocument, 0, 0);
        const restored = makeCanvas(canvasWidth, canvasHeight);
        restored.getContext("2d")?.drawImage(source, 0, 0, canvasWidth, canvasHeight);
        setBaseCanvas(restored);
        setNotice("");
        return;
      }

      if (!baseTexture) {
        const blank = makeCanvas(canvasWidth, canvasHeight);
        const blankCtx = blank.getContext("2d");
        if (blankCtx && !transparentBase) {
          blankCtx.fillStyle = baseColor;
          blankCtx.fillRect(0, 0, canvasWidth, canvasHeight);
        }
        setBaseCanvas(blank);
        setNotice("");
        return;
      }

      let cancelled = false;
      void decodeTexture(baseTexture)
        .then((rgba) => {
          if (cancelled) return;
          const canvas = makeCanvas(canvasWidth, canvasHeight);
          const temp = makeCanvas(baseTexture.width, baseTexture.height);
          const ctx = temp.getContext("2d");
          if (!ctx) return;
          const imageData = ctx.createImageData(baseTexture.width, baseTexture.height);
          imageData.data.set(rgba);
          ctx.putImageData(imageData, 0, 0);
          canvas.getContext("2d")?.drawImage(temp, 0, 0, canvasWidth, canvasHeight);
          setBaseCanvas(canvas);
          setNotice("");
        })
        .catch((error) => setNotice(error instanceof Error ? error.message : "Não foi possível abrir a textura."));
      return () => {
        cancelled = true;
      };
    }, [baseTexture, baseColor, initialDocument, transparentBase]);

    useEffect(() => {
      if (guideCanvas) {
        const canvas = makeCanvas(canvasWidth, canvasHeight);
        canvas.getContext("2d")?.drawImage(guideCanvas, 0, 0, canvasWidth, canvasHeight);
        uvRef.current = canvas;
        return;
      }
      if (!meshes.length) {
        uvRef.current = null;
        return;
      }
      const tempSize = Math.max(256, Math.min(4096, canvasMax));
      const square = makeCanvas(tempSize);
      drawUvMap(square, meshes, {
        size: tempSize,
        background: "transparent",
        grid: false,
        lineColor: "#6cf5d0",
        maxTriangles: 90_000,
        wrap: true,
        flipV: uvFlipV,
      });
      const canvas = makeCanvas(canvasWidth, canvasHeight);
      canvas.getContext("2d")?.drawImage(square, 0, 0, canvasWidth, canvasHeight);
      uvRef.current = canvas;
    }, [meshes, canvasWidth, canvasHeight, canvasMax, guideCanvas, uvFlipV]);

    const regionMask = useMemo(() => {
      if (!constrainToUv || !meshes.length) return null;
      const square = makeCanvas(canvasMax);
      drawUvMask(square, meshes, { size: canvasMax, wrap: true, flipV: uvFlipV, maxTriangles: Number.MAX_SAFE_INTEGER });
      const mask = makeCanvas(canvasWidth, canvasHeight);
      mask.getContext("2d")?.drawImage(square, 0, 0, canvasWidth, canvasHeight);
      return mask;
    }, [constrainToUv, meshes, canvasWidth, canvasHeight, canvasMax, uvFlipV]);

    const composite = () => {
      const output = makeCanvas(canvasWidth, canvasHeight);
      const ctx = output.getContext("2d");
      if (!ctx) return output;
      if (baseCanvas) ctx.drawImage(baseCanvas, 0, 0, canvasWidth, canvasHeight);
      for (const layer of layers) drawTransformedLayer(ctx, layer, canvasWidth, canvasHeight);
      if (regionMask) {
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(regionMask, 0, 0);
        ctx.globalCompositeOperation = "destination-over";
        if (baseCanvas) ctx.drawImage(baseCanvas, 0, 0, canvasWidth, canvasHeight);
        ctx.globalCompositeOperation = "source-over";
      }
      return output;
    };

    type HandlePos = { handle: string; x: number; y: number; kind: "scale" | "rotate" };

    const getHandles = (layer: Layer): HandlePos[] => {
      const bounds = getLayerBounds(layer, canvasWidth, canvasHeight);
      const { points, centerX, centerY } = bounds;
      const midT = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      const midR = { x: (points[1].x + points[2].x) / 2, y: (points[1].y + points[2].y) / 2 };
      const midB = { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 };
      const midL = { x: (points[3].x + points[0].x) / 2, y: (points[3].y + points[0].y) / 2 };
      const angle = layer.rotation * DEG;
      const dist = 42;
      const rotate = {
        x: midT.x - Math.sin(angle) * dist,
        y: midT.y - Math.cos(angle) * dist,
      };
      void centerX; void centerY;
      return [
        { handle: "tl", x: points[0].x, y: points[0].y, kind: "scale" },
        { handle: "tr", x: points[1].x, y: points[1].y, kind: "scale" },
        { handle: "br", x: points[2].x, y: points[2].y, kind: "scale" },
        { handle: "bl", x: points[3].x, y: points[3].y, kind: "scale" },
        { handle: "mt", x: midT.x, y: midT.y, kind: "scale" },
        { handle: "mr", x: midR.x, y: midR.y, kind: "scale" },
        { handle: "mb", x: midB.x, y: midB.y, kind: "scale" },
        { handle: "ml", x: midL.x, y: midL.y, kind: "scale" },
        { handle: "rot", x: rotate.x, y: rotate.y, kind: "rotate" },
      ];
    };

    const drawHandle = (ctx: CanvasRenderingContext2D, x: number, y: number, isRotate = false) => {
      ctx.save();
      ctx.fillStyle = "#0f1316";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      if (isRotate) {
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = "#6cf5d0";
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.rect(x - 5, y - 5, 10, 10);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    };

    const drawOverlay = (ctx: CanvasRenderingContext2D) => {
      if (active && tool === "move") {
        const { points, centerX, centerY } = getLayerBounds(active, canvasWidth, canvasHeight);
        const handles = getHandles(active);
        ctx.save();
        ctx.strokeStyle = "#ff8d6f";
        ctx.setLineDash([9, 7]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        points.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        const rotHandle = handles.find((h) => h.handle === "rot");
        if (rotHandle) {
          const midT = handles.find((h) => h.handle === "mt");
          if (midT) {
            ctx.strokeStyle = "rgba(255,141,111,.6)";
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(midT.x, midT.y);
            ctx.lineTo(rotHandle.x, rotHandle.y);
            ctx.stroke();
          }
        }
        handles.forEach((h) => drawHandle(ctx, h.x, h.y, h.kind === "rotate"));
        ctx.strokeStyle = "rgba(255,141,111,.35)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(centerX - 12, centerY);
        ctx.lineTo(centerX + 12, centerY);
        ctx.moveTo(centerX, centerY - 12);
        ctx.lineTo(centerX, centerY + 12);
        ctx.stroke();
        ctx.restore();
      } else if (active) {
        const { points, centerX, centerY } = getLayerBounds(active, canvasWidth, canvasHeight);
        ctx.save();
        ctx.strokeStyle = "#ff8d6f";
        ctx.setLineDash([9, 7]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        points.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        points.forEach((point) => {
          ctx.fillStyle = "#0f1316";
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.rect(point.x - 4, point.y - 4, 8, 8);
          ctx.fill();
          ctx.stroke();
        });
        ctx.strokeStyle = "rgba(255,141,111,.35)";
        ctx.beginPath();
        ctx.moveTo(centerX - 12, centerY);
        ctx.lineTo(centerX + 12, centerY);
        ctx.moveTo(centerX, centerY - 12);
        ctx.lineTo(centerX, centerY + 12);
        ctx.stroke();
        ctx.restore();
      }
      const guides = snapGuideRef.current;
      if (guides.vertical.length || guides.horizontal.length) {
        ctx.save();
        ctx.strokeStyle = "rgba(108,245,208,.9)";
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        guides.vertical.forEach((x) => {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvasHeight);
          ctx.stroke();
        });
        guides.horizontal.forEach((y) => {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(canvasWidth, y);
          ctx.stroke();
        });
        ctx.restore();
      }
      const selection = selectionBoxRef.current;
      if (selection) {
        const minX = Math.min(selection.startX, selection.currentX);
        const minY = Math.min(selection.startY, selection.currentY);
        const width = Math.abs(selection.currentX - selection.startX);
        const height = Math.abs(selection.currentY - selection.startY);
        ctx.save();
        if (tool === "crop") {
          ctx.fillStyle = "rgba(0,0,0,.45)";
          ctx.fillRect(0, 0, canvasWidth, canvasHeight);
          ctx.clearRect(minX, minY, width, height);
          ctx.strokeStyle = "#6cf5d0";
          ctx.setLineDash([6, 4]);
          ctx.lineWidth = 2;
          ctx.strokeRect(minX, minY, width, height);
          ctx.setLineDash([]);
          ctx.fillStyle = "#ffffff";
          ctx.font = "12px ui-sans-serif, system-ui";
          ctx.fillText(`${Math.round(width)}×${Math.round(height)}`, minX + 6, minY > 18 ? minY - 6 : minY + height + 16);
        } else {
          ctx.fillStyle = "rgba(108,245,208,.10)";
          ctx.strokeStyle = "rgba(108,245,208,.95)";
          ctx.setLineDash([6, 4]);
          ctx.lineWidth = 1.5;
          ctx.fillRect(minX, minY, width, height);
          ctx.strokeRect(minX, minY, width, height);
        }
        ctx.restore();
      }
    };

    const snapDraggedPosition = (layer: Layer, nextX: number, nextY: number) => {
      if (!snapEnabled) return { x: nextX, y: nextY, guides: { vertical: [], horizontal: [] } };
      const thresholdX = 12 / canvasWidth;
      const thresholdY = 12 / canvasHeight;
      let x = nextX;
      let y = nextY;
      const guides = { vertical: [] as number[], horizontal: [] as number[] };
      const bounds = getLayerBounds({ ...layer, x, y }, canvasWidth, canvasHeight);
      const centerOffsetX = (canvasWidth / 2 - bounds.centerX) / canvasWidth;
      const centerOffsetY = (canvasHeight / 2 - bounds.centerY) / canvasHeight;
      if (Math.abs(centerOffsetX) <= thresholdX) { x += centerOffsetX; guides.vertical.push(canvasWidth / 2); }
      if (Math.abs(centerOffsetY) <= thresholdY) { y += centerOffsetY; guides.horizontal.push(canvasHeight / 2); }
      const leftOffset = (0 - bounds.minX) / canvasWidth;
      const rightOffset = (canvasWidth - bounds.maxX) / canvasWidth;
      const topOffset = (0 - bounds.minY) / canvasHeight;
      const bottomOffset = (canvasHeight - bounds.maxY) / canvasHeight;
      if (Math.abs(leftOffset) <= thresholdX) { x += leftOffset; guides.vertical.push(0); }
      else if (Math.abs(rightOffset) <= thresholdX) { x += rightOffset; guides.vertical.push(canvasWidth); }
      if (Math.abs(topOffset) <= thresholdY) { y += topOffset; guides.horizontal.push(0); }
      else if (Math.abs(bottomOffset) <= thresholdY) { y += bottomOffset; guides.horizontal.push(canvasHeight); }
      return { x: clamp(x, -1.5, 1.5), y: clamp(y, -1.5, 1.5), guides };
    };

    const alignActive = (mode: "left" | "center" | "right" | "top" | "middle" | "bottom") => {
      if (!active) return;
      pushHistory();
      const bounds = getLayerBounds(active, canvasWidth, canvasHeight);
      let patch: Partial<Layer> = {};
      if (mode === "left") patch.x = clamp(active.x + (0 - bounds.minX) / canvasWidth, -1.5, 1.5);
      if (mode === "center") patch.x = clamp(active.x + (canvasWidth / 2 - bounds.centerX) / canvasWidth, -1.5, 1.5);
      if (mode === "right") patch.x = clamp(active.x + (canvasWidth - bounds.maxX) / canvasWidth, -1.5, 1.5);
      if (mode === "top") patch.y = clamp(active.y + (0 - bounds.minY) / canvasHeight, -1.5, 1.5);
      if (mode === "middle") patch.y = clamp(active.y + (canvasHeight / 2 - bounds.centerY) / canvasHeight, -1.5, 1.5);
      if (mode === "bottom") patch.y = clamp(active.y + (canvasHeight - bounds.maxY) / canvasHeight, -1.5, 1.5);
      updateLayer(active.id, patch);
    };

    useEffect(() => {
      const target = displayRef.current;
      if (!target) return;
      if (target.width !== canvasWidth) target.width = canvasWidth;
      if (target.height !== canvasHeight) target.height = canvasHeight;
      const ctx = target.getContext("2d");
      if (!ctx) return;

      const merged = composite();
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);
      ctx.drawImage(merged, 0, 0);
      if (showUv && uvRef.current) {
        ctx.save();
        ctx.globalAlpha = uvOpacity;
        ctx.drawImage(uvRef.current, 0, 0);
        ctx.restore();
      }
      drawOverlay(ctx);
      if (liveCanvas) {
        const previewScale = Math.min(1, 1024 / Math.max(canvasWidth, canvasHeight));
        const previewWidth = Math.max(1, Math.round(canvasWidth * previewScale));
        const previewHeight = Math.max(1, Math.round(canvasHeight * previewScale));
        if (liveCanvas.width !== previewWidth) liveCanvas.width = previewWidth;
        if (liveCanvas.height !== previewHeight) liveCanvas.height = previewHeight;
        const liveCtx = liveCanvas.getContext("2d");
        if (liveCtx) {
          liveCtx.clearRect(0, 0, previewWidth, previewHeight);
          liveCtx.drawImage(merged, 0, 0, previewWidth, previewHeight);
        }
      }
      if (onComposite) {
        if (compositeThrottleMs > 0) {
          pendingCompositeRef.current = merged;
          if (compositeTimerRef.current === null) {
            compositeTimerRef.current = window.setTimeout(() => {
              const pending = pendingCompositeRef.current;
              pendingCompositeRef.current = null;
              compositeTimerRef.current = null;
              if (pending) onComposite(pending);
            }, compositeThrottleMs);
          }
        } else {
          onComposite(merged);
        }
      }
    }, [
      layers,
      baseCanvas,
      showUv,
      uvOpacity,
      canvasWidth,
      canvasHeight,
      liveCanvas,
      paintRevision,
      guideCanvas,
      regionMask,
      baseColor,
      onComposite,
      compositeThrottleMs,
      activeId,
      overlayRevision,
    ]);

    const patchLayer = (id: string, patch: Partial<Layer>, rerender = true) => {
      setLayers((current) =>
        current.map((layer) => {
          if (layer.id !== id) return layer;
          const next = { ...layer, ...patch };
          if (rerender && (next.kind === "text" || next.kind === "shape")) {
            rerenderProceduralLayer(next, next.canvas.width, next.canvas.height);
          }
          return next;
        }),
      );
      markDirty();
    };

    const addLayer = (name = `Camada ${layers.length + 1}`) => {
      pushHistory();
      const id = crypto.randomUUID();
      const layer = makeBitmapLayer(id, name, makeCanvas(canvasWidth, canvasHeight));
      setLayers((current) => [...current, layer]);
      setActiveId(id);
      setTool("paint");
      markDirty();
    };

    const addTextLayer = () => {
      pushHistory();
      const id = crypto.randomUUID();
      const layer = makeTextLayer(id, `Texto ${layers.length + 1}`, canvasWidth, canvasHeight);
      setLayers((current) => [...current, layer]);
      setActiveId(id);
      setTool("move");
      markDirty();
    };

    const addShapeLayer = (shapeKind: ShapeKind) => {
      pushHistory();
      const id = crypto.randomUUID();
      const label = shapeKind === "rect" ? "Retângulo" : shapeKind === "circle" ? "Círculo" : "Linha";
      const layer = makeShapeLayer(id, `${label} ${layers.length + 1}`, canvasWidth, canvasHeight, shapeKind);
      setLayers((current) => [...current, layer]);
      setActiveId(id);
      setTool("move");
      markDirty();
    };

    const updateLayer = (id: string, patch: Partial<Layer>) => patchLayer(id, patch, true);

    const moveLayer = (id: string, delta: number) => {
      pushHistory();
      setLayers((current) => {
        const index = current.findIndex((layer) => layer.id === id);
        const nextIndex = clamp(index + delta, 0, current.length - 1);
        if (index < 0 || nextIndex === index) return current;
        const copy = [...current];
        const [item] = copy.splice(index, 1);
        copy.splice(nextIndex, 0, item);
        return copy;
      });
      markDirty();
    };

    const duplicateLayer = (layer: Layer) => {
      pushHistory();
      const canvas = makeCanvas(canvasWidth, canvasHeight);
      canvas.getContext("2d")?.drawImage(layer.canvas, 0, 0);
      const id = crypto.randomUUID();
      const next: Layer = { ...layer, id, name: `${layer.name} copy`, canvas, x: layer.x + 0.02, y: layer.y + 0.02 };
      setLayers((current) => [...current, next]);
      setActiveId(id);
      markDirty();
    };

    const fitActiveToCanvas = (mode: "contain" | "cover") => {
      if (!active) return;
      const ctx = active.canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      const image = ctx.getImageData(0, 0, canvasWidth, canvasHeight).data;
      let minX = canvasWidth;
      let minY = canvasHeight;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < canvasHeight; y += 1) {
        for (let x = 0; x < canvasWidth; x += 1) {
          if (image[(y * canvasWidth + x) * 4 + 3] > 10) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < minX || maxY < minY) return;
      const boxW = Math.max(1, maxX - minX + 1);
      const boxH = Math.max(1, maxY - minY + 1);
      const scale = mode === "contain" ? Math.min(canvasWidth / boxW, canvasHeight / boxH) : Math.max(canvasWidth / boxW, canvasHeight / boxH);
      pushHistory();
      updateLayer(active.id, { scaleX: scale, scaleY: active.lockAspect ? scale : scale, x: 0, y: 0 });
    };

    const flipActive = (horizontal: boolean) => {
      if (!active) return;
      pushHistory();
      updateLayer(active.id, horizontal ? { scaleX: -active.scaleX } : { scaleY: -active.scaleY });
    };

    const importImage = (file?: File) => {
      if (!file) return;
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        pushHistory();
        const canvas = makeCanvas(canvasWidth, canvasHeight);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const maxW = canvasWidth * 0.72;
          const maxH = canvasHeight * 0.72;
          const ratio = Math.min(maxW / image.naturalWidth, maxH / image.naturalHeight, 1);
          const w = image.naturalWidth * ratio;
          const h = image.naturalHeight * ratio;
          ctx.drawImage(image, (canvasWidth - w) / 2, (canvasHeight - h) / 2, w, h);
        }
        const id = crypto.randomUUID();
        setLayers((current) => [...current, makeBitmapLayer(id, file.name, canvas)]);
        setActiveId(id);
        setTool("move");
        URL.revokeObjectURL(url);
        markDirty();
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        setNotice("Imagem inválida.");
      };
      image.src = url;
    };

    const replaceBaseImage = (file?: File, preserveUnderlay = false, replaceComposite = false) => {
      if (!file) return;
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.decoding = "async";
      image.onload = () => {
        const canvas = makeCanvas(canvasWidth, canvasHeight);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, canvasWidth, canvasHeight);
          ctx.drawImage(image, 0, 0, canvasWidth, canvasHeight);
        }
        if (preserveUnderlay) {
          pushHistory();
          const id = crypto.randomUUID();
          setLayers((current) => [...current, makeBitmapLayer(id, file.name, canvas)]);
          setActiveId(id);
          setTool("move");
          markDirty();
        } else {
          pushHistory();
          if (replaceComposite) { setLayers([]); setActiveId(null); }
          setBaseCanvas(canvas);
          markDirty();
        }
        URL.revokeObjectURL(url);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        setNotice("Imagem inválida.");
      };
      image.src = url;
    };

    // Shared PNG round-trip. Connection means a granted file handle, never a
    // fabricated Photoshop process status. Photoshop opens/saves this same file.
    const psWriteFile = async () => {
      const handle = psHandleRef.current;
      if (!handle || psBusyRef.current) return;
      psBusyRef.current = true;
      try {
        const blob = await canvasBlob(composite());
        const writer = await handle.createWritable();
        await writer.write(blob);
        await writer.close();
        const file = await handle.getFile();
        psFileStampRef.current = `${file.lastModified}:${file.size}`;
      } finally { psBusyRef.current = false; }
    };

    const psToggleConnection = async () => {
      if (psConnected) {
        psHandleRef.current = null;
        setPsConnected(false);
        setPsAutoSync(false);
        setNotice("Arquivo Photoshop desconectado.");
        return;
      }
      const picker = (window as unknown as { showSaveFilePicker?: (options: unknown) => Promise<NonNullable<typeof psHandleRef.current>> }).showSaveFilePicker;
      if (!picker) {
        setNotice("Use Chrome/Edge para conectar um PNG compartilhado. Você também pode exportar e importar manualmente.");
        return;
      }
      try {
        psHandleRef.current = await picker.call(window, { suggestedName: "atlas-photoshop.png", types: [{ description: "PNG compartilhado", accept: { "image/png": [".png"] } }] });
        await psWriteFile();
        setPsConnected(true);
        setNotice("PNG conectado. Abra esse arquivo no Photoshop e salve as alterações nele para atualizar o ATLAS.");
      } catch (error) {
        psHandleRef.current = null;
        setPsConnected(false);
        if (!(error instanceof DOMException && error.name === "AbortError")) setNotice("Não foi possível conectar o PNG compartilhado.");
      }
    };

    const psSendToPhotoshop = async () => {
      try {
        if (psHandleRef.current) {
          await psWriteFile();
          setNotice("PNG compartilhado atualizado. Abra/recarregue esse arquivo no Photoshop.");
        } else {
          const blob = await canvasBlob(composite());
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = "atlas-photoshop.png";
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          setNotice("PNG exportado para abrir no Photoshop. Importe o arquivo salvo para atualizar o ATLAS.");
        }
      } catch { setNotice("Falha ao gravar PNG. Confira a permissão do arquivo."); }
    };

    const psReadFile = async (mode: "replace" | "layer", onlyChanged = false) => {
      const handle = psHandleRef.current;
      if (!handle || psBusyRef.current) return;
      psBusyRef.current = true;
      try {
        const file = await handle.getFile();
        const stamp = `${file.lastModified}:${file.size}`;
        if (onlyChanged && stamp === psFileStampRef.current) return;
        psFileStampRef.current = stamp;
        // Replace the complete composite atomically; Undo retains the original layers.
        if (mode === "replace") {
          replaceBaseImage(file, false, true);
        } else importImage(file);
        setNotice("Imagem salva no Photoshop importada. Preview atualizado.");
      } catch {
        setPsAutoSync(false);
        setNotice("Não foi possível ler o PNG compartilhado. Reconecte o arquivo.");
      } finally { psBusyRef.current = false; }
    };

    const psUpdateFromPhotoshop = (mode: "replace" | "layer" = "replace") => {
      if (psHandleRef.current) { void psReadFile(mode); return; }
      psReplaceModeRef.current = mode;
      psFileInputRef.current?.click();
    };

    const psOnFileChosen = (file?: File) => {
      if (!file) return;
      if (psReplaceModeRef.current === "replace") replaceBaseImage(file, false, true);
      else importImage(file);
    };

    const pickColorFromComposite = (x: number, y: number) => {
      const merged = composite();
      const ctx = merged.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      const pixel = ctx.getImageData(clamp(Math.floor(x), 0, canvasWidth - 1), clamp(Math.floor(y), 0, canvasHeight - 1), 1, 1).data;
      setBrush((value) => ({ ...value, color: rgbToHex(pixel[0], pixel[1], pixel[2]), opacity: clamp(pixel[3] / 255, 0.05, 1) }));
      setTool("paint");
    };

    const ensureLayerMask = (layer: Layer): HTMLCanvasElement => {
      if (layer.mask) return layer.mask;
      const mask = makeCanvas(layer.canvas.width, layer.canvas.height);
      const mctx = mask.getContext("2d");
      if (mctx) {
        mctx.fillStyle = "#ffffff";
        mctx.fillRect(0, 0, mask.width, mask.height);
      }
      layer.mask = mask;
      return mask;
    };

    const applyAtPoint = (x: number, y: number, phase: "start" | "move" | "end") => {
      const layer = activeRef.current;
      if (!layer || layer.locked) return;
      const local = pointToLayerLocal(layer, x, y, canvasWidth, canvasHeight);
      const ctx = layer.canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      if (tool === "eyedropper" && phase === "start") {
        pickColorFromComposite(x, y);
        return;
      }
      if (tool === "fill" && phase === "start") {
        floodFill(layer.canvas, local.x, local.y, hexToRgba(brush.color, brush.opacity));
        setPaintRevision((v) => v + 1);
        markDirty();
        return;
      }
      if (tool === "rect-cut" || tool === "rect-mask") {
        if (phase === "start") rectRef.current = local;
        else if (phase === "end" && rectRef.current) {
          const a = rectRef.current;
          const rx = Math.min(a.x, local.x);
          const ry = Math.min(a.y, local.y);
          const rw = Math.abs(a.x - local.x);
          const rh = Math.abs(a.y - local.y);
          if (tool === "rect-cut") {
            ctx.clearRect(rx, ry, rw, rh);
          } else {
            const cut = ctx.getImageData(rx, ry, Math.max(1, rw), Math.max(1, rh));
            ctx.clearRect(0, 0, canvasWidth, canvasHeight);
            ctx.putImageData(cut, rx, ry);
          }
          rectRef.current = null;
          setLayers((current) => [...current]);
          setPaintRevision((v) => v + 1);
          markDirty();
        }
        return;
      }
      if (tool === "mask-brush" && (phase === "start" || phase === "move")) {
        const mask = ensureLayerMask(layer);
        const mctx = mask.getContext("2d", { willReadFrequently: true });
        if (mctx) {
          mctx.save();
          mctx.globalAlpha = brush.opacity;
          mctx.globalCompositeOperation = "destination-out";
          mctx.fillStyle = "#000000";
          mctx.beginPath();
          mctx.arc(local.x, local.y, brush.size / 2, 0, Math.PI * 2);
          mctx.fill();
          mctx.restore();
        }
        if (paintFrameRef.current === null) {
          paintFrameRef.current = requestAnimationFrame(() => {
            paintFrameRef.current = null;
            setPaintRevision((v) => v + 1);
          });
        }
        markDirty();
        return;
      }
      if ((tool === "paint" || tool === "erase") && (phase === "start" || phase === "move")) {
        ctx.save();
        ctx.globalAlpha = brush.opacity;
        ctx.globalCompositeOperation = tool === "erase" ? "destination-out" : "source-over";
        ctx.fillStyle = brush.color;
        ctx.beginPath();
        ctx.arc(local.x, local.y, brush.size / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        if (paintFrameRef.current === null) {
          paintFrameRef.current = requestAnimationFrame(() => {
            paintFrameRef.current = null;
            setPaintRevision((v) => v + 1);
          });
        }
        markDirty();
      }
    };

    const performCrop = (sx: number, sy: number, sw: number, sh: number) => {
      if (sw < 2 || sh < 2) return;
      pushHistory();
      const newW = Math.max(1, Math.round(sw));
      const newH = Math.max(1, Math.round(sh));
      // Keep each layer's pixels and procedural metadata; shift its transform
      // into the cropped document instead of cropping untransformed pixels.
      setLayers((currentLayers) => currentLayers.map((layer) => ({
        ...layer,
        x: (canvasWidth / 2 + layer.x * canvasWidth - sx - newW / 2) / newW,
        y: (canvasHeight / 2 + layer.y * canvasHeight - sy - newH / 2) / newH,
        scaleX: layer.scaleX * canvasWidth / newW,
        scaleY: layer.scaleY * canvasHeight / newH,
      })));
      setBaseCanvas((prev) => {
        if (!prev) return prev;
        const newBase = makeCanvas(newW, newH);
        newBase.getContext("2d")?.drawImage(prev, -sx, -sy);
        return newBase;
      });
      setCanvasDimensionsInner({ width: newW, height: newH });
      markDirty();
    };

    const applyLayerMask = (layerId: string) => {
      setLayers((current) =>
        current.map((layer) => {
          if (layer.id !== layerId || !layer.mask) return layer;
          const newCanvas = makeCanvas(layer.canvas.width, layer.canvas.height);
          const nctx = newCanvas.getContext("2d");
          if (nctx) {
            nctx.drawImage(layer.canvas, 0, 0);
            nctx.globalCompositeOperation = "destination-in";
            nctx.drawImage(layer.mask, 0, 0);
          }
          return { ...layer, canvas: newCanvas, mask: undefined };
        }),
      );
      markDirty();
      setPaintRevision((v) => v + 1);
    };

    const removeLayerMask = (layerId: string) => {
      setLayers((current) =>
        current.map((layer) => (layer.id === layerId ? { ...layer, mask: undefined } : layer)),
      );
      markDirty();
      setPaintRevision((v) => v + 1);
    };

    const pointerPosition = (event: any) => {
      const rect = event.currentTarget.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / rect.width) * canvasWidth,
        y: ((event.clientY - rect.top) / rect.height) * canvasHeight,
      };
    };

    const topmostLayerAt = (x: number, y: number) => {
      for (let index = layers.length - 1; index >= 0; index -= 1) {
        const layer = layers[index];
        if (hitTestLayer(layer, x, y, canvasWidth, canvasHeight)) return layer;
      }
      return null;
    };

    const findHandleAt = (layer: Layer, x: number, y: number): HandlePos | null => {
      const handles = getHandles(layer);
      const threshold = 10;
      for (const h of handles) {
        if (h.kind === "rotate") {
          if (Math.hypot(x - h.x, y - h.y) <= threshold + 2) return h;
        } else {
          if (Math.abs(x - h.x) <= threshold && Math.abs(y - h.y) <= threshold) return h;
        }
      }
      return null;
    };

    const onPointerDown = (event: any) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      const p = pointerPosition(event);

      if (tool === "select-box" || tool === "crop") {
        selectionBoxRef.current = { startX: p.x, startY: p.y, currentX: p.x, currentY: p.y };
        paintingRef.current = true;
        setOverlayRevision((v) => v + 1);
        return;
      }

      if (tool === "move") {
        if (activeRef.current && !activeRef.current.locked) {
          const handleHit = findHandleAt(activeRef.current, p.x, p.y);
          if (handleHit) {
            const bounds = getLayerBounds(activeRef.current, canvasWidth, canvasHeight);
            pushHistory();
            transformHandleRef.current = {
              kind: handleHit.kind,
              handle: handleHit.handle,
              layerId: activeRef.current.id,
              startX: p.x,
              startY: p.y,
              startScaleX: activeRef.current.scaleX,
              startScaleY: activeRef.current.scaleY,
              startRotation: activeRef.current.rotation,
              startCenterX: bounds.centerX,
              startCenterY: bounds.centerY,
            };
            paintingRef.current = true;
            setOverlayRevision((v) => v + 1);
            return;
          }
        }
        const hit = topmostLayerAt(p.x, p.y);
        if (hit) {
          setActiveId(hit.id);
          activeRef.current = hit;
          if (!hit.locked) {
            pushHistory();
            dragRef.current = { startX: p.x, startY: p.y, layerX: hit.x, layerY: hit.y, layerId: hit.id };
            paintingRef.current = true;
          }
        } else {
          setActiveId(null);
        }
        setOverlayRevision((v) => v + 1);
        return;
      }

      if (tool !== "eyedropper" && !activeRef.current) {
        pushHistory();
        const id = crypto.randomUUID();
        const layer = makeBitmapLayer(id, `Camada ${layers.length + 1}`, makeCanvas(canvasWidth, canvasHeight));
        const ctx = layer.canvas.getContext("2d", { willReadFrequently: true });
        if (ctx && (tool === "paint" || tool === "mask-brush")) {
          if (tool === "paint") {
            ctx.save();
            ctx.globalAlpha = brush.opacity;
            ctx.fillStyle = brush.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, brush.size / 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        } else if (tool === "fill") {
          floodFill(layer.canvas, p.x, p.y, hexToRgba(brush.color, brush.opacity));
        }
        activeRef.current = layer;
        setLayers((current) => [...current, layer]);
        setActiveId(id);
        paintingRef.current = true;
        markDirty();
        setPaintRevision((v) => v + 1);
        return;
      }

      if (tool === "eyedropper") {
        pickColorFromComposite(p.x, p.y);
        return;
      }

      if (activeRef.current?.locked) return;
      pushHistory();
      paintingRef.current = true;
      applyAtPoint(p.x, p.y, "start");
    };

    const onPointerMove = (event: any) => {
      if (!paintingRef.current) return;
      const p = pointerPosition(event);
      if ((tool === "select-box" || tool === "crop") && selectionBoxRef.current) {
        selectionBoxRef.current = { ...selectionBoxRef.current, currentX: p.x, currentY: p.y };
        snapGuideRef.current = { vertical: [], horizontal: [] };
        setOverlayRevision((v) => v + 1);
        return;
      }
      if (tool === "move" && transformHandleRef.current) {
        const info = transformHandleRef.current;
        const currentLayer = layers.find((item) => item.id === info.layerId) || activeRef.current;
        if (!currentLayer) return;
        if (info.kind === "rotate") {
          const dx = p.x - info.startCenterX;
          const dy = p.y - info.startCenterY;
          const angle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
          patchLayer(info.layerId, { rotation: clamp(angle, -360, 360) }, false);
        } else {
          const dx = (p.x - info.startX) / canvasWidth;
          const dy = (p.y - info.startY) / canvasHeight;
          let sx = info.startScaleX;
          let sy = info.startScaleY;
          const h = info.handle;
          const shift = event.shiftKey || currentLayer.lockAspect;
          if (h === "tl") { sx = info.startScaleX - dx * 2; sy = info.startScaleY - dy * 2; }
          else if (h === "tr") { sx = info.startScaleX + dx * 2; sy = info.startScaleY - dy * 2; }
          else if (h === "br") { sx = info.startScaleX + dx * 2; sy = info.startScaleY + dy * 2; }
          else if (h === "bl") { sx = info.startScaleX - dx * 2; sy = info.startScaleY + dy * 2; }
          else if (h === "mt") { sy = info.startScaleY - dy * 2; }
          else if (h === "mb") { sy = info.startScaleY + dy * 2; }
          else if (h === "ml") { sx = info.startScaleX - dx * 2; }
          else if (h === "mr") { sx = info.startScaleX + dx * 2; }
          sx = clamp(sx, 0.05, 8);
          sy = clamp(sy, 0.05, 8);
          if (shift && (h === "tl" || h === "tr" || h === "br" || h === "bl" || h === "mt" || h === "mb" || h === "ml" || h === "mr")) {
            const ratio = info.startScaleX / Math.max(0.001, info.startScaleY);
            if (h === "mt" || h === "mb") {
              sx = clamp(sy * ratio, 0.05, 8);
            } else if (h === "ml" || h === "mr") {
              sy = clamp(sx / Math.max(0.001, ratio), 0.05, 8);
            } else {
              const avg = (sx + sy * ratio) / 2;
              sx = clamp(avg, 0.05, 8);
              sy = clamp(avg / Math.max(0.001, ratio), 0.05, 8);
            }
          }
          patchLayer(info.layerId, { scaleX: sx, scaleY: sy }, false);
        }
        setOverlayRevision((v) => v + 1);
        return;
      }
      if (tool === "move" && dragRef.current) {
        const start = dragRef.current;
        const currentLayer = layers.find((item) => item.id === start.layerId) || activeRef.current;
        if (!currentLayer) return;
        const snapped = snapDraggedPosition(currentLayer, start.layerX + (p.x - start.startX) / canvasWidth, start.layerY + (p.y - start.startY) / canvasHeight);
        snapGuideRef.current = snapped.guides;
        patchLayer(
          start.layerId,
          { x: snapped.x, y: snapped.y },
          false,
        );
        setOverlayRevision((v) => v + 1);
        return;
      }
      snapGuideRef.current = { vertical: [], horizontal: [] };
      applyAtPoint(p.x, p.y, "move");
    };

    const onPointerUp = (event: any) => {
      const p = pointerPosition(event);
      if (tool === "crop" && selectionBoxRef.current) {
        selectionBoxRef.current = { ...selectionBoxRef.current, currentX: p.x, currentY: p.y };
        const rect = selectionBoxRef.current;
        const sx = clamp(Math.min(rect.startX, rect.currentX), 0, canvasWidth);
        const sy = clamp(Math.min(rect.startY, rect.currentY), 0, canvasHeight);
        const ex = clamp(Math.max(rect.startX, rect.currentX), 0, canvasWidth);
        const ey = clamp(Math.max(rect.startY, rect.currentY), 0, canvasHeight);
        const sw = Math.max(1, ex - sx);
        const sh = Math.max(1, ey - sy);
        selectionBoxRef.current = null;
        performCrop(sx, sy, sw, sh);
        setOverlayRevision((v) => v + 1);
      } else if (tool === "select-box" && selectionBoxRef.current) {
        selectionBoxRef.current = { ...selectionBoxRef.current, currentX: p.x, currentY: p.y };
        const rect = selectionBoxRef.current;
        const box = {
          minX: Math.min(rect.startX, rect.currentX),
          minY: Math.min(rect.startY, rect.currentY),
          maxX: Math.max(rect.startX, rect.currentX),
          maxY: Math.max(rect.startY, rect.currentY),
        };
        const found = [...layers].reverse().find((layer) => rectsIntersect(getLayerBounds(layer, canvasWidth, canvasHeight), box));
        setActiveId(found?.id || null);
        activeRef.current = found || null;
        selectionBoxRef.current = null;
        setOverlayRevision((v) => v + 1);
      } else if (paintingRef.current && !transformHandleRef.current) {
        applyAtPoint(p.x, p.y, "end");
      }
      paintingRef.current = false;
      dragRef.current = null;
      transformHandleRef.current = null;
      snapGuideRef.current = { vertical: [], horizontal: [] };
      setOverlayRevision((v) => v + 1);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };

    useEffect(
      () => () => {
        if (paintFrameRef.current !== null) cancelAnimationFrame(paintFrameRef.current);
        if (compositeTimerRef.current !== null) window.clearTimeout(compositeTimerRef.current);
      },
      [],
    );

    useEffect(() => {
      const onPaste = (event: ClipboardEvent) => {
        if (!displayRef.current?.getClientRects().length) return;
        const item = Array.from(event.clipboardData?.items || []).find((entry) => entry.type.startsWith("image/"));
        const file = item?.getAsFile();
        if (file) {
          event.preventDefault();
          importImage(file);
        }
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (!displayRef.current?.getClientRects().length) return;
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName || "";
        if (target?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        const ctrl = event.ctrlKey || event.metaKey;
        if (ctrl && event.key.toLowerCase() === "z" && !event.shiftKey) {
          event.preventDefault();
          undo();
          return;
        }
        if ((ctrl && event.key.toLowerCase() === "y") || (ctrl && event.shiftKey && event.key.toLowerCase() === "z")) {
          event.preventDefault();
          redo();
          return;
        }
        if (ctrl && event.key.toLowerCase() === "d" && active) {
          event.preventDefault();
          duplicateLayer(active);
          return;
        }
        if ((event.key === "Delete" || event.key === "Backspace") && active) {
          event.preventDefault();
          pushHistory();
          setLayers((value) => value.filter((layer) => layer.id !== active.id));
          setActiveId(null);
          markDirty();
          return;
        }
        const key = event.key.toLowerCase();
        if (key === "b") setTool("paint");
        else if (key === "e") setTool("erase");
        else if (key === "g") setTool("fill");
        else if (key === "i") setTool("eyedropper");
        else if (key === "v") setTool("move");
        else if (key === "m") setTool("select-box");
        else if (key === "x") setTool(event.shiftKey ? "rect-mask" : "rect-cut");
        else if (key === "c") setTool("crop");
        else if (key === "k") setTool("mask-brush");
        if (active && ["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)) {
          event.preventDefault();
          const step = event.shiftKey ? 0.03 : 0.01;
          pushHistory();
          if (event.key === "ArrowUp") updateLayer(active.id, { y: clamp(active.y - step, -1.5, 1.5) });
          if (event.key === "ArrowDown") updateLayer(active.id, { y: clamp(active.y + step, -1.5, 1.5) });
          if (event.key === "ArrowLeft") updateLayer(active.id, { x: clamp(active.x - step, -1.5, 1.5) });
          if (event.key === "ArrowRight") updateLayer(active.id, { x: clamp(active.x + step, -1.5, 1.5) });
        }
      };
      window.addEventListener("paste", onPaste);
      window.addEventListener("keydown", onKeyDown);
      return () => {
        window.removeEventListener("paste", onPaste);
        window.removeEventListener("keydown", onKeyDown);
      };
    }, [active, layers, tool, snapEnabled]);

    useEffect(() => {
      if (!psConnected || !psAutoSync) return;
      // Poll for externally saved images; explicit Send controls outbound writes
      // so an in-progress Photoshop edit cannot be overwritten by a timer.
      const timer = window.setInterval(() => { void psReadFile("replace", true); }, 1500);
      return () => window.clearInterval(timer);
    }, [psConnected, psAutoSync, layers, baseCanvas]);

    useEffect(() => {
      const onPhotoshopImport = (event: Event) => {
        const customEvent = event as CustomEvent;
        const payload = customEvent.detail as { file?: File; blob?: Blob; mode?: "replace" | "layer"; name?: string };
        let inputFile: File | undefined;
        if (payload?.file instanceof File) {
          inputFile = payload.file;
        } else if (payload?.blob instanceof Blob) {
          const name = payload.name || `photoshop_import_${Date.now()}.png`;
          inputFile = new File([payload.blob], name, { type: payload.blob.type || "image/png" });
        }
        if (!inputFile) return;
        const mode = payload.mode || "layer";
        if (mode === "replace") replaceBaseImage(inputFile, false, true);
        else importImage(inputFile);
        setNotice(mode === "replace" ? "Base substituída via evento Photoshop." : "Camada importada via evento Photoshop.");
      };
      window.addEventListener("atlas-photoshop-import", onPhotoshopImport as EventListener);
      return () => {
        window.removeEventListener("atlas-photoshop-import", onPhotoshopImport as EventListener);
      };
    }, [layers, baseCanvas, canvasWidth, canvasHeight]);

    const editorHandle = useMemo<TextureWorkbenchHandle>(
      () => ({
        exportPng: () => canvasBlob(composite()),
        exportNormalPng: () => canvasBlob(normalFromCanvas(active?.canvas || composite(), patchDepth)),
        exportNormalImageData: (width = canvasWidth, height = canvasHeight) => {
          const source = normalFromCanvas(active?.canvas || composite(), patchDepth);
          const out = makeCanvas(width, height);
          const ctx = out.getContext("2d", { willReadFrequently: true });
          if (!ctx) return new ImageData(width, height);
          ctx.drawImage(source, 0, 0, width, height);
          return ctx.getImageData(0, 0, width, height);
        },
        exportImageData: (width = canvasWidth, height = canvasHeight) => {
          const out = makeCanvas(width, height);
          const ctx = out.getContext("2d", { willReadFrequently: true });
          if (!ctx) return new ImageData(width, height);
          ctx.drawImage(composite(), 0, 0, width, height);
          return ctx.getImageData(0, 0, width, height);
        },
        importImage: (file: File) => importImage(file),
        replaceBaseImage: (file: File, preserveUnderlay = false) => replaceBaseImage(file, preserveUnderlay),
        addSolidColor: (color: string, opacity = 0.82, blend: BlendMode = "multiply", maskMeshes?: ParsedMesh[]) => {
          pushHistory();
          const canvas = makeCanvas(canvasWidth, canvasHeight);
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, canvasWidth, canvasHeight);
            if (maskMeshes?.length) {
              const maskSize = Math.max(canvasWidth, canvasHeight);
              const maskSquare = makeCanvas(maskSize);
              drawUvMask(maskSquare, maskMeshes, { size: maskSize, wrap: true, maxTriangles: 350_000 });
              const mask = makeCanvas(canvasWidth, canvasHeight);
              mask.getContext("2d")?.drawImage(maskSquare, 0, 0, canvasWidth, canvasHeight);
              ctx.globalCompositeOperation = "destination-in";
              ctx.drawImage(mask, 0, 0);
              ctx.globalCompositeOperation = "source-over";
            }
          }
          const id = crypto.randomUUID();
          const label = maskMeshes?.length ? `Cor da peça ${color.toUpperCase()}` : `Cor ${color.toUpperCase()}`;
          const layer = makeBitmapLayer(id, label, canvas);
          layer.opacity = clamp(opacity, 0, 1);
          layer.blend = blend;
          setLayers((current) => [...current, layer]);
          setActiveId(id);
          setTool("move");
          markDirty();
        },
        clear: () => {
          setLayers([]);
          setActiveId(null);
          historyRef.current = [];
          futureRef.current = [];
          dirtyRef.current = false;
          setHistoryRevision((v) => v + 1);
        },
        applyUv: (u: number, v: number, phase: "start" | "move" | "end" = "start") => {
          const x = wrapUvCoordinate(u) * canvasWidth;
          const y = uvVToCanvasWithFlip(v, uvFlipV) * canvasHeight;
          if (!activeRef.current && phase === "start" && tool !== "eyedropper" && tool !== "move") {
            pushHistory();
            const id = crypto.randomUUID();
            const layer = makeBitmapLayer(id, "Pintura 3D", makeCanvas(canvasWidth, canvasHeight));
            const ctx = layer.canvas.getContext("2d", { willReadFrequently: true });
            if (ctx && tool === "paint") {
              ctx.save();
              ctx.globalAlpha = brush.opacity;
              ctx.fillStyle = brush.color;
              ctx.beginPath();
              ctx.arc(x, y, brush.size / 2, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            } else if (tool === "fill") {
              floodFill(layer.canvas, x, y, hexToRgba(brush.color, brush.opacity));
            }
            activeRef.current = layer;
            setLayers((current) => [...current, layer]);
            setActiveId(id);
            paintingRef.current = true;
            markDirty();
            setPaintRevision((value) => value + 1);
            return;
          }
          if (phase === "start" && tool !== "eyedropper" && tool !== "move") pushHistory();
          if (phase === "start") paintingRef.current = true;
          applyAtPoint(x, y, phase);
          if (phase === "end") paintingRef.current = false;
        },
        exportProjectArchive: async () => {
          const files: Array<{ file: string; bytes: Uint8Array }> = [];
          const serialized: TextureWorkbenchSerializedLayer[] = [];
          if (baseCanvas) files.push({ file: "base.png", bytes: new Uint8Array(await (await canvasBlob(baseCanvas)).arrayBuffer()) });
          for (let index = 0; index < layers.length; index += 1) {
            const layer = layers[index];
            const file = `layers/${String(index).padStart(3, "0")}-${layer.id}.png`;
            const blob = await canvasBlob(layer.canvas);
            files.push({ file, bytes: new Uint8Array(await blob.arrayBuffer()) });
            const maskFile = layer.mask ? `layers/${String(index).padStart(3, "0")}-${layer.id}-mask.png` : undefined;
            if (layer.mask && maskFile) files.push({ file: maskFile, bytes: new Uint8Array(await (await canvasBlob(layer.mask)).arrayBuffer()) });
            serialized.push({
              maskFile,
              pixelWidth: layer.canvas.width,
              pixelHeight: layer.canvas.height,
              id: layer.id,
              name: layer.name,
              visible: layer.visible,
              opacity: layer.opacity,
              blend: layer.blend,
              x: layer.x,
              y: layer.y,
              scaleX: layer.scaleX,
              scaleY: layer.scaleY,
              rotation: layer.rotation,
              lockAspect: layer.lockAspect,
              locked: layer.locked,
              kind: layer.kind,
              text: layer.text,
              fontSize: layer.fontSize,
              fontFamily: layer.fontFamily,
              fontWeight: layer.fontWeight,
              italic: layer.italic,
              textAlign: layer.textAlign,
              fillColor: layer.fillColor,
              strokeColor: layer.strokeColor,
              strokeWidth: layer.strokeWidth,
              shadowColor: layer.shadowColor,
              shadowBlur: layer.shadowBlur,
              shapeKind: layer.shapeKind,
              cornerRadius: layer.cornerRadius,
              file,
            });
          }
          return { document: { schemaVersion: 1, width: canvasWidth, height: canvasHeight, activeId, baseFile: baseCanvas ? "base.png" : undefined, uvFlipV, snapEnabled, layers: serialized }, files };
        },
        restoreProjectArchive: async (archive: TextureWorkbenchArchive) => {
          const restoredWidth = archive.document.width;
          const restoredHeight = archive.document.height;
          if (![restoredWidth, restoredHeight].every(value => Number.isInteger(value) && value > 0 && value <= 8192)) throw new Error("Dimensões de projeto inválidas.");
          const byFile = new Map(archive.files.map((item) => [item.file, item.bytes]));
          const restored: Layer[] = [];
          let restoredBase: HTMLCanvasElement | null = baseCanvas;
          if (archive.document.schemaVersion !== 1) throw new Error("Versão de projeto não suportada.");
          if (archive.document.baseFile) {
            const base = byFile.get(archive.document.baseFile);
            if (!base) throw new Error("Base do projeto ausente.");
            restoredBase = await imageCanvasFromBytes(base, restoredWidth, restoredHeight);
          }
          for (const item of archive.document.layers) {
            const bytes = byFile.get(item.file);
            if (!bytes) throw new Error(`Camada ausente: ${item.name}`);
            if (item.maskFile && !byFile.has(item.maskFile)) throw new Error(`Máscara ausente: ${item.name}`);
            if (![item.pixelWidth || restoredWidth, item.pixelHeight || restoredHeight].every(value => Number.isInteger(value) && value > 0 && value <= 8192)) throw new Error("Dimensões de camada inválidas.");
            const canvas = await imageCanvasFromBytes(bytes, item.pixelWidth || restoredWidth, item.pixelHeight || restoredHeight);
            const layer: Layer = {
              id: item.id,
              name: item.name,
              canvas,
              mask: item.maskFile && byFile.has(item.maskFile) ? await imageCanvasFromBytes(byFile.get(item.maskFile)!, item.pixelWidth || restoredWidth, item.pixelHeight || restoredHeight) : undefined,
              visible: item.visible,
              opacity: item.opacity,
              blend: item.blend,
              x: item.x,
              y: item.y,
              scaleX: item.scaleX,
              scaleY: item.scaleY,
              rotation: item.rotation,
              lockAspect: item.lockAspect,
              locked: item.locked,
              kind: item.kind,
              text: item.text,
              fontSize: item.fontSize,
              fontFamily: item.fontFamily,
              fontWeight: item.fontWeight,
              italic: item.italic,
              textAlign: item.textAlign,
              fillColor: item.fillColor,
              strokeColor: item.strokeColor,
              strokeWidth: item.strokeWidth,
              shadowColor: item.shadowColor,
              shadowBlur: item.shadowBlur,
              shapeKind: item.shapeKind,
              cornerRadius: item.cornerRadius,
            };
            if (layer.kind === "text" || layer.kind === "shape") rerenderProceduralLayer(layer, layer.canvas.width, layer.canvas.height);
            restored.push(layer);
          }
          historyRef.current = [];
          futureRef.current = [];
          setBaseCanvas(restoredBase);
          if (typeof archive.document.snapEnabled === "boolean") setSnapEnabled(archive.document.snapEnabled);
          setCanvasDimensionsInner({ width: restoredWidth, height: restoredHeight });
          setLayers(restored);
          setActiveId(
            archive.document.activeId && restored.some((layer) => layer.id === archive.document.activeId)
              ? archive.document.activeId
              : restored.at(-1)?.id || null,
          );
          dirtyRef.current = true;
          setHistoryRevision((value) => value + 1);
          setTool("move");
        },
        getTool: () => tool,
        isDirty: () => dirtyRef.current,
      }),
      [layers, active, baseCanvas, canvasWidth, canvasHeight, tool, brush, patchDepth, uvFlipV, snapEnabled, regionMask],
    );

    useImperativeHandle(ref, () => editorHandle, [editorHandle]);

    const saveLayerProject = async () => {
      try {
        const archive = await editorHandle.exportProjectArchive();
        const zip = new JSZip();
        zip.file("workbench.json", JSON.stringify(archive.document));
        for (const file of archive.files) zip.file(file.file, file.bytes);
        const url = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
        const link = document.createElement("a");
        link.href = url; link.download = "atlas-texture.atlas-texture.zip"; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        setNotice("Projeto de textura salvo com camadas, máscaras e base editáveis.");
      } catch { setNotice("Falha ao salvar projeto de textura."); }
    };
    const openLayerProject = async (file?: File) => {
      if (!file) return;
      try {
        if (file.size > 150 * 1024 * 1024) throw new Error("Projeto maior que 150 MB.");
        const zip = await JSZip.loadAsync(file);
        const manifest = zip.file("workbench.json");
        if (!manifest) throw new Error("Projeto de textura inválido.");
        const project = JSON.parse(await manifest.async("string")) as TextureWorkbenchArchive["document"];
        if (project.schemaVersion !== 1 || !Array.isArray(project.layers) || project.layers.length > 100) throw new Error("Projeto de textura inválido.");
        const paths = new Set([project.baseFile, ...project.layers.flatMap(layer => [layer.file, layer.maskFile])].filter((value): value is string => Boolean(value)));
        const files: TextureWorkbenchArchive["files"] = [];
        let total = 0;
        for (const path of paths) {
          const entry = zip.file(path);
          if (!entry) throw new Error(`Arquivo ausente: ${path}`);
          const bytes = await entry.async("uint8array");
          total += bytes.length;
          if (total > 250 * 1024 * 1024) throw new Error("Projeto descompactado maior que 250 MB.");
          files.push({ file: path, bytes });
        }
        await editorHandle.restoreProjectArchive({ document: project, files });
        setNotice("Projeto de textura restaurado.");
      } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao abrir projeto."); }
    };

    const tools: Array<{ id: EditorTool; label: string; icon: any }> = [
      { id: "paint", label: "Pintar", icon: <Paintbrush size={12} /> },
      { id: "erase", label: "Borracha", icon: <Eraser size={12} /> },
      { id: "mask-brush", label: "Pincel máscara", icon: <Sparkles size={12} /> },
      { id: "fill", label: "Preencher", icon: <PaintBucket size={12} /> },
      { id: "eyedropper", label: "Conta-gotas", icon: <Pipette size={12} /> },
      { id: "crop", label: "Cortar (C)", icon: <Crop size={12} /> },
      { id: "select-box", label: "Seleção", icon: <Square size={12} /> },
      { id: "rect-cut", label: "Recortar", icon: <Scissors size={12} /> },
      { id: "rect-mask", label: "Máscara box", icon: <Scissors size={12} /> },
      { id: "move", label: "Mover", icon: <MousePointer2 size={12} /> },
    ];

    const canEditLayer = Boolean(active && !active.locked);

    return (
      <div className="v80-texture-lab atlas-workbench">
        <input ref={projectFileRef} hidden type="file" accept=".zip" onChange={(event) => { void openLayerProject(event.target.files?.[0]); event.currentTarget.value = ""; }}/>
        <div className="v80-layer-actions atlas-document-actions">
          <button onClick={() => void saveLayerProject()}>Salvar camadas</button>
          <button onClick={() => projectFileRef.current?.click()}>Abrir camadas</button>
        </div>
        <header>
          <div>
            <Layers3 size={15} />
            <strong>{title}</strong>
            <span>
              {canvasWidth}×{canvasHeight}
            </span>
          </div>
          <div className="v81-workbench-tools">
            {(layersOnly ? tools.filter((item) => item.id === "move") : tools).map((item) => (
              <button
                key={item.id}
                className={tool === item.id ? "active" : ""}
                disabled={item.id !== "eyedropper" && item.id !== "paint" && item.id !== "select-box" && item.id !== "move" && !active}
                onClick={() => setTool(item.id)}
                title={item.label}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
            <button disabled={!historyRef.current.length} onClick={undo} title="Desfazer">
              <Undo2 size={12} />
            </button>
            <button disabled={!futureRef.current.length} onClick={redo} title="Refazer">
              <Redo2 size={12} />
            </button>
            <label>
              <input type="checkbox" checked={showUv} onChange={(e) => setShowUv(e.target.checked)} /> UV
            </label>
            <label>
              <input type="checkbox" checked={snapEnabled} onChange={(e) => setSnapEnabled(e.target.checked)} /> Snap
            </label>
            <input
              aria-label="Opacidade UV"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={uvOpacity}
              onChange={(e) => setUvOpacity(Number(e.target.value))}
            />
          </div>
        </header>

        <div className="v80-texture-grid">
          <div
            className="v80-canvas-panel"
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "copy";
            }}
            onDrop={(event) => {
              event.preventDefault();
              const file = (Array.from(event.dataTransfer.files) as File[]).find(
                (item) => /image\/(png|jpeg|webp)/i.test(item.type) || /\.(png|jpe?g|webp)$/i.test(item.name),
              );
              if (file) importImage(file);
            }}
          >
            <canvas
              ref={displayRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
            {!active && (
              <div className="v80-canvas-hint">
                {layersOnly ? <ImagePlus size={18} /> : <Paintbrush size={18} />}
                <span>
                  {layersOnly
                    ? "Importe um PNG para criar a textura e posicione a camada sobre o UV."
                    : "Crie uma camada, texto, forma ou importe uma arte. No modo mover, clique direto na área pintada para selecionar a camada certa."}
                </span>
              </div>
            )}
          </div>

          <aside>
            {!layersOnly && (
              <section>
                <h4>BRUSH</h4>
                <label>
                  Cor
                  <input type="color" value={brush.color} onChange={(e) => setBrush((v) => ({ ...v, color: e.target.value }))} />
                </label>
                <label>
                  Tamanho
                  <input type="range" min="1" max="180" value={brush.size} onChange={(e) => setBrush((v) => ({ ...v, size: Number(e.target.value) }))} />
                  <b>{brush.size}px</b>
                </label>
                <label>
                  Opacidade
                  <input
                    type="range"
                    min="0.05"
                    max="1"
                    step="0.05"
                    value={brush.opacity}
                    onChange={(e) => setBrush((v) => ({ ...v, opacity: Number(e.target.value) }))}
                  />
                  <b>{Math.round(brush.opacity * 100)}%</b>
                </label>
              </section>
            )}

            <section>
              <h4>{layersOnly ? "TEXTURA PNG" : "LAYERS"}</h4>
              <div className="v80-layer-actions atlas-layer-actions-extended">
                {!layersOnly && (
                  <>
                    <button onClick={() => addLayer()}>
                      <Plus size={13} /> Nova
                    </button>
                    <button onClick={addTextLayer}>
                      <Type size={13} /> Texto
                    </button>
                    <button onClick={() => addShapeLayer("rect")}>
                      <Square size={13} /> Retângulo
                    </button>
                    <button onClick={() => addShapeLayer("circle")}>
                      <Circle size={13} /> Círculo
                    </button>
                  </>
                )}
                <label>
                  <ImagePlus size={13} /> {layersOnly ? "Importar PNG" : "Arte/Logo"}
                  <input
                    hidden
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      importImage(e.target.files?.[0]);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
              </div>
              <div className="v80-layer-list">
                {[...layers].reverse().map((layer) => (
                  <button key={layer.id} className={activeId === layer.id ? "active" : ""} onClick={() => setActiveId(layer.id)}>
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        updateLayer(layer.id, { visible: !layer.visible });
                      }}
                    >
                      {layer.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                    </span>
                    <b>{layer.name}</b>
                    {layer.locked ? <Lock size={11} /> : null}
                  </button>
                ))}
              </div>
            </section>

            {active && (
              <section>
                <h4>CAMADA ATIVA</h4>
                <label>
                  Nome
                  <input value={active.name} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { name: e.target.value })} />
                </label>
                <div className="v81-layer-lock">
                  <span>{active.kind === "text" ? "Texto" : active.kind === "shape" ? "Forma" : "Bitmap"}</span>
                  <button onClick={() => { pushHistory(); updateLayer(active.id, { locked: !active.locked }); }}>
                    {active.locked ? <><Unlock size={12} /> desbloquear</> : <><Lock size={12} /> bloquear</>}
                  </button>
                </div>
                <label>
                  Blend
                  <select value={active.blend} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { blend: e.target.value as BlendMode })}>
                    <option value="source-over">Normal</option>
                    <option value="multiply">Multiply</option>
                    <option value="screen">Screen</option>
                    <option value="overlay">Overlay</option>
                    <option value="lighter">Add</option>
                    <option value="soft-light">Soft light</option>
                  </select>
                </label>
                <label>
                  Opacidade
                  <input type="range" min="0" max="1" step="0.02" value={active.opacity} onPointerDown={pushHistory} onChange={(e) => updateLayer(active.id, { opacity: Number(e.target.value) })} />
                </label>
                {active.kind === "text" && (
                  <>
                    <label>
                      Conteúdo
                      <textarea value={active.text || ""} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { text: e.target.value })} rows={3} />
                    </label>
                    <label>
                      Fonte
                      <select value={active.fontFamily || "Arial"} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { fontFamily: e.target.value })}>
                        <option value="Arial">Arial</option>
                        <option value="Impact">Impact</option>
                        <option value="Verdana">Verdana</option>
                        <option value="Tahoma">Tahoma</option>
                        <option value="Trebuchet MS">Trebuchet MS</option>
                        <option value="Times New Roman">Times New Roman</option>
                      </select>
                    </label>
                    <label>
                      Alinhamento
                      <select value={active.textAlign || "center"} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { textAlign: e.target.value as TextAlignMode })}>
                        <option value="left">Esquerda</option>
                        <option value="center">Centro</option>
                        <option value="right">Direita</option>
                      </select>
                    </label>
                    <div className="atlas-mini-grid">
                      <label>
                        Cor
                        <input type="color" value={active.fillColor || "#ffffff"} onChange={(e) => updateLayer(active.id, { fillColor: e.target.value })} />
                      </label>
                      <label>
                        Contorno
                        <input type="color" value={active.strokeColor || "#000000"} onChange={(e) => updateLayer(active.id, { strokeColor: e.target.value })} />
                      </label>
                    </div>
                    <label>
                      Tamanho da fonte
                      <input type="range" min="8" max={Math.max(canvasWidth, canvasHeight)} step="1" value={active.fontSize || 80} onPointerDown={pushHistory} onChange={(e) => updateLayer(active.id, { fontSize: Number(e.target.value) })} />
                    </label>
                    <div className="atlas-mini-grid">
                      <label>
                        Peso
                        <input type="number" min="100" max="900" step="100" value={active.fontWeight || 800} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { fontWeight: clamp(Number(e.target.value), 100, 900) })} />
                      </label>
                      <label>
                        Contorno px
                        <input type="number" min="0" max="120" step="1" value={active.strokeWidth || 0} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { strokeWidth: clamp(Number(e.target.value), 0, 120) })} />
                      </label>
                    </div>
                    <label>
                      <input type="checkbox" checked={Boolean(active.italic)} onChange={(e) => updateLayer(active.id, { italic: e.target.checked })} /> Itálico
                    </label>
                  </>
                )}
                {active.kind === "shape" && (
                  <>
                    <label>
                      Tipo da forma
                      <select value={active.shapeKind || "rect"} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { shapeKind: e.target.value as ShapeKind })}>
                        <option value="rect">Retângulo</option>
                        <option value="circle">Círculo</option>
                        <option value="line">Linha</option>
                      </select>
                    </label>
                    <div className="atlas-mini-grid">
                      <label>
                        Fill
                        <input type="color" value={active.fillColor || "#ffffff"} onChange={(e) => updateLayer(active.id, { fillColor: e.target.value })} />
                      </label>
                      <label>
                        Borda
                        <input type="color" value={active.strokeColor || "#000000"} onChange={(e) => updateLayer(active.id, { strokeColor: e.target.value })} />
                      </label>
                    </div>
                    <div className="atlas-mini-grid">
                      <label>
                        Borda px
                        <input type="number" min="0" max="200" step="1" value={active.strokeWidth || 0} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { strokeWidth: clamp(Number(e.target.value), 0, 200) })} />
                      </label>
                      <label>
                        Raio
                        <input type="number" min="0" max={Math.max(canvasWidth, canvasHeight)} step="1" value={active.cornerRadius || 0} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { cornerRadius: clamp(Number(e.target.value), 0, Math.max(canvasWidth, canvasHeight)) })} />
                      </label>
                    </div>
                  </>
                )}
                {(active.kind === "text" || active.kind === "shape") && (
                  <div className="atlas-mini-grid">
                    <label>
                      Sombra
                      <input type="color" value={active.shadowColor || "#000000"} onChange={(e) => updateLayer(active.id, { shadowColor: e.target.value })} />
                    </label>
                    <label>
                      Blur
                      <input type="number" min="0" max="120" step="1" value={active.shadowBlur || 0} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { shadowBlur: clamp(Number(e.target.value), 0, 120) })} />
                    </label>
                  </div>
                )}
                <label>
                  Posição X
                  <input type="range" min="-1" max="1" step="0.005" value={active.x} onPointerDown={pushHistory} onChange={(e) => updateLayer(active.id, { x: Number(e.target.value) })} />
                  <input type="number" min="-1.5" max="1.5" step="0.01" value={active.x.toFixed(2)} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { x: clamp(Number(e.target.value), -1.5, 1.5) })} />
                </label>
                <label>
                  Posição Y
                  <input type="range" min="-1" max="1" step="0.005" value={active.y} onPointerDown={pushHistory} onChange={(e) => updateLayer(active.id, { y: Number(e.target.value) })} />
                  <input type="number" min="-1.5" max="1.5" step="0.01" value={active.y.toFixed(2)} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { y: clamp(Number(e.target.value), -1.5, 1.5) })} />
                </label>
                <div className="atlas-nudge-row">
                  <button disabled={!canEditLayer} onClick={() => { pushHistory(); updateLayer(active.id, { y: clamp(active.y - 0.01, -1.5, 1.5) }); }}><ArrowUp size={12} /> cima</button>
                  <button disabled={!canEditLayer} onClick={() => { pushHistory(); updateLayer(active.id, { x: clamp(active.x - 0.01, -1.5, 1.5) }); }}><ArrowLeft size={12} /> esq</button>
                  <button disabled={!canEditLayer} onClick={() => { pushHistory(); updateLayer(active.id, { x: clamp(active.x + 0.01, -1.5, 1.5) }); }}><ArrowRight size={12} /> dir</button>
                  <button disabled={!canEditLayer} onClick={() => { pushHistory(); updateLayer(active.id, { y: clamp(active.y + 0.01, -1.5, 1.5) }); }}><ArrowDown size={12} /> baixo</button>
                </div>
                <div className="v81-layer-lock">
                  <span>Escala</span>
                  <button onClick={() => { pushHistory(); updateLayer(active.id, { lockAspect: !active.lockAspect, ...(active.lockAspect ? {} : { scaleY: active.scaleX }) }); }}>
                    {active.lockAspect ? "🔒 proporção" : "🔓 livre"}
                  </button>
                </div>
                <label>
                  Largura
                  <input type="range" min="0.05" max="4" step="0.01" value={active.scaleX} onPointerDown={pushHistory} onChange={(e) => { const value = Number(e.target.value); updateLayer(active.id, active.lockAspect ? { scaleX: value, scaleY: value } : { scaleX: value }); }} />
                  <input type="number" min="0.05" max="8" step="0.01" value={active.scaleX.toFixed(2)} onFocus={pushHistory} onChange={(e) => { const value = clamp(Number(e.target.value), 0.05, 8); updateLayer(active.id, active.lockAspect ? { scaleX: value, scaleY: value } : { scaleX: value }); }} />
                </label>
                <label>
                  Altura
                  <input type="range" min="0.05" max="4" step="0.01" value={active.scaleY} onPointerDown={pushHistory} onChange={(e) => { const value = Number(e.target.value); updateLayer(active.id, active.lockAspect ? { scaleX: value, scaleY: value } : { scaleY: value }); }} />
                  <input type="number" min="0.05" max="8" step="0.01" value={active.scaleY.toFixed(2)} onFocus={pushHistory} onChange={(e) => { const value = clamp(Number(e.target.value), 0.05, 8); updateLayer(active.id, active.lockAspect ? { scaleX: value, scaleY: value } : { scaleY: value }); }} />
                </label>
                <label>
                  Rotação
                  <input type="range" min="-180" max="180" step="1" value={active.rotation} onPointerDown={pushHistory} onChange={(e) => updateLayer(active.id, { rotation: Number(e.target.value) })} />
                  <input type="number" min="-360" max="360" step="1" value={active.rotation} onFocus={pushHistory} onChange={(e) => updateLayer(active.id, { rotation: clamp(Number(e.target.value), -360, 360) })} />
                </label>
                <div className="v81-rotation-presets">
                  {[0, 45, 90, 180, 270].map((angle) => (
                    <button key={angle} onClick={() => { pushHistory(); updateLayer(active.id, { rotation: angle }); }}>
                      {angle}°
                    </button>
                  ))}
                </div>
                <div className="atlas-mini-actions">
                  <button onClick={() => { pushHistory(); updateLayer(active.id, { x: 0, y: 0 }); }}>Centralizar</button>
                  <button onClick={() => { pushHistory(); updateLayer(active.id, { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 }); }}>Reset</button>
                </div>
                <div className="atlas-mini-grid atlas-align-grid">
                  <button onClick={() => alignActive("left")}>Align left</button>
                  <button onClick={() => alignActive("center")}>Align center</button>
                  <button onClick={() => alignActive("right")}>Align right</button>
                  <button onClick={() => alignActive("top")}>Align top</button>
                  <button onClick={() => alignActive("middle")}>Align middle</button>
                  <button onClick={() => alignActive("bottom")}>Align bottom</button>
                </div>
                <div className="atlas-mini-actions">
                  <button onClick={() => fitActiveToCanvas("contain")}>Fit contain</button>
                  <button onClick={() => fitActiveToCanvas("cover")}>Fit cover</button>
                </div>
                <div className="v80-layer-tools">
                  <button onClick={() => moveLayer(active.id, 1)} title="Subir"><ArrowUp size={13} /></button>
                  <button onClick={() => moveLayer(active.id, -1)} title="Descer"><ArrowDown size={13} /></button>
                  <button onClick={() => duplicateLayer(active)} title="Duplicar"><Copy size={13} /></button>
                  <button onClick={() => flipActive(true)} title="Flip horizontal"><FlipHorizontal2 size={13} /></button>
                  <button onClick={() => flipActive(false)} title="Flip vertical"><FlipVertical2 size={13} /></button>
                  <button onClick={() => { pushHistory(); updateLayer(active.id, { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 }); }} title="Reset"><RotateCcw size={13} /></button>
                  <button onClick={() => { pushHistory(); setLayers((value) => value.filter((layer) => layer.id !== active.id)); setActiveId(null); markDirty(); }} title="Excluir"><Trash2 size={13} /></button>
                </div>
                <div className="atlas-mini-actions" style={{ marginTop: 10 }}>
                  <button
                    disabled={!canEditLayer}
                    onClick={() => {
                      pushHistory();
                      ensureLayerMask(active);
                      setLayers((current) => [...current]);
                      setPaintRevision((v) => v + 1);
                      setTool("mask-brush");
                    }}
                  >
                    <Sparkles size={12} /> Criar máscara
                  </button>
                  <button
                    disabled={!active?.mask}
                    onClick={() => { pushHistory(); applyLayerMask(active.id); }}
                  >
                    Aplicar máscara
                  </button>
                  <button
                    disabled={!active?.mask}
                    onClick={() => { pushHistory(); removeLayerMask(active.id); }}
                  >
                    Remover máscara
                  </button>
                </div>
                {active?.mask && (
                  <p style={{ fontSize: 11, opacity: 0.7, marginTop: 6, lineHeight: 1.4 }}>
                    Máscara ativa: use a ferramenta <b>Pincel máscara (K)</b> para apagar áreas.
                  </p>
                )}
              </section>
            )}

            {!layersOnly && (
              <details className="atlas-inspector-details">
                <summary>PATCH 3D</summary>
                <p>Converte a camada ativa em relevo de normal map, útil para patch bordado/borracha.</p>
                <label>
                  Profundidade
                  <input type="range" min="0.5" max="6" step="0.1" value={patchDepth} onChange={(e) => setPatchDepth(Number(e.target.value))} />
                  <b>{patchDepth.toFixed(1)}x</b>
                </label>
                <button
                  onClick={async () => {
                    const blob = await canvasBlob(normalFromCanvas(active?.canvas || composite(), patchDepth));
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = "atlas_patch_normal.png";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                  }}
                >
                  <Sparkles size={13} /> Gerar normal map
                </button>
              </details>
            )}

            <details className="atlas-inspector-details">
              <summary>PHOTOSHOP CONNECTOR</summary>
              <div className="v81-layer-lock" style={{ marginBottom: 8 }}>
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontWeight: 600,
                    color: psConnected ? "#4ade80" : "#f87171",
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 999,
                      background: psConnected ? "#4ade80" : "#f87171",
                      boxShadow: psConnected ? "0 0 8px #4ade80" : "none",
                      display: "inline-block",
                    }}
                  />
                  Status: {psConnected ? "Arquivo conectado" : "Desconectado"}
                </span>
              </div>
              <button
                onClick={psToggleConnection}
                style={{ marginBottom: 8, width: "100%" }}
              >
                {psConnected ? "Desconectar" : "Conectar"}
              </button>
              <button
                onClick={psSendToPhotoshop}
                disabled={!baseCanvas && layers.length === 0}
                style={{ marginBottom: 8, width: "100%" }}
              >
                <ArrowDown size={13} /> Enviar para Photoshop
              </button>
              <div className="v80-layer-actions atlas-layer-actions-extended" style={{ marginBottom: 8 }}>
                <button onClick={() => psUpdateFromPhotoshop("replace")}>
                  <ArrowUp size={13} /> Substituir base
                </button>
                <button onClick={() => psUpdateFromPhotoshop("layer")}>
                  <ImagePlus size={13} /> Nova camada
                </button>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                <input
                  type="checkbox"
                  checked={psAutoSync}
                  onChange={(e) => setPsAutoSync(e.target.checked)}
                  disabled={!psConnected}
                />
                <span style={{ opacity: psConnected ? 1 : 0.5 }}>
                  Auto Sync {psAutoSync ? "ON" : "OFF"}
                </span>
              </label>
              <p style={{ fontSize: 11, opacity: 0.65, marginTop: 8, lineHeight: 1.4 }}>
                Conecte um PNG, abra-o no Photoshop e salve no mesmo arquivo. Auto Sync importa as alterações salvas; Enviar atualiza o PNG. O status indica acesso ao arquivo compartilhado.
              </p>
            </details>

            <details className="atlas-inspector-details">
              <summary>ATALHOS</summary>
              <p>B=Pintar · E=Borracha · K=Pincel máscara · G=Fill · I=Conta-gotas · V=Mover · M=Seleção · C=Crop · X=Recorte · Shift+X=Máscara · Ctrl/Cmd+D=Duplicar · Del=Excluir · Ctrl/Cmd+Z/Y=Undo/Redo · setas=ajuste fino · Shift+handle=proporção.</p>
              <p>Também dá para colar imagem com <b>Ctrl/Cmd+V</b> (PNG/JPG/WebP).</p>
            </details>
            {notice && <p className="v80-notice">{notice}</p>}
            <input
              ref={psFileInputRef}
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                psOnFileChosen(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
          </aside>
        </div>
      </div>
    );
  },
);

TextureWorkbench.displayName = "TextureWorkbench";

