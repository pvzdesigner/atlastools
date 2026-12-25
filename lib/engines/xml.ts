export type XmlResult = { ok: boolean; line: number; message: string; root: string; items: number; depth: number };
/** Verificador próprio: aponta linha e tag exatas, sem depender do navegador. */
export function checkXml(x: string): XmlResult {
  const r: XmlResult = { ok: true, line: 0, message: "XML bem formado", root: "", items: 0, depth: 0 };
  const line = (i: number) => x.slice(0, i).split("\n").length;
  const fail = (i: number, m: string) => ({ ...r, ok: false, line: line(i), message: m });
  const st: { n: string; i: number }[] = []; let i = 0; if (x.charCodeAt(0) === 0xfeff) i = 1;
  while (i < x.length) {
    const lt = x.indexOf("<", i), txt = x.slice(i, lt < 0 ? x.length : lt);
    if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(txt)) return fail(i + txt.search(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i), "Caractere & sem escape. Use &amp;");
    if (!st.length && txt.trim()) return fail(i, "Texto fora do elemento raiz");
    if (lt < 0) break;
    if (x.startsWith("<!--", lt)) { const e = x.indexOf("-->", lt); if (e < 0) return fail(lt, "Comentário não fechado"); i = e + 3; continue; }
    if (x.startsWith("<![CDATA[", lt)) { const e = x.indexOf("]]>", lt); if (e < 0) return fail(lt, "CDATA não fechado"); i = e + 3; continue; }
    if (x.startsWith("<?", lt)) { const e = x.indexOf("?>", lt); if (e < 0) return fail(lt, "Declaração XML não fechada"); i = e + 2; continue; }
    if (x.startsWith("<!", lt)) { const e = x.indexOf(">", lt); if (e < 0) return fail(lt, "Declaração não fechada"); i = e + 1; continue; }
    const m = /^<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/.exec(x.slice(lt, lt + 8000));
    if (!m) return fail(lt, "Tag malformada: " + x.slice(lt, lt + 40).split("\n")[0]);
    if (m[1]) { const t = st.pop(); if (!t) return fail(lt, "</" + m[2] + "> sem abertura"); if (t.n !== m[2]) return fail(lt, "</" + m[2] + "> encontrado, mas <" + t.n + "> da linha " + line(t.i) + " ainda está aberto"); }
    else { if (!st.length) { if (r.root) return fail(lt, "Mais de um elemento raiz"); r.root = m[2]; } if (m[2] === "Item") r.items++; if (!m[4]) { st.push({ n: m[2], i: lt }); r.depth = Math.max(r.depth, st.length); } }
    i = lt + m[0].length;
  }
  if (st.length) return fail(st[st.length - 1].i, "<" + st[st.length - 1].n + "> não foi fechado");
  if (!r.root) return fail(0, "Nenhum elemento encontrado");
  return r;
}
export function formatXml(x: string, minify = false) {
  const t = x.replace(/^\ufeff/, "").match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>|[^<]+/g) || [];
  if (minify) return t.filter((s) => !s.startsWith("<!--")).map((s) => (s.startsWith("<") ? s : s.trim())).join("");
  let d = 0; const out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const s = t[i].trim(); if (!s) continue; const pad = "  ";
    if (/^<\//.test(s)) { d = Math.max(0, d - 1); out.push(pad.repeat(d) + s); }
    else if (/^<[A-Za-z_]/.test(s) && !/\/>$/.test(s)) { const n = t[i + 1], c = t[i + 2]; if (n !== undefined && /^<\//.test(n)) { out.push(pad.repeat(d) + s + n); i++; } else if (n && !n.startsWith("<") && c && /^<\//.test(c) && !n.trim().includes("\n")) { out.push(pad.repeat(d) + s + n.trim() + c); i += 2; } else { out.push(pad.repeat(d) + s); d++; } }
    else out.push(s.split("\n").map((l) => pad.repeat(d) + l.trim()).join("\n"));
  }
  return out.join("\n") + "\n";
}
export function metaKind(x: string): [string, string] { const m: [RegExp, string, string][] = [[/<CHandlingDataMgr/, "handling.meta", "HANDLING_FILE"], [/<CVehicleModelInfo__InitDataList/, "vehicles.meta", "VEHICLE_METADATA_FILE"], [/<CVehicleModelInfoVariation/, "carvariations.meta", "VEHICLE_VARIATION_FILE"], [/<CVehicleModelInfoVarGlobal/, "carcols.meta", "CARCOLS_FILE"], [/<CWeaponInfoBlob/, "weapons.meta", "WEAPONINFO_FILE"], [/<CPedModelInfo__InitDataList/, "peds.meta", "PED_METADATA_FILE"], [/<ShopPedApparel/, "roupas (shop_ped_apparel)", "SHOP_PED_APPAREL_META_FILE"], [/<CVehicleMetadataMgr/, "vehiclelayouts.meta", "VEHICLE_LAYOUTS_FILE"], [/<SContentUnlocks/, "contentunlocks.meta", "CONTENT_UNLOCKING_META_FILE"], [/<CWeaponComponentInfoBlob/, "weaponcomponents.meta", "WEAPONCOMPONENTSINFO_FILE"]]; for (const [r, a, b] of m) if (r.test(x)) return [a, b]; return ["XML genérico", ""]; }

export type VehicleMeta = { model: string; handling: string; flags: string[]; start: number; end: number };
export function parseVehicles(x: string): VehicleMeta[] { const out: VehicleMeta[] = [], re = /<modelName>\s*([^<]+?)\s*<\/modelName>/gi; const hits = [...x.matchAll(re)]; hits.forEach((m, i) => { const s = m.index!, e = hits[i + 1]?.index ?? x.length, c = x.slice(s, e); out.push({ model: m[1], handling: /<handlingId>\s*([^<]+?)\s*</i.exec(c)?.[1] || "", flags: (/<flags>([\s\S]*?)<\/flags>/i.exec(c)?.[1] || "").split(/\s+/).filter(Boolean), start: s, end: e }); }); return out; }
export function setVehicleFlags(x: string, model: string, flags: string[]) { const v = parseVehicles(x).find((q) => q.model === model); if (!v) throw new Error("Modelo não encontrado"); const c = x.slice(v.start, v.end), body = "<flags>" + [...new Set(flags)].join(" ") + "</flags>"; const n = /<flags\s*\/>|<flags>[\s\S]*?<\/flags>/i.test(c) ? c.replace(/<flags\s*\/>|<flags>[\s\S]*?<\/flags>/i, body) : c.replace(/<\/modelName>/i, "</modelName>\n      " + body); return x.slice(0, v.start) + n + x.slice(v.end); }

export type ArmorLevel = "original" | "n1" | "n2" | "pesado" | "maximo";
export const ARMOR: Record<ArmorLevel, { label: string; note: string; dmg: [number, number, number, number]; mass: number; drive: number; tyres: boolean }> = {
  original: { label: "Original", note: "Valores do arquivo", dmg: [1, 1, 1, 1], mass: 1, drive: 1, tyres: false },
  n1: { label: "Nível 1", note: "Civil discreto, perde 3% de força", dmg: [0.7, 0.8, 0.85, 0.75], mass: 1.08, drive: 0.97, tyres: false },
  n2: { label: "Nível 2", note: "Executivo ou policial, perde 7% de força", dmg: [0.45, 0.6, 0.65, 0.5], mass: 1.18, drive: 0.93, tyres: false },
  pesado: { label: "Pesado", note: "Carro-forte, lento, pneus resistentes", dmg: [0.22, 0.35, 0.4, 0.25], mass: 1.45, drive: 0.84, tyres: true },
  maximo: { label: "Máximo", note: "Só para eventos; desequilibra o RP", dmg: [0.05, 0.1, 0.1, 0.05], mass: 1.7, drive: 0.8, tyres: true },
};
/** dmg = weapon, collision, deformation, engine */
export function applyArmor(s: Record<string, number>, l: ArmorLevel) { const a = ARMOR[l], n = { ...s }; const m = (k: string, f: number) => { if (Number.isFinite(n[k])) n[k] = +(n[k] * f).toFixed(6); }; m("fWeaponDamageMult", a.dmg[0]); m("fCollisionDamageMult", a.dmg[1]); m("fDeformationDamageMult", a.dmg[2]); m("fEngineDamageMult", a.dmg[3]); m("fMass", a.mass); m("fInitialDriveForce", a.drive); return n; }
const TYRES = (0x02000000 | 0x40000000) >>> 0;
export function tyreFlag(xml: string, name: string, on: boolean) { const re = new RegExp("(<handlingName>\\s*" + name.replace(/[^\w]/g, "\\$&") + "\\s*</handlingName>[\\s\\S]*?<strModelFlags>)([^<]*)(</strModelFlags>)", "i"); return xml.replace(re, (_, a, v, c) => { const n = parseInt(v.trim() || "0", 16) >>> 0; return a + ((on ? n | TYRES : n & ~TYRES) >>> 0).toString(16).toUpperCase() + c; }); }
export function hasTyreFlag(raw: string) { return ((parseInt(/<strModelFlags>([^<]*)</i.exec(raw)?.[1]?.trim() || "0", 16) >>> 0) & 0x02000000) !== 0; }
