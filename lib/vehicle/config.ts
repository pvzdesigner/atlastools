import type { TireArmorLevel, PerTireArmor } from "./editor-types";

export type ArmorLevel = "none" | "16t" | "32t" | "64t" | "full";
export type GlassLevel = "none" | "resistant" | "bulletproof";

export type DamageMultipliers = {
  collision: number;
  weapon: number;
  deformation: number;
  engine: number;
};

export type RuntimeVehicleProperties = {
  /** Legacy FULL anti-puncture switch kept for old saved projects. */
  reinforcedTires: boolean;
  /** Legacy single global level. Prefer perTireArmor when available. */
  tireArmorLevel?: TireArmorLevel;
  /** Independent armor for each of the 4 tyres. Overrides tireArmorLevel. */
  perTireArmor?: PerTireArmor;
  reinforcedFuelTank: boolean;
};

export type VehicleFlagDef = {
  id: string;
  category: string;
  label: string;
  description: string;
  exclusive?: string;
};

export const ARMOR_PRESETS: Record<ArmorLevel, { label: string; shortLabel: string; damage: DamageMultipliers; runtimeResistance: number }> = {
  none: {
    label: "Sem blindagem",
    shortLabel: "OFF",
    damage: { collision: 1, weapon: 1, deformation: 1, engine: 1 },
    runtimeResistance: 0,
  },
  "16t": {
    label: "Blindagem 16T",
    shortLabel: "16T",
    damage: { collision: 0.72, weapon: 0.65, deformation: 0.68, engine: 0.74 },
    runtimeResistance: 0.35,
  },
  "32t": {
    label: "Blindagem 32T",
    shortLabel: "32T",
    damage: { collision: 0.54, weapon: 0.42, deformation: 0.48, engine: 0.55 },
    runtimeResistance: 0.58,
  },
  "64t": {
    label: "Blindagem 64T",
    shortLabel: "64T",
    damage: { collision: 0.34, weapon: 0.22, deformation: 0.28, engine: 0.36 },
    runtimeResistance: 0.78,
  },
  full: {
    label: "FULL BLINDADO",
    shortLabel: "FULL",
    damage: { collision: 0.08, weapon: 0.05, deformation: 0.06, engine: 0.08 },
    runtimeResistance: 1,
  },
};

export const VEHICLE_FLAGS: VehicleFlagDef[] = [
  { id: "FLAG_HAS_BULLETPROOF_GLASS", category: "Blindagem", label: "Vidro FULL", description: "Vidro não quebrável. Use somente com collision ID 123/FULL.", exclusive: "glass" },
  { id: "FLAG_HAS_BULLET_RESISTANT_GLASS", category: "Blindagem", label: "Vidro 16T", description: "Vidro resistente finito. No RageCore corresponde ao collision ID 122 e nunca é combinado com a flag FULL.", exclusive: "glass" },
  { id: "FLAG_DISABLE_DEFORMATION", category: "Blindagem", label: "Reduzir deformação", description: "Evita que a carroceria dobre visualmente com facilidade." },
  { id: "FLAG_HAS_STRONG_AXLES", category: "Blindagem", label: "Eixos reforçados", description: "Reduz a fragilidade de rodas/eixos." },
  { id: "FLAG_IS_TANK", category: "Blindagem", label: "Comportamento de tanque", description: "Marca o veículo como tanque. Use apenas quando o asset foi criado para esse comportamento." },
  { id: "FLAG_IS_TANK_WITH_FLAME_DAMAGE", category: "Blindagem", label: "Tanque com dano de fogo", description: "Comportamento de tanque, mas ainda responde a fogo." },

  { id: "FLAG_LAW_ENFORCEMENT", category: "Police / Emergency", label: "Law enforcement", description: "Marca o veículo como policial." },
  { id: "FLAG_EMERGENCY_SERVICE", category: "Police / Emergency", label: "Emergency service", description: "Marca o veículo como serviço de emergência." },
  { id: "FLAG_ALLOWS_RAPPEL", category: "Police / Emergency", label: "Permitir rapel", description: "Permite rapel quando o veículo suporta esse comportamento." },
  { id: "FLAG_ALLOW_RAPPEL_AI_ONLY", category: "Police / Emergency", label: "Rapel apenas IA", description: "Apenas IA usa o comportamento de rapel." },

  { id: "FLAG_IS_OFFROAD_VEHICLE", category: "Condução", label: "Off-road", description: "A IA considera caminhos off-road apropriados para o veículo." },
  { id: "FLAG_JUMPING_CAR", category: "Condução", label: "Jumping car", description: "Ativa a habilidade de salto quando o modelo suporta." },
  { id: "FLAG_INCREASE_LOW_SPEED_TORQUE", category: "Condução", label: "Torque em baixa", description: "Mais torque saindo parado." },
  { id: "FLAG_NO_HEAVY_BRAKE_ANIMATION", category: "Condução", label: "Sem animação de frenagem forte", description: "Evita inclinação excessiva do motorista em frenagens fortes." },
  { id: "FLAG_USE_STEERING_PARAM_FOR_LEAN", category: "Condução", label: "Steering lean", description: "Usa esterço para animação/inclinação." },

  { id: "FLAG_FRONT_BOOT", category: "Portas / Estrutura", label: "Porta-malas dianteiro", description: "Define o boot na parte frontal." },
  { id: "FLAG_NO_BOOT", category: "Portas / Estrutura", label: "Sem porta-malas", description: "Veículo sem boot funcional." },
  { id: "FLAG_NO_ROOF", category: "Portas / Estrutura", label: "Sem teto", description: "Marca como roofless." },
  { id: "FLAG_HAS_GULL_WING_DOORS", category: "Portas / Estrutura", label: "Portas gull-wing", description: "Portas abrem para cima." },
  { id: "FLAG_DONT_CLOSE_DOOR_UPON_EXIT", category: "Portas / Estrutura", label: "Não fechar portas ao sair", description: "Mantém portas abertas quando o ped sai." },

  { id: "FLAG_IS_ELECTRIC", category: "Mecânica", label: "Elétrico", description: "Sem combustível, sem fogo do tanque e comportamento elétrico." },
  { id: "FLAG_RICH_CAR", category: "Mecânica", label: "Rich car", description: "Flag de veículo premium/show car." },
  { id: "FLAG_AVERAGE_CAR", category: "Mecânica", label: "Average car", description: "Flag de tráfego comum." },
  { id: "FLAG_DRIVER_NO_DRIVE_BY", category: "Gameplay", label: "Sem drive-by do motorista", description: "Impede drive-by do motorista." },
  { id: "FLAG_EQUIP_UNARMED_ON_ENTER", category: "Gameplay", label: "Entrar desarmado", description: "Força o jogador a ficar desarmado ao entrar." },
  { id: "FLAG_PEDS_CAN_STAND_ON_TOP", category: "Gameplay", label: "Peds podem ficar em cima", description: "Peds podem ficar sobre o veículo sem ragdoll imediato." },
  { id: "FLAG_CAN_BE_DRIVEN_ON", category: "Gameplay", label: "Pode ser dirigido por cima", description: "Outros veículos podem passar por cima dele." },
];

export const DEFAULT_RUNTIME_PROPERTIES: RuntimeVehicleProperties = {
  reinforcedTires: false,
  tireArmorLevel: "none",
  perTireArmor: { front_left: "none", front_right: "none", rear_left: "none", rear_right: "none" },
  reinforcedFuelTank: false,
};

export function glassLevelFromFlags(flags: Set<string>): GlassLevel {
  if (flags.has("FLAG_HAS_BULLETPROOF_GLASS")) return "bulletproof";
  if (flags.has("FLAG_HAS_BULLET_RESISTANT_GLASS")) return "resistant";
  return "none";
}

export function applyGlassLevel(flags: Set<string>, level: GlassLevel) {
  const next = new Set(flags);
  next.delete("FLAG_HAS_BULLETPROOF_GLASS");
  next.delete("FLAG_HAS_BULLET_RESISTANT_GLASS");
  if (level === "bulletproof") next.add("FLAG_HAS_BULLETPROOF_GLASS");
  if (level === "resistant") next.add("FLAG_HAS_BULLET_RESISTANT_GLASS");
  return next;
}

export function applyArmorPresetFlags(flags: Set<string>, level: ArmorLevel) {
  let next = new Set(flags);
  next.delete("FLAG_DISABLE_DEFORMATION");
  next.delete("FLAG_HAS_STRONG_AXLES");
  if (level === "none") return applyGlassLevel(next, "none");

  // Body armor no longer preselects/changes every window globally. Individual
  // panes are authored through the YFT collision mapper in Vehicle Editor.
  // Preserve whichever glass flag the original resource/user explicitly chose.

  if (level === "64t" || level === "full") {
    next.add("FLAG_DISABLE_DEFORMATION");
    next.add("FLAG_HAS_STRONG_AXLES");
  }
  return next;
}

export function armorLevelFromDamage(damage: DamageMultipliers): ArmorLevel {
  const score = (damage.collision + damage.weapon + damage.deformation + damage.engine) / 4;
  if (score <= 0.12) return "full";
  if (score <= 0.34) return "64t";
  if (score <= 0.57) return "32t";
  if (score <= 0.82) return "16t";
  return "none";
}

export function buildVehicleRuntimeLua(modelName: string, runtime: RuntimeVehicleProperties, armorLevel: ArmorLevel, glassLevel: GlassLevel) {
  const safeModel = modelName.replace(/[^a-zA-Z0-9_]/g, "");
  const resistance = ARMOR_PRESETS[armorLevel].runtimeResistance;
  return `-- Generated by RageCore Vehicle Editor
-- Runtime layer for RP armor/body health and properties that meta/YFT alone do not cover.
-- Glass durability is intentionally NOT repaired here. Window stamina/breakage is
-- controlled by the YFT collision material (120/121/122/123), like ZModeler.
-- Tyres are controlled per wheel by armor/client.lua; this body runtime never
-- makes every tyre globally bulletproof.
local MODEL_HASH = joaat("${safeModel}")
local ARMOR_LEVEL = "${armorLevel}"
local DAMAGE_RESISTANCE = ${resistance.toFixed(2)}
local REINFORCED_FUEL_TANK = ${runtime.reinforcedFuelTank ? "true" : "false"}
local FULL_ARMORED = ARMOR_LEVEL == "full"

local state = {}

local function applyStatic(vehicle)
    -- Do not call SetVehicleCanBreak(false), FixVehicleWindow or repair glass.
    -- The window must absorb hits and then shatter naturally at its collision limit.
    if FULL_ARMORED then
        -- Keep finite bullet tracing so glass collision can still receive shots.
        -- Fire/explosion/melee proofs may remain without disabling bullet hits.
        SetEntityProofs(vehicle, false, true, true, false, true, false, false, false)
    end
end

local function protectHealth(vehicle)
    if DAMAGE_RESISTANCE <= 0.0 then return end
    local body = GetVehicleBodyHealth(vehicle)
    local engine = GetVehicleEngineHealth(vehicle)
    local tank = GetVehiclePetrolTankHealth(vehicle)
    local previous = state[vehicle]

    if previous then
        if body < previous.body then
            local restored = body + (previous.body - body) * DAMAGE_RESISTANCE
            SetVehicleBodyHealth(vehicle, math.min(previous.body, restored))
            body = GetVehicleBodyHealth(vehicle)
        end
        if engine < previous.engine then
            local restored = engine + (previous.engine - engine) * DAMAGE_RESISTANCE
            SetVehicleEngineHealth(vehicle, math.min(previous.engine, restored))
            engine = GetVehicleEngineHealth(vehicle)
        end
    end

    if REINFORCED_FUEL_TANK and tank < 850.0 then
        SetVehiclePetrolTankHealth(vehicle, math.max(tank, 850.0))
        tank = GetVehiclePetrolTankHealth(vehicle)
    end

    state[vehicle] = { body = body, engine = engine, tank = tank }
end

CreateThread(function()
    while true do
        local found = false
        local vehicles = GetGamePool('CVehicle')
        for i = 1, #vehicles do
            local vehicle = vehicles[i]
            if DoesEntityExist(vehicle) and GetEntityModel(vehicle) == MODEL_HASH then
                found = true
                applyStatic(vehicle)
                protectHealth(vehicle)
            end
        end

        for vehicle in pairs(state) do
            if not DoesEntityExist(vehicle) or GetEntityModel(vehicle) ~= MODEL_HASH then
                state[vehicle] = nil
            end
        end

        Wait(found and 250 or 1000)
    end
end)
`;
}

export function buildVehicleConfigJson(input: {
  model: string;
  armorLevel: ArmorLevel;
  damage: DamageMultipliers;
  flags: string[];
  runtime: RuntimeVehicleProperties;
}) {
  return JSON.stringify({
    version: 2,
    generatedBy: "RageCore Vehicle Editor",
    model: input.model,
    armorLevel: input.armorLevel,
    armorLabel: ARMOR_PRESETS[input.armorLevel].label,
    damageMultipliers: input.damage,
    vehiclesMetaFlags: input.flags,
    runtime: input.runtime,
  }, null, 2);
}
