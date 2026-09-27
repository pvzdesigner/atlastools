import React, { createRef } from "react";
import { createRoot } from "react-dom/client";
import { TextureWorkbench, type TextureWorkbenchHandle, type TextureWorkbenchArchive } from "../components/texture-workbench";
import { bakeVehiclePartArtworkToRawUv, bakeSmartClothingArtworkToRawUv, bakeClothingPartArtworkToRawUv, clothingUvIslands, classifyClothingPart, drawUvMask, bakePackedArtworkToRawUv } from "../lib/rage/uv";
import type { ParsedMesh } from "../lib/rage/types";

const results = document.createElement("pre"); results.id = "test-results"; document.body.prepend(results);
let checks = 0;
const check = (ok: boolean, label: string) => { if (!ok) throw new Error(label); results.textContent += `PASS ${label}\n`; checks++; };
const canvas = (w: number, h: number, color?: string) => { const c = document.createElement("canvas"); c.width=w; c.height=h; if (color) { c.getContext("2d")!.fillStyle=color; c.getContext("2d")!.fillRect(0,0,w,h); } return c; };
const png = (c: HTMLCanvasElement) => new Promise<Uint8Array>(resolve => c.toBlob(async blob => resolve(new Uint8Array(await blob!.arrayBuffer()))));
const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const ref = createRef<TextureWorkbenchHandle>();
const root = document.createElement("div"); document.body.append(root);
createRoot(root).render(<TextureWorkbench ref={ref} meshes={[]} width={64} height={32} transparentBase/>);
async function run() {
  await frame(); await frame();
  const mesh: ParsedMesh = { id:"front", name:"front", drawableName:"shirt", materialName:"diffuse", materialIndex:0, lod:0,
    positions:new Float32Array([0,0,0, 1,0,0, 0,1,0, 3,0,0, 4,0,0, 3,1,0]),
    uvs:new Float32Array([.05,.05,.4,.05,.05,.4, .6,.6,.95,.6,.6,.95]), indices:new Uint32Array([0,1,2,3,4,5]) };
  const original = [...mesh.uvs];
  const islands = clothingUvIslands(mesh);
  check(islands.length === 2, "Disconnected UV islands stay separate");
  check(clothingUvIslands(mesh) === islands, "UV island cache reuses immutable mesh result");
  check(classifyClothingPart({...mesh,name:"right_sleeve"}) === "manga_dir", "Right sleeve is not matched as left by substring");
  const art = canvas(128,128,"#ff0000");
  for (const [name, bake] of [["smart",bakeSmartClothingArtworkToRawUv],["part",bakeClothingPartArtworkToRawUv]] as const) {
    const target = canvas(64,32);
    bake(target,[mesh],art,{width:64,height:32,artworkWidth:128,artworkHeight:128});
    const pixels=target.getContext("2d")!.getImageData(0,0,64,32).data;
    check(pixels[(27*64+7)*4] > 200 && pixels[(8*64+43)*4] > 200, `${name}: both islands bake to original UV in rectangular texture`);
    check(pixels[(16*64+32)*4+3] === 0, `${name}: untouched region remains transparent`);
  }
  const vehicleBake = canvas(64,32);
  bakeVehiclePartArtworkToRawUv(vehicleBake,[mesh],art,{width:64,height:32,artworkWidth:128,artworkHeight:128});
  check(vehicleBake.getContext("2d")!.getImageData(7,27,1,1).data[0]>200, "Vehicle packed part bakes to original UV");
  const worker = new Worker(new URL("../workers/vehicle-uv-bake.worker.ts", import.meta.url), {type:"module"});
  worker.postMessage({configuration:{mode:"part",meshes:[mesh],groups:[{key:"test",ids:[mesh.id],width:64,height:32}]}});
  const workerResult = new Promise<ImageBitmap>((resolve,reject)=>{
    const timer = setTimeout(()=>reject(new Error("UV worker timed out")),10000);
    worker.onmessage = event => {clearTimeout(timer); event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.results[0].bitmap);};
    worker.onerror = event => {clearTimeout(timer);reject(new Error(event.message));};
  });
  const artworkBitmap = await createImageBitmap(art); worker.postMessage({artwork:artworkBitmap},[artworkBitmap]);
  const resultBitmap = await workerResult, workerCanvas=canvas(64,32);
  workerCanvas.getContext("2d")!.drawImage(resultBitmap,0,0); resultBitmap.close(); worker.terminate();
  const workerPixels=workerCanvas.getContext("2d")!.getImageData(0,0,64,32).data;
  const expectedPixels=vehicleBake.getContext("2d")!.getImageData(0,0,64,32).data;
  check(workerPixels.every((value,index)=>value===expectedPixels[index]), "Background vehicle bake matches export pixels exactly");
  check(original.every((value,index)=>value===mesh.uvs[index]), "Bake preserves original UV buffer");
  const fullTile = {...mesh, positions: mesh.positions.slice(0,9), uvs:new Float32Array([0,0,1,0,0,1]),indices:new Uint32Array([0,1,2])};
  const fullMask=canvas(32,32); drawUvMask(fullMask,[fullTile],{size:32,wrap:true});
  check(fullMask.getContext("2d")!.getImageData(4,24,1,1).data[3]===255, "Exact 0/1 UV triangle does not collapse during wrapping");
  const fullBake=canvas(32,32); bakeClothingPartArtworkToRawUv(fullBake,[fullTile],art,{width:32,height:32,artworkWidth:128,artworkHeight:128});
  check(fullBake.getContext("2d")!.getImageData(4,24,1,1).data[0]>200, "Exact 0/1 UV triangle bakes correctly");
  const packedBake=canvas(64,32);
  bakePackedArtworkToRawUv(packedBake,islands,art,{width:64,height:32,artworkWidth:128,artworkHeight:128,wrap:true,artworkWrap:false});
  check(packedBake.getContext("2d")!.getImageData(7,27,1,1).data[0]>200 && packedBake.getContext("2d")!.getImageData(43,8,1,1).data[0]>200, "Complete packed layout bakes both original islands");
  const mask=canvas(64,32); mask.getContext("2d")!.fillStyle="#fff"; mask.getContext("2d")!.fillRect(0,0,32,32);
  const archive: TextureWorkbenchArchive = { document:{schemaVersion:1,width:64,height:32,activeId:"layer",baseFile:"base.png",layers:[{id:"layer",name:"Masked",visible:true,opacity:1,blend:"source-over",x:0,y:0,scaleX:1,scaleY:1,rotation:0,lockAspect:true,file:"layer.png",maskFile:"mask.png",kind:"bitmap"}]},
    files:[{file:"base.png",bytes:await png(canvas(64,32,"#0000ff"))},{file:"layer.png",bytes:await png(canvas(64,32,"#ff0000"))},{file:"mask.png",bytes:await png(mask)}] };
  await ref.current!.restoreProjectArchive(archive); await frame();
  let data=ref.current!.exportImageData().data;
  check(data[(16*64+8)*4]===255, "Mask retains left half without offset");
  check(data[(16*64+48)*4+2]===255, "Mask reveals base on right half");
  const saved=await ref.current!.exportProjectArchive();
  check(Boolean(saved.document.baseFile && saved.document.layers[0].maskFile), "Archive contains base and editable mask");
  await ref.current!.restoreProjectArchive(saved); await frame();
  const restored=ref.current!.exportImageData().data;
  check(data.every((value,index)=>value===restored[index]), "Save/reopen produces pixel-identical composite");
  const clickButton = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === label || button.title === label);
    if (!button) throw new Error(`Missing button ${label}`);
    button.click(); await frame();
  };
  await clickButton("Flip horizontal");
  data=ref.current!.exportImageData().data;
  check(data[(16*64+48)*4]===255 && data[(16*64+8)*4+2]===255, "Horizontal flip mirrors mask and pixels together");
  await clickButton("Desfazer");
  data=ref.current!.exportImageData().data;
  check(data[(16*64+8)*4]===255, "Undo restores layer transform");
  await clickButton("Cortar (C)");
  const display=root.querySelector("canvas")!;
  const rect=display.getBoundingClientRect();
  const pointer=(type:string,x:number,y:number)=>display.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:1,clientX:rect.left+x/64*rect.width,clientY:rect.top+y/32*rect.height}));
  pointer("pointerdown",8,4); pointer("pointermove",56,28); pointer("pointerup",56,28); await frame();
  const cropped=ref.current!.exportImageData();
  check(cropped.width===48 && cropped.height===24, "Crop updates document dimensions without resetting layers");
  check(cropped.data[(12*48+4)*4]===255 && cropped.data[(12*48+40)*4+2]===255, "Crop retains aligned mask and base");
  const croppedArchive=await ref.current!.exportProjectArchive();
  await clickButton("Desfazer");
  check(ref.current!.exportImageData().width===64, "Undo crop restores dimensions and base");
  await clickButton("Refazer");
  check(ref.current!.exportImageData().width===48, "Redo crop restores cropped dimensions");
  await ref.current!.restoreProjectArchive(croppedArchive); await frame();
  const reopenedCrop=ref.current!.exportImageData();
  check(cropped.data.every((value,index)=>value===reopenedCrop.data[index]), "Cropped project save/reopen preserves exact pixels");
  results.textContent += `\nRESULT: ${checks} checks passed`; document.title="ATLAS texture tests: PASS";
}
void run().catch(error=>{ results.textContent+=`\nFAIL: ${error.stack}`; document.title="ATLAS texture tests: FAIL"; });
