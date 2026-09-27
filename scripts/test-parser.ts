import { readFileSync } from "node:fs";
import { parseRageAsset } from "../lib/rage/parser";

const fixtures = process.argv.slice(2);

if (fixtures.length === 0) {
  console.log("Uso: npm run test:parser -- /caminho/modelo.ydd /caminho/textura.ytd");
  process.exit(0);
}

for (const fixture of fixtures) {
  const fileName = fixture.split("/").pop()!;
  const bytes = new Uint8Array(readFileSync(fixture));
  const asset = parseRageAsset(fileName, bytes);
  const meshes = asset.drawables.flatMap((drawable) => drawable.meshes);
  const vertices = meshes.reduce((sum, mesh) => sum + mesh.positions.length / 3, 0);
  const triangles = meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
  console.log({ fileName, drawables: asset.drawables.length, meshes: meshes.length, vertices, triangles, textures: asset.textures.length });
  if (asset.kind === "ytd" && asset.textures.length === 0) throw new Error(`${fileName}: nenhuma textura`);
  if (asset.kind !== "ytd" && meshes.length === 0) throw new Error(`${fileName}: nenhuma malha`);
}
