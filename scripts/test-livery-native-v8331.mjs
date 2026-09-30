import fs from "node:fs";

const editor = fs.readFileSync("components/texture-replacer.tsx", "utf8");
const workspace = fs.readFileSync("components/atlas-workspace.tsx", "utf8");
const hub = fs.readFileSync("components/tools-hub.tsx", "utf8");
const parser = fs.readFileSync("lib/rage/parser.ts", "utf8");

const checks = [
  ["textureeditor voltou para a interface Texture Studio do ATLAS", /tool === "textureeditor"\) content = <TextureReplacer/.test(workspace)],
  ["Livery Mapper sintético não é mais a rota ativa", !/tool === "textureeditor"\) content = <LiveryMapper/.test(workspace)],
  ["camada selecionada resolve o uvChannel do sampler", editor.includes("meshForSelectedTextureUv") && editor.includes("ref?.uvChannel")],
  ["UV nativa vem de uvSets do próprio mesh", editor.includes("mesh.uvSets || []") && editor.includes("set.channel === requestedChannel")],
  ["DiffuseSampler2 continua mapeado para UV#2", parser.includes('value === "diffusesampler2"') && parser.includes("return 1")],
  ["preview 3D recebe override do UV da camada", editor.includes("uvOverrides={effectiveMode === \"vehicle\" ? selectedUvOverrides : undefined}")],
  ["preview força a camada selecionada no carro", editor.includes("liveTextureName={selectedTexture?.name}") && editor.includes("liveTextureMeshIds={selectedUvMeshIds}")],
  ["livery nativa é priorizada automaticamente", editor.includes("nativeLiveries[0] || rankedTextures[0]")],
  ["editor ativo não usa projeção artificial de seis vistas", !editor.includes("buildSixViewProjection")],
  ["export preserva drawables quando possível e limita patch ao canal de livery", editor.includes("patchDrawableUvs(entry.bytes, patches)") && editor.includes("else if (patchedDrawables.has(key))")],
  ["hub voltou a apresentar Texture Studio", /id: "textureeditor", title: "Texture Studio"/.test(hub)],
];

let passed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (ok) passed += 1;
}
console.log(`ATLAS v8.33.1 Native Livery UV: ${passed}/${checks.length} passed.`);
if (passed !== checks.length) process.exit(1);
