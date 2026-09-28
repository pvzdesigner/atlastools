"use client";

const DB_NAME = "atlas-workspace-recovery-v1";
const STORE = "files";
const MAX_AGE = 12 * 60 * 60 * 1000;

type StoredFile = { name: string; type: string; lastModified: number; blob: Blob };
type StoredBundle = { key: string; savedAt: number; files: StoredFile[] };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB indisponível."));
  });
}

export async function saveWorkspaceFiles(key: string, files: File[]) {
  if (typeof indexedDB === "undefined" || !files.length) return;
  // Browser recovery is intentionally capped so a huge addon does not silently
  // fill the user's storage quota. The editor itself still accepts larger packs.
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > 180 * 1024 * 1024) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const bundle: StoredBundle = {
      key,
      savedAt: Date.now(),
      files: files.map((file) => ({ name: file.name, type: file.type, lastModified: file.lastModified, blob: file.slice(0, file.size, file.type) })),
    };
    tx.objectStore(STORE).put(bundle);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Falha ao salvar sessão."));
  });
  db.close();
}

export async function loadWorkspaceFiles(key: string): Promise<File[]> {
  if (typeof indexedDB === "undefined") return [];
  const db = await openDb();
  const bundle = await new Promise<StoredBundle | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as StoredBundle | undefined);
    req.onerror = () => reject(req.error || new Error("Falha ao restaurar sessão."));
  });
  db.close();
  if (!bundle || Date.now() - bundle.savedAt > MAX_AGE) {
    if (bundle) void clearWorkspaceFiles(key);
    return [];
  }
  return bundle.files.map((item) => new File([item.blob], item.name, { type: item.type, lastModified: item.lastModified }));
}

export async function clearWorkspaceFiles(key: string) {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Falha ao limpar sessão."));
  });
  db.close();
}
