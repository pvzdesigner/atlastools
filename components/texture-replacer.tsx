"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Eye, EyeOff, FileImage, ImagePlus, Layers3, LoaderCircle, Maximize2, Minimize2, Move, RefreshCcw, RotateCcw, ScanLine, Sparkles, UploadCloud } from "lucide-react";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseRageFile, parseUploads, readableBytes } from "@/lib/rage/client";
import { rebuildYtd, addYtdTexture, patchYftTextureNames, patchDrawableUvs, type DrawableUvPatch } from "@/lib/rage/resource-rebuild";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTextureReplacement } from "@/lib/ped-studio/replacement";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { isPaintableVehicleMesh } from "@/lib/vehicle/livery-mapper";
import { buildTrueLiveryRepackOverrides, buildTrueLiveryRepackPlan, detectUvChannelCopyPlan, originalUvToPacked, transferTrueLiveryRepackPlan, validateTrueLiveryRepackPlan, type LiveryRepackPlan, type UvChannelCopyPlan } from "@/lib/texture/uv-organizer";
import { drawOrganizedGuide, renderOriginalIntoOrganized } from "@/lib/texture/uv-bake";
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

function isLiveryReference(ref: NonNullable<ParsedMesh["textureReferences"]>[number]) {
  return ref.slot === "livery" || (ref.parameterName || "").toLowerCase() === "diffusesampler2";
}

function matchingTextureReferences(mesh: ParsedMesh, texture?: ParsedTexture) {
  if (!texture) return [] as NonNullable<ParsedMesh["textureReferences"]>;
  const wanted = textureKey(texture.name);
  return (mesh.textureReferences || []).filter((ref) => textureKey(ref.name) === wanted);
}

function textureReferenceForMesh(mesh: ParsedMesh, texture?: ParsedTexture) {
  const matches = matchingTextureReferences(mesh, texture);
  // `blank`/dummy textures are often reused by several shader parameters.
  // DiffuseSampler2 is the authoritative vehicle-livery binding, so it wins.
  return matches.find(isLiveryReference) || matches.find((ref) => ref.slot === "diffuse") || matches[0];
}

function meshHasExactLiveryBinding(mesh: ParsedMesh, texture?: ParsedTexture) {
  return matchingTextureReferences(mesh, texture).some(isLiveryReference);
}

/**
 * Return a view-only mesh that exposes the UV channel consumed by the selected
 * shader sampler. The native ParsedMesh remains untouched while editing. Export
 * only patches a drawable UV channel when the UV Bridge has been explicitly
 * proven safe for a native livery placeholder.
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

/**
 * GTA/FiveM vehicle shaders frequently ship DiffuseSampler2/livery as a tiny
 * 4x4 `blank` texture until a real livery is supplied. The filename and size
 * look "technical", but the shader binding is authoritative: if the texture is
 * consumed by the native livery sampler and has real linked geometry/UVs, it is
 * an editable livery canvas, not a slot that should be blocked.
 */
function isEditableNativeLiveryPlaceholder(texture: ParsedTexture | null | undefined, meshes: ParsedMesh[]) {
  return Boolean(texture && isTechnicalTexture(texture) && isNativeLiveryTexture(texture, meshes) && allMatchingUvMeshes(meshes, texture).length > 0);
}

function isBlockedTechnicalTexture(texture: ParsedTexture | null | undefined, meshes: ParsedMesh[]) {
  return isTechnicalTexture(texture) && !isEditableNativeLiveryPlaceholder(texture, meshes);
}

type EmissiveBinding = { mesh: ParsedMesh; sourceUvChannel: number; targetUvChannel: number };
type EmissiveTarget = { texture: ParsedTexture; entry: ResourceEntry; bindings: EmissiveBinding[] };

function isEmissiveReference(ref: NonNullable<ParsedMesh["textureReferences"]>[number]) {
  return ref.slot === "emissive" || /emissive|emiss|emit|glow/i.test(`${ref.name} ${ref.parameterName || ""}`);
}

function findEmissiveTargets(selectedTexture: ParsedTexture | undefined, meshes: ParsedMesh[], textures: ParsedTexture[], entries: ResourceEntry[], bridge: LiveryUvBridge | null): EmissiveTarget[] {
  if (!selectedTexture) return [];
  const linked = allMatchingUvMeshes(meshes, selectedTexture);
  if (!linked.length) return [];
  const map = new Map<string, EmissiveTarget>();

  // First try the exact shader bindings on the meshes that consume the selected livery.
  for (const mesh of linked) {
    const liveryRef = textureReferenceForMesh(mesh, selectedTexture);
    const sourceUvChannel = bridge?.plan.sourceChannel ?? liveryRef?.uvChannel ?? mesh.uvChannel ?? 0;
    const refs = (mesh.textureReferences || []).filter(isEmissiveReference);
    const candidates = refs.map((ref) => ({ name: ref.name, targetUvChannel: ref.uvChannel ?? mesh.uvChannel ?? sourceUvChannel }));
    if (!candidates.length) {
      for (const name of mesh.textureNames || []) if (/emissive|emiss|emit|glow|neon/i.test(name)) candidates.push({ name, targetUvChannel: sourceUvChannel });
      if (mesh.textureName && /emissive|emiss|emit|glow|neon/i.test(mesh.textureName)) candidates.push({ name: mesh.textureName, targetUvChannel: sourceUvChannel });
    }
    for (const candidate of candidates) {
      const texture = textures.find((item) => textureKey(item.name) === textureKey(candidate.name));
      if (!texture) continue;
      const entry = sourceEntryForTexture(entries, texture);
      if (!entry) continue;
      const key = `${entry.path.toLowerCase()}::${texture.name.toLowerCase()}`;
      const current = map.get(key) || { texture, entry, bindings: [] };
      const exists = current.bindings.some((binding) => binding.mesh.id === mesh.id && binding.sourceUvChannel === sourceUvChannel && binding.targetUvChannel === candidate.targetUvChannel);
      if (!exists) current.bindings.push({ mesh, sourceUvChannel, targetUvChannel: candidate.targetUvChannel });
      map.set(key, current);
    }
  }

  if (map.size) return [...map.values()];

  // Some GTA/FiveM assets expose the emissive sampler in the shader/material,
  // but the parser cannot prove that the emissive texture is attached to the
  // exact same mesh as DiffuseSampler2. In that case do not disable the creator:
  // pick the most plausible emissive texture from the same YTD and bake the
  // livery UV directly into it. This is the workflow used by existing neon YTDs.
  const sourceEntry = sourceEntryForTexture(entries, selectedTexture);
  const sourcePath = sourceEntry?.path.toLowerCase();
  const emissiveRefs = new Map<string, { texture: ParsedTexture; entry: ResourceEntry; score: number; targetMeshes: ParsedMesh[] }>();
  for (const mesh of meshes) {
    for (const ref of mesh.textureReferences || []) {
      if (!isEmissiveReference(ref)) continue;
      const texture = textures.find((item) => textureKey(item.name) === textureKey(ref.name));
      if (!texture) continue;
      const entry = sourceEntryForTexture(entries, texture);
      if (!entry) continue;
      const key = `${entry.path.toLowerCase()}::${texture.name.toLowerCase()}`;
      const sameYtd = sourcePath && entry.path.toLowerCase() === sourcePath;
      const name = textureKey(texture.name);
      let score = sameYtd ? 100 : 0;
      if (texture.width === selectedTexture.width && texture.height === selectedTexture.height) score += 45;
      if (/neon|livery|decal|sign|wrap|emissive|emiss|emit|glow/i.test(name)) score += 35;
      if (/head|tail|brake|turn|indicator|lamp|light|dash|interior|glass/i.test(name)) score -= 80;
      if (Math.max(texture.width, texture.height) >= 512) score += 15;
      const current = emissiveRefs.get(key) || { texture, entry, score, targetMeshes: [] };
      current.score = Math.max(current.score, score);
      if (!current.targetMeshes.some((candidate) => candidate.id === mesh.id)) current.targetMeshes.push(mesh);
      emissiveRefs.set(key, current);
    }
  }

  // Name-based fallback for YTDs where the shader binding is not exposed in the
  // parsed mesh references but the texture itself is clearly emissive.
  for (const texture of textures) {
    if (!/neon|livery|decal|sign|emissive|emiss|emit|glow/i.test(textureKey(texture.name))) continue;
    const entry = sourceEntryForTexture(entries, texture);
    if (!entry) continue;
    const key = `${entry.path.toLowerCase()}::${texture.name.toLowerCase()}`;
    const sameYtd = sourcePath && entry.path.toLowerCase() === sourcePath;
    let score = sameYtd ? 80 : 0;
    if (texture.width === selectedTexture.width && texture.height === selectedTexture.height) score += 45;
    if (/head|tail|brake|turn|indicator|lamp|light|dash|interior|glass/i.test(textureKey(texture.name))) score -= 80;
    const current = emissiveRefs.get(key) || { texture, entry, score, targetMeshes: [] };
    current.score = Math.max(current.score, score);
    emissiveRefs.set(key, current);
  }

  const best = [...emissiveRefs.values()].sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < 70) return [];

  const targetMeshById = new Map(best.targetMeshes.map((mesh) => [mesh.id, mesh]));
  const bindings: EmissiveBinding[] = [];
  for (const mesh of linked) {
    const liveryRef = textureReferenceForMesh(mesh, selectedTexture);
    const sourceUvChannel = bridge?.plan.sourceChannel ?? liveryRef?.uvChannel ?? mesh.uvChannel ?? 0;
    const targetMesh = targetMeshById.get(mesh.id);
    const targetRef = targetMesh ? (targetMesh.textureReferences || []).find((ref) => textureKey(ref.name) === textureKey(best.texture.name) && isEmissiveReference(ref)) : undefined;
    const targetUvChannel = targetRef?.uvChannel ?? targetMesh?.uvChannel ?? sourceUvChannel;
    bindings.push({ mesh, sourceUvChannel, targetUvChannel });
  }
  if (!bindings.length) return [];
  return [{ texture: best.texture, entry: best.entry, bindings }];
}
function bakeUvToUv(source: HTMLCanvasElement, target: HTMLCanvasElement, binding: EmissiveBinding) {
  const ctx = target.getContext("2d");
  if (!ctx) return 0;
  const sourceUvs = binding.mesh.uvSets?.find((set) => set.channel === binding.sourceUvChannel)?.uvs || (binding.mesh.uvChannel === binding.sourceUvChannel ? binding.mesh.uvs : undefined);
  const targetUvs = binding.mesh.uvSets?.find((set) => set.channel === binding.targetUvChannel)?.uvs || (binding.mesh.uvChannel === binding.targetUvChannel ? binding.mesh.uvs : undefined);
  if (!sourceUvs || !targetUvs || sourceUvs.length !== targetUvs.length) return 0;
  const affine = (src: [[number, number], [number, number], [number, number]], dst: [[number, number], [number, number], [number, number]]) => {
    const [s0, s1, s2] = src, [d0, d1, d2] = dst;
    const den = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
    if (Math.abs(den) < 1e-8) return null;
    const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / den;
    const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / den;
    const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
    const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / den;
    const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / den;
    const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
    return { a, b, c, d, e, f };
  };
  let count = 0;
  for (let i = 0; i + 2 < binding.mesh.indices.length; i += 3) {
    const ids = [binding.mesh.indices[i], binding.mesh.indices[i + 1], binding.mesh.indices[i + 2]];
    if (ids.some((id) => id * 2 + 1 >= sourceUvs.length || id * 2 + 1 >= targetUvs.length)) continue;
    const src = ids.map((id) => [sourceUvs[id * 2] * source.width, (1 - sourceUvs[id * 2 + 1]) * source.height]) as [[number, number], [number, number], [number, number]];
    const dst = ids.map((id) => [targetUvs[id * 2] * target.width, (1 - targetUvs[id * 2 + 1]) * target.height]) as [[number, number], [number, number], [number, number]];
    const m = affine(src, dst); if (!m) continue;
    ctx.save(); ctx.beginPath(); ctx.moveTo(dst[0][0], dst[0][1]); ctx.lineTo(dst[1][0], dst[1][1]); ctx.lineTo(dst[2][0], dst[2][1]); ctx.closePath(); ctx.clip();
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.drawImage(source, 0, 0); ctx.restore(); count += 1;
  }
  return count;
}

function buildNeonCanvas(art: Replacement, target: ParsedTexture, bindings: EmissiveBinding[]) {
  const canvas = document.createElement("canvas"); canvas.width = Math.max(1, target.width); canvas.height = Math.max(1, target.height);
  const ctx = canvas.getContext("2d"); if (!ctx) return canvas;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const source = replacementTextureCanvas(art);
  for (const binding of bindings) bakeUvToUv(source, canvas, binding);
  return canvas;
}

function exportTextureDimensions(texture: ParsedTexture, replacement: Replacement, meshes: ParsedMesh[]) {
  if (!isEditableNativeLiveryPlaceholder(texture, meshes)) return { width: texture.width, height: texture.height, upscaled: false };
  return workingTextureDimensions(texture, replacement, 4096);
}

function textureEditabilityScore(texture: ParsedTexture, meshes: ParsedMesh[]) {
  const key = textureKey(texture.name);
  const area = Math.max(1, Number(texture.width || 1) * Number(texture.height || 1));
  let score = Math.log2(area) * 4;
  if (isBlockedTechnicalTexture(texture, meshes)) score -= 10000;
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
  const livery = isNativeLiveryTexture(texture, meshes);
  const exactLivery = livery ? meshes.filter((mesh) => meshHasExactLiveryBinding(mesh, texture)) : [];
  const pool = exactLivery.length ? exactLivery : meshes;
  return pool.filter((mesh) => {
    const names = [mesh.textureName, mesh.material?.textureName, ...(mesh.textureNames || []), ...(mesh.textureReferences || []).map((ref) => ref.name)];
    return names.some((name) => textureKey(name) === wanted);
  }).filter((mesh) => !mesh.previewOnly && !mesh.source?.synthetic);
}

function matchingUvMeshes(meshes: ParsedMesh[], texture?: ParsedTexture) {
  if (!texture) return [] as ParsedMesh[];
  const wanted = textureKey(texture.name);
  if (!wanted) return [] as ParsedMesh[];
  const livery = isNativeLiveryTexture(texture, meshes);
  const hasExactLivery = livery && meshes.some((mesh) => meshHasExactLiveryBinding(mesh, texture));
  const candidates = meshes.filter((mesh) => {
    if (mesh.previewOnly || mesh.source?.synthetic || physicsChildInfo(mesh)) return false;
    if (hasExactLivery && !meshHasExactLiveryBinding(mesh, texture)) return false;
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
    const liveryBonus = refs.some((ref) => isLiveryReference(ref)) ? 250000 : refs.some((ref) => ref.slot === "diffuse") ? 120000 : 0;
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

type LiveryUvBridge = { plan: UvChannelCopyPlan; previewMeshes: ParsedMesh[] };

function buildLiveryUvBridge(texture: ParsedTexture | undefined, meshes: ParsedMesh[]): LiveryUvBridge | null {
  if (!texture || !isEditableNativeLiveryPlaceholder(texture, meshes)) return null;
  const linked = matchingUvMeshes(meshes, texture);
  const plan = detectUvChannelCopyPlan(linked);
  // Same operation normally done in ZModeler/Blender for these placeholder liveries:
  // copy the clean base UV#1 into the shader's livery UV#2. No projection/packing.
  if (!plan || plan.targetChannel <= 0 || plan.sourceChannel !== 0 || plan.coverage < 0.85) return null;
  const previewMeshes = linked.map((mesh) => {
    const sourceSet = (mesh.uvSets || []).find((set) => set.channel === plan.sourceChannel && set.uvs.length === mesh.uvs.length);
    return sourceSet ? { ...mesh, uvs: sourceSet.uvs, uvChannel: plan.targetChannel } : mesh;
  });
  return { plan, previewMeshes };
}

function buildLiveryUvBridgePatches(texture: ParsedTexture, meshes: ParsedMesh[]) {
  const bridge = buildLiveryUvBridge(texture, meshes);
  const byFile = new Map<string, DrawableUvPatch[]>();
  if (!bridge) return { bridge: null as LiveryUvBridge | null, byFile };
  for (const mesh of allMatchingUvMeshes(meshes, texture)) {
    if (!meshHasExactLiveryBinding(mesh, texture) || !mesh.source?.fileName || mesh.source.synthetic) continue;
    const ref = textureReferenceForMesh(mesh, texture);
    const targetChannel = ref?.uvChannel ?? mesh.uvChannel;
    if (targetChannel !== bridge.plan.targetChannel) continue;
    const sourceSet = (mesh.uvSets || []).find((set) => set.channel === bridge.plan.sourceChannel && set.uvs.length === mesh.uvs.length);
    if (!sourceSet) continue;
    const key = baseName(mesh.source.fileName).toLowerCase();
    const list = byFile.get(key) || [];
    list.push({ meshId: mesh.id, source: mesh.source, uvs: new Float32Array(sourceSet.uvs), channel: bridge.plan.targetChannel });
    byFile.set(key, list);
  }
  return { bridge, byFile };
}

function liveryRepackSourceMeshes(texture: ParsedTexture | undefined, meshes: ParsedMesh[], bridge: LiveryUvBridge | null) {
  if (!texture) return [] as ParsedMesh[];
  return allMatchingUvMeshes(meshes, texture).map((mesh) => {
    const ref = textureReferenceForMesh(mesh, texture);
    const targetChannel = ref?.uvChannel ?? mesh.uvChannel ?? 0;
    if (bridge && targetChannel === bridge.plan.targetChannel) {
      const sourceSet = (mesh.uvSets || []).find((set) => set.channel === bridge.plan.sourceChannel && set.uvs.length === mesh.uvs.length);
      if (sourceSet) return { ...mesh, uvs: sourceSet.uvs, uvChannel: targetChannel };
    }
    return meshForSelectedTextureUv(mesh, texture);
  }).filter((mesh) => Boolean(mesh.source?.fileName) && !mesh.source?.synthetic && !mesh.previewOnly && isPaintableVehicleMesh(mesh));
}

function primaryRepackMeshes(meshes: ParsedMesh[]) {
  const groups = new Map<string, ParsedMesh[]>();
  for (const mesh of meshes) {
    const key = baseName(mesh.source?.fileName || mesh.drawableName || "model").toLowerCase();
    const list = groups.get(key) || []; list.push(mesh); groups.set(key, list);
  }
  const ranked = [...groups.values()].sort((a, b) => {
    const score = (group: ParsedMesh[]) => { const lod0 = group.filter((mesh) => mesh.lod === 0); const pool = lod0.length ? lod0 : group; return pool.reduce((sum, mesh) => sum + mesh.indices.length, 0); };
    return score(b) - score(a);
  });
  const fileGroup = ranked[0] || meshes;
  const lod0 = fileGroup.filter((mesh) => mesh.lod === 0);
  if (lod0.length) return lod0;
  const minLod = Math.min(...fileGroup.map((mesh) => mesh.lod));
  return fileGroup.filter((mesh) => mesh.lod === minLod);
}

function repackPatchMap(plan: LiveryRepackPlan, meshes: ParsedMesh[]) {
  const overrides = buildTrueLiveryRepackOverrides(plan, meshes);
  const byFile = new Map<string, DrawableUvPatch[]>();
  for (const mesh of meshes) {
    const uvs = overrides[mesh.id];
    if (!uvs || !mesh.source?.fileName || mesh.source.synthetic) continue;
    const key = baseName(mesh.source.fileName).toLowerCase();
    const list = byFile.get(key) || [];
    list.push({ meshId: mesh.id, source: mesh.source, uvs, channel: mesh.uvChannel ?? 0 });
    byFile.set(key, list);
  }
  return { overrides, byFile };
}

function repackAllPatchMap(plan: LiveryRepackPlan, allMeshes: ParsedMesh[], primaryMeshes: ParsedMesh[]) {
  const primaryFile = baseName(primaryMeshes[0]?.source?.fileName || "").toLowerCase();
  const primaryLod = primaryMeshes[0]?.lod ?? 0;
  const groups = new Map<string, { fileName: string; lod: number; meshes: ParsedMesh[] }>();
  for (const mesh of allMeshes) {
    const fileName = baseName(mesh.source?.fileName || "").toLowerCase(); if (!fileName) continue;
    const key = `${fileName}::lod${mesh.lod}`; const current = groups.get(key) || { fileName, lod: mesh.lod, meshes: [] }; current.meshes.push(mesh); groups.set(key, current);
  }
  const overrides: Record<string, Float32Array> = {}; const byFile = new Map<string, DrawableUvPatch[]>(); const issues: string[] = [];
  let matchedIslands = 0, totalIslands = 0;
  for (const group of groups.values()) {
    const direct = group.fileName === primaryFile && group.lod === primaryLod;
    const result = direct
      ? { overrides: buildTrueLiveryRepackOverrides(plan, group.meshes), matchedIslands: plan.islands.length, totalIslands: plan.islands.length, issues: [] as string[] }
      : transferTrueLiveryRepackPlan(plan, group.meshes);
    matchedIslands += result.matchedIslands; totalIslands += result.totalIslands;
    issues.push(...result.issues.map((issue) => `${group.fileName} LOD${group.lod}: ${issue}`));
    for (const [meshId, uvs] of Object.entries(result.overrides)) overrides[meshId] = uvs;
    for (const mesh of group.meshes) {
      const uvs = result.overrides[mesh.id]; if (!uvs || !mesh.source?.fileName || mesh.source.synthetic) continue;
      const list = byFile.get(group.fileName) || []; list.push({ meshId: mesh.id, source: mesh.source, uvs, channel: mesh.uvChannel ?? 0 }); byFile.set(group.fileName, list);
    }
  }
  return { overrides, byFile, issues, matchedIslands, totalIslands };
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

function renderPreviewOnlyTexture(canvas: HTMLCanvasElement, replacement: Replacement, transform: TextureTransform, maxDimension = 2048) {
  const source = replacementTextureCanvas(replacement);
  const sourceMax = Math.max(1, source.width, source.height);
  const scaleCap = Math.min(1, maxDimension / sourceMax);
  const width = Math.max(1, Math.round(source.width * scaleCap));
  const height = Math.max(1, Math.round(source.height * scaleCap));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas de preview indisponível.");
  ctx.clearRect(0, 0, width, height);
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

function previewOnlyTextureCanvas(replacement: Replacement, transform: TextureTransform = DEFAULT_TEXTURE_TRANSFORM, maxDimension = 2048) {
  return renderPreviewOnlyTexture(document.createElement("canvas"), replacement, transform, maxDimension);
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

const GTA_DXT1 = 0x31545844;
const GTA_DXT5 = 0x35545844;

function isPow2(value: number) { return value > 0 && (value & (value - 1)) === 0; }
function nearestLiveryResolution(value: number): 1024 | 2048 | 4096 {
  if (value <= 1024) return 1024;
  if (value <= 2048) return 2048;
  return 4096;
}
function chooseLiveryRepackResolution(texture: ParsedTexture, replacement?: Replacement): 1024 | 2048 | 4096 {
  const original = Math.max(texture.width, texture.height);
  if (texture.width === texture.height && isPow2(original) && original >= 1024 && original <= 4096) return original as 1024 | 2048 | 4096;
  const incoming = replacement ? Math.max(replacement.width, replacement.height) : 0;
  return nearestLiveryResolution(Math.max(2048, incoming || original));
}
function rgbaUsesAlpha(rgba: ArrayLike<number>) {
  for (let index = 3; index < rgba.length; index += 4) if (rgba[index] < 250) return true;
  return false;
}
function canvasBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Falha ao gerar PNG.")), "image/png"));
}
function blankTransparentCanvas(size: number) { const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size; return canvas; }

const LIVERY_ZONE_COLORS: Record<string, string> = {
  left: "rgba(69,142,255,.34)", right: "rgba(206,91,255,.34)", top: "rgba(82,220,160,.34)",
  front: "rgba(255,177,64,.34)", rear: "rgba(255,92,92,.34)", misc: "rgba(176,187,194,.28)",
};

function drawLiveryColorId(plan: LiveryRepackPlan, size: number, onlyZone?: string) {
  const canvas = blankTransparentCanvas(size);
  const ctx = canvas.getContext("2d"); if (!ctx) return canvas;
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  for (const [islandIndex, island] of plan.islands.entries()) {
    if (onlyZone && island.zone !== onlyZone) continue;
    ctx.fillStyle = onlyZone ? (LIVERY_ZONE_COLORS[island.zone || "misc"] || LIVERY_ZONE_COLORS.misc) : `hsla(${(islandIndex * 67 + 18) % 360}, 78%, 62%, .34)`;
    ctx.strokeStyle = "rgba(255,255,255,.65)"; ctx.lineWidth = Math.max(1, size / 2048);
    for (const tri of island.triangles) {
      const pts = tri.uv.map((point) => originalUvToPacked(island, point)) as [[number,number],[number,number],[number,number]];
      ctx.beginPath(); ctx.moveTo(pts[0][0] * size, pts[0][1] * size); ctx.lineTo(pts[1][0] * size, pts[1][1] * size); ctx.lineTo(pts[2][0] * size, pts[2][1] * size); ctx.closePath(); ctx.fill();
    }
    const cx = (island.packed.x + island.packed.width / 2) * size, cy = (island.packed.y + island.packed.height / 2) * size;
    if (island.packed.width * size > 70 && island.packed.height * size > 26) {
      ctx.font = `700 ${Math.max(11, Math.round(size / 170))}px ui-monospace, monospace`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const label = island.label; const metrics = ctx.measureText(label); const w = Math.min(island.packed.width * size - 5, metrics.width + 12);
      if (w > 24) { ctx.fillStyle = "rgba(0,0,0,.72)"; ctx.fillRect(cx - w / 2, cy - 11, w, 22); ctx.fillStyle = "rgba(255,255,255,.92)"; ctx.fillText(label, cx, cy, Math.max(16, w - 8)); }
    }
  }
  return canvas;
}

function drawLiveryPieceLayer(plan: LiveryRepackPlan, islandId: string, size: number, colorIndex: number) {
  const canvas = blankTransparentCanvas(size); const ctx = canvas.getContext("2d"); if (!ctx) return canvas;
  const island = plan.islands.find((item) => item.id === islandId); if (!island) return canvas;
  ctx.fillStyle = `hsla(${(colorIndex * 67 + 18) % 360}, 78%, 62%, .46)`; ctx.strokeStyle = "rgba(255,255,255,.88)"; ctx.lineWidth = Math.max(1, size / 2048);
  for (const tri of island.triangles) {
    const pts = tri.uv.map((point) => originalUvToPacked(island, point)) as [[number,number],[number,number],[number,number]];
    ctx.beginPath(); ctx.moveTo(pts[0][0] * size, pts[0][1] * size); ctx.lineTo(pts[1][0] * size, pts[1][1] * size); ctx.lineTo(pts[2][0] * size, pts[2][1] * size); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  const cx = (island.packed.x + island.packed.width / 2) * size, cy = (island.packed.y + island.packed.height / 2) * size;
  ctx.font = `700 ${Math.max(12, Math.round(size / 160))}px ui-monospace, monospace`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "rgba(255,255,255,.95)"; ctx.fillText(island.label, cx, cy, Math.max(30, island.packed.width * size - 8));
  return canvas;
}

async function buildLiveryTemplatePackage(plan: LiveryRepackPlan, stem: string) {
  const zip = new JSZip(); const size = plan.resolution;
  const outline = blankTransparentCanvas(size); const outlineCtx = outline.getContext("2d"); if (outlineCtx) drawOrganizedGuide(outlineCtx, plan, size, size, undefined, true);
  const colorId = drawLiveryColorId(plan, size);
  const empty = blankTransparentCanvas(size);
  zip.file("01_CONTORNO_UV.png", await canvasBlob(outline));
  zip.file("02_PECAS_COLORIDAS.png", await canvasBlob(colorId));
  zip.file("03_LIVERY_VAZIA.png", await canvasBlob(empty));
  for (const zone of ["left","right","top","front","rear","misc"]) {
    zip.file(`grupos/${zone.toUpperCase()}.png`, await canvasBlob(drawLiveryColorId(plan, size, zone)));
  }
  for (const [index, island] of plan.islands.entries()) {
    const safeName = fileSlug(island.label || island.id);
    zip.file(`pecas/${String(index + 1).padStart(2, "0")}-${safeName}.png`, await canvasBlob(drawLiveryPieceLayer(plan, island.id, size, index)));
  }
  zip.file("UV_LAYOUT.json", JSON.stringify({
    version: "8.35.0", resolution: size, paddingPxAt2048: plan.paddingPxAt2048, borderPxAt2048: plan.borderPxAt2048, globalScale: plan.globalScale,
    islands: plan.infos.map((info) => ({ id: info.id, label: info.label, zone: info.zone, ambiguous: info.ambiguous, confidence: info.confidence, meshNames: info.meshNames, originalBounds: info.originalBounds, packed: info.packed })),
  }, null, 2));
  zip.file("LEIA-ME.txt", `ATLAS TRUE LIVERY REPACK\n\nEste pacote corresponde ao novo TEXCOORD do YFT. Não use estas artes com o YFT original.\nResolução: ${size}x${size}\nPadding mínimo equivalente a ${plan.paddingPxAt2048}px em 2048.\nBorda mínima equivalente a ${plan.borderPxAt2048}px em 2048.\nTransformações permitidas: mover, rotação de 90° e escala uniforme global.\nIlhas ambíguas: ${plan.ambiguousCount}.\n`);
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

function makePreviewCanvas(replacement: Replacement, target: ParsedTexture, transform: TextureTransform = DEFAULT_TEXTURE_TRANSFORM) {
  return renderPreviewOnlyTexture(document.createElement("canvas"), replacement, transform, 1024);
}

function TextureThumb({ texture, replacement, transform }: { texture: ParsedTexture; replacement?: Replacement; transform?: TextureTransform }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return; const ctx = canvas.getContext("2d"); if (!ctx) return;
    try {
      let temp: HTMLCanvasElement;
      if (replacement) temp = renderPreviewOnlyTexture(document.createElement("canvas"), replacement, transform || DEFAULT_TEXTURE_TRANSFORM, 192);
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

function drawUvBoundary(ctx: CanvasRenderingContext2D, triangles: Array<[[number, number], [number, number], [number, number]]>, width: number, height: number, flipV = true) {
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
    ctx.moveTo(edge.a[0] * width, (flipV ? 1 - edge.a[1] : edge.a[1]) * height);
    ctx.lineTo(edge.b[0] * width, (flipV ? 1 - edge.b[1] : edge.b[1]) * height);
  }
  ctx.stroke();
}

function drawParsedUv(ctx: CanvasRenderingContext2D, meshes: ParsedMesh[], width: number, height: number, flipV = true) {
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
    ctx.moveTo(edge.a[0] * width, (flipV ? 1 - edge.a[1] : edge.a[1]) * height);
    ctx.lineTo(edge.b[0] * width, (flipV ? 1 - edge.b[1] : edge.b[1]) * height);
  }
  ctx.stroke();
  ctx.restore();
  drawUvBoundary(ctx, triangles, width, height, flipV);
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
  // Preview-only: show exactly the newly supplied texture. The original YTD is
  // still used by export/rebuild, but must never visually sit underneath the
  // replacement in the live editor.
  return renderPreviewOnlyTexture(canvas, replacement, transform, previewTextureDimension(target, replacement));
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

function TextureUvStage({ texture, replacement, overlayReplacement, meshes, mode, zoom, showOriginal, transform, onTransformChange, technical = false, uvFlipV = true, baseCanvasOverride = null }: {
  texture?: ParsedTexture; replacement?: Replacement; overlayReplacement?: Replacement | null; meshes: ParsedMesh[]; mode: StageMode; zoom: number; showOriginal: boolean; transform: TextureTransform; onTransformChange: (next: TextureTransform) => void; technical?: boolean; uvFlipV?: boolean; baseCanvasOverride?: HTMLCanvasElement | null;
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
      if (!technical) baseCtx.drawImage(baseCanvasOverride || originalTextureCanvas(texture), 0, 0, size.width, size.height);
    }
    baseStageRef.current = base;

    const overlay = document.createElement("canvas"); overlay.width = size.width; overlay.height = size.height;
    const ctx = overlay.getContext("2d"); if (!ctx) { uvOverlayRef.current = null; return; }
    drawParsedUv(ctx, uvMeshes, size.width, size.height, uvFlipV);
    uvOverlayRef.current = overlay;
  }, [texture, replacement, uvMeshes, technical, mode, uvFlipV, baseCanvasOverride]);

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
      if (mode !== "uv" && cachedBase && (!replacement || showOriginal)) ctx.drawImage(cachedBase, 0, 0, size.width, size.height);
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
          if (overlayReplacement) {
            const neon = replacementTextureCanvas(overlayReplacement);
            ctx.save();
            ctx.globalCompositeOperation = "screen";
            ctx.globalAlpha = 0.96;
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(neon, 0, 0, size.width, size.height);
            ctx.restore();
          }
        } catch {}
      }
      if (mode === "uv" && overlayReplacement) {
        const neon = replacementTextureCanvas(overlayReplacement);
        ctx.save(); ctx.globalCompositeOperation = "screen"; ctx.globalAlpha = 0.96;
        ctx.drawImage(neon, 0, 0, size.width, size.height); ctx.restore();
      }
      if (mode !== "texture") { const overlay = uvOverlayRef.current; if (overlay) ctx.drawImage(overlay, 0, 0, size.width, size.height); }
    };
    drawStageRef.current = draw;
    draw(liveTransformRef.current);
  }, [texture, replacement, overlayReplacement, mode, showOriginal, uvMeshes, uvFlipV]);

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
  const [neonLayerCreated, setNeonLayerCreated] = useState(false); const [neonReplacement, setNeonReplacement] = useState<Replacement | null>(null); const neonInputRef = useRef<HTMLInputElement>(null);
  const [repackEnabled, setRepackEnabled] = useState(false);
  const [repackZoneOverrides, setRepackZoneOverrides] = useState<Record<string, "left" | "right" | "top" | "front" | "rear" | "misc">>({});
  const [loading, setLoading] = useState(false); const [exporting, setExporting] = useState(false); const [notice, setNotice] = useState("Carregue YFT/YDD/OBJ + YTD ou um ZIP do resource."); const [validated, setValidated] = useState(false);

  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const selectedTexture = useMemo(() => textures.find((texture) => textureId(texture) === selectedTextureId) || textures[0], [textures, selectedTextureId]);
  const selectedKey = selectedTexture ? textureId(selectedTexture) : "";
  const selectedReplacement = selectedTexture ? replacements[selectedKey] : undefined;
  const selectedTransform = selectedKey ? textureTransforms[selectedKey] || DEFAULT_TEXTURE_TRANSFORM : DEFAULT_TEXTURE_TRANSFORM;
  const selectedCanvas = selectedTexture ? previewCanvases[selectedTexture.name.toLowerCase()] || null : null;
  const previewMeshes = useMemo(() => meshesForPreview(assets, entries, previewMode), [assets, entries, previewMode]);
  const allNativeMeshes = useMemo(() => assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes)), [assets]);
  const browserUvMeshes = useMemo(() => browserModelToParsedMeshes(browserModel), [browserModel]);
  const uvSourceMeshes = browserUvMeshes.length ? browserUvMeshes : allNativeMeshes;
  const nativeSelectedUvMeshes = useMemo(() => {
    const matched = matchingUvMeshes(uvSourceMeshes, selectedTexture);
    if (matched.length) return matched;
    return browserUvMeshes.length && textures.length === 1 ? browserUvMeshes : [];
  }, [uvSourceMeshes, selectedTexture, browserUvMeshes, textures.length]);
  const selectedUvBridge = useMemo(() => browserUvMeshes.length ? null : buildLiveryUvBridge(selectedTexture, allNativeMeshes), [selectedTexture, allNativeMeshes, browserUvMeshes.length]);
  const selectedUvMeshes = selectedUvBridge?.previewMeshes || nativeSelectedUvMeshes;
  const selectedIsLivery = useMemo(() => Boolean(selectedTexture && isNativeLiveryTexture(selectedTexture, allNativeMeshes)), [selectedTexture, allNativeMeshes]);
  const emissiveTargets = useMemo(() => selectedIsLivery ? findEmissiveTargets(selectedTexture, allNativeMeshes, textures, entries, selectedUvBridge) : [], [selectedIsLivery, selectedTexture, allNativeMeshes, textures, entries, selectedUvBridge]);
  const allRepackSourceMeshes = useMemo(() => selectedIsLivery && !browserUvMeshes.length ? liveryRepackSourceMeshes(selectedTexture, allNativeMeshes, selectedUvBridge) : [], [selectedIsLivery, selectedTexture, allNativeMeshes, selectedUvBridge, browserUvMeshes.length]);
  const repackMeshes = useMemo(() => selectedIsLivery ? primaryRepackMeshes(allRepackSourceMeshes.length ? allRepackSourceMeshes : selectedUvMeshes) : [], [selectedIsLivery, allRepackSourceMeshes, selectedUvMeshes]);
  const repackResolution = useMemo(() => selectedTexture ? chooseLiveryRepackResolution(selectedTexture, selectedReplacement) : 2048 as const, [selectedTexture, selectedReplacement]);
  const liveryRepackPlan = useMemo(() => repackEnabled && repackMeshes.length ? buildTrueLiveryRepackPlan(repackMeshes, { resolution: repackResolution, paddingPxAt2048: 8, borderPxAt2048: 4, zoneOverrides: repackZoneOverrides }) : null, [repackEnabled, repackMeshes, repackResolution, repackZoneOverrides]);
  const liveryRepackValidation = useMemo(() => liveryRepackPlan ? validateTrueLiveryRepackPlan(liveryRepackPlan) : null, [liveryRepackPlan]);
  const liveryRepackPatches = useMemo(() => liveryRepackPlan ? repackAllPatchMap(liveryRepackPlan, allRepackSourceMeshes.length ? allRepackSourceMeshes : repackMeshes, repackMeshes) : null, [liveryRepackPlan, allRepackSourceMeshes, repackMeshes]);
  const liveryRepackPreviewCanvas = useMemo(() => {
    if (!liveryRepackPlan || !selectedTexture) return null;
    try {
      const previewSize = Math.min(1024, liveryRepackPlan.resolution);
      const source = selectedReplacement ? composeTextureCanvas(selectedTexture, selectedReplacement, selectedTransform, previewSize) : originalTextureCanvas(selectedTexture);
      return renderOriginalIntoOrganized(source, liveryRepackPlan, previewSize);
    } catch { return null; }
  }, [liveryRepackPlan, selectedTexture, selectedReplacement, selectedTransform.x, selectedTransform.y, selectedTransform.scale]);
  const uvChannelSummary = liveryRepackPlan
    ? `UV reorganizada · ${repackResolution}px`
    : selectedUvBridge
      ? `UV#${selectedUvBridge.plan.targetChannel + 1} ← UV#${selectedUvBridge.plan.sourceChannel + 1}`
      : selectedUvMeshes[0]?.uvChannel != null ? `UV#${(selectedUvMeshes[0].uvChannel || 0) + 1}` : "UV automático";
  const selectedUvOverrides = useMemo(() => {
    const output: Record<string, Float32Array> = {};
    for (const mesh of selectedUvMeshes) output[mesh.id] = mesh.uvs;
    if (liveryRepackPatches) for (const [meshId, uvs] of Object.entries(liveryRepackPatches.overrides)) output[meshId] = uvs;
    return output;
  }, [selectedUvMeshes, liveryRepackPatches]);
  const selectedUvDisplayMeshes = useMemo(() => liveryRepackPatches ? selectedUvMeshes.map((mesh) => liveryRepackPatches.overrides[mesh.id] ? { ...mesh, uvs: liveryRepackPatches.overrides[mesh.id] } : mesh) : selectedUvMeshes, [selectedUvMeshes, liveryRepackPatches]);
  const selectedUvMeshIds = useMemo(() => new Set(selectedUvMeshes.map((mesh) => mesh.id)), [selectedUvMeshes]);
  const selectedTechnical = useMemo(() => isBlockedTechnicalTexture(selectedTexture, allNativeMeshes), [selectedTexture, allNativeMeshes]);
  const selectedWorkingSize = useMemo(() => selectedTexture ? (selectedReplacement ? exportTextureDimensions(selectedTexture, selectedReplacement, allNativeMeshes) : { width: selectedTexture.width, height: selectedTexture.height, upscaled: false }) : null, [selectedTexture, selectedReplacement, allNativeMeshes]);
  const sourceYtd = useMemo(() => selectedTexture ? sourceEntryForTexture(entries, selectedTexture) : undefined, [entries, selectedTexture]);
  const effectiveMode: Exclude<PreviewMode, "auto"> = previewMode === "auto" ? (assets.some((asset) => asset.kind === "yft") ? "vehicle" : "clothing") : previewMode;
  const previewTextureDomain = effectiveMode === "vehicle" && selectedIsLivery ? "livery" : effectiveMode;
  // GTA V/RAGE uses the DirectX texture convention for vehicle liveries: Canvas Y = V.
  // Legacy 1-V drawing looked correct in the browser but exported vertically displaced art.
  const selectedUvFlipV = !(effectiveMode === "vehicle" && selectedIsLivery);
  const changedCount = Object.keys(replacements).length;
  const canExportSelected = Boolean(selectedReplacement) && !selectedTechnical;

  useEffect(() => { setRepackEnabled(false); setRepackZoneOverrides({}); setNeonLayerCreated(false); setNeonReplacement(null); }, [selectedKey]);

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
      if (isBlockedTechnicalTexture(firstTexture, nativeMeshes)) setStageMode("uv");
      const modelCount = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").length + (nextBrowserModel ? 1 : 0);
      setNotice(`${ytdAssets.length} YTD(s), ${texturesCount(ytdAssets)} textura(s) e ${modelCount} modelo(s) carregados.${nativeLiveries.length ? ` ${nativeLiveries.length} livery(s) nativa(s) detectada(s); ${firstTexture.name} selecionada.` : ""}${nextBrowserModel ? " OBJ aceito com UV real." : ""}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao carregar os arquivos."); }
    finally { setLoading(false); }
  };

  const selectTexture = (texture: ParsedTexture) => { const id = textureId(texture); setSelectedTextureId(id); try { window.localStorage.setItem("atlas:texture-studio:selected", id); } catch {} setValidated(false); if (isBlockedTechnicalTexture(texture, allNativeMeshes)) { setStageMode("uv"); setNotice(`${texture.name} é um slot técnico ${texture.width}×${texture.height}. O ATLAS mostra apenas a UV vinculada e bloqueia arte detalhada nesse slot.`); } else if (isEditableNativeLiveryPlaceholder(texture, allNativeMeshes)) { setStageMode("texture-uv"); setNotice(`${texture.name} é o canvas de livery nativa (${texture.width}×${texture.height}) ligado ao shader. Você pode colocar a arte normalmente; o ATLAS expande somente esse slot na exportação.`); } else setNotice(`Editando ${texture.name} · ${texture.width}×${texture.height}.`); };
  const persistReplacementFiles = (nextFiles: Record<string, File>) => { const pairs = Object.entries(nextFiles); try { window.localStorage.setItem("atlas:texture-studio:replacement-ids", JSON.stringify(pairs.map(([id]) => id))); } catch {} if (pairs.length) void saveWorkspaceFiles("texture-replacer-replacements", pairs.map(([, file]) => file)).catch(() => undefined); else void clearWorkspaceFiles("texture-replacer-replacements").catch(() => undefined); };
  const createNeonLayer = () => {
    if (!selectedIsLivery) { setNotice("Selecione primeiro uma textura de livery/carroceria."); return; }
    if (!emissiveTargets.length) { setNotice("Este carro não possui EmissiveSampler/EmissionSampler ligado à livery selecionada."); return; }
    setNeonLayerCreated(true); setNeonReplacement(null); setNotice(`Camada NEON criada · ${emissiveTargets.length} slot(s) emissivo(s) detectado(s).`);
  };
  const importNeonArt = async (file: File) => {
    if (!neonLayerCreated || !emissiveTargets.length) return;
    try { const decoded = await decodeTextureReplacement(file); setNeonReplacement({ ...decoded, fileName: file.name }); setNotice(`Arte Neon carregada: ${file.name}. Ela será reprojetada pela UV da livery e gravada no sampler emissivo.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao carregar a arte Neon."); }
  };

  const loadReplacement = async (file: File) => {
    if (!selectedTexture) return;
    if (isBlockedTechnicalTexture(selectedTexture, allNativeMeshes)) { setNotice(`Bloqueado: ${selectedTexture.name} (${selectedTexture.width}×${selectedTexture.height}) é um slot técnico sem vínculo de livery. Escolha uma textura de carroceria/livery real para não corromper o YTD.`); setStageMode("uv"); return; }
    setValidated(false); setNotice("Preparando nova textura…");
    try {
      const decoded = await decodeTextureReplacement(file); const next = { ...decoded, fileName: file.name }; const key = textureId(selectedTexture);
      setReplacements((current) => ({ ...current, [key]: next })); setTextureTransforms((current) => ({ ...current, [key]: current[key] || DEFAULT_TEXTURE_TRANSFORM }));
      const nextFiles = { ...replacementFiles, [key]: file }; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); void saveUploadedFiles([file], "texture-editor").catch(() => undefined);
      setNotice(isEditableNativeLiveryPlaceholder(selectedTexture, allNativeMeshes) ? `${selectedTexture.name} recebeu ${file.name}. Livery nativa: o ATLAS pode ampliar este placeholder no YTD e ativar o UV Bridge UV#1 → UV#2 quando o modelo comprovar o mapeamento.` : `${selectedTexture.name} recebeu ${file.name}. FiveM Safe mantém ${selectedTexture.width}×${selectedTexture.height} · ${selectedTexture.formatName}.`);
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

  const exportTrueLiveryRepack = async () => {
    if (!selectedTexture || !sourceYtd || !liveryRepackPlan || !liveryRepackPatches) return;
    if (liveryRepackPlan.ambiguousCount > 0) {
      setNotice(`${liveryRepackPlan.ambiguousCount} ilha(s) ainda estão ambíguas. Classifique cada uma antes de reescrever o YFT.`); return;
    }
    if (!liveryRepackValidation?.ok) { setNotice(`Layout recusado: ${liveryRepackValidation?.errors[0] || "validação UV falhou."}`); return; }
    if (liveryRepackPatches.issues.length) { setNotice(`LOD/YFT recusado: ${liveryRepackPatches.issues[0]}`); return; }
    if (!liveryRepackPatches.byFile.size) { setNotice("Nenhum YFT/YDD nativo pôde ser associado à livery. O ATLAS não exportará somente a imagem."); return; }

    setExporting(true); setValidated(false); setNotice("True Livery Repack: reprojetando a pintura, reescrevendo TEXCOORD e validando YFT/YTD…");
    try {
      const sourceCanvas = selectedReplacement
        ? composeTextureCanvas(selectedTexture, selectedReplacement, selectedTransform, liveryRepackPlan.resolution)
        : originalTextureCanvas(selectedTexture);
      const organizedCanvas = renderOriginalIntoOrganized(sourceCanvas, liveryRepackPlan, liveryRepackPlan.resolution);
      const organizedReplacement = replacementFromCanvas(organizedCanvas, `${fileSlug(selectedTexture.name)}-organized.png`);
      const targetFormat = rgbaUsesAlpha(organizedReplacement.rgba) ? GTA_DXT5 : GTA_DXT1;
      const targetMipLevels = Math.floor(Math.log2(liveryRepackPlan.resolution)) + 1;
      const rebuiltYtd = rebuildYtd(sourceYtd.bytes, [{
        name: selectedTexture.name,
        rgba: organizedReplacement.rgba,
        width: organizedReplacement.width,
        height: organizedReplacement.height,
        targetWidth: liveryRepackPlan.resolution,
        targetHeight: liveryRepackPlan.resolution,
        targetFormat,
        targetMipLevels,
      }]);

      const ytdValidation = await parseRageFile(new File([rebuiltYtd.slice().buffer as ArrayBuffer], baseName(sourceYtd.path), { type: "application/octet-stream" }));
      const checkedTexture = ytdValidation.textures.find((item) => item.name.toLowerCase() === selectedTexture.name.toLowerCase());
      if (!checkedTexture) throw new Error(`Validação: ${selectedTexture.name} não foi reencontrada no YTD.`);
      if (checkedTexture.width !== liveryRepackPlan.resolution || checkedTexture.height !== liveryRepackPlan.resolution) throw new Error(`Validação: YTD ficou ${checkedTexture.width}×${checkedTexture.height}.`);
      if (checkedTexture.format !== targetFormat) throw new Error("Validação: formato DXT do livery não foi gravado corretamente.");
      if (checkedTexture.mipLevels < 2) throw new Error("Validação: mipmaps do livery não foram gerados.");

      const patchedDrawables = new Map<string, Uint8Array>();
      for (const [fileName, patches] of liveryRepackPatches.byFile) {
        const entry = entries.find((item) => baseName(item.path).toLowerCase() === fileName);
        if (!entry) throw new Error(`${fileName}: arquivo original não encontrado no ZIP/resource.`);
        const patched = patchDrawableUvs(entry.bytes, patches);
        const validationModel = await parseRageFile(new File([patched.slice().buffer as ArrayBuffer], baseName(entry.path), { type: "application/octet-stream" }));
        const parsedMeshes = validationModel.drawables.flatMap((drawable) => drawable.meshes);
        for (const patch of patches) {
          const mesh = parsedMeshes.find((candidate) => candidate.id === patch.meshId);
          if (!mesh) throw new Error(`${fileName}: mesh ${patch.meshId} sumiu após regravação.`);
          const channel = patch.channel ?? mesh.uvChannel ?? 0;
          const uvSet = (mesh.uvSets || []).find((set) => set.channel === channel);
          const actual = uvSet?.uvs || (mesh.uvChannel === channel ? mesh.uvs : undefined);
          if (!actual || actual.length !== patch.uvs.length) throw new Error(`${fileName}: TEXCOORD UV#${channel + 1} não pôde ser revalidado.`);
          for (let index = 0; index < actual.length; index += 1) if (Math.abs(actual[index] - patch.uvs[index]) > .0035) throw new Error(`${fileName}: UV round-trip divergente em ${patch.meshId}.`);
        }
        patchedDrawables.set(fileName, patched);
      }

      const templateBlob = await buildLiveryTemplatePackage(liveryRepackPlan, vehicleYftStem(choosePrimaryVehicleYft(entries)?.path) || "vehicle");
      const zip = new JSZip();
      const ytdKey = baseName(sourceYtd.path).toLowerCase();
      for (const entry of entries) {
        const name = entry.path.replace(/^[/\\]+/, ""); const key = baseName(entry.path).toLowerCase();
        const updated = key === ytdKey ? rebuiltYtd : patchedDrawables.get(key);
        zip.file(name, updated || entry.bytes);
        if (key === ytdKey || patchedDrawables.has(key)) zip.file(`backup-original/${name}`, entry.bytes);
      }
      zip.file("photoshop/ATLAS_LIVERY_TEMPLATE.zip", templateBlob);
      zip.file("ATLAS_TRUE_LIVERY_REPACK.txt", `ATLAS v8.35.0 · TRUE LIVERY REPACK\n\nTextura: ${selectedTexture.name}\nResolução nova: ${liveryRepackPlan.resolution}x${liveryRepackPlan.resolution}\nFormato: ${targetFormat === GTA_DXT5 ? "DXT5 / BC3 (alfa)" : "DXT1 / BC1"}\nMipmaps: ${targetMipLevels}\nIlhas: ${liveryRepackPlan.islands.length}\nEscala uniforme global: ${liveryRepackPlan.globalScale.toFixed(6)}\nPadding: ${liveryRepackPlan.paddingPxAt2048}px @ 2048\nBorda: ${liveryRepackPlan.borderPxAt2048}px @ 2048\nYFT/YDD alterados: ${[...patchedDrawables.keys()].join(", ")}\n\nMOVIMENTOS\n${liveryRepackPlan.infos.map((info) => `- ${info.label} [${info.zone}] -> x=${info.packed.x.toFixed(5)}, y=${info.packed.y.toFixed(5)}, w=${info.packed.width.toFixed(5)}, h=${info.packed.height.toFixed(5)}${info.packed.rotated ? ", rot=90deg" : ""}`).join("\n")}\n\nGarantias do exportador:\n- apenas TEXCOORD do canal de livery foi reescrito no drawable;\n- vértices XYZ, faces, índices, normais, skeleton e materiais não foram reconstruídos;\n- nome do slot de textura foi preservado;\n- demais texturas do YTD permaneceram no dicionário;\n- arquivos originais alterados estão em backup-original/.\n\nValidação executada: reimportação RSC7 pelo parser ATLAS + comparação numérica das UVs e descritor do YTD. CodeWalker/OpenIV não rodam dentro do navegador/ambiente ATLAS; faça a validação visual final no jogo antes de publicar.\n`);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      await downloadBlobWithCredits(blob, `${vehicleYftStem(choosePrimaryVehicleYft(entries)?.path) || fileSlug(selectedTexture.name)}-TRUE-LIVERY-REPACK.zip`, "textureeditor");
      setValidated(true); setNotice(`True Livery Repack validado: ${liveryRepackPlan.islands.length} ilhas, ${patchedDrawables.size} drawable(s), YTD ${liveryRepackPlan.resolution}² e template Photoshop incluído.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha no True Livery Repack."); }
    finally { setExporting(false); }
  };

  const exportYtd = async () => {
    if (liveryRepackPlan) { await exportTrueLiveryRepack(); return; }
    if (!selectedTexture || !sourceYtd) return;
    if (exportScope === "selected" && isBlockedTechnicalTexture(selectedTexture, allNativeMeshes)) { setNotice(`Exportação bloqueada: ${selectedTexture.name} (${selectedTexture.width}×${selectedTexture.height}) é um slot técnico sem vínculo de livery.`); return; }
    const sourceName = baseName(sourceYtd.path).toLowerCase();
    const sameYtd = textures.filter((texture) => baseName(texture.sourceFileName || "").toLowerCase() === sourceName || (!texture.sourceFileName && sourceYtd));
    const candidates = exportScope === "selected" ? sameYtd.filter((texture) => textureId(texture) === selectedKey) : sameYtd;
    const changes: Array<{ texture: ParsedTexture; replacement: Replacement; targetWidth: number; targetHeight: number }> = [];
    const neonCreates: Array<{ target: EmissiveTarget; replacement: Replacement; targetWidth: number; targetHeight: number; entry: ResourceEntry; textureName: string; yftPatches: Array<{ fileName: string; textureObjectOffset: number }> }> = [];

    for (const texture of candidates) {
      const key = textureId(texture);
      const replacement = replacements[key];
      if (!replacement) continue;
      const targetSize = exportTextureDimensions(texture, replacement, allNativeMeshes);
      const canvas = renderComposedTexture(document.createElement("canvas"), texture, replacement, textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM, Math.max(targetSize.width, targetSize.height));
      const composed = replacementFromCanvas(canvas, replacement.fileName);
      changes.push({ texture, replacement: composed, targetWidth: targetSize.width, targetHeight: targetSize.height });
    }

    if (neonLayerCreated && neonReplacement) {
      for (const target of emissiveTargets) {
        const neonSize = workingTextureDimensions(selectedTexture, neonReplacement, 4096);
        const sourceCanvas = buildNeonCanvas(neonReplacement, { ...target.texture, width: neonSize.width, height: neonSize.height }, target.bindings);
        const replacement = replacementFromCanvas(sourceCanvas, neonReplacement.fileName);
        const yftPatches: Array<{ fileName: string; textureObjectOffset: number }> = [];
        for (const binding of target.bindings) {
          const ref = (binding.mesh.textureReferences || []).find((candidate) => isEmissiveReference(candidate) && textureKey(candidate.name) === textureKey(target.texture.name) && candidate.textureObjectOffset != null);
          const fileName = binding.mesh.source?.fileName;
          if (ref?.textureObjectOffset != null && fileName) yftPatches.push({ fileName, textureObjectOffset: ref.textureObjectOffset });
        }
        const uniquePatches = Array.from(new Map(yftPatches.map((patch) => [`${patch.fileName.toLowerCase()}:${patch.textureObjectOffset}`, patch])).values());
        if (!uniquePatches.length) throw new Error(`Neon: a livery ${selectedTexture.name} possui uma textura emissiva, mas o vínculo nativo do sampler no YFT não pôde ser localizado.`);
        const baseName = `atlas_neon_${fileSlug(selectedTexture.name)}`;
        const existingNames = target.entry.path
          ? [
              ...textures.filter((texture) => sameResource(texture.sourceFileName, target.entry.path)).map((texture) => texture.name),
              ...neonCreates.filter((create) => create.entry.path === target.entry.path).map((create) => create.textureName),
            ]
          : neonCreates.map((create) => create.textureName);
        let textureName = baseName.slice(0, 48);
        let suffix = 2;
        while (existingNames.some((name) => textureKey(name) === textureKey(textureName))) textureName = `${baseName.slice(0, 43)}_${suffix++}`;
        neonCreates.push({ target, replacement, targetWidth: neonSize.width, targetHeight: neonSize.height, entry: target.entry, textureName, yftPatches: uniquePatches });
      }
    }
    if (!changes.length && !neonCreates.length) {
      setNotice(exportScope === "selected" ? "O slot selecionado ainda não foi alterado." : "Nenhum slot alterado neste YTD.");
      return;
    }

    // For tiny native livery placeholders ATLAS can use the exact operation used in
    // DCC workflows: copy the clean base UV#1 into the shader livery channel UV#2.
    // Only meshes proven to consume the selected texture through DiffuseSampler2
    // are eligible. This prevents generic `blank` references from polluting the UV.
    const uvBridgePatches = new Map<string, DrawableUvPatch[]>();
    const uvBridgeDescriptions: string[] = [];
    for (const { texture } of changes) {
      const result = buildLiveryUvBridgePatches(texture, allNativeMeshes);
      if (!result.bridge || !result.byFile.size) continue;
      uvBridgeDescriptions.push(`${texture.name}: UV#${result.bridge.plan.sourceChannel + 1} → UV#${result.bridge.plan.targetChannel + 1}`);
      for (const [fileName, patches] of result.byFile) {
        const current = uvBridgePatches.get(fileName) || [];
        const seen = new Set(current.map((patch) => `${patch.meshId}:${patch.channel ?? -1}`));
        for (const patch of patches) {
          const id = `${patch.meshId}:${patch.channel ?? -1}`;
          if (!seen.has(id)) { current.push(patch); seen.add(id); }
        }
        uvBridgePatches.set(fileName, current);
      }
    }

    setExporting(true); setValidated(false);
    setNotice(neonCreates.length ? `Criando ${neonCreates.length} camada(s) NEON no YTD e vinculando o sampler emissivo no YFT…` : uvBridgePatches.size
      ? `UV Bridge: reconstruindo ${changes.length} textura(s) e corrigindo o canal de livery em ${uvBridgePatches.size} arquivo(s)…`
      : `FiveM Safe: reconstruindo ${changes.length} textura(s); placeholders de livery podem ganhar resolução real…`);
    try {
      const rebuiltByEntry = new Map<string, Uint8Array>();
      const changesByEntry = new Map<string, Array<{ texture: ParsedTexture; replacement: Replacement; targetWidth: number; targetHeight: number }>>();
      const neonByEntry = new Map<string, typeof neonCreates>();
      const addChange = (entry: ResourceEntry, change: { texture: ParsedTexture; replacement: Replacement; targetWidth: number; targetHeight: number }) => { const list = changesByEntry.get(entry.path) || []; list.push(change); changesByEntry.set(entry.path, list); };
      const addNeon = (entry: ResourceEntry, create: (typeof neonCreates)[number]) => { const list = neonByEntry.get(entry.path) || []; list.push(create); neonByEntry.set(entry.path, list); };
      for (const change of changes) addChange(sourceYtd, change);
      for (const create of neonCreates) addNeon(create.entry, create);
      const ytdPaths = new Set<string>([...changesByEntry.keys(), ...neonByEntry.keys()]);
      for (const entryPath of ytdPaths) {
        const entry = entries.find((item) => item.path === entryPath);
        if (!entry) throw new Error(`YTD ${entryPath} não foi encontrado no resource.`);
        let rebuilt = entry.bytes.slice();
        const entryChanges = changesByEntry.get(entryPath) || [];
        if (entryChanges.length) rebuilt = rebuildYtd(rebuilt, entryChanges.map(({ texture, replacement, targetWidth, targetHeight }) => ({ name: texture.name, rgba: replacement.rgba, width: replacement.width, height: replacement.height, targetWidth, targetHeight })));
        for (const create of neonByEntry.get(entryPath) || []) {
          rebuilt = addYtdTexture(rebuilt, {
            name: create.textureName,
            rgba: create.replacement.rgba,
            width: create.replacement.width,
            height: create.replacement.height,
            cloneFrom: create.target.texture.name,
            targetWidth: create.targetWidth,
            targetHeight: create.targetHeight,
            targetFormat: create.target.texture.format,
            targetMipLevels: Math.max(1, Math.floor(Math.log2(Math.max(create.targetWidth, create.targetHeight))) + 1),
          });
        }
        rebuiltByEntry.set(entry.path, rebuilt);
      }
      const rebuilt = rebuiltByEntry.get(sourceYtd.path);
      if (!rebuilt) throw new Error("Falha ao reconstruir o YTD principal.");
      for (const entryPath of ytdPaths) {
        const entryChanges = changesByEntry.get(entryPath) || [];
        const rebuiltEntry = rebuiltByEntry.get(entryPath)!; const entry = entries.find((item) => item.path === entryPath)!;
        const reparsed = await parseRageFile(new File([rebuiltEntry.slice().buffer as ArrayBuffer], baseName(entry.path), { type: "application/octet-stream" }));
        for (const { texture, targetWidth, targetHeight } of entryChanges) {
          const check = reparsed.textures.find((item) => item.name.toLowerCase() === texture.name.toLowerCase());
          if (!check) throw new Error(`Validação falhou: ${texture.name} sumiu do YTD.`);
          if (check.width !== targetWidth || check.height !== targetHeight) throw new Error(`Validação falhou: ${texture.name} ficou ${check.width}×${check.height}, esperado ${targetWidth}×${targetHeight}.`);
          if (check.format !== texture.format) throw new Error(`FiveM Safe bloqueou mudança inesperada de formato em ${texture.name}.`);
        }
        for (const create of neonByEntry.get(entryPath) || []) {
          const check = reparsed.textures.find((item) => item.name.toLowerCase() === create.textureName.toLowerCase());
          if (!check) throw new Error(`Validação Neon: ${create.textureName} não foi criada no YTD.`);
          if (check.width !== create.targetWidth || check.height !== create.targetHeight) throw new Error(`Validação Neon: ${create.textureName} ficou ${check.width}×${check.height}, esperado ${create.targetWidth}×${create.targetHeight}.`);
          if (check.format !== create.target.texture.format) throw new Error(`Validação Neon: formato de ${create.textureName} não corresponde ao sampler emissivo.`);
        }
      }

      const yftNeonPatches = new Map<string, Array<{ textureObjectOffset: number; textureName: string }>>();
      for (const create of neonCreates) {
        for (const patch of create.yftPatches) {
          const list = yftNeonPatches.get(patch.fileName) || [];
          const key = `${patch.textureObjectOffset}:${create.textureName}`;
          if (!list.some((item) => `${item.textureObjectOffset}:${item.textureName}` === key)) list.push({ textureObjectOffset: patch.textureObjectOffset, textureName: create.textureName });
          yftNeonPatches.set(patch.fileName, list);
        }
      }
      const patchedNeonYfts = new Map<string, Uint8Array>();
      for (const [fileName, patches] of yftNeonPatches) {
        const entry = entries.find((item) => baseName(item.path).toLowerCase() === fileName.toLowerCase());
        if (!entry) throw new Error(`Neon: YFT ${fileName} não foi encontrado no resource.`);
        patchedNeonYfts.set(fileName.toLowerCase(), patchYftTextureNames(entry.bytes, patches));
      }

      const patchedDrawables = new Map<string, Uint8Array>();
      for (const [fileName, patches] of uvBridgePatches) {
        const entry = entries.find((item) => baseName(item.path).toLowerCase() === fileName);
        if (!entry) throw new Error(`UV Bridge: ${fileName} não foi encontrado no resource exportado.`);
        const patched = patchDrawableUvs(entry.bytes, patches);

        // Reopen the patched drawable and prove the target UV channel round-trips.
        const validationModel = await parseRageFile(new File([patched.slice().buffer as ArrayBuffer], baseName(entry.path), { type: "application/octet-stream" }));
        const parsedMeshes = validationModel.drawables.flatMap((drawable) => drawable.meshes);
        for (const patch of patches) {
          const mesh = parsedMeshes.find((candidate) => candidate.id === patch.meshId);
          if (!mesh) throw new Error(`UV Bridge: validação não reencontrou ${patch.meshId} em ${fileName}.`);
          const channel = patch.channel ?? mesh.uvChannel ?? 0;
          const uvSet = (mesh.uvSets || []).find((set) => set.channel === channel);
          const actual = uvSet?.uvs || (mesh.uvChannel === channel ? mesh.uvs : undefined);
          if (!actual || actual.length !== patch.uvs.length) throw new Error(`UV Bridge: UV#${channel + 1} não pôde ser validada em ${patch.meshId}.`);
          for (let index = 0; index < actual.length; index += 1) {
            if (Math.abs(actual[index] - patch.uvs[index]) > 0.0035) throw new Error(`UV Bridge: round-trip divergente em ${patch.meshId} / UV#${channel + 1}.`);
          }
        }
        const combined = patchedNeonYfts.get(fileName.toLowerCase()) || patchedNeonYfts.get(fileName);
        patchedDrawables.set(fileName, combined ? patchDrawableUvs(combined, patches) : patched);
      }

      if (entries.length > 1 || rebuiltByEntry.size > 1 || patchedNeonYfts.size > 0 || patchedDrawables.size > 0) {
        const zip = new JSZip();
        for (const entry of entries) {
          const name = entry.path.replace(/^[/\\]+/, "");
          const key = baseName(entry.path).toLowerCase();
          if (rebuiltByEntry.has(entry.path)) zip.file(name, rebuiltByEntry.get(entry.path)!);
          else if (patchedNeonYfts.has(key)) zip.file(name, patchedNeonYfts.get(key)!);
          else if (patchedDrawables.has(key)) zip.file(name, patchedDrawables.get(key)!);
          else zip.file(name, entry.bytes);
        }
        zip.file("ATLAS_UV_BRIDGE.txt", `ATLAS Texture Studio

YTDs reconstruídos: ${[...rebuiltByEntry.keys()].map((path) => baseName(path)).join(", ")}
${neonCreates.length ? `Camadas Neon reais criadas no YTD: ${neonCreates.map((create) => `${create.textureName} → ${create.target.texture.name}`).join(", ")} · sampler emissivo rebindado no YFT.
` : ""}${uvBridgeDescriptions.length ? `UV Bridge: ${uvBridgeDescriptions.join(" · ")}
` : ""}`);
        const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
        await downloadBlobWithCredits(blob, `${vehicleYftStem(choosePrimaryVehicleYft(entries)?.path) || baseName(sourceYtd.path).replace(/\.ytd$/i, "")}-UV-BRIDGE.zip`, "textureeditor");
      } else {
        const only = [...rebuiltByEntry.values()][0];
        if (!only) throw new Error("Nenhuma alteração foi reconstruída.");
        await downloadBlobWithCredits(new Blob([only.slice().buffer as ArrayBuffer], { type: "application/octet-stream" }), baseName(sourceYtd.path), "textureeditor");
      }
      setValidated(true);
      setNotice(neonCreates.length
        ? `Neon real criado: ${neonCreates.length} textura(s) nova(s) adicionada(s) ao YTD e ${patchedNeonYfts.size} YFT(s) rebindado(s) ao sampler emissivo.`
        : uvBridgePatches.size
          ? `UV Bridge validado: ${changes.length} textura(s) reconstruída(s) e ${[...uvBridgePatches.values()].reduce((sum, list) => sum + list.length, 0)} mesh(es) com UV de livery corrigida.`
          : `FiveM Safe validado: ${changes.length} slot(s) reconstruído(s); YFT/YDD e demais texturas preservados.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao reconstruir o YTD/UV Bridge.");
    } finally {
      setExporting(false);
    }
  };

  const downloadCurrentUvMap = () => {
    if (!selectedTexture) { setNotice("Selecione um slot para baixar o UVMap."); return; }
    const size = liveryRepackPlan?.resolution || 4096; const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    if (!selectedUvMeshes.length) { setNotice(`Nenhuma UV real vinculada ao slot ${selectedTexture.name}. O ATLAS não vai inventar um UVMap.`); return; }
    if (liveryRepackPlan) {
      ctx.clearRect(0, 0, size, size); drawOrganizedGuide(ctx, liveryRepackPlan, size, size, undefined, true);
      triggerCanvasDownload(canvas, `${fileSlug(selectedTexture.name)}-uv-organizado-${size}.png`);
      setNotice(`UV organizado ${size}×${size} baixado. Este mapa só corresponde ao YFT exportado pelo True Livery Repack.`);
      return;
    }
    ctx.fillStyle = "#090c0e"; ctx.fillRect(0, 0, size, size);
    drawParsedUv(ctx, selectedUvMeshes, size, size, selectedUvFlipV);
    triggerCanvasDownload(canvas, `${fileSlug(selectedTexture.name)}-uv-wireframe.png`);
    setNotice(selectedUvBridge ? `UV Bridge em ${size}×${size} baixada: UV#${selectedUvBridge.plan.sourceChannel + 1} será copiada para UV#${selectedUvBridge.plan.targetChannel + 1} na exportação.` : `UV real em ${size}×${size} com wireframe nítido baixada.`);
  };

  const downloadRepackTemplate = async () => {
    if (!selectedTexture || !liveryRepackPlan) return;
    try {
      const blob = await buildLiveryTemplatePackage(liveryRepackPlan, vehicleYftStem(choosePrimaryVehicleYft(entries)?.path) || "vehicle");
      const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${fileSlug(selectedTexture.name)}-PHOTOSHOP-TEMPLATE.zip`; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Template em camadas PNG exportado. Use junto com o YFT reorganizado; não aplique ao YFT original.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao gerar template."); }
  };

  const openLibraryFile = (file: File) => {
    const ext = extOf(file.name);
    if (["png", "jpg", "jpeg", "webp", "bmp", "dds"].includes(ext) && selectedTexture) { void loadReplacement(file); return; }
    const combined = [...sourceFiles, file].filter((item, index, all) => all.findIndex((candidate) => candidate.name === item.name && candidate.size === item.size) === index);
    void loadSources(combined);
  };

  const preview = browserModel ? <BrowserObjectPreview model={browserModel} textureCanvas={selectedCanvas} textureName={selectedTexture?.name} textureRevision={previewRevision}/> : previewMeshes.length ? <ModelPreview meshes={previewMeshes} textures={textures} framing={effectiveMode === "vehicle" ? "vehicle" : effectiveMode === "ped" ? "ped" : "default"} textureDomain={previewTextureDomain} uvOverrides={effectiveMode === "vehicle" ? selectedUvOverrides : undefined} liveTextureCanvas={liveryRepackPreviewCanvas || selectedCanvas} liveTextureName={selectedTexture?.name} liveTextureMeshIds={selectedUvMeshIds} liveTextureCanvases={previewCanvases} liveTextureRevision={previewRevision} liveTextureFlipY={liveryRepackPlan ? true : effectiveMode === "vehicle" && selectedIsLivery ? false : effectiveMode !== "ped"} showGrid={false} selectionTint={false} viewportQuality="high" maxFps={30} ambient={1.02} showroom/> : <div className="texture-replacer-no-model"><FileImage size={25}/><b>Sem modelo 3D</b><span>O YTD continua editável. Envie YFT, YDD ou OBJ para visualizar no asset.</span></div>;

  return <ToolShell title="TEXTURE STUDIO" badge="LIVE" onBack={onBack} status="YTD / UV / 3D">
    <input ref={sourceInputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ydd,.ytd,.ydr,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp,.meta,.xml" onChange={(event: React.ChangeEvent<HTMLInputElement>) => { const files = Array.from(event.target.files || []); if (files.length) void loadSources(files); event.currentTarget.value = ""; }}/>
    <input ref={replacementInputRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.dds,image/png,image/jpeg,image/webp,image/bmp" onChange={(event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (file) void loadReplacement(file); event.currentTarget.value = ""; }}/>
    <input ref={neonInputRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" onChange={(event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (file) void importNeonArt(file); event.currentTarget.value = ""; }}/>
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
          <div className="atlas-texture-neon-layer-slot">{selectedIsLivery && <button className={neonLayerCreated ? "active" : ""} onClick={createNeonLayer}><Sparkles size={13}/><span><strong>NEON / EMISSIVE</strong><small>{emissiveTargets.length ? `${emissiveTargets.length} slot(s) · UV da livery` : "sampler não detectado"}</small></span></button>}</div><div className="atlas-texture-slot-list">{textures.map((texture) => {
            const key = textureId(texture); const replacement = replacements[key]; const active = selectedTexture ? key === textureId(selectedTexture) : false;
            const binding = textureBindingSummary(texture, allNativeMeshes);
            return <button key={key} className={active ? "active" : ""} onClick={() => selectTexture(texture)}><TextureThumb texture={texture} replacement={replacement} transform={textureTransforms[key] || DEFAULT_TEXTURE_TRANSFORM}/><span><strong>{texture.name}</strong><small>{texture.width}×{texture.height} · {texture.formatName}{binding.linked ? ` · ${binding.channelLabel} · ${binding.linked} mesh(es)` : ""}</small>{binding.livery && <em className="livery">LIVERY</em>}{isBlockedTechnicalTexture(texture, allNativeMeshes) && <em className="technical">TÉCNICO</em>}{replacement && <em>ALTERADA</em>}</span><Eye size={14}/></button>;
          })}</div>
          <footer><button onClick={() => setShowOriginal((value) => !value)}>{showOriginal ? <Eye size={14}/> : <EyeOff size={14}/>} Comparar original</button><span>{changedCount} alteração(ões)</span></footer>
        </aside>

        <main className="atlas-texture-canvas-panel">
          <div className="atlas-texture-canvas-head atlas-texture-canvas-head-v2">
            <span><ScanLine size={14}/> {selectedTexture?.name}</span>
            <div className="atlas-uv-space-tabs atlas-uv-space-readonly"><button className="active"><ScanLine size={12}/> UV REAL · SLOT/SHADER</button></div>
            <small>{`${selectedUvMeshes.length} mesh(es) · ${uvChannelSummary}`}</small>
          </div>
          <TextureUvStage texture={selectedTexture} replacement={liveryRepackPlan ? undefined : selectedReplacement} overlayReplacement={neonLayerCreated ? neonReplacement : null} baseCanvasOverride={liveryRepackPreviewCanvas} meshes={selectedUvDisplayMeshes} technical={selectedTechnical} mode={stageMode} zoom={zoom} showOriginal={showOriginal} transform={selectedTransform} uvFlipV={liveryRepackPlan ? true : selectedUvFlipV} onTransformChange={(next) => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: next })); setValidated(false); }}/>
          <div className="atlas-texture-canvas-foot"><span>{`${uvChannelSummary} · UV nativa da camada selecionada; sem projeção artificial.`}</span><b>{notice}</b></div>
        </main>

        <aside className="atlas-texture-right">
          <section className={`atlas-texture-mini-preview ${previewExpanded ? "expanded" : ""}`}>
            <header><span>PREVIEW 3D</span><div><select value={previewMode} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setPreviewMode(event.target.value as PreviewMode)}><option value="auto">Auto</option><option value="vehicle">Carro</option><option value="clothing">Roupa</option><option value="ped">Ped</option></select><button onClick={() => setPreviewExpanded((value) => !value)}>{previewExpanded ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button></div></header><div>{preview}</div>
          </section>

          <section className="atlas-texture-selected">
            <span>SLOT SELECIONADO</span><strong>{selectedTexture?.name}</strong>
            <small>{selectedTexture ? `${selectedTexture.width}×${selectedTexture.height}${selectedWorkingSize?.upscaled ? ` → ${selectedWorkingSize.width}×${selectedWorkingSize.height}` : ""} · ${selectedTexture.formatName} · ${selectedTexture.mipLevels} mip(s)` : "—"}</small>
            {selectedIsLivery && <div className="atlas-texture-native-livery"><b>LIVERY NATIVA · {uvChannelSummary}</b><span>{selectedUvBridge ? `UV Bridge automático: o placeholder está no DiffuseSampler2. O editor mostra a UV base limpa e, ao exportar, copia UV#${selectedUvBridge.plan.sourceChannel + 1} para UV#${selectedUvBridge.plan.targetChannel + 1} somente nos meshes de livery.` : isEditableNativeLiveryPlaceholder(selectedTexture, allNativeMeshes) ? "Este blank pequeno é o canvas real de livery ligado ao shader. A arte usa a convenção RAGE/DirectX sem flip vertical artificial." : "O ATLAS está usando o canal UV ligado a esta camada pelo shader, com a orientação nativa do jogo."}</span></div>}
            {selectedTechnical && <div className="atlas-texture-tech-warning"><b>SLOT TÉCNICO</b><span>Este slot não está ligado ao sampler de livery. O ATLAS bloqueia somente estes placeholders realmente técnicos.</span></div>}
            <button disabled={selectedTechnical || Boolean(liveryRepackPlan)} onClick={() => replacementInputRef.current?.click()}><UploadCloud size={15}/>{liveryRepackPlan ? "Finalize/cancele o UV Repack" : selectedTechnical ? "Escolha outro slot" : selectedReplacement ? "Trocar esta textura" : "Colocar textura"}</button>
            <button className="secondary" onClick={downloadCurrentUvMap}><Download size={15}/>Baixar UVMap</button>
            {selectedReplacement && !liveryRepackPlan && <><div className="atlas-texture-transform"><div><span><Move size={12}/> POSIÇÃO</span><button type="button" onClick={() => { if (!selectedKey) return; setTextureTransforms((current) => ({ ...current, [selectedKey]: DEFAULT_TEXTURE_TRANSFORM })); }}>Resetar</button></div><div className="atlas-texture-transform-grid"><label>X<input type="number" step="1" value={Math.round(selectedTransform.x * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const x = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, x } })); }}/><em>%</em></label><label>Y<input type="number" step="1" value={Math.round(selectedTransform.y * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const y = Math.max(-300, Math.min(300, Number(event.target.value) || 0)) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, y } })); }}/><em>%</em></label></div><label className="atlas-texture-scale"><span>Escala <b>{Math.round(selectedTransform.scale * 100)}%</b></span><input type="range" min="10" max="300" step="1" value={Math.round(selectedTransform.scale * 100)} onChange={(event: React.ChangeEvent<HTMLInputElement>) => { if (!selectedKey) return; const scale = Number(event.target.value) / 100; setTextureTransforms((current) => ({ ...current, [selectedKey]: { ...selectedTransform, scale } })); }}/></label><small>Arraste a textura diretamente no canvas para posicionar sobre a UV real.</small></div><button className="secondary" onClick={removeReplacement}>Restaurar original</button></>}
          </section>

          <section className="atlas-texture-neon-panel">
            <div className="atlas-texture-neon-head"><span><Sparkles size={13}/> CAMADA NEON / EMISSIVE</span><b>{emissiveTargets.length ? `${emissiveTargets.length} SLOT(S)` : selectedIsLivery ? "NÃO DETECTADO" : "SELECIONE A LIVERY"}</b></div>
            <small>{selectedIsLivery ? (emissiveTargets.length ? "A camada usa a mesma UV da livery. A arte enviada será gravada no sampler emissivo, separada da pintura normal." : "Este carro não expôs um EmissiveSampler/EmissionSampler ligado à livery selecionada.") : "Selecione uma textura de livery/carroceria para criar a camada Neon."}</small>
            <div className="atlas-texture-neon-actions"><button className="tool-primary" disabled={!selectedIsLivery || !emissiveTargets.length} onClick={createNeonLayer}><Sparkles size={13}/>{neonLayerCreated ? "Camada Neon criada" : "Criar camada Neon"}</button>{neonLayerCreated && <button onClick={() => neonInputRef.current?.click()}><ImagePlus size={13}/>{neonReplacement ? "Trocar arte Neon" : "Colocar arte Neon"}</button>}</div>
            {neonReplacement && <small className="atlas-texture-neon-file">{neonReplacement.fileName} · {emissiveTargets.map((target) => target.texture.name).join(" · ")}</small>}
          </section>

          {selectedIsLivery && !browserUvMeshes.length && <section className="atlas-uv-organizer-panel atlas-uv-organizer-simple">
            <div className="atlas-uv-organizer-title"><span><ScanLine size={13}/> TRUE UV REPACK</span><b>{liveryRepackPlan ? `${liveryRepackPlan.islands.length} ILHAS` : "YFT + YTD"}</b></div>
            {!repackEnabled ? <>
              <small>Reorganiza as ilhas reais da livery para Photoshop e reescreve o mesmo layout no TEXCOORD do YFT. Não usa projeção 3D e não entrega só um PNG.</small>
              <div className="atlas-uv-organizer-actions"><button onClick={() => { setRepackZoneOverrides({}); setRepackEnabled(true); setStageMode("uv"); setNotice("Pré-análise concluída. Revise a lista de ilhas antes de exportar; classificações ambíguas precisam ser confirmadas manualmente."); }} disabled={!repackMeshes.length}><ScanLine size={13}/> Analisar e organizar UV</button></div>
            </> : liveryRepackPlan ? <>
              <small>{liveryRepackPlan.resolution}×{liveryRepackPlan.resolution} · padding ≥ 8 px @ 2048 · borda ≥ 4 px · escala uniforme {liveryRepackPlan.globalScale.toFixed(3)}×. {liveryRepackPlan.ambiguousCount ? `${liveryRepackPlan.ambiguousCount} ilha(s) exigem confirmação.` : "Todas as ilhas classificadas."}</small>
              <div className="atlas-uv-island-review">
                {liveryRepackPlan.infos.map((info) => <label key={info.id} className={info.ambiguous ? "ambiguous" : ""}><span><b>{info.label}</b><small>{info.triangleCount} tri · {info.meshNames[0] || "mesh"}</small></span><select value={repackZoneOverrides[info.id] || info.zone} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setRepackZoneOverrides((current) => ({ ...current, [info.id]: event.target.value as "left" | "right" | "top" | "front" | "rear" | "misc" }))}><option value="left">Lado esquerdo</option><option value="right">Lado direito</option><option value="top">Teto/superior</option><option value="front">Frente</option><option value="rear">Traseira</option><option value="misc">Outros</option></select>{info.ambiguous && <button type="button" onClick={() => setRepackZoneOverrides((current) => ({ ...current, [info.id]: (current[info.id] || info.zone) as "left" | "right" | "top" | "front" | "rear" | "misc" }))}>Confirmar</button>}</label>)}
              </div>
              {liveryRepackPatches?.issues.length ? <div className="atlas-uv-repack-error"><b>LOD/YFT AMBÍGUO</b><span>{liveryRepackPatches.issues[0]}</span></div> : null}
              <div className="atlas-uv-organizer-actions"><button onClick={() => void downloadRepackTemplate()}><Download size={13}/> Template Photoshop</button><button onClick={() => { setRepackEnabled(false); setRepackZoneOverrides({}); setNotice("True UV Repack cancelado; UV nativa restaurada no editor."); }}><RotateCcw size={13}/> Cancelar reorganização</button></div>
            </> : null}
          </section>}

          <section className="atlas-texture-export">
            <div><Check size={14}/><span><b>{liveryRepackPlan ? "YFT + YTD pareados" : "FiveM Safe"}</b><small>{liveryRepackPlan ? "O novo layout só é exportado quando TEXCOORD do drawable e a textura do YTD são reconstruídos juntos. Vértices XYZ, faces, normais, skeleton e materiais ficam intactos." : selectedUvBridge ? `UV Bridge ativo: somente o canal UV#${selectedUvBridge.plan.targetChannel + 1} dos meshes de livery será corrigido com UV#${selectedUvBridge.plan.sourceChannel + 1}; geometria, materiais e skeleton permanecem intactos.` : "A textura é exportada sobre a UV nativa. Sem UV Bridge, YFT/YDD permanecem byte-a-byte e o slot mantém formato/mipmaps nativos."}</small></span></div>
            {!liveryRepackPlan && <label className="atlas-texture-export-scope"><span>ALTERAR NO YTD</span><select value={exportScope} onChange={(event: React.ChangeEvent<HTMLSelectElement>) => setExportScope(event.target.value as ExportScope)}><option value="selected">Somente slot selecionado</option><option value="changed">Todos os slots alterados</option></select></label>}
            <button className="tool-primary" disabled={liveryRepackPlan ? (!sourceYtd || exporting || liveryRepackPlan.ambiguousCount > 0 || !liveryRepackValidation?.ok || Boolean(liveryRepackPatches?.issues.length) || !liveryRepackPatches?.byFile.size) : (((exportScope === "selected" ? !canExportSelected : !changedCount) && !(neonLayerCreated && neonReplacement && emissiveTargets.length)) || !sourceYtd || exporting)} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {exporting ? "Validando…" : liveryRepackPlan ? "Exportar YFT + YTD reorganizados" : exportScope === "selected" ? "Exportar FiveM Safe" : `Exportar ${changedCount} alterados`}</button>
            {validated && <small><Check size={11}/> Reimportado e validado pelo parser ATLAS.</small>}
          </section>
          <details className="atlas-texture-files"><summary>Arquivos salvos</summary><UploadedFileLibrary compact title="Biblioteca" onOpen={openLibraryFile}/></details>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}
function texturesCount(assets: ParsedAsset[]) { return assets.reduce((sum, asset) => sum + asset.textures.length, 0); }
