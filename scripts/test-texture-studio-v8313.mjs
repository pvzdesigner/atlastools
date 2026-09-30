import fs from "node:fs";
const src = fs.readFileSync("components/texture-replacer.tsx", "utf8");
const checks = [
  ["UV organized UI removed", !src.includes("UV ORGANIZADO") && !src.includes("atlas-uv-organizer-panel")],
  ["Texture Studio no longer imports organizer", !src.includes("lib/texture/uv-organizer") && !src.includes("lib/texture/uv-bake")],
  ["Real UV wireframe draws triangle edges", src.includes("Wireframe completo da UV real") && src.includes("ctx.lineTo(p2[0], p2[1])")],
  ["UV download uses real wireframe", src.includes("uv-wireframe.png") && src.includes("drawParsedUv(ctx, selectedUvMeshes")],
  ["Export remains FiveM Safe", src.includes("composeTextureCanvasFiveMSafe") && src.includes("YFT/YDD não são alterados")],
];
let failed = 0;
for (const [name, ok] of checks) { console.log(`${ok ? "PASS" : "FAIL"} ${name}`); if (!ok) failed++; }
if (failed) process.exit(1);
console.log(`Texture Studio v8.31.3: ${checks.length}/${checks.length}`);
