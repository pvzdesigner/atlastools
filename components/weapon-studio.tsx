"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import { Crosshair, Download, FileCode2, FolderOpen, Hand, ImagePlus, LoaderCircle, Search, UploadCloud } from "lucide-react";
import { NATIVE_WEAPONS, type NativeWeaponCategory, type NativeWeaponRecord } from "@/lib/native-catalog";
import { collectResourceEntries, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { indexResourceEntries, listLocalAssets, recordsToFiles, weaponFilesFor, type LocalAssetRecord } from "@/lib/local-asset-library";
import { parseUploads } from "@/lib/rage/client";
import { downloadBlobWithCredits } from "@/lib/credits/client";
import type { ParsedAsset, ParsedTexture } from "@/lib/rage/types";
import { rebuildYtd } from "@/lib/rage/resource-rebuild";
import { preferredTextureForMeshes, resolveMeshTexture, textureKey, textureTargetScore } from "@/lib/rage/texture-target";
import { sanitizeParsedMeshForPreview } from "@/lib/rage/preview-geometry";
import { buildWeaponUvGroups, smartWeaponUvGroup } from "@/lib/rage/weapon-uv-organizer";
import { ModelPreview } from "./model-preview";
import { TextureWorkbench, type TextureWorkbenchHandle } from "./texture-workbench";
import { ToolShell } from "./tool-shell";

function safeGameName(value: string) { return value.replace(/[^a-zA-Z0-9_.-]+/g, "_").slice(0, 80) || "ragecore_texture"; }
const CATEGORIES: NativeWeaponCategory[] = ["Heavy","Shotgun","Sniper","Fire Extinguisher","Thrown","Pistol","SMG","Petrol Can","Melee","Hacking Device","Stun Gun","Rifle","Machine Gun","Unarmed","Metal Detector"];
const CATEGORY_COUNTS = Object.fromEntries(CATEGORIES.map((category) => [category, NATIVE_WEAPONS.filter((weapon) => weapon.category === category).length])) as Record<NativeWeaponCategory, number>;

function attachmentKindForMesh(name: string) {
  const lower = name.toLowerCase();
  if (/scope|sight|optic/.test(lower)) return "Mira";
  if (/muzzle|barrel|suppress|silencer/.test(lower)) return "Cano";
  if (/clip|magazine|mag_/.test(lower)) return "Carregador";
  if (/flash|laser|light/.test(lower)) return "Lanterna/Laser";
  if (/stock|butt/.test(lower)) return "Coronha";
  return null;
}

function patchValue(xmlText: string, tag: string, value: number) {
  const re = new RegExp(`<${tag}\\s+value=["']([^"']*)["']\\s*\\/?>(?:</${tag}>)?`, "i");
  if (re.test(xmlText)) return xmlText.replace(re, `<${tag} value="${value.toFixed(4)}" />`);
  return xmlText;
}

function patchWeaponMeta(source: string, weaponId: string, stats: { damage: number; accuracy: number; recoil: number; cadence: number; reload: number }) {
  if (!source.trim()) return `<!-- RageCore generated balance override for ${weaponId} -->\n<CWeaponInfoBlob><Infos><Item><Name>${weaponId}</Name><Damage value="${stats.damage.toFixed(4)}"/><AccuracySpread value="${stats.accuracy.toFixed(4)}"/><RecoilAccuracyMax value="${stats.recoil.toFixed(4)}"/><TimeBetweenShots value="${stats.cadence.toFixed(4)}"/><ReloadTimeMP value="${stats.reload.toFixed(4)}"/></Item></Infos></CWeaponInfoBlob>`;
  const index = source.toLowerCase().indexOf(`<name>${weaponId.toLowerCase()}</name>`);
  if (index < 0) return source;
  const start = source.lastIndexOf("<Item", index); const end = source.indexOf("</Item>", index);
  if (start < 0 || end < 0) return source;
  let item = source.slice(start, end + 7);
  item = patchValue(item, "Damage", stats.damage);
  item = patchValue(item, "AccuracySpread", stats.accuracy);
  item = patchValue(item, "RecoilAccuracyMax", stats.recoil);
  item = patchValue(item, "TimeBetweenShots", stats.cadence);
  item = patchValue(item, "ReloadTimeMP", stats.reload);
  return source.slice(0,start)+item+source.slice(end+7);
}

export function WeaponStudio({ onBack, title = "WEAPON SKINS" }: { onBack: () => void; title?: string }) {
  const libraryRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const customRef = useRef<HTMLInputElement>(null);
  const artworkRef = useRef<HTMLInputElement>(null);
  const replaceTextureRef = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<TextureWorkbenchHandle>(null);
  const sheetDocsRef = useRef<Map<string, ImageData>>(new Map());
  const [category,setCategory]=useState<NativeWeaponCategory>("Pistol");
  const [query,setQuery]=useState("");
  const [weapon,setWeapon]=useState<NativeWeaponRecord>(NATIVE_WEAPONS[0]);
  const [library,setLibrary]=useState<LocalAssetRecord[]>([]);
  const [assets,setAssets]=useState<ParsedAsset[]>([]);
  const [entries,setEntries]=useState<ResourceEntry[]>([]);
  const [files,setFiles]=useState<File[]>([]);
  const [loading,setLoading]=useState(false);
  const [notice,setNotice]=useState("Indexe seus arquivos nativos uma vez. Depois basta escolher a arma e importar o PNG da skin.");
  const [textureName,setTextureName]=useState("");
  const [wireframe,setWireframe]=useState(false);
  const [hands,setHands]=useState(false);
  const [attachments,setAttachments]=useState<Record<string,boolean>>({});
  const [stats,setStats]=useState({damage:30,accuracy:.35,recoil:1,cadence:.12,reload:2.1});
  const [liveCanvas,setLiveCanvas]=useState<HTMLCanvasElement|null>(null);
  const [paintOn3d,setPaintOn3d]=useState(false);
  const [customWeaponName,setCustomWeaponName]=useState("");
  const [uvScope,setUvScope]=useState<"smart"|"piece"|"all">("smart");
  const [uvGroupId,setUvGroupId]=useState("");
  const [panel,setPanel]=useState<"skin"|"setup"|"export">("skin");
  const [includeMeta,setIncludeMeta]=useState(false);
  const [statsTouched,setStatsTouched]=useState(false);

  useEffect(() => {
    // CanvasTexture cannot reliably recover on every browser if it is first
    // uploaded while the backing canvas is still 0x0. Start with a valid GPU
    // surface; TextureWorkbench replaces its pixels as soon as the diffuse loads.
    const canvas = document.createElement("canvas");
    canvas.width = 512; canvas.height = 512;
    setLiveCanvas(canvas);
    void listLocalAssets("weapon").then(setLibrary).catch(() => undefined);
  }, []);
  const filtered=useMemo(()=>NATIVE_WEAPONS.filter((item)=>item.category===category&&`${item.label} ${item.id}`.toLowerCase().includes(query.toLowerCase())),[category,query]);
  const meshes=useMemo(()=>assets.flatMap(a=>a.drawables.flatMap(d=>d.meshes)).filter(m=>m.lod===0),[assets]);
  const previewMeshes=useMemo(()=>meshes.map((mesh)=>sanitizeParsedMeshForPreview(mesh,18)).filter((mesh)=>mesh.indices.length>=3),[meshes]);
  const textures=useMemo<ParsedTexture[]>(()=>assets.flatMap(a=>a.textures),[assets]);
  const editableTextures=useMemo(()=>{
    const ranked=[...textures].sort((a,b)=>textureTargetScore(b,"weapon")-textureTargetScore(a,"weapon"));
    const useful=ranked.filter((texture)=>textureTargetScore(texture,"weapon")>=0 && Math.min(texture.width,texture.height)>=64);
    return useful.length?useful:ranked;
  },[textures]);
  const selectedTexture=useMemo(()=>editableTextures.find(t=>textureKey(t.name)===textureKey(textureName))||preferredTextureForMeshes(meshes,editableTextures,"weapon")||editableTextures[0]||textures[0],[editableTextures,textures,textureName,meshes]);
  const bodyMeshes=useMemo(()=>meshes.filter((mesh)=>!attachmentKindForMesh(`${mesh.name} ${mesh.materialName}`)),[meshes]);
  const editingMeshes=useMemo(()=>{
    const key=textureKey(selectedTexture?.name); if(!key) return bodyMeshes.length?bodyMeshes:meshes;
    const matched=meshes.filter((mesh)=>textureKey(resolveMeshTexture(mesh,textures,"weapon")?.name)===key||[mesh.materialName,mesh.textureName,...(mesh.textureNames||[])].some((name)=>textureKey(name)===key));
    if(!matched.length) return bodyMeshes.length?bodyMeshes:meshes;
    const matchedTriangles=matched.reduce((sum,mesh)=>sum+Math.max(1,Math.floor(mesh.indices.length/3)),0);
    const bodyTriangles=(bodyMeshes.length?bodyMeshes:meshes).reduce((sum,mesh)=>sum+Math.max(1,Math.floor(mesh.indices.length/3)),0);
    // Parsers RAGE podem perder o nome do sampler em parte dos submeshes. Se a
    // sheet escolhida só casar com uma fração pequena do corpo, estenda o preview
    // ao corpo principal para a skin não "sumir" no 3D enquanto o UV está correto.
    return matchedTriangles/Math.max(1,bodyTriangles)<0.35?(bodyMeshes.length?bodyMeshes:meshes):matched;
  },[meshes,bodyMeshes,textures,selectedTexture]);
  // Weapon shaders are inconsistent about exposing the diffuse sampler name.
  // For skin preview, apply the selected live sheet to the complete weapon body
  // (attachments excluded) so the 3D preview cannot stay dark while the UV editor
  // is already showing the edited skin. Export still rebuilds only the selected YTD sheet.
  // Preview is intentionally broader than material-name matching. Custom weapon
  // shaders often omit sampler names, so every LOD0 mesh with usable UVs receives
  // the live diffuse. This prevents a valid skin from being visible in the UV
  // editor while the gun body stays on fallback colours.
  const uvGroups=useMemo(()=>buildWeaponUvGroups(editingMeshes,textures,selectedTexture),[editingMeshes,textures,selectedTexture]);
  const smartUvGroup=useMemo(()=>smartWeaponUvGroup(uvGroups),[uvGroups]);
  useEffect(()=>{
    if(!uvGroups.length){setUvGroupId("");return;}
    if(!uvGroupId||!uvGroups.some((group)=>group.id===uvGroupId))setUvGroupId(smartUvGroup?.id||uvGroups[0].id);
  },[uvGroups,smartUvGroup,uvGroupId]);
  const selectedUvGroup=useMemo(()=>uvGroups.find((group)=>group.id===uvGroupId)||smartUvGroup||uvGroups[0],[uvGroups,uvGroupId,smartUvGroup]);
  const uvGuideMeshes=useMemo(()=>{
    if(uvScope==="all")return editingMeshes;
    if(uvScope==="smart")return smartUvGroup?.meshes||editingMeshes.slice(0,1);
    return selectedUvGroup?.meshes||editingMeshes.slice(0,1);
  },[uvScope,editingMeshes,smartUvGroup,selectedUvGroup]);
  const uvTriangleCount=useMemo(()=>uvGuideMeshes.reduce((sum,mesh)=>sum+Math.floor(mesh.indices.length/3),0),[uvGuideMeshes]);
  const liveTextureMeshIds=useMemo(()=>new Set(editingMeshes.filter((mesh)=>mesh.uvs.length>=6).map((mesh)=>mesh.id)),[editingMeshes]);
  const hiddenAttachmentMeshes = useMemo(() => { const set = new Set<string>(); meshes.forEach((mesh) => { const kind = attachmentKindForMesh(`${mesh.name} ${mesh.materialName}`); if (kind && attachments[kind] === false) set.add(mesh.id); }); return set; }, [meshes, attachments]);
  const indexedForWeapon = useMemo(() => weaponFilesFor(library, weapon.id), [library, weapon.id]);
  const attachmentKinds = useMemo(() => {
    const counts = new Map<string, number>();
    meshes.forEach((mesh) => { const kind = attachmentKindForMesh(`${mesh.name} ${mesh.materialName}`); if (kind) counts.set(kind, (counts.get(kind) || 0) + 1); });
    return [...counts.entries()];
  }, [meshes]);
  const metaEntry = useMemo(() => entries.find((entry) => /weapons?.*\.meta$/i.test(baseName(entry.path)) || (extOf(entry.path) === "meta" && /weapon/i.test(entry.path))), [entries]);

  const load=async(incoming:File[], custom = false)=>{
    if (!incoming.length) { setAssets([]); setEntries([]); setFiles([]); return; }
    setLoading(true);
    try{
      const [parsed,resourceEntries]=await Promise.all([parseUploads(incoming),collectResourceEntries(incoming)]);
      sheetDocsRef.current.clear();
      setUvScope("smart"); setUvGroupId("");
      const inferred = baseName(resourceEntries.find((entry)=>["ydr","yft","ytd"].includes(extOf(entry.path)))?.path || "custom_weapon").replace(/\.(ydr|yft|ytd)$/i, "");
      setCustomWeaponName(custom ? inferred : "");
      const parsedMeshes=parsed.assets.flatMap(a=>a.drawables.flatMap(d=>d.meshes)).filter(m=>m.lod===0);
      const parsedTextures=parsed.assets.flatMap(a=>a.textures);
      const parsedEditable=[...parsedTextures].filter((texture)=>textureTargetScore(texture,"weapon")>=0&&Math.min(texture.width,texture.height)>=64);
      const preferred=preferredTextureForMeshes(parsedMeshes,parsedEditable.length?parsedEditable:parsedTextures,"weapon");
      setAssets(parsed.assets);setEntries(resourceEntries);setFiles(incoming);setTextureName(preferred?.name||parsedEditable[0]?.name||parsedTextures[0]?.name||"");
      const label = custom ? inferred : weapon.label;
      setNotice(`${label}: ${parsed.assets.flatMap(a=>a.drawables).length} drawable(s), ${parsed.assets.flatMap(a=>a.textures).length} textura(s). Diffuse ativa: ${preferred?.name || parsedTextures[0]?.name || "não detectada"}. O preview aplica a skin ao corpo principal mesmo quando o shader RAGE não expõe o sampler.`);
    }catch(e){setNotice(e instanceof Error?e.message:"Falha ao carregar arma.");setAssets([]);setFiles([]);}
    finally{setLoading(false);}
  };

  useEffect(() => {
    const records = weaponFilesFor(library, weapon.id);
    setAttachments({});
    sheetDocsRef.current.clear();
    workbenchRef.current?.clear();
    if (records.length) void load(recordsToFiles(records));
    else {
      setAssets([]);setEntries([]);setFiles([]);setTextureName("");setCustomWeaponName("");
      setNotice(`${weapon.label} ainda não está no índice local. Vincule a pasta de armas do GTA V uma vez; depois selecionar qualquer arma abre 3D + UV automaticamente.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weapon.id, library]);

  const indexArsenal=async(incoming:File[])=>{
    setLoading(true);setNotice("Indexando arsenal nativo neste navegador…");
    try{
      const resourceEntries=await collectResourceEntries(incoming);
      const indexed=await indexResourceEntries(resourceEntries);
      const all=await listLocalAssets("weapon");setLibrary(all);
      setNotice(`${indexed.filter(item=>item.kind==="weapon").length} arquivos de arma adicionados. ${new Set(all.map(item=>item.weaponId).filter(Boolean)).size} armas reconhecidas.`);
    }catch(e){setNotice(e instanceof Error?e.message:"Falha ao indexar arsenal.");}
    finally{setLoading(false);}
  };

  const applyArtwork=(file?:File)=>{if(!file)return;if(!selectedTexture){setNotice("Indexe/carregue os assets dessa arma primeiro para o RageCore saber qual UV usar.");return;}workbenchRef.current?.importImage(file);setNotice(`${file.name} adicionada como camada sobre ${selectedTexture.name}. Arraste, redimensione e rotacione no editor.`);};
  const replaceTexture=(file?:File)=>{if(!file)return;if(!selectedTexture){setNotice("Carregue a arma primeiro para o RageCore identificar a diffuse correta.");return;}workbenchRef.current?.replaceBaseImage(file,true);setNotice(`${file.name} aplicada sobre ${selectedTexture.name}. Pixels transparentes preservam a diffuse original e o preview 3D usa exatamente o mesmo composite.`);};

  const saveCurrentSheet = () => {
    if (!selectedTexture || !workbenchRef.current?.isDirty()) return;
    sheetDocsRef.current.set(selectedTexture.name, workbenchRef.current.exportImageData(selectedTexture.width, selectedTexture.height));
  };
  const changeSheet = (nextName: string) => {
    saveCurrentSheet();
    setTextureName(nextName);
  };

  const exportWeapon=async()=>{
    if(!selectedTexture || !workbenchRef.current)return;
    const weaponId = customWeaponName ? customWeaponName.toUpperCase() : weapon.id;
    const weaponLabel = customWeaponName || weapon.label;
    setNotice("Reconstruindo texture sheet(s) editadas…");
    try {
      const edited = new Map(sheetDocsRef.current);
      if (workbenchRef.current.isDirty() || edited.size === 0) edited.set(selectedTexture.name, workbenchRef.current.exportImageData(selectedTexture.width, selectedTexture.height));
      const ytdEntries = entries.filter((entry) => extOf(entry.path) === "ytd");
      if (!ytdEntries.length) throw new Error("YTD original da arma não encontrado para reconstrução.");
      const resource=`ragecore_${weaponId.toLowerCase().replace(/^weapon_/,"").replace(/[^a-z0-9_]+/g,"_")}_skin`;
      const zip=new JSZip();
      const rebuiltSheets: string[] = [];
      let rebuiltDictionaries = 0;
      for (const ytdEntry of ytdEntries) {
        const owned = textures.filter((texture) => texture.sourceFileName ? baseName(texture.sourceFileName).toLowerCase() === baseName(ytdEntry.path).toLowerCase() : ytdEntries.length === 1);
        const replacements = owned.flatMap((texture) => {
          const image = edited.get(texture.name);
          if (!image) return [];
          rebuiltSheets.push(texture.name);
          return [{ name: texture.name, rgba: image.data, width: image.width, height: image.height }];
        });
        if (!replacements.length) continue;
        zip.file(`stream/${baseName(ytdEntry.path)}`, rebuildYtd(ytdEntry.bytes, replacements));
        rebuiltDictionaries += 1;
      }
      if (!rebuiltDictionaries) throw new Error("Nenhuma texture sheet editada corresponde aos YTDs carregados.");
      const primaryYtd = ytdEntries[0];
      const ytdBase=safeGameName(baseName(primaryYtd.path).replace(/\.ytd$/i,""));
      zip.file("fxmanifest.lua",`fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\nauthor 'RageCore Tools'\ndescription '${weaponLabel} texture replacement'\n`);
      zip.file("ragecore_weapon_project.json",JSON.stringify({weapon:weaponId,txd:ytdBase,sheets:rebuiltSheets,mode:"rebuilt-ytd"},null,2));
      zip.file("README.txt",`RageCore Weapon Skins\r\n\r\nWeapon: ${weaponLabel} (${weaponId})\r\nTexture dictionaries rebuilt: ${rebuiltDictionaries}\r\nSheets: ${rebuiltSheets.join(", ")}\r\n\r\nSomente os YTDs editados são enviados. Modelo, stats, attachments e metadata permanecem intactos. Cada sheet continua ligada apenas às malhas que a usam.\r\n`);
      let metaNote = "";
      if (includeMeta) {
        let source = "";
        if (metaEntry) { try { source = new TextDecoder().decode(metaEntry.bytes); } catch { source = ""; } }
        const patched = patchWeaponMeta(source, weaponId, stats);
        zip.file(`data/${metaEntry ? safeGameName(baseName(metaEntry.path)) : "weapons.meta"}`, patched);
        metaNote = source && patched === source ? " weapons.meta incluído sem alteração (arma não encontrada no arquivo)." : " weapons.meta incluído com as estatísticas ajustadas.";
      }
      await downloadBlobWithCredits(await zip.generateAsync({type:"blob",compression:"DEFLATE",compressionOptions:{level:7}}),`${resource}.zip`);
      setNotice(`${weaponLabel}: ${rebuiltSheets.length} sheet(s) exportada(s) em ${rebuiltDictionaries} YTD(s).${metaNote}`);
    } catch (error) { setNotice(error instanceof Error ? `Falha no export: ${error.message}` : "Falha no export da arma."); }
  };

  const indexedCount=new Set(library.map(item=>item.weaponId).filter(Boolean)).size;

  const weaponLabel = customWeaponName || weapon.label;
  const weaponIdLabel = customWeaponName ? "ARMA PRÓPRIA" : weapon.id;
  const loaded = meshes.length > 0;
  const statFields: { key: keyof typeof stats; label: string; min: number; max: number; step: number; hint: string }[] = [
    { key: "damage", label: "Dano", min: 0, max: 250, step: 1, hint: "Damage" },
    { key: "accuracy", label: "Dispersão", min: 0, max: 5, step: 0.01, hint: "AccuracySpread" },
    { key: "recoil", label: "Recuo", min: 0, max: 5, step: 0.01, hint: "RecoilAccuracyMax" },
    { key: "cadence", label: "Intervalo entre tiros", min: 0, max: 3, step: 0.01, hint: "TimeBetweenShots" },
    { key: "reload", label: "Tempo de recarga", min: 0, max: 10, step: 0.05, hint: "ReloadTimeMP" },
  ];
  const steps: { id: "model" | "skin" | "setup" | "export"; n: string; label: string; done: boolean }[] = [
    { id: "model", n: "01", label: "Modelo", done: loaded },
    { id: "skin", n: "02", label: "Textura e skin", done: loaded && panel !== "skin" },
    { id: "setup", n: "03", label: "Acessórios e stats", done: statsTouched || Object.values(attachments).some((v) => v === false) },
    { id: "export", n: "04", label: "Exportar", done: false },
  ];

  return <ToolShell title="Weapon Studio" badge="LIVE" onBack={onBack}>
    <input ref={libraryRef} hidden type="file" multiple accept=".zip,.rar,.7z,.oiv,.rpf,.ydr,.yft,.ytd,.meta,.xml" onChange={(e)=>{if(e.target.files)void indexArsenal(Array.from(e.target.files));e.currentTarget.value="";}}/>
    <input ref={folderRef} hidden type="file" multiple {...({ webkitdirectory: "", directory: "" } as { webkitdirectory: string; directory: string })} onChange={(e)=>{if(e.target.files)void indexArsenal(Array.from(e.target.files));e.currentTarget.value="";}}/>
    <input ref={customRef} hidden type="file" multiple accept=".zip,.rar,.7z,.oiv,.rpf,.ydr,.yft,.ytd,.meta,.xml" onChange={(e)=>{if(e.target.files)void load(Array.from(e.target.files),true);e.currentTarget.value="";}}/>
    <input ref={artworkRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e)=>{applyArtwork(e.target.files?.[0]);e.currentTarget.value="";}}/>
    <input ref={replaceTextureRef} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(e)=>{replaceTexture(e.target.files?.[0]);e.currentTarget.value="";}}/>
    <div className="rcw">
      <nav className="rcw-steps" aria-label="Etapas do Weapon Studio">
        {steps.map((step) => {
          const active = step.id === "model" ? !loaded : panel === step.id;
          return <button key={step.id} type="button" className={"rcw-step " + (active ? "active " : "") + (step.done ? "done" : "")} aria-current={active ? "step" : undefined} onClick={() => {
            if (step.id === "model") { document.querySelector<HTMLInputElement>(".rcw-search input")?.focus(); return; }
            setPanel(step.id);
          }}><span>{step.n}</span>{step.label}</button>;
        })}
        <p className="rcw-status" role="status" aria-live="polite">{loading ? "Carregando…" : notice}</p>
      </nav>
      <div className="rcw-grid">
        <aside className="rcw-left" aria-label="Modelo">
          <section className="rcw-block rcw-arsenal">
            <header className="rcw-block-head"><span>01</span><h3>Modelo</h3><em>{NATIVE_WEAPONS.length} armas</em></header>
            <div className="tool-search rcw-search"><Search size={13}/><input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Buscar arma ou spawn name…"/></div>
            <select aria-label="Categoria" value={category} onChange={(e)=>setCategory(e.target.value as NativeWeaponCategory)}>{CATEGORIES.map(c=><option key={c} value={c}>{c} ({CATEGORY_COUNTS[c]})</option>)}</select>
            <div className="rcw-list">{filtered.map(item=>{
              const ready = weaponFilesFor(library,item.id).length > 0;
              return <button key={item.id} type="button" className={weapon.id===item.id && !customWeaponName ? "active" : ""} onClick={()=>setWeapon(item)}>
                <b>{item.label}</b>
                <small><i className={ready ? "ok" : ""}/>{ready ? "3D + UV prontos" : "sem modelo local"} · {item.id}</small>
              </button>;
            })}{!filtered.length && <p className="rcw-empty-list">Nenhuma arma encontrada.</p>}</div>
          </section>
          <section className="rcw-block">
            <header className="rcw-block-head"><h3>Arquivos 3D / UV</h3><em>{indexedCount}/{NATIVE_WEAPONS.length}</em></header>
            <button type="button" className="rcw-btn primary" onClick={()=>folderRef.current?.click()}><FolderOpen size={14}/> {indexedCount ? "Atualizar pasta vinculada" : "Vincular pasta de armas"}</button>
            <div className="rcw-btn-row">
              <button type="button" className="rcw-btn" onClick={()=>libraryRef.current?.click()}><UploadCloud size={14}/> ZIP / YDR / YFT / YTD</button>
              <button type="button" className="rcw-btn" onClick={()=>customRef.current?.click()}><UploadCloud size={14}/> Arma própria</button>
            </div>
            <small className="rcw-help">{indexedCount ? indexedCount + " arma(s) indexada(s). Clique em uma arma da lista para abrir modelo e UV." : "Vincule a pasta de armas uma vez. Depois, clicar numa arma abre o 3D e o UV automaticamente."}</small>
          </section>
        </aside>

        <section className="rcw-stage" aria-label="Preview 3D">
          <header className="rcw-stage-head">
            <div><Crosshair size={14}/><b>{weaponLabel}</b><span>{loaded ? meshes.length + " malha(s) · " + textures.length + " textura(s)" : weaponIdLabel}</span></div>
            {loaded && <div className="rcw-stage-actions">
              <button type="button" className={hands ? "active" : ""} aria-pressed={hands} onClick={()=>setHands(v=>!v)}><Hand size={13}/> Mãos</button>
              <button type="button" className={wireframe ? "active" : ""} aria-pressed={wireframe} onClick={()=>setWireframe(v=>!v)}>{wireframe ? "Sólido" : "Wireframe"}</button>
            </div>}
          </header>
          {!loaded ? <div className="v80-weapon-empty rcw-empty">
            <Crosshair size={34}/>
            <h2>{weaponLabel}</h2>
            <p>{weaponIdLabel}</p>
            {loading ? <LoaderCircle className="spin" size={20}/> : <UploadCloud size={20}/>}
            <small>{notice}</small>
            {!indexedForWeapon.length && <button type="button" className="rcw-btn primary" onClick={()=>folderRef.current?.click()}><FolderOpen size={15}/> Vincular pasta de armas</button>}
            <button type="button" className="rcw-btn" onClick={()=>customRef.current?.click()}><UploadCloud size={15}/> Abrir arma própria</button>
          </div> : <div className="rcw-stage-canvas">
            <ModelPreview meshes={previewMeshes} textures={textures} wireframe={wireframe} showGrid ambient={1.35} handReference={hands} textureDomain="weapon" liveTextureCanvas={liveCanvas} liveTextureName={selectedTexture?.name} liveTextureMeshIds={liveTextureMeshIds} liveTextureFlipY={false} liveTextureUnlit hiddenIds={hiddenAttachmentMeshes} paintOn3d={paintOn3d} onSurfaceUv={(u,v,phase)=>workbenchRef.current?.applyUv(u,v,phase)}/>
          </div>}
          {loaded && <footer className="rcw-stage-foot">
            <span>{paintOn3d ? "Pintura 3D ativa: desenhe direto na arma" : "Arraste para girar · scroll para zoom"}</span>
            {attachmentKinds.length > 0 && <span>{attachmentKinds.filter(([kind]) => attachments[kind] !== false).length}/{attachmentKinds.length} acessórios visíveis</span>}
            {selectedTexture && <span>Diffuse: {selectedTexture.name}</span>}
          </footer>}
        </section>

        <aside className="rcw-right" aria-label="Skin, acessórios e exportação">
          <div className="rcw-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={panel==="skin"} className={panel==="skin"?"active":""} onClick={()=>setPanel("skin")}><span>02</span> Skin e UV</button>
            <button type="button" role="tab" aria-selected={panel==="setup"} className={panel==="setup"?"active":""} onClick={()=>setPanel("setup")}><span>03</span> Acessórios e stats</button>
            <button type="button" role="tab" aria-selected={panel==="export"} className={panel==="export"?"active":""} onClick={()=>setPanel("export")}><span>04</span> Exportar</button>
          </div>

          <div className={"rcw-panel rcw-panel-skin " + (panel==="skin" ? "" : "rcw-hidden")} role="tabpanel">
            <section className="rcw-block rcw-skin-actions">
              <div className="rcw-btn-row">
                <button type="button" className="rcw-btn primary" disabled={!selectedTexture} onClick={()=>replaceTextureRef.current?.click()}><ImagePlus size={14}/> PNG como textura completa</button>
                <button type="button" className="rcw-btn" disabled={!selectedTexture} onClick={()=>artworkRef.current?.click()}><ImagePlus size={14}/> PNG como camada</button>
              </div>
              <label className="rcw-check"><input type="checkbox" checked={paintOn3d} disabled={!loaded} onChange={(e)=>setPaintOn3d(e.target.checked)}/> Pintar direto no 3D</label>
              <small className="rcw-help">Skin UV pronta: “textura completa” (a transparência preserva a diffuse original). Logo ou decal separado: “camada”.</small>
            </section>
            {loaded ? <div className="v80-weapon-editor rcw-editor">
              <div className="weapon-uv-organizer">
                <div className="weapon-uv-organizer-top"><strong>ORGANIZADOR UV</strong><span>{uvGuideMeshes.length} grupo(s) · {uvTriangleCount.toLocaleString("pt-BR")} tris</span></div>
                <div className="weapon-uv-scope">
                  <button type="button" className={uvScope==="smart"?"active":""} onClick={()=>setUvScope("smart")}>Auto inteligente</button>
                  <button type="button" className={uvScope==="piece"?"active":""} onClick={()=>setUvScope("piece")}>Peça / material</button>
                  <button type="button" className={uvScope==="all"?"active":""} onClick={()=>setUvScope("all")}>Completo</button>
                </div>
                {uvScope==="piece" && <select value={selectedUvGroup?.id||""} onChange={(e)=>setUvGroupId(e.target.value)}>{uvGroups.map((group)=><option key={group.id} value={group.id}>{group.label} · {group.triangles.toLocaleString("pt-BR")} tris</option>)}</select>}
              </div>
              {editableTextures.length>0 && <select aria-label="Texture sheet" value={selectedTexture?.name||""} onChange={(e)=>changeSheet(e.target.value)}>{editableTextures.map(t=><option key={t.name} value={t.name}>{t.name} · {t.width}×{t.height}</option>)}</select>}
              <TextureWorkbench ref={workbenchRef} baseTexture={selectedTexture} meshes={uvGuideMeshes} title={uvScope==="all"?"UV completa + Skin":"UV · " + (selectedUvGroup?.label||"Auto")} liveCanvas={liveCanvas} initialDocument={sheetDocsRef.current.get(selectedTexture?.name || "") || null} uvFlipV={false}/>
            </div> : <div className="rcw-placeholder"><ImagePlus size={22}/><b>Editor UV</b><small>Carregue o modelo da arma para editar a texture sheet aqui.</small></div>}
          </div>

          <div className={"rcw-panel " + (panel==="setup" ? "" : "rcw-hidden")} role="tabpanel">
            <section className="rcw-block">
              <header className="rcw-block-head"><h3>Acessórios</h3><em>{attachmentKinds.length}</em></header>
              {attachmentKinds.length ? <div className="rcw-attach">{attachmentKinds.map(([kind, count]) => {
                const on = attachments[kind] !== false;
                return <button key={kind} type="button" className={on ? "active" : ""} aria-pressed={on} onClick={()=>setAttachments((prev)=>({ ...prev, [kind]: prev[kind] === false }))}><b>{kind}</b><small>{count} malha(s) · {on ? "visível" : "oculto"}</small></button>;
              })}</div> : <small className="rcw-help">{loaded ? "Nenhum acessório separado (mira, cano, carregador, lanterna ou coronha) foi encontrado neste modelo." : "Carregue um modelo para listar os acessórios."}</small>}
              <label className="rcw-check"><input type="checkbox" checked={hands} disabled={!loaded} onChange={(e)=>setHands(e.target.checked)}/> Mostrar referência de mãos no 3D</label>
            </section>
            <section className="rcw-block">
              <header className="rcw-block-head"><h3>Estatísticas / META</h3>{statsTouched && <em>alterado</em>}</header>
              {statFields.map((field) => <label key={field.key} className="rcw-stat">
                <span>{field.label}<em>{field.hint}</em></span>
                <input type="range" min={field.min} max={field.max} step={field.step} value={stats[field.key]} onChange={(e)=>{ const value = Number(e.target.value); setStats((prev)=>({ ...prev, [field.key]: value })); setStatsTouched(true); }}/>
                <input type="number" aria-label={field.label} min={field.min} max={field.max} step={field.step} value={stats[field.key]} onChange={(e)=>{ const value = Number(e.target.value); if (Number.isFinite(value)) { setStats((prev)=>({ ...prev, [field.key]: value })); setStatsTouched(true); } }}/>
              </label>)}
              <label className="rcw-check"><input type="checkbox" checked={includeMeta} onChange={(e)=>setIncludeMeta(e.target.checked)}/> Incluir weapons.meta com estas estatísticas no export</label>
              <small className="rcw-help">{metaEntry ? "Base: " + baseName(metaEntry.path) + " carregado com a arma." : "Sem weapons.meta carregado: o export gera um override só com estes campos."} As estatísticas não alteram o preview 3D.</small>
            </section>
          </div>

          <div className={"rcw-panel " + (panel==="export" ? "" : "rcw-hidden")} role="tabpanel">
            <section className="rcw-block">
              <header className="rcw-block-head"><h3>Exportar</h3><em>REPLACE VANILLA</em></header>
              <dl className="rcw-summary">
                <div><dt>Arma</dt><dd>{weaponLabel}</dd></div>
                <div><dt>Diffuse</dt><dd>{selectedTexture ? selectedTexture.name + " · " + selectedTexture.width + "×" + selectedTexture.height : "—"}</dd></div>
                <div><dt>YTDs carregados</dt><dd>{entries.filter((entry)=>extOf(entry.path)==="ytd").length}</dd></div>
                <div><dt>weapons.meta</dt><dd>{includeMeta ? "incluído" : "não incluído"}</dd></div>
              </dl>
              <button type="button" className="rcw-btn primary rcw-export" onClick={()=>void exportWeapon()} disabled={!selectedTexture}><Download size={14}/> Exportar skin (resource .zip)</button>
              <button type="button" className="rcw-btn" onClick={()=>setIncludeMeta(v=>!v)}><FileCode2 size={14}/> {includeMeta ? "Remover weapons.meta do export" : "Incluir weapons.meta no export"}</button>
              <small className="rcw-help">O resource troca somente as texture sheets editadas. Modelo e metadata vanilla permanecem intactos, exceto quando você inclui o weapons.meta.</small>
            </section>
          </div>
        </aside>
      </div>
    </div>
  </ToolShell>;
}
