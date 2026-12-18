/* Reads label photos ON THE PHONE with Tesseract (WebAssembly). Nothing is uploaded:
   the OCR engine and English model ship with the app in ./ocr/ and are cached for offline use. */
import { parseLabel, frontIdeas } from './core.js';

const BASE = new URL('../ocr/', import.meta.url).href;
let worker = null, workerP = null, idleT = null, progressCb = null;

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
}
export function getWorker() {
  clearTimeout(idleT);
  if (worker) return Promise.resolve(worker);
  if (!workerP) workerP = (async () => {
    if (!self.Tesseract) await loadScript(BASE + 'tesseract.min.js');
    const w = await self.Tesseract.createWorker('eng', 1, {
      workerPath: BASE + 'worker.min.js', corePath: BASE, langPath: BASE, workerBlobURL: false,
      logger: m => { if (progressCb && typeof m.progress === 'number') progressCb(m.status, m.progress); },
    });
    await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    worker = w;
    return w;
  })().catch(e => { workerP = null; throw e; });
  return workerP;
}
// Start loading the engine early (e.g. when the Add sheet opens) so scanning feels instant.
export function prewarm() { getWorker().then(scheduleIdle).catch(() => {}); }
function scheduleIdle() {
  clearTimeout(idleT);
  idleT = setTimeout(async () => { if (worker) { const w = worker; worker = null; workerP = null; try { await w.terminate(); } catch (e) { /* ignore */ } } }, 120000);
}

export function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => res({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Could not open that image')); };
    img.src = url;
  });
}
function draw(img, maxSide, rotate = 0) {
  const W = img.naturalWidth, H = img.naturalHeight, sc = Math.min(1, maxSide / Math.max(W, H));
  const w = Math.round(W * sc), h = Math.round(H * sc);
  const c = document.createElement('canvas');
  const side = rotate % 180 !== 0;
  c.width = side ? h : w; c.height = side ? w : h;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  if (rotate) { x.translate(c.width / 2, c.height / 2); x.rotate(rotate * Math.PI / 180); x.drawImage(img, -w / 2, -h / 2, w, h); }
  else x.drawImage(img, 0, 0, w, h);
  return c;
}
export function toJpeg(img, maxSide = 1600, q = 0.82) {
  const c = draw(img, maxSide);
  return new Promise(res => c.toBlob(b => res(b), 'image/jpeg', q));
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
  const out = new Float32Array(n);
  for (let j = 0; j < n; j++) out[j] = Math.min(255, g[j] / Math.max(1, bg[j]) * 210);
  const sorted = Float32Array.from(out).sort();
  const lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.98)], span = Math.max(1, hi - lo);
  for (let i = 0, j = 0; j < n; i += 4, j++) { const v = Math.max(0, Math.min(255, (out[j] - lo) * 255 / span)); p[i] = p[i + 1] = p[i + 2] = v; }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').putImageData(d, 0, 0);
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
const AMT = /\d\s*(mg|mcg|meg|iu|g|cfu)\b/i;
function textFrom(data) {
  const out = []; let cs = 0, n = 0;
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const t = (l.text || '').replace(/\n$/, '');
    if (l.confidence >= 55 || (l.confidence >= 35 && AMT.test(t))) { out.push(t); cs += l.confidence; n++; }
  }
  if (!out.length && data.text) return { text: data.text, conf: data.confidence || 0 };
  return { text: out.join('\n'), conf: n ? cs / n : 0 };
}
// One reading at a time: two photos can arrive back to back and share the engine's settings.
let chain = Promise.resolve();
const serial = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

const score = r => r.ingredients.reduce((a, i) => a + 1 + (typeof i.dv === 'number' && !i.check ? 0.5 : 0) - (i.check ? 0.7 : 0), 0);

/* Read a label photo. onProgress(fraction 0-1, message). Returns parseLabel() result + text, photo blob, timing. */
export function readLabel(file, onProgress = () => {}) { return serial(() => readLabelNow(file, onProgress)); }
async function readLabelNow(file, onProgress) {
  const t0 = performance.now();
  const { img, url } = await loadImage(file);
  try {
    onProgress(0.03, 'Preparing photo…');
    const photo = await toJpeg(img);
    let stage = 'Loading text reader…', base = 0.05, span = 0.25;
    progressCb = (status, p) => {
      if (/recogniz/i.test(status)) onProgress(base + span * p, stage);
      else onProgress(0.05 + 0.2 * p, /load|initializ/i.test(status) ? 'Loading text reader (first time only)…' : stage);
    };
    const w = await getWorker();
    const run = async (canvas, label) => {
      stage = label;
      const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
      const t = textFrom(data), parsed = parseLabel(t.text);
      return { parsed, text: t.text, conf: t.conf, s: score(parsed) };
    };
    base = 0.25; span = 0.45;
    const c1 = draw(img, 2000);
    let best = await run(c1, 'Reading label…');
    const ings = best.parsed.ingredients;
    const weak = ings.length < 2 || best.conf < 78 || ings.filter(i => i.check).length >= 2;
    if (weak) {
      base = 0.7; span = 0.25;
      const alt = await run(normalized(c1), 'Reading again with glare correction…');
      if (alt.s > best.s) best = alt;
    }
    if (!best.parsed.ingredients.length) {
      for (const rot of [90, 270]) {
        base = 0.85; span = 0.15;
        const alt = await run(draw(img, 2000, rot), 'Trying the photo sideways…');
        if (alt.s > best.s) { best = alt; break; }
      }
    }
    onProgress(1, 'Done');
    return { ...best.parsed, text: best.text, conf: best.conf, photo, ms: Math.round(performance.now() - t0) };
  } finally {
    URL.revokeObjectURL(url);
    progressCb = null;
    scheduleIdle();
  }
}


/* Just the photo (and, for the front of a bottle, its icon): used when adding a photo without reading it. */
export async function photoOnly(file, withFace = false) {
  const { img, url } = await loadImage(file);
  try { return withFace ? { photo: await toJpeg(img, 1200, 0.78), face: faceThumb(img) } : { photo: await toJpeg(img), face: null }; }
  finally { URL.revokeObjectURL(url); }
}

/* Small square icon from the middle of a photo (stored with the supplement, shown in lists). */
export function faceThumb(img, size = 120) {
  const W = img.naturalWidth, H = img.naturalHeight, s = Math.min(W, H) * 0.9;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, (W - s) / 2, (H - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.72);
}

/* Front of the bottle: the photo, an icon, and name/brand ideas from the biggest text.
   Also parses the text as a label, so a Supplement Facts photo taken in this step is not wasted. */
export function readFront(file, onProgress = () => {}) {
  return serial(async () => {
    const { img, url } = await loadImage(file);
    try {
      onProgress(0.05, 'Preparing photo…');
      const photo = await toJpeg(img, 1200, 0.78), face = faceThumb(img); // the front is for recognising the bottle: smaller is fine
      progressCb = (status, p) => {
        if (/recogniz/i.test(status)) onProgress(0.3 + 0.65 * p, 'Reading the front…');
        else onProgress(0.05 + 0.25 * p, /load|initializ/i.test(status) ? 'Loading text reader (first time only)…' : 'Reading the front…');
      };
      const w = await getWorker();
      await w.setParameters({ tessedit_pageseg_mode: '11' }); // sparse text: big words scattered over a label
      let data;
      try { ({ data } = await w.recognize(draw(img, 1800), {}, { blocks: true, text: true })); }
      finally { await w.setParameters({ tessedit_pageseg_mode: '6' }); }
      const lines = [];
      for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
        const bb = l.bbox || {};
        lines.push({ text: (l.text || '').trim(), conf: l.confidence, h: (bb.y1 - bb.y0) || 0, y: bb.y0 || 0, x: bb.x0 || 0, x1: bb.x1 || 0 });
      }
      const text = lines.filter(l => l.conf >= 50).map(l => l.text).join('\n');
      onProgress(1, 'Done');
      return { photo, face, ideas: frontIdeas(lines), text, parsed: parseLabel(text), lines };
    } finally {
      URL.revokeObjectURL(url);
      progressCb = null;
      scheduleIdle();
    }
  });
}
