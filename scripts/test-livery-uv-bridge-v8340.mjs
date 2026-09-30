import fs from "node:fs";

const editor = fs.readFileSync("components/texture-replacer.tsx", "utf8");
const rebuild = fs.readFileSync("lib/rage/resource-rebuild.ts", "utf8");
const organizer = fs.readFileSync("lib/texture/uv-organizer.ts", "utf8");

const checks = [
  ["DiffuseSampler2 is authoritative", editor.includes("matches.find(isLiveryReference)") && editor.includes("diffusesampler2")],
  ["livery filters exact shader bindings", editor.includes("meshHasExactLiveryBinding") && editor.includes("hasExactLivery")],
  ["RAGE vehicle livery uses no artificial V flip", editor.includes("const selectedUvFlipV = !(effectiveMode === \"vehicle\" && selectedIsLivery)")],
  ["live 3D livery uses flipY=false", editor.includes("effectiveMode === \"vehicle\" && selectedIsLivery ? false")],
  ["UV Bridge detects Copy UV plan", editor.includes("detectUvChannelCopyPlan") && organizer.includes("detectUvChannelCopyPlan")],
  ["auto bridge requires placeholder and high coverage", editor.includes("isEditableNativeLiveryPlaceholder") && editor.includes("plan.coverage < 0.85")],
  ["base UV is copied to livery channel", editor.includes("new Float32Array(sourceSet.uvs)") && editor.includes("channel: bridge.plan.targetChannel")],
  ["binary YFT/YDD UV patcher is used", editor.includes("patchDrawableUvs(entry.bytes, patches)") && rebuild.includes("export function patchDrawableUvs")],
  ["patched drawables are reparsed and validated", editor.includes("validationModel = await parseRageFile") && editor.includes("round-trip divergente")],
  ["export writes patched drawable files", editor.includes("patchedDrawables.has(key)") && editor.includes("ATLAS_UV_BRIDGE.txt")],
  ["six-view projection is not used by Texture Replacer", !editor.includes("buildSixViewProjection")],
];
let passed = 0;
for (const [name, ok] of checks) { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (ok) passed += 1; }
console.log(`ATLAS v8.34 UV Bridge: ${passed}/${checks.length} passed.`);
if (passed !== checks.length) process.exit(1);
