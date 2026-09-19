"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, Copy, Eraser, Eye, EyeOff, FlipHorizontal2, FlipVertical2,
  ImagePlus, Layers3, MousePointer2, PaintBucket, Paintbrush, Pipette, Plus,
  Redo2, RotateCcw, Scissors, Sparkles, Trash2, Undo2,
} from "lucide-react";
import { drawUvMap, drawUvMask, wrapUvCoordinate, uvVToCanvasWithFlip } from "@/lib/rage/uv";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";

type BlendMode = "source-over" | "multiply" | "screen" | "overlay" | "lighter" | "soft-light";
export type EditorTool = "paint" | "erase" | "fill" | "eyedropper" | "rect-cut" | "move";

type Layer = {
  id: string;
  name: string;
  canvas: HTMLCanvasElement;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  lockAspect: boolean;
};

export type TextureWorkbenchSerializedLayer = {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  lockAspect: boolean;
  file: string;
};

export type TextureWorkbenchArchive = {
  document: {
    schemaVersion: 1;
    width: number;
    height: number;
    activeId: string | null;
    layers: TextureWorkbenchSerializedLayer[];
  };
  files: Array<{ file: string; bytes: Uint8Array }>;
};

export type TextureWorkbenchHandle = {
  exportPng: () => Promise<Blob>;
  exportNormalPng: () => Promise<Blob>;
  exportNormalImageData: (width?: number, height?: number) => ImageData;
  exportImageData: (width?: number, height?: number) => ImageData;
  importImage: (file: File) => void;
  replaceBaseImage: (file: File, preserveUnderlay?: boolean) => void;
  addSolidColor: (color: string, opacity?: number, blend?: BlendMode, maskMeshes?: ParsedMesh[]) => void;
  clear: () => void;
  applyUv: (u: number, v: number, phase?: "start" | "move" | "end") => void;
  getTool: () => EditorTool;
  isDirty: () => boolean;
  exportProjectArchive: () => Promise<TextureWorkbenchArchive>;
  restoreProjectArchive: (archive: TextureWorkbenchArchive) => Promise<void>;
};

type TextureWorkerResponse = { ok: true; rgba: ArrayBuffer } | { ok: false; error: string };

async function decodeTexture(texture: ParsedTexture) {
  const data = texture.data.slice();
  const workerTexture: ParsedTexture = { ...texture, data };
  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    const worker = new Worker(new URL("../workers/texture-decode.worker.ts", import.meta.url), { type: "module", name: "atlas-texture-workbench" });
    const timer = window.setTimeout(() => { worker.terminate(); reject(new Error("Timeout ao decodificar textura.")); }, 30_000);
    worker.addEventListener("message", (event: MessageEvent<TextureWorkerResponse>) => {
      window.clearTimeout(timer); worker.terminate();
      const message = event.data;
      if (message.ok) {
        resolve(new Uint8ClampedArray(message.rgba));
      } else {
        reject(new Error(message.error));
      }
    }, { once: true });
    worker.addEventListener("error", () => { window.clearTimeout(timer); worker.terminate(); reject(new Error("Falha ao decodificar textura.")); }, { once: true });
    worker.postMessage({ texture: workerTexture }, [data.buffer as ArrayBuffer]);
  });
}

function makeCanvas(width: number, height = width) {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  return canvas;
}

function canvasBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Falha ao gerar PNG.")), "image/png"));
}

async function imageCanvasFromBytes(bytes: Uint8Array, width: number, height: number) {
  const blob = new Blob([bytes.slice().buffer], { type: "image/png" });
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return canvas;
  }
  await new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => { ctx.drawImage(image, 0, 0, width, height); URL.revokeObjectURL(url); resolve(); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Falha ao restaurar layer PNG.")); };
    image.src = url;
  });
  return canvas;
}

function clamp(value: number, min: number, max: number) { return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min)); }
const DEG = Math.PI / 180;

function cloneLayer(layer: Layer): Layer {
  const canvas = makeCanvas(layer.canvas.width, layer.canvas.height);
  canvas.getContext("2d")?.drawImage(layer.canvas, 0, 0);
  return { ...layer, canvas };
}
function cloneLayers(layers: Layer[]) { return layers.map(cloneLayer); }

function normalFromCanvas(source: HTMLCanvasElement, depth = 2.2) {
  const output = makeCanvas(source.width, source.height);
  const sourceCtx = source.getContext("2d", { willReadFrequently: true });
  const ctx = output.getContext("2d");
  if (!sourceCtx || !ctx) return output;
  const image = sourceCtx.getImageData(0, 0, source.width, source.height);
  const result = ctx.createImageData(source.width, source.height);
  const alphaAt = (x: number, y: number) => image.data[(clamp(y, 0, source.height - 1) * source.width + clamp(x, 0, source.width - 1)) * 4 + 3] / 255;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const dx = alphaAt(x + 1, y) - alphaAt(x - 1, y);
      const dy = alphaAt(x, y + 1) - alphaAt(x, y - 1);
      let nx = -dx * depth, ny = -dy * depth, nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
      const i = (y * source.width + x) * 4;
      result.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      result.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      result.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      result.data[i + 3] = Math.round(alphaAt(x, y) * 255);
    }
  }
  ctx.putImageData(result, 0, 0);
  return output;
}

function drawTransformedLayer(ctx: CanvasRenderingContext2D, layer: Layer, width: number, height: number) {
  if (!layer.visible) return;
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.globalCompositeOperation = layer.blend;
  ctx.translate(width / 2 + layer.x * width, height / 2 + layer.y * height);
  ctx.rotate(DEG * layer.rotation);
  ctx.scale(layer.scaleX, layer.scaleY);
  ctx.drawImage(layer.canvas, -width / 2, -height / 2, width, height);
  ctx.restore();
}

function pointToLayerLocal(layer: Layer, x: number, y: number, width: number, height: number) {
  let dx = x - width / 2 - layer.x * width;
  let dy = y - height / 2 - layer.y * height;
  const a = -layer.rotation * DEG;
  const rx = Math.cos(a) * dx - Math.sin(a) * dy;
  const ry = Math.sin(a) * dx + Math.cos(a) * dy;
  dx = rx / Math.max(0.01, layer.scaleX);
  dy = ry / Math.max(0.01, layer.scaleY);
  return { x: dx + width / 2, y: dy + height / 2 };
}

function hexToRgba(hex: string, opacity = 1) {
  const clean = hex.replace("#", "");
  const value = Number.parseInt(clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255, Math.round(clamp(opacity, 0, 1) * 255)] as const;
}
function rgbToHex(r: number, g: number, b: number) { return `#${[r,g,b].map((v) => clamp(Math.round(v),0,255).toString(16).padStart(2,"0")).join("")}`; }

function floodFill(canvas: HTMLCanvasElement, x: number, y: number, color: readonly [number, number, number, number], tolerance = 24) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true }); if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  const sx = clamp(Math.floor(x), 0, w - 1), sy = clamp(Math.floor(y), 0, h - 1);
  const image = ctx.getImageData(0, 0, w, h), data = image.data, start = (sy * w + sx) * 4;
  const target = [data[start], data[start+1], data[start+2], data[start+3]];
  if (Math.abs(target[0]-color[0])+Math.abs(target[1]-color[1])+Math.abs(target[2]-color[2])+Math.abs(target[3]-color[3]) < 4) return;
  const match = (px: number) => Math.abs(data[px]-target[0]) <= tolerance && Math.abs(data[px+1]-target[1]) <= tolerance && Math.abs(data[px+2]-target[2]) <= tolerance && Math.abs(data[px+3]-target[3]) <= tolerance;
  const seen = new Uint8Array(w * h); const stack = [sy * w + sx];
  while (stack.length) {
    const p = stack.pop()!; if (seen[p]) continue; seen[p] = 1;
    const px = p * 4; if (!match(px)) continue;
    data[px]=color[0];data[px+1]=color[1];data[px+2]=color[2];data[px+3]=color[3];
    const cx=p%w, cy=(p/w)|0; if(cx>0)stack.push(p-1);if(cx<w-1)stack.push(p+1);if(cy>0)stack.push(p-w);if(cy<h-1)stack.push(p+w);
  }
  ctx.putImageData(image,0,0);
}

export const TextureWorkbench = forwardRef<TextureWorkbenchHandle, {
  baseTexture?: ParsedTexture;
  meshes?: ParsedMesh[];
  size?: number;
  width?: number;
  height?: number;
  title?: string;
  liveCanvas?: HTMLCanvasElement | null;
  guideCanvas?: HTMLCanvasElement | null;
  baseColor?: string;
  onComposite?: (canvas: HTMLCanvasElement) => void;
  initialDocument?: ImageData | null;
  transparentBase?: boolean;
  layersOnly?: boolean;
  compositeThrottleMs?: number;
  /** Legacy tools render Canvas Y as 1-V. Weapon skins use Y=V and upload the live CanvasTexture with flipY=false, preserving the RAGE/DirectX top-origin convention. */
  uvFlipV?: boolean;
}>(({ baseTexture, meshes = [], size = 1024, width, height, title = "Texture Lab", liveCanvas = null, guideCanvas = null, baseColor = "#22262b", onComposite, initialDocument = null, transparentBase = false, layersOnly = false, compositeThrottleMs = 0, uvFlipV = true }, ref) => {
  const canvasWidth = Math.max(1, Math.round(width ?? size));
  const canvasHeight = Math.max(1, Math.round(height ?? size));
  const canvasMax = Math.max(canvasWidth, canvasHeight);
  const displayRef = useRef<HTMLCanvasElement>(null);
  const uvRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; layerX: number; layerY: number } | null>(null);
  const rectRef = useRef<{ x: number; y: number } | null>(null);
  const paintFrameRef = useRef<number | null>(null);
  const paintingRef = useRef(false);
  const historyRef = useRef<Layer[][]>([]);
  const futureRef = useRef<Layer[][]>([]);
  const dirtyRef = useRef(false);
  const compositeTimerRef = useRef<number | null>(null);
  const pendingCompositeRef = useRef<HTMLCanvasElement | null>(null);
  const [paintRevision, setPaintRevision] = useState(0);
  const [baseCanvas, setBaseCanvas] = useState<HTMLCanvasElement | null>(null);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showUv, setShowUv] = useState(true);
  const [uvOpacity, setUvOpacity] = useState(0.55);
  const [brush, setBrush] = useState({ size: 24, color: "#ff6846", opacity: 1 });
  const [tool, setTool] = useState<EditorTool>("paint");
  const [notice, setNotice] = useState("");
  const [historyRevision, setHistoryRevision] = useState(0);
  const [patchDepth, setPatchDepth] = useState(2.2);
  const active = useMemo(() => layers.find((layer) => layer.id === activeId), [layers, activeId]);
  const activeRef = useRef<Layer | null>(null);
  activeRef.current = active || null;

  const markDirty = () => { dirtyRef.current = true; };
  const pushHistory = () => {
    historyRef.current.push(cloneLayers(layers));
    if (historyRef.current.length > 24) historyRef.current.shift();
    futureRef.current = [];
    setHistoryRevision((v) => v + 1);
  };
  const undo = () => {
    const previous = historyRef.current.pop(); if (!previous) return;
    futureRef.current.push(cloneLayers(layers)); setLayers(cloneLayers(previous)); setActiveId(previous.some((l)=>l.id===activeId)?activeId:previous.at(-1)?.id||null); setHistoryRevision((v)=>v+1); markDirty();
  };
  const redo = () => {
    const next = futureRef.current.pop(); if (!next) return;
    historyRef.current.push(cloneLayers(layers)); setLayers(cloneLayers(next)); setActiveId(next.some((l)=>l.id===activeId)?activeId:next.at(-1)?.id||null); setHistoryRevision((v)=>v+1); markDirty();
  };

  useEffect(() => {
    historyRef.current=[];futureRef.current=[];dirtyRef.current=false;setHistoryRevision((v)=>v+1);
    setLayers([]); setActiveId(null);

    // Saved documents are already flattened composites (base texture + edits).
    // Restore them as the new editor base, not as a layer on top of the original
    // texture, otherwise switching sheets/resolution doubles the texture and
    // changes opacity/colour on every restore.
    if (initialDocument) {
      const source = makeCanvas(initialDocument.width, initialDocument.height);
      source.getContext("2d")?.putImageData(initialDocument, 0, 0);
      const restored = makeCanvas(canvasWidth, canvasHeight);
      restored.getContext("2d")?.drawImage(source, 0, 0, canvasWidth, canvasHeight);
      setBaseCanvas(restored); setNotice("");
      return;
    }

    if (!baseTexture) {
      const blank = makeCanvas(canvasWidth, canvasHeight); const blankCtx = blank.getContext("2d");
      if (blankCtx && !transparentBase) { blankCtx.fillStyle = baseColor; blankCtx.fillRect(0, 0, canvasWidth, canvasHeight); }
      setBaseCanvas(blank); setNotice(""); return;
    }
    let cancelled = false;
    void decodeTexture(baseTexture).then((rgba) => {
      if (cancelled) return;
      const canvas = makeCanvas(canvasWidth, canvasHeight); const temp = makeCanvas(baseTexture.width, baseTexture.height); const ctx = temp.getContext("2d"); if (!ctx) return;
      const imageData = ctx.createImageData(baseTexture.width, baseTexture.height); imageData.data.set(rgba); ctx.putImageData(imageData, 0, 0);
      canvas.getContext("2d")?.drawImage(temp, 0, 0, canvasWidth, canvasHeight); setBaseCanvas(canvas); setNotice("");
    }).catch((error) => setNotice(error instanceof Error ? error.message : "Não foi possível abrir a textura."));
    return () => { cancelled = true; };
  }, [baseTexture, canvasWidth, canvasHeight, baseColor, initialDocument, transparentBase]);

  useEffect(() => {
    if (guideCanvas) { const canvas=makeCanvas(canvasWidth,canvasHeight);canvas.getContext("2d")?.drawImage(guideCanvas,0,0,canvasWidth,canvasHeight);uvRef.current=canvas;return; }
    if (!meshes.length) { uvRef.current = null; return; }
    const tempSize = Math.max(256, Math.min(4096, canvasMax)); const square = makeCanvas(tempSize); drawUvMap(square, meshes, { size: tempSize, background: "transparent", grid: false, lineColor: "#6cf5d0", maxTriangles: 90_000, wrap: true, flipV: uvFlipV }); const canvas = makeCanvas(canvasWidth, canvasHeight); canvas.getContext("2d")?.drawImage(square, 0, 0, canvasWidth, canvasHeight); uvRef.current = canvas;
  }, [meshes, canvasWidth, canvasHeight, canvasMax, guideCanvas, uvFlipV]);

  const composite = () => {
    const output = makeCanvas(canvasWidth, canvasHeight); const ctx = output.getContext("2d"); if (!ctx) return output;
    // baseCanvas already contains either the decoded texture (including its
    // original alpha) or the requested blank base colour. Do not paint another
    // opaque editor background here, otherwise transparent GTA textures become
    // permanently flattened during YTD export.
    if (baseCanvas) ctx.drawImage(baseCanvas, 0, 0, canvasWidth, canvasHeight);
    for (const layer of layers) drawTransformedLayer(ctx, layer, canvasWidth, canvasHeight);
    return output;
  };

  useEffect(() => {
    const target = displayRef.current; if (!target) return; target.width=canvasWidth;target.height=canvasHeight;const ctx=target.getContext("2d");if(!ctx)return;
    const merged=composite();ctx.clearRect(0,0,canvasWidth,canvasHeight);ctx.drawImage(merged,0,0);
    if(showUv&&uvRef.current){ctx.save();ctx.globalAlpha=uvOpacity;ctx.drawImage(uvRef.current,0,0);ctx.restore();}
    if(liveCanvas){const previewScale=Math.min(1,1024/Math.max(canvasWidth,canvasHeight));const previewWidth=Math.max(1,Math.round(canvasWidth*previewScale));const previewHeight=Math.max(1,Math.round(canvasHeight*previewScale));if(liveCanvas.width!==previewWidth)liveCanvas.width=previewWidth;if(liveCanvas.height!==previewHeight)liveCanvas.height=previewHeight;const liveCtx=liveCanvas.getContext("2d");if(liveCtx){liveCtx.clearRect(0,0,previewWidth,previewHeight);liveCtx.drawImage(merged,0,0,previewWidth,previewHeight);}}
    if(onComposite){
      if(compositeThrottleMs>0){
        pendingCompositeRef.current=merged;
        if(compositeTimerRef.current===null) compositeTimerRef.current=window.setTimeout(()=>{const pending=pendingCompositeRef.current;pendingCompositeRef.current=null;compositeTimerRef.current=null;if(pending)onComposite(pending);},compositeThrottleMs);
      } else onComposite(merged);
    }
  }, [layers, baseCanvas, showUv, uvOpacity, canvasWidth, canvasHeight, liveCanvas, paintRevision, guideCanvas, baseColor, onComposite, compositeThrottleMs]);

  const addLayer = (name = `Camada ${layers.length + 1}`) => { pushHistory(); const id=crypto.randomUUID(),canvas=makeCanvas(canvasWidth,canvasHeight);setLayers((current)=>[...current,{id,name,canvas,visible:true,opacity:1,blend:"source-over",x:0,y:0,scaleX:1,scaleY:1,rotation:0,lockAspect:true}]);setActiveId(id);setTool("paint");markDirty(); };
  const updateLayer = (id: string, patch: Partial<Layer>) => { setLayers((current)=>current.map((layer)=>layer.id===id?{...layer,...patch}:layer));markDirty(); };
  const moveLayer = (id: string, delta: number) => { pushHistory();setLayers((current)=>{const index=current.findIndex((layer)=>layer.id===id),nextIndex=clamp(index+delta,0,current.length-1);if(index<0||nextIndex===index)return current;const copy=[...current];const[item]=copy.splice(index,1);copy.splice(nextIndex,0,item);return copy;});markDirty(); };
  const duplicateLayer = (layer: Layer) => { pushHistory();const canvas=makeCanvas(canvasWidth,canvasHeight);canvas.getContext("2d")?.drawImage(layer.canvas,0,0);const id=crypto.randomUUID();setLayers((current)=>[...current,{...layer,id,name:`${layer.name} copy`,canvas,x:layer.x+.02,y:layer.y+.02}]);setActiveId(id);markDirty(); };

  const importImage = (file?: File) => {
    if(!file)return;const url=URL.createObjectURL(file),image=new Image();image.decoding="async";
    image.onload=()=>{pushHistory();const canvas=makeCanvas(canvasWidth,canvasHeight),ctx=canvas.getContext("2d");if(ctx){const maxW=canvasWidth*.72,maxH=canvasHeight*.72,ratio=Math.min(maxW/image.naturalWidth,maxH/image.naturalHeight,1),w=image.naturalWidth*ratio,h=image.naturalHeight*ratio;ctx.drawImage(image,(canvasWidth-w)/2,(canvasHeight-h)/2,w,h);}const id=crypto.randomUUID();setLayers((current)=>[...current,{id,name:file.name,canvas,visible:true,opacity:1,blend:"source-over",x:0,y:0,scaleX:1,scaleY:1,rotation:0,lockAspect:true}]);setActiveId(id);setTool("move");URL.revokeObjectURL(url);markDirty();};
    image.onerror=()=>{URL.revokeObjectURL(url);setNotice("Imagem inválida.");};image.src=url;
  };

  const replaceBaseImage = (file?: File, preserveUnderlay = false) => {
    if(!file)return;const url=URL.createObjectURL(file),image=new Image();image.decoding="async";
    image.onload=()=>{
      const canvas=makeCanvas(canvasWidth,canvasHeight),ctx=canvas.getContext("2d");
      if(ctx){
        ctx.clearRect(0,0,canvasWidth,canvasHeight);
        // Weapon skin PNGs are often exported with transparent pixels around the
        // artwork. In that flow, transparent pixels mean “keep the original
        // diffuse”, not “turn the material black”. Preserve the decoded YTD under
        // those pixels while opaque pixels still replace it normally.
        if(preserveUnderlay&&baseCanvas)ctx.drawImage(baseCanvas,0,0,canvasWidth,canvasHeight);
        ctx.drawImage(image,0,0,canvasWidth,canvasHeight);
      }
      historyRef.current=[];futureRef.current=[];setLayers([]);setActiveId(null);setBaseCanvas(canvas);setTool("move");dirtyRef.current=true;setHistoryRevision((v)=>v+1);setNotice(`${file.name} aplicada${preserveUnderlay?" sobre a diffuse original":" como texture sheet completa"}.`);URL.revokeObjectURL(url);
    };
    image.onerror=()=>{URL.revokeObjectURL(url);setNotice("Imagem inválida.");};image.src=url;
  };

  const flipActive = (horizontal: boolean) => { if(!active)return;pushHistory();const temp=makeCanvas(canvasWidth,canvasHeight),ctx=temp.getContext("2d");if(!ctx)return;ctx.translate(horizontal?canvasWidth:0,horizontal?0:canvasHeight);ctx.scale(horizontal?-1:1,horizontal?1:-1);ctx.drawImage(active.canvas,0,0);const activeCtx=active.canvas.getContext("2d");activeCtx?.clearRect(0,0,canvasWidth,canvasHeight);activeCtx?.drawImage(temp,0,0);setLayers((v)=>[...v]);markDirty(); };

  const applyAtPoint = (x: number, y: number, phase: "start"|"move"|"end") => {
    if (tool === "eyedropper" && phase === "start") { const merged=composite(),ctx=merged.getContext("2d");if(ctx){const p=ctx.getImageData(clamp(Math.floor(x),0,canvasWidth-1),clamp(Math.floor(y),0,canvasHeight-1),1,1).data;setBrush((v)=>({...v,color:rgbToHex(p[0],p[1],p[2]),opacity:p[3]/255}));setNotice(`Cor capturada ${rgbToHex(p[0],p[1],p[2])}`);}return; }
    const targetLayer = activeRef.current;
    if (!targetLayer || tool === "move") return;
    const local=pointToLayerLocal(targetLayer,x,y,canvasWidth,canvasHeight),ctx=targetLayer.canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return;
    if (tool === "fill" && phase === "start") { floodFill(targetLayer.canvas,local.x,local.y,hexToRgba(brush.color,brush.opacity));setLayers((v)=>[...v]);setPaintRevision((v)=>v+1);markDirty();return; }
    if (tool === "rect-cut") { if(phase==="start")rectRef.current=local;else if(phase==="end"&&rectRef.current){const a=rectRef.current;ctx.clearRect(Math.min(a.x,local.x),Math.min(a.y,local.y),Math.abs(a.x-local.x),Math.abs(a.y-local.y));rectRef.current=null;setLayers((v)=>[...v]);setPaintRevision((v)=>v+1);markDirty();}return; }
    if ((tool === "paint" || tool === "erase") && (phase === "start" || phase === "move")) {
      ctx.save();ctx.globalAlpha=brush.opacity;ctx.globalCompositeOperation=tool==="erase"?"destination-out":"source-over";ctx.fillStyle=brush.color;ctx.beginPath();ctx.arc(local.x,local.y,brush.size/2,0,Math.PI*2);ctx.fill();ctx.restore();
      if(paintFrameRef.current===null)paintFrameRef.current=requestAnimationFrame(()=>{paintFrameRef.current=null;setPaintRevision((v)=>v+1);});markDirty();
    }
  };

  const pointerPosition = (event: React.PointerEvent<HTMLCanvasElement>) => { const rect=event.currentTarget.getBoundingClientRect();return{x:(event.clientX-rect.left)/rect.width*canvasWidth,y:(event.clientY-rect.top)/rect.height*canvasHeight}; };
  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const p=pointerPosition(event);
    if(tool!=="eyedropper"&&tool!=="move"&&!active){
      pushHistory();
      const id=crypto.randomUUID(),canvas=makeCanvas(canvasWidth,canvasHeight);
      const layer:Layer={id,name:`Camada ${layers.length+1}`,canvas,visible:true,opacity:1,blend:"source-over",x:0,y:0,scaleX:1,scaleY:1,rotation:0,lockAspect:true};
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      if(ctx&&tool==="paint"){ctx.save();ctx.globalAlpha=brush.opacity;ctx.fillStyle=brush.color;ctx.beginPath();ctx.arc(p.x,p.y,brush.size/2,0,Math.PI*2);ctx.fill();ctx.restore();}
      else if(tool==="fill") floodFill(canvas,p.x,p.y,hexToRgba(brush.color,brush.opacity));
      activeRef.current=layer;setLayers((current)=>[...current,layer]);setActiveId(id);paintingRef.current=true;markDirty();setPaintRevision((v)=>v+1);return;
    }
    if(tool==="move"&&active){pushHistory();dragRef.current={startX:p.x,startY:p.y,layerX:active.x,layerY:active.y};paintingRef.current=true;return;}
    if(tool!=="eyedropper")pushHistory();paintingRef.current=true;applyAtPoint(p.x,p.y,"start");
  };
  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if(!paintingRef.current)return;const p=pointerPosition(event);
    if(tool==="move"&&active&&dragRef.current){const start=dragRef.current;updateLayer(active.id,{x:clamp(start.layerX+(p.x-start.startX)/canvasWidth,-1.5,1.5),y:clamp(start.layerY+(p.y-start.startY)/canvasHeight,-1.5,1.5)});return;}
    applyAtPoint(p.x,p.y,"move");
  };
  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => { const p=pointerPosition(event);if(paintingRef.current)applyAtPoint(p.x,p.y,"end");paintingRef.current=false;dragRef.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId); };
  useEffect(()=>()=>{if(paintFrameRef.current!==null)cancelAnimationFrame(paintFrameRef.current);if(compositeTimerRef.current!==null)window.clearTimeout(compositeTimerRef.current);},[]);

  useImperativeHandle(ref,()=>({
    exportPng:()=>canvasBlob(composite()),
    exportNormalPng:()=>canvasBlob(normalFromCanvas(active?.canvas||composite(),patchDepth)),
    exportNormalImageData:(width=canvasWidth,height=canvasHeight)=>{const source=normalFromCanvas(active?.canvas||composite(),patchDepth),out=makeCanvas(width,height),ctx=out.getContext("2d",{willReadFrequently:true});if(!ctx)return new ImageData(width,height);ctx.drawImage(source,0,0,width,height);return ctx.getImageData(0,0,width,height);},
    exportImageData:(width=canvasWidth,height=canvasHeight)=>{const out=makeCanvas(width,height),ctx=out.getContext("2d",{willReadFrequently:true});if(!ctx)return new ImageData(width,height);ctx.drawImage(composite(),0,0,width,height);return ctx.getImageData(0,0,width,height);},
    importImage:(file:File)=>importImage(file),
    replaceBaseImage:(file:File,preserveUnderlay=false)=>replaceBaseImage(file,preserveUnderlay),
    addSolidColor:(color:string,opacity=.82,blend:BlendMode="multiply",maskMeshes?:ParsedMesh[])=>{
      pushHistory();
      const canvas=makeCanvas(canvasWidth,canvasHeight),ctx=canvas.getContext("2d");
      if(ctx){
        ctx.fillStyle=color;ctx.fillRect(0,0,canvasWidth,canvasHeight);
        if(maskMeshes?.length){
          const maskSize=Math.max(canvasWidth,canvasHeight);const maskSquare=makeCanvas(maskSize);drawUvMask(maskSquare,maskMeshes,{size:maskSize,wrap:true,maxTriangles:350_000});const mask=makeCanvas(canvasWidth,canvasHeight);mask.getContext("2d")?.drawImage(maskSquare,0,0,canvasWidth,canvasHeight);
          ctx.globalCompositeOperation="destination-in";
          ctx.drawImage(mask,0,0);
          ctx.globalCompositeOperation="source-over";
        }
      }
      const id=crypto.randomUUID();
      const label=maskMeshes?.length?`Cor da peça ${color.toUpperCase()}`:`Cor ${color.toUpperCase()}`;
      setLayers((current)=>[...current,{id,name:label,canvas,visible:true,opacity:clamp(opacity,0,1),blend,x:0,y:0,scaleX:1,scaleY:1,rotation:0,lockAspect:true}]);
      setActiveId(id);setTool("move");markDirty();
    },
    clear:()=>{setLayers([]);setActiveId(null);historyRef.current=[];futureRef.current=[];dirtyRef.current=false;setHistoryRevision((v)=>v+1);},
    applyUv:(u:number,v:number,phase:"start"|"move"|"end"="start")=>{
      const x=wrapUvCoordinate(u)*canvasWidth,y=uvVToCanvasWithFlip(v,uvFlipV)*canvasHeight;
      if(!active&&phase==="start"&&tool!=="eyedropper"&&tool!=="move"){
        pushHistory();
        const id=crypto.randomUUID(),canvas=makeCanvas(canvasWidth,canvasHeight),layer:Layer={id,name:"Pintura 3D",canvas,visible:true,opacity:1,blend:"source-over",x:0,y:0,scaleX:1,scaleY:1,rotation:0,lockAspect:true};
        const ctx=canvas.getContext("2d",{willReadFrequently:true});
        if(ctx&&tool==="paint"){ctx.save();ctx.globalAlpha=brush.opacity;ctx.fillStyle=brush.color;ctx.beginPath();ctx.arc(x,y,brush.size/2,0,Math.PI*2);ctx.fill();ctx.restore();}
        else if(tool==="fill")floodFill(canvas,x,y,hexToRgba(brush.color,brush.opacity));
        activeRef.current=layer;setLayers((current)=>[...current,layer]);setActiveId(id);paintingRef.current=true;markDirty();setPaintRevision((v)=>v+1);return;
      }
      if(phase==="start"&&tool!=="eyedropper"&&tool!=="move")pushHistory();if(phase==="start")paintingRef.current=true;applyAtPoint(x,y,phase);if(phase==="end")paintingRef.current=false;
    },
    exportProjectArchive:async()=>{
      const files:Array<{file:string;bytes:Uint8Array}>=[];
      const serialized:TextureWorkbenchSerializedLayer[]=[];
      for(let index=0;index<layers.length;index+=1){
        const layer=layers[index];
        const file=`layers/${String(index).padStart(3,"0")}-${layer.id}.png`;
        const blob=await canvasBlob(layer.canvas);
        files.push({file,bytes:new Uint8Array(await blob.arrayBuffer())});
        serialized.push({id:layer.id,name:layer.name,visible:layer.visible,opacity:layer.opacity,blend:layer.blend,x:layer.x,y:layer.y,scaleX:layer.scaleX,scaleY:layer.scaleY,rotation:layer.rotation,lockAspect:layer.lockAspect,file});
      }
      return {document:{schemaVersion:1,width:canvasWidth,height:canvasHeight,activeId,layers:serialized},files};
    },
    restoreProjectArchive:async(archive:TextureWorkbenchArchive)=>{
      const byFile=new Map(archive.files.map((item)=>[item.file,item.bytes]));
      const restored:Layer[]=[];
      for(const item of archive.document.layers){
        const bytes=byFile.get(item.file);if(!bytes)continue;
        const canvas=await imageCanvasFromBytes(bytes,canvasWidth,canvasHeight);
        restored.push({id:item.id,name:item.name,canvas,visible:item.visible,opacity:item.opacity,blend:item.blend,x:item.x,y:item.y,scaleX:item.scaleX,scaleY:item.scaleY,rotation:item.rotation,lockAspect:item.lockAspect});
      }
      historyRef.current=[];futureRef.current=[];setLayers(restored);setActiveId(archive.document.activeId&&restored.some((layer)=>layer.id===archive.document.activeId)?archive.document.activeId:restored.at(-1)?.id||null);dirtyRef.current=restored.length>0;setHistoryRevision((value)=>value+1);setTool("move");
    },
    getTool:()=>tool,
    isDirty:()=>dirtyRef.current,
  }),[layers,baseCanvas,active,canvasWidth,canvasHeight,baseColor,tool,brush,patchDepth,uvFlipV]);

  const tools: Array<{id:EditorTool;label:string;icon:React.ReactNode}> = [
    {id:"paint",label:"Pintar",icon:<Paintbrush size={12}/>},{id:"erase",label:"Borracha",icon:<Eraser size={12}/>},{id:"fill",label:"Preencher",icon:<PaintBucket size={12}/>},{id:"eyedropper",label:"Conta-gotas",icon:<Pipette size={12}/>},{id:"rect-cut",label:"Recortar",icon:<Scissors size={12}/>},{id:"move",label:"Mover",icon:<MousePointer2 size={12}/>},
  ];

  return <div className="v80-texture-lab">
    <header><div><Layers3 size={15}/><strong>{title}</strong><span>{canvasWidth}×{canvasHeight}</span></div><div className="v81-workbench-tools">{(layersOnly?tools.filter((item)=>item.id==="move"):tools).map((item)=><button key={item.id} className={tool===item.id?"active":""} disabled={item.id!=="eyedropper"&&item.id!=="paint"&&!active} onClick={()=>setTool(item.id)} title={item.label}>{item.icon}<span>{item.label}</span></button>)}<button disabled={!historyRef.current.length} onClick={undo} title="Desfazer"><Undo2 size={12}/></button><button disabled={!futureRef.current.length} onClick={redo} title="Refazer"><Redo2 size={12}/></button><label><input type="checkbox" checked={showUv} onChange={(e)=>setShowUv(e.target.checked)}/> UV</label><input aria-label="Opacidade UV" type="range" min="0" max="1" step="0.05" value={uvOpacity} onChange={(e)=>setUvOpacity(Number(e.target.value))}/></div></header>
    <div className="v80-texture-grid">
      <div className="v80-canvas-panel" onDragOver={(event)=>{event.preventDefault();event.dataTransfer.dropEffect="copy";}} onDrop={(event)=>{event.preventDefault();const file=Array.from(event.dataTransfer.files).find((item)=>/image\/(png|jpeg|webp)/i.test(item.type)||/\.(png|jpe?g|webp)$/i.test(item.name));if(file)importImage(file);}}><canvas ref={displayRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}/>{!active&&<div className="v80-canvas-hint">{layersOnly?<ImagePlus size={18}/>:<Paintbrush size={18}/>}<span>{layersOnly?"Importe um PNG para criar a textura e posicione a camada sobre o UV.":"Crie uma camada ou importe uma arte. Você também pode pintar direto no 3D quando o preview oferecer o modo Paint."}</span></div>}</div>
      <aside>
        {!layersOnly&&<section><h4>BRUSH</h4><label>Cor<input type="color" value={brush.color} onChange={(e)=>setBrush((v)=>({...v,color:e.target.value}))}/></label><label>Tamanho<input type="range" min="1" max="180" value={brush.size} onChange={(e)=>setBrush((v)=>({...v,size:Number(e.target.value)}))}/><b>{brush.size}px</b></label><label>Opacidade<input type="range" min="0.05" max="1" step="0.05" value={brush.opacity} onChange={(e)=>setBrush((v)=>({...v,opacity:Number(e.target.value)}))}/><b>{Math.round(brush.opacity*100)}%</b></label></section>}
        <section><h4>{layersOnly?"TEXTURA PNG":"LAYERS"}</h4><div className="v80-layer-actions">{!layersOnly&&<button onClick={()=>addLayer()}><Plus size={13}/> Nova</button>}<label><ImagePlus size={13}/> {layersOnly?"Importar PNG":"Arte/Logo"}<input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e)=>{importImage(e.target.files?.[0]);e.currentTarget.value="";}}/></label></div><div className="v80-layer-list">{[...layers].reverse().map((layer)=><button key={layer.id} className={activeId===layer.id?"active":""} onClick={()=>setActiveId(layer.id)}><span onClick={(e)=>{e.stopPropagation();updateLayer(layer.id,{visible:!layer.visible});}}>{layer.visible?<Eye size={12}/>:<EyeOff size={12}/>}</span><b>{layer.name}</b></button>)}</div></section>
        {active&&<section><h4>CAMADA ATIVA</h4><label>Blend<select value={active.blend} onFocus={pushHistory} onChange={(e)=>updateLayer(active.id,{blend:e.target.value as BlendMode})}><option value="source-over">Normal</option><option value="multiply">Multiply</option><option value="screen">Screen</option><option value="overlay">Overlay</option><option value="lighter">Add</option></select></label><label>Opacidade<input type="range" min="0" max="1" step="0.02" value={active.opacity} onPointerDown={pushHistory} onChange={(e)=>updateLayer(active.id,{opacity:Number(e.target.value)})}/></label><label>Posição X<input type="range" min="-1" max="1" step="0.005" value={active.x} onPointerDown={pushHistory} onChange={(e)=>updateLayer(active.id,{x:Number(e.target.value)})}/><input type="number" min="-1.5" max="1.5" step="0.01" value={active.x.toFixed(2)} onFocus={pushHistory} onChange={(e)=>updateLayer(active.id,{x:clamp(Number(e.target.value),-1.5,1.5)})}/></label><label>Posição Y<input type="range" min="-1" max="1" step="0.005" value={active.y} onPointerDown={pushHistory} onChange={(e)=>updateLayer(active.id,{y:Number(e.target.value)})}/><input type="number" min="-1.5" max="1.5" step="0.01" value={active.y.toFixed(2)} onFocus={pushHistory} onChange={(e)=>updateLayer(active.id,{y:clamp(Number(e.target.value),-1.5,1.5)})}/></label><div className="v81-layer-lock"><span>Escala</span><button onClick={()=>{pushHistory();updateLayer(active.id,{lockAspect:!active.lockAspect,...(active.lockAspect?{}:{scaleY:active.scaleX})});}}>{active.lockAspect?"🔒 proporção":"🔓 livre"}</button></div><label>Largura<input type="range" min="0.05" max="4" step="0.01" value={active.scaleX} onPointerDown={pushHistory} onChange={(e)=>{const value=Number(e.target.value);updateLayer(active.id,active.lockAspect?{scaleX:value,scaleY:value}:{scaleX:value});}}/><input type="number" min="0.05" max="8" step="0.01" value={active.scaleX.toFixed(2)} onFocus={pushHistory} onChange={(e)=>{const value=clamp(Number(e.target.value),.05,8);updateLayer(active.id,active.lockAspect?{scaleX:value,scaleY:value}:{scaleX:value});}}/></label><label>Altura<input type="range" min="0.05" max="4" step="0.01" value={active.scaleY} onPointerDown={pushHistory} onChange={(e)=>{const value=Number(e.target.value);updateLayer(active.id,active.lockAspect?{scaleX:value,scaleY:value}:{scaleY:value});}}/><input type="number" min="0.05" max="8" step="0.01" value={active.scaleY.toFixed(2)} onFocus={pushHistory} onChange={(e)=>{const value=clamp(Number(e.target.value),.05,8);updateLayer(active.id,active.lockAspect?{scaleX:value,scaleY:value}:{scaleY:value});}}/></label><label>Rotação<input type="range" min="-180" max="180" step="1" value={active.rotation} onPointerDown={pushHistory} onChange={(e)=>updateLayer(active.id,{rotation:Number(e.target.value)})}/><input type="number" min="-360" max="360" step="1" value={active.rotation} onFocus={pushHistory} onChange={(e)=>updateLayer(active.id,{rotation:clamp(Number(e.target.value),-360,360)})}/></label><div className="v81-rotation-presets">{[0,90,180,270].map((angle)=><button key={angle} onClick={()=>{pushHistory();updateLayer(active.id,{rotation:angle});}}>{angle}°</button>)}</div><div className="v80-layer-tools"><button onClick={()=>moveLayer(active.id,1)} title="Subir"><ArrowUp size={13}/></button><button onClick={()=>moveLayer(active.id,-1)} title="Descer"><ArrowDown size={13}/></button><button onClick={()=>duplicateLayer(active)} title="Duplicar"><Copy size={13}/></button><button onClick={()=>flipActive(true)} title="Flip horizontal"><FlipHorizontal2 size={13}/></button><button onClick={()=>flipActive(false)} title="Flip vertical"><FlipVertical2 size={13}/></button><button onClick={()=>{pushHistory();updateLayer(active.id,{x:0,y:0,scaleX:1,scaleY:1,rotation:0});}} title="Reset"><RotateCcw size={13}/></button><button onClick={()=>{pushHistory();setLayers((v)=>v.filter((x)=>x.id!==active.id));setActiveId(null);markDirty();}} title="Excluir"><Trash2 size={13}/></button></div></section>}
        {!layersOnly&&<section><h4>PATCH 3D</h4><p>Converte a camada ativa em relevo de normal map, útil para patch bordado/borracha.</p><label>Profundidade<input type="range" min="0.5" max="6" step="0.1" value={patchDepth} onChange={(e)=>setPatchDepth(Number(e.target.value))}/><b>{patchDepth.toFixed(1)}x</b></label><button onClick={async()=>{const blob=await canvasBlob(normalFromCanvas(active?.canvas||composite(),patchDepth)),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="atlas_patch_normal.png";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}}><Sparkles size={13}/> Gerar normal map</button></section>}
        {notice&&<p className="v80-notice">{notice}</p>}
      </aside>
    </div>
  </div>;
});
TextureWorkbench.displayName="TextureWorkbench";
