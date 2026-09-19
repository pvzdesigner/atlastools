export type NativeWeaponCategory = "Heavy" | "Shotgun" | "Sniper" | "Fire Extinguisher" | "Thrown" | "Pistol" | "SMG" | "Petrol Can" | "Melee" | "Hacking Device" | "Stun Gun" | "Rifle" | "Machine Gun" | "Unarmed" | "Metal Detector";

export type NativeWeaponRecord = {
  id: string;
  label: string;
  category: NativeWeaponCategory;
  modelHint: string;
  textureHint: string;
  components: string[];
  assetTokens?: string[];
};


const WEAPON_GROUP_OVERRIDES: Record<string, NativeWeaponCategory> = {
  WEAPON_FIREEXTINGUISHER: "Fire Extinguisher",
  WEAPON_HACKINGDEVICE: "Hacking Device",
  WEAPON_STUNGUN: "Stun Gun",
  WEAPON_STUNGUN_MP: "Stun Gun",
  WEAPON_PETROLCAN: "Petrol Can",
  WEAPON_HAZARDCAN: "Petrol Can",
  WEAPON_FERTILIZERCAN: "Petrol Can",
  WEAPON_UNARMED: "Unarmed",
  WEAPON_KNUCKLE: "Unarmed",
  WEAPON_METALDETECTOR: "Metal Detector",
  WEAPON_MUSKET: "Sniper",
  WEAPON_RAYCARBINE: "Machine Gun",
  WEAPON_GUSENBERG: "Machine Gun",
  WEAPON_COMBATMG: "Machine Gun",
  WEAPON_MG: "Machine Gun",
  WEAPON_COMBATMG_MK2: "Machine Gun",
};

function weaponGroupFromLegacy(id: string, legacy: string): NativeWeaponCategory {
  const override = WEAPON_GROUP_OVERRIDES[id];
  if (override) return override;
  if (legacy === "Pistolas") return "Pistol";
  if (legacy === "SMGs") return "SMG";
  if (legacy === "Rifles") return "Rifle";
  if (legacy === "Shotguns") return "Shotgun";
  if (legacy === "Snipers") return "Sniper";
  if (legacy === "Melee") return "Melee";
  if (legacy === "Arremessáveis") return "Thrown";
  return "Heavy";
}

function modelTokens(id: string, group: NativeWeaponCategory) {
  const stem = id.replace(/^WEAPON_/, "").toLowerCase();
  const noMk = stem.replace(/_mk2$/, "");
  const prefix = group === "Pistol" ? "w_pi_" : group === "SMG" ? "w_sb_" : group === "Rifle" ? "w_ar_" : group === "Shotgun" ? "w_sg_" : group === "Sniper" ? "w_sr_" : group === "Machine Gun" ? "w_mg_" : group === "Melee" ? "w_me_" : "w_";
  return Array.from(new Set([stem, noMk, `w_${stem}`, `${prefix}${stem}`, `${prefix}${noMk}`]));
}
export const NATIVE_WEAPONS: NativeWeaponRecord[] = [
  ["WEAPON_PISTOL","Pistol","Pistolas"], ["WEAPON_PISTOL_MK2","Pistol Mk II","Pistolas"], ["WEAPON_COMBATPISTOL","Combat Pistol","Pistolas"],
  ["WEAPON_APPISTOL","AP Pistol","Pistolas"], ["WEAPON_PISTOL50","Pistol .50","Pistolas"], ["WEAPON_SNSPISTOL","SNS Pistol","Pistolas"],
  ["WEAPON_SNSPISTOL_MK2","SNS Pistol Mk II","Pistolas"], ["WEAPON_HEAVYPISTOL","Heavy Pistol","Pistolas"], ["WEAPON_VINTAGEPISTOL","Vintage Pistol","Pistolas"],
  ["WEAPON_MARKSMANPISTOL","Marksman Pistol","Pistolas"], ["WEAPON_REVOLVER","Heavy Revolver","Pistolas"], ["WEAPON_REVOLVER_MK2","Heavy Revolver Mk II","Pistolas"],
  ["WEAPON_DOUBLEACTION","Double Action Revolver","Pistolas"], ["WEAPON_CERAMICPISTOL","Ceramic Pistol","Pistolas"], ["WEAPON_NAVYREVOLVER","Navy Revolver","Pistolas"],
  ["WEAPON_GADGETPISTOL","Perico Pistol","Pistolas"], ["WEAPON_PISTOLXM3","WM 29 Pistol","Pistolas"], ["WEAPON_STUNGUN","Stun Gun","Pistolas"], ["WEAPON_STUNGUN_MP","Stun Gun MP","Pistolas"], ["WEAPON_FLAREGUN","Flare Gun","Pistolas"], ["WEAPON_RAYPISTOL","Up-n-Atomizer","Pistolas"],
  ["WEAPON_MICROSMG","Micro SMG","SMGs"], ["WEAPON_SMG","SMG","SMGs"], ["WEAPON_SMG_MK2","SMG Mk II","SMGs"],
  ["WEAPON_ASSAULTSMG","Assault SMG","SMGs"], ["WEAPON_COMBATPDW","Combat PDW","SMGs"], ["WEAPON_MACHINEPISTOL","Machine Pistol","SMGs"],
  ["WEAPON_MINISMG","Mini SMG","SMGs"], ["WEAPON_TECPISTOL","Tactical SMG","SMGs"],
  ["WEAPON_ASSAULTRIFLE","Assault Rifle","Rifles"], ["WEAPON_ASSAULTRIFLE_MK2","Assault Rifle Mk II","Rifles"], ["WEAPON_CARBINERIFLE","Carbine Rifle","Rifles"],
  ["WEAPON_CARBINERIFLE_MK2","Carbine Rifle Mk II","Rifles"], ["WEAPON_ADVANCEDRIFLE","Advanced Rifle","Rifles"], ["WEAPON_SPECIALCARBINE","Special Carbine","Rifles"],
  ["WEAPON_SPECIALCARBINE_MK2","Special Carbine Mk II","Rifles"], ["WEAPON_BULLPUPRIFLE","Bullpup Rifle","Rifles"], ["WEAPON_BULLPUPRIFLE_MK2","Bullpup Rifle Mk II","Rifles"],
  ["WEAPON_COMPACTRIFLE","Compact Rifle","Rifles"], ["WEAPON_MILITARYRIFLE","Military Rifle","Rifles"], ["WEAPON_HEAVYRIFLE","Heavy Rifle","Rifles"],
  ["WEAPON_TACTICALRIFLE","Service Carbine","Rifles"], ["WEAPON_BATTLERIFLE","Battle Rifle","Rifles"],
  ["WEAPON_PUMPSHOTGUN","Pump Shotgun","Shotguns"], ["WEAPON_PUMPSHOTGUN_MK2","Pump Shotgun Mk II","Shotguns"], ["WEAPON_SAWNOFFSHOTGUN","Sawed-Off Shotgun","Shotguns"],
  ["WEAPON_ASSAULTSHOTGUN","Assault Shotgun","Shotguns"], ["WEAPON_BULLPUPSHOTGUN","Bullpup Shotgun","Shotguns"], ["WEAPON_MUSKET","Musket","Shotguns"],
  ["WEAPON_HEAVYSHOTGUN","Heavy Shotgun","Shotguns"], ["WEAPON_DBSHOTGUN","Double Barrel Shotgun","Shotguns"], ["WEAPON_AUTOSHOTGUN","Sweeper Shotgun","Shotguns"],
  ["WEAPON_COMBATSHOTGUN","Combat Shotgun","Shotguns"],
  ["WEAPON_SNIPERRIFLE","Sniper Rifle","Snipers"], ["WEAPON_HEAVYSNIPER","Heavy Sniper","Snipers"], ["WEAPON_HEAVYSNIPER_MK2","Heavy Sniper Mk II","Snipers"],
  ["WEAPON_MARKSMANRIFLE","Marksman Rifle","Snipers"], ["WEAPON_MARKSMANRIFLE_MK2","Marksman Rifle Mk II","Snipers"], ["WEAPON_PRECISIONRIFLE","Precision Rifle","Snipers"],
  ["WEAPON_MG","MG","Pesadas"], ["WEAPON_COMBATMG","Combat MG","Pesadas"], ["WEAPON_COMBATMG_MK2","Combat MG Mk II","Pesadas"], ["WEAPON_GUSENBERG","Gusenberg Sweeper","Pesadas"],
  ["WEAPON_RPG","RPG","Pesadas"], ["WEAPON_GRENADELAUNCHER","Grenade Launcher","Pesadas"], ["WEAPON_GRENADELAUNCHER_SMOKE","Tear Gas Launcher","Pesadas"], ["WEAPON_SNOWLAUNCHER","Snowball Launcher","Pesadas"], ["WEAPON_EMPLAUNCHER","Compact EMP Launcher","Pesadas"], ["WEAPON_MINIGUN","Minigun","Pesadas"], ["WEAPON_FIREWORK","Firework Launcher","Pesadas"],
  ["WEAPON_RAILGUN","Railgun","Pesadas"], ["WEAPON_HOMINGLAUNCHER","Homing Launcher","Pesadas"], ["WEAPON_COMPACTLAUNCHER","Compact Grenade Launcher","Pesadas"], ["WEAPON_RAILGUNXM3","Railgun XM3","Pesadas"], ["WEAPON_FIREEXTINGUISHER","Fire Extinguisher","Pesadas"], ["WEAPON_HACKINGDEVICE","Hacking Device","Pesadas"], ["WEAPON_RAYCARBINE","Unholy Hellbringer","Pesadas"], ["WEAPON_RAYMINIGUN","Widowmaker","Pesadas"],
  ["WEAPON_KNIFE","Knife","Melee"], ["WEAPON_NIGHTSTICK","Nightstick","Melee"], ["WEAPON_HAMMER","Hammer","Melee"], ["WEAPON_BAT","Baseball Bat","Melee"],
  ["WEAPON_GOLFCLUB","Golf Club","Melee"], ["WEAPON_CROWBAR","Crowbar","Melee"], ["WEAPON_BOTTLE","Bottle","Melee"], ["WEAPON_DAGGER","Antique Cavalry Dagger","Melee"],
  ["WEAPON_HATCHET","Hatchet","Melee"], ["WEAPON_KNUCKLE","Knuckle Duster","Melee"], ["WEAPON_MACHETE","Machete","Melee"], ["WEAPON_FLASHLIGHT","Flashlight","Melee"],
  ["WEAPON_SWITCHBLADE","Switchblade","Melee"], ["WEAPON_POOLCUE","Pool Cue","Melee"], ["WEAPON_WRENCH","Pipe Wrench","Melee"], ["WEAPON_BATTLEAXE","Battle Axe","Melee"],
  ["WEAPON_STONE_HATCHET","Stone Hatchet","Melee"], ["WEAPON_CANDYCANE","Candy Cane","Melee"], ["WEAPON_STUNROD","Stun Rod","Melee"], ["WEAPON_UNARMED","Unarmed","Melee"], ["WEAPON_METALDETECTOR","Metal Detector","Melee"],
  ["WEAPON_GRENADE","Grenade","Arremessáveis"], ["WEAPON_BZGAS","BZ Gas","Arremessáveis"], ["WEAPON_MOLOTOV","Molotov","Arremessáveis"], ["WEAPON_STICKYBOMB","Sticky Bomb","Arremessáveis"],
  ["WEAPON_PROXMINE","Proximity Mine","Arremessáveis"], ["WEAPON_SNOWBALL","Snowball","Arremessáveis"], ["WEAPON_PIPEBOMB","Pipe Bomb","Arremessáveis"], ["WEAPON_BALL","Ball","Arremessáveis"],
  ["WEAPON_SMOKEGRENADE","Tear Gas","Arremessáveis"], ["WEAPON_ACIDPACKAGE","Acid Package","Arremessáveis"], ["WEAPON_FLARE","Flare","Arremessáveis"], ["WEAPON_PETROLCAN","Jerry Can","Arremessáveis"], ["WEAPON_HAZARDCAN","Hazardous Jerry Can","Arremessáveis"], ["WEAPON_FERTILIZERCAN","Fertilizer Can","Arremessáveis"],
].map(([id,label,legacyCategory]) => {
  const category = weaponGroupFromLegacy(id as string, legacyCategory as string);
  const tokens = modelTokens(id as string, category);
  const preferredAsset = tokens.find((token) => /^w_(pi|sb|ar|sg|sr|mg|me)_/.test(token)) || tokens.find((token) => token.startsWith("w_")) || tokens[0];
  return {
    id: id as string,
    label: label as string,
    category,
    modelHint: preferredAsset,
    textureHint: preferredAsset,
    components: ["Mira", "Cano", "Carregador", "Lanterna/Laser", "Coronha"],
    assetTokens: tokens,
  } as NativeWeaponRecord & { assetTokens: string[] };
});

export type ClothingGender = "male" | "female";
export type ClothingCategory = "Tops" | "Legs" | "Shoes" | "Chains" | "Masks" | "Bags" | "Undershirts" | "Body Armor" | "Decals";

export const CLOTHING_CATEGORIES: ClothingCategory[] = ["Tops", "Legs", "Shoes", "Chains", "Masks", "Bags", "Undershirts", "Body Armor", "Decals"];

export function classifyClothingFile(name: string): ClothingCategory {
  const lower = name.toLowerCase();
  if (/jbib|torso|top/.test(lower)) return "Tops";
  if (/lowr|leg|pants|trouser/.test(lower)) return "Legs";
  if (/feet|shoe|boot/.test(lower)) return "Shoes";
  if (/accs|chain|neck/.test(lower)) return "Chains";
  if (/berd|mask/.test(lower)) return "Masks";
  if (/hand|bag|parachute/.test(lower)) return "Bags";
  if (/uppr|undershirt|shirt/.test(lower)) return "Undershirts";
  if (/task|armor|armour/.test(lower)) return "Body Armor";
  return "Decals";
}

export function detectClothingGender(name: string): ClothingGender | null {
  const lower = name.toLowerCase();
  if (/mp_m_freemode_01|male|_m_/.test(lower)) return "male";
  if (/mp_f_freemode_01|female|_f_/.test(lower)) return "female";
  return null;
}
