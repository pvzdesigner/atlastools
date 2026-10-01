import { deflateSync, inflateSync } from "fflate";
import type { ParsedMesh } from "./types";
import { VEHICLE_LIGHTSEMISSIVE_PARAMETER_BYTES, VEHICLE_LIGHTSEMISSIVE_PARAMETER_COUNT, VEHICLE_LIGHTSEMISSIVE_PARAMETER_HASHES, VEHICLE_LIGHTSEMISSIVE_SHADER_BYTES, VEHICLE_LIGHTSEMISSIVE_SHADER_FILE_HASH } from "./neon-template";

const RSC_CPU_DATA = 5;
const RSC_GPU_DATA = 6;
const DXT1 = 0x31545844;
const DXT2 = 0x32545844;
const DXT3 = 0x33545844;
const DXT4 = 0x34545844;
const DXT5 = 0x35545844;

export type RgbaReplacement = {
  name: string;
  rgba: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  targetWidth?: number;
  targetHeight?: number;
  /** Optional DDS/GTA texture format override. Used by True Livery Repack only. */
  targetFormat?: number;
  /** Optional explicit mip count. Omit to preserve or generate the normal chain. */
  targetMipLevels?: number;
};

function sizeFromFlag(flag: number, baseSize = 0x2000) {
  const unit = baseSize << (flag & 0xf);
  let size =
    (((flag >>> 17) & 0x7f) + (((flag >>> 11) & 0x3f) << 1) + (((flag >>> 7) & 0xf) << 2) +
      (((flag >>> 5) & 0x3) << 3) + (((flag >>> 4) & 0x1) << 4)) *
    unit;
  for (let i = 0; i < 4; i += 1) if (((flag >>> (24 + i)) & 1) === 1) size += unit >>> (1 + i);
  return size;
}

/** Build the smallest simple RSC7 page flag that can hold `requiredBytes`.
 * We preserve the resource-class high nibble from the original GPU flag and
 * encode the payload as N full pages. This is intentionally used only by the
 * bundled one-texture template, where growing the GPU tail cannot invalidate
 * CPU pointers or sibling texture allocations. */
function sizeFlagForMinimumBytes(requiredBytes: number, templateFlag: number, baseSize = 0x2000) {
  const required = Math.max(1, Math.ceil(requiredBytes));
  let best: { flag: number; size: number } | null = null;
  const preserved = templateFlag & 0xf0000000;
  for (let shift = 0; shift <= 15; shift += 1) {
    const unit = baseSize * (2 ** shift);
    const pages = Math.ceil(required / unit);
    if (pages < 1 || pages > 0x7f) continue;
    const flag = (preserved | ((pages & 0x7f) << 17) | shift) >>> 0;
    const size = sizeFromFlag(flag, baseSize);
    if (size < required) continue;
    if (!best || size < best.size) best = { flag, size };
  }
  if (!best) throw new Error(`YTD template não consegue reservar ${requiredBytes} bytes de GPU.`);
  return best;
}

function openRsc7(fileBytes: Uint8Array) {
  if (fileBytes.byteLength < 16) throw new Error("RSC7 inválido: arquivo pequeno demais.");
  const signature = new TextDecoder("ascii").decode(fileBytes.subarray(0, 4));
  if (signature !== "RSC7") throw new Error("Somente recursos Legacy RSC7 podem ser reconstruídos no navegador.");
  const header = new DataView(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength);
  const cpuSize = sizeFromFlag(header.getUint32(8, true));
  const gpuSize = sizeFromFlag(header.getUint32(12, true));
  const data = inflateSync(fileBytes.subarray(16));
  if (data.byteLength < cpuSize) throw new Error("RSC7 incompleto após descompactação.");
  return { data, cpuSize, gpuSize, header: fileBytes.slice(0, 16) };
}

function repackRsc7(header: Uint8Array, data: Uint8Array) {
  const packed = deflateSync(data, { level: 6 });
  const output = new Uint8Array(16 + packed.byteLength);
  output.set(header, 0);
  output.set(packed, 16);
  return output;
}

function ptr(view: DataView, cpuSize: number, offset: number) {
  if (offset < 0 || offset + 4 > view.byteLength) return null;
  const value = view.getUint32(offset, true);
  if (!value) return null;
  const type = value >>> 28;
  const relative = value & 0x0fffffff;
  const translated = type === RSC_CPU_DATA ? relative : type === RSC_GPU_DATA ? cpuSize + relative : -1;
  return translated >= 0 && translated < view.byteLength ? translated : null;
}

function safeKey(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
}

function joaat(value: string) {
  let hash = 0 >>> 0;
  for (const char of value.toLowerCase()) {
    hash = (hash + char.charCodeAt(0)) >>> 0;
    hash = (hash + ((hash << 10) >>> 0)) >>> 0;
    hash ^= hash >>> 6;
  }
  hash = (hash + ((hash << 3) >>> 0)) >>> 0;
  hash ^= hash >>> 11;
  hash = (hash + ((hash << 15) >>> 0)) >>> 0;
  return hash >>> 0;
}

function readText(data: Uint8Array, offset: number | null, max = 180) {
  if (offset == null) return "";
  let end = offset;
  while (end < data.length && end - offset < max && data[end] !== 0) end += 1;
  return new TextDecoder("utf-8").decode(data.subarray(offset, end));
}

function textureDataSize(width: number, height: number, format: number, levels: number) {
  let total = 0;
  let w = width;
  let h = height;
  for (let level = 0; level < levels; level += 1) {
    if (format === DXT1) total += Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * 8;
    else if ([DXT2, DXT3, DXT4, DXT5].includes(format)) total += Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4)) * 16;
    else if (format === 20) total += w * h * 3;
    else if ([23, 24, 25, 26, 34, 50, 51].includes(format)) total += w * h * (format === 50 ? 1 : 2);
    else total += w * h * 4;
    w = Math.max(1, w >>> 1);
    h = Math.max(1, h >>> 1);
  }
  return total;
}

function strideFor(width: number, format: number) {
  if (format === DXT1) return Math.max(1, Math.ceil(width / 4)) * 8;
  if ([DXT2, DXT3, DXT4, DXT5].includes(format)) return Math.max(1, Math.ceil(width / 4)) * 16;
  if (format === 20) return width * 3;
  if (format === 50) return width;
  if ([23, 24, 25, 26, 34, 51].includes(format)) return width * 2;
  return width * 4;
}

function locateYtdTextures(data: Uint8Array, cpuSize: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const collectionData = ptr(view, cpuSize, 48);
  const count = view.getUint16(56, true);
  if (collectionData == null || !count) return [] as Array<{ name: string; descriptor: number; pixelData: number; width: number; height: number; stride: number; format: number; mipLevels: number; allocation: number }>;
  const result = [] as Array<{ name: string; descriptor: number; pixelData: number; width: number; height: number; stride: number; format: number; mipLevels: number; allocation: number }>;
  for (let i = 0; i < Math.min(count, 16384); i += 1) {
    const descriptor = ptr(view, cpuSize, collectionData + i * 8);
    if (descriptor == null || descriptor + 116 > data.length) continue;
    const name = readText(data, ptr(view, cpuSize, descriptor + 40));
    const width = view.getUint16(descriptor + 80, true);
    const height = view.getUint16(descriptor + 82, true);
    const stride = view.getUint16(descriptor + 86, true);
    const format = view.getUint32(descriptor + 88, true);
    const mipLevels = Math.max(1, view.getUint8(descriptor + 93));
    const pixelData = ptr(view, cpuSize, descriptor + 112);
    if (pixelData == null || !width || !height) continue;
    const expected = textureDataSize(width, height, format, mipLevels);
    const legacy = Array.from({ length: mipLevels }, (_, level) => Math.max(1, (stride * height) >>> (level * 2))).reduce((a, b) => a + b, 0);
    result.push({ name, descriptor, pixelData, width, height, stride, format, mipLevels, allocation: Math.min(data.length - pixelData, Math.max(expected, legacy)) });
  }
  return result;
}

function resampleRgba(input: Uint8ClampedArray | Uint8Array, inW: number, inH: number, outW: number, outH: number) {
  const output = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    const sy0 = Math.floor((y * inH) / outH);
    const sy1 = Math.max(sy0 + 1, Math.ceil(((y + 1) * inH) / outH));
    for (let x = 0; x < outW; x += 1) {
      const sx0 = Math.floor((x * inW) / outW);
      const sx1 = Math.max(sx0 + 1, Math.ceil(((x + 1) * inW) / outW));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = sy0; sy < Math.min(inH, sy1); sy += 1) for (let sx = sx0; sx < Math.min(inW, sx1); sx += 1) {
        const i = (sy * inW + sx) * 4;
        r += input[i]; g += input[i + 1]; b += input[i + 2]; a += input[i + 3]; n += 1;
      }
      const o = (y * outW + x) * 4;
      output[o] = Math.round(r / Math.max(1, n)); output[o + 1] = Math.round(g / Math.max(1, n)); output[o + 2] = Math.round(b / Math.max(1, n)); output[o + 3] = Math.round(a / Math.max(1, n));
    }
  }
  return output;
}

function rgb565(r: number, g: number, b: number) {
  return ((Math.round(r * 31 / 255) & 31) << 11) | ((Math.round(g * 63 / 255) & 63) << 5) | (Math.round(b * 31 / 255) & 31);
}
function from565(v: number) { return [Math.round(((v >>> 11) & 31) * 255 / 31), Math.round(((v >>> 5) & 63) * 255 / 63), Math.round((v & 31) * 255 / 31)] as const; }
function colorDistance(a: readonly number[], b: readonly number[]) { const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2]; return dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11; }

function blockPixels(rgba: Uint8Array, width: number, height: number, bx: number, by: number) {
  const p: number[][] = [];
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) {
    const sx = Math.min(width - 1, bx * 4 + x), sy = Math.min(height - 1, by * 4 + y), i = (sy * width + sx) * 4;
    p.push([rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]);
  }
  return p;
}

function encodeColorBlock(pixels: number[][], allowTransparency: boolean) {
  const opaque = pixels.filter((p) => p[3] >= 128);
  const basis = opaque.length ? opaque : pixels;
  let min = basis[0] || [0, 0, 0, 255], max = min;
  let minLum = Infinity, maxLum = -Infinity;
  for (const p of basis) { const lum = p[0] * .299 + p[1] * .587 + p[2] * .114; if (lum < minLum) { minLum = lum; min = p; } if (lum > maxLum) { maxLum = lum; max = p; } }
  let c0 = rgb565(max[0], max[1], max[2]), c1 = rgb565(min[0], min[1], min[2]);
  const hasAlpha = allowTransparency && pixels.some((p) => p[3] < 128);
  if (hasAlpha) { if (c0 > c1) [c0, c1] = [c1, c0]; }
  else if (c0 <= c1) { if (c0 === c1) c0 = Math.min(0xffff, c1 + 1); else [c0, c1] = [c1, c0]; }
  const a = from565(c0), b = from565(c1);
  const palette: number[][] = [[...a], [...b]];
  if (c0 > c1 || !hasAlpha) { palette.push([(2*a[0]+b[0])/3,(2*a[1]+b[1])/3,(2*a[2]+b[2])/3],[(a[0]+2*b[0])/3,(a[1]+2*b[1])/3,(a[2]+2*b[2])/3]); }
  else palette.push([(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2],[0,0,0]);
  let bits = 0;
  pixels.forEach((p, i) => {
    let idx = hasAlpha && p[3] < 128 ? 3 : 0, best = Infinity;
    if (!(hasAlpha && p[3] < 128)) for (let k = 0; k < (hasAlpha ? 3 : 4); k += 1) { const d = colorDistance(p, palette[k]); if (d < best) { best = d; idx = k; } }
    bits |= idx << (i * 2);
  });
  const out = new Uint8Array(8); const v = new DataView(out.buffer); v.setUint16(0, c0, true); v.setUint16(2, c1, true); v.setUint32(4, bits >>> 0, true); return out;
}

function encodeDxtLevel(rgba: Uint8Array, width: number, height: number, format: number) {
  const blockSize = format === DXT1 ? 8 : 16;
  const blocksX = Math.max(1, Math.ceil(width / 4)), blocksY = Math.max(1, Math.ceil(height / 4));
  const out = new Uint8Array(blocksX * blocksY * blockSize); let offset = 0;
  for (let by = 0; by < blocksY; by += 1) for (let bx = 0; bx < blocksX; bx += 1) {
    const pixels = blockPixels(rgba, width, height, bx, by);
    if (format === DXT1) { out.set(encodeColorBlock(pixels, true), offset); offset += 8; continue; }
    if (format === DXT2 || format === DXT3) {
      for (let i = 0; i < 8; i += 1) { const a0 = Math.round(pixels[i*2][3] / 17) & 15, a1 = Math.round(pixels[i*2+1][3] / 17) & 15; out[offset + i] = a0 | (a1 << 4); }
      out.set(encodeColorBlock(pixels, false), offset + 8); offset += 16; continue;
    }
    const alphas = pixels.map((p) => p[3]); let a0 = Math.max(...alphas), a1 = Math.min(...alphas); if (a0 === a1) { a0 = Math.min(255, a0 + 1); a1 = Math.max(0, a1 - 1); }
    out[offset] = a0; out[offset + 1] = a1;
    const table = [a0, a1]; if (a0 > a1) for (let i = 1; i <= 6; i += 1) table.push(Math.round(((7-i)*a0+i*a1)/7)); else { for (let i=1;i<=4;i+=1)table.push(Math.round(((5-i)*a0+i*a1)/5));table.push(0,255); }
    let alphaBits = 0n; pixels.forEach((p, i) => { let best = 0, d = Infinity; table.forEach((v,k)=>{const nd=Math.abs(p[3]-v);if(nd<d){d=nd;best=k;}}); alphaBits |= BigInt(best) << BigInt(i*3); });
    for (let i = 0; i < 6; i += 1) out[offset + 2 + i] = Number((alphaBits >> BigInt(i*8)) & 255n);
    out.set(encodeColorBlock(pixels, false), offset + 8); offset += 16;
  }
  return out;
}

function encodeRawLevel(rgba: Uint8Array, width: number, height: number, format: number) {
  if ([DXT1, DXT2, DXT3, DXT4, DXT5].includes(format)) return encodeDxtLevel(rgba, width, height, format);
  const bpp = format === 20 ? 3 : format === 50 ? 1 : [23,24,25,26,34,51].includes(format) ? 2 : 4;
  const out = new Uint8Array(width * height * bpp); let o = 0;
  for (let i = 0; i < width * height; i += 1) {
    const r=rgba[i*4],g=rgba[i*4+1],b=rgba[i*4+2],a=rgba[i*4+3];
    if (format === 20) { out[o++]=b;out[o++]=g;out[o++]=r; }
    else if (format === 21 || format === 22) { out[o++]=b;out[o++]=g;out[o++]=r;out[o++]=format===21?a:255; }
    else if (format === 32 || format === 33) { out[o++]=r;out[o++]=g;out[o++]=b;out[o++]=format===32?a:255; }
    else if (format === 23) { const v=rgb565(r,g,b);out[o++]=v&255;out[o++]=v>>>8; }
    else if (format === 25) { const v=((a>=128?1:0)<<15)|((Math.round(r*31/255)&31)<<10)|((Math.round(g*31/255)&31)<<5)|(Math.round(b*31/255)&31);out[o++]=v&255;out[o++]=v>>>8; }
    else if (format === 26) { const v=((Math.round(a/17)&15)<<12)|((Math.round(r/17)&15)<<8)|((Math.round(g/17)&15)<<4)|(Math.round(b/17)&15);out[o++]=v&255;out[o++]=v>>>8; }
    else if (format === 50) out[o++]=Math.round((r+g+b)/3);
    else if (format === 51) { out[o++]=Math.round((r+g+b)/3);out[o++]=a; }
    else { out[o++]=b;out[o++]=g;out[o++]=r;out[o++]=a; }
  }
  return out;
}

function encodeTexture(rgbaInput: Uint8ClampedArray | Uint8Array, inputWidth: number, inputHeight: number, width: number, height: number, format: number, mipLevels: number) {
  const chunks: Uint8Array[] = []; let current = resampleRgba(rgbaInput, inputWidth, inputHeight, width, height); let w = width, h = height;
  for (let level = 0; level < mipLevels; level += 1) {
    chunks.push(encodeRawLevel(current, w, h, format));
    if (w === 1 && h === 1) break;
    const nw = Math.max(1, w >>> 1), nh = Math.max(1, h >>> 1); current = resampleRgba(current, w, h, nw, nh); w = nw; h = nh;
  }
  const total = chunks.reduce((s,c)=>s+c.length,0), out = new Uint8Array(total); let off=0; for(const c of chunks){out.set(c,off);off+=c.length;} return { bytes: out, levels: chunks.length };
}

function gpuPointer(relativeOffset: number) {
  return ((RSC_GPU_DATA << 28) | (relativeOffset & 0x0fffffff)) >>> 0;
}

function alignUp(value: number, alignment: number) {
  return Math.ceil(value / alignment) * alignment;
}

/**
 * Rebuilds one or more textures in an existing YTD. When a replacement no
 * longer fits in the original GPU allocation (for example replacing a 4x4
 * paint placeholder with a real 1K livery), the texture is relocated to a new
 * GPU page and only its descriptor pointer is updated. CPU offsets and every
 * untouched texture stay byte-for-byte in their original location.
 */
export function rebuildYtd(originalFile: Uint8Array, replacements: RgbaReplacement[]) {
  const opened = openRsc7(originalFile);
  let data = opened.data;
  const cpuSize = opened.cpuSize;
  const header = opened.header.slice();
  let view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const textures = locateYtdTextures(data, cpuSize);
  if (!textures.length) throw new Error("Nenhuma textura reconstruível foi encontrada no YTD.");
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  let declaredGpuSize = sizeFromFlag(headerView.getUint32(12, true));
  let appendRelative = alignUp(declaredGpuSize, 0x100);
  let changed = 0;

  const ensureGpuCapacity = (requiredGpuBytes: number) => {
    if (requiredGpuBytes <= declaredGpuSize && data.byteLength >= cpuSize + declaredGpuSize) return;
    const currentFlag = headerView.getUint32(12, true);
    const grown = sizeFlagForMinimumBytes(requiredGpuBytes, currentFlag);
    if (grown.size <= declaredGpuSize && data.byteLength >= cpuSize + grown.size) return;
    const expanded = new Uint8Array(cpuSize + grown.size);
    expanded.set(data.subarray(0, Math.min(data.length, expanded.length)));
    data = expanded;
    view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    declaredGpuSize = grown.size;
    headerView.setUint32(12, grown.flag, true);
  };

  for (const replacement of replacements) {
    const target = textures.find((item) => safeKey(item.name) === safeKey(replacement.name));
    if (!target) continue;

    const requestedWidth = Math.floor(replacement.targetWidth || target.width);
    const requestedHeight = Math.floor(replacement.targetHeight || target.height);
    const targetWidth = Math.max(1, Math.min(8192, requestedWidth));
    const targetHeight = Math.max(1, Math.min(8192, requestedHeight));
    const dimensionChanged = targetWidth !== target.width || targetHeight !== target.height;
    const targetFormat = replacement.targetFormat ?? target.format;
    const desiredMipLevels = replacement.targetMipLevels != null
      ? Math.max(1, Math.min(14, Math.floor(replacement.targetMipLevels)))
      : dimensionChanged
        ? Math.max(1, Math.min(14, Math.floor(Math.log2(Math.max(targetWidth, targetHeight))) + 1))
        : target.mipLevels;
    const encoded = encodeTexture(replacement.rgba, replacement.width, replacement.height, targetWidth, targetHeight, targetFormat, desiredMipLevels);

    let pixelData = target.pixelData;
    if (encoded.bytes.byteLength <= target.allocation) {
      data.fill(0, target.pixelData, target.pixelData + target.allocation);
    } else {
      // Never overwrite the following texture just to make a larger image fit.
      // Append to a fresh GPU page and repoint this descriptor instead.
      const relative = alignUp(appendRelative, 0x100);
      const requiredGpuBytes = relative + encoded.bytes.byteLength;
      ensureGpuCapacity(requiredGpuBytes);
      pixelData = cpuSize + relative;
      appendRelative = alignUp(requiredGpuBytes, 0x100);
      view.setUint32(target.descriptor + 112, gpuPointer(relative), true);
    }

    if (pixelData + encoded.bytes.byteLength > data.byteLength) {
      throw new Error(`A textura ${target.name} ultrapassou a área GPU reconstruída.`);
    }
    data.set(encoded.bytes, pixelData);
    view.setUint16(target.descriptor + 80, targetWidth, true);
    view.setUint16(target.descriptor + 82, targetHeight, true);
    view.setUint16(target.descriptor + 86, Math.min(0xffff, strideFor(targetWidth, targetFormat)), true);
    view.setUint32(target.descriptor + 88, targetFormat >>> 0, true);
    view.setUint8(target.descriptor + 93, encoded.levels);
    changed += 1;
  }
  if (!changed) throw new Error("Nenhuma textura selecionada corresponde ao YTD original.");
  return repackRsc7(header, data);
}


export type YtdNewTexture = {
  /** Name written into the new YTD texture dictionary entry. */
  name: string;
  /** RGBA source pixels. */
  rgba: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  /** Existing YTD texture used as the format/descriptor template. */
  cloneFrom: string;
  targetWidth?: number;
  targetHeight?: number;
  targetFormat?: number;
  targetMipLevels?: number;
};

/**
 * Adds a real texture entry to an existing legacy RSC7 YTD instead of merely
 * replacing an existing texture. The dictionary collection and sorted hash
 * table are rebuilt in a larger CPU page, while the original GPU payload and
 * all existing texture descriptors remain intact. This is what makes the
 * Texture Studio Neon layer an actual YTD texture that a shader can reference.
 */
export function addYtdTexture(originalFile: Uint8Array, spec: YtdNewTexture) {
  const opened = openRsc7(originalFile);
  const oldData = opened.data;
  const oldCpuSize = opened.cpuSize;
  const oldGpuSize = opened.gpuSize;
  const oldView = new DataView(oldData.buffer, oldData.byteOffset, oldData.byteLength);
  const textures = locateYtdTextures(oldData, oldCpuSize);
  if (!textures.length) throw new Error("Nenhuma textura reconstruível foi encontrada no YTD.");
  const cleanName = spec.name.trim();
  if (!cleanName) throw new Error("O nome da nova textura Neon está vazio.");
  if (textures.some((item) => safeKey(item.name) === safeKey(cleanName))) {
    throw new Error(`A textura ${cleanName} já existe no YTD.`);
  }
  const source = textures.find((item) => safeKey(item.name) === safeKey(spec.cloneFrom));
  if (!source) throw new Error(`A textura emissiva base ${spec.cloneFrom} não foi encontrada no YTD.`);

  const targetWidth = Math.max(1, Math.min(8192, Math.floor(spec.targetWidth || spec.width || source.width)));
  const targetHeight = Math.max(1, Math.min(8192, Math.floor(spec.targetHeight || spec.height || source.height)));
  const targetFormat = spec.targetFormat ?? source.format;
  const targetMipLevels = spec.targetMipLevels != null
    ? Math.max(1, Math.min(14, Math.floor(spec.targetMipLevels)))
    : Math.max(1, Math.min(14, Math.floor(Math.log2(Math.max(targetWidth, targetHeight))) + 1));
  const encoded = encodeTexture(spec.rgba, spec.width, spec.height, targetWidth, targetHeight, targetFormat, targetMipLevels);

  const collectionData = ptr(oldView, oldCpuSize, 48);
  const hashData = ptr(oldView, oldCpuSize, 32);
  const textureCount = oldView.getUint16(56, true);
  const hashCount = oldView.getUint16(40, true);
  if (collectionData == null || hashData == null || textureCount !== textures.length || hashCount !== textures.length) {
    throw new Error("YTD sem coleção/hash table reconstruível para adicionar a camada Neon.");
  }

  const descriptorSize = 120;
  const nameBytes = new TextEncoder().encode(cleanName);
  const hash = joaat(cleanName);
  const newHashes = Array.from({ length: hashCount }, (_, i) => oldView.getUint32(hashData + i * 4, true));
  const hashInsert = newHashes.findIndex((value) => value > hash);
  const hashIndex = hashInsert < 0 ? newHashes.length : hashInsert;
  newHashes.splice(hashIndex, 0, hash);

  // GTA's YTD dictionary keeps the descriptor pointer array in the same sorted
  // order as the hash table. Rebuild both arrays together so CodeWalker/GTA can
  // resolve the new name without relying on undefined append behavior.
  const oldDescriptors: number[] = [];
  for (let i = 0; i < textureCount; i += 1) {
    const descriptor = ptr(oldView, oldCpuSize, collectionData + i * 8);
    if (descriptor == null) throw new Error("YTD contém um descritor de textura inválido.");
    oldDescriptors.push(descriptor);
  }
  const descriptorByHash = new Map<number, number>();
  for (let i = 0; i < oldDescriptors.length; i += 1) descriptorByHash.set(oldView.getUint32(hashData + i * 4, true), oldDescriptors[i]);

  const cpuExtra = alignUp((textureCount + 1) * 8, 8) + alignUp((hashCount + 1) * 4, 4) + alignUp(descriptorSize, 16) + alignUp(nameBytes.length + 1, 4) + 0x80;
  const cpuFlag = sizeFlagForMinimumBytes(oldCpuSize + cpuExtra, opened.header.length >= 12 ? new DataView(opened.header.buffer, opened.header.byteOffset, opened.header.byteLength).getUint32(8, true) : 0);
  const newCpuSize = cpuFlag.size;
  const gpuFlag = sizeFlagForMinimumBytes(oldGpuSize + alignUp(encoded.bytes.byteLength, 0x100), new DataView(opened.header.buffer, opened.header.byteOffset, opened.header.byteLength).getUint32(12, true));
  const newGpuSize = Math.max(oldGpuSize, gpuFlag.size);

  const data = new Uint8Array(newCpuSize + newGpuSize);
  data.set(oldData.subarray(0, oldCpuSize), 0);
  if (oldGpuSize) data.set(oldData.subarray(oldCpuSize, oldCpuSize + oldGpuSize), newCpuSize);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  let cursor = alignUp(oldCpuSize, 0x10);
  const newCollectionData = cursor; cursor += alignUp((textureCount + 1) * 8, 8);
  const newHashData = cursor; cursor += alignUp((hashCount + 1) * 4, 4);
  const newDescriptor = cursor; cursor += descriptorSize;
  const newName = cursor; cursor += alignUp(nameBytes.length + 1, 4);
  if (cursor > newCpuSize) throw new Error("Não foi possível reservar CPU para a nova textura Neon.");

  // Copy and sort descriptor pointers according to the new hash table.
  const sortedDescriptors = new Array<number>(textureCount + 1);
  for (let i = 0; i < newHashes.length; i += 1) {
    if (i === hashIndex) sortedDescriptors[i] = newDescriptor;
    else {
      const oldHash = newHashes[i];
      // When the inserted hash shifted an old hash, this index still resolves
      // through the hash value and therefore remains deterministic.
      const descriptor = descriptorByHash.get(oldHash);
      if (descriptor == null) throw new Error("YTD hash/descriptor table inconsistente.");
      sortedDescriptors[i] = descriptor;
    }
  }
  for (let i = 0; i < sortedDescriptors.length; i += 1) view.setUint32(newCollectionData + i * 8, cpuPointer(sortedDescriptors[i]), true);
  for (let i = 0; i < newHashes.length; i += 1) view.setUint32(newHashData + i * 4, newHashes[i] >>> 0, true);
  view.setUint32(48, cpuPointer(newCollectionData), true);
  view.setUint16(56, textureCount + 1, true);
  view.setUint16(58, textureCount + 1, true);
  view.setUint32(32, cpuPointer(newHashData), true);
  view.setUint16(40, hashCount + 1, true);
  view.setUint16(42, hashCount + 1, true);

  // Clone the descriptor of the known-good emissive texture so all native
  // flags/layout fields stay intact, then point it to the new name/pixels.
  data.set(oldData.subarray(source.descriptor, source.descriptor + descriptorSize), newDescriptor);
  data.set(nameBytes, newName);
  data[newName + nameBytes.length] = 0;
  view.setUint32(newDescriptor + 40, cpuPointer(newName), true);
  const gpuRelative = oldGpuSize + alignUp(encoded.bytes.byteLength, 0x100) <= newGpuSize
    ? oldGpuSize
    : oldGpuSize;
  const pixelRelative = gpuRelative;
  const pixelAbsolute = newCpuSize + pixelRelative;
  if (pixelAbsolute + encoded.bytes.byteLength > data.byteLength) throw new Error("A nova textura Neon ultrapassou a área GPU reconstruída.");
  data.set(encoded.bytes, pixelAbsolute);
  view.setUint32(newDescriptor + 112, gpuPointer(pixelRelative), true);
  view.setUint16(newDescriptor + 80, targetWidth, true);
  view.setUint16(newDescriptor + 82, targetHeight, true);
  view.setUint16(newDescriptor + 86, Math.min(0xffff, strideFor(targetWidth, targetFormat)), true);
  view.setUint32(newDescriptor + 88, targetFormat >>> 0, true);
  view.setUint8(newDescriptor + 93, encoded.levels);

  const header = opened.header.slice();
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  headerView.setUint32(8, cpuFlag.flag, true);
  headerView.setUint32(12, gpuFlag.flag, true);
  return repackRsc7(header, data);
}

export type YftTextureNamePatch = {
  /** CPU offset of the native RAGE texture object referenced by the shader parameter. */
  textureObjectOffset: number;
  /** New texture dictionary name that the shader should sample. */
  textureName: string;
};

/**
 * Rebinds an existing shader texture parameter to a newly created YTD texture.
 * We only change the native texture object's name pointer; the shader, sampler,
 * UV channel, mesh, normals and all other material fields remain untouched.
 */
export function patchYftTextureNames(originalFile: Uint8Array, patches: YftTextureNamePatch[]) {
  if (!patches.length) return originalFile.slice();
  const opened = openRsc7(originalFile);
  const oldData = opened.data;
  const oldCpuSize = opened.cpuSize;
  const viewOld = new DataView(oldData.buffer, oldData.byteOffset, oldData.byteLength);
  const normalized = patches
    .filter((patch) => Number.isInteger(patch.textureObjectOffset) && patch.textureObjectOffset >= 0 && patch.textureName.trim())
    .map((patch) => ({ textureObjectOffset: patch.textureObjectOffset, textureName: patch.textureName.trim() }));
  if (!normalized.length) return originalFile.slice();

  const uniqueNames = new Map<string, number>();
  let extra = 0;
  for (const patch of normalized) {
    if (!uniqueNames.has(patch.textureName)) {
      const bytes = new TextEncoder().encode(patch.textureName);
      uniqueNames.set(patch.textureName, 0);
      extra += alignUp(bytes.length + 1, 4);
    }
  }
  const header = opened.header.slice();
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const cpuFlag = sizeFlagForMinimumBytes(oldCpuSize + extra + 0x20, headerView.getUint32(8, true));
  const newCpuSize = cpuFlag.size;
  const data = new Uint8Array(newCpuSize + opened.gpuSize);
  data.set(oldData.subarray(0, oldCpuSize), 0);
  if (opened.gpuSize) data.set(oldData.subarray(oldCpuSize, oldCpuSize + opened.gpuSize), newCpuSize);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  let cursor = alignUp(oldCpuSize, 4);
  for (const [name] of uniqueNames) {
    const bytes = new TextEncoder().encode(name);
    const offset = cursor; cursor += alignUp(bytes.length + 1, 4);
    data.set(bytes, offset); data[offset + bytes.length] = 0;
    uniqueNames.set(name, offset);
  }
  for (const patch of normalized) {
    if (patch.textureObjectOffset + 44 > oldCpuSize) throw new Error(`YFT: texture object ${patch.textureObjectOffset} está fora da área CPU.`);
    const nameOffset = uniqueNames.get(patch.textureName);
    if (nameOffset == null) throw new Error(`YFT: não foi possível alocar o nome ${patch.textureName}.`);
    view.setUint32(patch.textureObjectOffset + 40, cpuPointer(nameOffset), true);
  }
  headerView.setUint32(8, cpuFlag.flag, true);
  return repackRsc7(header, data);
}


export type TrueNeonYftBinding = {
  geometryAddress: number;
  modelAddress: number;
  shaderGroupAddress: number;
  diffuseTextureObjectOffset: number;
  dirtTextureObjectOffset?: number;
  specTextureObjectOffset?: number;
};

const TRUE_NEON_SHADER_OBJECT_SIZE = 40;
const TRUE_NEON_TEXTURE_OBJECT_SIZE = 128;
const TRUE_NEON_TEMPLATE_SHADER_OFFSET = 384;
const TRUE_NEON_TEMPLATE_PARAMETER_OFFSET = 448;
const TRUE_NEON_TEMPLATE_PARAMETER_SIZE = 664;
const TRUE_NEON_TEMPLATE_PARAMETER_HASH_OFFSET = 592;
const TRUE_NEON_DIFFUSE_HASH = VEHICLE_LIGHTSEMISSIVE_PARAMETER_HASHES.DiffuseSampler;
const TRUE_NEON_DIRT_HASH = VEHICLE_LIGHTSEMISSIVE_PARAMETER_HASHES.DirtSampler;
const TRUE_NEON_SPEC_HASH = VEHICLE_LIGHTSEMISSIVE_PARAMETER_HASHES.SpecSampler;

function readCollection(view: DataView, cpuSize: number, offset: number) {
  return {
    data: ptr(view, cpuSize, offset),
    count: view.getUint16(offset + 8, true),
    capacity: view.getUint16(offset + 10, true),
  };
}

function copyPointerArray(view: DataView, data: Uint8Array, cpuSize: number, source: number | null, count: number, itemSize: number) {
  if (!source || count <= 0) return new Uint8Array(0);
  const bytes = new Uint8Array(count * itemSize);
  bytes.set(data.subarray(source, source + bytes.byteLength));
  return bytes;
}

/**
 * Creates a real emissive overlay in the native YFT, following the same
 * structure used by existing neon vehicles: duplicate the livery geometry,
 * assign vehicle_lightsemissive to the duplicate, and leave the original
 * livery geometry/material untouched underneath it. The new YTD texture is
 * referenced by the duplicated material's DiffuseSampler.
 */
export function patchYftCreateTrueNeonLayer(originalFile: Uint8Array, bindings: TrueNeonYftBinding[], textureName: string) {
  if (!bindings.length) return originalFile.slice();
  const opened = openRsc7(originalFile);
  const oldData = opened.data;
  const oldCpuSize = opened.cpuSize;
  const oldGpuSize = opened.gpuSize;
  const oldView = new DataView(oldData.buffer, oldData.byteOffset, oldData.byteLength);
  const normalized = bindings
    .filter((binding) => Number.isInteger(binding.geometryAddress) && Number.isInteger(binding.modelAddress) && Number.isInteger(binding.shaderGroupAddress) && Number.isInteger(binding.diffuseTextureObjectOffset))
    .filter((binding) => binding.geometryAddress >= 0 && binding.modelAddress >= 0 && binding.shaderGroupAddress >= 0 && binding.diffuseTextureObjectOffset >= 0);
  if (!normalized.length) return originalFile.slice();

  const unique = Array.from(new Map(normalized.map((binding) => [`${binding.shaderGroupAddress}:${binding.modelAddress}:${binding.geometryAddress}`, binding])).values());
  const groups = new Map<number, TrueNeonYftBinding[]>();
  for (const binding of unique) {
    const list = groups.get(binding.shaderGroupAddress) || [];
    list.push(binding);
    groups.set(binding.shaderGroupAddress, list);
  }
  const cleanTextureName = textureName.trim();
  if (!cleanTextureName) throw new Error("YFT Neon: nome da textura vazio.");

  // Every new shader group gets its own ShaderFX object and texture wrapper, but
  // all wrappers point to the same YTD texture name. The actual texture bytes are
  // added to the YTD separately by Texture Studio.
  let extra = 0x100;
  extra += alignUp(cleanTextureName.length + 1, 4);
  for (const [shaderGroupAddress, list] of groups) {
    const collection = readCollection(oldView, oldCpuSize, shaderGroupAddress + 16);
    if (!collection.data) throw new Error(`YFT Neon: ShaderGroup ${shaderGroupAddress} sem coleção de shaders.`);
    extra += alignUp((collection.count + 1) * 8, 8) + TRUE_NEON_SHADER_OBJECT_SIZE + TRUE_NEON_TEMPLATE_PARAMETER_SIZE + TRUE_NEON_TEXTURE_OBJECT_SIZE + 0x80;
    const models = new Map<number, number>();
    for (const binding of list) models.set(binding.modelAddress, 1);
    for (const modelAddress of models.keys()) {
      const geometryCollection = readCollection(oldView, oldCpuSize, modelAddress + 8);
      extra += alignUp((geometryCollection.count + 1) * 8, 8) + alignUp((geometryCollection.count + 1) * 2, 2) + 0x20;
    }
  }

  const header = opened.header.slice();
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const cpuFlag = sizeFlagForMinimumBytes(oldCpuSize + extra, headerView.getUint32(8, true));
  const newCpuSize = cpuFlag.size;
  const data = new Uint8Array(newCpuSize + oldGpuSize);
  data.set(oldData.subarray(0, oldCpuSize), 0);
  if (oldGpuSize) data.set(oldData.subarray(oldCpuSize, oldCpuSize + oldGpuSize), newCpuSize);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let cursor = alignUp(oldCpuSize, 0x10);

  const textureNameBytes = new TextEncoder().encode(cleanTextureName);
  const textureNameOffset = cursor;
  data.set(textureNameBytes, cursor); data[cursor + textureNameBytes.length] = 0;
  cursor += alignUp(textureNameBytes.length + 1, 4);

  const groupShaderIndex = new Map<number, number>();
  for (const [shaderGroupAddress, list] of groups) {
    const collection = readCollection(oldView, oldCpuSize, shaderGroupAddress + 16);
    if (!collection.data) throw new Error(`YFT Neon: ShaderGroup ${shaderGroupAddress} inválido.`);
    const shaderIndex = collection.count;
    groupShaderIndex.set(shaderGroupAddress, shaderIndex);

    const shaderPointersOffset = cursor;
    cursor += alignUp((collection.count + 1) * 8, 8);
    for (let i = 0; i < collection.count; i += 1) {
      const value = oldView.getUint32(collection.data + i * 8, true);
      view.setUint32(shaderPointersOffset + i * 8, value, true);
    }

    const shaderOffset = cursor; cursor += TRUE_NEON_SHADER_OBJECT_SIZE;
    const parameterOffset = cursor; cursor += TRUE_NEON_TEMPLATE_PARAMETER_SIZE;
    const textureObjectOffset = cursor; cursor += TRUE_NEON_TEXTURE_OBJECT_SIZE;

    // Clone the known-good vehicle_lightsemissive ShaderFX object.
    data.set(VEHICLE_LIGHTSEMISSIVE_SHADER_BYTES, shaderOffset);
    data.set(VEHICLE_LIGHTSEMISSIVE_PARAMETER_BYTES, parameterOffset);
    const first = list[0];
    if (first.diffuseTextureObjectOffset + TRUE_NEON_TEXTURE_OBJECT_SIZE > oldCpuSize) throw new Error("YFT Neon: textura DiffuseSampler fora da área CPU.");
    data.set(oldData.subarray(first.diffuseTextureObjectOffset, first.diffuseTextureObjectOffset + TRUE_NEON_TEXTURE_OBJECT_SIZE), textureObjectOffset);

    // Relocate pointers that belong to the template's own parameter block.
    for (let i = 0; i < VEHICLE_LIGHTSEMISSIVE_PARAMETER_COUNT; i += 1) {
      const parameter = parameterOffset + i * 16;
      const dataType = view.getUint8(parameter);
      const parameterHash = view.getUint32(parameterOffset + TRUE_NEON_TEMPLATE_PARAMETER_HASH_OFFSET + i * 4, true);
      const pointerValue = view.getUint32(parameter + 8, true);
      const pointerType = pointerValue >>> 28;
      const pointerOffset = pointerValue & 0x0fffffff;
      if (dataType === 0) {
        if (parameterHash === TRUE_NEON_DIFFUSE_HASH) {
          view.setUint32(parameter + 8, cpuPointer(textureObjectOffset), true);
        } else if (parameterHash === TRUE_NEON_DIRT_HASH) {
          view.setUint32(parameter + 8, first.dirtTextureObjectOffset != null ? cpuPointer(first.dirtTextureObjectOffset) : 0, true);
        } else if (parameterHash === TRUE_NEON_SPEC_HASH) {
          view.setUint32(parameter + 8, first.specTextureObjectOffset != null ? cpuPointer(first.specTextureObjectOffset) : 0, true);
        }
      } else if (pointerType === RSC_CPU_DATA && pointerOffset >= TRUE_NEON_TEMPLATE_PARAMETER_OFFSET && pointerOffset < TRUE_NEON_TEMPLATE_PARAMETER_OFFSET + TRUE_NEON_TEMPLATE_PARAMETER_SIZE) {
        view.setUint32(parameter + 8, cpuPointer(parameterOffset + (pointerOffset - TRUE_NEON_TEMPLATE_PARAMETER_OFFSET)), true);
      }
    }

    // Rebind the new material name/hash and parameter block pointer.
    view.setUint32(shaderOffset, cpuPointer(parameterOffset), true);
    view.setUint32(shaderOffset + 8, joaat(`atlas_neon_${cleanTextureName}`), true);
    view.setUint8(shaderOffset + 16, VEHICLE_LIGHTSEMISSIVE_PARAMETER_COUNT);
    view.setUint32(shaderOffset + 24, VEHICLE_LIGHTSEMISSIVE_SHADER_FILE_HASH >>> 0, true);

    // The cloned texture object keeps all native flags but points to the new YTD name.
    view.setUint32(textureObjectOffset + 40, cpuPointer(textureNameOffset), true);
    view.setUint32(shaderPointersOffset + collection.count * 8, cpuPointer(shaderOffset), true);
    view.setUint32(shaderGroupAddress + 16, cpuPointer(shaderPointersOffset), true);
    view.setUint16(shaderGroupAddress + 24, collection.count + 1, true);
    view.setUint16(shaderGroupAddress + 26, collection.count + 1, true);
  }

  // Duplicate every livery geometry into its model collection. The geometry
  // pointer itself is reused; only the material index changes, so vertices,
  // indices, UVs, normals and skinning remain byte-identical to the livery.
  const byModel = new Map<number, TrueNeonYftBinding[]>();
  for (const binding of unique) {
    const list = byModel.get(binding.modelAddress) || [];
    list.push(binding);
    byModel.set(binding.modelAddress, list);
  }
  for (const [modelAddress, list] of byModel) {
    const geometryCollection = readCollection(oldView, oldCpuSize, modelAddress + 8);
    if (!geometryCollection.data) throw new Error(`YFT Neon: model ${modelAddress} sem coleção de geometria.`);
    const shaderGroupAddress = list[0].shaderGroupAddress;
    const newShaderIndex = groupShaderIndex.get(shaderGroupAddress);
    if (newShaderIndex == null) throw new Error("YFT Neon: material emissivo não foi criado.");
    const uniqueGeometries = Array.from(new Map(list.map((item) => [item.geometryAddress, item])).values());
    const newCount = geometryCollection.count + uniqueGeometries.length;
    const geometryPointersOffset = cursor; cursor += alignUp(newCount * 8, 8);
    for (let i = 0; i < geometryCollection.count; i += 1) view.setUint32(geometryPointersOffset + i * 8, oldView.getUint32(geometryCollection.data + i * 8, true), true);
    const shaderMapSource = ptr(oldView, oldCpuSize, modelAddress + 32);
    if (!shaderMapSource || geometryCollection.count <= 0) throw new Error(`YFT Neon: shader map ausente no model ${modelAddress}.`);
    const shaderMapOffset = cursor; cursor += alignUp(newCount * 2, 2);
    for (let i = 0; i < geometryCollection.count; i += 1) view.setUint16(shaderMapOffset + i * 2, oldView.getUint16(shaderMapSource + i * 2, true), true);
    for (let i = 0; i < uniqueGeometries.length; i += 1) {
      view.setUint32(geometryPointersOffset + (geometryCollection.count + i) * 8, cpuPointer(uniqueGeometries[i].geometryAddress), true);
      view.setUint16(shaderMapOffset + (geometryCollection.count + i) * 2, newShaderIndex, true);
    }
    view.setUint32(modelAddress + 8, cpuPointer(geometryPointersOffset), true);
    view.setUint16(modelAddress + 16, newCount, true);
    view.setUint16(modelAddress + 18, newCount, true);
    view.setUint32(modelAddress + 32, cpuPointer(shaderMapOffset), true);
  }

  if (cursor > newCpuSize) throw new Error("YFT Neon: a nova camada ultrapassou a área CPU reservada.");
  headerView.setUint32(8, cpuFlag.flag, true);
  return repackRsc7(header, data);
}

function cpuPointer(offset: number) {
  return (RSC_CPU_DATA << 28) | (offset & 0x0fffffff);
}

function findZeroRun(data: Uint8Array, start: number, end: number, length: number) {
  let run = 0;
  for (let i = Math.max(0, start); i < Math.min(end, data.length); i += 1) {
    if (data[i] === 0) {
      run += 1;
      if (run >= length) return i - run + 1;
    } else run = 0;
  }
  return -1;
}

/**
 * Builds a one-texture YTD from the bundled ATLAS template. The texture name
 * is repointed into free CPU space when it is longer than the template name,
 * which lets clothing YDDs reference normal GTA texture names instead of the
 * short Tattoo Creator naming convention.
 */
export function createSingleTextureYtd(
  templateFile: Uint8Array,
  textureName: string,
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
) {
  const opened = openRsc7(templateFile);
  let data = opened.data;
  const cpuSize = opened.cpuSize;
  const header = opened.header.slice();
  let view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const textures = locateYtdTextures(data, cpuSize);
  const target = textures[0];
  if (!target) throw new Error("Template YTD não possui textura editável.");

  const cleanName = textureName.trim();
  if (!cleanName) throw new Error("O YDD não informou o nome da textura diffuse esperada.");
  const storedName = cleanName.slice(0, 120);
  const nameBytes = new TextEncoder().encode(storedName);
  const existingNamePtr = ptr(view, cpuSize, target.descriptor + 40);
  if (existingNamePtr == null) throw new Error("Template YTD sem ponteiro de nome.");
  let nameTarget = existingNamePtr;
  let existingCapacity = 0;
  while (existingNamePtr + existingCapacity < cpuSize && existingCapacity < 128 && data[existingNamePtr + existingCapacity] === 0) existingCapacity += 1;
  const currentNameLength = readText(data, existingNamePtr, 128).length;
  existingCapacity = Math.max(existingCapacity, currentNameLength + 1);
  if (nameBytes.length + 1 > existingCapacity) {
    const preferredStart = Math.max(0x100, Math.floor(cpuSize * 0.72));
    let free = findZeroRun(data, preferredStart, cpuSize, nameBytes.length + 2);
    if (free < 0) free = findZeroRun(data, Math.min(cpuSize, 0x100), preferredStart, nameBytes.length + 2);
    if (free < 0) throw new Error(`O nome de textura ${cleanName} não cabe no template YTD.`);
    nameTarget = free;
    view.setUint32(target.descriptor + 40, cpuPointer(nameTarget), true);
  }
  data.fill(0, nameTarget, Math.min(cpuSize, nameTarget + Math.max(existingCapacity, nameBytes.length + 1)));
  data.set(nameBytes, nameTarget);

  // pgDictionary stores JOAAT hashes separately from item descriptors. Renaming
  // only the descriptor string produces a YTD that parses in ATLAS but cannot
  // be resolved by GTA/FiveM by texture name. Keep the one-item template hash
  // in sync with the actual stored name.
  const hashTable = ptr(view, cpuSize, 32);
  const hashCount = view.byteLength >= 42 ? view.getUint16(40, true) : 0;
  if (hashTable == null || hashCount < 1 || hashTable + 4 > cpuSize) {
    throw new Error("Template YTD sem dicionário de hashes reconstruível.");
  }
  view.setUint32(hashTable, joaat(storedName), true);

  const targetWidth = Math.max(1, Math.min(8192, Math.floor(width)));
  const targetHeight = Math.max(1, Math.min(8192, Math.floor(height)));
  const mipLevels = Math.max(1, Math.min(14, Math.floor(Math.log2(Math.max(targetWidth, targetHeight))) + 1));
  const encoded = encodeTexture(rgba, width, height, targetWidth, targetHeight, target.format, mipLevels);

  // The bundled template intentionally contains only one texture. If the chosen
  // canvas is larger than its original GPU allocation, grow only the GPU tail
  // and keep the existing relative GPU pointer stable. This lets Ped/Clothing
  // creators build 1K/2K/4K YTDs without inventing a JSON pseudo-resource.
  const pixelRelative = target.pixelData - cpuSize;
  const requiredGpuBytes = pixelRelative + encoded.bytes.byteLength;
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const currentGpuFlag = headerView.getUint32(12, true);
  const currentGpuSize = sizeFromFlag(currentGpuFlag);
  if (requiredGpuBytes > currentGpuSize) {
    const grown = sizeFlagForMinimumBytes(requiredGpuBytes, currentGpuFlag);
    const expanded = new Uint8Array(cpuSize + grown.size);
    expanded.set(data.subarray(0, Math.min(data.length, expanded.length)));
    data = expanded;
    view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    headerView.setUint32(12, grown.flag, true);
  }

  if (target.pixelData + encoded.bytes.byteLength > data.byteLength) {
    throw new Error("A textura gerada ultrapassa a nova área GPU do template YTD.");
  }
  data.fill(0, target.pixelData, data.length);
  data.set(encoded.bytes, target.pixelData);
  view.setUint16(target.descriptor + 80, targetWidth, true);
  view.setUint16(target.descriptor + 82, targetHeight, true);
  view.setUint16(target.descriptor + 86, Math.min(0xffff, strideFor(targetWidth, target.format)), true);
  view.setUint8(target.descriptor + 93, encoded.levels);
  return repackRsc7(header, data);
}

export function stripMeshesFromRsc7(originalFile: Uint8Array, meshes: ParsedMesh[]) {
  const { data, header } = openRsc7(originalFile);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let changed = 0;
  for (const mesh of meshes) {
    const source = mesh.source;
    if (!source || source.indexDataOffset < 0 || source.indexDataOffset + source.indexCount * 2 > data.length) continue;
    const count = source.indexCount - (source.indexCount % 3);
    for (let i = 0; i < count; i += 1) view.setUint16(source.indexDataOffset + i * 2, 0, true);
    changed += 1;
  }
  if (!changed) throw new Error("As peças selecionadas não possuem offsets reconstruíveis no YFT.");
  return repackRsc7(header, data);
}

export type MeshTriangleStrip = {
  mesh: ParsedMesh;
  triangleIndices: number[];
};

/**
 * Removes whole meshes and/or selected connected triangle islands in a single
 * RSC7 inflate/repack pass. This keeps Vehicle Editor exports fast even when a
 * user marks many badges and trim islands across the same YFT.
 */
export function stripMeshSelectionsFromRsc7(
  originalFile: Uint8Array,
  wholeMeshes: ParsedMesh[],
  triangleStrips: MeshTriangleStrip[],
) {
  const { data, header } = openRsc7(originalFile);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let changedTriangles = 0;

  const wholeIds = new Set(wholeMeshes.map((mesh) => mesh.id));
  for (const mesh of wholeMeshes) {
    const source = mesh.source;
    if (!source || source.indexDataOffset < 0 || source.indexDataOffset + source.indexCount * 2 > data.length) continue;
    const count = source.indexCount - (source.indexCount % 3);
    for (let i = 0; i < count; i += 1) view.setUint16(source.indexDataOffset + i * 2, 0, true);
    changedTriangles += Math.floor(count / 3);
  }

  for (const selection of triangleStrips) {
    const mesh = selection.mesh;
    if (wholeIds.has(mesh.id)) continue;
    const source = mesh.source;
    if (!source || source.indexDataOffset < 0 || source.indexDataOffset + source.indexCount * 2 > data.length) continue;
    const maxTriangles = Math.floor(source.indexCount / 3);
    for (const triangleIndex of selection.triangleIndices) {
      if (!Number.isInteger(triangleIndex) || triangleIndex < 0 || triangleIndex >= maxTriangles) continue;
      const originalTriangleIndex = source.triangleMap?.[triangleIndex] ?? triangleIndex;
      if (!Number.isInteger(originalTriangleIndex) || originalTriangleIndex < 0 || originalTriangleIndex >= maxTriangles) continue;
      const indexOffset = source.indexDataOffset + originalTriangleIndex * 3 * 2;
      view.setUint16(indexOffset, 0, true);
      view.setUint16(indexOffset + 2, 0, true);
      view.setUint16(indexOffset + 4, 0, true);
      changedTriangles += 1;
    }
  }

  if (!changedTriangles) throw new Error("As seleções não possuem índices reconstruíveis no YFT.");
  return repackRsc7(header, data);
}


export type YftGlassCollisionPatch = {
  /** Zero-based FragPhysicsLOD child index. */
  childIndex: number;
  /** Optional 1..3 FragPhysicsLOD selector. */
  physicsLod?: number;
  /** GTA collision material/type ID, normally 120..123 for vehicle glass. */
  materialId: number;
  /**
   * When true, the selected FragPhys child is explicitly being treated as a
   * window collision by the Vehicle Editor. This allows converting addon COL
   * materials that were authored with a generic/incorrect surface ID instead
   * of requiring them to already be 120..123.
   */
  convertSelectedChild?: boolean;
  /**
   * Explicit user-confirmed fallback. This is only set by the manual glass binder
   * after the user chooses an exact PhysicsLOD child and window slot. It never
   * enables broad/automatic conversion of arbitrary vehicle collisions.
   */
  manualWindowOverride?: boolean;
  /** Clear collision material shoot-through flags and keep the pane see-through. */
  blockBullets?: boolean;
  /** Optional FragPhysTypeGroup DamageHealth override for deterministic armor. */
  damageHealth?: number;
};

export type YftGlassCollisionPatchResult = {
  bytes: Uint8Array;
  patchedBounds: number;
  patchedMaterials: number;
  patchedMaterialFlags: number;
  patchedGroups: number;
  patchedDamageHealth: number;
  matchedGlassMaterials: number;
  validatedGlassGroups: number;
  rejectedNonGlassGroups: number;
  patchedLods: number[];
};

export type YftGlassCollisionChildInfo = {
  physicsLod: number;
  childIndex: number;
  groupIndex: number;
  groupName: string;
  glassWindowIndex: number;
  glassFlags: number;
  vehicleGlassItemId: number | null;
  bindingKind: "frag-glass-windows" | "vehicle-glass-windows" | "collision-glass-material" | "named-window-collision" | "none";
  /** Collision already contains GTA vehicle-glass material 120/121/122/123. */
  hasVehicleGlassMaterial: boolean;
  /** True when a strongly named physical window is safe to convert from another collision material. */
  requiresMaterialConversion: boolean;
  damageHealth: number;
  validGlassBinding: boolean;
};

function readAsciiStruct(view: DataView, offset: number | null, max = 40) {
  if (offset == null || offset < 0 || offset >= view.byteLength) return "";
  const chars: number[] = [];
  for (let i = 0; i < max && offset + i < view.byteLength; i += 1) {
    const value = view.getUint8(offset + i);
    if (value === 0) break;
    if (value < 32 || value > 126) continue;
    chars.push(value);
  }
  return String.fromCharCode(...chars).trim();
}

/**
 * Legacy vehicle YFTs can describe shatterable panes in TWO different native
 * structures:
 *
 *  1. FragType.GlassWindows + FragPhysTypeGroup.GlassWindowIndex/GlassFlags.
 *  2. FragType.VehicleGlassWindows ("VGWH"), whose WindowOffset.ItemID points
 *     directly to a PhysicsLOD1 group index.
 *
 * Many addon cars use only #2. Treating #1 as mandatory caused ATLAS to reject
 * perfectly valid glass collisions such as the m3comp test vehicle.
 */
function readVehicleGlassGroupIds(view: DataView, readPtr: (offset: number) => number | null) {
  const result = new Set<number>();
  const root = readPtr(0x120);
  if (root == null || root < 0 || root + 16 > view.byteLength) return result;

  // FragVehicleGlassWindows.Unknown_0h == 0x56475748 ("VGWH" in CodeWalker).
  if (view.getUint32(root, true) !== 0x56475748) return result;
  const itemHeaderLength = view.getUint16(root + 4, true);
  const itemCount = view.getUint16(root + 6, true);
  const totalLength = view.getUint32(root + 8, true);
  if (itemHeaderLength !== 112 || itemCount === 0 || itemCount > 255 || totalLength < 16) return result;

  const offsetsCount = itemCount + (itemCount & 1);
  const offsetsStart = root + 12;
  if (offsetsStart + offsetsCount * 8 + 4 > view.byteLength) return result;

  for (let index = 0; index < itemCount; index += 1) {
    const at = offsetsStart + index * 8;
    const itemId = view.getUint32(at, true);
    const relativeOffset = view.getUint32(at + 4, true);
    if (itemId > 255 || relativeOffset < 16 || relativeOffset >= totalLength) continue;
    const window = root + relativeOffset;
    // Window header: 64-byte projection + 0x56475743 ("VGWC") + ushort ItemID.
    if (window + 0x46 > view.byteLength) continue;
    if (view.getUint32(window + 0x40, true) !== 0x56475743) continue;
    if (view.getUint16(window + 0x44, true) !== itemId) continue;
    result.add(itemId);
  }
  return result;
}

/**
 * Reads the fragment physics table and identifies children that GTA itself binds
 * to either native glass representation: FragType.GlassWindows OR the vehicle
 * shatter table FragType.VehicleGlassWindows.
 */
export function inspectYftGlassCollisionChildren(originalFile: Uint8Array): YftGlassCollisionChildInfo[] {
  const { data, cpuSize } = openRsc7(originalFile);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const canRead = (offset: number, size: number) => Number.isInteger(offset) && offset >= 0 && size >= 0 && offset + size <= data.byteLength;
  const readPtr = (offset: number) => {
    if (!canRead(offset, 4)) return null;
    try { return ptr(view, cpuSize, offset); } catch { return null; }
  };

  const glassWindowsCount = canRead(0xD9, 1) ? view.getUint8(0xD9) : 0;
  const glassWindows = readPtr(0xE0);
  const hasGlassWindow = (index: number) => {
    if (!Number.isInteger(index) || index < 0 || index >= glassWindowsCount || glassWindows == null) return false;
    const at = glassWindows + index * 8;
    return canRead(at, 8) && readPtr(at) != null;
  };

  const vehicleGlassGroups = readVehicleGlassGroupIds(view, readPtr);
  const physicsGroup = readPtr(0xF0);
  if (physicsGroup == null) return [];

  const boundType = (address: number) => canRead(address + 0x10, 1) ? view.getUint8(address + 0x10) : 255;
  const boundHasVehicleGlassMaterial = (address: number | null, depth = 0, seen = new Set<number>()): boolean => {
    if (address == null || depth > 8 || seen.has(address) || !canRead(address, 0x60)) return false;
    seen.add(address);
    const type = boundType(address);
    if (type === 4 || type === 8) {
      if (!canRead(address + 0x121, 1)) return false;
      const count = view.getUint8(address + 0x120);
      const materials = readPtr(address + 0xF0);
      if (materials == null || count <= 0 || count > 255 || !canRead(materials, count * 8)) return false;
      for (let i = 0; i < count; i += 1) {
        const material = view.getUint8(materials + i * 8);
        if (material >= 120 && material <= 123) return true;
      }
      return false;
    }
    if (type === 10) {
      if (!canRead(address + 0xA4, 1)) return false;
      const count = Math.min(4096, Math.max(view.getUint16(address + 0xA0, true), view.getUint16(address + 0xA2, true)));
      const children = readPtr(address + 0x70);
      if (children == null || count <= 0 || !canRead(children, count * 8)) return false;
      for (let i = 0; i < count; i += 1) if (boundHasVehicleGlassMaterial(readPtr(children + i * 8), depth + 1, seen)) return true;
      return false;
    }
    if ([0, 1, 3, 12, 13].includes(type) && canRead(address + 0x50, 1)) {
      const material = view.getUint8(address + 0x50);
      return material >= 120 && material <= 123;
    }
    return false;
  };
  const compositeChildHasVehicleGlassMaterial = (rootBound: number | null, childIndex: number) => {
    if (rootBound == null || !canRead(rootBound, 0xA4)) return false;
    if (boundType(rootBound) !== 10) return childIndex === 0 && boundHasVehicleGlassMaterial(rootBound);
    const count = Math.max(view.getUint16(rootBound + 0xA0, true), view.getUint16(rootBound + 0xA2, true));
    if (childIndex < 0 || childIndex >= count) return false;
    const children = readPtr(rootBound + 0x70);
    if (children == null || !canRead(children + childIndex * 8, 8)) return false;
    return boundHasVehicleGlassMaterial(readPtr(children + childIndex * 8));
  };
  const stronglyNamedWindow = (name: string) => /(?:wind(?:screen|shield)|backlight|window|win[_ -]?(?:lf|rf|lr|rr|lm|rm)|veh[_ -]?glass|glass[_ -]?(?:window|screen|lf|rf|lr|rr|lm|rm)|(?:front|rear)[_ -]?(?:screen|window|glass))/i.test(name);

  const result: YftGlassCollisionChildInfo[] = [];
  const lodPointerOffsets = [0x10, 0x18, 0x20];
  for (let lodIndex = 0; lodIndex < lodPointerOffsets.length; lodIndex += 1) {
    const physicsLod = readPtr(physicsGroup + lodPointerOffsets[lodIndex]);
    if (physicsLod == null || !canRead(physicsLod, 0x120)) continue;

    const groupsCount = view.getUint8(physicsLod + 0x11A);
    const childrenCount = view.getUint8(physicsLod + 0x11D);
    const groupNamesArray = readPtr(physicsLod + 0xC0);
    const groupsArray = readPtr(physicsLod + 0xC8);
    const childrenArray = readPtr(physicsLod + 0xD0);
    const archetype1 = readPtr(physicsLod + 0xD8);
    const archetype2 = readPtr(physicsLod + 0xE0);
    const directBound = readPtr(physicsLod + 0xE8);
    const archetype1Bound = archetype1 != null ? readPtr(archetype1 + 0x20) : null;
    const archetype2Bound = archetype2 != null ? readPtr(archetype2 + 0x20) : null;
    if (groupsArray == null || childrenArray == null) continue;

    for (let childIndex = 0; childIndex < childrenCount; childIndex += 1) {
      const childPtrAt = childrenArray + childIndex * 8;
      if (!canRead(childPtrAt, 8)) continue;
      const child = readPtr(childPtrAt);
      if (child == null || !canRead(child + 0x10, 2)) continue;

      const groupIndex = view.getUint16(child + 0x10, true);
      if (groupIndex >= groupsCount) continue;
      const groupPtrAt = groupsArray + groupIndex * 8;
      if (!canRead(groupPtrAt, 8)) continue;
      const group = readPtr(groupPtrAt);
      if (group == null || !canRead(group + 0x5C, 1)) continue;

      const glassWindowIndex = view.getUint8(group + 0x52);
      const glassFlags = view.getUint8(group + 0x53);
      const damageHealth = canRead(group + 0x58, 4) ? view.getFloat32(group + 0x58, true) : 0;
      const fragGlassBinding = (glassFlags & 0x02) !== 0 && hasGlassWindow(glassWindowIndex);
      // CodeWalker's FragVehicleGlassWindows ItemID targets PhysicsLOD1 groups.
      const vehicleGlassBinding = lodIndex === 0 && vehicleGlassGroups.has(groupIndex);
      const groupNamePointer = groupNamesArray != null && canRead(groupNamesArray + groupIndex * 8, 8)
        ? readPtr(groupNamesArray + groupIndex * 8)
        : null;
      const groupName = readAsciiStruct(view, groupNamePointer, 40);
      const roots = [archetype1Bound, archetype2Bound, directBound];
      const hasVehicleGlassMaterial = roots.some((root) => compositeChildHasVehicleGlassMaterial(root, childIndex));
      // A number of addon YFTs omit GlassWindows/VGWH even though the fragment
      // child is a real glass collision. Accept an existing 120..123 material as
      // physical evidence. Also accept strongly named WINDOW/WINDSCREEN groups,
      // but mark them for material conversion instead of silently treating a door
      // or body child as glass.
      const namedWindowBinding = !fragGlassBinding && !vehicleGlassBinding && !hasVehicleGlassMaterial && stronglyNamedWindow(groupName);
      const validGlassBinding = fragGlassBinding || vehicleGlassBinding || hasVehicleGlassMaterial || namedWindowBinding;

      result.push({
        physicsLod: lodIndex + 1,
        childIndex,
        groupIndex,
        groupName,
        glassWindowIndex,
        glassFlags,
        vehicleGlassItemId: vehicleGlassBinding ? groupIndex : null,
        bindingKind: fragGlassBinding
          ? "frag-glass-windows"
          : vehicleGlassBinding
            ? "vehicle-glass-windows"
            : hasVehicleGlassMaterial
              ? "collision-glass-material"
              : namedWindowBinding
                ? "named-window-collision"
                : "none",
        hasVehicleGlassMaterial,
        requiresMaterialConversion: namedWindowBinding,
        damageHealth,
        validGlassBinding,
      });
    }
  }
  return result;
}

/**
 * Applies GTA collision material IDs directly to REAL vehicle fragment windows.
 *
 * This follows both native Legacy RSC7 vehicle-glass layouts used by CodeWalker:
 * FragType.GlassWindows (GlassFlags/GlassWindowIndex) and
 * FragType.VehicleGlassWindows (WindowOffset.ItemID -> PhysicsLOD1 group).
 * Native bindings remain authoritative. Addon fallbacks are also accepted when
 * the exact fragment child already contains vehicle-glass collision 120..123 or
 * its physics group is explicitly named as a window/windscreen. Arbitrary body
 * and door groups are still rejected.
 *
 * For BoundGeometry/BVH, BoundMaterial_s.Type is the first byte of each 8-byte
 * material record. For primitive bounds, the type is stored at +0x50.
 */
export function patchYftGlassCollisionMaterials(
  originalFile: Uint8Array,
  patches: YftGlassCollisionPatch[],
): YftGlassCollisionPatchResult {
  const { data, header, cpuSize } = openRsc7(originalFile);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const normalized = patches
    .filter((patch) => Number.isInteger(patch.childIndex) && patch.childIndex >= 0 && patch.childIndex <= 254)
    .map((patch) => ({
      childIndex: patch.childIndex,
      physicsLod: Number.isInteger(patch.physicsLod)
        ? Math.max(1, Math.min(3, Number(patch.physicsLod)))
        : undefined,
      materialId: Math.max(0, Math.min(255, Math.round(patch.materialId))),
      // Kept for API compatibility, but conversion is permitted only after a
      // real native GTA glass binding has been validated.
      convertSelectedChild: Boolean(patch.convertSelectedChild),
      manualWindowOverride: Boolean(patch.manualWindowOverride),
      blockBullets: Boolean(patch.blockBullets),
      damageHealth: typeof patch.damageHealth === "number" && Number.isFinite(patch.damageHealth) && patch.damageHealth > 0
        ? Math.min(1_000_000_000, patch.damageHealth)
        : undefined,
    }));
  if (!normalized.length) throw new Error("Nenhum vidro/collision válido foi selecionado.");

  const canRead = (offset: number, size: number) => Number.isInteger(offset) && offset >= 0 && size >= 0 && offset + size <= data.byteLength;
  const readPtr = (offset: number) => {
    if (!canRead(offset, 4)) return null;
    try { return ptr(view, cpuSize, offset); } catch { return null; }
  };
  const boundType = (address: number) => canRead(address + 0x10, 1) ? view.getUint8(address + 0x10) : 255;
  const stronglyNamedWindow = (name: string) => /(?:wind(?:screen|shield)|backlight|window|win[_ -]?(?:lf|rf|lr|rr|lm|rm)|veh[_ -]?glass|glass[_ -]?(?:window|screen|lf|rf|lr|rr|lm|rm)|(?:front|rear)[_ -]?(?:screen|window|glass))/i.test(name);

  const glassWindowsCount = canRead(0xD9, 1) ? view.getUint8(0xD9) : 0;
  const glassWindows = readPtr(0xE0);
  const hasGlassWindow = (index: number) => {
    if (!Number.isInteger(index) || index < 0 || index >= glassWindowsCount || glassWindows == null) return false;
    const at = glassWindows + index * 8;
    return canRead(at, 8) && readPtr(at) != null;
  };
  const vehicleGlassGroups = readVehicleGlassGroupIds(view, readPtr);

  const patchedAddresses = new Set<string>();
  const validatedGroupAddresses = new Set<number>();
  const rejectedGroupAddresses = new Set<number>();
  let patchedBounds = 0;
  let patchedMaterials = 0;
  let patchedMaterialFlags = 0;
  let patchedGroups = 0;
  let patchedDamageHealth = 0;
  let matchedGlassMaterials = 0;
  let convertedNonGlassMaterials = 0;
  let patchableMaterialRecords = 0;
  const patchedLods = new Set<number>();

  const patchBound = (address: number | null, materialId: number, convertSelectedChild: boolean, blockBullets: boolean, depth = 0) => {
    if (address == null || depth > 8 || !canRead(address, 0x70)) return false;
    const visitKey = `${address}:${materialId}:${blockBullets ? 1 : 0}`;
    if (patchedAddresses.has(visitKey)) return false;
    patchedAddresses.add(visitKey);
    const type = boundType(address);
    let changed = false;

    // Geometry / GeometryBVH. BoundMaterial_s is 8 bytes, Type is byte 0.
    if (type === 4 || type === 8) {
      if (canRead(address + 0x120, 1)) {
        const count = view.getUint8(address + 0x120);
        const materials = readPtr(address + 0xF0);
        if (materials != null && count > 0 && count <= 255 && canRead(materials, count * 8)) {
          for (let i = 0; i < count; i += 1) {
            const at = materials + i * 8;
            const currentType = view.getUint8(at);
            const alreadyGlass = currentType >= 120 && currentType <= 123;
            if (!alreadyGlass && !convertSelectedChild) continue;
            patchableMaterialRecords += 1;
            if (alreadyGlass) matchedGlassMaterials += 1;
            else convertedNonGlassMaterials += 1;
            if (currentType !== materialId) {
              view.setUint8(at, materialId);
              patchedMaterials += 1;
              changed = true;
            }
            if (blockBullets) {
              // Bound material flags 0..7 are stored in Data1 byte 3.
              // Keep unrelated flags, force SEE_THROUGH and clear both
              // SHOOT_THROUGH flags so the projectile collides with the pane.
              const flagsAt = at + 3;
              const beforeFlags = view.getUint8(flagsAt);
              const afterFlags = ((beforeFlags | 0x04) & ~0x08 & ~0x80) & 0xff;
              if (afterFlags !== beforeFlags) {
                view.setUint8(flagsAt, afterFlags);
                patchedMaterialFlags += 1;
                changed = true;
              }
            }
          }
        }
      }
    } else if (type === 10) {
      if (canRead(address + 0xA0, 4)) {
        const count1 = view.getUint16(address + 0xA0, true);
        const count2 = view.getUint16(address + 0xA2, true);
        const count = Math.min(4096, Math.max(count1, count2));
        const children = readPtr(address + 0x70);
        if (children != null && count > 0 && canRead(children, count * 8)) {
          for (let i = 0; i < count; i += 1) {
            const child = readPtr(children + i * 8);
            if (patchBound(child, materialId, convertSelectedChild, blockBullets, depth + 1)) changed = true;
          }
        }
      }
    } else if ([0, 1, 3, 12, 13].includes(type)) {
      if (canRead(address + 0x50, 1)) {
        const currentType = view.getUint8(address + 0x50);
        const alreadyGlass = currentType >= 120 && currentType <= 123;
        if (alreadyGlass || convertSelectedChild) {
          patchableMaterialRecords += 1;
          if (alreadyGlass) matchedGlassMaterials += 1;
          else convertedNonGlassMaterials += 1;
          if (currentType !== materialId) {
            view.setUint8(address + 0x50, materialId);
            patchedMaterials += 1;
            changed = true;
          }
        }
      }
    }

    if (changed) patchedBounds += 1;
    return changed;
  };

  const boundContainsVehicleGlassMaterial = (address: number | null, depth = 0, seen = new Set<number>()): boolean => {
    if (address == null || depth > 8 || seen.has(address) || !canRead(address, 0x60)) return false;
    seen.add(address);
    const type = boundType(address);
    if (type === 4 || type === 8) {
      if (!canRead(address + 0x121, 1)) return false;
      const count = view.getUint8(address + 0x120);
      const materials = readPtr(address + 0xF0);
      if (materials == null || count <= 0 || count > 255 || !canRead(materials, count * 8)) return false;
      for (let i = 0; i < count; i += 1) {
        const id = view.getUint8(materials + i * 8);
        if (id >= 120 && id <= 123) return true;
      }
      return false;
    }
    if (type === 10) {
      if (!canRead(address + 0xA4, 1)) return false;
      const count = Math.min(4096, Math.max(view.getUint16(address + 0xA0, true), view.getUint16(address + 0xA2, true)));
      const children = readPtr(address + 0x70);
      if (children == null || count <= 0 || !canRead(children, count * 8)) return false;
      for (let i = 0; i < count; i += 1) if (boundContainsVehicleGlassMaterial(readPtr(children + i * 8), depth + 1, seen)) return true;
      return false;
    }
    if ([0, 1, 3, 12, 13].includes(type) && canRead(address + 0x50, 1)) {
      const id = view.getUint8(address + 0x50);
      return id >= 120 && id <= 123;
    }
    return false;
  };

  const compositeChildContainsVehicleGlassMaterial = (rootBound: number | null, childIndex: number) => {
    if (rootBound == null || !canRead(rootBound, 0xA4)) return false;
    if (boundType(rootBound) !== 10) return childIndex === 0 && boundContainsVehicleGlassMaterial(rootBound);
    const count = Math.max(view.getUint16(rootBound + 0xA0, true), view.getUint16(rootBound + 0xA2, true));
    if (childIndex < 0 || childIndex >= count) return false;
    const children = readPtr(rootBound + 0x70);
    if (children == null || !canRead(children + childIndex * 8, 8)) return false;
    return boundContainsVehicleGlassMaterial(readPtr(children + childIndex * 8));
  };

  const patchCompositeChild = (rootBound: number | null, childIndex: number, materialId: number, convertSelectedChild: boolean, blockBullets: boolean) => {
    if (rootBound == null || !canRead(rootBound, 0xA4)) return false;
    if (boundType(rootBound) !== 10) {
      return childIndex === 0 ? patchBound(rootBound, materialId, convertSelectedChild, blockBullets) : false;
    }
    const count1 = view.getUint16(rootBound + 0xA0, true);
    const count2 = view.getUint16(rootBound + 0xA2, true);
    const count = Math.max(count1, count2);
    if (childIndex >= count) return false;
    const children = readPtr(rootBound + 0x70);
    if (children == null || !canRead(children + childIndex * 8, 8)) return false;
    return patchBound(readPtr(children + childIndex * 8), materialId, convertSelectedChild, blockBullets);
  };

  const physicsGroup = readPtr(0xF0);
  if (physicsGroup == null) throw new Error("Este YFT não possui PhysicsLODGroup reconstruível.");

  const lodPointerOffsets = [0x10, 0x18, 0x20];
  for (let lodIndex = 0; lodIndex < lodPointerOffsets.length; lodIndex += 1) {
    const physicsLodNumber = lodIndex + 1;
    const physicsLod = readPtr(physicsGroup + lodPointerOffsets[lodIndex]);
    if (physicsLod == null || !canRead(physicsLod, 0x120)) continue;

    const childrenCount = view.getUint8(physicsLod + 0x11D);
    const groupNamesArray = readPtr(physicsLod + 0xC0);
    const childrenArray = readPtr(physicsLod + 0xD0);
    const groupsArray = readPtr(physicsLod + 0xC8);
    const groupsCount = view.getUint8(physicsLod + 0x11A);
    const archetype1 = readPtr(physicsLod + 0xD8);
    const archetype2 = readPtr(physicsLod + 0xE0);
    const directBound = readPtr(physicsLod + 0xE8);
    const archetype1Bound = archetype1 != null ? readPtr(archetype1 + 0x20) : null;
    const archetype2Bound = archetype2 != null ? readPtr(archetype2 + 0x20) : null;

    let lodChanged = false;
    for (const patch of normalized) {
      if (patch.physicsLod !== undefined && patch.physicsLod !== physicsLodNumber) continue;
      const { childIndex, materialId, convertSelectedChild, manualWindowOverride, blockBullets, damageHealth } = patch;
      if (childIndex >= childrenCount || childrenArray == null || groupsArray == null) continue;

      const childPtrAt = childrenArray + childIndex * 8;
      if (!canRead(childPtrAt, 8)) continue;
      const child = readPtr(childPtrAt);
      if (child == null || !canRead(child + 0x10, 2)) continue;

      const groupIndex = view.getUint16(child + 0x10, true);
      if (groupIndex >= groupsCount || !canRead(groupsArray + groupIndex * 8, 8)) continue;
      const group = readPtr(groupsArray + groupIndex * 8);
      if (group == null || !canRead(group + 0x5C, 1)) continue;

      const glassWindowIndex = view.getUint8(group + 0x52);
      const glassFlags = view.getUint8(group + 0x53);
      const fragGlassBinding = (glassFlags & 0x02) !== 0 && hasGlassWindow(glassWindowIndex);
      const vehicleGlassBinding = lodIndex === 0 && vehicleGlassGroups.has(groupIndex);
      const groupNamePointer = groupNamesArray != null && canRead(groupNamesArray + groupIndex * 8, 8)
        ? readPtr(groupNamesArray + groupIndex * 8)
        : null;
      const groupName = readAsciiStruct(view, groupNamePointer, 40);
      const roots = [archetype1Bound, archetype2Bound, directBound];
      const materialGlassBinding = roots.some((root) => compositeChildContainsVehicleGlassMaterial(root, childIndex));
      const namedWindowBinding = stronglyNamedWindow(groupName);
      const validGlassBinding = fragGlassBinding || vehicleGlassBinding || materialGlassBinding || namedWindowBinding || manualWindowOverride;
      if (!validGlassBinding) {
        rejectedGroupAddresses.add(group);
        continue;
      }

      validatedGroupAddresses.add(group);
      patchedGroups = validatedGroupAddresses.size;

      if (damageHealth !== undefined && canRead(group + 0x58, 4)) {
        const beforeHealth = view.getFloat32(group + 0x58, true);
        if (!Number.isFinite(beforeHealth) || Math.abs(beforeHealth - damageHealth) > 0.5) {
          view.setFloat32(group + 0x58, damageHealth, true);
          patchedDamageHealth += 1;
          lodChanged = true;
        }
      }

      // Conversion is allowed only after this exact child passed the physical
      // window validation above. Generic body/door children never reach here.
      for (const rootBound of roots) {
        if (patchCompositeChild(rootBound, childIndex, materialId, convertSelectedChild, blockBullets)) lodChanged = true;
      }
    }
    if (lodChanged) patchedLods.add(physicsLodNumber);
  }

  if (!validatedGroupAddresses.size) {
    throw new Error("O child selecionado não pôde ser validado como vidro físico. Use o detector automático ou confirme manualmente o PhysicsChild exato no Armor Editor.");
  }

  if (!patchableMaterialRecords) {
    throw new Error("A janela física foi localizada, mas nenhum registro de material reconstruível foi encontrado no bound selecionado. Não foi possível gravar a collision de vidro com segurança.");
  }

  if (!patchedMaterials && !patchedMaterialFlags && !patchedDamageHealth) {
    // This can be a legitimate no-op when the requested material/health/flags
    // were already authored exactly as requested. Still return the validated
    // physical mapping instead of pretending the group was missing.
  }

  return {
    bytes: repackRsc7(header, data),
    patchedBounds,
    patchedMaterials,
    patchedMaterialFlags,
    patchedGroups,
    patchedDamageHealth,
    matchedGlassMaterials,
    validatedGlassGroups: validatedGroupAddresses.size,
    rejectedNonGlassGroups: rejectedGroupAddresses.size,
    patchedLods: [...patchedLods],
  };
}

export type DrawableUvPatch = {
  meshId: string;
  source: NonNullable<ParsedMesh["source"]>;
  uvs: Float32Array;
  /** Explicit native UV channel to patch. Omit to patch the material-primary channel. */
  channel?: number;
};

function floatToHalf(value: number) {
  if (!Number.isFinite(value)) return 0;
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = value;
  const bits = u32[0];
  const sign = (bits >>> 16) & 0x8000;
  let exponent = ((bits >>> 23) & 0xff) - 127 + 15;
  let mantissa = bits & 0x7fffff;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    mantissa = (mantissa | 0x800000) >>> (1 - exponent);
    return sign | ((mantissa + 0x1000) >>> 13);
  }
  if (exponent >= 31) return sign | 0x7c00;
  return sign | (exponent << 10) | ((mantissa + 0x1000) >>> 13);
}

/**
 * Patches only the native UV vertex attribute of existing RSC7 drawable meshes.
 * No geometry, indices, skeleton or materials are rebuilt. This is intentionally
 * narrow so Ped Studio can round-trip UV edits without inventing a new YDD format.
 */
export function patchDrawableUvs(originalFile: Uint8Array, patches: DrawableUvPatch[]) {
  if (!patches.length) return originalFile.slice();
  const { data, header } = openRsc7(originalFile);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let changedMeshes = 0;
  for (const patch of patches) {
    const source = patch.source;
    const vertexDataOffset = source.vertexDataOffset;
    const vertexCount = source.vertexCount;
    const vertexStride = source.vertexStride;
    const requestedSet = patch.channel == null ? undefined : source.uvSets?.find((set) => set.channel === patch.channel);
    const uvOffset = requestedSet?.offset ?? source.uvOffset;
    const uvType = requestedSet?.type ?? source.uvType;
    if (source.synthetic || vertexDataOffset == null || vertexCount == null || vertexStride == null || uvOffset == null || uvType == null) {
      throw new Error(`${patch.meshId}: o parser não preservou offsets suficientes para editar UV com segurança${patch.channel == null ? "." : ` no canal UV#${patch.channel + 1}.`}`);
    }
    if (patch.channel != null && !requestedSet && source.uvChannel !== patch.channel) {
      throw new Error(`${patch.meshId}: UV#${patch.channel + 1} não existe no vertex layout nativo.`);
    }
    if (patch.uvs.length !== vertexCount * 2) throw new Error(`${patch.meshId}: UV possui ${patch.uvs.length / 2} vértices, esperado ${vertexCount}.`);
    if (vertexDataOffset < 0 || vertexDataOffset + vertexCount * vertexStride > data.byteLength) throw new Error(`${patch.meshId}: buffer de vértices fora do RSC7.`);
    for (let i = 0; i < vertexCount; i += 1) {
      const base = vertexDataOffset + i * vertexStride + uvOffset;
      const u = patch.uvs[i * 2];
      const v = patch.uvs[i * 2 + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v)) throw new Error(`${patch.meshId}: UV contém NaN/Infinity.`);
      if (uvType === 1 || uvType === 3) {
        if (base + 4 > data.byteLength) throw new Error(`${patch.meshId}: Half UV fora do buffer.`);
        view.setUint16(base, floatToHalf(u), true);
        view.setUint16(base + 2, floatToHalf(v), true);
      } else if (uvType === 5 || uvType === 6 || uvType === 7) {
        if (base + 8 > data.byteLength) throw new Error(`${patch.meshId}: Float UV fora do buffer.`);
        view.setFloat32(base, u, true);
        view.setFloat32(base + 4, v, true);
      } else {
        throw new Error(`${patch.meshId}: formato de UV ${uvType} ainda não possui encoder seguro.`);
      }
    }
    changedMeshes += 1;
  }
  if (!changedMeshes) throw new Error("Nenhuma UV editável foi encontrada no drawable.");
  return repackRsc7(header, data);
}
