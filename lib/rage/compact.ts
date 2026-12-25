import { locateYtdTextures, openRsc7, rebuildYtd, repackRsc7, sizeFromFlag, type RgbaReplacement } from "./resource-rebuild";

const CLASSES: [number, number, (n: number) => number][] = [[16, 1, (n) => n << 4], [8, 3, (n) => n << 5], [4, 15, (n) => n << 7], [2, 63, (n) => n << 11], [1, 127, (n) => n << 17]];
type Page = { mult: number; used: number; items: { i: number; at: number }[] };

/** Reorganiza as texturas em páginas do tamanho certo. Sem isso, reduzir uma textura não reduz a memória do YTD. */
export function compactYtd(file: Uint8Array): Uint8Array {
  const { data, cpuSize, header } = openRsc7(file), tex = locateYtdTextures(data, cpuSize);
  if (!tex.length) return file;
  // Duas entradas podem apontar para os mesmos pixels: elas continuam compartilhando.
  const uniq = [...new Map(tex.map((t) => [t.pixelData, t])).values()].map((t) => ({ at: t.pixelData, size: Math.max(...tex.filter((x) => x.pixelData === t.pixelData).map((x) => x.allocation)) })).sort((a, b) => b.size - a.size);
  const hv = new DataView(header.buffer, header.byteOffset, header.byteLength), old = hv.getUint32(12, true);
  let best: { flag: number; size: number; pages: Page[]; unit: number } | null = null;
  for (let shift = 0; shift <= 15; shift++) {
    const unit = 0x2000 * 2 ** shift, pages: Page[] = [], left = CLASSES.map((c) => c[1]);
    let ok = true;
    for (let i = 0; i < uniq.length && ok; i++) {
      const need = uniq[i].size, p = pages.filter((q) => q.mult * unit - q.used >= need).sort((a, b) => a.mult * unit - a.used - (b.mult * unit - b.used))[0];
      if (p) { p.items.push({ i, at: p.used }); p.used = Math.ceil((p.used + need) / 256) * 256; continue; }
      let c = CLASSES.length - 1; while (c >= 0 && (CLASSES[c][0] * unit < need || !left[c])) c--;
      if (c < 0) { ok = false; break; } left[c]--; pages.push({ mult: CLASSES[c][0], used: Math.ceil(need / 256) * 256, items: [{ i, at: 0 }] });
    }
    if (!ok || pages.length > 120) continue;
    const flag = ((old & 0xf0000000) | shift | CLASSES.reduce((a, c) => a | c[2](pages.filter((p) => p.mult === c[0]).length), 0)) >>> 0, size = sizeFromFlag(flag);
    if (!best || size < best.size) best = { flag, size, pages, unit };
  }
  if (!best || best.size > sizeFromFlag(old)) return file;
  const out = new Uint8Array(cpuSize + best.size); out.set(data.subarray(0, cpuSize)); const v = new DataView(out.buffer);
  const moved = new Map<number, number>(); let base = 0;
  for (const p of best.pages.sort((a, b) => b.mult - a.mult)) { for (const it of p.items) { const s = uniq[it.i]; out.set(data.subarray(s.at, s.at + s.size), cpuSize + base + it.at); moved.set(s.at, base + it.at); } base += p.mult * best.unit; }
  for (const t of tex) v.setUint32(t.descriptor + 112, (0x60000000 | moved.get(t.pixelData)!) >>> 0, true);
  hv.setUint32(12, best.flag, true);
  return repackRsc7(header, out);
}
export function replaceTextures(file: Uint8Array, r: RgbaReplacement[]) { return compactYtd(rebuildYtd(file, r)); }
