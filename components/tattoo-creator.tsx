"use client";

import { downloadBlobWithCredits } from "@/lib/credits/client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { deflateSync, inflateSync } from "fflate";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import {
  Box,
  Download,
  Eye,
  FlipHorizontal2,
  LoaderCircle,
  MousePointer2,
  RotateCcw,
  Scan,
  Trash2,
  UploadCloud,
  UserRound,
  UsersRound,
} from "lucide-react";

import { useAtlasLanguage } from "./language-provider";
import { usePerformanceMode } from "./use-performance-mode";

type Gender = "male" | "female";
type GenderTarget = Gender | "both";
type Zone = "torso" | "head" | "left_arm" | "right_arm" | "left_leg" | "right_leg";
type ViewPreset = "front" | "back" | "left" | "right";

type TattooTransform = {
  // uvX/uvY are GTA PedDecorationCollection coordinates used in the XML.
  uvX: number;
  uvY: number;
  // The OBJ diffuse UV is a different coordinate space. Keep it only for
  // painting the local 3D preview so preview placement never leaks into XML.
  previewUvX?: number;
  previewUvY?: number;
  // Local-space surface anchor captured by the raycast. Useful for diagnostics
  // and for recalibrating projects without losing the clicked body position.
  surfaceX?: number;
  surfaceY?: number;
  surfaceZ?: number;
  surfaceNx?: number;
  surfaceNy?: number;
  surfaceNz?: number;
  previewMeshName?: string;
  facing?: ViewPreset;
  width: number;
  height: number;
  rotation: number;
  placed: boolean;
};

type TattooItem = {
  id: string;
  file: File;
  url: string;
  name: string;
  shopName: string;
  target: GenderTarget;
  zone: Zone;
  male: TattooTransform;
  female: TattooTransform;
  imageAspect: number;
  aspectLocked: boolean;
  opacity: number;
  mirror: boolean;
  tintEnabled: boolean;
  tintColor: string;
  placed: boolean;
};

type BodyCanvasProps = {
  gender: Gender;
  tattoos: TattooItem[];
  selectedId: string;
  focusZone: Zone;
  view: ViewPreset;
  placementMode: boolean;
  onPlaced: (placement: {
    uvX: number;
    uvY: number;
    previewUvX: number;
    previewUvY: number;
    surfaceX: number;
    surfaceY: number;
    surfaceZ: number;
    surfaceNx: number;
    surfaceNy: number;
    surfaceNz: number;
    previewMeshName: string;
    facing: ViewPreset;
    zone: Zone;
  }) => void;
  onReadyChange: (ready: boolean) => void;
  onUvPreviewChange: (previews: Partial<Record<Zone, string>>) => void;
};

const BODY_MODELS: Record<Gender, string> = {
  male: "/models/atlas-male-body.obj",
  female: "/models/atlas-female-body.obj",
};

const GTA_ZONES: Record<Zone, string> = {
  torso: "ZONE_TORSO",
  head: "ZONE_HEAD",
  left_arm: "ZONE_LEFT_ARM",
  right_arm: "ZONE_RIGHT_ARM",
  left_leg: "ZONE_LEFT_LEG",
  right_leg: "ZONE_RIGHT_LEG",
};

const zoneLabelsPt: Record<Zone, string> = {
  torso: "Torso",
  head: "Cabeça",
  left_arm: "Braço esquerdo",
  right_arm: "Braço direito",
  left_leg: "Perna esquerda",
  right_leg: "Perna direita",
};

const zoneFocus: Record<Zone, { y: number; distance: number; x?: number }> = {
  head: { y: 1.30, distance: 3.1 },
  torso: { y: 0.45, distance: 3.7 },
  left_arm: { y: 0.35, distance: 3.55, x: -0.55 },
  right_arm: { y: 0.35, distance: 3.55, x: 0.55 },
  left_leg: { y: -0.72, distance: 3.75, x: -0.2 },
  right_leg: { y: -0.72, distance: 3.75, x: 0.2 },
};

const SKIN_SIZE = 384;
const TATTOO_TEXTURE_SIZE = 512;
const PREVIEW_SCALE = 2.55;
const DECAL_DEPTH_MIN = 0.045;
const DECAL_DEPTH_MAX = 0.16;
const MAX_TATTOOS = 32;
const MAX_DIMENSION = 1.5;
const GTA_SCALE_FACTOR: Record<Zone, { x: number; y: number }> = {
  torso: { x: 0.78, y: 0.78 },
  head: { x: 0.82, y: 0.82 },
  left_arm: { x: 0.82, y: 0.82 },
  right_arm: { x: 0.82, y: 0.82 },
  left_leg: { x: 0.80, y: 0.80 },
  right_leg: { x: 0.80, y: 0.80 },
};

function gtaScaleFor(transform: TattooTransform, zone: Zone) {
  const factor = GTA_SCALE_FACTOR[zone];
  return {
    x: clamp(transform.width * factor.x, 0.005, 1.5),
    y: clamp(transform.height * factor.y, 0.005, 1.5),
  };
}


function safeName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "atlas_tattoos";
}

function cleanLabel(value: string) {
  return value.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Tattoo";
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function cameraPosition(view: ViewPreset, target: THREE.Vector3, distance: number) {
  if (view === "back") return new THREE.Vector3(target.x, target.y + 0.04, -distance);
  if (view === "left") return new THREE.Vector3(-distance, target.y + 0.04, target.z);
  if (view === "right") return new THREE.Vector3(distance, target.y + 0.04, target.z);
  return new THREE.Vector3(target.x, target.y + 0.04, distance);
}

/**
 * GTA PedDecorationCollection uvPos is NOT the diffuse UV of mp_m/f_freemode.
 * It is a zone-specific decoration projection. The old Tattoo Creator wrote
 * OBJ hit.uv straight into <uvPos>, which is why a click around the sternum
 * (OBJ UV ~0.50,0.25 on the supplied male model) landed around the ribs.
 *
 * These projections use the actual 3D surface point instead. Torso/head use a
 * cylindrical unwrap around the vertical axis. Limb zones use their own local
 * cylindrical unwrap and longitudinal axis. The constants are anchored to GTA
 * overlay conventions (front torso ~= X 0.74, back ~= X 0.24).
 */
function wrap01(value: number) {
  const wrapped = value % 1;
  return wrapped < 0 ? wrapped + 1 : wrapped;
}

function mapClamped(value: number, inMin: number, inMax: number, outMin: number, outMax: number) {
  const t = clamp((value - inMin) / Math.max(0.000001, inMax - inMin), 0, 1);
  return outMin + (outMax - outMin) * t;
}

function facingFromPoint(point: THREE.Vector3): ViewPreset {
  if (Math.abs(point.z) >= Math.abs(point.x)) return point.z >= 0 ? "front" : "back";
  return point.x < 0 ? "left" : "right";
}

function inferZoneLocal(point: THREE.Vector3): Zone {
  // Supplied freemode reference OBJs use Y-up and roughly GTA-scale local
  // coordinates. This avoids classifying the torso using renderer/world scale.
  if (point.y > 0.49) return "head";
  if (point.y < 0.07 && Math.abs(point.x) < 0.34) return point.x < 0 ? "left_leg" : "right_leg";
  if (Math.abs(point.x) > 0.30) return point.x < 0 ? "left_arm" : "right_arm";
  return "torso";
}

function projectDecorationUv(point: THREE.Vector3, zone: Zone, gender: Gender) {
  // Male/female freemode references share the same decoration coordinate
  // convention. Gender remains an argument so per-sex calibration can be added
  // later without changing saved project data or call sites.
  void gender;

  if (zone === "torso") {
    // Front center = ~0.74; back center wraps to ~0.24. This matches known GTA
    // PedDecorationCollection front/back torso overlays.
    const angle = Math.atan2(point.x, point.z);
    return {
      x: wrap01(0.74 + angle / (Math.PI * 2)),
      // Freemode upper body local Y: belly ~0.00, collar ~0.56.
      y: mapClamped(point.y, -0.12, 0.56, 0.17, 0.82),
    };
  }

  if (zone === "head") {
    const angle = Math.atan2(point.x, point.z);
    return {
      // GTA head decoration convention places face around 0.50 and rear near 0.0.
      x: wrap01(0.50 + angle / (Math.PI * 2)),
      y: mapClamped(point.y, 0.50, 0.82, 0.24, 0.86),
    };
  }

  if (zone === "left_arm" || zone === "right_arm") {
    const side = zone === "left_arm" ? -1 : 1;
    const longitudinal = Math.abs(point.x);
    // Arms are in the reference T-pose along X. Angle around the arm uses the
    // shoulder-height centerline and Z depth.
    const angle = Math.atan2(point.y - 0.23, point.z);
    return {
      x: wrap01(0.50 + side * angle / (Math.PI * 2)),
      y: mapClamped(longitudinal, 0.20, 0.60, 0.26, 0.86),
    };
  }

  // Legs run mostly along Y in the supplied references. Project around each leg
  // center and use height as the longitudinal decoration coordinate.
  const legCenterX = zone === "left_leg" ? -0.105 : 0.105;
  const angle = Math.atan2(point.x - legCenterX, point.z);
  return {
    x: wrap01(0.50 + angle / (Math.PI * 2)),
    y: mapClamped(point.y, -0.98, 0.08, 0.84, 0.20),
  };
}

type PreviewTextureKey = Zone;

const PREVIEW_TEXTURE_KEYS: PreviewTextureKey[] = [
  "torso",
  "head",
  "left_arm",
  "right_arm",
  "left_leg",
  "right_leg",
];

function sourceMeshKind(name: string) {
  const value = name.toLowerCase();
  if (value.includes("head")) return "head" as const;
  if (value.includes("feet")) return "feet" as const;
  if (value.includes("lowr")) return "lower" as const;
  return "upper" as const;
}

/**
 * The supplied GTA freemode OBJs intentionally reuse UV space in places
 * (especially left/right limbs). A single material/texture therefore mirrors
 * painted pixels onto another body part. Keep the OBJ UVs exactly as authored,
 * but assign separate material slots per logical body zone. That lets the
 * preview use the real OBJ texture coordinates without cross-body bleed.
 */
function previewZoneForTriangle(meshName: string, centroid: THREE.Vector3): PreviewTextureKey {
  const kind = sourceMeshKind(meshName);
  if (kind === "head") return "head";
  if (kind === "feet" || kind === "lower") return centroid.x < 0 ? "left_leg" : "right_leg";
  if (centroid.x < -0.30) return "left_arm";
  if (centroid.x > 0.30) return "right_arm";
  return "torso";
}

function assignPreviewMaterialGroups(mesh: THREE.Mesh, sourceMaterials: THREE.Material[]) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  if (!(position instanceof THREE.BufferAttribute) || position.count < 3) return;
  const index = geometry.index;
  const drawCount = index ? index.count : position.count;
  if (drawCount < 3) return;

  const sourceGroups = geometry.groups.map((group) => ({ ...group }));
  geometry.clearGroups();
  let sourceGroupCursor = 0;
  let runStart = 0;
  let runMaterial = -1;
  let runCount = 0;

  const vertex = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const materialForTriangle = (offset: number) => {
    centroid.set(0, 0, 0);
    for (let corner = 0; corner < 3; corner += 1) {
      const drawIndex = offset + corner;
      const vertexIndex = index ? index.getX(drawIndex) : drawIndex;
      vertex.fromBufferAttribute(position, vertexIndex);
      centroid.add(vertex);
    }
    centroid.multiplyScalar(1 / 3);

    while (sourceGroupCursor + 1 < sourceGroups.length && offset >= sourceGroups[sourceGroupCursor + 1].start) {
      sourceGroupCursor += 1;
    }
    const sourceGroup = sourceGroups[sourceGroupCursor];
    const sourceMaterial = sourceGroup
      && offset >= sourceGroup.start
      && offset < sourceGroup.start + sourceGroup.count
      && typeof sourceGroup.materialIndex === "number"
      ? sourceMaterials[sourceGroup.materialIndex]
      : undefined;
    const sourceName = `${mesh.name} ${sourceMaterial?.name || ""}`.trim();
    const zone = previewZoneForTriangle(sourceName, centroid);
    return PREVIEW_TEXTURE_KEYS.indexOf(zone);
  };

  for (let offset = 0; offset + 2 < drawCount; offset += 3) {
    const materialIndex = materialForTriangle(offset);
    if (runMaterial === -1) {
      runMaterial = materialIndex;
      runStart = offset;
      runCount = 3;
      continue;
    }
    if (materialIndex === runMaterial) {
      runCount += 3;
      continue;
    }
    geometry.addGroup(runStart, runCount, runMaterial);
    runMaterial = materialIndex;
    runStart = offset;
    runCount = 3;
  }
  if (runMaterial >= 0 && runCount > 0) geometry.addGroup(runStart, runCount, runMaterial);
}


function normalizeBodyUvs(object: THREE.Object3D) {
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const geometry = node.geometry;
    const uv = geometry.getAttribute("uv");
    if (!(uv instanceof THREE.BufferAttribute) || uv.count === 0) return;
    let minU = Number.POSITIVE_INFINITY; let maxU = Number.NEGATIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY; let maxV = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < uv.count; i += 1) {
      minU = Math.min(minU, uv.getX(i)); maxU = Math.max(maxU, uv.getX(i));
      minV = Math.min(minV, uv.getY(i)); maxV = Math.max(maxV, uv.getY(i));
    }
    const maleStyleNegativeV = minV >= -1.1 && maxV <= 0.02 && maxV - minV > 0.7;
    const uSpan = Math.max(0.0001, maxU - minU);
    const vSpan = Math.max(0.0001, maxV - minV);
    for (let i = 0; i < uv.count; i += 1) {
      let u = uv.getX(i); let v = uv.getY(i);
      if (maleStyleNegativeV) v += 1;
      else if (v < -0.02 || v > 1.02) v = (v - minV) / vSpan;
      if (u < -0.02 || u > 1.02) u = (u - minU) / uSpan;
      uv.setXY(i, clamp(u, 0, 1), clamp(v, 0, 1));
    }
    uv.needsUpdate = true;
  });
}

function disposeMaterial(material: THREE.Material) {
  material.dispose();
}

function disposeObject(object: THREE.Object3D) {
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    materials.forEach(disposeMaterial);
  });
}

function buildSkinBase(canvas: HTMLCanvasElement, gender: Gender) {
  canvas.width = SKIN_SIZE;
  canvas.height = SKIN_SIZE;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  const image = ctx.createImageData(SKIN_SIZE, SKIN_SIZE);
  const base = gender === "male" ? [151, 105, 87] : [166, 116, 96];
  let seed = gender === "male" ? 872341 : 448211;
  for (let y = 0; y < SKIN_SIZE; y += 1) {
    const vertical = (y / SKIN_SIZE - 0.5) * 4;
    for (let x = 0; x < SKIN_SIZE; x += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = ((seed >>> 24) / 255 - 0.5) * 8;
      const i = (y * SKIN_SIZE + x) * 4;
      image.data[i] = clamp(base[0] + noise + vertical, 0, 255);
      image.data[i + 1] = clamp(base[1] + noise * 0.72 + vertical * 0.6, 0, 255);
      image.data[i + 2] = clamp(base[2] + noise * 0.55 + vertical * 0.35, 0, 255);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  ctx.globalAlpha = 0.055;
  for (let i = 0; i < 1250; i += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const x = seed % SKIN_SIZE;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const y = seed % SKIN_SIZE;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const r = 0.25 + ((seed >>> 24) / 255) * 0.75;
    ctx.fillStyle = (i % 3 === 0) ? "#542f2a" : "#f1b5a0";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const vignette = ctx.createRadialGradient(SKIN_SIZE * 0.5, SKIN_SIZE * 0.42, SKIN_SIZE * 0.08, SKIN_SIZE * 0.5, SKIN_SIZE * 0.46, SKIN_SIZE * 0.56);
  vignette.addColorStop(0, "rgba(255,255,255,.045)");
  vignette.addColorStop(1, "rgba(0,0,0,.12)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, SKIN_SIZE, SKIN_SIZE);

  ctx.strokeStyle = "rgba(80,41,34,.14)";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(SKIN_SIZE * 0.5, SKIN_SIZE * 0.18);
  ctx.quadraticCurveTo(SKIN_SIZE * 0.51, SKIN_SIZE * 0.33, SKIN_SIZE * 0.5, SKIN_SIZE * 0.48);
  ctx.stroke();

  const chestShade = ctx.createLinearGradient(0, SKIN_SIZE * 0.16, 0, SKIN_SIZE * 0.42);
  chestShade.addColorStop(0, "rgba(255,255,255,.035)");
  chestShade.addColorStop(.6, "rgba(72,34,29,.06)");
  chestShade.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = chestShade;
  ctx.beginPath();
  ctx.ellipse(SKIN_SIZE * 0.5, SKIN_SIZE * 0.28, SKIN_SIZE * 0.22, SKIN_SIZE * 0.11, 0, 0, Math.PI * 2);
  ctx.fill();

  const drawAreola = (x: number, y: number, scale = 1) => {
    const areola = ctx.createRadialGradient(x, y, 1, x, y, 10 * scale);
    areola.addColorStop(0, "rgba(84,44,40,.92)");
    areola.addColorStop(.45, "rgba(126,71,62,.68)");
    areola.addColorStop(1, "rgba(126,71,62,0)");
    ctx.fillStyle = areola;
    ctx.beginPath();
    ctx.arc(x, y, 10 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(74,35,32,.95)";
    ctx.beginPath();
    ctx.arc(x, y, 2.7 * scale, 0, Math.PI * 2);
    ctx.fill();
  };

  if (gender === "male") {
    drawAreola(SKIN_SIZE * 0.37, SKIN_SIZE * 0.28, 1.05);
    drawAreola(SKIN_SIZE * 0.63, SKIN_SIZE * 0.28, 1.05);

    ctx.fillStyle = "rgba(99,55,48,.42)";
    ctx.beginPath();
    ctx.arc(SKIN_SIZE * 0.5, SKIN_SIZE * 0.455, 5.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(45,24,20,.55)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(SKIN_SIZE * 0.5, SKIN_SIZE * 0.455, 3.2, 0.3, Math.PI + 0.4);
    ctx.stroke();

    const shortsTop = SKIN_SIZE * 0.62;
    const shortsBottom = SKIN_SIZE * 0.82;
    const shortsGradient = ctx.createLinearGradient(0, shortsTop, 0, shortsBottom);
    shortsGradient.addColorStop(0, "#162238");
    shortsGradient.addColorStop(.55, "#0e1526");
    shortsGradient.addColorStop(1, "#090d16");
    ctx.fillStyle = shortsGradient;
    ctx.fillRect(SKIN_SIZE * 0.24, shortsTop, SKIN_SIZE * 0.52, shortsBottom - shortsTop);
    ctx.fillStyle = "rgba(255,255,255,.08)";
    for (let i = 0; i < 8; i += 1) {
      const x = SKIN_SIZE * 0.27 + (i % 4) * 44;
      const y = shortsTop + Math.floor(i / 4) * 40 + 10;
      ctx.fillRect(x, y, 18, 3);
      ctx.fillRect(x + 5, y + 6, 10, 2);
    }
    ctx.strokeStyle = "rgba(134,168,255,.62)";
    ctx.lineWidth = 2;
    ctx.strokeRect(SKIN_SIZE * 0.24, shortsTop, SKIN_SIZE * 0.52, shortsBottom - shortsTop);
  } else {
    ctx.fillStyle = "rgba(124,77,68,.16)";
    ctx.beginPath();
    ctx.ellipse(SKIN_SIZE * 0.43, SKIN_SIZE * 0.3, SKIN_SIZE * 0.07, SKIN_SIZE * 0.08, -0.18, 0, Math.PI * 2);
    ctx.ellipse(SKIN_SIZE * 0.57, SKIN_SIZE * 0.3, SKIN_SIZE * 0.07, SKIN_SIZE * 0.08, 0.18, 0, Math.PI * 2);
    ctx.fill();

    const braGradient = ctx.createLinearGradient(0, SKIN_SIZE * 0.2, 0, SKIN_SIZE * 0.39);
    braGradient.addColorStop(0, "#12243d");
    braGradient.addColorStop(.6, "#0c1626");
    braGradient.addColorStop(1, "#080d16");
    ctx.fillStyle = braGradient;
    ctx.beginPath();
    ctx.moveTo(SKIN_SIZE * 0.32, SKIN_SIZE * 0.24);
    ctx.quadraticCurveTo(SKIN_SIZE * 0.42, SKIN_SIZE * 0.2, SKIN_SIZE * 0.49, SKIN_SIZE * 0.26);
    ctx.lineTo(SKIN_SIZE * 0.49, SKIN_SIZE * 0.38);
    ctx.quadraticCurveTo(SKIN_SIZE * 0.4, SKIN_SIZE * 0.36, SKIN_SIZE * 0.32, SKIN_SIZE * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(SKIN_SIZE * 0.68, SKIN_SIZE * 0.24);
    ctx.quadraticCurveTo(SKIN_SIZE * 0.58, SKIN_SIZE * 0.2, SKIN_SIZE * 0.51, SKIN_SIZE * 0.26);
    ctx.lineTo(SKIN_SIZE * 0.51, SKIN_SIZE * 0.38);
    ctx.quadraticCurveTo(SKIN_SIZE * 0.6, SKIN_SIZE * 0.36, SKIN_SIZE * 0.68, SKIN_SIZE * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(170,195,255,.48)";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(SKIN_SIZE * 0.36, SKIN_SIZE * 0.205);
    ctx.lineTo(SKIN_SIZE * 0.31, SKIN_SIZE * 0.08);
    ctx.moveTo(SKIN_SIZE * 0.64, SKIN_SIZE * 0.205);
    ctx.lineTo(SKIN_SIZE * 0.69, SKIN_SIZE * 0.08);
    ctx.moveTo(SKIN_SIZE * 0.5, SKIN_SIZE * 0.25);
    ctx.lineTo(SKIN_SIZE * 0.5, SKIN_SIZE * 0.08);
    ctx.stroke();

    const pantiesTop = SKIN_SIZE * 0.63;
    const pantiesGradient = ctx.createLinearGradient(0, pantiesTop, 0, SKIN_SIZE * 0.8);
    pantiesGradient.addColorStop(0, "#12243d");
    pantiesGradient.addColorStop(1, "#081018");
    ctx.fillStyle = pantiesGradient;
    ctx.beginPath();
    ctx.moveTo(SKIN_SIZE * 0.31, pantiesTop);
    ctx.lineTo(SKIN_SIZE * 0.69, pantiesTop);
    ctx.lineTo(SKIN_SIZE * 0.61, SKIN_SIZE * 0.81);
    ctx.lineTo(SKIN_SIZE * 0.39, SKIN_SIZE * 0.81);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(170,195,255,.45)";
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
}

function visibleForGender(item: TattooItem, gender: Gender) {
  return item.target === "both" || item.target === gender;
}

function transformFor(item: TattooItem, gender: Gender) {
  return gender === "male" ? item.male : item.female;
}

function anyPlaced(item: TattooItem) {
  if (item.target === "male") return item.male.placed;
  if (item.target === "female") return item.female.placed;
  return item.male.placed || item.female.placed;
}

async function loadHtmlImage(url: string) {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
  return image;
}

function makeTintedSource(image: HTMLImageElement, color: string): HTMLImageElement | HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, image.naturalWidth || image.width);
  canvas.height = Math.max(1, image.naturalHeight || image.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return image;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}



function meshMatchesTattooZone(mesh: THREE.Mesh, zone: Zone) {
  const name = mesh.name.toLowerCase();
  // The female reference can be one mesh with material groups, so keep it whole.
  if (name.includes("mp_female") || !name) return true;
  if (zone === "head") return name.includes("head");
  if (zone === "left_leg" || zone === "right_leg") return name.includes("lowr") || name.includes("feet");
  return name.includes("uppr");
}

function TattooBodyCanvas({ gender, tattoos, selectedId, focusZone, view, placementMode, onPlaced, onReadyChange, onUvPreviewChange }: BodyCanvasProps) {
  const performance = usePerformanceMode();
  const rootRef = useRef<HTMLDivElement>(null);
  const [bodyRevision, setBodyRevision] = useState(0);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const bodyRef = useRef<THREE.Group | null>(null);
  const overlayGroupRef = useRef<THREE.Group | null>(null);
  const bodyMeshesRef = useRef<THREE.Mesh[]>([]);
  const materialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const skinTextureRef = useRef<THREE.CanvasTexture | null>(null);
  const previewCanvasesRef = useRef(new Map<PreviewTextureKey, HTMLCanvasElement>());
  const imageCacheRef = useRef(new Map<string, HTMLImageElement>());
  const tintedCacheRef = useRef(new Map<string, HTMLImageElement | HTMLCanvasElement>());
  const renderGenerationRef = useRef(0);
  const overlayGenerationRef = useRef(0);
  const placementModeRef = useRef(placementMode);
  const onPlacedRef = useRef(onPlaced);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const [hoverCursor, setHoverCursor] = useState<{ x: number; y: number; visible: boolean }>({ x: 0, y: 0, visible: false });

  useEffect(() => { placementModeRef.current = placementMode; }, [placementMode]);
  useEffect(() => { if (!placementMode) setHoverCursor({ x: 0, y: 0, visible: false }); }, [placementMode]);
  useEffect(() => { onPlacedRef.current = onPlaced; }, [onPlaced]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0d0f11);
    scene.fog = new THREE.Fog(0x0d0f11, 6.2, 10.5);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(31, 1, 0.01, 100);
    camera.position.set(0, 0.25, 4.8);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(performance.pixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.shadowMap.enabled = false;
    rendererRef.current = renderer;
    root.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.target.set(0, 0.08, 0);
    controls.minDistance = 2.15;
    controls.maxDistance = 8;
    controlsRef.current = controls;

    scene.add(new THREE.HemisphereLight(0xfff7f2, 0x28211f, 2.6));
    const key = new THREE.DirectionalLight(0xfff2e8, 3.7);
    key.position.set(3.4, 4.7, 4.3);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xb9d3ff, 1.45);
    fill.position.set(-3.2, 2.2, 2.6);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xff6846, 1.55);
    rim.position.set(-2.8, 3, -4);
    scene.add(rim);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(2.25, 32), new THREE.MeshStandardMaterial({ color: 0x111416, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.72;
    scene.add(floor);

    const grid = new THREE.GridHelper(5.2, 26, 0x34383e, 0x1d2226);
    grid.position.y = -1.715;
    (grid.material as THREE.Material).opacity = 0.42;
    (grid.material as THREE.Material).transparent = true;
    scene.add(grid);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const updateHoverFromEvent = (event: PointerEvent) => {
      if (!placementModeRef.current || !bodyMeshesRef.current.length) {
        setHoverCursor((current) => current.visible ? { ...current, visible: false } : current);
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      pointer.x = (x / rect.width) * 2 - 1;
      pointer.y = -(y / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(bodyMeshesRef.current, false).find((candidate) => candidate.uv);
      setHoverCursor({ x, y, visible: Boolean(hit?.uv) });
    };
    const onPointerDown = (event: PointerEvent) => { pointerStartRef.current = { x: event.clientX, y: event.clientY }; updateHoverFromEvent(event); };
    const onPointerMove = (event: PointerEvent) => { updateHoverFromEvent(event); };
    const onPointerLeave = () => { setHoverCursor((current) => current.visible ? { ...current, visible: false } : current); };
    const onPointerUp = (event: PointerEvent) => {
      if (!placementModeRef.current || !bodyMeshesRef.current.length) return;
      const start = pointerStartRef.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(bodyMeshesRef.current, false).find((candidate) => candidate.uv);
      if (!hit?.uv) return;
      const localPoint = bodyRef.current ? bodyRef.current.worldToLocal(hit.point.clone()) : hit.point.clone();
      const faceNormal = hit.face?.normal?.clone() || new THREE.Vector3(0, 0, 1);
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
      const worldNormal = faceNormal.applyMatrix3(normalMatrix).normalize();
      const bodyQuaternion = bodyRef.current?.getWorldQuaternion(new THREE.Quaternion()) || new THREE.Quaternion();
      const localNormal = worldNormal.clone().applyQuaternion(bodyQuaternion.invert()).normalize();
      const zone = inferZoneLocal(localPoint);
      const gtaUv = projectDecorationUv(localPoint, zone, gender);
      onPlacedRef.current({
        uvX: gtaUv.x,
        uvY: gtaUv.y,
        previewUvX: clamp(hit.uv.x, 0, 1),
        previewUvY: clamp(hit.uv.y, 0, 1),
        surfaceX: localPoint.x,
        surfaceY: localPoint.y,
        surfaceZ: localPoint.z,
        surfaceNx: localNormal.x,
        surfaceNy: localNormal.y,
        surfaceNz: localNormal.z,
        previewMeshName: hit.object.name || "",
        facing: facingFromPoint(localPoint),
        zone,
      });
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    const resize = () => {
      const rect = root.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    resize();

    let frame = 0;
    let lastFrame = 0;
    let canvasVisible = true;
    const frameInterval = 1000 / performance.maxFps;
    const visibilityObserver = new IntersectionObserver((entries) => {
      canvasVisible = entries[0]?.isIntersecting ?? true;
    }, { rootMargin: "120px" });
    visibilityObserver.observe(root);
    const render = (time = 0) => {
      frame = requestAnimationFrame(render);
      if (document.hidden || !canvasVisible || time - lastFrame < frameInterval) return;
      lastFrame = time;
      controls.update();
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(frame);
      visibilityObserver.disconnect();
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      controls.dispose();
      if (bodyRef.current) disposeObject(bodyRef.current);
      overlayGroupRef.current = null;
      skinTextureRef.current?.dispose();
      skinTextureRef.current = null;
      previewCanvasesRef.current.clear();
      onUvPreviewChange({});
      floor.geometry.dispose();
      disposeMaterial(floor.material);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    onReadyChange(false);
    if (bodyRef.current) {
      scene.remove(bodyRef.current);
      disposeObject(bodyRef.current);
      bodyRef.current = null;
    }
    bodyMeshesRef.current = [];
    materialsRef.current = [];
    skinTextureRef.current?.dispose();
    skinTextureRef.current = null;
    previewCanvasesRef.current.clear();
    onUvPreviewChange({});

    const baseCanvas = document.createElement("canvas");
    buildSkinBase(baseCanvas, gender);
    baseCanvasRef.current = baseCanvas;

    const skinTexture = new THREE.CanvasTexture(baseCanvas);
    skinTexture.colorSpace = THREE.SRGBColorSpace;
    skinTexture.wrapS = THREE.RepeatWrapping;
    skinTexture.wrapT = THREE.RepeatWrapping;
    skinTexture.anisotropy = Math.min(4, rendererRef.current?.capabilities.getMaxAnisotropy() || 1);
    skinTextureRef.current = skinTexture;

    const ensurePreviewCanvas = (zone: PreviewTextureKey) => {
      const cached = previewCanvasesRef.current.get(zone);
      if (cached) return cached;
      const canvas = document.createElement("canvas");
      canvas.width = SKIN_SIZE;
      canvas.height = SKIN_SIZE;
      canvas.getContext("2d")?.drawImage(baseCanvas, 0, 0);
      previewCanvasesRef.current.set(zone, canvas);
      return canvas;
    };
    PREVIEW_TEXTURE_KEYS.forEach((zone) => ensurePreviewCanvas(zone));

    const loader = new OBJLoader();
    let cancelled = false;
    loader.load(BODY_MODELS[gender], (object) => {
      if (cancelled || !sceneRef.current) { disposeObject(object); return; }
      normalizeBodyUvs(object);
      const bodyMeshes: THREE.Mesh[] = [];
      const materials: THREE.MeshStandardMaterial[] = [];
      object.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const old = Array.isArray(node.material) ? node.material : [node.material];
        old.forEach((material) => material.dispose());
        const skinMaterial = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: skinTexture,
          roughness: 0.84,
          metalness: 0,
        });
        node.material = skinMaterial;
        node.castShadow = false;
        node.receiveShadow = false;
        bodyMeshes.push(node);
        materials.push(skinMaterial);
      });
      object.updateMatrixWorld(true);
      const overlayGroup = new THREE.Group();
      overlayGroup.name = "tattoo-overlays";
      object.add(overlayGroup);
      overlayGroupRef.current = overlayGroup;
      const box = new THREE.Box3().setFromObject(object);
      const size = box.getSize(new THREE.Vector3());
      const scale = 3.25 / Math.max(0.001, size.y);
      object.scale.setScalar(scale);
      object.updateMatrixWorld(true);
      const normalized = new THREE.Box3().setFromObject(object);
      const center = normalized.getCenter(new THREE.Vector3());
      object.position.x -= center.x;
      object.position.z -= center.z;
      object.position.y += -1.68 - normalized.min.y;
      object.updateMatrixWorld(true);
      bodyRef.current = object;
      bodyMeshesRef.current = bodyMeshes;
      materialsRef.current = materials;
      sceneRef.current.add(object);
      setBodyRevision((value) => value + 1);
      onReadyChange(true);
    }, undefined, () => onReadyChange(false));

    return () => { cancelled = true; };
  }, [gender, onReadyChange]);

  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const focus = zoneFocus[focusZone];
    const target = new THREE.Vector3(focus.x || 0, focus.y, 0);
    controls.target.copy(target);
    camera.position.copy(cameraPosition(view, target, focus.distance));
    camera.lookAt(target);
    controls.update();
  }, [focusZone, view, gender]);



  useEffect(() => {
    const overlayGroup = overlayGroupRef.current;
    const body = bodyRef.current;
    if (!overlayGroup || !body) return;

    const texturesToDispose = new Set<THREE.Texture>();
    while (overlayGroup.children.length) {
      const child = overlayGroup.children[overlayGroup.children.length - 1];
      overlayGroup.remove(child);
      child.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (material instanceof THREE.ShaderMaterial) {
            const tattooTexture = material.uniforms.uMap?.value;
            if (tattooTexture instanceof THREE.Texture) texturesToDispose.add(tattooTexture);
          }
          material.dispose();
        }
      });
    }
    texturesToDispose.forEach((texture) => texture.dispose());

    let cancelled = false;
    const generation = ++overlayGenerationRef.current;

    const loadSource = async (item: TattooItem): Promise<HTMLImageElement | HTMLCanvasElement | null> => {
      let image = imageCacheRef.current.get(item.url);
      if (!image) {
        try { image = await loadHtmlImage(item.url); } catch { return null; }
        imageCacheRef.current.set(item.url, image);
      }
      let source: HTMLImageElement | HTMLCanvasElement = image;
      if (item.tintEnabled) {
        const cacheKey = `${item.url}|${item.tintColor}`;
        source = tintedCacheRef.current.get(cacheKey) || makeTintedSource(image, item.tintColor);
        tintedCacheRef.current.set(cacheKey, source);
      }
      return source;
    };

    const vertexShader = `
      uniform mat4 uMeshToBody;
      varying vec3 vBodyPos;
      varying vec3 vBodyNormal;

      void main() {
        vec4 bodyPos = uMeshToBody * vec4(position, 1.0);
        vBodyPos = bodyPos.xyz;
        vBodyNormal = normalize(mat3(uMeshToBody) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `;

    const fragmentShader = `
      uniform sampler2D uMap;
      uniform vec3 uAnchor;
      uniform vec3 uTangent;
      uniform vec3 uBitangent;
      uniform vec3 uNormal;
      uniform float uWidth;
      uniform float uHeight;
      uniform float uDepth;
      uniform float uOpacity;
      uniform float uMirror;
      uniform float uSelected;

      varying vec3 vBodyPos;
      varying vec3 vBodyNormal;

      void main() {
        vec3 delta = vBodyPos - uAnchor;
        float x = dot(delta, uTangent) / max(uWidth, 0.0001) + 0.5;
        float y = dot(delta, uBitangent) / max(uHeight, 0.0001) + 0.5;

        if (x < 0.0 || x > 1.0 || y < 0.0 || y > 1.0) discard;

        float planeDistance = abs(dot(delta, uNormal));
        if (planeDistance > uDepth) discard;

        float facing = dot(normalize(vBodyNormal), normalize(uNormal));
        if (facing < -0.05) discard;

        vec2 tattooUv = vec2(uMirror > 0.5 ? 1.0 - x : x, y);
        vec4 ink = texture2D(uMap, tattooUv);
        float alpha = ink.a * uOpacity;
        if (alpha < 0.02) discard;

        if (uSelected > 0.5) {
          float edge = min(min(x, 1.0 - x), min(y, 1.0 - y));
          float highlight = 1.0 - smoothstep(0.0, 0.018, edge);
          ink.rgb = mix(ink.rgb, vec3(1.0, 0.38, 0.22), highlight * 0.32);
        }

        gl_FragColor = vec4(ink.rgb, alpha);
      }
    `;

    const rebuild = async () => {
      body.updateMatrixWorld(true);
      const bodyWorldInverse = body.matrixWorld.clone().invert();
      const visible = tattoos.filter((item) => visibleForGender(item, gender) && transformFor(item, gender).placed);

      for (const item of visible) {
        if (cancelled || generation !== overlayGenerationRef.current) return;
        const transform = transformFor(item, gender);
        if (
          transform.surfaceX === undefined || transform.surfaceY === undefined || transform.surfaceZ === undefined ||
          transform.surfaceNx === undefined || transform.surfaceNy === undefined || transform.surfaceNz === undefined
        ) continue;

        const source = await loadSource(item);
        if (!source || cancelled || generation !== overlayGenerationRef.current) return;

        const anchor = new THREE.Vector3(transform.surfaceX, transform.surfaceY, transform.surfaceZ);
        const normal = new THREE.Vector3(transform.surfaceNx, transform.surfaceNy, transform.surfaceNz).normalize();
        const helper = Math.abs(normal.y) > 0.92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
        const tangentBase = new THREE.Vector3().crossVectors(helper, normal).normalize();
        const bitangentBase = new THREE.Vector3().crossVectors(normal, tangentBase).normalize();
        const angle = THREE.MathUtils.degToRad(transform.rotation);
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const tangent = tangentBase.clone().multiplyScalar(cos).add(bitangentBase.clone().multiplyScalar(-sin)).normalize();
        const bitangent = tangentBase.clone().multiplyScalar(sin).add(bitangentBase.clone().multiplyScalar(cos)).normalize();

        const width = Math.max(0.025, transform.width);
        const height = Math.max(0.025, transform.height);
        const depth = Math.max(0.055, Math.max(width, height) * 0.72);
        const texture = source instanceof HTMLCanvasElement ? new THREE.CanvasTexture(source) : new THREE.Texture(source);
        texture.needsUpdate = true;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.ClampToEdgeWrapping;
        texture.wrapT = THREE.ClampToEdgeWrapping;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.generateMipmaps = false;

        for (const sourceMesh of bodyMeshesRef.current.filter((mesh) => meshMatchesTattooZone(mesh, item.zone))) {
          sourceMesh.updateMatrixWorld(true);
          const meshToBody = bodyWorldInverse.clone().multiply(sourceMesh.matrixWorld);

          const material = new THREE.ShaderMaterial({
            vertexShader,
            fragmentShader,
            uniforms: {
              uMap: { value: texture },
              uMeshToBody: { value: meshToBody },
              uAnchor: { value: anchor.clone() },
              uTangent: { value: tangent.clone() },
              uBitangent: { value: bitangent.clone() },
              uNormal: { value: normal.clone() },
              uWidth: { value: width },
              uHeight: { value: height },
              uDepth: { value: depth },
              uOpacity: { value: item.opacity },
              uMirror: { value: item.mirror ? 1 : 0 },
              uSelected: { value: item.id === selectedId ? 1 : 0 },
            },
            transparent: true,
            depthTest: true,
            depthWrite: false,
            side: THREE.FrontSide,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
          });

          const overlayMesh = new THREE.Mesh(sourceMesh.geometry, material);
          overlayMesh.name = `tattoo-surface-${item.id}`;
          overlayMesh.matrixAutoUpdate = false;
          overlayMesh.matrix.copy(meshToBody);
          overlayMesh.renderOrder = item.id === selectedId ? 22 : 20;
          overlayGroup.add(overlayMesh);
        }
      }
    };

    const timer = window.setTimeout(() => { void rebuild(); }, 45);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [tattoos, selectedId, gender, bodyRevision]);

  useEffect(() => {
    const base = baseCanvasRef.current;
    if (!base || previewCanvasesRef.current.size === 0) return;
    const generation = ++renderGenerationRef.current;
    let cancelled = false;

    const drawItem = async (ctx: CanvasRenderingContext2D, item: TattooItem) => {
      let image = imageCacheRef.current.get(item.url);
      if (!image) {
        try { image = await loadHtmlImage(item.url); } catch { return; }
        imageCacheRef.current.set(item.url, image);
      }
      if (cancelled || generation !== renderGenerationRef.current) return;

      let source: HTMLImageElement | HTMLCanvasElement = image;
      if (item.tintEnabled) {
        const cacheKey = `${item.url}|${item.tintColor}`;
        source = tintedCacheRef.current.get(cacheKey) || makeTintedSource(image, item.tintColor);
        tintedCacheRef.current.set(cacheKey, source);
      }

      const transform = transformFor(item, gender);
      const previewUvX = transform.previewUvX ?? 0.5;
      const previewUvY = transform.previewUvY ?? 0.5;
      const x = previewUvX * SKIN_SIZE;
      const y = (1 - previewUvY) * SKIN_SIZE;
      const width = Math.max(1, transform.width * PREVIEW_SCALE * SKIN_SIZE);
      const height = Math.max(1, transform.height * PREVIEW_SCALE * SKIN_SIZE);

      const drawAt = (offsetX: number, offsetY: number) => {
        ctx.save();
        ctx.globalAlpha = item.opacity;
        ctx.translate(x + offsetX, y + offsetY);
        ctx.rotate(THREE.MathUtils.degToRad(transform.rotation));
        ctx.scale(item.mirror ? -1 : 1, 1);
        ctx.drawImage(source, -width / 2, -height / 2, width, height);
        if (item.id === selectedId) {
          ctx.globalAlpha = 0.95;
          ctx.strokeStyle = "#ff6846";
          ctx.lineWidth = 1.5;
          ctx.setLineDash([8, 6]);
          ctx.strokeRect(-width / 2, -height / 2, width, height);
        }
        ctx.restore();
      };

      // Preserve the native GTA OBJ seam behavior. Back-center UVs sit around
      // U=0/U=1, so wrap the drawing only when the image crosses an atlas edge.
      const xOffsets = [0];
      const yOffsets = [0];
      if (x - width / 2 < 0) xOffsets.push(SKIN_SIZE);
      if (x + width / 2 > SKIN_SIZE) xOffsets.push(-SKIN_SIZE);
      if (y - height / 2 < 0) yOffsets.push(SKIN_SIZE);
      if (y + height / 2 > SKIN_SIZE) yOffsets.push(-SKIN_SIZE);
      for (const offsetX of xOffsets) for (const offsetY of yOffsets) drawAt(offsetX, offsetY);
    };

    const redraw = async () => {
      const visible = tattoos.filter((item) => visibleForGender(item, gender) && transformFor(item, gender).placed && item.zone === focusZone);
      const canvas = previewCanvasesRef.current.get(focusZone);
      if (!(canvas instanceof HTMLCanvasElement)) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, SKIN_SIZE, SKIN_SIZE);
      ctx.drawImage(base, 0, 0);
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.09)";
      ctx.lineWidth = 1;
      const guideStep = SKIN_SIZE / 8;
      for (let guide = guideStep; guide < SKIN_SIZE; guide += guideStep) {
        ctx.beginPath(); ctx.moveTo(guide, 0); ctx.lineTo(guide, SKIN_SIZE); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, guide); ctx.lineTo(SKIN_SIZE, guide); ctx.stroke();
      }
      ctx.restore();
      for (const item of visible) {
        if (cancelled || generation !== renderGenerationRef.current) return;
        await drawItem(ctx, item);
      }
      if (!cancelled && generation === renderGenerationRef.current) onUvPreviewChange({ [focusZone]: canvas.toDataURL("image/jpeg", 0.82) });
    };

    const timer = window.setTimeout(() => { void redraw(); }, 70);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [tattoos, selectedId, gender, bodyRevision, focusZone, onUvPreviewChange]);

  return <div className={`tattoo-real-body ${placementMode ? "placing" : ""}`} ref={rootRef}>{placementMode && <div className={`tattoo-hover-cursor ${hoverCursor.visible ? "visible" : ""}`} style={{ left: hoverCursor.x, top: hoverCursor.y }}><span /><i /></div>}</div>;
}

function sizeFromFlag(flag: number, baseSize = 0x2000) {
  const unit = baseSize << (flag & 0xf);
  let size = ((((flag >>> 17) & 0x7f) + (((flag >>> 11) & 0x3f) << 1) + (((flag >>> 7) & 0xf) << 2) + (((flag >>> 5) & 0x3) << 3) + (((flag >>> 4) & 1) << 4)) * unit);
  for (let i = 0; i < 4; i += 1) if (((flag >>> (24 + i)) & 1) === 1) size += unit >>> (1 + i);
  return size;
}

function resourcePointer(bytes: Uint8Array, cpuSize: number, offset: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const value = view.getUint32(offset, true);
  if (!value) return null;
  const type = value >>> 28;
  const relative = value & 0x0fffffff;
  if (type === 5) return relative;
  if (type === 6) return cpuSize + relative;
  return null;
}

function rgbTo565(r: number, g: number, b: number) {
  return ((Math.round(r * 31 / 255) & 31) << 11) | ((Math.round(g * 63 / 255) & 63) << 5) | (Math.round(b * 31 / 255) & 31);
}

function rgbFrom565(value: number) {
  return [Math.round(((value >>> 11) & 31) * 255 / 31), Math.round(((value >>> 5) & 63) * 255 / 63), Math.round((value & 31) * 255 / 31)] as const;
}

function encodeBc3Block(rgba: Uint8ClampedArray) {
  let minA = 255; let maxA = 0;
  let minL = Number.POSITIVE_INFINITY; let maxL = -1;
  let minRgb: [number, number, number] = [0, 0, 0];
  let maxRgb: [number, number, number] = [255, 255, 255];
  for (let i = 0; i < 16; i += 1) {
    const o = i * 4;
    const r = rgba[o]; const g = rgba[o + 1]; const b = rgba[o + 2]; const a = rgba[o + 3];
    minA = Math.min(minA, a); maxA = Math.max(maxA, a);
    const l = r * 0.2126 + g * 0.7152 + b * 0.0722;
    if (l < minL) { minL = l; minRgb = [r, g, b]; }
    if (l > maxL) { maxL = l; maxRgb = [r, g, b]; }
  }
  let a0 = maxA; let a1 = minA;
  if (a0 === a1) a1 = Math.max(0, a0 - 1);
  const alphaTable = [a0, a1];
  for (let i = 1; i <= 6; i += 1) alphaTable.push(Math.round(((7 - i) * a0 + i * a1) / 7));
  let alphaBits = 0n;
  for (let i = 0; i < 16; i += 1) {
    const alpha = rgba[i * 4 + 3];
    let best = 0; let bestDistance = 999;
    for (let j = 0; j < 8; j += 1) {
      const distance = Math.abs(alpha - alphaTable[j]);
      if (distance < bestDistance) { bestDistance = distance; best = j; }
    }
    alphaBits |= BigInt(best) << BigInt(i * 3);
  }
  let c0 = rgbTo565(...maxRgb);
  let c1 = rgbTo565(...minRgb);
  if (c0 <= c1) { const swap = c0; c0 = c1; c1 = swap; }
  if (c0 === c1) c0 = Math.min(0xffff, c1 + 1);
  const p0 = rgbFrom565(c0); const p1 = rgbFrom565(c1);
  const colors = [
    p0,
    p1,
    [Math.round((2 * p0[0] + p1[0]) / 3), Math.round((2 * p0[1] + p1[1]) / 3), Math.round((2 * p0[2] + p1[2]) / 3)] as const,
    [Math.round((p0[0] + 2 * p1[0]) / 3), Math.round((p0[1] + 2 * p1[1]) / 3), Math.round((p0[2] + 2 * p1[2]) / 3)] as const,
  ];
  let colorBits = 0;
  for (let i = 0; i < 16; i += 1) {
    const o = i * 4; const r = rgba[o]; const g = rgba[o + 1]; const b = rgba[o + 2];
    let best = 0; let bestDistance = Number.POSITIVE_INFINITY;
    for (let j = 0; j < 4; j += 1) {
      const dr = r - colors[j][0]; const dg = g - colors[j][1]; const db = b - colors[j][2];
      const distance = dr * dr + dg * dg + db * db;
      if (distance < bestDistance) { bestDistance = distance; best = j; }
    }
    colorBits |= best << (i * 2);
  }
  const out = new Uint8Array(16);
  out[0] = a0; out[1] = a1;
  for (let i = 0; i < 6; i += 1) out[2 + i] = Number((alphaBits >> BigInt(i * 8)) & 0xffn);
  out[8] = c0 & 0xff; out[9] = c0 >>> 8; out[10] = c1 & 0xff; out[11] = c1 >>> 8;
  out[12] = colorBits & 0xff; out[13] = (colorBits >>> 8) & 0xff; out[14] = (colorBits >>> 16) & 0xff; out[15] = (colorBits >>> 24) & 0xff;
  return out;
}

function encodeBc3Level(data: Uint8ClampedArray, width: number, height: number) {
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const output = new Uint8Array(blocksX * blocksY * 16);
  const block = new Uint8ClampedArray(16 * 4);
  let target = 0;
  for (let by = 0; by < blocksY; by += 1) {
    for (let bx = 0; bx < blocksX; bx += 1) {
      for (let py = 0; py < 4; py += 1) {
        for (let px = 0; px < 4; px += 1) {
          const sx = Math.min(width - 1, bx * 4 + px);
          const sy = Math.min(height - 1, by * 4 + py);
          const source = (sy * width + sx) * 4;
          const destination = (py * 4 + px) * 4;
          block[destination] = data[source];
          block[destination + 1] = data[source + 1];
          block[destination + 2] = data[source + 2];
          block[destination + 3] = data[source + 3];
        }
      }
      output.set(encodeBc3Block(block), target);
      target += 16;
    }
  }
  return output;
}

function downsample(data: Uint8ClampedArray, width: number, height: number) {
  const nextWidth = Math.max(1, width >> 1);
  const nextHeight = Math.max(1, height >> 1);
  const output = new Uint8ClampedArray(nextWidth * nextHeight * 4);
  for (let y = 0; y < nextHeight; y += 1) {
    for (let x = 0; x < nextWidth; x += 1) {
      const sums = [0, 0, 0, 0]; let count = 0;
      for (let oy = 0; oy < 2; oy += 1) for (let ox = 0; ox < 2; ox += 1) {
        const sx = Math.min(width - 1, x * 2 + ox); const sy = Math.min(height - 1, y * 2 + oy);
        const source = (sy * width + sx) * 4;
        for (let c = 0; c < 4; c += 1) sums[c] += data[source + c];
        count += 1;
      }
      const target = (y * nextWidth + x) * 4;
      for (let c = 0; c < 4; c += 1) output[target + c] = Math.round(sums[c] / count);
    }
  }
  return { data: output, width: nextWidth, height: nextHeight };
}

async function imageFileToBc3MipChain(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = TATTOO_TEXTURE_SIZE; canvas.height = TATTOO_TEXTURE_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas indisponível para converter a textura.");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min((canvas.width * 0.96) / bitmap.width, (canvas.height * 0.96) / bitmap.height);
  const width = bitmap.width * scale; const height = bitmap.height * scale;
  ctx.drawImage(bitmap, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  bitmap.close();
  let level = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let current = { data: level.data, width: canvas.width, height: canvas.height };
  const chunks: Uint8Array[] = [];
  for (let mip = 0; mip < 10; mip += 1) {
    chunks.push(encodeBc3Level(current.data, current.width, current.height));
    if (current.width === 1 && current.height === 1) break;
    current = downsample(current.data, current.width, current.height);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const output = new Uint8Array(total); let offset = 0;
  chunks.forEach((chunk) => { output.set(chunk, offset); offset += chunk.byteLength; });
  return output;
}

let ytdTemplatePromise: Promise<Uint8Array> | null = null;
async function getYtdTemplate() {
  if (!ytdTemplatePromise) ytdTemplatePromise = fetch("/tattoo-template.ytd").then(async (response) => {
    if (!response.ok) throw new Error("Template YTD do Tattoo Creator não foi encontrado.");
    return new Uint8Array(await response.arrayBuffer());
  });
  return ytdTemplatePromise;
}

async function buildYtd(file: File, textureName: string) {
  const template = await getYtdTemplate();
  const header = template.slice(0, 16);
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const cpuSize = sizeFromFlag(headerView.getUint32(8, true));
  const gpuSize = sizeFromFlag(headerView.getUint32(12, true));
  const decompressed = inflateSync(template.subarray(16));
  const view = new DataView(decompressed.buffer, decompressed.byteOffset, decompressed.byteLength);
  const collection = resourcePointer(decompressed, cpuSize, 48);
  if (collection === null) throw new Error("Template YTD inválido: coleção ausente.");
  const texture = resourcePointer(decompressed, cpuSize, collection);
  if (texture === null) throw new Error("Template YTD inválido: textura ausente.");
  const namePointer = resourcePointer(decompressed, cpuSize, texture + 40);
  const pixelPointer = resourcePointer(decompressed, cpuSize, texture + 112);
  if (namePointer === null || pixelPointer === null) throw new Error("Template YTD inválido: ponteiros ausentes.");
  const nameBytes = new TextEncoder().encode(textureName.slice(0, 15));
  decompressed.fill(0, namePointer, namePointer + 16);
  decompressed.set(nameBytes, namePointer);
  view.setUint16(texture + 80, 512, true);
  view.setUint16(texture + 82, 512, true);
  view.setUint16(texture + 86, 512, true);
  view.setUint32(texture + 88, 0x35545844, true);
  view.setUint8(texture + 93, 10);
  const chain = await imageFileToBc3MipChain(file);
  decompressed.fill(0, pixelPointer, Math.min(decompressed.byteLength, cpuSize + gpuSize));
  decompressed.set(chain, pixelPointer);
  const compressed = deflateSync(decompressed, { level: 9 });
  const output = new Uint8Array(header.byteLength + compressed.byteLength);
  output.set(header, 0); output.set(compressed, header.byteLength);
  return output;
}

function textureNameFor(resource: string, index: number) {
  const suffix = String(index).padStart(2, "0");
  const prefix = safeName(resource).slice(0, 10) || "tattoo";
  return `${prefix}_${suffix}`.slice(0, 15);
}

function xmlEscape(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&apos;");
}

function buildOverlayXml(resource: string, tattoos: TattooItem[]) {
  const collection = `${safeName(resource)}_overlays`;
  const items: string[] = [];
  tattoos.forEach((item, index) => {
    const texture = textureNameFor(resource, index);
    const genders: Gender[] = item.target === "both" ? ["male", "female"] : [item.target];
    genders.forEach((gender) => {
      const own = transformFor(item, gender);
      const fallback = transformFor(item, gender === "male" ? "female" : "male");
      const transform = own.placed ? own : fallback;
      items.push(`    <Item>
      <uvPos x="${transform.uvX.toFixed(6)}" y="${transform.uvY.toFixed(6)}" />
      <scale x="${gtaScaleFor(transform, item.zone).x.toFixed(6)}" y="${gtaScaleFor(transform, item.zone).y.toFixed(6)}" />
      <rotation value="${transform.rotation.toFixed(6)}" />
      <nameHash>${texture}_${gender === "male" ? "M" : "F"}</nameHash>
      <txdHash>${texture}</txdHash>
      <txtHash>${texture}</txtHash>
      <zone>${GTA_ZONES[item.zone]}</zone>
      <type>TYPE_TATTOO</type>
      <faction>FM</faction>
      <garment>All</garment>
      <gender>${gender === "male" ? "GENDER_MALE" : "GENDER_FEMALE"}</gender>
      <award />
      <awardLevel />
    </Item>`);
    });
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n\n<PedDecorationCollection>\n  <bRequiredForSync value="true" />\n  <presets>\n${items.join("\n")}\n  </presets>\n  <nameHash>${collection}</nameHash>\n  <medalLocations content="vector2_array"> 0.140000 0.070000 0.370000 0.070000 0.600000 0.070000 0.835000 0.070000 0.140000 0.150000 0.370000 0.150000 0.600000 0.150000 0.835000 0.150000 0.140000 0.230000 0.370000 0.230000 0.600000 0.230000 0.835000 0.230000 0.100000 0.700000 0.300000 0.700000 0.500000 0.700000 0.700000 0.700000 </medalLocations>\n  <medalScale x="0.240000" y="0.100000" />\n</PedDecorationCollection>\n`;
}

function makeFrameworkRows(resource: string, tattoos: TattooItem[]) {
  const collection = `${safeName(resource)}_overlays`;
  return tattoos.map((item, index) => {
    const texture = textureNameFor(resource, index);
    return {
      name: texture.toUpperCase(),
      label: item.shopName,
      hashMale: `${texture}_M`,
      hashFemale: `${texture}_F`,
      zone: GTA_ZONES[item.zone],
      collection,
    };
  });
}

export function TattooCreator() {
  const { language, t } = useAtlasLanguage();
  const [gender, setGender] = useState<Gender>("male");
  const [zone, setZone] = useState<Zone>("torso");
  const [view, setView] = useState<ViewPreset>("front");
  const [tattoos, setTattoos] = useState<TattooItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [resourceName, setResourceName] = useState("my_tattoos");
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState(0);
  const [buildError, setBuildError] = useState("");
  const [bodyReady, setBodyReady] = useState(false);
  const [placementMode, setPlacementMode] = useState(false);
  const [uvPreviewUrls, setUvPreviewUrls] = useState<Partial<Record<Zone, string>>>({});
  const inputRef = useRef<HTMLInputElement>(null);

  const text = useMemo(() => ({
    title: language.startsWith("en") ? "Tattoo Creator" : language === "es-ES" ? "Creador de Tatuajes" : "Criador de Tatuagens",
    male: language.startsWith("en") ? "Male" : "Masculino",
    female: language.startsWith("en") ? "Female" : language === "es-ES" ? "Femenino" : "Feminino",
    upload: language.startsWith("en") ? "Drop your tattoo images here" : language === "es-ES" ? "Suelta tus tatuajes aquí" : "Solte suas tatuagens aqui",
    build: language.startsWith("en") ? "Build tattoo pack" : language === "es-ES" ? "Generar tattoo pack" : "Gerar tattoo pack",
  }), [language]);

  const selected = tattoos.find((item) => item.id === selectedId);

  useEffect(() => () => tattoos.forEach((item) => URL.revokeObjectURL(item.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const addFiles = async (files: FileList | File[]) => {
    const incoming = Array.from(files).filter((file) => /image\/(png|jpeg|webp)/i.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name));
    const room = Math.max(0, MAX_TATTOOS - tattoos.length);
    const next: TattooItem[] = [];
    for (const file of incoming.slice(0, room)) {
      const url = URL.createObjectURL(file);
      let aspect = 1;
      try { const image = await loadHtmlImage(url); aspect = Math.max(0.15, Math.min(6, image.naturalWidth / Math.max(1, image.naturalHeight))); } catch {}
      const width = 0.16;
      const height = clamp(width / aspect, 0.03, 0.34);
      next.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2)}`,
        file, url, name: file.name, shopName: cleanLabel(file.name), target: "both", zone,
        male: { uvX: 0.74, uvY: 0.55, previewUvX: 0.5, previewUvY: 0.5, width, height, rotation: 0, placed: false },
        female: { uvX: 0.74, uvY: 0.55, previewUvX: 0.5, previewUvY: 0.5, width, height, rotation: 0, placed: false },
        imageAspect: aspect, aspectLocked: true,
        opacity: 1, mirror: false, tintEnabled: false, tintColor: "#222222", placed: false,
      });
    }
    if (!next.length) return;
    setTattoos((current) => [...current, ...next]);
    setSelectedId(next[0].id);
    setPlacementMode(true);
  };

  const updateSelected = useCallback((patch: Partial<TattooItem>) => {
    if (!selectedId) return;
    setTattoos((items) => items.map((item) => item.id === selectedId ? { ...item, ...patch } : item));
  }, [selectedId]);

  const activeTransform = selected ? transformFor(selected, gender) : null;
  const activePreviewZone = selected?.zone ?? zone;
  const activeUvPreview = uvPreviewUrls[activePreviewZone];
  const updateGenderTransform = useCallback((patch: Partial<TattooTransform>) => {
    if (!selectedId) return;
    setTattoos((items) => items.map((item) => {
      if (item.id !== selectedId) return item;
      const key = gender === "male" ? "male" : "female";
      const nextTransform = { ...item[key], ...patch };
      const next = { ...item, [key]: nextTransform } as TattooItem;
      next.placed = anyPlaced(next);
      return next;
    }));
  }, [selectedId, gender]);

  const setWidth = (value: number) => {
    if (!selected || !activeTransform) return;
    const width = clamp(value, 0.01, MAX_DIMENSION);
    updateGenderTransform(selected.aspectLocked ? { width, height: clamp(width / selected.imageAspect, 0.01, MAX_DIMENSION) } : { width });
  };
  const setHeight = (value: number) => {
    if (!selected || !activeTransform) return;
    const height = clamp(value, 0.01, MAX_DIMENSION);
    updateGenderTransform(selected.aspectLocked ? { height, width: clamp(height * selected.imageAspect, 0.01, MAX_DIMENSION) } : { height });
  };

  const applyPlacement = useCallback((placement: {
    uvX: number;
    uvY: number;
    previewUvX: number;
    previewUvY: number;
    surfaceX: number;
    surfaceY: number;
    surfaceZ: number;
    surfaceNx: number;
    surfaceNy: number;
    surfaceNz: number;
    previewMeshName: string;
    facing: ViewPreset;
    zone: Zone;
  }) => {
    updateGenderTransform({
      uvX: placement.uvX,
      uvY: placement.uvY,
      previewUvX: placement.previewUvX,
      previewUvY: placement.previewUvY,
      surfaceX: placement.surfaceX,
      surfaceY: placement.surfaceY,
      surfaceZ: placement.surfaceZ,
      surfaceNx: placement.surfaceNx,
      surfaceNy: placement.surfaceNy,
      surfaceNz: placement.surfaceNz,
      previewMeshName: placement.previewMeshName,
      facing: placement.facing,
      placed: true,
    });
    updateSelected({ zone: placement.zone, placed: true });
    setZone(placement.zone);
    setPlacementMode(false);
  }, [updateSelected, updateGenderTransform]);

  const removeSelected = () => {
    if (!selected) return;
    URL.revokeObjectURL(selected.url);
    const remaining = tattoos.filter((item) => item.id !== selected.id);
    setTattoos(remaining);
    setSelectedId(remaining[0]?.id || "");
    setPlacementMode(false);
  };

  const matchImageShape = () => {
    if (!selected || !activeTransform) return;
    updateGenderTransform({ height: clamp(activeTransform.width / selected.imageAspect, 0.01, MAX_DIMENSION) });
    updateSelected({ aspectLocked: true });
  };

  const resetSelected = () => {
    if (!selected) return;
    const width = 0.16;
    const base: TattooTransform = { uvX: 0.74, uvY: 0.55, previewUvX: 0.5, previewUvY: 0.5, width, height: clamp(width / selected.imageAspect, 0.03, 0.34), rotation: 0, placed: false };
    updateSelected({ male: { ...base }, female: { ...base }, placed: false, opacity: 1, mirror: false, tintEnabled: false, tintColor: "#222222", aspectLocked: true });
  };

  const buildPack = async () => {
    const placed = tattoos.filter((item) => anyPlaced(item));
    if (!placed.length || building) return;
    setBuilding(true); setBuildProgress(1); setBuildError("");
    try {
      const name = safeName(resourceName);
      const collection = `${name}_overlays`;
      const zip = new JSZip();
      const stream = zip.folder("stream");
      for (let i = 0; i < placed.length; i += 1) {
        setBuildProgress(Math.round((i / placed.length) * 75));
        const texture = textureNameFor(name, i);
        const ytd = await buildYtd(placed[i].file, texture);
        stream?.file(`${texture}.ytd`, ytd);
      }
      const rows = makeFrameworkRows(name, placed);
      zip.file("fxmanifest.lua", `fx_version 'cerulean'\ngame 'gta5'\n\ndescription '${name} — tattoo pack built with ATLAS FiveM Tools'\n\nfiles { '${collection}.xml' }\ndata_file 'PED_OVERLAY_FILE' '${collection}.xml'\n`);
      zip.file(`${collection}.xml`, buildOverlayXml(name, placed));
      const grouped = rows.map((row) => `    {\n        name = "${row.name}",\n        label = "${row.label.replace(/\"/g, "'")}",\n        hashMale = "${row.hashMale}",\n        hashFemale = "${row.hashFemale}",\n        zone = "${row.zone}",\n        collection = "${row.collection}"\n    },`).join("\n");
      zip.file("config_illenium.lua", `-- illenium-appearance / qbx / fivem-appearance\nATLAS_TATTOOS = {\n${grouped}\n}\nreturn ATLAS_TATTOOS\n`);
      zip.file("config_qb.lua", `-- qb-tattooshop / qbx\nATLAS_TATTOOS = {\n${grouped}\n}\nreturn ATLAS_TATTOOS\n`);
      zip.file("config_esx.lua", `Config = Config or {}\nConfig.AtlasTattoos = {\n${rows.map((row) => `    { Collection = "${row.collection}", HashMale = "${row.hashMale}", HashFemale = "${row.hashFemale}", Name = "${row.label.replace(/\"/g, "'")}", Zone = "${row.zone}", Price = 500 },`).join("\n")}\n}\n`);
      zip.file("config_rcore.lua", `Config = Config or {}\nConfig.Tattoos = Config.Tattoos or {}\nConfig.Tattoos["${collection}"] = {\n${rows.map((row) => `    { hashMale = "${row.hashMale}", hashFemale = "${row.hashFemale}", label = "${row.label.replace(/\"/g, "'")}", zone = "${row.zone}", price = 100 },`).join("\n")}\n}\n`);
      zip.file("config_standalone.lua", `local Tattoos = {\n${rows.map((row) => `    { collection = "${row.collection}", male = "${row.hashMale}", female = "${row.hashFemale}", zone = "${row.zone}", label = "${row.label.replace(/\"/g, "'")}" },`).join("\n")}\n}\nreturn Tattoos\n`);
      zip.file("config_menyoo.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<PedDecorations>\n${rows.map((row) => `  <Decoration><Collection>${row.collection}</Collection><Overlay>${row.hashMale}</Overlay><Zone>${row.zone}</Zone></Decoration>`).join("\n")}\n</PedDecorations>\n`);
      zip.file("config_tattoos.json", JSON.stringify({ resource: name, collection, tattoos: rows.map((row, i) => ({ ...row, gender: placed[i].target, male: placed[i].male, female: placed[i].female })) }, null, 2));
      zip.file("README.txt", [
        `${name} — tattoo pack built with ATLAS FiveM Tools`, "", "INSTALL", `1. Coloque esta pasta em resources/ e adicione ensure ${name} ao server.cfg.`, "2. Faça restart completo do servidor para carregar o PedDecorationCollection.", "", "ARQUIVOS", `- ${collection}.xml — PedDecorationCollection`, "- stream/*.ytd — texturas BC3/DXT5 geradas pelo ATLAS", "- config_*.lua/xml/json — integrações", "", "IMPORTANTE", "Posicionamento: o ATLAS v8.14.8 usa um fluxo híbrido estilo Five Forge: o 3D serve para posicionar no corpo, a prévia UV 2D mostra a textura real da região selecionada e o uvPos GTA continua separado para o PedDecorationCollection. Ajustes avançados GTA X/Y continuam disponíveis no editor.",
      ].join("\r\n"));
      setBuildProgress(88);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } }, (metadata) => setBuildProgress(88 + Math.round(metadata.percent * 0.12)));
      await downloadBlobWithCredits(blob, `${name}.zip`, "tattoo");
      setBuildProgress(100);
    } catch (error) {
      setBuildError(error instanceof Error ? error.message : "Falha ao gerar o tattoo pack.");
    } finally {
      setBuilding(false);
    }
  };

  const zoneButtons = Object.keys(zoneLabelsPt) as Zone[];
  const zoneLabels = useMemo<Record<Zone, string>>(() => ({
    torso: t("torso"), head: t("head"), left_arm: t("leftArm"), right_arm: t("rightArm"), left_leg: t("leftLeg"), right_leg: t("rightLeg"),
  }), [t, language]);
  const finalGtaScale = activeTransform && selected ? gtaScaleFor(activeTransform, selected.zone) : null;

  return (
    <div className="tattoo-creator tattoo-creator-v3">
      <div className="tattoo-main">
        <div className="tattoo-toolbar tattoo-toolbar-v2">
          <div className="tattoo-brand-v2"><span className="tattoo-logo"><Scan size={17} /></span><div><strong>{t("tattooTitle")}</strong><small>ATLAS PED DECORATION STUDIO</small></div><b>PRO</b></div>
          <div className="tattoo-gender-v2">
            <button className={gender === "male" ? "active" : ""} onClick={() => setGender("male")}><UserRound size={14} /> {text.male}</button>
            <button className={gender === "female" ? "active" : ""} onClick={() => setGender("female")}><UsersRound size={14} /> {text.female}</button>
          </div>
        </div>
        <div className="tattoo-subtoolbar">
          <div className="tattoo-zones tattoo-zones-v2">{zoneButtons.map((item) => <button className={zone === item ? "active" : ""} onClick={() => setZone(item)} key={item}>{zoneLabels[item]}</button>)}</div>
          <div className="tattoo-view-buttons">{(["front", "back", "left", "right"] as ViewPreset[]).map((item) => <button className={view === item ? "active" : ""} onClick={() => setView(item)} key={item}>{item === "front" ? t("front") : item === "back" ? t("back") : item === "left" ? t("left") : t("right")}</button>)}</div>
        </div>
        <div className="tattoo-canvas-wrap tattoo-canvas-v2">
          <TattooBodyCanvas gender={gender} tattoos={tattoos} selectedId={selectedId} focusZone={zone} view={view} placementMode={placementMode} onPlaced={applyPlacement} onReadyChange={setBodyReady} onUvPreviewChange={setUvPreviewUrls} />
          {!bodyReady && <div className="tattoo-loading"><LoaderCircle className="spin" size={20} /><span>{t("loadingBody")} {gender === "male" ? t("male") : t("female")}…</span></div>}
          {selected && placementMode && <div className="tattoo-place-callout"><MousePointer2 size={17} /><div><strong>{t("clickBody")}</strong><span>{t("clickBodyText")}</span></div></div>}
          {!tattoos.length && bodyReady && <div className="tattoo-empty tattoo-empty-v2"><UploadCloud size={19} /><div><strong>{t("addFirstTattoo")}</strong><span>{t("pngBest")}</span></div></div>}
          <div className="tattoo-model-badge"><Box size={12} /> {gender === "male" ? "Corpo_Masculino_OBJ_Normal.obj" : "Corpo_Feminino_OBJ_Normal.obj"}</div>
          <div className="tattoo-hint"><MousePointer2 size={13} /> {t("dragRotate")}</div>
        </div>
      </div>

      <aside className="tattoo-side tattoo-side-v3">
        <section>
          <div className="tattoo-section-head"><div><h3>{t("tattooImages")}</h3><small>{tattoos.length}/{MAX_TATTOOS}</small></div></div>
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.currentTarget.value = ""; }} />
          <button className="tattoo-drop tattoo-drop-v2" onClick={() => inputRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void addFiles(event.dataTransfer.files); }}><span><UploadCloud size={20} /></span><strong>{text.upload}</strong><small>.png transparente, .webp ou .jpg · até 2048 px</small></button>
          <div className="tattoo-list tattoo-list-v2">{tattoos.map((item, index) => <button className={selectedId === item.id ? "active" : ""} onClick={() => { setSelectedId(item.id); setZone(item.zone); if (item.target !== "both") setGender(item.target); }} key={item.id}><img src={item.url} alt="" /><span><strong>{index + 1}. {item.shopName}</strong><small>{item.target === "both" ? "Masculino + Feminino" : item.target === "male" ? "Masculino" : "Feminino"} · {anyPlaced(item) ? zoneLabels[item.zone] : t("notPlaced")}</small></span><i className={anyPlaced(item) ? "placed" : ""} /></button>)}</div>
          <small className="tattoo-side-help">Cada imagem vira uma overlay. Selecione uma e clique no corpo onde ela deve ficar.</small>
        </section>

        <section>
          <div className="tattoo-section-head"><div><h3>{t("placement")}</h3><small>{selected?.name || t("selectImage")}</small></div></div>
          {selected ? <div className="tattoo-placement-v3">
            <label className="tattoo-field">NAME IN THE SHOP<input value={selected.shopName} onChange={(event) => updateSelected({ shopName: event.target.value.slice(0, 80) })} /></label>
            <label className="tattoo-field">{t("bodyZone")}<select value={selected.zone} onChange={(event) => { const nextZone = event.target.value as Zone; updateSelected({ zone: nextZone }); setZone(nextZone); }}>{zoneButtons.map((item) => <option value={item} key={item}>{zoneLabels[item]}</option>)}</select></label>
            <div className="tattoo-uv-readout">editing <b>{gender === "male" ? "MALE" : "FEMALE"}</b> · on the ped: <b>{zoneLabels[selected.zone]}</b> · GTA UV <b>{activeTransform?.uvX.toFixed(3)}, {activeTransform?.uvY.toFixed(3)}</b>{activeTransform?.facing ? <> · face <b>{activeTransform.facing.toUpperCase()}</b></> : null}</div>
            <div className="tattoo-gender-target"><span>{t("gender")}</span><div><button className={selected.target === "male" ? "active" : ""} onClick={() => updateSelected({ target: "male" })}>MALE</button><button className={selected.target === "female" ? "active" : ""} onClick={() => updateSelected({ target: "female" })}>FEMALE</button><button className={selected.target === "both" ? "active" : ""} onClick={() => updateSelected({ target: "both" })}>BOTH</button></div><small>“Both” mantém ajustes independentes para masculino e feminino. Troque o corpo acima sem perder o outro ajuste.</small></div>
            <button className={`tattoo-place-button ${placementMode ? "active" : ""}`} onClick={() => setPlacementMode((value) => !value)}><MousePointer2 size={15} /> {activeTransform?.placed ? `${t("reposition")} ${gender === "male" ? t("male") : t("female")}` : `${t("selectPosition")} ${gender === "male" ? t("male") : t("female")}`}</button>
            <div className="tattoo-uv-preview-card">
              <div className="tattoo-uv-preview-head"><strong>UV PREVIEW · {zoneLabels[activePreviewZone]}</strong><small>{gender === "male" ? "MALE" : "FEMALE"} · textura real da região</small></div>
              <div className="tattoo-uv-preview-frame">
                {activeUvPreview ? <img src={activeUvPreview} alt={`Prévia UV ${zoneLabels[activePreviewZone]}`} /> : <div className="tattoo-uv-preview-empty">A UV 2D desta região aparece aqui depois do primeiro posicionamento.</div>}
              </div>
              <small className="tattoo-side-help">Agora você vê a tattoo grudada na superfície 3D e, aqui, a textura real da UV da região selecionada.</small>
            </div>

            <div className="tattoo-size-head"><span>{t("visualSize")}</span><button onClick={() => updateSelected({ aspectLocked: !selected.aspectLocked })}>{selected.aspectLocked ? "🔒 LOCKED" : "🔓 FREE"}</button></div>
            <div className="tattoo-double-control">
              <label>WIDTH <b>{activeTransform?.width.toFixed(2)}</b><input type="range" min="0.01" max={MAX_DIMENSION} step="0.01" value={activeTransform?.width || 0.16} onChange={(event) => setWidth(Number(event.target.value))} /><input type="number" min="0.01" max={MAX_DIMENSION} step="0.01" value={(activeTransform?.width || 0.16).toFixed(2)} onChange={(event) => setWidth(Number(event.target.value))} /></label>
              <label>HEIGHT <b>{activeTransform?.height.toFixed(2)}</b><input type="range" min="0.01" max={MAX_DIMENSION} step="0.01" value={activeTransform?.height || 0.16} onChange={(event) => setHeight(Number(event.target.value))} /><input type="number" min="0.01" max={MAX_DIMENSION} step="0.01" value={(activeTransform?.height || 0.16).toFixed(2)} onChange={(event) => setHeight(Number(event.target.value))} /></label>
            </div>
            {finalGtaScale && <div className={`tattoo-gta-scale-final ${Math.max(finalGtaScale.x, finalGtaScale.y) > 0.55 ? "warning" : ""}`}><span>{t("gtaFinalScale")}</span><b>{finalGtaScale.x.toFixed(3)} × {finalGtaScale.y.toFixed(3)}</b><small>XML · {GTA_ZONES[selected.zone]}{Math.max(finalGtaScale.x, finalGtaScale.y) > 0.55 ? ` · ${t("gtaScaleWarning")}` : ""}</small></div>}
            <label className="tattoo-range-control">{t("rotation")} <b>{(activeTransform?.rotation || 0).toFixed(0)}°</b><input type="range" min="-180" max="180" step="1" value={activeTransform?.rotation || 0} onChange={(event) => updateGenderTransform({ rotation: Number(event.target.value) })} /></label>
            <div className="tattoo-double-control tattoo-position-controls">
              <label>GTA X <input type="number" min="-0.5" max="1.5" step="0.005" value={(activeTransform?.uvX ?? 0.74).toFixed(3)} onChange={(event) => updateGenderTransform({ uvX: clamp(Number(event.target.value), -0.5, 1.5), placed: true })} /></label>
              <label>GTA Y <input type="number" min="-0.5" max="1.5" step="0.005" value={(activeTransform?.uvY ?? 0.55).toFixed(3)} onChange={(event) => updateGenderTransform({ uvY: clamp(Number(event.target.value), -0.5, 1.5), placed: true })} /></label>
            </div>
            <small className="tattoo-side-help">GTA X/Y são o ajuste avançado do XML. Para mover visualmente e recalcular automaticamente, use “Reposicionar no corpo”.</small>
            <label className="tattoo-range-control">{t("opacity")} <b>{Math.round(selected.opacity * 100)}%</b><input type="range" min="0.05" max="1" step="0.01" value={selected.opacity} onChange={(event) => updateSelected({ opacity: Number(event.target.value) })} /></label>
            <div className="tattoo-tint-row"><label><input type="checkbox" checked={selected.tintEnabled} onChange={(event) => updateSelected({ tintEnabled: event.target.checked })} /> Tint the ink</label><input type="color" value={selected.tintColor} onChange={(event) => updateSelected({ tintColor: event.target.value })} disabled={!selected.tintEnabled} /></div>
            <div className="tattoo-action-row"><button onClick={() => setPlacementMode(true)}>{t("adjust3d")}</button><button onClick={matchImageShape}>{t("matchShape")}</button><button onClick={resetSelected}><RotateCcw size={13} /> {t("reset")}</button></div>
            <div className="tattoo-toggle-row"><button className={selected.mirror ? "active" : ""} onClick={() => updateSelected({ mirror: !selected.mirror })}><FlipHorizontal2 size={14} /> {t("mirror")}</button><button className="tattoo-remove" onClick={removeSelected}><Trash2 size={14} /> {t("remove")}</button></div>
          </div> : <p className="tattoo-muted">Adicione ou selecione uma tatuagem para editar.</p>}
        </section>

        <section className="tattoo-resource-section">
          <h3>RESOURCE</h3>
          <label className="tattoo-resource-label">{t("resourceName")}<input className="tattoo-resource" value={resourceName} onChange={(event) => setResourceName(safeName(event.target.value))} maxLength={32} /></label>
          <small className="tattoo-side-help">A collection será <b>{safeName(resourceName)}_overlays</b>.</small>
        </section>
        <section className="tattoo-pack-list"><h3>IN THE ZIP</h3><p>› &lt;name&gt;_overlays.xml — PedDecorationCollection</p><p>› stream/*.ytd — uma textura DXT5 real por tattoo</p><p>› config_illenium.lua — illenium/qbx/fivem-appearance</p><p>› config_qb.lua — qb-tattooshop</p><p>› config_esx.lua — ESX tattoo shops</p><p>› config_rcore.lua — rcore_tattoos</p><p>› config_menyoo.xml — Menyoo / single-player</p><p>› config_standalone.lua — qualquer framework</p><p>› config_tattoos.json — lista completa</p></section>
        <section className="tattoo-build-section">
          <div className="tattoo-export-summary"><Eye size={14} /><span>{tattoos.filter((item) => anyPlaced(item)).length} de {tattoos.length} {t("positioned")}</span></div>
          <button className="tattoo-build" disabled={!tattoos.some((item) => item.placed) || building} onClick={buildPack}>{building ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />} {building ? `Gerando ${buildProgress}%` : t("buildTattoo")}</button>
          {building && <div className="tattoo-build-progress"><span style={{ width: `${buildProgress}%` }} /></div>}
          {buildError && <div className="tattoo-build-error">{buildError}</div>}
          <small className="tattoo-success-note">O ATLAS agora gera o YTD DXT5 dentro do navegador usando o template RSC7 do pack de referência.</small>
        </section>
      </aside>
    </div>
  );
}
