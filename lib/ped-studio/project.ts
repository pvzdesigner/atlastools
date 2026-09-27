import type { ParsedAsset, ParsedSkeleton } from "@/lib/rage/types";
import { analyzePedOptimization } from "./optimizer";
import { validatePed } from "./validator";
import type { PedBone, PedMetadata, PedProject, PedResourceDetection } from "./types";

function authoritativeVisualAssets(assets: ParsedAsset[]) {
  const ydd = assets.filter((asset) => asset.kind === "ydd" && asset.drawables.some((drawable) => drawable.meshes.length > 0));
  if (ydd.length > 0) return ydd;
  const yft = assets.filter((asset) => asset.kind === "yft" && asset.drawables.some((drawable) => drawable.meshes.length > 0));
  if (yft.length > 0) return yft;
  return assets.filter((asset) => asset.drawables.some((drawable) => drawable.meshes.length > 0));
}

function authoritativeSkeleton(assets: ParsedAsset[]): ParsedSkeleton | undefined {
  const ordered = [...assets.filter((asset) => asset.kind === "ydd"), ...assets.filter((asset) => asset.kind !== "ydd")];
  for (const asset of ordered) {
    for (const drawable of asset.drawables) if (drawable.skeleton?.bones.length) return drawable.skeleton;
  }
  return undefined;
}

export function createPedProject(input: { detection: PedResourceDetection; metadata: PedMetadata | null; assets: ParsedAsset[]; bones: PedBone[] }): PedProject {
  // One source of truth: YDD is the Ped visual dictionary. YFT geometry is only a
  // fallback when no YDD drawable is available, never a second copy layered over it.
  const visualAssets = authoritativeVisualAssets(input.assets);
  const meshes = visualAssets.flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
  const textures = input.assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures);
  const skeleton = authoritativeSkeleton(visualAssets.length ? visualAssets : input.assets);
  const sourceBytes = Object.values(input.detection.files).filter(Boolean).reduce((sum, file) => sum + file!.size, 0) + input.detection.extras.reduce((sum, file) => sum + file.size, 0);
  const optimization = analyzePedOptimization(sourceBytes, meshes, textures);
  const validation = validatePed({ detection: input.detection, metadata: input.metadata, meshes, textures, bones: input.bones, optimization });
  const now = Date.now();
  return {
    schemaVersion: 1,
    id: `ped:${input.detection.resourceName}:${now.toString(36)}`,
    resourceName: input.detection.resourceName,
    detection: input.detection,
    metadata: input.metadata,
    assets: input.assets,
    meshes,
    textures,
    skeleton,
    bones: input.bones,
    validation,
    optimization,
    textureOverrides: {},
    uvOverrides: {},
    createdAt: now,
    updatedAt: now,
  };
}
