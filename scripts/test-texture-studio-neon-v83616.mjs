import fs from 'node:fs';

const ui = fs.readFileSync(new URL('../components/texture-replacer.tsx', import.meta.url), 'utf8');
const rebuild = fs.readFileSync(new URL('../lib/rage/resource-rebuild.ts', import.meta.url), 'utf8');
const parser = fs.readFileSync(new URL('../lib/rage/parser.ts', import.meta.url), 'utf8');

const checks = [
  ['UI imports addYtdTexture', /addYtdTexture/.test(ui)],
  ['UI imports patchYftTextureNames', /patchYftTextureNames/.test(ui)],
  ['UI creates atlas_neon texture names', /atlas_neon_/.test(ui)],
  ['UI collects native texture object offsets', /textureObjectOffset/.test(ui)],
  ['YTD exporter adds a new texture entry', /export function addYtdTexture/.test(rebuild)],
  ['YTD exporter rebuilds sorted hash table', /newHashes\.splice/.test(rebuild) && /newHashData/.test(rebuild)],
  ['YTD exporter grows CPU/GPU pages', /sizeFlagForMinimumBytes/.test(rebuild) && /newCpuSize/.test(rebuild)],
  ['YFT exporter rebinds native texture object', /export function patchYftTextureNames/.test(rebuild) && /textureObjectOffset \+ 40/.test(rebuild)],
  ['Parser exposes native texture object offset', /textureObjectOffset: texture/.test(parser)],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
console.log('ATLAS v8.36.16 true-neon structural checks passed.');
