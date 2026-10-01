import { readFile, writeFile } from 'node:fs/promises';
import { addYtdTexture, patchYftTextureNames } from '../lib/rage/resource-rebuild';

const ytdPath='/mnt/data/rmp/RMPCORINTHIANS.ytd';
const yftPath='/mnt/data/rmp/RMPCORINTHIANS.yft';
const ytd=await readFile(ytdPath);
const yft=await readFile(yftPath);
const rgba=new Uint8Array(16*16*4); for(let i=0;i<rgba.length;i+=4){rgba[i]=255;rgba[i+1]=32;rgba[i+2]=32;rgba[i+3]=255;}
const outYtd=addYtdTexture(ytd,{name:'atlas_neon_test',rgba,width:16,height:16,cloneFrom:'CORINTIHIANS NEON',targetWidth:16,targetHeight:16,targetMipLevels:1});
await writeFile('/mnt/data/rmp/atlas_neon_test.ytd', outYtd).catch(() => {});
console.log('YTD_BYTES',outYtd.length);
// The sample YFT contains CORINTIHIANS NEON; find its native texture object by locating the name pointer.
const decompressed=(await import('node:zlib')).inflateRawSync(yft.subarray(16));
const needle=Buffer.alloc(4); const name=Buffer.from('CORINTIHIANS NEON\0'); const namePos=decompressed.indexOf(name); needle.writeUInt32LE((0x50000000|namePos)>>>0,0); const pointerPos=decompressed.indexOf(needle); if(pointerPos<0) throw new Error('sample emissive texture pointer not found');
const patched=patchYftTextureNames(yft,[{textureObjectOffset:pointerPos-40,textureName:'atlas_neon_test'}]);
console.log('YFT_BYTES',patched.length,'PTR',pointerPos.toString(16));
