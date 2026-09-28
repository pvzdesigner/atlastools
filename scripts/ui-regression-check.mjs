import fs from 'node:fs';

const css = fs.readFileSync('app/globals.css', 'utf8');
const workspace = fs.readFileSync('components/atlas-workspace.tsx', 'utf8');
const siren = fs.readFileSync('components/siren-studio.tsx', 'utf8');
const texture = fs.readFileSync('components/texture-replacer.tsx', 'utf8');

const checks = [
  ['active editor no longer renders floating credit dock', !workspace.includes('atlas-credit-dock')],
  ['Siren toolbar has dedicated action lane', siren.includes('atlas-siren-toolbar-actions')],
  ['Siren heading has dedicated responsive wrapper', siren.includes('atlas-siren-heading')],
  ['Siren controls preserve explicit Direction type', siren.includes('type Direction = "Front" | "Rear" | "Left" | "Right"')],
  ['Texture Studio keeps dedicated toolbar', texture.includes('atlas-texture-toolbar')],
  ['dynamic viewport sizing is enabled', css.includes('100dvh')],
  ['active-tool credit dock safety rule exists', css.includes('html[data-atlas-tool] .atlas-credit-dock{display:none!important}')],
  ['1366/1440 breakpoint exists', css.includes('@media(max-width:1450px)')],
  ['narrow desktop breakpoint exists', css.includes('@media(max-width:1220px)')],
  ['stacking breakpoint exists', css.includes('@media(max-width:980px)')],
  ['mobile breakpoint exists', css.includes('@media(max-width:640px)')],
  ['tool inputs have focus-visible feedback', css.includes('.tool-page button:focus-visible')],
  ['horizontal overflow guard exists', css.includes('html,body{max-width:100%;overflow-x:hidden}')],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (ok) console.log(`PASS  ${label}`);
  else { console.error(`FAIL  ${label}`); failed++; }
}
if (failed) process.exit(1);
console.log(`ATLAS UI regression check: ${checks.length}/${checks.length} passed.`);
