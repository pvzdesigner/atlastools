import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { saveUploadedFiles } from "@/lib/browser/upload-library";

export type BrowserModelKind = "obj" | "fbx" | "glb" | "gltf";
export type BrowserModelStats = {
  meshes: number;
  vertices: number;
  triangles: number;
  materials: number;
  bounds: { width: number; height: number; depth: number };
};
export type BrowserLoadedModel = BrowserModelStats & {
  object: THREE.Object3D;
  sourceFile: File;
  sourceFiles: File[];
  kind: BrowserModelKind;
};

export function fileExt(name: string) {
  return name.toLowerCase().split(".").pop() || "";
}

export function cloneMaterial(material: THREE.Material) {
  const clone = material.clone();
  if (clone instanceof THREE.MeshStandardMaterial || clone instanceof THREE.MeshPhysicalMaterial) {
    clone.side = THREE.DoubleSide;
    clone.needsUpdate = true;
  }
  return clone;
}

export function deepCloneModel(source: THREE.Object3D) {
  const root = source.clone(true);
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry = node.geometry.clone();
    if (Array.isArray(node.material)) node.material = node.material.map(cloneMaterial);
    else if (node.material) node.material = cloneMaterial(node.material);
    else node.material = new THREE.MeshStandardMaterial({ color: 0xd8dde0, roughness: 0.75, side: THREE.DoubleSide });
  });
  return root;
}

export function disposeModel(root: THREE.Object3D) {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshPhysicalMaterial) {
        material.map?.dispose();
        material.normalMap?.dispose();
        material.roughnessMap?.dispose();
        material.metalnessMap?.dispose();
        material.emissiveMap?.dispose();
      }
      material.dispose();
    }
  });
}

export function browserModelStats(object: THREE.Object3D): BrowserModelStats {
  let meshes = 0;
  let vertices = 0;
  let triangles = 0;
  const materialSet = new Set<string>();
  object.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    meshes += 1;
    const position = node.geometry.getAttribute("position");
    vertices += position?.count || 0;
    triangles += node.geometry.index ? Math.floor(node.geometry.index.count / 3) : Math.floor((position?.count || 0) / 3);
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) materialSet.add(material.uuid);
  });
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  return { meshes, vertices, triangles, materials: materialSet.size, bounds: { width: size.x, height: size.y, depth: size.z } };
}

function centerAndGround(object: THREE.Object3D) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error("O modelo não contém geometria 3D renderizável.");
  const center = box.getCenter(new THREE.Vector3());
  object.position.add(new THREE.Vector3(-center.x, -box.min.y, -center.z));
  object.updateMatrixWorld(true);
  return object;
}

export async function loadBrowserModel(files: File[]): Promise<BrowserLoadedModel> {
  void saveUploadedFiles(files, "model").catch(() => undefined);
  const primary = files.find((file) => ["glb", "gltf", "fbx", "obj"].includes(fileExt(file.name)));
  if (!primary) throw new Error("Envie OBJ, FBX, GLB ou GLTF. Para OBJ/GLTF, envie também MTL/BIN/texturas quando existirem.");
  const kind = fileExt(primary.name) as BrowserModelKind;
  const manager = new THREE.LoadingManager();
  const urls = new Map<string, string>();
  for (const file of files) {
    const url = URL.createObjectURL(file);
    urls.set(file.name.toLowerCase(), url);
    urls.set(file.name.replace(/^.*[\\/]/, "").toLowerCase(), url);
  }
  manager.setURLModifier((input) => {
    let decoded = input;
    try { decoded = decodeURIComponent(input); } catch {}
    const base = decoded.split(/[?#]/)[0].replace(/^.*[\\/]/, "").toLowerCase();
    return urls.get(base) || urls.get(decoded.toLowerCase()) || input;
  });

  try {
    let object: THREE.Object3D;
    if (kind === "obj") {
      const loader = new OBJLoader(manager);
      const mtl = files.find((file) => fileExt(file.name) === "mtl");
      if (mtl) {
        const creator = new MTLLoader(manager).parse(await mtl.text(), "");
        creator.preload();
        loader.setMaterials(creator);
      }
      object = loader.parse(await primary.text());
    } else if (kind === "fbx") {
      object = new FBXLoader(manager).parse(await primary.arrayBuffer(), "");
    } else {
      const loader = new GLTFLoader(manager);
      const data = kind === "gltf" ? await primary.text() : await primary.arrayBuffer();
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => loader.parse(data, "", resolve, reject));
      object = gltf.scene;
    }
    centerAndGround(object);
    object.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (!node.geometry.getAttribute("normal")) node.geometry.computeVertexNormals();
      if (Array.isArray(node.material)) node.material = node.material.map(cloneMaterial);
      else if (node.material) node.material = cloneMaterial(node.material);
    });
    return { object, sourceFile: primary, sourceFiles: files, kind, ...browserModelStats(object) };
  } finally {
    window.setTimeout(() => urls.forEach((url) => URL.revokeObjectURL(url)), 20_000);
  }
}

export function safeAssetName(value: string, prefix = "prop") {
  const clean = value.toLowerCase().replace(/\.[^.]+$/, "").replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  const base = clean || "atlas_asset";
  return (base.startsWith(`${prefix}_`) ? base : `${prefix}_${base}`).slice(0, 56);
}
