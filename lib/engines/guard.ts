export type GuardOpts = { action: "log" | "cancel" | "kick"; webhook: boolean; ace: string; damage: { on: boolean; max: number; weapons: string }; explosion: { on: boolean; types: number[]; maxScale: number; perMin: number }; entity: { on: boolean; models: string; perMin: number }; give: { on: boolean }; tasks: { on: boolean }; projectile: { on: boolean; weapons: string }; ptfx: { on: boolean; perMin: number } };
export const EXPLOSIONS: [number, string][] = [[0, "Granada"], [1, "Lança-granadas"], [2, "Sticky bomb"], [3, "Molotov"], [4, "Foguete"], [5, "Canhão de tanque"], [7, "Carro"], [8, "Avião"], [9, "Posto de gasolina"], [10, "Moto"], [16, "Barco"], [17, "Navio"], [25, "Fogos"], [29, "Orbital"], [32, "Míssil de avião"], [36, "Railgun"], [59, "Canhão orbital"]];
export const defaultGuard: GuardOpts = { action: "cancel", webhook: true, ace: "ragecore.bypass", damage: { on: true, max: 250, weapons: "WEAPON_RAILGUN\nWEAPON_RAYMINIGUN\nWEAPON_RAYCARBINE\nWEAPON_STINGER" }, explosion: { on: true, types: [1, 4, 5, 29, 32, 36, 59], maxScale: 1.0, perMin: 6 }, entity: { on: true, models: "rhino\nhydra\nlazer\nstromberg\nkhanjali\nprop_beach_fire\nstt_prop_stunt_track_dwslope30", perMin: 40 }, give: { on: true }, tasks: { on: true }, projectile: { on: true, weapons: "WEAPON_RPG\nWEAPON_HOMINGLAUNCHER\nWEAPON_GRENADELAUNCHER" }, ptfx: { on: true, perMin: 60 } };
const names = (s: string) => [...new Set(s.split(/[\s,;]+/).map((x) => x.replace(/[^\w-]/g, "")).filter(Boolean))];
const num = (n: number, d: number) => (Number.isFinite(n) && n >= 0 ? n : d);

export function buildGuard(o: GuardOpts) {
  const set = (n: string[]) => (n.length ? "{\n" + n.map((x) => "        [norm(\x60" + x + "\x60)] = '" + x + "',").join("\n") + "\n    }" : "{}");
  const L: string[] = [
    "-- RageCore Shield: proteção no servidor. Exige OneSync ligado.",
    "-- Comece com action = 'log' por alguns dias e ajuste as listas antes de punir jogadores.", "",
    "local function norm(hash) return (tonumber(hash) or 0) & 0xFFFFFFFF end", "",
    "local Config = {",
    "    action = '" + o.action + "', -- 'log' registra, 'cancel' bloqueia, 'kick' bloqueia e expulsa",
    "    bypassAce = '" + o.ace.replace(/[^\w.]/g, "") + "', -- add_ace group.admin " + o.ace.replace(/[^\w.]/g, "") + " allow",
    "    webhook = " + (o.webhook ? "GetConvar('ragecore_webhook', '')" : "''") + ", -- set ragecore_webhook \"https://...\" no secrets.cfg",
    "    maxDamage = " + num(o.damage.max, 250) + ",",
    "    blockedWeapons = " + set(names(o.damage.weapons)) + ",",
    "    blockedExplosions = { " + o.explosion.types.map((t) => "[" + t + "] = true").join(", ") + " },",
    "    maxExplosionScale = " + num(o.explosion.maxScale, 1).toFixed(2) + ",",
    "    explosionsPerMinute = " + num(o.explosion.perMin, 6) + ",",
    "    blockedModels = " + set(names(o.entity.models)) + ",",
    "    entitiesPerMinute = " + num(o.entity.perMin, 40) + ",",
    "    blockedProjectiles = " + set(names(o.projectile.weapons)) + ",",
    "    particlesPerMinute = " + num(o.ptfx.perMin, 60) + ",",
    "}", "",
    "local counters, lastLog = {}, {}", "",
    "local function overLimit(src, kind, limit)",
    "    local now = GetGameTimer()",
    "    counters[src] = counters[src] or {}",
    "    local c = counters[src][kind]",
    "    if not c or now - c.start > 60000 then",
    "        counters[src][kind] = { start = now, count = 1 }",
    "        return false",
    "    end",
    "    c.count = c.count + 1",
    "    return c.count > limit",
    "end", "",
    "local function identifier(src)",
    "    return GetPlayerIdentifierByType(src, 'license') or GetPlayerIdentifierByType(src, 'license2') or 'sem license'",
    "end", "",
    "local function report(src, rule, detail)",
    "    local key, now = src .. rule, GetGameTimer()",
    "    if lastLog[key] and now - lastLog[key] < 5000 then return end",
    "    lastLog[key] = now",
    "    local name = GetPlayerName(src) or 'desconhecido'",
    "    print(('[RAGECORE] %s | %s (%s) | %s'):format(rule, name, src, detail))",
    "    if Config.webhook == '' then return end",
    "    PerformHttpRequest(Config.webhook, function() end, 'POST', json.encode({",
    "        username = 'RageCore Shield',",
    "        allowed_mentions = { parse = {} },",
    "        embeds = { {",
    "            title = rule, color = 15921386, description = detail,",
    "            fields = {",
    "                { name = 'Jogador', value = ('%s (%s)'):format(name, src), inline = true },",
    "                { name = 'License', value = identifier(src), inline = false },",
    "            },",
    "            timestamp = os.date('!%Y-%m-%dT%H:%M:%SZ'),",
    "        } },",
    "    }), { ['Content-Type'] = 'application/json' })",
    "end", "",
    "local function punish(src, rule, detail)",
    "    src = tonumber(src)",
    "    if not src or src <= 0 or IsPlayerAceAllowed(src, Config.bypassAce) then return end",
    "    report(src, rule, detail)",
    "    if Config.action == 'log' then return end",
    "    CancelEvent()",
    "    if Config.action == 'kick' then DropPlayer(src, 'RageCore Shield: ' .. rule) end",
    "end", "",
  ];
  if (o.damage.on) L.push("AddEventHandler('weaponDamageEvent', function(sender, data)", "    local weapon = Config.blockedWeapons[norm(data.weaponType)]", "    if weapon then return punish(sender, 'Arma bloqueada', weapon) end", "    if data.overrideDefaultDamage and (data.weaponDamage or 0) > Config.maxDamage then", "        punish(sender, 'Dano modificado', ('Dano %s, limite %s'):format(data.weaponDamage, Config.maxDamage))", "    end", "end)", "");
  if (o.explosion.on) L.push("AddEventHandler('explosionEvent', function(sender, ev)", "    if Config.blockedExplosions[ev.explosionType] then", "        return punish(sender, 'Explosão bloqueada', 'Tipo ' .. ev.explosionType)", "    end", "    if (ev.damageScale or 0.0) > Config.maxExplosionScale then", "        return punish(sender, 'Explosão ampliada', ('Escala %.2f'):format(ev.damageScale))", "    end", "    if ev.isInvisible and (ev.damageScale or 0.0) > 0.0 then", "        return punish(sender, 'Explosão invisível', 'Tipo ' .. ev.explosionType)", "    end", "    if overLimit(tonumber(sender) or 0, 'explosion', Config.explosionsPerMinute) then", "        punish(sender, 'Excesso de explosões', 'Mais de ' .. Config.explosionsPerMinute .. ' por minuto')", "    end", "end)", "");
  if (o.entity.on) L.push("AddEventHandler('entityCreating', function(entity)", "    if not DoesEntityExist(entity) then return end", "    local owner = NetworkGetEntityOwner(entity)", "    if not owner or owner <= 0 then return end", "    local model = Config.blockedModels[norm(GetEntityModel(entity))]", "    if model then return punish(owner, 'Modelo bloqueado', model) end", "    -- 7 = criada por script; tráfego e pedestres do jogo não contam", "    if GetEntityPopulationType(entity) == 7 and overLimit(owner, 'entity', Config.entitiesPerMinute) then", "        punish(owner, 'Excesso de entidades', 'Mais de ' .. Config.entitiesPerMinute .. ' por minuto')", "    end", "end)", "");
  if (o.give.on) L.push("AddEventHandler('giveWeaponEvent', function(sender, data)", "    punish(sender, 'Arma dada por outro cliente', 'Arma ' .. tostring(data.weaponType))", "end)", "", "AddEventHandler('removeWeaponEvent', function(sender, data)", "    punish(sender, 'Arma removida de outro jogador', 'Ped ' .. tostring(data.pedId))", "end)", "", "AddEventHandler('removeAllWeaponsEvent', function(sender, data)", "    punish(sender, 'Armas removidas de outro jogador', 'Ped ' .. tostring(data.pedId))", "end)", "");
  if (o.tasks.on) L.push("AddEventHandler('clearPedTasksEvent', function(sender, data)", "    -- Usado para arrancar jogadores de veículos", "    local entity = NetworkGetEntityFromNetworkId(data.pedId)", "    if entity ~= 0 and IsPedAPlayer(entity) and NetworkGetEntityOwner(entity) ~= tonumber(sender) then", "        punish(sender, 'Tarefas canceladas em outro jogador', 'Ped ' .. tostring(data.pedId))", "    end", "end)", "");
  if (o.projectile.on) L.push("AddEventHandler('startProjectileEvent', function(sender, data)", "    local weapon = Config.blockedProjectiles[norm(data.weaponHash)]", "    if weapon then punish(sender, 'Projétil bloqueado', weapon) end", "end)", "");
  if (o.ptfx.on) L.push("AddEventHandler('ptFxEvent', function(sender)", "    if overLimit(tonumber(sender) or 0, 'ptfx', Config.particlesPerMinute) then", "        punish(sender, 'Excesso de partículas', 'Mais de ' .. Config.particlesPerMinute .. ' por minuto')", "    end", "end)", "");
  L.push("AddEventHandler('playerDropped', function()", "    local src = source", "    counters[src] = nil", "    for key in pairs(lastLog) do if key:find('^' .. src .. '%D') then lastLog[key] = nil end end", "end)", "");
  return L.join("\n");
}
export const guardManifest = "fx_version 'cerulean'\ngame 'gta5'\nlua54 'yes'\n\nname 'ragecore_guard'\nauthor 'RageCore'\ndescription 'Proteção de eventos no servidor'\nversion '1.0.0'\n\nserver_script 'server.lua'\n\ndependency '/onesync'\n";
