"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Check, FileBox, Palette, RefreshCcw, ScanLine, Shirt } from "lucide-react";
import { parseRageAsset } from "@/lib/rage/parser";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { ModelPreview } from "./model-preview";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";
import GradualBlur from "./react-bits/GradualBlur/GradualBlur";

const thumbs = [
  "/clothing-catalog/thumbs/obj-005-blusa-f.png",
  "/clothing-catalog/thumbs/obj-016-jaqueta-m.png",
  "/clothing-catalog/thumbs/obj-009-calca-m-pvp-1.png",
  "/clothing-catalog/thumbs/obj-014-jaqueta-f.png",
  "/clothing-catalog/thumbs/ydd-002-jbib-098-u.png",
  "/clothing-catalog/thumbs/ydd-041-mp-f-freemode-01-mp-f-bflypack-3-jbib-073-u.png",
];

export function VehicleRealPreview({ compact = false }: { compact?: boolean }) {
  const [meshes, setMeshes] = useState<ParsedMesh[]>([]);
  const [textures, setTextures] = useState<ParsedTexture[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [yftResponse, ytdResponse] = await Promise.all([
          fetch("/demo/pd_chavosv6.yft", { cache: "force-cache" }),
          fetch("/demo/pd_chavosv6.ytd", { cache: "force-cache" }),
        ]);
        if (!yftResponse.ok || !ytdResponse.ok) throw new Error("Demo YFT/YTD indisponível.");
        const [yftBytes, ytdBytes] = await Promise.all([yftResponse.arrayBuffer(), ytdResponse.arrayBuffer()]);
        const vehicle = parseRageAsset("pd_chavosv6.yft", new Uint8Array(yftBytes));
        const dictionary = parseRageAsset("pd_chavosv6.ytd", new Uint8Array(ytdBytes));
        if (cancelled) return;
        const nextMeshes = vehicle.drawables.flatMap(drawable => drawable.meshes).filter(mesh => mesh.lod === 0);
        if (!nextMeshes.length) throw new Error("YFT sem malha de preview.");
        setMeshes(nextMeshes);
        setTextures(dictionary.textures);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Falha ao carregar preview.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return <div className={`landing-real-vehicle ${compact ? "compact" : ""}`}>
    {loading ? <ThoughtLine working label="Abrindo YFT real…" steps={["Lendo fragment", "Conectando YTD", "Montando preview 3D"]} fontSize={12} showTimer/> : null}
    {error ? <div className="landing-demo-error"><FileBox size={20}/><span>{error}</span></div> : null}
    {!loading && !error && meshes.length ? <ModelPreview meshes={meshes} textures={textures} framing="vehicle" autoRotate showGrid={!compact} selectionTint={false} viewportQuality="performance" maxFps={30}/> : null}
    {!loading && !error ? <div className="landing-demo-meta"><span><i/> YFT REAL</span><b>pd_chavosv6.yft</b><small>YTD conectado · preview interativo</small></div> : null}
    {!compact ? <GradualBlur target="parent" position="bottom" height="5rem" strength={1.45} divCount={5} curve="bezier" exponential opacity={0.8}/> : null}
  </div>;
}

export function RealUvPreview() {
  return <div className="landing-uv-real"><img src="/demo/clothing-uv.png" alt="UV Map extraído de um OBJ real do catálogo ATLAS"/><span><ScanLine size={13}/> UV extraído de OBJ real</span></div>;
}

export function ClothingCatalogPreview() {
  return <div className="landing-catalog-real">
    <div className="landing-catalog-real-grid">{thumbs.map((src, index) => <div key={src} className={index === 1 ? "selected" : ""}><img src={src} alt="Peça real do catálogo de roupas ATLAS"/><span>{index < 4 ? "OBJ" : "YDD"}</span></div>)}</div>
    <footer><span><Shirt size={13}/> CATÁLOGO REAL</span><b>96 assets</b></footer>
  </div>;
}

function paintTexture(mode: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  if (mode === 0) {
    ctx.fillStyle = "#24282b"; ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = "#d8dbdc"; ctx.font = "700 56px Arial"; ctx.textAlign = "center"; ctx.fillText("ATLAS", 256, 280);
  } else if (mode === 1) {
    ctx.fillStyle = "#111416"; ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "#ff6846"; ctx.lineWidth = 8;
    for (let i = -512; i < 1024; i += 74) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 512, 512); ctx.stroke(); }
    ctx.fillStyle = "#f3f3ef"; ctx.font = "800 52px Arial"; ctx.textAlign = "center"; ctx.fillText("ATLAS", 256, 276);
  } else {
    ctx.fillStyle = "#eeeae3"; ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = "#171a1c"; ctx.fillRect(0, 180, 512, 150);
    ctx.fillStyle = "#ff6846"; ctx.fillRect(0, 330, 512, 18);
    ctx.fillStyle = "#f6f3ec"; ctx.font = "800 46px Arial"; ctx.textAlign = "center"; ctx.fillText("RAGE TOOLS", 256, 270);
  }
  return canvas;
}

export function ObjTextureDemo() {
  const hostRef = useRef<HTMLDivElement>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const texturesRef = useRef<THREE.CanvasTexture[]>([]);
  const [mode, setMode] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let frame = 0;
    let observer: ResizeObserver | null = null;
    let object: THREE.Group | null = null;
    let cancelled = false;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, .001, 10000);

    void (async () => {
      try {
        const response = await fetch("/clothing-catalog/obj/obj-006-blusa-m.obj", { cache: "force-cache" });
        if (!response.ok) throw new Error("OBJ de demonstração indisponível.");
        const source = await response.text();
        if (cancelled) return;
        object = new OBJLoader().parse(source);
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.appendChild(renderer.domElement);
        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true; controls.autoRotate = true; controls.autoRotateSpeed = .65;
        scene.add(new THREE.HemisphereLight(0xffffff, 0x202428, 2.5));
        const key = new THREE.DirectionalLight(0xffffff, 2.8); key.position.set(4, 6, 5); scene.add(key);
        materialRef.current = [];
        object.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          const material = new THREE.MeshStandardMaterial({ roughness: .72, metalness: .02, side: THREE.DoubleSide });
          node.material = material; materialRef.current.push(material);
        });
        const box = new THREE.Box3().setFromObject(object);
        const center = box.getCenter(new THREE.Vector3()); const size = box.getSize(new THREE.Vector3());
        object.position.sub(center); scene.add(object);
        const span = Math.max(size.x, size.y, size.z, .1);
        camera.position.set(span * 1.45, span * .25, span * 1.65); camera.lookAt(0, 0, 0);
        controls.target.set(0, 0, 0);
        const resize = () => { if (!renderer || !host) return; const rect = host.getBoundingClientRect(); if (!rect.width || !rect.height) return; renderer.setSize(rect.width, rect.height, false); camera.aspect = rect.width / rect.height; camera.updateProjectionMatrix(); };
        observer = new ResizeObserver(resize); observer.observe(host); resize();
        const render = () => { if (!renderer || !controls) return; controls.update(); renderer.render(scene, camera); frame = requestAnimationFrame(render); }; render();
        setLoading(false);
      } catch (reason) {
        if (!cancelled) { setError(reason instanceof Error ? reason.message : "Falha ao abrir OBJ."); setLoading(false); }
      }
    })();
    return () => {
      cancelled = true; cancelAnimationFrame(frame); observer?.disconnect(); controls?.dispose();
      object?.traverse(node => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); (Array.isArray(node.material) ? node.material : [node.material]).forEach(material => material.dispose()); } });
      texturesRef.current.forEach(texture => texture.dispose()); texturesRef.current = [];
      renderer?.dispose(); renderer?.domElement.remove();
    };
  }, []);

  useEffect(() => {
    if (!materialRef.current.length) return;
    texturesRef.current.forEach(texture => texture.dispose());
    const texture = new THREE.CanvasTexture(paintTexture(mode));
    texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = false; texture.needsUpdate = true;
    texturesRef.current = [texture];
    materialRef.current.forEach(material => { material.map = texture; material.color.set(0xffffff); material.needsUpdate = true; });
  }, [mode, loading]);

  const labels = useMemo(() => ["Original", "Street", "Clean"], []);
  return <div className="landing-texture-demo">
    <div className="landing-texture-viewport" ref={hostRef}>
      {loading ? <ThoughtLine working label="Carregando OBJ real…" steps={["Lendo malha", "Preparando material", "Aplicando textura"]} fontSize={12}/> : null}
      {error ? <div className="landing-demo-error"><FileBox size={20}/><span>{error}</span></div> : null}
      <div className="landing-obj-badge"><span>OBJ REAL</span><b>obj-006-blusa-m.obj</b></div>
    </div>
    <div className="landing-texture-controls">
      <div><span><Palette size={13}/> TROCA DE TEXTURA — DEMO</span><p>Clique em uma textura. O preview muda ao vivo; download fica disponível apenas dentro do workspace.</p></div>
      <div className="landing-texture-swatches">{labels.map((label, index) => <button key={label} className={mode === index ? "active" : ""} onClick={() => setMode(index)}><i className={`tex-${index}`}/><span>{label}</span>{mode === index ? <Check size={12}/> : null}</button>)}</div>
      <small><RefreshCcw size={11}/> Preview demonstrativo · sem export/download</small>
    </div>
  </div>;
}

export function YddObjPreview() {
  return <div className="landing-ydd-real">
    <img src="/clothing-catalog/thumbs/ydd-002-jbib-098-u.png" alt="YDD real do catálogo"/>
    <div><span>YDD</span><b>jbib_098_u.ydd</b></div><i>→</i><div><span>OBJ</span><b>editável</b></div>
  </div>;
}
