import fs from 'node:fs';
const comp = fs.readFileSync('components/livery-mapper.tsx','utf8');
const util = fs.readFileSync('lib/vehicle/livery-mapper.ts','utf8');
const rebuild = fs.readFileSync('lib/rage/resource-rebuild.ts','utf8');
const workspace = fs.readFileSync('components/atlas-workspace.tsx','utf8');
const hub = fs.readFileSync('components/tools-hub.tsx','utf8');
const css = fs.readFileSync('app/globals.css','utf8');
const checks = [
 ['dedicated LiveryMapper component exists', /export function LiveryMapper/.test(comp)],
 ['vehicle panel picking uses ModelPreview', /onPick=\{\(id\) => togglePanel\(id\)\}/.test(comp)],
 ['six-view sheet projection exists', /buildSixViewProjection/.test(util) && /top:/.test(util) && /left:/.test(util) && /rear:/.test(util)],
 ['layer editor reused for painting', /<TextureWorkbench/.test(comp)],
 ['live 3D preview uses UV overrides', /uvOverrides=\{projection\?\.uvOverrides\}/.test(comp)],
 ['native livery slot detection exists', /nativeLiveryReference/.test(comp) && /DiffuseSampler2/i.test(comp)],
 ['native UV channel patch supported', /channel\?: number/.test(rebuild) && /requestedSet/.test(rebuild)],
 ['universal bake fallback exists', /Universal Bake/.test(comp) && /bakeMeshToTexture/.test(comp)],
 ['resource export includes sheet and design', /livery_sheet\.png/.test(comp) && /livery_design\.png/.test(comp)],
 ['textureeditor route opens LiveryMapper', /tool === "textureeditor"\) content = <LiveryMapper/.test(workspace)],
 ['hub advertises Livery Mapper', /title: "Livery Mapper"/.test(hub)],
 ['responsive mapper CSS exists', /atlas-livery-pick-layout/.test(css) && /@media\(max-width:860px\)/.test(css)],
];
let passed=0;
for (const [name, ok] of checks){ if(ok){console.log('PASS ',name);passed++;} else console.log('FAIL ',name); }
console.log(`ATLAS Livery Mapper v8.33.0: ${passed}/${checks.length} passed.`);
if(passed!==checks.length) process.exit(1);
