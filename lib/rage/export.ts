import type { ParsedMesh } from "./types";

function clean(value: string) {
  return value.replace(/[^a-zA-Z0-9_.-]+/g, "_");
}

function number(value: number) {
  return Number.isFinite(value) ? Number(value.toFixed(7)).toString() : "0";
}

export function buildObj(meshes: ParsedMesh[], assetName: string) {
  const lines: string[] = [
    `# ${assetName} — exported by RageCore`,
    `mtllib ${clean(assetName)}.mtl`,
    "",
  ];
  let vertexBase = 1;
  for (const mesh of meshes) {
    lines.push(`o ${clean(mesh.name)}`, `g ${clean(mesh.name)}`);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      lines.push(`v ${number(mesh.positions[i])} ${number(mesh.positions[i + 1])} ${number(mesh.positions[i + 2])}`);
    }
    for (let i = 0; i < mesh.uvs.length; i += 2) {
      lines.push(`vt ${number(mesh.uvs[i])} ${number(1 - mesh.uvs[i + 1])}`);
    }
    if (mesh.normals) {
      for (let i = 0; i < mesh.normals.length; i += 3) {
        lines.push(`vn ${number(mesh.normals[i])} ${number(mesh.normals[i + 1])} ${number(mesh.normals[i + 2])}`);
      }
    }
    lines.push(`usemtl ${clean(mesh.materialName)}`);
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const a = mesh.indices[i] + vertexBase;
      const b = mesh.indices[i + 1] + vertexBase;
      const c = mesh.indices[i + 2] + vertexBase;
      if (mesh.normals) lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
      else lines.push(`f ${a}/${a} ${b}/${b} ${c}/${c}`);
    }
    vertexBase += mesh.positions.length / 3;
    lines.push("");
  }
  return lines.join("\n");
}

export function buildMtl(meshes: ParsedMesh[]) {
  const seen = new Set<string>();
  const lines = ["# Materials exported by RageCore", ""];
  for (const mesh of meshes) {
    const material = clean(mesh.materialName);
    if (seen.has(material)) continue;
    seen.add(material);
    lines.push(`newmtl ${material}`, "Ka 1.000 1.000 1.000", "Kd 1.000 1.000 1.000", "Ks 0.000 0.000 0.000", "d 1.000");
    if (mesh.textureName) lines.push(`map_Kd textures/${clean(mesh.textureName)}.png`);
    lines.push("");
  }
  return lines.join("\n");
}
