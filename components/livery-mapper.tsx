"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, FileImage, ImagePlus, LoaderCircle, Search, Sparkles, UploadCloud, WandSparkles } from "lucide-react";
import JSZip from "jszip";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseUploads } from "@/lib/rage/client";
import { decodeTexture } from "@/lib/rage/texture";
import { rebuildYtd } from "@/lib/rage/resource-rebuild";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { isPaintableVehicleMesh, liveryPanelLabel, preferredBodyTexture } from "@/lib/vehicle/livery-mapper";
import { bakeSheetIntoOriginalTexture, bakeSheetIntoUv, buildPhotoshopLiverySheet, drawPhotoshopLiveryGuide } from "@/lib/vehicle/livery-sheet";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { clearWorkspaceFiles, loadWorkspaceFiles, saveWorkspaceFiles } from "@/lib/browser/session-files";
import { saveUploadedFiles } from "@/lib/browser/upload-library";
import { ModelPreview } from "./model-preview";
import { ToolShell } from "./tool-shell";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";

type ExportTexture = { texture: ParsedTexture; entry: ResourceEntry; canvas: HTMLCanvasElement; meshes: ParsedMesh[] };

function fileKey(path?: string) { return baseName(path || "").toLowerCase(); }
function stem(path?: string) { return baseName(path || "").toLowerCase().replace(/_hi\.yft$/i, "").replace(/\.yft$/i, ""); }
function physicsMesh(mesh: ParsedMesh) { return /physics\d+_child\d+/i.test(mesh.drawableName || "") || /collision/i.test(`${mesh.name} ${mesh.drawableName}`); }
function makeCanvas(width: number, height: number) { const c = document.createElement("canvas"); c.width = width; c.height = height; return c; }
function textureCanvas(texture: ParsedTexture) {
  const canvas = makeCanvas(texture.width, texture.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const decoded = decodeTexture(texture);
  const image = ctx.createImageData(texture.width, texture.height);
  image.data.set(decoded);
  ctx.putImageData(image, 0, 0);
  return canvas;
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
function downloadCanvas(canvas: HTMLCanvasElement, name: string) {
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }, "image/png");
}
async function imageFileToCanvas(file: File, size: number) {
  const bitmap = await createImageBitmap(file);
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("O navegador não conseguiu abrir a arte.");
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();
  return canvas;
}

export function LiveryMapper({ onBack }: { onBack: () => void }) {
  const sourceInput = useRef<HTMLInputElement>(null);
  const artInput = useRef<HTMLInputElement>(null);
  const neonInput = useRef<HTMLInputElement>(null);
  const guideRef = useRef<HTMLCanvasElement>(null);
  const recoveredRef = useRef(false);

  const [entries, setEntries] = useState<ResourceEntry[]>([]);
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sheetSize, setSheetSize] = useState(2048);
  const [exportSize, setExportSize] = useState(2048);
  const [includeUnderside, setIncludeUnderside] = useState(false);
  const [search, setSearch] = useState("");
  const [artCanvas, setArtCanvas] = useState<HTMLCanvasElement | null>(null);
  const [neonCanvas, setNeonCanvas] = useState<HTMLCanvasElement | null>(null);
  const [neonLayerCreated, setNeonLayerCreated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("Envie o ZIP do veículo. O ATLAS prepara a UV automaticamente.");
  const [elapsed, setElapsed] = useState(0);

  const yfts = useMemo(() => assets.filter((a) => a.kind === "yft"), [assets]);
  const textures = useMemo(() => assets.filter((a) => a.kind === "ytd").flatMap((a) => a.textures), [assets]);
  const primaryPath = choosePrimaryVehicleYft(entries)?.path;
  const primaryStem = stem(primaryPath);
  const vehicleAsset = useMemo(() => {
    const pool = primaryStem ? yfts.filter((a) => stem(a.fileName) === primaryStem) : yfts;
    return [...(pool.length ? pool : yfts)].sort((a, b) => Number(/_hi\.yft$/i.test(b.fileName)) - Number(/_hi\.yft$/i.test(a.fileName)))[0];
  }, [yfts, primaryStem]);
  const vehicleMeshes = useMemo(() => vehicleAsset?.drawables.flatMap((d) => d.meshes).filter((m) => m.lod === 0 && !physicsMesh(m) && !m.previewOnly) || [], [vehicleAsset]);
  const selectedMeshes = useMemo(() => vehicleMeshes.filter((m) => selectedIds.has(m.id)), [vehicleMeshes, selectedIds]);
  const visiblePanels = useMemo(() => vehicleMeshes.filter((mesh) => {
    const text = `${mesh.name} ${mesh.drawableName} ${mesh.materialName} ${liveryPanelLabel(mesh)}`.toLowerCase();
    return !search || text.includes(search.toLowerCase());
  }), [vehicleMeshes, search]);
  const emissiveTargets = useMemo(() => {
    const map = new Map<string, { name: string; texture: ParsedTexture; entry: ResourceEntry; meshIds: string[]; uvChannel: number }>();
    for (const mesh of selectedMeshes) {
      for (const ref of mesh.textureReferences || []) {
        if (ref.slot !== "emissive" && !/emissive|emiss|emit|glow/i.test(ref.name)) continue;
        const texture = textures.find((item) => item.name.toLowerCase() === ref.name.toLowerCase());
        const entry = texture ? ytdEntryForTexture(entries, texture) : undefined;
        if (!texture || !entry) continue;
        const liveryReference = (mesh.textureReferences || []).find((candidate) => candidate.slot === "livery" || (candidate.parameterName || "").toLowerCase() === "diffusesampler2");
        const uvChannel = ref.uvChannel ?? liveryReference?.uvChannel ?? mesh.uvChannel ?? 0;
        const key = `${entry.path.toLowerCase()}::${texture.name.toLowerCase()}`;
        const current = map.get(key);
        if (current) { if (!current.meshIds.includes(mesh.id)) current.meshIds.push(mesh.id); }
        else map.set(key, { name: texture.name, texture, entry, meshIds: [mesh.id], uvChannel });
      }
    }
    return [...map.values()];
  }, [selectedMeshes, textures, entries]);
  const hasEmissive = emissiveTargets.length > 0;

  // This plan is intentionally PER-TRIANGLE. Keep it declared before any
  // preview/export memo that consumes it so TypeScript/React do not access it
  // before initialization.
  const sheetPlan = useMemo(() => selectedMeshes.length ? buildPhotoshopLiverySheet(selectedMeshes, { includeUnderside }) : null, [selectedMeshes, includeUnderside]);
  const triCount = useMemo(() => selectedMeshes.reduce((n, m) => n + Math.floor(m.indices.length / 3), 0), [selectedMeshes]);

  const previewLiveTextureCanvases = useMemo(() => {
    if (!artCanvas || !sheetPlan) return undefined;
    const result: Record<string, HTMLCanvasElement> = {};
    const normalTargets = new Map<string, { texture: ParsedTexture; meshes: ParsedMesh[] }>();
    for (const mesh of selectedMeshes) {
      const texture = preferredBodyTexture(mesh, textures);
      if (!texture) continue;
      const key = texture.name.toLowerCase();
      const current = normalTargets.get(key);
      if (current) current.meshes.push(mesh);
      else normalTargets.set(key, { texture, meshes: [mesh] });
    }
    for (const target of normalTargets.values()) {
      const canvas = textureCanvas(target.texture);
      for (const mesh of target.meshes) bakeSheetIntoOriginalTexture(canvas, artCanvas, mesh, sheetPlan);
      if (neonLayerCreated && neonCanvas) {
        const related = emissiveTargets.filter((item) => item.meshIds.some((id) => target.meshes.some((mesh) => mesh.id === id)));
        if (related.length) {
          const glow = makeCanvas(canvas.width, canvas.height);
          const glowCtx = glow.getContext("2d");
          if (glowCtx) {
            glowCtx.fillStyle = "#000";
            glowCtx.fillRect(0, 0, glow.width, glow.height);
            for (const item of related) {
              for (const meshId of item.meshIds) {
                const mesh = selectedMeshes.find((candidate) => candidate.id === meshId);
                if (!mesh) continue;
                const uvSet = mesh.uvSets?.find((set) => set.channel === item.uvChannel)?.uvs || mesh.uvs;
                bakeSheetIntoUv(glow, neonCanvas, mesh, sheetPlan, uvSet);
              }
            }
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.save();
              ctx.globalCompositeOperation = "screen";
              ctx.globalAlpha = 1;
              ctx.drawImage(glow, 0, 0);
              ctx.restore();
            }
          }
        }
      }
      result[target.texture.name] = canvas;
    }
    return result;
  }, [artCanvas, neonCanvas, neonLayerCreated, sheetPlan, selectedMeshes, textures, emissiveTargets]);

  useEffect(() => {
    const canvas = guideRef.current;
    if (!canvas || !sheetPlan) return;
    canvas.width = sheetSize;
    canvas.height = sheetSize;
    drawPhotoshopLiveryGuide(canvas, selectedMeshes, sheetPlan, { transparent: true, labels: true });
  }, [sheetPlan, selectedMeshes, sheetSize]);

  // A template change invalidates an art file painted against the previous map.
  useEffect(() => { setArtCanvas(null); setNeonCanvas(null); setNeonLayerCreated(false); }, [sheetSize, includeUnderside, selectedIds]);

  const loadVehicle = async (files: File[]) => {
    const start = performance.now();
    setLoading(true);
    setElapsed(0);
    setNotice("Abrindo o resource e lendo YFT/YTD…");
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 500);
    try {
      const [parsed, resourceEntries] = await Promise.all([parseUploads(files), collectResourceEntries(files)]);
      setNotice("Detectando carroceria e preparando as seis vistas…");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const vehicleAssets = parsed.assets.filter((a) => a.kind === "yft");
      if (!vehicleAssets.length) throw new Error("Nenhum .yft foi encontrado no arquivo.");
      if (!parsed.assets.some((a) => a.kind === "ytd")) throw new Error("Nenhum .ytd foi encontrado. Envie o resource completo do carro.");
      const primary = choosePrimaryVehicleYft(resourceEntries);
      const pStem = stem(primary?.path);
      const best = vehicleAssets.find((a) => pStem && stem(a.fileName) === pStem && /_hi\.yft$/i.test(a.fileName)) || vehicleAssets.find((a) => !pStem || stem(a.fileName) === pStem) || vehicleAssets[0];
      const meshes = best.drawables.flatMap((d) => d.meshes).filter((m) => m.lod === 0 && !physicsMesh(m) && !m.previewOnly);
      const auto = meshes.filter(isPaintableVehicleMesh).filter((m) => preferredBodyTexture(m, parsed.assets.filter((a) => a.kind === "ytd").flatMap((a) => a.textures)));
      if (!auto.length) throw new Error("O ATLAS não conseguiu provar quais meshes usam a textura de carroceria. Use um veículo desbloqueado com YFT + YTD.");
      setEntries(resourceEntries);
      setAssets(parsed.assets);
      setSelectedIds(new Set(auto.map((m) => m.id)));
      setArtCanvas(null);
      setNeonCanvas(null);
      setNeonLayerCreated(false);
      await saveWorkspaceFiles("atlas-livery-mapper-source", files).catch(() => undefined);
      void saveUploadedFiles(files, "livery-mapper").catch(() => undefined);
      const seconds = Math.max(1, Math.round((performance.now() - start) / 1000));
      setNotice(`UV organizada pronta em ${seconds}s · ${auto.length} painéis · baixe o template, faça a arte e envie o PNG de volta.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao processar o veículo.");
      setEntries([]); setAssets([]); setSelectedIds(new Set());
    } finally {
      window.clearInterval(timer);
      setElapsed(Math.floor((performance.now() - start) / 1000));
      setLoading(false);
    }
  };

  useEffect(() => {
    if (recoveredRef.current) return;
    recoveredRef.current = true;
    void loadWorkspaceFiles("atlas-livery-mapper-source").then((files) => { if (files.length) void loadVehicle(files); }).catch(() => undefined);
    return () => { void clearWorkspaceFiles("atlas-livery-mapper-source").catch(() => undefined); };
  }, []);

  const togglePanel = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const importArt = async (file: File) => {
    try {
      const canvas = await imageFileToCanvas(file, sheetSize);
      setArtCanvas(canvas);
      setNotice(file.type === "image/png" ? `Arte carregada em ${sheetSize}×${sheetSize}. Agora é só gerar o YTD em ${exportSize}×${exportSize}.` : `Arte convertida para ${sheetSize}×${sheetSize}. PNG é recomendado.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao carregar a arte.");
    }
  };

  const importNeonArt = async (file: File) => {
    try {
      if (!hasEmissive) {
        setNotice("Este veículo não possui sampler emissivo comprovado no YFT. O ATLAS não vai fingir um neon que não seria carregado pelo jogo.");
        return;
      }
      const canvas = await imageFileToCanvas(file, sheetSize);
      // Emissive maps use black as the zero-emission value. Keep the user's
      // transparent PNG transparent in the editor, but bake it over black on export.
      setNeonCanvas(canvas);
      setNeonLayerCreated(true);
      setNotice(`Camada NEON criada em ${sheetSize}×${sheetSize}. Tudo que estiver colorido na arte será gravado no emissive.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao carregar a arte Neon.");
    }
  };

  const createNeonLayer = () => {
    if (!hasEmissive) {
      setNotice("Este YFT não possui EmissiveSampler/EmissionSampler detectável. Para esse carro seria necessário alterar o material do YFT.");
      return;
    }
    const canvas = makeCanvas(sheetSize, sheetSize);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, sheetSize, sheetSize);
    setNeonCanvas(canvas);
    setNeonLayerCreated(true);
    setNotice("Camada NEON criada. Baixe o mesmo UV, faça a arte Neon e envie o PNG da camada.");
  };

  const exportYtd = async () => {
    if (!sheetPlan || !artCanvas || !selectedMeshes.length) {
      setNotice("Baixe o template, faça a arte e envie o PNG antes de gerar o YTD.");
      return;
    }
    setExporting(true);
    setNotice("Reprojetando a arte da UV organizada para a UV original do carro…");
    try {
      const targets = new Map<string, ExportTexture>();
      for (const mesh of selectedMeshes) {
        const texture = preferredBodyTexture(mesh, textures);
        if (!texture) continue;
        const entry = ytdEntryForTexture(entries, texture);
        if (!entry) continue;
        const key = `${entry.path.toLowerCase()}::${texture.name.toLowerCase()}`;
        let target = targets.get(key);
        if (!target) {
          target = { texture, entry, canvas: textureCanvas(texture), meshes: [] };
          targets.set(key, target);
        }
        target.meshes.push(mesh);
      }
      if (!targets.size) throw new Error("Nenhuma textura diffuse de carroceria foi vinculada aos painéis detectados.");

      let bakedTriangles = 0;
      for (const target of targets.values()) {
        for (const mesh of target.meshes) bakedTriangles += bakeSheetIntoOriginalTexture(target.canvas, artCanvas, mesh, sheetPlan);
      }
      if (!bakedTriangles) throw new Error("Nenhum triângulo pôde ser reprojetado. O YFT pode usar um layout ainda não suportado.");

      // NEON is a separate emissive sampler and therefore must never be merged
      // into the normal livery texture. It is exported as a second YTD texture
      // so the game's material adds it visually above the painted body.
      const emissiveBakes = new Map<string, { texture: ParsedTexture; entry: ResourceEntry; canvas: HTMLCanvasElement; meshes: ParsedMesh[] }>();
      if (neonLayerCreated && neonCanvas && hasEmissive) {
        for (const target of emissiveTargets) {
          const canvas = textureCanvas(target.texture);
          // Clear the original emissive pixels on the selected body triangles,
          // then draw the new layer. Non-body emissive details remain untouched.
          for (const meshId of target.meshIds) {
            const mesh = selectedMeshes.find((item) => item.id === meshId);
            if (!mesh) continue;
            const uvSet = mesh.uvSets?.find((set) => set.channel === target.uvChannel)?.uvs || mesh.uvs;
            bakeSheetIntoUv(canvas, neonCanvas, mesh, sheetPlan, uvSet);
          }
          emissiveBakes.set(`${target.entry.path.toLowerCase()}::${target.texture.name.toLowerCase()}`, { texture: target.texture, entry: target.entry, canvas, meshes: target.meshIds.map((id) => selectedMeshes.find((mesh) => mesh.id === id)).filter((mesh): mesh is ParsedMesh => Boolean(mesh)) });
        }
      }
      if (neonLayerCreated && !hasEmissive) throw new Error("Camada NEON criada, mas o YFT não possui EmissiveSampler/EmissionSampler detectável. O ATLAS não altera shaders do YFT automaticamente.");

      setNotice("Recriando YTD, compressão e mipmaps…");
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const perYtd = new Map<string, { entry: ResourceEntry; replacements: Array<{ texture: ParsedTexture; canvas: HTMLCanvasElement }> }>();
      for (const target of targets.values()) {
        const bucket = perYtd.get(target.entry.path) || { entry: target.entry, replacements: [] };
        bucket.replacements.push({ texture: target.texture, canvas: target.canvas });
        perYtd.set(target.entry.path, bucket);
      }
      for (const target of emissiveBakes.values()) {
        const bucket = perYtd.get(target.entry.path) || { entry: target.entry, replacements: [] };
        bucket.replacements.push({ texture: target.texture, canvas: target.canvas });
        perYtd.set(target.entry.path, bucket);
      }

      const outputs: Array<{ path: string; bytes: Uint8Array }> = [];
      for (const [path, bucket] of perYtd) {
        const original = bucket.entry.bytes;
        const replacements = bucket.replacements.map(({ texture, canvas }) => {
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) throw new Error(`Falha ao preparar ${texture.name}.`);
          const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
          // Keep the original texture dimensions. The Photoshop sheet is only a
          // clean editing coordinate system; it is inverse-baked back to the real UV.
          const finalSize = Math.max(256, exportSize);
          return { name: texture.name, rgba: new Uint8Array(image.data), width: canvas.width, height: canvas.height, targetWidth: finalSize, targetHeight: finalSize };
        });
        outputs.push({ path, bytes: rebuildYtd(original, replacements) });
      }

      if (outputs.length === 1) {
        const out = outputs[0];
        await downloadBlobWithCredits(new Blob([out.bytes.slice().buffer], { type: "application/octet-stream" }), baseName(out.path), "textureeditor");
      } else {
        const zip = new JSZip();
        for (const out of outputs) zip.file(out.path, out.bytes);
        zip.file("ATLAS_LIVERY.txt", `UV Photoshop: ${sheetSize}x${sheetSize}\nPainéis: ${selectedMeshes.length}\nTriângulos reprojetados: ${bakedTriangles}\n\nA arte foi bakeada de volta nas UVs originais. Os YFTs não precisam ser substituídos neste modo.`);
        const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
        await downloadBlobWithCredits(blob, `${primaryStem || "vehicle"}-ytd-livery.zip`, "textureeditor");
      }
      setNotice(`Pronto · ${bakedTriangles.toLocaleString("pt-BR")} triângulos reprojetados · ${outputs.length} YTD gerado(s) em ${exportSize}×${exportSize}. Coloque o YTD no stream do carro.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao gerar o YTD.");
    } finally {
      setExporting(false);
    }
  };

  const selectedForPreview = useMemo(() => new Set(selectedMeshes.map((m) => m.id)), [selectedMeshes]);
  const viewSummary = sheetPlan ? Object.entries(sheetPlan.viewCounts).filter(([, count]) => count > 0).map(([name, count]) => `${name} ${count}`).join(" · ") : "";

  return <ToolShell title="LIVERY MAPPER" badge="PHOTOSHOP FLOW" onBack={onBack} status="ZIP → UV ORGANIZADA → PNG → YTD">
    <input ref={sourceInput} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ytd,.meta,.xml" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) void loadVehicle(files); event.currentTarget.value = ""; }}/>
    <input ref={artInput} hidden type="file" accept="image/png,image/webp,image/jpeg" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importArt(file); event.currentTarget.value = ""; }}/>
    <input ref={neonInput} hidden type="file" accept="image/png,image/webp,image/jpeg" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importNeonArt(file); event.currentTarget.value = ""; }}/>

    {!vehicleAsset ? <button className="tool-drop-large" onClick={() => sourceInput.current?.click()} disabled={loading}>
      {loading ? <ThoughtLine working label={`Organizando UV… ${elapsed}s`} steps={["Abrindo resource", "Lendo YFT/YTD", "Detectando carroceria", "Projetando 6 vistas", "Montando template"]} fontSize={12} showTimer/> : <><UploadCloud size={30}/><strong>Enviar veículo</strong><span>ZIP completo ou YFT + YTD</span><b>{notice}</b></>}
    </button> : <div className="atlas-livery-mapper atlas-livery-photoshop-flow">
      <header className="atlas-livery-head"><div><WandSparkles size={16}/><strong>{vehicleAsset.fileName}</strong><span>UV organizada automaticamente</span></div><nav><button className="active">1 · UV pronta</button><span>→</span><button className={artCanvas ? "active" : ""}>2 · Arte</button><span>→</span><button className={artCanvas ? "active" : ""}>3 · YTD</button></nav><button onClick={() => sourceInput.current?.click()}><UploadCloud size={13}/> Trocar carro</button></header>

      <div className="atlas-livery-paint-layout atlas-livery-sheet-layout">
        <main className="atlas-livery-sheet-main">
          <div className="atlas-livery-sheet-toolbar"><div><b>UVMAP ORGANIZADA</b><span>{sheetSize}×{sheetSize} edição · {exportSize}×{exportSize} exportação · {selectedMeshes.length} painéis · {triCount.toLocaleString("pt-BR")} tris</span></div><div><button onClick={() => guideRef.current && downloadCanvas(guideRef.current, `${primaryStem || "vehicle"}-uvmap-organizada.png`)}><Download size={13}/> Baixar UVMap</button><button className="tool-primary" onClick={() => artInput.current?.click()}><ImagePlus size={13}/> Enviar arte pronta</button></div></div>
          <div className="atlas-livery-sheet-canvas-wrap">
            <canvas ref={guideRef}/>
            {artCanvas && <canvas className="atlas-livery-art-overlay" ref={(node) => { if (!node) return; node.width = sheetSize; node.height = sheetSize; const ctx = node.getContext("2d"); ctx?.clearRect(0, 0, sheetSize, sheetSize); ctx?.drawImage(artCanvas, 0, 0); }}/>}
            {neonLayerCreated && neonCanvas && <canvas className="atlas-livery-neon-overlay" ref={(node) => { if (!node) return; node.width = sheetSize; node.height = sheetSize; const ctx = node.getContext("2d"); ctx?.clearRect(0, 0, sheetSize, sheetSize); ctx?.drawImage(neonCanvas, 0, 0); }}/>}
          </div>
          <div className="atlas-livery-sheet-foot"><span>{viewSummary}</span><b>O template é só para editar. A exportação reprojeta sua arte para a UV original antes de escrever o YTD.</b></div>
        </main>

        <aside className="atlas-livery-live-side">
          <section className="atlas-livery-preview"><header><b>CARRO</b><span>PAINÉIS DETECTADOS</span></header><div><ModelPreview meshes={vehicleMeshes} textures={textures} selectedIds={selectedForPreview} liveTextureCanvases={previewLiveTextureCanvases} liveTextureRevision={previewLiveTextureCanvases ? 1 : undefined} framing="vehicle" textureDomain="vehicle" showGrid showroom viewportQuality="high" maxFps={30}/></div></section>
          <section><header><b>FLUXO</b><span>SEM UV BUGADA</span></header><p>1. O ATLAS cria uma folha em 6 vistas usando normal de cada triângulo, sem depender da UV bagunçada original.<br/>2. Você baixa o PNG e faz a arte no Photoshop.<br/>3. Envia o PNG pronto.<br/>4. O ATLAS bakeia triângulo por triângulo na textura original e entrega o YTD.</p></section>
          <section><header><b>TEMPLATE</b><span>AJUSTES</span></header><label>Resolução para editar<select value={sheetSize} onChange={(event) => setSheetSize(Number(event.target.value))}><option value={1024}>1024</option><option value={2048}>2048 · recomendado</option><option value={4096}>4096</option></select></label><label>Resolução final do YTD<select value={exportSize} onChange={(event) => setExportSize(Number(event.target.value))}><option value={1024}>1024</option><option value={2048}>2048 · recomendado</option><option value={4096}>4096</option></select></label><label className="atlas-livery-check"><input type="checkbox" checked={includeUnderside} onChange={(event) => setIncludeUnderside(event.target.checked)}/> Incluir parte de baixo</label></section>
          <section className="atlas-livery-neon-panel"><header><b>NEON / EMISSIVE</b><span>{hasEmissive ? `${emissiveTargets.length} slot(s)` : "NÃO DETECTADO"}</span></header><p>Cria uma camada separada da pintura. A mesma UV organizada é usada para a arte Neon e o YTD grava a textura no EmissiveSampler do carro.</p><div className="atlas-livery-neon-actions"><button className="tool-primary" onClick={createNeonLayer} disabled={!hasEmissive}><Sparkles size={13}/> {neonLayerCreated ? "Camada Neon criada" : "Criar camada Neon"}</button>{neonLayerCreated && <button onClick={() => neonInput.current?.click()}><ImagePlus size={13}/> Enviar arte Neon</button>}</div>{hasEmissive && <small>{emissiveTargets.map((target) => target.name).join(" · ")}</small>}</section>
          <section><header><b>PAINÉIS</b><span>{selectedIds.size}</span></header><label className="atlas-livery-search"><Search size={13}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ajustar detecção…"/></label><div className="atlas-livery-panel-list atlas-livery-panel-list-compact">{visiblePanels.map((mesh) => <button key={mesh.id} className={selectedIds.has(mesh.id) ? "selected" : ""} onClick={() => togglePanel(mesh.id)}><span className="check">{selectedIds.has(mesh.id) && <Check size={11}/>}</span><span><b>{liveryPanelLabel(mesh)}</b><small>{mesh.name}</small></span></button>)}</div></section>
          <section className="atlas-livery-export"><header><b>GERAR YTD</b><span>{neonLayerCreated && neonCanvas ? "LIVERY + NEON PRONTOS" : artCanvas ? "ARTE PRONTA" : "AGUARDANDO PNG"}</span></header><p>O YFT original fica intacto neste modo. O resultado é um YTD já alinhado ao UV real do carro.</p><button className="tool-primary" disabled={!artCanvas || exporting || !sheetPlan || (neonLayerCreated && !neonCanvas)} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={14}/> : <FileImage size={14}/>} {exporting ? "Gerando YTD…" : "Baixar YTD pronto"}</button></section>
          <small className="atlas-livery-notice">{notice}</small>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}
