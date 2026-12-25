export type ClothingStudioModule = "catalog" | "texture" | "files" | "ped" | "pack" | "export" | "paint";

const MODULES = new Set<ClothingStudioModule>(["catalog", "texture", "files", "ped", "pack", "export", "paint"]);

export function normalizeClothingStudioModule(value?: string | null): ClothingStudioModule {
  const normalized = String(value || "").trim().toLowerCase();
  if (["clothing", "clothing-textures", "clothing-texture", "texture", "paint", "pintar"].includes(normalized)) return "paint";
  if (normalized === "files") return "catalog";
  if (["pedstudio", "ped-editor", "ped-textures", "ped-texture", "ped"].includes(normalized)) return "catalog";
  if (MODULES.has(normalized as ClothingStudioModule)) return normalized as ClothingStudioModule;
  if (["clothingcatalog", "clothing-catalog"].includes(normalized)) return "catalog";
  if (["clothingpack", "clothing-pack", "clothing-pack-builder"].includes(normalized)) return "pack";
  return "catalog";
}

export const LEGACY_CLOTHING_TOOL_MODULE: Readonly<Record<string, ClothingStudioModule>> = {
  clothingcatalog: "catalog",
  clothingpack: "pack",
};

export function migrateClothingProject(kind: string, payload: unknown) {
  const normalizedKind = String(kind || "").trim().toLowerCase();
  const legacyModule = normalizeClothingStudioModule(normalizedKind);
  const isLegacy = [
    "clothing",
    "clothing-texture",
    "clothing-textures",
    "clothingcatalog",
    "clothing-catalog",
    "clothingpack",
    "clothing-pack",
    "clothing-pack-builder",
    "pedstudio",
    "ped-editor",
    "ped-texture",
    "ped-textures",
  ].includes(normalizedKind);

  if (!isLegacy && normalizedKind !== "clothing-studio") return { kind: normalizedKind, payload };
  const source = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : {};
  const module = normalizeClothingStudioModule(typeof source.module === "string" ? source.module : legacyModule);
  return {
    kind: "clothing-studio",
    payload: {
      ...source,
      tool: "clothing-studio",
      module,
      migratedFrom: isLegacy ? normalizedKind : source.migratedFrom,
      schemaVersion: 2,
    },
  };
}
