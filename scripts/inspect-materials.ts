import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseRageAsset } from '../lib/rage/parser';
for (const file of process.argv.slice(2)) {
 const asset = parseRageAsset(basename(file),new Uint8Array(readFileSync(file)));
 console.log(JSON.stringify({file:basename(file),textures:asset.textures.filter(t=>/sign|paint|specmap/i.test(t.name)).map(t=>({name:t.name,width:t.width,height:t.height})),meshes:asset.drawables.flatMap(d=>d.meshes).filter(m=>m.lod===0 && /Mesh 10$/.test(m.name)).map(m=>({name:m.name,material:m.materialName,texture:m.textureName,refs:m.textureReferences}))},null,2));
}
