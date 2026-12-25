import type { Finding } from "./lua";
import { META_DATA_FILES, baseName, extOf } from "@/lib/resource/files";
export type ManifestOpts = { name: string; author: string; description: string; version: string; edition: "legacy" | "enhanced" | "both"; lua54: boolean; client: string; server: string; shared: string; ui: string; files: string; data: { type: string; path: string }[]; deps: string; exportsC: string; exportsS: string; escrow: string; provide: string; nuiCompat: boolean; map: boolean; oxlib: boolean; oxmysql: boolean };
export const defaultManifest: ManifestOpts = { name: "ragecore_resource", author: "Seu nome", description: "Descrição do resource", version: "1.0.0", edition: "legacy", lua54: true, client: "client/*.lua", server: "server/*.lua", shared: "config.lua", ui: "", files: "", data: [], deps: "", exportsC: "", exportsS: "", escrow: "config.lua", provide: "", nuiCompat: false, map: false, oxlib: false, oxmysql: false };
const ls = (s: string) => [...new Set(s.split(/[\r\n,]+/).map((x) => x.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean))];
const q = (s: string) => "'" + s.replace(/\\/g, "/").replace(/'/g, "\\'") + "'";
const block = (k: string, v: string[]) => (v.length ? ["", k + " {", ...v.map((x) => "    " + q(x) + ","), "}"] : []);
export function buildManifest(o: ManifestOpts) {
  const shared = ls(o.shared), server = ls(o.server), files = ls(o.files), deps = ls(o.deps);
  if (o.oxlib) shared.unshift("@ox_lib/init.lua"); if (o.oxmysql) server.unshift("@oxmysql/lib/MySQL.lua");
  if (o.oxlib) deps.unshift("ox_lib"); if (o.oxmysql) deps.unshift("oxmysql");
  if (o.ui.trim() && !/^https?:/.test(o.ui)) files.unshift(o.ui.trim());
  const data = o.data.filter((d) => d.type && d.path); for (const d of data) files.push(d.path);
  return [
    "fx_version 'cerulean'", "game 'gta5'", ...(o.lua54 ? ["lua54 'yes'"] : []), "",
    "name " + q(o.name), "author " + q(o.author), "description " + q(o.description), "version " + q(o.version),
    ...(o.map ? ["", "this_is_a_map 'yes'"] : []), ...(o.nuiCompat && o.edition !== "legacy" ? ["", "-- Enhanced: libera callbacks NUI vindos de outros resources", "nui_callback_strict_mode 'false'"] : []),
    ...block("shared_scripts", shared), ...block("client_scripts", ls(o.client)), ...block("server_scripts", server),
    ...(o.ui.trim() ? ["", "ui_page " + q(o.ui.trim())] : []), ...block("files", [...new Set(files)]),
    ...(data.length ? ["", ...data.map((d) => "data_file " + q(d.type) + " " + q(d.path))] : []),
    ...block("exports", ls(o.exportsC)), ...block("server_exports", ls(o.exportsS)), ...block("dependencies", [...new Set(deps)]),
    ...(ls(o.provide).length ? ["", ...ls(o.provide).map((p) => "provide " + q(p))] : []), ...block("escrow_ignore", ls(o.escrow)), "",
  ].join("\n");
}
/** Preenche o formulário a partir dos caminhos de uma pasta real. */
export function manifestFromPaths(paths: string[], cur: ManifestOpts): ManifestOpts {
  const strip = commonRoot(paths), p = paths.map((x) => x.replace(/\\/g, "/").slice(strip.length)).filter(Boolean);
  const lua = p.filter((x) => /\.(lua|js)$/i.test(x) && !/fxmanifest\.lua|__resource\.lua/i.test(x) && !/^(html|web|ui|nui|node_modules)\//i.test(x));
  const c = lua.filter((x) => /(^|[/_.-])(client|cl|cliente)([/_.-]|$)/i.test(x)), s = lua.filter((x) => /(^|[/_.-])(server|sv|srv)([/_.-]|$)/i.test(x) && !c.includes(x)), sh = lua.filter((x) => !c.includes(x) && !s.includes(x));
  const html = p.find((x) => /index\.html$/i.test(x)) || "", dir = html.split("/").slice(0, -1).join("/");
  const ui = p.filter((x) => html && x !== html && (!dir || x.startsWith(dir + "/")) && /\.(css|js|mjs|json|png|jpe?g|webp|svg|gif|woff2?|ttf|otf|mp3|ogg|wav)$/i.test(x));
  const exts = [...new Set(ui.map((x) => extOf(x)))];
  const data = p.flatMap((x) => { const t = META_DATA_FILES[baseName(x).toLowerCase()] || (extOf(x) === "ytyp" && !/^stream\//i.test(x) ? "DLC_ITYP_REQUEST" : ""); return t ? [{ type: t, path: x }] : []; });
  return { ...cur, name: strip.replace(/\/$/, "").split("/").pop() || cur.name, client: c.join("\n"), server: s.join("\n"), shared: sh.join("\n"), ui: html, files: ui.length > 12 ? exts.map((e) => (dir ? dir + "/" : "") + "**/*." + e).join("\n") : ui.join("\n"), data, map: p.some((x) => /\.ymap$/i.test(x)), escrow: p.filter((x) => /(^|\/)config[^/]*\.lua$/i.test(x)).join("\n") };
}
export function commonRoot(paths: string[]) { if (!paths.length) return ""; const f = paths[0].replace(/\\/g, "/").split("/"); let r = ""; for (let i = 0; i < f.length - 1; i++) { const t = r + f[i] + "/"; if (paths.every((x) => x.replace(/\\/g, "/").startsWith(t))) r = t; else break; } return r; }

export function auditManifest(t: string): Finding[] {
  const f: Finding[] = [], src = t.replace(/--\[\[[\s\S]*?\]\]/g, (m) => m.replace(/[^\n]/g, " ")).replace(/--.*$/gm, "");
  const at = (re: RegExp) => { const m = re.exec(src); return m ? src.slice(0, m.index).split("\n").length : 0; };
  const add = (sev: Finding["sev"], rule: string, line: number, title: string, detail: string, fix: string) => f.push({ sev, rule, line, title, detail, fix, code: line ? src.split("\n")[line - 1]?.trim() : "" });
  if (!/fx_version\s*\(?['"]/.test(src)) add("high", "FX_VERSION", 0, "fx_version ausente", "Sem ela o resource não carrega.", "fx_version 'cerulean'");
  else if (!/fx_version\s*\(?['"]cerulean/.test(src)) add("medium", "FX_VERSION", at(/fx_version/), "fx_version antiga", "Versões antigas perdem recursos como fetch https em NUI.", "fx_version 'cerulean'");
  if (!/\bgames?\s*[({]?\s*['"{]/.test(src)) add("high", "GAME", 0, "game ausente", "O manifest precisa declarar o jogo.", "game 'gta5'");
  if (!/lua54\s*\(?['"](yes|true)/.test(src)) add("medium", "LUA54", 0, "Lua 5.4 não declarado", "É obrigatório para o Asset Escrow e traz desempenho melhor.", "lua54 'yes'");
  if (/['"]\*\*\/\*(\.\*)?['"]/.test(src)) add("critical", "GLOB_TOTAL", at(/['"]\*\*\/\*(\.\*)?['"]/), "Todos os arquivos vão para o cliente", "files '**/*' inclui server/, configs e segredos.", "Liste só o que a interface usa, por extensão.");
  const files = /\bfiles?\s*[({]([\s\S]*?)[)}]/.exec(src)?.[1] || "", shared = /shared_scripts?\s*[({]?([\s\S]*?)(?:[)}]|\n\s*\n)/.exec(src)?.[1] || "", client = /client_scripts?\s*[({]?([\s\S]*?)(?:[)}]|\n\s*\n)/.exec(src)?.[1] || "";
  for (const [n, b] of [["files", files], ["shared_scripts", shared], ["client_scripts", client]]) if (/['"][^'"]*(server|sv_|\/sv)[^'"]*['"]/i.test(b)) add("critical", "SERVER_VAZADO", at(new RegExp(n.replace(/s$/, "") + "s?")), "Script de servidor em " + n, "O código do servidor será baixado por todos os jogadores.", "Mova para server_scripts.");
  if (/(webhooks\/\d+|cfxk_|mysql:\/\/)/i.test(src)) add("critical", "SEGREDO", 0, "Segredo dentro do manifest", "O manifest é enviado ao cliente.", "Use convars em secrets.cfg.");
  if (/__resource/.test(t) || /resource_manifest_version/.test(src)) add("medium", "ANTIGO", at(/resource_manifest_version/), "Formato __resource.lua", "É o formato antigo, sem suporte a recursos novos.", "Renomeie para fxmanifest.lua e troque o cabeçalho.");
  if (/mysql-async|ghmattimysql/.test(src)) add("low", "MYSQL", at(/mysql-async|ghmattimysql/), "Driver MySQL descontinuado", "mysql-async e ghmattimysql não recebem correções.", "@oxmysql/lib/MySQL.lua");
  const o = (src.match(/[{(]/g) || []).length, c = (src.match(/[})]/g) || []).length; if (o !== c) add("high", "CHAVES", 0, "Chaves ou parênteses desbalanceados", o + " abertos e " + c + " fechados.", "Confira o final de cada lista.");
  return f;
}
