"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Download, FileBox, Image as ImageIcon, Layers3, LoaderCircle, MonitorUp, Paintbrush, Sparkles, UploadCloud, WandSparkles } from "lucide-react";
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { ToolShell } from "./tool-shell";
import { ModelPreview } from "./model-preview";
import { TextureWorkbench, type TextureWorkbenchHandle } from "./texture-workbench";
import { parseRageFile } from "@/lib/rage/client";
import { buildObj } from "@/lib/rage/export";
import { decodeTexture } from "@/lib/rage/texture";
import { drawUvMap } from "@/lib/rage/uv";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";

const LIVE_TEXTURE_NAME = "atlas_live_texture";

type UvMode = "real" | "organized";
type OrganizedScope = "smart" | "piece" | "full";

type UvGroup = {
  id: string;
  label: string;
  meshes: ParsedMesh[];
  triangles: number;
  score: number;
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

function cloneCanvas(source: HTMLCanvasElement) {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext("2d")?.drawImage(source, 0, 0);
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

function meshTriangles(mesh: ParsedMesh) {
  return Math.max(0, Math.floor(mesh.indices.length / 3));
}

function buildUvGroups(meshes: ParsedMesh[]) {
  const byMaterial = new Map<string, ParsedMesh[]>();
  for (const mesh of meshes) {
    const key = `${mesh.drawableName || "drawable"}::${mesh.materialIndex}::${mesh.materialName || mesh.name || "material"}`;
    const list = byMaterial.get(key) || [];
    list.push(mesh);
    byMaterial.set(key, list);
  }
  const groups: UvGroup[] = [];
  for (const list of byMaterial.values()) {
    const representative = [...list].sort((a, b) => meshTriangles(b) - meshTriangles(a))[0];
    const triangles = list.reduce((sum, mesh) => sum + meshTriangles(mesh), 0);
    const text = `${representative.name} ${representative.materialName} ${representative.drawableName}`.toLowerCase();
    let score = Math.log2(1 + triangles) * 30;
    if (/body|torso|shirt|hood|door|bumper|vehicle|car|jib|uppr|lowr|diff|paint|main|base/.test(text)) score += 80;
    if (/badge|logo|plate|glass|window|emissive|light|trim|belt|button|lace|sole/.test(text)) score -= 40;
    groups.push({
      id: `material:${representative.materialIndex}:${representative.materialName}`,
      label: `${(representative.name || representative.materialName || "Mesh").replace(/[_-]+/g, " ")} · ${representative.materialName || "material"}`,
      meshes: list,
      triangles,
      score,
    });
  }
  for (const mesh of meshes) {
    const triangles = meshTriangles(mesh);
    groups.push({
      id: `mesh:${mesh.id}`,
      label: (mesh.name || mesh.materialName || "Mesh").replace(/[_-]+/g, " "),
      meshes: [mesh],
      triangles,
      score: Math.log2(1 + triangles) * 26 + 6,
    });
  }
  return groups.filter((group) => group.triangles > 0).sort((a, b) => b.score - a.score || b.triangles - a.triangles);
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function TextureEditorLive({ onBack }: { onBack: () => void }) {
  const modelInputRef = useRef<HTMLInputElement>(null);
  const textureInputRef = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<TextureWorkbenchHandle>(null);

  const [meshes, setMeshes] = useState<ParsedMesh[]>([]);
  const [sourceName, setSourceName] = useState("");
  const [sourceKind, setSourceKind] = useState<"obj" | "ydd" | null>(null);
  const [textureCanvas, setTextureCanvas] = useState<HTMLCanvasElement | null>(null);
  const [liveCanvas, setLiveCanvas] = useState<HTMLCanvasElement | null>(null);
  const [textureName, setTextureName] = useState(LIVE_TEXTURE_NAME);
  const [convertedObj, setConvertedObj] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("Abra um OBJ ou YDD para começar no editor do próprio site.");
  const [editorKey, setEditorKey] = useState(0);
  const [seedToken, setSeedToken] = useState(0);
  const [uvMode, setUvMode] = useState<UvMode>("organized");
  const [organizedScope, setOrganizedScope] = useState<OrganizedScope>("smart");
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [paintOn3d, setPaintOn3d] = useState(false);
  const [liveRevision, setLiveRevision] = useState(0);

  const liveMeshIds = useMemo(() => new Set(meshes.map((mesh) => mesh.id)), [meshes]);
  const uvGroups = useMemo(() => buildUvGroups(meshes), [meshes]);
  const smartGroup = uvGroups[0] || null;
  const selectedGroup = useMemo(() => uvGroups.find((group) => group.id === selectedGroupId) || smartGroup, [uvGroups, selectedGroupId, smartGroup]);

  useEffect(() => {
    if (!selectedGroupId && smartGroup) setSelectedGroupId(smartGroup.id);
  }, [selectedGroupId, smartGroup]);

  const activeGuideMeshes = useMemo(() => {
    if (!meshes.length) return [] as ParsedMesh[];
    if (uvMode === "real") return meshes;
    if (organizedScope === "full") return meshes;
    return selectedGroup?.meshes?.length ? selectedGroup.meshes : [meshes[0]];
  }, [meshes, uvMode, organizedScope, selectedGroup]);

  const uvCanvas = useMemo(() => {
    if (!activeGuideMeshes.length) return null;
    const width = textureCanvas?.width || 2048;
    const height = textureCanvas?.height || 2048;
    return buildUvCanvas(activeGuideMeshes, width, height, sourceKind === "ydd");
  }, [activeGuideMeshes, textureCanvas, sourceKind]);

  useEffect(() => {
    if (!textureCanvas) {
      setLiveCanvas(null);
      return;
    }
    setLiveCanvas(cloneCanvas(textureCanvas));
    setLiveRevision((value) => value + 1);
  }, [textureCanvas]);

  useEffect(() => {
    if (!textureCanvas || !workbenchRef.current || !seedToken) return;
    let cancelled = false;
    (async () => {
      const blob = await new Promise<Blob | null>((resolve) => textureCanvas.toBlob(resolve, "image/png"));
      if (!blob || cancelled) return;
      const file = new File([blob], `${fileStem(textureName || sourceName || "atlas")}.png`, { type: "image/png" });
      workbenchRef.current?.replaceBaseImage(file);
      setNotice((current) => current.includes("Textura") || current.includes("Editor") ? current : "Editor pronto. Agora você pode pintar, mover PNGs, usar layers e ver no preview 3D.");
      setSeedToken(0);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [seedToken, textureCanvas, textureName, sourceName, editorKey]);

  const resetEditor = () => {
    setEditorKey((value) => value + 1);
    setSeedToken(Date.now());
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
    setNotice("Preparando modelo, textura e editor local…");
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
        const asset = await parseRageFile(ytd);
        const expected = new Set(nextMeshes.flatMap((mesh) => [mesh.textureName, ...(mesh.textureNames || [])]).filter(Boolean).map((item) => String(item).toLowerCase()));
        const parsed = asset.textures.find((item) => expected.has(item.name.toLowerCase())) || asset.textures[0];
        if (!parsed) throw new Error("Esse YTD não possui textura utilizável.");
        nextTexture = parsedTextureCanvas(parsed);
        nextTextureName = parsed.name;
      }
      if (!nextTexture) nextTexture = blankCanvas(2048, 2048);

      setMeshes(nextMeshes);
      setSourceName(name);
      setSourceKind(kind);
      setTextureCanvas(nextTexture);
      setTextureName(nextTextureName || LIVE_TEXTURE_NAME);
      setConvertedObj(autoObj);
      setUvMode(kind === "ydd" ? "organized" : "real");
      setOrganizedScope("smart");
      setSelectedGroupId("");
      resetEditor();
      setNotice(kind === "ydd"
        ? `YDD convertido no navegador. Agora você edita direto no site, por camadas, com UV organizada.`
        : `OBJ carregado. Editor local ativo com pintura, PNG, layers e preview 3D em tempo real.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível abrir o modelo.");
    } finally {
      setBusy(false);
    }
  };

  const loadTexture = async (file: File) => {
    if (!meshes.length) return;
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
      resetEditor();
      setNotice(`Textura ${canvas.width}×${canvas.height} pronta no editor do site.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível carregar a textura.");
    } finally {
      setBusy(false);
    }
  };

  const downloadObj = () => {
    if (!convertedObj) return;
    downloadBlob(new Blob([convertedObj], { type: "text/plain;charset=utf-8" }), `${fileStem(sourceName)}.obj`);
  };

  const exportTexture = async () => {
    if (!workbenchRef.current) return;
    const blob = await workbenchRef.current.exportPng();
    downloadBlob(blob, `${fileStem(sourceName || textureName || "atlas")}_${uvMode === "organized" ? "uv_organized" : "uv_real"}.png`);
  };

  const editorAside = <div className="texturelive-side">
    <section>
      <span className="texturelive-eyebrow"><Sparkles size={13}/> EDITOR LIVE NO SITE</span>
      <h3>Editor nativo do ATLAS</h3>
      <p>Edite no próprio navegador com layers, PNG, pintura, borracha, fill, conta-gotas, mover, rotação, escala e preview 3D ao vivo.</p>
      <span className="texturelive-connection online"><i/> BROWSER EDITOR</span>
    </section>
    <section>
      <label>MODO DE EDIÇÃO</label>
      <div className="v80-toggle atlas-inline-toggle">
        <button className={uvMode === "organized" ? "active" : ""} onClick={() => { setUvMode("organized"); resetEditor(); }}>UV Organizada</button>
        <button className={uvMode === "real" ? "active" : ""} onClick={() => { setUvMode("real"); resetEditor(); }}>UV Real</button>
      </div>
      <small>{uvMode === "organized" ? "Foca as ilhas UV mais importantes para não virar bagunça. Ideal para roupas e pintura localizada." : "Edita na textura real inteira do material/YTD. Ideal para skin completa e pintura direta no 3D."}</small>
    </section>
    {uvMode === "organized" && <section>
      <label>ORGANIZAÇÃO AUTOMÁTICA</label>
      <div className="v80-toggle atlas-inline-toggle atlas-inline-toggle-3">
        <button className={organizedScope === "smart" ? "active" : ""} onClick={() => { setOrganizedScope("smart"); resetEditor(); }}>Auto</button>
        <button className={organizedScope === "piece" ? "active" : ""} onClick={() => { setOrganizedScope("piece"); resetEditor(); }}>Peça</button>
        <button className={organizedScope === "full" ? "active" : ""} onClick={() => { setOrganizedScope("full"); resetEditor(); }}>Completo</button>
      </div>
      {organizedScope === "piece" && <select value={selectedGroupId} onChange={(event) => { setSelectedGroupId(event.target.value); resetEditor(); }}>
        {uvGroups.map((group) => <option key={group.id} value={group.id}>{group.label} · {group.triangles.toLocaleString("pt-BR")} tris</option>)}
      </select>}
      <small>{organizedScope === "smart" ? "O Atlas escolhe automaticamente a região principal com melhor custo/benefício visual." : organizedScope === "piece" ? "Escolha a peça/material que você quer editar isoladamente." : "Mostra todas as ilhas UV no mesmo canvas para diagnóstico completo."}</small>
    </section>}
    <section>
      <label>FERRAMENTAS RÁPIDAS</label>
      <button onClick={() => modelInputRef.current?.click()} disabled={busy}><UploadCloud size={14}/> {meshes.length ? "Trocar OBJ / YDD" : "Abrir OBJ / YDD"}</button>
      <button onClick={() => textureInputRef.current?.click()} disabled={!meshes.length || busy}><ImageIcon size={14}/> Textura / YTD / PNG</button>
      <button onClick={() => setPaintOn3d((value) => !value)} disabled={uvMode !== "real"}><Paintbrush size={14}/> {paintOn3d ? "Pintura 3D ligada" : "Pintar direto no 3D"}</button>
      <button onClick={() => void exportTexture()} disabled={!meshes.length}><Download size={14}/> Exportar PNG</button>
      {convertedObj && <button onClick={downloadObj}><Download size={14}/> Baixar OBJ convertido</button>}
      <small>No editor de veículo, o ATLAS já usa esse mesmo fluxo de camadas/UV organizada. Aqui ele foi trazido para OBJ/YDD genérico.</small>
    </section>
    <section>
      <label>STATUS</label>
      <small>{notice}</small>
    </section>
  </div>;

  return <ToolShell title="TEXTURE EDITOR LIVE" badge="BROWSER" onBack={onBack} aside={editorAside} status={meshes.length ? "READY" : "LOAD MODEL"}>
    <div className="texturelive-workspace atlas-live-workspace">
      <input ref={modelInputRef} type="file" multiple hidden accept=".obj,.ydd,.ytd,.png,.jpg,.jpeg,.webp" onChange={(event) => { void loadModelFiles(Array.from(event.target.files || [])); event.currentTarget.value = ""; }}/>
      <input ref={textureInputRef} type="file" hidden accept=".ytd,.png,.jpg,.jpeg,.webp" onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadTexture(file); event.currentTarget.value = ""; }}/>

      <header className="texturelive-topbar">
        <div><span><WandSparkles size={14}/> ATLAS TEXTURE EDITOR</span><h1>Edite no próprio site. Veja ao vivo no 3D.</h1><p>Abra OBJ ou YDD, deixe o Atlas converter quando precisar, edite por layers no navegador e acompanhe o preview do modelo em tempo real. Tudo roda direto no navegador.</p></div>
        <div className="texturelive-actions">
          <button onClick={() => modelInputRef.current?.click()} disabled={busy}><UploadCloud size={15}/> {meshes.length ? "Trocar modelo" : "Abrir OBJ / YDD"}</button>
          <button onClick={() => textureInputRef.current?.click()} disabled={!meshes.length || busy}><ImageIcon size={15}/> Textura / YTD</button>
          <button className="primary" onClick={() => void exportTexture()} disabled={!meshes.length}><Download size={15}/> Exportar textura</button>
        </div>
      </header>

      {!meshes.length ? <div className="texturelive-empty" onClick={() => modelInputRef.current?.click()} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDrop={(event) => { event.preventDefault(); void loadModelFiles(Array.from(event.dataTransfer.files || [])); }}>
        {busy ? <LoaderCircle className="spin" size={34}/> : <FileBox size={38}/>}
        <h2>Solte um OBJ ou YDD</h2>
        <p>Você também pode selecionar o YTD/PNG junto. O Atlas abre o modelo, prepara a UV e ativa o editor de texturas no navegador.</p>
        <button><UploadCloud size={15}/> Selecionar arquivos</button>
      </div> : <div className="atlas-live-editor-grid">
        <section className="texturelive-preview-panel atlas-live-preview-panel">
          <header><div><MonitorUp size={14}/><b>PREVIEW 3D</b></div><span className="live">● LIVE</span></header>
          <div className="texturelive-model-stage atlas-live-model-stage">
            <ModelPreview
              meshes={meshes}
              textures={[]}
              framing={sourceKind === "ydd" ? "ped" : "default"}
              showGrid
              ambient={1.25}
              liveTextureCanvas={liveCanvas}
              liveTextureName={textureName || LIVE_TEXTURE_NAME}
              liveTextureMeshIds={liveMeshIds}
              liveTextureFlipY={sourceKind !== "ydd"}
              liveTextureRevision={liveRevision}
              textureDomain={sourceKind === "ydd" ? "ped" : undefined}
              paintOn3d={uvMode === "real" && paintOn3d}
              onSurfaceUv={uvMode === "real" && paintOn3d ? ((u, v, phase) => workbenchRef.current?.applyUv(u, v, phase)) : undefined}
            />
          </div>
          <footer><span>{sourceName}</span><span>{meshes.length} mesh(es)</span><span>{textureCanvas?.width}×{textureCanvas?.height}</span></footer>
        </section>

        <section className="atlas-live-editor-panel">
          <header className="atlas-live-editor-head"><div><Layers3 size={14}/><b>{uvMode === "organized" ? "EDITOR · UV ORGANIZADA" : "EDITOR · UV REAL"}</b></div><span>{uvMode === "organized" ? (organizedScope === "piece" ? "PEÇA" : organizedScope === "full" ? "COMPLETO" : "AUTO") : "TEXTURA COMPLETA"}</span></header>
          <div className="atlas-live-editor-body">
            <TextureWorkbench
              key={`${editorKey}:${uvMode}:${organizedScope}:${selectedGroupId}:${textureCanvas?.width || 0}x${textureCanvas?.height || 0}`}
              ref={workbenchRef}
              baseTexture={undefined}
              meshes={uvMode === "real" ? meshes : []}
              title={uvMode === "organized" ? (organizedScope === "piece" ? `UV organizada · ${selectedGroup?.label || "peça"}` : organizedScope === "full" ? "UV organizada · completo" : `UV organizada · ${smartGroup?.label || "auto"}`) : (sourceKind === "ydd" ? "Textura real da peça" : "Textura real")}
              liveCanvas={liveCanvas}
              guideCanvas={uvMode === "organized" ? uvCanvas : null}
              transparentBase
              onComposite={() => setLiveRevision((value) => value + 1)}
              compositeThrottleMs={uvMode === "organized" ? 80 : 70}
              uvFlipV={sourceKind !== "ydd"}
            />
          </div>
        </section>
      </div>}

      <div className="texturelive-notice ok"><span>{busy ? <LoaderCircle className="spin" size={15}/> : <CheckCircle2 size={15}/>}</span><p>{notice}</p></div>
    </div>
  </ToolShell>;
}
