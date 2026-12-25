import { unpack } from "@/lib/archive";
import JSZip from "jszip";
import { scanRpf7 } from "@/lib/rage/rpf";

export type ResourceEntry = { path: string; bytes: Uint8Array };
export const STREAM_EXTENSIONS = new Set(["yft","ytd","ydr","ydd","ybn","ymap","ytyp","ycd","ymt","ymf","ynd","ynv","ypt","yld","awc"]);
export const META_DATA_FILES: Record<string,string> = {
  "vehicles.meta":"VEHICLE_METADATA_FILE","carvariations.meta":"VEHICLE_VARIATION_FILE","carcols.meta":"CARCOLS_FILE","handling.meta":"HANDLING_FILE","vehiclelayouts.meta":"VEHICLE_LAYOUTS_FILE","contentunlocks.meta":"CONTENT_UNLOCKING_META_FILE","dlctext.meta":"DLC_TEXT_FILE","peds.meta":"PED_METADATA_FILE","pedpersonality.meta":"PED_PERSONALITY_FILE","weapons.meta":"WEAPONINFO_FILE","weaponanimations.meta":"WEAPON_ANIMATIONS_FILE","weaponcomponents.meta":"WEAPONCOMPONENTSINFO_FILE","weaponarchetypes.meta":"WEAPON_METADATA_FILE"
};
const MAX_ARCHIVE_ENTRIES = 8_000;
const MAX_SINGLE_ENTRY_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_ENTRY_BYTES = 1024 * 1024 * 1024;
export function extOf(name:string){return name.split('.').pop()?.toLowerCase()||'';}
export function baseName(path:string){return path.replace(/\\/g,'/').split('/').pop()||path;}
export function safeResourceName(value:string){return value.toLowerCase().replace(/[^a-z0-9_]+/g,'_').replace(/^_+|_+$/g,'').slice(0,56)||'atlas_resource';}

function cleanPath(value:string){
  return value.replace(/\\/g,'/').split('/').filter((part)=>part&&part!=='.').map((part)=>{
    if(part==='..')return '_';
    return part.replace(/[<>:"|?*\u0000-\u001f]/g,'_').slice(0,180)||'_';
  }).join('/').slice(0,1600);
}

/**
 * Reads the resource formats used by the RageCore editors.
 * ZIP and OIV are both ZIP containers. RPF7 is extracted when the index is
 * OPEN/NONE; encrypted official archives still need the user's extracted copy.
 */
export type MemoryResourceInput = {
  name: string;
  bytes: Uint8Array;
  path?: string;
};

async function collectResourceInput(
  input: MemoryResourceInput,
  append: (path: string, bytes: Uint8Array) => void,
) {
  const ext = extOf(input.name);
  if (ext === 'zip' || ext === 'oiv') {
    try {
      const zip = await JSZip.loadAsync(input.bytes);
      const entries = Object.values(zip.files).filter((entry) => !entry.dir);
      if (entries.length > MAX_ARCHIVE_ENTRIES) {
        throw new Error(`o pacote possui mais de ${MAX_ARCHIVE_ENTRIES.toLocaleString('pt-BR')} arquivos.`);
      }
      for (const entry of entries) {
        if (entry.dir) continue;
        append(entry.name, await entry.async('uint8array'));
      }
    } catch (error) {
      throw new Error(`${input.name}: não foi possível abrir o pacote ${ext.toUpperCase()}. ${error instanceof Error ? error.message : ''}`.trim());
    }
    return;
  }
  if (ext === 'rar' || ext === '7z') {
    try { for (const file of await unpack(input.bytes, ext)) append(file.path, file.bytes); }
    catch (error) { throw new Error(input.name + ': ' + (error instanceof Error ? error.message : 'não foi possível abrir')); }
    return;
  }
  if (ext === 'rpf') {
    const result = scanRpf7(input.bytes, input.name);
    if (!result.files.length) {
      const warning = result.warnings[0];
      throw new Error(warning || `${input.name}: nenhum arquivo editável foi encontrado no RPF.`);
    }
    for (const extracted of result.files) append(extracted.path, extracted.bytes);
    return;
  }
  append(input.path || input.name, input.bytes);
}

export async function collectResourceEntriesFromMemory(files: MemoryResourceInput[]): Promise<ResourceEntry[]> {
  const output: ResourceEntry[] = [];
  let totalBytes = 0;
  const append = (path: string, bytes: Uint8Array) => {
    if (bytes.byteLength > MAX_SINGLE_ENTRY_BYTES) throw new Error(`${baseName(path)} passa de 512 MB.`);
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_TOTAL_ENTRY_BYTES) throw new Error('O conteúdo extraído passa de 1 GB. Divida o resource em pacotes menores.');
    output.push({ path: cleanPath(path), bytes });
  };
  for (const input of files) await collectResourceInput(input, append);
  return output;
}

export async function collectResourceEntries(files: File[]): Promise<ResourceEntry[]> {
  const memoryInputs: MemoryResourceInput[] = [];
  for (const file of files) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : '';
      throw new Error(`${file.name}: o navegador perdeu acesso ao arquivo durante a leitura.${detail} Selecione o arquivo novamente e aguarde o carregamento terminar.`);
    }
    memoryInputs.push({
      name: file.name,
      path: file.webkitRelativePath || file.name,
      bytes,
    });
  }
  return collectResourceEntriesFromMemory(memoryInputs);
}


export function resourceManifestContext(entries: ResourceEntry[]) {
  const manifest = entries.find((entry) => /^fxmanifest\.lua$/i.test(baseName(entry.path)));
  if (!manifest) return null;
  const manifestPath = cleanPath(manifest.path);
  const slash = manifestPath.lastIndexOf("/");
  return { manifest, root: slash >= 0 ? manifestPath.slice(0, slash + 1) : "" };
}

export function pathRelativeToResource(path: string, root: string) {
  const clean = cleanPath(path);
  if (!root) return clean;
  return clean.startsWith(root) ? clean.slice(root.length) : null;
}

function inferredDataFileType(entry: ResourceEntry) {
  const name = baseName(entry.path).toLowerCase();
  const exact = META_DATA_FILES[name];
  if (exact) return exact;
  if (extOf(name) === "ytyp") return "DLC_ITYP_REQUEST";
  if (extOf(name) !== "meta") return "";
  // Namespaced clothing files do not have a fixed basename. Inspect a bounded
  // text prefix to identify their FiveM data_file type without altering them.
  const prefix = new TextDecoder("utf-8", { fatal: false })
    .decode(entry.bytes.subarray(0, Math.min(entry.bytes.length, 128 * 1024)))
    .toLowerCase();
  if (prefix.includes("<shoppedapparel")) return "SHOP_PED_APPAREL_META_FILE";
  if (prefix.includes("<firstpersonalternatedata")) return "PED_FIRST_PERSON_ALTERNATE_DATA";
  if (prefix.includes("<firstpersonassetdata")) return "PED_FIRST_PERSON_ASSET_DATA";
  if (name.includes("alternatevariation")) return "ALTERNATE_VARIATIONS_FILE";
  return "";
}

export function makeFxmanifest(entries:ResourceEntry[],description='RageCore resource'){
  const typedEntries=entries.map((entry)=>({entry,type:inferredDataFileType(entry)})).filter((item)=>item.type);
  const xmlEntries=entries.filter(e=>extOf(e.path)==='xml');
  const declared=[...typedEntries.map(({entry})=>entry.path),...xmlEntries.map(e=>e.path)].filter((v,i,a)=>a.indexOf(v)===i);
  const lines=["fx_version 'cerulean'","game 'gta5'","lua54 'yes'","","author 'RageCore FiveM Tools'",`description '${description.replace(/'/g,'').slice(0,100)}'`];
  if(declared.length){lines.push('', 'files {');for(const f of declared)lines.push(`  '${f}',`);lines.push('}');}
  for(const {entry,type} of typedEntries)lines.push('',`data_file '${type}' '${entry.path}'`);
  return `${lines.join('\n')}\n`;
}
export function classifyResourcePath(path:string){const base=baseName(path);const ext=extOf(base);const lower=base.toLowerCase();if(STREAM_EXTENSIONS.has(ext))return `stream/${base}`;if(lower.endsWith('.meta')||lower.endsWith('.xml'))return lower;if(/^fxmanifest\.lua$|^__resource\.lua$/i.test(base))return base;if(ext==='lua'||ext==='js'||ext==='json'||ext==='cfg')return `config/${base}`;return `extras/${path.replace(/^\/+/, '')}`;}
export function cloneBytes(bytes:Uint8Array){const copy=new Uint8Array(bytes.byteLength);copy.set(bytes);return copy;}
