"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, ImagePlus, LoaderCircle, Shirt, UploadCloud } from "lucide-react";
import type { ClothingCatalogItem } from "@/lib/clothing-catalog-data";
import { parseUploads } from "@/lib/rage/client";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { baseName, collectResourceEntries, extOf, type ResourceEntry } from "@/lib/resource/files";
import type { ParsedAsset, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { preferredTextureForMeshes, textureKey } from "@/lib/rage/texture-target";
import { createSingleTextureYtd, rebuildYtd } from "@/lib/rage/resource-rebuild";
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
    const key = textureKey(targetTextureName);
    const matched = meshes.filter((mesh) => [mesh.textureName, ...(mesh.textureNames || [])].some((name) => textureKey(name) === key));
    return matched.length ? matched : meshes;
  }, [meshes, targetTextureName]);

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
      if (!resourceEntries.some((entry) => extOf(entry.path) === "ydd")) throw new Error("YDD não encontrado. Envie a peça .ydd ou um ZIP contendo ela.");
      const parsed = await parseUploads(files);
      const drawables = parsed.assets.flatMap((asset) => asset.drawables);
      if (!drawables.some((drawable) => drawable.meshes.length)) throw new Error("O YDD foi aberto, mas nenhuma malha editável foi encontrada.");
      setEntries(resourceEntries);
      setAssets(parsed.assets);
      setDrawableKey("");
      setSelectedTextureName("");
      const textureCount = parsed.assets.reduce((sum, asset) => sum + asset.textures.length, 0);
      setNotice(textureCount ? "YDD + YTD carregados. Importe o PNG, ajuste a camada e gere o YTD." : "YDD carregado sem YTD. Importe o PNG e o ATLAS criará um YTD de uma textura usando o nome esperado pela peça.");
    } catch (error) {
      setAssets([]);
      setEntries([]);
      setNotice(error instanceof Error ? error.message : "Falha ao abrir a roupa.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialCatalogItem || initialCatalogItem.kind !== "YDD") return;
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

  const exportYtd = async () => {
    if (!meshes.length || !workbenchRef.current) return;
    if (!workbenchRef.current.isDirty()) {
      setNotice("Importe um PNG antes de gerar o YTD.");
      return;
    }
    try {
      setNotice("Gerando YTD RSC7 compatível com a peça…");
      const yddFileName = activeDrawable?.assetFileName || entries.find((entry) => extOf(entry.path) === "ydd")?.path || "atlas_clothing.ydd";
      const existingYtd = matchingYtd(entries, selectedTexture, yddFileName);
      const width = selectedTexture?.width || 512;
      const height = selectedTexture?.height || 512;
      const document = workbenchRef.current.exportImageData(width, height);
      let bytes: Uint8Array;
      let outputName: string;
      if (existingYtd && selectedTexture) {
        bytes = rebuildYtd(existingYtd.bytes, [{ name: selectedTexture.name, rgba: document.data, width: document.width, height: document.height }]);
        outputName = baseName(existingYtd.path);
      } else {
        const response = await fetch("/tattoo-template.ytd", { cache: "force-cache" });
        if (!response.ok) throw new Error("Template YTD interno não foi encontrado.");
        const template = new Uint8Array(await response.arrayBuffer());
        bytes = createSingleTextureYtd(template, targetTextureName, document.data, document.width, document.height);
        outputName = generatedYtdName(yddFileName, targetTextureName);
        if (!/\.ytd$/i.test(outputName)) outputName = `${safeName(outputName)}.ytd`;
      }
      const blobBytes = new Uint8Array(bytes.byteLength); blobBytes.set(bytes);
      await downloadBlobWithCredits(new Blob([blobBytes.buffer], { type: "application/octet-stream" }), outputName, "clothing");
      setNotice(`YTD pronto: ${outputName} · textura ${targetTextureName}.`);
    } catch (error) {
      setNotice(error instanceof Error ? `Falha ao gerar YTD: ${error.message}` : "Falha ao gerar YTD.");
    }
  };

  const aside = <div className="v80-side-stack v87-clothing-side">
    <section><h3>1 · PEÇA</h3><button className="tool-primary" onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Abrir YDD {textures.length ? "+ YTD" : ""}</button>{drawableOptions.length > 1 && <label>Drawable<select value={activeDrawable?.key || ""} onChange={(event) => setDrawableKey(event.target.value)}>{drawableOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>}<div className="v86-part-chip"><b>{activeDrawable?.label || "Nenhuma peça"}</b><small>{meshes.length} malha(s) LOD0</small></div></section>
    <section><h3>2 · TEXTURA</h3><div className="v87-texture-target"><span>Texture name do YDD</span><b>{targetTextureName}</b><small>{selectedTexture ? `YTD existente · ${selectedTexture.width}×${selectedTexture.height}` : "YTD será criado automaticamente · 512×512 BC3"}</small></div>{textures.length > 1 && <label>Texture sheet<select value={selectedTexture?.name || selectedTextureName} onChange={(event) => setSelectedTextureName(event.target.value)}>{textures.map((texture) => <option key={`${texture.sourceFileName}-${texture.name}`} value={texture.name}>{texture.name} · {texture.width}×{texture.height}</option>)}</select></label>}<button disabled={!meshes.length} onClick={() => pngRef.current?.click()}><ImagePlus size={14}/> Adicionar PNG</button><small>Sem pincel. O PNG vira uma camada e pode ser movido, escalado, rotacionado e ter opacidade ajustada.</small></section>
    <section><h3>3 · GERAR</h3><button className="tool-primary" disabled={!meshes.length} onClick={() => void exportYtd()}><Download size={14}/> Gerar YTD</button><small>Se você enviou um YTD, o ATLAS substitui a diffuse correta. Se enviou só YDD, cria um novo YTD usando o nome de textura referenciado pelo modelo.</small></section>
    <section className="v87-status"><p>{notice}</p></section>
  </div>;

  return <ToolShell title="CLOTHING TEXTURES" badge="LIVE" onBack={onBack} aside={aside}>
    <input ref={inputRef} hidden type="file" multiple accept=".zip,.oiv,.rpf,.ydd,.ytd" onChange={(event) => { if (event.target.files) void load(Array.from(event.target.files)); event.currentTarget.value = ""; }}/>
    <input ref={pngRef} hidden type="file" accept="image/png" onChange={(event) => { importPng(event.target.files?.[0]); event.currentTarget.value = ""; }}/>
    {!meshes.length ? <button className="tool-drop-large" onClick={() => inputRef.current?.click()}>{loading ? <LoaderCircle className="spin" size={28}/> : <Shirt size={28}/>}<strong>{loading ? "Abrindo roupa…" : "YDD + PNG → YTD"}</strong><span>YDD obrigatório · YTD opcional · PNG vira a textura</span><b>{notice}</b></button> : <div className="v87-clothing-main"><div className="v87-clothing-preview"><header><span><Shirt size={14}/> PREVIEW 3D DO YDD</span><b>{activeDrawable?.label}</b></header><ModelPreview meshes={meshes} textures={textures} framing="default" liveTextureCanvas={liveCanvas} liveTextureName={targetTextureName} liveTextureRevision={liveRevision} selectionTint={false}/><span>{targetTextureName}</span></div><div className="v87-clothing-layer-editor"><TextureWorkbench key={`${activeDrawable?.key || "drawable"}:${targetTextureName}`} ref={workbenchRef} baseTexture={selectedTexture} meshes={editingMeshes} width={selectedTexture?.width || 512} height={selectedTexture?.height || 512} title="Camada PNG sobre o UV" liveCanvas={liveCanvas} transparentBase={!selectedTexture} layersOnly/></div></div>}
  </ToolShell>;
}
