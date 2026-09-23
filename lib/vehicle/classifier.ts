import type { ParsedMesh } from "../rage/types";
import {
  WINDOW_INDEX_BY_SLOT,
  WINDOW_SLOT_LABELS,
  type DetectedVehicleWheel,
  type DetectedVehicleWindow,
  type MeshBounds,
  type NormalizedWheels,
  type VehicleAnalysis,
  type VehiclePartAnalysis,
  type VehiclePartType,
  type VehicleWheelSlot,
  type VehicleWindowSlot,
} from "./editor-types";

const EMPTY_BOUNDS: MeshBounds = {
  min: [0, 0, 0], max: [0, 0, 0], center: [0, 0, 0], size: [0.001, 0.001, 0.001],
};

function semanticText(mesh: ParsedMesh) {
  return `${mesh.name} ${mesh.drawableName} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")}`.toLowerCase();
}

export function boundsForMesh(mesh: ParsedMesh): MeshBounds {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let index = 0; index + 2 < mesh.positions.length; index += 3) {
    const x = mesh.positions[index], y = mesh.positions[index + 1], z = mesh.positions[index + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) return EMPTY_BOUNDS;
  return {
    min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    size: [Math.max(0.001, maxX - minX), Math.max(0.001, maxY - minY), Math.max(0.001, maxZ - minZ)],
  };
}

function mergeBounds(bounds: MeshBounds[]): MeshBounds {
  if (!bounds.length) return EMPTY_BOUNDS;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const item of bounds) for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = Math.min(min[axis], item.min[axis]);
    max[axis] = Math.max(max[axis], item.max[axis]);
  }
  return {
    min, max,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    size: [Math.max(0.001, max[0] - min[0]), Math.max(0.001, max[1] - min[1]), Math.max(0.001, max[2] - min[2])],
  };
}

function scoreGlass(mesh: ParsedMesh, bounds: MeshBounds, vehicle: MeshBounds) {
  const value = semanticText(mesh);
  let score = 0;
  const evidence: string[] = [];
  if (/(windscreen|windshield|wind_screen|vehglass)/.test(value)) { score += 60; evidence.push("nome de para-brisa/vehglass"); }
  if (/(glass|window|screen)/.test(value)) { score += 42; evidence.push("nome/material de vidro"); }
  if (/(vehicle_mesh|generic|vehicle_generic)/.test(value) && /(glass|window)/.test(value)) score += 12;
  if (/(light|lamp|mirror|badge|logo|interior)/.test(value)) score -= 38;
  const relativeZ = (bounds.center[2] - vehicle.min[2]) / vehicle.size[2];
  const relativeArea = (bounds.size[0] * bounds.size[1]) / Math.max(0.001, vehicle.size[0] * vehicle.size[1]);
  const thin = Math.min(...bounds.size) / Math.max(...bounds.size);
  if (relativeZ > 0.38 && relativeZ < 0.94) { score += 8; evidence.push("posição compatível com janela"); }
  if (thin < 0.18 && relativeArea < 0.55) { score += 8; evidence.push("geometria fina"); }
  if (mesh.indices.length < 12) score -= 20;
  return { score, evidence };
}

function scoreWheel(mesh: ParsedMesh, bounds: MeshBounds, vehicle: MeshBounds) {
  const value = semanticText(mesh);
  let score = 0;
  const evidence: string[] = [];
  if (/(wheel_[lrmf]|wheel|rim|alloy|tyre|tire)/.test(value)) { score += 58; evidence.push("nome/material de roda"); }
  if (/(brake|disc|rotor|caliper|hub|spoke)/.test(value)) { score += 32; evidence.push("componente de roda"); }
  if (/(steering|wheel_arch|spare)/.test(value)) score -= 24;
  const low = (bounds.center[2] - vehicle.min[2]) / vehicle.size[2] < 0.46;
  const side = Math.abs(bounds.center[0] - vehicle.center[0]) / Math.max(0.001, vehicle.size[0]) > 0.25;
  const sorted = [...bounds.size].sort((a, b) => a - b);
  const radialSimilarity = sorted[1] / Math.max(0.001, sorted[2]);
  const thinRatio = sorted[0] / Math.max(0.001, sorted[2]);
  if (low && side) { score += 14; evidence.push("posição próxima ao eixo"); }
  if (radialSimilarity > 0.58 && thinRatio < 0.62) { score += 14; evidence.push("proporção radial"); }
  const tooLarge = bounds.size.some((size, axis) => size > vehicle.size[axis] * 0.72);
  if (tooLarge) score -= 45;
  return { score, evidence };
}

function semanticType(mesh: ParsedMesh, glassScore: number, wheelScore: number): { type: Exclude<VehiclePartType, "auto">; confidence: number; evidence: string[] } {
  const value = semanticText(mesh);
  const detailRules: Array<[Exclude<VehiclePartType, "auto">, RegExp]> = [
    ["tire", /(tyre|tire|pneu)/], ["plate", /(license|licence|number.?plate|placa)/],
    ["badge", /(badge|emblem|logo)/], ["light", /(headlight|taillight|headlamp|tail.?lamp|farol)/],
    ["roof", /(roof|teto)/], ["bumper", /(bumper|para.?choque)/], ["extra", /(?:^|[^a-z])extra[_ -]?\d*/],
  ];
  const detail = detailRules.find(([, pattern]) => pattern.test(value));
  if (detail) return { type: detail[0], confidence: 88, evidence: ["nome/material específico da peça"] };
  if (glassScore >= 46) return { type: "glass", confidence: Math.min(100, glassScore), evidence: [] };
  if (wheelScore >= 48) return { type: "wheel", confidence: Math.min(100, wheelScore), evidence: [] };
  if (/(collision|bound|physics\d+_child)/.test(value)) return { type: "collision", confidence: 92, evidence: ["drawable física/collision"] };
  if (/(door|porta)[_ -]?(lf|rf|lr|rr|front|rear)?/.test(value)) return { type: "door", confidence: 88, evidence: ["nome de porta"] };
  if (/(bonnet|hood|capo)/.test(value)) return { type: "hood", confidence: 90, evidence: ["nome de capô"] };
  if (/(boot|trunk|tailgate|porta.?malas)/.test(value)) return { type: "boot", confidence: 90, evidence: ["nome de porta-malas"] };
  if (/(interior|dashboard|dash|seat|steering|carpet)/.test(value)) return { type: "interior", confidence: 82, evidence: ["nome/material interno"] };
  if (/(body|chassis|shell|roof|bumper|fender|quarter)/.test(value)) return { type: "body", confidence: 78, evidence: ["nome de carroceria"] };
  return { type: "other", confidence: 24, evidence: ["sem evidência suficiente"] };
}

function windowSlot(mesh: ParsedMesh, bounds: MeshBounds, vehicle: MeshBounds): VehicleWindowSlot {
  const value = semanticText(mesh);
  // Resolve explicit left/right panes BEFORE generic front/rear wording.
  // Names such as "front_left_glass" used to match /front.*glass/ and were
  // incorrectly collapsed into the windscreen slot, which could alias panes.
  if (/(window[_ -]?(lf|fl)|door[_ -]?dside[_ -]?f|front[_ -]?left|left[_ -]?front|driver.*front)/.test(value)) return "front_left";
  if (/(window[_ -]?(rf|fr)|door[_ -]?pside[_ -]?f|front[_ -]?right|right[_ -]?front|passenger.*front)/.test(value)) return "front_right";
  if (/(window[_ -]?(lr|rl)|door[_ -]?dside[_ -]?r|rear[_ -]?left|left[_ -]?rear|driver.*rear)/.test(value)) return "rear_left";
  if (/(window[_ -]?rr|door[_ -]?pside[_ -]?r|rear[_ -]?right|right[_ -]?rear|passenger.*rear)/.test(value)) return "rear_right";
  if (/(window[_ -]?lm|middle[_ -]?left|mid[_ -]?left|quarter[_ -]?left)/.test(value)) return "middle_left";
  if (/(window[_ -]?rm|middle[_ -]?right|mid[_ -]?right|quarter[_ -]?right)/.test(value)) return "middle_right";
  if (/(windscreen[_ -]?r|windshield[_ -]?r|rear.*(windscreen|windshield|screen)|backlight)/.test(value) && !/(left|right|_lr|_rr)/.test(value)) return "windshield_rear";
  if (/(windscreen[_ -]?[f]?|windshield[_ -]?[f]?|front.*(windscreen|windshield|screen)|windscreen_f)/.test(value) && !/(left|right|_lf|_rf)/.test(value)) return "windshield_front";
  const left = /(_l\b|left|_lf|_lr|window_l|door_l)/.test(value) || (!/(_r\b|right|_rf|_rr|window_r|door_r)/.test(value) && bounds.center[0] < vehicle.center[0]);
  const front = /(_f\b|front|_lf|_rf)/.test(value) || (!/(_r\b|rear|back|_lr|_rr)/.test(value) && bounds.center[1] >= vehicle.center[1]);
  const middle = /(middle|mid|quarter|extra)/.test(value);
  if (middle) return left ? "middle_left" : "middle_right";
  if (front) return left ? "front_left" : "front_right";
  return left ? "rear_left" : "rear_right";
}

function wheelSlot(bounds: MeshBounds, vehicle: MeshBounds): VehicleWheelSlot {
  const xOffset = bounds.center[0] - vehicle.center[0];
  const yOffset = bounds.center[1] - vehicle.center[1];
  if (Math.abs(xOffset) < vehicle.size[0] * 0.18) return "unknown";
  const left = xOffset < 0;
  const front = yOffset >= 0;
  if (front) return left ? "front_left" : "front_right";
  return left ? "rear_left" : "rear_right";
}

function bestUniqueByIndex(windows: DetectedVehicleWindow[]) {
  const selected = new Map<number, DetectedVehicleWindow>();
  for (const window of windows) {
    const current = selected.get(window.gtaWindowIndex);
    if (!current || window.confidence > current.confidence) selected.set(window.gtaWindowIndex, window);
  }
  return [...selected.values()].sort((a, b) => a.gtaWindowIndex - b.gtaWindowIndex);
}

function bestUniqueWheels(wheels: DetectedVehicleWheel[]) {
  const selected = new Map<VehicleWheelSlot, DetectedVehicleWheel>();
  const unknown: DetectedVehicleWheel[] = [];
  for (const wheel of wheels) {
    if (wheel.slot === "unknown") { unknown.push(wheel); continue; }
    const current = selected.get(wheel.slot);
    if (!current || wheel.confidence > current.confidence) selected.set(wheel.slot, wheel);
  }
  return [...selected.values(), ...unknown.slice(0, Math.max(0, 4 - selected.size))];
}

const WHEEL_SLOT_ORDER: Array<{ key: keyof NormalizedWheels; slot: VehicleWheelSlot; mirror?: VehicleWheelSlot }> = [
  { key: "frontLeft", slot: "front_left", mirror: "front_right" },
  { key: "frontRight", slot: "front_right", mirror: "front_left" },
  { key: "rearLeft", slot: "rear_left", mirror: "rear_right" },
  { key: "rearRight", slot: "rear_right", mirror: "rear_left" },
];

function wheelMeshById(meshes: ParsedMesh[], meshId: string): ParsedMesh | undefined {
  return meshes.find((m) => m.id === meshId);
}

function cloneMeshAsPreview(mesh: ParsedMesh, targetSlot: VehicleWheelSlot, sourceSlot: VehicleWheelSlot, vehicleBounds: MeshBounds): ParsedMesh & { previewOnly: true; mirroredFrom: VehicleWheelSlot } {
  const sourceXSign = sourceSlot === "front_left" || sourceSlot === "rear_left" ? -1 : 1;
  const targetXSign = targetSlot === "front_left" || targetSlot === "rear_left" ? -1 : 1;
  const targetYSign = targetSlot === "front_left" || targetSlot === "front_right" ? 1 : -1;
  const mirrorX = sourceXSign !== targetXSign;
  const sourceBounds = boundsForMesh(mesh);
  const lateralOffset = Math.max(Math.abs(sourceBounds.center[0] - vehicleBounds.center[0]), vehicleBounds.size[0] * 0.34);
  const axleOffset = Math.max(Math.abs(sourceBounds.center[1] - vehicleBounds.center[1]), vehicleBounds.size[1] * 0.30);
  const targetCenterX = vehicleBounds.center[0] + targetXSign * lateralOffset;
  const targetCenterY = vehicleBounds.center[1] + targetYSign * axleOffset;
  const positions = new Float32Array(mesh.positions);
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const localX = positions[i] - sourceBounds.center[0];
    positions[i] = targetCenterX + (mirrorX ? -localX : localX);
    positions[i + 1] += targetCenterY - sourceBounds.center[1];
  }
  const indices = new Uint32Array(mesh.indices);
  if (mirrorX) for (let i = 0; i + 2 < indices.length; i += 3) {
    const swap = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = swap;
  }
  const normals = mesh.normals ? new Float32Array(mesh.normals) : undefined;
  if (mirrorX && normals) for (let i = 0; i + 2 < normals.length; i += 3) normals[i] *= -1;
  return {
    ...mesh,
    id: `${mesh.id}__preview_${targetSlot}`,
    name: `${mesh.name || "wheel"} (${targetSlot} preview)`,
    positions,
    indices,
    normals,
    uvs: mesh.uvs.slice(),
    previewOnly: true,
    mirroredFrom: sourceSlot,
    source: { indexDataOffset: -1, indexCount: 0, fileName: mesh.source?.fileName, synthetic: true },
  };
}

export function normalizeVehicleWheels(meshes: ParsedMesh[], wheels: DetectedVehicleWheel[], vehicleBounds: MeshBounds): NormalizedWheels {
  const result: NormalizedWheels = {};
  const bySlot = new Map<VehicleWheelSlot, DetectedVehicleWheel>();
  for (const wheel of wheels) {
    if (wheel.slot !== "unknown") bySlot.set(wheel.slot, wheel);
  }
  const ordered = WHEEL_SLOT_ORDER.slice();
  for (const entry of ordered) {
    const detected = bySlot.get(entry.slot);
    if (detected) {
      const native = wheelMeshById(meshes, detected.meshId);
      if (native) result[entry.key] = native;
    }
  }
  const anyNative = ordered.some((e) => result[e.key]);
  if (!anyNative) return result;
  for (const entry of ordered) {
    if (result[entry.key]) continue;
    const candidateSlots: VehicleWheelSlot[] = [];
    if (entry.mirror) candidateSlots.push(entry.mirror);
    const sameYOther: VehicleWheelSlot = entry.slot === "front_left" ? "rear_left"
      : entry.slot === "front_right" ? "rear_right"
      : entry.slot === "rear_left" ? "front_left"
      : "front_right";
    candidateSlots.push(sameYOther);
    const mirrorOfSameY: VehicleWheelSlot = sameYOther === "front_left" ? "front_right"
      : sameYOther === "front_right" ? "front_left"
      : sameYOther === "rear_left" ? "rear_right"
      : "rear_left";
    candidateSlots.push(mirrorOfSameY);
    for (const candidate of candidateSlots) {
      const slotKey = ordered.find((e) => e.slot === candidate)!.key;
      const donor = result[slotKey];
      if (!donor) continue;
      result[entry.key] = cloneMeshAsPreview(donor, entry.slot, candidate, vehicleBounds);
      break;
    }
  }
  return result;
}

export function analyzeVehicleMeshes(meshes: ParsedMesh[], manual: ReadonlyMap<string, VehiclePartType> = new Map()): VehicleAnalysis {
  const boundsById = new Map(meshes.map((mesh) => [mesh.id, boundsForMesh(mesh)]));
  const vehicleBounds = mergeBounds([...boundsById.values()]);
  const parts: VehiclePartAnalysis[] = [];
  const windows: DetectedVehicleWindow[] = [];
  const wheels: DetectedVehicleWheel[] = [];

  for (const mesh of meshes) {
    const bounds = boundsById.get(mesh.id) || EMPTY_BOUNDS;
    const glass = scoreGlass(mesh, bounds, vehicleBounds);
    const wheel = scoreWheel(mesh, bounds, vehicleBounds);
    const detected = semanticType(mesh, glass.score, wheel.score);
    const manualType = manual.get(mesh.id);
    const effectiveType = manualType && manualType !== "auto" ? manualType : detected.type;
    const evidence = [...new Set([...detected.evidence, ...(effectiveType === "glass" ? glass.evidence : []), ...(effectiveType === "wheel" ? wheel.evidence : [])])];
    const confidence = manualType && manualType !== "auto" ? 100 : detected.confidence;
    const part: VehiclePartAnalysis = {
      mesh, meshId: mesh.id, name: mesh.name || mesh.drawableName || "Peça sem nome",
      detectedType: detected.type, effectiveType, confidence, evidence, bounds,
      vertices: Math.floor(mesh.positions.length / 3), triangles: Math.floor(mesh.indices.length / 3),
      sourceFile: mesh.source?.fileName || "arquivo atual", parentLabel: mesh.drawableName || "chassis",
    };
    parts.push(part);
    if (effectiveType === "glass") {
      const slot = windowSlot(mesh, bounds, vehicleBounds);
      windows.push({ meshId: mesh.id, label: WINDOW_SLOT_LABELS[slot], slot, gtaWindowIndex: WINDOW_INDEX_BY_SLOT[slot], confidence: Math.max(confidence, glass.score), bounds });
    }
    if (effectiveType === "wheel" || effectiveType === "tire") {
      const slot = wheelSlot(bounds, vehicleBounds);
      const dimensions = [...bounds.size].sort((a, b) => a - b);
      wheels.push({ meshId: mesh.id, label: mesh.name || `Roda ${slot}`, slot, confidence: Math.max(confidence, wheel.score), radius: dimensions[2] / 2, width: dimensions[0], bounds });
    }
  }
  return { parts, partById: new Map(parts.map((part) => [part.meshId, part])), windows: bestUniqueByIndex(windows), wheels: bestUniqueWheels(wheels), bounds: vehicleBounds };
}
