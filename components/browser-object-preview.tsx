"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { BrowserLoadedModel } from "@/lib/browser-model";
import { canvasSignature, watchCanvasWrites } from "@/lib/browser/canvas-revision";

function textureKey(value?: string | null) { return value?.toLowerCase().replace(/\.[^.]+$/, "").trim() || ""; }

function materialTextureNames(source: any): string[] {
  const candidates = [source?.name, source?.map?.name, source?.map?.userData?.name];
  return candidates.filter((value): value is string => typeof value === "string" && value.length > 0);
}

function surfaceFlags(text: string) {
  const value = text.toLowerCase();
  return {
    isWheel: /(wheel|rim|roda|caliper|brake|freio|hub)/.test(value),
    isTire: /(tire|tyre|pneu)/.test(value),
    isGlass: /(glass|window|vidro|para_brisa|windshield)/.test(value),
  };
}

export function BrowserObjectPreview({ model, textureCanvas, textureName, textureRevision = 0, expanded = false }: { model: BrowserLoadedModel; textureCanvas?: HTMLCanvasElement | null; textureName?: string; textureRevision?: number; expanded?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const liveTextureRef = useRef<THREE.CanvasTexture | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.001, 100000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = false;

    const root = model.object.clone(true);
    const texture = textureCanvas ? new THREE.CanvasTexture(textureCanvas) : null;
    const wantedTexture = textureKey(textureName);
    liveTextureRef.current = texture;
    if (texture) {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = false;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
    }
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry = node.geometry.clone();
      const source = Array.isArray(node.material) ? node.material[0] : node.material;
      const names = materialTextureNames(source);
      const matchesWanted = !!wantedTexture && names.some((name) => textureKey(name) === wantedTexture);
      const hint = `${node.name || ""} ${names.join(" ")} ${(source && "name" in source && typeof source.name === "string") ? source.name : ""}`;
      const surface = surfaceFlags(hint);
      let material: THREE.Material;
      if (surface.isGlass) {
        material = new THREE.MeshPhysicalMaterial({ color: 0xdbe5ee, metalness: 0, roughness: 0.12, transmission: 0.7, transparent: true, opacity: 0.38, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide, depthWrite: false });
      } else if (surface.isTire) {
        material = new THREE.MeshStandardMaterial({ color: 0x181b1f, metalness: 0.04, roughness: 0.94, side: THREE.DoubleSide });
      } else if (surface.isWheel) {
        material = new THREE.MeshStandardMaterial({ color: 0xaab2ba, metalness: 0.88, roughness: 0.24, side: THREE.DoubleSide });
      } else if (texture && (matchesWanted || !wantedTexture)) {
        const standard = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.54, metalness: 0.12, side: THREE.DoubleSide });
        standard.map = texture;
        material = standard;
      } else if (source instanceof THREE.MeshStandardMaterial || source instanceof THREE.MeshPhysicalMaterial) {
        material = source.clone();
        material.side = THREE.DoubleSide;
      } else {
        material = new THREE.MeshStandardMaterial({ color: 0xf3f1ed, roughness: 0.62, metalness: 0.08, side: THREE.DoubleSide });
      }
      if (source && "transparent" in source && source.transparent) { (material as THREE.Material & { transparent?: boolean; opacity?: number }).transparent = true; (material as THREE.Material & { opacity?: number }).opacity = source.opacity; }
      node.material = material;
    });
    scene.add(root);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x24211f, 2.35));
    const key = new THREE.DirectionalLight(0xffffff, 2.85); key.position.set(5, 7, 6); scene.add(key);
    const fill = new THREE.DirectionalLight(0xbfd3ff, 1.15); fill.position.set(-4, 4, 3); scene.add(fill);
    const rim = new THREE.DirectionalLight(0xff6846, 1.25); rim.position.set(-4, 2, -5); scene.add(rim);

    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    root.position.sub(center);
    const span = Math.max(size.x, size.y, size.z, 0.2);
    camera.position.set(span * 1.45, span * 0.35, span * 1.65);
    controls.target.set(0, 0, 0);
    controls.update();

    let raf = 0;
    let lastFrame = 0;
    const targetFrameMs = 1000 / 30;
    const resize = () => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize); observer.observe(host); resize();
    watchCanvasWrites();
    let dirty = true;
    let lastLiveSignature = canvasSignature(textureCanvas);
    const onControlsChange = () => { dirty = true; };
    controls.addEventListener("change", onControlsChange);
    const render = (time = 0) => {
      raf = requestAnimationFrame(render);
      if (document.hidden) { dirty = true; return; }
      if (time - lastFrame < targetFrameMs) return;
      const liveSignature = canvasSignature(textureCanvas);
      if (liveSignature !== lastLiveSignature) { lastLiveSignature = liveSignature; dirty = true; if (liveTextureRef.current) liveTextureRef.current.needsUpdate = true; }
      if (controls.update()) dirty = true;
      if (!dirty) return;
      dirty = false;
      lastFrame = time;
      renderer.render(scene, camera);
    };
    render();
    return () => {
      cancelAnimationFrame(raf); observer.disconnect(); controls.dispose();
      root.traverse((node) => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); (Array.isArray(node.material) ? node.material : [node.material]).forEach((m) => m.dispose()); } });
      texture?.dispose(); liveTextureRef.current = null; controls.removeEventListener("change", onControlsChange); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [model, textureCanvas, textureName]);
  useEffect(() => { if (liveTextureRef.current) liveTextureRef.current.needsUpdate = true; }, [textureRevision]);
  return <div ref={hostRef} className={`browser-object-preview ${expanded ? "expanded" : ""}`}/>;
}
