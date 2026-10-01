import { readFile } from 'node:fs/promises';
import { parseRageAsset } from '../lib/rage/parser';
const path='/mnt/data/rmp/RMPCORINTHIANS.yft';
const a=parseRageAsset('RMPCORINTHIANS.yft', new Uint8Array(await readFile(path)));
for (const d of a.drawables) for (const m of d.meshes) {
 const refs=(m.textureReferences||[]).filter(r=>r.slot==='emissive'||/emiss|emit|glow|neon/i.test(`${r.name} ${r.parameterName||''}`));
 if(refs.length) console.log(JSON.stringify({file:m.source?.fileName,mesh:m.id,material:m.material?.name,shader:m.material?.shaderFileHash,refs},null,2));
}
