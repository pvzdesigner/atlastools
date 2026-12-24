import type { PerTireArmor, TireArmorLevel, VehicleWindowSlot, WindowArmorEntry, WindowArmorLevel } from "./editor-types";

/**
 * RageCore glass armor profile v8.27.5.
 *
 * Only the two in-game behaviors that were confirmed by testing are exposed:
 *   16T  = CAR_GLASS_STRONG (122)
 *   FULL = CAR_GLASS_BULLETPROOF / non-breakable (123)
 *
 * There is no synthetic 32T/64T layer runtime anymore. The YFT collision is
 * authoritative for glass, which avoids hidden FULL behavior and regeneration.
 */
export function fullTyreModelFlags(rawValue: string | number | null | undefined) {
  const raw = String(rawValue ?? "0").trim().replace(/^0x/i, "") || "0";
  const parsed = Number.parseInt(raw, 16);
  const current = Number.isFinite(parsed) ? (parsed >>> 0) : 0;
  // strModelFlags bit 25 = NO_WHEEL_BURST, bit 30 = NO_WHEEL_BREAK.
  return ((current | 0x02000000 | 0x40000000) >>> 0).toString(16).toUpperCase();
}

export function finiteTyreModelFlags(rawValue: string | number | null | undefined) {
  const raw = String(rawValue ?? "0").trim().replace(/^0x/i, "") || "0";
  const parsed = Number.parseInt(raw, 16);
  const current = Number.isFinite(parsed) ? (parsed >>> 0) : 0;
  // 16T must remain puncturable after its finite counter is exhausted. Remove
  // the two native FULL-only bits if they came from an earlier RageCore export.
  const fullOnlyMask = (0x02000000 | 0x40000000) >>> 0;
  return ((current & (~fullOnlyMask >>> 0)) >>> 0).toString(16).toUpperCase();
}

export type WindowArmorPhysicalProfile = {
  mode: "native_16" | "full";
  maxHits: 16 | null;
  collisionMaterial: 122 | 123;
  collisionLayers: 1 | null;
  hitsPerLayer: 16 | null;
  damageHealth: number;
  nativeGuard: "strong_122_native" | "non_breakable_123_full";
};

export function windowArmorPhysicalProfile(level: WindowArmorLevel): WindowArmorPhysicalProfile {
  if (level === 16) return { mode: "native_16", maxHits: 16, collisionMaterial: 122, collisionLayers: 1, hitsPerLayer: 16, damageHealth: 1_600_000, nativeGuard: "strong_122_native" };
  return { mode: "full", maxHits: null, collisionMaterial: 123, collisionLayers: null, hitsPerLayer: null, damageHealth: 1_000_000_000, nativeGuard: "non_breakable_123_full" };
}

export function collisionLayerCountForWindowArmor(level: WindowArmorLevel) {
  return windowArmorPhysicalProfile(level).collisionLayers;
}

export function hitsPerCollisionLayerForWindowArmor(level: WindowArmorLevel) {
  return windowArmorPhysicalProfile(level).hitsPerLayer;
}

export function collisionMaterialForWindowArmor(level: WindowArmorLevel) {
  return windowArmorPhysicalProfile(level).collisionMaterial;
}

export function nativeGlassGuardForWindowArmor(level: WindowArmorLevel) {
  return windowArmorPhysicalProfile(level).nativeGuard;
}

export function collisionDamageHealthForWindowArmor(level: WindowArmorLevel) {
  return windowArmorPhysicalProfile(level).damageHealth;
}

/**
 * Chooses the vehicles.meta glass flag without accidentally changing panes that
 * were not armored. GTA/FiveM uses FLAG_HAS_BULLET_RESISTANT_GLASS together
 * with collision material 122 for finite resistant glass. The global
 * FLAG_HAS_BULLETPROOF_GLASS is safe only when every physical pane detected by
 * the editor is explicitly FULL; otherwise collision material 123 remains the
 * per-pane source of truth for mixed setups.
 */
export function metaGlassLevelForWindowArmor(entries: WindowArmorEntry[], physicalWindowIds: string[]) {
  const byId = new Map(entries.map((entry) => [entry.meshId, entry] as const));
  const hasFinite122 = entries.some((entry) => entry.level === 16);
  const uniquePhysicalIds = [...new Set(physicalWindowIds.filter(Boolean))];
  const everyPhysicalPaneIsFull = uniquePhysicalIds.length > 0
    && uniquePhysicalIds.every((id) => byId.get(id)?.level === "full");

  if (everyPhysicalPaneIsFull) return "bulletproof" as const;
  if (hasFinite122) return "resistant" as const;
  return "none" as const;
}

/**
 * Same policy at the binary-collision level. Each item represents one physical
 * glass child expected in the primary YFT; undefined means the pane was not
 * assigned during export. This prevents a partial FULL selection from enabling
 * the global bulletproof flag while still allowing a true all-pane FULL preset.
 */
export function metaGlassLevelForPhysicalMaterials(materialIds: Array<number | undefined>) {
  if (materialIds.length > 0 && materialIds.every((id) => id === 123)) return "bulletproof" as const;
  if (materialIds.some((id) => id === 122)) return "resistant" as const;
  return "none" as const;
}

/**
 * Canonical RageCore window numbering follows the GTA/FiveM eWindowId directly.
 * Keeping one namespace prevents a visual pane from being paired with a different
 * runtime pane (the old source of Window 4 / Native 6 mismatches).
 *
 * Official Cfx eWindowId:
 * 0 LF, 1 RF, 2 LR, 3 RR, 4 LM, 5 RM, 6 windscreen, 7 rear windscreen.
 */
export function nativeWindowIndexForSlot(slot: VehicleWindowSlot) {
  if (slot === "front_left") return 0;
  if (slot === "front_right") return 1;
  if (slot === "rear_left") return 2;
  if (slot === "rear_right") return 3;
  if (slot === "middle_left") return 4;
  if (slot === "middle_right") return 5;
  if (slot === "windshield_front") return 6;
  return 7; // windshield_rear
}

/** Backward-compatible name used by existing editor code/projects. */
export function smashWindowIndexForSlot(slot: VehicleWindowSlot) {
  return nativeWindowIndexForSlot(slot);
}

function stableWindowId(entry: WindowArmorEntry) {
  return entry.meshId;
}

export function serializeWindowArmor(model: string, entries: WindowArmorEntry[], tireArmorLevel: TireArmorLevel = "none", perTireArmor?: PerTireArmor) {
  return JSON.stringify({
    version: 14,
    generatedBy: "RageCore Vehicle Editor",
    model,
    strategy: "proven_16t_122_or_full_123",
    tireArmor: tireArmorLevel,
    perTireArmor: perTireArmor ?? null,
    windows: entries
      .slice()
      .sort((a, b) => a.gtaWindowIndex - b.gtaWindowIndex)
      .map((entry) => ({
        id: stableWindowId(entry),
        meshId: entry.meshId,
        previewMeshId: entry.previewMeshId || null,
        slot: entry.slot,
        logicalWindowIndex: entry.gtaWindowIndex,
        nativeWindowIndex: entry.nativeWindowIndex ?? entry.smashWindowIndex ?? nativeWindowIndexForSlot(entry.slot),
        label: entry.label,
        sourceFile: entry.sourceFile || null,
        physicsLod: entry.physicsLod ?? null,
        childIndex: entry.childIndex ?? null,
        groupIndex: entry.groupIndex ?? null,
        glassWindowIndex: entry.glassWindowIndex ?? null,
        mode: entry.level === "full" ? "full" : "layers",
        selectedPreset: entry.level,
        hits: entry.level === "full" ? null : entry.level,
        maxHits: entry.level === "full" ? null : entry.level,
        collisionMaterial: collisionMaterialForWindowArmor(entry.level),
        logicalLayerMaterial: entry.level === "full" ? 123 : 122,
        collisionLayers: collisionLayerCountForWindowArmor(entry.level),
        hitsPerLayer: hitsPerCollisionLayerForWindowArmor(entry.level),
        stackMode: entry.level === "full" ? "full_123" : "single_122_native",
        nativeGlassGuard: nativeGlassGuardForWindowArmor(entry.level),
        damageHealth: collisionDamageHealthForWindowArmor(entry.level),
        visual: entry.visual,
      })),
  }, null, 2);
}

export function validateWindowArmor(entries: WindowArmorEntry[]) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const stableIds = new Set<string>();
  const logicalIndices = new Set<number>();
  const nativeIndices = new Set<number>();
  const physicalChildren = new Set<string>();
  const physicalGroups = new Map<string, string>();

  for (const entry of entries) {
    const id = stableWindowId(entry);
    if (!id) errors.push(`${entry.label}: ID estável ausente.`);
    else if (stableIds.has(id)) errors.push(`${entry.label}: ID estável duplicado (${id}).`);
    stableIds.add(id);

    if (!Number.isInteger(entry.gtaWindowIndex) || entry.gtaWindowIndex < 0 || entry.gtaWindowIndex > 7) errors.push(`${entry.label}: índice de janela inválido.`);
    const expectedIndex = nativeWindowIndexForSlot(entry.slot);
    if (entry.gtaWindowIndex !== expectedIndex) errors.push(`${entry.label}: índice ${entry.gtaWindowIndex} não corresponde ao slot ${entry.slot} (esperado ${expectedIndex}).`);
    if (logicalIndices.has(entry.gtaWindowIndex)) errors.push(`${entry.label}: índice de janela duplicado.`);
    logicalIndices.add(entry.gtaWindowIndex);

    const nativeIndex = entry.nativeWindowIndex ?? entry.smashWindowIndex ?? expectedIndex;
    if (!Number.isInteger(nativeIndex) || nativeIndex < 0 || nativeIndex > 7) errors.push(`${entry.label}: eWindowId nativo inválido (${String(nativeIndex)}).`);
    if (nativeIndex !== expectedIndex) errors.push(`${entry.label}: eWindowId ${nativeIndex} não corresponde ao slot ${entry.slot} (esperado ${expectedIndex}).`);
    if (nativeIndices.has(nativeIndex)) errors.push(`${entry.label}: eWindowId nativo duplicado (${nativeIndex}). Duas janelas não podem compartilhar o mesmo índice runtime.`);
    nativeIndices.add(nativeIndex);

    if (![16, "full"].includes(entry.level)) errors.push(`${entry.label}: preset removido/não suportado. Use 16T ou FULL.`);
    if (entry.sourceFile && entry.physicsLod !== undefined && entry.childIndex !== undefined) {
      const physicalKey = `${entry.sourceFile.toLowerCase()}:${entry.physicsLod}:${entry.childIndex}`;
      if (physicalChildren.has(physicalKey)) errors.push(`${entry.label}: PhysicsChild/collision duplicado com outro vidro (${physicalKey}).`);
      physicalChildren.add(physicalKey);

      if (entry.groupIndex !== undefined) {
        const groupKey = `${entry.sourceFile.toLowerCase()}:${entry.physicsLod}:group:${entry.groupIndex}`;
        const previous = physicalGroups.get(groupKey);
        if (previous && previous !== id) {
          errors.push(`${entry.label}: PhysicsGroup ${entry.groupIndex} também está ligado a ${previous}. O export foi bloqueado para impedir dano/quebra compartilhada entre vidros.`);
        } else {
          physicalGroups.set(groupKey, id);
        }
      }
    }
  }
  if (entries.some((entry) => entry.level === 16)) warnings.push("16T = CAR_GLASS_STRONG 122, preset finito comprovado.");
  if (entries.some((entry) => entry.level === "full")) warnings.push("FULL = collision 123 non-breakable.");
  return { valid: errors.length === 0, errors, warnings };
}

/** Pure reference model for unit tests. It intentionally allocates a new state per pane. */
export function simulateWindowArmorImpact(level: WindowArmorLevel, remaining?: number | null) {
  if (level === "full") return { absorbed: true, remaining: null, broken: false, fullArmor: true, protectionActive: true, depleted: false };
  const current = Math.max(0, typeof remaining === "number" && Number.isFinite(remaining) ? remaining : level);
  // Reference model for the single finite preset: 16T. FULL never decrements.
  if (current <= 0) return { absorbed: false, remaining: 0, broken: true, fullArmor: false, protectionActive: false, depleted: true };
  const next = current - 1;
  const broken = next === 0;
  return { absorbed: true, remaining: next, broken, fullArmor: false, protectionActive: next > 0, depleted: next === 0 };
}

function luaString(value: string) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

type TireSlotDef = { slot: keyof PerTireArmor; gtaIndex: number; bone: string; label: string };
const TIRE_DEFS: TireSlotDef[] = [
  { slot: "front_left", gtaIndex: 0, bone: "wheel_lf", label: "Pneu dianteiro esquerdo" },
  { slot: "front_right", gtaIndex: 1, bone: "wheel_rf", label: "Pneu dianteiro direito" },
  { slot: "rear_left", gtaIndex: 4, bone: "wheel_lr", label: "Pneu traseiro esquerdo" },
  { slot: "rear_right", gtaIndex: 5, bone: "wheel_rr", label: "Pneu traseiro direito" },
];

export function resolvePerTireArmor(tireArmorLevel: TireArmorLevel, perTireArmor?: PerTireArmor): PerTireArmor {
  // Public tyre presets are deliberately isolated from body/glass armor:
  // ORIGINAL, 16T and FULL. Legacy 32T/64T values are downgraded to the
  // supported finite 16T preset instead of silently becoming FULL.
  const normalize = (value: TireArmorLevel | undefined): TireArmorLevel => {
    if (value === "full") return "full";
    if (value === 16 || value === 32 || value === 64) return 16;
    return "none";
  };
  if (perTireArmor) {
    return {
      front_left: normalize(perTireArmor.front_left),
      front_right: normalize(perTireArmor.front_right),
      rear_left: normalize(perTireArmor.rear_left),
      rear_right: normalize(perTireArmor.rear_right),
    };
  }
  const fallback = normalize(tireArmorLevel);
  return { front_left: fallback, front_right: fallback, rear_left: fallback, rear_right: fallback };
}

/**
 * Reference semantics used by tests/UI diagnostics for tyre armor.
 *
 * A protected impact is absorbed BEFORE GTA/FiveM commits the puncture. The
 * final configured hit is still protected: 16 means hits 1..16 are blocked and
 * hit 17 is the first one allowed to reach native tyre damage. FULL is a real
 * state, not a large numeric counter.
 */
export function simulateTireArmorImpact(level: TireArmorLevel, remaining?: number | null) {
  if (level === "none") return { absorbed: false, remaining: 0, fullArmor: false, depleted: true };
  if (level === "full") return { absorbed: true, remaining: null, fullArmor: true, depleted: false };
  const current = Math.max(0, typeof remaining === "number" && Number.isFinite(remaining) ? remaining : level);
  if (current <= 0) return { absorbed: false, remaining: 0, fullArmor: false, depleted: true };
  const next = current - 1;
  return { absorbed: true, remaining: next, fullArmor: false, depleted: next === 0 };
}

function tireConfigRows(perTire: PerTireArmor) {
  return TIRE_DEFS.map((def) => {
    const level = perTire[def.slot];
    const mode = level === "none" ? "none" : level === "full" ? "full" : "finite";
    const hits = level === "none" || level === "full" ? "nil" : String(level);
    return `                [${def.gtaIndex}] = { mode = ${luaString(mode)}, hits = ${hits}, bone = ${luaString(def.bone)}, label = ${luaString(def.label)}, slot = ${luaString(String(def.slot))} },`;
  }).join("\n");
}

function effectiveTiresMode(perTire: PerTireArmor): "none" | "mixed" {
  const values = Object.values(perTire);
  if (values.every((v) => v === "none")) return "none";
  return "mixed";
}

export function buildWindowArmorConfigLua(modelName: string, entries: WindowArmorEntry[], tireArmorLevel: TireArmorLevel = "none", perTireArmor?: PerTireArmor) {
  const safeModel = modelName.replace(/[^a-zA-Z0-9_]/g, "");
  const perTire = resolvePerTireArmor(tireArmorLevel, perTireArmor);
  const rows = entries
    .slice()
    .sort((a, b) => a.gtaWindowIndex - b.gtaWindowIndex)
    .map((entry) => {
      const profile = windowArmorPhysicalProfile(entry.level);
      const mode = entry.level === "full" ? "full" : "layers";
      const hits = entry.level === "full" ? "nil" : String(entry.level);
      const layers = profile.collisionLayers == null ? "nil" : String(profile.collisionLayers);
      const hitsPerLayer = profile.hitsPerLayer == null ? "nil" : String(profile.hitsPerLayer);
      const nativeIndex = entry.nativeWindowIndex ?? entry.smashWindowIndex ?? nativeWindowIndexForSlot(entry.slot);
      const groupIndex = entry.groupIndex === undefined ? "nil" : String(entry.groupIndex);
      const glassWindowIndex = entry.glassWindowIndex === undefined ? "nil" : String(entry.glassWindowIndex);
      const physicsLod = entry.physicsLod === undefined ? "nil" : String(entry.physicsLod);
      const childIndex = entry.childIndex === undefined ? "nil" : String(entry.childIndex);
      return `            [${luaString(stableWindowId(entry))}] = { id = ${luaString(stableWindowId(entry))}, mode = ${luaString(mode)}, selectedPreset = ${luaString(String(entry.level))}, hits = ${hits}, maxHits = ${hits}, layers = ${layers}, hitsPerLayer = ${hitsPerLayer}, collision = ${collisionMaterialForWindowArmor(entry.level)}, logicalLayerMaterial = ${entry.level === "full" ? 123 : 122}, nativeGuard = ${luaString(nativeGlassGuardForWindowArmor(entry.level))}, logicalIndex = ${entry.gtaWindowIndex}, nativeIndex = ${nativeIndex}, slot = ${luaString(entry.slot)}, label = ${luaString(entry.label)}, sourceFile = ${luaString(entry.sourceFile || "")}, physicsLod = ${physicsLod}, childIndex = ${childIndex}, groupIndex = ${groupIndex}, glassWindowIndex = ${glassWindowIndex} },`;
    })
    .join("\n");
  const tiresMode = effectiveTiresMode(perTire);
  return `-- Generated by RageCore Vehicle Editor
-- v14: glass remains 16T (122)/FULL (123); tyre presets are ORIGINAL/16T/FULL.
-- Window state is keyed by a stable per-pane ID, never by a generic "front/rear" key.
AtlasVehicleArmor = {
    version = 14,
    -- Production default: no per-hit console spam. Set to true manually only
    -- when diagnosing a specific resource/window.
    debug = false,
    models = {
        [joaat(${luaString(safeModel)})] = {
            name = ${luaString(safeModel)},
            windows = {
${rows}
            },
            tires = {
                mode = ${luaString(tiresMode)},
                indices = {
${tireConfigRows(perTire)}
                }
            }
        }
    }
}
`;
}

export function buildWindowArmorServerLua() {
  return `-- Generated by RageCore Vehicle Editor v8.27.5
-- Glass is physical YFT-only: 16T=122, FULL=123.
-- Tyres are deliberately isolated from weaponDamageEvent.
--
-- IMPORTANT: older RageCore builds cancelled weaponDamageEvent to protect tyres.
-- tyreIndex is event metadata, not a safe proof that the projectile actually hit
-- a tyre on every game/build/resource combination. Cancelling that event can also
-- cancel glass/body damage and make 16T glass behave like FULL.
--
-- This file is intentionally passive. FULL tyres are enforced by native tyre
-- switches on the client. 16T tyres use a per-wheel burst counter on the client.
-- No server event ever cancels weapon damage for tyre protection.
`;
}

export function buildWindowArmorClientLua(modelName = "", fullTyresEnabled = true, finite16TyresEnabled = false) {
  const safeModel = modelName.replace(/[^a-zA-Z0-9_]/g, "");
  return `-- Generated by RageCore Vehicle Editor v8.27.5
-- Glass durability is YFT-only: 16T=122 / FULL=123.
-- Tyre protection is client-only and never cancels weaponDamageEvent, so a tyre
-- preset cannot make glass/body damage disappear.
-- FULL tyres use GTA/FiveM's native anti-burst switches.
-- 16T tyres count actual burst attempts independently per wheel and repair only
-- the first 16 attempts; the following burst is allowed to remain.

local MODEL_HASH = ${safeModel ? `joaat(${luaString(safeModel)})` : "nil"}
local FULL_TYRES_ENABLED = ${fullTyresEnabled ? "true" : "false"}
local FINITE_16_TYRES_ENABLED = ${finite16TyresEnabled ? "true" : "false"}
local STANDARD_TYRES = { 0, 1, 4, 5 }
local ALL_TYRE_INDICES = { 0, 1, 2, 3, 4, 5, 45, 47 }
local FINITE_HITS = 16

local protected = {}
local finiteState = {}

local function isProtectedVehicle(vehicle)
    if not FULL_TYRES_ENABLED and not FINITE_16_TYRES_ENABLED then return false end
    if vehicle == 0 or not DoesEntityExist(vehicle) then return false end
    if MODEL_HASH and MODEL_HASH ~= 0 and GetEntityModel(vehicle) ~= MODEL_HASH then return false end
    return true
end

local function tyreModeForIndex(tyreIndex)
    local config = AtlasVehicleArmor and AtlasVehicleArmor.models and MODEL_HASH and AtlasVehicleArmor.models[MODEL_HASH]
    local tires = config and config.tires
    local def = tires and tires.indices and (tires.indices[tyreIndex] or tires.indices[tostring(tyreIndex)])
    if def and def.mode then return def.mode, math.max(1, math.floor(tonumber(def.hits) or FINITE_HITS)) end
    if FULL_TYRES_ENABLED then return 'full', nil end
    if FINITE_16_TYRES_ENABLED then return 'finite', FINITE_HITS end
    return 'none', nil
end

local function vehicleFiniteState(vehicle)
    local state = finiteState[vehicle]
    if not state then
        state = {}
        finiteState[vehicle] = state
    end
    return state
end

local function isBurst(vehicle, tyreIndex)
    return IsVehicleTyreBurst(vehicle, tyreIndex, false) or IsVehicleTyreBurst(vehicle, tyreIndex, true)
end

local function protectFiniteTyre(vehicle, tyreIndex, maxHits)
    -- Keep finite tyres natively puncturable. We do not set any global bulletproof
    -- state and we do not cancel a damage event. Only a real burst on this exact
    -- wheel consumes one charge.
    SetVehicleTyresCanBurst(vehicle, true)
    SetVehicleWheelsCanBreak(vehicle, true)
    if not isBurst(vehicle, tyreIndex) then return end

    local state = vehicleFiniteState(vehicle)
    if state[tyreIndex] == nil then state[tyreIndex] = maxHits end
    local remaining = tonumber(state[tyreIndex]) or maxHits
    if remaining <= 0 then return end

    state[tyreIndex] = remaining - 1
    SetVehicleTyreFixed(vehicle, tyreIndex)
    if SetTyreHealth then SetTyreHealth(vehicle, tyreIndex, 1000.0) end
end

local function protectFullTyres(vehicle)
    -- FULL applies only to tyres. These natives do not edit vehicles.meta glass
    -- flags, YFT collision IDs, window health or body damage.
    SetVehicleTyresCanBurst(vehicle, false)
    SetVehicleWheelsCanBreak(vehicle, false)
    if SetVehicleWheelsCanBreakOffWhenBlowUp then
        SetVehicleWheelsCanBreakOffWhenBlowUp(vehicle, false)
    end
    if GetVehicleTyresCanBurst and GetVehicleTyresCanBurst(vehicle) then
        SetVehicleTyresCanBurst(vehicle, false)
    end

    for i = 1, #ALL_TYRE_INDICES do
        local tyreIndex = ALL_TYRE_INDICES[i]
        local mode = tyreModeForIndex(tyreIndex)
        if mode == 'full' and isBurst(vehicle, tyreIndex) then
            SetVehicleTyreFixed(vehicle, tyreIndex)
            if SetTyreHealth then SetTyreHealth(vehicle, tyreIndex, 1000.0) end
        end
    end
end

local function enforceTyres(vehicle)
    if not isProtectedVehicle(vehicle) then return false end

    if FULL_TYRES_ENABLED and not FINITE_16_TYRES_ENABLED then
        protectFullTyres(vehicle)
        return true
    end

    -- 16T path: never call SetVehicleTyresCanBurst(false), never touch windows,
    -- never cancel network weapon damage. Each standard tyre has its own counter.
    SetVehicleTyresCanBurst(vehicle, true)
    SetVehicleWheelsCanBreak(vehicle, true)
    for i = 1, #STANDARD_TYRES do
        local tyreIndex = STANDARD_TYRES[i]
        local mode, hits = tyreModeForIndex(tyreIndex)
        if mode == 'finite' then
            protectFiniteTyre(vehicle, tyreIndex, hits or FINITE_HITS)
        end
    end
    return true
end

CreateThread(function()
    while true do
        local vehicles = GetGamePool('CVehicle')
        local seen = {}
        for i = 1, #vehicles do
            local vehicle = vehicles[i]
            if isProtectedVehicle(vehicle) then
                protected[vehicle] = true
                seen[vehicle] = true
                enforceTyres(vehicle)
            end
        end
        for vehicle in pairs(protected) do
            if not seen[vehicle] or not DoesEntityExist(vehicle) or not isProtectedVehicle(vehicle) then
                protected[vehicle] = nil
                finiteState[vehicle] = nil
            end
        end
        Wait(next(protected) and 100 or 500)
    end
end)

-- Fast loop is required for FULL anti-burst and for detecting a finite tyre burst
-- before unrelated repair/damage scripts change its state. It still operates only
-- on tyre natives; glass and body damage are untouched.
CreateThread(function()
    while true do
        local active = false
        for vehicle in pairs(protected) do
            if DoesEntityExist(vehicle) and enforceTyres(vehicle) then
                active = true
            else
                protected[vehicle] = nil
                finiteState[vehicle] = nil
            end
        end

        local ped = PlayerPedId()
        local current = GetVehiclePedIsIn(ped, false)
        if current ~= 0 and isProtectedVehicle(current) then
            protected[current] = true
            enforceTyres(current)
            active = true
        end

        Wait(active and 0 or 100)
    end
end)
`;
}
