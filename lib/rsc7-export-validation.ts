import JSZip from "jszip";
import { inflateSync } from "fflate";
import { parseRageAsset } from "./rage/parser";

export type ValidatedPropFile = {
  path: string;
  name: string;
  extension: "ydr" | "ytd" | "ybn" | "ytyp" | "lua" | "other";
  bytes: Uint8Array;
};

export type PropExportValidation = {
  files: ValidatedPropFile[];
  drawable: {
    fileName: string;
    drawables: number;
    geometries: number;
    vertices: number;
    indices: number;
    materials: number;
    shaders: number;
    uvVertices: number;
    bounds: { min: [number, number, number]; max: [number, number, number] };
  };
  optional: { ytd: boolean; ybn: boolean; ytyp: boolean; fxmanifest: boolean };
  checks: string[];
};

function extensionOf(value: string) {
  const extension = value.replace(/\\/g, "/").split("/").pop()?.split(".").pop()?.toLowerCase() || "";
  if (["ydr", "ytd", "ybn", "ytyp", "lua"].includes(extension)) return extension as ValidatedPropFile["extension"];
  return "other";
}

function baseName(value: string) {
  return value.replace(/\\/g, "/").split("/").pop() || value;
}

function ascii(bytes: Uint8Array, start: number, length: number) {
  return new TextDecoder("ascii").decode(bytes.subarray(start, start + length));
}

function sizeFromFlag(flag: number, baseSize = 0x2000) {
  const unit = baseSize << (flag & 0xf);
  const pages = ((flag >>> 17) & 0x7f) + (((flag >>> 11) & 0x3f) << 1) + (((flag >>> 7) & 0xf) << 2) + (((flag >>> 5) & 0x3) << 3) + (((flag >>> 4) & 0x1) << 4);
  let size = pages * unit;
  for (let i = 0; i < 4; i += 1) if (((flag >>> (24 + i)) & 1) === 1) size += unit >>> (1 + i);
  return size;
}

export function validateRsc7Envelope(bytes: Uint8Array, fileName: string) {
  if (bytes.byteLength < 20) throw new Error(`${fileName}: arquivo pequeno demais para um resource RSC7.`);
  if (ascii(bytes, 0, 4) !== "RSC7") throw new Error(`${fileName}: assinatura RSC7 ausente. XML renomeado ou outro payload não é aceito.`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cpuBytes = sizeFromFlag(view.getUint32(8, true));
  const gpuBytes = sizeFromFlag(view.getUint32(12, true));
  let unpacked: Uint8Array;
  try {
    unpacked = inflateSync(bytes.subarray(16));
  } catch {
    throw new Error(`${fileName}: payload RSC7 não pôde ser descompactado.`);
  }
  if (!cpuBytes || unpacked.byteLength < cpuBytes) throw new Error(`${fileName}: região CPU declarada é inválida ou incompleta.`);
  if (unpacked.byteLength < cpuBytes + Math.min(gpuBytes, 1)) throw new Error(`${fileName}: regiões CPU/GPU não correspondem ao conteúdo descompactado.`);
  return { cpuBytes, gpuBytes, unpackedBytes: unpacked.byteLength };
}

function computeBounds(positions: Float32Array[]) {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const values of positions) {
    for (let index = 0; index + 2 < values.length; index += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = values[index + axis];
        if (!Number.isFinite(value)) throw new Error("YDR reimportado contém posição NaN/Infinity.");
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) throw new Error("YDR reimportado não possui bounds calculáveis.");
  return { min, max };
}

export async function validatePropExportZip(input: Uint8Array | ArrayBuffer | Blob): Promise<PropExportValidation> {
  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(input);
  } catch {
    throw new Error("Forge Engine não retornou um ZIP FiveM legível.");
  }

  const files: ValidatedPropFile[] = [];
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) continue;
    const bytes = await entry.async("uint8array");
    files.push({ path: entry.name, name: baseName(entry.name), extension: extensionOf(entry.name), bytes });
  }
  const ydrs = files.filter((file) => file.extension === "ydr" && !/\.xml$/i.test(file.path));
  if (ydrs.length !== 1) throw new Error(`O resource precisa conter exatamente um YDR binário; foram encontrados ${ydrs.length}.`);

  const ydr = ydrs[0];
  validateRsc7Envelope(ydr.bytes, ydr.name);
  const parsed = parseRageAsset(ydr.name, ydr.bytes);
  const meshes = parsed.drawables.flatMap((drawable) => drawable.meshes).filter((mesh) => !mesh.previewOnly && mesh.indices.length >= 3 && mesh.positions.length >= 9);
  if (!parsed.drawables.length || !meshes.length) throw new Error(`${ydr.name}: reimportação não recuperou Drawable/Geometry utilizável.`);
  const vertices = meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);
  const indices = meshes.reduce((sum, mesh) => sum + mesh.indices.length, 0);
  const materials = new Set(meshes.map((mesh) => mesh.materialName).filter(Boolean));
  const shaders = new Set(meshes.map((mesh) => mesh.material?.shaderFileHash || mesh.material?.shaderHash).filter((value): value is number => typeof value === "number" && value !== 0));
  const uvVertices = meshes.reduce((sum, mesh) => sum + mesh.uvs.length / 2, 0);
  if (!vertices || !indices) throw new Error(`${ydr.name}: vertices/indices ausentes após reimportação.`);
  if (!materials.size) throw new Error(`${ydr.name}: nenhum material foi recuperado após reimportação.`);
  if (!shaders.size) throw new Error(`${ydr.name}: nenhum shader RAGE foi recuperado após reimportação.`);
  if (!uvVertices) throw new Error(`${ydr.name}: nenhum canal UV foi recuperado após reimportação.`);
  const bounds = computeBounds(meshes.map((mesh) => mesh.positions));

  const ytds = files.filter((file) => file.extension === "ytd");
  for (const ytd of ytds) {
    validateRsc7Envelope(ytd.bytes, ytd.name);
    const textureDictionary = parseRageAsset(ytd.name, ytd.bytes);
    if (!textureDictionary.textures.length) throw new Error(`${ytd.name}: YTD vazio foi bloqueado.`);
  }
  const ybns = files.filter((file) => file.extension === "ybn");
  for (const ybn of ybns) validateRsc7Envelope(ybn.bytes, ybn.name);
  const ytyps = files.filter((file) => file.extension === "ytyp");
  for (const ytyp of ytyps) validateRsc7Envelope(ytyp.bytes, ytyp.name);
  const fxmanifest = files.some((file) => file.name.toLowerCase() === "fxmanifest.lua");

  return {
    files,
    drawable: {
      fileName: ydr.name,
      drawables: parsed.drawables.length,
      geometries: meshes.length,
      vertices,
      indices,
      materials: materials.size,
      shaders: shaders.size,
      uvVertices,
      bounds,
    },
    optional: { ytd: ytds.length > 0, ybn: ybns.length > 0, ytyp: ytyps.length > 0, fxmanifest },
    checks: [
      "Assinatura e envelope RSC7",
      "Reimportação do YDR pelo parser RageCore",
      "Drawable, Geometry, vertices e indices",
      "Materials, shaders, UV e bounds",
      ...(ytds.length ? ["YTD RSC7 com pelo menos uma textura"] : []),
      ...(ybns.length ? ["YBN com envelope RSC7 descompactável"] : []),
      ...(ytyps.length ? ["YTYP com envelope RSC7 descompactável"] : []),
    ],
  };
}

export function validatedFile(validation: PropExportValidation, extension: "ydr" | "ytd" | "ybn" | "ytyp") {
  return validation.files.find((file) => file.extension === extension) || null;
}
