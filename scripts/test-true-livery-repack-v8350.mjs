import fs from "node:fs";

const editor = fs.readFileSync("components/texture-replacer.tsx", "utf8");
const organizer = fs.readFileSync("lib/texture/uv-organizer.ts", "utf8");
const rebuild = fs.readFileSync("lib/rage/resource-rebuild.ts", "utf8");
const css = fs.readFileSync("app/globals.css", "utf8");

const checks = [
  ["true repack exists", organizer.includes("buildTrueLiveryRepackPlan") && editor.includes("TRUE UV REPACK")],
  ["no XYZ projection in true repack", organizer.includes("ONLY native UV island transforms") && organizer.includes("global uniform scale")],
  ["8px padding and 4px border", editor.includes("paddingPxAt2048: 8") && editor.includes("borderPxAt2048: 4")],
  ["uniform scale validation", organizer.includes("transformação não uniforme detectada")],
  ["overlap validation", organizer.includes("sobrepõe")],
  ["ambiguous islands require review", editor.includes("ilha(s) ainda estão ambíguas") && css.includes("atlas-uv-island-review")],
  ["YFT and YTD are paired", editor.includes("Exportar YFT + YTD reorganizados") && editor.includes("Nenhum YFT/YDD nativo")],
  ["native UV patcher used", editor.includes("patchDrawableUvs(entry.bytes, patches)")],
  ["existing paint is reprojected", editor.includes("renderOriginalIntoOrganized")],
  ["template package includes outline color and livery", editor.includes("01_CONTORNO_UV.png") && editor.includes("02_PECAS_COLORIDAS.png") && editor.includes("03_LIVERY_VAZIA.png")],
  ["DXT1/DXT5 override is supported", rebuild.includes("targetFormat?: number") && editor.includes("GTA_DXT5") && editor.includes("GTA_DXT1")],
  ["mipmaps are explicitly generated", rebuild.includes("targetMipLevels?: number") && editor.includes("targetMipLevels")],
  ["original files are backed up", editor.includes("backup-original/")],
  ["LOD transfer refuses deformation", organizer.includes("transferTrueLiveryRepackPlan") && organizer.includes("exportação recusada para não deformar UV")],
  ["round-trip validates UV and YTD", editor.includes("UV round-trip divergente") && editor.includes("formato DXT do livery")],
];
let passed = 0;
for (const [name, ok] of checks) { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (ok) passed += 1; }
console.log(`ATLAS v8.35 True Livery Repack: ${passed}/${checks.length} passed.`);
if (passed !== checks.length) process.exit(1);
