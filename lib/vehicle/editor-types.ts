import type { ParsedMesh } from "../rage/types";

export type VehiclePartType =
  | "auto"
  | "body"
  | "glass"
  | "wheel"
  | "door"
  | "hood"
  | "boot"
  | "interior"
  | "collision"
  | "other";

export type VehicleWindowSlot =
  | "windshield_front"
  | "windshield_rear"
  | "front_left"
  | "front_right"
  | "rear_left"
  | "rear_right"
  | "middle_left"
  | "middle_right";

export type VehicleWheelSlot = "front_left" | "front_right" | "rear_left" | "rear_right" | "unknown";
export type WindowArmorLevel = 16 | 32 | 64 | "full";
export type ArmorGlassVisual = "original" | "light" | "dark";
export type TireArmorLevel = "none" | 16 | 32 | 64 | "full";
export type VehicleTireSlot = "front_left" | "front_right" | "rear_left" | "rear_right";
export type PerTireArmor = Record<VehicleTireSlot, TireArmorLevel>;
export type NormalizedWheels = {
  frontLeft?: ParsedMesh & { previewOnly?: boolean; mirroredFrom?: VehicleWheelSlot };
  frontRight?: ParsedMesh & { previewOnly?: boolean; mirroredFrom?: VehicleWheelSlot };
  rearLeft?: ParsedMesh & { previewOnly?: boolean; mirroredFrom?: VehicleWheelSlot };
  rearRight?: ParsedMesh & { previewOnly?: boolean; mirroredFrom?: VehicleWheelSlot };
};

export type MeshBounds = {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
};

export type VehiclePartAnalysis = {
  mesh: ParsedMesh;
  meshId: string;
  name: string;
  detectedType: Exclude<VehiclePartType, "auto">;
  effectiveType: Exclude<VehiclePartType, "auto">;
  confidence: number;
  evidence: string[];
  bounds: MeshBounds;
  vertices: number;
  triangles: number;
  sourceFile: string;
  parentLabel: string;
};

export type DetectedVehicleWindow = {
  meshId: string;
  label: string;
  slot: VehicleWindowSlot;
  gtaWindowIndex: number;
  confidence: number;
  bounds: MeshBounds;
};

export type DetectedVehicleWheel = {
  meshId: string;
  label: string;
  slot: VehicleWheelSlot;
  confidence: number;
  radius: number;
  width: number;
  bounds: MeshBounds;
};

export type VehicleAnalysis = {
  parts: VehiclePartAnalysis[];
  partById: Map<string, VehiclePartAnalysis>;
  windows: DetectedVehicleWindow[];
  wheels: DetectedVehicleWheel[];
  bounds: MeshBounds;
};

export type WindowArmorEntry = {
  /** Stable armor-window id. Physical windows may use a synthetic id even when
   * the render mesh combines several panes into one material. */
  meshId: string;
  /** Optional render mesh used only for viewport highlighting. */
  previewMeshId?: string;
  /** Authoritative YFT collision binding for this exact pane. */
  sourceFile?: string;
  physicsLod?: number;
  childIndex?: number;
  mappedMeshId?: string;
  slot: VehicleWindowSlot;
  gtaWindowIndex: number;
  /** Native GTA/FiveM eWindowId used by Smash/IsIntact natives (0..7). */
  nativeWindowIndex?: number;
  /** Backward-compatible alias kept for projects saved by RageCore <= 8.24.2. */
  smashWindowIndex?: number;
  /** Exact Fragment physics binding. Different panes must not silently share these. */
  groupIndex?: number;
  glassWindowIndex?: number;
  /** The collision was paired by place or by hand, so the YFT itself does not flag it as glass. */
  manualOverride?: boolean;
  /** Other windows use this same collision, so the strongest level among them goes to the YFT. */
  sharedCollision?: boolean;
  label: string;
  level: WindowArmorLevel;
  visual: ArmorGlassVisual;
};

export type VehicleProjectState = {
  version: 1;
  model: string;
  sourceBytes: number;
  manualClassifications: Record<string, VehiclePartType>;
  windowArmor: WindowArmorEntry[];
  glassAssignments?: Array<{
    key: string;
    meshId: string;
    label: string;
    sourceFile: string;
    childIndex: number;
    physicsLod: number;
    mappedMeshId: string;
    groupIndex?: number;
    glassWindowIndex?: number;
    materialId: number;
    manualOverride?: boolean;
  }>;
  /** Explicit user-confirmed fallback for addon cars whose YFT does not expose a reliable native glass binding. */
  manualGlassBindings?: Array<{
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
  }>;
  bodyArmor?: {
    enabled: boolean;
    level: "none" | "16t" | "32t" | "64t" | "full";
    flags: string[];
    damage: { collision: number; weapon: number; deformation: number; engine: number };
    runtime: { reinforcedTires: boolean; reinforcedFuelTank: boolean; tireArmorLevel?: "none" | 16 | 32 | 64 | "full"; perTireArmor?: PerTireArmor };
  };
  viewportHidden: string[];
  /** Destructive/removal state is persisted so the side Undo/Redo controls can restore it. */
  removals?: {
    hidden: string[];
    islands: Array<{
      key: string;
      meshId: string;
      label: number;
      faces: number[];
      triangleCount: number;
      partKey: string;
      materialKey: string;
      sourceFile: string;
      signature: { center: [number, number, number]; size: [number, number, number]; triangleRatio: number };
    }>;
  };
  optimisation?: { disabledLods: number[]; textureCap: number };
  updatedAt: string;
};

export const WINDOW_SLOT_LABELS: Record<VehicleWindowSlot, string> = {
  windshield_front: "Para-brisa dianteiro",
  windshield_rear: "Vidro traseiro",
  front_left: "Dianteiro esquerdo",
  front_right: "Dianteiro direito",
  rear_left: "Traseiro esquerdo",
  rear_right: "Traseiro direito",
  middle_left: "Central esquerdo",
  middle_right: "Central direito",
};

export const TIRE_SLOT_LABELS: Record<VehicleTireSlot, string> = {
  front_left: "Dianteiro esquerdo",
  front_right: "Dianteiro direito",
  rear_left: "Traseiro esquerdo",
  rear_right: "Traseiro direito",
};

/**
 * Canonical RageCore window index = official GTA/FiveM eWindowId.
 * Keep one numbering system everywhere to avoid visual pane / runtime pane mismatches.
 * 0 LF, 1 RF, 2 LR, 3 RR, 4 LM, 5 RM, 6 front windscreen, 7 rear windscreen.
 */
export const WINDOW_INDEX_BY_SLOT: Record<VehicleWindowSlot, number> = {
  front_left: 0,
  front_right: 1,
  rear_left: 2,
  rear_right: 3,
  middle_left: 4,
  middle_right: 5,
  windshield_front: 6,
  windshield_rear: 7,
};

export function windowArmorLabel(level: WindowArmorLevel) {
  return level === "full" ? "FULL" : `${level} tiros`;
}
