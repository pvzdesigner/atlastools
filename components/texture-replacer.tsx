"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Eye, EyeOff, FileImage, Layers3, LoaderCircle, Maximize2, Minimize2, Move, RefreshCcw, RotateCcw, ScanLine, UploadCloud } from "lucide-react";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseRageFile, parseUploads, readableBytes } from "@/lib/rage/client";
import { rebuildYtd } from "@/lib/rage/resource-rebuild";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTextureReplacement } from "@/lib/ped-studio/replacement";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { disposeModel, loadBrowserModel, type BrowserLoadedModel } from "@/lib/browser-model";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { ModelPreview } from "./model-preview";
import { BrowserObjectPreview } from "./browser-object-preview";
import { ToolShell } from "./tool-shell";
import { UploadedFileLibrary } from "./uploaded-file-library";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";

type PreviewMode = "auto" | "vehicle" | "clothing" | "ped";
type StageMode = "texture-uv" | "texture" | "uv";
type Replacement = { rgba: Uint8Array; width: number; height: number; fileName: string };

function textureId(texture: ParsedTexture) { return `${(texture.sourceFileName || "").toLowerCase()}::${texture.name.toLowerCase()}`; }
function sourceEntryForTexture(entries: ResourceEntry[], texture: ParsedTexture) {
  const source = baseName(texture.sourceFileName || "").toLowerCase();
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (source) { const exact = ytds.find((entry) => baseName(entry.path).toLowerCase() === source); if (exact) return exact; }
  return ytds.length === 1 ? ytds[0] : undefined;
}
function meshesForPreview(assets: ParsedAsset[], entries: ResourceEntry[], mode: PreviewMode): ParsedMesh[] {
  const yfts = assets.filter((asset) => asset.kind === "yft");
  const ydds = assets.filter((asset) => asset.kind === "ydd");
  if (mode === "vehicle" || (mode === "auto" && yfts.length)) {
    const primary = choosePrimaryVehicleYft(entries); const primaryName = baseName(primary?.path || "").toLowerCase();
    const asset = yfts.find((item) => item.fileName.toLowerCase() === primaryName) || yfts[0];
    return asset?.drawables.flatMap((drawable) => drawable.meshes) || [];
  }
  return ydds.flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
}
type TextureTransform = { x: number; y: number; scale: number };
const DEFAULT_TEXTURE_TRANSFORM: TextureTransform = { x: 0, y: 0, scale: 1 };

function textureKey(value?: string) {
  return (value || "").trim().replace(/^.*[\\/]/, "").replace(/\.(dds|png|jpg|jpeg|webp|bmp|tga)$/i, "").toLowerCase();
}

function matchingUvMeshes(meshes: ParsedMesh[], texture?: ParsedTexture) {
  if (!texture) return [] as ParsedMesh[];
  const wanted = textureKey(texture.name);
  if (!wanted) return [] as ParsedMesh[];
  const primary = meshes.filter((mesh) => [mesh.textureName, mesh.material?.textureName]
    .some((name) => textureKey(name) === wanted));
  const referenced = meshes.filter((mesh) => (mesh.textureReferences || [])
    .some((ref) => textureKey(ref.name) === wanted));
  const named = meshes.filter((mesh) => (mesh.textureNames || []).some((name) => textureKey(name) === wanted));
  const matches = primary.length ? primary : referenced.length ? referenced : named;
  if (!matches.length) return [] as ParsedMesh[];
  const lods = matches.map((mesh) => mesh.lod).filter(Number.isFinite);
  const bestLod = lods.length ? Math.min(...lods) : null;
  const best = bestLod == null ? matches : matches.filter((mesh) => mesh.lod === bestLod);
  const seen = new Set<string>();
  return best.filter((mesh) => {
    const key = mesh.id || `${mesh.drawableName}:${mesh.materialIndex}:${mesh.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function canvasFromRgba(rgba: ArrayLike<number>, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const safe = new Uint8ClampedArray(rgba.length);
  safe.set(rgba);
  ctx.putImageData(new ImageData(safe, canvas.width, canvas.height), 0, 0);
  return canvas;
}

const originalCanvasCache = new WeakMap<ParsedTexture, HTMLCanvasElement>();
const replacementCanvasCache = new WeakMap<Replacement, HTMLCanvasElement>();
function originalTextureCanvas(texture: ParsedTexture) {
  const cached = originalCanvasCache.get(texture); if (cached) return cached;
  const canvas = canvasFromRgba(decodeTexture(texture), texture.width, texture.height); originalCanvasCache.set(texture, canvas); return canvas;
}
function replacementTextureCanvas(replacement: Replacement) {
  const cached = replacementCanvasCache.get(replacement); if (cached) return cached;
  const canvas = canvasFromRgba(replacement.rgba, replacement.width, replacement.height); replacementCanvasCache.set(replacement, canvas); return canvas;
}

function nextPowerOfTwo(value: number) {
  let result = 1;
  while (result < value && result < 8192) result *= 2;
  return result;
}

function workingTextureDimensions(target: ParsedTexture, replacement?: Replacement, maxDimension = 4096) {
  const baseW = Math.max(1, target.width);
  const baseH = Math.max(1, target.height);
  if (!replacement) return { width: baseW, height: baseH, upscaled: false };

  // A 4x4/16x16 paint placeholder cannot preserve a logo or lettering. Grow in
  // powers of two while keeping the ORIGINAL texture aspect ratio, which keeps
  // normalized UV coordinates stable on the GTA mesh.
  const ratio = Math.max(1, replacement.width / baseW, replacement.height / baseH);
  const requestedScale = nextPowerOfTwo(ratio);
  const capScale = Math.max(1, Math.floor(Math.min(maxDimension / baseW, maxDimension / baseH)));
  const scale = Math.max(1, Math.min(requestedScale, capScale));
  const width = Math.max(baseW, Math.min(maxDimension, Math.round(baseW * scale)));
  const height = Math.max(baseH, Math.min(maxDimension, Math.round(baseH * scale)));
  return { width, height, upscaled: width !== baseW || height !== baseH };
}

function renderComposedTexture(canvas: HTMLCanvasElement, target: ParsedTexture, replacement: Replacement, transform: TextureTransform, maxDimension = Number.POSITIVE_INFINITY) {
  const working = workingTextureDimensions(target, replacement, Number.isFinite(maxDimension) ? Math.max(1, maxDimension) : 4096);
  const downscale = Number.isFinite(maxDimension) ? Math.min(1, maxDimension / Math.max(working.width, working.height)) : 1;
  const width = Math.max(1, Math.round(working.width * downscale));
  const height = Math.max(1, Math.round(working.height * downscale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas de textura indisponível.");
  ctx.clearRect(0, 0, width, height);

  try {
    const original = originalTextureCanvas(target);
    ctx.drawImage(original, 0, 0, width, height);
  } catch {
    ctx.clearRect(0, 0, width, height);
  }

  const source = replacementTextureCanvas(replacement);
  const scale = Math.max(0.05, Math.min(6, transform.scale || 1));
  const drawW = width * scale;
  const drawH = height * scale;
  const x = (width - drawW) / 2 + transform.x * width;
  const y = (height - drawH) / 2 + transform.y * height;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, x, y, drawW, drawH);
  return canvas;
}

function composeTextureCanvas(target: ParsedTexture, replacement: Replacement, transform: TextureTransform, maxDimension = Number.POSITIVE_INFINITY) {
  return renderComposedTexture(document.createElement("canvas"), target, replacement, transform, maxDimension);
}

function replacementFromCanvas(canvas: HTMLCanvasElement, fileName: string): Replacement {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas de textura indisponível.");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { rgba: new Uint8Array(image.data), width: canvas.width, height: canvas.height, fileName };
}

function makePreviewCanvas(replacement: Replacement, target: ParsedTexture, transform: TextureTransform = DEFAULT_TEXTURE_TRANSFORM) {
  return composeTextureCanvas(target, replacement, transform, 1024);
}

function TextureThumb({ texture, replacement, transform }: { texture: ParsedTexture; replacement?: Replacement; transform?: TextureTransform }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return; const ctx = canvas.getContext("2d"); if (!ctx) return;
    try {
      let temp: HTMLCanvasElement;
      if (replacement) temp = composeTextureCanvas(texture, replacement, transform || DEFAULT_TEXTURE_TRANSFORM, 192);
      else temp = originalTextureCanvas(texture);
      canvas.width = 58; canvas.height = 58; ctx.clearRect(0, 0, 58, 58); ctx.drawImage(temp, 0, 0, 58, 58);
    } catch { canvas.width = 58; canvas.height = 58; ctx.fillStyle = "#161a1d"; ctx.fillRect(0, 0, 58, 58); }
  }, [texture, replacement, transform]);
  return <canvas ref={ref}/>;
}

function uvEdgeKey(a: [number, number], b: [number, number]) {
  const q = (value: number) => Math.round(value * 100000);
  const aa = `${q(a[0])},${q(a[1])}`;
  const bb = `${q(b[0])},${q(b[1])}`;
  return aa < bb ? `${aa}|${bb}` : `${bb}|${aa}`;
}

function drawUvBoundary(ctx: CanvasRenderingContext2D, triangles: Array<[[number, number], [number, number], [number, number]]>, width: number, height: number) {
  const edges = new Map<string, { a: [number, number]; b: [number, number]; count: number }>();
  const add = (a: [number, number], b: [number, number]) => {
    const key = uvEdgeKey(a, b); const current = edges.get(key);
    if (current) current.count += 1; else edges.set(key, { a, b, count: 1 });
  };
  for (const triangle of triangles) { add(triangle[0], triangle[1]); add(triangle[1], triangle[2]); add(triangle[2], triangle[0]); }
  ctx.strokeStyle = "rgba(255,104,70,.94)";
  ctx.lineWidth = Math.max(1, Math.min(width, height) / 760);
  ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.beginPath();
  for (const edge of edges.values()) {
    if (edge.count !== 1) continue;
    ctx.moveTo(edge.a[0] * width, (1 - edge.a[1]) * height);
    ctx.lineTo(edge.b[0] * width, (1 - edge.b[1]) * height);
  }
  ctx.stroke();
}

function drawParsedUv(ctx: CanvasRenderingContext2D, meshes: ParsedMesh[], width: number, height: number) {
  const triangles: Array<[[number, number], [number, number], [number, number]]> = [];
  for (const mesh of meshes) {
    const uv = mesh.uvs; const indices = mesh.indices;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
      if (c + 1 >= uv.length) continue;
      const points: [[number, number], [number, number], [number, number]] = [[uv[a], uv[a + 1]], [uv[b], uv[b + 1]], [uv[c], uv[c + 1]]];
      if (points.flat().some((value) => !Number.isFinite(value) || value < -0.05 || value > 1.05)) continue;
      triangles.push(points);
    }
  }
  drawUvBoundary(ctx, triangles, width, height);
}

function browserMaterialNames(node: any): string[] {
  const materials: any[] = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
  const names: string[] = [];
  for (const material of materials) {
    const candidates = [material?.name, material?.map?.name, material?.map?.userData?.name];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.length > 0) names.push(candidate);
    }
  }
  return names;
}
function drawObjUv(ctx: CanvasRenderingContext2D, model: BrowserLoadedModel, width: number, height: number, selectedTextureName?: string) {
  const wanted = textureKey(selectedTextureName);
  const meshNodes: any[] = [];
  model.object.traverse((node) => { if ((node as any).isMesh) meshNodes.push(node); });
  const exact = wanted ? meshNodes.filter((node) => browserMaterialNames(node).some((name: string) => textureKey(name) === wanted)) : [];
  const nodes = exact.length ? exact : meshNodes;
  const triangles: Array<[[number, number], [number, number], [number, number]]> = [];
  for (const node of nodes) {
    const geometry = node.geometry; const uv = geometry?.getAttribute?.("uv"); if (!uv) continue; const index = geometry.index;
    const count = index ? index.count : uv.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
      const points: [[number, number], [number, number], [number, number]] = [[uv.getX(ia), uv.getY(ia)], [uv.getX(ib), uv.getY(ib)], [uv.getX(ic), uv.getY(ic)]];
      if (points.flat().some((value) => !Number.isFinite(value) || value < -0.05 || value > 1.05)) continue;
      triangles.push(points);
    }
  }
  drawUvBoundary(ctx, triangles, width, height);
}

function stageSize(texture: ParsedTexture, replacement?: Replacement) {
  const working = workingTextureDimensions(texture, replacement, 4096);
  const max = 1024;
  const scale = Math.min(1, max / Math.max(1, working.width), max / Math.max(1, working.height));
  return { width: Math.max(64, Math.round(working.width * scale)), height: Math.max(64, Math.round(working.height * scale)) };
}

function TextureUvStage({ texture, replacement, meshes, browserModel, mode, zoom, showOriginal, transform, onTransformChange }: {
  texture?: ParsedTexture; replacement?: Replacement; meshes: ParsedMesh[]; browserModel: BrowserLoadedModel | null; mode: StageMode; zoom: number; showOriginal: boolean; transform: TextureTransform; onTransformChange: (next: TextureTransform) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const uvOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const pendingTransformRef = useRef<TextureTransform | null>(null);
  const moveFrameRef = useRef<number | null>(null);
  const uvMeshes = useMemo(() => matchingUvMeshes(meshes, texture), [meshes, texture]);

  // UV topology can contain tens of thousands of triangles. Build its clean
  // island-boundary overlay only when the selected layer/model changes, never
  // on every mouse move of the replacement texture.
  useEffect(() => {
    if (!texture) { uvOverlayRef.current = null; return; }
    const size = stageSize(texture, replacement);
    const overlay = document.createElement("canvas"); overlay.width = size.width; overlay.height = size.height;
    const ctx = overlay.getContext("2d"); if (!ctx) { uvOverlayRef.current = null; return; }
    if (browserModel) drawObjUv(ctx, browserModel, size.width, size.height, texture.name);
    else drawParsedUv(ctx, uvMeshes, size.width, size.height);
    uvOverlayRef.current = overlay;
  }, [texture, replacement, browserModel, uvMeshes]);

  useEffect(() => {
    const canvas = ref.current; if (!canvas || !texture) return;
    const size = stageSize(texture, replacement); canvas.width = size.width; canvas.height = size.height; const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.clearRect(0, 0, size.width, size.height); const cell = 32; for (let y = 0; y < size.height; y += cell) for (let x = 0; x < size.width; x += cell) { ctx.fillStyle = ((x / cell + y / cell) % 2) ? "#15191c" : "#0f1214"; ctx.fillRect(x, y, cell, cell); }

    if (mode !== "uv") {
      try {
        const original = originalTextureCanvas(texture);
        ctx.drawImage(original, 0, 0, size.width, size.height);
        if (replacement) {
          const source = replacementTextureCanvas(replacement);
          const scale = Math.max(0.05, Math.min(6, transform.scale || 1));
          const w = size.width * scale, h = size.height * scale;
          const x = (size.width - w) / 2 + transform.x * size.width;
          const y = (size.height - h) / 2 + transform.y * size.height;
          if (showOriginal) {
            const composed = document.createElement("canvas"); composed.width = size.width; composed.height = size.height; const cctx = composed.getContext("2d");
            if (cctx) { cctx.drawImage(original, 0, 0, size.width, size.height); cctx.drawImage(source, x, y, w, h); ctx.save(); ctx.beginPath(); ctx.rect(size.width / 2, 0, size.width / 2, size.height); ctx.clip(); ctx.drawImage(composed, 0, 0); ctx.restore(); ctx.strokeStyle = "rgba(255,255,255,.62)"; ctx.setLineDash([8,8]); ctx.beginPath(); ctx.moveTo(size.width/2,0); ctx.lineTo(size.width/2,size.height); ctx.stroke(); ctx.setLineDash([]); }
          } else ctx.drawImage(source, x, y, w, h);
        }
      } catch {}
    }
    if (mode !== "texture") {
      const overlay = uvOverlayRef.current; if (overlay) ctx.drawImage(overlay, 0, 0, size.width, size.height);
    }
  }, [texture, replacement, browserModel, mode, showOriginal, transform, uvMeshes]);

  const pointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!replacement || mode === "uv") return;
    const canvas = ref.current; if (!canvas) return;
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: transform.x, startY: transform.y };
    canvas.setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current; const canvas = ref.current; if (!drag || !canvas || drag.pointerId !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (event.clientX - drag.x) / Math.max(1, rect.width);
    const dy = (event.clientY - drag.y) / Math.max(1, rect.height);
    pendingTransformRef.current = { ...transform, x: Math.max(-3, Math.min(3, drag.startX + dx)), y: Math.max(-3, Math.min(3, drag.startY + dy)) };
    if (moveFrameRef.current == null) moveFrameRef.current = requestAnimationFrame(() => {
      moveFrameRef.current = null; const next = pendingTransformRef.current; pendingTransformRef.current = null; if (next) onTransformChange(next);
    });
  };
  const pointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = ref.current;
    if (dragRef.current?.pointerId === event.pointerId) {
      const pending = pendingTransformRef.current; pendingTransformRef.current = null; if (pending) onTransformChange(pending);
      dragRef.current = null; try { canvas?.releasePointerCapture(event.pointerId); } catch {}
    }
  };
  useEffect(() => () => { if (moveFrameRef.current != null) cancelAnimationFrame(moveFrameRef.current); }, []);

  const uvCount = browserModel ? null : uvMeshes.length;
  return <div className={`atlas-texture-stage-scroll ${replacement && mode !== "uv" ? "can-move-texture" : ""}`}>
    <canvas ref={ref} style={{ width: `${zoom}%`, height: "auto" }} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}/>
    {mode !== "texture" && !browserModel && uvCount === 0 && <div className="atlas-texture-uv-empty"><ScanLine size={18}/><b>Sem UV vinculada a este slot</b><span>O ATLAS não mistura UVs de outras texturas. Selecione outro slot ou confira o material do modelo.</span></div>}
    {replacement && mode !== "uv" && <div className="atlas-texture-move-hint"><Move size={13}/> Arraste para mover a textura</div>}
  </div>;
}

export function TextureReplacer({ onBack }: { onBack: () => void }) {
  const sourceInputRef = useRef<HTMLInputElement>(null); const replacementInputRef = useRef<HTMLInputElement>(null); const recoveryAttemptedRef = useRef(false); const pendingRecoveryRef = useRef<Array<{ id: string; file: File }>>([]);
  const [entries, setEntries] = useState<ResourceEntry[]>([]); const [assets, setAssets] = useState<ParsedAsset[]>([]); const [sourceFiles, setSourceFiles] = useState<File[]>([]); const [browserModel, setBrowserModel] = useState<BrowserLoadedModel | null>(null);
  const [selectedTextureId, setSelectedTextureId] = useState(""); const [replacements, setReplacements] = useState<Record<string, Replacement>>({}); const [replacementFiles, setReplacementFiles] = useState<Record<string, File>>({}); const [previewCanvases, setPreviewCanvases] = useState<Record<string, HTMLCanvasElement>>({}); const [previewRevision, setPreviewRevision] = useState(0); const previewFrameRef = useRef<number | null>(null); const [textureTransforms, setTextureTransforms] = useState<Record<string, TextureTransform>>({}); const [transformsLoaded, setTransformsLoaded] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("auto"); const [stageMode, setStageMode] = useState<StageMode>("texture-uv"); const [zoom, setZoom] = useState(72); const [showOriginal, setShowOriginal] = useState(false); const [previewExpanded, setPreviewExpanded] = useState(false);
  const [loading, setLoading] = useState(false); const [exporting, setExporting] = useState(false); const [notice, setNotice] = useState("Carregue YFT/YDD/OBJ + YTD ou um ZIP do resource."); const [validated, setValidated] = useState(false);

  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const selectedTexture = useMemo(() => textures.find((texture) => textureId(texture) === selectedTextureId) || textures[0], [textures, selectedTextureId]);
  const selectedKey = selectedTexture ? textureId(selectedTexture) : "";
  const selectedReplacement = selectedTexture ? replacements[selectedKey] : undefined;
  const selectedTransform = selectedKey ? textureTransforms[selectedKey] || DEFAULT_TEXTURE_TRANSFORM : DEFAULT_TEXTURE_TRANSFORM;
  const selectedWorkingSize = selectedTexture ? workingTextureDimensions(selectedTexture, selectedReplacement, 4096) : null;
  const selectedCanvas = selectedTexture ? previewCanvases[selectedTexture.name.toLowerCase()] || null : null;
  const previewMeshes = useMemo(() => meshesForPreview(assets, entries, previewMode), [assets, entries, previewMode]);
  const selectedUvMeshes = useMemo(() => matchingUvMeshes(previewMeshes, selectedTexture), [previewMeshes, selectedTexture]);
  const sourceYtd = useMemo(() => selectedTexture ? sourceEntryForTexture(entries, selectedTexture) : undefined, [entries, selectedTexture]);
  const effectiveMode: Exclude<PreviewMode, "auto"> = previewMode === "auto" ? (assets.some((asset) => asset.kind === "yft") ? "vehicle" : "clothing") : previewMode;
  const changedCount = Object.keys(replacements).length;

  const loadSources = async (files: File[]) => {
    setLoading(true); setValidated(false); setNotice("Lendo modelo, UVs e dicionários de textura…");
    try {
      const total = files.reduce((sum, file) => sum + file.size, 0); if (total > 500 * 1024 * 1024) throw new Error("O conjunto passa de 500 MB. Abra somente o resource necessário.");
      const objectFiles = files.filter((file) => ["obj", "mtl", "png", "jpg", "jpeg", "webp", "bmp"].includes(extOf(file.name)));
      const rageFiles = files.filter((file) => !["obj", "mtl"].includes(extOf(file.name)));
      const [parsed, resourceEntries, nextBrowserModel] = await Promise.all([
        parseUploads(rageFiles), collectResourceEntries(files), objectFiles.some((file) => extOf(file.name) === "obj") ? loadBrowserModel(objectFiles) : Promise.resolve(null),
      ]);
      const ytdAssets = parsed.assets.filter((asset) => asset.kind === "ytd" && asset.textures.length); if (!ytdAssets.length) throw new Error("Nenhum YTD editável foi encontrado. Para OBJ, envie também o YTD que receberá a textura.");
      if (browserModel && browserModel !== nextBrowserModel) disposeModel(browserModel.object);
      setBrowserModel(nextBrowserModel); setAssets(parsed.assets); setEntries(resourceEntries); setSourceFiles(files); setReplacements({}); setReplacementFiles({}); setPreviewCanvases({});
      void saveWorkspaceFiles("texture-replacer-source", files).catch(() => undefined); void saveUploadedFiles(files, "texture-editor").catch(() => undefined);
      const firstTexture = ytdAssets[0].textures[0]; setSelectedTextureId(textureId(firstTexture));
      const modelCount = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").length + (nextBrowserModel ? 1 : 0);
      setNotice(`${ytdAssets.length} YTD(s), ${texturesCount(ytdAssets)} textura(s) e ${modelCount} modelo(s) carregados.${nextBrowserModel ? " OBJ aceito com UV real." : ""}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao carregar os arquivos."); }
    finally { setLoading(false); }
  };

  const selectTexture = (texture: ParsedTexture) => { const id = textureId(texture); setSelectedTextureId(id); try { window.localStorage.setItem("atlas:texture-studio:selected", id); } catch {} setValidated(false); setNotice(`Editando ${texture.name} · ${texture.width}×${texture.height}.`); };
  const persistReplacementFiles = (nextFiles: Record<string, File>) => { const pairs = Object.entries(nextFiles); try { window.localStorage.setItem("atlas:texture-studio:replacement-ids", JSON.stringify(pairs.map(([id]) => id))); } catch {} if (pairs.length) void saveWorkspaceFiles("texture-replacer-replacements", pairs.map(([, file]) => file)).catch(() => undefined); else void clearWorkspaceFiles("texture-replacer-replacements").catch(() => undefined); };
  const loadReplacement = async (file: File) => {
    if (!selectedTexture) return; setValidated(false); setNotice("Preparando nova textura…");
    try {
      const decoded = await decodeTextureReplacement(file); const next = { ...decoded, fileName: file.name }; const key = textureId(selectedTexture);
      setReplacements((current) => ({ ...current, [key]: next })); setTextureTransforms((current) => ({ ...current, [key]: current[key] || DEFAULT_TEXTURE_TRANSFORM }));
      const nextFiles = { ...replacementFiles, [key]: file }; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); void saveUploadedFiles([file], "texture-editor").catch(() => undefined);
      const working = workingTextureDimensions(selectedTexture, next, 4096);
      setNotice(working.upscaled ? `${selectedTexture.name} recebeu ${file.name}. O slot ${selectedTexture.width}×${selectedTexture.height} será reconstruído em ${working.width}×${working.height} para não destruir detalhes.` : `${selectedTexture.name} recebeu ${file.name}. Resolução ${working.width}×${working.height} · ${selectedTexture.formatName}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível ler a nova textura."); }
  };
  const removeReplacement = () => { if (!selectedTexture) return; const key = textureId(selectedTexture); setReplacements((current) => { const next = { ...current }; delete next[key]; return next; }); setPreviewCanvases((current) => { const next = { ...current }; delete next[selectedTexture.name.toLowerCase()]; return next; }); setTextureTransforms((current) => { const next = { ...current }; delete next[key]; return next; }); const nextFiles = { ...replacementFiles }; delete nextFiles[key]; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); setValidated(false); };

  useEffect(() => { if (recoveryAttemptedRef.current) return; recoveryAttemptedRef.current = true; void Promise.all([loadWorkspaceFiles("texture-replacer-source"), loadWorkspaceFiles("texture-replacer-replacements")]).then(async ([savedSources, savedReplacements]) => { let ids: string[] = []; try { ids = JSON.parse(window.localStorage.getItem("atlas:texture-studio:replacement-ids") || "[]") as string[]; } catch {} pendingRecoveryRef.current = savedReplacements.map((file, index) => ({ id: ids[index] || "", file })).filter((item) => item.id); if (!savedSources.length) return; setNotice("Restaurando Texture Studio antes do F5…"); await loadSources(savedSources); }).catch(() => undefined); }, []);
  useEffect(() => { if (!textures.length || !pendingRecoveryRef.current.length) return; const pending = pendingRecoveryRef.current; pendingRecoveryRef.current = []; void (async () => { const restored: Record<string, Replacement> = {}; const restoredFiles: Record<string, File> = {}; const canvases: Record<string, HTMLCanvasElement> = {}; for (const item of pending) { const texture = textures.find((candidate) => textureId(candidate) === item.id); if (!texture) continue; try { const decoded = await decodeTextureReplacement(item.file); const replacement = { ...decoded, fileName: item.file.name }; restored[item.id] = replacement; restoredFiles[item.id] = item.file; canvases[texture.name.toLowerCase()] = makePreviewCanvas(replacement, texture); } catch {} } if (Object.keys(restored).length) { setReplacements(restored); setReplacementFiles(restoredFiles); setPreviewCanvases(canvases); setTextureTransforms((current) => { const next = { ...current }; for (const id of Object.keys(restored)) next[id] ||= DEFAULT_TEXTURE_TRANSFORM; return next; }); setNotice(`${Object.keys(restored).length} textura(s) restaurada(s) após o F5.`); } try { const selected = window.localStorage.getItem("atlas:texture-studio:selected"); if (selected && textures.some((texture) => textureId(texture) === selected)) setSelectedTextureId(selected); } catch {} })(); }, [textures]);
  useEffect(() => { try { const raw = window.localStorage.getItem("atlas:texture-studio:view:v2"); if (raw) { const saved = JSON.parse(raw) as { previewMode?: PreviewMode; stageMode?: StageMode; zoom?: number; showOriginal?: boolean }; if (saved.previewMode) setPreviewMode(saved.previewMode); if (saved.stageMode) setStageMode(saved.stageMode); if (typeof saved.zoom === "number") setZoom(Math.max(35, Math.min(160, saved.zoom))); if (typeof saved.showOriginal === "boolean") setShowOriginal(saved.showOriginal); } } catch {} }, []);
  useEffect(() => { try { window.localStorage.setItem("atlas:texture-studio:view:v2", JSON.stringify({ previewMode, stageMode, zoom, showOriginal })); } catch {} }, [previewMode, stageMode, zoom, showOriginal]);
  useEffect(() => { try { const raw = window.localStorage.getItem("atlas:texture-studio:transforms:v1"); if (raw) { const parsed = JSON.parse(raw) as Record<string, TextureTransform>; setTextureTransforms(parsed || {}); } } catch {} finally { setTransformsLoaded(true); } }, []);
  useEffect(() => {
    if (!transformsLoaded) return;
    const timer = window.setTimeout(() => { try { window.localStorage.setItem("atlas:texture-studio:transforms:v1", JSON.stringify(textureTransforms)); } catch {} }, 250);
    return () => window.clearTimeout(timer);
  }, [textureTransforms, transformsLoaded]);
  // Build/remove GPU preview canvases only when the replacement SET changes.
  // Moving/scaling a texture mutates the existing canvas and increments a cheap
  // revision instead of rebuilding the complete Three.js scene every pointer event.
  useEffect(() => {
    setPreviewCanvases((current) => {
      const next: Record<string, HTMLCanvasElement> = {};
      for (const texture of textures) {
        const key = textureId(texture); const replacement = replacements[key]; if (!replacement) continue;
        const name = texture.name.toLowerCase(); const canvas = current[name] || document.createElement("canvas");
        try { renderComposedTexture(canvas, texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM, 512); } catch {}
        next[name] = canvas;
      }
      return next;
    });
  }, [textures, replacements]);
  useEffect(() => {
    if (!selectedTexture || !selectedReplacement) return;
    const canvas = previewCanvases[selectedTexture.name.toLowerCase()]; if (!canvas) return;
    if (previewFrameRef.current != null) cancelAnimationFrame(previewFrameRef.current);
    previewFrameRef.current = requestAnimationFrame(() => {
      previewFrameRef.current = null;
      try { renderComposedTexture(canvas, selectedTexture, selectedReplacement, selectedTransform, 512); setPreviewRevision((value) => value + 1); } catch {}
    });
  }, [selectedTexture, selectedReplacement, selectedTransform, previewCanvases]);
  useEffect(() => () => { if (previewFrameRef.current != null) cancelAnimationFrame(previewFrameRef.current); if (browserModel) disposeModel(browserModel.object); }, [browserModel]);

  const exportYtd = async () => {
    if (!selectedTexture || !sourceYtd) return; const sourceName = baseName(sourceYtd.path).toLowerCase();
    const changes = textures.filter((texture) => baseName(texture.sourceFileName || "").toLowerCase() === sourceName || (!texture.sourceFileName && sourceYtd)).flatMap((texture) => { const key = textureId(texture); const replacement = replacements[key]; if (!replacement) return []; const canvas = composeTextureCanvas(texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM); const composed = replacementFromCanvas(canvas, replacement.fileName); return [{ texture, replacement: composed, targetWidth: canvas.width, targetHeight: canvas.height }]; });
    if (!changes.length) return; setExporting(true); setValidated(false); setNotice(`Reconstruindo ${changes.length} textura(s) no YTD…`);
    try {
      const rebuilt = rebuildYtd(sourceYtd.bytes, changes.map(({ texture, replacement, targetWidth, targetHeight }) => ({ name: texture.name, rgba: replacement.rgba, width: replacement.width, height: replacement.height, targetWidth, targetHeight })));
      const owned = rebuilt.slice(); const validationFile = new File([owned.buffer as ArrayBuffer], baseName(sourceYtd.path), { type: "application/octet-stream" }); const reparsed = await parseRageFile(validationFile);
      for (const { texture, targetWidth, targetHeight } of changes) { const check = reparsed.textures.find((item) => item.name.toLowerCase() === texture.name.toLowerCase()); if (!check) throw new Error(`Validação falhou: ${texture.name} sumiu do YTD.`); if (check.width !== targetWidth || check.height !== targetHeight) throw new Error(`Validação falhou: ${texture.name} deveria sair em ${targetWidth}×${targetHeight}, mas voltou como ${check.width}×${check.height}.`); }
      setValidated(true); setNotice(`Validado: ${changes.length} textura(s) alterada(s) e ${reparsed.textures.length - changes.length} preservada(s).`);
      const downloadBytes = rebuilt.slice(); await downloadBlobWithCredits(new Blob([downloadBytes.buffer as ArrayBuffer], { type: "application/octet-stream" }), baseName(sourceYtd.path), "textureeditor");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao reconstruir o YTD."); }
    finally { setExporting(false); }
  };

  const openLibraryFile = (file: File) => {
    const ext = extOf(file.name);
    if (["png", "jpg", "jpeg", "webp", "bmp", "dds"].includes(ext) && selectedTexture) { void loadReplacement(file); return; }
    const combined = [...sourceFiles, file].filter((item, index, all) => all.findIndex((candidate) => candidate.name === item.name && candidate.size === item.size) === index);
    void loadSources(combined);
  };

  const preview = browserModel ? <BrowserObjectPreview model={browserModel} textureCanvas={selectedCanvas} textureRevision={previewRevision}/> : previewMeshes.length ? <ModelPreview meshes={previewMeshes} textures={textures} framing={effectiveMode === "vehicle" ? "vehicle" : effectiveMode === "ped" ? "ped" : "default"} textureDomain={effectiveMode} liveTextureCanvases={previewCanvases} liveTextureRevision={previewRevision} liveTextureFlipY={effectiveMode !== "ped"} showGrid={false} selectionTint={false}/> : <div className="texture-replacer-no-model"><FileImage size={25}/><b>Sem modelo 3D</b><span>O YTD continua editável. Envie YFT, YDD ou OBJ para visualizar no asset.</span></div>;

  return <ToolShell title="TEXTURE STUDIO" badge="LIVE" onBack={onBack} status="YTD / UV / 3D">
    <input ref={sourceInputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ydd,.ytd,.ydr,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp,.meta,.xml" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void loadSources(files); event.currentTarget.value = ""; }}/>
    <input ref={replacementInputRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.dds,image/png,image/jpeg,image/webp,image/bmp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadReplacement(file); event.currentTarget.value = ""; }}/>
    {!textures.length ? <button className="tool-drop-large" onClick={() => sourceInputRef.current?.click()} disabled={loading}>{loading ? <ThoughtLine working label="Abrindo Texture Studio…" steps={["Lendo YTD", "Extraindo UV", "Preparando preview 3D"]} fontSize={12} showTimer/> : <><UploadCloud size={28}/><strong>Abra seu asset</strong><span>YFT, YDD ou OBJ + YTD · também aceita ZIP/OIV/RPF</span><b>{notice}</b></>}</button> : <div className="atlas-texture-editor">
      <header className="atlas-texture-toolbar"><div><Layers3 size={16}/><span><small>ATLAS / DESIGN</small><strong>{sourceYtd ? baseName(sourceYtd.path) : "Texture Studio"}</strong></span></div><div className="atlas-texture-view-tabs"><button className={stageMode === "texture-uv" ? "active" : ""} onClick={() => setStageMode("texture-uv")}>Textura + UV</button><button className={stageMode === "texture" ? "active" : ""} onClick={() => setStageMode("texture")}>Textura</button><button className={stageMode === "uv" ? "active" : ""} onClick={() => setStageMode("uv")}>UV</button></div><div><button onClick={() => setZoom((value) => Math.max(35, value - 10))}>−</button><b>{zoom}%</b><button onClick={() => setZoom((value) => Math.min(160, value + 10))}>+</button><button onClick={() => setZoom(72)}><RotateCcw size={13}/></button><button onClick={() => sourceInputRef.current?.click()}><RefreshCcw size={13}/> Assets</button></div></header>
      <div className="atlas-texture-layout">
        <aside className="atlas-texture-layers"><header><span>TEXTURAS DO YTD</span><b>{textures.length}</b></header><div className="atlas-texture-slot-list">{textures.map((texture) => { const key = textureId(texture); const replacement = replacements[key]; const active = selectedTexture ? key === textureId(selectedTexture) : false; return <button key={key} className={active ? "active" : ""} onClick={() => selectTexture(texture)}><TextureThumb texture={texture} replacement={replacement} transform={textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM}/><span><strong>{texture.name}</strong><small>{texture.width}×{texture.height} · {texture.formatName}</small>{replacement && <em>ALTERADA</em>}</span><Eye size={14}/></button>; })}</div><footer><button onClick={() => setShowOriginal((value) => !value)}>{showOriginal ? <Eye size={14}/> : <EyeOff size={14}/>} Comparar original</button><span>{changedCount} alteração(ões)</span></footer></aside>
        <main className="atlas-texture-canvas-panel"><div className="atlas-texture-canvas-head"><span><ScanLine size={14}/> {selectedTexture?.name}</span><small>{browserModel ? `OBJ · ${browserModel.triangles.toLocaleString("pt-BR")} tris` : `${selectedUvMeshes.length} mesh(es) usando este slot`}</small></div><TextureUvStage texture={selectedTexture} replacement={selectedReplacement} meshes={previewMeshes} browserModel={browserModel} mode={stageMode} zoom={zoom} showOriginal={showOriginal} transform={selectedTransform} onTransformChange={(next) => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: next })); setValidated(false); }}/><div className="atlas-texture-canvas-foot"><span>UV isolada do material/slot selecionado · sem misturar LODs ou outras texturas</span><b>{notice}</b></div></main>
        <aside className="atlas-texture-right"><section className={`atlas-texture-mini-preview ${previewExpanded ? "expanded" : ""}`}><header><span>PREVIEW 3D</span><div><select value={previewMode} onChange={(event) => setPreviewMode(event.target.value as PreviewMode)}><option value="auto">Auto</option><option value="vehicle">Carro</option><option value="clothing">Roupa</option><option value="ped">Ped</option></select><button onClick={() => setPreviewExpanded((value) => !value)}>{previewExpanded ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button></div></header><div>{preview}</div></section>
          <section className="atlas-texture-selected"><span>SLOT SELECIONADO</span><strong>{selectedTexture?.name}</strong><small>{selectedTexture ? `${selectedTexture.width}×${selectedTexture.height}${selectedWorkingSize?.upscaled ? ` → ${selectedWorkingSize.width}×${selectedWorkingSize.height}` : ""} · ${selectedTexture.formatName} · ${selectedTexture.mipLevels} mip(s)` : "—"}</small><button onClick={() => replacementInputRef.current?.click()}><UploadCloud size={15}/>{selectedReplacement ? "Trocar esta textura" : "Colocar textura"}</button>{selectedReplacement && <><div className="atlas-texture-transform"><div><span><Move size={12}/> POSIÇÃO</span><button type="button" onClick={() => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: DEFAULT_TEXTURE_TRANSFORM })); }}>Resetar</button></div><div className="atlas-texture-transform-grid"><label>X<input type="number" step="1" value={Math.round(selectedTransform.x * 100)} onChange={(event) => { if (!selectedKey) return; const x = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, x } })); }}/><em>%</em></label><label>Y<input type="number" step="1" value={Math.round(selectedTransform.y * 100)} onChange={(event) => { if (!selectedKey) return; const y = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, y } })); }}/><em>%</em></label></div><label className="atlas-texture-scale"><span>Escala <b>{Math.round(selectedTransform.scale * 100)}%</b></span><input type="range" min="10" max="300" step="1" value={Math.round(selectedTransform.scale * 100)} onChange={(event) => { if (!selectedKey) return; const scale = Number(event.target.value) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, scale } })); }}/></label><small>Arraste a textura diretamente no canvas para posicionar sobre a UV.</small></div><button className="secondary" onClick={removeReplacement}>Restaurar original</button></>}</section>
          <section className="atlas-texture-export"><div><Check size={14}/><span><b>Preserva o YTD</b><small>Nome, formato e slots preservados. Slots minúsculos podem crescer para manter logos/textos nítidos.</small></span></div><button className="tool-primary" disabled={!changedCount || !sourceYtd || exporting} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {exporting ? "Validando…" : `Gerar YTD (${changedCount})`}</button>{validated && <small><Check size={11}/> Reimportado e validado pelo parser ATLAS.</small>}</section>
          <UploadedFileLibrary compact title="Arquivos salvos" onOpen={openLibraryFile}/>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}
function texturesCount(assets: ParsedAsset[]) { return assets.reduce((sum, asset) => sum + asset.textures.length, 0); }
