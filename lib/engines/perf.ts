import { blocks, calls, lex, lineOf, type Block, type Finding } from "./lua";

const HEAVY: Record<string, [number, string]> = {
  GetGamePool: [8, "varre todas as entidades carregadas"], GetClosestVehicle: [7, "busca espacial"], GetClosestPed: [7, "busca espacial"], GetClosestObjectOfType: [7, "busca espacial"],
  StartShapeTestRay: [5, "raycast"], StartExpensiveSynchronousShapeTestLosProbe: [9, "raycast síncrono"], StartShapeTestCapsule: [6, "raycast"], RequestModel: [4, "pedido de streaming"], RequestAnimDict: [3, "pedido de streaming"],
  GetPlayers: [5, "percorre jogadores"], GetActivePlayers: [4, "percorre jogadores"], SendNUIMessage: [7, "serializa JSON e cruza para o navegador"], "json.encode": [5, "serialização"], "json.decode": [5, "serialização"],
  "ESX.GetPlayerData": [4, "copia dados do framework"], "QBCore.Functions.GetPlayerData": [4, "copia dados do framework"], "QBCore.Functions.GetPlayer": [3, "consulta ao framework"], "ESX.GetPlayerFromId": [3, "consulta ao framework"], "ESX.Game.GetClosestPlayer": [7, "busca espacial"], "QBCore.Functions.GetClosestPlayer": [7, "busca espacial"],
  World3dToScreen2d: [2, "projeção de tela"], FindFirstVehicle: [8, "varredura de entidades"], FindFirstPed: [8, "varredura de entidades"], FindFirstObject: [8, "varredura de entidades"],
};
const DB = /^(MySQL|oxmysql|exports\.oxmysql|exports\[oxmysql\]|exports\.ghmattimysql|exports\[ghmattimysql\])/;
const DRAW = /^(Draw\w+|DisableControlAction|DisableAllControlActions|SetTextEntry|EndTextCommandDisplayText|BeginTextCommandDisplayText|HideHudComponentThisFrame|SetPedCanSwitchWeapon|HudWeaponWheelIgnoreSelection|DrawText3Ds?)$/;

export type PerfReport = { findings: Finding[]; loops: { line: number; endLine: number; kind: string; wait: string; hot: boolean; cost: number }[]; score: number; optimized: string; changes: string[]; errors: { line: number; message: string }[] };

export function analyzePerf(src: string): PerfReport {
  const toks = lex(src), { list, errors } = blocks(toks), cs = calls(toks);
  const f: Finding[] = [];
  const add = (sev: Finding["sev"], rule: string, line: number, title: string, detail: string, fix: string) => f.push({ sev, rule, line, title, detail, fix, code: lineOf(src, line) });
  const isLoop = (b: Block) => b.kind === "while" || b.kind === "for" || b.kind === "repeat";
  const within = (b: Block, i: number) => i > b.start && i < b.end;
  const inner = (i: number, pred: (b: Block) => boolean) => list.filter((b) => within(b, i) && pred(b)).sort((a, b) => b.start - a.start)[0];
  const loops: PerfReport["loops"] = [];
  const hotBlocks: Block[] = [];

  for (const b of list.filter((x) => x.kind === "while" || x.kind === "repeat")) {
    const infinite = b.kind === "while" ? toks.slice(b.start + 1, b.open).map((t) => t.v).join(" ") : "";
    const waits = cs.filter((c) => /^(Citizen\.)?Wait$/.test(c.name) && within(b, c.i) && inner(c.i, (x) => x.kind === "while" || x.kind === "repeat" || x.kind === "function") === b);
    const vals = waits.map((c) => (c.args[0] ? toks.slice(c.args[0][0], c.args[0][1]).map((t) => t.v).join("") : "0"));
    const nums = vals.map(Number);
    const dynamic = vals.some((v) => !/^\d+$/.test(v));
    const yields = waits.length > 0 || cs.some((c) => within(b, c.i) && /(\.await|Await)$/.test(c.name));
    const allHot = waits.length > 0 && !dynamic && nums.every((x) => x <= 5);
    const someHot = nums.some((x) => x <= 5);
    let cost = 0;
    if (!yields && b.kind === "while" && /^true$/.test(infinite.trim())) {
      add("critical", "LOOP_SEM_WAIT", b.line, "Loop infinito sem Wait", "O while true da linha " + b.line + " nunca devolve o controle: trava a thread do jogo ou do servidor.", "Coloque Wait(500) (ou o maior intervalo que a função aceitar) dentro do loop.");
      cost = 100;
    } else if (allHot || (someHot && !dynamic)) {
      hotBlocks.push(b);
      const draws = cs.some((c) => within(b, c.i) && DRAW.test(c.name));
      const long = nums.some((x) => x > 100);
      cost = long ? 6 : 14;
      if (!long) add(draws ? "medium" : "high", "WAIT_0", b.line, "Loop roda em todos os quadros (Wait " + nums.filter((x) => x <= 5).join("/") + ")", draws ? "O loop desenha ou bloqueia controles, o que exige Wait(0), mas hoje faz isso mesmo com o jogador longe." : "Nada neste loop precisa de execução por quadro. Isso consome tempo de CPU constante no resmon.", "Use espera dinâmica: local sleep = 1000 no início; só mude para sleep = 0 quando o jogador estiver perto; termine com Wait(sleep).");
    } else if (dynamic) cost = 3; else if (yields) cost = 1;
    loops.push({ line: b.line, endLine: b.endLine, kind: b.kind, wait: vals.join(", ") || (yields ? "await" : "nenhum"), hot: allHot || !yields, cost });

    if (allHot || someHot) {
      const seen = new Map<string, number>();
      for (const c of cs.filter((x) => within(b, x.i) && inner(x.i, (y) => y.kind === "function") === inner(b.start, (y) => y.kind === "function"))) {
        seen.set(c.name, (seen.get(c.name) || 0) + 1);
        const h = HEAVY[c.name];
        if (h) { cost += h[0]; add(h[0] >= 7 ? "high" : "medium", "NATIVE_PESADA", c.line, c.name + " dentro de loop por quadro", c.name + " " + h[1] + ". Chamado a cada quadro, vira o item mais caro do resource.", "Mova para uma thread separada com Wait(500) e guarde o resultado em uma variável local lida pelo loop de desenho."); }
        if (/^exports[.[]/.test(c.name)) { cost += 2; add("medium", "EXPORT_LOOP", c.line, "Export chamado a cada quadro", "Cada export atravessa a fronteira entre resources e serializa argumentos.", "Guarde o retorno em cache e atualize por evento."); }
      }
      for (const n of ["PlayerPedId", "GetPlayerPed", "GetEntityCoords", "PlayerId"]) if ((seen.get(n) || 0) > 1) { cost += 1; add("low", "SEM_CACHE", b.line, n + " chamado " + seen.get(n) + "x no mesmo loop", "O valor não muda dentro do mesmo quadro.", "Chame uma vez no topo do loop: local ped = PlayerPedId() e reutilize. Com ox_lib, use cache.ped."); }
      loops[loops.length - 1].cost = cost;
    }
  }

  for (const c of cs) {
    const loop = inner(c.i, isLoop), hot = hotBlocks.some((b) => within(b, c.i));
    if (loop && DB.test(c.name)) add("high", "QUERY_EM_LOOP", c.line, "Consulta ao banco dentro de loop", "Uma query por iteração (N+1) multiplica a latência e pode travar a fila do MySQL.", "Busque tudo de uma vez com WHERE id IN (?) ou agrupe com MySQL.transaction / MySQL.prepare.");
    if (hot && /^(TriggerServerEvent|TriggerLatentServerEvent)$/.test(c.name)) {
      const cond = list.find((b) => b.kind === "if" && within(b, c.i) && hotBlocks.some((h) => within(h, b.start)));
      add(cond ? "low" : "critical", "SPAM_EVENTO", c.line, cond ? "Evento de servidor em loop por quadro (condicional)" : "Evento de servidor disparado a cada quadro", cond ? "Se a condição ficar verdadeira por vários quadros, o servidor recebe dezenas de eventos por segundo." : "São cerca de 60 eventos por segundo por jogador. O rate limiter do FXServer pode derrubar o cliente.", "Dispare só quando o valor mudar e com intervalo mínimo de 500 ms.");
    }
    if (loop && c.name === "TriggerClientEvent" && c.args[1] && toks[c.args[1][0]].v === "-" && loop.kind !== "for") add("medium", "BROADCAST_LOOP", c.line, "Broadcast para todos dentro de loop", "TriggerClientEvent(..., -1) envia para todos os jogadores a cada volta.", "Use GlobalState ou state bags, que só replicam quando o valor muda.");
    if (loop && /^(AddEventHandler|RegisterNetEvent|RegisterCommand|RegisterNUICallback|RegisterKeyMapping|AddStateBagChangeHandler)$/.test(c.name) && loop.kind !== "for") add("high", "REGISTRO_EM_LOOP", c.line, c.name + " registrado dentro de loop", "Cada volta cria outro handler; a memória cresce e o código roda várias vezes.", "Registre uma única vez, fora do loop.");
    if (loop && /^(Citizen\.)?CreateThread$/.test(c.name)) add("medium", "THREAD_EM_LOOP", c.line, "CreateThread dentro de loop", "Threads acumulam se as anteriores não terminarem.", "Crie uma thread só e percorra a lista dentro dela.");
    if (/^(GetHashKey|joaat)$/.test(c.name) && c.args.length === 1 && c.args[0][1] - c.args[0][0] === 1 && toks[c.args[0][0]].t === "str") add(hot ? "medium" : "low", "HASH_LITERAL", c.line, "Hash calculado em tempo de execução", c.name + " com texto fixo pode ser resolvido na compilação.", "Troque por crases: " + "\x60" + toks[c.args[0][0]].v + "\x60" + ".");
    if (c.name === "GetDistanceBetweenCoords" || c.name === "Vdist" || c.name === "Vdist2") add(hot ? "medium" : "low", "DISTANCIA_NATIVE", c.line, c.name + " é mais lento que vetor Lua", "A chamada nativa atravessa a ponte do runtime; o operador de tamanho de vetor não.", "Use #(coordsA - coordsB) com vector3.");
    if (loop && c.name === "table.insert" && c.args.length === 2) add("low", "TABLE_INSERT", c.line, "table.insert em loop", "Em listas grandes, a atribuição direta é mais rápida.", "Use t[#t + 1] = valor.");
  }

  // Globais atribuídas
  const locals = new Set<string>();
  toks.forEach((t, i) => {
    if (t.t === "name" && t.v === "local") { let j = i + 1; if (toks[j]?.v === "function") { locals.add(toks[j + 1]?.v); return; } while (toks[j]?.t === "name") { locals.add(toks[j].v); j++; if (toks[j]?.v === "<") j += 3; if (toks[j]?.v === ",") j++; else break; } }
    if (t.t === "name" && t.v === "for") { let j = i + 1; while (toks[j] && toks[j].v !== "in" && toks[j].v !== "=") { if (toks[j].t === "name") locals.add(toks[j].v); j++; } }
    if (t.t === "name" && t.v === "function") { let j = i + 1; while (toks[j] && toks[j].v !== "(") j++; const e = matchClose(toks, j); for (let k = j + 1; k < e; k++) if (toks[k].t === "name") locals.add(toks[k].v); }
  });
  const globals = new Map<string, number>();
  let depth = 0;
  toks.forEach((t, i) => {
    if (t.t === "op" && (t.v === "{" || t.v === "(")) depth++; if (t.t === "op" && (t.v === "}" || t.v === ")")) depth--;
    if (t.t !== "name" || locals.has(t.v) || toks[i + 1]?.v !== "=" || toks[i + 1].t !== "op") return;
    const p = toks[i - 1]; if (p && p.t === "op" && [".", ":", ",", "{", ";"].includes(p.v) && p.v !== ";") return;
    if (/^[A-Z]/.test(t.v) || insideTable(toks, i)) return;
    if (!globals.has(t.v)) globals.set(t.v, t.line);
  });
  for (const [name, line] of [...globals].slice(0, 12)) add("low", "GLOBAL", line, "Variável global: " + name, "Globais são buscadas em tabela (_G), mais lentas que locais, e podem ser sobrescritas por outro arquivo do resource.", "Declare com local " + name + " no topo do arquivo.");

  const hotTrue = hotBlocks.length;
  if (hotTrue > 2) add("medium", "THREADS_QUENTES", hotBlocks[0].line, hotTrue + " loops por quadro no mesmo arquivo", "Cada thread ativa por quadro soma custo fixo de agendamento.", "Una os desenhos em uma única thread com espera dinâmica.");

  const w = { critical: 30, high: 14, medium: 6, low: 1.5, info: 0 };
  const score = Math.max(0, Math.round(100 - f.reduce((a, x) => a + w[x.sev], 0)));
  const { code, changes } = optimize(src);
  f.sort((a, b) => "critical high medium low info".split(" ").indexOf(a.sev) - "critical high medium low info".split(" ").indexOf(b.sev) || a.line - b.line);
  return { findings: f, loops, score, optimized: code, changes, errors };
}
function matchClose(toks: ReturnType<typeof lex>, i: number) { let d = 0; for (let k = i; k < toks.length; k++) { if (toks[k].t !== "op") continue; if (toks[k].v === "(") d++; else if (toks[k].v === ")" && --d === 0) return k; } return toks.length; }
function insideTable(toks: ReturnType<typeof lex>, i: number) {
  const st: string[] = [];
  let d = 0;
  for (let k = i - 1; k >= 0; k--) { const t = toks[k]; if (t.t === "name" && (t.v === "end")) d++; if (t.t === "name" && ["function", "then", "do", "else"].includes(t.v)) { if (d === 0) return false; if (t.v === "function" || t.v === "do" || t.v === "then") d = Math.max(0, d - 1); } if (t.t !== "op") continue; if (t.v === "}") st.push("}"); else if (t.v === "{") { if (!st.length) return true; st.pop(); } }
  return false;
}

/** Só aplica trocas seguras, que não mudam o comportamento. */
export function optimize(src: string) {
  const toks = lex(src), cs = calls(toks);
  const edits: { s: number; e: number; v: string }[] = [];
  let hash = 0, ins = 0, cit = 0;
  const text = (a: [number, number]) => src.slice(toks[a[0]].s, toks[a[1] - 1].e);
  for (const c of cs) {
    if (/^(GetHashKey|joaat)$/.test(c.name) && c.args.length === 1 && c.args[0][1] - c.args[0][0] === 1 && toks[c.args[0][0]].t === "str" && !/[\\\x60]/.test(toks[c.args[0][0]].v)) { edits.push({ s: toks[c.i].s, e: toks[c.close].e, v: "\x60" + toks[c.args[0][0]].v + "\x60" }); hash++; }
    if (/^Citizen\.(Wait|CreateThread|SetTimeout)$/.test(c.name)) { edits.push({ s: toks[c.i].s, e: toks[c.open - 1].e, v: c.name.slice(8) }); cit++; }
    if (c.name === "table.insert" && c.args.length === 2 && c.args[0][1] - c.args[0][0] === 1 && toks[c.args[0][0]].t === "name" && !calls(toks.slice(c.args[1][0], c.args[1][1])).length && !toks.slice(c.args[1][0], c.args[1][1]).some((t) => t.v === "function" || t.v === "...")) {
      const t = text(c.args[0]); edits.push({ s: toks[c.i].s, e: toks[c.close].e, v: t + "[#" + t + " + 1] = " + text(c.args[1]) }); ins++;
    }
  }
  const clean: typeof edits = [];
  for (const e of edits.sort((a, b) => a.s - b.s || b.e - a.e)) if (!clean.length || e.s >= clean[clean.length - 1].e) clean.push(e);
  let out = src; for (const e of clean.reverse()) out = out.slice(0, e.s) + e.v + out.slice(e.e);
  const changes: string[] = [];
  if (hash) changes.push(hash + "x hash fixo convertido para crases");
  if (ins) changes.push(ins + "x table.insert convertido para atribuição direta");
  if (cit) changes.push(cit + "x prefixo Citizen. removido");
  return { code: out, changes };
}

export type ResmonRow = { name: string; ms: number; mem: number | null; level: "ok" | "atenção" | "crítico" };
/** Lê texto copiado do resmon ou do profiler: nome, ms e memória em qualquer ordem. */
export function parseResmon(text: string): ResmonRow[] {
  const rows: ResmonRow[] = [];
  for (const l of text.split("\n")) {
    const name = /[A-Za-z][\w@.-]*/.exec(l.replace(/\b\d[\d.,]*\s*(ms|mib|mb|kib|kb)\b/gi, " "))?.[0];
    const ms = /(\d+(?:[.,]\d+)?)\s*ms/i.exec(l) || /\s(\d+[.,]\d{2})(?!\s*(?:mib|mb|kb|kib|%))/i.exec(l);
    if (!name || !ms) continue;
    const mem = /(\d+(?:[.,]\d+)?)\s*(mib|mb|kib|kb)/i.exec(l);
    const v = parseFloat(ms[1].replace(",", "."));
    rows.push({ name, ms: v, mem: mem ? parseFloat(mem[1].replace(",", ".")) / (/^k/i.test(mem[2]) ? 1024 : 1) : null, level: v >= 0.5 ? "crítico" : v >= 0.1 ? "atenção" : "ok" });
  }
  return rows.sort((a, b) => b.ms - a.ms);
}
