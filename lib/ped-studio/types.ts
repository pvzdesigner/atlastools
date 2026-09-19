import type { ParsedAsset, ParsedMesh, ParsedSkeleton, ParsedTexture } from "@/lib/rage/types";

export type PedSourceKind = "ydd" | "ytd" | "yft" | "ymt" | "peds.meta" | "fxmanifest.lua" | "__resource.lua" | "other";

export type PedSourceFile = {
  id: string;
  name: string;
  path: string;
  kind: PedSourceKind;
  size: number;
  bytes: Uint8Array;
};

export type PedResourceDetection = {
  resourceName: string;
  modelName: string;
  files: Partial<Record<Exclude<PedSourceKind, "other">, PedSourceFile>>;
  extras: PedSourceFile[];
  warnings: string[];
  conflicts: string[];
  manifest: "fxmanifest" | "legacy" | "missing";
};

export type PedMetadataProfile = "male" | "female" | "unknown";

export type PedMetadata = {
  rawXml: string;
  fields: Record<string, string>;
  modelName: string;
  profile: PedMetadataProfile;
  parseWarnings: string[];
};

export type PedBone = {
  id: string;
  name: string;
  /** Sequential index in the native Skeleton block when available. */
  index?: number;
  /** Native RAGE bone tag/id when available. */
  boneId?: number;
  sourceOffset: number;
  parentId?: string;
  parentIndex?: number;
  children: string[];
  rotation?: [number, number, number, number];
  translation?: [number, number, number];
  scale?: [number, number, number];
  source: "ydd-skeleton" | "yft-string-table" | "unknown";
};

export type PedValidationSeverity = "critical" | "major" | "warning" | "info";
export type PedValidationCategory = "files" | "drawable" | "textures" | "materials" | "skeleton" | "weights" | "metadata" | "resource" | "performance";

export type PedValidationIssue = {
  id: string;
  category: PedValidationCategory;
  severity: PedValidationSeverity;
  title: string;
  detail: string;
  fix?: "upgrade-manifest" | "resource-name" | "none";
};

export type PedValidationResult = {
  score: number;
  issues: PedValidationIssue[];
  counts: Record<PedValidationSeverity, number>;
  blocked: boolean;
};

export type PedTextureOverride = {
  name: string;
  rgba: Uint8Array;
  width: number;
  height: number;
  /** Optional descriptor resize. Omitted for ordinary replacement so the original GTA texture dimensions stay intact. */
  targetWidth?: number;
  targetHeight?: number;
};

export type PedUvOverride = {
  meshId: string;
  uvs: Float32Array;
};

export type PedOptimizationAnalysis = {
  sourceBytes: number;
  textureBytes: number;
  textureCount: number;
  materialCount: number;
  meshCount: number;
  triangles: number;
  duplicateTextureNames: string[];
  unusedTextureNames: string[];
  oversizedTextures: Array<{ name: string; width: number; height: number }>;
  estimatedVramBytes: number;
};

export type PedProject = {
  schemaVersion: 1;
  id: string;
  resourceName: string;
  detection: PedResourceDetection;
  metadata: PedMetadata | null;
  assets: ParsedAsset[];
  meshes: ParsedMesh[];
  textures: ParsedTexture[];
  /** Authoritative drawable skeleton used by the viewport/binding pipeline. */
  skeleton?: ParsedSkeleton;
  bones: PedBone[];
  validation: PedValidationResult;
  optimization: PedOptimizationAnalysis;
  textureOverrides: Record<string, PedTextureOverride>;
  uvOverrides: Record<string, PedUvOverride>;
  modifiedPedsMeta?: string;
  createdAt: number;
  updatedAt: number;
};
