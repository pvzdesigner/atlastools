"use client";

import { downloadBlobWithCredits } from "@/lib/credits/client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Download, ImagePlus, LoaderCircle, RotateCcw, Trash2, Type } from "lucide-react";
import { drawUvMap } from "@/lib/rage/uv";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";

type Layer = {
  id: string;
  kind: "text" | "image";
  x: number;
  y: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  lockAspect: boolean;
  rotation: number;
  opacity: number;
  text?: string;
  image?: HTMLImageElement;
};

type DragState = { id: string; offsetX: number; offsetY: number } | null;

const PREVIEW_SIZE = 1024;
const EXPORT_SIZE = 2048;
const MAX_LAYERS = 64;

type TextureWorkerResponse =
  | { ok: true; rgba: ArrayBuffer }
  | { ok: false; error: string };

async function decodeTextureInWorker(texture: ParsedTexture) {
  const data = texture.data.slice();
  const workerTexture: ParsedTexture = { ...texture, data };
  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    const worker = new Worker(new URL("../workers/texture-decode.worker.ts", import.meta.url), {
      type: "module",
      name: "atlas-texture-decoder",
    });
    const timeout = window.setTimeout(() => {
      worker.terminate();
      reject(new Error("A textura demorou demais para ser decodificada."));
    }, 30_000);
    worker.addEventListener("message", (event: MessageEvent<TextureWorkerResponse>) => {
      window.clearTimeout(timeout);
      worker.terminate();
      if (event.data.ok) resolve(new Uint8ClampedArray(event.data.rgba));
      else reject(new Error(event.data.error));
    }, { once: true });
    worker.addEventListener("error", () => {
      window.clearTimeout(timeout);
      worker.terminate();
      reject(new Error("O decodificador isolado de textura falhou."));
    }, { once: true });
    worker.postMessage({ texture: workerTexture }, [data.buffer as ArrayBuffer]);
  });
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function effectiveScaleX(layer: Layer) {
  return clamp((layer.scale || 1) * (layer.scaleX || 1), 0.02, 20);
}

function effectiveScaleY(layer: Layer) {
  return clamp((layer.scale || 1) * (layer.scaleY || 1), 0.02, 20);
}

function drawLayer(context: CanvasRenderingContext2D, layer: Layer, size: number) {
  context.save();
  context.globalAlpha = clamp(layer.opacity, 0, 1);
  context.translate(layer.x * size, layer.y * size);
  context.rotate((layer.rotation * Math.PI) / 180);
  context.scale(effectiveScaleX(layer), effectiveScaleY(layer));

  if (layer.kind === "text") {
    const fontSize = size * 0.054;
    context.fillStyle = "#fff";
    context.strokeStyle = "#000";
    context.lineWidth = Math.max(2, size * 0.004);
    context.font = `700 ${fontSize}px Arial, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    const text = layer.text || "RageCore";
    context.strokeText(text, 0, 0);
    context.fillText(text, 0, 0);
  } else if (layer.image) {
    const width = layer.image.naturalWidth || 512;
    const height = layer.image.naturalHeight || 512;
    const max = size * 0.34;
    const ratio = Math.min(max / width, max / height);
    context.drawImage(layer.image, (-width * ratio) / 2, (-height * ratio) / 2, width * ratio, height * ratio);
  }

  context.restore();
}

function estimateLayerBounds(layer: Layer, size: number) {
  const sx = effectiveScaleX(layer);
  const sy = effectiveScaleY(layer);
  if (layer.kind === "image" && layer.image) {
    const width = layer.image.naturalWidth || 512;
    const height = layer.image.naturalHeight || 512;
    const max = size * 0.34;
    const ratio = Math.min(max / width, max / height);
    return { width: (width * ratio * sx) / size, height: (height * ratio * sy) / size };
  }
  const textLength = Math.max(2, (layer.text || "RageCore").length);
  return {
    width: clamp(textLength * 0.034 * sx, 0.06, 0.95),
    height: clamp(0.08 * sy, 0.04, 0.7),
  };
}

function numberInputValue(value: number) {
  return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}

function resetLayerBase(layer: Layer): Layer {
  return {
    ...layer,
    x: 0.5,
    y: 0.5,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    opacity: 1,
    lockAspect: true,
  };
}

export function DesignStudio({
  meshes,
  baseTexture,
  assetName,
}: {
  meshes: ParsedMesh[];
  baseTexture?: ParsedTexture;
  assetName: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const baseCacheRef = useRef<HTMLCanvasElement | null>(null);
  const uvCacheRef = useRef<HTMLCanvasElement | null>(null);
  const renderFrameRef = useRef<number | null>(null);
  const dragRef = useRef<DragState>(null);
  const dragFrameRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);

  const [layers, setLayers] = useState<Layer[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [showUv, setShowUv] = useState(true);
  const [showTexture, setShowTexture] = useState(true);
  const [cacheVersion, setCacheVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const [exporting, setExporting] = useState(false);

  const active = useMemo(() => layers.find((layer) => layer.id === selected), [layers, selected]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== PREVIEW_SIZE) canvas.width = PREVIEW_SIZE;
    if (canvas.height !== PREVIEW_SIZE) canvas.height = PREVIEW_SIZE;
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!baseTexture) {
      baseCacheRef.current = null;
      setCacheVersion((value) => value + 1);
      return;
    }

    void decodeTextureInWorker(baseTexture).then((rgba) => {
      if (cancelled) return;
      const cache = document.createElement("canvas");
      cache.width = baseTexture.width;
      cache.height = baseTexture.height;
      const context = cache.getContext("2d");
      if (!context) throw new Error("Canvas indisponível.");
      const imageData = context.createImageData(baseTexture.width, baseTexture.height);
      imageData.data.set(rgba);
      context.putImageData(imageData, 0, 0);
      baseCacheRef.current = cache;
      setNotice("");
      setCacheVersion((value) => value + 1);
    }).catch(() => {
      if (cancelled) return;
      baseCacheRef.current = null;
      setNotice("A textura selecionada não pôde ser pré-visualizada, mas o UV e a exportação continuam disponíveis.");
      setCacheVersion((value) => value + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [baseTexture]);

  useEffect(() => {
    if (meshes.length === 0) {
      uvCacheRef.current = null;
      setCacheVersion((value) => value + 1);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const cache = document.createElement("canvas");
      drawUvMap(cache, meshes, {
        size: PREVIEW_SIZE,
        lineColor: "#35e6a3",
        background: "transparent",
        grid: false,
        maxTriangles: 45_000,
        wrap: true,
      });
      if (cancelled) return;
      uvCacheRef.current = cache;
      setCacheVersion((value) => value + 1);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [meshes]);

  const paint = useCallback((target: HTMLCanvasElement, size: number, includeUv: boolean, usePreviewCaches: boolean) => {
    const context = target.getContext("2d");
    if (!context) return;
    if (target.width !== size) target.width = size;
    if (target.height !== size) target.height = size;

    context.clearRect(0, 0, size, size);
    context.fillStyle = "#202428";
    context.fillRect(0, 0, size, size);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";

    if (showTexture && baseCacheRef.current) {
      context.drawImage(baseCacheRef.current, 0, 0, size, size);
    }

    for (const layer of layers) drawLayer(context, layer, size);

    if (includeUv && showUv) {
      let uvCanvas = usePreviewCaches ? uvCacheRef.current : null;
      if (!uvCanvas && meshes.length > 0) {
        uvCanvas = document.createElement("canvas");
        drawUvMap(uvCanvas, meshes, {
          size,
          lineColor: "#35e6a3",
          background: "transparent",
          grid: false,
          maxTriangles: size >= 2048 ? 160_000 : 75_000,
          wrap: true,
        });
      }
      if (uvCanvas) {
        context.save();
        context.globalAlpha = 0.76;
        context.drawImage(uvCanvas, 0, 0, size, size);
        context.restore();
      }
    }
  }, [layers, meshes, showTexture, showUv]);

  const schedulePreview = useCallback(() => {
    if (renderFrameRef.current !== null) cancelAnimationFrame(renderFrameRef.current);
    renderFrameRef.current = requestAnimationFrame(() => {
      renderFrameRef.current = null;
      const canvas = canvasRef.current;
      if (canvas) paint(canvas, PREVIEW_SIZE, true, true);
    });
  }, [paint]);

  useEffect(() => {
    schedulePreview();
    return () => {
      if (renderFrameRef.current !== null) cancelAnimationFrame(renderFrameRef.current);
    };
  }, [cacheVersion, schedulePreview]);

  const addText = () => {
    if (layers.length >= MAX_LAYERS) {
      setNotice(`Limite de ${MAX_LAYERS} camadas atingido para manter o editor fluido.`);
      return;
    }
    const id = crypto.randomUUID();
    setLayers((value) => [...value, { id, kind: "text", x: 0.5, y: 0.5, scale: 1, scaleX: 1, scaleY: 1, lockAspect: true, rotation: 0, opacity: 1, text: "RageCore" }]);
    setSelected(id);
  };

  const addImage = (file?: File) => {
    if (!file) return;
    if (layers.length >= MAX_LAYERS) {
      setNotice(`Limite de ${MAX_LAYERS} camadas atingido para manter o editor fluido.`);
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setNotice("A imagem é maior que 20 MB. Reduza o arquivo antes de adicioná-lo ao Designer.");
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      const id = crypto.randomUUID();
      setLayers((value) => [...value, {
        id,
        kind: "image",
        x: 0.5,
        y: 0.5,
        scale: 1,
        scaleX: 1,
        scaleY: 1,
        lockAspect: true,
        rotation: 0,
        opacity: 1,
        image,
      }]);
      setSelected(id);
      setNotice("");
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      setNotice("Não foi possível abrir essa imagem. Use PNG, JPG ou WEBP.");
      URL.revokeObjectURL(url);
    };
    image.src = url;
  };

  const update = (patch: Partial<Layer>) => {
    if (!selected) return;
    setLayers((value) => value.map((layer) => (layer.id === selected ? { ...layer, ...patch } : layer)));
  };

  const updateScaleX = (next: number) => {
    if (!active) return;
    const value = clamp(next, 0.05, 8);
    if (active.lockAspect) update({ scaleX: value, scaleY: value });
    else update({ scaleX: value });
  };

  const updateScaleY = (next: number) => {
    if (!active) return;
    const value = clamp(next, 0.05, 8);
    if (active.lockAspect) update({ scaleX: value, scaleY: value });
    else update({ scaleY: value });
  };

  const pointerPosition = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = pointerPosition(event);
    let picked: Layer | undefined;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const layer = layers[i];
      const bounds = estimateLayerBounds(layer, PREVIEW_SIZE);
      if (Math.abs(point.x - layer.x) <= bounds.width / 2 && Math.abs(point.y - layer.y) <= bounds.height / 2) {
        picked = layer;
        break;
      }
    }
    if (!picked && active) picked = active;
    if (!picked) return;
    setSelected(picked.id);
    dragRef.current = { id: picked.id, offsetX: point.x - picked.x, offsetY: point.y - picked.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    pendingPointerRef.current = pointerPosition(event);
    if (dragFrameRef.current !== null) return;
    dragFrameRef.current = requestAnimationFrame(() => {
      dragFrameRef.current = null;
      const pending = pendingPointerRef.current;
      const state = dragRef.current;
      if (!pending || !state) return;
      setLayers((value) => value.map((layer) => layer.id === state.id
        ? { ...layer, x: clamp(pending.x - state.offsetX, 0, 1), y: clamp(pending.y - state.offsetY, 0, 1) }
        : layer));
    });
  };

  const stopDragging = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    pendingPointerRef.current = null;
    if (dragFrameRef.current !== null) {
      cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const exportPng = async () => {
    setExporting(true);
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const canvas = document.createElement("canvas");
      paint(canvas, EXPORT_SIZE, true, false);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("Falha ao gerar PNG."))), "image/png");
      });
      await downloadBlobWithCredits(blob, `${assetName}_design.png`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Não foi possível exportar o design. Tente reduzir o número de camadas ou recarregar o asset.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="design-studio">
      <div className="design-toolbar">
        <button onClick={addText}><Type size={15} /> Texto</button>
        <button onClick={() => uploadRef.current?.click()}><ImagePlus size={15} /> Logo/PNG</button>
        <input
          ref={uploadRef}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            addImage(event.target.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        <label><input type="checkbox" checked={showTexture} onChange={(event) => setShowTexture(event.target.checked)} /> Textura</label>
        <label><input type="checkbox" checked={showUv} onChange={(event) => setShowUv(event.target.checked)} /> Linhas UV</label>
        <button disabled={exporting} onClick={() => void exportPng()}>
          {exporting ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />} {exporting ? "Exportando…" : "Exportar PNG"}
        </button>
      </div>

      {notice && <div className="design-notice">{notice}</div>}

      <div className="design-layout">
        <div className="design-canvas-wrap">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stopDragging}
            onPointerCancel={stopDragging}
            aria-label="Canvas do Designer RageCore"
          />
        </div>

        <aside className="design-properties">
          <strong>Camadas <small>{layers.length}/{MAX_LAYERS}</small></strong>
          {layers.length === 0 && <p className="design-empty-layers">Adicione texto ou uma imagem. Depois arraste a camada diretamente no canvas.</p>}
          {layers.map((layer) => (
            <button className={selected === layer.id ? "active" : ""} onClick={() => setSelected(layer.id)} key={layer.id}>
              {layer.kind === "text" ? <Type size={13} /> : <ImagePlus size={13} />}
              {layer.kind === "text" ? layer.text || "Texto" : "Imagem"}
            </button>
          ))}

          {active && (
            <>
              <label>X
                <input type="range" min="0" max="1" step="0.001" value={active.x} onChange={(event) => update({ x: +event.target.value })} />
                <input type="number" min="0" max="1" step="0.01" value={active.x.toFixed(2)} onChange={(event) => update({ x: clamp(Number(event.target.value), 0, 1) })} />
              </label>
              <label>Y
                <input type="range" min="0" max="1" step="0.001" value={active.y} onChange={(event) => update({ y: +event.target.value })} />
                <input type="number" min="0" max="1" step="0.01" value={active.y.toFixed(2)} onChange={(event) => update({ y: clamp(Number(event.target.value), 0, 1) })} />
              </label>
              <label>Escala base
                <input type="range" min="0.08" max="4" step="0.02" value={active.scale} onChange={(event) => update({ scale: clamp(Number(event.target.value), 0.08, 4) })} />
                <input type="number" min="0.08" max="4" step="0.01" value={numberInputValue(active.scale)} onChange={(event) => update({ scale: clamp(Number(event.target.value), 0.08, 4) })} />
              </label>
              <div className="design-lock-row"><span>Largura/altura</span><button type="button" onClick={() => update({ lockAspect: !active.lockAspect, ...(active.lockAspect ? {} : { scaleY: active.scaleX }) })}>{active.lockAspect ? "🔒 travado" : "🔓 livre"}</button></div>
              <label>Largura
                <input type="range" min="0.05" max="8" step="0.01" value={active.scaleX} onChange={(event) => updateScaleX(Number(event.target.value))} />
                <input type="number" min="0.05" max="8" step="0.01" value={numberInputValue(active.scaleX)} onChange={(event) => updateScaleX(Number(event.target.value))} />
              </label>
              <label>Altura
                <input type="range" min="0.05" max="8" step="0.01" value={active.scaleY} onChange={(event) => updateScaleY(Number(event.target.value))} />
                <input type="number" min="0.05" max="8" step="0.01" value={numberInputValue(active.scaleY)} onChange={(event) => updateScaleY(Number(event.target.value))} />
              </label>
              <label>Rotação
                <input type="range" min="-180" max="180" step="1" value={active.rotation} onChange={(event) => update({ rotation: +event.target.value })} />
                <input type="number" min="-180" max="180" step="1" value={String(active.rotation)} onChange={(event) => update({ rotation: clamp(Number(event.target.value), -180, 180) })} />
              </label>
              <label>Opacidade
                <input type="range" min="0" max="1" step="0.01" value={active.opacity} onChange={(event) => update({ opacity: +event.target.value })} />
                <input type="number" min="0" max="1" step="0.01" value={active.opacity.toFixed(2)} onChange={(event) => update({ opacity: clamp(Number(event.target.value), 0, 1) })} />
              </label>
              {active.kind === "text" && <label>Texto<input value={active.text || ""} maxLength={80} onChange={(event) => update({ text: event.target.value })} /></label>}
              <button onClick={() => update(resetLayerBase(active))}><RotateCcw size={14} /> Resetar camada</button>
              <button className="danger" onClick={() => {
                setLayers((value) => value.filter((layer) => layer.id !== selected));
                setSelected(null);
              }}><Trash2 size={14} /> Excluir camada</button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
