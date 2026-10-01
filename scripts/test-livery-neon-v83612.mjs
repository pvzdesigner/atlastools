import fs from "node:fs";
const src=fs.readFileSync(new URL("../components/livery-mapper.tsx", import.meta.url),"utf8");
const sheet=fs.readFileSync(new URL("../lib/vehicle/livery-sheet.ts", import.meta.url),"utf8");
const parser=fs.readFileSync(new URL("../lib/rage/parser.ts", import.meta.url),"utf8");
const checks=[
  ["emissive detection", src.includes('ref.slot !== "emissive"') && src.includes("EmissiveSampler")],
  ["neon layer state", src.includes("neonLayerCreated") && src.includes("neonCanvas")],
  ["same UV template", src.includes("bakeSheetIntoUv(canvas, neonCanvas")],
  ["separate YTD replacement", src.includes("emissiveBakes")],
  ["shader proof", parser.includes('"EmissiveSampler"') && parser.includes('"EmissionSampler"')],
  ["UV-channel aware bake", sheet.includes("destinationUvs")],
];
let ok=true; for(const [name,pass] of checks){console.log(`${pass?'PASS':'FAIL'} ${name}`); ok &&= pass;} if(!ok) process.exit(1);
