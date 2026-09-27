"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Download, Image as ImageIcon, Move, RefreshCw, Replace, RotateCw, Search, Scan, Scaling } from "lucide-react";
import { decodeTexture, createDds } from "@/lib/rage/texture";
import type { ParsedMesh, ParsedTexture } from "@/lib/rage/types";
import { textureKey } from "@/lib/rage/texture-target";
import type { PedBone, PedTextureOverride } from "@/lib/ped-studio/types";
import type { PedTextureBinding } from "@/lib/ped-studio/texture-binding";

function texturePixels(texture: ParsedTexture, override?: PedTextureOverride) {
  return { rgba: override?.rgba || decodeTexture(texture), width: override?.width || texture.width, height: override?.height || texture.height };
}

export function TextureThumb({ texture, override, active, onClick }: { texture: ParsedTexture; override?: PedTextureOverride; active?: boolean; onClick: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const { rgba, width, height } = texturePixels(texture, override);
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
      ctx.putImageData(new ImageData(clamped, width, height), 0, 0);
    } catch { /* thumbnail remains blank */ }
  }, [texture, override]);
  return <button className={`ped-texture-card ${active ? "active" : ""}`} onClick={onClick}><canvas ref={canvasRef}/><span>{texture.name}</span><small>{texture.width}×{texture.height} · {texture.formatName}</small></button>;
}

export function PedTextureBrowser({ textures, overrides, selectedName, bindings, onSelect, onReplace, onExportPng, onExportDds, onSelectMesh }: { textures: ParsedTexture[]; overrides: Record<string, PedTextureOverride>; selectedName: string; bindings?: Map<string, PedTextureBinding>; onSelect: (name: string) => void; onReplace: () => void; onExportPng: () => void; onExportDds: () => void; onSelectMesh?: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => textures.filter((texture) => texture.name.toLowerCase().includes(query.trim().toLowerCase())), [textures, query]);
  const selected = textures.find((texture) => texture.name === selectedName) || visible[0];
  const binding = selected ? bindings?.get(textureKey(selected.name)) : undefined;
  return <div className="ped-browser-panel"><div className="ped-panel-toolbar"><label><Search size={13}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar textura"/></label><span>{textures.length} texture(s)</span></div><div className="ped-texture-grid">{visible.map((texture) => <TextureThumb key={`${texture.sourceFileName}-${texture.name}`} texture={texture} override={overrides[textureKey(texture.name)]} active={selected?.name === texture.name} onClick={() => onSelect(texture.name)}/>)}</div>{selected && <div className="ped-selected-texture ped-selected-texture-rich"><div><ImageIcon size={16}/><span><b>{selected.name}</b><small>{selected.width}×{selected.height} · {selected.mipLevels} mip(s) · {selected.formatName}</small><small>{binding?.references.length ? `Used by ${new Set(binding.references.map((ref) => ref.meshId)).size} mesh(es)` : "UNUSED · nenhuma referência de shader recuperada"}</small></span></div><div><button onClick={onReplace}><Replace size={13}/> Replace</button><button onClick={onExportPng}><Download size={13}/> PNG</button><button onClick={onExportDds}><Download size={13}/> DDS</button></div></div>}{binding?.references.length ? <div className="ped-texture-usage"><b>USED BY</b>{binding.references.slice(0, 24).map((ref, index) => <button key={`${ref.meshId}:${ref.slot}:${index}`} onClick={() => onSelectMesh?.(ref.meshId)}><span>{ref.meshName}</span><small>{ref.materialName} · {ref.slot.toUpperCase()} · {ref.shaderParameter || `sampler ${ref.samplerType ?? "?"}`}</small></button>)}</div> : null}</div>;
}

export function PedUvViewer({ mesh, texture, override }: { mesh?: ParsedMesh; texture?: ParsedTexture; override?: PedTextureOverride }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = 760;
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#111417"; ctx.fillRect(0, 0, size, size);
    if (texture) {
      try {
        const { rgba, width, height } = texturePixels(texture, override);
        const tmp = document.createElement("canvas"); tmp.width = width; tmp.height = height;
        const tctx = tmp.getContext("2d");
        if (tctx) {
          const clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
          tctx.putImageData(new ImageData(clamped, width, height), 0, 0);
          ctx.globalAlpha = .55; ctx.drawImage(tmp, 0, 0, size, size); ctx.globalAlpha = 1;
        }
      } catch { /* background optional */ }
    }
    if (!mesh?.uvs.length) return;
    ctx.strokeStyle = "rgba(255,255,255,.88)"; ctx.lineWidth = 1;
    const uv = mesh.uvs;
    for (let i = 0; i + 2 < mesh.indices.length; i += 3) {
      const ids = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]];
      ctx.beginPath();
      ids.forEach((id, j) => {
        const x = uv[id * 2] * size; const y = (1 - uv[id * 2 + 1]) * size;
        if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath(); ctx.stroke();
    }
  }, [mesh, texture, override]);
  return <div className="ped-uv-wrap">{mesh ? <><header><b>{mesh.name}</b><small>UV channel {mesh.uvChannel ?? 0} · {Math.floor(mesh.indices.length / 3).toLocaleString()} tris</small></header><canvas ref={canvasRef}/></> : <div className="ped-empty-mini">Selecione uma mesh para visualizar o UV.</div>}</div>;
}


type UvIsland = { id: number; vertices: number[]; faces: number[] };

function computeUvIslands(mesh: ParsedMesh) {
  const count = Math.floor(mesh.uvs.length / 2);
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i += 1) parent[i] = i;
  const find = (x: number): number => { let r = x; while (parent[r] !== r) r = parent[r]; while (parent[x] !== x) { const n = parent[x]; parent[x] = r; x = n; } return r; };
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[rb] = ra; };
  for (let i = 0; i + 2 < mesh.indices.length; i += 3) { const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2]; if (a < count && b < count && c < count) { union(a, b); union(b, c); } }
  const groups = new Map<number, { vertices: Set<number>; faces: number[] }>();
  for (let face = 0; face * 3 + 2 < mesh.indices.length; face += 1) {
    const ids = [mesh.indices[face * 3], mesh.indices[face * 3 + 1], mesh.indices[face * 3 + 2]];
    const root = find(ids[0]); const group = groups.get(root) || { vertices: new Set<number>(), faces: [] };
    ids.forEach((id) => group.vertices.add(id)); group.faces.push(face); groups.set(root, group);
  }
  return [...groups.values()].map((group, id) => ({ id, vertices: [...group.vertices], faces: group.faces } satisfies UvIsland));
}

export function PedUvEditor({ mesh, uvs, texture, override, onLive, onCommit, onFacesChange }: { mesh?: ParsedMesh; uvs?: Float32Array; texture?: ParsedTexture; override?: PedTextureOverride; onLive?: (uvs: Float32Array) => void; onCommit?: (uvs: Float32Array, label: string) => void; onFacesChange?: (faces: number[]) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [localUvs, setLocalUvs] = useState<Float32Array>(() => new Float32Array(uvs || mesh?.uvs || []));
  const [selectedIsland, setSelectedIsland] = useState(0);
  const [textureOpacity, setTextureOpacity] = useState(.62);
  const [uvOpacity, setUvOpacity] = useState(.95);
  const [wire, setWire] = useState(1);
  const drag = useRef<{ x: number; y: number; start: Float32Array; current: Float32Array; island: number } | null>(null);
  const islands = useMemo(() => mesh ? computeUvIslands(mesh) : [], [mesh]);
  const faceToIsland = useMemo(() => {
    const count = mesh ? Math.floor(mesh.indices.length / 3) : 0; const map = new Int32Array(count); map.fill(-1);
    islands.forEach((island) => island.faces.forEach((face) => { if (face < map.length) map[face] = island.id; })); return map;
  }, [mesh, islands]);
  useEffect(() => {
    setLocalUvs(new Float32Array(uvs || mesh?.uvs || []));
    setSelectedIsland(0);
    drag.current = null;
  }, [mesh?.id]);
  useEffect(() => {
    // Parent receives a fresh Float32Array on every live drag frame. Do not reset
    // the local selection/drag from that echo; only sync external history changes.
    if (drag.current) return;
    setLocalUvs(new Float32Array(uvs || mesh?.uvs || []));
  }, [uvs, mesh?.uvs]);
  useEffect(() => { onFacesChange?.(islands.find((item) => item.id === selectedIsland)?.faces || []); }, [selectedIsland, islands, onFacesChange]);

  const draw = () => {
    const canvas = canvasRef.current; if (!canvas || !mesh) return;
    const size = 820; canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext("2d"); if (!ctx) return;
    ctx.fillStyle = "#101316"; ctx.fillRect(0, 0, size, size);
    if (texture) try {
      const { rgba, width, height } = texturePixels(texture, override); const tmp = document.createElement("canvas"); tmp.width = width; tmp.height = height;
      const tctx = tmp.getContext("2d"); if (tctx) { tctx.putImageData(new ImageData(rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba), width, height), 0, 0); ctx.globalAlpha = textureOpacity; ctx.drawImage(tmp, 0, 0, size, size); }
    } catch { /* texture is optional */ }
    ctx.globalAlpha = 1; ctx.strokeStyle = "rgba(255,255,255,.08)"; ctx.lineWidth = 1; for (let i=1;i<8;i++){ const q=i*size/8;ctx.beginPath();ctx.moveTo(q,0);ctx.lineTo(q,size);ctx.moveTo(0,q);ctx.lineTo(size,q);ctx.stroke(); }
    ctx.globalAlpha = uvOpacity;
    for (let face = 0; face * 3 + 2 < mesh.indices.length; face += 1) {
      const active = faceToIsland[face] === selectedIsland;
      ctx.strokeStyle = active ? "#ff6846" : "rgba(255,255,255,.86)"; ctx.lineWidth = active ? wire + 1 : wire;
      ctx.beginPath();
      for (let c=0;c<3;c++){ const id=mesh.indices[face*3+c]; const u=localUvs[id*2], v=localUvs[id*2+1]; const x=(u-Math.floor(u))*size; const y=(1-(v-Math.floor(v)))*size; if(c===0)ctx.moveTo(x,y);else ctx.lineTo(x,y); }
      ctx.closePath(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  useEffect(draw, [mesh, localUvs, texture, override, textureOpacity, uvOpacity, wire, selectedIsland, islands, faceToIsland]);
  if (!mesh) return <div className="ped-empty-mini">Selecione uma mesh para editar o UV real.</div>;

  const chooseIsland = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect(); const px=(event.clientX-rect.left)/rect.width; const py=1-(event.clientY-rect.top)/rect.height;
    let best=0,bestD=Infinity;
    islands.forEach((island)=>{ island.vertices.forEach((id)=>{ const u=localUvs[id*2]-Math.floor(localUvs[id*2]),v=localUvs[id*2+1]-Math.floor(localUvs[id*2+1]); const d=(u-px)**2+(v-py)**2;if(d<bestD){bestD=d;best=island.id;} }); });
    setSelectedIsland(best); const start = new Float32Array(localUvs); drag.current={x:event.clientX,y:event.clientY,start,current:start,island:best}; event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const state=drag.current;if(!state)return; const rect=event.currentTarget.getBoundingClientRect();const du=(event.clientX-state.x)/rect.width;const dv=-(event.clientY-state.y)/rect.height; const next=new Float32Array(state.start); const island=islands.find((item)=>item.id===state.island); island?.vertices.forEach((id)=>{next[id*2]+=du;next[id*2+1]+=dv;}); state.current=next; setLocalUvs(next);onLive?.(next);
  };
  const finish = (event: ReactPointerEvent<HTMLCanvasElement>) => { const state=drag.current;if(!state)return;drag.current=null;event.currentTarget.releasePointerCapture?.(event.pointerId);const finalUvs=new Float32Array(state.current);setLocalUvs(finalUvs);onCommit?.(finalUvs,"Move UV Island"); };
  const transform = (kind: "rotate"|"scale", value: number) => { const island=islands.find((item)=>item.id===selectedIsland);if(!island?.vertices.length)return;const next=new Float32Array(localUvs);let cu=0,cv=0;island.vertices.forEach((id)=>{cu+=next[id*2];cv+=next[id*2+1];});cu/=island.vertices.length;cv/=island.vertices.length;island.vertices.forEach((id)=>{const u=next[id*2]-cu,v=next[id*2+1]-cv;if(kind==="scale"){next[id*2]=cu+u*value;next[id*2+1]=cv+v*value;}else{const a=value,c=Math.cos(a),si=Math.sin(a);next[id*2]=cu+u*c-v*si;next[id*2+1]=cv+u*si+v*c;}});setLocalUvs(next);onLive?.(next);onCommit?.(next,kind==="scale"?"Scale UV Island":"Rotate UV Island"); };
  const reset = () => { const next=new Float32Array(mesh.uvs);setLocalUvs(next);onLive?.(next);onCommit?.(next,"Restore UV"); };
  let minU=Infinity,maxU=-Infinity,minV=Infinity,maxV=-Infinity;for(let i=0;i+1<localUvs.length;i+=2){minU=Math.min(minU,localUvs[i]);maxU=Math.max(maxU,localUvs[i]);minV=Math.min(minV,localUvs[i+1]);maxV=Math.max(maxV,localUvs[i+1]);}
  return <div className="ped-uv-editor"><div className="ped-uv-toolbar"><button className="active"><Move size={13}/> Move</button><button onClick={()=>transform("rotate",Math.PI/12)}><RotateCw size={13}/> Rotate 15°</button><button onClick={()=>transform("scale",.9)}><Scaling size={13}/> Scale -</button><button onClick={()=>transform("scale",1.1)}><Scaling size={13}/> Scale +</button><button onClick={reset}><RefreshCw size={13}/> Restore UV</button><span>Island {selectedIsland+1}/{Math.max(1,islands.length)}</span></div><div className="ped-uv-main"><canvas ref={canvasRef} onPointerDown={chooseIsland} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}/><aside><b>UV DEBUG</b><dl><div><dt>Channel</dt><dd>{mesh.uvChannel ?? 0}</dd></div><div><dt>Vertices</dt><dd>{localUvs.length/2}</dd></div><div><dt>Triangles</dt><dd>{Math.floor(mesh.indices.length/3)}</dd></div><div><dt>Islands</dt><dd>{islands.length}</dd></div><div><dt>Min U/V</dt><dd>{minU.toFixed(3)} / {minV.toFixed(3)}</dd></div><div><dt>Max U/V</dt><dd>{maxU.toFixed(3)} / {maxV.toFixed(3)}</dd></div><div><dt>Flip Y</dt><dd>image once · UV untouched</dd></div></dl><label>Texture opacity<input type="range" min="0" max="1" step="0.05" value={textureOpacity} onChange={(e)=>setTextureOpacity(Number(e.target.value))}/></label><label>UV opacity<input type="range" min="0.2" max="1" step="0.05" value={uvOpacity} onChange={(e)=>setUvOpacity(Number(e.target.value))}/></label><label>Wire<input type="range" min="0.5" max="3" step="0.5" value={wire} onChange={(e)=>setWire(Number(e.target.value))}/></label><p><Scan size={12}/> Arraste uma ilha. O mesmo Float32Array alimenta o viewport e o patch binário do YDD/YFT.</p></aside></div></div>;
}

export function PedSkeletonViewer({ bones, selectedId, onSelect }: { bones: PedBone[]; selectedId: string; onSelect: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const visible = bones.filter((bone) => bone.name.toLowerCase().includes(query.toLowerCase()));
  const selected = bones.find((bone) => bone.id === selectedId) || visible[0];
  return <div className="ped-skeleton-panel"><div className="ped-panel-toolbar"><label><Search size={13}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar bone"/></label><span>{bones.length} bone name(s)</span></div><div className="ped-bone-grid"><div>{visible.map((bone) => <button key={bone.id} className={selected?.id === bone.id ? "active" : ""} onClick={() => onSelect(bone.id)}><b>{bone.name}</b><small>0x{bone.sourceOffset.toString(16).toUpperCase()}</small></button>)}</div><aside>{selected ? <><span>Bone</span><h3>{selected.name}</h3><dl><div><dt>ID estável</dt><dd>{selected.id}</dd></div><div><dt>Origem</dt><dd>{selected.source}</dd></div><div><dt>Offset</dt><dd>0x{selected.sourceOffset.toString(16).toUpperCase()}</dd></div><div><dt>Native index</dt><dd>{selected.index ?? "—"}</dd></div><div><dt>Bone ID</dt><dd>{selected.boneId ?? "—"}</dd></div><div><dt>Parent</dt><dd>{selected.parentId || "ROOT / não recuperado"}</dd></div><div><dt>Children</dt><dd>{selected.children.length}</dd></div><div><dt>Translation</dt><dd>{selected.translation?.map((value) => value.toFixed(4)).join(", ") || "—"}</dd></div><div><dt>Scale</dt><dd>{selected.scale?.map((value) => value.toFixed(4)).join(", ") || "—"}</dd></div></dl><p>{selected.source === "ydd-skeleton" ? "Hierarchy e transforms vieram do Skeleton nativo referenciado pelo Drawable." : "Fallback: somente nomes confiáveis foram recuperados; relações não são inventadas."}</p></> : <p>Nenhum bone confiável recuperado.</p>}</aside></div></div>;
}

export function textureToPngBlob(texture: ParsedTexture, override?: PedTextureOverride): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      const { rgba, width, height } = texturePixels(texture, override);
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Canvas indisponível.");
      const clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
      ctx.putImageData(new ImageData(clamped, width, height), 0, 0);
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Falha ao gerar PNG.")), "image/png");
    } catch (error) { reject(error); }
  });
}

export function textureToDdsBlob(texture: ParsedTexture) { return new Blob([createDds(texture)], { type: "application/octet-stream" }); }
