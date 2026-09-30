import fs from "node:fs";

const parser = fs.readFileSync("lib/rage/parser.ts", "utf8");
const organizer = fs.readFileSync("lib/texture/uv-organizer.ts", "utf8");
const editor = fs.readFileSync("components/texture-replacer.tsx", "utf8");
const meta = fs.readFileSync("lib/vehicle/livery-meta.ts", "utf8");
const rebuild = fs.readFileSync("lib/rage/resource-rebuild.ts", "utf8");

const checks = [
  ["parser recognizes DiffuseSampler2", parser.includes('"DiffuseSampler2"')],
  ["vehicle paint livery selects UV2", parser.includes('value === "diffusesampler2"') && parser.includes("return 1")],
  ["mesh source records active UV channel", parser.includes("uvChannel: primaryUvSet?.channel")],
  ["mesh source records all native UV offsets", parser.includes("uvSets: uvSets.map")],
  ["ZModeler Copy UV planner exists", organizer.includes("detectUvChannelCopyPlan")],
  ["exact channel-copy layout exists", organizer.includes("buildUvChannelCopyLayout")],
  ["channel-copy keeps source UV values", organizer.includes("sourceSet.uvs[vertex * 2]")],
  ["editor scans every native YFT/YDD", editor.includes("allNativeMeshes") && editor.includes("buildLiveryUvBridgePatches(texture, allNativeMeshes)")],
  ["export copies source channel into all matching meshes", editor.includes("new Float32Array(sourceSet.uvs)")],
  ["livery placeholder can expand up to 4K", editor.includes("workingTextureDimensions(texture, replacement, 4096)")],
  ["vehicles meta livery flag patch exists", meta.includes("FLAG_HAS_LIVERY")],
  ["carvariations slot patch exists", meta.includes("patchCarvariationsMetaForLivery")],
  ["binary UV patcher remains active", rebuild.includes("patchDrawableUvs")],
];
let passed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (ok) passed += 1;
}
console.log(`Texture Studio v8.31 regression: ${passed}/${checks.length} passed.`);
if (passed !== checks.length) process.exit(1);
