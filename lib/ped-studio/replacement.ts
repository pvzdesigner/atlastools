import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedTexture } from "@/lib/rage/types";

const DXT1 = 0x31545844;
const DXT3 = 0x33545844;
const DXT5 = 0x35545844;

function parseDds(bytes: Uint8Array): { rgba: Uint8Array; width: number; height: number } {
  if (bytes.length < 128 || String.fromCharCode(...bytes.slice(0, 4)) !== "DDS ") throw new Error("DDS inválido.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = view.getUint32(12, true), width = view.getUint32(16, true), mipLevels = Math.max(1, view.getUint32(28, true) || 1);
  const flags = view.getUint32(80, true); const fourCc = view.getUint32(84, true); const bits = view.getUint32(88, true);
  let format = fourCc;
  if (!(flags & 0x4)) {
    const rMask = view.getUint32(92, true);
    if (bits !== 32) throw new Error("DDS sem FourCC só é aceito em RGBA/BGRA 32-bit.");
    format = rMask === 0x000000ff ? 32 : 21;
  }
  if (![DXT1, DXT3, DXT5, 21, 32].includes(format)) throw new Error("DDS usa um formato ainda não suportado pelo Replace Texture.");
  const texture: ParsedTexture = { name: "replacement", width, height, stride: width * 4, format, formatName: `DDS ${format.toString(16)}`, mipLevels, data: bytes.slice(128) };
  return { rgba: new Uint8Array(decodeTexture(texture)), width, height };
}

async function parseBrowserImage(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true }); if (!ctx) throw new Error("Canvas indisponível.");
  ctx.drawImage(bitmap, 0, 0); bitmap.close();
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { rgba: new Uint8Array(image.data), width: canvas.width, height: canvas.height };
}

export async function decodeTextureReplacement(file: File) {
  if (file.size > 64 * 1024 * 1024) throw new Error("Textura de substituição maior que 64 MB.");
  if (file.name.toLowerCase().endsWith(".dds")) return parseDds(new Uint8Array(await file.arrayBuffer()));
  if (!/^image\//.test(file.type) && !/\.(png|jpe?g|webp|bmp)$/i.test(file.name)) throw new Error("Use PNG, JPG, WEBP, BMP ou DDS.");
  return parseBrowserImage(file);
}
