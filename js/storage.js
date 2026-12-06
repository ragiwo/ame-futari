// 端末内への保存（思い出記録は IndexedDB、設定と途中のゲームは localStorage）

const DB_NAME = 'ame-futari';
const DB_VERSION = 1;
const STORE = 'records';
const PREFIX = 'ame-futari.';

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => {
      result = r;
    });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// 思い出記録
// { id, cardId, card: {text, detail, category, ...}, players, method,
//   decidedAt, status: 'pending'|'done'|'skipped', doneDate, memo, rating, photo: Blob|null, updatedAt }
export async function saveRecord(record) {
  const r = { ...record, updatedAt: new Date().toISOString() };
  await tx('readwrite', (store) => store.put(r));
  requestPersistence();
  return r;
}

export async function getRecord(id) {
  return tx('readonly', (store) => reqToPromise(store.get(id)));
}

export async function listRecords() {
  const all = await tx('readonly', (store) => reqToPromise(store.getAll()));
  return (all ?? []).sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)));
}

export async function deleteRecord(id) {
  await tx('readwrite', (store) => store.delete(id));
}

let persistAsked = false;
function requestPersistence() {
  if (persistAsked || !navigator.storage?.persist) return;
  persistAsked = true;
  navigator.storage.persist().catch(() => {});
}

// 設定など
export function getPref(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function setPref(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // 保存できなくてもゲームは続けられる
  }
}

// 途中のゲーム
export function saveGame(state) {
  setPref('game', state);
}
export function loadGame() {
  return getPref('game', null);
}
export function clearGame() {
  try {
    localStorage.removeItem(PREFIX + 'game');
  } catch {
    // 何もしない
  }
}

// 書き出し・読み込み
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function exportAll() {
  const records = await listRecords();
  const out = [];
  for (const r of records) {
    out.push({ ...r, photo: r.photo ? await blobToDataUrl(r.photo) : null });
  }
  return {
    app: 'ame-futari',
    format: 1,
    exportedAt: new Date().toISOString(),
    names: getPref('names', null),
    records: out,
  };
}

// 同じ id の記録は、更新日時が新しい方を残す
export async function importAll(data) {
  if (!data || data.app !== 'ame-futari' || !Array.isArray(data.records)) {
    throw new Error('このアプリの書き出しファイルではありません');
  }
  const existing = new Map((await listRecords()).map((r) => [r.id, r]));
  let added = 0;
  let updated = 0;
  for (const r of data.records) {
    if (!r || !r.id) continue;
    const current = existing.get(r.id);
    if (current && String(current.updatedAt) >= String(r.updatedAt)) continue;
    const photo = typeof r.photo === 'string' ? await dataUrlToBlob(r.photo) : null;
    await tx('readwrite', (store) => store.put({ ...r, photo }));
    if (current) updated++;
    else added++;
  }
  return { added, updated };
}
