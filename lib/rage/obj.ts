import { Mesh } from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import type { ParsedAsset, ParsedMesh } from "./types";

/** OBJ runs inside the existing parser worker; original UV coordinates are kept. */
export function parseObjAsset(fileName: string, bytes: Uint8Array): ParsedAsset {
  const root = new OBJLoader().parse(new TextDecoder().decode(bytes));
  const meshes: ParsedMesh[] = [];
  const warnings: string[] = [];
  root.updateMatrixWorld(true);
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld);
    const position = geometry.getAttribute("position");
    if (!position || position.count < 3) { geometry.dispose(); return; }
    if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
    const normal = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: geometry.index?.count ?? position.count, materialIndex: 0 }];
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const extents = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z];
    const axes = [0, 1, 2].sort((a, b) => extents[b] - extents[a]);
    const mins = [box.min.x, box.min.y, box.min.z];
    for (const group of groups) {
      const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
      const count = Math.min(group.count, (geometry.index?.count ?? position.count) - group.start);
      for (let offset = 0; offset + 2 < count; offset += 3) {
        for (let corner = 0; corner < 3; corner++) {
          const index = geometry.index ? geometry.index.getX(group.start + offset + corner) : group.start + offset + corner;
          const point = [position.getX(index), position.getY(index), position.getZ(index)];
          if (point.some(value => !Number.isFinite(value))) throw new Error("OBJ contém vértices inválidos.");
          positions.push(...point);
          normals.push(normal.getX(index), normal.getY(index), normal.getZ(index));
          if (uv) uvs.push(uv.getX(index), uv.getY(index));
          else uvs.push(...axes.slice(0, 2).map(axis => (point[axis] - mins[axis]) / Math.max(1e-8, extents[axis])));
        }
      }
      const material = materials[group.materialIndex ?? 0];
      const materialName = material?.name || "atlas_diffuse";
      meshes.push({ id: `${fileName}:${meshes.length}`, name: node.name || `Mesh ${meshes.length + 1}`, drawableName: fileName,
        lod: 0, materialIndex: group.materialIndex ?? 0, materialName, textureName: materialName,
        positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs),
        indices: Uint32Array.from({ length: positions.length / 3 }, (_, index) => index) });
    }
    if (!uv) warnings.push(`${node.name || "Mesh"}: UV planar gerada; revise sobreposições antes de pintar.`);
    geometry.dispose(); node.geometry.dispose(); materials.forEach(material => material.dispose());
  });
  if (!meshes.length) throw new Error("OBJ não contém faces editáveis.");
  return { fileName, kind: "obj", resourceVersion: 0, cpuBytes: bytes.length, gpuBytes: 0,
    drawables: [{ name: fileName, meshes, materials: meshes.map(mesh => ({ name: mesh.materialName, textureName: mesh.textureName })) }], textures: [], warnings };
}
