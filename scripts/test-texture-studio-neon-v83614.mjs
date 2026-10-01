import fs from "node:fs";
const src=fs.readFileSync(new URL("../components/texture-replacer.tsx", import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../app/globals.css", import.meta.url),"utf8");
const checks=[
  ["neon creator UI", src.includes("CAMADA NEON / EMISSIVE") && src.includes("Criar camada Neon")],
  ["emissive sampler detection", src.includes("EmissiveSampler") && src.includes("EmissionSampler")],
  ["emissive global fallback", src.includes("Some GTA/FiveM assets expose the emissive sampler") && src.includes("const best = [...emissiveRefs.values()]")],
  ["same livery UV", src.includes("sourceUvChannel") && src.includes("findEmissiveTargets")],
  ["UV-to-UV bake", src.includes("function bakeUvToUv") && src.includes("ctx.setTransform")],
  ["neon above normal preview", src.includes("overlayReplacement") && src.includes("globalCompositeOperation = \"screen\"" )],
  ["YTD emissive replacement", src.includes("neonChanges") && src.includes("rebuildYtd")],
  ["high-res emissive export", src.includes("workingTextureDimensions(target.texture, neonReplacement, 4096)")],
  ["neon layer styling", css.includes(".atlas-texture-neon-panel") && css.includes(".atlas-texture-neon-layer-slot")],
  ["sidebar four-row layout fix", css.includes(".atlas-texture-layers{min-width:0;border-right:1px solid #242b30;background:#0b0f11;display:flex;flex-direction:column;min-height:0}") && css.includes(".atlas-texture-slot-list{min-height:0;flex:1 1 auto;overflow:auto;padding:7px}")],
];
let ok=true; for(const [name,pass] of checks){console.log(`${pass?'PASS':'FAIL'} ${name}`); ok &&= pass;} if(!ok) process.exit(1);
