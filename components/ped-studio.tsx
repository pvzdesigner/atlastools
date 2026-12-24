"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  Bug, Download, Eye, EyeOff, Focus, ImagePlus, LoaderCircle, RotateCcw, Save, UploadCloud, UserRound,
} from "lucide-react";
import { ToolShell } from "./tool-shell";
import { ModelPreview, type ModelPreviewCameraMemory, type ModelPreviewCommand } from "./model-preview";
import { TextureWorkbench, type TextureWorkbenchArchive, type TextureWorkbenchHandle } from "./texture-workbench";
import { parseRageFile, parseUploads } from "@/lib/rage/client";
import type { ParsedAsset, ParsedDrawable, ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { baseName, collectResourceEntries, extOf, type ResourceEntry } from "@/lib/resource/files";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import { meshPedTextureReferences } from "@/lib/ped-studio/texture-binding";
import { textureKey } from "@/lib/rage/texture-target";

const EMPTY_SIZES = ["512x512", "1024x1024", "2048x1024", "2048x2048", "4096x4096"] as const;
type EmptySize = (typeof EMPTY_SIZES)[number];

type YtdWorkerMessage =
  | { ok: true; bytes: ArrayBuffer }
  | { ok: false; error: string };

type PedTextureProjectManifest = {
  schemaVersion: 1;
  drawableKey: string;
  lodChoice: "auto" | number;
  selectedTextureName: string;
  customTextureName: string;
  emptySize: EmptySize;
  workbench: TextureWorkbenchArchive["document"];
};

function safeTextureName(value: string) {
  return value.trim().replace(/[^a-zA-Z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 120);
}

function textureMatches(name: string, texture?: ParsedTexture) {
  return Boolean(texture && textureKey(texture.name) === textureKey(name));
}

function matchingYtd(entries: ResourceEntry[], texture?: ParsedTexture, yddName?: string) {
  if (texture?.sourceFileName) {
    const exact = entries.find((entry) => extOf(entry.path) === "ytd" && baseName(entry.path).toLowerCase() === baseName(texture.sourceFileName!).toLowerCase());
    if (exact) return exact;
  }
  const ytds = entries.filter((entry) => extOf(entry.path) === "ytd");
  if (ytds.length === 1) return ytds[0];
  const stem = yddName ? baseName(yddName).replace(/\.ydd$/i, "").toLowerCase() : "";
  return ytds.find((entry) => baseName(entry.path).replace(/\.ytd$/i, "").toLowerCase() === stem);
}

function outputYtdName(yddName: string) {
  const stem = baseName(yddName).replace(/\.ydd$/i, "").replace(/[^a-zA-Z0-9_.-]+/g, "_") || "ped";
  return `${stem}.ytd`;
}

function downloadLocalBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function parseSize(value: EmptySize) {
  const [width, height] = value.split("x").map(Number);
  return { width, height };
}

function diffuseNamesForMeshes(meshes: ParsedMesh[]) {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const mesh of meshes) {
    for (const ref of meshPedTextureReferences(mesh)) {
      if (ref.slot !== "diffuse") continue;
      const key = textureKey(ref.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push(ref.name);
    }
  }
  return names;
}

function meshesForDiffuse(meshes: ParsedMesh[], textureName: string) {
  const key = textureKey(textureName);
  if (!key) return [];
  return meshes.filter((mesh) => meshPedTextureReferences(mesh).some((ref) => ref.slot === "diffuse" && textureKey(ref.name) === key));
}

async function buildYtdInWorker(payload: {
  mode: "rebuild" | "create";
  source: Uint8Array;
  textureName: string;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(new URL("../workers/ytd-build.worker.ts", import.meta.url), { type: "module", name: "atlas-ped-ytd-builder" });
    const source = payload.source.slice();
    const rgba = new Uint8ClampedArray(payload.rgba);
    const timer = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("A geração do YTD excedeu 90 segundos."));
    }, 90_000);
    worker.addEventListener("message", (event: MessageEvent<YtdWorkerMessage>) => {
      window.clearTimeout(timer);
      worker.terminate();
      if (!event.data.ok) return reject(new Error(event.data.error));
      resolve(new Uint8Array(event.data.bytes));
    }, { once: true });
    worker.addEventListener("error", () => {
      window.clearTimeout(timer);
      worker.terminate();
      reject(new Error("O worker de compressão do YTD falhou."));
    }, { once: true });
    worker.postMessage({ ...payload, source: source.buffer, rgba: rgba.buffer }, [source.buffer, rgba.buffer]);
  });
}

export function PedStudio({ onBack }: { onBack: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pngRef = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<TextureWorkbenchHandle>(null);
  const cameraMemory = useRef<ModelPreviewCameraMemory | null>(null);
  const [entries, setEntries] = useState<ResourceEntry[]>([]);
  const [assets, setAssets] = useState<ParsedAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("Abra um Ped/YDD ou ZIP. O RageCore usa o Ped somente como referência visual para criar a diffuse do YTD.");
  const [drawableKey, setDrawableKey] = useState("");
  const [lodChoice, setLodChoice] = useState<"auto" | number>("auto");
  const [selectedTextureName, setSelectedTextureName] = useState("");
  const [selectedMeshId, setSelectedMeshId] = useState("");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [isolate, setIsolate] = useState(false);
  const [developerMode, setDeveloperMode] = useState(false);
  const [emptySize, setEmptySize] = useState<EmptySize>("1024x1024");
  const [customTextureName, setCustomTextureName] = useState("");
  const [liveCanvas, setLiveCanvas] = useState<HTMLCanvasElement | null>(null);
  const [cameraCommand, setCameraCommand] = useState<ModelPreviewCommand>();
  const [buildStep, setBuildStep] = useState("");
  const [pendingProjectRestore, setPendingProjectRestore] = useState<{ manifest: PedTextureProjectManifest; archive: TextureWorkbenchArchive } | null>(null);

  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 1024;
    setLiveCanvas(canvas);
  }, []);

  const yddAssets = useMemo(() => assets.filter((asset) => asset.kind === "ydd"), [assets]);
  const textures = useMemo(() => assets.flatMap((asset) => asset.textures), [assets]);
  const drawableOptions = useMemo(() => yddAssets.flatMap((asset) => asset.drawables.map((drawable, index) => ({
    key: `${asset.fileName}:${index}`,
    fileName: asset.fileName,
    drawable,
    label: drawable.name || `${asset.fileName} · drawable ${index + 1}`,
  }))).filter((item) => item.drawable.meshes.some((mesh) => mesh.positions.length >= 9 && mesh.indices.length >= 3)), [yddAssets]);
  const activeDrawable = useMemo(() => drawableOptions.find((item) => item.key === drawableKey) || drawableOptions[0], [drawableOptions, drawableKey]);
  const lods = useMemo(() => activeDrawable ? [...new Set(activeDrawable.drawable.meshes.filter((mesh) => mesh.positions.length >= 9).map((mesh) => mesh.lod))].sort((a, b) => a - b) : [], [activeDrawable]);
  const activeLod = lodChoice === "auto" ? (lods[0] ?? 0) : lodChoice;
  const lodMeshes = useMemo(() => activeDrawable?.drawable.meshes.filter((mesh) => mesh.lod === activeLod && mesh.positions.length >= 9 && mesh.indices.length >= 3 && !mesh.previewOnly) || [], [activeDrawable, activeLod]);
  const diffuseNames = useMemo(() => diffuseNamesForMeshes(lodMeshes), [lodMeshes]);
  const connectedTextures = useMemo(() => diffuseNames.map((name) => textures.find((texture) => textureMatches(name, texture))).filter((texture): texture is ParsedTexture => Boolean(texture)), [diffuseNames, textures]);
  const selectedTexture = useMemo(() => {
    const requested = textures.find((texture) => textureMatches(selectedTextureName, texture));
    return requested && diffuseNames.some((name) => textureKey(name) === textureKey(requested.name)) ? requested : connectedTextures[0];
  }, [textures, selectedTextureName, connectedTextures, diffuseNames]);
  const expectedTextureName = selectedTexture?.name || diffuseNames.find((name) => textureKey(name) === textureKey(selectedTextureName)) || diffuseNames[0] || "";
  const targetTextureName = selectedTexture ? selectedTexture.name : safeTextureName(customTextureName || expectedTextureName);
  const editingMeshes = useMemo(() => meshesForDiffuse(lodMeshes, targetTextureName || expectedTextureName), [lodMeshes, targetTextureName, expectedTextureName]);
  const selectedMesh = useMemo(() => lodMeshes.find((mesh) => mesh.id === selectedMeshId) || editingMeshes[0] || lodMeshes[0], [lodMeshes, selectedMeshId, editingMeshes]);
  const { width: blankWidth, height: blankHeight } = parseSize(emptySize);
  const canvasWidth = selectedTexture?.width || blankWidth;
  const canvasHeight = selectedTexture?.height || blankHeight;
  const sourceYtd = useMemo(() => matchingYtd(entries, selectedTexture, activeDrawable?.fileName), [entries, selectedTexture, activeDrawable]);
  const liveMeshIds = useMemo(() => new Set(editingMeshes.map((mesh) => mesh.id)), [editingMeshes]);
  const previewHidden = useMemo(() => {
    const next = new Set(hiddenIds);
    if (isolate && selectedMesh) for (const mesh of lodMeshes) if (mesh.id !== selectedMesh.id) next.add(mesh.id);
    return next;
  }, [hiddenIds, isolate, selectedMesh, lodMeshes]);

  useEffect(() => {
    if (!drawableOptions.length) return;
    if (!drawableOptions.some((item) => item.key === drawableKey)) setDrawableKey(drawableOptions[0].key);
  }, [drawableOptions, drawableKey]);

  useEffect(() => {
    if (pendingProjectRestore?.manifest.drawableKey === drawableKey) return;
    setLodChoice("auto");
    setHiddenIds(new Set());
    setSelectedMeshId("");
  }, [drawableKey, pendingProjectRestore]);

  useEffect(() => {
    if (pendingProjectRestore) return;
    if (!diffuseNames.length) {
      setSelectedTextureName("");
      setCustomTextureName("");
      return;
    }
    const connected = diffuseNames.find((name) => textures.some((texture) => textureMatches(name, texture)));
    const next = connected || diffuseNames[0];
    setSelectedTextureName(next);
    setCustomTextureName(next);
  }, [activeDrawable?.key, activeLod, diffuseNames.join("|"), textures, pendingProjectRestore]);

  useEffect(() => {
    if (!pendingProjectRestore || !workbenchRef.current || !targetTextureName) return;
    const { manifest, archive } = pendingProjectRestore;
    const drawableReady = !manifest.drawableKey || activeDrawable?.key === manifest.drawableKey;
    const lodReady = manifest.lodChoice === "auto" || activeLod === manifest.lodChoice;
    if (!drawableReady || !lodReady) return;
    let cancelled = false;
    void workbenchRef.current.restoreProjectArchive(archive).then(() => {
      if (cancelled) return;
      setPendingProjectRestore(null);
      setNotice("Projeto PED TEXTURES restaurado. Layers e transforms foram reabertos sem salvar objetos Three.js.");
    }).catch((error) => {
      if (!cancelled) setNotice(error instanceof Error ? `Falha ao restaurar layers: ${error.message}` : "Falha ao restaurar layers.");
    });
    return () => { cancelled = true; };
  }, [pendingProjectRestore, targetTextureName, activeDrawable?.key, activeLod, canvasWidth, canvasHeight]);

  const load = async (files: File[]) => {
    if (!files.length) return;
    setLoading(true);
    setBuildStep("");
    setNotice("Lendo YDD, UV, materiais e YTD…");
    try {
      const resourceEntries = await collectResourceEntries(files);
      const ydd = resourceEntries.find((entry) => extOf(entry.path) === "ydd");
      if (!ydd) throw new Error("YDD não encontrado. Envie um .ydd ou ZIP de Ped contendo YDD.");
      const parsed = await parseUploads(files);
      const pedYdd = parsed.assets.find((asset) => asset.kind === "ydd");
      if (!pedYdd?.drawables.some((drawable) => drawable.meshes.length)) throw new Error("O YDD abriu, mas nenhuma geometria válida de Ped foi encontrada.");
      setEntries(resourceEntries);
      setAssets(parsed.assets);
      setDrawableKey("");
      setLodChoice("auto");
      setSelectedTextureName("");
      setSelectedMeshId("");
      setHiddenIds(new Set());
      setIsolate(false);
      const ytdCount = parsed.assets.filter((asset) => asset.kind === "ytd").length;
      setNotice(ytdCount
        ? "Ped + YTD conectados. Selecione a diffuse, adicione PNG e gere o YTD."
        : "YDD carregado sem YTD. O RageCore usará o nome diffuse referenciado pelo material e criará um novo YTD.");
    } catch (error) {
      setEntries([]);
      setAssets([]);
      setNotice(error instanceof Error ? error.message : "Falha ao abrir o Ped.");
    } finally {
      setLoading(false);
    }
  };

  const importPng = (file?: File) => {
    if (!file) return;
    if (!targetTextureName) {
      setNotice("Nenhuma diffuse foi provada no YDD. Selecione uma mesh/material com Diffuse antes de adicionar PNG.");
      return;
    }
    workbenchRef.current?.importImage(file);
    setNotice(`${file.name} adicionada como camada. Mova, escale ou rotacione sobre a UV. O Ped atualiza ao vivo.`);
  };

  const saveProject = async () => {
    if (!activeDrawable || !workbenchRef.current) {
      setNotice("Abra um Ped antes de salvar o projeto.");
      return;
    }
    try {
      setBuildStep("Saving project...");
      const archive = await workbenchRef.current.exportProjectArchive();
      const manifest: PedTextureProjectManifest = {
        schemaVersion: 1,
        drawableKey: activeDrawable.key,
        lodChoice,
        selectedTextureName: selectedTexture?.name || selectedTextureName,
        customTextureName,
        emptySize,
        workbench: archive.document,
      };
      const zip = new JSZip();
      zip.file(".atlas/ped-textures.json", JSON.stringify(manifest, null, 2));
      for (const file of archive.files) zip.file(`.atlas/${file.file}`, file.bytes);
      for (const entry of entries) zip.file(`source/${entry.path.replace(/^\/+/, "")}`, entry.bytes);
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      downloadLocalBlob(blob, `${baseName(activeDrawable.fileName).replace(/\.ydd$/i, "") || "ped"}.atlaspedtex`);
      setNotice("Projeto salvo com Ped de referência, textura selecionada, layers e transforms.");
      setBuildStep("");
    } catch (error) {
      setBuildStep("");
      setNotice(error instanceof Error ? `Falha ao salvar projeto: ${error.message}` : "Falha ao salvar projeto.");
    }
  };

  const openSavedProject = async (file: File) => {
    const zip = await JSZip.loadAsync(file);
    const manifestFile = zip.file(".atlas/ped-textures.json");
    if (!manifestFile) throw new Error("Projeto PED TEXTURES sem .atlas/ped-textures.json.");
    const manifest = JSON.parse(await manifestFile.async("text")) as PedTextureProjectManifest;
    if (manifest.schemaVersion !== 1) throw new Error(`Versão de projeto não suportada: ${String(manifest.schemaVersion)}.`);
    const sourceItems = Object.values(zip.files).filter((item) => !item.dir && item.name.startsWith("source/"));
    if (!sourceItems.length) throw new Error("Projeto não contém o Ped/YDD de referência.");
    const sourceFiles: File[] = [];
    for (const item of sourceItems) {
      const bytes = new Uint8Array(await item.async("arraybuffer"));
      const name = item.name.replace(/^source\//, "");
      sourceFiles.push(new File([bytes.slice().buffer], name));
    }
    const files: TextureWorkbenchArchive["files"] = [];
    for (const layer of manifest.workbench.layers) {
      const item = zip.file(`.atlas/${layer.file}`);
      if (!item) continue;
      files.push({ file: layer.file, bytes: new Uint8Array(await item.async("arraybuffer")) });
    }
    await load(sourceFiles);
    setPendingProjectRestore({ manifest, archive: { document: manifest.workbench, files } });
    setDrawableKey(manifest.drawableKey);
    setLodChoice(manifest.lodChoice);
    setSelectedTextureName(manifest.selectedTextureName);
    setCustomTextureName(manifest.customTextureName);
    setEmptySize(manifest.emptySize);
  };

  const generateYtd = async () => {
    if (!activeDrawable || !lodMeshes.length || !targetTextureName || !workbenchRef.current) {
      setNotice("Abra um Ped e selecione uma diffuse válida antes de gerar o YTD.");
      return;
    }
    if (!editingMeshes.length) {
      setNotice(`A textura ${targetTextureName} não está ligada como Diffuse a nenhuma mesh visível. O RageCore não vai gerar um YTD desconectado.`);
      return;
    }
    try {
      const cleanName = safeTextureName(targetTextureName);
      if (!cleanName) throw new Error("Nome de textura inválido.");
      setBuildStep("Composing texture...");
      const dirty = workbenchRef.current.isDirty();
      let bytes: Uint8Array;
      let outputName: string;

      if (sourceYtd && !selectedTexture) {
        throw new Error(`O YTD existente não contém a Diffuse ${cleanName}. Para preservar Normal/Specular e o dicionário original, o RageCore não substitui esse YTD por um arquivo de uma textura. Use um YTD compatível ou abra somente o YDD para criar um novo YTD.`);
      }

      if (sourceYtd && selectedTexture && !dirty) {
        // Zero-change round trip: preserve the exact original resource instead
        // of needlessly re-encoding BC blocks and mipmaps.
        bytes = sourceYtd.bytes.slice();
        outputName = baseName(sourceYtd.path);
      } else {
        const document = workbenchRef.current.exportImageData(canvasWidth, canvasHeight);
        setBuildStep("Generating mipmaps + compressing...");
        if (sourceYtd && selectedTexture) {
          bytes = await buildYtdInWorker({ mode: "rebuild", source: sourceYtd.bytes, textureName: selectedTexture.name, rgba: document.data, width: document.width, height: document.height });
          outputName = baseName(sourceYtd.path);
        } else {
          const response = await fetch("/tattoo-template.ytd", { cache: "force-cache" });
          if (!response.ok) throw new Error("Template YTD interno não foi encontrado.");
          const template = new Uint8Array(await response.arrayBuffer());
          bytes = await buildYtdInWorker({ mode: "create", source: template, textureName: cleanName, rgba: document.data, width: document.width, height: document.height });
          outputName = outputYtdName(activeDrawable.fileName);
        }
      }

      setBuildStep("Validating generated YTD...");
      const owned = bytes.slice();
      const validation = await parseRageFile(new File([owned.buffer], outputName));
      const generated = validation.textures.find((texture) => textureKey(texture.name) === textureKey(cleanName));
      if (!generated) throw new Error(`O YTD foi gerado, mas a textura ${cleanName} não pôde ser reimportada.`);
      if (generated.width !== canvasWidth || generated.height !== canvasHeight) {
        throw new Error(`Round-trip de resolução falhou: esperado ${canvasWidth}×${canvasHeight}, reimportado ${generated.width}×${generated.height}.`);
      }
      if (selectedTexture && generated.format !== selectedTexture.format) {
        throw new Error(`Round-trip de formato falhou: ${selectedTexture.formatName} virou ${generated.formatName}. O original foi preservado e o download foi bloqueado.`);
      }
      if (selectedTexture && generated.mipLevels !== selectedTexture.mipLevels) {
        throw new Error(`Round-trip de mipmaps falhou: esperado ${selectedTexture.mipLevels}, reimportado ${generated.mipLevels}.`);
      }
      if (generated.mipLevels < 1) throw new Error("YTD reimportado sem cadeia de mipmaps válida.");
      setBuildStep("Ready");
      await downloadBlobWithCredits(new Blob([bytes.slice().buffer], { type: "application/octet-stream" }), outputName, "pedstudio");
      setNotice(`YTD validado e pronto: ${outputName} · ${cleanName} · ${generated.width}×${generated.height} · ${generated.formatName} · ${generated.mipLevels} mip(s).`);
    } catch (error) {
      setBuildStep("");
      setNotice(error instanceof Error ? `Falha ao gerar YTD: ${error.message}` : "Falha ao gerar YTD.");
    }
  };

  const runCamera = (action: ModelPreviewCommand["action"]) => setCameraCommand((current) => ({ id: (current?.id || 0) + 1, action }));
  const toggleMesh = (id: string) => setHiddenIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const textureConnected = Boolean(targetTextureName && editingMeshes.length);
  const aside = <div className="v80-side-stack v87-clothing-side ped-textures-side">
    <section>
      <h3>1 · PED</h3>
      <button className="tool-primary" onClick={() => inputRef.current?.click()}><UploadCloud size={14}/> Abrir Ped / YDD</button>
      <div className="v86-part-chip"><b>{activeDrawable?.label || "Nenhum Ped"}</b><small>{lodMeshes.length} mesh(es) · LOD {activeLod}</small></div>
      {drawableOptions.length > 1 && <label>Parte/Drawable<select value={activeDrawable?.key || ""} onChange={(event) => setDrawableKey(event.target.value)}>{drawableOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>}
      {lods.length > 1 && <label>LOD Preview<select value={String(lodChoice)} onChange={(event) => setLodChoice(event.target.value === "auto" ? "auto" : Number(event.target.value))}><option value="auto">AUTO / maior qualidade</option>{lods.map((lod) => <option key={lod} value={lod}>LOD {lod}</option>)}</select></label>}
      <div className="ped-texture-preview-actions"><button disabled={!selectedMesh} className={isolate ? "active" : ""} onClick={() => setIsolate((value) => !value)}><Focus size={12}/> Isolate mesh</button><button onClick={() => runCamera("reset")}><RotateCcw size={12}/> Reset view</button></div><button disabled={!activeDrawable} onClick={() => void saveProject()}><Save size={12}/> Salvar projeto</button>
    </section>
    <section>
      <h3>2 · TEXTURA</h3>
      {diffuseNames.length > 0 ? <>
        <label>Diffuse<select value={selectedTexture?.name || selectedTextureName || expectedTextureName} onChange={(event) => { setSelectedTextureName(event.target.value); setCustomTextureName(event.target.value); }}>
          {diffuseNames.map((name) => {
            const texture = textures.find((item) => textureMatches(name, item));
            return <option key={textureKey(name)} value={texture?.name || name}>{texture?.name || name}{texture ? ` · ${texture.width}×${texture.height}` : " · novo YTD"}</option>;
          })}
        </select></label>
        {!selectedTexture && <label>Texture name<input value={customTextureName} onChange={(event) => setCustomTextureName(event.target.value)} placeholder={expectedTextureName}/></label>}
      </> : <div className="v87-texture-target"><span>Diffuse</span><b>Não encontrada</b><small>O YDD não expôs um sampler Diffuse comprovável.</small></div>}
      {selectedTexture ? <div className="v87-texture-target"><span>YTD conectado</span><b>{selectedTexture.name}</b><small>{selectedTexture.width}×{selectedTexture.height} · {selectedTexture.formatName} · {selectedTexture.mipLevels} mip(s)</small></div> : targetTextureName ? <><div className="v87-texture-target"><span>Novo YTD</span><b>{targetTextureName}</b><small>Canvas vazio · o YDD fornece o nome esperado.</small></div><label>Resolução<select value={emptySize} onChange={(event) => setEmptySize(event.target.value as EmptySize)}>{EMPTY_SIZES.map((value) => <option key={value}>{value}</option>)}</select></label></> : null}
      <button disabled={!textureConnected} onClick={() => pngRef.current?.click()}><ImagePlus size={14}/> Adicionar PNG</button>
      <div className="ped-texture-presets"><button disabled={!textureConnected} onClick={() => workbenchRef.current?.clear()}>Clear layers</button><button disabled={!textureConnected} onClick={() => workbenchRef.current?.clear()}>Restore original</button></div>
    </section>
    <section>
      <h3>3 · GERAR</h3>
      <button className="tool-primary" disabled={!textureConnected || Boolean(buildStep && buildStep !== "Ready")} onClick={() => void generateYtd()}><Download size={14}/> Gerar YTD</button>
      {buildStep && <small className="ped-build-step">{buildStep}</small>}
      <div className="ped-texture-status-grid"><span className={yddAssets.length ? "ok" : ""}>YDD {yddAssets.length ? "loaded" : "missing"}</span><span className={sourceYtd ? "ok" : "warn"}>YTD {sourceYtd ? "loaded" : "created on export"}</span><span className={textureConnected ? "ok" : "warn"}>Texture {textureConnected ? "connected" : "not connected"}</span><span className={lodMeshes.length ? "ok" : ""}>Preview {lodMeshes.length ? "active" : "inactive"}</span></div>
    </section>
    <section className="v87-status"><p>{notice}</p></section>
    <section className="ped-developer-toggle"><button onClick={() => setDeveloperMode((value) => !value)}><Bug size={12}/> Developer Mode</button>{developerMode && <div className="ped-texture-debug"><b>Binding debug</b><span>Drawable: {activeDrawable?.label || "-"}</span><span>LOD: {activeLod}</span><span>Selected mesh: {selectedMesh?.name || "-"}</span><span>Diffuse: {targetTextureName || "-"}</span><span>Bound meshes: {editingMeshes.length}</span><span>UV channel: {selectedMesh?.uvChannel ?? 0}</span><span>flipY: texture=false · UV canvas=V</span></div>}</section>
  </div>;

  return <ToolShell title="PED TEXTURES" badge="LIVE" onBack={onBack} aside={aside} status="PED TEXTURE CREATOR">
    <input ref={inputRef} hidden type="file" multiple accept=".zip,.ydd,.ytd,.atlaspedtex" onChange={(event) => { const files=event.target.files?Array.from(event.target.files):[]; if(files.length===1&&/\.atlaspedtex$/i.test(files[0].name)){void openSavedProject(files[0]).catch((error)=>setNotice(error instanceof Error?error.message:"Falha ao abrir projeto."));} else if(files.length) void load(files); event.currentTarget.value = ""; }}/>
    <input ref={pngRef} hidden type="file" accept="image/png" onChange={(event) => { importPng(event.target.files?.[0]); event.currentTarget.value = ""; }}/>
    {!lodMeshes.length ? <button className="tool-drop-large" onClick={() => inputRef.current?.click()}>{loading ? <LoaderCircle className="spin" size={28}/> : <UserRound size={28}/>}<strong>{loading ? "Abrindo Ped…" : "PED.YDD + PNG → YTD"}</strong><span>YDD obrigatório · YTD opcional · o Ped é a referência visual da textura</span><b>{notice}</b></button> : <div className="v87-clothing-main ped-textures-main">
      <div className="v87-clothing-preview ped-texture-preview">
        <header><span><UserRound size={14}/> PREVIEW 3D DO PED</span><b>{activeDrawable?.label}</b></header>
        <ModelPreview
          meshes={lodMeshes}
          textures={textures}
          hiddenIds={previewHidden}
          selectedIds={selectedMesh ? new Set([selectedMesh.id]) : undefined}
          onPick={(id) => setSelectedMeshId(id)}
          framing="ped"
          textureDomain="ped"
          liveTextureCanvas={textureConnected ? liveCanvas : null}
          liveTextureName={targetTextureName}
          liveTextureMeshIds={liveMeshIds}
          liveTextureFlipY={false}
          selectionTint={false}
          cameraCommand={cameraCommand}
          cameraMemory={cameraMemory}
          maxFps={60}
        />
        <div className="ped-mesh-strip">{lodMeshes.map((mesh) => <button key={mesh.id} className={selectedMesh?.id === mesh.id ? "active" : ""} onClick={() => setSelectedMeshId(mesh.id)}><span onClick={(event) => { event.stopPropagation(); toggleMesh(mesh.id); }}>{hiddenIds.has(mesh.id) ? <EyeOff size={11}/> : <Eye size={11}/>}</span>{mesh.name}</button>)}</div>
      </div>
      <div className="v87-clothing-layer-editor ped-texture-editor">
        {textureConnected ? <TextureWorkbench
          key={`${activeDrawable?.key || "ped"}:${activeLod}:${targetTextureName}:${canvasWidth}x${canvasHeight}`}
          ref={workbenchRef}
          baseTexture={selectedTexture}
          meshes={editingMeshes}
          width={canvasWidth}
          height={canvasHeight}
          title="CAMADA PNG SOBRE O UV"
          liveCanvas={liveCanvas}
          transparentBase={!selectedTexture}
          layersOnly
          uvFlipV={false}
        /> : <div className="ped-texture-disconnected"><ImagePlus size={24}/><strong>Diffuse não conectada</strong><span>O RageCore não escolhe a primeira textura do YTD por adivinhação. Selecione uma mesh/material com Diffuse real.</span></div>}
      </div>
    </div>}
  </ToolShell>;
}
