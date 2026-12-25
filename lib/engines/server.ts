import type { Finding } from "./lua";
export type ServerOpts = { name: string; slots: number; onesync: boolean; build: string; edition: "legacy" | "enhanced"; lockdown: "inactive" | "relaxed" | "strict"; pure: number; endpoint: boolean; scripthook: boolean; stateStrict: boolean; reqControl: number; paranoia: number; rate: boolean; netRate: number; netBurst: number; admins: { id: string; group: string }[]; resources: string; secrets: boolean };
export const defaultServer: ServerOpts = { name: "Meu servidor RP", slots: 48, onesync: true, build: "", edition: "legacy", lockdown: "relaxed", pure: 1, endpoint: true, scripthook: false, stateStrict: true, reqControl: 2, paranoia: 1, rate: true, netRate: 50, netBurst: 200, admins: [{ id: "license:COLE_SUA_LICENSE", group: "admin" }], resources: "ox_lib\noxmysql", secrets: true };
const q = (s: string) => s.replace(/["\r\n]/g, "'");
export function buildServerCfg(o: ServerOpts) {
  const l = [
    "# RageCore Shield: server.cfg blindado (" + (o.edition === "enhanced" ? "Enhanced" : "Legacy") + ")", "# Teste em um servidor de homologação antes de usar em produção.", "",
    "# ---------- Rede ----------", 'endpoint_add_tcp "0.0.0.0:30120"', 'endpoint_add_udp "0.0.0.0:30120"', "sv_maxclients " + o.slots, 'sv_hostname "' + q(o.name) + '"', 'sets sv_projectName "' + q(o.name) + '"', 'sets locale "pt-BR"', "",
    "# ---------- Sincronização ----------", "set onesync " + (o.onesync ? "on" : "off"), ...(o.build && o.edition === "legacy" ? ["sv_enforceGameBuild " + o.build.replace(/\D/g, "")] : []), "",
    "# ---------- Blindagem ----------",
    "# Bloqueia menus ScriptHook no cliente", "sv_scriptHookAllowed " + (o.scripthook ? 1 : 0),
    "# Esconde o IP dos jogadores nas consultas públicas", "sv_endpointPrivacy " + o.endpoint,
    ...(o.edition === "legacy" ? ["# Arquivos do jogo modificados: 0 livre, 1 permite áudio e gráficos conhecidos, 2 bloqueia tudo", "sv_pureLevel " + o.pure] : ["# Enhanced: pure mode já é sempre ativo"]),
    "# Entidades criadas pelo cliente: inactive, relaxed ou strict", "sv_entityLockdown " + o.lockdown,
    "# Pedidos de controle de entidades de outros jogadores", "sv_filterRequestControl " + o.reqControl,
    "# Bloqueia requisições HTTP suspeitas ao servidor", "sv_requestParanoia " + o.paranoia,
    "# Clientes não alteram state bags diretamente", "set sv_stateBagStrictMode " + o.stateStrict,
    ...(o.rate ? ["", "# ---------- Limite de eventos ----------", "set rateLimiter_netEvent_rate " + o.netRate, "set rateLimiter_netEvent_burst " + o.netBurst, "set rateLimiter_stateBag_rate 75", "set rateLimiter_stateBag_burst 125"] : []), "",
    "# ---------- Permissões (menor privilégio) ----------", "add_ace group.admin command allow", "add_ace group.admin command.quit deny", "add_ace group.mod command.kick allow", "add_ace resource.txAdmin command allow",
    ...o.admins.filter((a) => a.id.trim()).map((a) => "add_principal identifier." + a.id.trim().replace(/^identifier\./, "").replace(/\s/g, "") + " group." + a.group), "",
    "# RCON desligado: rcon_password não é definido de propósito", "",
    ...(o.secrets ? ["# ---------- Segredos (fora do git) ----------", "exec secrets.cfg", ""] : []),
    "# ---------- Resources ----------", "ensure mapmanager", "ensure chat", "ensure spawnmanager", "ensure sessionmanager", "ensure hardcap", ...o.resources.split(/\r?\n/).map((x) => x.trim()).filter(Boolean).map((x) => "ensure " + x), "",
  ];
  return l.join("\n");
}
export const secretsCfg = ["# secrets.cfg: adicione ao .gitignore e nunca compartilhe", 'sv_licenseKey "cfxk_SUA_CHAVE"', 'set mysql_connection_string "mysql://usuario:SENHA_FORTE@localhost/base?charset=utf8mb4"', 'set steam_webApiKey "none"', 'set sv_tebexSecret ""', 'set ragecore_webhook ""', ""].join("\n");

export function auditCfg(text: string): Finding[] {
  const f: Finding[] = [], v = new Map<string, { v: string; line: number }>();
  const add = (sev: Finding["sev"], rule: string, line: number, title: string, detail: string, fix: string, code = "") => f.push({ sev, rule, line, title, detail, fix, code });
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, i) => {
    const l = raw.replace(/^\s*#.*$/, "").trim(); if (!l) return;
    const m = /^(?:setr?|sets)?\s*([\w.-]+)\s+(.*)$/i.exec(l.replace(/^(set|setr|sets)\s+/i, "")); if (!m) return;
    const val = m[2].replace(/\s+#.*$/, "").trim().replace(/^"|"$/g, ""); v.set(m[1].toLowerCase(), { v: val, line: i + 1 });
    if (/^setr\s+.*(webhook|secret|token|password|key)/i.test(l)) add("critical", "SETR", i + 1, "Segredo replicado com setr", "setr envia o valor para todos os clientes.", "Troque por set.", "[valor oculto]");
    if (/^sets\s+.*(webhook|secret|token|password)/i.test(l)) add("critical", "SETS", i + 1, "Segredo publicado com sets", "sets aparece na lista pública de servidores.", "Troque por set.", "[valor oculto]");
    if (/add_ace\s+builtin\.everyone\s+\S+\s+allow/i.test(l)) add("critical", "ACE_TODOS", i + 1, "Permissão liberada para todos", "builtin.everyone inclui qualquer jogador.", "Remova ou restrinja a um grupo.", l);
    if (/add_principal\s+identifier\.(ip|name):/i.test(l)) add("high", "ACE_IP", i + 1, "Admin por IP", "IP muda e pode ser compartilhado.", "Use license:, license2: ou discord:.", "[valor oculto]");
  });
  const g = (k: string) => v.get(k.toLowerCase());
  const need = (k: string, ok: (x: string) => boolean, sev: Finding["sev"], title: string, why: string, fix: string) => { const x = g(k); if (!x || !ok(x.v)) add(sev, k, x?.line || 0, title, why, fix, x ? lines[x.line - 1].trim() : "ausente"); };
  need("sv_scriptHookAllowed", (x) => x === "0", "high", "ScriptHook não está bloqueado", "Com valor 1, menus de trainer funcionam no servidor.", "sv_scriptHookAllowed 0");
  need("sv_endpointPrivacy", (x) => /^(true|1)$/i.test(x), "high", "IP dos jogadores pode ficar exposto", "Sem isso, o players.json pode revelar endereços.", "sv_endpointPrivacy true");
  need("sv_entityLockdown", (x) => /^(relaxed|strict)$/i.test(x), "high", "Clientes criam entidades livremente", "É a porta para spawn em massa de carros e props.", "sv_entityLockdown relaxed");
  need("onesync", (x) => /^(on|true|1|legacy)$/i.test(x), "high", "OneSync não encontrado", "Eventos de servidor como entityCreating dependem dele. O txAdmin também pode ligá-lo na inicialização.", "set onesync on");
  need("sv_pureLevel", (x) => /^[12]$/.test(x), "medium", "Pure mode desligado", "Arquivos do jogo modificados são aceitos.", "sv_pureLevel 1");
  need("sv_filterRequestControl", (x) => /^[1-4]$/.test(x), "medium", "Controle de entidades sem filtro", "Um cliente pode pedir controle do carro de outro.", "sv_filterRequestControl 2");
  if (g("rcon_password")?.v) add("high", "RCON", g("rcon_password")!.line, "RCON ativo", "Senha de RCON trafega sem criptografia e é alvo de força bruta.", "Remova a linha e use o txAdmin.", "[valor oculto]");
  if (g("sv_licenseKey")) add("medium", "LICENCA", g("sv_licenseKey")!.line, "Chave de licença no arquivo principal", "Vaza junto com qualquer cópia do server.cfg.", "Mova para secrets.cfg e use exec secrets.cfg.", "[valor oculto]");
  if (/mysql:\/\/root:?@|mysql:\/\/root@/i.test(text)) add("critical", "MYSQL_ROOT", g("mysql_connection_string")?.line || 0, "Banco usando root sem senha", "Qualquer processo na máquina acessa tudo.", "Crie um usuário só para a base do servidor, com senha forte.", "[valor oculto]");
  if (g("sv_replaceexetoswitchbuilds")) add("low", "DEPRECIADO", g("sv_replaceexetoswitchbuilds")!.line, "Opção descontinuada", "sv_replaceExeToSwitchBuilds foi descontinuada em 20/08/2026.", "Remova a linha.");
  return f;
}
export const TXADMIN = ["Porta 40120 fechada na internet (VPN, túnel SSH ou firewall por IP)", "Conta Master usada só pelo dono, com senha única", "Permissões por função; ninguém além do dono com todas", "Staff que saiu foi removido do txAdmin e do server.cfg", "Backup diário de txData e do banco, guardado fora da máquina", "Artefato do servidor atualizado (build 35245 ou superior)", "Banco acessível apenas por localhost", "Nenhum resource de origem vazada na pasta resources"];
