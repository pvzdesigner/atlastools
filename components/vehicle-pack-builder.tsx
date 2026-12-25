"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  AlertTriangle,
  CarFront,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileArchive,
  LoaderCircle,
  PackageOpen,
  Search,
  UploadCloud,
} from "lucide-react";

import { ModelPreview } from "./model-preview";
import { ToolShell } from "./tool-shell";
import { useAtlasLanguage } from "./language-provider";
import { parseRageFile, readableBytes } from "@/lib/rage/client";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import {
  baseName,
  collectResourceEntriesFromMemory,
  extOf,
  safeResourceName,
  type ResourceEntry,
} from "@/lib/resource/files";
import { downloadBlobWithCredits } from "@/lib/credits/client";

const ACCEPTED = new Set(["yft", "ytd", "meta", "xml"]);
const STREAM_EXTS = new Set(["yft", "ytd"]);
const PAGE_SIZE = 24;

const META_TYPES: Record<string, string> = {
  "vehicles.meta": "VEHICLE_METADATA_FILE",
  "carvariations.meta": "VEHICLE_VARIATION_FILE",
  "carcols.meta": "CARCOLS_FILE",
  "handling.meta": "HANDLING_FILE",
  "vehiclelayouts.meta": "VEHICLE_LAYOUTS_FILE",
  "contentunlocks.meta": "CONTENT_UNLOCKING_META_FILE",
  "dlctext.meta": "DLC_TEXT_FILE",
};

type ImportedFile = {
  id: string;
  source: string;
  path: string;
  file: File;
  ext: string;
};

type VehicleGroup = {
  key: string;
  source: string;
  model: string;
  yfts: ImportedFile[];
  hiYfts: ImportedFile[];
  ytds: ImportedFile[];
};

type VehiclePreviewData = {
  meshes: ParsedMesh[];
  textures: ParsedTexture[];
  warnings: string[];
  triangles: number;
  fileName: string;
};

function cleanSourceName(name: string) {
  return safeResourceName(name.replace(/\.(zip|oiv|rpf)$/i, "")) || "pack";
}

function normalizeVehicleStem(value: string) {
  return value
    .replace(/\.[^.]+$/, "")
    .replace(/\+hi$/i, "")
    .replace(/_hi$/i, "")
    .replace(/-hi$/i, "")
    .toLowerCase();
}

function isHiFile(fileName: string) {
  const stem = fileName.replace(/\.[^.]+$/, "");
  return /(?:_hi|-hi|\+hi)$/i.test(stem);
}

function groupVehicleFiles(files: ImportedFile[]) {
  const groups = new Map<string, VehicleGroup>();

  const ensureGroup = (entry: ImportedFile) => {
    const model = normalizeVehicleStem(baseName(entry.path));
    const key = `${entry.source}|${model}`;
    const current: VehicleGroup = groups.get(key) ?? {
      key,
      source: entry.source,
      model,
      yfts: [],
      hiYfts: [],
      ytds: [],
    };
    groups.set(key, current);
    return current;
  };

  for (const entry of files) {
    if (entry.ext === "yft") {
      const group = ensureGroup(entry);
      if (isHiFile(entry.file.name)) group.hiYfts.push(entry);
      else group.yfts.push(entry);
    }
  }

  for (const entry of files) {
    if (entry.ext !== "ytd") continue;
    const stem = normalizeVehicleStem(baseName(entry.path));
    const exact = groups.get(`${entry.source}|${stem}`);
    if (exact) {
      exact.ytds.push(entry);
      continue;
    }
    // Some resources place the YTD in another directory while keeping the same
    // source archive. If only one vehicle exists in that source, it is safe to pair.
    const sameSource = [...groups.values()].filter((group) => group.source === entry.source);
    if (sameSource.length === 1) sameSource[0].ytds.push(entry);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      yfts: group.yfts.sort((a, b) => a.file.name.localeCompare(b.file.name)),
      hiYfts: group.hiYfts.sort((a, b) => a.file.name.localeCompare(b.file.name)),
      ytds: group.ytds.sort((a, b) => a.file.name.localeCompare(b.file.name)),
    }))
    .sort((a, b) => `${a.source}-${a.model}`.localeCompare(`${b.source}-${b.model}`));
}

function groupStatus(group: VehicleGroup) {
  if (!group.yfts.length && !group.hiYfts.length) return "missing-yft" as const;
  if (!group.ytds.length) return "missing-ytd" as const;
  return "complete" as const;
}

function shortFileName(value: string, max = 42) {
  return value.length <= max ? value : `${value.slice(0, max - 10)}…${value.slice(-9)}`;
}

function uniqueOutputName(source: string, original: string, used: Set<string>) {
  const cleanOriginal = baseName(original);
  const lower = cleanOriginal.toLowerCase();
  if (!used.has(lower)) {
    used.add(lower);
    return cleanOriginal;
  }
  const dot = cleanOriginal.lastIndexOf(".");
  const stem = dot >= 0 ? cleanOriginal.slice(0, dot) : cleanOriginal;
  const ext = dot >= 0 ? cleanOriginal.slice(dot) : "";
  let candidate = `${safeResourceName(source)}_${stem}${ext}`;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${safeResourceName(source)}_${stem}_${suffix++}${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

function makeVehiclePackFxmanifest(metaOutputs: Array<{ output: string; original: string }>, description: string) {
  const typed = metaOutputs.flatMap((item) => {
    const type = META_TYPES[baseName(item.original).toLowerCase()];
    return type ? [{ ...item, type }] : [];
  });
  const xml = metaOutputs.filter((item) => item.output.toLowerCase().endsWith(".xml"));
  const declared = [...typed.map((item) => item.output), ...xml.map((item) => item.output)]
    .filter((value, index, list) => list.indexOf(value) === index);
  const lines = [
    "fx_version 'cerulean'",
    "game 'gta5'",
    "lua54 'yes'",
    "",
    "author 'RageCore FiveM Tools'",
    `description '${description.replace(/'/g, "").slice(0, 100)}'`,
  ];
  if (declared.length) {
    lines.push("", "files {");
    declared.forEach((file) => lines.push(`  '${file}',`));
    lines.push("}");
  }
  typed.forEach((item) => lines.push("", `data_file '${item.type}' '${item.output}'`));
  return `${lines.join("\n")}\n`;
}

export function VehiclePackBuilder({ onBack }: { onBack: () => void }) {
  const { language } = useAtlasLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const geometryCacheRef = useRef(new Map<string, { meshes: ParsedMesh[]; textures: ParsedTexture[]; warnings: string[] }>());
  const textureCacheRef = useRef(new Map<string, { textures: ParsedTexture[]; warnings: string[] }>());
  const loadTokenRef = useRef(0);

  const [entries, setEntries] = useState<ImportedFile[]>([]);
  const [resourceName, setResourceName] = useState("atlas_vehicle_pack");
  const [selectedKey, setSelectedKey] = useState("");
  const [textureVariant, setTextureVariant] = useState(0);
  const [detailMode, setDetailMode] = useState<"base" | "hi">("base");
  const [preview, setPreview] = useState<VehiclePreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState(0);
  const [buildError, setBuildError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "complete" | "missing">("all");
  const [page, setPage] = useState(0);

  const groups = useMemo(() => groupVehicleFiles(entries), [entries]);
  const selected = useMemo(() => groups.find((group) => group.key === selectedKey) || null, [groups, selectedKey]);
  const totalBytes = useMemo(() => entries.reduce((sum, entry) => sum + entry.file.size, 0), [entries]);
  const completeCount = useMemo(() => groups.filter((group) => groupStatus(group) === "complete").length, [groups]);
  const incompleteCount = groups.length - completeCount;
  const yftCount = entries.filter((entry) => entry.ext === "yft").length;
  const ytdCount = entries.filter((entry) => entry.ext === "ytd").length;
  const metaCount = entries.filter((entry) => entry.ext === "meta" || entry.ext === "xml").length;

  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return groups.filter((group) => {
      const status = groupStatus(group);
      if (statusFilter === "complete" && status !== "complete") return false;
      if (statusFilter === "missing" && status === "complete") return false;
      if (!query) return true;
      return `${group.model} ${group.source} ${group.yfts.map((item) => item.file.name).join(" ")} ${group.hiYfts.map((item) => item.file.name).join(" ")} ${group.ytds.map((item) => item.file.name).join(" ")}`.toLowerCase().includes(query);
    });
  }, [groups, search, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredGroups.length / PAGE_SIZE));
  const visibleGroups = filteredGroups.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => { setPage(0); }, [search, statusFilter]);
  useEffect(() => { if (page >= pageCount) setPage(Math.max(0, pageCount - 1)); }, [page, pageCount]);

  useEffect(() => {
    if (!groups.length) {
      setSelectedKey("");
      return;
    }
    if (!groups.some((group) => group.key === selectedKey)) {
      const first = groups.find((group) => groupStatus(group) === "complete") || groups[0];
      setSelectedKey(first.key);
    }
  }, [groups, selectedKey]);

  useEffect(() => {
    if (!selected) return;
    setTextureVariant(0);
    setDetailMode(selected.yfts.length ? "base" : "hi");
  }, [selected?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const importFiles = useCallback(async (files: FileList | File[]) => {
    const incoming = Array.from(files);
    if (!incoming.length || importing) return;
    setImporting(true);
    setImportError("");
    setPreview(null);
    setPreviewError("");
    try {
      const next: ImportedFile[] = [];
      let sequence = 0;
      for (const sourceFile of incoming) {
        const sourceExt = extOf(sourceFile.name);
        const source = ["zip", "oiv", "rpf"].includes(sourceExt) ? cleanSourceName(sourceFile.name) : "arquivos_soltos";
        let sourceBytes: Uint8Array;
        try {
          sourceBytes = new Uint8Array(await sourceFile.arrayBuffer());
        } catch (error) {
          const detail = error instanceof Error ? ` ${error.message}` : "";
          throw new Error(`${sourceFile.name}: não foi possível ler o arquivo selecionado.${detail}`);
        }
        const extracted = await collectResourceEntriesFromMemory([{
          name: sourceFile.name,
          path: sourceFile.webkitRelativePath || sourceFile.name,
          bytes: sourceBytes,
        }]);
        for (const entry of extracted) {
          const ext = extOf(entry.path);
          if (!ACCEPTED.has(ext)) continue;
          const copy = new Uint8Array(entry.bytes.byteLength);
          copy.set(entry.bytes);
          next.push({
            id: `${source}_${sequence++}_${entry.path.toLowerCase()}`,
            source,
            path: entry.path,
            file: new File([copy.buffer], baseName(entry.path), { type: "application/octet-stream" }),
            ext,
          });
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      if (!next.some((entry) => entry.ext === "yft")) throw new Error("Nenhum YFT de veículo foi encontrado no pacote.");
      geometryCacheRef.current.clear();
      textureCacheRef.current.clear();
      setEntries(next);
      setResourceName(safeResourceName(incoming.length === 1 ? cleanSourceName(incoming[0].name) : "atlas_vehicle_pack"));
      const builtGroups = groupVehicleFiles(next);
      const first = builtGroups.find((group) => groupStatus(group) === "complete") || builtGroups[0];
      setSelectedKey(first?.key || "");
    } catch (error) {
      setEntries([]);
      setImportError(error instanceof Error ? error.message : "Falha ao abrir o pacote de veículos.");
    } finally {
      setImporting(false);
    }
  }, [importing]);

  useEffect(() => {
    if (!selected) {
      setPreview(null);
      return;
    }
    const requestedYft = detailMode === "hi" ? selected.hiYfts[0] : selected.yfts[0];
    const yft = requestedYft || selected.yfts[0] || selected.hiYfts[0];
    if (!yft) {
      setPreview(null);
      setPreviewError("Este grupo não possui YFT para montar o veículo 3D.");
      return;
    }
    const ytd = selected.ytds[Math.min(textureVariant, Math.max(0, selected.ytds.length - 1))];
    const token = ++loadTokenRef.current;
    setPreviewLoading(true);
    setPreviewError("");
    setPreview(null);

    void (async () => {
      try {
        let geometry = geometryCacheRef.current.get(yft.id);
        if (!geometry) {
          const asset = await parseRageFile(yft.file);
          const allMeshes = asset.drawables.flatMap((drawable) => drawable.meshes)
            .filter((mesh) => mesh.positions.length >= 9 && mesh.indices.length >= 3);
          if (!allMeshes.length) throw new Error("O YFT foi lido, mas nenhuma malha renderizável foi encontrada.");
          const lod0 = allMeshes.filter((mesh) => mesh.lod === 0);
          // Vehicle preview follows the Vehicle Editor strategy: render only LOD 0.
          // Lower LODs remain in the exported files but are not sent to WebGL at the
          // same time, avoiding duplicated geometry and large GPU spikes.
          const meshes = lod0.length ? lod0 : allMeshes;
          geometry = { meshes, textures: asset.textures, warnings: asset.warnings };
          geometryCacheRef.current.set(yft.id, geometry);
          while (geometryCacheRef.current.size > 4) geometryCacheRef.current.delete(geometryCacheRef.current.keys().next().value as string);
        }

        let textures = [...geometry.textures];
        const warnings = [...geometry.warnings];
        if (ytd) {
          let textureData = textureCacheRef.current.get(ytd.id);
          if (!textureData) {
            try {
              const asset = await parseRageFile(ytd.file);
              textureData = { textures: asset.textures, warnings: asset.warnings };
              textureCacheRef.current.set(ytd.id, textureData);
              while (textureCacheRef.current.size > 6) textureCacheRef.current.delete(textureCacheRef.current.keys().next().value as string);
            } catch (error) {
              textureData = { textures: [], warnings: [`${ytd.file.name}: ${error instanceof Error ? error.message : "falha ao ler YTD"}`] };
            }
          }
          const byName = new Map<string, ParsedTexture>();
          [...textures, ...textureData.textures].forEach((texture) => byName.set(texture.name.toLowerCase(), texture));
          textures = [...byName.values()];
          warnings.push(...textureData.warnings);
        }

        if (token !== loadTokenRef.current) return;
        const triangles = geometry.meshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
        setPreview({ meshes: geometry.meshes, textures, warnings, triangles, fileName: yft.file.name });
      } catch (error) {
        if (token !== loadTokenRef.current) return;
        setPreviewError(error instanceof Error ? error.message : "Não foi possível montar o preview 3D deste veículo.");
      } finally {
        if (token === loadTokenRef.current) setPreviewLoading(false);
      }
    })();
  }, [selected, detailMode, textureVariant]);

  const streamCollisions = useMemo(() => {
    const map = new Map<string, ImportedFile[]>();
    for (const entry of entries.filter((item) => STREAM_EXTS.has(item.ext))) {
      const key = baseName(entry.path).toLowerCase();
      const list = map.get(key) || [];
      list.push(entry);
      map.set(key, list);
    }
    return [...map.entries()].filter(([, list]) => new Set(list.map((item) => item.file.size)).size > 1);
  }, [entries]);

  const build = async () => {
    if (!entries.length || building) return;
    if (streamCollisions.length) {
      setBuildError(`Existem ${streamCollisions.length} conflito(s) de nome em YFT/YTD. Um único resource FiveM não pode streamar dois arquivos diferentes com o mesmo nome.`);
      return;
    }
    setBuilding(true);
    setBuildProgress(1);
    setBuildError("");
    try {
      const zip = new JSZip();
      const streamFolder = zip.folder("stream");
      if (!streamFolder) throw new Error("Não foi possível criar a pasta stream.");
      const seen = new Set<string>();
      const streamFiles = entries.filter((entry) => STREAM_EXTS.has(entry.ext));
      for (let index = 0; index < streamFiles.length; index += 1) {
        const entry = streamFiles[index];
        const fileName = baseName(entry.path);
        const key = fileName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        streamFolder.file(fileName, entry.file, { compression: "STORE" });
        if (index % 12 === 0) {
          setBuildProgress(Math.max(2, Math.round((index / Math.max(1, streamFiles.length)) * 68)));
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }

      const metaEntries = entries.filter((entry) => entry.ext === "meta" || entry.ext === "xml");
      const usedMetaNames = new Set<string>();
      const metaOutputs: Array<{ output: string; original: string }> = [];
      for (let index = 0; index < metaEntries.length; index += 1) {
        const entry = metaEntries[index];
        const output = uniqueOutputName(entry.source, entry.path, usedMetaNames);
        const bytes = new Uint8Array(await entry.file.arrayBuffer());
        zip.file(output, bytes, { compression: "DEFLATE", compressionOptions: { level: 5 } });
        metaOutputs.push({ output, original: entry.path });
      }

      const safe = safeResourceName(resourceName);
      zip.file("fxmanifest.lua", makeVehiclePackFxmanifest(metaOutputs, `${safe} - RageCore Vehicle Pack`));
      zip.file("atlas_vehicle_manifest.json", JSON.stringify({
        version: 1,
        resource: safe,
        generatedAt: new Date().toISOString(),
        stats: { vehicles: groups.length, complete: completeCount, incomplete: incompleteCount, yft: yftCount, ytd: ytdCount, meta: metaCount, bytes: totalBytes },
        groups: groups.map((group) => ({
          model: group.model,
          source: group.source,
          yft: group.yfts.map((entry) => entry.file.name),
          yftHi: group.hiYfts.map((entry) => entry.file.name),
          ytd: group.ytds.map((entry) => entry.file.name),
          complete: groupStatus(group) === "complete",
        })),
        metadata: metaOutputs,
      }, null, 2));
      zip.file("README_RAGECORE.txt", [
        "RageCore Vehicle Pack Builder",
        `Resource: ${safe}`,
        `Veículos detectados: ${groups.length}`,
        `YFT: ${yftCount}`,
        `YTD: ${ytdCount}`,
        `META/XML: ${metaCount}`,
        "",
        "PERFORMANCE",
        "- O Builder analisa/renderiza apenas o veículo selecionado.",
        "- _hi.yft só é carregado quando o modo High Detail é selecionado.",
        "- Binários RAGE em stream/ são armazenados sem recompressão.",
        "",
        "IMPORTANTE",
        "- Nomes YFT/YTD são preservados para não quebrar o streaming do GTA/FiveM.",
        "- Metas duplicados recebem nomes únicos e o fxmanifest mantém o data_file correspondente.",
        "- Conflitos reais de nome em YFT/YTD bloqueiam a exportação para evitar um resource inválido.",
      ].join("\r\n"));

      setBuildProgress(82);
      const blob = await zip.generateAsync({ type: "blob", streamFiles: true, compression: "STORE" }, (metadata) => {
        setBuildProgress(82 + Math.round(metadata.percent * 0.18));
      });
      await downloadBlobWithCredits(blob, `${safe}.zip`, "vehiclepack");
      setBuildProgress(100);
    } catch (error) {
      setBuildError(error instanceof Error ? error.message : "Falha ao gerar o vehicle pack.");
    } finally {
      setBuilding(false);
    }
  };

  const selectedVariant = selected?.ytds[Math.min(textureVariant, Math.max(0, (selected?.ytds.length || 1) - 1))];
  const title = language === "pt-BR" ? "VEHICLE PACK BUILDER" : "VEHICLE PACK BUILDER";

  const aside = <div className="vehicle-side clothing-pack-v2-side">
    <section>
      <h3>PACK</h3>
      <label className="tool-field">Nome do resource<input value={resourceName} onChange={(event) => setResourceName(safeResourceName(event.target.value))}/></label>
      <div className="clothing-pack-v2-stats">
        <span><b>{groups.length}</b> veículos</span><span><b>{completeCount}</b> completos</span><span className={incompleteCount ? "warn" : ""}><b>{incompleteCount}</b> incompletos</span><span><b>{readableBytes(totalBytes)}</b> total</span>
      </div>
    </section>
    {selected && <section>
      <h3>VEÍCULO SELECIONADO</h3>
      <div className="clothing-pack-v2-selected"><strong>{selected.model}</strong><small>{selected.source}</small><small>{selected.yfts.length} base · {selected.hiYfts.length} hi · {selected.ytds.length} YTD</small></div>
      <div className="clothing-pack-v2-gender">
        <button className={detailMode === "base" ? "active" : ""} disabled={!selected.yfts.length} onClick={() => setDetailMode("base")}>Base / leve</button>
        <button className={detailMode === "hi" ? "active" : ""} disabled={!selected.hiYfts.length} onClick={() => setDetailMode("hi")}>High Detail</button>
      </div>
      <div className="clothing-pack-v2-filelist">
        {selected.yfts.map((entry) => <span key={entry.id}>YFT · {shortFileName(entry.file.name)}</span>)}
        {selected.hiYfts.map((entry) => <span key={entry.id}>HI · {shortFileName(entry.file.name)}</span>)}
      </div>
      <h4>TEXTURAS ({selected.ytds.length})</h4>
      <div className="clothing-pack-v2-variants">
        {selected.ytds.map((entry, index) => <button key={entry.id} className={textureVariant === index ? "active" : ""} onClick={() => setTextureVariant(index)}>{String(index + 1).padStart(2, "0")} · {shortFileName(entry.file.name, 32)}</button>)}
        {!selected.ytds.length && <span className="bad">YTD ausente · usando apenas texturas embutidas do YFT, se existirem</span>}
      </div>
      {preview && <div className="clothing-pack-v2-filelist"><span>{preview.meshes.length} malhas · {preview.triangles.toLocaleString("pt-BR")} triângulos</span></div>}
    </section>}
    <section>
      <h3>EXPORTAR</h3>
      {streamCollisions.length > 0 && <div className="clothing-pack-v2-warning"><AlertTriangle size={14}/><span>{streamCollisions.length} conflito(s) YFT/YTD precisam ser corrigidos antes do export.</span></div>}
      <button className="tool-primary" disabled={!entries.length || building || streamCollisions.length > 0} onClick={() => void build()}>{building ? <LoaderCircle className="spin" size={15}/> : <Download size={15}/>} {building ? `Organizando ${buildProgress}%` : "Gerar pack organizado"}</button>
      {building && <div className="clothing-pack-v2-progress"><span style={{ width: `${buildProgress}%` }}/></div>}
      {buildError && <div className="tool-error">{buildError}</div>}
      <small className="tool-fineprint">O RageCore mantém apenas um viewport 3D ativo e carrega _hi sob demanda para evitar travamentos em packs grandes.</small>
    </section>
  </div>;

  return <ToolShell title={title} badge="NEW" status="ZIP · LAZY 3D VEHICLE PREVIEW" onBack={onBack} aside={aside}>
    <input ref={inputRef} hidden multiple type="file" accept=".zip,.rar,.7z,.oiv,.rpf,.yft,.ytd,.meta,.xml" onChange={(event) => {
      const input = event.currentTarget;
      const selectedFiles = Array.from(input.files ?? []);
      if (!selectedFiles.length) return;
      void importFiles(selectedFiles).finally(() => { input.value = ""; });
    }}/>

    {!entries.length ? <div className="clothing-pack-v2-empty">
      <button className="tool-drop-large" disabled={importing} onClick={() => inputRef.current?.click()}>
        {importing ? <LoaderCircle className="spin" size={30}/> : <PackageOpen size={30}/>}<strong>{importing ? "Abrindo e indexando veículos…" : "Selecione ZIP(s) com vários veículos"}</strong><span>ZIP / YFT / YTD / META · o RageCore agrupa modelos e só carrega o 3D selecionado</span>
      </button>
      {importError && <div className="tool-error">{importError}</div>}
      <div className="clothing-pack-v2-features"><span><CheckCircle2 size={14}/> model.yft ↔ model_hi.yft</span><span><Eye size={14}/> Preview 3D + YTD sob demanda</span><span><FileArchive size={14}/> Pack FiveM organizado</span></div>
    </div> : <div className="clothing-pack-v2-shell">
      <div className="clothing-pack-v2-toolbar">
        <div><CarFront size={18}/><strong>{groups.length} veículos detectados</strong><small>{yftCount} YFT · {ytdCount} YTD · {metaCount} META/XML · {readableBytes(totalBytes)}</small></div>
        <button onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Trocar pacote</button>
      </div>

      <div className="clothing-pack-v2-layout">
        <div className="clothing-pack-v2-browser">
          <div className="clothing-pack-v2-filters vehicle-pack-v1-filters">
            <label><Search size={13}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar veículo, source, arquivo…"/></label>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">Todos</option><option value="complete">Completos</option><option value="missing">Incompletos</option></select>
          </div>
          <div className="clothing-pack-v2-grid">
            {visibleGroups.map((group) => {
              const status = groupStatus(group);
              return <button key={group.key} className={`${selectedKey === group.key ? "active" : ""} ${status}`} onClick={() => setSelectedKey(group.key)}>
                <span className="clothing-pack-v2-icon"><CarFront size={17}/></span>
                <span className="clothing-pack-v2-cardtext"><strong>{group.model}</strong><small>{group.source}</small><small>{group.yfts.length + group.hiYfts.length} YFT · {group.ytds.length} YTD</small></span>
                {status === "complete" ? <CheckCircle2 className="ok" size={14}/> : <AlertTriangle className="warn" size={14}/>} 
              </button>;
            })}
            {!visibleGroups.length && <div className="clothing-pack-v2-noresults">Nenhum veículo encontrado com esses filtros.</div>}
          </div>
          <div className="clothing-pack-v2-pages"><button disabled={page <= 0} onClick={() => setPage((value) => Math.max(0, value - 1))}><ChevronLeft size={14}/></button><span>{page + 1} / {pageCount}</span><button disabled={page + 1 >= pageCount} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}><ChevronRight size={14}/></button></div>
        </div>

        <div className="clothing-pack-v2-preview">
          <header><div><Eye size={16}/><span><strong>{selected?.model || "Preview 3D"}</strong><small>{preview?.fileName || selectedVariant?.file.name || "Selecione um veículo"}</small></span></div>{preview && <em>{preview.triangles.toLocaleString("pt-BR")} tris</em>}</header>
          <div className="clothing-pack-v2-stage">
            {previewLoading && <div className="clothing-pack-v2-loading"><LoaderCircle className="spin" size={22}/><span>Carregando somente este veículo…</span></div>}
            {!previewLoading && previewError && <div className="clothing-pack-v2-preview-error"><AlertTriangle size={20}/><strong>Preview indisponível</strong><span>{previewError}</span></div>}
            {!previewLoading && preview && <ModelPreview meshes={preview.meshes} textures={preview.textures} framing="vehicle" textureDomain="vehicle" neutral={!preview.textures.length} showGrid ambient={0.92}/>} 
          </div>
          {preview?.warnings.length ? <div className="clothing-pack-v2-preview-warnings">{preview.warnings.slice(0, 3).map((warning, index) => <span key={`${warning}-${index}`}>{warning}</span>)}</div> : null}
        </div>
      </div>
    </div>}
  </ToolShell>;
}
