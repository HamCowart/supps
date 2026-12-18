/* Persistence. Everything stays on this device:
   - app data (supplements, logs, check-ins) in localStorage (small, synchronous, fast)
   - label photos in IndexedDB (larger) */
import { migrate, blankState } from './core.js';

const KEY = 'supps.v2', OLD = 'supps.v1';

export function load() {
  try {
    const raw = localStorage.getItem(KEY) ?? localStorage.getItem(OLD);
    return migrate(raw ? JSON.parse(raw) : null);
  } catch (e) {
    console.error('load failed', e);
    return blankState();
  }
}

let lastErr = 0;
export function save(S) {
  try {
    localStorage.setItem(KEY, JSON.stringify(S));
    return true;
  } catch (e) {
    console.error('save failed', e);
    if (Date.now() - lastErr > 10000) { lastErr = Date.now(); window.dispatchEvent(new CustomEvent('supps:save-error')); }
    return false;
  }
}

export async function persist() {
  try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch (e) { /* not available */ }
}

/* ---- photos (IndexedDB) ---- */
let dbp = null;
function db() {
  if (!('indexedDB' in self)) return Promise.reject(new Error('no IndexedDB'));
  return dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('supps', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos');
    r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); dbp = null; }; res(d); };
    r.onerror = () => { dbp = null; rej(r.error); };
  }));
}
function tx(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction('photos', mode), st = t.objectStore('photos');
    let out;
    const r = fn(st);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = t.onabort = () => rej(t.error);
  }));
}
// Photos are stored as {type, buf: ArrayBuffer} (most compatible with older Safari).
export const photos = {
  async put(id, blob) { const buf = await blob.arrayBuffer(); return tx('readwrite', s => s.put({ type: blob.type || 'image/jpeg', buf }, id)); },
  async get(id) { try { const v = await tx('readonly', s => s.get(id)); return v ? new Blob([v.buf], { type: v.type }) : null; } catch (e) { return null; } },
  del(id) { return tx('readwrite', s => s.delete(id)).catch(() => {}); },
  async keys() { try { return (await tx('readonly', s => s.getAllKeys())) || []; } catch (e) { return []; } },
  clear() { return tx('readwrite', s => s.clear()).catch(() => {}); },
};

export const blobToDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
export const dataURLToBlob = async u => (await fetch(u)).blob();

/* Full backup including photos */
export async function backupJSON(S) {
  const ph = {};
  for (const k of await photos.keys()) { const b = await photos.get(k); if (b) ph[k] = await blobToDataURL(b); }
  return JSON.stringify({ app: 'supps', exported: new Date().toISOString(), ...S, photos: ph });
}
export async function restoreJSON(text) {
  const d = JSON.parse(text);
  if (!d || !Array.isArray(d.supps) || !Array.isArray(d.logs)) throw new Error('not a backup');
  const { photos: ph, app, exported, ...rest } = d;
  const S = migrate(rest);
  if (ph && typeof ph === 'object') {
    await photos.clear();
    for (const [k, u] of Object.entries(ph)) { try { await photos.put(k, await dataURLToBlob(u)); } catch (e) { /* skip bad photo */ } }
  }
  return S;
}
