import type { ParsedMesh, ParsedTexture } from "./types";
import { meshHasUsableUv } from "./uv";
import { resolveMeshTexture, textureKey } from "./texture-target";

export type WeaponUvGroup = {
  id: string;
  label: string;
  meshes: ParsedMesh[];
  triangles: number;
  score: number;
  material: string;
  drawable: string;
};

function attachmentPenalty(value: string) {
  const lower = value.toLowerCase();
  if (/scope|sight|optic|muzzle|barrel|suppress|silencer|clip|magazine|mag_|flash|laser|light|stock|butt|reticle/.test(lower)) return 500;
  return 0;
}

function bodyBonus(value: string) {
  const lower = value.toLowerCase();
  let score = 0;
  if (/body|receiver|frame|slide|grip|weapon|gun|pistol|rifle|smg|shotgun/.test(lower)) score += 160;
  if (/diff|diffuse|albedo|finish|paint/.test(lower)) score += 60;
  return score;
}

function meshTriangles(mesh: ParsedMesh) {
  return Math.max(0, Math.floor(mesh.indices.length / 3));
}

function cleanLabel(mesh: ParsedMesh) {
  const raw = mesh.name || mesh.materialName || mesh.drawableName || "Mesh";
  return raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 70) || "Mesh";
}

export function buildWeaponUvGroups(meshes: ParsedMesh[], textures: ParsedTexture[], selectedTexture?: ParsedTexture) {
  const selectedKey = textureKey(selectedTexture?.name);
  const usable = meshes.filter((mesh) => meshHasUsableUv(mesh));
  const candidates = usable.filter((mesh) => {
    if (!selectedKey) return true;
    const resolved = resolveMeshTexture(mesh, textures, "weapon");
    const names = [resolved?.name, mesh.textureName, ...(mesh.textureNames || []), ...(mesh.textureReferences || []).map((ref) => ref.name)];
    return names.some((name) => textureKey(name) === selectedKey);
  });
  const working = candidates.length ? candidates : usable;

  const byMaterial = new Map<string, ParsedMesh[]>();
  for (const mesh of working) {
    const key = `${mesh.drawableName || "drawable"}::${mesh.materialIndex}::${mesh.materialName || "material"}`;
    const list = byMaterial.get(key) || [];
    list.push(mesh);
    byMaterial.set(key, list);
  }

  const groups: WeaponUvGroup[] = [];
  for (const [key, list] of byMaterial) {
    const triangles = list.reduce((sum, mesh) => sum + meshTriangles(mesh), 0);
    const representative = [...list].sort((a, b) => meshTriangles(b) - meshTriangles(a))[0];
    const text = `${representative.name} ${representative.materialName} ${representative.drawableName}`;
    const score = Math.log2(1 + triangles) * 30 + bodyBonus(text) - attachmentPenalty(text);
    groups.push({
      id: `material:${key}`,
      label: `${cleanLabel(representative)} · ${representative.materialName || "material"}`,
      meshes: list,
      triangles,
      score,
      material: representative.materialName || "material",
      drawable: representative.drawableName || "drawable",
    });
  }

  for (const mesh of working) {
    const triangles = meshTriangles(mesh);
    const text = `${mesh.name} ${mesh.materialName} ${mesh.drawableName}`;
    groups.push({
      id: `mesh:${mesh.id}`,
      label: cleanLabel(mesh),
      meshes: [mesh],
      triangles,
      score: Math.log2(1 + triangles) * 28 + bodyBonus(text) - attachmentPenalty(text) + 12,
      material: mesh.materialName || "material",
      drawable: mesh.drawableName || "drawable",
    });
  }

  return groups
    .filter((group) => group.triangles > 0)
    .sort((a, b) => b.score - a.score || b.triangles - a.triangles);
}

export function smartWeaponUvGroup(groups: WeaponUvGroup[]) {
  return groups.find((group) => group.id.startsWith("material:") && group.score > 0) || groups[0];
}
