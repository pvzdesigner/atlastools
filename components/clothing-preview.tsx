"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import type { ClothingCategory, ClothingGender } from "@/lib/native-catalog";
import { canvasSignature, watchCanvasWrites } from "@/lib/browser/canvas-revision";

export type ClothingPreviewTransform = {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
};

function textureKey(value?: string) {
  return (value || "").toLowerCase().replace(/\.(dds|png)$/i, "");
}

function clothingFit(category: ClothingCategory) {
  const table: Record<ClothingCategory, { center: number; height: number }> = {
    Tops: { center: .68, height: .43 },
    Legs: { center: .36, height: .50 },
    Shoes: { center: .055, height: .16 },
    Chains: { center: .77, height: .16 },
    Masks: { center: .89, height: .23 },
    Bags: { center: .61, height: .42 },
    Undershirts: { center: .67, height: .40 },
    "Body Armor": { center: .69, height: .42 },
    Decals: { center: .68, height: .34 },
  };
  return table[category];
}

function buildGarment(meshes: ParsedMesh[], textures: ParsedTexture[], selectedTextureName?: string, liveTextureCanvas?: HTMLCanvasElement | null) {
  const garment = new THREE.Group();
  const textureCache = new Map<string, THREE.Texture>();
  const targetKey = textureKey(selectedTextureName);

  if (liveTextureCanvas && targetKey) {
    const texture = new THREE.CanvasTexture(liveTextureCanvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = true;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    textureCache.set(targetKey, texture);
  }

  const decodedKeys = new Set<string>();
  const getTexture = (name?: string) => {
    const key = textureKey(name);
    if (!key) return undefined;
    const cached = textureCache.get(key);
    if (cached) return cached;
    // Keep the preview responsive on huge clothing dictionaries. The edited sheet
    // is always live; only a few untouched sheets are decoded for context.
    if (decodedKeys.size >= 5 && key !== targetKey) return undefined;
    const source = textures.find((item) => textureKey(item.name) === key);
    if (!source) return undefined;
    try {
      const rgba = decodeTexture(source);
      const bytes = new Uint8Array(rgba.byteLength);
      bytes.set(rgba);
      const texture = new THREE.DataTexture(bytes, source.width, source.height, THREE.RGBAFormat);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = true;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      decodedKeys.add(key);
      textureCache.set(key, texture);
      return texture;
    } catch {
      return undefined;
    }
  };

  meshes.slice(0, 180).forEach((mesh, index) => {
    if (!mesh.positions?.length || !mesh.indices?.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    if (mesh.uvs?.length) geometry.setAttribute("uv", new THREE.BufferAttribute(mesh.uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    if (mesh.normals?.length) geometry.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    else geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const textureCandidates = [mesh.textureName, ...(mesh.textureNames || [])].filter((name): name is string => Boolean(name));
    const selectedName = targetKey ? textureCandidates.find((name) => textureKey(name) === targetKey) : undefined;
    const targetExists = targetKey ? textures.some((item) => textureKey(item.name) === targetKey) || textureCache.has(targetKey) : false;
    // Clothing texture variants commonly use diff_000_a/b/c names while the YDD
    // material may expose only one base candidate. When the user explicitly chose
    // a YTD variant, force its decoded texture for preview instead of showing white.
    const displayTextureName = selectedName || (targetExists ? selectedTextureName : undefined) || mesh.textureName || textureCandidates[0];
    const map = getTexture(displayTextureName);
    const material = new THREE.MeshStandardMaterial({
      color: map ? 0xffffff : [0xecebea, 0xd9dfe1, 0xcfd4d6][index % 3],
      map,
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const object = new THREE.Mesh(geometry, material);
    object.name = mesh.name;
    object.userData.textureKey = textureKey(displayTextureName);
    object.frustumCulled = false;
    garment.add(object);
  });

  // RAGE drawables use Z-up. The supplied RageCore body OBJs are Y-up.
  garment.rotation.x = -Math.PI / 2;
  garment.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(garment);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    let correctionScale = 1;
    if (maxDim > 5) correctionScale = 1.8 / maxDim;
    else if (maxDim > 0 && maxDim < 0.025) correctionScale = 0.8 / maxDim;
    if (correctionScale !== 1) garment.scale.setScalar(correctionScale);
    garment.updateMatrixWorld(true);
    const corrected = new THREE.Box3().setFromObject(garment);
    const correctedCenter = corrected.getCenter(new THREE.Vector3());
    // X/Z in GTA clothing usually already line up around the ped origin. Center only
    // obviously displaced assets, rather than destroying valid native placement.
    if (Math.abs(correctedCenter.x) > 2 || Math.abs(correctedCenter.z) > 2) {
      garment.position.x -= correctedCenter.x;
      garment.position.z -= correctedCenter.z;
    }
    if (corrected.max.y < -0.5 || corrected.min.y > 2.7 || Math.abs(correctedCenter.y) > 3) {
      garment.position.y += 0.92 - correctedCenter.y;
    }
  }

  return { garment, textureCache };
}

export function ClothingPreview({
  gender,
  category,
  meshes,
  textures,
  selectedTextureName,
  liveTextureCanvas,
  idle,
  transform,
  bodyOpacity = 0.72,
  showBody = true,
  onStatusChange,
  paintOn3d = false,
  onSurfaceUv,
}: {
  gender: ClothingGender;
  category: ClothingCategory;
  meshes: ParsedMesh[];
  textures: ParsedTexture[];
  selectedTextureName?: string;
  liveTextureCanvas?: HTMLCanvasElement | null;
  idle: boolean;
  transform: ClothingPreviewTransform;
  bodyOpacity?: number;
  showBody?: boolean;
  onStatusChange?: (status: string) => void;
  paintOn3d?: boolean;
  onSurfaceUv?: (u: number, v: number, phase: "start" | "move" | "end") => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const transformRef = useRef(transform);
  const idleRef = useRef(idle);
  const bodyOpacityRef = useRef(bodyOpacity);
  const paintOn3dRef = useRef(paintOn3d);
  const onSurfaceUvRef = useRef(onSurfaceUv);
  const [status, setStatus] = useState("Carregando corpo…");
  transformRef.current = transform;
  idleRef.current = idle;
  bodyOpacityRef.current = bodyOpacity;
  paintOn3dRef.current = paintOn3d;
  onSurfaceUvRef.current = onSurfaceUv;
  useEffect(() => { onStatusChange?.(status); }, [status, onStatusChange]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    setStatus(showBody ? "Carregando corpo…" : "Montando roupa 3D…");

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090d10);
    const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 100);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch (error) {
      setStatus(`WebGL indisponível: ${error instanceof Error ? error.message : "não foi possível criar o renderer"}`);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.15));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.domElement.style.position = "absolute";
    renderer.domElement.style.inset = "0";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    host.appendChild(renderer.domElement);
    renderer.domElement.addEventListener("webglcontextlost", (event) => { event.preventDefault(); setStatus("Contexto WebGL perdido. Feche outras abas 3D e recarregue o editor."); }, { once: true });

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.screenSpacePanning = true;
    controls.minDistance = 0.5;
    controls.maxDistance = 10;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x20262d, 2.35));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.7); keyLight.position.set(3, 5, 4); scene.add(keyLight);
    const rim = new THREE.DirectionalLight(0xff704f, 1.25); rim.position.set(-3, 2, -4); scene.add(rim);

    const assembly = new THREE.Group();
    const autoFitRoot = new THREE.Group();
    const garmentControl = new THREE.Group();
    const { garment, textureCache } = buildGarment(meshes, textures, selectedTextureName, liveTextureCanvas);
    garmentControl.add(garment);
    autoFitRoot.add(garmentControl);
    assembly.add(autoFitRoot);
    scene.add(assembly);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let drawingOnSurface = false;
    let lastUv: { u: number; v: number } | null = null;
    const hitUv = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const targetKey = textureKey(selectedTextureName);
      const hit = raycaster.intersectObject(garmentControl, true).find((item) => item.uv && (!targetKey || item.object.userData.textureKey === targetKey));
      return hit?.uv ? { u: hit.uv.x, v: hit.uv.y } : null;
    };
    const surfaceDown = (event: PointerEvent) => {
      if (!paintOn3dRef.current || !onSurfaceUvRef.current) return;
      const hit = hitUv(event); if (!hit) return;
      drawingOnSurface = true; lastUv = hit; controls.enabled = false;
      renderer.domElement.setPointerCapture?.(event.pointerId);
      onSurfaceUvRef.current(hit.u, hit.v, "start");
      event.preventDefault(); event.stopPropagation();
    };
    const surfaceMove = (event: PointerEvent) => {
      if (!drawingOnSurface || !paintOn3dRef.current || !onSurfaceUvRef.current) return;
      const hit = hitUv(event); if (!hit) return; lastUv = hit;
      onSurfaceUvRef.current(hit.u, hit.v, "move"); event.preventDefault();
    };
    const surfaceUp = (event: PointerEvent) => {
      if (!drawingOnSurface) return; drawingOnSurface = false; controls.enabled = true;
      const hit = hitUv(event) || lastUv; if (hit) onSurfaceUvRef.current?.(hit.u, hit.v, "end"); lastUv = null;
      if (renderer.domElement.hasPointerCapture?.(event.pointerId)) renderer.domElement.releasePointerCapture?.(event.pointerId);
      event.preventDefault();
    };
    renderer.domElement.addEventListener("pointerdown", surfaceDown, { capture: true, passive: false });
    renderer.domElement.addEventListener("pointermove", surfaceMove, { capture: true, passive: false });
    renderer.domElement.addEventListener("pointerup", surfaceUp, { capture: true, passive: false });
    renderer.domElement.addEventListener("pointercancel", surfaceUp, { capture: true, passive: false });

    const bodyRoot = new THREE.Group();
    if (showBody) assembly.add(bodyRoot);
    let bodyObject: THREE.Object3D | null = null;
    let disposed = false;

    const floor = new THREE.Mesh(new THREE.CircleGeometry(2.4, 40), new THREE.MeshStandardMaterial({ color: 0x11161a, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.005; scene.add(floor);
    const grid = new THREE.GridHelper(4.8, 20, 0x36414a, 0x1e252b); grid.position.y = 0.002; scene.add(grid);

    const frameScene = () => {
      const garmentBounds = new THREE.Box3().setFromObject(autoFitRoot);
      let bounds = garmentBounds.clone();
      if (showBody) {
        const bodyBounds = new THREE.Box3().setFromObject(bodyRoot);
        if (!bodyBounds.isEmpty()) bounds = bodyBounds.clone().union(garmentBounds);
      }
      if (bounds.isEmpty()) bounds = new THREE.Box3(new THREE.Vector3(-.5, -.5, -.5), new THREE.Vector3(.5, .5, .5));
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const max = Math.max(size.x, size.y, size.z, showBody ? 1.82 : 0.35);
      controls.target.copy(center);
      camera.position.copy(center.clone().add(new THREE.Vector3(max * .92, max * .42, max * 1.62)));
      camera.near = Math.max(0.001, max / 1500); camera.far = Math.max(100, max * 80); camera.updateProjectionMatrix(); controls.update();
      floor.position.y = bounds.min.y - Math.max(.01, max * .025);
      grid.position.y = floor.position.y + .002;
    };

    if (!showBody) {
      // Pack Builder preview: render the RAGE garment by itself. No PED OBJ is
      // downloaded, parsed or added to the scene. Center the garment for inspection
      // without changing its exported data.
      const garmentBounds = new THREE.Box3().setFromObject(autoFitRoot);
      if (!garmentBounds.isEmpty()) {
        const garmentCenter = garmentBounds.getCenter(new THREE.Vector3());
        autoFitRoot.position.sub(garmentCenter);
        autoFitRoot.updateMatrixWorld(true);
      }
      setStatus(meshes.length ? `Somente roupa · ${meshes.length} malha(s)` : "Selecione uma roupa");
      frameScene();
    } else {
      const bodyUrl = gender === "female" ? "/models/atlas-female-body.obj" : "/models/atlas-male-body.obj";
      new OBJLoader().load(bodyUrl, (object) => {
        if (disposed) return;
        const sourceBounds = new THREE.Box3().setFromObject(object);
        const height = Math.max(0.0001, sourceBounds.max.y - sourceBounds.min.y);
        const scale = 1.82 / height;
        object.scale.setScalar(scale);
        object.updateMatrixWorld(true);
        const scaledBounds = new THREE.Box3().setFromObject(object);
        const center = scaledBounds.getCenter(new THREE.Vector3());
        object.position.x -= center.x;
        object.position.z -= center.z;
        object.position.y -= scaledBounds.min.y;

        // Automatic clothing placement when a PED body is intentionally shown by
        // Clothing Texture Studio. Pack Builder disables this entire branch.
        autoFitRoot.position.set(0, 0, 0);
        autoFitRoot.scale.setScalar(1);
        autoFitRoot.updateMatrixWorld(true);
        const rawGarment = new THREE.Box3().setFromObject(autoFitRoot);
        if (!rawGarment.isEmpty()) {
          const bodyHeight = 1.82;
          const fit = clothingFit(category);
          const rawSize = rawGarment.getSize(new THREE.Vector3());
          const expectedHeight = bodyHeight * fit.height;
          let fitScale = 1;
          if (rawSize.y > expectedHeight * 3.2 || rawSize.y < expectedHeight * 0.18) fitScale = expectedHeight / Math.max(rawSize.y, 0.0001);
          fitScale = THREE.MathUtils.clamp(fitScale, 0.02, 40);
          autoFitRoot.scale.setScalar(fitScale);
          autoFitRoot.updateMatrixWorld(true);
          const fitted = new THREE.Box3().setFromObject(autoFitRoot);
          const garmentCenter = fitted.getCenter(new THREE.Vector3());
          const bodyCenter = new THREE.Vector3(0, bodyHeight * fit.center, 0);
          autoFitRoot.position.add(bodyCenter.sub(garmentCenter));
        }

        const skin = new THREE.MeshStandardMaterial({ color: gender === "female" ? 0xb98572 : 0xa97866, roughness: .92, transparent: true, opacity: bodyOpacity, depthWrite: bodyOpacity >= .5, side: THREE.DoubleSide });
        object.traverse((node) => { if (node instanceof THREE.Mesh) { node.material = skin.clone(); node.frustumCulled = false; } });
        bodyObject = object; bodyRoot.add(object);
        setStatus(meshes.length ? `${category} encaixado automaticamente · ${meshes.length} malha(s)` : "Corpo carregado · selecione uma roupa");
        frameScene();
      }, undefined, () => { setStatus("Corpo OBJ não carregou. Recarregue a página."); frameScene(); });
    }

    if (meshes.length) setStatus(`Montando ${meshes.length} malhas…`);

    const resize = () => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      renderer.setSize(rect.width, rect.height, false);
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize); observer.observe(host); resize();

    let frame = 0;
    let visible = true;
    let lastRenderAt = 0;
    let lastBodyOpacity = -1;
    const hardware = Math.max(2, navigator.hardwareConcurrency || 2);
    const frameInterval = 1000 / (hardware <= 4 ? 24 : 30);
    const visibilityObserver = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((items) => { visible = items[0]?.isIntersecting ?? true; }, { rootMargin: "120px" }) : null;
    visibilityObserver?.observe(host);
    const clock = new THREE.Clock();
    watchCanvasWrites();
    let dirty = true;
    let lastLiveSignature = "";
    const onControlsChange = () => { dirty = true; };
    controls.addEventListener("change", onControlsChange);
    const render = (now = 0) => {
      frame = requestAnimationFrame(render);
      if (!visible || document.hidden) { dirty = true; return; }
      if (now - lastRenderAt < frameInterval) return;
      const liveSource = textureCache.get(textureKey(selectedTextureName));
      const liveCanvas = liveSource instanceof THREE.CanvasTexture && liveSource.image instanceof HTMLCanvasElement ? liveSource.image : null;
      const liveSignature = canvasSignature(liveCanvas);
      if (liveSignature !== lastLiveSignature) { lastLiveSignature = liveSignature; dirty = true; }
      if (controls.update()) dirty = true;
      if (idleRef.current) dirty = true;
      if (!dirty) return;
      dirty = false;
      lastRenderAt = now;
      const current = transformRef.current;
      garmentControl.position.set(...current.position);
      garmentControl.rotation.set(...current.rotation.map((value) => THREE.MathUtils.degToRad(value)) as [number, number, number]);
      garmentControl.scale.setScalar(Math.max(0.05, current.scale));
      if (idleRef.current) {
        const t = clock.getElapsedTime(); assembly.rotation.y = Math.sin(t * .72) * .035; assembly.position.y = Math.sin(t * 1.25) * .006;
      } else { assembly.rotation.y = 0; assembly.position.y = 0; }
      if (bodyObject) {
        const opacity = Math.max(0, Math.min(1, bodyOpacityRef.current));
        if (Math.abs(opacity - lastBodyOpacity) > 0.001) {
          lastBodyOpacity = opacity;
          bodyObject.traverse((node) => { if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial) { node.material.opacity = opacity; node.material.depthWrite = opacity >= .5; } });
        }
      }
      const live = textureCache.get(textureKey(selectedTextureName)); if (live instanceof THREE.CanvasTexture) live.needsUpdate = true;
      renderer.domElement.style.cursor = paintOn3dRef.current ? "crosshair" : "grab";
      renderer.domElement.style.touchAction = paintOn3dRef.current ? "none" : "auto";
      renderer.render(scene, camera);
    };
    frameScene(); render();

    return () => {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); visibilityObserver?.disconnect(); controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", surfaceDown, true);
      renderer.domElement.removeEventListener("pointermove", surfaceMove, true);
      renderer.domElement.removeEventListener("pointerup", surfaceUp, true);
      renderer.domElement.removeEventListener("pointercancel", surfaceUp, true);
      scene.traverse((object) => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); const mats = Array.isArray(object.material) ? object.material : [object.material]; mats.forEach((material) => material.dispose()); } });
      textureCache.forEach((texture) => texture.dispose()); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [gender, category, meshes, textures, selectedTextureName, liveTextureCanvas, showBody]);

  return <div ref={hostRef} className="v81-clothing-preview" aria-label={showBody ? "Preview 3D da roupa no corpo GTA V" : "Preview 3D somente da roupa"}><span className="v82-clothing-status">{status}</span></div>;
}
