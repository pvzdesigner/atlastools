"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Eye, EyeOff, FileImage, Layers3, LoaderCircle, Maximize2, Minimize2, Move, RefreshCcw, RotateCcw, ScanLine, UploadCloud } from "lucide-react";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseRageFile, parseUploads, readableBytes } from "@/lib/rage/client";
import { rebuildYtd } from "@/lib/rage/resource-rebuild";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTextureReplacement } from "@/lib/ped-studio/replacement";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { analyzeVehicleMeshes, normalizeVehicleWheels } from "@/lib/vehicle/classifier";
import { disposeModel, loadBrowserModel, type BrowserLoadedModel } from "@/lib/browser-model";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { ModelPreview } from "./model-preview";
import { BrowserObjectPreview } from "./browser-object-preview";
import { ToolShell } from "./tool-shell";
import { UploadedFileLibrary } from "./uploaded-file-library";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";
import JSZip from "jszip";

type PreviewMode = "auto" | "vehicle" | "clothing" | "ped";
type StageMode = "texture-uv" | "texture" | "uv";
type ExportScope = "selected" | "changed";
type Replacement = { rgba: Uint8Array; width: number; height: number; fileName: string };

function textureId(texture: ParsedTexture) { return `${(texture.sourceFileName || "").toLowerCase()}::${texture.name.toLowerCase()}`; }
function sourceEntryForTexture(entries: ResourceEntry[], texture: ParsedTexture) {
  const source = baseName(texture.sourceFileName || "").toLowerCase();
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (source) { const exact = ytds.find((entry) => baseName(entry.path).toLowerCase() === source); if (exact) return exact; }
  return ytds.length === 1 ? ytds[0] : undefined;
}
function vehicleYftStem(value?: string) { return baseName(value || "").toLowerCase().replace(/_hi\.yft$/i, "").replace(/\.yft$/i, ""); }
function sameResource(a?: string, b?: string) { return Boolean(a && b && baseName(a).toLowerCase() === baseName(b).toLowerCase()); }
function physicsChildInfo(mesh: ParsedMesh) { const match = /physics(\d+)_child(\d+)_/i.exec(mesh.drawableName || ""); return match ? { physicsLod: Math.max(1, Number(match[1]) || 1), childIndex: Math.max(0, (Number(match[2]) || 1) - 1) } : null; }
function isWheelLikeMesh(mesh: ParsedMesh) { const value = `${mesh.name} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")} ${mesh.drawableName || ""}`.toLowerCase(); return /(wheel|rim|tire|tyre|brake|disc|rotor|caliper|hub|spoke)/.test(value); }
function vehiclePartScore(mesh: ParsedMesh) { const value = `${mesh.name} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")} ${mesh.drawableName || ""}`.toLowerCase(); let score = Math.log2(Math.max(2, mesh.indices.length)); if (/(body|shell|door|bonnet|hood|roof|bumper|fender|quarter|boot|trunk|chassis)/.test(value)) score += 20; if (/(glass|window|wheel|tire|tyre|interior|seat|light|lamp|plate|badge|logo|exhaust)/.test(value)) score -= 15; return score; }

function meshesForPreview(assets: ParsedAsset[], entries: ResourceEntry[], mode: PreviewMode): ParsedMesh[] {
  const yfts = assets.filter((asset) => asset.kind === "yft");
  const ydds = assets.filter((asset) => asset.kind === "ydd");
  if (mode === "vehicle" || (mode === "auto" && yfts.length)) {
    const primary = choosePrimaryVehicleYft(entries);
    const primaryStem = vehicleYftStem(primary?.path);
    const pool = primaryStem ? yfts.filter((asset) => vehicleYftStem(asset.fileName) === primaryStem) : yfts;
    const candidates = (pool.length ? pool : yfts).map((asset) => {
      const meshes = asset.drawables.flatMap((drawable) => drawable.meshes).filter((mesh) => mesh.lod === 0 && !physicsChildInfo(mesh));
      const triangles = meshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
      const hiBonus = /_hi\.yft$/i.test(asset.fileName) ? Math.max(50_000, triangles * 0.08) : 0;
      return { asset, score: triangles + meshes.length * 1500 + hiBonus };
    }).sort((a, b) => b.score - a.score);
    const chosen = candidates[0]?.asset || yfts[0];
    if (!chosen) return [];
    const all = chosen.drawables.flatMap((drawable) => drawable.meshes);
    const renderable = all.filter((mesh) => {
      const physics = physicsChildInfo(mesh);
      if (!physics) return true;
      if (!isWheelLikeMesh(mesh)) return false;
      // Low-poly wheel PhysicsChildren are usually collision proxies (the grey
      // diamonds/blocks), not the visible rim/tyre. Keep only detailed wheel geometry.
      return Math.floor(mesh.indices.length / 3) >= 40;
    });
    const sorted = [...renderable].sort((a, b) => a.lod - b.lod || vehiclePartScore(b) - vehiclePartScore(a));
    const lod0 = sorted.filter((mesh) => mesh.lod === 0);
    const base = lod0.length ? lod0 : sorted;
    const merged = [...base];
    const seen = new Set(merged.map((mesh) => mesh.id));
    const wheelPool = sorted.filter((mesh) => isWheelLikeMesh(mesh) && (!physicsChildInfo(mesh) || Math.floor(mesh.indices.length / 3) >= 40));
    const analysis = analyzeVehicleMeshes(wheelPool);
    const detected = new Set(analysis.wheels.map((wheel) => wheel.meshId));
    for (const mesh of wheelPool) if ((isWheelLikeMesh(mesh) || detected.has(mesh.id)) && !seen.has(mesh.id)) { merged.push(mesh); seen.add(mesh.id); }
    const normalized = normalizeVehicleWheels(wheelPool, analysis.wheels, analysis.bounds);
    for (const slot of ["frontLeft", "frontRight", "rearLeft", "rearRight"] as const) {
      const wheel = normalized[slot] as (ParsedMesh & { previewOnly?: boolean }) | undefined;
      if (wheel?.previewOnly && !seen.has(wheel.id)) { merged.push(wheel); seen.add(wheel.id); }
    }
    return merged.filter((mesh) => !physicsChildInfo(mesh) || isWheelLikeMesh(mesh));
  }
  return ydds.flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
}
type TextureTransform = { x: number; y: number; scale: number };
const DEFAULT_TEXTURE_TRANSFORM: TextureTransform = { x: 0, y: 0, scale: 1 };

function textureKey(value?: string) {
  return (value || "").trim().replace(/^.*[\\/]/, "").replace(/\.(dds|png|jpg|jpeg|webp|bmp|tga)$/i, "").toLowerCase();
}

function textureReferenceForMesh(mesh: ParsedMesh, texture?: ParsedTexture) {
  if (!texture) return undefined;
  const wanted = textureKey(texture.name);
  return (mesh.textureReferences || []).find((ref) => textureKey(ref.name) === wanted);
}

/**
 * Return a view-only mesh that exposes the UV channel consumed by the selected
 * shader sampler. This is intentionally non-destructive: the native ParsedMesh
 * stays untouched and export still changes only the YTD.
 *
 * This fixes the important vehicle_paint3 case where the base body uses UV#1
 * while DiffuseSampler2/sign/livery uses UV#2. The editor must show the UV of
 * the selected texture layer, not whatever UV happened to be primary when the
 * drawable was parsed.
 */
function meshForSelectedTextureUv(mesh: ParsedMesh, texture?: ParsedTexture) {
  if (!texture) return mesh;
  const ref = textureReferenceForMesh(mesh, texture);
  const requestedChannel = ref?.uvChannel;
  if (requestedChannel == null || requestedChannel === mesh.uvChannel) return mesh;
  const nativeSet = (mesh.uvSets || []).find((set) => set.channel === requestedChannel && set.uvs.length === mesh.uvs.length);
  if (!nativeSet) return mesh;
  return { ...mesh, uvs: nativeSet.uvs, uvChannel: requestedChannel };
}

function isNativeLiveryTexture(texture: ParsedTexture, meshes: ParsedMesh[]) {
  const wanted = textureKey(texture.name);
  if (!wanted) return false;
  const linked = meshes.filter((mesh) => [mesh.textureName, mesh.material?.textureName, ...(mesh.textureNames || []), ...(mesh.textureReferences || []).map((ref) => ref.name)].some((name) => textureKey(name) === wanted));
  if (linked.some((mesh) => (mesh.textureReferences || []).some((ref) => textureKey(ref.name) === wanted && (ref.slot === "livery" || (ref.parameterName || "").toLowerCase() === "diffusesampler2")))) return true;
  return linked.length > 0 && /(^|[_\-.])(sign|livery|wrap|skin|decal)([_\-.]|$)/i.test(wanted);
}

function textureBindingSummary(texture: ParsedTexture, meshes: ParsedMesh[]) {
  const wanted = textureKey(texture.name);
  const linked = meshes.filter((mesh) => {
    const direct = [mesh.textureName, mesh.material?.textureName, ...(mesh.textureNames || [])].some((name) => textureKey(name) === wanted);
    const ref = (mesh.textureReferences || []).some((entry) => textureKey(entry.name) === wanted);
    return direct || ref;
  });
  if (!linked.length) return { linked: 0, livery: false, channelLabel: "" };
  const mapped = linked.map((mesh) => meshForSelectedTextureUv(mesh, texture));
  const channels = Array.from(new Set(mapped.map((mesh) => mesh.uvChannel).filter((value): value is number => value != null))).sort((a, b) => a - b);
  const livery = isNativeLiveryTexture(texture, linked);
  return { linked: linked.length, livery, channelLabel: channels.length === 1 ? `UV#${channels[0] + 1}` : channels.length > 1 ? channels.map((channel) => `UV#${channel + 1}`).join("/") : "UV auto" };
}

function isTechnicalTexture(texture?: ParsedTexture | null) {
  if (!texture) return false;
  const key = textureKey(texture.name);
  const largest = Math.max(Number(texture.width || 0), Number(texture.height || 0));
  const tiny = largest <= 16;
  const placeholderName = /^(blank|dummy|default|empty|none|white|black|placeholder|null|test)(_|$)/i.test(key) || /(^|_)(blank|dummy|placeholder)(_|$)/i.test(key);
  return tiny && placeholderName;
}

function textureEditabilityScore(texture: ParsedTexture, meshes: ParsedMesh[]) {
  const key = textureKey(texture.name);
  const area = Math.max(1, Number(texture.width || 1) * Number(texture.height || 1));
  let score = Math.log2(area) * 4;
  if (isTechnicalTexture(texture)) score -= 10000;
  if (/(sign|livery|decal|body|paint|diffuse|albedo|color)/i.test(key)) score += 120;
  if (/(normal|_n$|bump|spec|rough|metal|mask|ao|height)/i.test(key)) score -= 80;
  const linked = allMatchingUvMeshes(meshes, texture);
  if (linked.length) score += 80 + Math.min(120, linked.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0) / 500);
  if (isNativeLiveryTexture(texture, meshes)) score += 360;
  return score;
}

function fileSlug(value?: string) {
  return (value || "uvmap")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "uvmap";
}

function triggerCanvasDownload(canvas: HTMLCanvasElement, fileName: string) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

function allMatchingUvMeshes(meshes: ParsedMesh[], texture?: ParsedTexture) {
  if (!texture) return [] as ParsedMesh[];
  const wanted = textureKey(texture.name);
  if (!wanted) return [] as ParsedMesh[];
  return meshes.filter((mesh) => {
    const names = [mesh.textureName, mesh.material?.textureName, ...(mesh.textureNames || []), ...(mesh.textureReferences || []).map((ref) => ref.name)];
    return names.some((name) => textureKey(name) === wanted);
  }).filter((mesh) => !mesh.previewOnly && !mesh.source?.synthetic);
}

function matchingUvMeshes(meshes: ParsedMesh[], texture?: ParsedTexture) {
  if (!texture) return [] as ParsedMesh[];
  const wanted = textureKey(texture.name);
  if (!wanted) return [] as ParsedMesh[];
  const candidates = meshes.filter((mesh) => {
    if (mesh.previewOnly || mesh.source?.synthetic || physicsChildInfo(mesh)) return false;
    const direct = [mesh.textureName, mesh.material?.textureName].some((name) => textureKey(name) === wanted);
    const refs = (mesh.textureReferences || []).some((ref) => textureKey(ref.name) === wanted);
    const names = (mesh.textureNames || []).some((name) => textureKey(name) === wanted);
    return direct || refs || names;
  }).map((mesh) => meshForSelectedTextureUv(mesh, texture));
  if (!candidates.length) return [] as ParsedMesh[];
  const channelScores = new Map<number, number>();
  for (const mesh of candidates) {
    const channel = Number.isFinite(Number(mesh.uvChannel)) ? Number(mesh.uvChannel) : 0;
    const refs = (mesh.textureReferences || []).filter((ref) => textureKey(ref.name) === wanted);
    const liveryBonus = refs.some((ref) => ref.slot === "livery") ? 250000 : refs.some((ref) => ref.slot === "diffuse") ? 120000 : 0;
    const directBonus = [mesh.textureName, mesh.material?.textureName].some((name) => textureKey(name) === wanted) ? 80000 : 0;
    channelScores.set(channel, (channelScores.get(channel) || 0) + liveryBonus + directBonus + Math.floor(mesh.indices.length / 3));
  }
  const bestChannel = [...channelScores.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const channelMatches = candidates.filter((mesh) => (Number.isFinite(Number(mesh.uvChannel)) ? Number(mesh.uvChannel) : 0) === bestChannel);
  const lod0 = channelMatches.filter((mesh) => mesh.lod === 0);
  const best = lod0.length ? lod0 : channelMatches;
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

  // A 4x4/16x16/64x64 placeholder destroys any readable logo. Keep the GTA UV
  // ratios intact, but force a sane working resolution when the incoming slot
  // is only a tiny paint mask.
  const ratio = Math.max(1, replacement.width / baseW, replacement.height / baseH);
  const requestedScale = nextPowerOfTwo(ratio);
  const tinyBase = Math.max(baseW, baseH) <= 128;
  const qualityFloor = tinyBase
    ? Math.min(maxDimension, Math.max(1024, nextPowerOfTwo(Math.max(replacement.width, replacement.height))))
    : 0;
  const floorScale = qualityFloor ? Math.max(1, Math.ceil(qualityFloor / Math.max(baseW, baseH))) : 1;
  const capScale = Math.max(1, Math.floor(Math.min(maxDimension / baseW, maxDimension / baseH)));
  const scale = Math.max(1, Math.min(Math.max(requestedScale, floorScale), capScale));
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
  ctx.strokeStyle = "rgba(255,104,70,.72)";
  ctx.lineWidth = Math.max(.9, Math.min(width, height) / 980);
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

  // UV wireframe é independente da resolução do YTD. Arestas compartilhadas são
  // desenhadas uma única vez para evitar o "borrão branco" em slots 4x4/128x128.
  const wireEdges = new Map<string, { a: [number, number]; b: [number, number] }>();
  const pointKey = (point: [number, number]) => `${Math.round(point[0] * 100000)},${Math.round(point[1] * 100000)}`;
  const addWireEdge = (a: [number, number], b: [number, number]) => {
    const ka = pointKey(a), kb = pointKey(b);
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (!wireEdges.has(key)) wireEdges.set(key, { a, b });
  };
  for (const triangle of triangles) {
    addWireEdge(triangle[0], triangle[1]);
    addWireEdge(triangle[1], triangle[2]);
    addWireEdge(triangle[2], triangle[0]);
  }

  ctx.save();
  ctx.strokeStyle = "rgba(232,238,242,.56)";
  ctx.lineWidth = Math.max(.65, Math.min(width, height) / 2600);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  for (const edge of wireEdges.values()) {
    ctx.moveTo(edge.a[0] * width, (1 - edge.a[1]) * height);
    ctx.lineTo(edge.b[0] * width, (1 - edge.b[1]) * height);
  }
  ctx.stroke();
  ctx.restore();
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

function browserModelToParsedMeshes(model: BrowserLoadedModel | null): ParsedMesh[] {
  if (!model) return [];
  const meshes: ParsedMesh[] = [];
  let serial = 0;
  model.object.traverse((node: any) => {
    if (!node?.isMesh || !node.geometry) return;
    const geometry = node.geometry;
    const position = geometry.getAttribute?.("position");
    const uv = geometry.getAttribute?.("uv");
    if (!position || !uv) return;
    const positions = new Float32Array(position.count * 3);
    const uvs = new Float32Array(uv.count * 2);
    for (let i = 0; i < position.count; i += 1) { positions[i * 3] = position.getX(i); positions[i * 3 + 1] = position.getY(i); positions[i * 3 + 2] = position.getZ(i); }
    for (let i = 0; i < uv.count; i += 1) { uvs[i * 2] = uv.getX(i); uvs[i * 2 + 1] = uv.getY(i); }
    const sourceIndices = geometry.index ? Array.from({ length: geometry.index.count }, (_, i) => geometry.index.getX(i)) : Array.from({ length: position.count }, (_, i) => i);
    const groups = geometry.groups?.length ? geometry.groups : [{ start: 0, count: sourceIndices.length, materialIndex: 0 }];
    const materials: any[] = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const group of groups) {
      const material = materials[group.materialIndex || 0] || materials[0];
      const textureNames = [material?.map?.name, material?.map?.userData?.name, material?.name].filter((value): value is string => typeof value === "string" && value.length > 0);
      const slice = sourceIndices.slice(group.start, group.start + group.count);
      meshes.push({
        id: `browser-${serial++}`, name: node.name || `obj_mesh_${serial}`, drawableName: model.sourceFile.name, lod: 0,
        materialIndex: group.materialIndex || 0, materialName: material?.name || `material_${group.materialIndex || 0}`,
        material: { name: material?.name || `material_${group.materialIndex || 0}`, textureName: textureNames[0], textureNames },
        textureName: textureNames[0], textureNames, textureReferences: textureNames.map((name) => ({ name, slot: "diffuse" as const })),
        positions, uvs, indices: Uint32Array.from(slice),
      });
    }
  });
  return meshes;
}

function composeTextureCanvasFiveMSafe(target: ParsedTexture, replacement: Replacement, transform: TextureTransform) {
  return renderComposedTexture(document.createElement("canvas"), target, replacement, transform, Math.max(target.width, target.height));
}

function previewTextureDimension(target: ParsedTexture, replacement: Replacement) {
  const working = workingTextureDimensions(target, replacement, 2048);
  const largest = Math.max(working.width, working.height);
  return Math.min(2048, Math.max(1024, largest));
}

function renderLiveTexture(canvas: HTMLCanvasElement, target: ParsedTexture, replacement: Replacement, transform: TextureTransform) {
  return renderComposedTexture(canvas, target, replacement, transform, previewTextureDimension(target, replacement));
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

function stageSize(texture: ParsedTexture, replacement: Replacement | undefined, mode: StageMode) {
  // UV puro nunca deve herdar 4x4/128x128 do slot do YTD. Ele é um desenho da
  // geometria e precisa de resolução própria para permanecer nítido no zoom.
  if (mode === "uv") return { width: 2048, height: 2048 };
  const working = workingTextureDimensions(texture, replacement, 4096);
  const sourceMax = Math.max(1, working.width, working.height);
  const targetMax = Math.max(1024, Math.min(1280, sourceMax));
  const scale = targetMax / sourceMax;
  return {
    width: Math.max(256, Math.round(working.width * scale)),
    height: Math.max(256, Math.round(working.height * scale)),
  };
}

function TextureUvStage({ texture, replacement, meshes, mode, zoom, showOriginal, transform, onTransformChange, technical = false }: {
  texture?: ParsedTexture; replacement?: Replacement; meshes: ParsedMesh[]; mode: StageMode; zoom: number; showOriginal: boolean; transform: TextureTransform; onTransformChange: (next: TextureTransform) => void; technical?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const uvOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const baseStageRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const pendingTransformRef = useRef<TextureTransform | null>(null);
  const liveTransformRef = useRef<TextureTransform>(transform);
  const drawStageRef = useRef<(next: TextureTransform) => void>(() => undefined);
  const moveFrameRef = useRef<number | null>(null);
  const uvMeshes = useMemo(() => meshes, [meshes]);

  useEffect(() => { liveTransformRef.current = transform; drawStageRef.current(transform); }, [transform.x, transform.y, transform.scale]);

  useEffect(() => {
    if (!texture) { uvOverlayRef.current = null; baseStageRef.current = null; return; }
    const size = stageSize(texture, replacement, mode);

    const base = document.createElement("canvas");
    base.width = size.width; base.height = size.height;
    const baseCtx = base.getContext("2d");
    if (baseCtx) {
      for (let y = 0; y < size.height; y += 32) for (let x = 0; x < size.width; x += 32) {
        baseCtx.fillStyle = ((x / 32 + y / 32) % 2) ? "#15191c" : "#0f1214";
        baseCtx.fillRect(x, y, 32, 32);
      }
      if (!technical) baseCtx.drawImage(originalTextureCanvas(texture), 0, 0, size.width, size.height);
    }
    baseStageRef.current = base;

    const overlay = document.createElement("canvas"); overlay.width = size.width; overlay.height = size.height;
    const ctx = overlay.getContext("2d"); if (!ctx) { uvOverlayRef.current = null; return; }
    drawParsedUv(ctx, uvMeshes, size.width, size.height);
    uvOverlayRef.current = overlay;
  }, [texture, replacement, uvMeshes, technical, mode]);

  useEffect(() => {
    const draw = (next: TextureTransform) => {
      const canvas = ref.current; if (!canvas || !texture) return;
      const size = stageSize(texture, replacement, mode);
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
      const ctx = canvas.getContext("2d", { alpha: true }); if (!ctx) return;
      ctx.clearRect(0, 0, size.width, size.height);
      const cachedBase = baseStageRef.current;
      const cell = 32;
      for (let y = 0; y < size.height; y += cell) for (let x = 0; x < size.width; x += cell) {
        ctx.fillStyle = ((x / cell + y / cell) % 2) ? "#15191c" : "#0f1214";
        ctx.fillRect(x, y, cell, cell);
      }
      if (mode !== "uv" && cachedBase) ctx.drawImage(cachedBase, 0, 0, size.width, size.height);
      if (mode !== "uv") {
        try {
          const base = cachedBase;
          if (replacement) {
            const source = replacementTextureCanvas(replacement);
            const scale = Math.max(0.05, Math.min(6, next.scale || 1));
            const w = size.width * scale, h = size.height * scale;
            const x = (size.width - w) / 2 + next.x * size.width;
            const y = (size.height - h) / 2 + next.y * size.height;
            ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
            if (showOriginal) {
              const composed = document.createElement("canvas"); composed.width = size.width; composed.height = size.height;
              const cctx = composed.getContext("2d");
              if (cctx) {
                if (base) cctx.drawImage(base, 0, 0, size.width, size.height);
                cctx.drawImage(source, x, y, w, h);
                ctx.save(); ctx.beginPath(); ctx.rect(size.width / 2, 0, size.width / 2, size.height); ctx.clip(); ctx.drawImage(composed, 0, 0); ctx.restore();
                ctx.strokeStyle = "rgba(255,255,255,.62)"; ctx.setLineDash([8, 8]); ctx.beginPath(); ctx.moveTo(size.width / 2, 0); ctx.lineTo(size.width / 2, size.height); ctx.stroke(); ctx.setLineDash([]);
              }
            } else ctx.drawImage(source, x, y, w, h);
          }
        } catch {}
      }
      if (mode !== "texture") { const overlay = uvOverlayRef.current; if (overlay) ctx.drawImage(overlay, 0, 0, size.width, size.height); }
    };
    drawStageRef.current = draw;
    draw(liveTransformRef.current);
  }, [texture, replacement, mode, showOriginal, uvMeshes]);

  const pointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!replacement || mode === "uv") return;
    const canvas = ref.current; if (!canvas) return;
    const current = liveTransformRef.current;
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: current.x, startY: current.y };
    canvas.setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current; const canvas = ref.current; if (!drag || !canvas || drag.pointerId !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (event.clientX - drag.x) / Math.max(1, rect.width);
    const dy = (event.clientY - drag.y) / Math.max(1, rect.height);
    pendingTransformRef.current = { ...liveTransformRef.current, x: Math.max(-3, Math.min(3, drag.startX + dx)), y: Math.max(-3, Math.min(3, drag.startY + dy)) };
    if (moveFrameRef.current == null) moveFrameRef.current = requestAnimationFrame(() => {
      moveFrameRef.current = null;
      const next = pendingTransformRef.current;
      if (!next) return;
      liveTransformRef.current = next;
      drawStageRef.current(next);
    });
  };
  const pointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = ref.current;
    if (dragRef.current?.pointerId === event.pointerId) {
      const finalTransform = pendingTransformRef.current || liveTransformRef.current;
      pendingTransformRef.current = null;
      liveTransformRef.current = finalTransform;
      drawStageRef.current(finalTransform);
      onTransformChange(finalTransform);
      dragRef.current = null;
      try { canvas?.releasePointerCapture(event.pointerId); } catch {}
    }
  };
  useEffect(() => () => { if (moveFrameRef.current != null) cancelAnimationFrame(moveFrameRef.current); }, []);

  const uvCount = uvMeshes.length;
  return <div className={`atlas-texture-stage-scroll ${replacement && mode !== "uv" ? "can-move-texture" : ""}`}>
    <canvas ref={ref} style={{ width: `${zoom}%`, height: "auto" }} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}/>
    {mode !== "texture" && uvCount === 0 && <div className="atlas-texture-uv-empty"><ScanLine size={18}/><b>Sem UV vinculada a este slot</b><span>O ATLAS não mistura UVs de outras texturas. Selecione outro slot ou confira o material do modelo.</span></div>}
    {replacement && mode !== "uv" && <div className="atlas-texture-move-hint"><Move size={13}/> Arraste para mover a textura</div>}
  </div>;
}

export function TextureReplacer({ onBack }: { onBack: () => void }) {
  const sourceInputRef = useRef<HTMLInputElement>(null); const replacementInputRef = useRef<HTMLInputElement>(null); const recoveryAttemptedRef = useRef(false); const pendingRecoveryRef = useRef<Array<{ id: string; file: File }>>([]); const keepRecoveryRef = useRef(false);
  const [entries, setEntries] = useState<ResourceEntry[]>([]); const [assets, setAssets] = useState<ParsedAsset[]>([]); const [sourceFiles, setSourceFiles] = useState<File[]>([]); const [browserModel, setBrowserModel] = useState<BrowserLoadedModel | null>(null);
  const [selectedTextureId, setSelectedTextureId] = useState(""); const [replacements, setReplacements] = useState<Record<string, Replacement>>({}); const [replacementFiles, setReplacementFiles] = useState<Record<string, File>>({}); const [previewCanvases, setPreviewCanvases] = useState<Record<string, HTMLCanvasElement>>({}); const [previewRevision, setPreviewRevision] = useState(0); const previewFrameRef = useRef<number | null>(null); const [textureTransforms, setTextureTransforms] = useState<Record<string, TextureTransform>>({}); const [transformsLoaded, setTransformsLoaded] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("auto"); const [stageMode, setStageMode] = useState<StageMode>("texture-uv"); const [zoom, setZoom] = useState(72); const [showOriginal, setShowOriginal] = useState(false); const [previewExpanded, setPreviewExpanded] = useState(false);
  const [exportScope, setExportScope] = useState<ExportScope>("selected");
  const [loading, setLoading] = useState(false); const [exporting, setExporting] = useState(false); const [notice, setNotice] = useState("Carregue YFT/YDD/OBJ + YTD ou um ZIP do resource."); const [validated, setValidated] = useState(false);

  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const selectedTexture = useMemo(() => textures.find((texture) => textureId(texture) === selectedTextureId) || textures[0], [textures, selectedTextureId]);
  const selectedKey = selectedTexture ? textureId(selectedTexture) : "";
  const selectedReplacement = selectedTexture ? replacements[selectedKey] : undefined;
  const selectedTransform = selectedKey ? textureTransforms[selectedKey] || DEFAULT_TEXTURE_TRANSFORM : DEFAULT_TEXTURE_TRANSFORM;
  const selectedWorkingSize = selectedTexture ? { width: selectedTexture.width, height: selectedTexture.height, upscaled: false } : null;
  const selectedTechnical = isTechnicalTexture(selectedTexture);
  const selectedCanvas = selectedTexture ? previewCanvases[selectedTexture.name.toLowerCase()] || null : null;
  const previewMeshes = useMemo(() => meshesForPreview(assets, entries, previewMode), [assets, entries, previewMode]);
  const allNativeMeshes = useMemo(() => assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes)), [assets]);
  const browserUvMeshes = useMemo(() => browserModelToParsedMeshes(browserModel), [browserModel]);
  const uvSourceMeshes = browserUvMeshes.length ? browserUvMeshes : allNativeMeshes;
  const selectedUvMeshes = useMemo(() => {
    const matched = matchingUvMeshes(uvSourceMeshes, selectedTexture);
    if (matched.length) return matched;
    return browserUvMeshes.length && textures.length === 1 ? browserUvMeshes : [];
  }, [uvSourceMeshes, selectedTexture, browserUvMeshes, textures.length]);
  const uvChannelSummary = selectedUvMeshes[0]?.uvChannel != null ? `UV#${(selectedUvMeshes[0].uvChannel || 0) + 1}` : "UV automático";
  const selectedUvOverrides = useMemo(() => {
    const output: Record<string, Float32Array> = {};
    for (const mesh of selectedUvMeshes) output[mesh.id] = mesh.uvs;
    return output;
  }, [selectedUvMeshes]);
  const selectedUvMeshIds = useMemo(() => new Set(selectedUvMeshes.map((mesh) => mesh.id)), [selectedUvMeshes]);
  const selectedIsLivery = useMemo(() => Boolean(selectedTexture && isNativeLiveryTexture(selectedTexture, allNativeMeshes)), [selectedTexture, allNativeMeshes]);
  const sourceYtd = useMemo(() => selectedTexture ? sourceEntryForTexture(entries, selectedTexture) : undefined, [entries, selectedTexture]);
  const effectiveMode: Exclude<PreviewMode, "auto"> = previewMode === "auto" ? (assets.some((asset) => asset.kind === "yft") ? "vehicle" : "clothing") : previewMode;
  const previewTextureDomain = effectiveMode === "vehicle" && selectedIsLivery ? "livery" : effectiveMode;
  const changedCount = Object.keys(replacements).length;
  const canExportSelected = Boolean(selectedReplacement) && !selectedTechnical;

  useEffect(() => {
    const markKeepRecovery = () => { keepRecoveryRef.current = true; };
    window.addEventListener("beforeunload", markKeepRecovery);
    window.addEventListener("pagehide", markKeepRecovery);
    return () => {
      window.removeEventListener("beforeunload", markKeepRecovery);
      window.removeEventListener("pagehide", markKeepRecovery);
      if (!keepRecoveryRef.current) {
        void clearWorkspaceFiles("texture-replacer-source").catch(() => undefined);
        void clearWorkspaceFiles("texture-replacer-replacements").catch(() => undefined);
        try {
          window.localStorage.removeItem("atlas:texture-studio:selected");
          window.localStorage.removeItem("atlas:texture-studio:replacement-ids");
          window.localStorage.removeItem("atlas:texture-studio:transforms:v1");
        } catch {}
      }
    };
  }, []);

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
      const nativeMeshes = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
      const rankedTextures = ytdAssets.flatMap((asset) => asset.textures).sort((a, b) => textureEditabilityScore(b, nativeMeshes) - textureEditabilityScore(a, nativeMeshes));
      const nativeLiveries = rankedTextures.filter((texture) => isNativeLiveryTexture(texture, nativeMeshes));
      const firstTexture = nativeLiveries[0] || rankedTextures[0] || ytdAssets[0].textures[0]; setSelectedTextureId(textureId(firstTexture));
      if (isTechnicalTexture(firstTexture)) setStageMode("uv");
      const modelCount = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").length + (nextBrowserModel ? 1 : 0);
      setNotice(`${ytdAssets.length} YTD(s), ${texturesCount(ytdAssets)} textura(s) e ${modelCount} modelo(s) carregados.${nativeLiveries.length ? ` ${nativeLiveries.length} livery(s) nativa(s) detectada(s); ${firstTexture.name} selecionada.` : ""}${nextBrowserModel ? " OBJ aceito com UV real." : ""}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao carregar os arquivos."); }
    finally { setLoading(false); }
  };

  const selectTexture = (texture: ParsedTexture) => { const id = textureId(texture); setSelectedTextureId(id); try { window.localStorage.setItem("atlas:texture-studio:selected", id); } catch {} setValidated(false); if (isTechnicalTexture(texture)) { setStageMode("uv"); setNotice(`${texture.name} é um slot técnico ${texture.width}×${texture.height}. O ATLAS mostra apenas a UV vinculada e bloqueia arte detalhada nesse slot.`); } else setNotice(`Editando ${texture.name} · ${texture.width}×${texture.height}.`); };
  const persistReplacementFiles = (nextFiles: Record<string, File>) => { const pairs = Object.entries(nextFiles); try { window.localStorage.setItem("atlas:texture-studio:replacement-ids", JSON.stringify(pairs.map(([id]) => id))); } catch {} if (pairs.length) void saveWorkspaceFiles("texture-replacer-replacements", pairs.map(([, file]) => file)).catch(() => undefined); else void clearWorkspaceFiles("texture-replacer-replacements").catch(() => undefined); };
  const loadReplacement = async (file: File) => {
    if (!selectedTexture) return;
    if (isTechnicalTexture(selectedTexture)) { setNotice(`Bloqueado: ${selectedTexture.name} (${selectedTexture.width}×${selectedTexture.height}) é um slot técnico/placeholder. Escolha uma textura de carroceria/livery real para não corromper o YTD.`); setStageMode("uv"); return; }
    setValidated(false); setNotice("Preparando nova textura…");
    try {
      const decoded = await decodeTextureReplacement(file); const next = { ...decoded, fileName: file.name }; const key = textureId(selectedTexture);
      setReplacements((current) => ({ ...current, [key]: next })); setTextureTransforms((current) => ({ ...current, [key]: current[key] || DEFAULT_TEXTURE_TRANSFORM }));
      const nextFiles = { ...replacementFiles, [key]: file }; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); void saveUploadedFiles([file], "texture-editor").catch(() => undefined);
      setNotice(`${selectedTexture.name} recebeu ${file.name}. FiveM Safe mantém ${selectedTexture.width}×${selectedTexture.height} · ${selectedTexture.formatName}; o preview usa resolução maior somente para edição.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível ler a nova textura."); }
  };
  const removeReplacement = () => { if (!selectedTexture) return; const key = textureId(selectedTexture); setReplacements((current) => { const next = { ...current }; delete next[key]; return next; }); setPreviewCanvases((current) => { const next = { ...current }; delete next[selectedTexture.name.toLowerCase()]; return next; }); setTextureTransforms((current) => { const next = { ...current }; delete next[key]; return next; }); const nextFiles = { ...replacementFiles }; delete nextFiles[key]; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); setValidated(false); };

  useEffect(() => { if (recoveryAttemptedRef.current) return; recoveryAttemptedRef.current = true; void Promise.all([loadWorkspaceFiles("texture-replacer-source"), loadWorkspaceFiles("texture-replacer-replacements")]).then(async ([savedSources, savedReplacements]) => { let ids: string[] = []; try { ids = JSON.parse(window.localStorage.getItem("atlas:texture-studio:replacement-ids") || "[]") as string[]; } catch {} pendingRecoveryRef.current = savedReplacements.map((file, index) => ({ id: ids[index] || "", file })).filter((item) => item.id); if (!savedSources.length) return; setNotice("Restaurando Texture Studio antes do F5…"); await loadSources(savedSources); }).catch(() => undefined); }, []);
  useEffect(() => { if (!textures.length || !pendingRecoveryRef.current.length) return; const pending = pendingRecoveryRef.current; pendingRecoveryRef.current = []; void (async () => { const restored: Record<string, Replacement> = {}; const restoredFiles: Record<string, File> = {}; const canvases: Record<string, HTMLCanvasElement> = {}; for (const item of pending) { const texture = textures.find((candidate) => textureId(candidate) === item.id); if (!texture) continue; try { const decoded = await decodeTextureReplacement(item.file); const replacement = { ...decoded, fileName: item.file.name }; restored[item.id] = replacement; restoredFiles[item.id] = item.file; canvases[texture.name.toLowerCase()] = makePreviewCanvas(replacement, texture); } catch {} } if (Object.keys(restored).length) { setReplacements(restored); setReplacementFiles(restoredFiles); setPreviewCanvases(canvases); setTextureTransforms((current) => { const next = { ...current }; for (const id of Object.keys(restored)) next[id] ||= DEFAULT_TEXTURE_TRANSFORM; return next; }); setNotice(`${Object.keys(restored).length} textura(s) restaurada(s) após o F5.`); } try { const selected = window.localStorage.getItem("atlas:texture-studio:selected"); if (selected && textures.some((texture) => textureId(texture) === selected)) setSelectedTextureId(selected); } catch {} })(); }, [textures]);
  useEffect(() => { try { const raw = window.localStorage.getItem("atlas:texture-studio:view:v3"); if (raw) { const saved = JSON.parse(raw) as { previewMode?: PreviewMode; stageMode?: StageMode; zoom?: number; showOriginal?: boolean; exportScope?: ExportScope }; if (saved.previewMode) setPreviewMode(saved.previewMode); if (saved.stageMode) setStageMode(saved.stageMode); if (typeof saved.zoom === "number") setZoom(Math.max(35, Math.min(160, saved.zoom))); if (typeof saved.showOriginal === "boolean") setShowOriginal(saved.showOriginal); if (saved.exportScope) setExportScope(saved.exportScope); } } catch {} }, []);
  useEffect(() => { const timer = window.setTimeout(() => { try { window.localStorage.setItem("atlas:texture-studio:view:v3", JSON.stringify({ previewMode, stageMode, zoom, showOriginal, exportScope })); } catch {} }, 180); return () => window.clearTimeout(timer); }, [previewMode, stageMode, zoom, showOriginal, exportScope]);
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
        try {
          renderLiveTexture(canvas, texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM);
        } catch {}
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
      try { renderLiveTexture(canvas, selectedTexture, selectedReplacement, selectedTransform); setPreviewRevision((value) => value + 1); } catch {}
    });
  }, [selectedTexture, selectedReplacement, selectedTransform, previewCanvases]);
  useEffect(() => () => { if (previewFrameRef.current != null) cancelAnimationFrame(previewFrameRef.current); if (browserModel) disposeModel(browserModel.object); }, [browserModel]);

  const exportYtd = async () => {
    if (!selectedTexture || !sourceYtd) return;
    if (exportScope === "selected" && isTechnicalTexture(selectedTexture)) { setNotice(`Exportação bloqueada: ${selectedTexture.name} é um slot técnico ${selectedTexture.width}×${selectedTexture.height}. Isso evita YTD quebrado no OpenIV/FiveM.`); return; }
    const sourceName = baseName(sourceYtd.path).toLowerCase();
    const sameYtd = textures.filter((texture) => baseName(texture.sourceFileName || "").toLowerCase() === sourceName || (!texture.sourceFileName && sourceYtd));
    const candidates = exportScope === "selected" ? sameYtd.filter((texture) => textureId(texture) === selectedKey) : sameYtd;
    const changes: Array<{ texture: ParsedTexture; replacement: Replacement; targetWidth: number; targetHeight: number }> = [];

    for (const texture of candidates) {
      const key = textureId(texture);
      const replacement = replacements[key];
      if (!replacement) continue;
      // FiveM Safe: always write the artwork into the texture using the model's native UV.
      // YFT/YDD are never remapped or modified here.
      const canvas = composeTextureCanvasFiveMSafe(texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM);
      const composed = replacementFromCanvas(canvas, replacement.fileName);
      changes.push({ texture, replacement: composed, targetWidth: texture.width, targetHeight: texture.height });
    }

    if (!changes.length) {
      setNotice(exportScope === "selected" ? "O slot selecionado ainda não foi alterado." : "Nenhum slot alterado neste YTD.");
      return;
    }

    setExporting(true); setValidated(false);
    setNotice(`FiveM Safe: reconstruindo ${changes.length} textura(s) sem alterar YFT/YDD, resolução ou layout GPU…`);
    try {
      const rebuilt = rebuildYtd(sourceYtd.bytes, changes.map(({ texture, replacement }) => ({
        name: texture.name,
        rgba: replacement.rgba,
        width: replacement.width,
        height: replacement.height,
        // Keeping the exact native dimensions prevents GPU-page relocation. This is
        // deliberately conservative because OpenIV accepting a grown RSC7 does not
        // guarantee GTA/FiveM streaming it correctly.
        targetWidth: texture.width,
        targetHeight: texture.height,
      })));

      const validationFile = new File([rebuilt.slice().buffer as ArrayBuffer], baseName(sourceYtd.path), { type: "application/octet-stream" });
      const reparsed = await parseRageFile(validationFile);
      for (const { texture } of changes) {
        const check = reparsed.textures.find((item) => item.name.toLowerCase() === texture.name.toLowerCase());
        if (!check) throw new Error(`Validação falhou: ${texture.name} sumiu do YTD.`);
        if (check.width !== texture.width || check.height !== texture.height) throw new Error(`FiveM Safe bloqueou mudança inesperada de resolução em ${texture.name}.`);
        if (check.format !== texture.format) throw new Error(`FiveM Safe bloqueou mudança inesperada de formato em ${texture.name}.`);
        if (check.mipLevels !== texture.mipLevels) throw new Error(`FiveM Safe bloqueou mudança inesperada de mipmaps em ${texture.name}.`);
      }

      // When a full resource/ZIP was uploaded, export a drop-in package but keep
      // every YFT/YDD and meta byte-for-byte unchanged. Only the selected YTD differs.
      if (entries.length > 1) {
        const zip = new JSZip();
        const targetYtdName = baseName(sourceYtd.path).toLowerCase();
        for (const entry of entries) {
          const name = entry.path.replace(/^[/\\]+/, "");
          if (baseName(entry.path).toLowerCase() === targetYtdName) zip.file(name, rebuilt);
          else zip.file(name, entry.bytes);
        }
        zip.file("ATLAS_FIVEM_SAFE.txt", `ATLAS Texture Studio · FiveM Safe\n\nSomente ${baseName(sourceYtd.path)} foi alterado.\nYFT/YDD: preservados byte-a-byte.\nResolução/formato/mipmaps do slot: preservados.\nUV Organizer: usado apenas como espaço de edição; a arte foi bakeada de volta para a UV original do shader.\n\nSlots reconstruídos:\n${changes.map((change) => `- ${change.texture.name} · ${change.texture.width}x${change.texture.height} · ${change.texture.formatName}`).join("\n")}\n\nSe a livery não aparecer no spawn, selecione a livery no servidor/mod menu. FLAG_HAS_LIVERY e carvariations continuam exatamente como estavam no resource enviado.\n`);
        const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
        await downloadBlobWithCredits(blob, `${vehicleYftStem(choosePrimaryVehicleYft(entries)?.path) || baseName(sourceYtd.path).replace(/\.ytd$/i, "")}-FIVEM-SAFE.zip`, "textureeditor");
      } else {
        await downloadBlobWithCredits(new Blob([rebuilt.slice().buffer as ArrayBuffer], { type: "application/octet-stream" }), baseName(sourceYtd.path), "textureeditor");
      }
      setValidated(true);
      setNotice(`FiveM Safe validado: ${changes.length} slot(s) reconstruído(s); YFT/YDD e demais texturas preservados.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao reconstruir o YTD em modo FiveM Safe.");
    } finally {
      setExporting(false);
    }
  };

  const downloadCurrentUvMap = () => {
    if (!selectedTexture) { setNotice("Selecione um slot para baixar o UVMap."); return; }
    const size = 4096; const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    if (!selectedUvMeshes.length) { setNotice(`Nenhuma UV real vinculada ao slot ${selectedTexture.name}. O ATLAS não vai inventar um UVMap.`); return; }
    ctx.fillStyle = "#090c0e"; ctx.fillRect(0, 0, size, size);
    drawParsedUv(ctx, selectedUvMeshes, size, size);
    triggerCanvasDownload(canvas, `${fileSlug(selectedTexture.name)}-uv-wireframe.png`);
    setNotice("UV real em 4096×4096 com wireframe nítido baixada.");
  };

  const openLibraryFile = (file: File) => {
    const ext = extOf(file.name);
    if (["png", "jpg", "jpeg", "webp", "bmp", "dds"].includes(ext) && selectedTexture) { void loadReplacement(file); return; }
    const combined = [...sourceFiles, file].filter((item, index, all) => all.findIndex((candidate) => candidate.name === item.name && candidate.size === item.size) === index);
    void loadSources(combined);
  };

  const preview = browserModel ? <BrowserObjectPreview model={browserModel} textureCanvas={selectedCanvas} textureName={selectedTexture?.name} textureRevision={previewRevision}/> : previewMeshes.length ? <ModelPreview meshes={previewMeshes} textures={textures} framing={effectiveMode === "vehicle" ? "vehicle" : effectiveMode === "ped" ? "ped" : "default"} textureDomain={previewTextureDomain} uvOverrides={effectiveMode === "vehicle" ? selectedUvOverrides : undefined} liveTextureCanvas={selectedCanvas} liveTextureName={selectedTexture?.name} liveTextureMeshIds={selectedUvMeshIds} liveTextureCanvases={previewCanvases} liveTextureRevision={previewRevision} liveTextureFlipY={effectiveMode !== "ped"} showGrid={false} selectionTint={false} viewportQuality="high" maxFps={30} ambient={1.02} showroom/> : <div className="texture-replacer-no-model"><FileImage size={25}/><b>Sem modelo 3D</b><span>O YTD continua editável. Envie YFT, YDD ou OBJ para visualizar no asset.</span></div>;

  return <ToolShell title="TEXTURE STUDIO" badge="LIVE" onBack={onBack} status="YTD / UV / 3D">
    <input ref={sourceInputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ydd,.ytd,.ydr,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp,.meta,.xml" onChange={(event: React.ChangeEvent<HTMLInputElement>) => { const files = Array.from(event.target.files || []); if (files.length) void loadSources(files); event.currentTarget.value = ""; }}/>
    <input ref={replacementInputRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.dds,image/png,image/jpeg,image/webp,image/bmp" onChange={(event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (file) void loadReplacement(file); event.currentTarget.value = ""; }}/>
    {!textures.length ? <button className="tool-drop-large" onClick={() => sourceInputRef.current?.click()} disabled={loading}>
      {loading ? <ThoughtLine working label="Abrindo Texture Studio…" steps={["Lendo YTD", "Extraindo UV", "Preparando preview 3D"]} fontSize={12} showTimer/> : <><UploadCloud size={28}/><strong>Abra seu asset</strong><span>YFT, YDD ou OBJ + YTD · também aceita ZIP/OIV/RPF</span><b>{notice}</b></>}
    </button> : <div className="atlas-texture-editor">
      <header className="atlas-texture-toolbar">
        <div><Layers3 size={16}/><span><small>ATLAS / DESIGN</small><strong>{sourceYtd ? baseName(sourceYtd.path) : "Texture Studio"}</strong></span></div>
        <div className="atlas-texture-view-tabs">
          <button className={stageMode === "texture-uv" ? "active" : ""} onClick={() => setStageMode("texture-uv")}>Textura + UV</button>
          <button className={stageMode === "texture" ? "active" : ""} onClick={() => setStageMode("texture")}>Textura</button>
          <button className={stageMode === "uv" ? "active" : ""} onClick={() => setStageMode("uv")}>UV</button>
        </div>
        <div><button onClick={() => setZoom((value) => Math.max(35, value - 10))}>−</button><b>{zoom}%</b><button onClick={() => setZoom((value) => Math.min(160, value + 10))}>+</button><button onClick={() => setZoom(72)}><RotateCcw size={13}/></button><button onClick={() => sourceInputRef.current?.click()}><RefreshCcw size={13}/> Assets</button></div>
      </header>
      <div className="atlas-texture-layout">
        <aside className="atlas-texture-layers">
          <header><span>TEXTURAS DO YTD</span><b>{textures.length}</b></header>
          <div className="atlas-texture-slot-list">{textures.map((texture) => {
            const key = textureId(texture); const replacement = replacements[key]; const active = selectedTexture ? key === textureId(selectedTexture) : false;
            const binding = textureBindingSummary(texture, allNativeMeshes);
            return <button key={key} className={active ? "active" : ""} onClick={() => selectTexture(texture)}><TextureThumb texture={texture} replacement={replacement} transform={textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM}/><span><strong>{texture.name}</strong><small>{texture.width}×{texture.height} · {texture.formatName}{binding.linked ? ` · ${binding.channelLabel} · ${binding.linked} mesh(es)` : ""}</small>{binding.livery && <em className="livery">LIVERY</em>}{isTechnicalTexture(texture) && <em className="technical">TÉCNICO</em>}{replacement && <em>ALTERADA</em>}</span><Eye size={14}/></button>;
          })}</div>
          <footer><button onClick={() => setShowOriginal((value) => !value)}>{showOriginal ? <Eye size={14}/> : <EyeOff size={14}/>} Comparar original</button><span>{changedCount} alteração(ões)</span></footer>
        </aside>

        <main className="atlas-texture-canvas-panel">
          <div className="atlas-texture-canvas-head atlas-texture-canvas-head-v2">
            <span><ScanLine size={14}/> {selectedTexture?.name}</span>
            <div className="atlas-uv-space-tabs atlas-uv-space-readonly"><button className="active"><ScanLine size={12}/> UV REAL · SLOT/SHADER</button></div>
            <small>{`${selectedUvMeshes.length} mesh(es) · ${uvChannelSummary}`}</small>
          </div>
          <TextureUvStage texture={selectedTexture} replacement={selectedReplacement} meshes={selectedUvMeshes} technical={selectedTechnical} mode={stageMode} zoom={zoom} showOriginal={showOriginal} transform={selectedTransform} onTransformChange={(next) => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: next })); setValidated(false); }}/>
          <div className="atlas-texture-canvas-foot"><span>{`${uvChannelSummary} · UV nativa da camada selecionada; sem projeção artificial.`}</span><b>{notice}</b></div>
        </main>

        <aside className="atlas-texture-right">
          <section className={`atlas-texture-mini-preview ${previewExpanded ? "expanded" : ""}`}>
            <header><span>PREVIEW 3D</span><div><select value={previewMode} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setPreviewMode(event.target.value as PreviewMode)}><option value="auto">Auto</option><option value="vehicle">Carro</option><option value="clothing">Roupa</option><option value="ped">Ped</option></select><button onClick={() => setPreviewExpanded((value) => !value)}>{previewExpanded ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button></div></header><div>{preview}</div>
          </section>

          <section className="atlas-texture-selected">
            <span>SLOT SELECIONADO</span><strong>{selectedTexture?.name}</strong>
            <small>{selectedTexture ? `${selectedTexture.width}×${selectedTexture.height}${selectedWorkingSize?.upscaled ? ` → ${selectedWorkingSize.width}×${selectedWorkingSize.height}` : ""} · ${selectedTexture.formatName} · ${selectedTexture.mipLevels} mip(s)` : "—"}</small>
            {selectedIsLivery && <div className="atlas-texture-native-livery"><b>LIVERY NATIVA · {uvChannelSummary}</b><span>O ATLAS está usando o canal UV ligado a esta camada pelo shader. Nada de sheet em seis vistas ou UV inventada.</span></div>}
            {selectedTechnical && <div className="atlas-texture-tech-warning"><b>SLOT TÉCNICO</b><span>Texturas mínimas como blank/dummy não são áreas de livery. O ATLAS bloqueia a substituição para evitar YTD quebrado.</span></div>}
            <button disabled={selectedTechnical} onClick={() => replacementInputRef.current?.click()}><UploadCloud size={15}/>{selectedTechnical ? "Escolha outro slot" : selectedReplacement ? "Trocar esta textura" : "Colocar textura"}</button>
            <button className="secondary" onClick={downloadCurrentUvMap}><Download size={15}/>Baixar UVMap</button>
            {selectedReplacement && <><div className="atlas-texture-transform"><div><span><Move size={12}/> POSIÇÃO</span><button type="button" onClick={() => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: DEFAULT_TEXTURE_TRANSFORM })); }}>Resetar</button></div><div className="atlas-texture-transform-grid"><label>X<input type="number" step="1" value={Math.round(selectedTransform.x * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const x = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, x } })); }}/><em>%</em></label><label>Y<input type="number" step="1" value={Math.round(selectedTransform.y * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const y = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, y } })); }}/><em>%</em></label></div><label className="atlas-texture-scale"><span>Escala <b>{Math.round(selectedTransform.scale * 100)}%</b></span><input type="range" min="10" max="300" step="1" value={Math.round(selectedTransform.scale * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const scale = Number(event.target.value) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, scale } })); }}/></label><small>Arraste a textura diretamente no canvas para posicionar sobre a UV real.</small></div><button className="secondary" onClick={removeReplacement}>Restaurar original</button></>}
          </section>

          <section className="atlas-texture-export">
            <div><Check size={14}/><span><b>FiveM Safe</b><small>A textura é exportada sobre a UV nativa. YFT/YDD não são alterados e o slot mantém resolução, formato e mipmaps nativos.</small></span></div>
            <label className="atlas-texture-export-scope"><span>ALTERAR NO YTD</span><select value={exportScope} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setExportScope(event.target.value as ExportScope)}><option value="selected">Somente slot selecionado</option><option value="changed">Todos os slots alterados</option></select></label>
            <button className="tool-primary" disabled={(exportScope === "selected" ? !canExportSelected : !changedCount) || !sourceYtd || exporting} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {exporting ? "Validando…" : exportScope === "selected" ? "Exportar FiveM Safe" : `Exportar ${changedCount} alterados`}</button>
            {validated && <small><Check size={11}/> Reimportado e validado pelo parser ATLAS.</small>}
          </section>
          <details className="atlas-texture-files"><summary>Arquivos salvos</summary><UploadedFileLibrary compact title="Biblioteca" onOpen={openLibraryFile}/></details>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}
function texturesCount(assets: ParsedAsset[]) { return assets.reduce((sum, asset) => sum + asset.textures.length, 0); }
