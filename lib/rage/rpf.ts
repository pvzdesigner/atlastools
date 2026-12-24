import { inflateSync } from "fflate";

const RPF7_MAGIC = 0x52504637;
const RPF_OPEN = 0x4e45504f;
const RPF_NONE = 0;
const BLOCK_SIZE = 512;
const MAX_ENTRY_COUNT = 250_000;
const MAX_DEPTH = 12;
const MAX_EXTRACTED_FILE_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_EXTRACTED_BYTES = 1024 * 1024 * 1024;

export type RpfEncryptionKind = "open" | "none" | "aes" | "ng" | "unknown";

export type RpfExtractedFile = {
  path: string;
  name: string;
  extension: string;
  size: number;
  archivePath: string;
  bytes: Uint8Array;
  kind: "resource" | "binary";
};

type RpfDirectoryEntry = {
  type: "directory";
  index: number;
  name: string;
  path: string;
  entriesIndex: number;
  entriesCount: number;
};

type RpfBinaryEntry = {
  type: "binary";
  index: number;
  name: string;
  path: string;
  fileSize: number;
  fileOffset: number;
  fileUncompressedSize: number;
  encrypted: boolean;
};

type RpfResourceEntry = {
  type: "resource";
  index: number;
  name: string;
  path: string;
  fileSize: number;
  fileOffset: number;
  systemFlags: number;
  graphicsFlags: number;
};

type RpfEntry = RpfDirectoryEntry | RpfBinaryEntry | RpfResourceEntry;

export type RpfScanResult = {
  archiveName: string;
  encryption: RpfEncryptionKind;
  entryCount: number;
  archivesScanned: number;
  files: RpfExtractedFile[];
  warnings: string[];
};

function readCString(bytes: Uint8Array, offset: number) {
  if (!Number.isInteger(offset) || offset < 0 || offset >= bytes.length) return "";
  let end = offset;
  const cap = Math.min(bytes.length, offset + 512);
  while (end < cap && bytes[end] !== 0) end += 1;
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(offset, end)).replace(/[\u0000-\u001f]/g, "").slice(0, 256);
}

function u24(bytes: Uint8Array, offset: number) {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
}

function encryptionKind(value: number): RpfEncryptionKind {
  if (value === RPF_OPEN) return "open";
  if (value === RPF_NONE) return "none";
  if (value === 0x0ffffff9) return "aes";
  if (value === 0x0fefffff || value === 0x0fffffff) return "ng";
  return "unknown";
}

function extensionOf(name: string) {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

function safePath(path: string) {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean).map((part) => {
    const clean = part.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+$/, "_");
    return clean.slice(0, 180) || "_";
  });
  return parts.join("/");
}

function fileSlice(bytes: Uint8Array, offset: number, size: number, label: string) {
  if (!Number.isInteger(offset) || !Number.isInteger(size) || offset < 0 || size < 0 || offset + size > bytes.length) {
    throw new Error(`${label}: o arquivo aponta para uma região inválida do RPF.`);
  }
  return bytes.subarray(offset, offset + size);
}

function decompressBinary(bytes: Uint8Array, expectedSize: number, label: string) {
  if (expectedSize > MAX_EXTRACTED_FILE_BYTES) throw new Error(`${label}: arquivo interno passa de 512 MB.`);
  try {
    const output = inflateSync(bytes);
    if (output.length > MAX_EXTRACTED_FILE_BYTES) throw new Error(`${label}: arquivo interno passa de 512 MB.`);
    if (expectedSize > 0 && output.length !== expectedSize) {
      // OpenIV/CodeWalker tolerate some tiny metadata with divergent size fields,
      // so a mismatch is not fatal as long as decompression succeeded.
    }
    return output;
  } catch {
    throw new Error(`${label}: não foi possível descompactar o arquivo interno.`);
  }
}

function parseEntries(bytes: Uint8Array, archivePath: string) {
  if (bytes.length < 16) throw new Error(`${archivePath}: RPF pequeno demais.`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== RPF7_MAGIC) throw new Error(`${archivePath}: não é um RPF7 válido.`);
  const entryCount = view.getUint32(4, true);
  const namesLength = view.getUint32(8, true);
  const encryption = view.getUint32(12, true);
  const encKind = encryptionKind(encryption);
  if (entryCount < 1 || entryCount > MAX_ENTRY_COUNT) throw new Error(`${archivePath}: quantidade de entradas inválida (${entryCount}).`);
  const entriesBytesLength = entryCount * 16;
  const namesOffset = 16 + entriesBytesLength;
  if (namesOffset + namesLength > bytes.length) throw new Error(`${archivePath}: tabela de arquivos incompleta.`);
  if (encKind === "aes" || encKind === "ng" || encKind === "unknown") {
    throw new Error(`${archivePath}: o índice do RPF está protegido (${encKind.toUpperCase()}). O conversor web suporta DLCs OPEN/NONE; arquivos oficiais criptografados exigem chaves do GTA e não são processados no navegador.`);
  }

  const names = bytes.subarray(namesOffset, namesOffset + namesLength);
  const entries: RpfEntry[] = [];
  for (let index = 0; index < entryCount; index += 1) {
    const off = 16 + index * 16;
    const first = view.getUint32(off, true);
    const second = view.getUint32(off + 4, true);
    if (second === 0x7fffff00) {
      entries.push({
        type: "directory",
        index,
        name: readCString(names, first),
        path: "",
        entriesIndex: view.getUint32(off + 8, true),
        entriesCount: view.getUint32(off + 12, true),
      });
      continue;
    }
    if ((second & 0x80000000) === 0) {
      const nameOffset = view.getUint16(off, true);
      const fileSize = u24(bytes, off + 2);
      const fileOffset = u24(bytes, off + 5);
      const fileUncompressedSize = view.getUint32(off + 8, true);
      const encryptedType = view.getUint32(off + 12, true);
      entries.push({
        type: "binary",
        index,
        name: readCString(names, nameOffset),
        path: "",
        fileSize,
        fileOffset,
        fileUncompressedSize,
        encrypted: encryptedType !== 0,
      });
      continue;
    }
    const nameOffset = view.getUint16(off, true);
    entries.push({
      type: "resource",
      index,
      name: readCString(names, nameOffset),
      path: "",
      fileSize: u24(bytes, off + 2),
      fileOffset: u24(bytes, off + 5) & 0x7fffff,
      systemFlags: view.getUint32(off + 8, true),
      graphicsFlags: view.getUint32(off + 12, true),
    });
  }

  if (entries[0]?.type !== "directory") throw new Error(`${archivePath}: diretório raiz do RPF não encontrado.`);
  const visiting = new Set<number>();
  const assignPaths = (directoryIndex: number, parentPath: string) => {
    if (visiting.has(directoryIndex)) return;
    visiting.add(directoryIndex);
    const directory = entries[directoryIndex];
    if (!directory || directory.type !== "directory") return;
    directory.path = safePath(parentPath);
    const start = directory.entriesIndex;
    const end = start + directory.entriesCount;
    if (start < 0 || end > entries.length) throw new Error(`${archivePath}: diretório com índice inválido.`);
    for (let i = start; i < end; i += 1) {
      const child = entries[i];
      const childPath = safePath(parentPath ? `${parentPath}/${child.name}` : child.name);
      child.path = childPath;
      if (child.type === "directory") assignPaths(i, childPath);
    }
  };
  assignPaths(0, "");
  return { entries, entryCount, encryption: encKind };
}

function maybeStandaloneResource(bytes: Uint8Array, entry: RpfResourceEntry) {
  const offset = entry.fileOffset * BLOCK_SIZE;
  let size = entry.fileSize;
  if (size === 0xffffff && offset + 16 <= bytes.length) {
    // Same large-resource size packing used by RPF7. Rare in mod DLCs, but it
    // avoids truncating resources above the 24-bit TOC limit.
    const header = bytes.subarray(offset, offset + 16);
    size = (header[7] | (header[14] << 8) | (header[5] << 16) | (header[2] << 24)) >>> 0;
  }
  if (size > MAX_EXTRACTED_FILE_BYTES) throw new Error(`${entry.path || entry.name}: resource passa de 512 MB.`);
  const raw = fileSlice(bytes, offset, size, entry.path || entry.name);
  const signature = new TextDecoder("ascii").decode(raw.subarray(0, 4));
  if (signature === "RSC7" || signature === "RSC8") return raw;

  // Some builders store the compressed resource payload without a standalone
  // header. Recreate the normal RSC7 wrapper from the TOC flags so the output
  // can be opened by CodeWalker/OpenIV/RageCore parsers.
  const version = (((entry.systemFlags >>> 28) & 0xf) << 4) | ((entry.graphicsFlags >>> 28) & 0xf);
  const header = new Uint8Array(16 + raw.length);
  header.set([0x52, 0x53, 0x43, 0x37], 0); // RSC7
  const view = new DataView(header.buffer);
  view.setUint32(4, version, true);
  view.setUint32(8, entry.systemFlags, true);
  view.setUint32(12, entry.graphicsFlags, true);
  header.set(raw, 16);
  return header;
}

function extractBinary(bytes: Uint8Array, entry: RpfBinaryEntry) {
  if (entry.encrypted) throw new Error(`${entry.path || entry.name}: arquivo interno criptografado não é suportado.`);
  const storedSize = entry.fileSize > 0 ? entry.fileSize : entry.fileUncompressedSize;
  const raw = fileSlice(bytes, entry.fileOffset * BLOCK_SIZE, storedSize, entry.path || entry.name);
  return entry.fileSize > 0 ? decompressBinary(raw, entry.fileUncompressedSize, entry.path || entry.name) : raw;
}

function recurseArchive(
  bytes: Uint8Array,
  archivePath: string,
  output: RpfExtractedFile[],
  warnings: string[],
  counter: { archives: number; entries: number; outputBytes: number },
  depth: number,
) {
  if (depth > MAX_DEPTH) throw new Error("O DLC possui RPFs aninhados demais para processamento seguro.");
  const parsed = parseEntries(bytes, archivePath);
  counter.archives += 1;
  counter.entries += parsed.entryCount;
  if (counter.entries > MAX_ENTRY_COUNT) throw new Error("O DLC possui entradas demais para processamento seguro.");

  const registerOutput = (size: number, label: string) => {
    counter.outputBytes += size;
    if (counter.outputBytes > MAX_TOTAL_EXTRACTED_BYTES) throw new Error(`${label}: a extração total passa de 1 GB.`);
  };

  for (const entry of parsed.entries) {
    if (entry.type === "directory" || entry.index === 0) continue;
    if (entry.type === "resource") {
      try {
        const resource = maybeStandaloneResource(bytes, entry);
        registerOutput(resource.length, entry.path || entry.name);
        output.push({
          path: safePath(`${archivePath}/${entry.path || entry.name}`),
          name: entry.name,
          extension: extensionOf(entry.name),
          size: resource.length,
          archivePath,
          bytes: resource,
          kind: "resource",
        });
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : `${entry.name}: falha na extração.`);
      }
      continue;
    }

    const ext = extensionOf(entry.name);
    try {
      const binary = extractBinary(bytes, entry);
      if (ext === ".rpf") {
        const nestedName = safePath(`${archivePath}/${entry.path || entry.name}`);
        recurseArchive(binary, nestedName, output, warnings, counter, depth + 1);
      } else {
        registerOutput(binary.length, entry.path || entry.name);
        output.push({
          path: safePath(`${archivePath}/${entry.path || entry.name}`),
          name: entry.name,
          extension: ext,
          size: binary.length,
          archivePath,
          bytes: binary,
          kind: "binary",
        });
      }
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : `${entry.name}: falha na extração.`);
    }
  }
  return parsed.encryption;
}

export function scanRpf7(bytes: Uint8Array, archiveName = "dlc.rpf"): RpfScanResult {
  const files: RpfExtractedFile[] = [];
  const warnings: string[] = [];
  const counter = { archives: 0, entries: 0, outputBytes: 0 };
  const encryption = recurseArchive(bytes, safePath(archiveName), files, warnings, counter, 0);
  return {
    archiveName,
    encryption,
    entryCount: counter.entries,
    archivesScanned: counter.archives,
    files,
    warnings,
  };
}

export const RPF_STREAM_EXTENSIONS = new Set([
  ".yft", ".ytd", ".ydr", ".ydd", ".ybn", ".ymap", ".ytyp", ".ymf", ".ycd", ".ynd", ".ynv", ".ypt", ".yld",
]);

export function rpfFileCategory(file: RpfExtractedFile) {
  if (RPF_STREAM_EXTENSIONS.has(file.extension)) return "stream" as const;
  if (file.extension === ".meta" || file.extension === ".xml") return "data" as const;
  return "other" as const;
}
