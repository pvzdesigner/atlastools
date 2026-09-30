"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Eye, EyeOff, FileImage, Layers3, LoaderCircle, Maximize2, Minimize2, Move, RefreshCcw, RotateCcw, ScanLine, Sparkles, UploadCloud } from "lucide-react";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseRageFile, parseUploads, readableBytes } from "@/lib/rage/client";
import { patchDrawableUvs, rebuildYtd } from "@/lib/rage/resource-rebuild";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTextureReplacement } from "@/lib/ped-studio/replacement";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { analyzeVehicleMeshes, normalizeVehicleWheels } from "@/lib/vehicle/classifier";
import { liverySlotFromTextureName, patchCarvariationsMetaForLivery, patchVehiclesMetaForLivery } from "@/lib/vehicle/livery-meta";
import { disposeModel, loadBrowserModel, type BrowserLoadedModel } from "@/lib/browser-model";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { ModelPreview } from "./model-preview";
import { BrowserObjectPreview } from "./browser-object-preview";
import { ToolShell } from "./tool-shell";
import { UploadedFileLibrary } from "./uploaded-file-library";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";
import { buildOrganizedUvOverrides, buildUvChannelCopyLayout, buildUvOrganizerLayout, detectUvChannelCopyPlan, layoutStats, originalUvToPacked, type UvOrganizerLayout } from "@/lib/texture/uv-organizer";
import { bakeOrganizedIntoOriginal, drawOrganizedGuide, renderOriginalIntoOrganized } from "@/lib/texture/uv-bake";
import JSZip from "jszip";

type PreviewMode = "auto" | "vehicle" | "clothing" | "ped";
type StageMode = "texture-uv" | "texture" | "uv";
type UvSpace = "real" | "organized";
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

function organizedTextureOutputSize(texture: ParsedTexture, replacement?: Replacement) {
  const largest = Math.max(texture.width, texture.height, replacement?.width || 0, replacement?.height || 0);
  const isLivery = /(?:^|[_-])(?:sign|livery|wrap|skin)[_-]?\d*$/i.test(texture.name) || /(?:sign|livery|wrap|skin)/i.test(texture.name);
  // Livery templates cover large body panels; export them at 4K while keeping
  // the interactive preview lightweight. Other textures keep the conservative floor.
  if (isLivery) return 4096;
  const floor = largest <= 256 ? 2048 : largest <= 1024 ? 2048 : nextPowerOfTwo(largest);
  return Math.min(4096, Math.max(1024, floor));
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

function drawOrganizedPrintableUv(ctx: CanvasRenderingContext2D, layout: UvOrganizerLayout, width: number, height: number, selectedIslandId?: string) {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const island of layout.islands) {
    const selected = island.id === selectedIslandId;
    const edges = new Map<string, { a: [number, number]; b: [number, number]; count: number }>();
    const key = (p: [number, number]) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
    ctx.fillStyle = selected ? "rgba(255,255,255,.16)" : "rgba(234,238,240,.10)";
    ctx.strokeStyle = selected ? "rgba(255,190,76,.56)" : "rgba(220,226,229,.34)";
    ctx.lineWidth = Math.max(.55, width / 4200);
    for (const tri of island.triangles) {
      const points = tri.uv.map((p, index) => {
        const packed = tri.organized?.[index] || originalUvToPacked(island, p);
        return [packed[0] * width, packed[1] * height] as [number, number];
      }) as [[number, number], [number, number], [number, number]];
      ctx.beginPath(); ctx.moveTo(points[0][0], points[0][1]); ctx.lineTo(points[1][0], points[1][1]); ctx.lineTo(points[2][0], points[2][1]); ctx.closePath(); ctx.fill(); ctx.stroke();
      const add = (a: [number, number], b: [number, number]) => { const ka = key(a), kb = key(b), id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`; const current = edges.get(id); if (current) current.count += 1; else edges.set(id, { a, b, count: 1 }); };
      add(points[0], points[1]); add(points[1], points[2]); add(points[2], points[0]);
    }
    ctx.strokeStyle = selected ? "rgba(255,190,76,.98)" : "rgba(246,248,249,.94)";
    ctx.lineWidth = Math.max(1.2, width / 1800);
    ctx.beginPath();
    for (const edge of edges.values()) { if (edge.count !== 1) continue; ctx.moveTo(edge.a[0], edge.a[1]); ctx.lineTo(edge.b[0], edge.b[1]); }
    ctx.stroke();
  }
  ctx.restore();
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

function copyCanvasInto(target: HTMLCanvasElement, source: HTMLCanvasElement) {
  if (target.width !== source.width) target.width = source.width;
  if (target.height !== source.height) target.height = source.height;
  const ctx = target.getContext("2d"); if (!ctx) return target;
  ctx.clearRect(0, 0, target.width, target.height); ctx.drawImage(source, 0, 0); return target;
}

function composeOrganizedTextureCanvas(target: ParsedTexture, replacement: Replacement, transform: TextureTransform, layout: UvOrganizerLayout, size = 1024) {
  const original = originalTextureCanvas(target);
  const organized = renderOriginalIntoOrganized(original, layout, Math.max(256, Math.min(4096, size)));
  const ctx = organized.getContext("2d");
  if (!ctx) throw new Error("Canvas organizado indisponível.");
  const source = replacementTextureCanvas(replacement);
  const scale = Math.max(0.05, Math.min(6, transform.scale || 1));
  const drawW = organized.width * scale, drawH = organized.height * scale;
  const x = (organized.width - drawW) / 2 + transform.x * organized.width;
  const y = (organized.height - drawH) / 2 + transform.y * organized.height;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, x, y, drawW, drawH);
  return organized;
}

function bakeOrganizedReplacement(target: ParsedTexture, replacement: Replacement, transform: TextureTransform, layout: UvOrganizerLayout, maxDimension = 4096) {
  const working = workingTextureDimensions(target, replacement, maxDimension);
  const organizerSize = Math.min(4096, Math.max(1024, working.width, working.height, Math.min(4096, Math.max(replacement.width, replacement.height))));
  const organized = composeOrganizedTextureCanvas(target, replacement, transform, layout, organizerSize);
  return bakeOrganizedIntoOriginal(organized, originalTextureCanvas(target), layout, working.width, working.height);
}

function previewTextureDimension(target: ParsedTexture, replacement: Replacement) {
  const working = workingTextureDimensions(target, replacement, 2048);
  const largest = Math.max(working.width, working.height);
  return Math.min(2048, Math.max(1024, largest));
}

function renderLiveTexture(canvas: HTMLCanvasElement, target: ParsedTexture, replacement: Replacement, transform: TextureTransform, uvSpace: UvSpace, layout?: UvOrganizerLayout) {
  const previewSize = previewTextureDimension(target, replacement);
  if (uvSpace === "organized" && layout?.islands.length) {
    const organized = composeOrganizedTextureCanvas(target, replacement, transform, layout, previewSize);
    return copyCanvasInto(canvas, organized);
  }
  return renderComposedTexture(canvas, target, replacement, transform, previewSize);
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
  const max = 768;
  const scale = Math.min(1, max / Math.max(1, working.width), max / Math.max(1, working.height));
  return { width: Math.max(64, Math.round(working.width * scale)), height: Math.max(64, Math.round(working.height * scale)) };
}

function TextureUvStage({ texture, replacement, meshes, mode, zoom, showOriginal, transform, onTransformChange, uvSpace, organizerLayout, selectedIslandId }: {
  texture?: ParsedTexture; replacement?: Replacement; meshes: ParsedMesh[]; mode: StageMode; zoom: number; showOriginal: boolean; transform: TextureTransform; onTransformChange: (next: TextureTransform) => void;
  uvSpace: UvSpace; organizerLayout?: UvOrganizerLayout; selectedIslandId?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const uvOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const baseStageRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const pendingTransformRef = useRef<TextureTransform | null>(null);
  const liveTransformRef = useRef<TextureTransform>(transform);
  const drawStageRef = useRef<(next: TextureTransform) => void>(() => undefined);
  const moveFrameRef = useRef<number | null>(null);
  const uvMeshes = useMemo(() => matchingUvMeshes(meshes, texture), [meshes, texture]);
  const hasOrganized = uvSpace === "organized" && !!organizerLayout?.islands.length;

  useEffect(() => { liveTransformRef.current = transform; drawStageRef.current(transform); }, [transform.x, transform.y, transform.scale]);

  useEffect(() => {
    if (!texture) { uvOverlayRef.current = null; baseStageRef.current = null; return; }
    const size = hasOrganized ? { width: 640, height: 640 } : stageSize(texture, replacement);

    const base = document.createElement("canvas");
    base.width = size.width; base.height = size.height;
    const baseCtx = base.getContext("2d");
    if (baseCtx) {
      for (let y = 0; y < size.height; y += 32) for (let x = 0; x < size.width; x += 32) {
        baseCtx.fillStyle = ((x / 32 + y / 32) % 2) ? "#15191c" : "#0f1214";
        baseCtx.fillRect(x, y, 32, 32);
      }
      if (hasOrganized && organizerLayout) baseCtx.drawImage(renderOriginalIntoOrganized(originalTextureCanvas(texture), organizerLayout, size.width), 0, 0, size.width, size.height);
      else baseCtx.drawImage(originalTextureCanvas(texture), 0, 0, size.width, size.height);
    }
    baseStageRef.current = base;

    const overlay = document.createElement("canvas"); overlay.width = size.width; overlay.height = size.height;
    const ctx = overlay.getContext("2d"); if (!ctx) { uvOverlayRef.current = null; return; }
    if (hasOrganized && organizerLayout) drawOrganizedGuide(ctx, organizerLayout, size.width, size.height, selectedIslandId, false);
    else drawParsedUv(ctx, uvMeshes, size.width, size.height);
    uvOverlayRef.current = overlay;
  }, [texture, replacement, uvMeshes, hasOrganized, organizerLayout, selectedIslandId]);

  useEffect(() => {
    const draw = (next: TextureTransform) => {
      const canvas = ref.current; if (!canvas || !texture) return;
      const size = hasOrganized ? { width: 640, height: 640 } : stageSize(texture, replacement);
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
  }, [texture, replacement, mode, showOriginal, hasOrganized, organizerLayout, uvMeshes, selectedIslandId]);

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

  const uvCount = hasOrganized ? organizerLayout?.islands.length || 0 : uvMeshes.length;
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
  const [textureUvSpaces, setTextureUvSpaces] = useState<Record<string, UvSpace>>({}); const [exportScope, setExportScope] = useState<ExportScope>("selected"); const [selectedIslandId, setSelectedIslandId] = useState("");
  const [loading, setLoading] = useState(false); const [exporting, setExporting] = useState(false); const [notice, setNotice] = useState("Carregue YFT/YDD/OBJ + YTD ou um ZIP do resource."); const [validated, setValidated] = useState(false);

  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const selectedTexture = useMemo(() => textures.find((texture) => textureId(texture) === selectedTextureId) || textures[0], [textures, selectedTextureId]);
  const selectedKey = selectedTexture ? textureId(selectedTexture) : "";
  const selectedReplacement = selectedTexture ? replacements[selectedKey] : undefined;
  const selectedTransform = selectedKey ? textureTransforms[selectedKey] || DEFAULT_TEXTURE_TRANSFORM : DEFAULT_TEXTURE_TRANSFORM;
  const selectedWorkingSize = selectedTexture ? workingTextureDimensions(selectedTexture, selectedReplacement, 4096) : null;
  const selectedCanvas = selectedTexture ? previewCanvases[selectedTexture.name.toLowerCase()] || null : null;
  const previewMeshes = useMemo(() => meshesForPreview(assets, entries, previewMode), [assets, entries, previewMode]);
  const allNativeMeshes = useMemo(() => assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes)), [assets]);
  const browserUvMeshes = useMemo(() => browserModelToParsedMeshes(browserModel), [browserModel]);
  const organizerSourceMeshes = browserUvMeshes.length ? browserUvMeshes : previewMeshes;
  const selectedUvMeshes = useMemo(() => {
    const matched = matchingUvMeshes(organizerSourceMeshes, selectedTexture);
    if (matched.length) return matched;
    return browserUvMeshes.length && textures.length === 1 ? browserUvMeshes : [];
  }, [organizerSourceMeshes, selectedTexture, browserUvMeshes, textures.length]);
  const uvCopyPlan = useMemo(() => browserUvMeshes.length ? null : detectUvChannelCopyPlan(selectedUvMeshes), [browserUvMeshes.length, selectedUvMeshes]);
  const organizerLayout = useMemo(() => uvCopyPlan ? buildUvChannelCopyLayout(selectedUvMeshes, uvCopyPlan.sourceChannel) : buildUvOrganizerLayout(selectedUvMeshes), [selectedUvMeshes, uvCopyPlan]);
  const organizerInfo = useMemo(() => layoutStats(organizerLayout), [organizerLayout]);
  const selectedUvSpace: UvSpace = selectedKey ? textureUvSpaces[selectedKey] || (organizerLayout.islands.length ? "organized" : "real") : "real";
  const organizedPreviewUvs = useMemo(() => selectedUvSpace === "organized" ? buildOrganizedUvOverrides(organizerLayout, selectedUvMeshes) : undefined, [selectedUvSpace, organizerLayout, selectedUvMeshes]);
  const sourceYtd = useMemo(() => selectedTexture ? sourceEntryForTexture(entries, selectedTexture) : undefined, [entries, selectedTexture]);
  const effectiveMode: Exclude<PreviewMode, "auto"> = previewMode === "auto" ? (assets.some((asset) => asset.kind === "yft") ? "vehicle" : "clothing") : previewMode;
  const changedCount = Object.keys(replacements).length;
  const canExportSelected = Boolean(selectedReplacement) || (selectedUvSpace === "organized" && organizerLayout.islands.length > 0);
  const exportsPersistentUv = selectedUvSpace === "organized" && organizerLayout.islands.length > 0;
  const uvChannelSummary = uvCopyPlan ? `ZModeler Copy UV#${uvCopyPlan.sourceChannel + 1} → UV#${uvCopyPlan.targetChannel + 1}` : (selectedUvMeshes[0]?.uvChannel != null ? `UV#${(selectedUvMeshes[0].uvChannel || 0) + 1}` : "UV automático");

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
      setBrowserModel(nextBrowserModel); setAssets(parsed.assets); setEntries(resourceEntries); setSourceFiles(files); setReplacements({}); setReplacementFiles({}); setPreviewCanvases({}); setTextureUvSpaces({}); setSelectedIslandId("");
      void saveWorkspaceFiles("texture-replacer-source", files).catch(() => undefined); void saveUploadedFiles(files, "texture-editor").catch(() => undefined);
      const firstTexture = ytdAssets[0].textures[0]; setSelectedTextureId(textureId(firstTexture));
      const modelCount = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").length + (nextBrowserModel ? 1 : 0);
      setNotice(`${ytdAssets.length} YTD(s), ${texturesCount(ytdAssets)} textura(s) e ${modelCount} modelo(s) carregados.${nextBrowserModel ? " OBJ aceito com UV real." : ""}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao carregar os arquivos."); }
    finally { setLoading(false); }
  };

  const selectTexture = (texture: ParsedTexture) => { const id = textureId(texture); setSelectedTextureId(id); setSelectedIslandId(""); try { window.localStorage.setItem("atlas:texture-studio:selected", id); } catch {} setValidated(false); setNotice(`Editando ${texture.name} · ${texture.width}×${texture.height}.`); };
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
  useEffect(() => { try { const raw = window.localStorage.getItem("atlas:texture-studio:view:v3"); if (raw) { const saved = JSON.parse(raw) as { previewMode?: PreviewMode; stageMode?: StageMode; zoom?: number; showOriginal?: boolean; exportScope?: ExportScope; uvSpaces?: Record<string, UvSpace> }; if (saved.previewMode) setPreviewMode(saved.previewMode); if (saved.stageMode) setStageMode(saved.stageMode); if (typeof saved.zoom === "number") setZoom(Math.max(35, Math.min(160, saved.zoom))); if (typeof saved.showOriginal === "boolean") setShowOriginal(saved.showOriginal); if (saved.exportScope) setExportScope(saved.exportScope); if (saved.uvSpaces) setTextureUvSpaces(saved.uvSpaces); } } catch {} }, []);
  useEffect(() => { const timer = window.setTimeout(() => { try { window.localStorage.setItem("atlas:texture-studio:view:v3", JSON.stringify({ previewMode, stageMode, zoom, showOriginal, exportScope, uvSpaces: textureUvSpaces })); } catch {} }, 180); return () => window.clearTimeout(timer); }, [previewMode, stageMode, zoom, showOriginal, exportScope, textureUvSpaces]);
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
          let matched = matchingUvMeshes(organizerSourceMeshes, texture);
          if (!matched.length && browserUvMeshes.length && textures.length === 1) matched = browserUvMeshes;
          const layout = buildUvOrganizerLayout(matched);
          const space = textureUvSpaces[key] || (layout.islands.length ? "organized" : "real");
          renderLiveTexture(canvas, texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM, space, layout);
        } catch {}
        next[name] = canvas;
      }
      return next;
    });
  }, [textures, replacements, organizerSourceMeshes, browserUvMeshes, textureUvSpaces]);
  useEffect(() => {
    if (!selectedTexture || !selectedReplacement) return;
    const canvas = previewCanvases[selectedTexture.name.toLowerCase()]; if (!canvas) return;
    if (previewFrameRef.current != null) cancelAnimationFrame(previewFrameRef.current);
    previewFrameRef.current = requestAnimationFrame(() => {
      previewFrameRef.current = null;
      try { renderLiveTexture(canvas, selectedTexture, selectedReplacement, selectedTransform, selectedUvSpace, organizerLayout); setPreviewRevision((value) => value + 1); } catch {}
    });
  }, [selectedTexture, selectedReplacement, selectedTransform, previewCanvases, selectedUvSpace, organizerLayout]);
  useEffect(() => () => { if (previewFrameRef.current != null) cancelAnimationFrame(previewFrameRef.current); if (browserModel) disposeModel(browserModel.object); }, [browserModel]);

  const exportYtd = async () => {
    if (!selectedTexture || !sourceYtd) return;
    const sourceName = baseName(sourceYtd.path).toLowerCase();
    const sameYtd = textures.filter((texture) => baseName(texture.sourceFileName || "").toLowerCase() === sourceName || (!texture.sourceFileName && sourceYtd));
    const candidates = exportScope === "selected" ? sameYtd.filter((texture) => textureId(texture) === selectedKey) : sameYtd;
    const modelPatches = new Map<string, Map<string, { mesh: ParsedMesh; uvs: Float32Array }>>();
    const changes: Array<{ texture: ParsedTexture; replacement: Replacement; targetWidth: number; targetHeight: number; space: UvSpace }> = [];

    for (const texture of candidates) {
      const key = textureId(texture);
      const replacement = replacements[key];
      if (exportScope === "changed" && !replacement) continue;
      let matched = matchingUvMeshes(organizerSourceMeshes, texture);
      if (!matched.length && browserUvMeshes.length && textures.length === 1) matched = browserUvMeshes;
      const copyPlan = browserUvMeshes.length ? null : detectUvChannelCopyPlan(matched);
      const layout = copyPlan ? buildUvChannelCopyLayout(matched, copyPlan.sourceChannel) : buildUvOrganizerLayout(matched);
      const space = textureUvSpaces[key] || (layout.islands.length ? "organized" : "real");

      if (space === "organized" && layout.islands.length) {
        const size = organizedTextureOutputSize(texture, replacement);
        const canvas = replacement
          ? composeOrganizedTextureCanvas(texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM, layout, size)
          : renderOriginalIntoOrganized(originalTextureCanvas(texture), layout, size);
        const composed = replacementFromCanvas(canvas, replacement?.fileName || `${texture.name}-organized.png`);
        changes.push({ texture, replacement: composed, targetWidth: canvas.width, targetHeight: canvas.height, space });

        if (copyPlan) {
          // Exact ZModeler-style Copy UV: patch the livery/target UV channel on every
          // matching YFT/YDD and every LOD using that mesh's own source UV channel.
          // This keeps _hi, base LODs and tuning parts in sync with the same YTD.
          const everyMatchedMesh = allMatchingUvMeshes(allNativeMeshes, texture);
          for (const mesh of everyMatchedMesh) {
            const source = mesh.source;
            const sourceUv = (mesh.uvSets || []).find((set) => set.channel === copyPlan.sourceChannel);
            if (!source?.fileName || source.synthetic || !sourceUv || sourceUv.uvs.length !== mesh.uvs.length) continue;
            const ext = extOf(source.fileName);
            if (ext !== "yft" && ext !== "ydd") continue;
            const fileKey = baseName(source.fileName).toLowerCase();
            const perFile = modelPatches.get(fileKey) || new Map();
            perFile.set(mesh.id, { mesh, uvs: new Float32Array(sourceUv.uvs) });
            modelPatches.set(fileKey, perFile);
          }
        } else {
          // Fallback projection for assets without a dedicated livery channel.
          const uvOverrides = buildOrganizedUvOverrides(layout, matched);
          for (const mesh of matched) {
            const source = mesh.source;
            const uvs = uvOverrides[mesh.id];
            if (!source?.fileName || source.synthetic || !uvs) continue;
            const ext = extOf(source.fileName);
            if (ext !== "yft" && ext !== "ydd") continue;
            const fileKey = baseName(source.fileName).toLowerCase();
            const perFile = modelPatches.get(fileKey) || new Map();
            perFile.set(mesh.id, { mesh, uvs });
            modelPatches.set(fileKey, perFile);
          }
        }
        continue;
      }

      if (!replacement) continue;
      const canvas = composeTextureCanvas(texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM);
      const composed = replacementFromCanvas(canvas, replacement.fileName);
      changes.push({ texture, replacement: composed, targetWidth: canvas.width, targetHeight: canvas.height, space });
    }

    if (!changes.length) {
      setNotice(exportScope === "selected" ? "O slot selecionado ainda não foi alterado e não há UV organizado para aplicar." : "Nenhum slot alterado neste YTD.");
      return;
    }

    const wantsPersistentUv = changes.some((change) => change.space === "organized");
    if (wantsPersistentUv && !modelPatches.size) {
      setNotice("O UV organizado está pronto, mas este asset não expôs offsets seguros de YFT/YDD para gravar a UV no arquivo do carro.");
      return;
    }

    setExporting(true); setValidated(false);
    setNotice(wantsPersistentUv ? "Reconstruindo YTD e gravando o UV organizado no arquivo do veículo…" : `Reconstruindo ${changes.length} textura(s) no YTD…`);
    try {
      const rebuilt = rebuildYtd(sourceYtd.bytes, changes.map(({ texture, replacement, targetWidth, targetHeight }) => ({ name: texture.name, rgba: replacement.rgba, width: replacement.width, height: replacement.height, targetWidth, targetHeight })));
      const owned = rebuilt.slice();
      const validationFile = new File([owned.buffer as ArrayBuffer], baseName(sourceYtd.path), { type: "application/octet-stream" });
      const reparsed = await parseRageFile(validationFile);
      for (const { texture, targetWidth, targetHeight } of changes) {
        const check = reparsed.textures.find((item) => item.name.toLowerCase() === texture.name.toLowerCase());
        if (!check) throw new Error(`Validação falhou: ${texture.name} sumiu do YTD.`);
        if (check.width !== targetWidth || check.height !== targetHeight) throw new Error(`Validação falhou: ${texture.name} deveria sair em ${targetWidth}×${targetHeight}, mas voltou como ${check.width}×${check.height}.`);
      }

      if (wantsPersistentUv && modelPatches.size) {
        const zip = new JSZip();
        zip.file(baseName(sourceYtd.path), rebuilt);
        let patchedModels = 0;
        for (const [fileKey, patchMap] of modelPatches) {
          const entry = entries.find((item) => baseName(item.path).toLowerCase() === fileKey);
          if (!entry) continue;
          const patches = [...patchMap.values()].map(({ mesh, uvs }) => ({ meshId: mesh.id, source: mesh.source!, uvs }));
          if (!patches.length) continue;
          const patched = patchDrawableUvs(entry.bytes, patches);
          const checkFile = new File([patched.slice().buffer as ArrayBuffer], baseName(entry.path), { type: "application/octet-stream" });
          await parseRageFile(checkFile);
          zip.file(baseName(entry.path), patched);
          patchedModels += 1;
        }
        if (!patchedModels) throw new Error("Não foi possível gravar a UV organizada em nenhum YFT/YDD do veículo.");

        // Keep the FiveM livery metadata aligned with the model/YTD export when
        // the uploaded resource already contains the corresponding meta files.
        const primaryVehicle = choosePrimaryVehicleYft(entries);
        const modelName = vehicleYftStem(primaryVehicle?.path) || baseName(sourceYtd.path).replace(/\.ytd$/i, "");
        const liveryTexture = changes.find((change) => /(?:^|[_-])(?:sign|livery)[_-]?\d+$/i.test(change.texture.name))?.texture.name || changes[0]?.texture.name || selectedTexture.name;
        const liverySlot = liverySlotFromTextureName(liveryTexture);
        const decoder = new TextDecoder("utf-8");
        const vehiclesMeta = entries.find((entry) => baseName(entry.path).toLowerCase() === "vehicles.meta");
        const variationsMeta = entries.find((entry) => baseName(entry.path).toLowerCase() === "carvariations.meta");
        let metaNotes = "";
        if (vehiclesMeta) {
          const patchedMeta = patchVehiclesMetaForLivery(decoder.decode(vehiclesMeta.bytes), modelName);
          zip.file("data/vehicles.meta", patchedMeta.xml);
          metaNotes += `vehicles.meta: FLAG_HAS_LIVERY ${patchedMeta.changed ? "ativada" : "já presente"}.\n`;
        }
        if (variationsMeta) {
          const patchedMeta = patchCarvariationsMetaForLivery(decoder.decode(variationsMeta.bytes), modelName, liverySlot);
          zip.file("data/carvariations.meta", patchedMeta.xml);
          metaNotes += `carvariations.meta: slot ${liverySlot} habilitado para ${liveryTexture}.\n`;
        }
        zip.file("ATLAS_UV_README.txt", `ATLAS Texture Studio PRO\n\nUV gravado no canal correto do shader em todos os YFT/YDD detectados.\nYTD: ${baseName(sourceYtd.path)}\nModelo: ${modelName}\nTextura: ${liveryTexture}\nSlot de livery: ${liverySlot}\n${uvCopyPlan ? `Método: Copy UV#${uvCopyPlan.sourceChannel + 1} -> UV#${uvCopyPlan.targetChannel + 1} (estilo ZModeler).` : "Método: UV Organizer projetado."}\n\n${metaNotes || "Metas não estavam presentes no upload; mantenha FLAG_HAS_LIVERY e habilite o slot correspondente em carvariations.meta."}\nUse YFT/YDD + YTD + metas exportados juntos no resource FiveM.\n`);
        const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
        const stem = baseName(sourceYtd.path).replace(/\.ytd$/i, "");
        await downloadBlobWithCredits(blob, `${stem}-UV-ORGANIZADO.zip`, "textureeditor");
        setValidated(true);
        setNotice(`Validado: YTD + ${patchedModels} arquivo(s) YFT/YDD exportados com o UV organizado gravado de verdade.`);
      } else {
        const downloadBytes = rebuilt.slice();
        await downloadBlobWithCredits(new Blob([downloadBytes.buffer as ArrayBuffer], { type: "application/octet-stream" }), baseName(sourceYtd.path), "textureeditor");
        setValidated(true);
        setNotice(`Validado: ${changes.length} slot(s) reconstruído(s). As demais texturas foram preservadas.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao reconstruir o asset.");
    } finally {
      setExporting(false);
    }
  };

  const downloadOrganizedGuide = () => {
    if (!organizerLayout.islands.length || !selectedTexture) { setNotice("Este slot não possui ilhas UV suficientes para gerar o guia organizado."); return; }
    const size = 2048; const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.fillStyle = "#090c0e"; ctx.fillRect(0, 0, size, size);
    drawOrganizedPrintableUv(ctx, organizerLayout, size, size);
    triggerCanvasDownload(canvas, `${fileSlug(selectedTexture.name)}-uv-organizado.png`);
    setNotice("UV organizado baixado em modo limpo.");
  };

  const downloadCurrentUvMap = () => {
    if (!selectedTexture) { setNotice("Selecione um slot para baixar o UVMap."); return; }
    const size = 2048; const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.fillStyle = "#090c0e"; ctx.fillRect(0, 0, size, size);
    if (organizerLayout.islands.length) {
      drawOrganizedPrintableUv(ctx, organizerLayout, size, size, selectedIslandId || undefined);
      triggerCanvasDownload(canvas, `${fileSlug(selectedTexture.name)}-uvmap.png`);
      setNotice(`UVMap organizado baixado.`);
      return;
    }
    drawParsedUv(ctx, selectedUvMeshes, size, size);
    triggerCanvasDownload(canvas, `${fileSlug(selectedTexture.name)}-uv-real.png`);
    setNotice("UV real baixado para o slot selecionado.");
  };

  const openLibraryFile = (file: File) => {
    const ext = extOf(file.name);
    if (["png", "jpg", "jpeg", "webp", "bmp", "dds"].includes(ext) && selectedTexture) { void loadReplacement(file); return; }
    const combined = [...sourceFiles, file].filter((item, index, all) => all.findIndex((candidate) => candidate.name === item.name && candidate.size === item.size) === index);
    void loadSources(combined);
  };

  const preview = browserModel ? <BrowserObjectPreview model={browserModel} textureCanvas={selectedCanvas} textureName={selectedTexture?.name} textureRevision={previewRevision}/> : previewMeshes.length ? <ModelPreview meshes={previewMeshes} textures={textures} framing={effectiveMode === "vehicle" ? "vehicle" : effectiveMode === "ped" ? "ped" : "default"} textureDomain={effectiveMode} liveTextureCanvases={previewCanvases} liveTextureRevision={previewRevision} liveTextureFlipY={effectiveMode !== "ped"} uvOverrides={organizedPreviewUvs} showGrid={false} selectionTint={false} viewportQuality="high" maxFps={30} ambient={1.02} showroom/> : <div className="texture-replacer-no-model"><FileImage size={25}/><b>Sem modelo 3D</b><span>O YTD continua editável. Envie YFT, YDD ou OBJ para visualizar no asset.</span></div>;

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
            return <button key={key} className={active ? "active" : ""} onClick={() => selectTexture(texture)}><TextureThumb texture={texture} replacement={replacement} transform={textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM}/><span><strong>{texture.name}</strong><small>{texture.width}×{texture.height} · {texture.formatName}</small>{replacement && <em>ALTERADA</em>}</span><Eye size={14}/></button>;
          })}</div>
          <footer><button onClick={() => setShowOriginal((value) => !value)}>{showOriginal ? <Eye size={14}/> : <EyeOff size={14}/>} Comparar original</button><span>{changedCount} alteração(ões)</span></footer>
        </aside>

        <main className="atlas-texture-canvas-panel">
          <div className="atlas-texture-canvas-head atlas-texture-canvas-head-v2">
            <span><ScanLine size={14}/> {selectedTexture?.name}</span>
            <div className="atlas-uv-space-tabs">
              <button className={selectedUvSpace === "real" ? "active" : ""} onClick={() => { if (!selectedKey) return; setTextureUvSpaces((current) => ({ ...current, [selectedKey]: "real" })); setSelectedIslandId(""); }}><ScanLine size={12}/> UV REAL</button>
              <button disabled={!organizerLayout.islands.length} className={selectedUvSpace === "organized" ? "active organized" : ""} onClick={() => { if (!selectedKey || !organizerLayout.islands.length) return; setTextureUvSpaces((current) => ({ ...current, [selectedKey]: "organized" })); }}><Sparkles size={12}/> UV ORGANIZADO</button>
            </div>
            <small>{selectedUvSpace === "organized" ? `layout carroceria · ${organizerInfo.triangleCount.toLocaleString("pt-BR")} tris` : `${selectedUvMeshes.length} mesh(es) · ${uvChannelSummary}`}</small>
          </div>
          <TextureUvStage texture={selectedTexture} replacement={selectedReplacement} meshes={organizerSourceMeshes} mode={stageMode} zoom={zoom} showOriginal={showOriginal} transform={selectedTransform} uvSpace={selectedUvSpace} organizerLayout={organizerLayout} selectedIslandId={selectedIslandId} onTransformChange={(next) => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: next })); setValidated(false); }}/>
          <div className="atlas-texture-canvas-foot"><span>{selectedUvSpace === "organized" ? `${uvChannelSummary} · edite no mapa que será gravado no modelo.` : `${uvChannelSummary} · UV real do material/slot selecionado.`}</span><b>{notice}</b></div>
        </main>

        <aside className="atlas-texture-right">
          <section className={`atlas-texture-mini-preview ${previewExpanded ? "expanded" : ""}`}>
            <header><span>PREVIEW 3D</span><div><select value={previewMode} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setPreviewMode(event.target.value as PreviewMode)}><option value="auto">Auto</option><option value="vehicle">Carro</option><option value="clothing">Roupa</option><option value="ped">Ped</option></select><button onClick={() => setPreviewExpanded((value) => !value)}>{previewExpanded ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button></div></header><div>{preview}</div>
          </section>

          <section className="atlas-texture-selected">
            <span>SLOT SELECIONADO</span><strong>{selectedTexture?.name}</strong>
            <small>{selectedTexture ? `${selectedTexture.width}×${selectedTexture.height}${selectedWorkingSize?.upscaled ? ` → ${selectedWorkingSize.width}×${selectedWorkingSize.height}` : ""} · ${selectedTexture.formatName} · ${selectedTexture.mipLevels} mip(s)` : "—"}</small>
            <button onClick={() => replacementInputRef.current?.click()}><UploadCloud size={15}/>{selectedReplacement ? "Trocar esta textura" : "Colocar textura"}</button>
            <button className="secondary" onClick={downloadCurrentUvMap}><Download size={15}/>Baixar UVMap</button>
            {selectedReplacement && <><div className="atlas-texture-transform"><div><span><Move size={12}/> POSIÇÃO</span><button type="button" onClick={() => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: DEFAULT_TEXTURE_TRANSFORM })); }}>Resetar</button></div><div className="atlas-texture-transform-grid"><label>X<input type="number" step="1" value={Math.round(selectedTransform.x * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const x = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, x } })); }}/><em>%</em></label><label>Y<input type="number" step="1" value={Math.round(selectedTransform.y * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const y = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, y } })); }}/><em>%</em></label></div><label className="atlas-texture-scale"><span>Escala <b>{Math.round(selectedTransform.scale * 100)}%</b></span><input type="range" min="10" max="300" step="1" value={Math.round(selectedTransform.scale * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const scale = Number(event.target.value) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, scale } })); }}/></label><small>{selectedUvSpace === "organized" ? "A arte é posicionada no UV organizado; no export o Atlas grava esse mesmo mapeamento no canal usado pelo shader do veículo." : "Arraste a textura diretamente no canvas para posicionar sobre a UV real."}</small></div><button className="secondary" onClick={removeReplacement}>Restaurar original</button></>}
          </section>

          <section className="atlas-uv-organizer-panel atlas-uv-organizer-simple">
            <div className="atlas-uv-organizer-title"><span><Sparkles size={13}/> UV ORGANIZER</span><b>AUTO</b></div>
            {organizerLayout.islands.length ? <>
              <small>{uvCopyPlan ? `Detectado canal de livery real: copia UV#${uvCopyPlan.sourceChannel + 1} → UV#${uvCopyPlan.targetChannel + 1} como o Copy UV do ZModeler e aplica em todos os LODs/peças compatíveis.` : "Organiza a carroceria por visão superior, laterais, frente e traseira quando o veículo não possui um canal de livery separado."}</small>
              <div className="atlas-uv-organizer-actions"><button className={selectedUvSpace === "organized" ? "active" : ""} onClick={() => { if (!selectedKey) return; setSelectedIslandId(""); setTextureUvSpaces((current) => ({ ...current, [selectedKey]: "organized" })); }}><Sparkles size={12}/> Usar UV organizado</button><button onClick={downloadOrganizedGuide}><Download size={12}/> Baixar UV limpo</button></div>
            </> : <small>Este slot não possui uma UV comprovadamente vinculada. O ATLAS não usa UV de outras texturas como fallback.</small>}
          </section>

          <section className="atlas-texture-export">
            <div><Check size={14}/><span><b>{exportsPersistentUv ? "Exportação UV persistente" : "Exportação seletiva"}</b><small>{exportsPersistentUv ? "O Atlas grava o UV organizado no YFT/YDD e gera o YTD correspondente. Os dois arquivos precisam ser usados juntos." : "Somente os slots escolhidos são reconstruídos; as demais texturas são preservadas."}</small></span></div>
            <label className="atlas-texture-export-scope"><span>ALTERAR NO YTD</span><select value={exportScope} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setExportScope(event.target.value as ExportScope)}><option value="selected">Somente slot selecionado</option><option value="changed">Todos os slots alterados</option></select></label>
            <button className="tool-primary" disabled={(exportScope === "selected" ? !canExportSelected : !changedCount) || !sourceYtd || exporting} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {exporting ? "Validando…" : exportsPersistentUv && exportScope === "selected" ? "Exportar YTD + YFT/YDD" : exportScope === "selected" ? "Gerar YTD · selecionado" : `Gerar YTD · ${changedCount} alterados`}</button>
            {validated && <small><Check size={11}/> Reimportado e validado pelo parser ATLAS.</small>}
          </section>
          <details className="atlas-texture-files"><summary>Arquivos salvos</summary><UploadedFileLibrary compact title="Biblioteca" onOpen={openLibraryFile}/></details>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}
function texturesCount(assets: ParsedAsset[]) { return assets.reduce((sum, asset) => sum + asset.textures.length, 0); }
