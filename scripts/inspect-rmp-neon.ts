import { readFile } from 'node:fs/promises';
import { parseRageFile } from '../lib/rage/parser';
const path='/mnt/data/rmp/RMPCORINTHIANS.yft';
const f=new File([await readFile(path)], 'RMPCORINTHIANS.yft');
const a=await parseRageFile(f);
for (const d of a.drawables) for (const m of d.meshes) {
 const refs=(m.textureReferences||[]).filter(r=>r.slot==='emissive'||/emiss|emit|glow|neon/i.test(`${r.name} ${r.parameterName||''}`));
 if(refs.length) console.log(JSON.stringify({file:m.source?.fileName,mesh:m.id,material:m.material?.name,shader:m.material?.shaderFileHash,refs},null,2));
}
