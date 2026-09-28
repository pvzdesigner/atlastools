"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import NextImage from "next/image";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { Box, ChevronLeft, ChevronRight, Download, Eye, FileBox, Palette, Rotate3D, Search, Shirt } from "lucide-react";
import { CLOTHING_CATALOG, type ClothingCatalogItem } from "@/lib/clothing-catalog-data";
import { detectClothingGender } from "@/lib/native-catalog";
import { parseUploads } from "@/lib/rage/client";
import { buildObj } from "@/lib/rage/export";
import type { ParsedMesh } from "@/lib/rage/types";
import { sanitizeClothingMeshForPreview } from "@/lib/rage/preview-geometry";
import { ModelPreview } from "./model-preview";
import { ToolShell } from "./tool-shell";
import { CircularGallery } from "./react-bits/compat";
import ThoughtLine from "./react-bits/ThoughtLine/ThoughtLine";

const PAGE_SIZE = 18;
const ORBITRON = "https://fonts.googleapis.com/css2?family=Orbitron:wght@700&display=swap";

function readableBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

function cleanCatalogTitle(item: ClothingCatalogItem) {
  if (item.kind === "OBJ") return item.title.replace(/\s+/g, " ").trim();
  const raw = item.originalName.replace(/\.ydd$/i, "");
  const slot = (raw.split(/\^|%5E/i).pop() || raw).replace(/[_-]+/g, " ").trim();
  const match = slot.match(/^(jbib|lowr|accs|task|berd|feet|teef|decl|hand|head|uppr)\s*(\d+)?\s*([ur])?/i);
  if (!match) return slot;
  const labels: Record<string,string> = { jbib:"Top / Jaqueta", lowr:"Calça", accs:"Acessório", task:"Colete / Bolsa", berd:"Máscara", feet:"Calçado", teef:"Dentes", decl:"Decal", hand:"Mãos", head:"Cabeça", uppr:"Torso" };
  return `${labels[match[1].toLowerCase()] || match[1]}${match[2] ? ` ${match[2]}` : ""}`;
}

function orientCatalogObj(object: THREE.Object3D, category: string) {
  if (!/tops|legs|masks|bags|undershirts|chains|accessories/i.test(category)) return;
  const candidates = [0, -Math.PI / 2, Math.PI / 2];
  let best = 0, bestScore = -Infinity;
  for (const angle of candidates) {
    object.rotation.x = angle; object.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
    const score = size.y / Math.max(1e-6, Math.max(size.x, size.z));
    if (score > bestScore) { bestScore = score; best = angle; }
  }
  object.rotation.x = best; object.updateMatrixWorld(true);
}

function ObjPreview({ item }: { item: ClothingCatalogItem }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const root = rootRef.current; if (!root) return;
    setLoading(true); setError("");
    let cancelled=false, frame=0, renderer:THREE.WebGLRenderer|null=null, controls:OrbitControls|null=null, object:THREE.Object3D|null=null, observer:ResizeObserver|null=null;
    void (async()=>{
      try {
        const response=await fetch(item.assetUrl,{cache:"force-cache"}); if(!response.ok) throw new Error("OBJ não encontrado.");
        object=new OBJLoader().parse(await response.text());
        object.traverse(node=>{if(!(node instanceof THREE.Mesh))return;node.material=new THREE.MeshStandardMaterial({color:0xcbd3d7,roughness:.76,metalness:.02,side:THREE.DoubleSide});if(!node.geometry.getAttribute("normal"))node.geometry.computeVertexNormals();});
        if(cancelled||!rootRef.current)return;
        const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(34,1,.001,1000); renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:"high-performance"});renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.4));renderer.outputColorSpace=THREE.SRGBColorSpace;root.appendChild(renderer.domElement);
        controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.075;
        scene.add(new THREE.HemisphereLight(0xffffff,0x1d2730,2.7));const key=new THREE.DirectionalLight(0xffffff,3.5);key.position.set(4,5,4);scene.add(key);const rim=new THREE.DirectionalLight(0xff6846,1.9);rim.position.set(-3,2,-4);scene.add(rim);
        orientCatalogObj(object,item.category);const box=new THREE.Box3().setFromObject(object);if(box.isEmpty())throw new Error("OBJ sem geometria.");const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());object.position.sub(center);scene.add(object);const span=Math.max(size.x,size.y,size.z,.1);camera.position.set(span*1.45,span*.72,span*1.55);camera.lookAt(0,0,0);camera.near=Math.max(.001,span/1000);camera.far=span*80;camera.updateProjectionMatrix();controls.target.set(0,0,0);
        const grid=new THREE.GridHelper(span*3,12,0x344047,0x20282e);grid.position.y=-size.y*.52;scene.add(grid);
        const resize=()=>{if(!renderer)return;const r=root.getBoundingClientRect();if(!r.width||!r.height)return;renderer.setSize(r.width,r.height,false);camera.aspect=r.width/r.height;camera.updateProjectionMatrix();};observer=new ResizeObserver(resize);observer.observe(root);resize();
        const render=()=>{if(!renderer||!controls)return;controls.update();renderer.render(scene,camera);frame=requestAnimationFrame(render);};render();
        if(!cancelled)setLoading(false);
      } catch(e){if(!cancelled){setError(e instanceof Error?e.message:"Falha ao abrir OBJ.");setLoading(false);}}
    })();
    return()=>{cancelled=true;cancelAnimationFrame(frame);observer?.disconnect();controls?.dispose();object?.traverse(node=>{if(node instanceof THREE.Mesh){node.geometry.dispose();const mats=Array.isArray(node.material)?node.material:[node.material];mats.forEach(m=>m.dispose());}});renderer?.dispose();renderer?.domElement.remove();};
  },[item]);
  return <div className="v8122-live-preview" ref={rootRef}>{loading&&<div className="v8122-preview-state"><ThoughtLine working label="Carregando OBJ…" steps={["Lendo vértices", "Preparando material", "Montando preview"]} fontSize={12} showTimer/></div>}{error&&<span className="v8122-preview-error">{error}</span>}</div>;
}

type CatalogAssetMetadata = { meshes: number; materials: number; textureReferences: number };

function YddPreview({ item, onMetadata, onMeshes }: { item: ClothingCatalogItem; onMetadata?: (metadata: CatalogAssetMetadata) => void; onMeshes?: (meshes: ParsedMesh[]) => void }) {
  const [meshes,setMeshes]=useState<ParsedMesh[]>([]);const[loading,setLoading]=useState(true);const[error,setError]=useState("");
  useEffect(()=>{let cancelled=false;setLoading(true);setError("");setMeshes([]);onMeshes?.([]);void(async()=>{try{const response=await fetch(item.assetUrl,{cache:"force-cache"});if(!response.ok)throw new Error("YDD não encontrado.");const file=new File([await response.blob()],item.originalName,{type:"application/octet-stream"});const parsed=await parseUploads([file]);if(cancelled)return;const sourceMeshes=parsed.assets.flatMap(a=>a.drawables.flatMap(d=>d.meshes)).filter(m=>m.lod===0);const next=sourceMeshes.map(sanitizeClothingMeshForPreview).filter(m=>m.indices.length>=3);if(!next.length)throw new Error(parsed.errors[0]||"YDD sem malha LOD0.");setMeshes(next);onMeshes?.(next);const materials=new Set(sourceMeshes.map(mesh=>mesh.materialName).filter(Boolean));const textureReferences=new Set(sourceMeshes.flatMap(mesh=>[mesh.textureName,...(mesh.textureNames||[])].filter((name):name is string=>Boolean(name))));onMetadata?.({meshes:next.length,materials:materials.size,textureReferences:textureReferences.size});}catch(e){if(!cancelled)setError(e instanceof Error?e.message:"Falha ao abrir YDD.");}finally{if(!cancelled)setLoading(false);}})();return()=>{cancelled=true;};},[item,onMetadata,onMeshes]);
  if(loading)return <div className="v8122-preview-state"><ThoughtLine working label="Carregando YDD…" steps={["Lendo drawable", "Extraindo malhas", "Montando preview"]} fontSize={12} showTimer/></div>;
  if(error)return <div className="v8122-preview-state error"><FileBox size={20}/><span>{error}</span></div>;
  return <div className="v8122-live-preview"><ModelPreview meshes={meshes} textures={[]} framing="ped" neutral showGrid selectionTint={false}/></div>;
}

export function ClothingCatalog({ onBack, onTexturize }: { onBack: () => void; onTexturize?: (item: ClothingCatalogItem) => void }) {
  const [kind,setKind]=useState<"YDD"|"OBJ">("YDD");const[query,setQuery]=useState("");const[category,setCategory]=useState("Todos");const[page,setPage]=useState(0);const[selectedId,setSelectedId]=useState("");
  const [metadata,setMetadata]=useState<CatalogAssetMetadata|null>(null);const previewRef=useRef<HTMLDivElement>(null);
  const [exportMeshes,setExportMeshes]=useState<ParsedMesh[]>([]);
  const base=useMemo(()=>CLOTHING_CATALOG.filter(i=>i.kind===kind),[kind]);
  const categories=useMemo(()=>["Todos",...Array.from(new Set(base.map(i=>i.category))).sort()],[base]);
  const filtered=useMemo(()=>{const term=query.trim().toLowerCase();return base.filter(i=>(category==="Todos"||i.category===category)&&(!term||`${i.title} ${i.originalName} ${i.category}`.toLowerCase().includes(term)));},[base,query,category]);
  const pageCount=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
  const pageItems=useMemo(()=>filtered.slice(page*PAGE_SIZE,page*PAGE_SIZE+PAGE_SIZE),[filtered,page]);
  const selected=pageItems.find(i=>i.id===selectedId)||pageItems[0]||filtered[0];
  const galleryItems=useMemo(()=>pageItems.map(i=>({image:i.thumbnail,text:cleanCatalogTitle(i)})),[pageItems]);
  useEffect(()=>{setPage(0);setSelectedId("");},[kind,query,category]);
  useEffect(()=>{if(page>=pageCount)setPage(Math.max(0,pageCount-1));},[page,pageCount]);
  const onActive=useCallback((index:number)=>{const item=pageItems[index];if(item)setSelectedId(item.id);},[pageItems]);
  const switchKind=(next:"YDD"|"OBJ")=>{setKind(next);setQuery("");setCategory("Todos");};
  useEffect(()=>{setMetadata(null);setExportMeshes([]);},[selected?.id]);
  const updateMetadata=useCallback((value:CatalogAssetMetadata)=>setMetadata(value),[]);
  const updateExportMeshes=useCallback((value:ParsedMesh[])=>setExportMeshes(value),[]);
  const downloadSelectedObj=useCallback(()=>{if(!selected||selected.kind!=="YDD"||!exportMeshes.length)return;const fileName=selected.originalName.replace(/\.ydd$/i,".obj");const url=URL.createObjectURL(new Blob([buildObj(exportMeshes,fileName.replace(/\.obj$/i,""))],{type:"text/plain;charset=utf-8"}));const anchor=document.createElement("a");anchor.href=url;anchor.download=fileName;anchor.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);},[selected,exportMeshes]);
  const gender=selected?detectClothingGender(selected.originalName):null;

  return <ToolShell title="CLOTHING CATALOG" badge="96 ASSETS" onBack={onBack}>
    <div className="v8122-catalog">
      <header className="v8122-catalog-bar">
        <div className="v8122-brand"><Shirt size={17}/><div><strong>CATÁLOGO DE ROUPAS</strong><span>YDD e OBJ separados · download individual</span></div></div>
        <div className="v8122-kind-tabs"><button className={kind==="YDD"?"active":""} onClick={()=>switchKind("YDD")}><FileBox size={13}/> YDD <b>73</b></button><button className={kind==="OBJ"?"active":""} onClick={()=>switchKind("OBJ")}><Box size={13}/> OBJ <b>23</b></button></div>
        <div className="tool-search v8122-search"><Search size={14}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={`Buscar ${kind}…`}/></div>
        <select value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select>
      </header>

      <section className="v8122-gallery-card">
        <div className="v8122-gallery-head"><div><strong>{kind === "YDD" ? "DRAWABLES YDD" : "MODELOS OBJ"}</strong><span>{filtered.length} peça(s) · arraste ou use ← →</span></div><div className="v8122-page"><button disabled={page===0} onClick={()=>setPage(p=>Math.max(0,p-1))}><ChevronLeft size={14}/></button><b>{page+1}/{pageCount}</b><button disabled={page>=pageCount-1} onClick={()=>setPage(p=>Math.min(pageCount-1,p+1))}><ChevronRight size={14}/></button></div></div>
        {galleryItems.length?<div className="v8122-circular-wrap" key={`${kind}-${page}-${query}-${category}`}><CircularGallery items={galleryItems} bend={3} textColor="#ffffff" borderRadius={0.05} scrollEase={0.02} scrollSpeed={2} fontUrl={ORBITRON} font="bold 30px Orbitron" onActiveIndexChange={onActive}/></div>:<div className="v8122-empty"><Box size={28}/><strong>Nenhuma roupa encontrada</strong><span>Tente outro termo ou categoria.</span></div>}
      </section>

      {selected&&<section className="v8122-selected">
        <div className="v8122-selected-info"><NextImage src={selected.thumbnail} alt={cleanCatalogTitle(selected)} width={112} height={112} loading="eager" fetchPriority="high"/><div><span className="v8122-format">{selected.kind}</span><h2>{cleanCatalogTitle(selected)}</h2><p>{selected.originalName}</p><div className="v8122-meta"><span>{selected.category}</span><span>{gender?gender==="male"?"Masculino":"Feminino":"Gênero não informado"}</span><span>{readableBytes(selected.size)}</span></div><small className="v8122-texture-info">{selected.kind==="YDD"?(metadata?`${metadata.meshes} mesh(es) · ${metadata.materials} material(is) · ${metadata.textureReferences} referência(s) de textura`:"Lendo materiais e referências de textura…"):(selected.mtlUrl?"Material MTL disponível":"OBJ sem material externo informado")}</small><div className="v8122-selected-actions"><button onClick={()=>previewRef.current?.scrollIntoView({behavior:"smooth",block:"center"})}><Eye size={14}/> Preview</button>{selected.kind==="YDD"&&onTexturize?<button onClick={()=>onTexturize(selected)}><Palette size={14}/> Texturizar</button>:null}<a href={selected.assetUrl} download={selected.originalName}><Download size={15}/> Baixar {selected.kind}</a>{selected.kind==="YDD"?<button disabled={!exportMeshes.length} onClick={downloadSelectedObj}><Download size={15}/> Baixar OBJ</button>:null}</div></div></div>
        <div className="v8122-selected-preview" ref={previewRef}><header><Rotate3D size={14}/><strong>PREVIEW 3D REAL</strong><span>arraste para girar · scroll para zoom</span></header><div className="v8122-preview-stage" key={selected.id}>{selected.kind==="YDD"?<YddPreview item={selected} onMetadata={updateMetadata} onMeshes={updateExportMeshes}/>:<ObjPreview item={selected}/>}</div></div>
      </section>}
    </div>
  </ToolShell>;
}
