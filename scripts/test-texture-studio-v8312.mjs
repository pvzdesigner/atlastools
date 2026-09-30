import fs from 'node:fs';
const editor = fs.readFileSync('components/texture-replacer.tsx','utf8');
const rebuild = fs.readFileSync('lib/rage/resource-rebuild.ts','utf8');
const checks = [
 ['does not patch YFT/YDD UVs', !editor.includes('patchDrawableUvs(')],
 ['does not override preview model UVs', !editor.includes('uvOverrides={')],
 ['organized editor bakes back to native UV', editor.includes('bakeOrganizedReplacementFiveMSafe') && editor.includes('bakeOrganizedIntoOriginal')],
 ['safe export preserves native width', editor.includes('targetWidth: texture.width')],
 ['safe export preserves native height', editor.includes('targetHeight: texture.height')],
 ['safe package preserves non-YTD entries', editor.includes('else zip.file(name, entry.bytes)')],
 ['safe package documents unchanged YFT/YDD', editor.includes('YFT/YDD: preservados byte-a-byte')],
 ['preview organized path is baked', editor.includes('const baked = bakeOrganizedReplacement(target, replacement, transform, layout')],
 ['no auto meta mutation', !editor.includes('patchCarvariationsMetaForLivery') && !editor.includes('patchVehiclesMetaForLivery')],
 ['YTD in-place path exists', rebuild.includes('if (encoded.bytes.byteLength <= target.allocation)')],
];
let passed=0;
for (const [name, ok] of checks) { console.log(ok?'PASS ':'FAIL ',name); if(ok) passed++; }
console.log(`Texture Studio v8.31.2 FiveM Safe: ${passed}/${checks.length} passed.`);
if (passed !== checks.length) process.exit(1);
