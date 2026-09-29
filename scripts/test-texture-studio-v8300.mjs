import fs from 'node:fs';
const tex = fs.readFileSync('components/texture-replacer.tsx','utf8');
const model = fs.readFileSync('components/model-preview.tsx','utf8');
const uv = fs.readFileSync('lib/texture/uv-organizer.ts','utf8');
const bake = fs.readFileSync('lib/texture/uv-bake.ts','utf8');
const checks = [
  ['vehicle preview filters physics children', tex.includes('physicsChildInfo(mesh)') && tex.includes('Low-poly wheel PhysicsChildren')],
  ['vehicle preview reuses wheel normalization', tex.includes('normalizeVehicleWheels') && tex.includes('analyzeVehicleMeshes')],
  ['showroom render mode exists', model.includes('showroom = false') && model.includes('clearcoat: 0.82')],
  ['texture studio enables showroom mode', tex.includes('showroom/>')],
  ['organized UV can use projected 3D points', uv.includes('organized?: [OrganizedPoint') && uv.includes('assignProjectedLayout')],
  ['UV zones use body projections', uv.includes('projectPoint(zone') && uv.includes('ZONE_RECTS')],
  ['bake uses organized projected triangles', bake.includes('tri.organized?.[vertex]')],
  ['drag no longer pushes React state every frame', tex.includes('drawStageRef.current(next)') && !tex.includes('setLiveTransform(next)')],
  ['organized editor uses lighter 640 canvas', tex.includes('width: 640, height: 640')],
  ['right organizer UI is simplified', tex.includes('atlas-uv-organizer-simple') && !tex.includes('atlas-uv-island-list">')],
  ['UV download is clean without labels', tex.includes('drawOrganizedPrintableUv') && !tex.includes('ctx.fillText(island.label')],
  ['organized UV can be written into YFT/YDD', tex.includes('patchDrawableUvs') && uv.includes('buildOrganizedUvOverrides')],
];
let ok=0;
for(const [name, pass] of checks){ console.log(pass?'PASS ':'FAIL ', name); if(pass) ok++; }
console.log(`Texture Studio v8.30 regression: ${ok}/${checks.length} passed.`);
if(ok!==checks.length) process.exit(1);
