import { inflateSync } from "fflate";
import type {
  AssetKind,
  ParsedAsset,
  ParsedDrawable,
  ParsedMaterial,
  ParsedMesh,
  ParsedSkeleton,
  ParsedVertexAttribute,
  ParsedTexture,
} from "./types";

const RSC_CPU_DATA = 5;
const RSC_GPU_DATA = 6;
const ELEMENT_SIZES = [0, 4, 4, 8, 0, 8, 12, 16, 4, 4, 4, 0, 0, 0, 0, 0];

const FORMAT_NAMES: Record<number, string> = {
  20: "R8G8B8",
  21: "A8R8G8B8",
  22: "X8R8G8B8",
  23: "R5G6B5",
  25: "A1R5G5B5",
  26: "A4R4G4B4",
  28: "A8",
  32: "A8B8G8R8",
  33: "X8B8G8R8",
  50: "L8",
  51: "A8L8",
  0x31545844: "DXT1",
  0x32545844: "DXT2",
  0x33545844: "DXT3",
  0x34545844: "DXT4",
  0x35545844: "DXT5",
};

export class RageParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RageParseError";
  }
}

type Collection = { data: number | null; count: number; capacity: number };

class ResourceReader {
  readonly bytes: Uint8Array;
  readonly view: DataView;

  constructor(
    bytes: Uint8Array,
    readonly cpuSize: number,
    readonly gpuSize: number,
  ) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private check(offset: number, size: number, label = "leitura") {
    if (!Number.isInteger(offset) || offset < 0 || offset + size > this.bytes.byteLength) {
      throw new RageParseError(`O arquivo terminou durante a ${label}. Ele pode estar corrompido ou protegido.`);
    }
  }

  u8(offset: number) {
    this.check(offset, 1);
    return this.view.getUint8(offset);
  }

  i16(offset: number) {
    this.check(offset, 2);
    return this.view.getInt16(offset, true);
  }

  u16(offset: number) {
    this.check(offset, 2);
    return this.view.getUint16(offset, true);
  }

  u32(offset: number) {
    this.check(offset, 4);
    return this.view.getUint32(offset, true);
  }

  f32(offset: number) {
    this.check(offset, 4);
    return this.view.getFloat32(offset, true);
  }

  ptr(offset: number): number | null {
    const value = this.u32(offset);
    if (value === 0) return null;
    const dataType = value >>> 28;
    const relativeOffset = value & 0x0fffffff;
    const translated =
      dataType === RSC_CPU_DATA
        ? relativeOffset
        : dataType === RSC_GPU_DATA
          ? this.cpuSize + relativeOffset
          : -1;
    if (translated < 0 || translated >= this.bytes.byteLength) {
      throw new RageParseError("Foi encontrado um ponteiro inválido. O arquivo pode usar RSC8/Enhanced ou Asset Escrow.");
    }
    return translated;
  }

  collection(offset: number): Collection {
    return {
      data: this.ptr(offset),
      count: this.u16(offset + 8),
      capacity: this.u16(offset + 10),
    };
  }

  ptrList(collection: Collection, hardLimit = 100_000): number[] {
    if (!collection.data || collection.count === 0) return [];
    if (collection.count > hardLimit) throw new RageParseError("O arquivo informa uma quantidade inválida de itens.");
    const result: number[] = [];
    for (let i = 0; i < collection.count; i += 1) {
      const item = this.ptr(collection.data + i * 8);
      if (item !== null) result.push(item);
    }
    return result;
  }

  ptrArray(data: number | null, count: number, hardLimit = 100_000): number[] {
    if (!data || count === 0) return [];
    if (count > hardLimit) throw new RageParseError("O arquivo informa uma quantidade inválida de ponteiros.");
    if (!this.canRead(data, count * 8)) throw new RageParseError("A lista de ponteiros do arquivo está incompleta.");
    const result: number[] = [];
    for (let i = 0; i < count; i += 1) {
      try {
        const item = this.ptr(data + i * 8);
        if (item !== null) result.push(item);
      } catch {
        // Mods podem manter ponteiros auxiliares inválidos no array. Ignoramos apenas o item.
      }
    }
    return result;
  }

  text(pointer: number | null, maxLength = 256) {
    if (pointer === null) return "";
    const chars: number[] = [];
    for (let i = 0; i < maxLength && pointer + i < this.bytes.byteLength; i += 1) {
      const value = this.u8(pointer + i);
      if (value === 0) break;
      chars.push(value);
    }
    return new TextDecoder("utf-8").decode(new Uint8Array(chars));
  }

  slice(offset: number, size: number) {
    this.check(offset, size, "extração dos dados");
    return this.bytes.slice(offset, offset + size);
  }

  canRead(offset: number, size: number) {
    return Number.isInteger(offset) && offset >= 0 && size >= 0 && offset + size <= this.bytes.byteLength;
  }
}

function sizeFromFlag(flag: number, baseSize = 0x2000) {
  const unit = baseSize << (flag & 0xf);
  let size =
    (((flag >>> 17) & 0x7f) + (((flag >>> 11) & 0x3f) << 1) + (((flag >>> 7) & 0xf) << 2) +
      (((flag >>> 5) & 0x3) << 3) + (((flag >>> 4) & 0x1) << 4)) *
    unit;
  for (let i = 0; i < 4; i += 1) {
    if (((flag >>> (24 + i)) & 1) === 1) size += unit >>> (1 + i);
  }
  return size;
}

function openResource(fileBytes: Uint8Array) {
  if (fileBytes.byteLength < 16) throw new RageParseError("Arquivo pequeno demais para ser um recurso RAGE.");
  const signature = new TextDecoder("ascii").decode(fileBytes.subarray(0, 4));
  if (signature === "RSC8") {
    throw new RageParseError("Este é um arquivo GTA V Enhanced (RSC8). No momento, use a versão Legacy/FiveM RSC7.");
  }
  if (signature !== "RSC7") {
    throw new RageParseError("Assinatura RSC7 não encontrada. Arquivos XML, compactados ou protegidos não são aceitos.");
  }

  const header = new DataView(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength);
  const version = header.getUint32(4, true);
  const sysFlags = header.getUint32(8, true);
  const gfxFlags = header.getUint32(12, true);
  const cpuSize = sizeFromFlag(sysFlags);
  const gpuSize = sizeFromFlag(gfxFlags);
  const declaredSize = cpuSize + gpuSize;
  if (!Number.isFinite(declaredSize) || declaredSize <= 0 || declaredSize > 768 * 1024 * 1024) {
    throw new RageParseError("O recurso declara memória demais para processamento seguro no navegador.");
  }
  let decompressed: Uint8Array;
  try {
    decompressed = inflateSync(fileBytes.subarray(16));
  } catch {
    throw new RageParseError("Não foi possível descompactar o recurso. Ele pode estar corrompido ou protegido por Asset Escrow.");
  }
  if (decompressed.byteLength < cpuSize) {
    throw new RageParseError("Os blocos internos do arquivo estão incompletos.");
  }
  return {
    reader: new ResourceReader(decompressed, cpuSize, gpuSize),
    version,
    cpuSize,
    gpuSize,
  };
}

function halfToFloat(value: number) {
  const sign = (value & 0x8000) ? -1 : 1;
  const exponent = (value >>> 10) & 0x1f;
  const fraction = value & 0x03ff;
  if (exponent === 0) return sign * 2 ** -14 * (fraction / 1024);
  if (exponent === 31) return fraction ? Number.NaN : sign * Number.POSITIVE_INFINITY;
  return sign * 2 ** (exponent - 15) * (1 + fraction / 1024);
}

function signExtend(value: number, bits: number) {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}

function decodeElement(reader: ResourceReader, offset: number, type: number, components: number) {
  const output = new Array<number>(components).fill(0);
  switch (type) {
    case 1: { // Half2
      const available = Math.min(components, 2);
      for (let i = 0; i < available; i += 1) output[i] = halfToFloat(reader.u16(offset + i * 2));
      break;
    }
    case 2: // Float
      if (components > 0) output[0] = reader.f32(offset);
      break;
    case 3: { // Half4
      const available = Math.min(components, 4);
      for (let i = 0; i < available; i += 1) output[i] = halfToFloat(reader.u16(offset + i * 2));
      break;
    }
    case 5: // Float2
    case 6: // Float3
    case 7: { // Float4
      const available = Math.min(components, type - 3);
      for (let i = 0; i < available; i += 1) output[i] = reader.f32(offset + i * 4);
      break;
    }
    case 8: // UByte4
    case 9: { // Colour
      for (let i = 0; i < Math.min(components, 4); i += 1) output[i] = reader.u8(offset + i) / 255;
      break;
    }
    case 10: { // RGBA8SNorm / packed normal used by some cloth drawables
      for (let i = 0; i < Math.min(components, 4); i += 1) {
        const value = reader.u8(offset + i);
        const signed = value > 127 ? value - 256 : value;
        output[i] = Math.max(-1, signed / 127);
      }
      break;
    }
    default:
      break;
  }
  return output.map((value) => (Number.isFinite(value) ? value : 0));
}


function jenkHash(value: string) {
  let hash = 0;
  for (const byte of new TextEncoder().encode(value.toLowerCase())) {
    hash = (hash + byte) >>> 0;
    hash = (hash + ((hash << 10) >>> 0)) >>> 0;
    hash ^= hash >>> 6;
  }
  hash = (hash + ((hash << 3) >>> 0)) >>> 0;
  hash ^= hash >>> 11;
  hash = (hash + ((hash << 15) >>> 0)) >>> 0;
  return hash >>> 0;
}

// Shader parameter hashes are part of the RAGE material and are materially safer
// than guessing by mesh/texture names. Keep this table intentionally small and
// explicit; unknown hashes remain "other" instead of being silently relinked.
const SHADER_PARAMETER_NAMES = [
  "DiffuseSampler",
  "DiffuseSampler1",
  "DiffuseSampler2",
  "DirtSampler",
  "BumpSampler",
  "NormalSampler",
  "NormalMapSampler",
  "SpecSampler",
  "DetailSampler",
  "EmissiveSampler",
  "EmissionSampler",
  "TintPaletteSampler",
  "DiffuseExtraSampler",
  "AlphaSampler",
] as const;
const SHADER_PARAMETER_BY_HASH = new Map<number, string>(SHADER_PARAMETER_NAMES.map((name) => [jenkHash(name), name]));

function slotFromShaderParameter(parameterName?: string): "diffuse" | "livery" | "normal" | "specular" | "emissive" | "detail" | "other" {
  const value = (parameterName || "").toLowerCase();
  if (value === "diffusesampler2") return "livery";
  if (value === "diffusesampler" || value === "diffusesampler1" || value === "diffuseextrasampler") return "diffuse";
  if (value === "bumpsampler" || value === "normalsampler" || value === "normalmapsampler") return "normal";
  if (value === "specsampler") return "specular";
  if (value === "detailsampler") return "detail";
  if (value === "emissivesampler" || value === "emissionsampler") return "emissive";
  return "other";
}

function inferTextureSlot(textureName: string, samplerType?: number, parameterName?: string): "diffuse" | "livery" | "normal" | "specular" | "emissive" | "detail" | "other" {
  const proved = slotFromShaderParameter(parameterName);
  if (proved !== "other") return proved;
  const lower = textureName.toLowerCase();
  if (/(^|[_\-.])(sign|livery|wrap|skin|decal)([_\-.]|$)/i.test(lower)) return "livery";
  if (/(^|[_\-.])(normal|norm|nrm|nm)([_\-.]|$)|_normal_/i.test(lower)) return "normal";
  if (/(^|[_\-.])(spec|specular|sp)([_\-.]|$)|_spec_/i.test(lower)) return "specular";
  if (/(^|[_\-.])(emissive|emiss|emit|glow)([_\-.]|$)/i.test(lower)) return "emissive";
  if (/(^|[_\-.])(detail|noise|crease|bump|rough|roughness|metal|mask)([_\-.]|$)/i.test(lower)) return "detail";
  if (/(^|[_\-.])(diff|diffuse|albedo|color|colour|d)([_\-.]|$)|_diff_/i.test(lower)) return "diffuse";
  // Legacy Unknown_1h frequently mirrors sampler order, but it is not the shader
  // parameter identity. Use it only as the final fallback for sampler 0.
  if (samplerType === 0) return "diffuse";
  return "other";
}

const VEHICLE_PAINT1_SHADER = jenkHash("vehicle_paint1.sps");
const VEHICLE_PAINT3_SHADER = jenkHash("vehicle_paint3.sps");
const VEHICLE_PAINT3_LVR_SHADER = jenkHash("vehicle_paint3_lvr.sps");
const VEHICLE_PAINT4_SHADER = jenkHash("vehicle_paint4.sps");

function uvChannelFromShaderParameter(shaderFileHash: number, parameterName: string | undefined, textureName: string) {
  const value = (parameterName || "").toLowerCase();
  // GTA vehicle_paint3's second diffuse/detail overlay is hard-wired to ZModeler UV#2.
  // This is the important distinction between the body/base map and livery map.
  if (value === "diffusesampler2") return 1;
  if (value === "diffusesampler" || value === "diffusesampler1" || value === "diffuseextrasampler") return 0;
  if (value === "dirtsampler" || value === "specsampler") return shaderFileHash === VEHICLE_PAINT1_SHADER ? 1 : 0;
  const looksLikeLivery = /(^|[_\-.])(sign|livery|wrap|skin|decal)([_\-.]|$)/i.test(textureName);
  if (looksLikeLivery && [VEHICLE_PAINT3_SHADER, VEHICLE_PAINT3_LVR_SHADER, VEHICLE_PAINT4_SHADER].includes(shaderFileHash)) return 1;
  return undefined;
}

function safeName(value: string, fallback: string) {
  const clean = value.replace(/[^a-zA-Z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "");
  return clean || fallback;
}

function parseMaterials(reader: ResourceReader, shaderGroup: number | null): ParsedMaterial[] {
  if (shaderGroup === null) return [{ name: "material_0" }];
  let shaders: number[] = [];
  try {
    shaders = reader.ptrList(reader.collection(shaderGroup + 16), 4096);
  } catch {
    return [{ name: "material_0" }];
  }
  if (shaders.length === 0) return [{ name: "material_0" }];

  return shaders.map((shader, shaderIndex) => {
    try {
      const nameHash = reader.u32(shader + 8);
      const parameterCount = reader.u8(shader + 16);
      const renderBucket = reader.u8(shader + 17);
      const shaderFileHash = reader.u32(shader + 24);
      const parameters = reader.ptr(shader);
      let preferredTexture = "";
      let firstTexture = "";
      const textureNames: string[] = [];
      const textureReferences: Array<{
        name: string;
        samplerType?: number;
        parameterIndex?: number;
        parameterHash?: number;
        parameterName?: string;
        slot?: "diffuse" | "livery" | "normal" | "specular" | "emissive" | "detail" | "other";
        uvChannel?: number;
        textureObjectOffset?: number;
      }> = [];
      const parameterHashes: number[] = [];
      if (parameters && parameterCount <= 128 && reader.canRead(parameters, parameterCount * 16)) {
        let embeddedDataBytes = 0;
        for (let i = 0; i < parameterCount; i += 1) embeddedDataBytes += reader.u8(parameters + i * 16) * 16;
        const hashOffset = parameters + parameterCount * 16 + embeddedDataBytes;
        if (reader.canRead(hashOffset, parameterCount * 4)) {
          for (let i = 0; i < parameterCount; i += 1) parameterHashes.push(reader.u32(hashOffset + i * 4));
        }

        for (let i = 0; i < parameterCount; i += 1) {
          try {
            const parameter = parameters + i * 16;
            const dataType = reader.u8(parameter);
            const samplerType = reader.u8(parameter + 1);
            if (dataType !== 0) continue;
            const parameterHash = parameterHashes[i];
            const parameterName = parameterHash === undefined ? undefined : SHADER_PARAMETER_BY_HASH.get(parameterHash);
            const texture = reader.ptr(parameter + 8);
            if (!texture || !reader.canRead(texture + 40, 4)) continue;
            const textureName = reader.text(reader.ptr(texture + 40), 160);
            if (!textureName) continue;
            if (!textureNames.includes(textureName)) textureNames.push(textureName);
            const slot = inferTextureSlot(textureName, samplerType, parameterName);
            const uvChannel = uvChannelFromShaderParameter(shaderFileHash, parameterName, textureName);
            if (!textureReferences.some((entry) => entry.name.toLowerCase() === textureName.toLowerCase() && entry.parameterIndex === i)) {
              textureReferences.push({ name: textureName, samplerType, parameterIndex: i, parameterHash, parameterName, slot, uvChannel, textureObjectOffset: texture });
            }
            if (!firstTexture) firstTexture = textureName;
            if ((parameterName === "DiffuseSampler" || slot === "diffuse") && !preferredTexture) preferredTexture = textureName;
          } catch {
            // A malformed optional shader parameter must not destroy the geometry parser.
          }
        }
      }

      const paintTexture = textureNames.find((textureName) =>
        /(^|[_\-.])(sign|livery|wrap|skin|decal)([_\-.]|$)|body|carpaint|vehicle[_-]?paint/i.test(textureName),
      );
      const textureName = paintTexture || preferredTexture || firstTexture || undefined;
      return {
        name: safeName(textureName || `material_${shaderIndex}_${nameHash.toString(16)}`, `material_${shaderIndex}`),
        textureName,
        textureNames: textureNames.length > 0 ? textureNames : undefined,
        textureReferences: textureReferences.length > 0 ? textureReferences : undefined,
        shaderHash: nameHash,
        shaderFileHash,
        renderBucket,
      };
    } catch {
      return { name: `material_${shaderIndex}` };
    }
  });
}

function elementType(reader: ResourceReader, declaration: number, semanticIndex: number) {
  const word = reader.u32(declaration + 8 + Math.floor(semanticIndex / 8) * 4);
  return (word >>> ((semanticIndex % 8) * 4)) & 0xf;
}

function semanticOffsets(reader: ResourceReader, declaration: number) {
  const flags = reader.u32(declaration);
  const offsets = new Map<number, number>();
  let offset = 0;
  // O layout Legacy segue a ordem dos bits de semântica (0..15).
  // A lógica anterior reordenava normal/UV em alguns arquivos e quebrava roupas modded.
  for (let semantic = 0; semantic < 16; semantic += 1) {
    if (((flags >>> semantic) & 1) === 0) continue;
    offsets.set(semantic, offset);
    const type = elementType(reader, declaration, semantic);
    offset += ELEMENT_SIZES[type] || 0;
  }
  return { flags, offsets, calculatedStride: offset };
}

function chooseUvSemantic(
  reader: ResourceReader,
  declaration: number,
  offsets: Map<number, number>,
  flags: number,
  vertexData: number,
  vertexCount: number,
  stride: number,
) {
  const candidates = [6, 7, 8, 9, 10, 11, 12, 13].filter(
    (semantic) => offsets.has(semantic) && ((flags >>> semantic) & 1) === 1,
  );
  if (candidates.length <= 1) return candidates[0];

  const sampleCount = Math.min(vertexCount, 192);
  const sampleStep = Math.max(1, Math.floor(vertexCount / sampleCount));

  const inspect = (semantic: number) => {
    const offset = offsets.get(semantic);
    if (offset === undefined) return null;
    const type = elementType(reader, declaration, semantic);
    if (![1, 3, 5, 6, 7].includes(type)) return null;

    let minU = Number.POSITIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    let finite = 0;
    let nearTextureSpace = 0;
    const unique = new Set<string>();

    for (let i = 0; i < vertexCount && finite < sampleCount; i += sampleStep) {
      try {
        const uv = decodeElement(reader, vertexData + i * stride + offset, type, 2);
        if (!Number.isFinite(uv[0]) || !Number.isFinite(uv[1])) continue;
        finite += 1;
        if (Math.abs(uv[0]) <= 2.5 && Math.abs(uv[1]) <= 2.5) nearTextureSpace += 1;
        minU = Math.min(minU, uv[0]);
        minV = Math.min(minV, uv[1]);
        maxU = Math.max(maxU, uv[0]);
        maxV = Math.max(maxV, uv[1]);
        if (unique.size < 128) unique.add(`${uv[0].toFixed(4)}:${uv[1].toFixed(4)}`);
      } catch {
        // Ignore this sample and continue evaluating the channel.
      }
    }

    if (finite < 3) return null;
    return {
      semantic,
      finite,
      nearTextureSpace,
      unique: unique.size,
      spreadU: maxU - minU,
      spreadV: maxV - minV,
      extent: Math.max(Math.abs(minU), Math.abs(maxU), Math.abs(minV), Math.abs(maxV)),
    };
  };

  // TexCoord0 is the colour/albedo UV on normal GTA V drawables. Keep it whenever
  // it contains genuine variation. Other channels are commonly detail/normal map
  // tiling and may span many repeated tiles, which is not the printable UV layout.
  if (candidates.includes(6)) {
    const primary = inspect(6);
    if (
      primary &&
      (primary.spreadU > 1e-5 || primary.spreadV > 1e-5) &&
      primary.unique >= 3 &&
      primary.nearTextureSpace / primary.finite >= 0.7
    ) {
      return 6;
    }
  }

  let bestSemantic = candidates[0];
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const semantic of candidates) {
    const stats = inspect(semantic);
    if (!stats) continue;
    const area = Math.abs(stats.spreadU * stats.spreadV);
    let score = stats.finite * 2 + stats.nearTextureSpace * 5 + stats.unique * 1.5;
    score += Math.min(60, Math.log2(1 + Math.max(area, stats.spreadU + stats.spreadV)) * 10);
    if (stats.spreadU < 1e-5 && stats.spreadV < 1e-5) score -= 500;
    if (stats.extent > 4) score -= Math.min(300, (stats.extent - 4) * 35);
    score -= (semantic - 6) * 4;
    if (score > bestScore) {
      bestScore = score;
      bestSemantic = semantic;
    }
  }

  return bestSemantic;
}


function vertexAttributeRole(semantic: number): ParsedVertexAttribute["role"] {
  if (semantic === 0) return "position";
  if (semantic === 1) return "blendWeight";
  if (semantic === 2) return "blendIndex";
  if (semantic === 3) return "normal";
  if (semantic === 4) return "color0";
  if (semantic === 5) return "color1";
  if (semantic >= 6 && semantic <= 13) return "uv";
  if (semantic === 14) return "tangent";
  return "unknown";
}

function parseDrawableSkeleton(reader: ResourceReader, address: number, drawableName: string): ParsedSkeleton | undefined {
  try {
    if (!reader.canRead(address, 112)) return undefined;
    const bonesCount = reader.u16(address + 0x5e);
    const bonesPointer = reader.ptr(address + 0x20);
    const parentPointer = reader.ptr(address + 0x38);
    if (!bonesPointer || bonesCount === 0 || bonesCount > 2048 || !reader.canRead(bonesPointer, bonesCount * 80)) return undefined;
    const parents = new Uint16Array(bonesCount);
    for (let i = 0; i < bonesCount; i += 1) {
      parents[i] = parentPointer && reader.canRead(parentPointer + i * 2, 2)
        ? reader.u16(parentPointer + i * 2)
        : 0xffff;
    }
    const bones = [] as ParsedSkeleton["bones"];
    for (let i = 0; i < bonesCount; i += 1) {
      const bone = bonesPointer + i * 80;
      const namePointer = reader.ptr(bone + 0x38);
      const rawName = namePointer ? reader.text(namePointer, 128) : "";
      const parentFromBone = reader.i16(bone + 0x32);
      const parentFromArray = parents[i] === 0xffff ? -1 : parents[i];
      const parentIndex = parentFromArray >= 0 && parentFromArray < bonesCount
        ? parentFromArray
        : parentFromBone >= 0 && parentFromBone < bonesCount ? parentFromBone : -1;
      bones.push({
        index: i,
        id: reader.u16(bone + 0x44),
        name: safeName(rawName, `bone_${i}`),
        parentIndex,
        rotation: [reader.f32(bone), reader.f32(bone + 4), reader.f32(bone + 8), reader.f32(bone + 12)],
        translation: [reader.f32(bone + 16), reader.f32(bone + 20), reader.f32(bone + 24)],
        scale: [reader.f32(bone + 0x20), reader.f32(bone + 0x24), reader.f32(bone + 0x28)],
        sourceOffset: bone,
      });
    }
    return { id: `${drawableName}:skeleton:${address.toString(16)}`, sourceOffset: address, bones, parentIndices: parents };
  } catch {
    return undefined;
  }
}

function parseGeometry(
  reader: ResourceReader,
  geometry: number,
  context: {
    drawableName: string;
    drawableAddress?: number;
    modelAddress?: number;
    shaderGroupAddress?: number;
    lod: number;
    modelIndex: number;
    geometryIndex: number;
    materialIndex: number;
    material: ParsedMaterial;
    skeleton?: ParsedSkeleton;
    skeletonBinding?: number;
    renderMaskFlags?: number;
  },
): ParsedMesh | null {
  const vertexBuffer = reader.ptr(geometry + 24);
  const indexBuffer = reader.ptr(geometry + 56);
  if (!vertexBuffer || !indexBuffer) return null;

  const declaration = reader.ptr(vertexBuffer + 48);
  const geometryVertexData = reader.ptr(geometry + 120);
  const vertexData = geometryVertexData || reader.ptr(vertexBuffer + 32) || reader.ptr(vertexBuffer + 16);
  const indexData = reader.ptr(indexBuffer + 16);
  if (!declaration || !vertexData || !indexData) return null;

  const geometryVertexCount = reader.u16(geometry + 96);
  const bufferVertexCount = reader.u32(vertexBuffer + 24);
  const vertexCount = geometryVertexCount || bufferVertexCount;
  const geometryIndexCount = reader.u32(geometry + 88);
  const bufferIndexCount = reader.u32(indexBuffer + 8);
  let indexCount = geometryIndexCount || bufferIndexCount;
  if (bufferIndexCount > 0 && indexCount > bufferIndexCount) indexCount = bufferIndexCount;

  const declarationStride = reader.u16(declaration + 4);
  const bufferStride = reader.u16(vertexBuffer + 8);
  const geometryStride = reader.u16(geometry + 112);
  const { flags, offsets, calculatedStride } = semanticOffsets(reader, declaration);
  const stride = declarationStride || bufferStride || geometryStride || calculatedStride;

  if (vertexCount === 0 || indexCount < 3 || stride === 0) return null;
  if (vertexCount > 1_000_000 || indexCount > 3_000_000) {
    throw new RageParseError("A geometria informa uma quantidade de vértices/índices fora do limite seguro.");
  }
  if (stride > 512) throw new RageParseError("Stride de vértice inválido neste modelo.");
  if (calculatedStride > stride && calculatedStride <= 512) {
    throw new RageParseError("A declaração de vértices é maior que o stride informado pelo modelo.");
  }
  if (!reader.canRead(vertexData, vertexCount * stride)) {
    if (!geometryVertexCount || !reader.canRead(vertexData, geometryVertexCount * stride)) {
      throw new RageParseError("O buffer de vértices está incompleto ou usa uma estrutura ainda não suportada.");
    }
  }
  // Legacy IndexBuffer is ushort based. Validate the complete span before touching it.
  if (!reader.canRead(indexData, indexCount * 2)) {
    const availableIndices = Math.floor((reader.bytes.byteLength - indexData) / 2);
    indexCount = Math.min(indexCount, availableIndices);
    if (indexCount < 3) throw new RageParseError("O buffer de índices está incompleto.");
  }

  const positionOffset = offsets.get(0);
  const normalOffset = offsets.get(3);
  const blendWeightOffset = offsets.get(1);
  const blendIndexOffset = offsets.get(2);
  if (positionOffset === undefined) return null;

  const positionType = elementType(reader, declaration, 0);
  const normalType = normalOffset === undefined ? 0 : elementType(reader, declaration, 3);
  const blendWeightType = blendWeightOffset === undefined ? 0 : elementType(reader, declaration, 1);
  const blendIndexType = blendIndexOffset === undefined ? 0 : elementType(reader, declaration, 2);

  const attributes: ParsedVertexAttribute[] = [];
  for (const [semantic, offset] of offsets.entries()) {
    const type = elementType(reader, declaration, semantic);
    attributes.push({
      semantic,
      type,
      offset,
      size: ELEMENT_SIZES[type] || 0,
      role: vertexAttributeRole(semantic),
      uvChannel: semantic >= 6 && semantic <= 13 ? semantic - 6 : undefined,
    });
  }

  const positions = new Float32Array(vertexCount * 3);
  const normals = normalOffset === undefined ? undefined : new Float32Array(vertexCount * 3);
  const uvSets = [6, 7, 8, 9, 10, 11, 12, 13]
    .filter((semantic) => offsets.has(semantic))
    .map((semantic) => ({
      channel: semantic - 6,
      semantic,
      offset: offsets.get(semantic)!,
      type: elementType(reader, declaration, semantic),
      uvs: new Float32Array(vertexCount * 2),
    }));

  // Choose the UV channel used by the material's selected texture. This matters for
  // GTA vehicle_paint3: DiffuseSampler2/livery is hard-wired to UV#2 (channel 1),
  // while the base paint/dirt/specular paths use UV#1 (channel 0).
  const selectedTextureKey = (context.material.textureName || "").toLowerCase();
  const selectedReference = context.material.textureReferences?.find((ref) => ref.name.toLowerCase() === selectedTextureKey);
  const provenUvChannel = selectedReference?.uvChannel;
  const provenSemantic = provenUvChannel == null ? undefined : 6 + provenUvChannel;
  const primaryUvSemantic = provenSemantic !== undefined && offsets.has(provenSemantic)
    ? provenSemantic
    : offsets.has(6)
      ? 6
      : chooseUvSemantic(reader, declaration, offsets, flags, vertexData, vertexCount, stride);
  const primaryUvSet = uvSets.find((entry) => entry.semantic === primaryUvSemantic);

  const canReadSkinWeights = blendWeightOffset !== undefined && [8, 9].includes(blendWeightType);
  const canReadSkinIndices = blendIndexOffset !== undefined && [8, 9].includes(blendIndexType);
  const blendWeights = canReadSkinWeights && canReadSkinIndices ? new Float32Array(vertexCount * 4) : undefined;
  const rawBlendIndices = blendWeights ? new Uint16Array(vertexCount * 4) : undefined;

  for (let i = 0; i < vertexCount; i += 1) {
    const vertex = vertexData + i * stride;
    positions.set(decodeElement(reader, vertex + positionOffset, positionType, 3), i * 3);
    if (normals && normalOffset !== undefined) {
      try { normals.set(decodeElement(reader, vertex + normalOffset, normalType, 3), i * 3); } catch { /* optional */ }
    }
    for (const uvSet of uvSets) {
      const uv = decodeElement(reader, vertex + uvSet.offset, uvSet.type, 2);
      uvSet.uvs[i * 2] = uv[0];
      uvSet.uvs[i * 2 + 1] = uv[1];
    }
    if (blendWeights && rawBlendIndices && blendWeightOffset !== undefined && blendIndexOffset !== undefined) {
      let total = 0;
      for (let component = 0; component < 4; component += 1) {
        const weight = reader.u8(vertex + blendWeightOffset + component) / 255;
        blendWeights[i * 4 + component] = weight;
        rawBlendIndices[i * 4 + component] = reader.u8(vertex + blendIndexOffset + component);
        total += weight;
      }
      if (total > 1e-6 && Math.abs(total - 1) > 1e-5) {
        for (let component = 0; component < 4; component += 1) blendWeights[i * 4 + component] /= total;
      } else if (total <= 1e-6) {
        // A zero-weight vertex would collapse to the origin in Three.js skinning.
        // Bind it to palette entry 0 instead of fabricating a transform.
        blendWeights[i * 4] = 1;
        rawBlendIndices[i * 4] = 0;
      }
    }
  }

  let bonePalette: Uint16Array | undefined;
  try {
    const boneIdsPointer = reader.ptr(geometry + 0x68);
    const boneIdsCount = reader.u16(geometry + 0x72);
    if (boneIdsPointer && boneIdsCount > 0 && boneIdsCount <= 2048 && reader.canRead(boneIdsPointer, boneIdsCount * 2)) {
      bonePalette = new Uint16Array(boneIdsCount);
      for (let i = 0; i < boneIdsCount; i += 1) bonePalette[i] = reader.u16(boneIdsPointer + i * 2);
    }
  } catch { /* optional skin palette */ }

  let blendIndices: Uint16Array | undefined;
  if (rawBlendIndices && blendWeights) {
    blendIndices = new Uint16Array(rawBlendIndices.length);
    const skeletonCount = context.skeleton?.bones.length || 0;
    for (let i = 0; i < rawBlendIndices.length; i += 1) {
      const localIndex = rawBlendIndices[i];
      const mapped = bonePalette && localIndex < bonePalette.length ? bonePalette[localIndex] : localIndex;
      blendIndices[i] = skeletonCount && mapped >= skeletonCount ? 0 : mapped;
    }
  }

  const verticesPerPrimitive = reader.u16(geometry + 0x62);
  // DrawableGeometry on Legacy GTA V stores a ushort triangle-list index buffer.
  // If the primitive marker is neither 0 nor 3, don't silently reinterpret strips/fans.
  if (verticesPerPrimitive !== 0 && verticesPerPrimitive !== 3) {
    throw new RageParseError(`Topologia de geometria não suportada (verticesPerPrimitive=${verticesPerPrimitive}).`);
  }

  const validIndices: number[] = [];
  const validTriangleMap: number[] = [];
  const triangleIndexCount = indexCount - (indexCount % 3);
  let invalidTriangleCount = 0;
  for (let i = 0; i < triangleIndexCount; i += 3) {
    const a = reader.u16(indexData + i * 2);
    const b = reader.u16(indexData + (i + 1) * 2);
    const c = reader.u16(indexData + (i + 2) * 2);
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount) { invalidTriangleCount += 1; continue; }
    validIndices.push(a, b, c);
    validTriangleMap.push(i / 3);
  }
  if (invalidTriangleCount > 0) {
    throw new RageParseError(`Index buffer inválido: ${invalidTriangleCount} triângulo(s) referenciam vértices fora do limite ${vertexCount}.`);
  }
  if (validIndices.length < 3) return null;

  const skeletonBinding = context.skeletonBinding || 0;
  const skinned = Boolean(context.skeleton && blendWeights && blendIndices && (((skeletonBinding >>> 8) & 0xff) > 0 || bonePalette?.length));
  const modelBoneIndex = (skeletonBinding >>> 24) & 0xff;
  const primaryUvs = primaryUvSet?.uvs || new Float32Array(vertexCount * 2);
  const indices = Uint32Array.from(validIndices);
  const id = [context.drawableName, `lod${context.lod}`, `m${context.modelIndex}`, `g${context.geometryIndex}`].join("-");
  return {
    id,
    name: `${context.drawableName} · LOD ${context.lod} · Mesh ${context.geometryIndex + 1}`,
    drawableName: context.drawableName,
    lod: context.lod,
    materialIndex: context.materialIndex,
    materialName: context.material.name,
    material: context.material,
    textureName: context.material.textureName,
    textureNames: context.material.textureNames,
    textureReferences: context.material.textureReferences,
    uvChannel: primaryUvSet?.channel,
    uvSets,
    positions,
    normals,
    uvs: primaryUvs,
    indices,
    blendWeights,
    blendIndices,
    bonePalette,
    skeleton: context.skeleton,
    skeletonBinding,
    modelBoneIndex,
    skinned,
    renderMaskFlags: context.renderMaskFlags,
    vertexLayout: { flags, stride, calculatedStride, attributes },
    primitive: { topology: "triangle-list", verticesPerPrimitive: verticesPerPrimitive || 3, indexSize: 2 },
    source: {
      indexDataOffset: indexData,
      indexCount: triangleIndexCount,
      vertexDataOffset: vertexData,
      vertexCount,
      vertexStride: stride,
      uvOffset: primaryUvSet?.offset,
      uvType: primaryUvSet?.type,
      uvChannel: primaryUvSet?.channel,
      uvSets: uvSets.map((set) => ({ channel: set.channel, offset: set.offset, type: set.type })),
      triangleMap: Uint32Array.from(validTriangleMap),
      drawableAddress: context.drawableAddress,
      modelAddress: context.modelAddress,
      geometryAddress: geometry,
      shaderGroupAddress: context.shaderGroupAddress,
    },
  };
}

function parseDrawable(
  reader: ResourceReader,
  address: number,
  name: string,
  hash?: number,
  inheritedMaterials?: ParsedMaterial[],
): ParsedDrawable {
  // Frag physics child drawables (notably vehicle wheels) commonly omit their
  // own ShaderGroup. GTA/CodeWalker resolve those geometries against the main
  // vehicle drawable's shaders. Preserve that behavior in the web preview so
  // tyres/rims keep their real material slots instead of collapsing to material_0.
  let materials: ParsedMaterial[] = inheritedMaterials?.length
    ? inheritedMaterials
    : [{ name: "material_0" }];
  let shaderGroupAddress: number | undefined;
  try {
    const shaderGroup = reader.ptr(address + 16);
    if (shaderGroup) { shaderGroupAddress = shaderGroup; materials = parseMaterials(reader, shaderGroup); }
  } catch {
    // Materiais não são necessários para extrair geometria e UV.
  }
  const meshes: ParsedMesh[] = [];
  const drawableWarnings: string[] = [];
  let skeleton: ParsedSkeleton | undefined;
  try {
    const skeletonAddress = reader.ptr(address + 24);
    if (skeletonAddress) skeleton = parseDrawableSkeleton(reader, skeletonAddress, name);
  } catch {
    skeleton = undefined;
  }

  for (let lod = 0; lod < 4; lod += 1) {
    let modelCollectionAddress: number | null = null;
    try {
      modelCollectionAddress = reader.ptr(address + 80 + lod * 8);
    } catch {
      continue;
    }
    if (!modelCollectionAddress) continue;

    let models: number[] = [];
    try {
      models = reader.ptrList(reader.collection(modelCollectionAddress), 16_384);
    } catch {
      continue;
    }

    models.forEach((model, modelIndex) => {
      let geometries: number[] = [];
      try {
        geometries = reader.ptrList(reader.collection(model + 8), 65_535);
      } catch {
        return;
      }
      let shaderMap: number | null = null;
      try { shaderMap = reader.ptr(model + 32); } catch { shaderMap = null; }
      // DrawableModel legacy fields formerly labelled Unknown_28h/Unknown_2Ch are
      // SkeletonBinding and RenderMaskFlags in current tooling. Keep both on every
      // mesh so the renderer never has to infer skinning from names.
      let skeletonBinding = 0;
      let renderMaskFlags = 0;
      try { skeletonBinding = reader.u32(model + 40); } catch { skeletonBinding = 0; }
      try { renderMaskFlags = reader.u32(model + 44); } catch { renderMaskFlags = 0; }

      geometries.forEach((geometry, geometryIndex) => {
        try {
          const rawMaterialIndex = shaderMap && reader.canRead(shaderMap + geometryIndex * 2, 2)
            ? reader.u16(shaderMap + geometryIndex * 2)
            : 0;
          const materialIndex = rawMaterialIndex < materials.length ? rawMaterialIndex : 0;
          const mesh = parseGeometry(reader, geometry, {
            drawableName: name,
            drawableAddress: address,
            modelAddress: model,
            shaderGroupAddress,
            lod,
            modelIndex,
            geometryIndex,
            materialIndex,
            material: materials[materialIndex] || { name: "material_0" },
            skeleton,
            skeletonBinding,
            renderMaskFlags,
          });
          if (mesh) meshes.push(mesh);
        } catch (error) {
          // A broken mesh must not be rendered as if it were valid. Keep parsing the
          // remaining geometries, but surface the exact failure to the asset validator/UI.
          drawableWarnings.push(error instanceof Error ? `${name} LOD ${lod} mesh ${geometryIndex + 1}: ${error.message}` : `${name} LOD ${lod} mesh ${geometryIndex + 1}: erro de parser.`);
        }
      });
    });
  }

  return { name, hash, meshes, materials, skeleton, warnings: drawableWarnings.length ? drawableWarnings : undefined };
}


function scanYddGeometries(reader: ResourceReader, fileName: string): ParsedDrawable[] {
  // Last-resort preview fallback for modded FiveM clothing dictionaries whose
  // Drawable/Model hierarchy differs from the standard Legacy layout. Geometry
  // objects still keep stable vertex/index buffer fields, so we can discover
  // them defensively without guessing a whole drawable tree. This runs only
  // after the normal YDD parser found zero meshes, and always inside the parser
  // Worker, so a weird pack never blocks the render thread.
  const meshes: ParsedMesh[] = [];
  const seenIndexData = new Set<number>();
  const scanEnd = Math.min(reader.cpuSize, reader.bytes.byteLength);
  const hardMeshLimit = 256;

  for (let geometry = 0; geometry + 128 <= scanEnd && meshes.length < hardMeshLimit; geometry += 8) {
    try {
      const vertexBuffer = reader.ptr(geometry + 24);
      const indexBuffer = reader.ptr(geometry + 56);
      if (!vertexBuffer || !indexBuffer) continue;
      if (vertexBuffer >= scanEnd || indexBuffer >= scanEnd) continue;
      if (!reader.canRead(vertexBuffer, 64) || !reader.canRead(indexBuffer, 24)) continue;

      const declaration = reader.ptr(vertexBuffer + 48);
      const indexData = reader.ptr(indexBuffer + 16);
      const vertexData = reader.ptr(geometry + 120) || reader.ptr(vertexBuffer + 32) || reader.ptr(vertexBuffer + 16);
      if (!declaration || !indexData || !vertexData) continue;
      if (!reader.canRead(declaration, 20)) continue;

      const geometryVertexCount = reader.u16(geometry + 96);
      const bufferVertexCount = reader.u32(vertexBuffer + 24);
      const vertexCount = geometryVertexCount || bufferVertexCount;
      const geometryIndexCount = reader.u32(geometry + 88);
      const bufferIndexCount = reader.u32(indexBuffer + 8);
      const indexCount = Math.min(
        geometryIndexCount || bufferIndexCount,
        bufferIndexCount || geometryIndexCount,
      );
      const declarationStride = reader.u16(declaration + 4);
      const bufferStride = reader.u16(vertexBuffer + 8);
      const geometryStride = reader.u16(geometry + 112);
      const stride = declarationStride || bufferStride || geometryStride;
      const flags = reader.u32(declaration);

      if (vertexCount <= 2 || vertexCount > 1_000_000) continue;
      if (indexCount < 3 || indexCount > 3_000_000) continue;
      if (stride === 0 || stride > 512) continue;
      if ((flags & 1) === 0) continue; // Position semantic is mandatory.
      if (!reader.canRead(vertexData, Math.min(vertexCount, 4) * stride)) continue;
      if (!reader.canRead(indexData, Math.min(indexCount, 12) * 2)) continue;
      if (seenIndexData.has(indexData)) continue;

      const mesh = parseGeometry(reader, geometry, {
        drawableName: `${fileName}_recovered`,
        lod: 0,
        modelIndex: 0,
        geometryIndex: meshes.length,
        materialIndex: 0,
        material: { name: "material_0" },
      });
      if (!mesh || mesh.indices.length < 3 || mesh.positions.length < 9) continue;
      seenIndexData.add(indexData);
      meshes.push(mesh);
    } catch {
      // A raw scan necessarily touches many non-geometry structures. Ignore them.
    }
  }

  if (!meshes.length) return [];
  return [{
    name: `${fileName}_recovered`,
    meshes,
    materials: [{ name: "material_0" }],
  }];
}

function parseYdd(reader: ResourceReader, fileName: string) {
  let hashes: Collection = { data: null, count: 0, capacity: 0 };
  let drawables: number[] = [];
  try { hashes = reader.collection(32); } catch { /* optional */ }
  try { drawables = reader.ptrList(reader.collection(48), 16_384); } catch { drawables = []; }

  const parsed: ParsedDrawable[] = [];
  const seen = new Set<number>();
  const parseCandidate = (drawable: number, index: number, hash?: number, labelPrefix = fileName) => {
    if (seen.has(drawable)) return;
    seen.add(drawable);
    const label = hash === undefined
      ? `${labelPrefix}_${index + 1}`
      : `${labelPrefix}_${hash.toString(16).padStart(8, "0")}`;
    try {
      const item = parseDrawable(reader, drawable, safeName(label, `drawable_${index + 1}`), hash);
      if (item.meshes.length > 0) parsed.push(item);
    } catch {
      // Alguns packs modded contêm entradas auxiliares que não são drawables completos.
    }
  };

  drawables.forEach((drawable, index) => {
    const hash = hashes.data && index < hashes.count && reader.canRead(hashes.data + index * 4, 4)
      ? reader.u32(hashes.data + index * 4)
      : undefined;
    parseCandidate(drawable, index, hash);
  });
  if (parsed.length > 0) return parsed;

  // Fallback defensivo: alguns conversores/mod packs deslocam a coleção raiz do
  // DrawableDictionary. Só fazemos essa busca se o layout oficial não gerou
  // nenhuma malha, e limitamos fortemente a janela/quantidade para não travar.
  for (let offset = 16; offset <= 112 && parsed.length === 0; offset += 8) {
    try {
      const collection = reader.collection(offset);
      if (!collection.data || collection.count === 0 || collection.count > 512) continue;
      const candidates = reader.ptrList(collection, 512);
      candidates.slice(0, 128).forEach((drawable, index) => parseCandidate(drawable, index, undefined, `${fileName}_alt${offset.toString(16)}`));
    } catch {
      // Continue testing only the small set of plausible root collections.
    }
  }
  if (parsed.length > 0) return parsed;
  return scanYddGeometries(reader, fileName);
}

function tryParseDrawable(
  reader: ResourceReader,
  address: number,
  name: string,
  inheritedMaterials?: ParsedMaterial[],
) {
  try {
    const drawable = parseDrawable(reader, address, name, undefined, inheritedMaterials);
    return drawable.meshes.length > 0 ? drawable : null;
  } catch {
    return null;
  }
}

type FragTransform = {
  matrix: number[];
  offset: [number, number, number];
};

function physicsGroupName(reader: ResourceReader, groupNamesPointer: number | null, groupIndex: number, fallback: string) {
  if (!groupNamesPointer || groupIndex < 0) return fallback;
  try {
    const namePointer = reader.ptr(groupNamesPointer + groupIndex * 8);
    return safeName(reader.text(namePointer, 96), fallback);
  } catch {
    return fallback;
  }
}

function readFragTransform(reader: ResourceReader, physicsLod: number, childIndex: number): FragTransform | null {
  try {
    const transforms = reader.ptr(physicsLod + 0x100);
    if (!transforms || !reader.canRead(transforms + 0x20 + childIndex * 64, 64)) return null;
    const count = reader.u32(transforms + 0x10);
    if (childIndex < 0 || childIndex >= count || count > 1024) return null;
    const base = transforms + 0x20 + childIndex * 64;
    const matrix = Array.from({ length: 16 }, (_, index) => reader.f32(base + index * 4));

    return {
      matrix,
      offset: [
        reader.f32(physicsLod + 0x30),
        reader.f32(physicsLod + 0x34),
        reader.f32(physicsLod + 0x38),
      ],
    };
  } catch {
    return null;
  }
}

function transformedPhysicsDrawable(
  drawable: ParsedDrawable,
  name: string,
  transform: FragTransform | null,
  options?: { rotateOppositeSide?: boolean; synthetic?: boolean },
): ParsedDrawable {
  const matrix = transform?.matrix;
  const offset = transform?.offset || [0, 0, 0] as [number, number, number];
  const meshes = drawable.meshes.map((mesh, meshIndex): ParsedMesh => {
    const positions = new Float32Array(mesh.positions.length);
    const normals = mesh.normals ? new Float32Array(mesh.normals.length) : undefined;

    for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
      let x = mesh.positions[i];
      const y = mesh.positions[i + 1];
      let z = mesh.positions[i + 2];
      // When an addon stores only one side of the wheel geometry, GTA reuses the
      // opposite-side mesh. Rotating 180° around local Y keeps tread/rim faces
      // outward without relying on model-specific bone tag numbers.
      if (options?.rotateOppositeSide) { x = -x; z = -z; }
      if (matrix) {
        positions[i] = x * matrix[0] + y * matrix[4] + z * matrix[8] + matrix[12] + offset[0];
        positions[i + 1] = x * matrix[1] + y * matrix[5] + z * matrix[9] + matrix[13] + offset[1];
        positions[i + 2] = x * matrix[2] + y * matrix[6] + z * matrix[10] + matrix[14] + offset[2];
      } else {
        positions[i] = x;
        positions[i + 1] = y;
        positions[i + 2] = z;
      }
    }

    if (normals && mesh.normals) {
      for (let i = 0; i + 2 < mesh.normals.length; i += 3) {
        let x = mesh.normals[i];
        const y = mesh.normals[i + 1];
        let z = mesh.normals[i + 2];
        if (options?.rotateOppositeSide) { x = -x; z = -z; }
        let nx = matrix ? x * matrix[0] + y * matrix[4] + z * matrix[8] : x;
        let ny = matrix ? x * matrix[1] + y * matrix[5] + z * matrix[9] : y;
        let nz = matrix ? x * matrix[2] + y * matrix[6] + z * matrix[10] : z;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length; ny /= length; nz /= length;
        normals[i] = nx;
        normals[i + 1] = ny;
        normals[i + 2] = nz;
      }
    }

    return {
      ...mesh,
      id: [name, `lod${mesh.lod}`, `m${meshIndex}`, mesh.id.split("-").at(-1) || `g${meshIndex}`].join("-"),
      name: `${name} · LOD ${mesh.lod} · Mesh ${meshIndex + 1}`,
      drawableName: name,
      positions,
      normals,
      previewOnly: options?.synthetic || mesh.previewOnly,
      source: options?.synthetic
        ? { indexDataOffset: -1, indexCount: 0, fileName: mesh.source?.fileName, synthetic: true }
        : mesh.source,
    };
  });
  return { ...drawable, name, meshes };
}

function wheelRole(groupName: string) {
  const value = groupName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  let side: "left" | "right" | "" = "";
  let axle: "front" | "rear" | "middle" | "" = "";
  if (/(^|_)(lf|fl)($|_)/.test(value) || /left.*front|front.*left/.test(value)) { side = "left"; axle = "front"; }
  else if (/(^|_)(rf|fr)($|_)/.test(value) || /right.*front|front.*right/.test(value)) { side = "right"; axle = "front"; }
  else if (/(^|_)(lr|rl)($|_)/.test(value) || /left.*rear|rear.*left/.test(value)) { side = "left"; axle = "rear"; }
  else if (/(^|_)(rr)($|_)/.test(value) || /right.*rear|rear.*right/.test(value)) { side = "right"; axle = "rear"; }
  else {
    if (/(^|_)(l|left)($|_)/.test(value) || /wheel_l/.test(value)) side = "left";
    else if (/(^|_)(r|right)($|_)/.test(value) || /wheel_r/.test(value)) side = "right";
    if (/(^|_)(f|front)($|_)/.test(value) || /wheel_[lr]f/.test(value)) axle = "front";
    else if (/(^|_)(r|rear|back)($|_)/.test(value) || /wheel_[lr]r/.test(value)) axle = "rear";
    else if (/(middle|mid|wheel_[lr]m\d*)/.test(value)) axle = "middle";
  }
  return { side, axle };
}

function wheelSemantic(value: string) {
  return /(wheel|tyre|tire|rim|alloy)/i.test(value);
}

function rawDrawableLooksLikeWheel(raw?: { a: ParsedDrawable | null; b: ParsedDrawable | null }) {
  if (!raw) return false;
  return [raw.a, raw.b].some((drawable) => drawable && wheelSemantic([
    drawable.name,
    ...drawable.meshes.flatMap((mesh) => [mesh.name, mesh.drawableName, mesh.materialName, mesh.textureName || "", ...(mesh.textureNames || [])]),
  ].join(" ")));
}

type DrawableBounds = { min: [number, number, number]; max: [number, number, number]; center: [number, number, number]; size: [number, number, number] };
function parsedDrawableBounds(drawable: ParsedDrawable): DrawableBounds | null {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const mesh of drawable.meshes) for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
    const x = mesh.positions[i], y = mesh.positions[i + 1], z = mesh.positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
  }
  if (!Number.isFinite(minX)) return null;
  return {
    min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    center: [(minX + maxX) * .5, (minY + maxY) * .5, (minZ + maxZ) * .5],
    size: [Math.max(.001, maxX - minX), Math.max(.001, maxY - minY), Math.max(.001, maxZ - minZ)],
  };
}

function combinedParsedBounds(drawables: ParsedDrawable[]): DrawableBounds | null {
  const bounds = drawables.map(parsedDrawableBounds).filter((item): item is DrawableBounds => Boolean(item));
  if (!bounds.length) return null;
  const min: [number, number, number] = [Math.min(...bounds.map((b) => b.min[0])), Math.min(...bounds.map((b) => b.min[1])), Math.min(...bounds.map((b) => b.min[2]))];
  const max: [number, number, number] = [Math.max(...bounds.map((b) => b.max[0])), Math.max(...bounds.map((b) => b.max[1])), Math.max(...bounds.map((b) => b.max[2]))];
  return { min, max, center: [(min[0] + max[0]) * .5, (min[1] + max[1]) * .5, (min[2] + max[2]) * .5], size: [Math.max(.001, max[0] - min[0]), Math.max(.001, max[1] - min[1]), Math.max(.001, max[2] - min[2])] };
}

function cloneWorldMirroredWheel(drawable: ParsedDrawable, name: string, vehicleCenter: [number, number, number], mirrorX: boolean, mirrorY: boolean): ParsedDrawable {
  const oddReflection = Number(mirrorX) + Number(mirrorY) === 1;
  return {
    ...drawable,
    name,
    meshes: drawable.meshes.map((mesh, meshIndex) => {
      const positions = new Float32Array(mesh.positions);
      const normals = mesh.normals ? new Float32Array(mesh.normals) : undefined;
      for (let i = 0; i + 2 < positions.length; i += 3) {
        if (mirrorX) positions[i] = vehicleCenter[0] * 2 - positions[i];
        if (mirrorY) positions[i + 1] = vehicleCenter[1] * 2 - positions[i + 1];
      }
      if (normals) for (let i = 0; i + 2 < normals.length; i += 3) {
        if (mirrorX) normals[i] *= -1;
        if (mirrorY) normals[i + 1] *= -1;
      }
      const indices = new Uint32Array(mesh.indices);
      if (oddReflection) for (let i = 0; i + 2 < indices.length; i += 3) {
        const swap = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = swap;
      }
      return {
        ...mesh,
        id: `${name}-lod${mesh.lod}-m${meshIndex}`,
        name: `${name} · LOD ${mesh.lod} · Mesh ${meshIndex + 1}`,
        drawableName: name,
        positions, normals, indices,
        previewOnly: true,
        source: { indexDataOffset: -1, indexCount: 0, fileName: mesh.source?.fileName, synthetic: true },
      };
    }),
  };
}

/**
 * Last-resort preview normalizer. Some vehicle YFTs store only one or two wheel
 * instances and let the game mirror/instance them through fragment bones. If
 * the native physics-child pass still leaves a missing corner, mirror the real
 * parsed wheel geometry in world space. This never changes the exported YFT:
 * synthesized meshes are explicitly marked preview-only.
 */
function ensureFourWheelPreview(drawables: ParsedDrawable[], fileName: string) {
  const vehicle = combinedParsedBounds(drawables);
  if (!vehicle || vehicle.size[0] < .2 || vehicle.size[1] < .4) return drawables;
  const candidates = drawables.map((drawable) => ({ drawable, bounds: parsedDrawableBounds(drawable) })).filter((item): item is { drawable: ParsedDrawable; bounds: DrawableBounds } => {
    if (!item.bounds) return false;
    const text = [item.drawable.name, ...item.drawable.meshes.flatMap((mesh) => [mesh.name, mesh.materialName, mesh.textureName || "", ...(mesh.textureNames || [])])].join(" ");
    if (!wheelSemantic(text)) return false;
    // A single root mesh containing all four wheels should not be duplicated.
    return item.bounds.size[0] < vehicle.size[0] * .62 && item.bounds.size[1] < vehicle.size[1] * .62;
  });
  if (!candidates.length) return drawables;

  type Corner = "front_left" | "front_right" | "rear_left" | "rear_right";
  const cornerOf = (bounds: DrawableBounds): Corner => `${bounds.center[1] >= vehicle.center[1] ? "front" : "rear"}_${bounds.center[0] < vehicle.center[0] ? "left" : "right"}` as Corner;
  const byCorner = new Map<Corner, { drawable: ParsedDrawable; bounds: DrawableBounds }>();
  for (const item of candidates) {
    const corner = cornerOf(item.bounds);
    const current = byCorner.get(corner);
    // Prefer the compact wheel instance closest to the expected lower/outboard area.
    if (!current || item.bounds.size[0] * item.bounds.size[1] * item.bounds.size[2] < current.bounds.size[0] * current.bounds.size[1] * current.bounds.size[2]) byCorner.set(corner, item);
  }
  const corners: Corner[] = ["front_left", "front_right", "rear_left", "rear_right"];
  if (corners.every((corner) => byCorner.has(corner))) return drawables;

  const result = [...drawables];
  const side = (corner: Corner) => corner.endsWith("left") ? "left" : "right";
  const axle = (corner: Corner) => corner.startsWith("front") ? "front" : "rear";
  for (const target of corners) {
    if (byCorner.has(target)) continue;
    const donors = [...byCorner.entries()];
    if (!donors.length) break;
    donors.sort((a, b) => {
      const score = (entry: [Corner, { drawable: ParsedDrawable; bounds: DrawableBounds }]) => (side(entry[0]) === side(target) ? 2 : 0) + (axle(entry[0]) === axle(target) ? 4 : 0);
      return score(b) - score(a);
    });
    const [donorCorner, donor] = donors[0];
    const mirrorX = side(donorCorner) !== side(target);
    const mirrorY = axle(donorCorner) !== axle(target);
    const synthetic = cloneWorldMirroredWheel(donor.drawable, `${fileName}_atlas_${target}_wheel`, vehicle.center, mirrorX, mirrorY);
    const bounds = parsedDrawableBounds(synthetic);
    if (!bounds) continue;
    result.push(synthetic);
    byCorner.set(target, { drawable: synthetic, bounds });
  }
  return result;
}

function parseYft(reader: ResourceReader, fileName: string) {
  // Estrutura FragType Legacy (CodeWalker): DrawablePointer 0x30,
  // DrawableArrayPointer 0x38, nomes 0x40, count 0x48, DrawableCloth 0xF8.
  // Physics children are parsed separately below because wheels need the parent
  // ShaderGroup plus FragTransforms before they can be rendered correctly.
  const candidates: Array<{ address: number; name: string }> = [];
  const seen = new Set<number>();
  const add = (address: number | null, name: string) => {
    if (!address || seen.has(address)) return;
    seen.add(address);
    candidates.push({ address, name });
  };

  let rootAddress: number | null = null;
  try {
    rootAddress = reader.ptr(48);
    add(rootAddress, fileName);
  } catch { /* root optional */ }
  try { add(reader.ptr(248), `${fileName}_cloth`); } catch { /* cloth optional */ }

  try {
    const arrayPointer = reader.ptr(56);
    const namesPointer = reader.ptr(64);
    const arrayCount = reader.u32(72);
    if (arrayCount > 0 && arrayCount <= 4096) {
      const items = reader.ptrArray(arrayPointer, arrayCount, 4096);
      let names: string[] = [];
      if (namesPointer && reader.canRead(namesPointer, arrayCount * 8)) {
        names = Array.from({ length: arrayCount }, (_, index) => {
          try { return safeName(reader.text(reader.ptr(namesPointer + index * 8), 120), `${fileName}_part_${index + 1}`); }
          catch { return `${fileName}_part_${index + 1}`; }
        });
      }
      items.forEach((address, index) => add(address, names[index] || `${fileName}_part_${index + 1}`));
    }
  } catch {
    // DrawableArray é opcional em muitos veículos.
  }

  // Fallback conservador para mods que deslocam campos auxiliares, sem varrer o arquivo inteiro.
  if (candidates.length === 0) {
    for (let offset = 16; offset <= 296; offset += 8) {
      try { add(reader.ptr(offset), `${fileName}_candidate_${offset.toString(16)}`); } catch { /* ignore */ }
      if (candidates.length >= 32) break;
    }
  }

  const parsed: ParsedDrawable[] = [];
  const parsedByAddress = new Map<number, ParsedDrawable>();
  for (const candidate of candidates.slice(0, 128)) {
    const drawable = tryParseDrawable(reader, candidate.address, candidate.name);
    if (!drawable) continue;
    parsed.push(drawable);
    parsedByAddress.set(candidate.address, drawable);
  }

  const rootMaterials = (rootAddress ? parsedByAddress.get(rootAddress)?.materials : undefined)
    || parsed[0]?.materials
    || [{ name: "material_0" }];

  type PhysicsChild = {
    physicsLod: number;
    childIndex: number;
    groupName: string;
    boneTag: number;
    drawable1: number | null;
    drawable2: number | null;
    transform: FragTransform | null;
  };
  const physicsChildren: PhysicsChild[] = [];

  // Veículos YFT frequentemente guardam rodas como FragPhysTypeChild. Os wheel
  // drawables podem não ter ShaderGroup próprio e as rodas do lado direito podem
  // não conter geometria nenhuma: GTA reutiliza a malha esquerda e a espelha.
  try {
    const physicsGroup = reader.ptr(240);
    if (physicsGroup) {
      const lodOffsets = [16, 24, 32];
      lodOffsets.forEach((lodOffset, lodIndex) => {
        try {
          const physicsLod = reader.ptr(physicsGroup + lodOffset);
          if (!physicsLod || !reader.canRead(physicsLod + 0x11d, 1)) return;
          const childrenCount = reader.u8(physicsLod + 0x11d);
          if (childrenCount === 0 || childrenCount > 255) return;
          const childrenPointer = reader.ptr(physicsLod + 0xd0);
          const children = reader.ptrArray(childrenPointer, childrenCount, 255);
          let groupNamesPointer: number | null = null;
          try { groupNamesPointer = reader.ptr(physicsLod + 0xc0); } catch { groupNamesPointer = null; }

          children.forEach((child, childIndex) => {
            try {
              const groupIndex = reader.u16(child + 0x10);
              const boneTag = reader.u16(child + 0x12);
              const fallbackName = `child_${childIndex + 1}`;
              const groupName = physicsGroupName(reader, groupNamesPointer, groupIndex, fallbackName);
              let drawable1: number | null = null;
              let drawable2: number | null = null;
              try { drawable1 = reader.ptr(child + 0xa0); } catch { drawable1 = null; }
              try { drawable2 = reader.ptr(child + 0xa8); } catch { drawable2 = null; }
              physicsChildren.push({
                physicsLod: lodIndex + 1,
                childIndex,
                groupName,
                boneTag,
                drawable1,
                drawable2,
                transform: readFragTransform(reader, physicsLod, childIndex),
              });
            } catch {
              // Filho físico auxiliar inválido não derruba o veículo.
            }
          });
        } catch {
          // Um LOD físico inválido não impede os demais.
        }
      });
    }
  } catch {
    // PhysicsLODGroup também é opcional.
  }

  type RawChildDrawables = { a: ParsedDrawable | null; b: ParsedDrawable | null };
  const rawByChild = new Map<string, RawChildDrawables>();
  const childKey = (child: PhysicsChild) => `${child.physicsLod}:${child.childIndex}`;
  for (const child of physicsChildren) {
    const labelBase = `${fileName}_physics${child.physicsLod}_child${child.childIndex + 1}_${safeName(child.groupName, `child_${child.childIndex + 1}`)}`;
    const a = child.drawable1
      ? tryParseDrawable(reader, child.drawable1, `${labelBase}_a`, rootMaterials)
      : null;
    const b = child.drawable2
      ? tryParseDrawable(reader, child.drawable2, `${labelBase}_b`, rootMaterials)
      : null;
    rawByChild.set(childKey(child), { a, b });
  }

  // Resolve any empty wheel child from another native wheel instance. This is
  // intentionally semantic/geometry based instead of using one vehicle's bone tags.
  const wheelChildren = physicsChildren.filter((child) => wheelSemantic(child.groupName) || rawDrawableLooksLikeWheel(rawByChild.get(childKey(child))));
  const drawableDonors = wheelChildren.filter((child) => {
    const raw = rawByChild.get(childKey(child));
    return Boolean(raw?.a || raw?.b);
  });

  for (const child of physicsChildren) {
    const current = rawByChild.get(childKey(child)) || { a: null, b: null };
    let effectiveA = current.a;
    let effectiveB = current.b;
    let donor: PhysicsChild | null = null;
    const targetRole = wheelRole(child.groupName);
    const targetIsWheel = wheelChildren.includes(child);

    if (targetIsWheel && !effectiveA && !effectiveB && drawableDonors.length) {
      donor = [...drawableDonors].sort((a, b) => {
        const score = (candidate: PhysicsChild) => {
          const role = wheelRole(candidate.groupName);
          let value = 0;
          if (targetRole.axle && role.axle === targetRole.axle) value += 8;
          if (targetRole.side && role.side !== targetRole.side) value += 4; // opposite side/same axle is the usual GTA reuse.
          if (candidate.physicsLod === child.physicsLod) value += 2;
          return value;
        };
        return score(b) - score(a);
      })[0] || null;
      const donorRaw = donor ? rawByChild.get(childKey(donor)) : undefined;
      effectiveA = donorRaw?.a || null;
      effectiveB = donorRaw?.b || null;
    }

    const safeGroup = safeName(child.groupName, `child_${child.childIndex + 1}`);
    const labelBase = `${fileName}_physics${child.physicsLod}_child${child.childIndex + 1}_${safeGroup}`;
    const donorRole = donor ? wheelRole(donor.groupName) : { side: "", axle: "" };
    const rotateOppositeSide = Boolean(donor && targetRole.side && donorRole.side && targetRole.side !== donorRole.side);
    const synthetic = Boolean(donor);
    if (effectiveA) parsed.push(transformedPhysicsDrawable(effectiveA, `${labelBase}_a`, child.transform, { rotateOppositeSide, synthetic }));
    if (effectiveB) parsed.push(transformedPhysicsDrawable(effectiveB, `${labelBase}_b`, child.transform, { rotateOppositeSide, synthetic }));
  }

  return ensureFourWheelPreview(parsed, fileName);
}

function textureDataSize(width: number, height: number, format: number, levels: number) {
  let total = 0;
  let w = width;
  let h = height;
  for (let level = 0; level < levels; level += 1) {
    if (format === 0x31545844) total += Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * 8;
    else if ([0x32545844, 0x33545844, 0x34545844, 0x35545844].includes(format)) {
      total += Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * 16;
    } else if ([20].includes(format)) total += w * h * 3;
    else if ([23, 24, 25, 26, 34, 50, 51].includes(format)) total += w * h * (format === 50 ? 1 : 2);
    else total += w * h * 4;
    w = Math.max(1, w >>> 1);
    h = Math.max(1, h >>> 1);
  }
  return total;
}

function parseYtd(reader: ResourceReader): ParsedTexture[] {
  const textures = reader.ptrList(reader.collection(48), 16_384);
  return textures.map((texture, index) => {
    const name = safeName(reader.text(reader.ptr(texture + 40), 180), `texture_${index + 1}`);
    const width = reader.u16(texture + 80);
    const height = reader.u16(texture + 82);
    const stride = reader.u16(texture + 86);
    const format = reader.u32(texture + 88);
    const mipLevels = Math.max(1, reader.u8(texture + 93));
    const pixelData = reader.ptr(texture + 112);
    if (!pixelData || width === 0 || height === 0) {
      throw new RageParseError(`A textura ${name} não possui dados de imagem válidos.`);
    }
    const calculated = textureDataSize(width, height, format, mipLevels);
    const legacyCalculated = Array.from({ length: mipLevels }, (_, level) =>
      Math.max(1, (stride * height) >>> (level * 2)),
    ).reduce((sum, value) => sum + value, 0);
    const available = reader.bytes.byteLength - pixelData;
    const size = calculated <= available ? calculated : Math.min(legacyCalculated, available);
    return {
      name,
      width,
      height,
      stride,
      format,
      formatName: FORMAT_NAMES[format] || `D3D ${format}`,
      mipLevels,
      data: reader.slice(pixelData, size),
    };
  });
}

export function parseRageAsset(fileName: string, input: Uint8Array): ParsedAsset {
  if (input.byteLength > 512 * 1024 * 1024) {
    throw new RageParseError("Arquivo maior que 512 MB. Divida o pack ou use o asset individual para evitar travar o navegador.");
  }
  const extension = fileName.split(".").pop()?.toLowerCase() as AssetKind | undefined;
  if (!extension || !["ytd", "ydd", "yft", "ydr"].includes(extension)) {
    throw new RageParseError("Formato não reconhecido. Use arquivos .ydd, .yft, .ydr ou .ytd.");
  }
  const { reader, version, cpuSize, gpuSize } = openResource(input);
  const baseName = safeName(fileName.replace(/\.[^.]+$/, ""), "asset");
  let drawables: ParsedDrawable[] = [];
  let textures: ParsedTexture[] = [];
  if (extension === "ytd") textures = parseYtd(reader);
  else if (extension === "ydd") drawables = parseYdd(reader, baseName);
  else if (extension === "yft") drawables = parseYft(reader, baseName);
  else drawables = [parseDrawable(reader, 0, baseName)];

  // Preserve the source resource for binary-safe rebuilds. The editor can then
  // patch only the YFT/YTD that owns a mesh/texture instead of guessing by name.
  drawables.forEach((drawable) => drawable.meshes.forEach((mesh) => {
    if (mesh.source) mesh.source.fileName = fileName;
  }));
  textures.forEach((texture) => { texture.sourceFileName = fileName; });

  const warnings: string[] = drawables.flatMap((drawable) => drawable.warnings || []);
  if (drawables.length > 0 && drawables.every((drawable) => drawable.meshes.length === 0)) {
    warnings.push("Nenhuma geometria compatível foi encontrada neste modelo.");
  }
  return {
    fileName,
    kind: extension,
    resourceVersion: version,
    cpuBytes: cpuSize,
    gpuBytes: gpuSize,
    drawables,
    textures,
    warnings,
  };
}
