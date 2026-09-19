import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import type { PedOptimizationAnalysis } from "./types";

function key(value?: string) { return (value || "").toLowerCase().replace(/\.(dds|png|ytd)$/g, "").replace(/[^a-z0-9]/g, ""); }

export function analyzePedOptimization(sourceBytes: number, meshes: ParsedMesh[], textures: ParsedTexture[]): PedOptimizationAnalysis {
  const references = new Set(meshes.flatMap((mesh) => [mesh.textureName, ...(mesh.textureNames || [])]).map(key).filter(Boolean));
  const counts = new Map<string, number>();
  for (const texture of textures) counts.set(key(texture.name), (counts.get(key(texture.name)) || 0) + 1);
  const duplicateTextureNames = [...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name);
  const unusedTextureNames = textures.filter((texture) => !references.has(key(texture.name))).map((texture) => texture.name);
  const oversizedTextures = textures.filter((texture) => texture.width > 4096 || texture.height > 4096).map((texture) => ({ name: texture.name, width: texture.width, height: texture.height }));
  const materialCount = new Set(meshes.map((mesh) => `${mesh.materialIndex}:${mesh.materialName}`)).size;
  const triangles = meshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
  const textureBytes = textures.reduce((sum, texture) => sum + texture.data.byteLength, 0);
  const estimatedVramBytes = textures.reduce((sum, texture) => sum + Math.ceil(texture.width * texture.height * 4 * 1.333), 0);
  return { sourceBytes, textureBytes, textureCount: textures.length, materialCount, meshCount: meshes.length, triangles, duplicateTextureNames, unusedTextureNames, oversizedTextures, estimatedVramBytes };
}
