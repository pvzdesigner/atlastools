import { readFileSync } from 'node:fs';
import { parseRageAsset } from '../lib/rage/parser';
const yftPath='/mnt/data/chavos_inspect/pd_chavosv6/stream/pd_chavosv6.yft';
const ytdPath='/mnt/data/chavos_inspect/pd_chavosv6/stream/pd_chavosv6.ytd';
const yft=parseRageAsset('pd_chavosv6.yft', new Uint8Array(readFileSync(yftPath)));
const ytd=parseRageAsset('pd_chavosv6.ytd', new Uint8Array(readFileSync(ytdPath)));
console.log('textures', ytd.textures.map(t=>({name:t.name,w:t.width,h:t.height,fmt:t.formatName})));
const meshes=yft.drawables.flatMap(d=>d.meshes);
for (const m of meshes) {
  const names=[m.materialName,m.textureName,...(m.textureNames||[])].filter(Boolean);
  const refs=(m.textureReferences||[]).map(r=>({name:r.name,slot:r.slot,param:r.parameterName,sampler:r.samplerType}));
  if (names.some(n=>String(n).toLowerCase().includes('blank')) || refs.some(r=>r.name.toLowerCase().includes('blank'))) {
    console.log('\nMESH', {id:m.id,name:m.name,drawable:m.drawableName,lod:m.lod,mat:m.materialName,tex:m.textureName,names:m.textureNames,refs,uvChannel:m.uvChannel,uvSets:m.uvSets?.map(u=>({ch:u.channel,len:u.uvs.length}))});
  }
}
