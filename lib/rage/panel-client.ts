"use client";

import type { ParsedAsset } from "./types";
import type { RgbaReplacement } from "./resource-rebuild";

export function parseAsset(name: string, bytes: Uint8Array): Promise<ParsedAsset> {
  return new Promise((res, rej) => { const w = new Worker(new URL("../../workers/rage-parser.worker.ts", import.meta.url), { type: "module" }), t = setTimeout(() => { w.terminate(); rej(new Error(name + ": análise passou de 90 segundos")); }, 90000); const end = () => { clearTimeout(t); w.terminate(); };
    w.onmessage = (e) => { end(); if (e.data.ok) res(e.data.asset); else rej(new Error(name + ": " + e.data.error)); }; w.onerror = () => { end(); rej(new Error(name + ": falha no leitor RAGE")); }; const b = bytes.slice().buffer; w.postMessage({ fileName: name, buffer: b }, [b]); });
}

export function rebuild(file: Uint8Array, items: RgbaReplacement[]): Promise<Uint8Array> {
  return new Promise((res, rej) => { const w = new Worker(new URL("../../workers/ytd-compact.worker.ts", import.meta.url), { type: "module" }); w.onmessage = (e) => { w.terminate(); if (e.data.ok) res(e.data.bytes); else rej(new Error(e.data.error)); }; w.onerror = () => { w.terminate(); rej(new Error("Falha ao reconstruir o YTD")); }; const b = file.slice().buffer; w.postMessage({ file: b, items }, [b]); });
}
