/* Reads label photos ON THE PHONE with Tesseract (WebAssembly). Nothing is uploaded:
   the OCR engine and English model ship with the app in ./ocr/ and are cached for offline use.
   Phones differ, so this is defensive: each photo is shrunk once to a working copy (camera photos are 12-48 MP),
   the engine falls back to its basic build if the fast one won't start or crashes, a crashed engine is restarted,
   and every failure says which step failed (ReadError.step) with the technical detail for the Details screen. */
// A namespace import: if core.js is ever from another app version, a missing export is undefined here
// (and caught) instead of stopping this whole module from loading.
import * as C from './core.js';
import * as P from './prep.js';

const BASE = new URL('../ocr/', import.meta.url).href;
let worker = null, workerP = null, idleT = null, progressCb = null, build = null;
const info = { build: null, tried: [], lastError: null, photo: null, panel: null };

/* ---------- errors that say which step failed ---------- */
const STEP_TEXT = {
  photo: 'This photo couldn’t be opened. Retake it, or choose another.',
  memory: 'The phone ran low on memory. Close other apps, then retake the photo.',
  wasm: 'The text reader is turned off in this browser (no WebAssembly; Lockdown Mode does this).',
  engine: 'The text reader couldn’t start on this phone.',
  language: 'The text reader’s English data didn’t load. Check your connection, then retake the photo.',
  offline: 'The text reader needs internet the first time. Connect, then retake the photo.',
  reading: 'The text reader stopped on this photo. Retake it, or continue.',
};
const OOM = /out of memory|\bOOM\b|allocation failed|Cannot enlarge memory/i;
export class ReadError extends Error {
  constructor(step, cause) {
    const detail = describe(cause);
    if (step !== 'photo' && OOM.test(detail)) step = 'memory';
    super(STEP_TEXT[step] || STEP_TEXT.reading);
    this.name = 'ReadError'; this.step = step; this.detail = detail;
  }
}
// Tesseract's worker rejects with strings or events, not only Errors: keep whatever detail there is.
// For a bug in the app's own code, add where it happened (file:line) so a screenshot is enough to find it.
export function describe(e) {
  if (e == null) return 'no detail';
  if (e instanceof ReadError) return e.detail;
  if (typeof e === 'string') return e.slice(0, 400);
  if (e.message || e.name) {
    let s = `${e.name || 'Error'}: ${e.message || ''}`;
    if (/^(Type|Reference|Range|Syntax)Error$/.test(e.name) && e.stack) {
      const at = String(e.stack).split('\n').filter(l => /:\d+:\d+/.test(l)).slice(0, 2)
        .map(l => l.trim().replace(/^at\s+/, '').replace(/\(?(?:https?|file):\/\/\S*\/([^/\s]+:\d+:\d+)\)?/, '$1'));
      if (at.length) s += ' at ' + at.join(' < ');
    }
    return s.slice(0, 400);
  }
  if (e.type) return `${e.type} event`;
  try { return JSON.stringify(e).slice(0, 400); } catch (x) { return String(e).slice(0, 400); }
}
const asRead = (e, step) => (e instanceof ReadError ? e : new ReadError(navigator.onLine === false && step !== 'reading' && step !== 'photo' ? 'offline' : step, e));
const within = (p, ms, step, what) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new ReadError(step, `${what} took over ${Math.round(ms / 1000)} s`)), ms);
  p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
});

/* ---------- the engine ---------- */
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src.split('/').pop())); document.head.appendChild(s); });
}
// Engine builds. 'auto' lets Tesseract pick the fastest build this browser supports (SIMD or relaxed SIMD);
// 'basic' is the plain build that any browser with WebAssembly can run.
const BUILDS = { auto: '', basic: 'tesseract-core-lstm.wasm.js' };
const other = b => (b === 'auto' ? 'basic' : 'auto');
// iPhone and iPad (every browser there runs on Safari's engine): other apps found Tesseract's SIMD builds
// failing on iPhones, so start with the basic build there. It is a little slower and runs everywhere.
const APPLE_MOBILE = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const LS_BUILD = 'supps.ocrBuild', LS_TEST = 'supps.ocrTest';
function firstBuild() {
  let b = null; try { b = localStorage.getItem(LS_BUILD); } catch (e) { /* private mode */ }
  return b === 'auto' || b === 'basic' ? b : APPLE_MOBILE ? 'basic' : 'auto';
}
function remember(b) { try { localStorage.setItem(LS_BUILD, b); } catch (e) { /* private mode */ } }
// Test hooks, set in localStorage supps.ocrTest: fail-first (the first build tried won't start),
// garble-first (it misreads the test label), fail-all (no build starts), fail-read (reading photos fails).
const testFlag = () => { try { return localStorage.getItem(LS_TEST) || ''; } catch (e) { return ''; } };

// A small label drawn on the phone. Each engine start reads it: a build that starts but reads wrongly is no use.
function testLabel() {
  const c = document.createElement('canvas'); c.width = 720; c.height = 220;
  const x = c.getContext('2d');
  if (!x) throw new ReadError('memory', 'The browser refused a drawing surface (canvas memory limit)');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
  x.font = 'bold 46px Helvetica, Arial, sans-serif'; x.fillText('Supplement Facts', 32, 84);
  x.font = '40px Helvetica, Arial, sans-serif'; x.fillText('Vitamin C 500 mg', 32, 168);
  return c;
}
const readsTest = t => /vitamin\s*c/i.test(t) && /500\s*mg/i.test(t);

let checking = false;
async function startWorker(name, refresh, first) {
  if (typeof WebAssembly !== 'object') throw new ReadError('wasm', 'WebAssembly is not available');
  if (!self.Tesseract) await loadScript(BASE + 'tesseract.min.js').catch(e => { throw asRead(e, 'engine'); });
  const t = testFlag(), broken = t === 'fail-all' || (t === 'fail-first' && first);
  let w;
  try {
    // Start without a language so a failure to load the English data rejects (createWorker would wait forever).
    w = await within(self.Tesseract.createWorker([], 1, {
      workerPath: BASE + 'worker.min.js', corePath: BASE + (broken ? 'missing-core.js' : BUILDS[name]), langPath: BASE,
      workerBlobURL: false, cacheMethod: refresh ? 'refresh' : 'write',
      logger: m => { if (progressCb && typeof m.progress === 'number') progressCb(checking ? 'initializing' : m.status, m.progress); },
      errorHandler: e => { info.lastError = describe(e); },
    }), 60000, 'engine', 'Starting the reader');
  } catch (e) { throw asRead(e, 'engine'); }
  try {
    try {
      await within(w.reinitialize('eng', 1), 90000, 'language', 'Loading the English data');
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    } catch (e) { throw asRead(e, 'language'); }
    checking = true;
    const c = testLabel();
    let text = '';
    try { text = (await within(w.recognize(c), 30000, 'engine', 'Reading the test label')).data.text || ''; }
    catch (e) { throw e instanceof ReadError ? e : new ReadError('engine', e); }
    finally { free(c); checking = false; }
    if (t === 'garble-first' && first) text = 'V1tam1n C 5O0';
    if (!readsTest(text)) throw new ReadError('engine', `The ${name} build read the test label as “${text.replace(/\s+/g, ' ').trim().slice(0, 60)}”`);
    return w;
  } catch (e) { w.terminate().catch(() => {}); throw e; }
}
/* Start the engine: the build that worked last (or the right first choice for this phone), then the other build.
   English data that won't load is downloaded again once; as a last try the reader's cached files are downloaded again.
   After a failure, calls in the next 20 s get the same error at once (both photos, or a photo right after the
   warm-up, shouldn't each wait through every attempt again); force (the reader test) always tries again. */
let failed = null, cleared = false;
export function getWorker(force = false) {
  clearTimeout(idleT);
  if (worker) return Promise.resolve(worker);
  if (!workerP && failed && !force && Date.now() - failed.at < 20000) return Promise.reject(failed.err);
  if (!workerP) workerP = (async () => {
    const order = [firstBuild()]; order.push(other(order[0]));
    let err = null, n = 0;
    const attempt = async (name, refresh, note) => {
      info.tried.push(name + note); if (info.tried.length > 8) info.tried.shift();
      try { worker = await startWorker(name, refresh, n++ === 0); }
      catch (e) { err = e; info.lastError = `${e.step}: ${e.detail}`; return false; }
      build = info.build = name; remember(name);
      return true;
    };
    for (const name of order) {
      if (await attempt(name, false, '')) return worker;
      if (err.step === 'wasm' || err.step === 'offline') throw err; // nothing else will help
      if (err.step === 'language' && await attempt(name, true, ' (fresh data)')) return worker;
    }
    if (!cleared && navigator.onLine !== false && (cleared = await clearReaderFiles()) && await attempt(order[0], true, ' (fresh download)')) return worker;
    throw err;
  })().then(w => { failed = null; return w; }, e => { workerP = null; failed = e.step === 'offline' ? null : { err: e, at: Date.now() }; throw e; });
  return workerP;
}
// The service worker keeps the reader's files for offline use. If they were damaged, drop them so they download again.
async function clearReaderFiles() {
  try {
    let gone = false;
    for (const k of await caches.keys()) if (k.startsWith('supps-ocr-')) gone = (await caches.delete(k)) || gone;
    return gone;
  } catch (e) { return false; }
}
async function resetWorker() {
  const w = worker; worker = null; workerP = null;
  if (w) try { await w.terminate(); } catch (e) { /* already gone */ }
}
// Start loading the engine early (e.g. when the Add sheet opens) so scanning feels instant.
export function prewarm() { getWorker().then(scheduleIdle).catch(() => {}); }
function scheduleIdle() {
  clearTimeout(idleT);
  idleT = setTimeout(() => { if (worker) resetWorker(); }, 120000);
}
/* Recognize a canvas. If the engine crashes or stalls, restart it (switching from the fast build to the basic one)
   and try once more on a smaller copy. psm: Tesseract page mode for this read ('6' block, '11' sparse text). */
async function recognize(canvas, psm = '6', retry = true, force = false) {
  const w = await getWorker(force);
  try {
    if (psm !== '6') await w.setParameters({ tessedit_pageseg_mode: psm });
    if (testFlag() === 'fail-read') throw new Error('test: reading failed on purpose');
    const { data } = await within(w.recognize(canvas, {}, { blocks: true, text: true }), 90000, 'reading', 'Reading');
    if (psm !== '6') await w.setParameters({ tessedit_pageseg_mode: '6' });
    return data;
  } catch (e) {
    info.lastError = 'reading: ' + describe(e);
    await resetWorker();
    if (!retry || testFlag() === 'fail-read') throw asRead(e, 'reading');
    if (build === 'auto') remember('basic');
    const smaller = draw(canvas, Math.round(Math.max(canvas.width, canvas.height) * 0.7));
    try { return await recognize(smaller, psm, false); } finally { free(smaller); }
  }
}
// One reading at a time: two photos can arrive back to back and share the engine's settings.
let chain = Promise.resolve();
const serial = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

/* ---------- photos ---------- */
export function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => res({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error(`Could not decode the image (${file.type || 'unknown type'})`)); };
    img.src = url;
  });
}
const sizeOf = src => [src.naturalWidth || src.width || 0, src.naturalHeight || src.height || 0];
// Open a photo and keep one working copy no bigger than max px; the full-size decode is released right away.
async function openPhoto(file, max = 2400) {
  let src = null, release = () => {};
  try {
    const { img, url } = await loadImage(file);
    src = img; release = () => { URL.revokeObjectURL(url); img.removeAttribute('src'); };
  } catch (e1) {
    try { src = await createImageBitmap(file); release = () => { if (src.close) src.close(); }; }
    catch (e2) { info.photo = fileInfo(file); throw new ReadError('photo', e1); }
  }
  try {
    const [W, H] = sizeOf(src);
    info.photo = `${W}×${H}, ` + fileInfo(file);
    if (!W || !H) throw new ReadError('photo', 'The photo has no pixels');
    return draw(src, max);
  } finally { release(); }
}
const fileInfo = f => `${f.type || 'unknown type'}, ${(f.size / 1048576).toFixed(1)} MB`;
function draw(src, maxSide, rotate = 0) {
  const [W, H] = sizeOf(src), sc = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.max(1, Math.round(W * sc)), h = Math.max(1, Math.round(H * sc));
  const c = document.createElement('canvas');
  const side = rotate % 180 !== 0;
  c.width = side ? h : w; c.height = side ? w : h;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) { free(c); throw new ReadError('memory', 'The browser refused a drawing surface (canvas memory limit)'); }
  x.imageSmoothingQuality = 'high';
  if (rotate) { x.translate(c.width / 2, c.height / 2); x.rotate(rotate * Math.PI / 180); x.drawImage(src, -w / 2, -h / 2, w, h); }
  else x.drawImage(src, 0, 0, w, h);
  return c;
}
// Safari keeps canvas memory until a canvas is collected; shrinking it to nothing frees it now.
function free(c) { if (c && c.width) { c.width = 0; c.height = 0; } }
export function toJpeg(src, maxSide = 1600, q = 0.82) {
  const c = draw(src, maxSide);
  return new Promise(res => c.toBlob(b => { free(c); res(b); }, 'image/jpeg', q));
}
/* Small square icon from the middle of a photo (stored with the supplement, shown in lists). */
export function faceThumb(src, size = 120) {
  const [W, H] = sizeOf(src), s = Math.min(W, H) * 0.9;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  if (!x) return null;
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, (W - s) / 2, (H - s) / 2, s, s, 0, 0, size, size);
  const u = c.toDataURL('image/jpeg', 0.72);
  free(c);
  return u.length > 100 ? u : null;
}
/* Evens out shadows and glare: divide by a heavily blurred copy (the "paper"), then stretch contrast. */
function normalized(src) {
  const w = src.width, h = src.height;
  const ctx = src.getContext('2d', { willReadFrequently: true });
  const d = ctx.getImageData(0, 0, w, h), p = d.data, n = w * h;
  const g = new Float32Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) g[j] = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114;
  const r = Math.max(8, Math.round(Math.max(w, h) / 40));
  const bg = boxBlur(boxBlur(g, w, h, r), w, h, r);
  const hist = new Uint32Array(256);
  for (let j = 0; j < n; j++) { const v = Math.min(255, g[j] / Math.max(1, bg[j]) * 210); g[j] = v; hist[v | 0]++; }
  const pct = f => { let k = 0, acc = 0; while (k < 255 && (acc += hist[k]) < n * f) k++; return k; };
  const lo = pct(0.02), hi = pct(0.98), span = Math.max(1, hi - lo);
  for (let i = 0, j = 0; j < n; i += 4, j++) { const v = Math.max(0, Math.min(255, (g[j] - lo) * 255 / span)); p[i] = p[i + 1] = p[i + 2] = v; }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  if (!x) { free(c); throw new ReadError('memory', 'The browser refused a drawing surface (canvas memory limit)'); }
  x.putImageData(d, 0, 0);
  return c;
}
function boxBlur(a, w, h, r) {
  // separable running-sum box blur, edges clamped
  const t = new Float32Array(a.length), o = new Float32Array(a.length), k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w; let s = 0;
    for (let i = -r - 1; i < r; i++) s += a[row + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) { s += a[row + Math.min(w - 1, x + r)] - a[row + Math.max(0, x - r - 1)]; t[row + x] = s / k; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r - 1; i < r; i++) s += t[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) { s += t[Math.min(h - 1, y + r) * w + x] - t[Math.max(0, y - r - 1) * w + x]; o[y * w + x] = s / k; }
  }
  return o;
}
/* The Supplement Facts panel, cut out of the photo at a size the reader likes (about 2000 px across), with the
   light evened out, the rows straightened along the printed lines and the lines erased (prep.js).
   Returns two canvases (grey, and black-and-white) or null if the clean-up can't run here. */
function panelImages(base) {
  const W = base.width, H = base.height;
  const small = draw(base, 500);
  let box = null;
  try {
    const sx = small.getContext('2d', { willReadFrequently: true });
    box = P.findPanel(sx.getImageData(0, 0, small.width, small.height).data, small.width, small.height);
  } finally { free(small); }
  const b = box || { x: 0, y: 0, w: 1, h: 1 };
  const pw = b.w * W, ph = b.h * H;
  let sc = Math.min(2.5, 2000 / pw);
  if (pw * sc * ph * sc > 6e6) sc = Math.sqrt(6e6 / (pw * ph));
  const w = Math.max(1, Math.round(pw * sc)), h = Math.max(1, Math.round(ph * sc));
  const gray = document.createElement('canvas'); gray.width = w; gray.height = h;
  const gx = gray.getContext('2d', { willReadFrequently: true });
  if (!gx) { free(gray); throw new ReadError('memory', 'The browser refused a drawing surface (canvas memory limit)'); }
  gx.imageSmoothingQuality = 'high';
  gx.drawImage(base, b.x * W, b.y * H, pw, ph, 0, 0, w, h);
  const d = gx.getImageData(0, 0, w, h);
  const r = P.cleanPanel(P.toGray(d.data, w * h), w, h);
  P.toRGBA(r.gray, d.data); gx.putImageData(d, 0, 0);
  const bw = document.createElement('canvas'); bw.width = w; bw.height = h;
  const bx = bw.getContext('2d');
  if (!bx) { free(gray); free(bw); throw new ReadError('memory', 'The browser refused a drawing surface (canvas memory limit)'); }
  P.toRGBA(r.bw, d.data); bx.putImageData(d, 0, 0);
  // the grey copy at three quarters size: the reader makes different mistakes at another size
  const small3 = draw(gray, Math.round(Math.max(w, h) * 0.75));
  info.panel = `${box ? `panel ${Math.round(b.w * 100)}%×${Math.round(b.h * 100)}% of the photo` : 'no panel found'}, ${w}×${h}, ${r.rules} lines, tilt ${r.tilt}°`;
  return { gray, bw, small: small3 };
}
// A reading that needs no second look: several rows, every name recognised, nearly every row's %DV matching.
const complete = r => { const g = r.ingredients; return g.length >= 3 && !g.some(i => i.check) && g.filter(i => i.dv != null).length >= g.length * 0.8; };

const AMT = /\d\s*(mg|mcg|meg|iu|g|cfu|m[a-z0-9]?|[a-z]{1,4}u|hut|fip|units?)\b/i;
// The reader's lines, without the ones it is unsure of (unless they hold an amount). On a cleaned-up panel
// (loose) nearly everything is label text, so only real noise is dropped.
function textFrom(data, loose = false) {
  const out = []; let cs = 0, n = 0;
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const t = (l.text || '').replace(/\n$/, '');
    if (loose ? l.confidence >= 30 || AMT.test(t) : l.confidence >= 55 || (l.confidence >= 35 && AMT.test(t))) { out.push(t); cs += l.confidence; n++; }
  }
  if (!out.length && data.text) return { text: data.text, conf: data.confidence || 0 };
  return { text: out.join('\n'), conf: n ? cs / n : 0 };
}
// A parsing bug must not lose the photo or the text: fall back to "no ingredients found" and note the error.
function safeParse(text) {
  try { return C.parseLabel(text, { ocr: true }); } catch (e) {
    info.lastError = 'parsing: ' + describe(e); console.warn(e);
    return { servingSize: 1, form: 'capsule', ingredients: [], name: '', text, parseError: describe(e) };
  }
}
function safeIdeas(lines) {
  try { return C.frontIdeas(lines) || {}; } catch (e) { info.lastError = 'front: ' + describe(e); console.warn(e); return {}; }
}
// The texts of the last label's readings (for tests and for finding out why a label read badly).
const reads = [];
export const lastReads = () => reads.slice();
const score = r => r.ingredients.reduce((a, i) => a + 1 + (typeof i.dv === 'number' && !i.check ? 0.5 : 0) - (i.check ? 0.7 : 0), 0);
const loadingMsg = 'Loading text reader (first time only)…';

/* ---------- reading ---------- */
/* Read a Supplement Facts photo. onProgress(fraction 0-1, message). Returns parseLabel() result + text, photo blob, timing. */
export function readLabel(file, onProgress = () => {}) { return serial(() => readLabelNow(file, onProgress)); }
async function readLabelNow(file, onProgress) {
  const t0 = performance.now(), made = [];
  onProgress(0.03, 'Preparing photo…');
  const base = await openPhoto(file, 3000);
  made.push(base);
  try {
    const photo = await toJpeg(base);
    let stage = 'Loading text reader…', lo = 0.05, span = 0.25;
    progressCb = (status, p) => {
      if (/recogniz/i.test(status)) onProgress(lo + span * p, stage);
      else onProgress(0.05 + 0.2 * p, /load|initializ/i.test(status) ? loadingMsg : stage);
    };
    reads.length = 0;
    const run = async (canvas, label, loose = false) => {
      stage = label;
      const t = textFrom(await recognize(canvas), loose), parsed = safeParse(t.text);
      reads.push({ label, text: t.text, conf: Math.round(t.conf) });
      return { parsed, text: t.text, conf: t.conf, s: score(parsed) };
    };
    let best = null;
    // 1. the panel, cleaned up: read the grey copy, and the black-and-white one too unless the first was clean
    let panel = null;
    try { panel = panelImages(base); } catch (e) { if (e instanceof ReadError) throw e; info.lastError = 'clean-up: ' + describe(e); console.warn(e); }
    if (panel) {
      // read the grey copy; unless that reading is clean, read the smaller copy and the black-and-white one too
      // and combine them row by row (each reading gets different letters wrong)
      made.push(panel.gray, panel.bw, panel.small);
      const passes = [[panel.gray, 'Reading label…', 0.25, 0.3], [panel.small, 'Reading it again to check…', 0.55, 0.2], [panel.bw, 'Checking once more…', 0.75, 0.15]];
      for (const [canvas, label, l, sp] of passes) {
        if (best && complete(best.parsed)) break;
        lo = l; span = sp;
        const alt = await run(canvas, label, true);
        free(canvas);
        if (!best) { best = alt; continue; }
        try {
          const merged = C.mergeReads(best.parsed, alt.parsed);
          best = { parsed: merged, text: best.s >= alt.s ? best.text : alt.text, conf: Math.max(best.conf, alt.conf), s: score(merged) };
        } catch (e) { info.lastError = 'merging: ' + describe(e); console.warn(e); if (alt.s > best.s) best = alt; }
      }
    }
    // 2. the whole photo, as it is and evened out (no panel, or the panel read badly)
    if (!best || best.parsed.ingredients.length < 2) {
      lo = 0.9; span = 0.05;
      const c1 = draw(base, 2000); made.push(c1);
      const alt = await run(c1, 'Reading the whole photo…');
      if (!best || alt.s > best.s) best = alt;
      if (best.parsed.ingredients.length < 2) {
        const n = normalized(c1); made.push(n);
        const alt2 = await run(n, 'Reading again with glare correction…');
        if (alt2.s > best.s) best = alt2;
        free(n);
      }
      free(c1);
    }
    if (!best.parsed.ingredients.length) {
      for (const rot of [90, 270]) {
        lo = 0.85; span = 0.15;
        const rc = draw(base, 2000, rot); made.push(rc);
        const alt = await run(rc, 'Trying the photo sideways…');
        free(rc);
        if (alt.s > best.s) { best = alt; break; }
      }
    }
    onProgress(1, 'Done');
    return { ...best.parsed, text: best.text, conf: best.conf, photo, ms: Math.round(performance.now() - t0) };
  } finally {
    made.forEach(free);
    progressCb = null;
    scheduleIdle();
  }
}

/* Front of the bottle: the photo, an icon, and name/brand ideas from the biggest text.
   Also parses the text as a label, so a Supplement Facts photo taken in this step is not wasted. */
export function readFront(file, onProgress = () => {}) {
  return serial(async () => {
    onProgress(0.05, 'Preparing photo…');
    const base = await openPhoto(file, 1800);
    try {
      const photo = await toJpeg(base, 1200, 0.78), face = faceThumb(base); // the front is for recognising the bottle: smaller is fine
      progressCb = (status, p) => {
        if (/recogniz/i.test(status)) onProgress(0.3 + 0.65 * p, 'Reading the front…');
        else onProgress(0.05 + 0.25 * p, /load|initializ/i.test(status) ? loadingMsg : 'Reading the front…');
      };
      const data = await recognize(base, '11'); // sparse text: big words scattered over a label
      const lines = [];
      for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
        const bb = l.bbox || {};
        lines.push({ text: (l.text || '').trim(), conf: l.confidence, h: (bb.y1 - bb.y0) || 0, y: bb.y0 || 0, x: bb.x0 || 0, x1: bb.x1 || 0 });
      }
      const text = lines.filter(l => l.conf >= 50).map(l => l.text).join('\n');
      onProgress(1, 'Done');
      return { photo, face, ideas: safeIdeas(lines), text, parsed: safeParse(text), lines };
    } finally {
      free(base);
      progressCb = null;
      scheduleIdle();
    }
  });
}

/* Just the photo (and, for the front of a bottle, its icon): used when adding a photo without reading it. */
export async function photoOnly(file, withFace = false) {
  const base = await openPhoto(file, 1600);
  try { return withFace ? { photo: await toJpeg(base, 1200, 0.78), face: faceThumb(base) } : { photo: await toJpeg(base), face: null }; }
  finally { free(base); }
}

/* ---------- checking the reader on this phone ---------- */
const simdOK = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; } };
export function diagnose() {
  return {
    app: C.APP_VERSION || 'older than 2.2.1',
    reader: info.build ? `${info.build} build${worker ? ', running' : ''}` : 'not started yet',
    'first build': firstBuild(),
    tried: info.tried.join(' → ') || 'nothing yet',
    'last error': info.lastError || 'none',
    photo: info.photo || 'none yet',
    'label clean-up': info.panel || 'not used yet',
    webassembly: typeof WebAssembly === 'object' ? (simdOK() ? 'yes, with SIMD' : 'yes, no SIMD') : 'no',
    online: navigator.onLine !== false ? 'yes' : 'no',
    'home screen app': (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone ? 'yes' : 'no',
    device: navigator.userAgent,
  };
}
/* Start the reader and read the test label (no camera): tells "the reader works on this phone"
   apart from "this photo is the problem". Resolves { ok, text, ms, build } or { ok: false, error }. */
export function selfTest(onProgress = () => {}) {
  return serial(async () => {
    const t0 = performance.now();
    progressCb = (status, p) => onProgress(p, /recogniz/i.test(status) ? 'Reading a test label…' : loadingMsg);
    let c = null;
    try {
      c = testLabel();
      const text = ((await recognize(c, '6', true, true)).text || '').replace(/\s+/g, ' ').trim();
      return { ok: readsTest(text), text, ms: Math.round(performance.now() - t0), build: info.build };
    } catch (e) {
      return { ok: false, error: e instanceof ReadError ? e : new ReadError('engine', e), ms: Math.round(performance.now() - t0) };
    } finally { free(c); progressCb = null; scheduleIdle(); }
  });
}
