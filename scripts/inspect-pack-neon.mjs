const { readFile } = await import('node:fs/promises');
const { parseRageAsset } = await import('../lib/rage/parser.ts');
import path from 'node:path';
const files=process.argv.slice(2);
for (const p of files){
 const a=parseRageAsset(path.basename(p),new Uint8Array(await readFile(p)));
 console.log('\n===',path.basename(p),'drawables',a.drawables.length);
 for(const d of a.drawables) for(const m of d.meshes){
  const refs=(m.textureReferences||[]).filter(r=>r.slot==='emissive'||/emiss|emit|glow|neon/i.test(`${r.name} ${r.parameterName||''}`));
  if(refs.length) console.log(JSON.stringify({mesh:m.id,material:m.material?.name,shader:m.material?.shaderFileHash,refs},null,2));
 }
}
