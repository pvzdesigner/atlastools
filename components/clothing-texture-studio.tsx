"use client";

import JSZip from "jszip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, ImagePlus, LoaderCircle, Shirt, UploadCloud } from "lucide-react";
import type { ClothingCatalogItem } from "@/lib/clothing-catalog-data";
import { decodeTexture } from "@/lib/rage/texture";
import { validateRsc7Envelope } from "@/lib/rsc7-export-validation";
import { parseUploads } from "@/lib/rage/client";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { baseName, collectResourceEntries, extOf, type ResourceEntry } from "@/lib/resource/files";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { preferredTextureForMeshes, textureKey } from "@/lib/rage/texture-target";
import { createSingleTextureYtd, rebuildYtd } from "@/lib/rage/resource-rebuild";
import {
  clothingUvIslands,
  bakeClothingPartArtworkToRawUv,
  bakePackedArtworkToRawUv,
  bakeSmartClothingArtworkToRawUv,
  drawClothingPartUvTemplate,
  drawSmartClothingUvTemplate,
  drawUvMap,
  type ClothingUvMode,
} from "@/lib/rage/uv";
import { ModelPreview } from "./model-preview";
import { TextureWorkbench, type TextureWorkbenchHandle } from "./texture-workbench";
import { ToolShell } from "./tool-shell";

function safeName(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 90) || "atlas_clothing";
}

function textureCandidates(meshes: ParsedMesh[]) {
  const names = new Map<string, { name: string; score: number }>();
  for (const mesh of meshes) {
    for (const name of [mesh.textureName, ...(mesh.textureNames || [])]) {
      if (!name) continue;
      const key = textureKey(name);
      if (!key) continue;
      const lower = key.toLowerCase();
      let score = 5;
      if (/(diff|albedo|base|_d\b|_d_|uni)/.test(lower)) score += 20;
      if (/(normal|norm|_n\b|_n_|spec|_s\b|_s_|bump|detail|mask|emiss|env|reflection)/.test(lower)) score -= 25;
      score += Math.min(12, Math.log2(Math.max(2, mesh.indices.length)));
      const current = names.get(key);
      if (!current || score > current.score) names.set(key, { name, score });
    }
  }
  return [...names.values()].sort((a, b) => b.score - a.score).map((item) => item.name);
}

function generatedYtdName(yddFileName: string, textureName: string) {
  const yddStem = baseName(yddFileName).replace(/\.ydd$/i, "").replace(/_[0-9a-f]{8}$/i, "");
  const textureStem = baseName(textureName).replace(/\.ytd$/i, "");

  // If the shader already exposes a complete GTA/FiveM texture dictionary
  // style name, preserve it. Otherwise derive the standard component texture
  // filename from the drawable: jbib_000_u -> jbib_diff_000_a_uni.ytd.
  if (/^(?:mp_[mf]_freemode_01[^\s]*\^?)?(?:p_)?[a-z0-9]+_diff_\d{3}_[a-z](?:_[a-z0-9]+)?$/i.test(textureStem)) {
    if (/^mp_[mf]_freemode_01/i.test(textureStem)) return `${textureStem}.ytd`;
    const componentIndex = yddStem.toLowerCase().lastIndexOf(textureStem.split("_diff_", 1)[0].toLowerCase());
    if (componentIndex > 0) return `${yddStem.slice(0, componentIndex)}${textureStem}.ytd`;
  }

  const match = yddStem.match(/^(.*?)(head|berd|hair|uppr|lowr|hand|feet|teef|accs|task|decl|jbib)_(\d{3})_([ur])$/i);
  if (match) {
    const [, prefix, component, drawable, race] = match;
    const skin = race.toLowerCase() === "r" ? "whi" : "uni";
    return `${prefix}${component}_diff_${drawable}_a_${skin}.ytd`;
  }

  return `${yddStem}.ytd`;
}

function matchingYtd(entries: ResourceEntry[], texture?: ParsedTexture, yddFileName?: string) {
  if (texture?.sourceFileName) {
    const exact = entries.find((entry) => extOf(entry.path) === "ytd" && baseName(entry.path).toLowerCase() === baseName(texture.sourceFileName!).toLowerCase());
    if (exact) return exact;
  }
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (ytds.length === 1) return ytds[0];
  if (yddFileName) {
    const stem = baseName(yddFileName).replace(/\.ydd$/i, "").toLowerCase();
    return ytds.find((entry) => baseName(entry.path).replace(/\.ytd$/i, "").toLowerCase() === stem);
  }
  return undefined;
}

export function ClothingTextureStudio({ onBack, initialCatalogItem = null }: { onBack: () => void; initialCatalogItem?: ClothingCatalogItem | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pngRef = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<TextureWorkbenchHandle>(null);
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [entries, setEntries] = useState<ResourceEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("Abra o YDD da peça. YTD é opcional: se não existir, o ATLAS cria um novo a partir do PNG.");
  const [drawableKey, setDrawableKey] = useState("");
  const [selectedTextureName, setSelectedTextureName] = useState("");
  const [liveCanvas, setLiveCanvas] = useState<HTMLCanvasElement | null>(null);
  const [liveRevision, setLiveRevision] = useState(0);
  const [uvMode, setUvMode] = useState<ClothingUvMode>("raw");
  const committedDocs = useRef(new Map<string, ImageData>());
  const [baseRevision, setBaseRevision] = useState(0);
  const [selectedMeshId, setSelectedMeshId] = useState<string | null>(null);
  const [guideCanvas, setGuideCanvas] = useState<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    setLiveCanvas(canvas);
  }, []);

  const drawableOptions = useMemo(() => assets.flatMap((asset) => asset.drawables.map((drawable, index) => ({
    key: `${asset.fileName}:${index}`,
    label: drawable.name || `${asset.fileName} · drawable ${index + 1}`,
    assetFileName: asset.fileName,
    drawable,
  }))).filter((item) => item.drawable.meshes.some((mesh) => mesh.lod === 0)), [assets]);
  const activeDrawable = useMemo(() => drawableOptions.find((item) => item.key === drawableKey) || drawableOptions[0], [drawableOptions, drawableKey]);
  const meshes = useMemo(() => activeDrawable?.drawable.meshes.filter((mesh) => mesh.lod === 0) || [], [activeDrawable]);
  const textures = useMemo(() => assets.flatMap((asset) => asset.textures), [assets]);
  const expectedNames = useMemo(() => textureCandidates(meshes), [meshes]);
  const selectedTexture = useMemo<ParsedTexture | undefined>(() => {
    const requested = textures.find((texture) => textureKey(texture.name) === textureKey(selectedTextureName));
    if (requested) return requested;
    const byMesh = expectedNames.map((name) => textures.find((texture) => textureKey(texture.name) === textureKey(name))).find(Boolean);
    return byMesh || preferredTextureForMeshes(meshes, textures, "clothing") || textures[0];
  }, [textures, selectedTextureName, expectedNames, meshes]);
  const targetTextureName = selectedTexture?.name || expectedNames[0] || meshes[0]?.textureName || meshes[0]?.materialName || "atlas_diffuse";
  const editingMeshes = useMemo(() => {
    if (uvMode === "part" && selectedMeshId) {
      const selected = meshes.find(mesh => mesh.id === selectedMeshId);
      if (selected) return [selected];
    }
    const key = textureKey(targetTextureName);
    const matched = meshes.filter((mesh) => [mesh.textureName, ...(mesh.textureNames || [])].some((name) => textureKey(name) === key));
    return matched.length ? matched : meshes;
  }, [meshes, targetTextureName, uvMode, selectedMeshId]);

  const editingIslands = useMemo(() => editingMeshes.flatMap(clothingUvIslands), [editingMeshes]);
  const documentKey = `${activeDrawable?.key}:${selectedTexture?.sourceFileName || "generated"}:${targetTextureName}`;
  const initialDocument = useMemo(() => committedDocs.current.get(documentKey) || null, [documentKey, baseRevision]);
  const decodedBase = useMemo(() => {
    if (!selectedTexture && !initialDocument) return null;
    const canvas = document.createElement("canvas");
    canvas.width = initialDocument?.width || selectedTexture!.width;
    canvas.height = initialDocument?.height || selectedTexture!.height;
    canvas.getContext("2d")?.putImageData(initialDocument || new ImageData(new Uint8ClampedArray(decodeTexture(selectedTexture!)), canvas.width, canvas.height), 0, 0);
    return canvas;
  }, [selectedTexture, initialDocument]);

  useEffect(() => {
    if (!meshes.length) { setGuideCanvas(null); return; }
    const canvas = document.createElement("canvas");
    if (uvMode === "raw") {
      drawUvMap(canvas, editingMeshes, { size: 1024, background: "transparent", lineColor: "#ff6b45", grid: true, layout: "raw", wrap: true, flipV: true, showLabels: false });
    } else if (uvMode === "part") {
      drawClothingPartUvTemplate(canvas, editingMeshes, { size: 1024, background: "transparent", lineColor: "#dce6e8", maxTriangles: 200_000, fill: true });
    } else if (uvMode === "full") {
      drawUvMap(canvas, editingIslands, { size: 1024, background: "transparent", lineColor: "#ff6b45", layout: "packed", wrap: false, flipV: true, showLabels: true, padding: 0.05 });
    } else {
      drawSmartClothingUvTemplate(canvas, editingMeshes, { size: 1024, background: "transparent", lineColor: "#dce6e8", maxTriangles: 220_000, fill: true });
    }
    setGuideCanvas(canvas);
  }, [uvMode, editingMeshes, editingIslands, meshes]);

  const handleComposite = useCallback((organizedCanvas: HTMLCanvasElement) => {
    if (!liveCanvas) return;
    if (uvMode === "raw") { setLiveRevision((v) => v + 1); return; }
    const ctx = liveCanvas.getContext("2d");
    if (!ctx) return;
    const overlay = document.createElement("canvas");
    const width = selectedTexture?.width || 512;
    const height = selectedTexture?.height || 512;
    overlay.width = width;
    overlay.height = height;
    if (uvMode === "part") {
      bakeClothingPartArtworkToRawUv(overlay, editingMeshes, organizedCanvas, { width, height, artworkWidth: organizedCanvas.width, artworkHeight: organizedCanvas.height, wrap: true, maxTriangles: Number.MAX_SAFE_INTEGER });
    } else if (uvMode === "full") {
      bakePackedArtworkToRawUv(overlay, editingIslands, organizedCanvas, { width, height, artworkWidth: organizedCanvas.width, artworkHeight: organizedCanvas.height, wrap: true, artworkWrap: false, flipV: true, showLabels: true, padding: 0.05 });
    } else {
      bakeSmartClothingArtworkToRawUv(overlay, editingMeshes, organizedCanvas, { width, height, artworkWidth: organizedCanvas.width, artworkHeight: organizedCanvas.height, wrap: true, maxTriangles: Number.MAX_SAFE_INTEGER });
    }
    liveCanvas.width = width;
    liveCanvas.height = height;
    const targetW = width;
    const targetH = height;
    ctx.clearRect(0, 0, targetW, targetH);
    if (decodedBase) ctx.drawImage(decodedBase, 0, 0, targetW, targetH);
    ctx.drawImage(overlay, 0, 0, targetW, targetH);
    setLiveRevision((v) => v + 1);
  }, [uvMode, editingMeshes, editingIslands, selectedTexture, liveCanvas, decodedBase]);

  useEffect(() => {
    if (!drawableOptions.length) return;
    if (!drawableOptions.some((item) => item.key === drawableKey)) setDrawableKey(drawableOptions[0].key);
  }, [drawableOptions, drawableKey]);

  useEffect(() => {
    if (!meshes.length) return;
    const best = expectedNames.map((name) => textures.find((texture) => textureKey(texture.name) === textureKey(name))).find(Boolean);
    setSelectedTextureName(best?.name || expectedNames[0] || textures[0]?.name || "");
  }, [drawableKey, meshes, textures, expectedNames]);

  const load = async (files: File[]) => {
    if (!files.length) return;
    setLoading(true);
    setNotice("Lendo YDD, UV e referências de textura…");
    try {
      const resourceEntries = await collectResourceEntries(files);
      if (!resourceEntries.some((entry) => ["ydd", "obj"].includes(extOf(entry.path)))) throw new Error("Envie a peça YDD/OBJ ou um ZIP contendo ela.");
      const parsed = await parseUploads(files);
      const drawables = parsed.assets.flatMap((asset) => asset.drawables);
      if (!drawables.some((drawable) => drawable.meshes.length)) throw new Error("O YDD foi aberto, mas nenhuma malha editável foi encontrada.");
      committedDocs.current.clear();
      setSelectedMeshId(null);
      setBaseRevision(value => value + 1);
      setEntries(resourceEntries);
      setAssets(parsed.assets);
      setDrawableKey("");
      setSelectedTextureName("");
      const textureCount = parsed.assets.reduce((sum, asset) => sum + asset.textures.length, 0);
      setNotice(`${textureCount ? "Modelo + YTD carregados." : "Modelo carregado sem YTD."} Edite a textura nas camadas. ${parsed.assets.flatMap(asset => asset.warnings).slice(0, 2).join(" ")}`);
    } catch (error) {
      setAssets([]);
      setEntries([]);
      setNotice(error instanceof Error ? error.message : "Falha ao abrir a roupa.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialCatalogItem) return;
    let cancelled = false;
    setLoading(true);
    setNotice(`Abrindo ${initialCatalogItem.title} diretamente do catálogo…`);
    void fetch(initialCatalogItem.assetUrl, { cache: "force-cache" }).then(async (response) => {
      if (!response.ok) throw new Error("A peça do catálogo não pôde ser carregada.");
      const file = new File([await response.blob()], initialCatalogItem.originalName, { type: "application/octet-stream" });
      if (!cancelled) await load([file]);
    }).catch((error) => {
      if (!cancelled) setNotice(error instanceof Error ? error.message : "Falha ao abrir a peça do catálogo.");
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  // A troca do item reinicia este workspace por key no Clothing Studio.
  }, [initialCatalogItem?.id]);

  const importPng = (file?: File) => {
    if (!file) return;
    workbenchRef.current?.importImage(file);
    setNotice(`${file.name} adicionado como camada. Ajuste posição/escala sobre o UV e gere o YTD.`);
  };

  const renderTextureDocument = () => {
      const width = selectedTexture?.width || 512;
      const height = selectedTexture?.height || 512;
      const organizedData = workbenchRef.current!.exportImageData(1024, 1024);
      let textureDocument: ImageData;
      if (uvMode === "raw") {
        textureDocument = workbenchRef.current!.exportImageData(width, height);
      } else {
        const organized = document.createElement("canvas");
        organized.width = organizedData.width;
        organized.height = organizedData.height;
        organized.getContext("2d")?.putImageData(organizedData, 0, 0);
        const baked = document.createElement("canvas");
        baked.width = width;
        baked.height = height;
        if (uvMode === "part") {
          bakeClothingPartArtworkToRawUv(baked, editingMeshes, organized, { width, height, artworkWidth: organized.width, artworkHeight: organized.height, wrap: true, maxTriangles: Number.MAX_SAFE_INTEGER });
        } else if (uvMode === "full") {
          bakePackedArtworkToRawUv(baked, editingIslands, organized, { width, height, artworkWidth: organized.width, artworkHeight: organized.height, wrap: true, artworkWrap: false, flipV: true, showLabels: true, padding: 0.05 });
        } else {
          bakeSmartClothingArtworkToRawUv(baked, editingMeshes, organized, { width, height, artworkWidth: organized.width, artworkHeight: organized.height, wrap: true, maxTriangles: Number.MAX_SAFE_INTEGER });
        }
        const ctx = baked.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("Não foi possível gerar a textura final.");
        if (decodedBase) {
          ctx.globalCompositeOperation = "destination-over";
          ctx.drawImage(decodedBase, 0, 0, width, height);
          ctx.globalCompositeOperation = "source-over";
        }
        textureDocument = ctx.getImageData(0, 0, width, height);
      }
      return textureDocument;
  };
  const commitCurrent = () => {
    if (workbenchRef.current?.isDirty()) committedDocs.current.set(documentKey, renderTextureDocument());
  };
  const changeUvMode = (next: ClothingUvMode) => {
    if (next === uvMode) return;
    commitCurrent();
    setBaseRevision(value => value + 1);
    setUvMode(next);
    setNotice("UV alterado com a textura preservada. Salve camadas antes de trocar para manter a edição individual deste layout.");
  };
  const exportPng = async () => {
    if (!workbenchRef.current) return;
    try {
      const data = renderTextureDocument();
      const canvas = document.createElement("canvas"); canvas.width = data.width; canvas.height = data.height;
      canvas.getContext("2d")?.putImageData(data, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("PNG indisponível.")), "image/png"));
      await downloadBlobWithCredits(blob, `${safeName(targetTextureName)}.png`, "clothing");
      setNotice("PNG exportado na UV original, com a mesma composição do preview.");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Falha ao exportar PNG."); }
  };

  const exportYtd = async (includeModel = false) => {
    if (!meshes.length || !workbenchRef.current) return;
    if (!workbenchRef.current.isDirty() && !committedDocs.current.has(documentKey)) {
      setNotice("Importe um PNG antes de gerar o YTD.");
      return;
    }
    try {
      setNotice("Gerando YTD RSC7 compatível com a peça…");
      const yddFileName = activeDrawable?.assetFileName || entries.find((entry) => extOf(entry.path) === "ydd")?.path || "atlas_clothing.ydd";
      const existingYtd = matchingYtd(entries, selectedTexture, yddFileName);
      const textureDocument = renderTextureDocument();
      let bytes: Uint8Array;
      let outputName: string;
      if (existingYtd && selectedTexture) {
        bytes = rebuildYtd(existingYtd.bytes, [{ name: selectedTexture.name, rgba: textureDocument.data, width: textureDocument.width, height: textureDocument.height }]);
        outputName = baseName(existingYtd.path);
      } else {
        const response = await fetch("/tattoo-template.ytd", { cache: "force-cache" });
        if (!response.ok) throw new Error("Template YTD interno não foi encontrado.");
        const template = new Uint8Array(await response.arrayBuffer());
        bytes = createSingleTextureYtd(template, targetTextureName, textureDocument.data, textureDocument.width, textureDocument.height);
        outputName = generatedYtdName(yddFileName, targetTextureName);
        if (!/\.ytd$/i.test(outputName)) outputName = `${safeName(outputName)}.ytd`;
      }
      validateRsc7Envelope(bytes, outputName);
      const blobBytes = new Uint8Array(bytes.byteLength); blobBytes.set(bytes);
      if (includeModel) {
        const model = entries.find(entry => baseName(entry.path) === baseName(yddFileName));
        if (!model) throw new Error("Arquivo original do modelo não encontrado para empacotar.");
        if (extOf(model.path) === "ydd") validateRsc7Envelope(model.bytes, model.path);
        const zip = new JSZip();
        zip.file(baseName(model.path), model.bytes);
        zip.file(outputName, blobBytes);
        await downloadBlobWithCredits(await zip.generateAsync({ type: "blob" }), `${safeName(baseName(yddFileName))}-textured.zip`, "clothing");
        setNotice("ZIP exportado com o modelo original intacto e a nova YTD.");
      } else {
        await downloadBlobWithCredits(new Blob([blobBytes.buffer], { type: "application/octet-stream" }), outputName, "clothing");
        setNotice(`YTD pronto: ${outputName} · textura ${targetTextureName}.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? `Falha ao gerar YTD: ${error.message}` : "Falha ao gerar YTD.");
    }
  };

  const aside = <div className="v80-side-stack v87-clothing-side">
    <section><h3>1 · PEÇA</h3><button className="tool-primary" onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Abrir YDD/OBJ {textures.length ? "+ YTD" : ""}</button>{drawableOptions.length > 1 && <label>Drawable<select value={activeDrawable?.key || ""} onChange={(event) => { commitCurrent(); setSelectedMeshId(null); setDrawableKey(event.target.value); }}>{drawableOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>}<div className="v86-part-chip"><b>{activeDrawable?.label || "Nenhuma peça"}</b><small>{meshes.length} malha(s) LOD0</small></div></section>
    <section><h3>2 · UV MODE</h3><div className="v821-segmented" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
      <button className={uvMode === "raw" ? "active" : ""} disabled={!meshes.length} onClick={() => changeUvMode("raw")}>Raw</button>
      <button className={uvMode === "part" ? "active" : ""} disabled={!meshes.length} onClick={() => changeUvMode("part")}>Peça</button>
      <button className={uvMode === "full" ? "active" : ""} disabled={!meshes.length} onClick={() => changeUvMode("full")}>Completo</button>
      <button className={uvMode === "smart" ? "active" : ""} disabled={!meshes.length} onClick={() => changeUvMode("smart")}>Auto</button>
    </div><small>{uvMode === "raw" ? "UV original do YDD (padrão)." : uvMode === "part" ? "Ilhas UV da peça selecionada." : uvMode === "full" ? "Todas as ilhas UV organizadas em grade." : "Classificado em frente/costas/mangas/gola."}</small></section>
    <section><h3>3 · TEXTURA</h3><div className="v87-texture-target"><span>Texture name do YDD</span><b>{targetTextureName}</b><small>{selectedTexture ? `YTD existente · ${selectedTexture.width}×${selectedTexture.height}` : "YTD será criado automaticamente · 512×512 BC3"}</small></div>{textures.length > 1 && <label>Texture sheet<select value={selectedTexture?.name || selectedTextureName} onChange={(event) => { commitCurrent(); setSelectedMeshId(null); setSelectedTextureName(event.target.value); }}>{textures.map((texture) => <option key={`${texture.sourceFileName}-${texture.name}`} value={texture.name}>{texture.name} · {texture.width}×{texture.height}</option>)}</select></label>}<button disabled={!meshes.length} onClick={() => pngRef.current?.click()}><ImagePlus size={14}/> Adicionar imagem</button><small>Pinte, apague, crie texto e formas ou importe PNG/JPG/WebP. Edite as camadas e acompanhe o preview 3D.</small></section>
    <section><h3>4 · GERAR</h3><button disabled={!meshes.length} onClick={() => void exportPng()}>Exportar PNG (UV original)</button><button className="tool-primary" disabled={!meshes.length} onClick={() => void exportYtd()}><Download size={14}/> Gerar YTD</button><button disabled={!meshes.length} onClick={() => void exportYtd(true)}>Modelo original + YTD (ZIP)</button><small>Se você enviou um YTD, o ATLAS substitui a diffuse correta. Modos não-raw (Peça/Full/Smart) usam bake para converter de volta à UV original.</small></section>
    <section className="v87-status"><p>{notice}</p></section>
  </div>;

  return <ToolShell title="CLOTHING TEXTURES" badge="LIVE" onBack={onBack} aside={aside}>
    <input ref={inputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.ydd,.ytd,.obj" onChange={(event) => { if (event.target.files) void load(Array.from(event.target.files)); event.currentTarget.value = ""; }}/>
    <input ref={pngRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { importPng(event.target.files?.[0]); event.currentTarget.value = ""; }}/>
    {!meshes.length ? <button className="tool-drop-large" onClick={() => inputRef.current?.click()}>{loading ? <LoaderCircle className="spin" size={28}/> : <Shirt size={28}/>}<strong>{loading ? "Abrindo roupa…" : "YDD + PNG → YTD"}</strong><span>YDD ou OBJ · YTD opcional · PNG/JPG/WebP como camada</span><b>{notice}</b></button> : <div className="v87-clothing-main"><div className="v87-clothing-preview"><header><span><Shirt size={14}/> PREVIEW 3D DO YDD</span><b>{activeDrawable?.label}</b></header><ModelPreview meshes={meshes} textures={textures} framing={/\.obj$/i.test(activeDrawable?.assetFileName || "") ? "default" : "ped"} selectedIds={selectedMeshId ? new Set([selectedMeshId]) : undefined} onPick={(id) => {
      if (id === selectedMeshId && uvMode === "part") return;
      commitCurrent();
      const picked = meshes.find(mesh => mesh.id === id);
      const texture = picked ? preferredTextureForMeshes([picked], textures, "clothing") : undefined;
      if (texture) setSelectedTextureName(texture.name);
      setBaseRevision(value => value + 1); setSelectedMeshId(id); setUvMode("part");
    }} liveTextureCanvas={liveCanvas} liveTextureName={targetTextureName} liveTextureRevision={liveRevision} selectionTint={false}/><span>{targetTextureName}</span></div><div className="v87-clothing-layer-editor">{uvMode === "raw" ? <TextureWorkbench key={`raw:${activeDrawable?.key || "drawable"}:${targetTextureName}`} ref={workbenchRef} baseTexture={selectedTexture} initialDocument={initialDocument} meshes={editingMeshes} width={selectedTexture?.width || 512} height={selectedTexture?.height || 512} title="Camada PNG · UV Raw" liveCanvas={liveCanvas} transparentBase={!selectedTexture} onComposite={handleComposite}/> : <TextureWorkbench key={`${uvMode}:${activeDrawable?.key || "drawable"}:${targetTextureName}:${selectedMeshId || "all"}`} ref={workbenchRef} meshes={[]} title={`UV organizado · ${uvMode === "part" ? "Peça" : uvMode === "full" ? "Full Packed" : "Smart"}`} guideCanvas={guideCanvas} transparentBase onComposite={handleComposite} compositeThrottleMs={120}/>}</div></div>}
  </ToolShell>;
}
