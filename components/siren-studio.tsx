"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Download, FileCode2, Play, Siren, Square, UploadCloud } from "lucide-react";
import { collectResourceEntries, extOf } from "@/lib/resource/files";
import { parseUploads } from "@/lib/rage/client";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";
import { ModelPreview } from "./model-preview";
import { ToolShell } from "./tool-shell";
import { UploadedFileLibrary } from "./uploaded-file-library";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";

type Direction = "Front" | "Rear" | "Left" | "Right";
type SirenLight = { name: string; color: string; direction: Direction; multiples: number; group: number; intensity: number; scale: number; steps: boolean[] };

const COLORS = ["#ff474d", "#4285f4", "#ffffff", "#f4a51c", "#a855f7", "#22c55e", "#38bdf8", "#ec4899"];
const makeSteps = () => Array.from({ length: 32 }, () => false);
const DEFAULT_LIGHTS: SirenLight[] = [
  { name: "Emergency Red", color: "#ff474d", direction: "Front", multiples: 2, group: 1, intensity: 3.5, scale: 100, steps: makeSteps() },
  { name: "Emergency Blue", color: "#4285f4", direction: "Front", multiples: 2, group: 1, intensity: 3.5, scale: 100, steps: makeSteps() },
  { name: "Emergency White", color: "#ffffff", direction: "Rear", multiples: 2, group: 1, intensity: 3.2, scale: 100, steps: makeSteps() },
  { name: "Emergency Amber", color: "#f4a51c", direction: "Rear", multiples: 2, group: 1, intensity: 3.0, scale: 100, steps: makeSteps() },
];

function sequencerFromSteps(steps: boolean[]) { let value = 0; for (let i = 0; i < Math.min(32, steps.length); i++) if (steps[i]) value = (value | (1 << i)) >>> 0; return value >>> 0; }
function stepsFromSequencer(value: number) { const unsigned = value >>> 0; return Array.from({ length: 32 }, (_, i) => Boolean(unsigned & (1 << i))); }
function gtaColor(color: string) { return `0xFF${color.replace("#", "").toUpperCase().padStart(6, "0").slice(0, 6)}`; }
function htmlColor(value: string | null | undefined) { const clean = (value || "").replace(/^0x/i, "").padStart(8, "0"); return `#${clean.slice(-6)}`; }
function xmlEscape(value: string) { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function directItems(parent: Element | null) { return parent ? Array.from(parent.children).filter((child) => child.tagName.toLowerCase() === "item") : []; }
function attrValue(parent: Element | null, selector: string, fallback = "") { return parent?.querySelector(selector)?.getAttribute("value") || fallback; }
function textValue(parent: Element | null, selector: string, fallback = "") { return parent?.querySelector(selector)?.textContent?.trim() || fallback; }

function makeCarcols(id: number, name: string, bpm: number, lights: SirenLight[]) {
  const sirenItems = lights.map((light, index) => `      <Item> <!-- RageCore light ${index + 1}: ${xmlEscape(light.name)} -->
        <rotation>
          <delta value="0.00000000"/><start value="0.00000000"/><speed value="3.00000000"/><sequencer value="4294967295"/><multiples value="1"/><direction value="false"/><syncToBpm value="true"/>
        </rotation>
        <flashiness>
          <delta value="0.00000000"/><start value="0.00000000"/><speed value="0.00000000"/><sequencer value="${sequencerFromSteps(light.steps)}"/><multiples value="${Math.max(1, Math.round(light.multiples))}"/><direction value="${light.direction === "Rear" || light.direction === "Right" ? "true" : "false"}"/><syncToBpm value="true"/>
        </flashiness>
        <corona><intensity value="${Math.max(0, light.intensity * 12).toFixed(8)}"/><size value="1.00000000"/><pull value="0.15000000"/><faceCamera value="false"/></corona>
        <color value="${gtaColor(light.color)}"/>
        <intensity value="${Math.max(0, light.intensity).toFixed(8)}"/><lightGroup value="${Math.max(0, Math.round(light.group))}"/><rotate value="false"/><scale value="true"/><scaleFactor value="${Math.max(1, Math.round(light.scale))}"/><flash value="true"/><light value="true"/><spotLight value="true"/><castShadows value="false"/>
      </Item>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CVehicleModelInfoVarGlobal>
  <Sirens>
    <Item>
      <id value="${Math.max(1, Math.round(id))}"/>
      <name>${xmlEscape(name)}</name>
      <timeMultiplier value="1.00000000"/>
      <lightFalloffMax value="90.00000000"/>
      <lightFalloffExponent value="10.00000000"/>
      <lightInnerConeAngle value="2.29061000"/>
      <lightOuterConeAngle value="70.00000000"/>
      <lightOffset value="0.00000000"/>
      <textureName>VehicleLight_sirenlight</textureName>
      <sequencerBpm value="${Math.max(1, Math.round(bpm))}"/>
      <leftHeadLight><sequencer value="0"/></leftHeadLight><rightHeadLight><sequencer value="0"/></rightHeadLight><leftTailLight><sequencer value="0"/></leftTailLight><rightTailLight><sequencer value="0"/></rightTailLight>
      <leftHeadLightMultiples value="1"/><rightHeadLightMultiples value="1"/><leftTailLightMultiples value="2"/><rightTailLightMultiples value="2"/><useRealLights value="true"/>
      <sirens>
${sirenItems}
      </sirens>
    </Item>
  </Sirens>
  <Lights/>
  <Kits/>
</CVehicleModelInfoVarGlobal>
`;
}

function applyPattern(name: string, lights: SirenLight[]) {
  const next = lights.map((light) => ({ ...light, steps: makeSteps() }));
  for (let step = 0; step < 32; step++) {
    if (name === "alternating") next.forEach((light, index) => { light.steps[step] = (step + index) % 2 === 0; });
    else if (name === "double") next.forEach((light, index) => { light.steps[step] = (Math.floor(step / 2) + index) % 2 === 0; });
    else if (name === "sweep") next.forEach((light, index) => { light.steps[step] = step % next.length === index; });
    else if (name === "split") next.forEach((light, index) => { light.steps[step] = step % 8 < 4 ? index < 2 : index >= 2; });
    else if (name === "fixed") next.forEach((light) => { light.steps[step] = true; });
  }
  return next;
}

export function SirenStudio({ onBack }: { onBack: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null); const carcolsRef = useRef<HTMLInputElement>(null); const [settingsReady, setSettingsReady] = useState(false); const [lights, setLights] = useState<SirenLight[]>(() => applyPattern("alternating", DEFAULT_LIGHTS)); const [selected, setSelected] = useState(0); const [id, setId] = useState(210); const [name, setName] = useState("RageCore custom siren"); const [bpm, setBpm] = useState(720); const [playing, setPlaying] = useState(false); const [playStep, setPlayStep] = useState(0); const [loading, setLoading] = useState(false); const [notice, setNotice] = useState("Monte a sequência ou importe um carcols.meta existente.");
  const [assets, setAssets] = useState<ParsedAsset[]>([]); const [entries, setEntries] = useState<Awaited<ReturnType<typeof collectResourceEntries>>>([]); const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const meshes = useMemo<ParsedMesh[]>(() => { const yfts = assets.filter((asset) => asset.kind === "yft"); const primary = choosePrimaryVehicleYft(entries); const primaryName = primary?.path.split(/[\\/]/).pop()?.toLowerCase(); return (yfts.find((asset) => asset.fileName.toLowerCase() === primaryName) || yfts[0])?.drawables.flatMap((drawable) => drawable.meshes) || []; }, [assets, entries]);
  const active = lights[selected] || lights[0];

  useEffect(() => { if (!playing) return; const delay = Math.max(45, Math.round(60000 / Math.max(60, bpm) / 4)); const timer = window.setInterval(() => setPlayStep((step) => (step + 1) % 32), delay); return () => window.clearInterval(timer); }, [playing, bpm]);
  useEffect(() => { void loadWorkspaceFiles("siren-studio-asset").then((files) => { if (files.length) void loadVehicle(files); }).catch(() => undefined); }, []);
  useEffect(() => {
    try { const raw = window.localStorage.getItem("atlas:siren-studio:v1"); if (raw) { const saved = JSON.parse(raw) as { id?: number; name?: string; bpm?: number; lights?: SirenLight[]; updatedAt?: number }; const fresh = Boolean(saved.updatedAt && Date.now() - saved.updatedAt <= 7 * 24 * 60 * 60 * 1000); if (fresh) { if (typeof saved.id === "number") setId(saved.id); if (typeof saved.name === "string") setName(saved.name); if (typeof saved.bpm === "number") setBpm(saved.bpm); if (Array.isArray(saved.lights) && saved.lights.length === 4) setLights(saved.lights.map((light) => ({ ...light, steps: Array.from({ length: 32 }, (_, index) => Boolean(light.steps?.[index])) }))); } } } catch {} finally { setSettingsReady(true); }
  }, []);
  useEffect(() => { if (!settingsReady) return; try { window.localStorage.setItem("atlas:siren-studio:v1", JSON.stringify({ id, name, bpm, lights, updatedAt: Date.now() })); } catch {} }, [settingsReady, id, name, bpm, lights]);

  const patchActive = (patch: Partial<SirenLight>) => setLights((current) => current.map((light, index) => index === selected ? { ...light, ...patch } : light));
  const toggleCell = (step: number, lightIndex: number) => setLights((current) => current.map((light, index) => index === lightIndex ? { ...light, steps: light.steps.map((value, i) => i === step ? !value : value) } : light));
  const loadVehicle = async (files: File[]) => {
    setLoading(true); setNotice("Lendo veículo para preview…");
    try { const [parsed, resourceEntries] = await Promise.all([parseUploads(files), collectResourceEntries(files)]); setAssets(parsed.assets); setEntries(resourceEntries); setSourceFiles(files); void saveWorkspaceFiles("siren-studio-asset", files); void saveUploadedFiles(files, "siren-studio"); setNotice(`${parsed.assets.filter((asset) => asset.kind === "yft").length} YFT(s) carregado(s) no preview.`); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao abrir veículo."); } finally { setLoading(false); }
  };
  const importCarcols = async (file: File) => {
    try {
      const xml = await file.text(); const doc = new DOMParser().parseFromString(xml, "application/xml"); if (doc.querySelector("parsererror")) throw new Error("XML inválido.");
      const sirensRoot = doc.querySelector("CVehicleModelInfoVarGlobal > Sirens") || doc.querySelector("Sirens"); const setting = directItems(sirensRoot)[0]; if (!setting) throw new Error("Nenhum Sirens/Item encontrado.");
      setId(Number(attrValue(setting, ":scope > id", "210")) || 210); setName(textValue(setting, ":scope > name", "RageCore imported siren")); setBpm(Number(attrValue(setting, ":scope > sequencerBpm", "720")) || 720);
      const inner = Array.from(setting.children).find((child) => child.tagName.toLowerCase() === "sirens") || null; const items = directItems(inner).slice(0, 4);
      const imported: SirenLight[] = DEFAULT_LIGHTS.map((fallback, index): SirenLight => { const item = items[index]; if (!item) return { ...fallback, steps: makeSteps() }; const seq = Number(attrValue(item, "flashiness > sequencer", "0")) >>> 0; const direction: Direction = attrValue(item, "flashiness > direction", "false") === "true" ? "Rear" : "Front"; return { ...fallback, name: `Siren ${index + 1}`, color: htmlColor(attrValue(item, ":scope > color", gtaColor(fallback.color))), intensity: Number(attrValue(item, ":scope > intensity", String(fallback.intensity))) || fallback.intensity, group: Number(attrValue(item, ":scope > lightGroup", String(fallback.group))) || 0, scale: Number(attrValue(item, ":scope > scaleFactor", String(fallback.scale))) || fallback.scale, multiples: Number(attrValue(item, "flashiness > multiples", String(fallback.multiples))) || fallback.multiples, direction, steps: stepsFromSequencer(seq) }; });
      setLights(imported); setSelected(0); setNotice(`Importado: ${file.name} · ${items.length} luz(es) lidas.`); void saveUploadedFiles([file], "siren-studio");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao importar carcols.meta."); }
  };
  const exportCarcols = async () => { const xml = makeCarcols(id, name, bpm, lights); await downloadBlobWithCredits(new Blob([xml], { type: "application/xml;charset=utf-8" }), "carcols.meta", "sirens"); setNotice("carcols.meta gerado. Vincule o mesmo sirenSettings ID no carvariations.meta do veículo."); };
  const openLibraryFile = (file: File) => { const ext = extOf(file.name); if (ext === "meta" && /carcols/i.test(file.name)) { void importCarcols(file); return; } const combined = [...sourceFiles, file].filter((item, index, all) => all.findIndex((candidate) => candidate.name === item.name && candidate.size === item.size) === index); void loadVehicle(combined); };

  return <ToolShell title="SIREN STUDIO" badge="NEW" onBack={onBack} status="CARCOLS / SEQUENCER">
    <input ref={inputRef} hidden type="file" multiple accept=".zip,.yft,.ytd,.meta" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void loadVehicle(files); event.currentTarget.value = ""; }}/>
    <input ref={carcolsRef} hidden type="file" accept=".meta,.xml" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importCarcols(file); event.currentTarget.value = ""; }}/>
    <div className="atlas-siren-studio">
      <header className="atlas-siren-topbar"><div className="atlas-siren-heading"><Siren size={18}/><span><small>RageCore / VEHICLE</small><strong>Siren Sequencer</strong></span></div><div className="atlas-siren-toolbar-actions"><label>ID<input aria-label="Siren ID" type="number" min={1} max={65535} value={id} onChange={(e) => setId(Number(e.target.value) || 1)}/></label><label>BPM<input aria-label="BPM" type="number" min={60} max={2000} value={bpm} onChange={(e) => setBpm(Number(e.target.value) || 720)}/></label><button title="Importar carcols.meta" onClick={() => carcolsRef.current?.click()}><FileCode2 size={14}/><span>Importar carcols</span></button><button title="Carregar veículo" onClick={() => inputRef.current?.click()}><UploadCloud size={14}/><span>Veículo</span></button><button title="Baixar carcols.meta" className="primary" onClick={() => void exportCarcols()}><Download size={14}/><span>Baixar carcols.meta</span></button></div></header>
      <div className="atlas-siren-layout">
        <aside className="atlas-siren-controls"><section><span>LUZ</span><b>{selected + 1} de {lights.length}</b></section><label>Nome<input value={active.name} onChange={(e) => patchActive({ name: e.target.value })}/></label><label>Cor<div className="atlas-siren-colors">{COLORS.map((color) => <button key={color} style={{ background: color }} className={active.color.toLowerCase() === color ? "active" : ""} onClick={() => patchActive({ color })}/>)}</div></label><label>Direção<select value={active.direction} onChange={(e) => patchActive({ direction: e.target.value as Direction })}><option>Front</option><option>Rear</option><option>Left</option><option>Right</option></select></label><div className="atlas-siren-double"><label>Múltiplos<input type="number" min={1} max={8} value={active.multiples} onChange={(e) => patchActive({ multiples: Number(e.target.value) || 1 })}/></label><label>Grupo<input type="number" min={0} max={8} value={active.group} onChange={(e) => patchActive({ group: Number(e.target.value) || 0 })}/></label></div><div className="atlas-siren-double"><label>Intensidade<input type="number" step="0.1" min={0} value={active.intensity} onChange={(e) => patchActive({ intensity: Number(e.target.value) || 0 })}/></label><label>Escala<input type="number" min={1} value={active.scale} onChange={(e) => patchActive({ scale: Number(e.target.value) || 1 })}/></label></div><div className="atlas-siren-actions"><button onClick={() => patchActive({ steps: active.steps.map(() => true) })}>⚡ Preencher</button><button onClick={() => patchActive({ steps: active.steps.map((value) => !value) })}>⇄ Inverter</button><button onClick={() => patchActive({ steps: active.steps.map(() => false) })}>⌫ Limpar</button></div><section><span>PADRÕES</span><b>{lights.reduce((sum, light) => sum + light.steps.filter(Boolean).length, 0)}/{lights.length * 32} células</b></section><div className="atlas-siren-patterns"><button onClick={() => setLights(applyPattern("alternating", lights))}>Alternado</button><button onClick={() => setLights(applyPattern("double", lights))}>Duplo</button><button onClick={() => setLights(applyPattern("sweep", lights))}>Varredura</button><button onClick={() => setLights(applyPattern("split", lights))}>Dividido</button><button onClick={() => setLights(applyPattern("fixed", lights))}>Fixo</button><button onClick={() => setLights(applyPattern("clear", lights))}>Limpar tudo</button></div><label>Nome do preset<input value={name} onChange={(e) => setName(e.target.value)}/></label><p>{notice}</p></aside>
        <main className="atlas-siren-sequencer"><header><button className={playing ? "active" : ""} onClick={() => setPlaying((value) => !value)}>{playing ? <Square size={14}/> : <Play size={14}/>} {playing ? "Parar" : "Reproduzir"}</button><span>Etapa <b>{playStep + 1}</b> de 32</span><small>{lights.length} luzes · sequencer real de 32 bits</small></header><div className="atlas-siren-light-tabs">{lights.map((light, index) => <button key={`${light.name}-${index}`} className={selected === index ? "active" : ""} style={{ "--siren-color": light.color } as CSSProperties} onClick={() => setSelected(index)}><i/>{index + 1}<span>{light.name}</span></button>)}</div><div className="atlas-siren-grid"><div className="atlas-siren-grid-head"><span>ETAPA</span>{lights.map((light, index) => <b key={index}>{index + 1}</b>)}</div>{Array.from({ length: 32 }, (_, step) => <div key={step} className={`atlas-siren-row ${playing && playStep === step ? "playing" : ""}`}><span>{step + 1}</span>{lights.map((light, lightIndex) => <button key={lightIndex} style={{ "--siren-color": light.color } as CSSProperties} className={light.steps[step] ? "on" : ""} onClick={() => toggleCell(step, lightIndex)}/>)}</div>)}</div></main>
        <aside className="atlas-siren-right"><section className="atlas-siren-vehicle-preview"><header><span>PREVIEW DO VEÍCULO</span><b>{loading ? "LENDO" : meshes.length ? "READY" : "SEM YFT"}</b></header><div>{loading ? <ThoughtLine working label="Carregando veículo…" steps={["Lendo YFT", "Conectando YTD", "Preparando preview"]} fontSize={12}/> : meshes.length ? <ModelPreview meshes={meshes} textures={textures} framing="vehicle" showGrid={false} selectionTint={false}/> : <button onClick={() => inputRef.current?.click()}><Siren size={25}/><span>Solte um YFT/YTD para visualizar</span><b>Escolher arquivo</b></button>}</div><footer>{lights.map((light, index) => <i key={index} className={light.steps[playStep] ? "on" : ""} style={{ "--siren-color": light.color } as CSSProperties}/>)}</footer></section><section className="atlas-siren-meta"><div><span>Siren ID</span><b>{id}</b></div><div><span>BPM</span><b>{bpm}</b></div><div><span>Sequencer</span><b>{sequencerFromSteps(active.steps)}</b></div><small>Use o mesmo ID em &lt;sirenSettings value=&quot;{id}&quot;/&gt; no carvariations.meta.</small></section><UploadedFileLibrary compact title="Arquivos salvos" onOpen={openLibraryFile}/></aside>
      </div>
    </div>
  </ToolShell>;
}
