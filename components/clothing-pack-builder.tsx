"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileArchive,
  LoaderCircle,
  PackageOpen,
  Search,
  Shirt,
  UploadCloud,
} from "lucide-react";

import { ClothingPreview, type ClothingPreviewTransform } from "./clothing-preview";
import { ToolShell } from "./tool-shell";
import { useAtlasLanguage } from "./language-provider";
import { parseRageFile, readableBytes } from "@/lib/rage/client";
import { sanitizeClothingMeshForPreview } from "@/lib/rage/preview-geometry";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import {
  baseName,
  collectResourceEntriesFromMemory,
  extOf,
  makeFxmanifest,
  safeResourceName,
  type ResourceEntry,
} from "@/lib/resource/files";
import {
  classifyClothingFile,
  detectClothingGender,
  type ClothingCategory,
  type ClothingGender,
} from "@/lib/native-catalog";
import { downloadBlobWithCredits } from "@/lib/credits/client";

type Gender = ClothingGender | "unknown";

type ImportedFile = {
  id: string;
  source: string;
  path: string;
  file: File;
  ext: string;
};

type ClothingGroup = {
  key: string;
  source: string;
  collection: string;
  component: string;
  drawableIndex: string;
  label: string;
  gender: Gender;
  category: ClothingCategory;
  ydds: ImportedFile[];
  ytds: ImportedFile[];
};

type PreviewData = {
  meshes: ParsedMesh[];
  textures: ParsedTexture[];
  warnings: string[];
  textureName?: string;
};

const ACCEPTED = new Set(["ydd", "ytd", "ymt", "meta", "xml"]);
const STREAM_EXTS = new Set(["ydd", "ytd", "ymt"]);
const PAGE_SIZE = 28;
const PREVIEW_TRANSFORM: ClothingPreviewTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };

const COMPONENT_RE = /(p_head|head|p_ears|p_lwrist|p_rwrist|jbib|lowr|feet|accs|berd|task|uppr|decl|teef|hair|hand)_(?:diff_)?(\d{3})/i;

function cleanSourceName(name: string) {
  return safeResourceName(name.replace(/\.(zip|oiv|rpf)$/i, "")) || "pack";
}

function categoryForComponent(component: string, fileName: string): ClothingCategory {
  const token = component.toLowerCase();
  if (token === "jbib") return "Tops";
  if (token === "lowr") return "Legs";
  if (token === "feet") return "Shoes";
  if (token === "accs" || token === "teef" || /p_(ears|lwrist|rwrist)/.test(token)) return "Chains";
  if (token === "berd" || token === "p_head" || token === "head" || token === "hair") return "Masks";
  if (token === "hand") return "Bags";
  if (token === "uppr") return "Undershirts";
  if (token === "task") return "Body Armor";
  if (token === "decl") return "Decals";
  return classifyClothingFile(fileName);
}

function descriptor(entry: ImportedFile): {
  collection: string;
  component: string;
  drawableIndex: string;
  gender: Gender;
  category: ClothingCategory;
} {
  const fileBase = baseName(entry.path).replace(/\.[^.]+$/, "");
  const lower = fileBase.toLowerCase();
  const match = lower.match(COMPONENT_RE);
  const component = match?.[1]?.toLowerCase() || lower.replace(/_diff_/g, "_").replace(/_[ur]$/i, "").slice(-32);
  const drawableIndex = match?.[2] || "000";
  const componentAt = match?.index ?? -1;
  let collection = "";
  if (lower.includes("^")) collection = lower.split("^")[0];
  else if (componentAt > 0) collection = lower.slice(0, componentAt).replace(/[_^-]+$/g, "");
  collection = collection || entry.source;
  const gender: Gender = detectClothingGender(`${entry.source} ${entry.path}`) ?? "unknown";
  const category = categoryForComponent(component, fileBase);
  return { collection, component, drawableIndex, gender, category };
}

function groupImportedFiles(files: ImportedFile[]) {
  const groups = new Map<string, ClothingGroup>();
  for (const entry of files) {
    if (entry.ext !== "ydd" && entry.ext !== "ytd") continue;
    const info = descriptor(entry);
    // Source is part of the key so unrelated ZIPs with jbib_000 do not get mixed.
    const key = `${entry.source}|${info.collection}|${info.component}|${info.drawableIndex}`;
    const current: ClothingGroup = groups.get(key) ?? {
      key,
      source: entry.source,
      collection: info.collection,
      component: info.component,
      drawableIndex: info.drawableIndex,
      label: `${info.component}_${info.drawableIndex}`,
      gender: info.gender,
      category: info.category,
      ydds: [],
      ytds: [],
    };
    if (entry.ext === "ydd") current.ydds.push(entry);
    else current.ytds.push(entry);
    if (current.gender === "unknown" && info.gender !== "unknown") current.gender = info.gender;
    groups.set(key, current);
  }
  return Array.from(groups.values()).map((group) => ({
    ...group,
    ydds: group.ydds.sort((a, b) => a.file.name.localeCompare(b.file.name)),
    ytds: group.ytds.sort((a, b) => a.file.name.localeCompare(b.file.name)),
  })).sort((a, b) => `${a.gender}-${a.category}-${a.label}`.localeCompare(`${b.gender}-${b.category}-${b.label}`));
}

function groupStatus(group: ClothingGroup) {
  if (!group.ydds.length) return "missing-ydd" as const;
  if (!group.ytds.length) return "missing-ytd" as const;
  return "complete" as const;
}

function shortFileName(value: string, max = 42) {
  return value.length <= max ? value : `${value.slice(0, max - 10)}…${value.slice(-9)}`;
}

export function ClothingPackBuilder({ onBack }: { onBack: () => void }) {
  const { language } = useAtlasLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const drawableCacheRef = useRef(new Map<string, { meshes: ParsedMesh[]; warnings: string[] }>());
  const textureCacheRef = useRef(new Map<string, { textures: ParsedTexture[]; warnings: string[] }>());
  const loadTokenRef = useRef(0);

  const [entries, setEntries] = useState<ImportedFile[]>([]);
  const [resourceName, setResourceName] = useState("atlas_clothing");
  const [selectedKey, setSelectedKey] = useState("");
  const [textureVariant, setTextureVariant] = useState(0);
  const [previewGender, setPreviewGender] = useState<ClothingGender>("male");
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewStatus, setPreviewStatus] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const [building, setBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState(0);
  const [buildError, setBuildError] = useState("");
  const [search, setSearch] = useState("");
  const [genderFilter, setGenderFilter] = useState<"all" | Gender>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "complete" | "missing">("all");
  const [page, setPage] = useState(0);

  const groups = useMemo(() => groupImportedFiles(entries), [entries]);
  const selected = useMemo(() => groups.find((group) => group.key === selectedKey) || null, [groups, selectedKey]);
  const totalBytes = useMemo(() => entries.reduce((sum, entry) => sum + entry.file.size, 0), [entries]);
  const completeCount = useMemo(() => groups.filter((group) => groupStatus(group) === "complete").length, [groups]);
  const incompleteCount = groups.length - completeCount;
  const yddCount = entries.filter((entry) => entry.ext === "ydd").length;
  const ytdCount = entries.filter((entry) => entry.ext === "ytd").length;

  const filteredGroups = useMemo(() => {
    const query = search.trim().toLowerCase();
    return groups.filter((group) => {
      if (genderFilter !== "all" && group.gender !== genderFilter) return false;
      const status = groupStatus(group);
      if (statusFilter === "complete" && status !== "complete") return false;
      if (statusFilter === "missing" && status === "complete") return false;
      if (!query) return true;
      return `${group.label} ${group.collection} ${group.category} ${group.source} ${group.ydds.map((item) => item.file.name).join(" ")} ${group.ytds.map((item) => item.file.name).join(" ")}`.toLowerCase().includes(query);
    });
  }, [groups, genderFilter, statusFilter, search]);

  const pageCount = Math.max(1, Math.ceil(filteredGroups.length / PAGE_SIZE));
  const visibleGroups = filteredGroups.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => { setPage(0); }, [search, genderFilter, statusFilter]);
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
    if (selected.gender !== "unknown") setPreviewGender(selected.gender);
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
        // Snapshot the browser File handle immediately. Chromium can revoke access
        // to a selected file when the input is reset while an async read is still
        // in progress. From this point onward the Builder works only with memory.
        let sourceBytes: Uint8Array;
        try {
          sourceBytes = new Uint8Array(await sourceFile.arrayBuffer());
        } catch (error) {
          const detail = error instanceof Error ? ` ${error.message}` : "";
          throw new Error(`${sourceFile.name}: não foi possível ler o arquivo selecionado.${detail} Selecione-o novamente e aguarde a importação terminar.`);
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
            id: `${source}_${sequence++}_${baseName(entry.path).toLowerCase()}`,
            source,
            path: entry.path,
            file: new File([copy.buffer], baseName(entry.path), { type: "application/octet-stream" }),
            ext,
          });
        }
        // Yield between large archives so the UI does not look frozen.
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      }
      if (!next.some((entry) => entry.ext === "ydd" || entry.ext === "ytd")) throw new Error("Nenhum YDD/YTD de roupa foi encontrado no pacote.");
      drawableCacheRef.current.clear();
      textureCacheRef.current.clear();
      setEntries(next);
      setResourceName(safeResourceName(incoming.length === 1 ? cleanSourceName(incoming[0].name) : "atlas_clothing_pack"));
      const builtGroups = groupImportedFiles(next);
      const first = builtGroups.find((group) => groupStatus(group) === "complete") || builtGroups[0];
      setSelectedKey(first?.key || "");
    } catch (error) {
      setEntries([]);
      setImportError(error instanceof Error ? error.message : "Falha ao abrir o ZIP de roupas.");
    } finally {
      setImporting(false);
    }
  }, [importing]);

  useEffect(() => {
    if (!selected?.ydds.length) {
      setPreview(null);
      setPreviewError(selected ? "Este grupo não possui YDD para montar o modelo 3D." : "");
      return;
    }
    const ytd = selected.ytds[Math.min(textureVariant, Math.max(0, selected.ytds.length - 1))];
    const token = ++loadTokenRef.current;
    setPreviewLoading(true);
    setPreviewError("");
    setPreview(null);

    void (async () => {
      try {
        const geometryKey = `${selected.key}|${selected.ydds.map((item) => item.id).join(",")}`;
        let geometry = drawableCacheRef.current.get(geometryKey);
        if (!geometry) {
          const drawableAssets = [];
          const parseWarnings: string[] = [];
          for (const item of selected.ydds.slice(0, 3)) {
            try {
              drawableAssets.push(await parseRageFile(item.file));
            } catch (error) {
              parseWarnings.push(`${item.file.name}: ${error instanceof Error ? error.message : "falha ao ler YDD"}`);
            }
          }
          const rawMeshes = drawableAssets.flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
          geometry = {
            meshes: rawMeshes
              .map((mesh) => sanitizeClothingMeshForPreview(mesh))
              .filter((mesh) => mesh.positions.length >= 9 && mesh.indices.length >= 3),
            warnings: [...drawableAssets.flatMap((asset) => asset.warnings), ...parseWarnings],
          };
          if (!geometry.meshes.length) {
            const detail = geometry.warnings.filter(Boolean).slice(0, 2).join(" · ");
            throw new Error(`O YDD foi aberto, mas não foi possível recuperar a malha 3D${detail ? `: ${detail}` : "."}`);
          }
          drawableCacheRef.current.set(geometryKey, geometry);
          while (drawableCacheRef.current.size > 5) drawableCacheRef.current.delete(drawableCacheRef.current.keys().next().value as string);
        }

        let textures: ParsedTexture[] = [];
        const warnings = [...geometry.warnings];
        if (ytd) {
          let textureData = textureCacheRef.current.get(ytd.id);
          if (!textureData) {
            try {
              const textureAsset = await parseRageFile(ytd.file);
              textureData = { textures: textureAsset.textures, warnings: textureAsset.warnings };
              textureCacheRef.current.set(ytd.id, textureData);
              while (textureCacheRef.current.size > 7) textureCacheRef.current.delete(textureCacheRef.current.keys().next().value as string);
            } catch (error) {
              textureData = { textures: [], warnings: [`YTD: ${error instanceof Error ? error.message : "não foi possível ler a textura"}`] };
            }
          }
          textures = textureData.textures;
          warnings.push(...textureData.warnings);
        }

        if (token !== loadTokenRef.current) return;
        setPreview({ meshes: geometry.meshes, textures, warnings, textureName: textures[0]?.name });
      } catch (error) {
        if (token !== loadTokenRef.current) return;
        setPreviewError(error instanceof Error ? error.message : "Não foi possível montar o preview 3D desta roupa.");
      } finally {
        if (token === loadTokenRef.current) setPreviewLoading(false);
      }
    })();
  }, [selected, textureVariant]);

  const collisions = useMemo(() => {
    const map = new Map<string, ImportedFile[]>();
    for (const entry of entries.filter((item) => STREAM_EXTS.has(item.ext))) {
      const key = baseName(entry.path).toLowerCase();
      const list = map.get(key) || [];
      list.push(entry);
      map.set(key, list);
    }
    return Array.from(map.entries()).filter(([, list]) => new Set(list.map((item) => item.file.size)).size > 1);
  }, [entries]);

  const build = async () => {
    if (!entries.length || building) return;
    if (collisions.length) {
      setBuildError(`Existem ${collisions.length} nome(s) duplicado(s) com arquivos diferentes. Corrija antes de exportar para evitar conflito de streaming.`);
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
        if (seen.has(key)) continue; // identical-name/size duplicates are safely deduped.
        seen.add(key);
        streamFolder.file(fileName, entry.file, { compression: "STORE" });
        if (index % 20 === 0) {
          setBuildProgress(Math.max(2, Math.round((index / Math.max(1, streamFiles.length)) * 70)));
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }

      const metadataFiles = entries.filter((entry) => entry.ext === "meta" || entry.ext === "xml");
      const manifestEntries: ResourceEntry[] = [];
      const metaSeen = new Set<string>();
      for (const entry of metadataFiles) {
        const fileName = baseName(entry.path);
        const key = fileName.toLowerCase();
        if (metaSeen.has(key)) continue;
        metaSeen.add(key);
        const bytes = new Uint8Array(await entry.file.arrayBuffer());
        zip.file(fileName, bytes, { compression: "DEFLATE", compressionOptions: { level: 6 } });
        manifestEntries.push({ path: fileName, bytes });
      }

      const safe = safeResourceName(resourceName);
      zip.file("fxmanifest.lua", makeFxmanifest(manifestEntries, `${safe} - RageCore Clothing Pack`));
      zip.file("atlas_clothing_manifest.json", JSON.stringify({
        version: 2,
        resource: safe,
        generatedAt: new Date().toISOString(),
        sources: Array.from(new Set(entries.map((entry) => entry.source))),
        stats: { groups: groups.length, complete: completeCount, incomplete: incompleteCount, ydd: yddCount, ytd: ytdCount, bytes: totalBytes },
        groups: groups.map((group) => ({
          key: group.key,
          collection: group.collection,
          component: group.component,
          drawableIndex: group.drawableIndex,
          category: group.category,
          gender: group.gender,
          ydd: group.ydds.map((entry) => entry.file.name),
          ytd: group.ytds.map((entry) => entry.file.name),
          complete: groupStatus(group) === "complete",
        })),
      }, null, 2));
      zip.file("README_RAGECORE.txt", [
        "RageCore Clothing Pack Builder v2",
        `Resource: ${safe}`,
        `Peças detectadas: ${groups.length}`,
        `Completas: ${completeCount}`,
        `Incompletas: ${incompleteCount}`,
        `YDD: ${yddCount}`,
        `YTD: ${ytdCount}`,
        "",
        "ESTRUTURA",
        "- stream/ mantém os nomes GTA originais de YDD/YTD/YMT.",
        "- META/XML encontrados são preservados na raiz e declarados automaticamente quando reconhecidos.",
        "- atlas_clothing_manifest.json contém o índice organizado por gênero/categoria/peça.",
        "",
        "IMPORTANTE",
        "O RageCore não renomeia binários de roupa porque nomes de streaming/collection podem ser usados pelo jogo e por sistemas de appearance.",
        "Pares são detectados pelo padrão real GTA, incluindo jbib_000_u.ydd + jbib_diff_000_a_uni.ytd.",
      ].join("\r\n"));

      setBuildProgress(82);
      const blob = await zip.generateAsync({ type: "blob", streamFiles: true, compression: "STORE" }, (metadata) => {
        setBuildProgress(82 + Math.round(metadata.percent * 0.18));
      });
      await downloadBlobWithCredits(blob, `${safe}.zip`, "clothingpack");
      setBuildProgress(100);
    } catch (error) {
      setBuildError(error instanceof Error ? error.message : "Falha ao gerar o clothing pack.");
    } finally {
      setBuilding(false);
    }
  };

  const selectedVariant = selected?.ytds[Math.min(textureVariant, Math.max(0, (selected?.ytds.length || 1) - 1))];
  const title = language === "pt-BR" ? "CLOTHING PACK BUILDER" : "CLOTHING PACK BUILDER";

  const aside = <div className="vehicle-side clothing-pack-v2-side">
    <section>
      <h3>PACK</h3>
      <label className="tool-field">Nome do resource<input value={resourceName} onChange={(event) => setResourceName(safeResourceName(event.target.value))}/></label>
      <div className="clothing-pack-v2-stats">
        <span><b>{groups.length}</b> peças</span><span><b>{completeCount}</b> completas</span><span className={incompleteCount ? "warn" : ""}><b>{incompleteCount}</b> incompletas</span><span><b>{readableBytes(totalBytes)}</b> total</span>
      </div>
    </section>
    {selected && <section>
      <h3>ROUPA SELECIONADA</h3>
      <div className="clothing-pack-v2-selected"><strong>{selected.label}</strong><small>{selected.gender.toUpperCase()} · {selected.category}</small><small>{selected.collection}</small></div>
      <div className="clothing-pack-v2-filelist">
        {selected.ydds.map((entry) => <span key={entry.id}>YDD · {shortFileName(entry.file.name)}</span>)}
        {!selected.ydds.length && <span className="bad">YDD ausente</span>}
      </div>
      <h4>TEXTURAS ({selected.ytds.length})</h4>
      <div className="clothing-pack-v2-variants">
        {selected.ytds.map((entry, index) => <button key={entry.id} className={textureVariant === index ? "active" : ""} onClick={() => setTextureVariant(index)}>{String(index + 1).padStart(2, "0")} · {shortFileName(entry.file.name, 32)}</button>)}
        {!selected.ytds.length && <span className="bad">YTD ausente · preview ficará sem textura</span>}
      </div>
    </section>}
    <section>
      <h3>EXPORTAR</h3>
      {collisions.length > 0 && <div className="clothing-pack-v2-warning"><AlertTriangle size={14}/><span>{collisions.length} conflito(s) de nome precisam ser corrigidos.</span></div>}
      <button className="tool-primary" disabled={!entries.length || building || collisions.length > 0} onClick={() => void build()}>{building ? <LoaderCircle className="spin" size={15}/> : <Download size={15}/>} {building ? `Organizando ${buildProgress}%` : "Gerar pack organizado"}</button>
      {building && <div className="clothing-pack-v2-progress"><span style={{ width: `${buildProgress}%` }}/></div>}
      {buildError && <div className="tool-error">{buildError}</div>}
      <small className="tool-fineprint">Export rápido: arquivos RAGE já comprimidos são armazenados sem recomprimir, reduzindo uso de CPU e travamentos em packs grandes.</small>
    </section>
  </div>;

  return <ToolShell title={title} badge="V2" status="ZIP · 3D TEXTURED PREVIEW" onBack={onBack} aside={aside}>
    <input ref={inputRef} hidden multiple type="file" accept=".zip,.rar,.7z,.oiv,.rpf,.ydd,.ytd,.ymt,.meta,.xml" onChange={(event) => {
      const input = event.currentTarget;
      const selectedFiles = Array.from(input.files ?? []);
      if (!selectedFiles.length) return;
      void importFiles(selectedFiles).finally(() => { input.value = ""; });
    }}/>

    {!entries.length ? <div className="clothing-pack-v2-empty">
      <button className="tool-drop-large" disabled={importing} onClick={() => inputRef.current?.click()}>
        {importing ? <LoaderCircle className="spin" size={30}/> : <PackageOpen size={30}/>}<strong>{importing ? "Abrindo e organizando o ZIP…" : "Selecione ZIP(s) com várias roupas"}</strong><span>ZIP / YDD / YTD / YMT / META · o RageCore identifica as peças e monta os pares automaticamente</span>
      </button>
      {importError && <div className="tool-error">{importError}</div>}
      <div className="clothing-pack-v2-features"><span><CheckCircle2 size={14}/> jbib_000_u ↔ jbib_diff_000_*</span><span><Eye size={14}/> Preview 3D somente da roupa + YTD real</span><span><FileArchive size={14}/> ZIP FiveM organizado</span></div>
    </div> : <div className="clothing-pack-v2-shell">
      <div className="clothing-pack-v2-toolbar">
        <div><Shirt size={18}/><strong>{groups.length} peças detectadas</strong><small>{yddCount} YDD · {ytdCount} YTD · {readableBytes(totalBytes)}</small></div>
        <button onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Trocar pacote</button>
      </div>

      <div className="clothing-pack-v2-layout">
        <div className="clothing-pack-v2-browser">
          <div className="clothing-pack-v2-filters">
            <label><Search size={13}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar peça, collection, arquivo…"/></label>
            <select value={genderFilter} onChange={(event) => setGenderFilter(event.target.value as typeof genderFilter)}><option value="all">Todos os gêneros</option><option value="male">Masculino</option><option value="female">Feminino</option><option value="unknown">Não identificado</option></select>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="all">Todos</option><option value="complete">Completos</option><option value="missing">Incompletos</option></select>
          </div>
          <div className="clothing-pack-v2-grid">
            {visibleGroups.map((group) => {
              const status = groupStatus(group);
              return <button key={group.key} className={`${selectedKey === group.key ? "active" : ""} ${status}`} onClick={() => setSelectedKey(group.key)}>
                <span className="clothing-pack-v2-icon"><Shirt size={17}/></span>
                <span className="clothing-pack-v2-cardtext"><strong>{group.label}</strong><small>{group.gender.toUpperCase()} · {group.category}</small><small>{group.ydds.length} YDD · {group.ytds.length} textura(s)</small></span>
                {status === "complete" ? <CheckCircle2 className="ok" size={14}/> : <AlertTriangle className="warn" size={14}/>} 
              </button>;
            })}
            {!visibleGroups.length && <div className="clothing-pack-v2-noresults">Nenhuma peça encontrada com esses filtros.</div>}
          </div>
          <div className="clothing-pack-v2-pages"><button disabled={page <= 0} onClick={() => setPage((value) => Math.max(0, value - 1))}><ChevronLeft size={14}/></button><span>{page + 1} / {pageCount}</span><button disabled={page + 1 >= pageCount} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}><ChevronRight size={14}/></button></div>
        </div>

        <div className="clothing-pack-v2-preview">
          <header><div><Eye size={16}/><span><strong>{selected?.label || "Preview 3D"}</strong><small>{selectedVariant ? selectedVariant.file.name : selected?.ydds.length ? "Sem YTD correspondente" : "Selecione uma roupa"}</small></span></div>{previewStatus && <em>{previewStatus}</em>}</header>
          <div className="clothing-pack-v2-stage">
            {previewLoading && <div className="clothing-pack-v2-loading"><LoaderCircle className="spin" size={22}/><span>Lendo somente esta roupa…</span></div>}
            {!previewLoading && previewError && <div className="clothing-pack-v2-preview-error"><AlertTriangle size={20}/><strong>Preview indisponível</strong><span>{previewError}</span></div>}
            {!previewLoading && preview && selected && <ClothingPreview gender={selected.gender === "unknown" ? previewGender : selected.gender} category={selected.category} meshes={preview.meshes} textures={preview.textures} selectedTextureName={preview.textureName} idle={false} transform={PREVIEW_TRANSFORM} showBody={false} bodyOpacity={0} onStatusChange={setPreviewStatus}/>} 
          </div>
          {preview?.warnings.length ? <div className="clothing-pack-v2-preview-warnings">{preview.warnings.slice(0, 3).map((warning, index) => <span key={`${warning}-${index}`}>{warning}</span>)}</div> : null}
        </div>
      </div>
    </div>}
  </ToolShell>;
}
