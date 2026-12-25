"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { resolveMeshTexture } from "@/lib/rage/texture-target";
import { decodeTexture } from "@/lib/rage/texture";

export default function Viewer({ meshes, textures, active, wire }: { meshes: ParsedMesh[]; textures: ParsedTexture[]; active?: string; wire: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = el.current; if (!box) return;
    let r: THREE.WebGLRenderer; try { r = new THREE.WebGLRenderer({ antialias: true }); } catch { box.innerHTML = '<div class="empty">A placa de vídeo não liberou WebGL. O mapa UV continua disponível.</div>'; return; }
    r.setPixelRatio(Math.min(1.5, devicePixelRatio || 1)); r.setClearColor(0x121316); box.append(r.domElement);
    const s = new THREE.Scene(), c = new THREE.PerspectiveCamera(40, 1, 0.01, 5000), o = new OrbitControls(c, r.domElement), g = new THREE.Group(); g.rotation.x = -Math.PI / 2; s.add(g, new THREE.HemisphereLight(0xffffff, 0x3a3d45, 2.2)); const l = new THREE.DirectionalLight(0xffffff, 1.8); l.position.set(3, 6, 4); s.add(l);
    const tx = new Map<ParsedTexture, THREE.DataTexture>(), dis: { dispose(): void }[] = [];
    for (const m of meshes) {
      if (m.positions.length < 9 || !m.indices.length) continue;
      const b = new THREE.BufferGeometry(); b.setAttribute("position", new THREE.BufferAttribute(m.positions, 3)); if (m.uvs.length) b.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2)); b.setIndex(new THREE.BufferAttribute(m.indices, 1)); if (m.normals && m.normals.length === m.positions.length) b.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3)); else b.computeVertexNormals();
      const p = resolveMeshTexture(m, textures, "vehicle"); let t: THREE.DataTexture | undefined;
      if (p && !wire) { t = tx.get(p); if (!t) try { t = new THREE.DataTexture(new Uint8Array(decodeTexture(p).buffer as ArrayBuffer), p.width, p.height); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; tx.set(p, t); dis.push(t); } catch { t = undefined; } }
      const glass = /glass|window|vidro/i.test(m.materialName + m.name), mat = new THREE.MeshStandardMaterial({ map: t || null, color: active === m.id ? 0xf2f0ea : t ? 0xffffff : 0x9a9da5, emissive: active === m.id ? 0x55534e : 0, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide, wireframe: wire, transparent: glass && !wire, opacity: glass && !wire ? 0.42 : 1, alphaTest: t && !glass ? 0.02 : 0 }); g.add(new THREE.Mesh(b, mat)); dis.push(b, mat);
    }
    const bb = new THREE.Box3().setFromObject(g), ce = bb.getCenter(new THREE.Vector3()), ra = Math.max(0.05, bb.getSize(new THREE.Vector3()).length() / 2); o.target.copy(ce); c.position.copy(ce).add(new THREE.Vector3(0.75, 0.45, 1).normalize().multiplyScalar(ra * 2.7)); c.near = ra / 200; c.far = ra * 60; c.updateProjectionMatrix(); o.enableDamping = true;
    const size = () => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; r.setSize(w, h); c.aspect = w / h; c.updateProjectionMatrix(); }; const ro = new ResizeObserver(size); ro.observe(box); size(); let f = 0; let dirty = true; const onControlsChange = () => { dirty = true; }; o.addEventListener("change", onControlsChange); const loop = () => { f = requestAnimationFrame(loop); if (document.hidden) { dirty = true; return; } if (o.update()) dirty = true; if (!dirty) return; dirty = false; r.render(s, c); }; loop();
    return () => { cancelAnimationFrame(f); ro.disconnect(); o.removeEventListener("change", onControlsChange); o.dispose(); for (const d of dis) d.dispose(); r.dispose(); r.forceContextLoss(); r.domElement.remove(); };
  }, [meshes, textures, active, wire]);
  return <div ref={el} className="v3" aria-label="Visualização 3D. Arraste para girar, role para aproximar" />;
}
