import { baseName, extOf, type ResourceEntry } from "@/lib/resource/files";

function stemOf(path: string) {
  return baseName(path).replace(/_hi\.yft$/i, "").replace(/\.yft$/i, "").toLowerCase();
}

function decodeXml(entry?: ResourceEntry) {
  if (!entry) return "";
  return new TextDecoder("utf-8", { fatal: false }).decode(entry.bytes);
}

/**
 * Reads modelName values without relying on DOMParser so the selector can also
 * be exercised by Node regression tests. FiveM vehicle META files are XML and
 * modelName is plain text in normal addon resources.
 */
export function vehicleModelNamesFromEntries(entries: ResourceEntry[]) {
  const values: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (baseName(entry.path).toLowerCase() !== "vehicles.meta") continue;
    const xml = decodeXml(entry);
    for (const match of xml.matchAll(/<modelName>\s*([^<]+?)\s*<\/modelName>/gi)) {
      const name = match[1]?.trim().toLowerCase();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      values.push(name);
    }
  }
  return values;
}

function tuningPenalty(stem: string) {
  // Common addon/tuning part names. This is deliberately only a fallback;
  // vehicles.meta and the base/_hi pair are much stronger signals.
  const tokens = [
    "hood", "bonnet", "wing", "spoiler", "skirt", "bumper", "bumr", "bumf",
    "splitter", "spliter", "grill", "grille", "exh", "exhaust", "armor", "warmor",
    "mirror", "mirr", "roof", "fender", "arch", "diffuser", "diff", "canard",
    "rollcage", "cage", "seat", "steering", "wheel", "interior", "livery",
  ];
  return tokens.some((token) => stem.includes(token)) ? 2_500 : 0;
}

/**
 * Selects the base vehicle YFT instead of trusting archive order. Tuning packs
 * often store hood/spoiler YFTs before the actual car, which used to make the
 * armor editor inspect a tuning part as if it were the vehicle.
 */
export function choosePrimaryVehicleYft(entries: ResourceEntry[]): ResourceEntry | undefined {
  const yfts = entries.filter((entry) => extOf(entry.path) === "yft");
  if (!yfts.length) return undefined;
  // One candidate per model stem. Prefer the normal YFT, but retain an _hi-only
  // model when that is all the resource contains instead of falling onto a
  // random tuning part.
  const byStem = new Map<string, ResourceEntry>();
  for (const entry of yfts) {
    const stem = stemOf(entry.path);
    const current = byStem.get(stem);
    if (!current || (/_hi\.yft$/i.test(current.path) && !/_hi\.yft$/i.test(entry.path))) byStem.set(stem, entry);
  }
  const candidates = [...byStem.values()];
  const modelNames = new Set(vehicleModelNamesFromEntries(entries));
  const yftNames = new Set(yfts.map((entry) => baseName(entry.path).toLowerCase()));
  const otherNames = new Set(entries.map((entry) => baseName(entry.path).toLowerCase()));

  return [...candidates].sort((a, b) => {
    const score = (entry: ResourceEntry) => {
      const stem = stemOf(entry.path);
      let value = 0;
      if (modelNames.has(stem)) value += 1_000_000;
      if (yftNames.has(`${stem}_hi.yft`)) value += 25_000;
      if (otherNames.has(`${stem}.ytd`) || otherNames.has(`${stem}+hi.ytd`) || otherNames.has(`${stem}_hi.ytd`)) value += 4_000;
      value -= tuningPenalty(stem);
      // Main vehicle YFTs are usually larger than individual mods, but size is
      // intentionally a weak tie-breaker so unusual resources still work.
      value += Math.min(2_000, Math.log2(Math.max(2, entry.bytes.byteLength)) * 60);
      return value;
    };
    const delta = score(b) - score(a);
    if (delta) return delta;
    return a.path.localeCompare(b.path);
  })[0];
}

export function primaryVehicleModelName(entries: ResourceEntry[], fallback = "atlas_vehicle") {
  const primary = choosePrimaryVehicleYft(entries);
  if (primary) return stemOf(primary.path);
  return vehicleModelNamesFromEntries(entries)[0] || fallback;
}
