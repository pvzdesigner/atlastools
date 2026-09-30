"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Download, FileImage, ImagePlus, Layers3, LoaderCircle, Search, Sparkles, UploadCloud } from "lucide-react";
import JSZip from "jszip";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseUploads } from "@/lib/rage/client";
import { decodeTexture } from "@/lib/rage/texture";
import { patchDrawableUvs, rebuildYtd } from "@/lib/rage/resource-rebuild";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { buildSixViewProjection, drawLiveryGuide, isPaintableVehicleMesh, liveryPanelLabel, preferredBodyTexture } from "@/lib/vehicle/livery-mapper";
import { liverySlotFromTextureName, patchCarvariationsMetaForLivery, patchVehiclesMetaForLivery } from "@/lib/vehicle/livery-meta";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { TextureWorkbench, type TextureWorkbenchHandle } from "./texture-workbench";
import { ModelPreview } from "./model-preview";
import { ToolShell } from "./tool-shell";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";

type Step = "panels" | "paint";
type ExportTexture = { texture: ParsedTexture; entry: ResourceEntry; canvas: HTMLCanvasElement };

function fileKey(path?: string) { return baseName(path || "").toLowerCase(); }
function stem(path?: string) { return baseName(path || "").toLowerCase().replace(/_hi\.yft$/i, "").replace(/\.yft$/i, ""); }
function physicsMesh(mesh: ParsedMesh) { return /physics\d+_child\d+/i.test(mesh.drawableName || "") || /collision/i.test(`${mesh.name} ${mesh.drawableName}`); }

function nativeLiveryReference(mesh: ParsedMesh) {
  return mesh.textureReferences?.find((ref) => {
    const parameter = (ref.parameterName || "").toLowerCase();
    const name = ref.name.toLowerCase();
    return ref.slot === "livery" || parameter === "diffusesampler2" || /(?:^|[_-])(sign|livery)(?:[_-]?\d+)?$/i.test(name);
  });
}

function normalizedMeshName(mesh: ParsedMesh) {
  return (mesh.name || mesh.drawableName || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function ytdEntryForTexture(entries: ResourceEntry[], texture: ParsedTexture) {
  const source = fileKey(texture.sourceFileName);
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (source) {
    const exact = ytds.find((entry) => fileKey(entry.path) === source);
    if (exact) return exact;
  }
  return ytds.length === 1 ? ytds[0] : undefined;
}

function makeCanvas(width: number, height: number) { const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; return canvas; }

function textureCanvas(texture: ParsedTexture) {
  const canvas = makeCanvas(texture.width, texture.height);
  const ctx = canvas.getContext("2d"); if (!ctx) return canvas;
  const decoded = decodeTexture(texture);
  const image = ctx.createImageData(texture.width, texture.height); image.data.set(decoded); ctx.putImageData(image, 0, 0);
  return canvas;
}

function transformForTriangles(source: [[number, number], [number, number], [number, number]], dest: [[number, number], [number, number], [number, number]]) {
  const [s0, s1, s2] = source, [d0, d1, d2] = dest;
  const den = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(den) < 1e-8) return null;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / den;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / den;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / den;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / den;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / den;
  return { a, b, c, d, e, f };
}

function bakeMeshToTexture(target: HTMLCanvasElement, livery: HTMLCanvasElement, mesh: ParsedMesh, mappedUvs: Float32Array) {
  const ctx = target.getContext("2d"); if (!ctx) return;
  const sourceW = livery.width, sourceH = livery.height, destW = target.width, destH = target.height;
  const originalUvs = mesh.uvs;
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
    const ids = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
    if (ids.some((id) => id * 2 + 1 >= originalUvs.length || id * 2 + 1 >= mappedUvs.length)) continue;
    const src = ids.map((id) => [mappedUvs[id * 2] * sourceW, (1 - mappedUvs[id * 2 + 1]) * sourceH] as [number, number]) as [[number, number], [number, number], [number, number]];
    const dst = ids.map((id) => [originalUvs[id * 2] * destW, (1 - originalUvs[id * 2 + 1]) * destH] as [number, number]) as [[number, number], [number, number], [number, number]];
    const matrix = transformForTriangles(src, dst); if (!matrix) continue;
    ctx.save(); ctx.beginPath(); ctx.moveTo(dst[0][0], dst[0][1]); ctx.lineTo(dst[1][0], dst[1][1]); ctx.lineTo(dst[2][0], dst[2][1]); ctx.closePath(); ctx.clip();
    ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f); ctx.drawImage(livery, 0, 0); ctx.restore();
  }
}

function pngDownload(canvas: HTMLCanvasElement, name: string) {
  canvas.toBlob((blob) => { if (!blob) return; const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }, "image/png");
}

export function LiveryMapper({ onBack }: { onBack: () => void }) {
  const sourceInput = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<TextureWorkbenchHandle>(null);
  const recoveredRef = useRef(false);
  const [sourceFiles, setSourceFiles] = useState<File[]>([]);
  const [entries, setEntries] = useState<ResourceEntry[]>([]);
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [step, setStep] = useState<Step>("panels");
  const [sheetSize, setSheetSize] = useState(2048);
  const [search, setSearch] = useState("");
  const [guideCanvas, setGuideCanvas] = useState<HTMLCanvasElement | null>(null);
  const [liveryCanvas, setLiveryCanvas] = useState<HTMLCanvasElement | null>(null);
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [notice, setNotice] = useState("Envie o resource ZIP ou YFT + YTD do veículo.");

  const yfts = useMemo(() => assets.filter((asset) => asset.kind === "yft"), [assets]);
  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const primaryPath = choosePrimaryVehicleYft(entries)?.path;
  const primaryStem = stem(primaryPath);
  const vehicleAsset = useMemo(() => {
    const pool = primaryStem ? yfts.filter((asset) => stem(asset.fileName) === primaryStem) : yfts;
    return [...(pool.length ? pool : yfts)].sort((a, b) => (/_hi\.yft$/i.test(b.fileName) ? 1 : 0) - (/_hi\.yft$/i.test(a.fileName) ? 1 : 0))[0];
  }, [yfts, primaryStem]);
  const vehicleMeshes = useMemo(() => vehicleAsset?.drawables.flatMap((drawable) => drawable.meshes).filter((mesh) => mesh.lod === 0 && !physicsMesh(mesh) && !mesh.previewOnly) || [], [vehicleAsset]);
  const selectedMeshes = useMemo(() => vehicleMeshes.filter((mesh) => selectedIds.has(mesh.id)), [vehicleMeshes, selectedIds]);
  const projection = useMemo(() => selectedMeshes.length ? buildSixViewProjection(selectedMeshes) : null, [selectedMeshes]);
  const visiblePanels = useMemo(() => vehicleMeshes.filter((mesh) => {
    const text = `${mesh.name} ${mesh.drawableName} ${liveryPanelLabel(mesh)}`.toLowerCase();
    return !search || text.includes(search.toLowerCase());
  }), [vehicleMeshes, search]);
  const selectedTriCount = useMemo(() => selectedMeshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0), [selectedMeshes]);
  const nativeLiveryTargets = useMemo(() => selectedMeshes.map((mesh) => ({ mesh, ref: nativeLiveryReference(mesh) })).filter((item) => item.ref), [selectedMeshes]);
  const nativeLiveryReady = useMemo(() => selectedMeshes.length > 0 && nativeLiveryTargets.length === selectedMeshes.length && nativeLiveryTargets.every(({ mesh, ref }) => {
    const channel = ref?.uvChannel ?? 1;
    return Boolean(mesh.source?.uvSets?.some((set) => set.channel === channel) || mesh.source?.uvChannel === channel);
  }), [selectedMeshes, nativeLiveryTargets]);
  const exportModeLabel = nativeLiveryReady ? "Native Livery UV#2" : "Universal Bake";

  useEffect(() => {
    if (!projection || !selectedMeshes.length) { setGuideCanvas(null); return; }
    const canvas = makeCanvas(sheetSize, sheetSize); drawLiveryGuide(canvas, selectedMeshes, projection.uvOverrides); setGuideCanvas(canvas);
  }, [projection, selectedMeshes, sheetSize]);

  const loadVehicle = async (files: File[]) => {
    setLoading(true); setNotice("Lendo YFT, materiais, painéis e texturas…");
    try {
      const [parsed, resourceEntries] = await Promise.all([parseUploads(files), collectResourceEntries(files)]);
      const vehicleAssets = parsed.assets.filter((asset) => asset.kind === "yft");
      if (!vehicleAssets.length) throw new Error("Nenhum YFT foi encontrado.");
      setSourceFiles(files); setEntries(resourceEntries); setAssets(parsed.assets); setStep("panels"); setLiveryCanvas(null); setPreviewCanvas(null);
      const primary = choosePrimaryVehicleYft(resourceEntries); const pStem = stem(primary?.path);
      const best = vehicleAssets.find((asset) => pStem && stem(asset.fileName) === pStem && /_hi\.yft$/i.test(asset.fileName)) || vehicleAssets.find((asset) => !pStem || stem(asset.fileName) === pStem) || vehicleAssets[0];
      const meshes = best.drawables.flatMap((drawable) => drawable.meshes).filter((mesh) => mesh.lod === 0 && !physicsMesh(mesh) && !mesh.previewOnly);
      const auto = new Set(meshes.filter(isPaintableVehicleMesh).map((mesh) => mesh.id)); setSelectedIds(auto);
      await saveWorkspaceFiles("atlas-livery-mapper-source", files).catch(() => undefined); void saveUploadedFiles(files, "livery-mapper").catch(() => undefined);
      setNotice(`${best.fileName}: ${meshes.length} painéis renderizáveis · ${auto.size} selecionados automaticamente.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao abrir o veículo."); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    if (recoveredRef.current) return; recoveredRef.current = true;
    void loadWorkspaceFiles("atlas-livery-mapper-source").then((files) => { if (files.length) void loadVehicle(files); }).catch(() => undefined);
    return () => { void clearWorkspaceFiles("atlas-livery-mapper-source").catch(() => undefined); };
  }, []);

  const togglePanel = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const selectBodyOnly = () => setSelectedIds(new Set(vehicleMeshes.filter(isPaintableVehicleMesh).map((mesh) => mesh.id)));

  const createSheet = () => {
    if (!selectedMeshes.length || !projection || !guideCanvas) { setNotice("Selecione pelo menos um painel pintável."); return; }
    setStep("paint"); setNotice(`Sheet ${sheetSize}×${sheetSize} criado com ${selectedMeshes.length} painéis. Importe uma arte ou pinte em camadas.`);
  };

  const onComposite = (canvas: HTMLCanvasElement) => {
    setLiveryCanvas(canvas);
    const preview = makeCanvas(canvas.width, canvas.height); const ctx = preview.getContext("2d"); if (ctx) { ctx.fillStyle = "#e8e8e8"; ctx.fillRect(0, 0, preview.width, preview.height); ctx.drawImage(canvas, 0, 0); }
    setPreviewCanvas(preview); setPreviewRevision((value) => value + 1);
  };

  const exportResource = async () => {
    if (!liveryCanvas || !projection || !selectedMeshes.length) { setNotice("Crie o sheet e adicione sua arte antes de exportar."); return; }
    setBuilding(true); setNotice(nativeLiveryReady ? "Gravando UV de livery no canal nativo e reconstruindo YTD…" : "Bakeando a livery nos materiais originais sem alterar geometria…");
    try {
      const replacedEntries = new Map<string, Uint8Array>();
      let rebuiltTextureCount = 0;

      if (nativeLiveryReady) {
        const targetRefs = nativeLiveryTargets.map(({ ref }) => ref!).filter(Boolean);
        const targetNames = Array.from(new Set(targetRefs.map((ref) => ref.name.toLowerCase())));
        const imageCtx = liveryCanvas.getContext("2d", { willReadFrequently: true }); if (!imageCtx) throw new Error("Falha ao preparar a livery.");
        const image = imageCtx.getImageData(0, 0, liveryCanvas.width, liveryCanvas.height);

        const targetTextures = textures.filter((texture) => targetNames.includes(texture.name.toLowerCase()));
        if (!targetTextures.length) throw new Error("O shader aponta para um slot de livery, mas a textura correspondente não foi encontrada no YTD.");
        const perYtd = new Map<string, ParsedTexture[]>();
        for (const texture of targetTextures) {
          const entry = ytdEntryForTexture(entries, texture); if (!entry) continue;
          const list = perYtd.get(entry.path) || []; list.push(texture); perYtd.set(entry.path, list);
        }
        for (const [path, targetList] of perYtd) {
          const entry = entries.find((item) => item.path === path); if (!entry) continue;
          const replacements = targetList.map((texture) => ({
            name: texture.name,
            rgba: new Uint8Array(image.data),
            width: liveryCanvas.width,
            height: liveryCanvas.height,
            targetWidth: Math.max(texture.width, sheetSize),
            targetHeight: Math.max(texture.height, sheetSize),
          }));
          replacedEntries.set(path, rebuildYtd(entry.bytes, replacements)); rebuiltTextureCount += replacements.length;
        }

        const selectedNames = new Set(selectedMeshes.map(normalizedMeshName));
        const relatedAssets = yfts.filter((asset) => !primaryStem || stem(asset.fileName) === primaryStem);
        for (const asset of relatedAssets) {
          const relatedMeshes = asset.drawables.flatMap((drawable) => drawable.meshes).filter((mesh) => selectedNames.has(normalizedMeshName(mesh)) && !physicsMesh(mesh) && !mesh.previewOnly);
          if (!relatedMeshes.length) continue;
          const lodProjection = buildSixViewProjection(relatedMeshes, projection.bounds);
          const patches = relatedMeshes.flatMap((mesh) => {
            const ref = nativeLiveryReference(mesh); if (!ref || !mesh.source) return [];
            const channel = ref.uvChannel ?? 1;
            const uvs = lodProjection.uvOverrides[mesh.id]; if (!uvs) return [];
            return [{ meshId: mesh.id, source: mesh.source, uvs, channel }];
          });
          if (!patches.length) continue;
          const entry = entries.find((item) => extOf(item.path) === "yft" && fileKey(item.path) === fileKey(asset.fileName));
          if (!entry) continue;
          replacedEntries.set(entry.path, patchDrawableUvs(entry.bytes, patches));
        }
        const modelName = primaryStem || stem(vehicleAsset?.fileName);
        const slot = Math.max(1, ...targetNames.map((name) => liverySlotFromTextureName(name)));
        const decoder = new TextDecoder("utf-8", { fatal: false });
        const encoder = new TextEncoder();
        for (const entry of entries) {
          const name = baseName(entry.path).toLowerCase();
          if (name === "vehicles.meta" && modelName) {
            const patched = patchVehiclesMetaForLivery(decoder.decode(entry.bytes), modelName);
            if (patched.changed) replacedEntries.set(entry.path, encoder.encode(patched.xml));
          }
          if (name === "carvariations.meta" && modelName) {
            const patched = patchCarvariationsMetaForLivery(decoder.decode(entry.bytes), modelName, slot);
            if (patched.changed) replacedEntries.set(entry.path, encoder.encode(patched.xml));
          }
        }
      } else {
        const targets = new Map<string, ExportTexture>();
        for (const mesh of selectedMeshes) {
          const texture = preferredBodyTexture(mesh, textures); if (!texture) continue;
          const entry = ytdEntryForTexture(entries, texture); if (!entry) continue;
          const key = `${entry.path.toLowerCase()}::${texture.name.toLowerCase()}`;
          if (!targets.has(key)) targets.set(key, { texture, entry, canvas: textureCanvas(texture) });
          bakeMeshToTexture(targets.get(key)!.canvas, liveryCanvas, mesh, projection.uvOverrides[mesh.id]);
        }
        if (!targets.size) throw new Error("Nenhum diffuse de carroceria foi vinculado aos painéis selecionados. Tente selecionar a carroceria/portas/capô e deixe vidros/rodas fora.");
        const perYtd = new Map<string, Array<ExportTexture>>();
        for (const target of targets.values()) { const list = perYtd.get(target.entry.path) || []; list.push(target); perYtd.set(target.entry.path, list); }
        for (const [path, targetList] of perYtd) {
          const original = targetList[0].entry.bytes;
          const replacements = targetList.map(({ texture, canvas }) => {
            const ctx = canvas.getContext("2d", { willReadFrequently: true }); if (!ctx) throw new Error(`Falha ao preparar ${texture.name}.`);
            const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
            return { name: texture.name, rgba: new Uint8Array(image.data), width: canvas.width, height: canvas.height, targetWidth: texture.width, targetHeight: texture.height };
          });
          replacedEntries.set(path, rebuildYtd(original, replacements)); rebuiltTextureCount += replacements.length;
        }
      }

      const zip = new JSZip();
      for (const entry of entries) zip.file(entry.path, replacedEntries.get(entry.path) || entry.bytes);
      const guide = guideCanvas ? await new Promise<Blob | null>((resolve) => guideCanvas.toBlob(resolve, "image/png")) : null; if (guide) zip.file("livery_sheet.png", guide);
      const finalArt = await new Promise<Blob | null>((resolve) => liveryCanvas.toBlob(resolve, "image/png")); if (finalArt) zip.file("livery_design.png", finalArt);
      zip.file("ATLAS_LIVERY_MAPPER.txt", `ATLAS Livery Mapper

Painéis: ${selectedMeshes.length}
Triângulos: ${selectedTriCount}
Sheet: ${sheetSize}x${sheetSize}
Modo: ${exportModeLabel}

${nativeLiveryReady ? "O carro já possuía sampler/canal de livery compatível. O ATLAS gravou o novo sheet no UV nativo de livery e espelhou o patch nos YFTs/LODs correspondentes." : "O carro não possui um canal de livery editável comprovado em todos os painéis. A arte foi bakeada de volta nos diffuse originais, preservando o YFT."}`);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      await downloadBlobWithCredits(blob, `${primaryStem || "vehicle"}-livery.zip`, "textureeditor");
      setNotice(`Export concluído · ${exportModeLabel} · ${rebuiltTextureCount} textura(s) · ${selectedMeshes.length} painéis.`);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao exportar a livery."); }
    finally { setBuilding(false); }
  };

  const liveIds = useMemo(() => new Set(selectedMeshes.map((mesh) => mesh.id)), [selectedMeshes]);

  return <ToolShell title="LIVERY MAPPER" badge="BETA" onBack={onBack} status="YFT / SHEET / LIVE 3D">
    <input ref={sourceInput} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ytd,.meta,.xml" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void loadVehicle(files); event.currentTarget.value = ""; }}/>
    {!vehicleAsset ? <button className="tool-drop-large" onClick={() => sourceInput.current?.click()} disabled={loading}>{loading ? <ThoughtLine working label="Lendo o veículo…" steps={["Abrindo resource", "Lendo painéis", "Resolvendo materiais", "Preparando preview"]} fontSize={12} showTimer/> : <><UploadCloud size={30}/><strong>Abra o veículo</strong><span>Resource ZIP ou YFT + YTD</span><b>{notice}</b></>}</button> : <div className="atlas-livery-mapper">
      <header className="atlas-livery-head"><div><Layers3 size={16}/><strong>{vehicleAsset.fileName}</strong><span>{step === "panels" ? "1 · escolher painéis" : "2 · pintar e exportar"}</span></div><nav><button className={step === "panels" ? "active" : ""} onClick={() => setStep("panels")}>1 · Painéis</button><ChevronRight size={12}/><button className={step === "paint" ? "active" : ""} disabled={!projection} onClick={() => projection && setStep("paint")}>2 · Pintar</button></nav><button onClick={() => sourceInput.current?.click()}><UploadCloud size={13}/> Trocar carro</button></header>
      {step === "panels" ? <div className="atlas-livery-pick-layout">
        <main className="atlas-livery-vehicle"><ModelPreview meshes={vehicleMeshes} textures={textures} selectedIds={selectedIds} onPick={(id) => togglePanel(id)} framing="vehicle" textureDomain="vehicle" showGrid showroom viewportQuality="high" maxFps={30}/><div className="atlas-livery-hint">Clique no carro para marcar/desmarcar painéis · arraste para orbitar</div></main>
        <aside className="atlas-livery-panel-side"><section><header><b>PAINÉIS</b><span>{selectedIds.size} selecionados</span></header><label className="atlas-livery-search"><Search size={13}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar painel…"/></label><div className="atlas-livery-panel-list">{visiblePanels.map((mesh) => <button key={mesh.id} className={selectedIds.has(mesh.id) ? "selected" : ""} onClick={() => togglePanel(mesh.id)}><span className="check">{selectedIds.has(mesh.id) && <Check size={11}/>}</span><span><b>{liveryPanelLabel(mesh)}</b><small>{mesh.name} · {Math.floor(mesh.indices.length / 3).toLocaleString("pt-BR")} tris</small></span></button>)}</div><div className="atlas-livery-list-actions"><button onClick={() => setSelectedIds(new Set())}>Limpar</button><button onClick={selectBodyOnly}>Só carroceria</button></div></section><section><header><b>CRIAR SHEET</b></header><label>Resolução<select value={sheetSize} onChange={(event) => setSheetSize(Number(event.target.value))}><option value={1024}>1024</option><option value={2048}>2048 · recomendado</option><option value={4096}>4096</option></select></label><div className="atlas-livery-metrics"><span><b>{selectedMeshes.length}</b> painéis</span><span><b>{selectedTriCount.toLocaleString("pt-BR")}</b> tris</span></div><button className="tool-primary" onClick={createSheet} disabled={!selectedMeshes.length}><Sparkles size={14}/> Gerar livery sheet</button><p>O ATLAS usa projeção em seis vistas para gerar um sheet legível e depois bakeia a arte de volta nas UVs originais.</p></section></aside>
      </div> : <div className="atlas-livery-paint-layout">
        <main className="atlas-livery-workbench"><TextureWorkbench ref={workbenchRef} width={sheetSize} height={sheetSize} title="Livery Sheet" guideCanvas={guideCanvas} transparentBase onComposite={onComposite} compositeThrottleMs={90}/></main>
        <aside className="atlas-livery-live-side"><section className="atlas-livery-preview"><header><b>SEU CARRO</b><span>LIVE</span></header><div><ModelPreview meshes={vehicleMeshes} textures={textures} framing="vehicle" textureDomain="vehicle" uvOverrides={projection?.uvOverrides} liveTextureCanvas={previewCanvas} liveTextureName="atlas_livery_live" liveTextureMeshIds={liveIds} liveTextureFlipY showGrid showroom viewportQuality="high" maxFps={30} selectionTint={false}/></div></section><section><header><b>SHEET</b></header><button onClick={() => guideCanvas && pngDownload(guideCanvas, `${primaryStem || "vehicle"}-livery-template.png`)}><Download size={13}/> Baixar template</button><button onClick={() => workbenchRef.current?.exportPng().then((blob) => { const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = `${primaryStem || "vehicle"}-livery.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); })}><FileImage size={13}/> Baixar arte</button></section><section className="atlas-livery-export"><header><b>EXPORTAR</b><span>{exportModeLabel}</span></header><p>{nativeLiveryReady ? "Slot de livery nativo detectado: o sheet será ligado ao canal UV de livery e aplicado também aos YFTs/LODs correspondentes." : "Sem slot de livery nativo comprovado em todos os painéis: o ATLAS usa bake universal e preserva o YFT."}</p><button className="tool-primary" disabled={building || !liveryCanvas} onClick={() => void exportResource()}>{building ? <LoaderCircle className="spin" size={14}/> : <Download size={14}/>} Exportar resource</button></section><small className="atlas-livery-notice">{notice}</small></aside>
      </div>}
    </div>}
  </ToolShell>;
}
