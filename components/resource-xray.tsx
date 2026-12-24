"use client";

import { useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { AlertTriangle, CheckCircle2, Download, FolderOpen, LoaderCircle, Search, ShieldCheck, UploadCloud } from "lucide-react";
import { downloadBlob, parseRageFile, readableBytes } from "@/lib/rage/client";
import { baseName, collectResourceEntries, extOf, type ResourceEntry } from "@/lib/resource/files";
import { ToolShell } from "./tool-shell";

const folderAttrs = { webkitdirectory: "", directory: "" } as unknown as InputHTMLAttributes<HTMLInputElement>;
const textExtensions = new Set(["lua", "js", "ts", "json", "xml", "meta", "cfg", "txt", "md", "fxmanifest"]);
const assetExtensions = new Set(["yft", "ytd", "ydr", "ydd", "ybn", "ymap", "ytyp", "ycd", "awc", "dds", "png", "jpg", "jpeg", "webp"]);
const referenceExtensions = "yft|ytd|ydr|ydd|ybn|ymap|ytyp|ycd|awc|dds|png|jpg|jpeg|webp|meta|lua|xml|json|cfg";

type XKind = "manifest" | "model" | "texture" | "collision" | "map" | "script" | "meta" | "audio" | "image" | "other";
type XNode = { id: string; path: string; name: string; ext: string; size: number; kind: XKind; fingerprint: string; rageTextureNames: string[] };
type XEdge = { from: string; to: string; type: "reference" | "pair"; label: string };
type MissingRef = { source: string; target: string; confidence: "high" | "medium" };
type Analysis = { nodes: XNode[]; edges: XEdge[]; missing: MissingRef[]; duplicateGroups: XNode[][]; conflicts: XNode[][]; orphans: XNode[]; score: number; totalBytes: number; binaryScanned: number };

function kindOf(path: string): XKind {
  const name = baseName(path).toLowerCase();
  const ext = extOf(name);
  if (name === "fxmanifest.lua" || name === "__resource.lua") return "manifest";
  if (ext === "yft" || ext === "ydr" || ext === "ydd") return "model";
  if (ext === "ytd" || ext === "dds") return "texture";
  if (ext === "ybn") return "collision";
  if (ext === "ymap" || ext === "ytyp") return "map";
  if (ext === "awc") return "audio";
  if (["lua", "js", "ts"].includes(ext)) return "script";
  if (["meta", "xml", "json", "cfg"].includes(ext)) return "meta";
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) return "image";
  return "other";
}

function normalizedStem(path: string) {
  return baseName(path)
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/_hi$/, "")
    .replace(/_(u|r)$/, "")
    .replace(/_lod\d*$/, "")
    .replace(/[^a-z0-9_]+/g, "_");
}

function fastFingerprint(bytes: Uint8Array) {
  let hash = 2166136261 >>> 0;
  const step = Math.max(1, Math.floor(bytes.length / 8192));
  for (let i = 0; i < bytes.length; i += step) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  hash ^= bytes.length;
  return `${bytes.length.toString(16)}-${hash.toString(16).padStart(8, "0")}`;
}

function graphLayout(nodes: XNode[]) {
  const shown = nodes.slice(0, 84);
  const kinds: XKind[] = ["manifest", "meta", "script", "model", "texture", "collision", "map", "audio", "image", "other"];
  const columns = new Map<XKind, number>();
  kinds.forEach((kind, index) => columns.set(kind, index));
  const groups = new Map<XKind, XNode[]>();
  for (const node of shown) groups.set(node.kind, [...(groups.get(node.kind) || []), node]);
  const width = 1160;
  const height = 620;
  const activeKinds = kinds.filter(kind => (groups.get(kind)?.length || 0) > 0);
  const positions = new Map<string, { x: number; y: number }>();
  activeKinds.forEach((kind, col) => {
    const list = groups.get(kind) || [];
    const x = activeKinds.length === 1 ? width / 2 : 60 + col * ((width - 120) / (activeKinds.length - 1));
    list.forEach((node, row) => {
      const y = 70 + (row + 1) * ((height - 140) / (list.length + 1));
      positions.set(node.id, { x, y });
    });
  });
  return { shown, positions, width, height };
}

async function analyseEntries(entries: ResourceEntry[]): Promise<Analysis> {
  const nodes: XNode[] = entries.map((entry, index) => ({
    id: `${index}:${entry.path}`,
    path: entry.path,
    name: baseName(entry.path),
    ext: extOf(entry.path),
    size: entry.bytes.byteLength,
    kind: kindOf(entry.path),
    fingerprint: fastFingerprint(entry.bytes),
    rageTextureNames: [],
  }));
  const byPath = new Map<string, XNode>();
  const byBase = new Map<string, XNode[]>();
  nodes.forEach(node => {
    byPath.set(node.path.toLowerCase(), node);
    const key = node.name.toLowerCase();
    byBase.set(key, [...(byBase.get(key) || []), node]);
  });

  let binaryScanned = 0;
  const rageTextureOwners = new Map<string, XNode[]>();
  const rageCandidates = entries
    .map((entry, index) => ({ entry, node: nodes[index] }))
    .filter(item => ["yft", "ydr", "ydd", "ytd"].includes(item.node.ext) && item.entry.bytes.byteLength <= 96 * 1024 * 1024)
    .slice(0, 36);
  for (const item of rageCandidates) {
    try {
      const arrayBuffer = new ArrayBuffer(item.entry.bytes.byteLength);
      new Uint8Array(arrayBuffer).set(item.entry.bytes);
      const parsed = await parseRageFile(new File([arrayBuffer], item.node.name));
      const names = new Set<string>();
      for (const texture of parsed.textures) names.add(texture.name.toLowerCase());
      for (const drawable of parsed.drawables) for (const mesh of drawable.meshes) {
        if (mesh.textureName) names.add(mesh.textureName.toLowerCase());
        for (const textureName of mesh.textureNames || []) names.add(textureName.toLowerCase());
      }
      item.node.rageTextureNames = Array.from(names).filter(Boolean);
      if (item.node.ext === "ytd") for (const name of item.node.rageTextureNames) {
        rageTextureOwners.set(name, [...(rageTextureOwners.get(name) || []), item.node]);
      }
      binaryScanned++;
    } catch {
      // Some modded/encrypted RAGE files cannot be decoded safely in-browser.
    }
  }

  const edges: XEdge[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (from: XNode, to: XNode, type: XEdge["type"], label: string) => {
    if (from.id === to.id) return;
    const key = `${from.id}|${to.id}|${type}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ from: from.id, to: to.id, type, label });
  };

  const stemGroups = new Map<string, XNode[]>();
  nodes.forEach(node => {
    if (!assetExtensions.has(node.ext)) return;
    const stem = normalizedStem(node.path);
    stemGroups.set(stem, [...(stemGroups.get(stem) || []), node]);
  });
  for (const list of stemGroups.values()) {
    const models = list.filter(node => node.kind === "model");
    const textures = list.filter(node => node.kind === "texture" || node.kind === "image");
    for (const model of models) for (const texture of textures) addEdge(model, texture, "pair", "mesmo asset");
  }
  for (const node of nodes.filter(item => item.kind === "model" && item.rageTextureNames.length)) {
    for (const textureName of node.rageTextureNames) {
      const owners = rageTextureOwners.get(textureName) || [];
      for (const owner of owners) addEdge(node, owner, "reference", `shader: ${textureName}`);
    }
  }

  const missing: MissingRef[] = [];
  const missingKeys = new Set<string>();
  const decoder = new TextDecoder();
  const refRegex = new RegExp(`([A-Za-z0-9_./\\\\-]+\\.(?:${referenceExtensions}))`, "gi");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const node = nodes[i];
    const lowerName = baseName(entry.path).toLowerCase();
    const ext = extOf(lowerName);
    if (!(textExtensions.has(ext) || lowerName === "fxmanifest.lua" || lowerName === "__resource.lua")) continue;
    if (entry.bytes.byteLength > 5 * 1024 * 1024) continue;
    let text = "";
    try { text = decoder.decode(entry.bytes); } catch { continue; }
    const matches = text.match(refRegex) || [];
    for (const raw of matches.slice(0, 800)) {
      const cleaned = raw.replace(/["'`),;}\]]+$/g, "").replace(/\\/g, "/").toLowerCase();
      const targetByPath = byPath.get(cleaned);
      const targetByBase = byBase.get(baseName(cleaned).toLowerCase())?.[0];
      const target = targetByPath || targetByBase;
      if (target) addEdge(node, target, "reference", "referência textual");
      else {
        const missKey = `${node.id}|${cleaned}`;
        if (!missingKeys.has(missKey)) {
          missingKeys.add(missKey);
          missing.push({ source: node.path, target: cleaned, confidence: "high" });
        }
      }
    }
  }

  const fpGroups = new Map<string, XNode[]>();
  nodes.forEach(node => fpGroups.set(node.fingerprint, [...(fpGroups.get(node.fingerprint) || []), node]));
  const duplicateGroups = Array.from(fpGroups.values()).filter(group => group.length > 1 && group[0].size > 0);
  const conflicts = Array.from(byBase.values()).filter(group => group.length > 1 && new Set(group.map(node => node.path.toLowerCase())).size > 1);
  const degree = new Map<string, number>();
  edges.forEach(edge => { degree.set(edge.from, (degree.get(edge.from) || 0) + 1); degree.set(edge.to, (degree.get(edge.to) || 0) + 1); });
  for (const node of nodes.filter(item => item.kind === "model" && item.rageTextureNames.length)) {
    for (const textureName of node.rageTextureNames) {
      if (rageTextureOwners.has(textureName)) continue;
      const key = `${node.id}|rage:${textureName}`;
      if (!missingKeys.has(key)) { missingKeys.add(key); missing.push({ source: node.path, target: `${textureName} (texture RAGE não resolvida)`, confidence: "medium" }); }
    }
  }
  const orphans = nodes.filter(node => ["model", "texture", "collision", "map"].includes(node.kind) && (degree.get(node.id) || 0) === 0);
  const highMissing = missing.filter(item => item.confidence === "high").length;
  const mediumMissing = missing.length - highMissing;
  const penalties = highMissing * 6 + mediumMissing * 2 + conflicts.length * 4 + duplicateGroups.length * 2 + Math.min(orphans.length, 15) * 2;
  const score = Math.max(0, Math.min(100, 100 - penalties));
  return { nodes, edges, missing, duplicateGroups, conflicts, orphans, score, totalBytes: nodes.reduce((sum, node) => sum + node.size, 0), binaryScanned };
}

export function ResourceXray({ onBack }: { onBack: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true); setError(""); setSelectedId(null);
    try {
      const entries = await collectResourceEntries(files);
      if (!entries.length) throw new Error("Nenhum arquivo utilizável foi encontrado.");
      const result = await analyseEntries(entries);
      setAnalysis(result);
      setSelectedId(result.nodes[0]?.id || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao analisar resource.");
      setAnalysis(null);
    } finally { setBusy(false); }
  };

  const selected = analysis?.nodes.find(node => node.id === selectedId) || null;
  const impacts = useMemo(() => {
    if (!analysis || !selected) return { inbound: [] as XEdge[], outbound: [] as XEdge[] };
    return {
      inbound: analysis.edges.filter(edge => edge.to === selected.id),
      outbound: analysis.edges.filter(edge => edge.from === selected.id),
    };
  }, [analysis, selected]);

  const filtered = useMemo(() => {
    if (!analysis) return [];
    const term = query.trim().toLowerCase();
    if (!term) return analysis.nodes;
    return analysis.nodes.filter(node => `${node.path} ${node.kind} ${node.ext}`.toLowerCase().includes(term));
  }, [analysis, query]);

  const layout = useMemo(() => graphLayout(filtered), [filtered]);
  const aside = analysis ? <div className="xray-aside">
    <section className="xray-score-card"><span>RESOURCE HEALTH</span><strong>{analysis.score}</strong><small>/ 100</small><div className="xray-score-track"><i style={{ width: `${analysis.score}%` }} /></div></section>
    <section><h3>RAIO-X</h3><div className="xray-mini-stats"><div><b>{analysis.nodes.length}</b><span>arquivos</span></div><div><b>{analysis.edges.length}</b><span>relações</span></div><div><b>{analysis.binaryScanned}</b><span>RAGE lidos</span></div><div><b>{analysis.missing.length}</b><span>quebradas</span></div></div></section>
    <section><h3>ARQUIVO SELECIONADO</h3>{selected ? <div className="xray-selected"><strong>{selected.name}</strong><span>{selected.path}</span><small>{selected.kind} · {readableBytes(selected.size)}</small><div className="xray-impact-row"><b>{impacts.inbound.length}</b><span>dependem dele</span><b>{impacts.outbound.length}</b><span>ele usa</span></div>{impacts.inbound.length > 0 && <div className="xray-warning"><AlertTriangle size={14}/><span>Se remover este arquivo, {impacts.inbound.length} referência(s) podem quebrar.</span></div>}</div> : <p className="tool-fineprint">Clique em um nó para inspecionar impacto.</p>}</section>
    <section><h3>RELATÓRIO</h3><button className="tool-primary" onClick={async () => {
      const payload = JSON.stringify({ generatedAt: new Date().toISOString(), score: analysis.score, totalBytes: analysis.totalBytes, nodes: analysis.nodes, edges: analysis.edges, missing: analysis.missing, binaryScanned: analysis.binaryScanned, duplicateGroups: analysis.duplicateGroups.map(group => group.map(node => node.path)), conflicts: analysis.conflicts.map(group => group.map(node => node.path)), orphans: analysis.orphans.map(node => node.path) }, null, 2);
      await downloadBlob(new Blob([payload], { type: "application/json" }), "ragecore_xray_report.json");
    }}><Download size={15}/> Baixar relatório</button></section>
  </div> : undefined;

  return <ToolShell title="RageCore X-RAY" badge="EXCLUSIVE" onBack={onBack} aside={aside} status="IMPACT MAP">
    <input ref={inputRef} hidden type="file" multiple accept=".zip,.lua,.meta,.xml,.json,.cfg,.js,.ts,.yft,.ytd,.ydr,.ydd,.ybn,.ymap,.ytyp,.ycd,.awc,.dds,.png,.jpg,.jpeg,.webp,.txt" onChange={event => { void load(Array.from(event.target.files || [])); event.currentTarget.value = ""; }}/>
    <input ref={folderRef} hidden type="file" multiple {...folderAttrs} onChange={event => { void load(Array.from(event.target.files || [])); event.currentTarget.value = ""; }}/>
    {!analysis ? <div className="xray-empty"><div className="xray-orb"><Search size={34}/><span/><span/></div><span className="xray-kicker">DEPENDENCY INTELLIGENCE</span><h2>Veja o resource por dentro.</h2><p>O X-Ray cruza arquivos, referências e pares de assets para mostrar dependências, órfãos, duplicados e o impacto de remover qualquer peça.</p><div className="xray-empty-actions"><button onClick={() => inputRef.current?.click()} disabled={busy}>{busy ? <LoaderCircle className="spin" size={16}/> : <UploadCloud size={16}/>} Selecionar ZIP / arquivos</button><button onClick={() => folderRef.current?.click()} disabled={busy}><FolderOpen size={16}/> Selecionar pasta</button></div>{error && <div className="xray-error"><AlertTriangle size={15}/>{error}</div>}</div> : <div className="xray-workspace">
      <header className="xray-toolbar"><div><span>IMPACT MAP</span><strong>{readableBytes(analysis.totalBytes)} analisados</strong></div><div className="xray-search"><Search size={15}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar arquivo, tipo ou extensão…"/></div><button onClick={() => { setAnalysis(null); setSelectedId(null); setQuery(""); }}><UploadCloud size={14}/> Novo scan</button></header>
      <div className="xray-health-strip"><div className={analysis.missing.length ? "warn" : "ok"}>{analysis.missing.length ? <AlertTriangle size={15}/> : <CheckCircle2 size={15}/>}<span><b>{analysis.missing.length}</b> referências ausentes</span></div><div className={analysis.conflicts.length ? "warn" : "ok"}><ShieldCheck size={15}/><span><b>{analysis.conflicts.length}</b> conflitos de nome</span></div><div className={analysis.duplicateGroups.length ? "warn" : "ok"}><Search size={15}/><span><b>{analysis.duplicateGroups.length}</b> duplicados prováveis</span></div></div>
      <div className="xray-graph-wrap"><svg className="xray-graph" viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label="Mapa de dependências do resource"><defs><filter id="xrayGlow"><feGaussianBlur stdDeviation="3" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>{analysis.edges.map((edge, index) => { const a = layout.positions.get(edge.from), b = layout.positions.get(edge.to); if (!a || !b) return null; const active = selectedId === edge.from || selectedId === edge.to; return <path key={`${edge.from}-${edge.to}-${index}`} d={`M ${a.x} ${a.y} C ${(a.x+b.x)/2} ${a.y}, ${(a.x+b.x)/2} ${b.y}, ${b.x} ${b.y}`} className={`xray-edge ${edge.type} ${active ? "active" : ""}`}/>; })}{layout.shown.map(node => { const pos = layout.positions.get(node.id)!; const active = node.id === selectedId; const dim = Boolean(selectedId && !analysis.edges.some(edge => (edge.from === selectedId && edge.to === node.id) || (edge.to === selectedId && edge.from === node.id)) && node.id !== selectedId); return <g key={node.id} transform={`translate(${pos.x},${pos.y})`} className={`xray-node kind-${node.kind} ${active ? "active" : ""} ${dim ? "dim" : ""}`} onClick={() => setSelectedId(node.id)} role="button"><circle r={active ? 11 : 8}/><circle className="pulse" r={active ? 17 : 13}/><text x="0" y="24" textAnchor="middle">{node.name.length > 18 ? `${node.name.slice(0,15)}…` : node.name}</text></g>; })}</svg>{filtered.length > layout.shown.length && <span className="xray-graph-limit">Mostrando 84 de {filtered.length} nós · use a busca para filtrar.</span>}</div>
      <div className="xray-bottom-grid"><section><header><span>REFERÊNCIAS QUEBRADAS</span><b>{analysis.missing.length}</b></header><div className="xray-list">{analysis.missing.length ? analysis.missing.slice(0,7).map((item,index)=><article key={`${item.source}-${item.target}-${index}`}><AlertTriangle size={14}/><div><strong>{baseName(item.target)}</strong><small>{item.confidence === "medium" ? "referência RAGE não encontrada no pack; pode ser textura nativa" : `referenciado por ${baseName(item.source)}`}</small></div></article>) : <article className="clean"><CheckCircle2 size={14}/><div><strong>Nenhuma referência textual quebrada</strong><small>O scan não encontrou caminhos ausentes nos arquivos de texto.</small></div></article>}</div></section><section><header><span>ÓRFÃOS / SEM RELAÇÃO</span><b>{analysis.orphans.length}</b></header><div className="xray-list">{analysis.orphans.length ? analysis.orphans.slice(0,7).map(node=><article key={node.id} onClick={()=>setSelectedId(node.id)}><Search size={14}/><div><strong>{node.name}</strong><small>{node.kind} · {readableBytes(node.size)}</small></div></article>) : <article className="clean"><CheckCircle2 size={14}/><div><strong>Nenhum órfão óbvio</strong><small>Os assets principais possuem alguma relação detectável.</small></div></article>}</div></section></div>
    </div>}
  </ToolShell>;
}
