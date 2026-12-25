"use client";

import { useRef, useState, type InputHTMLAttributes } from "react";
import JSZip from "jszip";
import { AlertTriangle, Download, ExternalLink, FileArchive, FolderOpen, LoaderCircle, Search, UploadCloud, WandSparkles } from "lucide-react";
import { extensionOf, readableBytes } from "@/lib/rage/client";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { makeFxmanifest, STREAM_EXTENSIONS, type ResourceEntry } from "@/lib/resource/files";
import { scanRpf7 } from "@/lib/rage/rpf";
import { unpack } from "@/lib/archive";
import { ToolShell } from "./tool-shell";

const folderAttrs = { webkitdirectory: "", directory: "" } as unknown as InputHTMLAttributes<HTMLInputElement>;
const MAX_LOCAL_BYTES = 420 * 1024 * 1024;
const MAX_NESTING = 5;

type LinkInfo = { title: string; image?: string; description?: string; url: string; downloadUrl?: string; canAutoDownload?: boolean };
type SourceEntry = { path: string; bytes: Uint8Array };
type Collection = { entries: SourceEntry[]; zipArchives: number; rpfArchives: number; warnings: string[] };

function safeResource(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "atlas_vehicle";
}

function findBase(path: string) {
  return path.replace(/\\/g, "/").split("/").pop() || path;
}

function cleanPath(path: string) {
  return path.replace(/\\/g, "/").split("/").filter((part) => part && part !== "." && part !== "..").map((part) => part.replace(/[<>:"|?*\u0000-\u001f]/g, "_")).join("/");
}

function bytesKind(bytes: Uint8Array) {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) return "zip";
  if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x50 && bytes[2] === 0x46 && bytes[3] === 0x37) return "rpf";
  if (bytes.length >= 7 && bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21 && bytes[4] === 0x1a && bytes[5] === 0x07) return "rar";
  if (bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf && bytes[4] === 0x27 && bytes[5] === 0x1c) return "7z";
  return "file";
}

function uniqueStreamName(base: string, seen: Map<string, number>) {
  const lower = base.toLowerCase();
  const count = seen.get(lower) || 0;
  seen.set(lower, count + 1);
  if (!count) return base;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? `${base.slice(0, dot)}_${count}${base.slice(dot)}` : `${base}_${count}`;
}

async function collectEntries(files: File[]): Promise<Collection> {
  const output: SourceEntry[] = [];
  const warnings: string[] = [];
  let zipArchives = 0;
  let rpfArchives = 0;

// O FiveM usa a versão Legacy. Quando o pacote traz Legacy e Enhanced, só a Legacy entra.
  const legacy = (names: string[]) => { const has = (w: string) => names.some((n) => new RegExp("(^|/)[^/]*" + w + "[^/]*/", "i").test(n)); return has("legacy") && has("enhanced") ? (n: string) => !/(^|\/)[^/]*enhanced[^/]*\//i.test(n) || /(^|\/)[^/]*legacy[^/]*\//i.test(n) : () => true; };
  const expand = async (path: string, bytes: Uint8Array, depth: number): Promise<void> => {
    if (depth > MAX_NESTING) { warnings.push(`${path}: muitos pacotes aninhados; nível ignorado.`); return; }
    const ext = extensionOf(path);
    const kind = ext === "zip" || ext === "oiv" ? "zip" : ext === "rpf" ? "rpf" : bytesKind(bytes);
    if (kind === "zip") {
      zipArchives += 1;
      try {
        const zip = await JSZip.loadAsync(bytes);
        const keep = legacy(Object.keys(zip.files));
        for (const entry of Object.values(zip.files)) {
          if (entry.dir || !keep(entry.name)) continue;
          const nested = await entry.async("uint8array");
          await expand(cleanPath(`${path}/${entry.name}`), nested, depth + 1);
        }
      } catch (error) {
        warnings.push(`${findBase(path)}: ZIP/OIV não pôde ser aberto (${error instanceof Error ? error.message : "formato inválido"}).`);
      }
      return;
    }
    if (kind === "rar" || kind === "7z") {
      zipArchives += 1;
      try { const list = await unpack(bytes, kind), keep = legacy(list.map((f) => f.path)); for (const file of list) if (keep(file.path)) await expand(cleanPath(path + "/" + file.path), file.bytes, depth + 1); }
      catch (error) { warnings.push(findBase(path) + ": " + (error instanceof Error ? error.message : "não foi possível abrir")); }
      return;
    }
    if (kind === "rpf") {
      try {
        const result = scanRpf7(bytes, findBase(path));
        rpfArchives += result.archivesScanned;
        warnings.push(...result.warnings);
        for (const file of result.files) output.push({ path: cleanPath(file.path), bytes: file.bytes });
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : `${findBase(path)}: falha ao abrir RPF.`);
      }
      return;
    }
    output.push({ path: cleanPath(path), bytes });
  };

  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await expand(file.webkitRelativePath || file.name, bytes, 0);
  }
  return { entries: output, zipArchives, rpfArchives, warnings: [...new Set(warnings)] };
}

function filenameFromResponse(response: Response) {
  const header = response.headers.get("x-atlas-filename") || "";
  if (header) return header;
  const disposition = response.headers.get("content-disposition") || "";
  return disposition.match(/filename=["']?([^"';]+)["']?/i)?.[1] || "gta5mods_vehicle.zip";
}

export function AddonImporter({ onBack }: { onBack: () => void }) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const [referenceUrl, setReferenceUrl] = useState("");
  const [resourceName, setResourceName] = useState("atlas_vehicle");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null);
  const [linkError, setLinkError] = useState("");
  const [report, setReport] = useState<string[]>([]);
  const [warning, setWarning] = useState("");

  const setFiles = (files: File[]) => {
    setSourceFiles(files); setReport([]); setWarning("");
    const first = files[0];
    if (first && !linkInfo?.title) setResourceName(safeResource(first.name.replace(/\.(zip|oiv|rpf|rar|7z)$/i, "")));
  };

  const inspectLink = async () => {
    if (!referenceUrl.trim() || checking) return;
    setChecking(true); setLinkError(""); setLinkInfo(null);
    try {
      const response = await fetch("/api/gta5mods/inspect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: referenceUrl }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Não foi possível verificar a página.");
      setLinkInfo(data);
      if (data.title) setResourceName(safeResource(String(data.title).replace(/\b(add-on|fivem|gta\s*v|gta5)\b/ig, "")));
    } catch (error) { setLinkError(error instanceof Error ? error.message : "Falha ao verificar o link."); }
    finally { setChecking(false); }
  };

  const assemble = async (files: File[], resourceOverride?: string) => {
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_LOCAL_BYTES) throw new Error("O pacote passa de 420 MB. Divida o mod ou envie apenas o dlc/resource necessário.");
    const collection = await collectEntries(files);
    const resourceId = safeResource(resourceOverride || resourceName);
    const out = new JSZip();
    const root = out.folder(resourceId)!;
    const normalized: ResourceEntry[] = [];
    const duplicateNames = new Map<string, number>();
    let streamed = 0;
    let metas = 0;
    let extras = 0;

    for (const entry of collection.entries) {
      const base = findBase(entry.path);
      const lower = base.toLowerCase();
      const ext = extensionOf(base);
      if (/^fxmanifest\.lua$|^__resource\.lua$/i.test(base) || /\.(log|md|gxt2)$/i.test(base) || /^(content|setup2)\.xml$/i.test(base)) continue;
      let target: string;
      if (STREAM_EXTENSIONS.has(ext)) {
        target = `stream/${uniqueStreamName(base, duplicateNames)}`;
        streamed += 1;
      } else if (lower.endsWith(".meta") || lower.endsWith(".xml")) {
        target = lower; for (let n = 2; normalized.some((item) => item.path === target); n++) target = "data" + n + "/" + lower;
        metas += 1;
      } else if (/\.(lua|js|json|cfg)$/i.test(lower)) {
        target = `config/${base}`;
        extras += 1;
      } else {
        target = `extras/${cleanPath(entry.path)}`;
        extras += 1;
      }
      root.file(target, entry.bytes);
      normalized.push({ path: target, bytes: entry.bytes });
    }

    if (streamed === 0) {
      const archiveWarning = collection.warnings.find((item) => /RAR|7Z|protegido|criptografado/i.test(item));
      throw new Error(archiveWarning || "Nenhum asset FiveM foi encontrado. O pacote precisa conter YFT/YTD/YDR/YDD/YBN/YMAP/YTYP/AWC ou um RPF7 OPEN/NONE.");
    }

    root.file("fxmanifest.lua", makeFxmanifest(normalized, `RageCore · ${resourceId}`));
    root.file("README_RAGECORE.txt", [
      "RageCore GTA5-Mods → FiveM",
      "",
      `Resource: ${resourceId}`,
      `Input files: ${files.length}`,
      `ZIP/OIV opened: ${collection.zipArchives}`,
      `RPF7 opened: ${collection.rpfArchives}`,
      linkInfo?.url || referenceUrl ? `Original page: ${linkInfo?.url || referenceUrl}` : "Original page: not provided",
      linkInfo?.title ? `Original title: ${linkInfo.title}` : "",
      "",
      `Stream assets: ${streamed}`,
      `META/XML: ${metas}`,
      `Extras/config preserved: ${extras}`,
      ...collection.warnings.map((item) => `Warning: ${item}`),
      "",
      `Instalação: coloque a pasta ${resourceId} em resources/ e adicione ensure ${resourceId} no server.cfg.`,
      "Revise os metas e a licença do autor antes de publicar. O RageCore não remove créditos/licenças do mod original.",
    ].filter(Boolean).join("\r\n"));

    const blob = await out.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
    await downloadBlobWithCredits(blob, `${resourceId}_fivem.zip`, "addon");
    setReport([
      `${streamed} assets em ${resourceId}/stream/`,
      `${metas} META/XML`,
      `${collection.rpfArchives} RPF7 extraído(s)`,
      `${extras} extras/config preservados`,
      "fxmanifest.lua criado",
      "resource FiveM baixado",
    ]);
    setWarning(collection.warnings.length ? collection.warnings.slice(0, 3).join(" ") : "");
  };

  const build = async () => {
    if (!sourceFiles.length || busy || downloading) return;
    setBusy(true); setWarning(""); setReport([]);
    try { await assemble(sourceFiles); }
    catch (error) { setReport([error instanceof Error ? error.message : "Falha ao converter os arquivos."]); }
    finally { setBusy(false); }
  };

  const downloadAndConvert = async () => {
    if (!referenceUrl.trim() || downloading || busy) return;
    setDownloading(true); setLinkError(""); setWarning(""); setReport([]);
    try {
      const response = await fetch("/api/gta5mods/download", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: linkInfo?.url || referenceUrl }) });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "O download automático não respondeu corretamente.");
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error("O arquivo baixado veio vazio.");
      const rawName = filenameFromResponse(response);
      const probe = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
      const kind = bytesKind(probe);
      const filename = /\.(zip|oiv|rpf|rar|7z)$/i.test(rawName) ? rawName : `${rawName.replace(/\.[^.]+$/, "")}.${kind === "file" ? "zip" : kind}`;
      const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
      const inferredResource = linkInfo?.title
        ? safeResource(String(linkInfo.title).replace(/\b(add-on|fivem|gta\s*v|gta5)\b/ig, ""))
        : safeResource(filename.replace(/\.(zip|oiv|rpf|rar|7z)$/i, ""));
      setSourceFiles([file]);
      setResourceName(inferredResource);
      if (!linkInfo) void inspectLink();
      await assemble([file], inferredResource);
    } catch (error) {
      setLinkError(error instanceof Error ? error.message : "Falha no download/conversão automática.");
    } finally { setDownloading(false); }
  };

  const aside = <div className="vehicle-side v87-addon-side"><section><h3>SAÍDA</h3><label className="tool-field">Nome do resource<input value={resourceName} onChange={(event) => setResourceName(event.target.value)} /></label><button className="tool-primary" disabled={!sourceFiles.length || busy || downloading} onClick={() => void build()}>{busy ? <LoaderCircle className="spin" size={15}/> : <Download size={15}/>} Gerar do arquivo local</button>{warning && <div className="tool-warning"><AlertTriangle size={14}/> {warning}</div>}{report.length > 0 && <div className="tool-report">{report.map((line) => <span key={line}>✓ {line}</span>)}</div>}<small className="tool-fineprint">ZIP/OIV e RPF7 OPEN/NONE são extraídos automaticamente. RAR/7Z ou RPF oficial criptografado precisam ser extraídos antes.</small></section></div>;

  return <ToolShell title="GTA5-MODS → FIVEM" badge="LIVE" onBack={onBack} aside={aside}>
    <input ref={fileInputRef} type="file" accept=".zip,.oiv,.rpf,.rar,.7z,.yft,.ytd,.ydr,.ydd,.ybn,.ymap,.ytyp,.awc,.meta,.lua,.xml" multiple hidden onChange={(event) => { setFiles(Array.from(event.target.files || [])); event.currentTarget.value = ""; }}/>
    <input ref={folderInputRef} type="file" multiple hidden {...folderAttrs} onChange={(event) => { setFiles(Array.from(event.target.files || [])); event.currentTarget.value = ""; }}/>
    <div className="importer-center importer-gta5mods v87-gta-importer">
      <div className="importer-heading"><h2>Link → addon FiveM</h2><p>Cole a página do veículo. O RageCore tenta baixar o arquivo oficial, abre ZIP/OIV/RPF compatível, encontra stream + metas e entrega uma pasta de resource pronta.</p></div>
      <div className="gta5mods-link-box"><label className="importer-url"><ExternalLink size={15}/><input placeholder="https://www.gta5-mods.com/vehicles/..." value={referenceUrl} onChange={(event) => { setReferenceUrl(event.target.value); setLinkError(""); }}/></label><button className="tool-secondary gta-check" onClick={() => void inspectLink()} disabled={checking || !referenceUrl.trim()}>{checking ? <LoaderCircle className="spin" size={14}/> : <Search size={14}/>} Verificar</button></div>
      <button className="v87-auto-convert" onClick={() => void downloadAndConvert()} disabled={!referenceUrl.trim() || downloading || busy}>{downloading ? <LoaderCircle className="spin" size={18}/> : <WandSparkles size={18}/>}<span><b>{downloading ? "Baixando e montando resource…" : "Baixar + converter automaticamente"}</b><small>Usa o download oficial exposto pela própria página</small></span></button>
      {linkError && <div className="gta-link-error">{linkError}</div>}
      {linkInfo && <div className="gta-mod-card">{linkInfo.image ? <img src={linkInfo.image} alt=""/> : <div className="gta-mod-placeholder"><FileArchive size={28}/></div>}<div><span>GTA5-MODS</span><h3>{linkInfo.title}</h3><p>{linkInfo.description || "Página reconhecida."}</p><a href={linkInfo.url} target="_blank" rel="noreferrer"><ExternalLink size={12}/> Abrir página</a><small>{linkInfo.canAutoDownload ? "Download oficial localizado." : "Download automático não localizado; use o arquivo local se necessário."}</small></div></div>}
      <div className="v87-import-separator"><span>OU USE UM ARQUIVO QUE VOCÊ JÁ BAIXOU</span></div>
      <div className="gta-source-buttons"><button className="tool-drop-large compact" onClick={() => fileInputRef.current?.click()}><UploadCloud size={25}/><strong>{sourceFiles.length ? `${sourceFiles.length} arquivo(s) selecionado(s)` : "Selecionar pacote / arquivos"}</strong><span>{sourceFiles.length === 1 ? `${sourceFiles[0].name} · ${readableBytes(sourceFiles[0].size)}` : "ZIP/OIV/RPF, YFT, YTD, YDR, META…"}</span>{sourceFiles.length > 0 && <b><FileArchive size={12}/> pronto para montar</b>}</button><button className="tool-folder-pick" onClick={() => folderInputRef.current?.click()}><FolderOpen size={17}/><span><strong>Selecionar pasta extraída</strong><small>Fallback para RAR/7Z ou DLC criptografado</small></span></button></div>
      <p className="gta-legal-note">O RageCore usa apenas o link de download que a página oficial disponibiliza. Não contorna login, captcha, proteção, escrow ou RPF criptografado, e preserva os arquivos/licenças do pacote.</p>
    </div>
  </ToolShell>;
}
