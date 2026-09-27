import { baseName, extOf, type ResourceEntry } from "@/lib/resource/files";
import { classifyClothingFile, detectClothingGender, NATIVE_WEAPONS, type ClothingCategory, type ClothingGender } from "@/lib/native-catalog";

export type LocalAssetKind = "clothing" | "weapon";

export type LocalAssetRecord = {
  id: string;
  kind: LocalAssetKind;
  path: string;
  name: string;
  stem: string;
  ext: string;
  size: number;
  bytes: ArrayBuffer;
  gender?: ClothingGender | null;
  category?: ClothingCategory | null;
  weaponId?: string | null;
  updatedAt: number;
};

const DB_NAME = "atlas-native-library";
const DB_VERSION = 1;
const STORE = "assets";

function normalizeStem(name: string) {
  return baseName(name).replace(/\.(ydd|ytd|ydr|yft|ybn|meta)$/i, "").toLowerCase();
}

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("kind", "kind", { unique: false });
        store.createIndex("stem", "stem", { unique: false });
        store.createIndex("weaponId", "weaponId", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Não foi possível abrir a biblioteca local."));
  });
}

function txDone(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("Operação cancelada."));
    tx.onerror = () => reject(tx.error || new Error("Falha na biblioteca local."));
  });
}

function cloneArrayBuffer(bytes: Uint8Array) {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function weaponTokens(id: string) {
  const weapon = NATIVE_WEAPONS.find((item) => item.id === id);
  const raw = id.replace(/^WEAPON_/i, "").toLowerCase();
  const fullCompact = raw.replace(/[^a-z0-9]+/g, "");
  const base = raw.replace(/_mk2$/i, "");
  const baseCompact = base.replace(/[^a-z0-9]+/g, "");
  const words = base.split(/[_-]+/g).filter(Boolean);
  return Array.from(new Set([...(weapon?.assetTokens || []), raw, fullCompact, baseCompact, ...words.filter((word) => word.length >= 4)]));
}

export function matchWeaponId(path: string) {
  const fileBase = baseName(path).toLowerCase().replace(/\.[^.]+$/, "");
  const lower = fileBase.replace(/[^a-z0-9]+/g, "");
  const fileMk2 = /mk2/.test(lower);
  let best: { id: string; score: number } | null = null;
  for (const weapon of NATIVE_WEAPONS) {
    let score = 0;
    const weaponMk2 = /_MK2$/i.test(weapon.id);
    if (fileMk2 !== weaponMk2) score -= 40;
    for (const token of weaponTokens(weapon.id)) {
      const clean = token.replace(/[^a-z0-9]+/g, "");
      if (clean.length >= 4 && lower.includes(clean)) score += clean.length;
    }
    const canonical = weapon.id.replace(/^WEAPON_/i, "").replace(/[^a-z0-9]+/gi, "").toLowerCase();
    if (canonical && lower.includes(canonical)) score += canonical.length * 2;
    if (!best || score > best.score) best = { id: weapon.id, score };
  }
  return best && best.score >= 5 ? best.id : null;
}

export function classifyLocalEntry(entry: ResourceEntry): LocalAssetRecord | null {
  const ext = extOf(entry.path);
  const name = baseName(entry.path);
  const stem = normalizeStem(name);
  const lower = entry.path.toLowerCase();
  const bytes = cloneArrayBuffer(entry.bytes);
  const updatedAt = Date.now();

  if (ext === "ydd" || (ext === "ytd" && /(freemode|jbib|lowr|feet|accs|berd|task|uppr|decl|hand|hair)/i.test(lower))) {
    const gender = detectClothingGender(entry.path);
    const category = classifyClothingFile(entry.path);
    return {
      id: `clothing:${entry.path.toLowerCase()}`,
      kind: "clothing",
      path: entry.path,
      name,
      stem,
      ext,
      size: entry.bytes.byteLength,
      bytes,
      gender,
      category,
      updatedAt,
    };
  }

  if (ext === "ydr" || ext === "yft" || ext === "ytd") {
    const weaponId = matchWeaponId(entry.path);
    if (weaponId) {
      return {
        id: `weapon:${entry.path.toLowerCase()}`,
        kind: "weapon",
        path: entry.path,
        name,
        stem,
        ext,
        size: entry.bytes.byteLength,
        bytes,
        weaponId,
        updatedAt,
      };
    }
  }

  return null;
}

export async function saveLocalAssetRecords(records: LocalAssetRecord[]) {
  if (!records.length) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  for (const record of records) store.put(record);
  await txDone(tx);
  db.close();
}

export async function indexResourceEntries(entries: ResourceEntry[]) {
  const records = entries.map(classifyLocalEntry).filter((record): record is LocalAssetRecord => Boolean(record));
  await saveLocalAssetRecords(records);
  return records;
}

export async function listLocalAssets(kind?: LocalAssetKind) {
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  const source: IDBObjectStore | IDBIndex = kind ? tx.objectStore(STORE).index("kind") : tx.objectStore(STORE);
  const request = kind ? (source as IDBIndex).getAll(kind) : (source as IDBObjectStore).getAll();
  const records = await new Promise<LocalAssetRecord[]>((resolve, reject) => {
    request.onsuccess = () => resolve((request.result || []) as LocalAssetRecord[]);
    request.onerror = () => reject(request.error || new Error("Falha ao listar a biblioteca local."));
  });
  await txDone(tx);
  db.close();
  return records.sort((a, b) => a.name.localeCompare(b.name));
}

export async function deleteLocalAssets(kind?: LocalAssetKind) {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  if (!kind) store.clear();
  else {
    const index = store.index("kind");
    const keysRequest = index.getAllKeys(kind);
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      keysRequest.onsuccess = () => resolve(keysRequest.result || []);
      keysRequest.onerror = () => reject(keysRequest.error || new Error("Falha ao limpar biblioteca."));
    });
    keys.forEach((key) => store.delete(key));
  }
  await txDone(tx);
  db.close();
}

export function recordsToFiles(records: LocalAssetRecord[]) {
  return records.map((record) => new File([record.bytes.slice(0)], record.name, { type: "application/octet-stream" }));
}

function clothingSlotKey(record: LocalAssetRecord) {
  const lower = record.name.toLowerCase();
  const slot = lower.match(/(jbib|lowr|feet|accs|berd|task|uppr|decl|hand|hair|teef|head)[^0-9]{0,12}(?:diff[^0-9]*)?(\d{3})/i);
  if (slot) return `${slot[1].toLowerCase()}:${slot[2]}`;
  const digits = lower.match(/(\d{3})(?!.*\d)/)?.[1] || "000";
  return `${record.category || "Decals"}:${digits}:${record.stem.replace(/_diff.*$/i, "").replace(/_[a-z]$/i, "")}`;
}

export function groupClothingPairs(records: LocalAssetRecord[]) {
  const map = new Map<string, LocalAssetRecord[]>();
  for (const record of records.filter((record) => record.kind === "clothing")) {
    const slot = clothingSlotKey(record);
    const key = `${record.gender || "unknown"}:${record.category || "Decals"}:${slot}`;
    const list = map.get(key) || [];
    list.push(record);
    map.set(key, list);
  }
  return [...map.entries()].map(([key, files]) => ({
    key,
    files: files.sort((a, b) => (a.ext === "ydd" ? -1 : b.ext === "ydd" ? 1 : a.name.localeCompare(b.name))),
    label: clothingSlotKey(files[0]),
    gender: files[0]?.gender || null,
    category: files[0]?.category || "Decals",
  }));
}

export function weaponFilesFor(records: LocalAssetRecord[], weaponId: string) {
  return records.filter((record) => record.kind === "weapon" && record.weaponId === weaponId);
}
