import fs from 'node:fs';

const mapper = fs.readFileSync('components/livery-mapper.tsx','utf8');
const sheet = fs.readFileSync('lib/vehicle/livery-sheet.ts','utf8');
const checks = [
  ['per-corner UV buffer', /mesh\.indices\.length \* 2/.test(sheet)],
  ['face-normal six-view projection', /function faceView/.test(sheet) && /case \"left\"/.test(sheet) && /case \"right\"/.test(sheet)],
  ['uniform scale', /Math\.min\(innerW \/ spanA, innerH \/ spanB\)/.test(sheet)],
  ['inverse bake', /bakeSheetIntoOriginalTexture/.test(sheet) && /ctx\.setTransform/.test(sheet)],
  ['automatic body detection', /filter\(isPaintableVehicleMesh\)/.test(mapper)],
  ['template download', /uvmap-organizada\.png/.test(mapper)],
  ['external art upload', /Enviar arte pronta/.test(mapper)],
  ['YTD-only primary export', /Baixar YTD pronto/.test(mapper)],
  ['no drawable UV patch in mapper', !/patchDrawableUvs/.test(mapper)],
  ['no native-livery fallback branch', !/nativeLiveryReady/.test(mapper)],
  ['underside optional', /includeUnderside/.test(mapper) && /view === \"bottom\" && !includeUnderside/.test(sheet)],
];
let ok=0;
for (const [name, pass] of checks) { console.log(`${pass?'PASS':'FAIL'}  ${name}`); if (pass) ok++; }
console.log(`ATLAS v8.36 Photoshop livery flow: ${ok}/${checks.length} passed.`);
if (ok !== checks.length) process.exit(1);
