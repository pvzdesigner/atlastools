"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { BrowserLoadedModel } from "@/lib/browser-model";

export function BrowserObjectPreview({ model, textureCanvas, textureRevision = 0, expanded = false }: { model: BrowserLoadedModel; textureCanvas?: HTMLCanvasElement | null; textureRevision?: number; expanded?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const liveTextureRef = useRef<THREE.CanvasTexture | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.001, 100000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.autoRotate = false;

    const root = model.object.clone(true);
    const texture = textureCanvas ? new THREE.CanvasTexture(textureCanvas) : null;
    liveTextureRef.current = texture;
    if (texture) { texture.colorSpace = THREE.SRGBColorSpace; texture.flipY = false; texture.needsUpdate = true; }
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.geometry = node.geometry.clone();
      const source = Array.isArray(node.material) ? node.material[0] : node.material;
      const material = new THREE.MeshStandardMaterial({ color: 0xf3f1ed, roughness: 0.72, metalness: 0.02, side: THREE.DoubleSide });
      if (texture) { material.map = texture; material.color.set(0xffffff); }
      if (source && "transparent" in source && source.transparent) { material.transparent = true; material.opacity = source.opacity; }
      node.material = material;
    });
    scene.add(root);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x24211f, 2.25));
    const key = new THREE.DirectionalLight(0xffffff, 2.6); key.position.set(5, 7, 6); scene.add(key);
    const rim = new THREE.DirectionalLight(0xff6846, 1.2); rim.position.set(-4, 2, -5); scene.add(rim);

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
    const resize = () => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize); observer.observe(host); resize();
    const render = () => { controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(render); }; render();
    return () => {
      cancelAnimationFrame(raf); observer.disconnect(); controls.dispose();
      root.traverse((node) => { if (node instanceof THREE.Mesh) { node.geometry.dispose(); (Array.isArray(node.material) ? node.material : [node.material]).forEach((m) => m.dispose()); } });
      texture?.dispose(); liveTextureRef.current = null; renderer.dispose(); renderer.domElement.remove();
    };
  }, [model, textureCanvas]);
  useEffect(() => { if (liveTextureRef.current) liveTextureRef.current.needsUpdate = true; }, [textureRevision]);
  return <div ref={hostRef} className={`browser-object-preview ${expanded ? "expanded" : ""}`}/>;
}
