"use client";

import { downloadBlobWithCredits } from "@/lib/credits/client";
import { Check, Copy, Download, FolderOpen, Upload } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { SEV_LABEL, SEV_ORDER, type Finding } from "@/lib/engines/lua";
import { collectResourceEntriesFromMemory, type ResourceEntry } from "@/lib/resource/files";
const CountUp = ({ to }: { to: number; duration?: number; key?: unknown }) => <>{to}</>;

export const Toast = createContext<(m: string, err?: boolean) => void>(() => {});
export const useToast = () => useContext(Toast);
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Estado salvo neste computador. */
export function useSaved<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void] {
  const [v, set] = useState<T>(() => { try { const r = localStorage.getItem("ragecore:" + key); if (r) { const p = JSON.parse(r); return init && typeof init === "object" && !Array.isArray(init) ? { ...init, ...p } : p; } } catch { /* valor inválido: usa o padrão */ } return init; });
  useEffect(() => { const t = setTimeout(() => { try { localStorage.setItem("ragecore:" + key, JSON.stringify(v)); } catch { /* sem espaço */ } }, 250); return () => clearTimeout(t); }, [key, v]);
  return [v, set];
}
export function download(data: BlobPart | Blob, name: string, type = "text/plain;charset=utf-8") { void downloadBlobWithCredits(data instanceof Blob ? data : new Blob([data], { type }), name).catch(() => { /* o App mostra o motivo */ }); }
export async function zipDownload(files: Record<string, string | Uint8Array>, name: string) { const Z = (await import("jszip")).default, z = new Z(); for (const [p, d] of Object.entries(files)) z.file(p, d); download(await z.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } }), name); }
async function copyText(t: string) { try { await navigator.clipboard.writeText(t); } catch { const a = document.createElement("textarea"); a.value = t; a.style.position = "fixed"; a.style.opacity = "0"; document.body.append(a); a.select(); const ok = document.execCommand("copy"); a.remove(); if (!ok) throw new Error("Não foi possível copiar"); } }

export function CopyBtn({ text, label = "Copiar", sm = true }: { text: string; label?: string; sm?: boolean }) { const toast = useToast(); const [ok, set] = useState(false); return <button className={"btn gh" + (sm ? " sm" : "")} aria-label={label || "Copiar"} title="Copiar" onClick={() => copyText(text).then(() => { set(true); setTimeout(() => set(false), 1400); }, (e) => toast(errMsg(e), true))}>{ok ? <Check size={15} /> : <Copy size={15} />}{label && (ok ? "Copiado" : label)}</button>; }
export function Panel({ title, actions, children, pad = true, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean; className?: string }) { return <section className={"panel " + className}>{title && <header><h2>{title}</h2><div className="row">{actions}</div></header>}{pad ? <div className="pb">{children}</div> : children}</section>; }
export function CodeOut({ code, name, title, extra, max }: { code: string; name: string; title?: string; extra?: ReactNode; max?: number }) { return <Panel title={title || name} pad={false} actions={<>{extra}<CopyBtn text={code} /><button className="btn sm" onClick={() => download(code, name)}><Download size={15} />Baixar</button></>}><pre className="code" style={max ? { maxHeight: max } : undefined}>{code}</pre></Panel>; }
export function Field({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) { return <label className={"field" + (wide ? " w" : "")}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
export function Text({ label, value, set, hint, wide, area, rows, ph }: { label: string; value: string; set: (v: string) => void; hint?: string; wide?: boolean; area?: boolean; rows?: number; ph?: string }) { return <Field label={label} hint={hint} wide={wide}>{area ? <textarea spellCheck={false} rows={rows || 3} value={value} placeholder={ph} onChange={(e) => set(e.target.value)} /> : <input type="text" spellCheck={false} value={value} placeholder={ph} onChange={(e) => set(e.target.value)} />}</Field>; }
export function Num({ label, value, set, min = 0, max, step = 1, hint, wide }: { label: string; value: number; set: (v: number) => void; min?: number; max?: number; step?: number; hint?: string; wide?: boolean }) { return <Field label={label} hint={hint} wide={wide}><input type="number" value={Number.isFinite(value) ? value : ""} min={min} max={max} step={step} onChange={(e) => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) set(Math.max(min, Math.min(max ?? Infinity, n))); }} /></Field>; }
export function Toggle({ label, on, set, hint }: { label: string; on: boolean; set: (v: boolean) => void; hint?: string }) { return <button type="button" className="tg" role="checkbox" aria-checked={on} onClick={() => set(!on)}><i>{on && <Check size={14} strokeWidth={3} />}</i><span>{label}{hint && <small>{hint}</small>}</span></button>; }
export function Seg<T extends string>({ value, set, items, full, label }: { value: T; set: (v: T) => void; items: [T, string][]; full?: boolean; label?: string }) { return <div className={"seg" + (full ? " f" : "")} role="group" aria-label={label}>{items.map(([k, l]) => <button key={k} type="button" aria-pressed={k === value} className={k === value ? "on" : ""} onClick={() => set(k)}>{l}</button>)}</div>; }
export function Tabs<T extends string>({ value, set, items }: { value: T; set: (v: T) => void; items: [T, string][] }) { return <div className="tabs" role="tablist">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} className={k === value ? "on" : ""} onClick={() => set(k)}>{l}</button>)}</div>; }
export function Sev({ s }: { s: string }) { return <span className={"sev " + s}>{SEV_LABEL[s as keyof typeof SEV_LABEL] || "OK"}</span>; }

export function Findings({ items, go, empty = "Nenhum problema encontrado.", max }: { items: Finding[]; go?: (line: number, file?: string) => void; empty?: string; max?: number }) {
  if (!items.length) return <div className="empty">{empty}</div>;
  return <div className="fds" style={max ? { maxHeight: max } : undefined}>{items.slice(0, 400).map((f, i) => <article className="fd" key={i}><Sev s={f.sev} /><div><h3>{f.title}</h3><p>{f.detail}</p><p className="fix">{f.fix}</p>{f.code && <code>{f.file && f.code !== f.file ? f.file + (f.line ? ":" + f.line : "") + "\n" : ""}{f.code}</code>}{!!f.line && go && <button onClick={() => go(f.line, f.file)}>Ir para a linha {f.line}</button>}</div></article>)}{items.length > 400 && <div className="empty">Mostrando 400 de {items.length}. O relatório baixado traz todos.</div>}</div>;
}
export function Score({ value, items, label }: { value: number; items: Finding[]; label: string }) { const c = SEV_ORDER.map((s) => [s, items.filter((f) => f.sev === s).length] as const).filter(([, n]) => n); return <div className="score"><div className="n"><CountUp key={value} to={value} duration={0.7} /></div><div><b>{label}</b><div className="mut">{c.length ? c.map(([s, n]) => n + " " + SEV_LABEL[s].toLowerCase()).join(", ") : "Sem apontamentos"}</div><div className="bar"><i style={{ width: value + "%" }} /></div></div></div>; }
export function report(title: string, items: Finding[], extra: string[] = []) { return [title, "Gerado pelo RageCore em " + new Date().toLocaleString("pt-BR"), "", ...extra, "", ...items.flatMap((f) => ["[" + SEV_LABEL[f.sev] + "] " + f.title, f.file ? "  Arquivo: " + f.file + (f.line ? ":" + f.line : "") : f.line ? "  Linha: " + f.line : "", "  " + f.detail, "  Correção: " + f.fix, ""].filter((x, i) => x || i > 3))].join("\n"); }

export type EditorRef = { go: (line: number) => void };
export function Editor({ value, set, height = 440, ph, label, api }: { value: string; set: (v: string) => void; height?: number; ph?: string; label: string; api?: Ref<EditorRef> }) {
  const t = useRef<HTMLTextAreaElement>(null), g = useRef<HTMLPreElement>(null), n = useMemo(() => value.split("\n").length, [value]);
  const nums = useMemo(() => Array.from({ length: Math.max(1, n) }, (_, i) => i + 1).join("\n"), [n]);
  useImperativeHandle(api, () => ({ go(line) { const e = t.current; if (!e) return; const l = value.split("\n"); let s = 0; for (let i = 0; i < line - 1 && i < l.length; i++) s += l[i].length + 1; e.focus({ preventScroll: true }); e.setSelectionRange(s, s + (l[line - 1]?.length || 0)); e.scrollTop = Math.max(0, (line - 6) * 20); e.scrollIntoView({ block: "nearest" }); } }), [value]);
  return <div className="ed" style={{ height }}><pre ref={g} aria-hidden>{nums}</pre><textarea ref={t} aria-label={label} spellCheck={false} value={value} placeholder={ph} onChange={(e) => set(e.target.value)} onScroll={(e) => { if (g.current) g.current.scrollTop = e.currentTarget.scrollTop; }} onKeyDown={(e) => { if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); document.execCommand("insertText", false, "    "); } }} /></div>;
}

export type Picked = { path: string; file: File };
async function walk(e: FileSystemEntry, out: Picked[], prefix = "") {
  if (out.length > 8000) return;
  if (e.isFile) { const f = await new Promise<File>((r, j) => (e as FileSystemFileEntry).file(r, j)); out.push({ path: prefix + e.name, file: f }); return; }
  const rd = (e as FileSystemDirectoryEntry).createReader();
  for (;;) { const b = await new Promise<FileSystemEntry[]>((r, j) => rd.readEntries(r, j)); if (!b.length) break; for (const x of b) if (!/^(\.git|node_modules)$/.test(x.name)) await walk(x, out, prefix + e.name + "/"); }
}
export function Drop({ onFiles, accept, title, hint, folder, small, multiple = true }: { onFiles: (f: Picked[]) => void | Promise<void>; accept?: string; title: string; hint?: string; folder?: boolean; small?: boolean; multiple?: boolean }) {
  const toast = useToast(), a = useRef<HTMLInputElement>(null), b = useRef<HTMLInputElement>(null); const [over, setOver] = useState(false), [busy, setBusy] = useState(false);
  const run = useCallback(async (f: Picked[]) => { const ok = accept ? f.filter((x) => accept.split(",").some((q) => x.file.name.toLowerCase().endsWith(q.trim()))) : f; if (!ok.length) { toast("Nenhum arquivo compatível. Aceitos: " + accept, true); return; } setBusy(true); try { await onFiles(multiple ? ok : ok.slice(0, 1)); } catch (e) { toast(errMsg(e), true); } finally { setBusy(false); } }, [accept, multiple, onFiles, toast]);
  const list = (l: FileList | null) => [...(l || [])].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
  return <div className={"drop" + (small ? " sm" : "") + (over ? " over" : "")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={async (e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const en = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[], fallback = list(e.dataTransfer.files); const out: Picked[] = []; try { for (const x of en) await walk(x, out); } catch { /* usa a lista simples */ } await run(out.length ? out : fallback); }}>
    {!small && <Upload size={24} className="sec" />}<p>{busy ? "Lendo arquivos..." : title}</p>{hint && !small && <p className="mut">{hint}</p>}
    <div className="row"><button className="btn sm" disabled={busy} onClick={() => a.current?.click()}>Escolher arquivo{multiple ? "s" : ""}</button>{folder && <button className="btn sm" disabled={busy} onClick={() => b.current?.click()}><FolderOpen size={15} />Escolher pasta</button>}</div>
    <input ref={a} hidden type="file" accept={accept} multiple={multiple} onChange={(e) => { void run(list(e.target.files)); e.target.value = ""; }} />{folder && <input ref={b} hidden type="file" {...({ webkitdirectory: "" } as object)} onChange={(e) => { void run(list(e.target.files)); e.target.value = ""; }} />}
  </div>;
}
/** Expande zip, oiv e rpf aberto; mantém o caminho das pastas. */
export async function toEntries(f: Picked[]): Promise<ResourceEntry[]> { const m = []; for (const x of f) m.push({ name: x.file.name, path: x.path, bytes: new Uint8Array(await x.file.arrayBuffer()) }); return collectResourceEntriesFromMemory(m); }
export function Head({ title, text, actions }: { title: string; text: string; actions?: ReactNode }) { return <div className="head"><div><h1>{title}</h1><p>{text}</p></div>{actions && <div className="row">{actions}</div>}</div>; }
export function CheckList({ id, items }: { id: string; items: string[] }) { const [v, set] = useSaved<Record<string, boolean>>(id, {}); return <div className="stack t">{items.map((x) => <Toggle key={x} label={x} on={!!v[x]} set={(b) => set((p) => ({ ...p, [x]: b }))} />)}</div>; }
