import { inflateSync } from "fflate";
export type FormatInfo = { name: string; ext: string; size: number; magic: string; kind: string; edition: string; version: number | null; virtual: number; physical: number; escrow: boolean; issues: { sev: "ok" | "medium" | "high" | "critical"; text: string }[]; strings: string[]; role: string };
export const FORMATS: Record<string, [string, string]> = {
  ydr: ["Drawable", "Modelo de prop ou objeto"], ydd: ["Drawable Dictionary", "Roupas e componentes de ped"], yft: ["Fragment", "Veículo ou objeto quebrável, com física e colisão"], ytd: ["Texture Dictionary", "Pacote de texturas"], ybn: ["Bounds", "Colisão estática"], ymap: ["Map Placement", "Posições de objetos no mapa"], ytyp: ["Archetype Definition", "Define modelos, distância de LOD e MLOs"], ycd: ["Clip Dictionary", "Animações"], ymt: ["Metadata", "Variações de ped e cenários"], ypt: ["Particle", "Efeitos de partícula"], ynd: ["Path Nodes", "Rotas de veículos"], ynv: ["Navmesh", "Navegação de pedestres"], yld: ["Cloth Dictionary", "Simulação de tecido"], awc: ["Audio Wave Container", "Áudio"], meta: ["Metadata XML", "Dados de veículos, armas e peds"], rpf: ["RAGE Package", "Arquivo do GTA V; precisa ser extraído"], dds: ["DirectDraw Surface", "Textura solta"], ymf: ["Manifest", "Dependências de mapa"],
};
const LEGACY: Record<string, number[]> = { ydr: [165], ydd: [165], ytd: [13], yft: [162], ybn: [43], ypt: [68], ycd: [46], ymap: [2], ytyp: [2], ymt: [2], ynd: [1], ynv: [2], yld: [43] };
const ENHANCED: Record<string, number[]> = { ydr: [159], ydd: [159], ytd: [5], yft: [171], ypt: [71] };
/** Tamanho em memória codificado nas flags de página do RSC7. */
export function pageSize(f: number) { return (0x200 << (f & 0xf)) * (((f >>> 27) & 1) + (((f >>> 26) & 1) << 1) + (((f >>> 25) & 1) << 2) + (((f >>> 24) & 1) << 3) + (((f >>> 17) & 0x7f) << 4) + (((f >>> 11) & 0x3f) << 5) + (((f >>> 7) & 0xf) << 6) + (((f >>> 5) & 3) << 7) + (((f >>> 4) & 1) << 8)); }
export const MIB = 1048576;
export function budget(physical: number): FormatInfo["issues"][number] { return physical > 64 * MIB ? { sev: "critical", text: "Acima de 64 MiB: vai falhar ao carregar no streaming" } : physical > 32 * MIB ? { sev: "high", text: "Acima de 32 MiB: causa perda de textura e travadas" } : physical > 16 * MIB ? { sev: "medium", text: "Acima de 16 MiB: o servidor emite aviso de asset grande" } : { sev: "ok", text: "Dentro do limite de 16 MiB" }; }

export function analyzeFormat(name: string, b: Uint8Array, deep = true): FormatInfo {
  const ext = name.split(".").pop()?.toLowerCase() || "", v = new DataView(b.buffer, b.byteOffset, b.byteLength), magic = b.length >= 4 ? String.fromCharCode(...b.subarray(0, 4)) : "";
  const r: FormatInfo = { name, ext, size: b.length, magic: /^[\x20-\x7e]{4}$/.test(magic) ? magic : [...b.subarray(0, 4)].map((x) => x.toString(16).padStart(2, "0")).join(" "), kind: FORMATS[ext]?.[0] || "Desconhecido", role: FORMATS[ext]?.[1] || "Sem descrição", edition: "Não se aplica", version: null, virtual: 0, physical: 0, escrow: magic === "FXAP", issues: [], strings: [] };
  if (!b.length) { r.issues.push({ sev: "critical", text: "Arquivo vazio" }); return r; }
  if (r.escrow) { r.edition = "Protegido"; r.issues.push({ sev: "ok", text: "Protegido pelo Asset Escrow: conteúdo não pode ser lido nem editado" }); return r; }
  if (magic === "RSC7" && b.length >= 16) {
    r.version = v.getUint32(4, true); r.virtual = pageSize(v.getUint32(8, true)); r.physical = pageSize(v.getUint32(12, true));
    r.edition = ENHANCED[ext]?.includes(r.version) ? "Enhanced (gen9)" : LEGACY[ext]?.includes(r.version) ? "Legacy (gen8)" : "Versão não reconhecida";
    if (r.edition.startsWith("Versão")) r.issues.push({ sev: "medium", text: "Versão " + r.version + " não é a esperada para ." + ext + ". A extensão pode estar trocada" });
    if (r.edition.startsWith("Enhanced")) r.issues.push({ sev: "medium", text: "Formato do Enhanced: não carrega no FiveM Legacy" });
    r.issues.push(budget(Math.max(r.physical, r.virtual)));
    if (deep) try { const d = inflateSync(b.subarray(16)); if (d.length < r.virtual + r.physical) r.issues.push({ sev: "high", text: "Dados menores que o declarado no cabeçalho: arquivo pode estar corrompido" }); r.strings = strings(d.subarray(0, Math.min(d.length, r.virtual || d.length, 6 * MIB))); } catch { r.issues.push({ sev: "critical", text: "Falha ao descompactar: arquivo corrompido ou criptografado" }); }
  } else if (LEGACY[ext]) r.issues.push({ sev: "critical", text: magic === "PSIN" || magic === "RBF0" ? "Metadado " + magic + " solto; confirme se o jogo espera RSC7" : /^\s*</.test(new TextDecoder().decode(b.subarray(0, 40))) ? "É XML exportado do CodeWalker. Importe de volta antes de usar no servidor" : "Cabeçalho RSC7 ausente: arquivo inválido ou extraído de forma incorreta" });
  else if (ext === "dds" && magic === "DDS ") { const h = v.getUint32(12, true), w = v.getUint32(16, true); r.strings = [w + "x" + h, "mips " + v.getUint32(28, true), String.fromCharCode(...b.subarray(84, 88)).replace(/\0/g, "") || "sem compressão"]; if (w & (w - 1) || h & (h - 1)) r.issues.push({ sev: "medium", text: "Resolução não é potência de 2" }); }
  else if (ext === "rpf") r.issues.push({ sev: "medium", text: "RPF não é usado direto no FiveM. Use o Extrator RPF" });
  if (/[A-Z\s]/.test(name.replace(/\.[^.]+$/, "")) && LEGACY[ext]) r.issues.push({ sev: "medium", text: "Nome com maiúsculas ou espaços; use minúsculas para evitar falhas de streaming" });
  if (!r.issues.length) r.issues.push({ sev: "ok", text: "Nenhum problema encontrado" });
  return r;
}
function strings(d: Uint8Array) { const o = new Set<string>(); let s = ""; for (let i = 0; i < d.length && o.size < 60; i++) { const c = d[i]; if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || c === 95 || (c >= 97 && c <= 122) || c === 46 || c === 45 || c === 32) s += String.fromCharCode(c); else { if (c === 0 && s.length >= 5 && /[a-zA-Z]{4}/.test(s) && new Set(s).size > 3) o.add(s); s = ""; } } return [...o]; }
export function joaat(s: string) { let h = 0; for (const c of new TextEncoder().encode(s.toLowerCase())) { h = (h + c) >>> 0; h = (h + (h << 10)) >>> 0; h = (h ^ (h >>> 6)) >>> 0; } h = (h + (h << 3)) >>> 0; h = (h ^ (h >>> 11)) >>> 0; return (h + (h << 15)) >>> 0; }
export const mb = (n: number) => (n >= MIB ? (n / MIB).toFixed(2) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");
