"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { Archive, Boxes, CarFront, Check, Download, Eye, EyeOff, FileImage, Focus, ImagePlus, Layers3, LoaderCircle, Paintbrush, Palette, Redo2, RotateCcw, Save, Search, Shield, SlidersHorizontal, Trash2, Undo2, UploadCloud } from "lucide-react";
import { baseName, classifyResourcePath, collectResourceEntries, extOf, makeFxmanifest, pathRelativeToResource, resourceManifestContext, type ResourceEntry } from "@/lib/resource/files";
import { parseUploads, readableBytes } from "@/lib/rage/client";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTexture } from "@/lib/rage/texture";
import { bakeSmartVehicleArtworkToRawUv, bakeVehiclePartArtworkToRawUv, drawSmartVehicleUvTemplate, drawVehiclePartUvTemplate, vehicleUvMessiness } from "@/lib/rage/uv";
import { inspectYftGlassCollisionChildren, patchYftGlassCollisionMaterials, rebuildYtd, stripMeshSelectionsFromRsc7, type YftGlassCollisionChildInfo } from "@/lib/rage/resource-rebuild";
import { meshTextureCandidates, preferredTextureForMeshes, textureKey, textureTargetScore } from "@/lib/rage/texture-target";
import { ModelPreview, type ModelPreviewCameraMemory, type ModelPreviewCommand, type ModelPreviewPick, type ViewportQuality } from "./model-preview";
import { TextureWorkbench, type TextureWorkbenchHandle } from "./texture-workbench";
import { findGlassPanes, hasVehicleGlassShader, linkGlassPanes, type GlassChild } from "@/lib/vehicle/glass-panes";
import { ToolShell } from "./tool-shell";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import { loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";
import {
  ARMOR_PRESETS,
  DEFAULT_RUNTIME_PROPERTIES,
  VEHICLE_FLAGS,
  applyGlassLevel,
  armorLevelFromDamage,
  buildVehicleConfigJson,
  buildVehicleRuntimeLua,
  glassLevelFromFlags,
  type ArmorLevel,
  type DamageMultipliers,
  type RuntimeVehicleProperties,
  type VehicleFlagDef,
} from "@/lib/vehicle/config";
import { analyzeVehicleMeshes, normalizeVehicleWheels } from "@/lib/vehicle/classifier";
import { choosePrimaryVehicleYft, primaryVehicleModelName } from "@/lib/vehicle/primary-resource";
import { VehicleHistoryManager } from "@/lib/vehicle/history";
import {
  TIRE_SLOT_LABELS,
  WINDOW_INDEX_BY_SLOT,
  WINDOW_SLOT_LABELS,
  windowArmorLabel,
  type ArmorGlassVisual,
  type NormalizedWheels,
  type PerTireArmor,
  type TireArmorLevel,
  type VehiclePartType,
  type VehicleProjectState,
  type VehicleTireSlot,
  type VehicleWindowSlot,
  type WindowArmorEntry,
  type WindowArmorLevel,
} from "@/lib/vehicle/editor-types";
import {
  buildWindowArmorClientLua,
  buildWindowArmorConfigLua,
  collisionDamageHealthForWindowArmor,
  collisionLayerCountForWindowArmor,
  collisionMaterialForWindowArmor,
  hitsPerCollisionLayerForWindowArmor,
  fullTyreModelFlags,
  finiteTyreModelFlags,
  metaGlassLevelForPhysicalMaterials,
  buildGlassCounterConfigLua, buildGlassCounterClientLua, buildGlassCounterServerLua,
  metaGlassLevelForWindowArmor,
  resolvePerTireArmor,
  serializeWindowArmor,
  smashWindowIndexForSlot,
  validateWindowArmor,
} from "@/lib/vehicle/window-armor";

type WorkshopTab = "visual" | "inspect" | "parts" | "optimise" | "armor" | "export";
type VehicleUvMode = "part" | "body" | "raw";
type IslandSignature = { center: [number, number, number]; size: [number, number, number]; triangleRatio: number };
type IslandMark = { key: string; meshId: string; label: number; faces: number[]; triangleCount: number; partKey: string; materialKey: string; sourceFile: string; signature: IslandSignature };
type IslandCache = { labels: Int32Array; sizes: Int32Array; facesByLabel: Map<number, number[]> };
type GlassCollisionTarget = {
  meshId: string;
  label: string;
  sourceFile: string;
  childIndex: number;
  physicsLod: number;
  mappedMeshId: string;
  groupIndex?: number;
  glassWindowIndex?: number;
  /** Explicit user-confirmed fallback for addon YFTs without native glass metadata. */
  manualOverride?: boolean;
};
type GlassCollisionAssignment = GlassCollisionTarget & {
  key: string;
  materialId: number;
};
type ArmorWindowOption = {
  id: string;
  previewMeshId?: string;
  label: string;
  slot: VehicleWindowSlot;
  gtaWindowIndex: number;
  confidence: number;
  /** Missing when the YFT has no collision for this window. It can still be armored: the level goes to the package. */
  target?: GlassCollisionTarget;
  detection: "native" | "mapped" | "manual" | "visual";
  shared?: boolean;
};
type ManualGlassBinding = {
  slot: VehicleWindowSlot;
  previewMeshId?: string;
  label: string;
  sourceFile: string;
  childIndex: number;
  physicsLod: number;
  mappedMeshId: string;
  groupIndex?: number;
  glassWindowIndex?: number;
  manualOverride: true;
};
type MeshBoundsSignature = { center: [number, number, number]; size: [number, number, number] };

const DEFAULT_DAMAGE: DamageMultipliers = { collision: 1, weapon: 1, deformation: 1, engine: 1 };
const TIRE_SLOTS: VehicleTireSlot[] = ["front_left", "front_right", "rear_left", "rear_right"];
const WINDOW_SLOTS: VehicleWindowSlot[] = ["front_left", "front_right", "rear_left", "rear_right", "middle_left", "middle_right", "windshield_front", "windshield_rear"];

function cleanPart(name: string) { return name.toLowerCase().replace(/_hi\b/g, "").replace(/[^a-z0-9]+/g, "_").replace(/_lod\d+/g, ""); }
function safeName(value: string) { return value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 56) || "ragecore_vehicle"; }
function projectStorageKey(model: string, sourceBytes: number) { return `ragecore:vehicle-project:v2:${safeName(model)}:${sourceBytes}`; }
function downloadLocalFile(content: string, fileName: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = fileName; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const PART_TYPE_LABELS: Record<VehiclePartType, string> = {
  auto: "Automático", body: "Carroceria", glass: "Vidro", wheel: "Roda", door: "Porta", hood: "Capô", boot: "Porta-malas", interior: "Interior", collision: "Collision", other: "Outro",
};
function textEntry(entries: ResourceEntry[], name: string) { const entry = entries.find((item) => baseName(item.path).toLowerCase() === name.toLowerCase()); return entry ? new TextDecoder().decode(entry.bytes) : ""; }
function modelName(entries: ResourceEntry[], assets: ParsedAsset[]) { return primaryVehicleModelName(entries, assets.find((a) => a.kind === "yft")?.fileName.replace(/\.yft$/i, "") || "ragecore_vehicle"); }
function vehicleMeshId(mesh: ParsedMesh, assetFile: string) { return `${baseName(assetFile).toLowerCase()}::${mesh.id}`; }
function makeVehicleAssetsUnique(assets: ParsedAsset[]): ParsedAsset[] {
  return assets.map((asset) => ({
    ...asset,
    drawables: asset.drawables.map((drawable) => ({
      ...drawable,
      meshes: drawable.meshes.map((mesh): ParsedMesh => ({
        ...mesh,
        id: vehicleMeshId(mesh, mesh.source?.fileName || asset.fileName),
        source: mesh.source
          ? {
              indexDataOffset: mesh.source.indexDataOffset,
              indexCount: mesh.source.indexCount,
              triangleMap: mesh.source.triangleMap,
              fileName: mesh.source.fileName || asset.fileName,
              synthetic: mesh.source.synthetic,
            }
          : undefined,
      })),
    })),
  }));
}
function readVehicleHandlingId(source: string, name: string) {
  if (!source.trim()) return name.toUpperCase();
  try {
    const xml = new DOMParser().parseFromString(source, "application/xml");
    const items = Array.from(xml.querySelectorAll("Item"));
    const item = items.find((node) => node.querySelector("modelName")?.textContent?.trim().toLowerCase() === name.toLowerCase());
    return item?.querySelector("handlingId")?.textContent?.trim() || name.toUpperCase();
  } catch { return name.toUpperCase(); }
}
function sameResource(a?: string, b?: string) { return Boolean(a && b && baseName(a).toLowerCase() === baseName(b).toLowerCase()); }
function vehicleYftStem(value?: string) { return baseName(value || "").toLowerCase().replace(/_hi\.yft$/i, "").replace(/\.yft$/i, ""); }
function sameVehicleYft(a?: string, b?: string) { const aa = vehicleYftStem(a); const bb = vehicleYftStem(b); return Boolean(aa && bb && aa === bb); }
function glassSearchText(mesh: ParsedMesh) { return `${mesh.name} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")} ${mesh.drawableName || ""}`.toLowerCase(); }
function isGlassMesh(mesh: ParsedMesh) { return /(glass|window|windscreen|windshield|wind_screen|window_[lr][fr]|window_[fr][lr]|vehglass|screen)/.test(glassSearchText(mesh)) || hasVehicleGlassShader(mesh); }
function physicsChildInfo(mesh: ParsedMesh) {
  const match = /physics(\d+)_child(\d+)_/i.exec(mesh.drawableName || "");
  if (!match) return null;
  return { physicsLod: Math.max(1, Number(match[1]) || 1), childIndex: Math.max(0, (Number(match[2]) || 1) - 1) };
}
function meshBoundsSignature(mesh: ParsedMesh): MeshBoundsSignature {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
    const x = mesh.positions[i], y = mesh.positions[i + 1], z = mesh.positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) return { center: [0, 0, 0], size: [0.001, 0.001, 0.001] };
  return {
    center: [(minX + maxX) * .5, (minY + maxY) * .5, (minZ + maxZ) * .5],
    size: [Math.max(.001, maxX - minX), Math.max(.001, maxY - minY), Math.max(.001, maxZ - minZ)],
  };
}
function glassTargetScore(clicked: ParsedMesh, candidate: ParsedMesh) {
  const a = meshBoundsSignature(clicked);
  const b = meshBoundsSignature(candidate);
  const span = Math.max(a.size[0], a.size[1], a.size[2], .05);
  const center = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1], a.center[2] - b.center[2]) / span;
  const size = a.size.reduce((sum, value, index) => sum + Math.abs(value - b.size[index]) / Math.max(value, .05), 0) / 3;
  const clickedText = glassSearchText(clicked);
  const candidateText = glassSearchText(candidate);
  let semantic = 0;
  for (const token of ["windscreen", "windshield", "window_lf", "window_rf", "window_lr", "window_rr", "window", "glass", "door_lf", "door_rf", "door_lr", "door_rr"]) {
    if (clickedText.includes(token) && candidateText.includes(token)) semantic -= 1.2;
  }
  if (cleanPart(clicked.materialName) && cleanPart(clicked.materialName) === cleanPart(candidate.materialName)) semantic -= 2.2;
  const clickedTextures = new Set([clicked.textureName, ...(clicked.textureNames || [])].map((value) => cleanPart(value || "")).filter(Boolean));
  if ([candidate.textureName, ...(candidate.textureNames || [])].some((value) => clickedTextures.has(cleanPart(value || "")))) semantic -= 1.4;
  if (isGlassMesh(candidate)) semantic -= .8;
  return center * 2 + size * .55 + semantic;
}
function glassRoleFromText(value: string) {
  const text = value.toLowerCase();
  // Side-specific roles must win over generic "front/rear glass" wording.
  // Support the naming variants commonly found in addon vehicles while keeping
  // left/right/middle/windscreen identities independent.
  if (/(window[_ -]?(lf|fl)|glass[_ -]?(lf|fl)|win[_ -]?(lf|fl)|door[_ -]?dside[_ -]?f|left.*front|front.*left|driver.*front)/.test(text)) return "lf";
  if (/(window[_ -]?(rf|fr)|glass[_ -]?(rf|fr)|win[_ -]?(rf|fr)|door[_ -]?pside[_ -]?f|right.*front|front.*right|passenger.*front)/.test(text)) return "rf";
  if (/(window[_ -]?(lr|rl)|glass[_ -]?(lr|rl)|win[_ -]?(lr|rl)|door[_ -]?dside[_ -]?r|left.*rear|rear.*left|driver.*rear)/.test(text)) return "lr";
  if (/(window[_ -]?(rr)|glass[_ -]?(rr)|win[_ -]?(rr)|door[_ -]?pside[_ -]?r|right.*rear|rear.*right|passenger.*rear)/.test(text)) return "rr";
  if (/(window[_ -]?(lm|ml)|glass[_ -]?(lm|ml)|win[_ -]?(lm|ml)|middle.*left|left.*middle|quarter.*left)/.test(text)) return "lm";
  if (/(window[_ -]?(rm|mr)|glass[_ -]?(rm|mr)|win[_ -]?(rm|mr)|middle.*right|right.*middle|quarter.*right)/.test(text)) return "rm";
  if (/(windscreen[_ -]?r|windshield[_ -]?r|rear.*(windscreen|windshield|screen)|back.*(windscreen|windshield|screen)|backlight)/.test(text)) return "rear";
  if (/(windscreen(?:[_ -]?f)?|windshield(?:[_ -]?f)?|front.*(windscreen|windshield|screen))/.test(text) && !/(left|right|_lf|_rf)/.test(text)) return "front";
  return "";
}
function windowSlotFromRole(role: string): VehicleWindowSlot | null {
  if (role === "lf") return "front_left";
  if (role === "rf") return "front_right";
  if (role === "lr") return "rear_left";
  if (role === "rr") return "rear_right";
  if (role === "lm") return "middle_left";
  if (role === "rm") return "middle_right";
  if (role === "front") return "windshield_front";
  if (role === "rear") return "windshield_rear";
  return null;
}
function windowSlotFromIndex(index: number): VehicleWindowSlot | null {
  if (index === 0) return "front_left";
  if (index === 1) return "front_right";
  if (index === 2) return "rear_left";
  if (index === 3) return "rear_right";
  if (index === 4) return "middle_left";
  if (index === 5) return "middle_right";
  if (index === 6) return "windshield_front";
  if (index === 7) return "windshield_rear";
  return null;
}
function logicalWindowIndexFromBinding(binding: YftGlassCollisionChildInfo) {
  // Use the same canonical numbering as the FiveM eWindowId. Group semantics are
  // stronger than Frag glassWindowIndex because addon files may reorder shatter tables.
  const slot = windowSlotFromRole(glassRoleFromText(binding.groupName));
  if (slot) return WINDOW_INDEX_BY_SLOT[slot];
  if (binding.bindingKind === "frag-glass-windows" && binding.glassWindowIndex >= 0 && binding.glassWindowIndex <= 7) return binding.glassWindowIndex;
  return null;
}
function collisionKeyOf(target: { sourceFile: string; physicsLod: number; childIndex: number }) { return `${vehicleYftStem(target.sourceFile)}:${target.physicsLod}:${target.childIndex}`; }
const ARMOR_RANK = (level?: WindowArmorLevel) => level === "full" ? 100 : level || 0;
function visualWindowId(slot: VehicleWindowSlot) { return `visual-window::${slot}`; }
function physicalArmorWindowId(sourceFile: string, physicsLod: number, childIndex: number) {
  return `physical-window::${vehicleYftStem(sourceFile)}:${physicsLod}:${childIndex}`;
}
function suggestedGlassCollisionId(mesh: ParsedMesh) {
  const value = glassSearchText(mesh);
  if (/(windscreen[_ -]?[fr]|windshield[_ -]?f|front.*(screen|glass)|windscreen_f)/.test(value)) return 122;
  if (/(windscreen[_ -]?r|windshield[_ -]?r|rear.*(screen|glass)|windscreen_r)/.test(value)) return 121;
  if (/(window|door.*glass|glass.*door)/.test(value)) return 120;
  return 123;
}
function glassCollisionLabel(id: number) {
  if (id === 120) return "120 · fraco / lateral";
  if (id === 121) return "121 · médio / traseiro";
  if (id === 122) return "122 · forte / para-brisa";
  if (id === 123) return "123 · blindado / não quebrável";
  return `${id} · ID personalizado`;
}
function armorGlassCollisionId(level: ArmorLevel) {
  // Finite RageCore armor always uses GTA strong vehicle glass (122) so the
  // projectile hits a real collision. Exact 16/32/64 durability is runtime-owned.
  // ID 123 is reserved for FULL, physically non-breakable glass.
  if (level === "16t" || level === "32t" || level === "64t") return 122;
  if (level === "full") return 123;
  return null;
}
function normalizeWindowArmorEntry(entry: WindowArmorEntry): WindowArmorEntry {
  const canonical = WINDOW_INDEX_BY_SLOT[entry.slot];
  // v8.27.4 deliberately exposes only the two proven glass modes.
  const level: WindowArmorLevel = entry.level === "full" ? "full" : entry.level === 32 || entry.level === 64 ? entry.level : 16;
  return {
    ...entry,
    level,
    gtaWindowIndex: canonical,
    nativeWindowIndex: canonical,
    smashWindowIndex: canonical,
  };
}
function scaledSize(texture: ParsedTexture, cap: number) { if (!cap || (texture.width <= cap && texture.height <= cap)) return { width: texture.width, height: texture.height }; const ratio = Math.min(cap / texture.width, cap / texture.height); return { width: Math.max(1, Math.round(texture.width * ratio)), height: Math.max(1, Math.round(texture.height * ratio)) }; }
function vehiclePartScore(mesh: ParsedMesh) {
  const value = `${mesh.name} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")} ${(mesh.drawableName || "")}`.toLowerCase();
  let score = Math.log2(Math.max(2, mesh.indices.length));
  if (/(body|shell|door|bonnet|hood|roof|bumper|fender|quarter|boot|trunk|chassis)/.test(value)) score += 20;
  if (/(glass|window|wheel|tire|tyre|interior|seat|light|lamp|plate|badge|logo|exhaust)/.test(value)) score -= 15;
  return score;
}
function isWheelLikeMesh(mesh: ParsedMesh) {
  const value = `${mesh.name} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")} ${(mesh.drawableName || "")}`.toLowerCase();
  return /(wheel|rim|tire|tyre|brake|disc|rotor|caliper|hub|spoke)/.test(value);
}
function isEditableVehicleTexture(texture: ParsedTexture) {
  const minSide = Math.min(texture.width, texture.height);
  return minSide >= 128 && textureTargetScore(texture, "vehicle") > -45;
}
function isWheelDetailTexture(texture: ParsedTexture) {
  const minSide = Math.min(texture.width, texture.height);
  return minSide >= 64 && textureTargetScore(texture, "vehicle") > -120;
}
function editableTextureForMesh(mesh: ParsedMesh, textures: ParsedTexture[]) {
  const candidates = meshTextureCandidates(mesh, textures, "vehicle");
  return candidates.find(isEditableVehicleTexture)
    || (isWheelLikeMesh(mesh) ? candidates.find(isWheelDetailTexture) : undefined);
}
function isSmartPaintMesh(mesh: ParsedMesh) {
  const value = `${mesh.name} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")}`.toLowerCase();
  if (/(glass|window|windscreen|wheel|tire|tyre|interior|seat|dash|steering|light|lamp|plate|license|badge|emblem|logo|exhaust|engine|brake|disc|caliper|mirror)/.test(value)) return false;
  return mesh.indices.length >= 90;
}
function textureDocKey(texture: ParsedTexture) { return `${(texture.sourceFileName || "").toLowerCase()}::${textureKey(texture.name)}`; }
function imageDataFromTexture(texture: ParsedTexture) {
  const rgba = decodeTexture(texture);
  const copy = new Uint8ClampedArray(rgba.length); copy.set(rgba);
  return new ImageData(copy, texture.width, texture.height);
}
function islandSignature(mesh: ParsedMesh, faces: number[]): IslandSignature {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const indices = mesh.indices;
  const positions = mesh.positions;
  for (const face of faces) {
    const offset = face * 3;
    if (offset + 2 >= indices.length) continue;
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = indices[offset + corner] * 3;
      const x = positions[vertex], y = positions[vertex + 1], z = positions[vertex + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
  }
  if (!Number.isFinite(minX)) return { center: [0, 0, 0], size: [0, 0, 0], triangleRatio: 0 };
  return {
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    size: [Math.max(0.0001, maxX - minX), Math.max(0.0001, maxY - minY), Math.max(0.0001, maxZ - minZ)],
    triangleRatio: faces.length / Math.max(1, Math.floor(mesh.indices.length / 3)),
  };
}
function signatureScore(a: IslandSignature, b: IslandSignature) {
  const span = Math.max(a.size[0], a.size[1], a.size[2], 0.01);
  const centerDistance = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1], a.center[2] - b.center[2]) / span;
  const sizeDistance = a.size.reduce((sum, value, index) => sum + Math.abs(value - b.size[index]) / Math.max(value, 0.01), 0) / 3;
  const ratioDistance = Math.abs(a.triangleRatio - b.triangleRatio) / Math.max(a.triangleRatio, 0.01);
  return centerDistance * 1.8 + sizeDistance * 0.8 + ratioDistance * 0.25;
}
function patchVehiclesMeta(source: string, name: string, flags: string[]) {
  if (!source.trim()) return `<?xml version="1.0" encoding="UTF-8"?><CVehicleModelInfo__InitDataList><InitDatas><Item><modelName>${name}</modelName><txdName>${name}</txdName><handlingId>${name.toUpperCase()}</handlingId><gameName>${name.toUpperCase()}</gameName><flags>${flags.join(" ")}</flags></Item></InitDatas></CVehicleModelInfo__InitDataList>`;
  try { const xml = new DOMParser().parseFromString(source, "application/xml"); const items = Array.from(xml.querySelectorAll("Item")); const exact = items.find((node) => node.querySelector("modelName")?.textContent?.trim().toLowerCase() === name.toLowerCase()); const item = exact || (items.length === 1 ? items[0] : undefined); if (!item) return source; let node = item.querySelector("flags"); if (!node) { node = xml.createElement("flags"); item.appendChild(node); } node.textContent = flags.join(" "); return new XMLSerializer().serializeToString(xml); } catch { return source; }
}
type HandlingPatchResult = {
  xml: string;
  patched: boolean;
  generated: boolean;
  source: "original" | "cloned" | "generic";
  reason?: "missing" | "invalid_xml" | "handling_not_found" | "incomplete";
};

const REQUIRED_HANDLING_TAGS = [
  "handlingName",
  "fMass",
  "fInitialDragCoeff",
  "fPercentSubmerged",
  "vecCentreOfMassOffset",
  "vecInertiaMultiplier",
  "fDriveBiasFront",
  "nInitialDriveGears",
  "fInitialDriveForce",
  "fBrakeForce",
  "fSteeringLock",
  "fTractionCurveMax",
  "fTractionCurveMin",
  "fSuspensionForce",
  "fSuspensionCompDamp",
  "fSuspensionReboundDamp",
  "fCollisionDamageMult",
  "fWeaponDamageMult",
  "fDeformationDamageMult",
  "fEngineDamageMult",
] as const;

function isCompleteHandlingItem(item: Element) {
  return REQUIRED_HANDLING_TAGS.every((tag) => Boolean(item.querySelector(tag)));
}

function setHandlingDamage(item: Element, damage: Record<"collision" | "weapon" | "deformation" | "engine", number>) {
  const values = {
    fCollisionDamageMult: damage.collision,
    fWeaponDamageMult: damage.weapon,
    fDeformationDamageMult: damage.deformation,
    fEngineDamageMult: damage.engine,
  } as const;
  for (const [tag, value] of Object.entries(values)) {
    let node = item.querySelector(tag);
    if (!node) {
      node = item.ownerDocument.createElement(tag);
      const subHandling = item.querySelector("SubHandlingData");
      if (subHandling) item.insertBefore(node, subHandling);
      else item.appendChild(node);
    }
    node.setAttribute("value", value.toFixed(3));
  }
}

function addFullTyreModelFlagsToItem(item: Element) {
  let node = item.querySelector("strModelFlags");
  if (!node) {
    node = item.ownerDocument.createElement("strModelFlags");
    const handlingFlags = item.querySelector("strHandlingFlags");
    if (handlingFlags) item.insertBefore(node, handlingFlags);
    else item.appendChild(node);
  }
  // GTA handling strModelFlags: bit 25 = NO_WHEEL_BURST and bit 30 = NO_WHEEL_BREAK.
  node.textContent = fullTyreModelFlags(node.textContent);
}

function removeFullTyreModelFlagsFromItem(item: Element) {
  const node = item.querySelector("strModelFlags");
  if (!node) return;
  node.textContent = finiteTyreModelFlags(node.textContent);
}

function patchHandlingTyreFlagsOnly(source: string, handlingId: string, mode: "full" | "finite16"): HandlingPatchResult {
  if (!source.trim()) return { xml: source, patched: false, generated: false, source: "original", reason: "missing" };
  try {
    const xml = new DOMParser().parseFromString(source, "application/xml");
    if (xml.querySelector("parsererror")) return { xml: source, patched: false, generated: false, source: "original", reason: "invalid_xml" };
    const items = Array.from(xml.querySelectorAll('Item[type="CHandlingData"], HandlingData > Item'));
    const target = items.find((node) => node.querySelector("handlingName")?.textContent?.trim().toLowerCase() === handlingId.toLowerCase())
      || (items.length === 1 ? items[0] : undefined);
    if (!target) return { xml: source, patched: false, generated: false, source: "original", reason: "handling_not_found" };
    if (mode === "full") addFullTyreModelFlagsToItem(target);
    else removeFullTyreModelFlagsFromItem(target);
    return { xml: new XMLSerializer().serializeToString(xml), patched: true, generated: false, source: "original" };
  } catch {
    return { xml: source, patched: false, generated: false, source: "original", reason: "invalid_xml" };
  }
}

function genericHandlingItemXml(handlingId: string, damage: Record<"collision" | "weapon" | "deformation" | "engine", number>, fullTyres = false) {
  const safeId = handlingId.replace(/[^a-zA-Z0-9_]/g, "").toUpperCase() || "RageCoreVEHICLE";
  return `<Item type="CHandlingData">
      <handlingName>${safeId}</handlingName>
      <fMass value="1650.000000" />
      <fInitialDragCoeff value="7.500000" />
      <fDownforceModifier value="1.000000" />
      <fPercentSubmerged value="85.000000" />
      <vecCentreOfMassOffset x="0.000000" y="0.000000" z="-0.100000" />
      <vecInertiaMultiplier x="1.000000" y="1.300000" z="1.600000" />
      <fDriveBiasFront value="0.000000" />
      <nInitialDriveGears value="6" />
      <fInitialDriveForce value="0.300000" />
      <fDriveInertia value="1.000000" />
      <fClutchChangeRateScaleUpShift value="2.000000" />
      <fClutchChangeRateScaleDownShift value="2.000000" />
      <fInitialDriveMaxFlatVel value="160.000000" />
      <fBrakeForce value="0.650000" />
      <fBrakeBiasFront value="0.600000" />
      <fHandBrakeForce value="0.800000" />
      <fSteeringLock value="34.000000" />
      <fTractionCurveMax value="2.000000" />
      <fTractionCurveMin value="1.850000" />
      <fTractionCurveLateral value="22.500000" />
      <fTractionSpringDeltaMax value="0.150000" />
      <fLowSpeedTractionLossMult value="1.000000" />
      <fCamberStiffnesss value="0.000000" />
      <fTractionBiasFront value="0.485000" />
      <fTractionLossMult value="1.000000" />
      <fSuspensionForce value="2.500000" />
      <fSuspensionCompDamp value="1.300000" />
      <fSuspensionReboundDamp value="1.800000" />
      <fSuspensionUpperLimit value="0.120000" />
      <fSuspensionLowerLimit value="-0.120000" />
      <fSuspensionRaise value="0.000000" />
      <fSuspensionBiasFront value="0.520000" />
      <fAntiRollBarForce value="0.650000" />
      <fAntiRollBarBiasFront value="0.550000" />
      <fRollCentreHeightFront value="0.280000" />
      <fRollCentreHeightRear value="0.300000" />
      <fCollisionDamageMult value="${damage.collision.toFixed(3)}" />
      <fWeaponDamageMult value="${damage.weapon.toFixed(3)}" />
      <fDeformationDamageMult value="${damage.deformation.toFixed(3)}" />
      <fEngineDamageMult value="${damage.engine.toFixed(3)}" />
      <fPetrolTankVolume value="65.000000" />
      <fOilVolume value="5.000000" />
      <fSeatOffsetDistX value="0.000000" />
      <fSeatOffsetDistY value="0.000000" />
      <fSeatOffsetDistZ value="0.000000" />
      <nMonetaryValue value="35000" />
      <strModelFlags>${fullTyres ? "42440010" : "440010"}</strModelFlags>
      <strHandlingFlags>0</strHandlingFlags>
      <strDamageFlags>0</strDamageFlags>
      <AIHandling>Average</AIHandling>
      <SubHandlingData>
        <Item type="CCarHandlingData">
          <fBackEndPopUpCarImpulseMult value="0.100000" />
          <fBackEndPopUpBuildingImpulseMult value="0.030000" />
          <fBackEndPopUpMaxDeltaSpeed value="0.600000" />
        </Item>
        <Item type="NULL" />
        <Item type="NULL" />
      </SubHandlingData>
    </Item>`;
}

function createGenericHandlingDocument(handlingId: string, damage: Record<"collision" | "weapon" | "deformation" | "engine", number>, fullTyres = false) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<CHandlingDataMgr>\n  <HandlingData>\n    ${genericHandlingItemXml(handlingId, damage, fullTyres)}\n  </HandlingData>\n</CHandlingDataMgr>`;
}

function patchHandling(source: string, handlingId: string, damage: Record<"collision" | "weapon" | "deformation" | "engine", number>, fullTyres = false): HandlingPatchResult {
  const fallback = (reason: HandlingPatchResult["reason"]): HandlingPatchResult => ({
    xml: createGenericHandlingDocument(handlingId, damage, fullTyres),
    patched: true,
    generated: true,
    source: "generic",
    reason,
  });

  if (!source.trim()) return fallback("missing");

  try {
    const xml = new DOMParser().parseFromString(source, "application/xml");
    if (xml.querySelector("parsererror")) return fallback("invalid_xml");

    const items = Array.from(xml.querySelectorAll('Item[type="CHandlingData"], HandlingData > Item'));
    const target = items.find((node) => node.querySelector("handlingName")?.textContent?.trim().toLowerCase() === handlingId.toLowerCase());

    if (target && isCompleteHandlingItem(target)) {
      setHandlingDamage(target, damage);
      if (fullTyres) addFullTyreModelFlagsToItem(target);
      return { xml: new XMLSerializer().serializeToString(xml), patched: true, generated: false, source: "original" };
    }

    // If the requested entry is absent/incomplete but this resource already contains a
    // complete handling, clone that complete structure instead of throwing away valid physics.
    const donor = items.find((node) => node !== target && isCompleteHandlingItem(node));
    if (donor) {
      const clone = donor.cloneNode(true) as Element;
      const nameNode = clone.querySelector("handlingName");
      if (nameNode) nameNode.textContent = handlingId.toUpperCase();
      setHandlingDamage(clone, damage);
      if (fullTyres) addFullTyreModelFlagsToItem(clone);
      const handlingData = xml.querySelector("HandlingData");
      if (!handlingData) return fallback(target ? "incomplete" : "handling_not_found");
      if (target?.parentNode) target.parentNode.replaceChild(clone, target);
      else handlingData.appendChild(clone);
      return {
        xml: new XMLSerializer().serializeToString(xml),
        patched: true,
        generated: true,
        source: "cloned",
        reason: target ? "incomplete" : "handling_not_found",
      };
    }

    return fallback(target ? "incomplete" : "handling_not_found");
  } catch {
    return fallback("invalid_xml");
  }
}

function readVehicleFlags(source: string, name: string) {
  if (!source.trim()) return new Set<string>();
  try {
    const xml = new DOMParser().parseFromString(source, "application/xml");
    const items = Array.from(xml.querySelectorAll("Item"));
    const item = items.find((node) => node.querySelector("modelName")?.textContent?.trim().toLowerCase() === name.toLowerCase()) || items[0];
    const raw = item?.querySelector("flags")?.textContent || "";
    return new Set(raw.split(/\s+/).map((value) => value.trim()).filter(Boolean));
  } catch { return new Set<string>(); }
}

function readHandlingDamage(source: string, handlingId: string): DamageMultipliers {
  if (!source.trim()) return { ...DEFAULT_DAMAGE };
  try {
    const xml = new DOMParser().parseFromString(source, "application/xml");
    const items = Array.from(xml.querySelectorAll("Item"));
    const item = items.find((node) => node.querySelector("handlingName")?.textContent?.trim().toLowerCase() === handlingId.toLowerCase());
    if (!item) return { ...DEFAULT_DAMAGE };
    const value = (tag: string, fallback: number) => {
      const node = item.querySelector(tag);
      const parsed = Number(node?.getAttribute("value") ?? node?.textContent ?? fallback);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    return {
      collision: value("fCollisionDamageMult", 1),
      weapon: value("fWeaponDamageMult", 1),
      deformation: value("fDeformationDamageMult", 1),
      engine: value("fEngineDamageMult", 1),
    };
  } catch { return { ...DEFAULT_DAMAGE }; }
}

function appendRuntimeToManifest(manifest: string) {
  if (/ragecore_vehicle_runtime\.lua/i.test(manifest)) return manifest;
  return `${manifest.trimEnd()}

client_script 'ragecore_vehicle_runtime.lua'
`;
}
function appendWindowArmorToManifest(manifest: string) {
  if (/armor\/client\.lua/i.test(manifest)) return manifest;
  return `${manifest.trimEnd()}

shared_script 'armor/config.lua'
client_script 'armor/client.lua'
`;
}
function appendGlassCounterToManifest(manifest: string) {
  return manifest.trimEnd() + "\n\nshared_script 'armor/glass_config.lua'\nclient_script 'armor/glass_client.lua'\nserver_script 'armor/glass_server.lua'\ndependency '/onesync'\n";
}
function sanitizeRageCoreGeneratedScriptsFromManifest(manifest: string) {
  // Always remove references to scripts generated by older RageCore exports first.
  // The current build re-adds only the scripts that are actually needed. This is
  // essential when a user imports an already-exported vehicle: an old
  // armor/server.lua must never survive and keep cancelling weapon damage.
  return manifest
    .split(/\r?\n/)
    .filter((line) => !/(?:ragecore|aegix|atlas)_vehicle_runtime\.lua/i.test(line))
    .filter((line) => !/armor\/(?:glass_)?(?:config|client|server)\.lua/i.test(line))
    .join("\n");
}
export function VehicleWorkshop({ onBack, start = "parts" }: { onBack: () => void; start?: "parts" | "armor" }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const recoveryAttemptedRef = useRef(false);
  const cameraMemoryRef = useRef<ModelPreviewCameraMemory | null>(null);
  const artworkRef = useRef<HTMLInputElement>(null);
  const replaceTextureRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<TextureWorkbenchHandle>(null);
  const textureDocsRef = useRef<Map<string, ImageData>>(new Map());
  const smartBaseDocsRef = useRef<Map<string, ImageData>>(new Map());
  const smartBasePreviewRef = useRef<Record<string, HTMLCanvasElement>>({});
  const smartArtworkRef = useRef<ImageData | null>(null);
  const islandWorkerRef = useRef<Worker | null>(null);
  const islandRequestIdRef = useRef(0);
  const islandResolversRef = useRef(new Map<number, { resolve: (value: IslandCache) => void; reject: (reason?: unknown) => void }>());
  const islandCacheRef = useRef(new Map<string, IslandCache>());
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [entries, setEntries] = useState<ResourceEntry[]>([]);
  const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const [tab, setTab] = useState<WorkshopTab>(start);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("Abra um YFT + YTD ou ZIP do veículo.");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [ghost, setGhost] = useState(false);
  const [islandMarks, setIslandMarks] = useState<Map<string, IslandMark>>(new Map());
  const [islandBusy, setIslandBusy] = useState(false);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [selectedParts, setSelectedParts] = useState<Set<string>>(new Set());
  const [manualClassifications, setManualClassifications] = useState<Map<string, VehiclePartType>>(new Map());
  const [viewportHidden, setViewportHidden] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [disabledLods, setDisabledLods] = useState<Set<number>>(new Set());
  const [textureCap, setTextureCap] = useState(0);
  const [armorEnabled, setArmorEnabled] = useState(false);
  const [armorLevel, setArmorLevel] = useState<ArmorLevel>("none");
  const [flags, setFlags] = useState<Set<string>>(new Set());
  const [damage, setDamage] = useState<DamageMultipliers>(DEFAULT_DAMAGE);
  const [runtimeProperties, setRuntimeProperties] = useState<RuntimeVehicleProperties>(DEFAULT_RUNTIME_PROPERTIES);
  const [flagQuery, setFlagQuery] = useState("");
  const [rights, setRights] = useState(false);
  const [selectedTextureName, setSelectedTextureName] = useState("");
  const [paintOn3d, setPaintOn3d] = useState(false);
  const [vehicleColor, setVehicleColor] = useState("#d6d4cf");
  const [liveCanvas, setLiveCanvas] = useState<HTMLCanvasElement | null>(null);
  const [smartLiveCanvases, setSmartLiveCanvases] = useState<Record<string, HTMLCanvasElement>>({});
  const [uvMode, setUvMode] = useState<VehicleUvMode>("part");
  const [smartGuide, setSmartGuide] = useState<HTMLCanvasElement | null>(null);
  const [isolatePart, setIsolatePart] = useState(false);
  const [liveTextureRevision, setLiveTextureRevision] = useState(0);
  const [removalMode, setRemovalMode] = useState<"smart" | "whole">("smart");
  const [previewMode, setPreviewMode] = useState<"solid" | "textured" | "wireframe" | "xray">("solid");
  const [showGrid, setShowGrid] = useState(true);
  const [showBoundingBoxes, setShowBoundingBoxes] = useState(false);
  const [showPivots, setShowPivots] = useState(false);
  const [viewportQuality, setViewportQuality] = useState<ViewportQuality>("balanced");
  const [maxFps, setMaxFps] = useState<30 | 60 | 0>(60);
  const [cameraCommand, setCameraCommand] = useState<ModelPreviewCommand>({ id: 0, action: "reset" });
  const [texturePanelOpen, setTexturePanelOpen] = useState(false);
  const [glassAssignments, setGlassAssignments] = useState<Map<string, GlassCollisionAssignment>>(new Map());
  const [glassTarget, setGlassTarget] = useState<GlassCollisionTarget | null>(null);
  const [glassCollisionId, setGlassCollisionId] = useState(123);
  const [armorSelection, setArmorSelection] = useState<Set<string>>(new Set());
  const [manualGlassBindings, setManualGlassBindings] = useState<Map<VehicleWindowSlot, ManualGlassBinding>>(new Map());
  const [manualGlassMode, setManualGlassMode] = useState(false);
  const [manualGlassSlot, setManualGlassSlot] = useState<VehicleWindowSlot>("front_left");
  const [manualGlassChildKey, setManualGlassChildKey] = useState("");
  const [tireSelection, setTireSelection] = useState<Set<VehicleTireSlot>>(new Set());
  const [windowArmor, setWindowArmor] = useState<Map<string, WindowArmorEntry>>(new Map());
  const [armorVisual, setArmorVisual] = useState<ArmorGlassVisual>("original");
  const [isolateArmorSelection, setIsolateArmorSelection] = useState(false);
  const historyRef = useRef(new VehicleHistoryManager<VehicleProjectState>(60));
  const [historyRevision, setHistoryRevision] = useState(0);

  useEffect(() => { const canvas = document.createElement("canvas"); canvas.width = 512; canvas.height = 512; setLiveCanvas(canvas); }, []);

  useEffect(() => {
    const worker = new Worker(new URL("../workers/mesh-islands.worker.ts", import.meta.url), { type: "module", name: "ragecore-vehicle-islands" });
    islandWorkerRef.current = worker;
    worker.onmessage = (event: MessageEvent<{ id: number; labels?: Int32Array; sizes?: Int32Array; error?: string }>) => {
      const pending = islandResolversRef.current.get(event.data.id);
      if (!pending) return;
      islandResolversRef.current.delete(event.data.id);
      if (event.data.error || !event.data.labels || !event.data.sizes) pending.reject(new Error(event.data.error || "Falha ao analisar a malha."));
      else pending.resolve({ labels: event.data.labels, sizes: event.data.sizes, facesByLabel: new Map() });
    };
    return () => {
      worker.terminate();
      islandWorkerRef.current = null;
      islandResolversRef.current.forEach(({ reject }) => reject(new Error("Worker encerrado.")));
      islandResolversRef.current.clear();
    };
  }, []);

  const allMeshes = useMemo(() => assets.flatMap((a) => a.drawables.flatMap((d) => d.meshes)), [assets]);
  const primaryYft = useMemo(() => choosePrimaryVehicleYft(entries), [entries]);
  const physicalGlassCatalog = useMemo(() => {
    const byStem = new Map<string, { sourceFile: string; all: YftGlassCollisionChildInfo[]; valid: Map<string, YftGlassCollisionChildInfo> }>();
    for (const entry of entries) {
      if (extOf(entry.path) !== "yft" || /_hi\.yft$/i.test(entry.path)) continue;
      const stem = vehicleYftStem(entry.path);
      try {
        const all = inspectYftGlassCollisionChildren(entry.bytes);
        const valid = new Map(all.filter((item) => item.validGlassBinding).map((item) => [`${item.physicsLod}:${item.childIndex}`, item] as const));
        byStem.set(stem, { sourceFile: baseName(entry.path), all, valid });
      } catch {
        byStem.set(stem, { sourceFile: baseName(entry.path), all: [], valid: new Map() });
      }
    }
    return byStem;
  }, [entries]);
  const physicalGlassChildren = useMemo(() => new Map([...physicalGlassCatalog].map(([stem, catalog]) => [stem, catalog.valid] as const)), [physicalGlassCatalog]);
  const previewYftFile = useMemo(() => {
    const primaryStem = vehicleYftStem(primaryYft?.path);
    const allYfts = assets.filter((asset) => asset.kind === "yft");
    // Once the base resource is known, only its normal/_hi pair may become the
    // preview root. Tuning YFTs are still parsed for parts, but can no longer
    // replace the whole car just because a spoiler/hood has a dense mesh.
    const primaryPair = primaryStem ? allYfts.filter((asset) => vehicleYftStem(asset.fileName) === primaryStem) : [];
    const pool = primaryPair.length ? primaryPair : allYfts;
    const candidates = pool.map((asset) => {
      const lod0 = asset.drawables.flatMap((drawable) => drawable.meshes).filter((mesh) => mesh.lod === 0 && !physicsChildInfo(mesh));
      const triangles = lod0.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
      const wheelHints = lod0.filter(isWheelLikeMesh).length;
      const hiBonus = /_hi\.yft$/i.test(asset.fileName) ? Math.max(50_000, triangles * 0.08) : 0;
      return { fileName: baseName(asset.fileName), score: triangles + lod0.length * 1500 + wheelHints * 20_000 + hiBonus };
    }).sort((a, b) => b.score - a.score);
    return candidates[0]?.fileName || (primaryYft ? baseName(primaryYft.path) : "");
  }, [assets, primaryYft]);
  const meshes = useMemo(() => {
    // Physics children are normally collision-only and must stay hidden. Wheels
    // are the exception: GTA addon vehicles often store the visible wheel meshes
    // as fragment children (wheel_lf/wheel_lr) and mirror them to the right side.
    // The RAGE parser now transforms those children into vehicle/world space, so
    // they are safe to render alongside the root drawable.
    const renderable = allMeshes.filter((mesh) => {
      const physics = physicsChildInfo(mesh);
      return !physics || isWheelLikeMesh(mesh);
    });
    const allSorted = [...renderable].sort((a, b) => a.lod - b.lod || vehiclePartScore(b) - vehiclePartScore(a));
    const lod0 = allSorted.filter((mesh) => mesh.lod === 0);
    const preferred = previewYftFile
      ? lod0.filter((mesh) => sameResource(mesh.source?.fileName, previewYftFile))
      : [];
    const primary = primaryYft
      ? lod0.filter((mesh) => sameResource(mesh.source?.fileName, baseName(primaryYft.path)))
      : [];

    const baseMeshes = preferred.length ? preferred : (primary.length ? primary : (lod0.length ? lod0 : allSorted));
    const merged = [...baseMeshes];
    const seen = new Set(merged.map((mesh) => mesh.id));

    const preferredSourceWheels = previewYftFile
      ? allSorted.filter((mesh) => sameResource(mesh.source?.fileName, previewYftFile) && isWheelLikeMesh(mesh))
      : [];
    const wheelPool = preferredSourceWheels.length
      ? preferredSourceWheels
      : allSorted.filter(isWheelLikeMesh);
    const wheelAnalysis = analyzeVehicleMeshes(wheelPool);
    const detectedWheelIds = new Set(wheelAnalysis.wheels.map((wheel) => wheel.meshId));

    for (const mesh of wheelPool) {
      if ((!isWheelLikeMesh(mesh) && !detectedWheelIds.has(mesh.id)) || seen.has(mesh.id)) continue;
      merged.push(mesh);
      seen.add(mesh.id);
    }
    const normalized = normalizeVehicleWheels(wheelPool, wheelAnalysis.wheels, wheelAnalysis.bounds);
    for (const slot of ["frontLeft", "frontRight", "rearLeft", "rearRight"] as const) {
      const w = normalized[slot];
      if (w && !seen.has(w.id)) {
        if ((w as ParsedMesh & { previewOnly?: boolean }).previewOnly) {
          merged.push(w as ParsedMesh);
          seen.add(w.id);
        }
      }
    }
    return merged;
  }, [allMeshes, previewYftFile, primaryYft]);
  const textures = useMemo<ParsedTexture[]>(() => assets.flatMap((a) => a.textures), [assets]);
  const editableTextures = useMemo(() => textures.filter(isEditableVehicleTexture), [textures]);
  const smartMeshes = useMemo(() => {
    const body = meshes.filter(isSmartPaintMesh);
    return body.length ? body : meshes.filter((mesh) => mesh.indices.length >= 90);
  }, [meshes]);
  const selectedPartMesh = useMemo(() => meshes.find((mesh) => mesh.id === selectedPart) || null, [meshes, selectedPart]);
  const selectedPartTexture = useMemo(() => selectedPartMesh ? editableTextureForMesh(selectedPartMesh, textures) : undefined, [selectedPartMesh, textures]);
  const selectedTexture = useMemo(() =>
    editableTextures.find((texture) => textureKey(texture.name) === textureKey(selectedTextureName))
      || selectedPartTexture
      || preferredTextureForMeshes(smartMeshes, editableTextures, "vehicle")
      || editableTextures[0]
      || textures.find((texture) => textureKey(texture.name) === textureKey(selectedTextureName))
      || textures[0],
  [editableTextures, selectedTextureName, selectedPartTexture, smartMeshes, textures]);
  const sheetMeshes = useMemo(() => {
    const key = textureKey(selectedTexture?.name);
    if (!key) return [];
    return meshes.filter((mesh) => {
      const target = editableTextureForMesh(mesh, textures);
      return target && textureKey(target.name) === key;
    });
  }, [meshes, selectedTexture, textures]);
  const paintMeshes = useMemo(() => {
    if (selectedPartMesh) {
      const candidate = editableTextureForMesh(selectedPartMesh, textures);
      if (candidate && textureKey(candidate.name) === textureKey(selectedTexture?.name)) return [selectedPartMesh];
    }
    return sheetMeshes;
  }, [selectedPartMesh, selectedTexture, textures, sheetMeshes]);
  const organizedMeshes = useMemo(() => {
    if (uvMode === "part") return selectedPartMesh ? [selectedPartMesh] : [];
    if (uvMode === "body") return smartMeshes;
    return [];
  }, [uvMode, selectedPartMesh, smartMeshes]);
  const organizedTextureGroups = useMemo(() => {
    const groups = new Map<string, { texture: ParsedTexture; meshes: ParsedMesh[] }>();
    for (const mesh of organizedMeshes) {
      const target = editableTextureForMesh(mesh, textures);
      if (!target) continue;
      const key = textureKey(target.name);
      const current = groups.get(key);
      if (current) current.meshes.push(mesh);
      else groups.set(key, { texture: target, meshes: [mesh] });
    }
    return [...groups.values()];
  }, [organizedMeshes, textures]);
  const uvMessiness = useMemo(() => vehicleUvMessiness(organizedMeshes.length ? organizedMeshes : smartMeshes), [organizedMeshes, smartMeshes]);
  const lods = useMemo(() => [...new Set<number>(allMeshes.map((mesh) => mesh.lod))].sort((a: number, b: number) => a - b), [allMeshes]);
  const name = useMemo(() => modelName(entries, assets), [entries, assets]);
  const sourceBytes = useMemo(() => sourceFiles.reduce((sum, file) => sum + file.size, 0), [sourceFiles]);
  const vehicleAnalysis = useMemo(() => analyzeVehicleMeshes(meshes, manualClassifications), [meshes, manualClassifications]);
  const selectedPartAnalysis = selectedPart ? vehicleAnalysis.partById.get(selectedPart) : undefined;
  const armoredMeshIds = useMemo(() => new Set([...windowArmor.values()].map((entry) => entry.previewMeshId || entry.meshId).filter((id) => meshes.some((mesh) => mesh.id === id))), [meshes, windowArmor]);
  const armoredVisuals = useMemo(() => Object.fromEntries([...windowArmor.values()].map((entry) => [entry.previewMeshId || entry.meshId, entry.visual]).filter(([id]) => meshes.some((mesh) => mesh.id === id))), [meshes, windowArmor]);
  const windowArmorEntries = useMemo(() => [...windowArmor.values()].sort((a, b) => a.gtaWindowIndex - b.gtaWindowIndex), [windowArmor]);
  const perTireArmor = useMemo(() => resolvePerTireArmor(
    runtimeProperties.tireArmorLevel ?? (runtimeProperties.reinforcedTires ? "full" : "none"),
    runtimeProperties.perTireArmor,
  ), [runtimeProperties]);
  const windowArmorValidation = useMemo(() => validateWindowArmor(windowArmorEntries), [windowArmorEntries]);
  const filteredParts = useMemo(() => meshes.filter((m) => `${m.name} ${m.materialName}`.toLowerCase().includes(query.toLowerCase())).slice(0, 140), [meshes, query]);
  const hiddenKeys = useMemo(() => new Set(meshes.filter((m) => hidden.has(m.id)).map((m) => cleanPart(m.name))), [meshes, hidden]);
  const selectedFacesForPreview = useMemo(() => {
    const grouped: Record<string, number[]> = {};
    islandMarks.forEach((mark) => { (grouped[mark.meshId] ||= []).push(...mark.faces); });
    return grouped;
  }, [islandMarks]);
  const knownFlagIds = useMemo(() => new Set(VEHICLE_FLAGS.map((flag) => flag.id)), []);
  const unknownFlagCount = useMemo(() => [...flags].filter((flag) => !knownFlagIds.has(flag)).length, [flags, knownFlagIds]);
  const filteredFlags = useMemo(() => {
    const q = flagQuery.trim().toLowerCase();
    return VEHICLE_FLAGS.filter((flag) => !q || `${flag.id} ${flag.label} ${flag.category} ${flag.description}`.toLowerCase().includes(q));
  }, [flagQuery]);
  const texturesToShrink = useMemo(() => textureCap ? textures.filter((t) => t.width > textureCap || t.height > textureCap) : [], [textures, textureCap]);

  const projectSnapshot = useCallback((): VehicleProjectState => ({
    version: 1,
    model: name,
    sourceBytes,
    manualClassifications: Object.fromEntries(manualClassifications),
    windowArmor: windowArmorEntries.map(normalizeWindowArmorEntry),
    glassAssignments: [...glassAssignments.values()],
    manualGlassBindings: [...manualGlassBindings.values()],
    bodyArmor: {
      enabled: armorEnabled, level: armorLevel, flags: [...flags], damage,
      runtime: {
        reinforcedTires: runtimeProperties.reinforcedTires,
        reinforcedFuelTank: runtimeProperties.reinforcedFuelTank,
        tireArmorLevel: runtimeProperties.tireArmorLevel,
        perTireArmor,
      },
    },
    viewportHidden: [...viewportHidden],
    removals: { hidden: [...hidden], islands: [...islandMarks.values()] },
    optimisation: { disabledLods: [...disabledLods], textureCap },
    updatedAt: new Date().toISOString(),
  }), [armorEnabled, armorLevel, damage, disabledLods, flags, glassAssignments, hidden, islandMarks, manualClassifications, manualGlassBindings, name, perTireArmor, runtimeProperties, sourceBytes, textureCap, viewportHidden, windowArmorEntries]);

  const applyProjectSnapshot = useCallback((snapshot: VehicleProjectState) => {
    if (snapshot.model.toLowerCase() !== name.toLowerCase()) throw new Error(`Este projeto pertence ao veículo ${snapshot.model}.`);
    const validIds = new Set(meshes.map((mesh) => mesh.id));
    setManualClassifications(new Map(Object.entries(snapshot.manualClassifications).filter(([id]) => validIds.has(id))));
    setWindowArmor(new Map(snapshot.windowArmor.filter((entry) => validIds.has(entry.meshId) || /^(?:physical|visual)-window::/.test(entry.meshId) || (entry.sourceFile && entry.physicsLod !== undefined && entry.childIndex !== undefined)).map((entry) => { const normalized = normalizeWindowArmorEntry(entry); return [normalized.meshId, normalized] as const; })));
    setManualGlassBindings(new Map((snapshot.manualGlassBindings || []).map((entry) => [entry.slot, { ...entry, manualOverride: true as const }] as const)));
    setGlassAssignments(new Map((snapshot.glassAssignments || []).filter((entry) => validIds.has(entry.meshId) || /^(?:physical|visual)-window::/.test(entry.meshId)).map((entry) => {
      const key = `${vehicleYftStem(entry.sourceFile)}:${entry.physicsLod}:${entry.childIndex}`;
      return [key, { ...entry, key }] as const;
    })));
    if (snapshot.bodyArmor) {
      setArmorEnabled(snapshot.bodyArmor.enabled); setArmorLevel(snapshot.bodyArmor.level); setFlags(new Set(snapshot.bodyArmor.flags));
      setDamage(snapshot.bodyArmor.damage);
      const savedRuntime = snapshot.bodyArmor.runtime;
      const fallbackTireArmor: PerTireArmor = savedRuntime.perTireArmor ?? (
        (savedRuntime.tireArmorLevel === "full" || savedRuntime.reinforcedTires
          ? { front_left: "full", front_right: "full", rear_left: "full", rear_right: "full" }
          : savedRuntime.tireArmorLevel && typeof savedRuntime.tireArmorLevel !== "string"
            ? { front_left: savedRuntime.tireArmorLevel, front_right: savedRuntime.tireArmorLevel, rear_left: savedRuntime.tireArmorLevel, rear_right: savedRuntime.tireArmorLevel }
            : { front_left: "none", front_right: "none", rear_left: "none", rear_right: "none" }
      ));
      setRuntimeProperties({
        ...DEFAULT_RUNTIME_PROPERTIES,
        ...savedRuntime,
        perTireArmor: fallbackTireArmor,
        tireArmorLevel: savedRuntime.tireArmorLevel ?? (savedRuntime.reinforcedTires ? "full" : "none"),
      });
    }
    setViewportHidden(new Set(snapshot.viewportHidden.filter((id) => validIds.has(id))));
    setHidden(new Set((snapshot.removals?.hidden || []).filter((id) => validIds.has(id))));
    setIslandMarks(new Map((snapshot.removals?.islands || []).filter((mark) => validIds.has(mark.meshId)).map((mark) => [mark.key, mark] as const)));
    setDisabledLods(new Set((snapshot.optimisation?.disabledLods || []).filter((lod) => Number.isInteger(lod) && lod >= 0 && lod <= 8)));
    setTextureCap(snapshot.optimisation?.textureCap || 0);
  }, [meshes, name]);

  const touchHistory = useCallback(() => setHistoryRevision((value) => value + 1), []);
  const recordHistory = useCallback(() => {
    historyRef.current.push(projectSnapshot());
    touchHistory();
  }, [projectSnapshot, touchHistory]);

  const undoProject = useCallback(() => {
    const snapshot = historyRef.current.undo(projectSnapshot());
    if (!snapshot) { setNotice("Nada para desfazer."); return; }
    applyProjectSnapshot(snapshot);
    touchHistory();
    setNotice("Última alteração desfeita.");
  }, [applyProjectSnapshot, projectSnapshot, touchHistory]);

  const redoProject = useCallback(() => {
    const snapshot = historyRef.current.redo(projectSnapshot());
    if (!snapshot) { setNotice("Nada para refazer."); return; }
    applyProjectSnapshot(snapshot);
    touchHistory();
    setNotice("Alteração refeita.");
  }, [applyProjectSnapshot, projectSnapshot, touchHistory]);

  useEffect(() => {
    if (!meshes.length || !sourceBytes) return;
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(projectStorageKey(name, sourceBytes), JSON.stringify(projectSnapshot())); }
      catch { /* Autosave indisponível (modo privado/quota); export manual continua funcionando. */ }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [meshes.length, name, projectSnapshot, sourceBytes]);

  const snapshotSmartBase = useCallback(() => {
    const bases = new Map<string, ImageData>();
    const basePreviews: Record<string, HTMLCanvasElement> = {};
    const livePreviews: Record<string, HTMLCanvasElement> = {};
    for (const group of organizedTextureGroups) {
      const texture = group.texture;
      const base = textureDocsRef.current.get(textureDocKey(texture)) || imageDataFromTexture(texture);
      bases.set(textureDocKey(texture), base);
      const maxPreview = organizedTextureGroups.length > 4 ? 384 : 512;
      const scale = Math.min(1, maxPreview / Math.max(base.width, base.height));
      const source = document.createElement("canvas"); source.width = base.width; source.height = base.height;
      source.getContext("2d")?.putImageData(base, 0, 0);
      const makePreview = () => {
        const preview = document.createElement("canvas");
        preview.width = Math.max(1, Math.round(base.width * scale)); preview.height = Math.max(1, Math.round(base.height * scale));
        preview.getContext("2d")?.drawImage(source, 0, 0, preview.width, preview.height);
        return preview;
      };
      const key = textureKey(texture.name);
      basePreviews[key] = makePreview(); livePreviews[key] = makePreview();
    }
    smartBaseDocsRef.current = bases; smartBasePreviewRef.current = basePreviews; smartArtworkRef.current = null;
    setSmartLiveCanvases(livePreviews);
  }, [organizedTextureGroups]);

  useEffect(() => {
    if (uvMode === "raw" || !organizedMeshes.length) {
      setSmartGuide(null);
      setSmartLiveCanvases({});
      smartBaseDocsRef.current.clear();
      return;
    }
    const canvas = document.createElement("canvas");
    if (uvMode === "part") {
      drawVehiclePartUvTemplate(canvas, organizedMeshes, { size: 1024, background: "dark", lineColor: "#e4e2dc", maxTriangles: 180_000, fill: true });
    } else {
      drawSmartVehicleUvTemplate(canvas, organizedMeshes, { size: 1024, background: "dark", lineColor: "#e4e2dc", maxTriangles: 210_000, fill: true });
    }
    setSmartGuide(canvas);
    snapshotSmartBase();
  }, [uvMode, organizedMeshes, snapshotSmartBase]);

  const handleSmartComposite = useCallback((organizedCanvas: HTMLCanvasElement) => {
    if (!organizedTextureGroups.length || uvMode === "raw") return;
    const artworkCtx = organizedCanvas.getContext("2d", { willReadFrequently: true });
    if (artworkCtx) smartArtworkRef.current = artworkCtx.getImageData(0, 0, organizedCanvas.width, organizedCanvas.height);
    for (const group of organizedTextureGroups) {
      const key = textureKey(group.texture.name);
      const preview = smartLiveCanvases[key];
      const basePreview = smartBasePreviewRef.current[key];
      const previewCtx = preview?.getContext("2d");
      if (!preview || !previewCtx || !basePreview) continue;
      previewCtx.clearRect(0, 0, preview.width, preview.height);
      previewCtx.drawImage(basePreview, 0, 0, preview.width, preview.height);
      const overlay = document.createElement("canvas");
      if (uvMode === "part") {
        bakeVehiclePartArtworkToRawUv(overlay, organizedMeshes, organizedCanvas, {
          width: preview.width,
          height: preview.height,
          artworkWidth: organizedCanvas.width,
          artworkHeight: organizedCanvas.height,
          wrap: true,
          maxTriangles: 150_000,
        });
      } else {
        bakeSmartVehicleArtworkToRawUv(overlay, organizedMeshes, organizedCanvas, {
          width: preview.width,
          height: preview.height,
          artworkWidth: organizedCanvas.width,
          artworkHeight: organizedCanvas.height,
          includeMeshIds: new Set(group.meshes.map((mesh) => mesh.id)),
          maxTriangles: uvMode === "body" ? 90_000 : 150_000,
        });
      }
      previewCtx.drawImage(overlay, 0, 0);
    }
    setLiveTextureRevision((value) => value + 1);
  }, [organizedTextureGroups, organizedMeshes, smartLiveCanvases, uvMode]);

  const commitSmartArtwork = useCallback(() => {
    if (uvMode === "raw" || !workbenchRef.current?.isDirty()) return;
    const artworkData = workbenchRef.current.exportImageData(1024, 1024);
    if (!artworkData || !organizedTextureGroups.length) return;
    const artwork = document.createElement("canvas"); artwork.width = artworkData.width; artwork.height = artworkData.height;
    artwork.getContext("2d")?.putImageData(artworkData, 0, 0);
    for (const group of organizedTextureGroups) {
      const texture = group.texture;
      const width = texture.width, height = texture.height;
      const raw = document.createElement("canvas"); raw.width = width; raw.height = height;
      const ctx = raw.getContext("2d", { willReadFrequently: true }); if (!ctx) continue;
      const base = smartBaseDocsRef.current.get(textureDocKey(texture)) || textureDocsRef.current.get(textureDocKey(texture)) || imageDataFromTexture(texture);
      const baseCanvas = document.createElement("canvas"); baseCanvas.width = base.width; baseCanvas.height = base.height;
      baseCanvas.getContext("2d")?.putImageData(base, 0, 0); ctx.drawImage(baseCanvas, 0, 0, width, height);
      const overlay = document.createElement("canvas");
      if (uvMode === "part") {
        bakeVehiclePartArtworkToRawUv(overlay, organizedMeshes, artwork, {
          width,
          height,
          artworkWidth: artwork.width,
          artworkHeight: artwork.height,
          wrap: true,
          maxTriangles: 900_000,
        });
      } else {
        bakeSmartVehicleArtworkToRawUv(overlay, organizedMeshes, artwork, {
          width,
          height,
          artworkWidth: artwork.width,
          artworkHeight: artwork.height,
          includeMeshIds: new Set(group.meshes.map((mesh) => mesh.id)),
          maxTriangles: 900_000,
        });
      }
      ctx.drawImage(overlay, 0, 0);
      textureDocsRef.current.set(textureDocKey(texture), ctx.getImageData(0, 0, width, height));
    }
    smartArtworkRef.current = null;
  }, [organizedTextureGroups, organizedMeshes, uvMode]);

  const handleRawComposite = useCallback(() => { setLiveTextureRevision((value) => value + 1); }, []);

  const saveTextureDocument = useCallback(() => {
    if (uvMode !== "raw" || !selectedTexture || !workbenchRef.current?.isDirty()) return;
    textureDocsRef.current.set(textureDocKey(selectedTexture), workbenchRef.current.exportImageData(selectedTexture.width, selectedTexture.height));
  }, [selectedTexture, uvMode]);

  const changeTexture = (next: string) => { saveTextureDocument(); setSelectedTextureName(next); };
  const changeUvMode = (next: VehicleUvMode) => {
    if (next === uvMode) return;
    if (uvMode === "raw") saveTextureDocument(); else commitSmartArtwork();
    setPaintOn3d(false);
    setUvMode(next);
  };

  const load = useCallback(async (incoming: File[]) => {
    setLoading(true); setNotice("Lendo veículo, materiais e texture dictionaries…");
    try {
      if (incoming.reduce((s, f) => s + f.size, 0) > 350 * 1024 * 1024) throw new Error("O pacote passa de 350 MB.");
      const [parsed, resEntries] = await Promise.all([parseUploads(incoming), collectResourceEntries(incoming)]);
      const normalizedAssets = makeVehicleAssetsUnique(parsed.assets);
      const all = normalizedAssets.flatMap((a) => a.drawables.flatMap((d) => d.meshes));
      const parsedTextures = normalizedAssets.flatMap((a) => a.textures);
      if (!all.length) throw new Error("Nenhuma malha de veículo foi encontrada. Envie YFT desbloqueado ou ZIP do addon.");
      textureDocsRef.current.clear(); smartBaseDocsRef.current.clear(); smartBasePreviewRef.current = {}; smartArtworkRef.current = null; setSmartLiveCanvases({});
      const baseYftEntry = choosePrimaryVehicleYft(resEntries);
      const allLod0 = all.filter((m) => m.lod === 0);
      const primaryLod0 = baseYftEntry ? allLod0.filter((mesh) => sameResource(mesh.source?.fileName, baseName(baseYftEntry.path))) : [];
      const lod0 = primaryLod0.length ? primaryLod0 : allLod0;
      const localEditable = parsedTextures.filter(isEditableVehicleTexture);
      const localSmart = lod0.filter(isSmartPaintMesh);
      const defaultPart = [...lod0].sort((a, b) => vehiclePartScore(b) - vehiclePartScore(a))[0] || null;
      const defaultTexture = (defaultPart ? editableTextureForMesh(defaultPart, localEditable) : undefined) || preferredTextureForMeshes(localSmart.length ? localSmart : lod0, localEditable, "vehicle") || localEditable[0] || parsedTextures[0];
      const loadedName = modelName(resEntries, normalizedAssets);
      const loadedFlags = readVehicleFlags(textEntry(resEntries, "vehicles.meta"), loadedName);
      const loadedHandlingId = readVehicleHandlingId(textEntry(resEntries, "vehicles.meta"), loadedName);
      const loadedDamage = readHandlingDamage(textEntry(resEntries, "handling.meta"), loadedHandlingId);
      const incomingBytes = incoming.reduce((sum, file) => sum + file.size, 0);
      let restoredProject: VehicleProjectState | null = null;
      try {
        const saved = localStorage.getItem(projectStorageKey(loadedName, incomingBytes));
        if (saved) {
          const parsedProject = JSON.parse(saved) as VehicleProjectState;
          if (parsedProject.version === 1 && parsedProject.model.toLowerCase() === loadedName.toLowerCase()) restoredProject = parsedProject;
        }
      } catch { /* Um autosave inválido não impede o veículo de abrir. */ }
      const validMeshIds = new Set(all.map((mesh) => mesh.id));
      islandCacheRef.current.clear();
      historyRef.current.clear();
      cameraMemoryRef.current = null;
      setHistoryRevision((value) => value + 1);
      setAssets(normalizedAssets); setEntries(resEntries); setSourceFiles(incoming); void saveWorkspaceFiles("vehicle", incoming).catch(() => undefined); setHidden(new Set()); setIslandMarks(new Map()); setGlassTarget(null); setGlassCollisionId(123); setSelectedPart(defaultPart?.id || null); setSelectedParts(new Set(defaultPart ? [defaultPart.id] : [])); setDisabledLods(new Set()); setTextureCap(0); setRights(false); setTab(start); setUvMode("part"); setIsolatePart(false); setIsolateArmorSelection(false); setArmorSelection(new Set()); setManualGlassBindings(new Map()); setManualGlassMode(false); setManualGlassChildKey(""); setTireSelection(new Set());
      setManualClassifications(new Map(Object.entries(restoredProject?.manualClassifications || {}).filter(([id]) => validMeshIds.has(id))));
      setHidden(new Set((restoredProject?.removals?.hidden || []).filter((id) => validMeshIds.has(id))));
      setIslandMarks(new Map((restoredProject?.removals?.islands || []).filter((mark) => validMeshIds.has(mark.meshId)).map((mark) => [mark.key, mark] as const)));
      setDisabledLods(new Set(restoredProject?.optimisation?.disabledLods || []));
      setTextureCap(restoredProject?.optimisation?.textureCap || 0);
      setWindowArmor(new Map((restoredProject?.windowArmor || []).filter((entry) => validMeshIds.has(entry.meshId) || /^(?:physical|visual)-window::/.test(entry.meshId) || (entry.sourceFile && entry.physicsLod !== undefined && entry.childIndex !== undefined)).map((entry) => { const normalized = normalizeWindowArmorEntry(entry); return [normalized.meshId, normalized] as const; })));
      setManualGlassBindings(new Map((restoredProject?.manualGlassBindings || []).map((entry) => [entry.slot, { ...entry, manualOverride: true as const }] as const)));
      setViewportHidden(new Set((restoredProject?.viewportHidden || []).filter((id) => validMeshIds.has(id))));
      setPreviewMode("solid"); setShowGrid(true); setShowBoundingBoxes(false); setShowPivots(false); setCameraCommand({ id: 0, action: "reset" });
      setFlags(restoredProject?.bodyArmor ? new Set(restoredProject.bodyArmor.flags) : loadedFlags);
      setDamage(restoredProject?.bodyArmor?.damage || loadedDamage);
      setArmorLevel((() => { const saved = restoredProject?.bodyArmor?.level || armorLevelFromDamage(loadedDamage); return saved === "full" ? "full" : saved === "none" ? "none" : "16t"; })());
      setArmorEnabled(restoredProject?.bodyArmor?.enabled || false);

      const savedRuntime = restoredProject?.bodyArmor?.runtime;
      if (savedRuntime) {
        const fallbackTireArmor: PerTireArmor = savedRuntime.perTireArmor ?? (
          (savedRuntime.tireArmorLevel === "full" || savedRuntime.reinforcedTires
            ? { front_left: "full", front_right: "full", rear_left: "full", rear_right: "full" }
            : savedRuntime.tireArmorLevel && typeof savedRuntime.tireArmorLevel !== "string"
              ? { front_left: savedRuntime.tireArmorLevel, front_right: savedRuntime.tireArmorLevel, rear_left: savedRuntime.tireArmorLevel, rear_right: savedRuntime.tireArmorLevel }
              : { front_left: "none", front_right: "none", rear_left: "none", rear_right: "none" }
        ));
        setRuntimeProperties({
          ...DEFAULT_RUNTIME_PROPERTIES,
          ...savedRuntime,
          perTireArmor: fallbackTireArmor,
          tireArmorLevel: savedRuntime.tireArmorLevel ?? (savedRuntime.reinforcedTires ? "full" : "none"),
        });
      } else {
        setRuntimeProperties(DEFAULT_RUNTIME_PROPERTIES);
      }

      const savedAssignments = restoredProject?.glassAssignments || [];
      const hasWindowArmor = (restoredProject?.windowArmor?.length || 0) > 0;
      const hasAssignments = savedAssignments.length > 0;
      if (hasWindowArmor && !hasAssignments) {
        const healed = new Map<string, GlassCollisionAssignment>();
        for (const entry of restoredProject!.windowArmor!) {
          if (!entry.sourceFile || entry.physicsLod === undefined || entry.childIndex === undefined) continue;
          const stem = vehicleYftStem(entry.sourceFile);
          const key = `${stem}:${entry.physicsLod}:${entry.childIndex}`;
          const materialId = collisionMaterialForWindowArmor(entry.level);
          healed.set(key, {
            key,
            meshId: entry.meshId,
            mappedMeshId: entry.previewMeshId || entry.meshId,
            label: entry.label,
            sourceFile: entry.sourceFile,
            childIndex: entry.childIndex,
            physicsLod: entry.physicsLod,
            materialId,
          });
        }
        setGlassAssignments(healed);
      } else {
        setGlassAssignments(new Map(savedAssignments.filter((entry) => validMeshIds.has(entry.meshId) || /^(?:physical|visual)-window::/.test(entry.meshId)).map((entry) => [entry.key, entry])));
      }
      setSelectedTextureName(defaultTexture?.name || "");
      setNotice(`${modelName(resEntries, normalizedAssets)} pronto · ${all.length} malhas · ${parsedTextures.length} texturas · ${localEditable.length} diffuse(s) editável(is)${restoredProject ? " · autosave restaurado" : ""}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao abrir veículo."); setAssets([]); setEntries([]); setSourceFiles([]); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (recoveryAttemptedRef.current) return;
    recoveryAttemptedRef.current = true;
    void loadWorkspaceFiles("vehicle").then((files) => {
      if (!files.length) return;
      setNotice("Restaurando o veículo aberto antes do F5…");
      return load(files);
    }).catch(() => undefined);
  }, [load]);

  const selectPart = (id: string, pick?: ModelPreviewPick) => {
    const mesh = meshes.find((item) => item.id === id);
    if (!mesh) return;
    if (uvMode === "raw") saveTextureDocument();
    else commitSmartArtwork();
    if (uvMode === "body") setUvMode("part");
    setSelectedPart(id);
    setSelectedParts((current) => {
      if (!pick?.additive && !pick?.range) return new Set([id]);
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    const target = editableTextureForMesh(mesh, textures);
    if (target) setSelectedTextureName(target.name);
    setNotice(`${mesh.name || "Peça"} selecionada · ${target ? `diffuse ${target.name} · UV da peça pronto para editar` : "essa peça não possui diffuse editável detectada"}.`);
  };

  const classifySelectedPart = (type: VehiclePartType) => {
    if (!selectedPart) { setNotice("Selecione uma peça antes de classificar."); return; }
    recordHistory();
    setManualClassifications((current) => {
      const next = new Map(current);
      if (type === "auto") next.delete(selectedPart); else next.set(selectedPart, type);
      return next;
    });
    setNotice(`${selectedPartMesh?.name || "Peça"} classificada como ${PART_TYPE_LABELS[type]}.`);
  };

  const issueCameraCommand = useCallback((action: ModelPreviewCommand["action"]) => {
    setCameraCommand((current) => ({ id: current.id + 1, action }));
  }, []);

  const hideSelectedInViewport = useCallback(() => {
    if (!selectedParts.size) return;
    recordHistory();
    setViewportHidden((current) => new Set([...current, ...selectedParts]));
    setNotice(`${selectedParts.size} peça(s) ocultada(s) somente no viewport.`);
  }, [recordHistory, selectedParts]);

  const showAllInViewport = useCallback(() => {
    if (!viewportHidden.size && !isolatePart) return;
    recordHistory(); setViewportHidden(new Set()); setIsolatePart(false); setIsolateArmorSelection(false);
    setNotice("Todas as peças voltaram a aparecer no viewport.");
  }, [isolatePart, recordHistory, viewportHidden.size]);

  const saveProjectFile = useCallback(() => {
    downloadLocalFile(JSON.stringify(projectSnapshot(), null, 2), `${safeName(name)}.ragecore-vehicle.json`);
    setNotice("Projeto salvo. O autosave leve também permanece ativo neste computador.");
  }, [name, projectSnapshot]);

  const importProjectFile = useCallback(async (file: File) => {
    try {
      const snapshot = JSON.parse(await file.text()) as VehicleProjectState;
      if (snapshot.version !== 1) throw new Error("Versão de projeto não suportada.");
      recordHistory(); applyProjectSnapshot(snapshot);
      setNotice(`Projeto ${file.name} reaberto com classificações e blindagens preservadas.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao reabrir projeto."); }
  }, [applyProjectSnapshot, recordHistory]);

  useEffect(() => {
    if (!meshes.length) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input,textarea,select,[contenteditable=true]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault(); event.shiftKey ? redoProject() : undoProject(); return;
      }
      if (event.key.toLowerCase() === "f") issueCameraCommand("focus");
      else if (event.key.toLowerCase() === "h" && event.altKey) showAllInViewport();
      else if (event.key.toLowerCase() === "h" && event.shiftKey) setIsolatePart(true);
      else if (event.key.toLowerCase() === "h") hideSelectedInViewport();
      else if (event.key === "1") issueCameraCommand("front");
      else if (event.key === "3") issueCameraCommand("right");
      else if (event.key === "7") issueCameraCommand("top");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hideSelectedInViewport, issueCameraCommand, meshes.length, redoProject, showAllInViewport, undoProject]);

  const switchTab = (next: WorkshopTab) => {
    if (tab === "visual" && next !== "visual") { if (uvMode === "raw") saveTextureDocument(); else commitSmartArtwork(); }
    if (tab !== "visual" && next === "visual" && uvMode !== "raw") snapshotSmartBase();
    setTab(next);
  };
  const toggleWholeRemoval = (id: string) => {
    recordHistory();
    setHidden((current) => { const next = new Set(current); next.has(id) ? next.delete(id) : next.add(id); return next; });
    setIslandMarks((current) => {
      const next = new Map<string, IslandMark>(current);
      for (const [key, mark] of next) if (mark.meshId === id) next.delete(key);
      return next;
    });
    setSelectedPart(id);
  };

  const getIslandCache = async (mesh: ParsedMesh) => {
    const cached = islandCacheRef.current.get(mesh.id);
    if (cached) return cached;
    const worker = islandWorkerRef.current;
    if (!worker) throw new Error("Analisador de ilhas ainda não está pronto.");
    const id = ++islandRequestIdRef.current;
    const indices = new Uint32Array(mesh.indices);
    const result = new Promise<IslandCache>((resolve, reject) => islandResolversRef.current.set(id, { resolve, reject }));
    worker.postMessage({ id, indices }, [indices.buffer]);
    const cache = await result;
    islandCacheRef.current.set(mesh.id, cache);
    return cache;
  };

  const facesForLabel = (cache: IslandCache, label: number) => {
    const cached = cache.facesByLabel.get(label);
    if (cached) return cached;
    const faces: number[] = [];
    for (let face = 0; face < cache.labels.length; face += 1) if (cache.labels[face] === label) faces.push(face);
    cache.facesByLabel.set(label, faces);
    return faces;
  };

  const matchingIslandFaces = useCallback(async (mesh: ParsedMesh, mark: IslandMark) => {
    if (mesh.id === mark.meshId) return mark.faces;
    if (cleanPart(mesh.name) !== mark.partKey && cleanPart(mesh.materialName) !== mark.materialKey) return [];
    const cache = await getIslandCache(mesh);
    let bestFaces: number[] = [];
    let bestScore = Infinity;
    for (let label = 0; label < cache.sizes.length; label += 1) {
      if (!cache.sizes[label]) continue;
      const faces = facesForLabel(cache, label);
      if (!faces.length) continue;
      const score = signatureScore(mark.signature, islandSignature(mesh, faces));
      if (score < bestScore) { bestScore = score; bestFaces = faces; }
    }
    // Avoid deleting a random island on a structurally different LOD/YFT.
    return bestScore <= 2.25 ? bestFaces : [];
  }, []);

  const toggleSmartRemoval = useCallback(async (id: string, hit?: { faceIndex?: number }) => {
    const mesh = meshes.find((item) => item.id === id);
    if (!mesh) return;
    setSelectedPart(id);
    if (removalMode === "whole") {
      toggleWholeRemoval(id);
      setNotice(`${mesh.name || "Peça"} ${hidden.has(id) ? "restaurada" : "marcada inteira para remoção"}.`);
      return;
    }
    if (hidden.has(id)) {
      recordHistory();
      setHidden((current) => { const next = new Set(current); next.delete(id); return next; });
      setNotice(`${mesh.name || "Peça"} restaurada.`);
      return;
    }
    if (typeof hit?.faceIndex !== "number") {
      toggleWholeRemoval(id);
      setNotice(`${mesh.name || "Peça"} marcada inteira para remoção.`);
      return;
    }
    setIslandBusy(true);
    try {
      const cache = await getIslandCache(mesh);
      const face = Math.max(0, Math.min(cache.labels.length - 1, hit.faceIndex));
      const label = cache.labels[face];
      const faces = facesForLabel(cache, label);
      const totalTriangles = Math.floor(mesh.indices.length / 3);
      if (faces.length >= totalTriangles * 0.985) {
        toggleWholeRemoval(id);
        setNotice(`${mesh.name || "Peça"} marcada inteira · ${faces.length.toLocaleString("pt-BR")} triângulos.`);
        return;
      }
      const key = `${id}:${label}`;
      recordHistory();
      setIslandMarks((current) => {
        const next = new Map(current);
        if (next.has(key)) next.delete(key);
        else next.set(key, { key, meshId: id, label, faces, triangleCount: faces.length, partKey: cleanPart(mesh.name), materialKey: cleanPart(mesh.materialName), sourceFile: baseName(mesh.source?.fileName || ""), signature: islandSignature(mesh, faces) });
        return next;
      });
      const removing = !islandMarks.has(key);
      setNotice(`${mesh.name || "Peça"} · ilha ${removing ? "marcada" : "restaurada"} · ${faces.length.toLocaleString("pt-BR")} triângulos.`);
    } catch (error) {
      setNotice(error instanceof Error ? `Falha ao selecionar ilha: ${error.message}` : "Falha ao selecionar ilha.");
    } finally { setIslandBusy(false); }
  }, [hidden, islandMarks, meshes, recordHistory, removalMode]);

  const clearRemovalMarks = () => {
    if (!hidden.size && !islandMarks.size) return;
    recordHistory(); setHidden(new Set()); setIslandMarks(new Map()); setNotice("Marcações de remoção limpas.");
  };
  const toggleLod = (lod: number) => { recordHistory(); setDisabledLods((current) => { const next = new Set(current); next.has(lod) ? next.delete(lod) : next.add(lod); return next; }); };
  const toggleFlag = (flag: VehicleFlagDef) => { recordHistory(); setArmorEnabled(true); setFlags((current) => { const next = new Set(current); if (next.has(flag.id)) { next.delete(flag.id); return next; } if (flag.exclusive) VEHICLE_FLAGS.filter((f) => f.exclusive === flag.exclusive).forEach((f) => next.delete(f.id)); next.add(flag.id); return next; }); };
  const toggleTireSelection = (slot: VehicleTireSlot) => {
    setTireSelection((current) => {
      const next = new Set(current);
      if (next.has(slot)) next.delete(slot); else next.add(slot);
      return next;
    });
  };

  const applyTireArmorToSelection = (level: TireArmorLevel) => {
    if (!tireSelection.size) { setNotice("Selecione pelo menos um pneu individual."); return; }
    recordHistory();
    setArmorEnabled(true);
    setRuntimeProperties((current) => {
      const nextPerTire = { ...resolvePerTireArmor(current.tireArmorLevel ?? (current.reinforcedTires ? "full" : "none"), current.perTireArmor) };
      tireSelection.forEach((slot) => { nextPerTire[slot] = level; });
      const levels = Object.values(nextPerTire);
      const uniformLevel = levels.every((item) => item === levels[0]) ? levels[0] : "none";
      return {
        ...current,
        perTireArmor: nextPerTire,
        tireArmorLevel: uniformLevel,
        reinforcedTires: levels.every((item) => item === "full"),
      };
    });
    setNotice(`${level === "none" ? "Configuração original restaurada" : level === "full" ? "FULL aplicado" : `${level} tiros aplicados`} em ${tireSelection.size} pneu(s), cada um com estado próprio.`);
  };

  const setAllTireArmor = (level: TireArmorLevel) => {
    recordHistory();
    // Tire presets are deliberately isolated from body/glass armor. Do not flip
    // armorEnabled here: doing so used to make a tyre-only click flow through
    // body/meta patching and was the source of the confusing FULL interaction.
    setRuntimeProperties((current) => ({
      ...current,
      tireArmorLevel: level,
      reinforcedTires: level === "full",
      perTireArmor: { front_left: level, front_right: level, rear_left: level, rear_right: level },
    }));
    setTireSelection(new Set());
    setNotice(level === "full"
      ? "4 pneus FULL ativados. Vidros e carroceria não foram alterados."
      : level !== "none"
        ? "4 pneus com " + level + " tiros. Vidros e carroceria não foram alterados."
        : "Os 4 pneus voltaram ao comportamento ORIGINAL. Vidros e carroceria foram preservados.");
  };
  const manualGlassCandidates = useMemo(() => {
    const primarySource = baseName(primaryYft?.path || "");
    const primaryStem = vehicleYftStem(primarySource);
    const candidates: Array<{ key: string; sourceFile: string; binding: YftGlassCollisionChildInfo; physicsMesh?: ParsedMesh; suggestedSlot: VehicleWindowSlot | null; evidenceScore: number }> = [];
    for (const [stem, catalog] of physicalGlassCatalog) {
      for (const binding of catalog.all) {
        const physicsMesh = allMeshes.find((mesh) => {
          const info = physicsChildInfo(mesh);
          return Boolean(info && sameVehicleYft(mesh.source?.fileName, catalog.sourceFile) && info.physicsLod === binding.physicsLod && info.childIndex === binding.childIndex);
        });
        const role = glassRoleFromText(binding.groupName || "");
        const slot = windowSlotFromRole(role);
        const primaryBonus = stem === primaryStem ? 35 : 0;
        const evidenceScore = primaryBonus + (binding.validGlassBinding ? 100 : 0) + (binding.hasVehicleGlassMaterial ? 30 : 0) + (slot ? 20 : 0) - binding.physicsLod;
        candidates.push({
          key: `${stem}:${binding.physicsLod}:${binding.childIndex}`,
          sourceFile: catalog.sourceFile,
          binding,
          physicsMesh,
          suggestedSlot: slot,
          evidenceScore,
        });
      }
    }
    return candidates.sort((a, b) => b.evidenceScore - a.evidenceScore || a.sourceFile.localeCompare(b.sourceFile) || a.binding.physicsLod - b.binding.physicsLod || a.binding.childIndex - b.binding.childIndex);
  }, [allMeshes, physicalGlassCatalog, primaryYft]);

  const glassChildren = useMemo<GlassChild[]>(() => {
    const stem = vehicleYftStem(primaryYft?.path);
    return (physicalGlassCatalog.get(stem)?.all || []).map((item) => ({ key: `${stem}:${item.physicsLod}:${item.childIndex}`, name: item.groupName, valid: item.validGlassBinding, slot: windowSlotFromRole(glassRoleFromText(item.boneName || item.groupName)), physicsLod: item.physicsLod, box: item.box, glassMaterial: item.hasVehicleGlassMaterial, spots: item.glassSpots }));
  }, [physicalGlassCatalog, primaryYft]);
  // Windows are found by their shape on the car, with or without a collision, so all of them take clicks.
  const glassPanes = useMemo(() => findGlassPanes(
    meshes.filter((mesh) => hasVehicleGlassShader(mesh) || vehicleAnalysis.partById.get(mesh.id)?.effectiveType === "glass"),
    vehicleAnalysis.bounds,
    glassChildren.flatMap((child) => child.valid && child.slot && child.box && !/door/i.test(child.name) ? [{ slot: child.slot, box: child.box }] : []),
  ), [glassChildren, meshes, vehicleAnalysis]);

  const autoArmorWindows = useMemo<ArmorWindowOption[]>(() => {
    const sourceFile = baseName(primaryYft?.path || ""), stem = vehicleYftStem(sourceFile);
    const catalog = physicalGlassCatalog.get(stem)?.all || [];
    const reserved = new Set([...manualGlassBindings.values()].map(collisionKeyOf));
    const links = linkGlassPanes(glassPanes, glassChildren, reserved);
    // Last resort: a native glass child without a readable name or place still says which window it is.
    for (const binding of catalog) {
      const index = binding.validGlassBinding && !binding.box ? logicalWindowIndexFromBinding(binding) : null, slot = index == null ? null : windowSlotFromIndex(index);
      const child = glassChildren.find((item) => item.key === `${stem}:${binding.physicsLod}:${binding.childIndex}`);
      if (slot && child && !links.has(slot) && !reserved.has(child.key) && ![...links.values()].some((link) => link.child.key === child.key)) links.set(slot, { child, by: "place" });
    }
    return WINDOW_SLOTS.flatMap((slot): ArmorWindowOption[] => {
      const link = links.get(slot), pane = glassPanes.find((item) => item.slot === slot);
      if (!link && !pane) return [];
      const previewMeshId = pane ? Object.keys(pane.faces)[0] : meshes.find((mesh) => windowSlotFromRole(glassRoleFromText(glassSearchText(mesh))) === slot)?.id;
      const base = { previewMeshId, label: WINDOW_SLOT_LABELS[slot], slot, gtaWindowIndex: WINDOW_INDEX_BY_SLOT[slot] };
      const binding = link && catalog.find((item) => `${stem}:${item.physicsLod}:${item.childIndex}` === link.child.key);
      if (!link || !binding) return [{ ...base, id: visualWindowId(slot), confidence: 60, detection: "visual" }];
      // Windows that share one collision keep an id of their own.
      const shared = link.by === "shared", id = shared ? visualWindowId(slot) : physicalArmorWindowId(sourceFile, binding.physicsLod, binding.childIndex);
      return [{
        ...base, id, shared, confidence: link.by === "name" ? 100 : shared ? 80 : 90, detection: link.by === "name" ? "native" : "mapped",
        target: { meshId: id, label: binding.groupName || WINDOW_SLOT_LABELS[slot], sourceFile, childIndex: binding.childIndex, physicsLod: binding.physicsLod, groupIndex: binding.groupIndex, glassWindowIndex: binding.glassWindowIndex, mappedMeshId: previewMeshId || id, manualOverride: !binding.validGlassBinding },
      }];
    }).sort((a, b) => a.gtaWindowIndex - b.gtaWindowIndex);
  }, [glassChildren, glassPanes, manualGlassBindings, meshes, physicalGlassCatalog, primaryYft]);

  const armorWindows = useMemo<ArmorWindowOption[]>(() => {
    const bySlot = new Map<VehicleWindowSlot, ArmorWindowOption>(autoArmorWindows.map((window) => [window.slot, window]));
    for (const binding of manualGlassBindings.values()) {
      const gtaWindowIndex = WINDOW_INDEX_BY_SLOT[binding.slot];
      const id = physicalArmorWindowId(binding.sourceFile, binding.physicsLod, binding.childIndex);
      bySlot.set(binding.slot, {
        id,
        previewMeshId: bySlot.get(binding.slot)?.previewMeshId || binding.previewMeshId,
        label: WINDOW_SLOT_LABELS[binding.slot],
        slot: binding.slot,
        gtaWindowIndex,
        confidence: 100,
        detection: "manual",
        target: {
          meshId: id,
          label: binding.label || WINDOW_SLOT_LABELS[binding.slot],
          sourceFile: binding.sourceFile,
          childIndex: binding.childIndex,
          physicsLod: binding.physicsLod,
          mappedMeshId: binding.mappedMeshId,
          groupIndex: binding.groupIndex,
          glassWindowIndex: binding.glassWindowIndex,
          manualOverride: true,
        },
      });
    }
    return [...bySlot.values()].sort((a, b) => a.gtaWindowIndex - b.gtaWindowIndex);
  }, [autoArmorWindows, manualGlassBindings]);

  const paneMeshes = useMemo(() => new Set(glassPanes.flatMap((pane) => Object.keys(pane.faces))), [glassPanes]);
  const paneFaces = useCallback((ids: Set<string>) => {
    const out: Record<string, number[]> = {};
    for (const window of armorWindows) {
      if (!ids.has(window.id)) continue;
      const pane = glassPanes.find((item) => item.slot === window.slot), whole = !pane && window.previewMeshId && !paneMeshes.has(window.previewMeshId) ? meshes.find((mesh) => mesh.id === window.previewMeshId) : undefined;
      for (const [mesh, faces] of Object.entries(pane?.faces || (whole ? { [whole.id]: Array.from({ length: Math.floor(whole.indices.length / 3) }, (_, face) => face) } : {}))) { const list = (out[mesh] ||= []); for (const face of faces) list.push(face); }
    }
    return out;
  }, [armorWindows, glassPanes, meshes, paneMeshes]);
  const glassFaceSlots = useMemo(() => {
    const out = new Map<string, Map<number, VehicleWindowSlot>>();
    for (const pane of glassPanes) for (const [mesh, faces] of Object.entries(pane.faces)) { let slots = out.get(mesh); if (!slots) out.set(mesh, slots = new Map()); for (const face of faces) slots.set(face, pane.slot); }
    return out;
  }, [glassPanes]);
  const isGlassFace = useCallback((id: string, face: number) => glassFaceSlots.get(id)?.has(face) ?? false, [glassFaceSlots]);
  const selectedPaneFaces = useMemo(() => paneFaces(armorSelection), [armorSelection, paneFaces]);
  const armorWindowById = useMemo(() => new Map(armorWindows.map((window) => [window.id, window] as const)), [armorWindows]);
  const rankedManualGlassCandidates = useMemo(() => {
    const selectedMesh = selectedPart ? meshes.find((mesh) => mesh.id === selectedPart) : undefined;
    const usedBySlot = new Map<string, VehicleWindowSlot>();
    for (const window of armorWindows) {
      if (!window.target || window.detection === "mapped") continue;
      usedBySlot.set(collisionKeyOf(window.target), window.slot);
    }
    return manualGlassCandidates.map((candidate) => {
      let score = candidate.evidenceScore;
      if (candidate.suggestedSlot === manualGlassSlot) score += 80;
      else if (candidate.suggestedSlot) score -= 24;
      const pane = glassPanes.find((item) => item.slot === manualGlassSlot), box = candidate.binding.box;
      if (pane && box) score += Math.max(-60, 60 - 80 * Math.hypot(...[0, 1, 2].map((axis) => (pane.min[axis] + pane.max[axis] - box.min[axis] - box.max[axis]) / 2)));
      else if (selectedMesh && candidate.physicsMesh) {
        const geometryScore = glassTargetScore(selectedMesh, candidate.physicsMesh);
        if (Number.isFinite(geometryScore)) score += Math.max(-40, 55 - geometryScore * 3);
      }
      const owner = usedBySlot.get(candidate.key);
      if (owner && owner !== manualGlassSlot) score -= 1000;
      return { ...candidate, score, usedBySlot: owner };
    }).sort((a, b) => b.score - a.score);
  }, [armorWindows, glassPanes, manualGlassCandidates, manualGlassSlot, meshes, selectedPart]);

  useEffect(() => {
    if (!manualGlassMode) return;
    const current = rankedManualGlassCandidates.find((candidate) => candidate.key === manualGlassChildKey && (!candidate.usedBySlot || candidate.usedBySlot === manualGlassSlot));
    if (current) return;
    const best = rankedManualGlassCandidates.find((candidate) => !candidate.usedBySlot || candidate.usedBySlot === manualGlassSlot);
    setManualGlassChildKey(best?.key || "");
  }, [manualGlassChildKey, manualGlassMode, manualGlassSlot, rankedManualGlassCandidates]);

  const selectAllDetectedWindows = useCallback(() => {
    const ids = armorWindows.map((window) => window.id);
    setArmorSelection(new Set(ids));
    setNotice(ids.length ? `${ids.length} vidro(s) detectado(s) e selecionado(s). Você pode desmarcar individualmente antes de aplicar o preset.` : "Nenhum vidro foi achado neste carro. Abra Seleção manual e escolha a colisão.");
    if (!ids.length) setManualGlassMode(true);
  }, [armorWindows]);

  const bindManualGlassWindow = useCallback(() => {
    const candidate = manualGlassCandidates.find((item) => item.key === manualGlassChildKey);
    if (!candidate) { setNotice("Selecione um PhysicsChild para vincular manualmente."); return; }
    const collisionKey = `${vehicleYftStem(candidate.sourceFile)}:${candidate.binding.physicsLod}:${candidate.binding.childIndex}`;
    const conflict = armorWindows.find((window) => window.slot !== manualGlassSlot && window.detection !== "mapped" && window.target && collisionKeyOf(window.target) === collisionKey);
    if (conflict) {
      setNotice(`Esta collision já pertence a ${conflict.label}. Escolha outro child para manter os vidros independentes.`);
      return;
    }
    recordHistory();
    const previewMesh = selectedPart && meshes.some((mesh) => mesh.id === selectedPart && !physicsChildInfo(mesh)) ? selectedPart : autoArmorWindows.find((window) => window.slot === manualGlassSlot)?.previewMeshId;
    const id = physicalArmorWindowId(candidate.sourceFile, candidate.binding.physicsLod, candidate.binding.childIndex);
    const binding: ManualGlassBinding = {
      slot: manualGlassSlot,
      previewMeshId: previewMesh,
      label: candidate.binding.groupName || WINDOW_SLOT_LABELS[manualGlassSlot],
      sourceFile: candidate.sourceFile,
      childIndex: candidate.binding.childIndex,
      physicsLod: candidate.binding.physicsLod,
      mappedMeshId: previewMesh || candidate.physicsMesh?.id || id,
      groupIndex: candidate.binding.groupIndex,
      glassWindowIndex: candidate.binding.glassWindowIndex,
      manualOverride: true,
    };
    setManualGlassBindings((current) => { const next = new Map(current); next.set(manualGlassSlot, binding); return next; });
    const replaced = armorWindows.find((window) => window.slot === manualGlassSlot)?.id;
    setArmorSelection((current) => { const next = new Set(current); if (replaced) next.delete(replaced); next.add(id); return next; });
    // Armor saved for the old pairing would otherwise reach the wrong collision.
    // The level chosen by click moves to the new pairing.
    setWindowArmor((current) => {
      const next = new Map(current), old = [...current.values()].find((entry) => entry.slot === manualGlassSlot);
      if (replaced) next.delete(replaced);
      if (next.get(id)?.slot !== manualGlassSlot) next.delete(id);
      if (old) { next.delete(old.meshId); next.set(id, { ...old, meshId: id, sourceFile: binding.sourceFile, physicsLod: binding.physicsLod, childIndex: binding.childIndex, mappedMeshId: binding.mappedMeshId, groupIndex: binding.groupIndex, glassWindowIndex: binding.glassWindowIndex, manualOverride: true, sharedCollision: false }); }
      return next;
    });
    setGlassTarget({ meshId: id, label: binding.label, sourceFile: binding.sourceFile, childIndex: binding.childIndex, physicsLod: binding.physicsLod, mappedMeshId: binding.mappedMeshId, groupIndex: binding.groupIndex, glassWindowIndex: binding.glassWindowIndex, manualOverride: true });
    setGlassCollisionId(122);
    setNotice(`${WINDOW_SLOT_LABELS[manualGlassSlot]} vinculada manualmente ao PhysicsChild ${binding.childIndex + 1} / LOD ${binding.physicsLod}. O export ficará restrito exatamente a esse child.`);
  }, [armorWindows, autoArmorWindows, manualGlassCandidates, manualGlassChildKey, manualGlassSlot, meshes, recordHistory, selectedPart]);

  const removeManualGlassBinding = useCallback((slot: VehicleWindowSlot) => {
    const binding = manualGlassBindings.get(slot);
    if (!binding) return;
    recordHistory();
    const id = physicalArmorWindowId(binding.sourceFile, binding.physicsLod, binding.childIndex);
    const assignmentKey = `${vehicleYftStem(binding.sourceFile)}:${binding.physicsLod}:${binding.childIndex}`;
    setManualGlassBindings((current) => { const next = new Map(current); next.delete(slot); return next; });
    setArmorSelection((current) => { const next = new Set(current); next.delete(id); return next; });
    setWindowArmor((current) => { const next = new Map(current); next.delete(id); return next; });
    setGlassAssignments((current) => { const next = new Map(current); next.delete(assignmentKey); return next; });
    setNotice(`${WINDOW_SLOT_LABELS[slot]}: vínculo manual removido.`);
  }, [manualGlassBindings, recordHistory]);

  const setAllGlassCollisionId = useCallback((materialId: number) => {
    recordHistory();
    const id = Math.max(0, Math.min(255, Math.round(materialId)));
    setGlassCollisionId(id);
    setGlassAssignments((current) => {
      const next = new Map<string, GlassCollisionAssignment>();
      current.forEach((assignment, key) => next.set(key, { ...assignment, materialId: id }));
      return next;
    });
    setNotice(`Collision ID ${id} aplicado a todos os vidros selecionados (${glassCollisionLabel(id)}).`);
  }, [recordHistory]);

  const updateGlassAssignmentId = useCallback((key: string, materialId: number) => {
    recordHistory();
    const id = Math.max(0, Math.min(255, Math.round(materialId)));
    setGlassAssignments((current) => {
      const assignment = current.get(key);
      if (!assignment) return current;
      const next = new Map(current);
      next.set(key, { ...assignment, materialId: id });
      return next;
    });
  }, [recordHistory]);

  const selectGlassForArmor = useCallback((id: string, hit?: { faceIndex?: number }) => {
    const mesh = meshes.find((item) => item.id === id);
    if (!mesh) return;
    const slot = typeof hit?.faceIndex === "number" ? glassFaceSlots.get(id)?.get(hit.faceIndex) : undefined;
    const window = slot ? armorWindows.find((item) => item.slot === slot) : paneMeshes.has(id) ? undefined : armorWindows.find((item) => item.previewMeshId === id);
    if (!window) {
      setNotice(isGlassMesh(mesh) ? "Este vidro não é uma das janelas do carro (farol, lanterna ou teto)." : "Clique em cima de um vidro para marcar.");
      return;
    }
    const marked = armorSelection.has(window.id);
    setSelectedPart(id);
    setSelectedParts(new Set([id]));
    setArmorSelection((current) => { const next = new Set(current); if (marked) next.delete(window.id); else next.add(window.id); return next; });
    setManualGlassSlot(window.slot);
    setGlassTarget(window.target || null);
    if (window.target) setGlassCollisionId(glassAssignments.get(collisionKeyOf(window.target))?.materialId ?? 122);
    setNotice(marked ? window.label + " desmarcado." : window.label + ": escolha 16T, 32T, 64T ou Full ao lado.");
  }, [armorSelection, armorWindows, glassAssignments, glassFaceSlots, meshes, paneMeshes]);

  const applyGlassCollision = useCallback((materialId = glassCollisionId) => {
    if (!glassTarget) { setNotice("Clique primeiro em um vidro no preview 3D."); return; }
    const id = Math.max(0, Math.min(255, Math.round(materialId)));
    recordHistory();
    const key = `${vehicleYftStem(glassTarget.sourceFile)}:${glassTarget.physicsLod}:${glassTarget.childIndex}`;
    setGlassAssignments((current) => {
      const next = new Map(current);
      next.set(key, { ...glassTarget, key, materialId: id });
      return next;
    });
    setGlassCollisionId(id);
    setNotice(`${glassTarget.label}: Collision ID ${id} marcado para o YFT (${glassCollisionLabel(id)}).`);
  }, [glassCollisionId, glassTarget, recordHistory]);

  const removeGlassAssignment = useCallback((key: string) => {
    recordHistory();
    setGlassAssignments((current) => { const next = new Map(current); next.delete(key); return next; });
    setNotice("Blindagem/collision do vidro removida da fila de exportação.");
  }, [recordHistory]);

  const toggleArmorWindow = (windowId: string) => {
    const window = armorWindowById.get(windowId);
    if (!window) return;
    setArmorSelection((current) => {
      const next = new Set(current);
      if (next.has(windowId)) next.delete(windowId); else next.add(windowId);
      return next;
    });
    if (window.previewMeshId) { setSelectedPart(window.previewMeshId); setSelectedParts(new Set([window.previewMeshId])); }
    setManualGlassSlot(window.slot);
    setGlassTarget(window.target || null);
    if (window.target) setGlassCollisionId(glassAssignments.get(collisionKeyOf(window.target))?.materialId ?? 122);
    setNotice(armorSelection.has(windowId) ? window.label + " desmarcado." : window.label + ": escolha 16T, 32T, 64T ou Full.");
  };

  const applyWindowArmorToSelection = (level: WindowArmorLevel) => {
    const marked = armorWindows.filter((window) => armorSelection.has(window.id));
    const missing = marked.filter((window) => !window.target);
    if (!marked.length) { setNotice("Selecione pelo menos um vidro individual para adicionar blindagem."); return; }
    const missingText = missing.length ? ` ${missing.map((window) => window.label).join(", ")}: sem colisão separada no YFT, então a bala pode atravessar no jogo.` : "";
    recordHistory();
    const materialId = collisionMaterialForWindowArmor(level);
    const resolvedPatches: GlassCollisionAssignment[] = marked.flatMap((window) => window.target ? [{ ...window.target, meshId: window.id, key: collisionKeyOf(window.target), materialId }] : []);
    setWindowArmor((current) => {
      const next = new Map(current);
      for (const window of marked) {
        // One level per window, even if its pairing changed since the last time.
        for (const [id, entry] of next) if (entry.slot === window.slot && id !== window.id) next.delete(id);
        const stored: WindowArmorEntry = {
        meshId: window.id,
        previewMeshId: window.previewMeshId,
        sourceFile: window.target?.sourceFile,
        physicsLod: window.target?.physicsLod,
        childIndex: window.target?.childIndex,
        mappedMeshId: window.target?.mappedMeshId,
        groupIndex: window.target?.groupIndex,
        glassWindowIndex: window.target?.glassWindowIndex,
        manualOverride: window.target?.manualOverride,
        sharedCollision: window.shared,
        slot: window.slot,
        gtaWindowIndex: window.gtaWindowIndex,
        nativeWindowIndex: smashWindowIndexForSlot(window.slot),
        smashWindowIndex: smashWindowIndexForSlot(window.slot),
        label: window.label,
        level,
        visual: armorVisual,
        };
        next.set(window.id, stored);
      }
      return next;
    });
    setGlassAssignments((current) => {
      const next = new Map(current);
      for (const assignment of resolvedPatches) next.set(assignment.key, assignment);
      return next;
    });
    setGlassCollisionId(materialId);
    setNotice(`Blindagem ${windowArmorLabel(level)} aplicada a ${marked.length} vidro(s).${missingText}`);
  };

  const removeWindowArmorFromSelection = () => {
    const selected = new Set(armorSelection);
    if (![...selected].some((id) => windowArmor.has(id))) { setNotice("Os vidros selecionados não possuem blindagem."); return; }
    recordHistory();
    setWindowArmor((current) => { const next = new Map(current); selected.forEach((id) => next.delete(id)); return next; });
    setGlassAssignments((current) => {
      const next = new Map(current);
      for (const [key, assignment] of next) if (selected.has(assignment.meshId)) next.delete(key);
      return next;
    });
    setNotice("Blindagem removida dos vidros selecionados.");
  };

  const applyArmorVisualToSelection = (visual: ArmorGlassVisual) => {
    setArmorVisual(visual);
    const selected = new Set(armorSelection);
    if (![...selected].some((id) => windowArmor.has(id))) return;
    recordHistory();
    setWindowArmor((current) => {
      const next = new Map(current);
      selected.forEach((id) => { const entry = next.get(id); if (entry) next.set(id, { ...entry, visual }); });
      return next;
    });
  };

  const build = async () => {
    if (!rights) { setNotice("Confirme que possui direitos sobre o veículo antes de exportar."); return; }
    const armorValidation = validateWindowArmor(windowArmorEntries);
    if (!armorValidation.valid) { setNotice(`Blindagem inválida: ${armorValidation.errors.join(" ")}`); return; }
    // Self-heal projects saved by older RageCore builds. A previous version could
    // persist per-window armor without persisting the physical collision assignment.
    // Rebuild the authoritative map from the loaded YFT every time we export instead
    // of forcing the user to manually re-select a collision.
    // Rebuild the glass map from the active armor state only. Never carry a stale
    // 123/FULL assignment from an older selection/project into a new 16T export.
    // This makes the selected preset authoritative at export time:
    //   16T  -> collision 122
    //   FULL -> collision 123
    const buildGlassAssignments = new Map<string, GlassCollisionAssignment>();
    const missingPhysicalArmor: WindowArmorEntry[] = [];
    for (const entry of windowArmorEntries) {
      const option = armorWindowById.get(entry.meshId);
      const target: GlassCollisionTarget | null = entry.sourceFile && entry.physicsLod !== undefined && entry.childIndex !== undefined
        ? { meshId: entry.meshId, label: entry.label, sourceFile: entry.sourceFile, physicsLod: entry.physicsLod, childIndex: entry.childIndex, mappedMeshId: entry.mappedMeshId || entry.previewMeshId || entry.meshId, groupIndex: entry.groupIndex, glassWindowIndex: entry.glassWindowIndex, manualOverride: entry.manualOverride || option?.target?.manualOverride }
        : option?.target || null;
      if (!target) { missingPhysicalArmor.push(entry); continue; }
      const key = `${vehicleYftStem(target.sourceFile)}:${target.physicsLod}:${target.childIndex}`;
      const exportMaterialId = collisionMaterialForWindowArmor(entry.level), other = buildGlassAssignments.get(key);
      if (other && ARMOR_RANK(windowArmor.get(other.meshId)?.level) >= ARMOR_RANK(entry.level)) continue;
      buildGlassAssignments.set(key, {
        ...target,
        meshId: entry.meshId,
        key,
        materialId: exportMaterialId,
      });
    }
    // No collision of its own: the level still goes to the package, and the report says so.
    const unlinkedWindows = new Set(missingPhysicalArmor.map((entry) => entry.meshId));
    const glassAssignmentsChanged = buildGlassAssignments.size !== glassAssignments.size || [...buildGlassAssignments.entries()].some(([key, assignment]) => {
      const current = glassAssignments.get(key);
      return !current || current.materialId !== assignment.materialId || current.meshId !== assignment.meshId;
    });
    if (glassAssignmentsChanged) setGlassAssignments(new Map(buildGlassAssignments));
    if (uvMode === "raw") saveTextureDocument(); else commitSmartArtwork();
    setNotice("Reconstruindo YFT/YTD e preservando o resource…");
    try {
      const zip = new JSZip();
      const edited = new Map<string, ImageData>(textureDocsRef.current);
      if (uvMode === "raw" && selectedTexture && workbenchRef.current?.isDirty()) edited.set(textureDocKey(selectedTexture), workbenchRef.current.exportImageData(selectedTexture.width, selectedTexture.height));
      const originalVehiclesMeta = textEntry(entries, "vehicles.meta");
      const originalHandlingMeta = textEntry(entries, "handling.meta");
      const handlingId = readVehicleHandlingId(originalVehiclesMeta, name);
      const tireLevels = Object.values(perTireArmor);
      const tireArmorLevel: TireArmorLevel = tireLevels.every((level) => level === tireLevels[0])
        ? tireLevels[0]
        : "none";
      const hasConfiguredTireArmor = tireLevels.some((level) => level !== "none");
      const fullTyresEnabled = TIRE_SLOTS.every((slot) => perTireArmor[slot] === "full");
      const finiteTyresEnabled = TIRE_SLOTS.every((slot) => typeof perTireArmor[slot] === "number");
      const hasWindowArmor = windowArmorEntries.length > 0;
      // Keep vehicles.meta consistent with the actual per-pane YFT materials.
      // 16T needs the global RESISTANT flag + collision 122. FULL on every
      // detected physical pane gets BULLETPROOF as a second native guarantee.
      // Mixed/partial FULL remains per-pane collision 123 so untouched windows
      // are never made globally indestructible.
      const primaryGlassStem = vehicleYftStem(primaryYft?.path);
      const primaryPhysicalGlass = physicalGlassChildren.get(primaryGlassStem);
      const primaryPhysicalMaterialIds = primaryPhysicalGlass?.size
        ? [...primaryPhysicalGlass.keys()].map((physicalKey) => buildGlassAssignments.get(`${primaryGlassStem}:${physicalKey}`)?.materialId)
        : [];
      // Windows without a collision depend on these flags alone, so they count too.
      if (primaryPhysicalMaterialIds.length) for (const window of armorWindows) if (!window.target) { const armor = windowArmor.get(window.id); primaryPhysicalMaterialIds.push(armor && collisionMaterialForWindowArmor(armor.level)); }
      // If the primary YFT exposes physical glass, its actual exported collision
      // IDs are the only source of truth for global glass flags. Do not fall back
      // to the visual/semantic list: addon cars can contain extra glass children
      // (misc_f, misc_g, etc.) that would otherwise make a partial FULL selection
      // accidentally enable FLAG_HAS_BULLETPROOF_GLASS for the whole vehicle.
      const countedGlass = windowArmorEntries.some((entry) => entry.level === 32 || entry.level === 64);
      const nativeGlassLevel = primaryPhysicalGlass?.size
        ? metaGlassLevelForPhysicalMaterials(primaryPhysicalMaterialIds)
        : metaGlassLevelForWindowArmor(windowArmorEntries, armorWindows.map((window) => window.id));
      // A global bulletproof flag would stop 32T/64T panes from ever breaking.
      const metaGlassLevel = countedGlass && nativeGlassLevel === "bulletproof" ? "none" : nativeGlassLevel;
      let effectiveFlags = hasWindowArmor
        ? applyGlassLevel(flags, metaGlassLevel)
        : new Set(flags);

      // Hard export invariant: a single 16T pane means BULLETPROOF may not be
      // present globally. 122 is finite/resistant; 123 is FULL/non-breakable.
      const has16TGlass = windowArmorEntries.some((entry) => entry.level === 16);
      if (has16TGlass) {
        effectiveFlags.delete("FLAG_HAS_BULLETPROOF_GLASS");
        effectiveFlags.add("FLAG_HAS_BULLET_RESISTANT_GLASS");
      }
      if (effectiveFlags.has("FLAG_HAS_BULLETPROOF_GLASS") && effectiveFlags.has("FLAG_HAS_BULLET_RESISTANT_GLASS")) {
        throw new Error("Conflito de flags de vidro: BULLETPROOF e BULLET_RESISTANT não podem ser exportadas juntas.");
      }

      // Tyre presets must never touch vehicles.meta. In particular, FULL tyres no
      // longer inject FLAG_HAS_STRONG_AXLES, so selecting a tyre preset cannot
      // change the glass/body armor state. Tyres are handled only by handling.meta
      // wheel bits (FULL) plus the isolated client tyre runtime.
      const metaEdited = armorEnabled || hasWindowArmor;
      const vehiclesMeta = metaEdited ? patchVehiclesMeta(originalVehiclesMeta, name, [...effectiveFlags]) : originalVehiclesMeta;
      let handlingPatch = armorEnabled
        ? patchHandling(originalHandlingMeta, handlingId, damage, fullTyresEnabled)
        : fullTyresEnabled
          ? patchHandlingTyreFlagsOnly(originalHandlingMeta, handlingId, "full")
          : finiteTyresEnabled
            ? patchHandlingTyreFlagsOnly(originalHandlingMeta, handlingId, "finite16")
            : { xml: originalHandlingMeta, patched: false, generated: false, source: "original" } satisfies HandlingPatchResult;
      // If another body/tank edit caused patchHandling() to run, explicitly strip
      // FULL-only wheel flags again for 16T. This guarantees finite tyres never
      // inherit NO_WHEEL_BURST from a previous export.
      if (finiteTyresEnabled && handlingPatch.xml) {
        const finitePatch = patchHandlingTyreFlagsOnly(handlingPatch.xml, handlingId, "finite16");
        if (finitePatch.patched) handlingPatch = finitePatch;
      }
      const handlingMeta = handlingPatch.xml;
      const handlingTyreFlagsPatched = (fullTyresEnabled || finiteTyresEnabled) && handlingPatch.patched;
      const glassLevel = glassLevelFromFlags(effectiveFlags);
      // Per-window collision IDs are authoritative when configured. Do not turn every
      // window globally unbreakable in runtime, otherwise 120/121/122/123 lose meaning.
      const runtimeGlassLevel = hasWindowArmor ? "none" : glassLevel;
      const bodyRuntimeEnabled = armorEnabled && (armorLevel !== "none" || runtimeGlassLevel !== "none" || runtimeProperties.reinforcedFuelTank);
      const windowRuntimeEnabled = hasConfiguredTireArmor; // Glass is YFT-only; tyre runtime is isolated client-side for 16T/FULL.
      const manifestContext = resourceManifestContext(entries);
      const metaPath = (fileName: string) => manifestContext ? `${manifestContext.root}${fileName}` : fileName;
      const ytdEntries = entries.filter((entry) => extOf(entry.path) === "ytd");
      let rebuiltYfts = 0; let rebuiltYtds = 0; let editedSheets = 0;
      let glassPatchedYfts = 0; let glassPatchedMaterials = 0; let glassPatchedFlags = 0; let glassPatchedGroups = 0; let glassValidatedGroups = 0; let glassPatchedHealth = 0;
      const writtenCollisions = new Set<string>();
      const built: Array<{ entry: ResourceEntry; bytes: Uint8Array }> = [];

      for (const entry of entries) {
        const bn = baseName(entry.path); const lower = bn.toLowerCase(); const extension = extOf(entry.path);
        if (lower === "fxmanifest.lua") continue;
        // Never copy executable scripts generated by an older RageCore export. They
        // are regenerated below from the current editor state. Otherwise an old
        // armor/server.lua/client.lua can overwrite the fixed runtime later in the
        // ZIP build and silently reintroduce FULL behavior.
        const normalizedEntryPath = entry.path.replace(/\\/g, "/");
        if (/(^|\/)(?:ragecore|aegix|atlas)_vehicle_runtime\.lua$|(^|\/)armor\/glass_(?:config|client|server)\.lua$/i.test(normalizedEntryPath)) continue;
        if (/(^|\/)armor\/(?:config|client|server)\.lua$/i.test(normalizedEntryPath)) continue;
        let bytes = entry.bytes;
        if (lower === "vehicles.meta" && vehiclesMeta) bytes = new TextEncoder().encode(vehiclesMeta);
        else if (lower === "handling.meta" && handlingMeta) bytes = new TextEncoder().encode(handlingMeta);
        else if (extension === "yft") {
          const wholeStrip = allMeshes.filter((mesh) => !(mesh as ParsedMesh & { previewOnly?: boolean }).previewOnly && sameResource(mesh.source?.fileName, bn) && (hiddenKeys.has(cleanPart(mesh.name)) || disabledLods.has(mesh.lod)));
          const triangleStrip: Array<{ mesh: ParsedMesh; triangleIndices: number[] }> = [];
          for (const mark of islandMarks.values()) {
            const candidates = allMeshes.filter((mesh) => !(mesh as ParsedMesh & { previewOnly?: boolean }).previewOnly && sameResource(mesh.source?.fileName, bn) && (cleanPart(mesh.name) === mark.partKey || cleanPart(mesh.materialName) === mark.materialKey) && !hiddenKeys.has(cleanPart(mesh.name)) && !disabledLods.has(mesh.lod));
            for (const candidate of candidates) {
              const faces = await matchingIslandFaces(candidate, mark);
              if (faces.length) triangleStrip.push({ mesh: candidate, triangleIndices: faces });
            }
          }
          let yftChanged = false;
          if (wholeStrip.length || triangleStrip.length) { bytes = stripMeshSelectionsFromRsc7(bytes, wholeStrip, triangleStrip); yftChanged = true; }
          const glassPatches = !/_hi\.yft$/i.test(bn)
            ? [...buildGlassAssignments.values()].filter((assignment) => sameVehicleYft(assignment.sourceFile, bn))
            : [];
          if (glassPatches.length) {
            const catalog = new Map((physicalGlassCatalog.get(vehicleYftStem(bn))?.all || []).map((item) => [item.physicsLod + ":" + item.childIndex, item] as const));
            for (const assignment of glassPatches) {
              const armor = windowArmor.get(assignment.meshId), mixed = Boolean(catalog.get(assignment.physicsLod + ":" + assignment.childIndex)?.mixedGlass);
              try {
                const result = patchYftGlassCollisionMaterials(bytes, [{
                  childIndex: assignment.childIndex,
                  physicsLod: assignment.physicsLod,
                  materialId: assignment.materialId,
                  // Only this child is converted. If it is a door or body with glass built in, only the glass part is.
                  convertSelectedChild: !mixed,
                  manualWindowOverride: Boolean(assignment.manualOverride),
                  // Glass can be authored as SHOOT_THROUGH. Clear that so 122/123 stops the bullet.
                  blockBullets: assignment.materialId >= 120 && assignment.materialId <= 123,
                  damageHealth: armor && !mixed ? collisionDamageHealthForWindowArmor(armor.level) : undefined,
                }]);
                bytes = result.bytes;
                glassPatchedMaterials += result.patchedMaterials;
                glassPatchedFlags += result.patchedMaterialFlags;
                glassPatchedGroups += result.patchedGroups;
                glassValidatedGroups += result.validatedGlassGroups;
                glassPatchedHealth += result.patchedDamageHealth;
                writtenCollisions.add(assignment.key);
                yftChanged = true;
              } catch {
                // This collision can't be written. The other windows and the package still go out.
              }
            }
            if (glassPatches.some((assignment) => writtenCollisions.has(assignment.key))) glassPatchedYfts += 1;
          }
          if (yftChanged) rebuiltYfts += 1;
        } else if (extension === "ytd") {
          const owned = textures.filter((texture) => texture.sourceFileName ? sameResource(texture.sourceFileName, bn) : ytdEntries.length === 1);
          const replacements: Array<{ name: string; rgba: Uint8ClampedArray | Uint8Array; width: number; height: number; targetWidth?: number; targetHeight?: number }> = [];
          for (const texture of owned) {
            const document = edited.get(textureDocKey(texture));
            const shrink = Boolean(textureCap && (texture.width > textureCap || texture.height > textureCap));
            if (!document && !shrink) continue;
            const size = scaledSize(texture, textureCap);
            replacements.push({ name: texture.name, rgba: document?.data || decodeTexture(texture), width: document?.width || texture.width, height: document?.height || texture.height, targetWidth: size.width, targetHeight: size.height });
            if (document) editedSheets += 1;
          }
          if (replacements.length) { bytes = rebuildYtd(bytes, replacements); rebuiltYtds += 1; }
        }
        built.push({ entry, bytes });
      }

      const yftWindows = new Set(windowArmorEntries.filter((entry) => {
        if (unlinkedWindows.has(entry.meshId)) return false;
        const target = entry.sourceFile && entry.physicsLod !== undefined && entry.childIndex !== undefined ? { sourceFile: entry.sourceFile, physicsLod: entry.physicsLod, childIndex: entry.childIndex } : armorWindowById.get(entry.meshId)?.target;
        return Boolean(target && writtenCollisions.has(collisionKeyOf(target)));
      }).map((entry) => entry.meshId));
      const packageOnly = windowArmorEntries.filter((entry) => !yftWindows.has(entry.meshId));
      const glassReport = !windowArmorEntries.length ? "" : `${windowArmorEntries.length} vidro(s) blindado(s) no pacote, ${yftWindows.size} com colisão gravada no YFT.${packageOnly.length ? ` Sem colisão separada no YFT: ${packageOnly.map((entry) => entry.label).join(", ")}. Nesses, a bala pode atravessar no jogo. Se precisar vincular uma colisão específica, use Seleção manual.` : ""}${windowArmorEntries.some((entry) => entry.sharedCollision && yftWindows.has(entry.meshId)) ? " Há vidros dividindo a mesma colisão: ela recebeu o nível mais forte e vale para todos eles." : ""}`;

      const addedMeta: Array<{ entry: ResourceEntry; bytes: Uint8Array }> = [];
      if (vehiclesMeta && !entries.some((entry) => baseName(entry.path).toLowerCase() === "vehicles.meta")) { const bytes = new TextEncoder().encode(vehiclesMeta); addedMeta.push({ entry: { path: metaPath("vehicles.meta"), bytes }, bytes }); }
      // Armor must always leave the exported resource with a complete handling.meta.
      if ((armorEnabled || handlingTyreFlagsPatched) && handlingMeta && !entries.some((entry) => baseName(entry.path).toLowerCase() === "handling.meta")) { const bytes = new TextEncoder().encode(handlingMeta); addedMeta.push({ entry: { path: metaPath("handling.meta"), bytes }, bytes }); }
      built.push(...addedMeta);
      zip.file("ragecore_vehicle_config.json", hasWindowArmor
        ? JSON.stringify({ ...JSON.parse(buildVehicleConfigJson({ model: name, armorLevel, damage, flags: [...effectiveFlags], runtime: runtimeProperties })), windowArmor: windowArmorEntries.map((entry) => ({ label: entry.label, slot: entry.slot, level: entry.level, yftCollision: yftWindows.has(entry.meshId) })) }, null, 2)
        : buildVehicleConfigJson({ model: name, armorLevel, damage, flags: [...effectiveFlags], runtime: runtimeProperties }));
      if (hasWindowArmor) zip.file("ragecore_vehicle_glass_collisions.json", JSON.stringify({
        model: name,
        strategy: "native_16t_122_full_123_only",
        windowsWithoutCollision: packageOnly.map((entry) => ({ label: entry.label, slot: entry.slot, preset: entry.level })),
        assignments: [...buildGlassAssignments.values()].filter((assignment) => writtenCollisions.has(assignment.key)).map((assignment) => {
          const armor = windowArmor.get(assignment.meshId);
          return {
            label: assignment.label,
            sourceFile: assignment.sourceFile,
            physicsLod: assignment.physicsLod,
            childIndex: assignment.childIndex,
            groupIndex: assignment.groupIndex ?? null,
            glassWindowIndex: assignment.glassWindowIndex ?? null,
            preset: armor?.level ?? null,
            physicalCollisionId: assignment.materialId,
            logicalLayerMaterial: armor ? (armor.level === "full" ? 123 : 122) : null,
            collisionLayers: armor ? collisionLayerCountForWindowArmor(armor.level) : null,
            hitsPerLayer: armor ? hitsPerCollisionLayerForWindowArmor(armor.level) : null,
            automaticFlags: armor ? [armor.level === "full" ? "FLAG_HAS_BULLETPROOF_GLASS" : "FLAG_HAS_BULLET_RESISTANT_GLASS"] : [],
          };
        }),
      }, null, 2));
      if (bodyRuntimeEnabled) zip.file("ragecore_vehicle_runtime.lua", buildVehicleRuntimeLua(name, runtimeProperties, armorLevel, runtimeGlassLevel));
      if (windowArmorEntries.length || hasConfiguredTireArmor) {
        zip.file("armor/vehicle_armor.json", serializeWindowArmor(name, windowArmorEntries, tireArmorLevel, perTireArmor, yftWindows));
      }
      if (windowRuntimeEnabled) {
        zip.file("armor/config.lua", buildWindowArmorConfigLua(name, windowArmorEntries, tireArmorLevel, perTireArmor));
        zip.file("armor/client.lua", buildWindowArmorClientLua(name, fullTyresEnabled, finiteTyresEnabled));
      }

      const counted = windowArmorEntries.flatMap((entry) => {
        if (entry.level !== 32 && entry.level !== 64) return [];
        const physical = allMeshes.find((mesh) => { const info = physicsChildInfo(mesh); return info && info.childIndex === entry.childIndex && info.physicsLod === entry.physicsLod && vehicleYftStem(mesh.source?.fileName || "") === vehicleYftStem(entry.sourceFile || ""); });
        const shape = glassPanes.find((pane) => pane.slot === entry.slot);
        const mesh = allMeshes.find((item) => item.id === entry.previewMeshId && !paneMeshes.has(item.id)) || physical;
        if (!shape && !mesh) throw new Error(entry.label + ": não achei a posição deste vidro no modelo para contar os tiros. Use 16T ou Full nele.");
        const min = shape?.min || [Infinity, Infinity, Infinity], max = shape?.max || [-Infinity, -Infinity, -Infinity];
        if (!shape && mesh) for (let i = 0; i < mesh.positions.length; i++) { const a = i % 3, v = mesh.positions[i]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
        return [{ index: entry.nativeWindowIndex ?? smashWindowIndexForSlot(entry.slot), hits: entry.level, min, max }];
      });
      if (counted.length) {
        zip.file("armor/glass_config.lua", buildGlassCounterConfigLua(name, counted));
        zip.file("armor/glass_client.lua", buildGlassCounterClientLua());
        zip.file("armor/glass_server.lua", buildGlassCounterServerLua());
      }
      const context = manifestContext;
      if (context) {
        for (const item of built) { const relative = pathRelativeToResource(item.entry.path, context.root); if (relative === null || !relative || /^fxmanifest\.lua$/i.test(relative)) continue; zip.file(relative, item.bytes); }
        let manifest = sanitizeRageCoreGeneratedScriptsFromManifest(new TextDecoder().decode(context.manifest.bytes));
        if (addedMeta.some((item) => baseName(item.entry.path).toLowerCase() === "vehicles.meta") && !/VEHICLE_METADATA_FILE/i.test(manifest)) manifest += "\ndata_file 'VEHICLE_METADATA_FILE' 'vehicles.meta'\n";
        if ((armorEnabled || handlingTyreFlagsPatched) && handlingMeta && !/HANDLING_FILE/i.test(manifest)) manifest += "\ndata_file 'HANDLING_FILE' 'handling.meta'\n";
        if (bodyRuntimeEnabled) manifest = appendRuntimeToManifest(manifest);
        if (windowRuntimeEnabled) manifest = appendWindowArmorToManifest(manifest);
        if (counted.length) manifest = appendGlassCounterToManifest(manifest);
        zip.file("fxmanifest.lua", manifest);
      } else {
        const normalized: ResourceEntry[] = [];
        for (const item of built) { const target = classifyResourcePath(item.entry.path); zip.file(target, item.bytes); normalized.push({ path: target, bytes: item.bytes }); }
        let manifest = makeFxmanifest(normalized, `RageCore Vehicle Editor · ${name}`);
        if (bodyRuntimeEnabled) manifest = appendRuntimeToManifest(manifest);
        if (windowRuntimeEnabled) manifest = appendWindowArmorToManifest(manifest);
        if (counted.length) manifest = appendGlassCounterToManifest(manifest);
        zip.file("fxmanifest.lua", manifest);
      }

      const tireArmorSummary = TIRE_SLOTS.map((slot) => `${slot}=${String(perTireArmor[slot])}`).join(", ");
      zip.file("RageCore_VEHICLE_EDITOR.txt", `RageCore Vehicle Editor\r\nModel: ${name}\r\nEdited texture sheets: ${editedSheets}\r\nWhole part groups marked: ${hiddenKeys.size}\r\nTriangle islands marked: ${islandMarks.size}\r\nMarked island triangles: ${[...islandMarks.values()].reduce((sum, mark) => sum + mark.triangleCount, 0)}\r\nDisabled LODs: ${[...disabledLods].join(", ") || "none"}\r\nTexture cap: ${textureCap || "original"}\r\nRebuilt YFTs: ${rebuiltYfts}\r\nRebuilt YTDs: ${rebuiltYtds}\r\nArmor/meta edits: ${armorEnabled ? "yes" : "no"}\r\nArmor preset: ${armorLevel}\r\nGlass meta level: ${glassLevel}\r\nIndividual window armor: ${windowArmorEntries.length}${glassReport ? `\r\nVidros: ${glassReport}` : ""}\r\nGlass collision assignments: ${writtenCollisions.size}\r\nGlass YFTs patched: ${glassPatchedYfts}\r\nGlass material records patched: ${glassPatchedMaterials}\r\nGlass material flags patched: ${glassPatchedFlags}\r\nGlass groups validated: ${glassValidatedGroups}\r\nGlass group references visited: ${glassPatchedGroups}\r\nGlass health groups patched: ${glassPatchedHealth}\r\nHandling ID: ${handlingId}\r\nHandling source: ${(armorEnabled || handlingTyreFlagsPatched) ? handlingPatch.source : "unchanged"}\r\nHandling generated: ${(armorEnabled || handlingTyreFlagsPatched) ? (handlingPatch.generated ? "yes" : "no") : "no"}\r\nBody runtime: ${bodyRuntimeEnabled ? "yes" : "no"}\r\nPer-window glass / tyre runtime: ${windowRuntimeEnabled ? "yes (glass: 16T=122, FULL=123; tyres isolated client-side, no weaponDamageEvent cancellation)" : "no"}\r\nTyre armor: ${tireArmorSummary}\r\nHandling tyre flags: ${fullTyresEnabled ? (handlingTyreFlagsPatched ? "FULL bits applied (0x02000000 + 0x40000000)" : "FULL runtime fallback only") : finiteTyresEnabled ? (handlingTyreFlagsPatched ? "FULL-only bits removed for finite 16T" : "16T runtime finite") : "original"}\r\n\r\nSmart 1-Click removals are physically removed from rebuilt YFT index buffers. Unknown vehicles.meta flags are preserved.\r\n`);
      await downloadBlobWithCredits(await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 7 } }), `${safeName(name)}_ragecore_vehicle_editor.zip`, "vehicle");
      const handlingNotice = armorEnabled
        ? handlingPatch.source === "original"
          ? ` · handling ${handlingId} preservado e blindado`
          : handlingPatch.source === "cloned"
            ? ` · handling ${handlingId} gerado a partir de um CHandlingData completo do resource e blindado`
            : ` · handling ${handlingId} completo gerado pelo RageCore e blindado`
        : "";
      setNotice(`Export concluído · ${editedSheets} sheet(s) editada(s), ${rebuiltYfts} YFT e ${rebuiltYtds} YTD reconstruído(s)${handlingNotice}.${glassReport ? " " + glassReport : ""}`);
    } catch (error) { setNotice(error instanceof Error ? `Falha no export: ${error.message}` : "Falha ao exportar Vehicle Editor."); }
  };

  const selectedSet = selectedParts.size ? selectedParts : (selectedPart ? new Set([selectedPart]) : undefined);
  const armorSelectedPreviewIds = new Set<string>();
  for (const id of armorSelection) { const preview = armorWindowById.get(id)?.previewMeshId; if (preview) armorSelectedPreviewIds.add(preview); }
  const glassSelectedSet = armorSelectedPreviewIds.size ? armorSelectedPreviewIds : undefined;
  const removalSelectedIds = hidden.size ? hidden : undefined;
  const islandCountByMesh = useMemo(() => {
    const counts = new Map<string, number>();
    islandMarks.forEach((mark) => counts.set(mark.meshId, (counts.get(mark.meshId) || 0) + 1));
    return counts;
  }, [islandMarks]);
  const baseViewportHidden = new Set([...hidden, ...viewportHidden]);
  const previewHidden = isolatePart && selectedSet?.size
    ? new Set([...baseViewportHidden, ...meshes.filter((mesh) => !selectedSet.has(mesh.id)).map((mesh) => mesh.id)])
    : baseViewportHidden;
  const armorPreviewHidden = isolateArmorSelection && glassSelectedSet?.size
    ? new Set([...baseViewportHidden, ...meshes.filter((mesh) => !glassSelectedSet.has(mesh.id)).map((mesh) => mesh.id)])
    : baseViewportHidden;
  const selectedTriangles = selectedPartMesh ? Math.floor(selectedPartMesh.indices.length / 3) : 0;
  const canEditPart = Boolean(selectedPartMesh && selectedPartTexture);
  const canEditCurrent = uvMode === "part" ? canEditPart : uvMode === "body" ? organizedTextureGroups.length > 0 : Boolean(selectedTexture);

  const aside = <div className="vehicle-side v821-side">
    <section className="v821-summary">
      <button className="tool-primary" onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> {meshes.length ? "Trocar veículo" : "Abrir veículo"}</button>
      <div className="v821-kpis"><span><b>{meshes.length}</b><small>peças</small></span><span><b>{editableTextures.length}</b><small>texturas</small></span><span><b>{sourceFiles.length ? readableBytes(sourceFiles.reduce((sum, file) => sum + file.size, 0)) : "0 B"}</b><small>pacote</small></span></div>
      <div className="v823-project-actions"><button disabled={!historyRef.current.canUndo} data-history-revision={historyRevision} onClick={undoProject} title="Ctrl+Z"><Undo2 size={12}/> Desfazer</button><button disabled={!historyRef.current.canRedo} onClick={redoProject} title="Ctrl+Shift+Z"><Redo2 size={12}/> Refazer</button><button onClick={saveProjectFile}><Save size={12}/> Salvar projeto</button><button onClick={() => projectInputRef.current?.click()}><Archive size={12}/> Reabrir</button></div>
    </section>

    {tab === "visual" && <section className="v821-panel">
      <div className="v821-section-head"><div><h3>Texture lab</h3><small>Selecione uma peça clicando no carro.</small></div></div>
      {selectedPartMesh ? <div className="v821-selected-card"><strong>{selectedPartMesh.name || "Peça"}</strong><span>{selectedPartMesh.materialName || "material"}</span><small>{selectedTriangles.toLocaleString("pt-BR")} tris · {selectedPartTexture?.name || "sem diffuse"}</small></div> : <div className="v821-empty-card">Clique em uma peça do veículo.</div>}
      <label className="tool-check"><input type="checkbox" checked={isolatePart} disabled={!selectedPart} onChange={(event) => setIsolatePart(event.target.checked)}/> Isolar peça selecionada</label>
      <div className="v821-segmented three">
        <button className={uvMode === "part" ? "active" : ""} disabled={!canEditPart} onClick={() => changeUvMode("part")}>Peça</button>
        <button className={uvMode === "body" ? "active" : ""} disabled={!smartMeshes.length} onClick={() => changeUvMode("body")}>Carro</button>
        <button className={uvMode === "raw" ? "active" : ""} disabled={!selectedTexture} onClick={() => changeUvMode("raw")}>YTD</button>
      </div>
      <button className={`v821-editor-toggle ${texturePanelOpen ? "active" : ""}`} disabled={!canEditCurrent} onClick={() => setTexturePanelOpen((value) => !value)}><Paintbrush size={14}/>{texturePanelOpen ? "Fechar editor UV" : "Abrir editor UV"}</button>
      {texturePanelOpen && <div className="v821-quick-actions">
        <div className="v85-color-row"><input type="color" value={vehicleColor} onChange={(event) => setVehicleColor(event.target.value)}/><button disabled={!canEditCurrent} onClick={() => workbenchRef.current?.addSolidColor(vehicleColor, .82, "multiply", uvMode === "raw" ? paintMeshes : undefined)}><Palette size={13}/> Camada de cor</button></div>
        <button disabled={!canEditCurrent} onClick={() => artworkRef.current?.click()}><ImagePlus size={13}/> Adicionar PNG / logo</button>
        {uvMode === "raw" && <button disabled={!selectedTexture} onClick={() => replaceTextureRef.current?.click()}><FileImage size={13}/> Substituir texture sheet</button>}
      </div>}
      <div className="v821-info-line"><span>Complexidade UV</span><b>{uvMessiness}/100</b></div>
    </section>}

    {tab === "inspect" && <section className="v821-panel v823-inspector-panel">
      <div className="v821-section-head"><div><h3>Peças do carro</h3><small>Clique no carro ou na lista.</small></div><b>{selectedParts.size || 0}</b></div>
      <div className="v823-analysis-kpis"><span><b>{vehicleAnalysis.wheels.length}</b><small>rodas detectadas</small></span><span><b>{vehicleAnalysis.windows.length}</b><small>vidros detectados</small></span></div>
      <div className="tool-search"><Search size={13}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar peça…"/></div>
      <div className="v823-hierarchy"><div className="v823-tree-root"><CarFront size={12}/><b>{name}</b></div>{vehicleAnalysis.parts.filter((part) => `${part.name} ${part.mesh.materialName} ${part.effectiveType}`.toLowerCase().includes(query.toLowerCase())).slice(0, 160).map((part) => <button key={part.meshId} className={selectedParts.has(part.meshId) ? "active" : ""} onClick={(event) => selectPart(part.meshId, { additive: event.ctrlKey || event.metaKey, range: event.shiftKey })}><span><i data-type={part.effectiveType}/><b>{part.name}</b><small>{PART_TYPE_LABELS[part.effectiveType]} · {part.confidence}%</small></span>{viewportHidden.has(part.meshId) ? <EyeOff size={11}/> : <Eye size={11}/>}</button>)}</div>
      {selectedPartAnalysis ? <div className="v823-object-card">
        <div><strong>{selectedPartAnalysis.name}</strong><em>{PART_TYPE_LABELS[selectedPartAnalysis.effectiveType]}</em></div>
        <dl><dt>Material</dt><dd>{selectedPartAnalysis.mesh.materialName || "—"}</dd><dt>Grupo</dt><dd>{selectedPartAnalysis.parentLabel}</dd><dt>Arquivo</dt><dd>{selectedPartAnalysis.sourceFile}</dd><dt>Vértices</dt><dd>{selectedPartAnalysis.vertices.toLocaleString("pt-BR")}</dd><dt>Triângulos</dt><dd>{selectedPartAnalysis.triangles.toLocaleString("pt-BR")}</dd><dt>Dimensões</dt><dd>{selectedPartAnalysis.bounds.size.map((value) => value.toFixed(3)).join(" × ")}</dd><dt>Posição</dt><dd>{selectedPartAnalysis.bounds.center.map((value) => value.toFixed(3)).join(", ")}</dd></dl>
        <label className="tool-field">Classificar como<select value={manualClassifications.get(selectedPartAnalysis.meshId) || "auto"} onChange={(event) => classifySelectedPart(event.target.value as VehiclePartType)}>{(Object.keys(PART_TYPE_LABELS) as VehiclePartType[]).map((type) => <option key={type} value={type}>{PART_TYPE_LABELS[type]}</option>)}</select></label>
        <small>{selectedPartAnalysis.evidence.join(" · ") || "Classificação manual"}</small>
        <div className="v823-object-actions"><button onClick={() => issueCameraCommand("focus")}><Focus size={12}/> Focar</button><button onClick={hideSelectedInViewport}><EyeOff size={12}/> Ocultar</button><button onClick={showAllInViewport}><Eye size={12}/> Mostrar tudo</button></div>
      </div> : <div className="v821-empty-card">Selecione uma peça na árvore ou diretamente no veículo.</div>}
      <details className="v821-details" open><summary>Rodas ({vehicleAnalysis.wheels.length})</summary><div className="v823-wheel-list">{vehicleAnalysis.wheels.length ? vehicleAnalysis.wheels.map((wheel) => <button key={wheel.meshId} onClick={() => selectPart(wheel.meshId)}><span><b>{wheel.slot.replace("_", " ")}</b><small>{wheel.label}</small></span><em>R {wheel.radius.toFixed(2)} · W {wheel.width.toFixed(2)}</em></button>) : <small>Nenhuma roda separada foi identificada. Use classificação manual se o mod usa nomes totalmente genéricos.</small>}</div></details>
    </section>}

    {tab === "parts" && <section className="v821-panel v821-removal-panel">
      <div className="v821-section-head"><div><h3>Remover peças / logos</h3><small>Clique no 3D e a parte some. Para voltar, use a lista abaixo ou Desfazer.</small></div><b>{hidden.size + islandMarks.size}</b></div>
      <div className="v821-segmented"><button className={removalMode === "smart" ? "active" : ""} onClick={() => setRemovalMode("smart")}>Logo / ilha</button><button className={removalMode === "whole" ? "active" : ""} onClick={() => setRemovalMode("whole")}>Peça inteira</button></div>
      <div className="v821-removal-kpis"><span><b>{hidden.size}</b><small>peças</small></span><span><b>{islandMarks.size}</b><small>ilhas</small></span></div>
      {islandBusy && <div className="v819-island-busy"><LoaderCircle className="spin" size={13}/> analisando geometria…</div>}
      <div className="tool-search"><Search size={13}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar peça…"/></div>
      <div className="v821-parts-list">{filteredParts.slice(0, 70).map((mesh) => { const islands = islandCountByMesh.get(mesh.id) || 0; const whole = hidden.has(mesh.id); return <button key={mesh.id} className={`${whole ? "removed" : ""} ${islands ? "partial" : ""}`} onClick={() => toggleWholeRemoval(mesh.id)}><span><b>{mesh.name}</b><small>{mesh.materialName}</small></span><em>{whole ? "REMOVER" : islands ? `${islands} ilha(s)` : ""}</em></button>; })}</div>
      <label className="v80-rights"><input type="checkbox" checked={ghost} onChange={(event) => setGhost(event.target.checked)}/> Só destacar o que vai sair</label>
      {hidden.size + islandMarks.size > 0 && <div className="removed"><b>Removidos</b>{meshes.filter((mesh) => hidden.has(mesh.id)).map((mesh) => <button key={mesh.id} onClick={() => toggleWholeRemoval(mesh.id)}><span>{mesh.materialName || mesh.name}</span><em>Restaurar</em></button>)}{[...islandMarks].map(([key, mark]) => <button key={key} onClick={() => { recordHistory(); setIslandMarks((current) => { const next = new Map(current); next.delete(key); return next; }); }}><span>{meshes.find((mesh) => mesh.id === mark.meshId)?.materialName || "Parte"}, {mark.faces.length} faces</span><em>Restaurar</em></button>)}</div>}
      <button onClick={clearRemovalMarks} disabled={!hidden.size && !islandMarks.size}>Restaurar tudo</button>
      <small className="v821-help">O RageCore replica a remoção nas versões base, _hi e LODs equivalentes antes de reconstruir o YFT.</small>
    </section>}

    {tab === "armor" && <section className="v821-panel v821-armor-panel">
      <div className="v821-section-head"><div><h3>Blindagem dos vidros</h3><small>Clique nos vidros no 3D. O que ficar azul está marcado.</small></div>{(armorEnabled || windowArmor.size > 0) && <span className="v821-live-dot">Ativo</span>}</div>
      <div className="v823-armor-kpis"><span><b>{armorWindows.length}</b><small>vidros</small></span><span><b>{armorSelection.size}</b><small>selecionados</small></span><span><b>{windowArmor.size}</b><small>blindados</small></span></div>
      <div className="v823-window-actions v8265-window-actions"><button onClick={selectAllDetectedWindows}><Check size={12}/> Selecionar todos</button><button onClick={() => setArmorSelection(new Set())}>Desmarcar</button><button className={isolateArmorSelection ? "active" : ""} disabled={!glassSelectedSet?.size} onClick={() => setIsolateArmorSelection((value) => !value)}><Focus size={12}/> Isolar</button><button className={manualGlassMode ? "active" : ""} onClick={() => setManualGlassMode((value) => !value)}><SlidersHorizontal size={12}/> Seleção manual</button></div>
      <small className="v821-help">Clique no vidro e escolha o nível. <b>Seleção manual</b> é só para um vidro que não aceita clique.</small>
      <div className="v821-field-label">{armorSelection.size ? "Nível para " + armorSelection.size + " vidro(s)" : "Escolha um vidro para liberar os níveis"}</div>
      <div className="v823-shot-levels">{(["none", 16, 32, 64, "full"] as Array<WindowArmorLevel | "none">).map((level) => <button key={level} disabled={!armorSelection.size} onClick={() => level === "none" ? removeWindowArmorFromSelection() : applyWindowArmorToSelection(level)}><Shield size={14}/><b>{level === "none" ? "Original" : level === "full" ? "Full blindagem" : level + "T"}</b><small>{level === "none" ? "Sem blindagem" : level === "full" ? "Não quebra" : "Quebra após " + level + " tiros"}</small></button>)}</div>
      <div className="v823-window-list">{armorWindows.length ? armorWindows.map((window) => { const armor = windowArmor.get(window.id); return <label key={window.id} className={`${armorSelection.has(window.id) ? "selected" : ""} ${armor ? "armored" : ""}`}><input type="checkbox" checked={armorSelection.has(window.id)} onChange={() => toggleArmorWindow(window.id)}/><span><b>{window.label}</b><small>{window.detection === "manual" ? "ligado à mão" : window.shared ? "colisão dividida com outra peça" : window.detection === "mapped" ? "ligado pela posição" : window.detection === "visual" ? "sem colisão separada no YFT" : "colisão encontrada"}</small></span><em>{armor ? <><Shield size={11}/>{windowArmorLabel(armor.level)}</> : "Sem blindagem"}</em></label>; }) : <div className="v821-empty-card"><b>Nenhum vidro foi achado.</b><small>O carro não tem malha de vidro separada. Em Seleção manual ainda dá para escolher a colisão.</small></div>}</div>
      {manualGlassMode && <div className="v8265-manual-glass"><div className="v821-field-label">Escolha manual, quando a detecção não achar o vidro</div><label className="tool-field">Vidro / eWindowId<select value={manualGlassSlot} onChange={(event) => setManualGlassSlot(event.target.value as VehicleWindowSlot)}>{WINDOW_SLOTS.map((slot) => <option key={slot} value={slot}>{WINDOW_SLOT_LABELS[slot]} · Native {smashWindowIndexForSlot(slot)}</option>)}</select></label><label className="tool-field">PhysicsChild<select value={manualGlassChildKey} onChange={(event) => setManualGlassChildKey(event.target.value)}><option value="">Selecione…</option>{rankedManualGlassCandidates.map((candidate) => <option key={candidate.key} value={candidate.key} disabled={Boolean(candidate.usedBySlot && candidate.usedBySlot !== manualGlassSlot)}> {candidate.sourceFile} · LOD {candidate.binding.physicsLod} · child {candidate.binding.childIndex + 1} · group {candidate.binding.groupIndex}{candidate.binding.groupName ? ` · ${candidate.binding.groupName}` : ""}{candidate.binding.validGlassBinding ? " · vidro detectado" : candidate.binding.hasVehicleGlassMaterial ? " · material 120-123" : " · sem metadata de vidro"}{candidate.usedBySlot && candidate.usedBySlot !== manualGlassSlot ? ` · usado por ${WINDOW_SLOT_LABELS[candidate.usedBySlot]}` : ""}</option>)}</select></label><small className="v821-help">Peça visual clicada: <b>{selectedPart ? (meshes.find((mesh) => mesh.id === selectedPart)?.name || selectedPart) : "nenhuma"}</b>. O modo manual não converte o carro inteiro: somente o child escolhido é autorizado no export.</small><button className="tool-secondary" disabled={!manualGlassChildKey} onClick={bindManualGlassWindow}><Check size={13}/> Vincular este vidro e selecionar</button>{manualGlassBindings.size > 0 && <div className="v8265-manual-list">{[...manualGlassBindings.values()].map((binding) => <div key={binding.slot}><span><b>{WINDOW_SLOT_LABELS[binding.slot]}</b><small>LOD {binding.physicsLod} · child {binding.childIndex + 1}{binding.groupIndex !== undefined ? ` · group ${binding.groupIndex}` : ""}</small></span><button onClick={() => removeManualGlassBinding(binding.slot)}><Trash2 size={12}/></button></div>)}</div>}</div>}
      <label className="tool-field">Visual do vidro blindado<select value={armorVisual} onChange={(event) => applyArmorVisualToSelection(event.target.value as ArmorGlassVisual)}><option value="original">Manter original</option><option value="light">Leve tonalização no editor</option><option value="dark">Escurecido no editor</option></select></label>
      <button className="tool-secondary" disabled={!armorSelection.size} onClick={removeWindowArmorFromSelection}><Trash2 size={13}/> Remover blindagem selecionada</button>
      {windowArmorEntries.length > 0 && <div className="v823-armor-status">{windowArmorEntries.map((entry) => <button key={entry.meshId} onClick={() => toggleArmorWindow(entry.meshId)}><span><Shield size={11}/><b>{entry.label}</b></span><em>{windowArmorLabel(entry.level)}</em></button>)}</div>}
      <small className="v821-help"><b>16T</b> e <b>Full</b> ficam gravados na colisão do YFT, quando o vidro tem uma. <b>32T</b> e <b>64T</b> levam junto um contador de tiros no servidor, que precisa de OneSync.</small>

      <details className="v821-details"><summary>Pneus / tanque</summary>
        <small className="v821-help">Esses presets afetam <b>somente os pneus</b>. Eles não alteram vidro, collision de vidro, carroceria ou o preset selecionado acima.</small>
        <div className="v821-armor-presets">
          {(["none", 16, 32, 64, "full"] as TireArmorLevel[]).map((level) => <button key={level} className={TIRE_SLOTS.every((slot) => perTireArmor[slot] === level) ? "active" : ""} onClick={() => setAllTireArmor(level)}><b>{level === "none" ? "Original" : level === "full" ? "Full" : level + "T"}</b><small>{level === "none" ? "Sem blindagem" : level === "full" ? "Não fura" : level + " tiros por pneu"}</small></button>)}
        </div>
        <div className="v821-property-grid"><label className={runtimeProperties.reinforcedFuelTank ? "active" : ""}><input type="checkbox" checked={runtimeProperties.reinforcedFuelTank} onChange={(event) => { recordHistory(); setArmorEnabled(true); setRuntimeProperties((current) => ({ ...current, reinforcedFuelTank: event.target.checked })); }}/><span><b>Tanque reforçado</b><small>Independente dos pneus e vidros</small></span></label></div>
      </details>
      <details className="v821-details"><summary>Automação da blindagem</summary><div className="v822-glass-box"><small className="v821-help">O material de colisão e as flags do vehicles.meta são escolhidos na exportação.</small>{glassAssignments.size > 0 && <div className="v822-glass-list">{[...glassAssignments.values()].map((assignment) => { const armor = windowArmor.get(assignment.meshId); return <div key={assignment.key}><span><b>{assignment.label}</b><small>COL child {assignment.childIndex + 1} · automático</small></span><em>{armor ? collisionMaterialForWindowArmor(armor.level) + " · " + windowArmorLabel(armor.level) : ""}</em></div>; })}</div>}</div></details>
    </section>}

    {tab === "optimise" && <section className="v821-panel"><div className="v821-section-head"><div><h3>Otimização</h3><small>Ajustes leves, sem alterar o visual por padrão.</small></div></div><label className="tool-field">Limite de textura<select value={textureCap} onChange={(event) => { recordHistory(); setTextureCap(Number(event.target.value)); }}><option value={0}>Original</option><option value={4096}>4096</option><option value={2048}>2048</option><option value={1024}>1024</option><option value={512}>512</option></select></label><small>{texturesToShrink.length} textura(s) serão reduzidas.</small><div className="v85-lod-list">{lods.map((lod) => <label key={lod}><input type="checkbox" checked={!disabledLods.has(lod)} onChange={() => toggleLod(lod)}/> LOD {lod}<span>{allMeshes.filter((mesh) => mesh.lod === lod).length}</span></label>)}</div></section>}

    {tab === "export" && <section className="v821-panel"><div className="v821-section-head"><div><h3>Exportar veículo</h3><small>Conferência antes de gerar o ZIP.</small></div></div><div className="v823-validation"><span className="ok"><Check size={11}/> Veículo <b>{name}</b></span><span className={vehicleAnalysis.wheels.length >= 4 ? "ok" : "warn"}>{vehicleAnalysis.wheels.length >= 4 ? <Check size={11}/> : "!"} Rodas detectadas <b>{vehicleAnalysis.wheels.length}</b></span><span className={vehicleAnalysis.windows.length ? "ok" : "warn"}>{vehicleAnalysis.windows.length ? <Check size={11}/> : "!"} Malhas de vidro <b>{vehicleAnalysis.windows.length}</b></span><span className={windowArmorValidation.valid ? "ok" : "error"}>{windowArmorValidation.valid ? <Check size={11}/> : "×"} Vidros blindados <b>{windowArmorEntries.length}</b></span><span className="ok"><Check size={11}/> Materiais / texturas <b>{textures.length}</b></span></div><div className="v821-export-summary"><span>Remoções <b>{hidden.size + islandMarks.size}</b></span><span>Carroceria <b>{armorEnabled ? ARMOR_PRESETS[armorLevel].shortLabel : "original"}</b></span><span>Vidros individuais <b>{windowArmorEntries.length}</b></span><span>Colisões no YFT <b>{glassAssignments.size}</b></span></div>{windowArmorValidation.warnings.map((warning) => <small className="v823-warning" key={warning}>{warning}</small>)}<label className="v80-rights"><input type="checkbox" checked={rights} onChange={(event) => setRights(event.target.checked)}/> Confirmo que tenho autorização para editar este asset.</label><button className="tool-primary" disabled={!rights || !windowArmorValidation.valid} onClick={() => void build()}><Download size={14}/> Reconstruir e exportar resource</button><small className="v821-help">Preserva YFT/YTD, rodas, UVs e metas originais. Adiciona apenas alterações confirmadas e o runtime necessário.</small></section>}
  </div>;

  return <ToolShell title="VEHICLE EDITOR" badge="LIVE" onBack={onBack} aside={aside}>
    <input ref={inputRef} hidden type="file" multiple accept=".zip,.rar,.7z,.oiv,.rpf,.yft,.ytd,.ydr,.ydd,.meta,.xml" onChange={(event) => { const selected = event.target.files ? Array.from(event.target.files) : []; if (selected.length) void load(selected); event.currentTarget.value = ""; }}/>
    <input ref={artworkRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) workbenchRef.current?.importImage(file); event.currentTarget.value = ""; }}/>
    <input ref={replaceTextureRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { const file = event.target.files?.[0]; if (file && uvMode === "raw") workbenchRef.current?.replaceBaseImage(file); event.currentTarget.value = ""; }}/>
    <input ref={projectInputRef} hidden type="file" accept=".json,.ragecore-vehicle.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importProjectFile(file); event.currentTarget.value = ""; }}/>
    {!meshes.length ? <button className="tool-drop-large" onClick={() => inputRef.current?.click()} disabled={loading}>{loading ? <ThoughtLine working label="Lendo veículo…" steps={["Identificando YFT principal", "Lendo YTD e metas", "Montando preview 3D"]} fontSize={12} showTimer/> : <><CarFront size={28}/><strong>Carregue um veículo</strong><span>ZIP addon ou YFT + YTD + metas</span><b>{notice}</b></>}</button> : <div className="v821-workspace">
      <header className="v821-tabs">
        <nav><button className={tab === "inspect" ? "active" : ""} onClick={() => switchTab("inspect")}><Boxes size={14}/> Estrutura</button><button className={tab === "parts" ? "active" : ""} onClick={() => switchTab("parts")}><Trash2 size={14}/> Remover</button><button className={tab === "armor" ? "active" : ""} onClick={() => switchTab("armor")}><Shield size={14}/> Blindagem</button><button className={tab === "optimise" ? "active" : ""} onClick={() => switchTab("optimise")}><SlidersHorizontal size={14}/> Otimizar</button><button className={tab === "export" ? "active" : ""} onClick={() => switchTab("export")}><Archive size={14}/> Exportar</button></nav>
        <div className="v821-tabs-right"><span>{name}</span></div>
      </header>
      <div className="v823-viewport-toolbar"><div className="v823-view-modes">{(["solid", "textured", "wireframe", "xray"] as const).map((mode) => <button key={mode} className={previewMode === mode ? "active" : ""} onClick={() => setPreviewMode(mode)}>{mode === "textured" ? "Textura" : mode === "wireframe" ? "Wireframe" : mode === "xray" ? "X-Ray" : "Sólido"}</button>)}</div><div className="v823-camera-actions"><button onClick={() => issueCameraCommand("focus")} title="F"><Focus size={12}/></button><button onClick={() => issueCameraCommand("front")}>Frente</button><button onClick={() => issueCameraCommand("rear")}>Trás</button><button onClick={() => issueCameraCommand("left")}>Esq.</button><button onClick={() => issueCameraCommand("right")}>Dir.</button><button onClick={() => issueCameraCommand("top")}>Topo</button><button onClick={() => issueCameraCommand("reset")}><RotateCcw size={12}/></button></div><div className="v823-display-actions"><label><input type="checkbox" checked={showGrid} onChange={(event) => setShowGrid(event.target.checked)}/> Grid</label><label><input type="checkbox" checked={showBoundingBoxes} onChange={(event) => setShowBoundingBoxes(event.target.checked)}/> Bounds</label><label><input type="checkbox" checked={showPivots} onChange={(event) => setShowPivots(event.target.checked)}/> Pivôs</label><select value={viewportQuality} onChange={(event) => setViewportQuality(event.target.value as ViewportQuality)}><option value="performance">Performance</option><option value="balanced">Balanced</option><option value="high">High</option></select><select value={maxFps} onChange={(event) => setMaxFps(Number(event.target.value) as 30 | 60 | 0)}><option value={30}>30 FPS</option><option value={60}>60 FPS</option><option value={0}>Livre</option></select></div></div>
      {tab === "visual" ? <div className={`v821-visual ${texturePanelOpen ? "editing" : ""}`}>
        <div className="v821-preview"><ModelPreview meshes={meshes} textures={textures} hiddenIds={previewHidden} selectedIds={selectedSet} armoredIds={armoredMeshIds} armorVisuals={armoredVisuals} onPick={selectPart} framing="vehicle" blenderSolid={previewMode === "solid"} wireframe={previewMode === "wireframe"} xray={previewMode === "xray"} showGrid={showGrid} showBoundingBoxes={showBoundingBoxes} showPivots={showPivots} cameraCommand={cameraCommand} cameraMemory={cameraMemoryRef} viewportQuality={viewportQuality} maxFps={maxFps} liveTextureCanvases={previewMode === "textured" && uvMode !== "raw" ? smartLiveCanvases : undefined} liveTextureCanvas={previewMode === "textured" && uvMode === "raw" ? liveCanvas : undefined} liveTextureName={previewMode === "textured" && uvMode === "raw" ? selectedTexture?.name : undefined} liveTextureRevision={liveTextureRevision} textureDomain="vehicle" paintOn3d={previewMode === "textured" && uvMode === "raw" && paintOn3d} onSurfaceUv={previewMode === "textured" && uvMode === "raw" ? ((u, v, phase) => workbenchRef.current?.applyUv(u, v, phase)) : undefined} selectionTint/><div className="v821-preview-note">{notice}</div></div>
        {texturePanelOpen && <div className="v821-texture-editor">{uvMode !== "raw" ? <TextureWorkbench key={`${uvMode}:${name}:${selectedPart || "body"}:${organizedMeshes.length}`} ref={workbenchRef} meshes={[]} title={uvMode === "part" ? `UV organizado · ${selectedPartMesh?.name || "peça"}` : "UV organizado · carroceria"} guideCanvas={smartGuide} transparentBase onComposite={handleSmartComposite} compositeThrottleMs={uvMode === "part" ? 80 : 180}/> : <TextureWorkbench key={`raw:${selectedTexture?.sourceFileName || "ytd"}:${selectedTexture?.name || "none"}:${selectedPart || "sheet"}`} ref={workbenchRef} baseTexture={selectedTexture} meshes={paintMeshes} title={selectedPartMesh ? `Textura real · ${selectedPartMesh.name}` : "Textura real do YTD"} liveCanvas={liveCanvas} initialDocument={selectedTexture ? textureDocsRef.current.get(textureDocKey(selectedTexture)) || null : null} onComposite={handleRawComposite} compositeThrottleMs={70}/>}</div>}
      </div> : <div className="v821-full-preview"><ModelPreview meshes={meshes} textures={textures} removedFaces={tab === "parts" && ghost ? undefined : selectedFacesForPreview} hiddenIds={tab === "parts" && ghost ? viewportHidden : tab === "armor" ? armorPreviewHidden : baseViewportHidden} selectedIds={tab === "parts" ? removalSelectedIds : tab === "inspect" ? selectedSet : undefined} armoredIds={new Set([...armoredMeshIds].filter((id) => !paneMeshes.has(id)))} tintFaces={paneFaces(new Set([...windowArmor.keys()].filter((id) => tab !== "armor" || !armorSelection.has(id))))} armorVisuals={armoredVisuals} selectedFaces={tab === "parts" && ghost ? selectedFacesForPreview : tab === "armor" ? selectedPaneFaces : undefined} selectedFacesColor={tab === "armor" ? 0x2f6bff : undefined} pickFirst={tab === "armor" ? isGlassFace : undefined} onPick={tab === "parts" ? toggleSmartRemoval : tab === "armor" ? selectGlassForArmor : tab === "inspect" ? selectPart : undefined} framing="vehicle" blenderSolid={previewMode === "solid"} wireframe={previewMode === "wireframe"} xray={previewMode === "xray"} showGrid={showGrid} showBoundingBoxes={showBoundingBoxes} showPivots={showPivots} cameraCommand={cameraCommand} cameraMemory={cameraMemoryRef} viewportQuality={viewportQuality} maxFps={maxFps} textureDomain="vehicle"/><div className="v821-preview-note">{tab === "parts" ? `${removalMode === "smart" ? "Logo/ilha" : "Peça inteira"}: clique no carro para marcar ou restaurar.` : tab === "armor" ? `${armorSelection.size} vidro(s) selecionado(s) · ${windowArmor.size} com blindagem. ${notice}` : tab === "inspect" ? "Clique para selecionar · Ctrl+clique adiciona/remove da seleção · F foca." : notice}</div></div>}
    </div>}
  </ToolShell>;

}
