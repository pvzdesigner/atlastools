"use client";

import JSZip from "jszip";
import { inflateSync } from "fflate";
import { extensionOf, parseRageFile } from "./client";
import type { ParsedAsset, ParsedDrawable } from "./types";

export type MapEntityPlacement = {
  id: string;
  sourceFile: string;
  index: number;
  archetypeHash: number;
  archetypeName?: string;
  position: [number, number, number];
  rotation: [number, number, number, number];
  scaleXY: number;
  scaleZ: number;
  parentIndex: number;
  lodDist: number;
  childLodDist: number;
  lodLevel: number;
  priorityLevel: number;
};

export type MapArchetype = {
  sourceFile: string;
  nameHash: number;
  name?: string;
  assetNameHash: number;
  assetName?: string;
  textureDictionaryHash: number;
};

export type MapRenderableEntity = {
  entity: MapEntityPlacement;
  drawable: ParsedDrawable;
  assetFileName: string;
  assetHash: number;
};

export type ParsedMapBundle = {
  assets: ParsedAsset[];
  entities: MapEntityPlacement[];
  archetypes: MapArchetype[];
  renderables: MapRenderableEntity[];
  manifests: string[];
  errors: string[];
  unmatchedEntities: MapEntityPlacement[];
};

const GEOMETRY_EXTS = new Set(["ydr", "ydd", "yft", "ytd"]);
const MAP_EXTS = new Set(["ymap", "ytyp", "ymf"]);
const MAP_ALL_EXTS = new Set([...GEOMETRY_EXTS, ...MAP_EXTS]);

function mapFileKind(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".ymap.xml")) return "ymap";
  if (lower.endsWith(".ytyp.xml")) return "ytyp";
  if (lower.endsWith(".ymf.xml")) return "ymf";
  return extensionOf(name);
}

const CENTITY_DEF = 1825799514 >>> 0;
const CMLO_INSTANCE_DEF = 2151576752 >>> 0;
const CBASE_ARCHETYPE_DEF = 2411387556 >>> 0;
const CTIME_ARCHETYPE_DEF = 2520619910 >>> 0;
const CMLO_ARCHETYPE_DEF = 937664754 >>> 0;

function cleanBaseName(name: string) {
  const leaf = name.replace(/\\/g, "/").split("/").pop() || name;
  return leaf.replace(/\.[^.]+$/, "").toLowerCase();
}

export function jenkHash(value: string) {
  const text = value.toLowerCase();
  let hash = 0 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash + text.charCodeAt(i)) >>> 0;
    hash = (hash + ((hash << 10) >>> 0)) >>> 0;
    hash ^= hash >>> 6;
  }
  hash = (hash + ((hash << 3) >>> 0)) >>> 0;
  hash ^= hash >>> 11;
  hash = (hash + ((hash << 15) >>> 0)) >>> 0;
  return hash >>> 0;
}

function sizeFromFlag(flag: number, baseSize = 0x2000) {
  const unit = baseSize << (flag & 0xf);
  let size = ((((flag >>> 17) & 0x7f) + (((flag >>> 11) & 0x3f) << 1) + (((flag >>> 7) & 0xf) << 2) + (((flag >>> 5) & 0x3) << 3) + (((flag >>> 4) & 0x1) << 4)) * unit) >>> 0;
  for (let i = 0; i < 4; i += 1) if (((flag >>> (24 + i)) & 1) === 1) size += unit >>> (1 + i);
  return size;
}

type MetaBlock = { structureHash: number; data: Uint8Array };

type OpenMetaResult = {
  blocks: MetaBlock[];
  rootBlockIndex: number;
  cpuSize: number;
};

function readResourcePointer(view: DataView, offset: number) {
  if (offset < 0 || offset + 8 > view.byteLength) return 0;
  const raw = Number(view.getBigUint64(offset, true));
  return Number.isSafeInteger(raw) ? raw : 0;
}

function translateResourcePointer(pointer: number, cpuSize: number) {
  const low = pointer >>> 0;
  if ((low & 0xf0000000) === 0x50000000) return low & 0x0fffffff;
  if ((low & 0xf0000000) === 0x60000000) return cpuSize + (low & 0x0fffffff);
  return low;
}

function openMetaResource(bytes: Uint8Array): OpenMetaResult {
  if (bytes.byteLength < 128) throw new Error("Arquivo de mapa pequeno demais.");
  const headerText = new TextDecoder("ascii").decode(bytes.subarray(0, 4));
  if (headerText !== "RSC7") throw new Error("Meta binário sem cabeçalho RSC7.");
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sysFlags = header.getUint32(8, true);
  const gfxFlags = header.getUint32(12, true);
  const cpuSize = sizeFromFlag(sysFlags);
  const gpuSize = sizeFromFlag(gfxFlags);
  const declaredSize = cpuSize + gpuSize;
  if (!Number.isFinite(declaredSize) || declaredSize <= 0 || declaredSize > 768 * 1024 * 1024) {
    throw new Error("O YMAP/YTYP declara memória demais para processamento seguro no navegador.");
  }
  let decompressed: Uint8Array;
  try {
    decompressed = inflateSync(bytes.subarray(16));
  } catch {
    throw new Error("Não foi possível descompactar YMAP/YTYP. O arquivo pode estar protegido ou corrompido.");
  }
  if (decompressed.byteLength < Math.min(cpuSize, 112)) throw new Error("Meta RSC7 incompleto.");
  if (decompressed.byteLength < cpuSize) throw new Error("Blocos RSC7 incompletos.");

  const view = new DataView(decompressed.buffer, decompressed.byteOffset, decompressed.byteLength);
  // Meta : ResourceFileBase (16 bytes) + fields. CodeWalker Meta.cs keeps RootBlockIndex at 0x1C,
  // DataBlocksPointer at 0x30 and DataBlocksCount at 0x4C.
  const rootBlockIndex = view.getInt32(0x1c, true);
  const dataBlocksPointerRaw = readResourcePointer(view, 0x30);
  const dataBlocksCount = view.getUint16(0x4c, true);
  const dataBlocksOffset = translateResourcePointer(dataBlocksPointerRaw, cpuSize);
  if (!rootBlockIndex || !dataBlocksCount || dataBlocksCount > 4096 || dataBlocksOffset < 0 || dataBlocksOffset + dataBlocksCount * 16 > decompressed.byteLength) {
    throw new Error("Estrutura META do YMAP/YTYP não foi reconhecida.");
  }

  const blocks: MetaBlock[] = [];
  for (let i = 0; i < dataBlocksCount; i += 1) {
    const offset = dataBlocksOffset + i * 16;
    const structureHash = view.getUint32(offset, true) >>> 0;
    const dataLength = view.getUint32(offset + 4, true);
    const dataPointerRaw = readResourcePointer(view, offset + 8);
    const dataOffset = translateResourcePointer(dataPointerRaw, cpuSize);
    if (dataLength > 128 * 1024 * 1024 || dataOffset < 0 || dataOffset + dataLength > decompressed.byteLength) {
      blocks.push({ structureHash, data: new Uint8Array() });
      continue;
    }
    blocks.push({ structureHash, data: decompressed.slice(dataOffset, dataOffset + dataLength) });
  }
  return { blocks, rootBlockIndex, cpuSize };
}

function readEncodedPointer(data: Uint8Array, offset: number) {
  if (offset < 0 || offset + 8 > data.byteLength) return { blockId: 0, offset: 0 };
  const view = new DataView(data.buffer, data.byteOffset + offset, 8);
  const pointer = view.getBigUint64(0, true);
  return {
    blockId: Number(pointer & 0xfffn),
    offset: Number((pointer >> 12n) & 0xfffffn),
  };
}

function readArrayPointer(data: Uint8Array, offset: number) {
  if (offset < 0 || offset + 16 > data.byteLength) return { blockId: 0, offset: 0, count: 0 };
  const pointer = readEncodedPointer(data, offset);
  const view = new DataView(data.buffer, data.byteOffset + offset, 16);
  return { ...pointer, count: view.getUint16(8, true) };
}

function dataViewAt(data: Uint8Array, offset: number, length: number) {
  if (offset < 0 || offset + length > data.byteLength) return null;
  return new DataView(data.buffer, data.byteOffset + offset, length);
}

function parseEntityFromBlock(block: MetaBlock, offset: number, index: number, sourceFile: string): MapEntityPlacement | null {
  if (block.structureHash !== CENTITY_DEF && block.structureHash !== CMLO_INSTANCE_DEF) return null;
  const view = dataViewAt(block.data, offset, 128);
  if (!view) return null;
  const archetypeHash = view.getUint32(8, true) >>> 0;
  const x = view.getFloat32(32, true);
  const y = view.getFloat32(36, true);
  const z = view.getFloat32(40, true);
  const qx = view.getFloat32(48, true);
  const qy = view.getFloat32(52, true);
  const qz = view.getFloat32(56, true);
  const qw = view.getFloat32(60, true);
  const scaleXY = view.getFloat32(64, true);
  const scaleZ = view.getFloat32(68, true);
  if (![x, y, z, qx, qy, qz, qw, scaleXY, scaleZ].every(Number.isFinite)) return null;
  return {
    id: `${sourceFile}:${index}:${archetypeHash.toString(16)}`,
    sourceFile,
    index,
    archetypeHash,
    position: [x, y, z],
    rotation: [qx, qy, qz, qw],
    scaleXY: Math.abs(scaleXY) > 0.00001 ? scaleXY : 1,
    scaleZ: Math.abs(scaleZ) > 0.00001 ? scaleZ : 1,
    parentIndex: view.getInt32(72, true),
    lodDist: view.getFloat32(76, true),
    childLodDist: view.getFloat32(80, true),
    lodLevel: view.getInt32(84, true),
    priorityLevel: view.getInt32(92, true),
  };
}

function parseBinaryYmap(fileName: string, bytes: Uint8Array) {
  const meta = openMetaResource(bytes);
  const root = meta.blocks[meta.rootBlockIndex - 1];
  if (!root || root.data.byteLength < 112) throw new Error("CMapData não encontrado no YMAP.");
  const entitiesArray = readArrayPointer(root.data, 96);
  if (!entitiesArray.blockId || !entitiesArray.count) return [] as MapEntityPlacement[];
  const pointerBlock = meta.blocks[entitiesArray.blockId - 1];
  if (!pointerBlock) throw new Error("Array de entidades do YMAP não encontrado.");
  const output: MapEntityPlacement[] = [];
  const count = Math.min(entitiesArray.count, 50_000);
  for (let i = 0; i < count; i += 1) {
    const pointer = readEncodedPointer(pointerBlock.data, entitiesArray.offset + i * 8);
    if (!pointer.blockId) continue;
    const target = meta.blocks[pointer.blockId - 1];
    if (!target) continue;
    const entity = parseEntityFromBlock(target, pointer.offset, i, fileName);
    if (entity) output.push(entity);
  }
  return output;
}

function parseBinaryYtyp(fileName: string, bytes: Uint8Array) {
  const meta = openMetaResource(bytes);
  const root = meta.blocks[meta.rootBlockIndex - 1];
  if (!root || root.data.byteLength < 48) throw new Error("CMapTypes não encontrado no YTYP.");
  const archetypesArray = readArrayPointer(root.data, 24);
  if (!archetypesArray.blockId || !archetypesArray.count) return [] as MapArchetype[];
  const pointerBlock = meta.blocks[archetypesArray.blockId - 1];
  if (!pointerBlock) throw new Error("Array de archetypes do YTYP não encontrado.");
  const output: MapArchetype[] = [];
  const count = Math.min(archetypesArray.count, 50_000);
  for (let i = 0; i < count; i += 1) {
    const pointer = readEncodedPointer(pointerBlock.data, archetypesArray.offset + i * 8);
    if (!pointer.blockId) continue;
    const target = meta.blocks[pointer.blockId - 1];
    if (!target || ![CBASE_ARCHETYPE_DEF, CTIME_ARCHETYPE_DEF, CMLO_ARCHETYPE_DEF].includes(target.structureHash)) continue;
    const view = dataViewAt(target.data, pointer.offset, 128);
    if (!view) continue;
    output.push({
      sourceFile: fileName,
      nameHash: view.getUint32(88, true) >>> 0,
      assetNameHash: view.getUint32(112, true) >>> 0,
      textureDictionaryHash: view.getUint32(92, true) >>> 0,
    });
  }
  return output;
}

function parseMaybeNumberOrHash(text: string) {
  const value = text.trim();
  if (/^0x[0-9a-f]+$/i.test(value)) return Number.parseInt(value.slice(2), 16) >>> 0;
  if (/^\d+$/.test(value)) return Number(value) >>> 0;
  return jenkHash(value);
}

function attrNumber(element: Element | null, name: string, fallback = 0) {
  if (!element) return fallback;
  const raw = element.getAttribute(name);
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function valueNumber(parent: Element, name: string, fallback = 0) {
  const node = parent.querySelector(`:scope > ${name}`);
  if (!node) return fallback;
  const raw = node.getAttribute("value") ?? node.textContent ?? "";
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function parseXmlYmap(fileName: string, text: string) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("XML YMAP inválido.");
  const items = Array.from(doc.querySelectorAll("CMapData > entities > Item, entities > Item"));
  return items.map((item, index) => {
    const archetypeText = item.querySelector(":scope > archetypeName")?.textContent?.trim() || "0";
    const position = item.querySelector(":scope > position");
    const rotation = item.querySelector(":scope > rotation");
    return {
      id: `${fileName}:${index}:${archetypeText}`,
      sourceFile: fileName,
      index,
      archetypeHash: parseMaybeNumberOrHash(archetypeText),
      archetypeName: /^\d+$/.test(archetypeText) ? undefined : archetypeText,
      position: [attrNumber(position, "x"), attrNumber(position, "y"), attrNumber(position, "z")] as [number, number, number],
      rotation: [attrNumber(rotation, "x"), attrNumber(rotation, "y"), attrNumber(rotation, "z"), attrNumber(rotation, "w", 1)] as [number, number, number, number],
      scaleXY: valueNumber(item, "scaleXY", 1),
      scaleZ: valueNumber(item, "scaleZ", 1),
      parentIndex: valueNumber(item, "parentIndex", -1),
      lodDist: valueNumber(item, "lodDist", 0),
      childLodDist: valueNumber(item, "childLodDist", 0),
      lodLevel: valueNumber(item, "lodLevel", 0),
      priorityLevel: valueNumber(item, "priorityLevel", 0),
    } satisfies MapEntityPlacement;
  });
}

function parseXmlYtyp(fileName: string, text: string) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("XML YTYP inválido.");
  const items = Array.from(doc.querySelectorAll("CMapTypes > archetypes > Item, archetypes > Item"));
  return items.map((item) => {
    const name = item.querySelector(":scope > name")?.textContent?.trim() || "0";
    const assetName = item.querySelector(":scope > assetName")?.textContent?.trim() || name;
    const textureDictionary = item.querySelector(":scope > textureDictionary")?.textContent?.trim() || "0";
    return {
      sourceFile: fileName,
      nameHash: parseMaybeNumberOrHash(name),
      name: /^\d+$/.test(name) ? undefined : name,
      assetNameHash: parseMaybeNumberOrHash(assetName),
      assetName: /^\d+$/.test(assetName) ? undefined : assetName,
      textureDictionaryHash: parseMaybeNumberOrHash(textureDictionary),
    } satisfies MapArchetype;
  });
}

async function parseYmap(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const prefix = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 256))).trimStart();
  if (prefix.startsWith("<")) return parseXmlYmap(file.name, new TextDecoder().decode(bytes));
  return parseBinaryYmap(file.name, bytes);
}

async function parseYtyp(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const prefix = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 256))).trimStart();
  if (prefix.startsWith("<")) return parseXmlYtyp(file.name, new TextDecoder().decode(bytes));
  return parseBinaryYtyp(file.name, bytes);
}

async function expandMapFiles(files: File[]) {
  const output: File[] = [];
  for (const file of files) {
    const ext = mapFileKind(file.name);
    if (MAP_ALL_EXTS.has(ext)) {
      output.push(file);
      continue;
    }
    if (ext !== "zip") continue;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entries = Object.values(zip.files).filter((entry) => !entry.dir && MAP_ALL_EXTS.has(mapFileKind(entry.name)));
    for (const entry of entries.slice(0, 900)) {
      const bytes = await entry.async("uint8array");
      const copy = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(copy).set(bytes);
      output.push(new File([copy], entry.name.split("/").pop() || entry.name));
    }
  }
  return output;
}

function buildDrawableLookup(assets: ParsedAsset[]) {
  const lookup = new Map<number, { drawable: ParsedDrawable; assetFileName: string; assetHash: number }>();
  for (const asset of assets) {
    const fileBase = cleanBaseName(asset.fileName);
    const fileHash = jenkHash(fileBase);
    if (asset.drawables.length === 1) lookup.set(fileHash, { drawable: asset.drawables[0], assetFileName: asset.fileName, assetHash: fileHash });
    for (const drawable of asset.drawables) {
      const candidates = new Set([cleanBaseName(drawable.name), cleanBaseName(drawable.name.replace(/^0x/i, ""))]);
      for (const name of candidates) if (name) lookup.set(jenkHash(name), { drawable, assetFileName: asset.fileName, assetHash: jenkHash(name) });
    }
  }
  return lookup;
}

export async function parseMapUploads(files: File[]): Promise<ParsedMapBundle> {
  const expanded = await expandMapFiles(files);
  const geometryFiles = expanded.filter((file) => GEOMETRY_EXTS.has(mapFileKind(file.name)));
  const ymapFiles = expanded.filter((file) => mapFileKind(file.name) === "ymap");
  const ytypFiles = expanded.filter((file) => mapFileKind(file.name) === "ytyp");
  const manifests = expanded.filter((file) => mapFileKind(file.name) === "ymf").map((file) => file.name);
  const assets: ParsedAsset[] = [];
  const entities: MapEntityPlacement[] = [];
  const archetypes: MapArchetype[] = [];
  const errors: string[] = [];

  // Map packs can contain dozens of drawables. Parse a few in parallel so large
  // MLOs do not feel serial, while keeping browser memory under control.
  const geometryConcurrency = 4;
  for (let start = 0; start < geometryFiles.length; start += geometryConcurrency) {
    const batch = geometryFiles.slice(start, start + geometryConcurrency);
    const results = await Promise.all(batch.map(async (file) => {
      try { return { asset: await parseRageFile(file), error: "" }; }
      catch (error) { return { asset: null, error: `${file.name}: ${error instanceof Error ? error.message : "falha ao ler asset"}` }; }
    }));
    for (const result of results) {
      if (result.asset) assets.push(result.asset);
      if (result.error) errors.push(result.error);
    }
  }
  for (const file of ytypFiles) {
    try { archetypes.push(...await parseYtyp(file)); }
    catch (error) { errors.push(`${file.name}: ${error instanceof Error ? error.message : "falha ao ler YTYP"}`); }
  }
  for (const file of ymapFiles) {
    try { entities.push(...await parseYmap(file)); }
    catch (error) { errors.push(`${file.name}: ${error instanceof Error ? error.message : "falha ao ler YMAP"}`); }
  }

  const drawableLookup = buildDrawableLookup(assets);
  const archetypeLookup = new Map<number, MapArchetype>();
  for (const archetype of archetypes) archetypeLookup.set(archetype.nameHash >>> 0, archetype);
  const renderables: MapRenderableEntity[] = [];
  const unmatchedEntities: MapEntityPlacement[] = [];

  for (const entity of entities) {
    const archetype = archetypeLookup.get(entity.archetypeHash >>> 0);
    const assetHash = (archetype?.assetNameHash || entity.archetypeHash) >>> 0;
    const resolved = drawableLookup.get(assetHash) || drawableLookup.get(entity.archetypeHash >>> 0);
    if (!resolved) {
      unmatchedEntities.push(entity);
      continue;
    }
    renderables.push({ entity, drawable: resolved.drawable, assetFileName: resolved.assetFileName, assetHash: resolved.assetHash });
  }

  // If this is a single standalone YDR/MLO without a YMAP, show it at the origin.
  // For multiple drawables we intentionally do NOT stack them all at 0,0,0 because that produced the broken "exploded" preview.
  if (entities.length === 0 && assets.length === 1 && assets[0].drawables.length === 1) {
    const drawable = assets[0].drawables[0];
    const fake: MapEntityPlacement = {
      id: `${assets[0].fileName}:standalone`, sourceFile: assets[0].fileName, index: 0,
      archetypeHash: jenkHash(cleanBaseName(assets[0].fileName)), archetypeName: cleanBaseName(assets[0].fileName),
      position: [0, 0, 0], rotation: [0, 0, 0, 1], scaleXY: 1, scaleZ: 1,
      parentIndex: -1, lodDist: 0, childLodDist: 0, lodLevel: 0, priorityLevel: 0,
    };
    renderables.push({ entity: fake, drawable, assetFileName: assets[0].fileName, assetHash: fake.archetypeHash });
  }

  return { assets, entities, archetypes, renderables, manifests, errors, unmatchedEntities };
}
