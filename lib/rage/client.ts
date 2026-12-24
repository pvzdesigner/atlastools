"use client";

import { downloadBlobWithCredits } from "@/lib/credits/client";

import { baseName, collectResourceEntries } from "@/lib/resource/files";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import type { ParsedAsset } from "./types";

const ACCEPTED = new Set(["ytd", "ydd", "yft", "ydr"]);

export function extensionOf(name: string) {
  return name.split(".").pop()?.toLowerCase() || "";
}

export function readableBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

export async function downloadBlob(blob: Blob, name: string) {
  try {
    await downloadBlobWithCredits(blob, name);
    return true;
  } catch (error) {
    console.warn("RageCore export blocked:", error instanceof Error ? error.message : error);
    return false;
  }
}

type ParserWorkerResponse = { ok: true; asset: ParsedAsset } | { ok: false; error: string };

export async function parseRageFile(file: File): Promise<ParsedAsset> {
  if (file.size > 512 * 1024 * 1024) throw new Error("Arquivo maior que 512 MB.");
  const buffer = await file.arrayBuffer();
  return new Promise<ParsedAsset>((resolve, reject) => {
    const worker = new Worker(new URL("../../workers/rage-parser.worker.ts", import.meta.url), {
      type: "module",
      name: "atlas-toolkit-parser",
    });
    const timeoutMs = Math.min(90_000, 30_000 + Math.ceil(file.size / (10 * 1024 * 1024)) * 2_000);
    const timer = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("O asset demorou demais para ser analisado e foi interrompido."));
    }, timeoutMs);
    worker.addEventListener("message", (event: MessageEvent<ParserWorkerResponse>) => {
      window.clearTimeout(timer);
      worker.terminate();
      if (event.data.ok) resolve(event.data.asset);
      else reject(new Error(event.data.error));
    }, { once: true });
    worker.addEventListener("error", () => {
      window.clearTimeout(timer);
      worker.terminate();
      reject(new Error("Falha no analisador RAGE isolado."));
    }, { once: true });
    worker.postMessage({ fileName: file.name, buffer }, [buffer]);
  });
}

export async function expandRageUploads(files: File[]) {
  const output: File[] = [];
  for (const file of files) {
    const ext = extensionOf(file.name);
    if (ACCEPTED.has(ext)) {
      output.push(file);
      continue;
    }
    if (!["zip", "oiv", "rpf"].includes(ext)) continue;
    const entries = await collectResourceEntries([file]);
    const accepted = entries.filter((entry) => ACCEPTED.has(extensionOf(entry.path))).slice(0, 600);
    for (const entry of accepted) {
      // Copy into an owned ArrayBuffer so it can be transferred to the parser
      // worker without detaching the resource-entry buffer used by exporters.
      const bytes = new Uint8Array(entry.bytes.byteLength); bytes.set(entry.bytes);
      output.push(new File([bytes.buffer], baseName(entry.path)));
    }
  }
  return output;
}

export async function parseUploads(files: File[]) {
  void saveUploadedFiles(files, "workspace").catch(() => undefined);
  const expanded = await expandRageUploads(files);
  const outcomes: Array<{ asset?: ParsedAsset; error?: string }> = new Array(expanded.length);
  let cursor = 0;
  const largeBatch = expanded.some((file) => file.size > 96 * 1024 * 1024);
  const hardware = typeof navigator === "undefined" ? 2 : Math.max(2, navigator.hardwareConcurrency || 2);
  const concurrency = largeBatch ? 1 : Math.min(3, hardware - 1, Math.max(1, expanded.length));
  const run = async () => {
    while (cursor < expanded.length) {
      const index = cursor++;
      const file = expanded[index];
      try {
        outcomes[index] = { asset: await parseRageFile(file) };
      } catch (error) {
        outcomes[index] = { error: `${file.name}: ${error instanceof Error ? error.message : "erro"}` };
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => run()));
  const assets = outcomes.flatMap((outcome) => outcome.asset ? [outcome.asset] : []);
  const errors = outcomes.flatMap((outcome) => outcome.error ? [outcome.error] : []);
  return { assets, expanded, errors };
}
