"use client";

export type UploadedLibraryRecord = {
  id: string;
  name: string;
  ext: string;
  type: string;
  size: number;
  blob: Blob;
  source: string;
  createdAt: number;
  updatedAt: number;
  lastModified?: number;
};

const DB_NAME = "atlas-upload-library-v1";
const DB_VERSION = 1;
const STORE = "files";
const MAX_LIBRARY_FILE = 220 * 1024 * 1024;

function extension(name: string) {
  return name.toLowerCase().split(".").pop() || "file";
}

function fileId(file: File) {
  return `${file.name.toLowerCase()}::${file.size}::${file.lastModified}`;
}

function openDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
        store.createIndex("ext", "ext", { unique: false });
        store.createIndex("source", "source", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Não foi possível abrir a biblioteca local."));
  });
}

function txDone(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Falha na biblioteca local."));
    tx.onabort = () => reject(tx.error || new Error("Operação cancelada."));
  });
}

export async function saveUploadedFiles(files: File[], source = "workspace") {
  if (typeof indexedDB === "undefined" || !files.length) return [] as UploadedLibraryRecord[];
  const accepted = files.filter((file) => file.size > 0 && file.size <= MAX_LIBRARY_FILE);
  if (!accepted.length) return [] as UploadedLibraryRecord[];
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const now = Date.now();
  const records: UploadedLibraryRecord[] = accepted.map((file) => ({
    id: fileId(file),
    name: file.name,
    ext: extension(file.name),
    type: file.type || "application/octet-stream",
    size: file.size,
    blob: file.slice(0, file.size, file.type),
    source,
    createdAt: now,
    updatedAt: now,
    lastModified: file.lastModified,
  }));
  for (const record of records) store.put(record);
  await txDone(tx);
  db.close();
  window.dispatchEvent(new CustomEvent("atlas:library-changed"));
  return records;
}

export async function listUploadedFiles() {
  if (typeof indexedDB === "undefined") return [] as UploadedLibraryRecord[];
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  const request = tx.objectStore(STORE).getAll();
  const records = await new Promise<UploadedLibraryRecord[]>((resolve, reject) => {
    request.onsuccess = () => resolve((request.result || []) as UploadedLibraryRecord[]);
    request.onerror = () => reject(request.error || new Error("Falha ao listar arquivos."));
  });
  await txDone(tx);
  db.close();
  return records.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteUploadedFile(id: string) {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).delete(id);
  await txDone(tx);
  db.close();
  window.dispatchEvent(new CustomEvent("atlas:library-changed"));
}

export async function clearUploadedFiles() {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await txDone(tx);
  db.close();
  window.dispatchEvent(new CustomEvent("atlas:library-changed"));
}

export function uploadedRecordToFile(record: UploadedLibraryRecord) {
  return new File([record.blob], record.name, { type: record.type, lastModified: record.lastModified || record.updatedAt });
}

export async function browserStorageEstimate() {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return { usage: 0, quota: 0 };
  const estimate = await navigator.storage.estimate();
  return { usage: estimate.usage || 0, quota: estimate.quota || 0 };
}
