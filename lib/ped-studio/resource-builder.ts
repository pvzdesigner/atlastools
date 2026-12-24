import JSZip from "jszip";
import { patchDrawableUvs, rebuildYtd } from "@/lib/rage/resource-rebuild";
import type { PedProject, PedSourceFile } from "./types";

function clean(value: string) { return value.replace(/[^a-zA-Z0-9_.-]+/g, "_"); }

export function buildPedFxmanifest(resourceName: string) {
  return [
    "fx_version 'cerulean'",
    "game 'gta5'",
    "lua54 'yes'",
    "",
    "author 'RageCore FiveM Tools'",
    `description '${clean(resourceName)} ped resource'`,
    "",
    "files {",
    "  'peds.meta',",
    "}",
    "",
    "data_file 'PED_METADATA_FILE' 'peds.meta'",
    "",
  ].join("\n");
}

function outputPath(file: PedSourceFile) {
  if (["ydd", "ytd", "yft", "ymt"].includes(file.kind)) return `stream/${file.name}`;
  if (file.kind === "peds.meta") return "peds.meta";
  if (file.kind === "fxmanifest.lua" || file.kind === "__resource.lua") return file.name;
  return file.path.replace(/^.*?\//, "");
}

export async function buildPedResourceZip(project: PedProject, options?: { modernManifest?: boolean }) {
  if (project.validation.blocked) throw new Error("Export bloqueado pelo Ped Validator.");
  const zip = new JSZip();
  const selected = Object.values(project.detection.files).filter(Boolean) as PedSourceFile[];
  const replacements = Object.values(project.textureOverrides);
  const emittedPaths = new Set<string>();
  for (const file of [...selected, ...project.detection.extras]) {
    if (file.kind === "fxmanifest.lua" && options?.modernManifest !== false) continue;
    if (file.kind === "__resource.lua" && options?.modernManifest !== false) continue;
    let bytes = file.bytes;
    if (file.kind === "ytd" && replacements.length) {
      bytes = rebuildYtd(bytes, replacements.map((item) => ({ name: item.name, rgba: item.rgba, width: item.width, height: item.height, targetWidth: item.targetWidth, targetHeight: item.targetHeight })));
    }
    if ((file.kind === "ydd" || file.kind === "yft") && Object.keys(project.uvOverrides).length) {
      const patches = project.meshes
        .filter((mesh) => mesh.source?.fileName?.toLowerCase() === file.name.toLowerCase() && project.uvOverrides[mesh.id])
        .map((mesh) => ({ meshId: mesh.id, source: mesh.source!, uvs: project.uvOverrides[mesh.id].uvs }));
      if (patches.length) bytes = patchDrawableUvs(bytes, patches);
    }
    if (file.kind === "peds.meta" && project.modifiedPedsMeta) bytes = new TextEncoder().encode(project.modifiedPedsMeta);
    const destination = outputPath(file);
    const key = destination.toLowerCase();
    if (emittedPaths.has(key)) throw new Error(`Conflito de export: dois arquivos tentam ocupar ${destination}.`);
    emittedPaths.add(key);
    zip.file(destination, bytes);
  }
  if (options?.modernManifest !== false) zip.file("fxmanifest.lua", buildPedFxmanifest(project.resourceName));
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

export async function buildPedPackZip(projects: PedProject[], packName: string) {
  if (!projects.length) throw new Error("Adicione ao menos um Ped ao pack.");
  const duplicateModels = new Map<string, number>();
  projects.forEach((project) => duplicateModels.set(project.detection.modelName.toLowerCase(), (duplicateModels.get(project.detection.modelName.toLowerCase()) || 0) + 1));
  const duplicate = [...duplicateModels.entries()].find(([, count]) => count > 1)?.[0];
  if (duplicate) throw new Error(`DUPLICATE PED NAME: ${duplicate}`);
  const zip = new JSZip();
  const metaItems: string[] = [];
  const streamNames = new Set<string>();
  for (const project of projects) {
    if (project.validation.blocked) throw new Error(`${project.detection.modelName}: possui erro crítico.`);
    const selected = Object.values(project.detection.files).filter(Boolean) as PedSourceFile[];
    for (const file of [...selected, ...project.detection.extras]) {
      if (!["ydd", "ytd", "yft", "ymt"].includes(file.kind)) continue;
      let bytes = file.bytes;
      if (file.kind === "ytd" && Object.keys(project.textureOverrides).length) {
        bytes = rebuildYtd(bytes, Object.values(project.textureOverrides).map((item) => ({ name: item.name, rgba: item.rgba, width: item.width, height: item.height, targetWidth: item.targetWidth, targetHeight: item.targetHeight })));
      }
      if ((file.kind === "ydd" || file.kind === "yft") && Object.keys(project.uvOverrides).length) {
        const patches = project.meshes
          .filter((mesh) => mesh.source?.fileName?.toLowerCase() === file.name.toLowerCase() && project.uvOverrides[mesh.id])
          .map((mesh) => ({ meshId: mesh.id, source: mesh.source!, uvs: project.uvOverrides[mesh.id].uvs }));
        if (patches.length) bytes = patchDrawableUvs(bytes, patches);
      }
      const streamKey = file.name.toLowerCase();
      if (streamNames.has(streamKey)) throw new Error(`DUPLICATE STREAM FILE: ${file.name}`);
      streamNames.add(streamKey);
      zip.file(`stream/${file.name}`, bytes);
    }
    const xml = project.modifiedPedsMeta || project.metadata?.rawXml || "";
    const items = [...xml.matchAll(/<Item\b[^>]*>[\s\S]*?<\/Item>/gi)].map((match) => match[0]);
    if (!items.length) throw new Error(`${project.detection.modelName}: peds.meta não contém Item válido para merge.`);
    metaItems.push(...items);
  }
  const mergedMeta = `<?xml version="1.0" encoding="UTF-8"?>\n<CPedModelInfo__InitDataList>\n  <InitDatas>\n${metaItems.map((item) => `    ${item.replace(/\n/g, "\n    ")}`).join("\n")}\n  </InitDatas>\n</CPedModelInfo__InitDataList>\n`;
  zip.file("peds.meta", mergedMeta);
  zip.file("fxmanifest.lua", buildPedFxmanifest(packName));
  return zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
