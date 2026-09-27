import type { ParsedMesh, ParsedTexture } from "./types";

export type TextureDomain = "vehicle" | "livery" | "clothing" | "weapon" | "ped";

export function textureKey(value?: string) {
  return (value || "").toLowerCase().replace(/\.(dds|png)$/i, "");
}

export function isVehicleLiveryTexture(name: string) {
  return /(?:^|[_\-.])(?:sign_?\d+|livery|wrap|decal)(?:[_\-.]|$)/i.test(textureKey(name));
}

function nameScore(name: string, domain: TextureDomain) {
  const lower = textureKey(name);
  let score = 0;

  // These are almost never the editable colour/albedo sheet.
  if (/(^|[_\-.])(normal|norm|nrm|nrml|spec|specular|specmap|glos|gloss|rough|roughness|metal|metallic|ao|lcao|ambient|detail|noise|env|cube|bump|height|flake)([_\-.]|$)/i.test(lower)) score -= 240;
  if (/(^|[_\-.])(n|nm|s|sp|r|m)([_\-.]|$)/i.test(lower)) score -= 36;

  if (/(^|[_\-.])(d|diff|diffuse|albedo|color|colour)([_\-.]|$)/i.test(lower)) score += 34;
  if (/_d$/i.test(lower) || /_diff$/i.test(lower) || /_diffuse$/i.test(lower)) score += 24;

  if (domain === "vehicle") {
    if (/(body|shell|paint|carpaint|vehicle|exterior|coachwork)/i.test(lower)) score += 58;
    if (/(sign|badge|emblem|logo|plate|license|dial|font|light|lamp|glass|window|wheel|tire|tyre|interior|seat|dash)/i.test(lower)) score -= 48;
    if (/(plastics|trim)/i.test(lower)) score -= 8;
  } else if (domain === "livery") {
    if (/(livery|sign|wrap|skin|decal|body|shell|paint|carpaint|vehicle[_-]?paint)/i.test(lower)) score += 78;
    if (/(plate|license|dial|font|light|lamp|glass|window|wheel|tire|tyre|interior|seat|dash)/i.test(lower)) score -= 65;
  } else if (domain === "clothing") {
    if (/(jbib|lowr|feet|accs|berd|task|uppr|decl|hand|hair|uni|diff)/i.test(lower)) score += 34;
    if (/(normal|spec|detail|bump|crease)/i.test(lower)) score -= 70;
  } else if (domain === "weapon") {
    if (/(weapon|gun|pistol|rifle|smg|shotgun|sniper|diff|body|receiver|finish)/i.test(lower)) score += 28;
    if (/(normal|spec|detail|scope|reticle|muzzleflash|flash|decal)/i.test(lower)) score -= 55;
  } else if (domain === "ped") {
    if (/(head|body|skin|hair|teeth|eyes|diff|diffuse|albedo|color)/i.test(lower)) score += 42;
    if (/(normal|norm|nrm|spec|specular|detail|bump|rough|mask)/i.test(lower)) score -= 72;
  }
  return score;
}

export function textureTargetScore(texture: ParsedTexture, domain: TextureDomain) {
  const pixels = Math.max(1, texture.width * texture.height);
  let score = nameScore(texture.name, domain) + Math.log2(pixels) * 3;
  const minSide = Math.min(texture.width, texture.height);
  if (minSide < 32) score -= 110;
  else if (minSide < 64) score -= 70;
  else if (minSide < 128) score -= 34;
  else if (minSide >= 512) score += 18;
  if (pixels >= 1024 * 1024) score += 20;
  // Livery placeholders are often 16x16. Size must not make a specular map
  // outrank the actual paintable sheet referenced by the vehicle material.
  if ((domain === "vehicle" || domain === "livery") && isVehicleLiveryTexture(texture.name)) score += 260;
  return score;
}

export function meshTextureCandidates(mesh: ParsedMesh, textures: ParsedTexture[], domain: TextureDomain) {
  const available = new Map<string, ParsedTexture>();
  for (const texture of textures) available.set(textureKey(texture.name), texture);
  const seen = new Set<string>();
  const output: ParsedTexture[] = [];
  // Some GTA shaders expose the diffuse sheet through the material/shader name
  // while the parsed sampler list also contains tiny utility maps (signs, fonts,
  // lights). Include an exact material-name match so Vehicle Editor does not
  // accidentally pick a 16×16 utility texture for a body mesh.
  for (const name of [mesh.materialName, mesh.textureName, ...(mesh.textureNames || [])]) {
    const key = textureKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const texture = available.get(key);
    if (texture) output.push(texture);
  }
  const auxiliary = new Set((mesh.textureReferences || []).filter(ref => ["normal", "specular", "detail"].includes(ref.slot || "")).map(ref => textureKey(ref.name)));
  const candidates = domain === "vehicle" || domain === "livery" ? output.filter(texture => !auxiliary.has(textureKey(texture.name))) : output;
  return candidates.sort((a, b) => textureTargetScore(b, domain) - textureTargetScore(a, domain));
}

export function resolveMeshTexture(mesh: ParsedMesh, textures: ParsedTexture[], domain: TextureDomain) {
  return meshTextureCandidates(mesh, textures, domain)[0];
}

export function preferredTextureForMeshes(meshes: ParsedMesh[], textures: ParsedTexture[], domain: TextureDomain) {
  if (!textures.length) return undefined;
  const usage = new Map<string, number>();
  for (const mesh of meshes) {
    const triangles = Math.max(1, Math.floor(mesh.indices.length / 3));
    const candidates = meshTextureCandidates(mesh, textures, domain);
    candidates.forEach((texture, index) => {
      const key = textureKey(texture.name);
      const rankWeight = index === 0 ? 1 : index === 1 ? 0.22 : 0.06;
      usage.set(key, (usage.get(key) || 0) + triangles * rankWeight);
    });
  }
  return [...textures].sort((a, b) => {
    const au = Math.log2(1 + (usage.get(textureKey(a.name)) || 0)) * 18;
    const bu = Math.log2(1 + (usage.get(textureKey(b.name)) || 0)) * 18;
    return (textureTargetScore(b, domain) + bu) - (textureTargetScore(a, domain) + au);
  })[0];
}
