"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Download, FileBox, Image as ImageIcon, Link2, LoaderCircle, MonitorUp, Paintbrush, PlugZap, RefreshCw, Send, UploadCloud, WandSparkles } from "lucide-react";
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { ToolShell } from "./tool-shell";
import { ModelPreview } from "./model-preview";
import { parseRageFile } from "@/lib/rage/client";
import { buildObj } from "@/lib/rage/export";
import { decodeTexture } from "@/lib/rage/texture";
import { drawUvMap } from "@/lib/rage/uv";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";

const LIVE_TEXTURE_NAME = "atlas_live_texture";
const CHUNK_SIZE = 560_000;

type LinkState = {
  connected: boolean;
  deviceId: string | null;
  deviceName: string | null;
  pluginVersion: string | null;
  documentId: string | null;
  documentName: string | null;
  width: number | null;
  height: number | null;
  historyState: number | null;
  previewDataUrl: string | null;
  textureName: string | null;
  revision: number;
  lastSeenAt: string | null;
};

function extension(name: string) {
  return name.split(".").pop()?.toLowerCase() || "";
}

function fileStem(name: string) {
  return name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_.-]+/g, "_").slice(0, 120) || "atlas_texture";
}

function copyFloat32(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined) {
  if (!attribute) return new Float32Array();
  const itemSize = attribute.itemSize;
  const output = new Float32Array(attribute.count * itemSize);
  for (let i = 0; i < attribute.count; i += 1) {
    const values = [attribute.getX(i), attribute.getY(i), attribute.getZ(i), attribute.getW(i)];
    for (let c = 0; c < itemSize; c += 1) output[i * itemSize + c] = values[c] ?? 0;
  }
  return output;
}

async function objToMeshes(file: File): Promise<ParsedMesh[]> {
  const object = new OBJLoader().parse(await file.text());
  object.updateMatrixWorld(true);
  const meshes: ParsedMesh[] = [];
  let index = 0;
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const source = node.geometry as THREE.BufferGeometry;
    const geometry = source.clone();
    geometry.applyMatrix4(node.matrixWorld);
    const positions = copyFloat32(geometry.getAttribute("position"));
    const normalsAttr = geometry.getAttribute("normal");
    const normals = normalsAttr ? copyFloat32(normalsAttr) : undefined;
    const uvAttr = geometry.getAttribute("uv");
    const uvs = uvAttr ? copyFloat32(uvAttr) : new Float32Array((positions.length / 3) * 2);
    const sourceIndex = geometry.getIndex();
    const indices = sourceIndex
      ? Uint32Array.from(Array.from({ length: sourceIndex.count }, (_, i) => sourceIndex.getX(i)))
      : Uint32Array.from(Array.from({ length: positions.length / 3 }, (_, i) => i));
    const materialName = Array.isArray(node.material) ? node.material.map((item) => item.name).filter(Boolean).join("+") : node.material?.name;
    meshes.push({
      id: `obj-${index}`,
      name: node.name || `mesh_${index}`,
      drawableName: file.name,
      lod: 0,
      materialIndex: index,
      materialName: materialName || `material_${index}`,
      textureName: LIVE_TEXTURE_NAME,
      textureNames: [LIVE_TEXTURE_NAME],
      positions,
      normals,
      uvs,
      indices,
    });
    geometry.dispose();
    index += 1;
  });
  if (!meshes.length) throw new Error("Esse OBJ não contém nenhuma malha utilizável.");
  return meshes;
}

function blankCanvas(width = 2048, height = 2048) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) context.clearRect(0, 0, width, height);
  return canvas;
}

function parsedTextureCanvas(texture: ParsedTexture) {
  const canvas = document.createElement("canvas");
  canvas.width = texture.width;
  canvas.height = texture.height;
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  const rgba = decodeTexture(texture);
  const image = new ImageData(new Uint8ClampedArray(rgba), texture.width, texture.height);
  context.putImageData(image, 0, 0);
  return canvas;
}

async function imageFileCanvas(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  context?.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas;
}

function buildUvCanvas(meshes: ParsedMesh[], width: number, height: number, rageUv: boolean) {
  const guideSize = Math.max(512, Math.min(4096, Math.max(width, height)));
  const square = document.createElement("canvas");
  drawUvMap(square, meshes, {
    size: guideSize,
    lineColor: "#ffffff",
    background: "transparent",
    grid: false,
    wrap: true,
    maxTriangles: 220_000,
    flipV: !rageUv,
  });
  const output = document.createElement("canvas");
  output.width = width;
  output.height = height;
  const context = output.getContext("2d");
  context?.drawImage(square, 0, 0, width, height);
  return output;
}

function canvasDataUrl(canvas: HTMLCanvasElement) {
  return canvas.toDataURL("image/png");
}

function chunks(value: string) {
  const output: string[] = [];
  for (let offset = 0; offset < value.length; offset += CHUNK_SIZE) output.push(value.slice(offset, offset + CHUNK_SIZE));
  return output.length ? output : [""];
}

function safeJson<T>(response: Response): Promise<T> {
  return response.json().catch(() => ({} as T));
}

async function drawRemotePreview(canvas: HTMLCanvasElement, dataUrl: string) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const context = canvas.getContext("2d");
  if (context) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close();
}

export function PhotoshopEditorLive({ onBack }: { onBack: () => void }) {
  const modelInputRef = useRef<HTMLInputElement>(null);
  const textureInputRef = useRef<HTMLInputElement>(null);
  const lastRevisionRef = useRef(0);
  const [meshes, setMeshes] = useState<ParsedMesh[]>([]);
  const [sourceName, setSourceName] = useState("");
  const [sourceKind, setSourceKind] = useState<"obj" | "ydd" | null>(null);
  const [textureCanvas, setTextureCanvas] = useState<HTMLCanvasElement | null>(null);
  const [uvCanvas, setUvCanvas] = useState<HTMLCanvasElement | null>(null);
  const [textureName, setTextureName] = useState(LIVE_TEXTURE_NAME);
  const [convertedObj, setConvertedObj] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("Envie um OBJ ou YDD para começar.");
  const [pairCode, setPairCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const [link, setLink] = useState<LinkState | null>(null);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [liveRevision, setLiveRevision] = useState(0);
  const liveMeshIds = useMemo(() => new Set(meshes.map((mesh) => mesh.id)), [meshes]);

  const refreshLink = async () => {
    const response = await fetch(`/api/atlas-link/state?after=${encodeURIComponent(lastRevisionRef.current)}`, { cache: "no-store" });
    if (!response.ok) return;
    const next = await safeJson<LinkState>(response);
    setLink(next);
    if (!textureCanvas || !next.previewDataUrl || !next.revision || next.revision <= lastRevisionRef.current) return;
    if (documentId && next.documentId && next.documentId !== documentId) return;
    lastRevisionRef.current = next.revision;
    await drawRemotePreview(textureCanvas, next.previewDataUrl).catch(() => undefined);
    setLiveRevision((value) => value + 1);
  };

  useEffect(() => {
    void refreshLink();
    const timer = window.setInterval(() => { void refreshLink(); }, 700);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textureCanvas, documentId]);

  const makeGuide = (nextMeshes: ParsedMesh[], canvas: HTMLCanvasElement, kind: "obj" | "ydd") => {
    setUvCanvas(buildUvCanvas(nextMeshes, canvas.width, canvas.height, kind === "ydd"));
  };

  const loadModelFiles = async (files: File[]) => {
    if (!files.length) return;
    const obj = files.find((file) => extension(file.name) === "obj");
    const ydd = files.find((file) => extension(file.name) === "ydd");
    const ytd = files.find((file) => extension(file.name) === "ytd");
    const image = files.find((file) => ["png", "jpg", "jpeg", "webp"].includes(extension(file.name)));
    if (!obj && !ydd) {
      setNotice("Selecione um arquivo .OBJ ou .YDD. O YTD/PNG pode ir junto.");
      return;
    }
    setBusy(true);
    setNotice("Preparando modelo, textura e UV…");
    try {
      let nextMeshes: ParsedMesh[] = [];
      let kind: "obj" | "ydd";
      let name: string;
      let autoObj: string | null = null;
      if (ydd) {
        const asset = await parseRageFile(ydd);
        const allMeshes = asset.drawables.flatMap((drawable) => drawable.meshes);
        const high = allMeshes.filter((mesh) => mesh.lod === 0);
        nextMeshes = high.length ? high : allMeshes;
        if (!nextMeshes.length) throw new Error("O YDD foi lido, mas não encontrei geometria válida.");
        kind = "ydd";
        name = ydd.name;
        autoObj = buildObj(nextMeshes, fileStem(ydd.name));
      } else {
        nextMeshes = await objToMeshes(obj!);
        kind = "obj";
        name = obj!.name;
      }

      let nextTexture: HTMLCanvasElement | null = image ? await imageFileCanvas(image) : null;
      let nextTextureName = image ? fileStem(image.name) : LIVE_TEXTURE_NAME;
      if (!nextTexture && ytd) {
        const ytdAsset = await parseRageFile(ytd);
        const expected = new Set(nextMeshes.flatMap((mesh) => [mesh.textureName, ...(mesh.textureNames || [])]).filter(Boolean).map((item) => String(item).toLowerCase()));
        const parsed = ytdAsset.textures.find((item) => expected.has(item.name.toLowerCase())) || ytdAsset.textures[0];
        if (parsed) {
          nextTexture = parsedTextureCanvas(parsed);
          nextTextureName = parsed.name;
        }
      }
      if (!nextTexture) nextTexture = blankCanvas(2048, 2048);

      setMeshes(nextMeshes);
      setSourceName(name);
      setSourceKind(kind);
      setTextureCanvas(nextTexture);
      setTextureName(nextTextureName || LIVE_TEXTURE_NAME);
      setConvertedObj(autoObj);
      makeGuide(nextMeshes, nextTexture, kind);
      setDocumentId(null);
      lastRevisionRef.current = 0;
      setLiveRevision((value) => value + 1);
      setNotice(kind === "ydd" ? `YDD convertido para OBJ automaticamente · ${nextMeshes.length} malha(s).` : `OBJ carregado · ${nextMeshes.length} malha(s).`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível abrir o modelo.");
    } finally {
      setBusy(false);
    }
  };

  const loadTexture = async (file: File) => {
    if (!meshes.length || !sourceKind) return;
    setBusy(true);
    try {
      let canvas: HTMLCanvasElement;
      let nextName = fileStem(file.name);
      if (extension(file.name) === "ytd") {
        const asset = await parseRageFile(file);
        const expected = new Set(meshes.flatMap((mesh) => [mesh.textureName, ...(mesh.textureNames || [])]).filter(Boolean).map((item) => String(item).toLowerCase()));
        const parsed = asset.textures.find((item) => expected.has(item.name.toLowerCase())) || asset.textures[0];
        if (!parsed) throw new Error("Esse YTD não possui textura decodificável.");
        canvas = parsedTextureCanvas(parsed);
        nextName = parsed.name;
      } else {
        canvas = await imageFileCanvas(file);
      }
      setTextureCanvas(canvas);
      setTextureName(nextName || LIVE_TEXTURE_NAME);
      makeGuide(meshes, canvas, sourceKind);
      setLiveRevision((value) => value + 1);
      setNotice(`Textura ${canvas.width}×${canvas.height} pronta para o Photoshop.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível carregar a textura.");
    } finally {
      setBusy(false);
    }
  };

  const claimPair = async () => {
    if (!pairCode.trim()) return;
    setPairing(true);
    try {
      const response = await fetch("/api/atlas-link/pair/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: pairCode }),
      });
      const result = await safeJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(result.error || "Não foi possível conectar.");
      setPairCode("");
      setNotice("Photoshop conectado ao ATLAS.");
      await refreshLink();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao conectar Photoshop.");
    } finally {
      setPairing(false);
    }
  };

  const sendToPhotoshop = async () => {
    if (!meshes.length || !textureCanvas || !uvCanvas) return;
    if (!link?.connected) {
      setNotice("Abra o painel ATLAS Photoshop Live no Photoshop e conecte o código primeiro.");
      return;
    }
    setSending(true);
    setNotice("Enviando documento para o Photoshop…");
    try {
      const textureParts = chunks(canvasDataUrl(textureCanvas));
      const uvParts = chunks(canvasDataUrl(uvCanvas));
      const startResponse = await fetch("/api/atlas-link/document/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${fileStem(sourceName)}_ATLAS`, textureName, width: textureCanvas.width, height: textureCanvas.height,
          textureParts: textureParts.length, uvParts: uvParts.length,
        }),
      });
      const started = await safeJson<{ id?: string; error?: string }>(startResponse);
      if (!startResponse.ok || !started.id) throw new Error(started.error || "Falha ao iniciar envio.");
      const uploadPart = async (kind: "texture" | "uv", data: string, index: number) => {
        const response = await fetch("/api/atlas-link/document/chunk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ documentId: started.id, kind, index, data }),
        });
        if (!response.ok) {
          const result = await safeJson<{ error?: string }>(response);
          throw new Error(result.error || "Falha ao enviar arquivo ao Photoshop.");
        }
      };
      for (let i = 0; i < textureParts.length; i += 1) await uploadPart("texture", textureParts[i], i);
      for (let i = 0; i < uvParts.length; i += 1) await uploadPart("uv", uvParts[i], i);
      const commitResponse = await fetch("/api/atlas-link/document/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: started.id }),
      });
      const committed = await safeJson<{ error?: string }>(commitResponse);
      if (!commitResponse.ok) throw new Error(committed.error || "Falha ao abrir no Photoshop.");
      setDocumentId(started.id);
      lastRevisionRef.current = 0;
      setNotice("Enviado. O painel do Photoshop vai abrir o documento automaticamente.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Falha ao enviar para Photoshop.");
    } finally {
      setSending(false);
    }
  };

  const downloadObj = () => {
    if (!convertedObj) return;
    const url = URL.createObjectURL(new Blob([convertedObj], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${fileStem(sourceName)}.obj`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const aside = <div className="pslive-side">
    <section>
      <span className="pslive-eyebrow"><PlugZap size={13}/> PHOTOSHOP LIVE</span>
      <h3>{link?.connected ? "Photoshop conectado" : "Conecte o plugin"}</h3>
      <p>{link?.connected ? `${link.deviceName || "Photoshop"} · plugin ${link.pluginVersion || "CEP"}` : "Abra Janela → Extensões (Legacy) → ATLAS Photoshop Live. O plugin mostrará um código de 8 caracteres."}</p>
      <span className={`pslive-connection ${link?.connected ? "online" : "offline"}`}><i/>{link?.connected ? "ONLINE" : "OFFLINE"}</span>
    </section>
    {!link?.connected && <section>
      <label>CÓDIGO DO PHOTOSHOP</label>
      <div className="pslive-pair-row"><input value={pairCode} onChange={(event) => setPairCode(event.target.value.toUpperCase())} placeholder="ABCD-1234" maxLength={9}/><button onClick={claimPair} disabled={pairing}>{pairing ? <LoaderCircle className="spin" size={14}/> : <Link2 size={14}/>}</button></div>
    </section>}
    <section>
      <label>PLUGIN 2019–2026</label>
      <a className="atlas-link-download" href="/downloads/ATLAS-Photoshop-Live-CEP.zip" download><Download size={14}/> Baixar plugin Photoshop</a>
      <small>CEP foi escolhido para cobrir Photoshop 2019 em diante. Para versões novas, o mesmo painel continua sendo usado.</small>
    </section>
    <section>
      <label>SINCRONIZAÇÃO</label>
      <small>Enquanto o painel estiver aberto, ele detecta mudanças no histórico do documento, gera um preview leve sem a layer “UV MAP — GUIA” e envia ao site.</small>
    </section>
  </div>;

  return <ToolShell title="PHOTOSHOP EDITOR LIVE" badge="LIVE" onBack={onBack} aside={aside} status={link?.connected ? "PHOTOSHOP ONLINE" : "WAITING"}>
    <div className="pslive-workspace">
      <input ref={modelInputRef} type="file" multiple hidden accept=".obj,.ydd,.ytd,.png,.jpg,.jpeg,.webp" onChange={(event) => { void loadModelFiles(Array.from(event.target.files || [])); event.currentTarget.value = ""; }}/>
      <input ref={textureInputRef} type="file" hidden accept=".ytd,.png,.jpg,.jpeg,.webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadTexture(file); event.currentTarget.value = ""; }}/>

      <header className="pslive-topbar">
        <div><span><WandSparkles size={14}/> ATLAS × PHOTOSHOP</span><h1>Edite no Photoshop. Veja no 3D do site.</h1><p>OBJ entra direto. YDD é convertido para OBJ automaticamente no navegador e mantém a UV real da peça.</p></div>
        <div className="pslive-actions">
          <button onClick={() => modelInputRef.current?.click()} disabled={busy}><UploadCloud size={15}/> {meshes.length ? "Trocar modelo" : "Abrir OBJ / YDD"}</button>
          <button onClick={() => textureInputRef.current?.click()} disabled={!meshes.length || busy}><ImageIcon size={15}/> Textura / YTD</button>
          <button className="primary" onClick={sendToPhotoshop} disabled={!meshes.length || !textureCanvas || !link?.connected || sending}>{sending ? <LoaderCircle className="spin" size={15}/> : <Send size={15}/>} Enviar para Photoshop</button>
        </div>
        <p className="pslive-browser-note">O Photoshop precisa estar aberto com o painel ATLAS carregado. Assim que estiver conectado, o site abre o documento nele automaticamente.</p>
      </header>

      {!meshes.length ? <div className="pslive-empty" onClick={() => modelInputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDrop={(event) => { event.preventDefault(); void loadModelFiles(Array.from(event.dataTransfer.files || [])); }}>
        {busy ? <LoaderCircle className="spin" size={34}/> : <FileBox size={38}/>}
        <h2>Solte um OBJ ou YDD</h2>
        <p>Você também pode selecionar o YTD/PNG junto. O Atlas cria a UV e prepara o documento do Photoshop.</p>
        <button><UploadCloud size={15}/> Selecionar arquivos</button>
      </div> : <div className="pslive-editor-grid">
        <section className="pslive-preview-panel">
          <header><div><MonitorUp size={14}/><b>PREVIEW 3D</b></div><span className={link?.connected ? "live" : ""}>{link?.connected ? "● LIVE" : "LOCAL"}</span></header>
          <div className="pslive-model-stage">
            <ModelPreview meshes={meshes} textures={[]} framing={sourceKind === "ydd" ? "ped" : "default"} showGrid ambient={1.25} liveTextureCanvas={textureCanvas} liveTextureName={textureName || LIVE_TEXTURE_NAME} liveTextureMeshIds={liveMeshIds} liveTextureFlipY={sourceKind !== "ydd"} liveTextureRevision={liveRevision}/>
          </div>
          <footer><span>{sourceName}</span><span>{meshes.length} mesh(es)</span><span>{textureCanvas?.width}×{textureCanvas?.height}</span></footer>
        </section>

        <section className="pslive-uv-panel">
          <header><div><Paintbrush size={14}/><b>UV / TEXTURA</b></div>{sourceKind === "ydd" && <button onClick={downloadObj} disabled={!convertedObj}><Download size={13}/> OBJ convertido</button>}</header>
          <div className="pslive-uv-stage">{uvCanvas && <img src={uvCanvas.toDataURL("image/png")} alt="UV Map"/>}</div>
          <div className="pslive-file-info">
            <article><span>MODELO</span><b>{sourceKind?.toUpperCase()}</b><small>{sourceKind === "ydd" ? "Conversão OBJ automática concluída" : "OBJ original"}</small></article>
            <article><span>TEXTURA</span><b>{textureName}</b><small>{textureCanvas ? `${textureCanvas.width} × ${textureCanvas.height}` : "Sem textura"}</small></article>
            <article><span>PHOTOSHOP</span><b>{documentId ? "Documento enviado" : "Aguardando envio"}</b><small>{link?.connected ? "Plugin conectado ao site" : "Conecte o plugin para habilitar"}</small></article>
          </div>
        </section>
      </div>}

      <div className={`pslive-notice ${link?.connected ? "ok" : ""}`}><span>{link?.connected ? <CheckCircle2 size={15}/> : <RefreshCw size={15}/>}</span><p>{notice}</p></div>
    </div>
  </ToolShell>;
}
