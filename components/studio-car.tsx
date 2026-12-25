"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/**
 * Carro de estúdio em argila cinza. A malha vem de /demo/studio-sedan.json (YFT real,
 * sem equipamentos nem texturas). Nada gira sozinho: só renderiza quando algo muda.
 */
type PackedGroup = { p: string; n: string; i: string };
type PackedCar = { scale: number; rear: number; groups: Record<string, PackedGroup> };
type CarGeometry = { rear: number; parts: Array<{ name: string; geometry: THREE.BufferGeometry }> };

const GROUND = -0.385;
const BACKDROP = 0x15171b;
const GLASS_COLOR = 0x1c1f25;
const GLASS_SELECTED = 0x3b82f6;

let carPromise: Promise<CarGeometry> | null = null;

function decode(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function loadCar() {
  carPromise ??= (async () => {
    const response = await fetch("/demo/studio-sedan.json", { cache: "force-cache" });
    if (!response.ok) throw new Error("Modelo de demonstração indisponível.");
    const car = await response.json() as PackedCar;
    const parts = Object.entries(car.groups).map(([name, group]) => {
      const geometry = new THREE.BufferGeometry();
      const positions = Float32Array.from(new Int16Array(decode(group.p)), value => value * car.scale);
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(decode(group.n)), 3, true));
      geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(decode(group.i)), 1));
      return { name, geometry };
    });
    return { rear: car.rear, parts };
  })().catch(error => { carPromise = null; throw error; });
  return carPromise;
}

function contactShadow() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(128, 128, 20, 128, 128, 128);
  gradient.addColorStop(0, "rgba(0,0,0,.95)");
  gradient.addColorStop(0.55, "rgba(0,0,0,.7)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

type StudioCarProps = {
  /** Vidros marcados (0 a 7), na ordem de STUDIO_GLASS. */
  selected?: readonly number[];
  onGlassClick?: (index: number) => void;
  /** Desloca o carro para a direita em telas largas (hero). */
  hero?: boolean;
  label: string;
};

export function StudioCar({ selected, onGlassClick, hero = false, label }: StudioCarProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const clickRef = useRef(onGlassClick);
  const selectedRef = useRef<readonly number[]>(selected ?? []);
  const paintRef = useRef<(() => void) | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => { clickRef.current = onGlassClick; }, [onGlassClick]);
  useEffect(() => { selectedRef.current = selected ?? []; paintRef.current?.(); }, [selected]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let cleanup = () => {};

    const start = async () => {
      try {
        const car = await loadCar();
        if (disposed) return;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.8;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.fog = new THREE.Fog(BACKDROP, 8.5, 17);
        const pmrem = new THREE.PMREMGenerator(renderer);
        const room = new RoomEnvironment();
        const environment = pmrem.fromScene(room, 0.03);
        scene.environment = environment.texture;
        scene.environmentIntensity = 0.36;

        const key = new THREE.DirectionalLight(0xffffff, 1.9);
        key.position.set(-4.5, 6.5, -3);
        key.castShadow = true;
        key.shadow.mapSize.set(2048, 2048);
        key.shadow.radius = 5;
        key.shadow.normalBias = 0.02;
        Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 1, far: 16 });
        const rim = new THREE.DirectionalLight(0xdfe5f0, 1.5);
        rim.position.set(5, 3.2, 5);
        scene.add(key, rim);

        const clay = (color: number, roughness: number, metalness = 0) =>
          new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide, fog: false });
        const materials: Record<string, THREE.MeshStandardMaterial> = {
          body: clay(0x9da1ab, 0.5),
          trim: clay(0x34373e, 0.7),
          light: clay(0xe4e6ea, 0.18, 0.1),
          rim: clay(0x858a95, 0.42, 0.15),
          tyre: clay(0x24262b, 0.88),
        };
        const glassMeshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
        const solids: THREE.Object3D[] = [];
        const group = new THREE.Group();
        for (const { name, geometry } of car.parts) {
          const isWheel = name === "rim" || name === "tyre";
          const glassIndex = name.startsWith("glass") ? Number(name.slice(5)) : -1;
          const material = glassIndex >= 0 ? clay(GLASS_COLOR, 0.16, 0.35) : materials[name];
          const placements = isWheel ? [[1, 0], [-1, 0], [1, car.rear], [-1, car.rear]] : [[1, 0]];
          for (const [side, offset] of placements) {
            const mesh = new THREE.Mesh(geometry, material);
            mesh.scale.x = side;
            mesh.position.z = offset;
            mesh.castShadow = true;
            mesh.receiveShadow = glassIndex < 0;
            if (glassIndex >= 0) { mesh.userData.glass = glassIndex; glassMeshes.push(mesh); }
            solids.push(mesh);
            group.add(mesh);
          }
        }
        scene.add(group);

        const grid = new THREE.GridHelper(40, 56, 0x4a4f5a, 0x4a4f5a);
        grid.position.y = GROUND;
        const shadowTexture = contactShadow();
        const contact = new THREE.Mesh(
          new THREE.PlaneGeometry(2.9, 6),
          new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, fog: false }),
        );
        contact.rotation.x = -Math.PI / 2;
        contact.position.set(0, GROUND + 0.004, 0.1);
        const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.42 }));
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = GROUND + 0.002;
        floor.receiveShadow = true;
        scene.add(grid, floor, contact);

        // Três quartos dianteiro, na altura de quem olha um carro estacionado.
        const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 60);
        const target = new THREE.Vector3(0, 0.2, 0.05);
        const direction = new THREE.Vector3(-Math.sin(0.72), hero ? 0.25 : 0.33, -Math.cos(0.72)).normalize();
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.copy(target);
        controls.autoRotate = false;
        controls.enableDamping = false;
        controls.enableZoom = false;
        controls.enablePan = false;
        controls.rotateSpeed = 0.55;
        controls.minPolarAngle = Math.PI * 0.3;
        controls.maxPolarAngle = Math.PI * 0.485;
        renderer.domElement.style.touchAction = "pan-y";

        const render = () => { if (!disposed) renderer.render(scene, camera); };
        let placed = false;
        const resize = () => {
          const width = Math.max(host.clientWidth, 1);
          const height = Math.max(host.clientHeight, 1);
          renderer.setSize(width, height);
          camera.aspect = width / height;
          const wide = hero && width > 1000;
          const usable = wide ? width * 0.57 : width;
          const halfWidth = Math.tan(THREE.MathUtils.degToRad(13)) * (usable / height);
          const distance = Math.max(6.4, (wide ? 2.36 : 2.5) / halfWidth);
          const offset = placed ? camera.position.clone().sub(target).normalize() : direction;
          camera.position.copy(target).addScaledVector(offset, distance);
          const fog = scene.fog as THREE.Fog;
          fog.near = distance + 0.5;
          fog.far = distance + 8;
          if (wide) camera.setViewOffset(width, height, -width * 0.215, 0, width, height);
          else camera.clearViewOffset();
          camera.updateProjectionMatrix();
          placed = true;
          controls.update();
          render();
        };

        const paint = () => {
          for (const mesh of glassMeshes) {
            const active = selectedRef.current.includes(mesh.userData.glass as number);
            mesh.material.color.setHex(active ? 0x0a1c3d : GLASS_COLOR);
            mesh.material.emissive.setHex(active ? GLASS_SELECTED : 0x000000);
            mesh.material.emissiveIntensity = active ? 0.92 : 0;
            mesh.material.toneMapped = !active;
            mesh.material.needsUpdate = true;
            mesh.material.metalness = active ? 0 : 0.35;
            mesh.material.roughness = active ? 0.35 : 0.16;
          }
          render();
        };
        paintRef.current = paint;

        const raycaster = new THREE.Raycaster();
        const pick = (event: PointerEvent) => {
          const bounds = renderer.domElement.getBoundingClientRect();
          const pointer = new THREE.Vector2(
            ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
            -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
          );
          raycaster.setFromCamera(pointer, camera);
          const glass = raycaster.intersectObjects(glassMeshes, false)[0];
          if (!glass) return -1;
          // Tolerância pequena para frisos e limpadores; a lataria continua bloqueando o vidro.
          const front = raycaster.intersectObjects(solids, false)[0];
          return front && front.distance < glass.distance - 0.08 ? -1 : glass.object.userData.glass as number;
        };
        let down: { x: number; y: number } | null = null;
        const onDown = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY }; };
        const onUp = (event: PointerEvent) => {
          const origin = down;
          down = null;
          if (!clickRef.current || !origin || Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 5) return;
          const index = pick(event);
          if (index >= 0) clickRef.current(index);
        };
        const onMove = (event: PointerEvent) => {
          if (!clickRef.current || event.buttons) return;
          renderer.domElement.style.cursor = pick(event) >= 0 ? "pointer" : "grab";
        };
        renderer.domElement.style.cursor = "grab";
        renderer.domElement.addEventListener("pointerdown", onDown);
        renderer.domElement.addEventListener("pointerup", onUp);
        renderer.domElement.addEventListener("pointermove", onMove);

        const observer = new ResizeObserver(resize);
        cleanup = () => {
          observer.disconnect();
          controls.dispose();
          paintRef.current = null;
          Object.values(materials).forEach(material => material.dispose());
          glassMeshes.forEach(mesh => mesh.material.dispose());
          [grid, floor, contact].forEach(item => { item.geometry.dispose(); (item.material as THREE.Material).dispose(); });
          shadowTexture.dispose();
          environment.dispose();
          room.dispose();
          pmrem.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
          renderer.domElement.remove();
        };
        paint();
        resize();
        controls.addEventListener("change", render);
        observer.observe(host);
        setState("ready");
      } catch (error) {
        console.error("RageCore studio preview", error);
        if (!disposed) setState("error");
      }
    };

    const visibility = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      visibility.disconnect();
      void start();
    }, { rootMargin: "600px" });
    visibility.observe(host);
    return () => { disposed = true; visibility.disconnect(); cleanup(); };
  }, [hero]);

  return <div ref={hostRef} role="img" aria-label={label} data-state={state} style={{ position: "absolute", inset: 0, opacity: state === "loading" ? 0 : 1, transition: "opacity .7s ease" }}>
    {state === "error" ? <p style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", margin: 0, color: "#8C909A", fontSize: 14 }}>O preview 3D precisa de WebGL ativo no navegador.</p> : null}
  </div>;
}
