"use client";

import { useEffect, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { decodeTexture } from "@/lib/rage/texture";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { resolveMeshTexture, textureKey, type TextureDomain } from "@/lib/rage/texture-target";
import { hasVehicleGlassShader } from "@/lib/vehicle/glass-panes";
import { pedTextureSlotsForMesh } from "@/lib/ped-studio/texture-binding";
import { canvasSignature, watchCanvasWrites } from "@/lib/browser/canvas-revision";

const MATERIAL_COLORS = [0xd6d4cf, 0xe6e4de, 0x9a9ea9, 0xd6d4cf, 0xd6d4cf, 0x707583];

function vehicleSurfaceHint(mesh: ParsedMesh) {
  const text = `${mesh.name} ${mesh.drawableName} ${mesh.materialName} ${mesh.textureName || ""} ${(mesh.textureNames || []).join(" ")}`.toLowerCase();
  const isGlass = /(glass|window|windscreen|windshield|parabrisa|vidro)/.test(text) || hasVehicleGlassShader(mesh);
  const isWheel = /(wheel|rim|roda|caliper|brake|freio|hub)/.test(text);
  const isTire = /(tire|tyre|pneu)/.test(text);
  const isBody = /(body|shell|door|hood|bonnet|roof|bumper|fender|trunk|quarter|carroceria|porta|cap[oô]|teto|lateral|para-?choque)/.test(text);
  return { isGlass, isWheel, isTire, isBody };
}

export type TextureOverride = { data: Uint8Array; width: number; height: number };
export type ModelPreviewPick = { faceIndex?: number; additive?: boolean; range?: boolean };
export type ModelPreviewCommand = {
  id: number;
  action: "focus" | "reset" | "front" | "rear" | "left" | "right" | "top" | "bottom";
};
export type ViewportQuality = "performance" | "balanced" | "high";

type StoredCameraState = {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  target: THREE.Vector3;
  zoom: number;
  lastCommandId: number;
};

export type ModelPreviewCameraMemory = {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  target: [number, number, number];
  zoom: number;
  lastCommandId: number;
};

export function ModelPreview({ meshes, textures, selectedIds, armoredIds, armorVisuals, selectedFaces, selectedFacesColor = 0xf2f0ea, removedFaces, tintFaces, hiddenIds, onPick, pickFirst, neutral = false, blenderSolid = false, framing = "default", wireframe = false, textureOverrides, uvOverrides, liveTextureCanvas, liveTextureName, liveTextureCanvases, liveTextureMeshIds, liveTextureFlipY = true, liveTextureUnlit = false, liveTextureRevision, textureDomain, autoRotate = false, xray = false, showGrid = true, showBoundingBoxes = false, showPivots = false, cameraCommand, cameraMemory, viewportQuality = "balanced", maxFps = 60, ambient = 1, showroom = false, mannequin = false, handReference = false, paintOn3d = false, onSurfaceUv, selectionTint = true }: { meshes: ParsedMesh[]; textures: ParsedTexture[]; selectedIds?: Set<string>; armoredIds?: Set<string>; armorVisuals?: Record<string, "original" | "light" | "dark">; selectedFaces?: Record<string, number[]>; selectedFacesColor?: number; removedFaces?: Record<string, number[]>; tintFaces?: Record<string, number[]>; hiddenIds?: Set<string>; onPick?: (id: string, hit?: ModelPreviewPick) => void; pickFirst?: (id: string, faceIndex: number) => boolean; neutral?: boolean; blenderSolid?: boolean; framing?: "default" | "vehicle" | "ped"; wireframe?: boolean; textureOverrides?: Record<string, TextureOverride>; uvOverrides?: Record<string, Float32Array>; liveTextureCanvas?: HTMLCanvasElement | null; liveTextureName?: string; liveTextureCanvases?: Record<string, HTMLCanvasElement>; liveTextureMeshIds?: Set<string>; liveTextureFlipY?: boolean; liveTextureUnlit?: boolean; liveTextureRevision?: number; textureDomain?: TextureDomain; autoRotate?: boolean; xray?: boolean; showGrid?: boolean; showBoundingBoxes?: boolean; showPivots?: boolean; cameraCommand?: ModelPreviewCommand; cameraMemory?: MutableRefObject<ModelPreviewCameraMemory | null>; viewportQuality?: ViewportQuality; maxFps?: 30 | 60 | 0; ambient?: number; showroom?: boolean; mannequin?: boolean; handReference?: boolean; paintOn3d?: boolean; onSurfaceUv?: (u: number, v: number, phase: "start" | "move" | "end", meshId?: string) => void; selectionTint?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const meshObjectsRef = useRef(new Map<string, THREE.Mesh>());
  const onPickRef = useRef(onPick);
  const pickFirstRef = useRef(pickFirst);
  pickFirstRef.current = pickFirst;
  const paintOn3dRef = useRef(paintOn3d);
  const onSurfaceUvRef = useRef(onSurfaceUv);
  const liveCanvasTexturesRef = useRef<THREE.CanvasTexture[]>([]);
  const selectionOverlaysRef = useRef<THREE.Mesh[]>([]);
  const selectionOutlineRef = useRef<THREE.Mesh[]>([]);
  const viewportHelpersRef = useRef<THREE.Object3D[]>([]);
  const gridHelperRef = useRef<THREE.GridHelper | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererDomRef = useRef<HTMLCanvasElement | null>(null);
  const previewContextRef = useRef<{ camera: THREE.PerspectiveCamera; controls: OrbitControls; group: THREE.Group; radius: number; initialPosition: THREE.Vector3; sceneRadius: number } | null>(null);
  const cameraStateRef = useRef<StoredCameraState | null>(null);
  const textureCacheRef = useRef(new Map<string, THREE.Texture>());
  const previousTextureOverridesRef = useRef<Record<string, TextureOverride>>({});
  const liveKeyRef = useRef<string>("");
  const selectedIdsRef = useRef(selectedIds);
  const lastCameraCommandIdRef = useRef(-1);
  const manualLiveTextureUpdates = liveTextureRevision !== undefined;
  const invalidatePreviewRef = useRef<() => void>(() => {});
  onPickRef.current = onPick;
  paintOn3dRef.current = paintOn3d;
  onSurfaceUvRef.current = onSurfaceUv;
  selectedIdsRef.current = selectedIds;

  const saveCameraState = useRef(() => {
    const ctx = previewContextRef.current;
    if (!ctx) return;
    cameraStateRef.current = {
      position: ctx.camera.position.clone(),
      quaternion: ctx.camera.quaternion.clone(),
      target: ctx.controls.target.clone(),
      zoom: ctx.camera.zoom,
      lastCommandId: lastCameraCommandIdRef.current,
    };
    if (cameraMemory) cameraMemory.current = {
      position: ctx.camera.position.toArray() as [number, number, number],
      quaternion: ctx.camera.quaternion.toArray() as [number, number, number, number],
      target: ctx.controls.target.toArray() as [number, number, number],
      zoom: ctx.camera.zoom,
      lastCommandId: lastCameraCommandIdRef.current,
    };
  });

  const restoreCameraState = useRef(() => {
    const ctx = previewContextRef.current;
    const external = cameraMemory?.current;
    const saved = external ? {
      position: new THREE.Vector3().fromArray(external.position),
      quaternion: new THREE.Quaternion().fromArray(external.quaternion),
      target: new THREE.Vector3().fromArray(external.target),
      zoom: external.zoom,
      lastCommandId: external.lastCommandId,
    } : cameraStateRef.current;
    if (!ctx || !saved) return false;
    ctx.camera.position.copy(saved.position);
    ctx.camera.quaternion.copy(saved.quaternion);
    ctx.camera.zoom = saved.zoom;
    ctx.camera.updateProjectionMatrix();
    ctx.controls.target.copy(saved.target);
    ctx.controls.update();
    lastCameraCommandIdRef.current = saved.lastCommandId;
    return true;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container || meshes.length === 0) return;

    saveCameraState.current();

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    if (blenderSolid) scene.background = new THREE.Color(0x2a2c31);
    const camera = new THREE.PerspectiveCamera(36, 1, 0.001, 10000);
    const renderer = new THREE.WebGLRenderer({ antialias: viewportQuality !== "performance", alpha: !blenderSolid, powerPreference: "high-performance" });
    const qualityRatio = viewportQuality === "performance" ? 1 : viewportQuality === "high" ? 2 : 1.5;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, meshes.length > 80 ? Math.min(1.15, qualityRatio) : qualityRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = blenderSolid ? 1.1 : showroom ? 1.18 : 1.28;
    container.appendChild(renderer.domElement);
    rendererDomRef.current = renderer.domElement;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.screenSpacePanning = true;

    scene.add(new THREE.HemisphereLight(0xfffdf7, blenderSolid ? 0x484b54 : showroom ? 0x161719 : 0x1d1f22, (blenderSolid ? 2.0 : showroom ? 2.45 : 2.85) * Math.max(0.15, ambient)));
    const key = new THREE.DirectionalLight(0xfffdf7, blenderSolid ? 2.5 : showroom ? 3.45 : 3.9);
    key.position.set(3, 5, 4);
    scene.add(key);
    const fill = new THREE.DirectionalLight(showroom ? 0xe4e2dd : 0xd1cfca, blenderSolid ? 1.0 : showroom ? 1.75 : 1.55);
    fill.position.set(-2.5, 3, 2.5);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(blenderSolid ? 0xe4e2dd : 0xd6d4cf, blenderSolid ? 1.25 : showroom ? 1.65 : 2.35);
    rim.position.set(-4, 1, -3);
    scene.add(rim);

    const group = new THREE.Group();
    const textureCache = new Map<string, THREE.Texture>();
    textureCacheRef.current = textureCache;
    const liveKey = textureKey(liveTextureName);
    liveKeyRef.current = liveKey || "";
    const liveCanvasTextures: THREE.CanvasTexture[] = [];
    const registerLiveCanvas = (keyName: string, canvas: HTMLCanvasElement) => {
      const key = textureKey(keyName);
      if (!key) return;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = liveTextureFlipY;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
      texture.userData.sourceKey = key;
      // findTexture() uses color-space-qualified cache keys. Register the live
      // canvas in that same namespace so the material actually consumes it.
      textureCache.set(key, texture);
      textureCache.set(`srgb:${key}`, texture);
      liveCanvasTextures.push(texture);
    };
    if (liveTextureCanvases) {
      for (const [keyName, canvas] of Object.entries(liveTextureCanvases)) registerLiveCanvas(keyName, canvas);
    }
    if (liveTextureCanvas && liveKey) registerLiveCanvas(liveKey, liveTextureCanvas);
    liveCanvasTexturesRef.current = liveCanvasTextures;
    const findTexture = (name?: string, colorSpace: "srgb" | "linear" = "srgb") => {
      if (!name) return undefined;
      const sourceKey = textureKey(name);
      const cacheKey = `${colorSpace}:${sourceKey}`;
      if (textureCache.has(cacheKey)) return textureCache.get(cacheKey);
      const override = textureOverrides?.[sourceKey];
      const source = textures.find((item) => textureKey(item.name) === sourceKey);
      if (!override && !source) return undefined;
      try {
        const rgba = override?.data || decodeTexture(source!);
        const width = override?.width || source!.width;
        const height = override?.height || source!.height;
        const textureBytes = new Uint8Array(new ArrayBuffer(rgba.byteLength));
        textureBytes.set(rgba);
        const texture = new THREE.DataTexture(textureBytes, width, height, THREE.RGBAFormat);
        texture.userData.sourceKey = sourceKey;
        texture.colorSpace = colorSpace === "srgb" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        // Ped drawables use the native RAGE/DirectX V convention. Their decoded
        // YTD pixels already share Canvas top-origin coordinates, so flipping the
        // upload would vertically invert the texture relative to the real Ped UV.
        // Keep the legacy flip for the other tools to avoid changing their output.
        texture.flipY = textureDomain === "ped" ? false : true;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.generateMipmaps = true;
        texture.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
        texture.needsUpdate = true;
        textureCache.set(cacheKey, texture);
        return texture;
      } catch {
        return undefined;
      }
    };

    const buildMeshSkeleton = (mesh: ParsedMesh) => {
      const parsed = mesh.skeleton;
      if (!mesh.skinned || !parsed || !mesh.blendWeights || !mesh.blendIndices) return null;
      const vertexCount = mesh.positions.length / 3;
      if (mesh.blendWeights.length !== vertexCount * 4 || mesh.blendIndices.length !== vertexCount * 4) return null;
      const bones = parsed.bones.map((source) => {
        const bone = new THREE.Bone();
        bone.name = source.name;
        bone.position.fromArray(source.translation);
        bone.quaternion.fromArray(source.rotation).normalize();
        bone.scale.fromArray(source.scale);
        bone.userData.rageBoneId = source.id;
        bone.userData.rageBoneIndex = source.index;
        return bone;
      });
      const roots: THREE.Bone[] = [];
      parsed.bones.forEach((source, boneIndex) => {
        const bone = bones[boneIndex];
        if (source.parentIndex >= 0 && source.parentIndex < bones.length && source.parentIndex !== boneIndex) bones[source.parentIndex].add(bone);
        else roots.push(bone);
      });
      return { bones, roots, skeleton: new THREE.Skeleton(bones) };
    };

    const raycastMeshes: THREE.Mesh[] = [];
    meshes.forEach((mesh, index) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
      geometry.setAttribute("uv", new THREE.BufferAttribute(uvOverrides?.[mesh.id] || mesh.uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      if (mesh.normals) geometry.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
      else geometry.computeVertexNormals();
      if (mesh.skinned && mesh.blendWeights && mesh.blendIndices) {
        geometry.setAttribute("skinWeight", new THREE.BufferAttribute(mesh.blendWeights, 4));
        geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(mesh.blendIndices, 4));
      }
      geometry.computeBoundingSphere();
      const textureCandidates = [mesh.materialName, mesh.textureName, ...(mesh.textureNames || [])].filter((name): name is string => Boolean(name));
      const pedSlots = textureDomain === "ped" ? pedTextureSlotsForMesh(mesh, textures) : undefined;
      const resolvedName = textureDomain ? resolveMeshTexture(mesh, textures, textureDomain)?.name : undefined;
      const diffuseName = pedSlots?.diffuse?.name || resolvedName || mesh.textureName || textureCandidates[0];
      const referencesLive = Boolean(liveKey) && (liveTextureMeshIds?.has(mesh.id) || [diffuseName, ...textureCandidates].some((name) => textureKey(name) === liveKey));
      const displayTextureName = referencesLive && liveTextureName ? liveTextureName : diffuseName;
      const diffuseSource = textures.find((item) => textureKey(item.name) === textureKey(displayTextureName));
      const map = neutral || blenderSolid ? undefined : findTexture(displayTextureName, "srgb");
      const normalMap = textureDomain === "ped" && !neutral && !blenderSolid ? findTexture(pedSlots?.normal?.name, "linear") : undefined;
      const specularMap = textureDomain === "ped" && !neutral && !blenderSolid ? findTexture(pedSlots?.specular?.name, "linear") : undefined;
      const surface = textureDomain === "vehicle" ? vehicleSurfaceHint(mesh) : { isGlass: false, isWheel: false, isTire: false, isBody: false };
      const mapLooksPlaceholder = diffuseSource ? (diffuseSource.width <= 16 || diffuseSource.height <= 16 || /(^blank$|placeholder|dummy|default)/i.test(diffuseSource.name)) : false;
      const baseColor = blenderSolid ? 0x9599a4 : neutral ? 0xaeb2bf : (map && !mapLooksPlaceholder ? 0xfffdf7 : MATERIAL_COLORS[index % MATERIAL_COLORS.length]);
      const material = referencesLive && liveTextureUnlit && map
        ? new THREE.MeshBasicMaterial({ color: 0xfffdf7, map, side: textureDomain === "ped" ? THREE.FrontSide : THREE.DoubleSide, wireframe, transparent: xray, opacity: xray ? 0.34 : 1, depthWrite: !xray })
        : textureDomain === "ped"
          ? new THREE.MeshPhongMaterial({
              color: baseColor,
              map: map || null,
              normalMap: normalMap || null,
              specularMap: specularMap || null,
              specular: specularMap ? new THREE.Color(0xfffdf7) : new THREE.Color(0x2d2f35),
              shininess: specularMap ? 58 : 22,
              side: THREE.FrontSide,
              wireframe,
              transparent: xray,
              opacity: xray ? 0.34 : 1,
              depthWrite: !xray,
            })
          : surface.isGlass
            ? new THREE.MeshPhysicalMaterial({
                color: map && !mapLooksPlaceholder ? 0xfffdf7 : 0xd2d1cb,
                map: mapLooksPlaceholder ? null : (map || null),
                metalness: 0,
                roughness: 0.12,
                transmission: 0.72,
                transparent: true,
                opacity: xray ? 0.24 : 0.4,
                clearcoat: 1,
                clearcoatRoughness: 0.08,
                side: THREE.DoubleSide,
                wireframe,
                depthWrite: false,
              })
            : surface.isTire
              ? new THREE.MeshStandardMaterial({
                  color: 0x191a1d,
                  map: null,
                  metalness: 0.06,
                  roughness: 0.92,
                  side: THREE.DoubleSide,
                  wireframe,
                  transparent: xray,
                  opacity: xray ? 0.34 : 1,
                  depthWrite: !xray,
                })
              : surface.isWheel
                ? new THREE.MeshStandardMaterial({
                    color: 0x9ca0ac,
                    map: mapLooksPlaceholder ? null : (map || null),
                    metalness: 0.86,
                    roughness: 0.28,
                    side: THREE.DoubleSide,
                    wireframe,
                    transparent: xray,
                    opacity: xray ? 0.34 : 1,
                    depthWrite: !xray,
                  })
                : showroom && surface.isBody
                  ? new THREE.MeshPhysicalMaterial({
                      color: baseColor,
                      map: mapLooksPlaceholder ? null : (map || null),
                      metalness: 0.16,
                      roughness: 0.38,
                      clearcoat: 0.82,
                      clearcoatRoughness: 0.16,
                      side: THREE.DoubleSide,
                      wireframe,
                      transparent: xray,
                      opacity: xray ? 0.34 : 1,
                      depthWrite: !xray,
                    })
                  : new THREE.MeshStandardMaterial({
                      color: baseColor,
                      map: mapLooksPlaceholder && !surface.isBody ? null : (map || null),
                      metalness: blenderSolid ? 0.0 : neutral ? 0.03 : 0.12,
                      roughness: blenderSolid ? 0.64 : neutral ? 0.86 : 0.58,
                      side: THREE.DoubleSide,
                      wireframe,
                      transparent: xray,
                      opacity: xray ? 0.34 : 1,
                      depthWrite: !xray,
                    });
      const skeletonBuild = buildMeshSkeleton(mesh);
      const object: THREE.Mesh = skeletonBuild
        ? new THREE.SkinnedMesh(geometry, material)
        : new THREE.Mesh(geometry, material);
      if (object instanceof THREE.SkinnedMesh && skeletonBuild) {
        for (const root of skeletonBuild.roots) object.add(root);
        object.updateMatrixWorld(true);
        skeletonBuild.skeleton.calculateInverses();
        object.bind(skeletonBuild.skeleton, new THREE.Matrix4().identity());
        object.normalizeSkinWeights();
        object.userData.skeletonBoneCount = skeletonBuild.bones.length;
      }
      object.userData.meshId = mesh.id;
      object.userData.textureKey = textureKey(displayTextureName);
      object.userData.textureSlots = pedSlots ? { diffuse: textureKey(pedSlots.diffuse?.name), normal: textureKey(pedSlots.normal?.name), specular: textureKey(pedSlots.specular?.name), emissive: textureKey(pedSlots.emissive?.name), detail: textureKey(pedSlots.detail?.name) } : undefined;
      object.userData.baseColor = baseColor;
      group.add(object);
      raycastMeshes.push(object);
      meshObjectsRef.current.set(mesh.id, object);
    });
    if (framing === "vehicle" || framing === "ped") {
      group.rotation.x = -Math.PI / 2;
      group.updateMatrixWorld(true);
    }
    scene.add(group);

    if (mannequin) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x616572, transparent: true, opacity: 0.24, roughness: 1, depthWrite: false });
      const mannequinGroup = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.62, 5, 12), mat); torso.position.y = 1.18; torso.scale.x = 1.38; mannequinGroup.add(torso);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 18, 14), mat); head.position.y = 1.78; mannequinGroup.add(head);
      const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.28, 4, 10), mat); pelvis.position.y = 0.70; pelvis.scale.x = 1.25; mannequinGroup.add(pelvis);
      for (const side of [-1, 1]) {
        const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.62, 4, 8), mat); arm.position.set(side * 0.38, 1.15, 0); arm.rotation.z = side * -0.08; mannequinGroup.add(arm);
        const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.76, 4, 8), mat); leg.position.set(side * 0.13, 0.12, 0); mannequinGroup.add(leg);
      }
      scene.add(mannequinGroup);
    }

    const bounds = new THREE.Box3().setFromObject(group);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    if (handReference) {
      const span = Math.max(size.x, size.y, size.z, 0.4);
      const skin = new THREE.MeshStandardMaterial({ color: 0xd6d4cf, transparent: true, opacity: 0.32, roughness: 1, depthWrite: false });
      const hands = new THREE.Group();
      for (const side of [-1, 1]) {
        const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(span * 0.045, span * 0.32, 4, 8), skin);
        forearm.position.set(center.x + side * span * 0.28, center.y - span * 0.08, center.z + span * 0.06);
        forearm.rotation.z = side * 0.88;
        hands.add(forearm);
        const palm = new THREE.Mesh(new THREE.SphereGeometry(span * 0.075, 12, 10), skin);
        palm.position.set(center.x + side * span * 0.09, center.y, center.z);
        palm.scale.set(1.25, 0.7, 0.85);
        hands.add(palm);
      }
      scene.add(hands);
    }
    group.position.sub(center);
    const maxDimension = Math.max(size.x, size.y, size.z, 0.1);
    const radius = framing === "vehicle" ? maxDimension * 0.62 : Math.max(size.length() * 0.5, 0.1);
    camera.near = Math.max(radius / 1000, 0.001);
    camera.far = Math.max(radius * 100, 100);
    const sceneRadius = radius * 4;
    if (framing === "vehicle") camera.position.set(radius * 1.48, radius * 0.82, radius * 1.62);
    else camera.position.set(radius * 1.65, radius * 0.9, radius * 1.65);
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    controls.update();
    const initialPosition = camera.position.clone();

    const grid = new THREE.GridHelper(sceneRadius, 18, blenderSolid ? 0x646875 : 0x3c3f47, blenderSolid ? 0x40424a : 0x27292e);
    grid.position.y = -Math.max(size.y / 2, 0.01);
    grid.visible = showGrid;
    scene.add(grid);
    gridHelperRef.current = grid;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pressedAt: [number, number] | null = null;
    const rememberPress = (event: PointerEvent) => { pressedAt = [event.clientX, event.clientY]; };
    const handlePick = (event: PointerEvent) => {
      if (paintOn3dRef.current || !onPickRef.current) return;
      // Turning the camera also ends in a click. Only a still press picks something.
      if (pressedAt && Math.hypot(event.clientX - pressedAt[0], event.clientY - pressedAt[1]) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(raycastMeshes.filter((item) => item.visible), false);
      // A wiper, a trim or an inner layer right in front of the wanted surface must not steal the click.
      const wanted = pickFirstRef.current && hits.find((item) => item.distance - hits[0].distance < 0.25 && typeof item.faceIndex === "number" && pickFirstRef.current!(item.object.userData.meshId, item.faceIndex));
      const hit = wanted || hits[0];
      const id = hit?.object.userData.meshId;
      if (typeof id === "string") onPickRef.current?.(id, { faceIndex: typeof hit?.faceIndex === "number" ? hit.faceIndex : undefined, additive: event.ctrlKey || event.metaKey, range: event.shiftKey });
    };
    renderer.domElement.addEventListener("pointerdown", rememberPress, true);
    renderer.domElement.addEventListener("click", handlePick);

    let drawingOnSurface = false;
    let lastSurface: { u: number; v: number; id?: string } | null = null;
    const surfaceHit = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(raycastMeshes.filter((item) => item.visible), false).find((item) => {
        if (!item.uv) return false;
        if (!liveKey) return true;
        return item.object.userData.textureKey === liveKey;
      });
      if (!hit?.uv) return null;
      const id = typeof hit.object.userData.meshId === "string" ? hit.object.userData.meshId : undefined;
      return { u: hit.uv.x, v: hit.uv.y, id };
    };
    const surfaceDown = (event: PointerEvent) => {
      if (!paintOn3dRef.current || !onSurfaceUvRef.current) return;
      const hit = surfaceHit(event); if (!hit) return;
      drawingOnSurface = true; lastSurface = hit; controls.enabled = false;
      renderer.domElement.setPointerCapture?.(event.pointerId);
      onSurfaceUvRef.current(hit.u, hit.v, "start", hit.id);
      event.preventDefault(); event.stopPropagation();
    };
    const surfaceMove = (event: PointerEvent) => {
      if (!drawingOnSurface || !paintOn3dRef.current || !onSurfaceUvRef.current) return;
      const hit = surfaceHit(event); if (!hit) return; lastSurface = hit;
      onSurfaceUvRef.current(hit.u, hit.v, "move", hit.id); event.preventDefault(); event.stopPropagation();
    };
    const surfaceUp = (event: PointerEvent) => {
      if (!drawingOnSurface) return; drawingOnSurface = false; controls.enabled = true;
      const hit = surfaceHit(event) || lastSurface; if (hit) onSurfaceUvRef.current?.(hit.u, hit.v, "end", hit.id); lastSurface = null;
      if (renderer.domElement.hasPointerCapture?.(event.pointerId)) renderer.domElement.releasePointerCapture?.(event.pointerId);
      event.preventDefault(); event.stopPropagation();
    };
    renderer.domElement.addEventListener("pointerdown", surfaceDown, { capture: true, passive: false });
    renderer.domElement.addEventListener("pointermove", surfaceMove, { capture: true, passive: false });
    renderer.domElement.addEventListener("pointerup", surfaceUp, { capture: true, passive: false });
    renderer.domElement.addEventListener("pointercancel", surfaceUp, { capture: true, passive: false });

    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      if (!width || !height) return;
      invalidatePreviewRef.current();
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const totalTriangles = meshes.reduce((sum, mesh) => sum + Math.floor(mesh.indices.length / 3), 0);
    const weakCpu = typeof navigator !== "undefined" && navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 6;
    const requestedFps = maxFps === 0 ? 120 : maxFps;
    const adaptiveFps = totalTriangles > 900_000 || meshes.length > 110 || weakCpu || viewportQuality === "performance" ? Math.min(30, requestedFps) : requestedFps;
    const targetFrameMs = 1000 / Math.max(1, adaptiveFps);
    previewContextRef.current = { camera, controls, group, radius, initialPosition, sceneRadius };
    let previewVisible = true;
    const visibilityObserver = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((entries) => {
      previewVisible = entries[0]?.isIntersecting ?? true;
    }, { threshold: 0.01 }) : null;
    visibilityObserver?.observe(container);

    let frame = 0;
    let lastRenderAt = 0;
    // On-demand rendering: keep the rAF loop alive for timing, but only touch the
    // GPU when the camera, controls, live skin canvas or React props changed.
    watchCanvasWrites();
    let dirty = true;
    invalidatePreviewRef.current = () => { dirty = true; };
    const onControlsChange = () => { dirty = true; };
    controls.addEventListener("change", onControlsChange);
    const liveCanvases: HTMLCanvasElement[] = [];
    if (liveTextureCanvas) liveCanvases.push(liveTextureCanvas);
    if (liveTextureCanvases) liveCanvases.push(...Object.values(liveTextureCanvases));
    let lastLiveSignature = liveCanvases.map((canvas) => canvasSignature(canvas)).join("|");
    const render = (now = 0) => {
      frame = requestAnimationFrame(render);
      if (!previewVisible || document.hidden) { dirty = true; return; }
      if (now - lastRenderAt < targetFrameMs) return;
      const liveSignature = liveCanvases.map((canvas) => canvasSignature(canvas)).join("|");
      if (liveSignature !== lastLiveSignature) {
        lastLiveSignature = liveSignature;
        dirty = true;
        liveCanvasTextures.forEach((texture) => { texture.needsUpdate = true; });
      }
      if (controls.update()) dirty = true;
      if (autoRotate) dirty = true;
      if (!dirty) return;
      dirty = false;
      lastRenderAt = now;
      if (autoRotate) group.rotation.y += targetFrameMs * 0.00017;
      renderer.domElement.style.cursor = paintOn3dRef.current ? "crosshair" : "grab";
      renderer.domElement.style.touchAction = paintOn3dRef.current ? "none" : "auto";
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(render);

    const restored = restoreCameraState.current();
    if (!restored) {
      saveCameraState.current();
    }

    return () => {
      saveCameraState.current();
      cancelAnimationFrame(frame);
      observer.disconnect();
      visibilityObserver?.disconnect();
      controls.removeEventListener("change", onControlsChange);
      invalidatePreviewRef.current = () => {};
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", rememberPress, true);
      renderer.domElement.removeEventListener("click", handlePick);
      renderer.domElement.removeEventListener("pointerdown", surfaceDown, true);
      renderer.domElement.removeEventListener("pointermove", surfaceMove, true);
      renderer.domElement.removeEventListener("pointerup", surfaceUp, true);
      renderer.domElement.removeEventListener("pointercancel", surfaceUp, true);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
          else object.material.dispose();
        }
      });
      textureCache.forEach((texture) => texture.dispose());
      liveCanvasTexturesRef.current = [];
      previewContextRef.current = null;
      sceneRef.current = null;
      meshObjectsRef.current.clear();
      viewportHelpersRef.current = [];
      selectionOverlaysRef.current = [];
      selectionOutlineRef.current = [];
      gridHelperRef.current = null;
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [meshes, textures, neutral, blenderSolid, framing, textureDomain, autoRotate, viewportQuality, maxFps, ambient, showroom, mannequin, handReference, liveTextureCanvas, liveTextureName, liveTextureCanvases, liveTextureMeshIds, liveTextureFlipY, liveTextureUnlit, manualLiveTextureUpdates, cameraMemory]);

  useEffect(() => {
    invalidatePreviewRef.current();
  });

  useEffect(() => {
    saveCameraState.current();
  }, [selectedIds, hiddenIds, armoredIds, armorVisuals, wireframe, xray, selectedFaces, showGrid, showBoundingBoxes, showPivots, cameraCommand]);

  useEffect(() => {
    // UV edits update only the BufferGeometry attribute. The scene, camera and
    // material graph stay alive while the user drags an island.
    meshObjectsRef.current.forEach((object, meshId) => {
      const next = uvOverrides?.[meshId];
      if (!next) return;
      const current = object.geometry.getAttribute("uv");
      if (current instanceof THREE.BufferAttribute && current.count === next.length / 2) {
        current.array.set(next);
        current.needsUpdate = true;
      } else {
        object.geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(next), 2));
      }
    });
  }, [uvOverrides]);

  useEffect(() => {
    // Texture replacement is a GPU-level update. Do not tear down the scene,
    // OrbitControls or camera just because one YTD surface changed. Track keys
    // so Undo/Restore can also put the ORIGINAL decoded YTD pixels back.
    const previous = previousTextureOverridesRef.current;
    const next = textureOverrides || {};
    const changed = new Set([...Object.keys(previous), ...Object.keys(next)].filter((key) => {
      const a = previous[key];
      const b = next[key];
      return a?.data !== b?.data || a?.width !== b?.width || a?.height !== b?.height;
    }));
    if (changed.size) {
      textureCacheRef.current.forEach((texture) => {
        const sourceKey = typeof texture.userData.sourceKey === "string" ? texture.userData.sourceKey : "";
        if (!sourceKey || !changed.has(sourceKey)) return;
        const override = next[sourceKey];
        const source = textures.find((item) => textureKey(item.name) === sourceKey);
        if (!override && !source) return;
        try {
          const rgba = override?.data || decodeTexture(source!);
          const width = override?.width || source!.width;
          const height = override?.height || source!.height;
          const bytes = new Uint8Array(new ArrayBuffer(rgba.byteLength));
          bytes.set(rgba);
          texture.image = { data: bytes, width, height };
          texture.needsUpdate = true;
        } catch {
          // Preserve the last valid GPU texture if the original cannot be decoded.
        }
      });
    }
    previousTextureOverridesRef.current = next;
  }, [textureOverrides, textures]);

  useEffect(() => {
    if (liveTextureRevision === undefined) return;
    liveCanvasTexturesRef.current.forEach((texture) => { texture.needsUpdate = true; });
  }, [liveTextureRevision]);

  useEffect(() => {
    meshObjectsRef.current.forEach((object, id) => {
      object.visible = !(hiddenIds?.has(id) ?? false);
      const material = object.material;
      if (!(material instanceof THREE.MeshStandardMaterial) && !(material instanceof THREE.MeshPhongMaterial) && !(material instanceof THREE.MeshBasicMaterial)) return;
      material.wireframe = wireframe;
      material.transparent = xray;
      material.opacity = xray ? 0.34 : 1;
      if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshPhongMaterial) {
        material.depthWrite = !xray;
      }
      const selected = (selectedIds?.has(id) ?? false) && selectionTint;
      const armored = armoredIds?.has(id) ?? false;
      const armorVisual = armorVisuals?.[id] ?? (armored ? "original" : undefined);
      const baseColor = Number(object.userData.baseColor ?? 0xfffdf7);
      const armoredColor = armorVisual === "dark" ? 0x4e515b : armorVisual === "light" ? 0xcac9c4 : baseColor;
      material.color.setHex(selected ? (blenderSolid ? 0xd6d4cf : neutral ? 0xcbc9c4 : 0xd6d4cf) : armoredColor);
      if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshPhongMaterial) {
        material.emissive.setHex(selected ? (blenderSolid ? 0x1a1b1e : neutral ? 0x2b2d32 : 0x17181b) : armorVisual ? 0x2c2e33 : 0x000000);
        material.emissiveIntensity = selected ? (blenderSolid ? 0.7 : neutral ? 0.42 : 0.85) : armorVisual ? (armorVisual === "original" ? 0.12 : 0.3) : 0;
      }
      material.needsUpdate = true;
    });
  }, [selectedIds, armoredIds, armorVisuals, hiddenIds, neutral, blenderSolid, wireframe, xray, selectionTint]);

  useEffect(() => {
    for (const outline of selectionOutlineRef.current) {
      outline.parent?.remove(outline);
      if (Array.isArray(outline.material)) outline.material.forEach((material) => material.dispose());
      else outline.material.dispose();
    }
    selectionOutlineRef.current = [];
    if (!selectedIds?.size) return;
    selectedIds.forEach((id) => {
      const base = meshObjectsRef.current.get(id);
      if (!base || !base.visible) return;
      const material = new THREE.MeshBasicMaterial({ color: 0xd6d4cf, side: THREE.BackSide, transparent: true, opacity: 0.85, depthWrite: false });
      const outline = new THREE.Mesh(base.geometry, material);
      outline.scale.setScalar(1.006);
      outline.renderOrder = 18;
      outline.raycast = () => undefined;
      base.add(outline);
      selectionOutlineRef.current.push(outline);
    });
    return () => {
      for (const outline of selectionOutlineRef.current) {
        outline.parent?.remove(outline);
        if (Array.isArray(outline.material)) outline.material.forEach((material) => material.dispose());
        else outline.material.dispose();
      }
      selectionOutlineRef.current = [];
    };
  }, [selectedIds, meshes, blenderSolid, wireframe, xray]);

  useEffect(() => {
    const scene = sceneRef.current;
    const ctx = previewContextRef.current;
    if (!scene) return;
    for (const helper of viewportHelpersRef.current) helper.parent?.remove(helper);
    viewportHelpersRef.current = [];
    if (!showBoundingBoxes && !showPivots) return;
    meshObjectsRef.current.forEach((object, id) => {
      if (!object.visible || (selectedIds?.size && !selectedIds.has(id))) return;
      if (showBoundingBoxes) {
        const helper = new THREE.BoxHelper(object, selectedIds?.has(id) ? 0xd6d4cf : 0x595d68);
        helper.raycast = () => undefined;
        scene.add(helper); viewportHelpersRef.current.push(helper);
      }
      if (showPivots) {
        const helper = new THREE.AxesHelper(0.16);
        object.add(helper); viewportHelpersRef.current.push(helper);
      }
    });
    if (ctx && showGrid) {
      // grid already exists in scene; ensure its visibility is correct
    }
    return () => {
      for (const helper of viewportHelpersRef.current) {
        helper.parent?.remove(helper);
        if (helper instanceof THREE.BoxHelper) { helper.geometry.dispose(); helper.material.dispose(); }
        else if (helper instanceof THREE.AxesHelper) {
          helper.geometry.dispose();
          if (Array.isArray(helper.material)) helper.material.forEach((material) => material.dispose());
          else helper.material.dispose();
        }
      }
      viewportHelpersRef.current = [];
    };
  }, [showBoundingBoxes, showPivots, selectedIds, hiddenIds, meshes, blenderSolid, wireframe, xray]);

  useEffect(() => {
    if (gridHelperRef.current) gridHelperRef.current.visible = showGrid;
  }, [showGrid]);

  useEffect(() => {
    if (!cameraCommand) return;
    if (cameraCommand.id <= lastCameraCommandIdRef.current) return;
    const context = previewContextRef.current;
    if (!context) return;
    saveCameraState.current();
    const { camera, controls, radius } = context;
    const target = new THREE.Vector3(0, 0, 0);
    const currentSelection = selectedIdsRef.current;
    if (cameraCommand.action === "focus" && currentSelection?.size) {
      const box = new THREE.Box3();
      currentSelection.forEach((id) => { const object = meshObjectsRef.current.get(id); if (object?.visible) box.expandByObject(object); });
      if (!box.isEmpty()) box.getCenter(target);
    }
    controls.target.copy(target);
    const distance = radius * 2.35;
    const positions: Partial<Record<ModelPreviewCommand["action"], [number, number, number]>> = {
      front: [0, 0, distance], rear: [0, 0, -distance], left: [-distance, 0, 0], right: [distance, 0, 0], top: [0, distance, 0.001], bottom: [0, -distance, 0.001],
    };
    if (cameraCommand.action === "reset") camera.position.copy(context.initialPosition);
    else if (cameraCommand.action === "focus") {
      const direction = camera.position.clone().sub(controls.target).normalize();
      camera.position.copy(target).add(direction.multiplyScalar(distance * 0.72));
    } else {
      const position = positions[cameraCommand.action];
      if (position) camera.position.set(target.x + position[0], target.y + position[1], target.z + position[2]);
    }
    camera.lookAt(target); controls.update();
    lastCameraCommandIdRef.current = cameraCommand.id;
    saveCameraState.current();
  }, [cameraCommand]);

  useEffect(() => {
    for (const overlay of selectionOverlaysRef.current) {
      overlay.parent?.remove(overlay);
      overlay.geometry.dispose();
      if (Array.isArray(overlay.material)) overlay.material.forEach((material) => material.dispose());
      else overlay.material.dispose();
    }
    selectionOverlaysRef.current = [];
    // Removed islands collapse to a point: they stop drawing and stop taking clicks, and face numbers stay the same.
    for (const [meshId, base] of meshObjectsRef.current) {
      const index = base.geometry.index; if (!index) continue;
      const faces = removedFaces?.[meshId], kept = base.userData.fullIndex as ArrayLike<number> | undefined;
      if (!faces?.length && !kept) continue;
      const full = kept || (base.userData.fullIndex = index.array.slice());
      const next = Uint32Array.from(full);
      for (const face of faces || []) { next[face * 3 + 1] = next[face * 3]; next[face * 3 + 2] = next[face * 3]; }
      base.geometry.setIndex(new THREE.BufferAttribute(next, 1));
    }
    const layers = [...Object.entries(tintFaces || {}).map((e) => [...e, 0x46484d] as const), ...Object.entries(selectedFaces || {}).map((e) => [...e, selectedFacesColor] as const)];
    if (!layers.length) return;

    for (const [meshId, faces, color] of layers) {
      if (!faces?.length || selectedIds?.has(meshId)) continue;
      const base = meshObjectsRef.current.get(meshId);
      if (!base) continue;
      const sourceGeometry = base.geometry;
      const position = sourceGeometry.getAttribute("position");
      const index = sourceGeometry.index;
      if (!(position instanceof THREE.BufferAttribute) || !index) continue;

      const cappedFaces = faces.length > 120_000 ? faces.slice(0, 120_000) : faces;
      const vertices = new Float32Array(cappedFaces.length * 9);
      let offset = 0;
      for (const face of cappedFaces) {
        const baseIndex = face * 3;
        if (baseIndex + 2 >= index.count) continue;
        for (let corner = 0; corner < 3; corner += 1) {
          const vertexIndex = index.getX(baseIndex + corner);
          vertices[offset++] = position.getX(vertexIndex);
          vertices[offset++] = position.getY(vertexIndex);
          vertices[offset++] = position.getZ(vertexIndex);
        }
      }
      if (!offset) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(offset === vertices.length ? vertices : vertices.slice(0, offset), 3));
      const material = new THREE.MeshBasicMaterial({
        color,
        toneMapped: false,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const overlay = new THREE.Mesh(geometry, material);
      overlay.renderOrder = 20;
      overlay.raycast = () => undefined;
      base.add(overlay);
      selectionOverlaysRef.current.push(overlay);
    }

    return () => {
      for (const overlay of selectionOverlaysRef.current) {
        overlay.parent?.remove(overlay);
        overlay.geometry.dispose();
        if (Array.isArray(overlay.material)) overlay.material.forEach((material) => material.dispose());
        else overlay.material.dispose();
      }
      selectionOverlaysRef.current = [];
    };
  }, [selectedFaces, selectedFacesColor, removedFaces, tintFaces, selectedIds, meshes]);

  return <div className="model-preview" ref={containerRef} aria-label="Prévia 3D do modelo" />;
}
