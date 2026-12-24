"use client";

import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Download, Gauge, RotateCcw, UploadCloud } from "lucide-react";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { HANDLING_GROUPS, applyHandlingPreset, handlingDiff, parseHandlingMeta, patchHandlingEntry, validateHandling, type HandlingEntry, type HandlingPreset } from "@/lib/developer-suite/handling";
import { ToolShell } from "./tool-shell";

const BASIC_FIELDS = [
  ["fMass", "Mass", 300, 10000, 10],
  ["fInitialDriveForce", "Acceleration", 0.05, 2.5, 0.01],
  ["fInitialDriveMaxFlatVel", "Top speed influence", 20, 500, 1],
  ["fBrakeForce", "Brake", 0.05, 5, 0.01],
  ["fTractionCurveMax", "Traction / grip", 0.2, 6, 0.01],
  ["fSuspensionForce", "Suspension", 0.1, 12, 0.05],
  ["fSteeringLock", "Steering", 10, 70, 0.5],
  ["fDownforceModifier", "Downforce", 0, 20, 0.05],
  ["fDriveBiasFront", "Drive bias", 0, 1, 0.01],
] as const;

const PRESETS: HandlingPreset[] = ["stock", "street", "sport", "super", "drift", "offroad", "police", "drag"];

function cloneScalars(entry?: HandlingEntry) { return { ...(entry?.scalars || {}) }; }

export function HandlingLab({ onBack }: { onBack: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [sourceXml, setSourceXml] = useState("");
  const [sourceName, setSourceName] = useState("handling.meta");
  const [entries, setEntries] = useState<HandlingEntry[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const [compareName, setCompareName] = useState("");
  const [edited, setEdited] = useState<Record<string, number>>({});
  const [editedVectors, setEditedVectors] = useState<Record<string, { x: number; y: number; z: number }>>({});
  const [mode, setMode] = useState<"basic" | "advanced">("basic");
  const [notice, setNotice] = useState("Importe handling.meta para começar. Nenhum valor é aplicado até você exportar.");

  const selected = useMemo(() => entries.find((entry) => entry.name === selectedName) || entries[0], [entries, selectedName]);
  const compare = useMemo(() => entries.find((entry) => entry.name === compareName), [entries, compareName]);
  const current = useMemo(() => ({ ...(selected?.scalars || {}), ...edited }), [selected, edited]);
  const currentVectors = useMemo(() => ({ ...(selected?.vectors || {}), ...editedVectors }), [selected, editedVectors]);
  const issues = useMemo(() => selected ? validateHandling({ ...selected, scalars: current }) : [], [selected, current]);
  const diffs = useMemo(() => selected ? handlingDiff(selected.scalars, current) : [], [selected, current]);
  const vectorDiffs = useMemo(() => selected ? Object.entries(currentVectors).flatMap(([field, after]) => { const before = selected.vectors[field]; if (!before || (Math.abs(before.x-after.x)<1e-9 && Math.abs(before.y-after.y)<1e-9 && Math.abs(before.z-after.z)<1e-9)) return []; return [{ field, before, after }]; }) : [], [selected, currentVectors]);

  const load = async (file?: File) => {
    if (!file) return;
    try {
      const xml = await file.text();
      const parsed = parseHandlingMeta(xml);
      if (!parsed.length) throw new Error("Nenhum Item type=\"CHandlingData\" foi encontrado.");
      setSourceXml(xml); setSourceName(file.name); setEntries(parsed); setSelectedName(parsed[0].name); setCompareName(parsed[1]?.name || ""); setEdited({}); setEditedVectors({});
      setNotice(`${parsed.length} HandlingData carregado(s). Entries não editadas serão preservadas byte/textualmente no export sempre que possível.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao abrir handling.meta."); }
  };

  const changeSelected = (name: string) => { setSelectedName(name); setEdited({}); setEditedVectors({}); };
  const update = (field: string, value: number) => setEdited((state) => ({ ...state, [field]: value }));
  const resetField = (field: string) => setEdited((state) => { const next = { ...state }; delete next[field]; return next; });
  const updateVector = (field: string, axis: "x" | "y" | "z", value: number) => setEditedVectors((state) => ({ ...state, [field]: { ...(currentVectors[field] || { x: 0, y: 0, z: 0 }), [axis]: value } }));
  const resetVector = (field: string) => setEditedVectors((state) => { const next = { ...state }; delete next[field]; return next; });
  const restore = () => { setEdited({}); setEditedVectors({}); setNotice("Valores restaurados para o handling original selecionado."); };
  const preset = (value: HandlingPreset) => {
    if (!selected) return;
    const next = applyHandlingPreset(selected.scalars, value);
    const changes = Object.fromEntries(Object.entries(next).filter(([field, after]) => Math.abs(after - (selected.scalars[field] ?? after)) > 1e-9));
    setEdited(changes);
    setEditedVectors({});
    setNotice(value === "stock" ? "Preset Stock restaurou a baseline." : `Preset ${value.toUpperCase()} aplicado como ponto de partida. Revise os valores antes de exportar.`);
  };

  const copyGroup = (group: string) => {
    if (!selected || !compare) return;
    const fields = HANDLING_GROUPS[group] || [];
    setEdited((state) => {
      const next = { ...state };
      for (const field of fields) if (Number.isFinite(compare.scalars[field])) next[field] = compare.scalars[field];
      return next;
    });
    setNotice(`${group}: valores copiados de ${compare.name} para ${selected.name}.`);
  };

  const exportMeta = async () => {
    if (!selected || !sourceXml) return;
    if (issues.some((issue) => issue.level === "error")) { setNotice("Export bloqueado: existem erros críticos no handling selecionado."); return; }
    try {
      const xml = patchHandlingEntry(sourceXml, selected.name, edited, editedVectors);
      const parsed = parseHandlingMeta(xml).find((entry) => entry.name === selected.name);
      if (!parsed) throw new Error("Validação pós-export não reencontrou o HandlingData editado.");
      const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
      await downloadBlobWithCredits(blob, sourceName || "handling.meta", "handlinglab");
      setNotice(`handling.meta exportado. ${diffs.length + vectorDiffs.length} campo(s) alterado(s); demais entries preservadas.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao exportar handling.meta."); }
  };

  const aside = <div className="v80-side-stack"><section><h3>HANDLING</h3><button className="tool-primary" onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Importar handling.meta</button>{entries.length > 0 && <><label>Vehicle / HandlingData<select value={selected?.name || ""} onChange={(event) => changeSelected(event.target.value)}>{entries.map((entry) => <option key={entry.name}>{entry.name}</option>)}</select></label><div className="v80-toggle"><button className={mode === "basic" ? "active" : ""} onClick={() => setMode("basic")}>Basic</button><button className={mode === "advanced" ? "active" : ""} onClick={() => setMode("advanced")}>Advanced</button></div></>}</section>{selected && <><section><h3>PRESETS</h3><div className="handling-preset-grid">{PRESETS.map((item) => <button key={item} onClick={() => preset(item)}>{item}</button>)}</div><small>Presets são pontos de partida, não medições de 0–100. Nenhuma estimativa é apresentada como fato.</small></section><section><h3>COMPARE / COPY</h3><select value={compareName} onChange={(event) => setCompareName(event.target.value)}><option value="">Selecione outro handling…</option>{entries.filter((entry) => entry.name !== selected.name).map((entry) => <option key={entry.name}>{entry.name}</option>)}</select>{compare && Object.keys(HANDLING_GROUPS).map((group) => <button key={group} onClick={() => copyGroup(group)}><Copy size={12}/> Copiar {group}</button>)}</section><section><h3>EXPORT</h3><button onClick={restore}><RotateCcw size={13}/> Restore Original</button><button className="tool-primary" onClick={() => void exportMeta()}><Download size={14}/> Export handling.meta</button><small>{notice}</small></section></>}</div>;

  return <ToolShell title="RageCore HANDLING LAB" badge="NEW" onBack={onBack} aside={aside}>
    <input ref={inputRef} hidden type="file" accept=".meta,.xml,text/xml" onChange={(event) => { void load(event.target.files?.[0]); event.currentTarget.value = ""; }}/>
    {!selected ? <div className="clean-tool-center"><div className="clean-tool-icon"><Gauge size={28}/></div><h2>Handling.meta sem edição no escuro</h2><p>Importe o arquivo, ajuste física em modo amigável ou avançado, compare entries e exporte preservando o restante.</p><button onClick={() => inputRef.current?.click()}><UploadCloud size={15}/> Abrir handling.meta</button></div> : <div className="handling-lab">
      <header><div><Gauge size={17}/><span><strong>{selected.name}</strong><small>{Object.keys(selected.scalars).length} escalares · {Object.keys(selected.vectors).length} vetores detectados</small></span></div><div><b>{diffs.length + vectorDiffs.length}</b><span>campos alterados</span></div></header>
      {mode === "basic" ? <div className="handling-basic-grid">{BASIC_FIELDS.filter(([field]) => Number.isFinite(current[field])).map(([field, label, min, max, step]) => <article key={field}><header><strong>{label}</strong><button onClick={() => resetField(field)} disabled={!(field in edited)}><RotateCcw size={11}/></button></header><input type="range" min={min} max={max} step={step} value={current[field]} onChange={(event) => update(field, Number(event.target.value))}/><div><input type="number" step={step} value={current[field]} onChange={(event) => update(field, Number(event.target.value))}/><code>{field}</code></div></article>)}</div> : <div className="handling-advanced">{Object.entries(HANDLING_GROUPS).map(([group, fields]) => <section key={group}><h3>{group}</h3>{fields.filter((field) => Number.isFinite(current[field])).map((field) => <label key={field}><span>{field}</span><input type="number" step="0.001" value={current[field]} onChange={(event) => update(field, Number(event.target.value))}/><button onClick={() => resetField(field)} disabled={!(field in edited)}><RotateCcw size={11}/></button></label>)}</section>)}{Object.keys(currentVectors).length > 0 && <section className="handling-vector-section"><h3>Vectors</h3>{Object.entries(currentVectors).map(([field, vector]) => <div className="handling-vector-row" key={field}><span>{field}</span>{(["x","y","z"] as const).map((axis) => <label key={axis}><b>{axis.toUpperCase()}</b><input type="number" step="0.001" value={vector[axis]} onChange={(event) => updateVector(field, axis, Number(event.target.value))}/></label>)}<button onClick={() => resetVector(field)} disabled={!(field in editedVectors)}><RotateCcw size={11}/></button></div>)}</section>}</div>}
      <div className="handling-bottom"><section><h3>VALIDATOR</h3>{issues.length ? issues.map((issue, index) => <p className={issue.level} key={`${issue.field}-${index}`}>{issue.level === "error" ? <AlertTriangle size={13}/> : <AlertTriangle size={13}/>}<span><b>{issue.field}</b>{issue.message}</span></p>) : <p className="ok"><CheckCircle2 size={13}/><span><b>Sem inconsistência óbvia</b>Os valores editados passaram nas validações locais.</span></p>}</section><section><h3>ORIGINAL VS EDITED</h3>{diffs.length || vectorDiffs.length ? <>{diffs.slice(0, 20).map((item) => <div key={item.field}><code>{item.field}</code><span>{item.before.toFixed(4)}</span><b>→</b><strong>{item.after.toFixed(4)}</strong></div>)}{vectorDiffs.slice(0, 8).map((item) => <div key={item.field}><code>{item.field}</code><span>{item.before.x.toFixed(3)}, {item.before.y.toFixed(3)}, {item.before.z.toFixed(3)}</span><b>→</b><strong>{item.after.x.toFixed(3)}, {item.after.y.toFixed(3)}, {item.after.z.toFixed(3)}</strong></div>)}</> : <small>Nenhum campo alterado.</small>}</section></div>
    </div>}
  </ToolShell>;
}
