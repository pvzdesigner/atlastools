"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, File, FileArchive, FileImage, FolderOpen, Search, Trash2, UploadCloud } from "lucide-react";
import { browserStorageEstimate, clearUploadedFiles, deleteUploadedFile, listUploadedFiles, saveUploadedFiles, uploadedRecordToFile, type UploadedLibraryRecord } from "@/lib/browser/upload-library";
import { readableBytes } from "@/lib/rage/client";

type Props = {
  compact?: boolean;
  accept?: string;
  title?: string;
  onOpen?: (file: File) => void;
  onOpenMany?: (files: File[]) => void;
};

function iconFor(record: UploadedLibraryRecord) {
  if (["png", "jpg", "jpeg", "webp", "bmp", "dds", "ytd"].includes(record.ext)) return <FileImage size={16}/>;
  if (["zip", "oiv", "rpf"].includes(record.ext)) return <FileArchive size={16}/>;
  return <File size={16}/>;
}

export function UploadedFileLibrary({ compact = false, accept = ".zip,.oiv,.rpf,.yft,.ytd,.ydd,.ydr,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp,.dds,.meta,.xml", title = "Arquivos", onOpen, onOpenMany }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [records, setRecords] = useState<UploadedLibraryRecord[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [usage, setUsage] = useState({ usage: 0, quota: 0 });

  const refresh = useCallback(async () => {
    const [items, estimate] = await Promise.all([listUploadedFiles(), browserStorageEstimate()]);
    setRecords(items);
    setUsage(estimate);
  }, []);

  useEffect(() => {
    void refresh();
    const listener = () => void refresh();
    window.addEventListener("atlas:library-changed", listener);
    return () => window.removeEventListener("atlas:library-changed", listener);
  }, [refresh]);

  const filtered = useMemo(() => records.filter((record) => {
    const term = query.trim().toLowerCase();
    const group = ["yft", "ydd", "ydr", "obj"].includes(record.ext) ? "models" : ["png", "jpg", "jpeg", "webp", "bmp", "dds", "ytd"].includes(record.ext) ? "images" : ["meta", "xml"].includes(record.ext) ? "meta" : "other";
    return (filter === "all" || filter === group) && (!term || `${record.name} ${record.ext} ${record.source}`.toLowerCase().includes(term));
  }), [records, query, filter]);

  const importFiles = async (files: File[]) => {
    if (!files.length) return;
    await saveUploadedFiles(files, "library");
    await refresh();
    onOpenMany?.(files);
  };

  const openRecord = (record: UploadedLibraryRecord) => {
    const file = uploadedRecordToFile(record);
    if (onOpen) { onOpen(file); return; }
    const url = URL.createObjectURL(record.blob); const a = document.createElement("a"); a.href = url; a.download = record.name; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const usedPct = usage.quota > 0 ? Math.min(100, (usage.usage / usage.quota) * 100) : 0;
  return <section className={`atlas-file-library ${compact ? "compact" : ""}`}>
    <input ref={inputRef} type="file" hidden multiple accept={accept} onChange={(event) => { const files = Array.from(event.target.files || []); void importFiles(files); event.currentTarget.value = ""; }}/>
    <header><div><FolderOpen size={15}/><strong>{title}</strong><span>{records.length}</span></div><button onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Enviar</button></header>
    <div className="atlas-file-library-toolbar"><label><Search size={14}/><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Pesquisar arquivos"/></label><select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">Todos</option><option value="models">Modelos</option><option value="images">Imagens</option><option value="meta">META</option><option value="other">Outros</option></select></div>
    <div className="atlas-file-library-list">{filtered.length ? filtered.map((record) => <article key={record.id}>
      <button className="atlas-file-main" onClick={() => openRecord(record)}>{iconFor(record)}<span><b>{record.name}</b><small>{record.ext.toUpperCase()} · {readableBytes(record.size)}</small></span></button>
      <div><button title="Abrir" onClick={() => openRecord(record)}><FolderOpen size={13}/></button><button title="Baixar cópia" onClick={() => { const url = URL.createObjectURL(record.blob); const a = document.createElement("a"); a.href = url; a.download = record.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }}><Download size={13}/></button><button title="Excluir" onClick={() => void deleteUploadedFile(record.id)}><Trash2 size={13}/></button></div>
    </article>) : <div className="atlas-file-library-empty"><FolderOpen size={22}/><b>Nenhum arquivo salvo</b><span>Arquivos enviados ao RageCore podem ficar disponíveis aqui no navegador.</span></div>}</div>
    <footer><div><span>Armazenamento local</span><b>{readableBytes(usage.usage)}{usage.quota ? ` de ${readableBytes(usage.quota)}` : ""}</b></div><i><em style={{ width: `${usedPct}%` }}/></i>{records.length > 0 && <button onClick={() => void clearUploadedFiles()}>Limpar biblioteca</button>}</footer>
  </section>;
}

export function AssetLibraryTool({ onBack }: { onBack: () => void }) {
  return <div className="atlas-library-tool"><header><button onClick={onBack}>← Hub</button><div><span>RageCore / STORAGE</span><h1>Biblioteca de arquivos</h1><p>Seus uploads ficam salvos localmente neste navegador para reutilizar sem procurar o arquivo de novo.</p></div></header><UploadedFileLibrary title="Biblioteca local"/></div>;
}
