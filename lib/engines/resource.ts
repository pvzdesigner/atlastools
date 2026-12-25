import { META_DATA_FILES, STREAM_EXTENSIONS, baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { analyzeFormat, budget, mb } from "./format";
import { auditManifest, commonRoot } from "./manifest";
import type { Finding } from "./lua";
export type ScanReport = { findings: Finding[]; files: { path: string; size: number; mem: number; kind: string }[]; total: number; memory: number; duplicates: number; orphans: number; undeclared: { type: string; path: string }[]; root: string; score: number };
export async function sha(b: Uint8Array) { const d = await crypto.subtle.digest("SHA-256", b.slice().buffer as ArrayBuffer); return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const glob = (g: string) => new RegExp("^" + g.replace(/^\.\//, "").replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*\*\//g, "\u0001").replace(/\*\*/g, "\u0002").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0001/g, "(?:.*/)?").replace(/\u0002/g, ".*").replace(/\{([^}]*)\}/g, (_, s) => "(?:" + s.replace(/,/g, "|") + ")") + "$", "i");

export async function scanResource(entries: ResourceEntry[]): Promise<ScanReport> {
  const f: Finding[] = [], add = (sev: Finding["sev"], rule: string, file: string, title: string, detail: string, fix: string) => f.push({ sev, rule, line: 0, title, detail, fix, file, code: file });
  const manE = entries.filter((e) => /^(fxmanifest|__resource)\.lua$/i.test(baseName(e.path))).sort((a, b) => a.path.length - b.path.length)[0];
  const root = manE ? manE.path.replace(/[^/]*$/, "") : commonRoot(entries.map((e) => e.path));
  const rel = (p: string) => (p.startsWith(root) ? p.slice(root.length) : p);
  const man = manE ? new TextDecoder().decode(manE.bytes) : "", dec = man.replace(/--.*$/gm, "");
  const files: ScanReport["files"] = [], hash = new Map<string, string[]>(), stems = new Map<string, Set<string>>();
  let total = 0, memory = 0;
  for (const e of entries) {
    const p = rel(e.path), x = extOf(p); total += e.bytes.length; let mem = 0;
    if (STREAM_EXTENSIONS.has(x)) {
      const i = analyzeFormat(baseName(p), e.bytes, false); mem = i.virtual + i.physical; memory += mem;
      for (const q of i.issues) if (q.sev !== "ok") add(q.sev, "ASSET", p, q.text, "Memória: " + mb(i.physical) + " física, " + mb(i.virtual) + " virtual.", q.text.includes("MiB") ? "Reduza as texturas no YTD Studio e revise os LODs." : "Reexporte o asset pelo CodeWalker ou Sollumz.");
      if (manE && !/(^|\/)stream\//i.test(p)) add("high", "FORA_STREAM", p, "Asset fora da pasta stream", "O FiveM só transmite automaticamente o que está em stream/.", "Mova para stream/ ou use o Montador de Resource.");
      const st = baseName(p).toLowerCase().replace(/\.[^.]+$/, "").replace(/(_hi|\+hi|\+hidr)$/, ""); (stems.get(st) || stems.set(st, new Set()).get(st)!).add(x);
      const same = files.find((q) => baseName(q.path).toLowerCase() === baseName(p).toLowerCase() && STREAM_EXTENSIONS.has(extOf(q.path)));
      if (same) add("high", "CONFLITO", p, "Dois assets com o mesmo nome", "Também existe em " + same.path + ". Só um será carregado.", "Renomeie ou remova um deles.");
    }
    if (/^(png|jpe?g|webp|bmp|tga|psd|gif)$/.test(x) && e.bytes.length > 2 * 1048576) add("medium", "IMAGEM", p, "Imagem pesada (" + mb(e.bytes.length) + ")", "Todo jogador baixa este arquivo ao conectar.", "Baixe a versão otimizada abaixo ou converta para WebP.");
    if (/^(psd|blend|max|fbx|zip|rar|7z|oiv|exe|dll|bat)$/.test(x)) add(/exe|dll|bat/.test(x) ? "high" : "low", "SOBRA", p, /exe|dll|bat/.test(x) ? "Executável dentro do resource" : "Arquivo de trabalho no resource", "Não é usado pelo servidor.", "Remova antes de publicar.");
    files.push({ path: p, size: e.bytes.length, mem, kind: x }); const h = await sha(e.bytes); hash.set(h, [...(hash.get(h) || []), p]);
  }
  let duplicates = 0; for (const g of hash.values()) if (g.length > 1 && files.find((q) => q.path === g[0])!.size > 256) { duplicates += g.length - 1; add("medium", "DUPLICADO", g[0], g.length + " arquivos idênticos", g.slice(0, 6).join(", "), "Mantenha um e aponte os outros para ele. Modelos _hi iguais ao normal podem ser removidos."); }
  let orphans = 0; const veh = [...stems].filter(([, s]) => s.has("yft"));
  for (const [st, s] of stems) { if (s.has("ytd") && !["yft", "ydr", "ydd"].some((k) => s.has(k)) && s.size === 1) { const used = files.some((q) => /(yft|ydr|ydd|ytyp)$/.test(q.kind)); if (used && stems.size > 1 && !/^(mp_|[a-z]+_diff_)/.test(st) && !/_diff_/.test(st)) { orphans++; add("low", "ORFAO", st + ".ytd", "YTD sem modelo com o mesmo nome", "Pode ser usado por ytyp ou por dependência de textura.", "Confirme no CodeWalker antes de apagar."); } } }
  for (const [st, s] of veh) if (!s.has("ytd")) add("low", "SEM_YTD", st + ".yft", "Veículo sem .ytd próprio", "Texturas podem estar embutidas ou faltando.", "Se aparecer sem textura no jogo, exporte o YTD.");
  const undeclared: { type: string; path: string }[] = [];
  if (!manE) add("critical", "SEM_MANIFEST", "fxmanifest.lua", "fxmanifest.lua ausente", "A pasta não é reconhecida como resource.", "Gere um no Montador de Resource.");
  else {
    f.push(...auditManifest(man).map((x) => ({ ...x, file: rel(manE.path) })));
    const pats = [...dec.matchAll(/['"]([^'"\n]+)['"]/g)].map((m) => m[1]).filter((x) => /[./*]/.test(x) && !x.startsWith("@") && !/^https?:/.test(x));
    for (const file of files) { const t = META_DATA_FILES[baseName(file.path).toLowerCase()]; if (!t) continue; const ok = [...dec.matchAll(/data_file\s*\(?\s*['"](\w+)['"]\s*\)?\s*\(?\s*['"]([^'"]+)['"]/g)].some((m) => m[1] === t && glob(m[2]).test(file.path)); if (!ok) { undeclared.push({ type: t, path: file.path }); add("high", "META_NAO_DECLARADO", file.path, baseName(file.path) + " não declarado", "O jogo ignora o arquivo sem data_file '" + t + "'.", "Baixe a versão corrigida abaixo."); } }
    for (const p of new Set(pats)) if (/\.\w{2,5}$/.test(p) && !files.some((x) => glob(p).test(x.path))) add(p.includes("*") ? "low" : "high", "REF_QUEBRADA", p, "Caminho do manifest não encontrado", "'" + p + "' não corresponde a nenhum arquivo.", "Corrija o caminho ou remova a linha.");
  }
  const w = { critical: 25, high: 9, medium: 4, low: 1, info: 0 }, o = "critical high medium low info".split(" "); f.sort((a, b) => o.indexOf(a.sev) - o.indexOf(b.sev));
  return { findings: f, files: files.sort((a, b) => b.mem + b.size - a.mem - a.size), total, memory, duplicates, orphans, undeclared, root, score: Math.max(0, Math.round(100 - f.reduce((a, x) => a + w[x.sev], 0))) };
}
export function appendDataFiles(man: string, u: { type: string; path: string }[]) { return man.trimEnd() + "\n\n-- Adicionado pelo RageCore\nfiles {\n" + u.map((x) => "    '" + x.path + "',").join("\n") + "\n}\n\n" + u.map((x) => "data_file '" + x.type + "' '" + x.path + "'").join("\n") + "\n"; }

export type EscrowRow = { path: string; size: number; state: "protegido" | "aberto" | "visível"; why: string };
export function planEscrow(entries: ResourceEntry[], open: Set<string>) {
  const root = commonRoot(entries.map((e) => e.path)), f: Finding[] = [], rows: EscrowRow[] = [];
  const add = (sev: Finding["sev"], rule: string, file: string, title: string, detail: string, fix: string) => f.push({ sev, rule, line: 0, title, detail, fix, file, code: file });
  let total = 0, man = "";
  for (const e of entries) {
    const p = e.path.slice(root.length), x = extOf(p); total += e.bytes.length;
    if (p.toLowerCase() === "fxmanifest.lua") { man = new TextDecoder().decode(e.bytes); rows.push({ path: p, size: e.bytes.length, state: "visível", why: "O manifest precisa ficar legível" }); continue; }
    const can = ["lua", "yft", "ydd", "ydr"].includes(x);
    rows.push({ path: p, size: e.bytes.length, state: !can ? "visível" : open.has(p) ? "aberto" : "protegido", why: !can ? (/^(html|js|css|ts)$/.test(x) ? "NUI não é protegida pelo Escrow" : "Formato sem proteção do Escrow") : open.has(p) ? "O comprador pode editar" : "Criptografado no upload" });
    if (["zip", "rar", "7z", "rpf"].includes(x)) add("high", "COMPACTADO", p, "Arquivo compactado dentro do pacote", "O portal processa apenas o .zip principal.", "Extraia ou remova.");
    if (/^\.git\/|node_modules\/|\.env$|secrets?\.cfg$/i.test(p)) add("critical", "SOBRA", p, "Arquivo que não deve ser distribuído", "Pode conter histórico ou segredos.", "Remova antes do upload.");
    if (/^(lua|js|json|cfg)$/.test(x)) { const t = new TextDecoder().decode(e.bytes.subarray(0, 2 * 1048576)); if (/discord(app)?\.com\/api\/webhooks\/\d+/i.test(t)) add("critical", "WEBHOOK", p, "Webhook dentro do pacote", "Todos os compradores recebem o seu link.", "Use GetConvar no servidor."); if (/(price|preco|preço|reward|recompensa|payout)\s*=\s*\d+/i.test(t) && /client/i.test(p)) add("medium", "PRECO_CLIENTE", p, "Preço ou recompensa no cliente", "O Escrow não impede a leitura da memória do cliente.", "Mantenha valores no servidor."); if (x === "lua" && t.startsWith("FXAP")) add("medium", "JA_PROTEGIDO", p, "Arquivo já criptografado", "O portal recusa arquivos protegidos por outra conta.", "Use o arquivo original."); }
  }
  if (!man) add("critical", "SEM_MANIFEST", "fxmanifest.lua", "fxmanifest.lua não está na raiz", "O portal exige o manifest na raiz do pacote.", "Coloque o fxmanifest.lua no primeiro nível.");
  else if (!/lua54\s*\(?\s*['"](yes|true)/.test(man)) add("high", "LUA54", "fxmanifest.lua", "lua54 não declarado", "Obrigatório para o Escrow em Lua.", "Já incluído no manifest corrigido.");
  if (total > 1024 ** 3) add("critical", "TAMANHO", "pacote", "Pacote acima de 1 GB", "O limite do portal é 1 GB.", "Divida em mais de um resource.");
  const ignore = [...open].filter((p) => rows.some((r) => r.path === p && r.state === "aberto"));
  const dirs = new Map<string, string[]>(); for (const p of ignore) { const k = p.replace(/[^/]*$/, "") + "*." + extOf(p); dirs.set(k, [...(dirs.get(k) || []), p]); }
  const pat = [...dirs].flatMap(([k, v]) => (v.length > 1 && rows.filter((r) => glob(k).test(r.path)).length === v.length ? [k] : v)).sort();
  const block = "escrow_ignore {\n" + pat.map((p) => "    '" + p + "',").join("\n") + (pat.length ? "\n" : "") + "}";
  const base = man.replace(/\n?escrow_ignore\s*[({][\s\S]*?[)}]\s*/g, "\n").trimEnd(), fixed = man ? (/lua54/.test(base) ? base : base.replace(/(game\s*\(?['"].*)/, "$1\nlua54 'yes'")) + (pat.length ? "\n\n" + block + "\n" : "\n") : "";
  return { rows, findings: f, total, block, manifest: fixed, root };
}
