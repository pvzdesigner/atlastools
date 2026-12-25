/** Abre RAR e 7Z com o 7-Zip em WebAssembly. Carregado só quando um desses formatos aparece. */
export async function unpack(bytes: Uint8Array, ext: "rar" | "7z"): Promise<{ path: string; bytes: Uint8Array }[]> {
  const { default: SevenZip } = await import("7z-wasm");
  const log: string[] = [], z = await SevenZip({ locateFile: () => "/7zz.wasm", print: (s: string) => void log.push(s), printErr: (s: string) => void log.push(s) });
  const name = "in." + ext, f = z.FS.open(name, "w+"); z.FS.write(f, bytes, 0, bytes.length); z.FS.close(f); z.FS.mkdir("out");
  z.callMain(["x", name, "-oout", "-y", "-p-"]);
  const out: { path: string; bytes: Uint8Array }[] = [];
  const walk = (dir: string, rel: string) => { for (const n of z.FS.readdir(dir)) { if (n === "." || n === "..") continue; const p = dir + "/" + n, q = rel ? rel + "/" + n : n; if (z.FS.isDir(z.FS.stat(p).mode)) walk(p, q); else out.push({ path: q, bytes: z.FS.readFile(p) as Uint8Array }); } };
  walk("out", "");
  if (!out.length) throw new Error(log.some((l) => /password|encrypted/i.test(l)) ? "o pacote tem senha." : "o pacote " + ext.toUpperCase() + " está danificado ou vazio.");
  return out;
}
