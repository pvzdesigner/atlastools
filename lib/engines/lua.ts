// Tokenizador e leitor de blocos Lua (5.4 + extensões do Cfx: hashes entre crases, +=, ?.)
export type Tok = { t: "name" | "num" | "str" | "hash" | "op"; v: string; s: number; e: number; line: number };
export type Block = { kind: "function" | "while" | "for" | "repeat" | "if" | "do"; start: number; open: number; end: number; line: number; endLine: number; parent: Block | null };
export type Sev = "critical" | "high" | "medium" | "low" | "info";
export type Finding = { sev: Sev; rule: string; title: string; detail: string; fix: string; line: number; file?: string; code?: string };
export const SEV_ORDER: Sev[] = ["critical", "high", "medium", "low", "info"];
export const SEV_LABEL: Record<Sev, string> = { critical: "Crítico", high: "Alto", medium: "Médio", low: "Baixo", info: "Info" };

export function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1;
  const n = src.length;
  const long = (at: number) => { const m = /^\[(=*)\[/.exec(src.slice(at, at + 40)); if (!m) return -1; const c = src.indexOf("]" + m[1] + "]", at); return c < 0 ? n : c + m[1].length + 2; };
  const push = (t: Tok["t"], v: string, s: number, e: number) => { out.push({ t, v, s, e, line }); for (let k = s; k < e; k++) if (src.charCodeAt(k) === 10) line++; i = e; };
  while (i < n) {
    const c = src[i];
    if (c === "\n") { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === "-" && src[i + 1] === "-") {
      let e = long(i + 2);
      if (e < 0) { e = src.indexOf("\n", i); if (e < 0) e = n; }
      for (let k = i; k < e; k++) if (src.charCodeAt(k) === 10) line++;
      i = e; continue;
    }
    if (c === "[") { const e = long(i); if (e > 0) { const p = src.indexOf("[", i + 1) + 1; push("str", src.slice(p, e - (p - i)), i, e); continue; } }
    if (c === '"' || c === "'") {
      let e = i + 1;
      while (e < n && src[e] !== c && src[e] !== "\n") e += src[e] === "\\" ? 2 : 1;
      e = Math.min(n, e + 1);
      push("str", src.slice(i + 1, src[e - 1] === c ? e - 1 : e), i, e); continue;
    }
    if (c === "\x60") { const x = src.indexOf("\x60", i + 1); const e = x < 0 ? n : x + 1; push("hash", src.slice(i + 1, e - 1), i, e); continue; }
    const rest = src.slice(i, i + 256);
    let m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (m) { push("name", m[0], i, i + m[0].length); continue; }
    m = /^(0[xX][0-9a-fA-F.]+(?:[pP][+-]?\d+)?|\d+(?:\.(?!\.)\d*)?(?:[eE][+-]?\d+)?|\.\d+)/.exec(rest);
    if (m) { push("num", m[0], i, i + m[0].length); continue; }
    m = /^(\.\.\.|\.\.=|\.\.|==|~=|<=|>=|<<|>>|\/\/|::|\?\.|[+\-*/%^&|]=|.)/s.exec(rest);
    push("op", m![0], i, i + m![0].length);
  }
  return out;
}

export function blocks(toks: Tok[]): { list: Block[]; errors: { line: number; message: string }[] } {
  const list: Block[] = [], stack: Block[] = [], errors: { line: number; message: string }[] = [];
  let pendingDo: Block | null = null;
  toks.forEach((t, i) => {
    if (t.t !== "name") return;
    const prev = toks[i - 1];
    if (prev && prev.t === "op" && (prev.v === "." || prev.v === ":" || prev.v === "?.")) return;
    const open = (kind: Block["kind"]) => { const b: Block = { kind, start: i, open: i, end: toks.length, line: t.line, endLine: t.line, parent: stack[stack.length - 1] || null }; stack.push(b); list.push(b); return b; };
    if (t.v === "function" || t.v === "if" || t.v === "repeat") open(t.v);
    else if (t.v === "while" || t.v === "for") pendingDo = open(t.v);
    else if (t.v === "do") { if (pendingDo) { pendingDo.open = i; pendingDo = null; } else open("do"); }
    else if (t.v === "end" || t.v === "until") {
      const b = stack.pop();
      if (!b) { errors.push({ line: t.line, message: "\"" + t.v + "\" sem bloco aberto" }); return; }
      if ((t.v === "until") !== (b.kind === "repeat")) errors.push({ line: t.line, message: "\"" + t.v + "\" não fecha o bloco \"" + b.kind + "\" aberto na linha " + b.line });
      b.end = i; b.endLine = t.line;
    }
  });
  for (const b of stack) errors.push({ line: b.line, message: "Bloco \"" + b.kind + "\" não foi fechado com end" });
  return { list, errors };
}

export function matchParen(toks: Tok[], open: number): number {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const o = toks[open]?.v, c = pairs[o];
  if (!c || toks[open].t !== "op") return open;
  let d = 0;
  for (let i = open; i < toks.length; i++) { if (toks[i].t !== "op") continue; if (toks[i].v === o) d++; else if (toks[i].v === c && --d === 0) return i; }
  return toks.length - 1;
}

export type Call = { name: string; i: number; open: number; close: number; args: [number, number][]; line: number };
/** Lista chamadas f(...), a.b(...), a:b(...), exports['x']:y(...). args são intervalos [início, fim) de tokens. */
export function calls(toks: Tok[]): Call[] {
  const out: Call[] = [];
  const reserved = new Set(["function", "if", "while", "and", "or", "not", "return", "elseif", "until", "in", "local", "then", "do"]);
  toks.forEach((t, i) => {
    if (t.t !== "op" || t.v !== "(" || i === 0) return;
    let k = i - 1;
    if (toks[k].t !== "name" || reserved.has(toks[k].v)) return;
    if (toks[k - 1]?.t === "name" && toks[k - 1].v === "function") return;
    let name = toks[k].v;
    while (k >= 2 && toks[k - 1].t === "op" && (toks[k - 1].v === "." || toks[k - 1].v === ":")) {
      const sep = toks[k - 1].v; k -= 2;
      if (toks[k].t === "op" && toks[k].v === "]") { let d = 0; while (k >= 0) { if (toks[k].v === "]" && toks[k].t === "op") d++; if (toks[k].v === "[" && toks[k].t === "op" && --d === 0) break; k--; } const inner = toks[k + 1]; name = "[" + (inner?.v ?? "") + "]" + sep + name; k--; if (toks[k]?.t === "name") name = toks[k].v + name; break; }
      if (toks[k].t !== "name") { name = sep + name; break; }
      name = toks[k].v + sep + name;
    }
    if (toks[k - 1]?.t === "name" && toks[k - 1].v === "function") return;
    const close = matchParen(toks, i);
    const args: [number, number][] = [];
    let d = 0, st = i + 1, fn = 0;
    for (let j = i + 1; j < close; j++) {
      const x = toks[j];
      if (x.t === "name") { if (["function", "if", "do", "repeat"].includes(x.v)) fn++; else if (["end", "until"].includes(x.v)) fn--; continue; }
      if (x.t !== "op") continue;
      if ("({[".includes(x.v) && x.v.length === 1) d++; else if (")}]".includes(x.v) && x.v.length === 1) d--;
      else if (x.v === "," && d === 0 && fn <= 0) { args.push([st, j]); st = j + 1; }
    }
    if (st < close) args.push([st, close]);
    out.push({ name, i: k < 0 ? 0 : k, open: i, close, args, line: toks[i].line });
  });
  return out;
}

export type Handler = { event: string; line: number; params: string[]; bodyStart: number; bodyEnd: number; headEnd: number; net: boolean };
/** Handlers de eventos (RegisterNetEvent inline ou + AddEventHandler). */
export function handlers(toks: Tok[], cs = calls(toks), bl = blocks(toks).list): Handler[] {
  const net = new Set<string>();
  for (const c of cs) if (/^(RegisterNetEvent|RegisterServerEvent)$/.test(c.name) && c.args[0] && toks[c.args[0][0]].t === "str") net.add(toks[c.args[0][0]].v);
  const out: Handler[] = [];
  for (const c of cs) {
    if (!/^(RegisterNetEvent|RegisterServerEvent|AddEventHandler)$/.test(c.name) || c.args.length < 2) continue;
    const ev = toks[c.args[0][0]], f = c.args[1][0];
    if (ev.t !== "str" || toks[f].v !== "function") continue;
    const b = bl.find((x) => x.start === f); if (!b) continue;
    const po = f + 1, pc = matchParen(toks, po);
    out.push({ event: ev.v, line: c.line, params: toks.slice(po + 1, pc).filter((x) => x.t === "name" || x.v === "...").map((x) => x.v), headEnd: pc, bodyStart: pc + 1, bodyEnd: b.end, net: net.has(ev.v) });
  }
  return out;
}

export function sideOf(name: string, src: string): "server" | "client" | "shared" {
  const f = name.toLowerCase();
  if (/(^|[\\/_.-])(server|sv|srv)([\\/_.-]|$)/.test(f)) return "server";
  if (/(^|[\\/_.-])(client|cl|cliente)([\\/_.-]|$)/.test(f)) return "client";
  if (/(^|[\\/_.-])(shared|sh|config|cfg)([\\/_.-]|$)/.test(f)) return "shared";
  const sv = (src.match(/\b(TriggerClientEvent|MySQL|oxmysql|GetPlayerIdentifier\w*|DropPlayer|PerformHttpRequest|RegisterServerEvent|GetPlayerFromId|GetPlayerName\s*\(\s*(source|src)|vRP\.(getUserId|Passport))\b/g) || []).length;
  const cl = (src.match(/\b(TriggerServerEvent|PlayerPedId|IsControlJust\w+|SendNUIMessage|SetNuiFocus|DrawMarker|RegisterNUICallback|GetPlayerPed\s*\(\s*-1)\b/g) || []).length;
  return sv > cl ? "server" : cl > 0 ? "client" : /\bsource\b/.test(src) ? "server" : "shared";
}
export const lineOf = (src: string, line: number) => (src.split("\n")[line - 1] || "").trim().slice(0, 180);
