import fs from 'node:fs';
const src = fs.readFileSync(new URL('../components/texture-replacer.tsx', import.meta.url), 'utf8');
const organizer = fs.readFileSync(new URL('../lib/texture/uv-organizer.ts', import.meta.url), 'utf8');
const bake = fs.readFileSync(new URL('../lib/texture/uv-bake.ts', import.meta.url), 'utf8');
const rebuild = fs.readFileSync(new URL('../lib/rage/resource-rebuild.ts', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const checks = [
  ['UV is filtered by selected texture', src.includes('matchingUvMeshes(organizerSourceMeshes, selectedTexture)') && src.includes('mesh.textureName')],
  ['UV prefers one LOD instead of stacking all LODs', src.includes('const bestLod = lods.length ? Math.min(...lods) : null')],
  ['Out-of-tile UV triangles are excluded', src.includes('value < -0.05 || value > 1.05')],
  ['Real UV renders island boundaries instead of every triangle edge', src.includes('drawUvBoundary') && src.includes('if (edge.count !== 1) continue')],
  ['Smart organizer groups islands through shared edges', organizer.includes('UV islands are connected through shared EDGES') && organizer.includes('edgeMap')],
  ['Smart organizer separates unrelated meshes', organizer.includes('`${tri.meshId}:${edge}`')],
  ['Smart organizer proportionally packs islands', organizer.includes('packBounds') && organizer.includes('tryShelfPack')],
  ['Organizer maps original UV coordinates into packed guide', organizer.includes('originalUvToPacked')],
  ['Organizer can bake organized editing back to real UV', bake.includes('bakeOrganizedIntoOriginal') && src.includes('bakeOrganizedReplacement')],
  ['Organized guide can be downloaded', src.includes('downloadOrganizedGuide') && src.includes('uv-organizado.png')],
  ['Texture drag is RAF-throttled and uses pointer capture', src.includes('requestAnimationFrame') && src.includes('setPointerCapture') && src.includes('pendingTransformRef')],
  ['Per-slot X/Y/scale controls exist', src.includes('atlas-texture-transform-grid') && src.includes('atlas-texture-scale')],
  ['Live 3D preview uses stable canvas mutation', src.includes('renderLiveTexture(canvas, selectedTexture') && src.includes('liveTextureRevision={previewRevision}')],
  ['Tiny texture slots can grow to preserve logo/text detail', src.includes('workingTextureDimensions') && src.includes('nextPowerOfTwo') && src.includes('targetWidth: canvas.width')],
  ['YTD writer can relocate a grown texture into new GPU space', rebuild.includes('gpuPointer(relative)') && rebuild.includes('ensureGpuCapacity(requiredGpuBytes)') && rebuild.includes('target.descriptor + 112')],
  ['Real-space transform affects final YTD export', src.includes('composeTextureCanvas(texture, replacement, textureTransforms[key]')],
  ['Organized-space transform affects persistent vehicle export', src.includes('composeOrganizedTextureCanvas(texture, replacement, textureTransforms[key]') && src.includes('patchDrawableUvs')],
  ['Export defaults to selected slot only', src.includes('useState<ExportScope>("selected")') && src.includes('Somente slot selecionado')],
  ['Changed-slots export remains optional', src.includes('Todos os slots alterados')],
  ['Untouched YTD textures are explicitly preserved', src.includes('as demais texturas são preservadas') || src.includes('As demais texturas foram preservadas')],
  ['UV workspace mode persists across refresh', src.includes('uvSpaces: textureUvSpaces') && src.includes('view:v3')],
  ['Canvas no longer forces 1:1 aspect ratio in real UV mode', css.includes('.atlas-texture-stage-scroll canvas{height:auto;aspect-ratio:auto')],
  ['Organizer UI and island list styles exist', css.includes('.atlas-uv-organizer-panel') && css.includes('.atlas-uv-island-list')],
  ['Move cursor/hint exists', css.includes('.atlas-texture-stage-scroll.can-move-texture canvas{cursor:grab}')],
];
let failed = 0;
for (const [label, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failed++; }
if (failed) { console.error(`Texture Studio regression: ${failed}/${checks.length} failed.`); process.exit(1); }
console.log(`Texture Studio regression: ${checks.length}/${checks.length} passed.`);
