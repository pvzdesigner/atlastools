"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Eye, EyeOff, FileImage, Image as ImageIcon, Layers3, LoaderCircle, Maximize2, Minimize2, RefreshCcw, RotateCcw, ScanLine, UploadCloud } from "lucide-react";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseRageFile, parseUploads, readableBytes } from "@/lib/rage/client";
import { rebuildYtd } from "@/lib/rage/resource-rebuild";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTextureReplacement } from "@/lib/ped-studio/replacement";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { disposeModel, loadBrowserModel, type BrowserLoadedModel } from "@/lib/browser-model";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { ModelPreview } from "./model-preview";
import { BrowserObjectPreview } from "./browser-object-preview";
import { ToolShell } from "./tool-shell";
import { UploadedFileLibrary } from "./uploaded-file-library";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";

type PreviewMode = "auto" | "vehicle" | "clothing" | "ped";
type StageMode = "texture-uv" | "texture" | "uv";
type Replacement = { rgba: Uint8Array; width: number; height: number; fileName: string };

function textureId(texture: ParsedTexture) { return `${(texture.sourceFileName || "").toLowerCase()}::${texture.name.toLowerCase()}`; }
function sourceEntryForTexture(entries: ResourceEntry[], texture: ParsedTexture) {
  const source = baseName(texture.sourceFileName || "").toLowerCase();
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (source) { const exact = ytds.find((entry) => baseName(entry.path).toLowerCase() === source); if (exact) return exact; }
  return ytds.length === 1 ? ytds[0] : undefined;
}
function meshesForPreview(assets: ParsedAsset[], entries: ResourceEntry[], mode: PreviewMode): ParsedMesh[] {
  const yfts = assets.filter((asset) => asset.kind === "yft");
  const ydds = assets.filter((asset) => asset.kind === "ydd");
  if (mode === "vehicle" || (mode === "auto" && yfts.length)) {
    const primary = choosePrimaryVehicleYft(entries); const primaryName = baseName(primary?.path || "").toLowerCase();
    const asset = yfts.find((item) => item.fileName.toLowerCase() === primaryName) || yfts[0];
    return asset?.drawables.flatMap((drawable) => drawable.meshes) || [];
  }
  return ydds.flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
}
function makePreviewCanvas(replacement: Replacement, target: ParsedTexture) {
  const canvas = document.createElement("canvas");
  const previewScale = Math.min(1, 2048 / Math.max(1, target.width), 2048 / Math.max(1, target.height));
  canvas.width = Math.max(1, Math.round(target.width * previewScale)); canvas.height = Math.max(1, Math.round(target.height * previewScale));
  const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Canvas de preview indisponível.");
  const image = ctx.createImageData(canvas.width, canvas.height); const out = image.data;
  for (let y = 0; y < canvas.height; y++) { const sy = Math.min(replacement.height - 1, Math.floor((y * replacement.height) / canvas.height)); for (let x = 0; x < canvas.width; x++) { const sx = Math.min(replacement.width - 1, Math.floor((x * replacement.width) / canvas.width)); const source = (sy * replacement.width + sx) * 4; const dest = (y * canvas.width + x) * 4; out[dest] = replacement.rgba[source]; out[dest + 1] = replacement.rgba[source + 1]; out[dest + 2] = replacement.rgba[source + 2]; out[dest + 3] = replacement.rgba[source + 3]; } }
  ctx.putImageData(image, 0, 0); return canvas;
}

function TextureThumb({ texture, replacement }: { texture: ParsedTexture; replacement?: Replacement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return; const ctx = canvas.getContext("2d"); if (!ctx) return;
    try {
      const width = replacement?.width || texture.width; const height = replacement?.height || texture.height; const pixels = replacement?.rgba || decodeTexture(texture);
      const temp = document.createElement("canvas"); temp.width = width; temp.height = height; const tempCtx = temp.getContext("2d"); if (!tempCtx) return;
      const safe = new Uint8ClampedArray(pixels.length); safe.set(pixels); tempCtx.putImageData(new ImageData(safe, width, height), 0, 0);
      canvas.width = 58; canvas.height = 58; ctx.clearRect(0, 0, 58, 58); ctx.drawImage(temp, 0, 0, 58, 58);
    } catch { canvas.width = 58; canvas.height = 58; ctx.fillStyle = "#161a1d"; ctx.fillRect(0, 0, 58, 58); }
  }, [texture, replacement]);
  return <canvas ref={ref}/>;
}

function drawParsedUv(ctx: CanvasRenderingContext2D, meshes: ParsedMesh[], size: number) {
  ctx.strokeStyle = "rgba(255,104,70,.88)"; ctx.lineWidth = 1; ctx.beginPath();
  for (const mesh of meshes) {
    const uv = mesh.uvs; const indices = mesh.indices;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
      if (c + 1 >= uv.length) continue;
      const x1 = uv[a] * size, y1 = (1 - uv[a + 1]) * size; const x2 = uv[b] * size, y2 = (1 - uv[b + 1]) * size; const x3 = uv[c] * size, y3 = (1 - uv[c + 1]) * size;
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath();
    }
  }
  ctx.stroke();
}
function drawObjUv(ctx: CanvasRenderingContext2D, model: BrowserLoadedModel, size: number) {
  ctx.strokeStyle = "rgba(255,104,70,.88)"; ctx.lineWidth = 1; ctx.beginPath();
  model.object.traverse((node) => {
    if (!(node as any).isMesh) return; const geometry = (node as any).geometry; const uv = geometry?.getAttribute?.("uv"); if (!uv) return; const index = geometry.index;
    const count = index ? index.count : uv.count;
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
      const x1 = uv.getX(ia) * size, y1 = (1 - uv.getY(ia)) * size; const x2 = uv.getX(ib) * size, y2 = (1 - uv.getY(ib)) * size; const x3 = uv.getX(ic) * size, y3 = (1 - uv.getY(ic)) * size;
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath();
    }
  });
  ctx.stroke();
}
function TextureUvStage({ texture, replacement, meshes, browserModel, mode, zoom, showOriginal }: { texture?: ParsedTexture; replacement?: Replacement; meshes: ParsedMesh[]; browserModel: BrowserLoadedModel | null; mode: StageMode; zoom: number; showOriginal: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas || !texture) return; const size = 1024; canvas.width = size; canvas.height = size; const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.clearRect(0, 0, size, size); const cell = 32; for (let y = 0; y < size; y += cell) for (let x = 0; x < size; x += cell) { ctx.fillStyle = ((x / cell + y / cell) % 2) ? "#15191c" : "#0f1214"; ctx.fillRect(x, y, cell, cell); }
    if (mode !== "uv") {
      try {
        const originalPixels = decodeTexture(texture);
        const original = document.createElement("canvas"); original.width = texture.width; original.height = texture.height; const octx = original.getContext("2d");
        if (octx) { const safe = new Uint8ClampedArray(originalPixels.length); safe.set(originalPixels); octx.putImageData(new ImageData(safe, texture.width, texture.height), 0, 0); ctx.drawImage(original, 0, 0, size, size); }
        if (replacement) {
          const temp = document.createElement("canvas"); temp.width = replacement.width; temp.height = replacement.height; const tctx = temp.getContext("2d");
          if (tctx) { const safe = new Uint8ClampedArray(replacement.rgba.length); safe.set(replacement.rgba); tctx.putImageData(new ImageData(safe, replacement.width, replacement.height), 0, 0);
            if (showOriginal) { ctx.save(); ctx.beginPath(); ctx.rect(size / 2, 0, size / 2, size); ctx.clip(); ctx.drawImage(temp, 0, 0, size, size); ctx.restore(); ctx.strokeStyle = "rgba(255,255,255,.72)"; ctx.setLineDash([8,8]); ctx.beginPath(); ctx.moveTo(size/2,0); ctx.lineTo(size/2,size); ctx.stroke(); ctx.setLineDash([]); } else ctx.drawImage(temp, 0, 0, size, size);
          }
        }
      } catch {}
    }
    if (mode !== "texture") { if (browserModel) drawObjUv(ctx, browserModel, size); else drawParsedUv(ctx, meshes, size); }
  }, [texture, replacement, meshes, browserModel, mode, showOriginal]);
  return <div className="atlas-texture-stage-scroll"><canvas ref={ref} style={{ width: `${zoom}%`, height: `${zoom}%` }}/></div>;
}

export function TextureReplacer({ onBack }: { onBack: () => void }) {
  const sourceInputRef = useRef<HTMLInputElement>(null); const replacementInputRef = useRef<HTMLInputElement>(null); const recoveryAttemptedRef = useRef(false); const pendingRecoveryRef = useRef<Array<{ id: string; file: File }>>([]);
  const [entries, setEntries] = useState<ResourceEntry[]>([]); const [assets, setAssets] = useState<ParsedAsset[]>([]); const [sourceFiles, setSourceFiles] = useState<File[]>([]); const [browserModel, setBrowserModel] = useState<BrowserLoadedModel | null>(null);
  const [selectedTextureId, setSelectedTextureId] = useState(""); const [replacements, setReplacements] = useState<Record<string, Replacement>>({}); const [replacementFiles, setReplacementFiles] = useState<Record<string, File>>({}); const [previewCanvases, setPreviewCanvases] = useState<Record<string, HTMLCanvasElement>>({});
  const [previewMode, setPreviewMode] = useState<PreviewMode>("auto"); const [stageMode, setStageMode] = useState<StageMode>("texture-uv"); const [zoom, setZoom] = useState(72); const [showOriginal, setShowOriginal] = useState(true); const [previewExpanded, setPreviewExpanded] = useState(false);
  const [loading, setLoading] = useState(false); const [exporting, setExporting] = useState(false); const [notice, setNotice] = useState("Carregue YFT/YDD/OBJ + YTD ou um ZIP do resource."); const [validated, setValidated] = useState(false);

  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const selectedTexture = useMemo(() => textures.find((texture) => textureId(texture) === selectedTextureId) || textures[0], [textures, selectedTextureId]);
  const selectedReplacement = selectedTexture ? replacements[textureId(selectedTexture)] : undefined;
  const selectedCanvas = selectedTexture ? previewCanvases[selectedTexture.name.toLowerCase()] || null : null;
  const previewMeshes = useMemo(() => meshesForPreview(assets, entries, previewMode), [assets, entries, previewMode]);
  const sourceYtd = useMemo(() => selectedTexture ? sourceEntryForTexture(entries, selectedTexture) : undefined, [entries, selectedTexture]);
  const effectiveMode: Exclude<PreviewMode, "auto"> = previewMode === "auto" ? (assets.some((asset) => asset.kind === "yft") ? "vehicle" : "clothing") : previewMode;
  const changedCount = Object.keys(replacements).length;

  const loadSources = async (files: File[]) => {
    setLoading(true); setValidated(false); setNotice("Lendo modelo, UVs e dicionários de textura…");
    try {
      const total = files.reduce((sum, file) => sum + file.size, 0); if (total > 500 * 1024 * 1024) throw new Error("O conjunto passa de 500 MB. Abra somente o resource necessário.");
      const objectFiles = files.filter((file) => ["obj", "mtl", "png", "jpg", "jpeg", "webp", "bmp"].includes(extOf(file.name)));
      const rageFiles = files.filter((file) => !["obj", "mtl"].includes(extOf(file.name)));
      const [parsed, resourceEntries, nextBrowserModel] = await Promise.all([
        parseUploads(rageFiles), collectResourceEntries(files), objectFiles.some((file) => extOf(file.name) === "obj") ? loadBrowserModel(objectFiles) : Promise.resolve(null),
      ]);
      const ytdAssets = parsed.assets.filter((asset) => asset.kind === "ytd" && asset.textures.length); if (!ytdAssets.length) throw new Error("Nenhum YTD editável foi encontrado. Para OBJ, envie também o YTD que receberá a textura.");
      if (browserModel && browserModel !== nextBrowserModel) disposeModel(browserModel.object);
      setBrowserModel(nextBrowserModel); setAssets(parsed.assets); setEntries(resourceEntries); setSourceFiles(files); setReplacements({}); setReplacementFiles({}); setPreviewCanvases({});
      void saveWorkspaceFiles("texture-replacer-source", files).catch(() => undefined); void saveUploadedFiles(files, "texture-editor").catch(() => undefined);
      const firstTexture = ytdAssets[0].textures[0]; setSelectedTextureId(textureId(firstTexture));
      const modelCount = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").length + (nextBrowserModel ? 1 : 0);
      setNotice(`${ytdAssets.length} YTD(s), ${texturesCount(ytdAssets)} textura(s) e ${modelCount} modelo(s) carregados.${nextBrowserModel ? " OBJ aceito com UV real." : ""}`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao carregar os arquivos."); }
    finally { setLoading(false); }
  };

  const selectTexture = (texture: ParsedTexture) => { const id = textureId(texture); setSelectedTextureId(id); try { window.localStorage.setItem("atlas:texture-studio:selected", id); } catch {} setValidated(false); setNotice(`Editando ${texture.name} · ${texture.width}×${texture.height}.`); };
  const persistReplacementFiles = (nextFiles: Record<string, File>) => { const pairs = Object.entries(nextFiles); try { window.localStorage.setItem("atlas:texture-studio:replacement-ids", JSON.stringify(pairs.map(([id]) => id))); } catch {} if (pairs.length) void saveWorkspaceFiles("texture-replacer-replacements", pairs.map(([, file]) => file)).catch(() => undefined); else void clearWorkspaceFiles("texture-replacer-replacements").catch(() => undefined); };
  const loadReplacement = async (file: File) => {
    if (!selectedTexture) return; setValidated(false); setNotice("Preparando nova textura…");
    try {
      const decoded = await decodeTextureReplacement(file); const next = { ...decoded, fileName: file.name }; const key = textureId(selectedTexture); const canvas = makePreviewCanvas(next, selectedTexture);
      setReplacements((current) => ({ ...current, [key]: next })); setPreviewCanvases((current) => ({ ...current, [selectedTexture.name.toLowerCase()]: canvas }));
      const nextFiles = { ...replacementFiles, [key]: file }; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); void saveUploadedFiles([file], "texture-editor").catch(() => undefined);
      setNotice(`${selectedTexture.name} recebeu ${file.name}. O slot continuará em ${selectedTexture.width}×${selectedTexture.height} e ${selectedTexture.formatName}.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Não foi possível ler a nova textura."); }
  };
  const removeReplacement = () => { if (!selectedTexture) return; const key = textureId(selectedTexture); setReplacements((current) => { const next = { ...current }; delete next[key]; return next; }); setPreviewCanvases((current) => { const next = { ...current }; delete next[selectedTexture.name.toLowerCase()]; return next; }); const nextFiles = { ...replacementFiles }; delete nextFiles[key]; setReplacementFiles(nextFiles); persistReplacementFiles(nextFiles); setValidated(false); };

  useEffect(() => { if (recoveryAttemptedRef.current) return; recoveryAttemptedRef.current = true; void Promise.all([loadWorkspaceFiles("texture-replacer-source"), loadWorkspaceFiles("texture-replacer-replacements")]).then(async ([savedSources, savedReplacements]) => { let ids: string[] = []; try { ids = JSON.parse(window.localStorage.getItem("atlas:texture-studio:replacement-ids") || "[]") as string[]; } catch {} pendingRecoveryRef.current = savedReplacements.map((file, index) => ({ id: ids[index] || "", file })).filter((item) => item.id); if (!savedSources.length) return; setNotice("Restaurando Texture Studio antes do F5…"); await loadSources(savedSources); }).catch(() => undefined); }, []);
  useEffect(() => { if (!textures.length || !pendingRecoveryRef.current.length) return; const pending = pendingRecoveryRef.current; pendingRecoveryRef.current = []; void (async () => { const restored: Record<string, Replacement> = {}; const restoredFiles: Record<string, File> = {}; const canvases: Record<string, HTMLCanvasElement> = {}; for (const item of pending) { const texture = textures.find((candidate) => textureId(candidate) === item.id); if (!texture) continue; try { const decoded = await decodeTextureReplacement(item.file); const replacement = { ...decoded, fileName: item.file.name }; restored[item.id] = replacement; restoredFiles[item.id] = item.file; canvases[texture.name.toLowerCase()] = makePreviewCanvas(replacement, texture); } catch {} } if (Object.keys(restored).length) { setReplacements(restored); setReplacementFiles(restoredFiles); setPreviewCanvases(canvases); setNotice(`${Object.keys(restored).length} textura(s) restaurada(s) após o F5.`); } try { const selected = window.localStorage.getItem("atlas:texture-studio:selected"); if (selected && textures.some((texture) => textureId(texture) === selected)) setSelectedTextureId(selected); } catch {} })(); }, [textures]);
  useEffect(() => { try { const raw = window.localStorage.getItem("atlas:texture-studio:view"); if (raw) { const saved = JSON.parse(raw) as { previewMode?: PreviewMode; stageMode?: StageMode; zoom?: number; showOriginal?: boolean }; if (saved.previewMode) setPreviewMode(saved.previewMode); if (saved.stageMode) setStageMode(saved.stageMode); if (typeof saved.zoom === "number") setZoom(Math.max(35, Math.min(160, saved.zoom))); if (typeof saved.showOriginal === "boolean") setShowOriginal(saved.showOriginal); } } catch {} }, []);
  useEffect(() => { try { window.localStorage.setItem("atlas:texture-studio:view", JSON.stringify({ previewMode, stageMode, zoom, showOriginal })); } catch {} }, [previewMode, stageMode, zoom, showOriginal]);
  useEffect(() => () => { if (browserModel) disposeModel(browserModel.object); }, [browserModel]);

  const exportYtd = async () => {
    if (!selectedTexture || !sourceYtd) return; const sourceName = baseName(sourceYtd.path).toLowerCase();
    const changes = textures.filter((texture) => baseName(texture.sourceFileName || "").toLowerCase() === sourceName || (!texture.sourceFileName && sourceYtd)).flatMap((texture) => { const replacement = replacements[textureId(texture)]; return replacement ? [{ texture, replacement }] : []; });
    if (!changes.length) return; setExporting(true); setValidated(false); setNotice(`Reconstruindo ${changes.length} textura(s) no YTD…`);
    try {
      const rebuilt = rebuildYtd(sourceYtd.bytes, changes.map(({ texture, replacement }) => ({ name: texture.name, rgba: replacement.rgba, width: replacement.width, height: replacement.height })));
      const owned = rebuilt.slice(); const validationFile = new File([owned.buffer as ArrayBuffer], baseName(sourceYtd.path), { type: "application/octet-stream" }); const reparsed = await parseRageFile(validationFile);
      for (const { texture } of changes) { const check = reparsed.textures.find((item) => item.name.toLowerCase() === texture.name.toLowerCase()); if (!check) throw new Error(`Validação falhou: ${texture.name} sumiu do YTD.`); if (check.width !== texture.width || check.height !== texture.height) throw new Error(`Validação falhou: ${texture.name} mudou de resolução.`); }
      setValidated(true); setNotice(`Validado: ${changes.length} textura(s) alterada(s) e ${reparsed.textures.length - changes.length} preservada(s).`);
      const downloadBytes = rebuilt.slice(); await downloadBlobWithCredits(new Blob([downloadBytes.buffer as ArrayBuffer], { type: "application/octet-stream" }), baseName(sourceYtd.path), "textureeditor");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao reconstruir o YTD."); }
    finally { setExporting(false); }
  };

  const openLibraryFile = (file: File) => {
    const ext = extOf(file.name);
    if (["png", "jpg", "jpeg", "webp", "bmp", "dds"].includes(ext) && selectedTexture) { void loadReplacement(file); return; }
    const combined = [...sourceFiles, file].filter((item, index, all) => all.findIndex((candidate) => candidate.name === item.name && candidate.size === item.size) === index);
    void loadSources(combined);
  };

  const preview = browserModel ? <BrowserObjectPreview model={browserModel} textureCanvas={selectedCanvas}/> : previewMeshes.length ? <ModelPreview meshes={previewMeshes} textures={textures} framing={effectiveMode === "vehicle" ? "vehicle" : effectiveMode === "ped" ? "ped" : "default"} textureDomain={effectiveMode} liveTextureCanvases={previewCanvases} liveTextureFlipY={effectiveMode !== "ped"} showGrid={false} selectionTint={false}/> : <div className="texture-replacer-no-model"><FileImage size={25}/><b>Sem modelo 3D</b><span>O YTD continua editável. Envie YFT, YDD ou OBJ para visualizar no asset.</span></div>;

  return <ToolShell title="TEXTURE STUDIO" badge="LIVE" onBack={onBack} status="YTD / UV / 3D">
    <input ref={sourceInputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ydd,.ytd,.ydr,.obj,.mtl,.png,.jpg,.jpeg,.webp,.bmp,.meta,.xml" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void loadSources(files); event.currentTarget.value = ""; }}/>
    <input ref={replacementInputRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.dds,image/png,image/jpeg,image/webp,image/bmp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadReplacement(file); event.currentTarget.value = ""; }}/>
    {!textures.length ? <button className="tool-drop-large" onClick={() => sourceInputRef.current?.click()} disabled={loading}>{loading ? <ThoughtLine working label="Abrindo Texture Studio…" steps={["Lendo YTD", "Extraindo UV", "Preparando preview 3D"]} fontSize={12} showTimer/> : <><UploadCloud size={28}/><strong>Abra seu asset</strong><span>YFT, YDD ou OBJ + YTD · também aceita ZIP/OIV/RPF</span><b>{notice}</b></>}</button> : <div className="atlas-texture-editor">
      <header className="atlas-texture-toolbar"><div><Layers3 size={16}/><span><small>ATLAS / DESIGN</small><strong>{sourceYtd ? baseName(sourceYtd.path) : "Texture Studio"}</strong></span></div><div className="atlas-texture-view-tabs"><button className={stageMode === "texture-uv" ? "active" : ""} onClick={() => setStageMode("texture-uv")}>Textura + UV</button><button className={stageMode === "texture" ? "active" : ""} onClick={() => setStageMode("texture")}>Textura</button><button className={stageMode === "uv" ? "active" : ""} onClick={() => setStageMode("uv")}>UV</button></div><div><button onClick={() => setZoom((value) => Math.max(35, value - 10))}>−</button><b>{zoom}%</b><button onClick={() => setZoom((value) => Math.min(160, value + 10))}>+</button><button onClick={() => setZoom(72)}><RotateCcw size={13}/></button><button onClick={() => sourceInputRef.current?.click()}><RefreshCcw size={13}/> Assets</button></div></header>
      <div className="atlas-texture-layout">
        <aside className="atlas-texture-layers"><header><span>TEXTURAS DO YTD</span><b>{textures.length}</b></header><div className="atlas-texture-slot-list">{textures.map((texture) => { const key = textureId(texture); const replacement = replacements[key]; const active = selectedTexture ? key === textureId(selectedTexture) : false; return <button key={key} className={active ? "active" : ""} onClick={() => selectTexture(texture)}><TextureThumb texture={texture} replacement={replacement}/><span><strong>{texture.name}</strong><small>{texture.width}×{texture.height} · {texture.formatName}</small>{replacement && <em>ALTERADA</em>}</span><Eye size={14}/></button>; })}</div><footer><button onClick={() => setShowOriginal((value) => !value)}>{showOriginal ? <Eye size={14}/> : <EyeOff size={14}/>} Comparar original</button><span>{changedCount} alteração(ões)</span></footer></aside>
        <main className="atlas-texture-canvas-panel"><div className="atlas-texture-canvas-head"><span><ScanLine size={14}/> {selectedTexture?.name}</span><small>{browserModel ? `OBJ · ${browserModel.triangles.toLocaleString("pt-BR")} tris` : `${previewMeshes.length} mesh(es)`}</small></div><TextureUvStage texture={selectedTexture} replacement={selectedReplacement} meshes={previewMeshes} browserModel={browserModel} mode={stageMode} zoom={zoom} showOriginal={showOriginal}/><div className="atlas-texture-canvas-foot"><span>UV real do asset sobre a textura</span><b>{notice}</b></div></main>
        <aside className="atlas-texture-right"><section className={`atlas-texture-mini-preview ${previewExpanded ? "expanded" : ""}`}><header><span>PREVIEW 3D</span><div><select value={previewMode} onChange={(event) => setPreviewMode(event.target.value as PreviewMode)}><option value="auto">Auto</option><option value="vehicle">Carro</option><option value="clothing">Roupa</option><option value="ped">Ped</option></select><button onClick={() => setPreviewExpanded((value) => !value)}>{previewExpanded ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button></div></header><div>{preview}</div></section>
          <section className="atlas-texture-selected"><span>SLOT SELECIONADO</span><strong>{selectedTexture?.name}</strong><small>{selectedTexture ? `${selectedTexture.width}×${selectedTexture.height} · ${selectedTexture.formatName} · ${selectedTexture.mipLevels} mip(s)` : "—"}</small><button onClick={() => replacementInputRef.current?.click()}><UploadCloud size={15}/>{selectedReplacement ? "Trocar esta textura" : "Colocar textura"}</button>{selectedReplacement && <button className="secondary" onClick={removeReplacement}>Restaurar original</button>}</section>
          <section className="atlas-texture-export"><div><Check size={14}/><span><b>Preserva o YTD</b><small>Nome, resolução, compressão, mipmaps e slots não alterados.</small></span></div><button className="tool-primary" disabled={!changedCount || !sourceYtd || exporting} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {exporting ? "Validando…" : `Gerar YTD (${changedCount})`}</button>{validated && <small><Check size={11}/> Reimportado e validado pelo parser ATLAS.</small>}</section>
          <UploadedFileLibrary compact title="Arquivos salvos" onOpen={openLibraryFile}/>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}
function texturesCount(assets: ParsedAsset[]) { return assets.reduce((sum, asset) => sum + asset.textures.length, 0); }
