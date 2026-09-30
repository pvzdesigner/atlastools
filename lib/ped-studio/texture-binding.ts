import type { ParsedMesh, ParsedTexture, ParsedTextureReference } from "@/lib/rage/types";
import { textureKey } from "@/lib/rage/texture-target";

export type PedTextureSlot = "diffuse" | "normal" | "specular" | "emissive" | "detail" | "other";

export type PedTextureBindingReference = {
  materialId: string;
  materialName: string;
  meshId: string;
  meshName: string;
  slot: PedTextureSlot;
  shaderParameter?: string;
  samplerType?: number;
  parameterIndex?: number;
};

export type PedTextureBinding = {
  textureId: string;
  textureName: string;
  references: PedTextureBindingReference[];
};

function inferSlot(name: string, fallback?: ParsedTextureReference["slot"]): PedTextureSlot {
  if (fallback === "livery") return "diffuse";
  if (fallback) return fallback;
  const lower = name.toLowerCase();
  if (/(^|[_\-.])(normal|norm|nrm|nm)([_\-.]|$)|_normal_/i.test(lower)) return "normal";
  if (/(^|[_\-.])(spec|specular|sp)([_\-.]|$)|_spec_/i.test(lower)) return "specular";
  if (/(^|[_\-.])(emissive|emiss|emit|glow)([_\-.]|$)/i.test(lower)) return "emissive";
  if (/(^|[_\-.])(detail|noise|crease|bump|rough|roughness|metal|mask)([_\-.]|$)/i.test(lower)) return "detail";
  if (/(^|[_\-.])(diff|diffuse|albedo|color|colour|d)([_\-.]|$)|_diff_/i.test(lower)) return "diffuse";
  return "other";
}

function materialId(mesh: ParsedMesh) {
  return `${mesh.source?.fileName || "asset"}:${mesh.drawableName}:${mesh.materialIndex}:${mesh.materialName}`;
}

export function meshPedTextureReferences(mesh: ParsedMesh): Array<{ name: string; slot: PedTextureSlot; samplerType?: number; parameterIndex?: number; shaderParameter?: string }> {
  const explicit = mesh.textureReferences || [];
  const seen = new Set<string>();
  const refs: Array<{ name: string; slot: PedTextureSlot; samplerType?: number; parameterIndex?: number; shaderParameter?: string }> = [];
  for (const ref of explicit) {
    const key = textureKey(ref.name);
    if (!key || seen.has(`${key}:${ref.slot || ""}`)) continue;
    seen.add(`${key}:${ref.slot || ""}`);
    refs.push({
      name: ref.name,
      slot: inferSlot(ref.name, ref.slot),
      samplerType: ref.samplerType,
      parameterIndex: ref.parameterIndex,
      shaderParameter: ref.parameterName || (ref.parameterIndex == null ? undefined : `Sampler[${ref.parameterIndex}]`),
    });
  }
  for (const name of [mesh.textureName, ...(mesh.textureNames || [])]) {
    if (!name) continue;
    const key = textureKey(name);
    if (!key || refs.some((entry) => textureKey(entry.name) === key)) continue;
    refs.push({ name, slot: inferSlot(name) });
  }
  return refs;
}

export function buildPedTextureBindings(meshes: ParsedMesh[], textures: ParsedTexture[]) {
  const available = new Map(textures.map((texture) => [textureKey(texture.name), texture]));
  const bindings = new Map<string, PedTextureBinding>();
  for (const mesh of meshes) {
    for (const ref of meshPedTextureReferences(mesh)) {
      const key = textureKey(ref.name);
      const texture = available.get(key);
      if (!texture) continue;
      const binding = bindings.get(key) || { textureId: `${texture.sourceFileName || "ytd"}:${key}`, textureName: texture.name, references: [] };
      binding.references.push({
        materialId: materialId(mesh),
        materialName: mesh.materialName,
        meshId: mesh.id,
        meshName: mesh.name,
        slot: ref.slot,
        shaderParameter: ref.shaderParameter,
        samplerType: ref.samplerType,
        parameterIndex: ref.parameterIndex,
      });
      bindings.set(key, binding);
    }
  }
  return bindings;
}

export function pedTextureSlotsForMesh(mesh: ParsedMesh, textures: ParsedTexture[]) {
  const available = new Map(textures.map((texture) => [textureKey(texture.name), texture]));
  const resolved: Partial<Record<PedTextureSlot, ParsedTexture>> = {};
  for (const ref of meshPedTextureReferences(mesh)) {
    const texture = available.get(textureKey(ref.name));
    if (!texture) continue;
    if (!resolved[ref.slot]) resolved[ref.slot] = texture;
    if (ref.slot === "other" && !resolved.diffuse) resolved.diffuse = texture;
  }
  if (!resolved.diffuse) {
    const fallback = [mesh.textureName, ...(mesh.textureNames || [])]
      .map((name) => available.get(textureKey(name)))
      .find(Boolean);
    if (fallback) resolved.diffuse = fallback;
  }
  return resolved;
}

export function meshesUsingTexture(bindings: Map<string, PedTextureBinding>, textureName: string) {
  const binding = bindings.get(textureKey(textureName));
  return new Set(binding?.references.map((reference) => reference.meshId) || []);
}
