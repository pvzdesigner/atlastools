import type { PedResourceDetection, PedSourceFile, PedSourceKind } from "./types";

function baseName(path: string) { return path.replace(/\\/g, "/").split("/").filter(Boolean).at(-1) || path; }
function safeResourceName(value: string) { return value.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64); }

const MAX_FILES = 1200;
const MAX_TOTAL_BYTES = 768 * 1024 * 1024;

function normalizedPath(path: string) {
  return path.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
}

export function pedSourceKind(path: string): PedSourceKind {
  const lower = baseName(path).toLowerCase();
  if (lower === "peds.meta") return "peds.meta";
  if (lower === "fxmanifest.lua") return "fxmanifest.lua";
  if (lower === "__resource.lua") return "__resource.lua";
  if (lower.endsWith(".ydd")) return "ydd";
  if (lower.endsWith(".ytd")) return "ytd";
  if (lower.endsWith(".yft")) return "yft";
  if (lower.endsWith(".ymt")) return "ymt";
  return "other";
}

function stem(path: string) {
  return baseName(path).replace(/\.(ydd|ytd|yft|ymt)$/i, "");
}

function commonRoot(files: PedSourceFile[]) {
  const roots = files.map((file) => normalizedPath(file.path).split("/").filter(Boolean)[0]).filter(Boolean);
  if (!roots.length) return "ped_resource";
  const first = roots[0];
  return roots.every((root) => root.toLowerCase() === first.toLowerCase()) ? first : "ped_resource";
}

function chooseFile(files: PedSourceFile[], kind: PedSourceKind, modelName: string) {
  const matches = files.filter((file) => file.kind === kind);
  if (!matches.length) return undefined;
  const exact = matches.find((file) => stem(file.path).toLowerCase() === modelName.toLowerCase());
  return exact || matches[0];
}

export function detectPedResource(input: PedSourceFile[]): PedResourceDetection {
  if (input.length > MAX_FILES) throw new Error(`Resource possui ${input.length} arquivos. Limite seguro: ${MAX_FILES}.`);
  const totalBytes = input.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error("Resource excede o limite seguro de 768 MB descompactados.");

  const files = input.map((file) => ({ ...file, path: normalizedPath(file.path) }));
  const streamCandidates = files.filter((file) => ["ydd", "ytd", "yft", "ymt"].includes(file.kind));
  const stems = new Map<string, number>();
  for (const file of streamCandidates) stems.set(stem(file.path), (stems.get(stem(file.path)) || 0) + 1);
  const modelName = [...stems.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "ped";
  const detectedRoot = safeResourceName(commonRoot(files));
  const resourceName = (!detectedRoot || detectedRoot === "ped_resource" || detectedRoot === "stream" ? safeResourceName(modelName) : detectedRoot) || "ped_resource";

  const mapped: PedResourceDetection["files"] = {};
  for (const kind of ["ydd", "ytd", "yft", "ymt", "peds.meta", "fxmanifest.lua", "__resource.lua"] as const) {
    const picked = chooseFile(files, kind, modelName);
    if (picked) mapped[kind] = picked;
  }

  const warnings: string[] = [];
  const conflicts: string[] = [];
  const byKind = new Map<PedSourceKind, PedSourceFile[]>();
  for (const file of files) byKind.set(file.kind, [...(byKind.get(file.kind) || []), file]);
  for (const kind of ["ydd", "ytd", "yft", "ymt", "peds.meta"] as const) {
    const items = byKind.get(kind) || [];
    if (items.length > 1) conflicts.push(`${kind}: ${items.length} candidatos encontrados.`);
  }
  for (const kind of ["ydd", "ytd", "yft", "ymt", "peds.meta"] as const) {
    if (!mapped[kind]) warnings.push(`${kind} não encontrado.`);
  }
  if (!mapped["fxmanifest.lua"] && mapped["__resource.lua"]) warnings.push("Manifest legado __resource.lua detectado.");
  if (!mapped["fxmanifest.lua"] && !mapped["__resource.lua"]) warnings.push("Manifest não encontrado.");

  const selectedIds = new Set(Object.values(mapped).filter(Boolean).map((file) => file!.id));
  return {
    resourceName,
    modelName,
    files: mapped,
    extras: files.filter((file) => !selectedIds.has(file.id)),
    warnings,
    conflicts,
    manifest: mapped["fxmanifest.lua"] ? "fxmanifest" : mapped["__resource.lua"] ? "legacy" : "missing",
  };
}
