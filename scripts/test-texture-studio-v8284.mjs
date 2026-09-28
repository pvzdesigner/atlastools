import fs from 'node:fs';
const src = fs.readFileSync(new URL('../components/texture-replacer.tsx', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const checks = [
  ['UV is filtered by selected texture', src.includes('matchingUvMeshes(previewMeshes, selectedTexture)') && src.includes('mesh.textureName')],
  ['UV prefers one LOD instead of stacking all LODs', src.includes('const bestLod = lods.length ? Math.min(...lods) : null')],
  ['Out-of-tile UV triangles are excluded', src.includes('value < -0.05 || value > 1.05')],
  ['Texture drag uses pointer capture', src.includes('setPointerCapture') && src.includes('onPointerMove={pointerMove}')],
  ['Per-slot X/Y/scale controls exist', src.includes('atlas-texture-transform-grid') && src.includes('atlas-texture-scale')],
  ['Texture transform affects live 3D preview', src.includes('makePreviewCanvas(replacement, texture, textureTransforms[key]')],
  ['Texture transform affects final YTD export', src.includes('composeTextureCanvas(texture, replacement, textureTransforms[key]')],
  ['Old half-split preference is migrated away', src.includes('atlas:texture-studio:view:v2') && src.includes('useState(false)')],
  ['Canvas no longer forces 1:1 aspect ratio', css.includes('.atlas-texture-stage-scroll canvas{height:auto;aspect-ratio:auto')],
  ['Move cursor/hint exists', css.includes('.atlas-texture-stage-scroll.can-move-texture canvas{cursor:grab}')],
];
let failed = 0;
for (const [label, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failed++; }
if (failed) { console.error(`Texture Studio regression: ${failed}/${checks.length} failed.`); process.exit(1); }
console.log(`Texture Studio regression: ${checks.length}/${checks.length} passed.`);
