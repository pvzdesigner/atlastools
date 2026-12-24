"use client";

import { useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { Archive, CheckCircle2, Download, FileArchive, FileCog, FolderOutput, LoaderCircle, PackageOpen, Search, ShieldAlert, UploadCloud } from "lucide-react";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { rpfFileCategory, scanRpf7, type RpfExtractedFile, type RpfScanResult } from "@/lib/rage/rpf";
import { ToolShell } from "./tool-shell";

const MAX_INPUT_BYTES = 900 * 1024 * 1024;
const META_DATA_FILES: Record<string, string> = {
  "handling.meta": "HANDLING_FILE",
  "vehicles.meta": "VEHICLE_METADATA_FILE",
  "carvariations.meta": "VEHICLE_VARIATION_FILE",
  "carcols.meta": "CARCOLS_FILE",
  "vehiclelayouts.meta": "VEHICLE_LAYOUTS_FILE",
};

function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(2)} GB`;
}

function cleanBaseName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120) || "atlas_dlc";
}

async function loadRpfFromInput(file: File) {
  const lower = file.name.toLowerCase();
  if (file.size > MAX_INPUT_BYTES) throw new Error("O arquivo passa de 900 MB. Para evitar travar o navegador, extraia o dlc.rpf e envie somente ele.");
  if (lower.endsWith(".rpf")) return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  if (!lower.endsWith(".zip")) throw new Error("Envie um dlc.rpf diretamente ou um ZIP contendo o dlc.rpf.");
  const archive = await JSZip.loadAsync(await file.arrayBuffer());
  const candidates = Object.values(archive.files).filter((entry) => !entry.dir && entry.name.toLowerCase().endsWith(".rpf"));
  if (!candidates.length) throw new Error("Não encontrei nenhum arquivo .rpf dentro do ZIP.");
  const preferred = candidates.find((entry) => entry.name.toLowerCase().endsWith("/dlc.rpf") || entry.name.toLowerCase() === "dlc.rpf") || candidates[0];
  const bytes = await preferred.async("uint8array");
  if (bytes.length > MAX_INPUT_BYTES) throw new Error("O dlc.rpf interno passa de 900 MB e pode travar o navegador.");
  return { name: preferred.name.split("/").pop() || "dlc.rpf", bytes };
}

function uniquePath(existing: Set<string>, desired: string) {
  if (!existing.has(desired)) {
    existing.add(desired);
    return desired;
  }
  const slash = desired.lastIndexOf("/");
  const dir = slash >= 0 ? desired.slice(0, slash + 1) : "";
  const file = slash >= 0 ? desired.slice(slash + 1) : desired;
  const dot = file.lastIndexOf(".");
  const stem = dot >= 0 ? file.slice(0, dot) : file;
  const ext = dot >= 0 ? file.slice(dot) : "";
  let index = 2;
  while (existing.has(`${dir}${stem}_${index}${ext}`)) index += 1;
  const result = `${dir}${stem}_${index}${ext}`;
  existing.add(result);
  return result;
}

async function exactZip(result: RpfScanResult) {
  const zip = new JSZip();
  const root = zip.folder("RAGECORE_RPF_EXTRACT")!;
  for (const file of result.files) root.file(file.path, file.bytes);
  root.file("RAGECORE_EXTRACT_REPORT.txt", buildReport(result, false));
  return zip.generateAsync({ type: "blob", compression: "STORE" });
}

function buildFxManifest(files: RpfExtractedFile[], pathMap: Map<RpfExtractedFile, string>) {
  const lines = [
    "fx_version 'cerulean'",
    "game 'gta5'",
    "",
    "-- Gerado automaticamente pelo RageCore DLC.RPF Converter",
    "-- Revise metas específicos antes de publicar o resource.",
    "",
  ];

  const metaFiles: string[] = [];
  for (const file of files) {
    const mapped = pathMap.get(file);
    if (!mapped || !mapped.startsWith("data/") || file.extension !== ".meta") continue;
    metaFiles.push(mapped);
  }
  if (metaFiles.length) {
    lines.push("files {");
    for (const file of metaFiles) lines.push(`  '${file}',`);
    lines.push("}", "");
  }

  for (const file of files) {
    const mapped = pathMap.get(file);
    if (!mapped) continue;
    const base = file.name.toLowerCase();
    const metaType = META_DATA_FILES[base];
    if (metaType) lines.push(`data_file '${metaType}' '${mapped}'`);
  }
  for (const file of files) {
    const mapped = pathMap.get(file);
    if (file.extension === ".ytyp" && mapped) lines.push(`data_file 'DLC_ITYP_REQUEST' '${mapped}'`);
  }
  lines.push("");
  return lines.join("\n");
}

async function fivemZip(result: RpfScanResult) {
  const zip = new JSZip();
  const root = zip.folder("atlas_converted_resource")!;
  const used = new Set<string>();
  const pathMap = new Map<RpfExtractedFile, string>();

  for (const file of result.files) {
    const category = rpfFileCategory(file);
    if (category === "data" && ["content.xml", "setup2.xml"].includes(file.name.toLowerCase())) continue;
    const folder = category === "stream" ? "stream" : category === "data" ? "data" : "extra";
    const mapped = uniquePath(used, `${folder}/${cleanBaseName(file.name)}`);
    root.file(mapped, file.bytes);
    pathMap.set(file, mapped);
  }

  root.file("fxmanifest.lua", buildFxManifest(result.files, pathMap));
  root.file("RAGECORE_CONVERSION_REPORT.txt", buildReport(result, true));
  return zip.generateAsync({ type: "blob", compression: "STORE" });
}

function buildReport(result: RpfScanResult, fivem: boolean) {
  const byExt = new Map<string, number>();
  for (const file of result.files) byExt.set(file.extension || "sem extensão", (byExt.get(file.extension || "sem extensão") || 0) + 1);
  return [
    "RageCore TOOLS · DLC.RPF CONVERTER",
    "================================",
    `Arquivo: ${result.archiveName}`,
    `RPFs lidos: ${result.archivesScanned}`,
    `Entradas analisadas: ${result.entryCount}`,
    `Arquivos extraídos: ${result.files.length}`,
    `Modo: ${fivem ? "Resource FiveM organizado" : "Extração preservando estrutura"}`,
    "",
    "TIPOS",
    ...Array.from(byExt.entries()).sort((a, b) => b[1] - a[1]).map(([ext, count]) => `${ext}: ${count}`),
    "",
    result.warnings.length ? "AVISOS" : "AVISOS: nenhum",
    ...result.warnings.map((warning) => `- ${warning}`),
    "",
    "Observação: o conversor suporta RPF7 OPEN/NONE, padrão comum em DLCs de mods. RPFs oficiais AES/NG não são descriptografados no navegador.",
  ].join("\r\n");
}

export function RpfConverter({ onBack }: { onBack: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [sourceName, setSourceName] = useState("");
  const [sourceSize, setSourceSize] = useState(0);
  const [result, setResult] = useState<RpfScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"exact" | "fivem" | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    if (!result) return { stream: 0, data: 0, other: 0, size: 0 };
    return result.files.reduce((acc, file) => {
      acc[rpfFileCategory(file)] += 1;
      acc.size += file.size;
      return acc;
    }, { stream: 0, data: 0, other: 0, size: 0 });
  }, [result]);

  const visible = useMemo(() => {
    if (!result) return [];
    const term = query.trim().toLowerCase();
    return term ? result.files.filter((file) => `${file.name} ${file.path} ${file.extension}`.toLowerCase().includes(term)) : result.files;
  }, [result, query]);

  const processFile = async (file?: File | null) => {
    if (!file) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const input = await loadRpfFromInput(file);
      const parsed = scanRpf7(input.bytes, input.name);
      if (!parsed.files.length) throw new Error("O RPF foi lido, mas nenhum arquivo interno pôde ser extraído.");
      setSourceName(input.name);
      setSourceSize(input.bytes.length);
      setResult(parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível converter o DLC.");
    } finally {
      setBusy(false);
    }
  };

  const downloadExact = async () => {
    if (!result) return;
    setExporting("exact");
    try {
      const blob = await exactZip(result);
      await downloadBlobWithCredits(blob, `${cleanBaseName(sourceName.replace(/\.rpf$/i, ""))}_atlas_extracted.zip`, "rpfconverter");
    } catch (cause) {
      console.warn("RageCore RPF export blocked:", cause instanceof Error ? cause.message : cause);
    } finally { setExporting(null); }
  };

  const downloadFiveM = async () => {
    if (!result) return;
    setExporting("fivem");
    try {
      const blob = await fivemZip(result);
      await downloadBlobWithCredits(blob, `${cleanBaseName(sourceName.replace(/\.rpf$/i, ""))}_fivem.zip`, "rpfconverter");
    } catch (cause) {
      console.warn("RageCore RPF export blocked:", cause instanceof Error ? cause.message : cause);
    } finally { setExporting(null); }
  };

  const aside = result ? <div className="rpf-aside">
    <section><h3>CONVERSÃO</h3><div className="rpf-summary"><span><FileArchive size={14}/>RPFs</span><b>{result.archivesScanned}</b></div><div className="rpf-summary"><span><FileCog size={14}/>Assets</span><b>{counts.stream}</b></div><div className="rpf-summary"><span><FolderOutput size={14}/>Metas/XML</span><b>{counts.data}</b></div><div className="rpf-summary"><span><Archive size={14}/>Extraído</span><b>{formatBytes(counts.size)}</b></div></section>
    <section><h3>EXPORTAR</h3><button className="tool-primary" disabled={Boolean(exporting)} onClick={() => void downloadFiveM()}>{exporting === "fivem" ? <LoaderCircle className="spin" size={14}/> : <PackageOpen size={14}/>} Gerar resource FiveM</button><button className="tool-secondary" disabled={Boolean(exporting)} onClick={() => void downloadExact()}>{exporting === "exact" ? <LoaderCircle className="spin" size={14}/> : <Download size={14}/>} Extrair estrutura original</button><small className="tool-fineprint">O RageCore entra automaticamente em RPFs internos, como <b>vehicles.rpf</b> e <b>vehiclemods.rpf</b>.</small></section>
    <section><h3>COMPATIBILIDADE</h3><div className="rpf-ok"><CheckCircle2 size={14}/><span>RPF7 OPEN/NONE</span></div><div className="rpf-warn"><ShieldAlert size={14}/><span>AES/NG oficial não é descriptografado</span></div></section>
  </div> : undefined;

  return <ToolShell title="DLC.RPF CONVERTER" badge="NEW" onBack={onBack} aside={aside} status="LOCAL">
    <input ref={inputRef} hidden type="file" accept=".rpf,.zip" onChange={(event) => { void processFile(event.target.files?.[0]); event.currentTarget.value = ""; }} />
    {!result ? <div className="rpf-converter-empty"><button onClick={() => inputRef.current?.click()} disabled={busy}>{busy ? <LoaderCircle className="spin" size={34}/> : <UploadCloud size={34}/>}<strong>{busy ? "Abrindo RPF7 e entrando nos arquivos internos…" : "Converter DLC.RPF"}</strong><span>Envie o <b>dlc.rpf</b> ou um ZIP contendo ele.</span><small>Processamento 100% local no navegador · RPF7 OPEN/NONE · até 900 MB</small></button>{error && <div className="rpf-converter-error">{error}</div>}</div> : <div className="rpf-converter-results">
      <header><div><span>RPF7 CONVERTIDO</span><h2>{sourceName}</h2><p>{formatBytes(sourceSize)} · {result.archivesScanned} RPF(s) · {result.files.length} arquivos recuperados</p></div><button onClick={() => inputRef.current?.click()}>trocar DLC</button></header>
      {result.warnings.length > 0 && <div className="rpf-warning-bar"><ShieldAlert size={15}/><span>{result.warnings.length} arquivo(s) tiveram aviso durante a leitura. O restante foi recuperado normalmente.</span></div>}
      <div className="rpf-search"><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar YFT, YTD, META, arquivo…"/><b>{visible.length}</b></div>
      <div className="rpf-file-list">{visible.slice(0, 1000).map((file, index) => <article key={`${file.path}-${index}`}><span className={`rpf-ext ${rpfFileCategory(file)}`}>{file.extension || "FILE"}</span><div><strong>{file.name}</strong><small>{file.path}</small></div><b>{formatBytes(file.size)}</b></article>)}</div>
    </div>}
  </ToolShell>;
}
