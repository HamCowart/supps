/* Persistence. Everything stays on this device:
   - app data (supplements, logs, check-ins, medications, symptoms, lab results, trials) in localStorage (small, synchronous, fast)
   - recovery copies of that data in their own IndexedDB
   - label photos in IndexedDB (larger) */
import { migrate, blankState } from './core.js';

const KEY = 'supps.v2', OLD = 'supps.v1', DAMAGED = 'supps.damaged';

/* What load() found: 'ok', 'none' (nothing saved here) or 'damaged' (saved data that can't be read). */
export let found = 'ok';
const read = raw => {
  const d = JSON.parse(raw);
  if (!d || typeof d !== 'object' || !(Array.isArray(d.supps) || Array.isArray(d.logs))) throw new Error('not Supps data');
  return migrate(d);
};
const ls = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } } };
export function load() {
  const raw = ls.get(KEY) ?? ls.get(OLD);
  if (raw != null) {
    try { found = 'ok'; return read(raw); } catch (e) { console.error('load failed', e); }
    // Unreadable: move it aside before anything can be saved over it. (Move, not copy: two copies may not fit.)
    const key = ls.get(KEY) != null ? KEY : OLD;
    try { localStorage.removeItem(key); localStorage.setItem(DAMAGED, raw); } catch (e) { try { localStorage.setItem(key, raw); } catch (e2) {} }
    found = 'damaged';
    return blankState();
  }
  // Set aside earlier. A later version of the app may be able to read it.
  const old = ls.get(DAMAGED);
  if (old != null) {
    try { const S = read(old); found = 'ok'; localStorage.setItem(KEY, old); localStorage.removeItem(DAMAGED); return S; } catch (e) { found = 'damaged'; return blankState(); }
  }
  found = 'none';
  return blankState();
}
export const damagedText = () => ls.get(DAMAGED);

let lastErr = 0;
export function save(S) {
  try {
    const raw = JSON.stringify(S);
    localStorage.setItem(KEY, raw);
    queueLatest(raw, S);
    return true;
  } catch (e) {
    console.error('save failed', e);
    if (Date.now() - lastErr > 10000) { lastErr = Date.now(); window.dispatchEvent(new CustomEvent('supps:save-error')); }
    return false;
  }
}

/* ---- recovery copies ----
   Copies of the app data (not photos) in a separate database on this phone, made without asking:
   'latest' follows every save, 'day:…' is the first state of each day (7 kept), 'evt:…' is made just before something
   is deleted or replaced (5 kept). They cover a damaged file or a mistake, not a lost phone or a deleted app. */
const DAYS = 7, EVENTS = 5;
let cdb = null;
const copiesDb = () => cdb || (cdb = new Promise((res, rej) => {
  if (!('indexedDB' in self)) { rej(new Error('no IndexedDB')); return; }
  const r = indexedDB.open('supps-safe', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('copies', { keyPath: 'id' });
  r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); cdb = null; }; res(d); };
  r.onerror = () => { cdb = null; rej(r.error); };
}));
const ctx = (mode, fn) => copiesDb().then(d => new Promise((res, rej) => {
  const t = d.transaction('copies', mode); let out;
  const r = fn(t.objectStore('copies'));
  if (r) r.onsuccess = () => { out = r.result; };
  t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error);
}));
const hasData = S => S.supps.length + S.logs.length + ['checkins', 'meds', 'symptoms', 'labs', 'trials'].reduce((n, k) => n + (S[k] || []).length, 0) > 0;
const putCopy = (id, why, raw, S, ts = Date.now()) => ctx('readwrite', s => s.put({ id, ts, why, raw, supps: S.supps.length, logs: S.logs.length }));
let pending = null, timer = 0;
function queueLatest(raw, S) {
  if (!hasData(S)) return; // an empty app never replaces the last good copy
  pending = { raw, supps: S.supps, logs: S.logs };
  clearTimeout(timer); timer = setTimeout(flushCopies, 1000);
}
export function flushCopies() {
  clearTimeout(timer);
  const p = pending; pending = null;
  return p ? putCopy('latest', 'Latest', p.raw, p).catch(e => console.warn('recovery copy', e)) : Promise.resolve();
}
// All copies, newest first, without their data.
export async function listCopies() {
  try { return ((await ctx('readonly', s => s.getAll())) || []).map(({ raw, ...c }) => c).sort((a, b) => b.ts - a.ts); } catch (e) { return []; }
}
export async function readCopy(id) { const c = await ctx('readonly', s => s.get(id)); return read(c.raw); }
async function prune() {
  const all = await listCopies();
  const old = [...all.filter(c => c.id.startsWith('day:')).slice(DAYS), ...all.filter(c => c.id.startsWith('evt:')).slice(EVENTS)];
  for (const c of old) await ctx('readwrite', s => s.delete(c.id));
}
// First open of the day: keep how things were.
export async function dailyCopy(S, day) {
  try {
    if (!hasData(S)) return;
    const have = await listCopies();
    if (!have.some(c => c.id === 'day:' + day)) await putCopy('day:' + day, 'Start of the day', JSON.stringify(S), S);
    if (!have.some(c => c.id === 'latest')) await putCopy('latest', 'Latest', JSON.stringify(S), S);
    await prune();
  } catch (e) { console.warn('recovery copy', e); }
}
// Just before something is deleted or replaced. Resolves false if the copy couldn't be made.
export async function copyBefore(S, why) {
  if (!hasData(S)) return true;
  try { const t = Date.now(); await putCopy('evt:' + t, why, JSON.stringify(S), S, t); await prune(); return true; } catch (e) { console.warn('recovery copy', e); return false; }
}
// After a data problem: keep the last good copy out of the way of new saves.
export async function pinLatest(why) {
  try { const c = await ctx('readonly', s => s.get('latest')); if (c) await ctx('readwrite', s => s.put({ ...c, id: 'evt:' + c.ts, why })); } catch (e) { /* no copies */ }
}
// "Erase all data" also erases the copies.
export async function clearCopies() {
  clearTimeout(timer); pending = null;
  try { localStorage.removeItem(DAMAGED); localStorage.removeItem(OLD); } catch (e) {}
  try { await ctx('readwrite', s => s.clear()); } catch (e) {}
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
