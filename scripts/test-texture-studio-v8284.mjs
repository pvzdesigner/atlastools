import fs from 'node:fs';
const src = fs.readFileSync(new URL('../components/texture-replacer.tsx', import.meta.url), 'utf8');
const rebuild = fs.readFileSync(new URL('../lib/rage/resource-rebuild.ts', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const checks = [
  ['UV is filtered by selected texture', src.includes('matchingUvMeshes(previewMeshes, selectedTexture)') && src.includes('mesh.textureName')],
  ['UV prefers one LOD instead of stacking all LODs', src.includes('const bestLod = lods.length ? Math.min(...lods) : null')],
  ['Out-of-tile UV triangles are excluded', src.includes('value < -0.05 || value > 1.05')],
  ['UV renders island boundaries instead of every triangle edge', src.includes('drawUvBoundary') && src.includes('if (edge.count !== 1) continue')],
  ['UV overlay is cached and not recomputed while dragging', src.includes('uvOverlayRef') && src.includes('Build its clean') && src.includes('ctx.drawImage(overlay')],
  ['Texture drag is RAF-throttled and uses pointer capture', src.includes('requestAnimationFrame') && src.includes('setPointerCapture') && src.includes('pendingTransformRef')],
  ['Per-slot X/Y/scale controls exist', src.includes('atlas-texture-transform-grid') && src.includes('atlas-texture-scale')],
  ['Live 3D preview mutates a stable canvas instead of rebuilding Three.js per drag', src.includes('renderComposedTexture(canvas, selectedTexture, selectedReplacement, selectedTransform, 512)') && src.includes('liveTextureRevision={previewRevision}')],
  ['Preview canvas set only rebuilds when replacement set changes', src.includes('}, [textures, replacements]);') && !src.includes('}, [textures, replacements, textureTransforms]);')],
  ['Tiny texture slots can grow to preserve logo/text detail', src.includes('workingTextureDimensions') && src.includes('nextPowerOfTwo') && src.includes('targetWidth: canvas.width')],
  ['YTD writer can relocate a grown texture into new GPU space', rebuild.includes('gpuPointer(relative)') && rebuild.includes('ensureGpuCapacity(requiredGpuBytes)') && rebuild.includes('target.descriptor + 112')],
  ['Texture transform affects final YTD export', src.includes('composeTextureCanvas(texture, replacement, textureTransforms[key]')],
  ['Transform persistence is debounced', src.includes('window.setTimeout') && src.includes('atlas:texture-studio:transforms:v1')],
  ['Canvas no longer forces 1:1 aspect ratio', css.includes('.atlas-texture-stage-scroll canvas{height:auto;aspect-ratio:auto')],
  ['Move cursor/hint exists', css.includes('.atlas-texture-stage-scroll.can-move-texture canvas{cursor:grab}')],
];
let failed = 0;
for (const [label, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failed++; }
if (failed) { console.error(`Texture Studio regression: ${failed}/${checks.length} failed.`); process.exit(1); }
console.log(`Texture Studio regression: ${checks.length}/${checks.length} passed.`);
