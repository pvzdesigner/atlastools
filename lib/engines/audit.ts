import { blocks, calls, handlers, lex, lineOf, sideOf, type Call, type Finding, type Handler, type Tok } from "./lua";

const HOOK = /https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/i;
const SECRETS: [RegExp, string][] = [
  [/\b[MNO][A-Za-z\d_-]{23,27}\.[\w-]{6}\.[\w-]{27,}/, "Token de bot do Discord"],
  [/\bcfxk_[A-Za-z0-9_]{16,}/, "Chave de licença Cfx.re"],
  [/\bmysql:\/\/[^\s"']+:[^\s"'@]+@/i, "String de conexão do banco com senha"],
  [/\b(sk_live_|sk-[A-Za-z0-9]{20}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30})/, "Chave de API"],
];
const SENSITIVE = /(add_?money|give_?money|give_?bank|add_?account_?money|set_?account_?money|remove_?money|give_?item|add_?item|add_?inventory_?item|give_?inventory_?item|generate_?item|give_?weapon|add_?weapon|set_?job|set_?gang|set_?group|set_?permission|add_?user_?group|payment|give_?vehicle|add_?owned|ban_?player|DropPlayer|DeleteEntity|SetPlayerRoutingBucket|SetEntityCoords|SetPedArmour|revive|society)/i;
const DB = /^(MySQL|oxmysql|exports\.oxmysql|exports\[oxmysql\]|exports\.ghmattimysql|exports\[ghmattimysql\])/;
const MONEYARG = /^(amount|price|preco|preço|valor|value|money|dinheiro|quantia|reward|recompensa|payment|pagamento|salary|cash|total|custo|cost)$/i;
const SELF = new Set(["critical", "high"]);

export type AuditReport = { findings: Finding[]; side: "server" | "client" | "shared"; handlers: (Handler & { risk: string; checks: { source: boolean; types: boolean; permission: boolean; distance: boolean; rate: boolean } })[]; score: number; hardened: string; changes: string[]; pending: string[] };

const slice = (t: Tok[], a: number, b: number) => t.slice(a, b);
const has = (t: Tok[], re: RegExp) => t.some((x) => x.t === "name" && re.test(x.v));

/** Primeira expressão é concatenação simples de textos e nomes? Devolve texto com ? e parâmetros. */
export function parametrize(toks: Tok[], a: [number, number], src: string): { sql: string; params: string[] } | null {
  const seg = slice(toks, a[0], a[1]);
  const parts: Tok[][] = [[]];
  let d = 0;
  for (const t of seg) { if (t.t === "op" && "([{".includes(t.v)) d++; if (t.t === "op" && ")]}".includes(t.v)) d--; if (t.t === "op" && t.v === ".." && d === 0) parts.push([]); else parts[parts.length - 1].push(t); }
  if (parts.length < 2 || parts.some((p) => !p.length)) return null;
  let sql = ""; const params: string[] = [];
  let open: string | null = null;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.length === 1 && p[0].t === "str") {
      let v = p[0].v;
      if (open) { if (!v.startsWith(open)) return null; v = v.slice(1); open = null; }
      if (i < parts.length - 1) { const m = /\\?(['"])$/.exec(v); if (m) { open = m[1]; v = v.slice(0, m.index); } if (/[%_]$/.test(v) || /\x60$/.test(v)) return null; }
      sql += v;
    } else { if (i === 0 || (parts[i - 1].length === 1 && parts[i - 1][0].t !== "str")) return null; sql += "?"; const e = src.slice(p[0].s, p[p.length - 1].e); params.push(/^tostring\((.*)\)$/s.exec(e)?.[1] || e); }
  }
  if (open || !params.length || /\b(FROM|INTO|UPDATE|TABLE|ORDER\s+BY|SET|BY)\s*\?/i.test(sql) || /\?.*\\n/.test(sql)) return null;
  return { sql, params };
}

export function auditLua(src: string, file = "", forced?: "server" | "client" | "shared"): AuditReport {
  const toks = lex(src), bl = blocks(toks), cs = calls(toks), side = forced || sideOf(file, src);
  const f: Finding[] = [];
  const add = (sev: Finding["sev"], rule: string, line: number, title: string, detail: string, fix: string) => { if (!f.some((x) => x.rule === rule && x.line === line && x.title === title)) f.push({ sev, rule, line, title, detail, fix, file, code: SELF.has(sev) && /SEGREDO|WEBHOOK/.test(rule) ? "[valor oculto]" : lineOf(src, line) }); };

  for (const t of toks) if (t.t === "str") {
    if (HOOK.test(t.v)) add(side === "server" ? "high" : "critical", "WEBHOOK", t.line, "Webhook do Discord exposto", side === "server" ? "O link está fixo no código e vaza junto com qualquer cópia do resource." : "Este arquivo vai para o PC do jogador. Qualquer um pode copiar o link e floodar ou apagar o webhook.", "Apague o webhook no Discord, crie outro e leia com GetConvar('ragecore_webhook', '') apenas no servidor.");
    for (const [re, n] of SECRETS) if (re.test(t.v)) add("critical", "SEGREDO", t.line, n + " no código", "Segredos em arquivo do resource acabam em git, backup ou no cliente.", "Revogue a chave atual e mova para um secrets.cfg fora do git, lido com GetConvar no servidor.");
  }

  for (const c of cs) {
    const arg = (i: number) => (c.args[i] ? slice(toks, c.args[i][0], c.args[i][1]) : []);
    if (DB.test(c.name) && c.args[0]) {
      const a = arg(0), concat = a.some((t) => t.t === "op" && t.v === "..") && a.some((t) => t.t === "name"), fmt = a.some((t) => t.t === "name" && t.v === "format");
      if (concat || fmt) add("critical", "SQL_INJECTION", c.line, "Consulta SQL montada com texto do jogador", "Um valor como ' OR '1'='1 altera a consulta e pode ler ou apagar o banco.", "Use parâmetros: MySQL.query.await('SELECT ... WHERE id = ?', { id }).");
    }
    if (/^(load|loadstring)$/.test(c.name)) {
      const parent = cs.find((x) => x.name === "PerformHttpRequest" && c.i > x.open && c.i < x.close);
      add(parent ? "critical" : "high", "BACKDOOR", c.line, parent ? "Código baixado da internet e executado" : "Execução dinâmica de código (" + c.name + ")", parent ? "Padrão clássico de backdoor: quem controla o endereço controla seu servidor." : "Permite rodar texto como código. É comum em scripts vazados com backdoor.", "Remova. Se o script veio de vazamento, descarte o resource inteiro e troque as senhas do servidor.");
    }
    if (/^(os\.execute|io\.popen|os\.remove)$/.test(c.name)) add("critical", "SISTEMA", c.line, c.name + " acessa o sistema operacional", "Um resource não deveria executar comandos na máquina.", "Remova a chamada.");
    if (c.name === "ExecuteCommand" && arg(0).some((t) => t.v === ".." || (t.t === "name"))) add(side === "server" ? "high" : "low", "COMANDO_DINAMICO", c.line, "ExecuteCommand com valor variável", "Texto controlado pelo jogador pode virar outro comando do console.", "Use uma lista fixa de comandos permitidos.");
    if (side !== "client" && c.name === "RegisterCommand" && c.args.length >= 2) {
      const restricted = arg(2).some((t) => t.v === "true");
      const body = slice(toks, c.args[1][0], c.args[1][1]);
      if (!restricted && has(body, SENSITIVE) && !has(body, /IsPlayerAceAllowed|HasPermission|hasPermission|HasGroup|getGroup|group/)) add("high", "COMANDO_ABERTO", c.line, "Comando sensível sem permissão", "Qualquer jogador pode usar o comando no chat.", "Passe true como terceiro argumento e libere com add_ace group.admin command.nome allow.");
    }
    if (side !== "server" && /^(TriggerServerEvent|TriggerLatentServerEvent)$/.test(c.name)) {
      const money = c.args.slice(1).flatMap((a) => slice(toks, a[0], a[1])).find((t) => t.t === "name" && MONEYARG.test(t.v));
      const ev = arg(0)[0];
      if (money) add("high", "CLIENTE_DEFINE_VALOR", c.line, "Cliente envia \"" + money.v + "\" para o servidor", "Um executor de Lua dispara " + (ev?.t === "str" ? "'" + ev.v + "'" : "esse evento") + " com o número que quiser.", "Envie só a intenção (qual loja, qual item). O preço e a recompensa ficam em uma tabela no servidor.");
    }
    if (side !== "server" && c.name === "RegisterNUICallback" && c.args[1]) {
      const body = slice(toks, c.args[1][0], c.args[1][1]);
      const p = matchFnParams(body);
      if (p[1] && !body.some((t, i) => t.v === p[1] && body[i + 1]?.v === "(")) add("low", "NUI_CB", c.line, "Callback NUI não responde", "Sem chamar " + p[1] + "(), o fetch da página fica pendurado.", "Chame " + p[1] + "('ok') em todos os caminhos.");
    }
  }
  const esc = (src.match(/\\x[0-9a-fA-F]{2}/g) || []).length, longLine = src.split("\n").some((l) => l.length > 4000);
  if (esc > 80 || longLine) add("high", "OFUSCADO", 1, "Código ofuscado", esc > 80 ? esc + " sequências \\x encontradas." : "Há linhas com mais de 4.000 caracteres.", "Não rode código de servidor que você não consegue ler. Peça a versão aberta ou com Escrow oficial.");

  const hs = handlers(toks, cs, bl.list);
  const seen = new Set<number>();
  const report: AuditReport["handlers"] = [];
  if (side !== "client") for (const h of hs.filter((x) => x.net && !seen.has(x.bodyStart) && seen.add(x.bodyStart))) {
    const body = slice(toks, h.bodyStart, h.bodyEnd);
    const checks = {
      source: has(body, /^source$/),
      types: has(body, /^(type|tonumber|tostring|assert|RageCoreArgs)$/) || body.some((t, i) => t.v === "math" && body[i + 2]?.v === "type"),
      permission: has(body, /^(IsPlayerAceAllowed|HasPermission|hasPermission|HasGroup|hasGroup|getGroup|getJob|job|gang|isAdmin|IsAdmin)$/),
      distance: has(body, /^(GetEntityCoords|GetDistanceBetweenCoords)$/) || body.some((t, i) => t.v === "#" && body[i + 1]?.v === "("),
      rate: has(body, /cooldown|ratelimit|rate_limit|GetGameTimer|RageCoreGuard/i) || body.some((t, i) => t.v === "os" && body[i + 2]?.v === "time"),
    };
    const sens = cs.filter((c) => c.i >= h.bodyStart && c.i < h.bodyEnd && (SENSITIVE.test(c.name) || (DB.test(c.name) && /(insert|update|execute|prepare|query|transaction)/i.test(c.name))));
    const direct = sens.find((c) => c.args.some((a) => slice(toks, a[0], a[1]).some((t) => t.t === "name" && h.params.includes(t.v))));
    let risk = "ok";
    if (sens.length) {
      const guards = [checks.types, checks.permission, checks.distance, checks.rate].filter(Boolean).length;
      if (direct && !checks.permission && !checks.distance) { risk = "crítico"; add("critical", "TRIGGER_ABERTO", h.line, "Evento '" + h.event + "' confia no cliente", "Valores enviados pelo jogador chegam a " + direct.name + " sem checar permissão nem distância. É o alvo número um de menus de trigger.", "Calcule valores no servidor, valide tipo, permissão, distância e intervalo. O código blindado já traz a estrutura."); }
      else if (guards < 2) { risk = "alto"; add("high", "VALIDACAO_FRACA", h.line, "Evento '" + h.event + "' com validação fraca", "Executa " + sens[0].name + " com apenas " + guards + " de 4 verificações (tipo, permissão, distância, intervalo).", "Complete as verificações ausentes."); }
      else risk = "médio";
      if (!checks.rate) add("medium", "SEM_COOLDOWN", h.line, "Evento '" + h.event + "' sem limite de frequência", "Pode ser disparado centenas de vezes por segundo.", "Adicione cooldown por jogador com GetGameTimer().");
    } else if (h.params.length && !checks.types) { risk = "baixo"; add("low", "SEM_TIPO", h.line, "Evento '" + h.event + "' não valida os argumentos", "Um tipo inesperado (table no lugar de número) causa erro no servidor.", "Cheque type() antes de usar."); }
    const idp = h.params.find((p) => /^(src|_?source|playerid|player_id|user_?id|citizenid|identifier|passport)$/i.test(p));
    if (idp) add("high", "ID_DO_CLIENTE", h.line, "Evento '" + h.event + "' recebe a identidade como argumento (" + idp + ")", "O jogador pode informar o ID de outra pessoa.", "Use source, que é preenchido pelo servidor. Aceite alvo apenas depois de checar permissão ou distância.");
    const asyncAt = body.findIndex((t) => t.t === "name" && /^(Wait|CreateThread|await|SetTimeout)$/.test(t.v));
    if (asyncAt >= 0 && body.slice(asyncAt).some((t) => t.t === "name" && t.v === "source")) add("medium", "SOURCE_ASYNC", h.line, "source lido depois de uma espera em '" + h.event + "'", "Depois de Wait ou await, a variável global source pode ser de outro jogador.", "Guarde no início: local src = source.");
    report.push({ ...h, risk, checks });
  }
  if (bl.errors.length) add("info", "SINTAXE", bl.errors[0].line, "Estrutura de blocos incompleta", bl.errors[0].message, "Confira a sintaxe; a análise pode ficar parcial.");

  const w = { critical: 28, high: 13, medium: 5, low: 1.5, info: 0 };
  f.sort((a, b) => "critical high medium low info".split(" ").indexOf(a.sev) - "critical high medium low info".split(" ").indexOf(b.sev) || a.line - b.line);
  return { findings: f, side, handlers: report, score: Math.max(0, Math.round(100 - f.reduce((a, x) => a + w[x.sev], 0))), ...harden(src, toks, cs, report, side) };
}

function matchFnParams(t: Tok[]) { if (t[0]?.v !== "function") return []; const o: string[] = []; for (let i = 2; i < t.length && t[i].v !== ")"; i++) if (t[i].t === "name") o.push(t[i].v); return o; }

function ruleFor(p: string) {
  if (/(amount|valor|price|preco|money|quant|qtd|count|total|reward|recompensa)/i.test(p)) return "'int'";
  if (/(coords?|pos|position|vector)/i.test(p)) return "'coords'";
  if (/^(id|.*_id|.*Id|slot|index|netid|bucket)$/.test(p)) return "'int'";
  if (/(item|name|nome|weapon|arma|model|job|plate|placa|type|tipo|reason|motivo|label|texto|msg|message)/i.test(p)) return "'string'";
  if (/(data|dados|info|payload|table)/i.test(p)) return "'table'";
  if (/^(is|has|enable|toggle|state)/i.test(p)) return "'boolean'";
  return "'any'";
}

const PRELUDE = [
  "-- ============================================================",
  "-- RAGECORE SHIELD: camada de validação adicionada automaticamente",
  "-- Preencha RageCoreRules com distância e permissão de cada evento.",
  "-- ============================================================",
  "local RageCoreLast = {}",
  "local RageCoreRules = {",
].join("\n");
const RUNTIME = [
  "}",
  "",
  "local function RageCoreReject(src, event, reason)",
  "    print(('[RAGECORE] %s (%s) bloqueado em %s: %s'):format(GetPlayerName(src) or '?', src, event, reason))",
  "    return false",
  "end",
  "",
  "local function RageCoreGuard(src, event, args)",
  "    local rule = RageCoreRules[event]",
  "    if not rule or type(src) ~= 'number' or src <= 0 or not GetPlayerName(src) then return false end",
  "    local key, now = src .. ':' .. event, GetGameTimer()",
  "    if RageCoreLast[key] and now - RageCoreLast[key] < rule.cooldown then return RageCoreReject(src, event, 'frequência') end",
  "    RageCoreLast[key] = now",
  "    for i, kind in ipairs(rule.args) do",
  "        local v = args[i]",
  "        if kind == 'int' then",
  "            if math.type(v) ~= 'integer' or v < 0 or v > rule.max then return RageCoreReject(src, event, 'número inválido no argumento ' .. i) end",
  "        elseif kind == 'string' then",
  "            if type(v) ~= 'string' or #v == 0 or #v > 64 then return RageCoreReject(src, event, 'texto inválido no argumento ' .. i) end",
  "        elseif kind == 'coords' then",
  "            if type(v) ~= 'vector3' and type(v) ~= 'vector4' and type(v) ~= 'table' then return RageCoreReject(src, event, 'coordenada inválida') end",
  "        elseif kind ~= 'any' and type(v) ~= kind then",
  "            return RageCoreReject(src, event, 'tipo inválido no argumento ' .. i)",
  "        end",
  "    end",
  "    if rule.ace and not IsPlayerAceAllowed(src, rule.ace) then return RageCoreReject(src, event, 'sem permissão') end",
  "    if rule.coords and #(GetEntityCoords(GetPlayerPed(src)) - rule.coords) > (rule.radius or 5.0) then return RageCoreReject(src, event, 'distância') end",
  "    return true",
  "end",
  "",
  "AddEventHandler('playerDropped', function()",
  "    local prefix = source .. ':'",
  "    for key in pairs(RageCoreLast) do if key:sub(1, #prefix) == prefix then RageCoreLast[key] = nil end end",
  "end)",
  "-- ==================== fim da camada RAGECORE ====================",
  "", "",
].join("\n");

function harden(src: string, toks: Tok[], cs: Call[], hs: AuditReport["handlers"], side: string) {
  const edits: { s: number; e: number; v: string }[] = [], changes: string[] = [], pending: string[] = [];
  let sql = 0, hooks = 0;
  for (const t of toks) if (t.t === "str" && HOOK.test(t.v)) { edits.push({ s: t.s, e: t.e, v: side === "server" ? "GetConvar('ragecore_webhook', '')" : "''" }); hooks++; }
  for (const c of cs) if (DB.test(c.name) && c.args[0]) {
    const p = parametrize(toks, c.args[0], src);
    const raw = slice(toks, c.args[0][0], c.args[0][1]);
    if (!p) { if (raw.some((t) => t.v === "..") || raw.some((t) => t.v === "format")) pending.push("Linha " + c.line + ": SQL complexo, reescreva manualmente com ?"); continue; }
    const second = c.args[1] && slice(toks, c.args[1][0], c.args[1][1]);
    const list = "{ " + p.params.join(", ") + " }", q = p.sql.includes('"') ? "'" + p.sql.replace(/'/g, "\\'") + "'" : '"' + p.sql + '"';
    if (!second) edits.push({ s: toks[c.args[0][0]].s, e: toks[c.args[0][1] - 1].e, v: q + ", " + list });
    else if (second.length === 2 && second[0].v === "{") edits.push({ s: toks[c.args[0][0]].s, e: toks[c.args[1][1] - 1].e, v: q + ", " + list });
    else if (second[0].v === "function") edits.push({ s: toks[c.args[0][0]].s, e: toks[c.args[0][1] - 1].e, v: q + ", " + list });
    else { pending.push("Linha " + c.line + ": junte os parâmetros existentes com os novos ?"); continue; }
    sql++;
  }
  const guarded = hs.filter((h) => h.risk !== "ok" && !slice(toks, h.bodyStart, h.bodyEnd).some((t) => t.v === "RageCoreGuard"));
  const rules: string[] = [];
  for (const h of guarded) {
    const params = h.params.filter((p) => p !== "...");
    const hasSrc = slice(toks, h.bodyStart, h.bodyEnd).some((t, i, a) => t.v === "local" && a[i + 1]?.v === "src");
    const nl = "\n    ", at = toks[h.headEnd].e;
    edits.push({ s: at, e: at, v: nl + (hasSrc || h.params.includes("src") ? "" : "local src = source" + nl) + "if not RageCoreGuard(source, '" + h.event.replace(/'/g, "\\'") + "', { " + params.join(", ") + " }) then return end" });
    const money = params.find((p) => MONEYARG.test(p));
    rules.push("    ['" + h.event.replace(/'/g, "\\'") + "'] = { cooldown = 1000, max = 100000, args = { " + params.map(ruleFor).join(", ") + " } }, -- coords = vector3(0.0, 0.0, 0.0), radius = 5.0, ace = 'ragecore.evento'");
    if (money) pending.push("Evento '" + h.event + "': \"" + money + "\" ainda vem do cliente. Substitua por um valor de tabela no servidor.");
    if (!h.checks.permission && !h.checks.distance) pending.push("Evento '" + h.event + "': defina coords ou ace em RageCoreRules.");
  }
  let out = src;
  const clean: typeof edits = [];
  for (const e of edits.sort((a, b) => a.s - b.s || b.e - a.e)) if (!clean.length || e.s >= clean[clean.length - 1].e) clean.push(e);
  for (const e of clean.reverse()) out = out.slice(0, e.s) + e.v + out.slice(e.e);
  if (guarded.length) { out = PRELUDE + "\n" + rules.join("\n") + "\n" + RUNTIME + out; changes.push(guarded.length + " evento(s) com tipo, limite e intervalo validados"); }
  if (sql) changes.push(sql + " consulta(s) SQL parametrizada(s)");
  if (hooks) { changes.push(hooks + " webhook(s) removido(s) do código"); if (side === "server") pending.push("Adicione ao secrets.cfg: set ragecore_webhook \"NOVO_LINK\""); }
  return { hardened: out, changes, pending: [...new Set(pending)] };
}
