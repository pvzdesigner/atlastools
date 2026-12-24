"use client";

import { useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { Download, FileArchive, Zap, LoaderCircle, UploadCloud } from "lucide-react";
import { downloadBlob, extensionOf, parseUploads, readableBytes } from "@/lib/rage/client";
import { ToolShell } from "./tool-shell";

type OptimizerMode = "map" | "vehicle" | "general";

function modeCopy(mode: OptimizerMode) {
  if (mode === "map") return { title: "MAP OPTIMISER", hint: "Mapas/MLO: mede texturas, reduz imagens soltas grandes e preserva a estrutura do resource." };
  if (mode === "vehicle") return { title: "VEHICLE OPTIMISER", hint: "Veículos: identifica texturas pesadas, imagens soltas e mantém YFT/YTD intactos para segurança." };
  return { title: "RESOURCE OPTIMISER", hint: "Analisa qualquer resource, reduz imagens comuns e gera um relatório de peso por asset." };
}

async function optimizeImage(bytes: Uint8Array, mime: string, maxSide: number, quality: number) {
  const copyBuffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copyBuffer).set(bytes);
  const blob = new Blob([copyBuffer], { type: mime });
  const bitmap = await createImageBitmap(blob);
  const longest = Math.max(bitmap.width, bitmap.height);
  if (longest <= maxSide) { bitmap.close(); return blob; }
  const ratio = maxSide / longest;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) { bitmap.close(); return blob; }
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise<Blob>((resolve) => canvas.toBlob((result) => resolve(result || blob), mime, quality));
}

async function sha256(bytes: Uint8Array) {
  const safe = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  safe.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", safe);
  return Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, "0")).join("");
}

function optimizerRecommendations(mode: OptimizerMode, rage: Array<Record<string, unknown>>, duplicates: Array<{ original: string; duplicate: string; bytes: number }>, maxSide: number) {
  const lines: string[] = [];
  if (duplicates.length) lines.push(`${duplicates.length} arquivo(s) byte-a-byte duplicados encontrados. Revise referências antes de remover.`);
  for (const asset of rage) {
    const file = String(asset.file || "asset");
    const gpuMB = Number(asset.gpuMB || 0);
    const cpuMB = Number(asset.cpuMB || 0);
    if (gpuMB > (mode === "map" ? 80 : 45)) lines.push(`${file}: GPU ${gpuMB.toFixed(2)} MB é alta para ${mode === "map" ? "mapa/MLO" : "resource"}. Priorize texturas grandes.`);
    if (cpuMB > (mode === "vehicle" ? 28 : 60)) lines.push(`${file}: CPU ${cpuMB.toFixed(2)} MB é alta. Revise geometria/LODs no Sollumz/CodeWalker.`);
    const textures = Array.isArray(asset.textures) ? asset.textures as Array<Record<string, unknown>> : [];
    for (const texture of textures) {
      const width = Number(texture.width || 0), height = Number(texture.height || 0), mips = Number(texture.mips || 0), dataMB = Number(texture.dataMB || 0);
      const name = String(texture.name || "texture");
      if (Math.max(width, height) > maxSide) lines.push(`${file} / ${name}: ${width}×${height} acima do alvo ${maxSide}px.`);
      if (mips <= 1 && Math.max(width, height) >= 1024) lines.push(`${file} / ${name}: sem cadeia de mipmaps detectada.`);
      if (dataMB > 12) lines.push(`${file} / ${name}: ${dataMB.toFixed(2)} MB só nesta textura.`);
    }
    const meshes = Number(asset.meshes || 0);
    if (mode === "vehicle" && meshes > 140) lines.push(`${file}: ${meshes} malhas no drawable. Revise partes redundantes e LODs.`);
    if (mode === "map" && meshes > 500) lines.push(`${file}: ${meshes} malhas. Considere separar/LOD/occlusion no pipeline de mapa.`);
  }
  if (!lines.length) lines.push("Nenhum gargalo óbvio foi detectado pelas regras seguras do RageCore.");
  return [...new Set(lines)];
}

export function ResourceOptimizer({ mode, onBack }: { mode: OptimizerMode; onBack: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [activeMode, setActiveMode] = useState<OptimizerMode>(mode);
  const [file, setFile] = useState<File | null>(null);
  const [maxSide, setMaxSide] = useState(2048);
  const [smallLimit, setSmallLimit] = useState(512);
  const [quality, setQuality] = useState(.86);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string[]>([]);
  const copy = useMemo(() => modeCopy(activeMode), [activeMode]);

  const run = async () => {
    if (!file || busy) return;
    setBusy(true);
    setStatus(["Lendo resource…"]);
    try {
      const sourceZip = extensionOf(file.name) === "zip" ? await JSZip.loadAsync(await file.arrayBuffer()) : null;
      const out = new JSZip();
      let originalBytes = 0;
      let outputBytes = 0;
      let optimizedImages = 0;
      let keptFiles = 0;
      const details: Array<Record<string, unknown>> = [];
      const hashes = new Map<string, { name: string; bytes: number }>();
      const duplicates: Array<{ original: string; duplicate: string; bytes: number }> = [];

      const process = async (name: string, bytes: Uint8Array) => {
        originalBytes += bytes.byteLength;
        if (bytes.byteLength <= 64 * 1024 * 1024) {
          try {
            const digest = await sha256(bytes);
            const first = hashes.get(digest);
            if (first) duplicates.push({ original: first.name, duplicate: name, bytes: bytes.byteLength });
            else hashes.set(digest, { name, bytes: bytes.byteLength });
          } catch { /* digest is optional */ }
        }
        const ext = extensionOf(name);
        const mime = ext === "png" ? "image/png" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "";
        if (mime) {
          try {
            const probeBuffer = new ArrayBuffer(bytes.byteLength);
            new Uint8Array(probeBuffer).set(bytes);
            const bitmapProbe = await createImageBitmap(new Blob([probeBuffer], { type: mime }));
            const w = bitmapProbe.width; const h = bitmapProbe.height; bitmapProbe.close();
            if (Math.max(w, h) > Math.max(maxSide, smallLimit)) {
              const result = await optimizeImage(bytes, mime, maxSide, quality);
              out.file(name, result);
              outputBytes += result.size;
              optimizedImages += 1;
              details.push({ name, action: "resized", from: bytes.byteLength, to: result.size, width: w, height: h });
              return;
            }
          } catch { /* preserve below */ }
        }
        const preserved = new Uint8Array(bytes.byteLength); preserved.set(bytes);
        out.file(name, preserved);
        outputBytes += bytes.byteLength;
        keptFiles += 1;
      };

      if (sourceZip) {
        for (const entry of Object.values(sourceZip.files).filter((item) => !item.dir)) {
          const bytes = await entry.async("uint8array");
          await process(entry.name, bytes);
        }
      } else {
        await process(file.name, new Uint8Array(await file.arrayBuffer()));
      }

      let rageReport: Array<Record<string, unknown>> = [];
      try {
        const parsed = await parseUploads([file]);
        rageReport = parsed.assets.map((asset) => ({ file: asset.fileName, kind: asset.kind, cpuMB: Number((asset.cpuBytes / 1024 / 1024).toFixed(2)), gpuMB: Number((asset.gpuBytes / 1024 / 1024).toFixed(2)), textures: asset.textures.map((texture) => ({ name: texture.name, width: texture.width, height: texture.height, format: texture.formatName, mips: texture.mipLevels, dataMB: Number((texture.data.byteLength / 1024 / 1024).toFixed(2)) })), meshes: asset.drawables.reduce((sum, d) => sum + d.meshes.length, 0) }));
      } catch { /* optional analysis */ }

      const recommendations = optimizerRecommendations(activeMode, rageReport, duplicates, maxSide);
      const report = { mode: activeMode, source: file.name, originalBytes, outputBytes, savedBytes: Math.max(0, originalBytes - outputBytes), settings: { maxSide, smallLimit, quality }, optimizedImages, keptFiles, duplicates, recommendations, note: "RAGE binaries (.ytd/.yft/.ydr/.ydd) are analysed but kept byte-identical in safe mode; RageCore never rewrites a proprietary binary unless it has a verified writer.", imageChanges: details, rage: rageReport };
      out.file("RAGECORE_OPTIMIZER_REPORT.json", JSON.stringify(report, null, 2));
      out.file("RAGECORE_OPTIMIZER_ACTIONS.txt", recommendations.map((line, index) => `${index + 1}. ${line}`).join("\r\n"));
      out.file("README_OPTIMIZER.txt", "RageCore Safe Optimiser\r\n\r\nImagens PNG/JPG/WebP grandes são reduzidas de verdade. Binários RAGE são medidos e diagnosticados, mas permanecem byte-idênticos para evitar corrupção silenciosa. O ZIP inclui relatório, duplicados exatos e uma lista objetiva de ações para Sollumz/CodeWalker quando geometria ou YTD precisam de otimização nativa.\r\n");
      const blob = await out.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 7 } });
      if (!(await downloadBlob(blob, `${file.name.replace(/\.[^.]+$/, "")}_atlas_optimized.zip`))) {
        throw new Error("Exportação não concluída. Verifique seus créditos.");
      }
      setStatus([`${optimizedImages} imagem(ns) otimizada(s)`, `${duplicates.length} duplicado(s) exato(s) sinalizado(s)`, `Entrada ${readableBytes(originalBytes)}`, `Saída ${readableBytes(outputBytes)}`, `Economia segura ${readableBytes(Math.max(0, originalBytes - outputBytes))}`]);
    } catch (error) {
      setStatus([error instanceof Error ? error.message : "Falha na otimização."]);
    } finally { setBusy(false); }
  };

  const aside = <div className="vehicle-side"><section><h3>MODO</h3><label className="tool-field">O que você está otimizando?<select value={activeMode} onChange={(e) => setActiveMode(e.target.value as OptimizerMode)}><option value="general">Resource geral</option><option value="vehicle">Veículo</option><option value="map">Mapa / MLO</option></select></label><small className="tool-fineprint">O mesmo motor usa limites e recomendações diferentes para carro, mapa ou resource.</small></section><section><h3>CONFIGURAÇÕES</h3><label className="tool-field">Maior lado da imagem<select value={maxSide} onChange={(e) => setMaxSide(Number(e.target.value))}><option value={4096}>4096 px</option><option value={2048}>2048 px</option><option value={1024}>1024 px</option><option value={512}>512 px</option></select></label><label className="tool-field">Não mexer em imagens até<select value={smallLimit} onChange={(e) => setSmallLimit(Number(e.target.value))}><option value={256}>256 px</option><option value={512}>512 px</option><option value={1024}>1024 px</option></select></label><label className="tool-range">Qualidade JPG/WebP <b>{Math.round(quality * 100)}%</b><input type="range" min="0.55" max="1" step="0.01" value={quality} onChange={(e) => setQuality(Number(e.target.value))} /></label></section><section><h3>EXPORTAR</h3><button className="tool-primary" disabled={!file || busy} onClick={run}>{busy ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />} Exportar otimizado</button><small className="tool-fineprint">Modo seguro: não reescreve YTD/YFT/YDR/YDD. Eles são medidos e listados no relatório para não transformar otimização em corrupção silenciosa.</small>{status.length > 0 && <div className="tool-report">{status.map((line) => <span key={line}>• {line}</span>)}</div>}</section></div>;

  return <ToolShell title={copy.title} badge="SAFE" onBack={onBack} aside={aside}>
    <input ref={inputRef} type="file" accept=".zip,.rpf,.ytd,.ydr,.ydd,.yft,.png,.jpg,.jpeg,.webp" hidden onChange={(event) => { const next = event.target.files?.[0] || null; setFile(next); setStatus([]); event.currentTarget.value = ""; }} />
    <button className="tool-drop-large" onClick={() => inputRef.current?.click()}><UploadCloud size={28} /><strong>{file ? file.name : activeMode === "vehicle" ? "Solte um resource de veículo" : activeMode === "map" ? "Solte um resource de mapa/MLO" : "Solte um resource para medir"}</strong><span>{file ? readableBytes(file.size) : ".ZIP ou assets soltos suportados"}</span><b><Zap size={13} /> {copy.hint}</b></button>
  </ToolShell>;
}
