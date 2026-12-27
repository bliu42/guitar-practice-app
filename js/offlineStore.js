// IndexedDB Offline Vault Store with localStorage fallback
// Persists all 44 .md notes, base git blob SHAs, and dirty offline edit queue.

const DB_NAME = 'rock-guitar-studio-db';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_META = 'meta';
const LS_FILES_KEY = 'guitar_offline_files_v1';
const LS_META_KEY = 'guitar_offline_meta_v1';

let dbPromise = null;

function canUseIdb() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb() {
  if (!canUseIdb()) return Promise.reject(new Error('IndexedDB unavailable'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

function readLsFiles() {
  try {
    const raw = localStorage.getItem(LS_FILES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLsFiles(arr) {
  try {
    localStorage.setItem(LS_FILES_KEY, JSON.stringify(arr));
  } catch {}
}

function readLsMeta() {
  try {
    const raw = localStorage.getItem(LS_META_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLsMeta(obj) {
  try {
    localStorage.setItem(LS_META_KEY, JSON.stringify(obj));
  } catch {}
}

export async function loadCachedFiles() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const req = tx.objectStore(STORE_FILES).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return readLsFiles();
  }
}

export async function saveCachedFile(fileObj) {
  const record = {
    path: fileObj.path,
    name: fileObj.name,
    folder: fileObj.folder || '',
    content: fileObj.content,
    mtime: fileObj.mtime || new Date().toISOString(),
    baseSha: fileObj.baseSha || null,
    dirty: Boolean(fileObj.dirty)
  };
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const list = readLsFiles();
    const idx = list.findIndex((f) => f.path === record.path);
    if (idx >= 0) list[idx] = record;
    else list.push(record);
    writeLsFiles(list);
  }
  return record;
}

export async function replaceAllCachedFiles(fileObjs) {
  const normalized = (fileObjs || []).map((f) => ({
    path: f.path,
    name: f.name,
    folder: f.folder || '',
    content: f.content,
    mtime: f.mtime || new Date().toISOString(),
    baseSha: f.baseSha || null,
    dirty: Boolean(f.dirty)
  }));
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      const store = tx.objectStore(STORE_FILES);
      store.clear();
      for (const item of normalized) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    writeLsFiles(normalized);
  }
  return normalized;
}

export async function getDirtyFiles() {
  const all = await loadCachedFiles();
  return all.filter((f) => f.dirty);
}

export async function clearDirtyFlag(path, newBaseSha = null) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      const store = tx.objectStore(STORE_FILES);
      const req = store.get(path);
      req.onsuccess = () => {
        const rec = req.result;
        if (rec) {
          rec.dirty = false;
          if (newBaseSha) rec.baseSha = newBaseSha;
          store.put(rec);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const list = readLsFiles();
    const item = list.find((f) => f.path === path);
    if (item) {
      item.dirty = false;
      if (newBaseSha) item.baseSha = newBaseSha;
      writeLsFiles(list);
    }
  }
}

export async function getMeta(key) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    const m = readLsMeta();
    return Object.prototype.hasOwnProperty.call(m, key) ? m[key] : null;
  }
}

export async function setMeta(key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    const m = readLsMeta();
    m[key] = value;
    writeLsMeta(m);
  }
}
