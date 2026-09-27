import type { ParsedTexture } from "./types";

const DXT1 = 0x31545844;
const DXT2 = 0x32545844;
const DXT3 = 0x33545844;
const DXT4 = 0x34545844;
const DXT5 = 0x35545844;

function rgb565(value: number) {
  return [
    Math.round(((value >>> 11) & 31) * (255 / 31)),
    Math.round(((value >>> 5) & 63) * (255 / 63)),
    Math.round((value & 31) * (255 / 31)),
  ] as const;
}

function colorTable(data: Uint8Array, offset: number, forceFourColors: boolean) {
  const color0 = data[offset] | (data[offset + 1] << 8);
  const color1 = data[offset + 2] | (data[offset + 3] << 8);
  const a = rgb565(color0);
  const b = rgb565(color1);
  const colors = [
    [a[0], a[1], a[2], 255],
    [b[0], b[1], b[2], 255],
  ];
  if (color0 > color1 || forceFourColors) {
    colors.push(
      [Math.round((2 * a[0] + b[0]) / 3), Math.round((2 * a[1] + b[1]) / 3), Math.round((2 * a[2] + b[2]) / 3), 255],
      [Math.round((a[0] + 2 * b[0]) / 3), Math.round((a[1] + 2 * b[1]) / 3), Math.round((a[2] + 2 * b[2]) / 3), 255],
    );
  } else {
    colors.push(
      [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2), Math.round((a[2] + b[2]) / 2), 255],
      [0, 0, 0, 0],
    );
  }
  return colors;
}

function writePixel(output: Uint8ClampedArray, width: number, height: number, x: number, y: number, color: number[]) {
  if (x >= width || y >= height) return;
  const target = (y * width + x) * 4;
  output[target] = color[0];
  output[target + 1] = color[1];
  output[target + 2] = color[2];
  output[target + 3] = color[3];
}

function decodeDxt(texture: ParsedTexture) {
  const { width, height, data, format } = texture;
  const output = new Uint8ClampedArray(width * height * 4);
  const blockSize = format === DXT1 ? 8 : 16;
  let blockOffset = 0;
  const blockColumns = Math.max(1, Math.ceil(width / 4));
  const blockRows = Math.max(1, Math.ceil(height / 4));

  for (let blockY = 0; blockY < blockRows; blockY += 1) {
    for (let blockX = 0; blockX < blockColumns; blockX += 1) {
      if (blockOffset + blockSize > data.length) break;
      const colorOffset = blockOffset + (format === DXT1 ? 0 : 8);
      const colors = colorTable(data, colorOffset, format !== DXT1);
      const colorBits =
        data[colorOffset + 4] |
        (data[colorOffset + 5] << 8) |
        (data[colorOffset + 6] << 16) |
        (data[colorOffset + 7] << 24);

      let alphaBits = 0n;
      let alphaTable: number[] | undefined;
      if (format === DXT5 || format === DXT4) {
        const a0 = data[blockOffset];
        const a1 = data[blockOffset + 1];
        alphaTable = [a0, a1];
        if (a0 > a1) {
          for (let i = 1; i <= 6; i += 1) alphaTable.push(Math.round(((7 - i) * a0 + i * a1) / 7));
        } else {
          for (let i = 1; i <= 4; i += 1) alphaTable.push(Math.round(((5 - i) * a0 + i * a1) / 5));
          alphaTable.push(0, 255);
        }
        for (let i = 0; i < 6; i += 1) alphaBits |= BigInt(data[blockOffset + 2 + i]) << BigInt(i * 8);
      }

      for (let pixel = 0; pixel < 16; pixel += 1) {
        const color = [...colors[(colorBits >>> (pixel * 2)) & 3]];
        if (format === DXT3 || format === DXT2) {
          const alphaByte = data[blockOffset + Math.floor(pixel / 2)];
          const nibble = pixel % 2 === 0 ? alphaByte & 0xf : alphaByte >>> 4;
          color[3] = nibble * 17;
        } else if (alphaTable) {
          color[3] = alphaTable[Number((alphaBits >> BigInt(pixel * 3)) & 7n)];
        }
        const x = blockX * 4 + (pixel % 4);
        const y = blockY * 4 + Math.floor(pixel / 4);
        writePixel(output, width, height, x, y, color);
      }
      blockOffset += blockSize;
    }
  }
  return output;
}

export function decodeTexture(texture: ParsedTexture) {
  if ([DXT1, DXT2, DXT3, DXT4, DXT5].includes(texture.format)) return decodeDxt(texture);
  const { width, height, data, format } = texture;
  const output = new Uint8ClampedArray(width * height * 4);
  let source = 0;
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const target = pixel * 4;
    if (format === 21 || format === 22) {
      output[target] = data[source + 2];
      output[target + 1] = data[source + 1];
      output[target + 2] = data[source];
      output[target + 3] = format === 21 ? data[source + 3] : 255;
      source += 4;
    } else if (format === 32 || format === 33) {
      output[target] = data[source];
      output[target + 1] = data[source + 1];
      output[target + 2] = data[source + 2];
      output[target + 3] = format === 32 ? data[source + 3] : 255;
      source += 4;
    } else if (format === 20) {
      output[target] = data[source + 2];
      output[target + 1] = data[source + 1];
      output[target + 2] = data[source];
      output[target + 3] = 255;
      source += 3;
    } else if (format === 23 || format === 25 || format === 26) {
      const value = data[source] | (data[source + 1] << 8);
      if (format === 23) {
        output[target] = Math.round(((value >>> 11) & 31) * (255 / 31));
        output[target + 1] = Math.round(((value >>> 5) & 63) * (255 / 63));
        output[target + 2] = Math.round((value & 31) * (255 / 31));
        output[target + 3] = 255;
      } else if (format === 25) {
        output[target] = Math.round(((value >>> 10) & 31) * (255 / 31));
        output[target + 1] = Math.round(((value >>> 5) & 31) * (255 / 31));
        output[target + 2] = Math.round((value & 31) * (255 / 31));
        output[target + 3] = value & 0x8000 ? 255 : 0;
      } else {
        output[target] = ((value >>> 8) & 15) * 17;
        output[target + 1] = ((value >>> 4) & 15) * 17;
        output[target + 2] = (value & 15) * 17;
        output[target + 3] = ((value >>> 12) & 15) * 17;
      }
      source += 2;
    } else if (format === 50) {
      output[target] = output[target + 1] = output[target + 2] = data[source];
      output[target + 3] = 255;
      source += 1;
    } else if (format === 51) {
      output[target] = output[target + 1] = output[target + 2] = data[source];
      output[target + 3] = data[source + 1];
      source += 2;
    } else {
      output[target] = 255;
      output[target + 1] = 76;
      output[target + 2] = 76;
      output[target + 3] = 255;
    }
  }
  return output;
}

function setFourCc(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

export function createDds(texture: ParsedTexture) {
  const header = new ArrayBuffer(128);
  const bytes = new Uint8Array(header);
  const view = new DataView(header);
  bytes.set([0x44, 0x44, 0x53, 0x20], 0);
  view.setUint32(4, 124, true);
  const compressed = [DXT1, DXT2, DXT3, DXT4, DXT5].includes(texture.format);
  view.setUint32(8, 0x1 | 0x2 | 0x4 | 0x1000 | (compressed ? 0x80000 : 0x8) | (texture.mipLevels > 1 ? 0x20000 : 0), true);
  view.setUint32(12, texture.height, true);
  view.setUint32(16, texture.width, true);
  view.setUint32(20, compressed ? texture.data.length : texture.stride, true);
  view.setUint32(28, texture.mipLevels, true);
  view.setUint32(76, 32, true);
  if (compressed) {
    view.setUint32(80, 0x4, true);
    setFourCc(view, 84, texture.format);
  } else {
    view.setUint32(80, texture.format === 22 || texture.format === 33 ? 0x40 : 0x41, true);
    view.setUint32(88, 32, true);
    if (texture.format === 32 || texture.format === 33) {
      view.setUint32(92, 0x000000ff, true);
      view.setUint32(96, 0x0000ff00, true);
      view.setUint32(100, 0x00ff0000, true);
    } else {
      view.setUint32(92, 0x00ff0000, true);
      view.setUint32(96, 0x0000ff00, true);
      view.setUint32(100, 0x000000ff, true);
    }
    view.setUint32(104, texture.format === 22 || texture.format === 33 ? 0 : 0xff000000, true);
  }
  view.setUint32(108, 0x1000 | (texture.mipLevels > 1 ? 0x8 | 0x400000 : 0), true);
  const output = new Uint8Array(128 + texture.data.length);
  output.set(bytes, 0);
  output.set(texture.data, 128);
  return output;
}
