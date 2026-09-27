"use client";

import { useMemo, useRef, useState } from "react";
import { Check, FileImage, Image as ImageIcon, LoaderCircle, RefreshCcw, UploadCloud } from "lucide-react";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { parseRageFile, parseUploads, readableBytes } from "@/lib/rage/client";
import { rebuildYtd } from "@/lib/rage/resource-rebuild";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { decodeTextureReplacement } from "@/lib/ped-studio/replacement";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { choosePrimaryVehicleYft } from "@/lib/vehicle/primary-resource";
import { ModelPreview } from "./model-preview";
import { ToolShell } from "./tool-shell";

type PreviewMode = "auto" | "vehicle" | "clothing" | "ped";
type Replacement = { rgba: Uint8Array; width: number; height: number; fileName: string };

function textureId(texture: ParsedTexture) {
  return `${(texture.sourceFileName || "").toLowerCase()}::${texture.name.toLowerCase()}`;
}

function sourceEntryForTexture(entries: ResourceEntry[], texture: ParsedTexture) {
  const source = baseName(texture.sourceFileName || "").toLowerCase();
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (source) {
    const exact = ytds.find((entry) => baseName(entry.path).toLowerCase() === source);
    if (exact) return exact;
  }
  return ytds.length === 1 ? ytds[0] : undefined;
}

function meshesForPreview(assets: ParsedAsset[], entries: ResourceEntry[], mode: PreviewMode): ParsedMesh[] {
  const yfts = assets.filter((asset) => asset.kind === "yft");
  const ydds = assets.filter((asset) => asset.kind === "ydd");
  if (mode === "vehicle" || (mode === "auto" && yfts.length)) {
    const primary = choosePrimaryVehicleYft(entries);
    const primaryName = baseName(primary?.path || "").toLowerCase();
    const asset = yfts.find((item) => item.fileName.toLowerCase() === primaryName) || yfts[0];
    return asset?.drawables.flatMap((drawable) => drawable.meshes) || [];
  }
  return ydds.flatMap((asset) => asset.drawables.flatMap((drawable) => drawable.meshes));
}

function makePreviewCanvas(replacement: Replacement, target: ParsedTexture) {
  const canvas = document.createElement("canvas");
  const previewScale = Math.min(1, 2048 / Math.max(1, target.width), 2048 / Math.max(1, target.height));
  canvas.width = Math.max(1, Math.round(target.width * previewScale));
  canvas.height = Math.max(1, Math.round(target.height * previewScale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas de preview indisponível.");

  // Build only the capped preview instead of allocating a second full-size
  // canvas for 4K/8K source images. The export still uses the untouched RGBA.
  const image = ctx.createImageData(canvas.width, canvas.height);
  const out = image.data;
  for (let y = 0; y < canvas.height; y += 1) {
    const sy = Math.min(replacement.height - 1, Math.floor((y * replacement.height) / canvas.height));
    for (let x = 0; x < canvas.width; x += 1) {
      const sx = Math.min(replacement.width - 1, Math.floor((x * replacement.width) / canvas.width));
      const source = (sy * replacement.width + sx) * 4;
      const dest = (y * canvas.width + x) * 4;
      out[dest] = replacement.rgba[source];
      out[dest + 1] = replacement.rgba[source + 1];
      out[dest + 2] = replacement.rgba[source + 2];
      out[dest + 3] = replacement.rgba[source + 3];
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export function TextureReplacer({ onBack }: { onBack: () => void }) {
  const sourceInputRef = useRef<HTMLInputElement>(null);
  const replacementInputRef = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<ResourceEntry[]>([]);
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [selectedTextureId, setSelectedTextureId] = useState("");
  const [replacement, setReplacement] = useState<Replacement | null>(null);
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("auto");
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("Carregue YFT/YDD + YTD ou um ZIP do resource.");
  const [validated, setValidated] = useState(false);

  const textures = useMemo(() => assets.filter((asset) => asset.kind === "ytd").flatMap((asset) => asset.textures), [assets]);
  const selectedTexture = useMemo(() => textures.find((texture) => textureId(texture) === selectedTextureId) || textures[0], [textures, selectedTextureId]);
  const previewMeshes = useMemo(() => meshesForPreview(assets, entries, previewMode), [assets, entries, previewMode]);
  const sourceYtd = useMemo(() => selectedTexture ? sourceEntryForTexture(entries, selectedTexture) : undefined, [entries, selectedTexture]);
  const effectiveMode: Exclude<PreviewMode, "auto"> = previewMode === "auto" ? (assets.some((asset) => asset.kind === "yft") ? "vehicle" : "clothing") : previewMode;

  const resetReplacement = () => {
    setReplacement(null);
    setPreviewCanvas(null);
    setValidated(false);
  };

  const loadSources = async (files: File[]) => {
    setLoading(true);
    setValidated(false);
    setNotice("Lendo modelos e dicionários de textura…");
    try {
      const total = files.reduce((sum, file) => sum + file.size, 0);
      if (total > 500 * 1024 * 1024) throw new Error("O conjunto passa de 500 MB. Abra somente o resource necessário.");
      const [parsed, resourceEntries] = await Promise.all([parseUploads(files), collectResourceEntries(files)]);
      const ytdAssets = parsed.assets.filter((asset) => asset.kind === "ytd" && asset.textures.length);
      if (!ytdAssets.length) throw new Error("Nenhum YTD editável foi encontrado.");
      setAssets(parsed.assets);
      setEntries(resourceEntries);
      const firstTexture = ytdAssets[0].textures[0];
      setSelectedTextureId(textureId(firstTexture));
      resetReplacement();
      const modelCount = parsed.assets.filter((asset) => asset.kind === "yft" || asset.kind === "ydd").length;
      setNotice(`${ytdAssets.length} YTD(s), ${texturesCount(ytdAssets)} textura(s) e ${modelCount} modelo(s) carregados.${parsed.errors.length ? ` ${parsed.errors.length} arquivo(s) não puderam ser lidos.` : ""}`);
    } catch (error) {
      setAssets([]); setEntries([]); resetReplacement();
      setNotice(error instanceof Error ? error.message : "Falha ao carregar os arquivos.");
    } finally {
      setLoading(false);
    }
  };

  const selectTexture = (texture: ParsedTexture) => {
    setSelectedTextureId(textureId(texture));
    resetReplacement();
    setNotice(`Selecionada: ${texture.name} · ${texture.width}×${texture.height}.`);
  };

  const loadReplacement = async (file: File) => {
    if (!selectedTexture) return;
    setValidated(false);
    setNotice("Preparando substituição…");
    try {
      const decoded = await decodeTextureReplacement(file);
      const next = { ...decoded, fileName: file.name };
      setReplacement(next);
      setPreviewCanvas(makePreviewCanvas(next, selectedTexture));
      setNotice(`Nova textura pronta: ${file.name} (${decoded.width}×${decoded.height}). O YTD manterá ${selectedTexture.width}×${selectedTexture.height} e o formato original.`);
    } catch (error) {
      resetReplacement();
      setNotice(error instanceof Error ? error.message : "Não foi possível ler a nova textura.");
    }
  };

  const exportYtd = async () => {
    if (!selectedTexture || !sourceYtd || !replacement) return;
    setExporting(true);
    setValidated(false);
    setNotice("Reconstruindo e validando o YTD…");
    try {
      const rebuilt = rebuildYtd(sourceYtd.bytes, [{
        name: selectedTexture.name,
        rgba: replacement.rgba,
        width: replacement.width,
        height: replacement.height,
      }]);
      // Reimport the exact generated bytes before charging/downloading. This
      // catches corrupt RSC7/YTD output instead of asking the user to discover
      // it later in OpenIV/FiveM.
      const owned = rebuilt.slice();
      const validationFile = new File([owned.buffer as ArrayBuffer], baseName(sourceYtd.path), { type: "application/octet-stream" });
      const reparsed = await parseRageFile(validationFile);
      const check = reparsed.textures.find((texture) => texture.name.toLowerCase() === selectedTexture.name.toLowerCase());
      if (!check) throw new Error(`Validação falhou: a textura ${selectedTexture.name} não existe no YTD reconstruído.`);
      if (check.width !== selectedTexture.width || check.height !== selectedTexture.height) throw new Error("Validação falhou: a resolução original do slot não foi preservada.");
      setValidated(true);
      setNotice(`Validado: ${baseName(sourceYtd.path)} foi reconstruído e reaberto corretamente pelo parser do ATLAS.`);
      const downloadBytes = rebuilt.slice();
      await downloadBlobWithCredits(new Blob([downloadBytes.buffer as ArrayBuffer], { type: "application/octet-stream" }), baseName(sourceYtd.path), "textureeditor");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao reconstruir a textura.");
    } finally {
      setExporting(false);
    }
  };

  return <ToolShell title="TEXTURE REPLACER" badge="LIVE" onBack={onBack} status="OPENIV FLOW">
    <input ref={sourceInputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.yft,.ydd,.ytd,.ydr,.meta,.xml" onChange={(event) => { const files = event.target.files ? Array.from(event.target.files) : []; if (files.length) void loadSources(files).finally(() => { event.currentTarget.value = ""; }); }}/>
    <input ref={replacementInputRef} hidden type="file" accept=".png,.jpg,.jpeg,.webp,.bmp,.dds,image/png,image/jpeg,image/webp,image/bmp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadReplacement(file).finally(() => { event.currentTarget.value = ""; }); }}/>

    {!textures.length ? <button className="tool-drop-large" onClick={() => sourceInputRef.current?.click()} disabled={loading}>
      {loading ? <LoaderCircle className="spin" size={28}/> : <UploadCloud size={28}/>}<strong>{loading ? "Lendo resource…" : "Carregue o asset"}</strong><span>YFT/YDD + YTD, ZIP, OIV ou RPF</span><b>{notice}</b>
    </button> : <div className="texture-replacer">
      <header className="texture-replacer-topbar">
        <div><strong>Troca direta de textura</strong><span>Sem pintura, layers ou Photoshop. O ATLAS troca um slot existente e preserva o YTD.</span></div>
        <button onClick={() => sourceInputRef.current?.click()}><RefreshCcw size={14}/> Trocar arquivos</button>
      </header>

      <div className="texture-replacer-grid">
        <aside className="texture-replacer-list">
          <div className="texture-replacer-mode">
            <span>Preview</span>
            <select value={previewMode} onChange={(event) => setPreviewMode(event.target.value as PreviewMode)}>
              <option value="auto">Automático</option><option value="vehicle">Carro</option><option value="clothing">Roupa</option><option value="ped">Ped</option>
            </select>
          </div>
          <div className="texture-replacer-list-head"><b>Texturas do YTD</b><small>{textures.length} encontrada(s)</small></div>
          <div className="texture-replacer-scroll">
            {textures.map((texture) => <button key={textureId(texture)} className={textureId(texture) === textureId(selectedTexture || texture) ? "active" : ""} onClick={() => selectTexture(texture)}>
              <ImageIcon size={15}/><span><b>{texture.name}</b><small>{baseName(texture.sourceFileName || "YTD")} · {texture.width}×{texture.height} · {texture.formatName}</small></span>
            </button>)}
          </div>
        </aside>

        <section className="texture-replacer-preview">
          {previewMeshes.length ? <ModelPreview meshes={previewMeshes} textures={textures} framing={effectiveMode === "vehicle" ? "vehicle" : effectiveMode === "ped" ? "ped" : "default"} textureDomain={effectiveMode} liveTextureCanvas={previewCanvas} liveTextureName={selectedTexture?.name} liveTextureFlipY={effectiveMode !== "ped"} showGrid={false} selectionTint={false}/> : <div className="texture-replacer-no-model"><FileImage size={28}/><b>YTD carregado</b><span>Sem YFT/YDD para preview 3D. A substituição continua funcionando normalmente.</span></div>}
        </section>

        <aside className="texture-replacer-actions">
          <div className="texture-replacer-card"><span>Slot selecionado</span><b>{selectedTexture?.name}</b><small>{selectedTexture ? `${selectedTexture.width}×${selectedTexture.height} · ${selectedTexture.formatName} · ${selectedTexture.mipLevels} mip(s)` : "—"}</small><small>{sourceYtd ? baseName(sourceYtd.path) : "YTD de origem não identificado"}</small></div>
          <button className="texture-replacer-import" onClick={() => replacementInputRef.current?.click()}><UploadCloud size={17}/><span><b>{replacement ? "Trocar imagem" : "Colocar textura"}</b><small>PNG, JPG, WEBP, BMP ou DDS</small></span></button>
          {replacement && <div className="texture-replacer-card ok"><Check size={16}/><span><b>{replacement.fileName}</b><small>{replacement.width}×{replacement.height} · {readableBytes(replacement.rgba.byteLength)}</small></span></div>}
          <div className="texture-replacer-rules"><b>O que será preservado</b><span><Check size={12}/> nome interno da textura</span><span><Check size={12}/> resolução do slot original</span><span><Check size={12}/> formato/compressão do YTD</span><span><Check size={12}/> mipmaps e demais texturas</span></div>
          <button className="tool-primary" disabled={!replacement || !sourceYtd || exporting} onClick={() => void exportYtd()}>{exporting ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>} {exporting ? "Validando…" : "Gerar YTD substituído"}</button>
          {validated && <small className="texture-replacer-validated"><Check size={12}/> Arquivo reimportado e validado antes do download.</small>}
          <p>{notice}</p>
        </aside>
      </div>
    </div>}
  </ToolShell>;
}

function texturesCount(assets: ParsedAsset[]) {
  return assets.reduce((sum, asset) => sum + asset.textures.length, 0);
}
