/* Clean-up of label photos before they are read, on plain pixel arrays (no page needed, so tests run it too).
   A Supplement Facts panel is a white box of rows with thin printed lines between them. On a bottle or a tub
   those lines come out tilted and curved, they run through the letters, and the rows drift: the text reader
   then mixes rows and garbles names. So: find the white panel, even out the light, find the printed lines,
   straighten the rows along them and erase the lines. */

/* ---------- the white panel ---------- */
/* rgba: pixels of a small copy of the photo (about 500 px). Returns the panel's box as fractions
   { x, y, w, h } of the photo, or null when there is no clear panel (then the whole photo is read). */
export function findPanel(rgba, w, h) {
  const n = w * h, v = new Uint8Array(n), neutral = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    v[j] = mx; hist[mx]++;
    neutral[j] = mx > 0 && (mx - mn) * 255 < 45 * mx ? 1 : 0;   // low saturation: paper, black ink
  }
  const pct = q => { let k = 0, acc = 0; while (k < 255 && (acc += hist[k]) < n * q) k++; return k; };
  // the panel's paper: neutral, and close to the brightest part of the photo (a grey table or wall is darker)
  const k = Math.max(pct(0.35), Math.round(pct(0.97) * 0.72));
  const m = new Uint8Array(n);
  for (let j = 0; j < n; j++) m[j] = neutral[j] && v[j] > k ? 1 : 0;
  // close small gaps (the text and printed bars inside the panel)
  const r = Math.max(3, Math.round(Math.max(w, h) / 90));
  const closed = minFilter(maxFilter(m, w, h, r), w, h, r);
  const box = largestBlob(closed, w, h);
  if (!box || box.area < n * 0.03) return null;
  const pad = 0.015;
  const x0 = Math.max(0, box.x0 / w - pad), y0 = Math.max(0, box.y0 / h - pad);
  const x1 = Math.min(1, (box.x1 + 1) / w + pad), y1 = Math.min(1, (box.y1 + 1) / h + pad);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
// separable square max / min filters on a 0/1 mask (radius r)
function maxFilter(a, w, h, r) { return filt(filt(a, w, h, r, 1, true), w, h, r, w, true); }
function minFilter(a, w, h, r) { return filt(filt(a, w, h, r, 1, false), w, h, r, w, false); }
function filt(a, w, h, r, step, isMax) {
  // counts of 1s in a sliding window along rows (step 1) or columns (step w)
  const o = new Uint8Array(a.length), len = step === 1 ? w : h, lines = step === 1 ? h : w;
  for (let L = 0; L < lines; L++) {
    const base = step === 1 ? L * w : L;
    let c = 0;
    for (let i = 0; i < Math.min(r, len); i++) c += a[base + i * step];
    for (let i = 0; i < len; i++) {
      const add = i + r, rem = i - r - 1;
      if (add < len) c += a[base + add * step];
      if (rem >= 0) c -= a[base + rem * step];
      const span = Math.min(len - 1, i + r) - Math.max(0, i - r) + 1;
      o[base + i * step] = isMax ? (c > 0 ? 1 : 0) : (c === span ? 1 : 0);
    }
  }
  return o;
}
function largestBlob(m, w, h) {
  const lab = new Int32Array(m.length).fill(-1), stack = new Int32Array(m.length);
  let best = null;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || lab[s] >= 0) continue;
    let top = 0, area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[top++] = s; lab[s] = s;
    while (top) {
      const p = stack[--top], x = p % w, y = (p - x) / w;
      area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && m[p - 1] && lab[p - 1] < 0) { lab[p - 1] = s; stack[top++] = p - 1; }
      if (x < w - 1 && m[p + 1] && lab[p + 1] < 0) { lab[p + 1] = s; stack[top++] = p + 1; }
      if (y > 0 && m[p - w] && lab[p - w] < 0) { lab[p - w] = s; stack[top++] = p - w; }
      if (y < h - 1 && m[p + w] && lab[p + w] < 0) { lab[p + w] = s; stack[top++] = p + w; }
    }
    if (!best || area > best.area) best = { area, x0, y0, x1, y1 };
  }
  return best;
}

/* ---------- light and contrast ---------- */
export function toGray(rgba, n) {
  const g = new Uint8Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) g[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return g;
}
export function toRGBA(g, out) {
  for (let i = 0, j = 0; j < g.length; i += 4, j++) { out[i] = out[i + 1] = out[i + 2] = g[j]; out[i + 3] = 255; }
  return out;
}
/* Even out shadows and glare: divide by a heavily blurred copy (the "paper"), then stretch the contrast. */
export function normalize(g, w, h) {
  const n = w * h, f = new Float32Array(n);
  for (let j = 0; j < n; j++) f[j] = g[j];
  const r = Math.max(8, Math.round(Math.max(w, h) / 40));
  const bg = boxBlur(boxBlur(f, w, h, r), w, h, r);
  const hist = new Uint32Array(256);
  for (let j = 0; j < n; j++) { const v = Math.min(255, f[j] / Math.max(1, bg[j]) * 210); f[j] = v; hist[v | 0]++; }
  const pct = q => { let k = 0, acc = 0; while (k < 255 && (acc += hist[k]) < n * q) k++; return k; };
  const lo = pct(0.02), hi = pct(0.98), span = Math.max(1, hi - lo), out = new Uint8Array(n);
  for (let j = 0; j < n; j++) out[j] = Math.max(0, Math.min(255, (f[j] - lo) * 255 / span));
  return out;
}
export function boxBlur(a, w, h, r) {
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
/* Ink mask: 1 where a pixel is clearly darker than its neighbourhood (mean of a win x win square, minus c). */
export function inkMask(g, w, h, win = Math.max(15, Math.round(w / 50) | 1), c = 15) {
  const W1 = w + 1, I = new Uint32Array(W1 * (h + 1)); // fine up to 16 million pixels
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + s; }
  }
  const r = win >> 1, m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
      const sum = I[yb * W1 + xb] - I[ya * W1 + xb] - I[yb * W1 + xa] + I[ya * W1 + xa];
      m[y * w + x] = g[y * w + x] < sum / ((yb - ya) * (xb - xa)) - c ? 1 : 0;
    }
  }
  return m;
}
/* Black text on white from the evened-out grey: ink black, everything else white. */
export function binary(g, w, h) {
  const m = inkMask(g, w, h), o = new Uint8Array(w * h);
  for (let j = 0; j < o.length; j++) o[j] = m[j] ? 0 : 255;
  return o;
}

/* ---------- the printed lines between rows ---------- */
/* Long dark runs that join up (8-connected) into lines spanning a good part of the panel's width.
   Each line gets a smooth fit y = f(x) (straight, or gently curved when it spans most of the panel). */
export function findRules(ink, w, h) {
  const minRun = Math.max(12, Math.round(w / 160)); // a thin line tilted ~10° still makes runs this long
  let ry = [], rx0 = [], rx1 = [];
  const rowStart = new Int32Array(h + 1);
  for (let y = 0; y < h; y++) {
    rowStart[y] = ry.length;
    const o = y * w;
    for (let x = 0; x < w;) {
      if (!ink[o + x]) { x++; continue; }
      const s = x;
      while (x < w && ink[o + x]) x++;
      if (x - s >= minRun) { ry.push(y); rx0.push(s); rx1.push(x - 1); }
    }
  }
  rowStart[h] = ry.length;
  const N = ry.length;
  if (!N) return [];
  const par = new Int32Array(N);
  for (let i = 0; i < N; i++) par[i] = i;
  const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (let y = 1; y < h; y++) {
    let j = rowStart[y - 1];
    const jEnd = rowStart[y];
    for (let i = rowStart[y]; i < rowStart[y + 1]; i++) {
      while (j < jEnd && rx1[j] + 1 < rx0[i]) j++;
      for (let k = j; k < jEnd && rx0[k] <= rx1[i] + 1; k++) {
        const a = find(i), b = find(k);
        if (a !== b) par[a] = b;
      }
    }
  }
  // gather components that are wide enough
  const comp = new Map();
  for (let i = 0; i < N; i++) {
    const r = find(i);
    let c = comp.get(r);
    if (!c) { c = { x0: rx0[i], x1: rx1[i], runs: [] }; comp.set(r, c); }
    if (rx0[i] < c.x0) c.x0 = rx0[i];
    if (rx1[i] > c.x1) c.x1 = rx1[i];
    c.runs.push(i);
  }
  const STEP = 4, cands = [];
  for (const c of comp.values()) {
    if (c.x1 - c.x0 < w * 0.08) continue;
    const nb = Math.floor((c.x1 - c.x0) / STEP) + 1, sum = new Float64Array(nb), cnt = new Uint16Array(nb);
    for (const i of c.runs) {
      for (let b = Math.ceil((rx0[i] - c.x0) / STEP); b * STEP + c.x0 <= rx1[i]; b++) { sum[b] += ry[i]; cnt[b]++; }
    }
    const pts = [], th = [];
    for (let b = 0; b < nb; b++) if (cnt[b]) { pts.push([c.x0 + b * STEP, sum[b] / cnt[b]]); th.push(cnt[b]); }
    if (pts.length < nb * 0.6) continue;           // too patchy to be a printed line
    th.sort((a, b) => a - b);
    const thick = th[th.length >> 1];
    if (thick > w * 0.035) continue;                // a dark area, not a line
    cands.push({ x0: c.x0, x1: c.x1, pts, thick });
  }
  // fit, and join pieces of the same line (a line can break where it is faint or crosses text)
  cands.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
  const rules = [];
  for (const c of cands) {
    fitRule(c, w);
    if (!c.fit) continue;
    const host = rules.find(r => {
      const lo = Math.max(r.x0, c.x0), hi = Math.min(r.x1, c.x1);
      if (hi - lo > (c.x1 - c.x0) * 0.3) return false;         // overlapping: two different lines
      const res = c.pts.map(([x, y]) => Math.abs(evalRule(r, x) - y)).sort((a, b) => a - b);
      return res[res.length >> 1] <= Math.max(3, r.thick);
    });
    if (host) {
      host.pts = host.pts.concat(c.pts); host.x0 = Math.min(host.x0, c.x0); host.x1 = Math.max(host.x1, c.x1);
      fitRule(host, w);
    } else if (c.x1 - c.x0 >= w * 0.2) rules.push(c);
  }
  return rules.filter(r => r.fit && r.x1 - r.x0 >= w * 0.2).sort((a, b) => evalRule(a, w / 2) - evalRule(b, w / 2));
}
// least squares y = a + b·u + c·u² (u = x / w - 0.5), dropping points far from the line, twice
function fitRule(r, w) {
  let pts = r.pts;
  const quad = r.x1 - r.x0 >= w * 0.55;
  for (let pass = 0; pass < 3; pass++) {
    const f = lsq(pts, w, quad);
    if (!f) { r.fit = null; return; }
    r.fit = f; r.w = w;
    if (pass === 2) break;
    const lim = Math.max(2.5, r.thick * 0.6);
    const keep = pts.filter(([x, y]) => Math.abs(evalFit(f, x / w - 0.5) - y) <= lim);
    if (keep.length === pts.length || keep.length < 8) break;
    pts = keep;
  }
}
function lsq(pts, w, quad) {
  if (pts.length < 4) return null;
  // normal equations for 2 or 3 unknowns
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
  for (const [x, y] of pts) { const u = x / w - 0.5, u2 = u * u; s0++; s1 += u; s2 += u2; s3 += u2 * u; s4 += u2 * u2; t0 += y; t1 += u * y; t2 += u2 * y; }
  if (!quad) {
    const d = s0 * s2 - s1 * s1;
    if (Math.abs(d) < 1e-12) return null;
    return [(t0 * s2 - s1 * t1) / d, (s0 * t1 - s1 * t0) / d, 0];
  }
  const M = [[s0, s1, s2, t0], [s1, s2, s3, t1], [s2, s3, s4, t2]];
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let k = 0; k < 3; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j < 4; j++) M[k][j] -= f * M[i][j]; }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}
const evalFit = (f, u) => f[0] + f[1] * u + f[2] * u * u;
// y of a line at x; beyond its ends, carry on straight along its end slope
export function evalRule(r, x) {
  const w = r.w, f = r.fit;
  const xe = Math.max(r.x0, Math.min(r.x1, x)), u = xe / w - 0.5, y = evalFit(f, u);
  if (xe === x) return y;
  return y + (f[1] + 2 * f[2] * u) * (x - xe) / w;
}

/* Erase the printed lines (a band a little wider than each line) so they don't run through the letters. */
export function eraseRules(g, w, h, rules, ink) {
  for (const r of rules) {
    const half = r.thick / 2 + 1.5, x0 = Math.max(0, r.x0 - 6), x1 = Math.min(w - 1, r.x1 + 6);
    for (let x = x0; x <= x1; x++) {
      const yc = evalRule(r, x);
      const ya = Math.max(0, Math.floor(yc - half)), yb = Math.min(h - 1, Math.ceil(yc + half));
      for (let y = ya; y <= yb; y++) g[y * w + x] = 255;
      // ink still touching the band just above and below (anti-aliased edges of the line)
      for (const dy of [-1, 1]) {
        const y = dy < 0 ? ya - 1 : yb + 1;
        if (y >= 0 && y < h && ink && ink[y * w + x]) {
          const y2 = y + dy;
          if (y2 < 0 || y2 >= h || !ink[y2 * w + x]) g[y * w + x] = 255;
        }
      }
    }
  }
  return g;
}

/* The panel's border and column lines (found like the row lines, on the image turned on its side). */
export function transpose(a, w, h) {
  const o = new Uint8Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = a[y * w + x];
  return o;
}
export function eraseUprights(g, w, h, rules) {
  for (const r of rules) {
    const half = r.thick / 2 + 2, y0 = Math.max(0, r.x0 - 6), y1 = Math.min(h - 1, r.x1 + 6);
    for (let y = y0; y <= y1; y++) {
      const xc = evalRule(r, y);
      const xa = Math.max(0, Math.floor(xc - half)), xb = Math.min(w - 1, Math.ceil(xc + half));
      for (let x = xa; x <= xb; x++) g[y * w + x] = 255;
    }
  }
  return g;
}

/* Straighten the rows: move each column up or down so every printed line becomes level.
   Between two lines the shift is blended; above the first and below the last it follows the nearest line. */
export function straighten(g, w, h, rules) {
  if (!rules.length) return g;
  const xc = w / 2;
  const tgt = rules.map(r => evalRule(r, xc));
  const out = new Uint8Array(w * h);
  const ys = new Float64Array(rules.length), ts = new Float64Array(rules.length);
  let lastCol = null;
  for (let x = 0; x < w; x++) {
    // lines that reach (or nearly reach) this column, in order, never crossing
    let n = 0;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i], ext = w * 0.12;
      if (x < r.x0 - ext || x > r.x1 + ext) continue;
      const y = evalRule(r, x);
      if (n && y <= ys[n - 1] + 2) continue;
      ys[n] = y; ts[n] = tgt[i]; n++;
    }
    if (!n) {
      if (lastCol) { for (let y = 0; y < h; y++) out[y * w + x] = lastCol[y]; }
      else for (let y = 0; y < h; y++) out[y * w + x] = g[y * w + x];
      continue;
    }
    let k = 0;
    const col = lastCol || (lastCol = new Uint8Array(h));
    for (let Y = 0; Y < h; Y++) {
      while (k < n - 1 && ts[k + 1] <= Y) k++;
      let d;
      if (Y <= ts[0]) d = ys[0] - ts[0];
      else if (k >= n - 1) d = ys[n - 1] - ts[n - 1];
      else { const a = (Y - ts[k]) / Math.max(1e-6, ts[k + 1] - ts[k]); d = (ys[k] - ts[k]) * (1 - a) + (ys[k + 1] - ts[k + 1]) * a; }
      const sy = Y + d;
      let v;
      if (sy <= 0) v = g[x];
      else if (sy >= h - 1) v = g[(h - 1) * w + x];
      else { const y0 = sy | 0, a = sy - y0; v = g[y0 * w + x] * (1 - a) + g[(y0 + 1) * w + x] * a; }
      out[Y * w + x] = col[Y] = v;
    }
  }
  return out;
}

/* The whole clean-up for one panel image (grey pixels). Returns the evened-out, straightened grey image with the
   printed lines erased, the same as black-and-white, and what was found (for tests and the Details screen). */
export function cleanPanel(gray, w, h) {
  const n = normalize(gray, w, h);
  const ink = inkMask(n, w, h);
  const rules = findRules(ink, w, h);
  const ups = findRules(transpose(ink, w, h), h, w).filter(r => r.thick < w * 0.02);
  const erased = eraseUprights(eraseRules(n.slice(), w, h, rules, ink), w, h, ups);
  const flat = straighten(erased, w, h, rules);
  const tilt = rules.length ? Math.max(...rules.map(r => Math.abs(evalRule(r, r.x1) - evalRule(r, r.x0)) / Math.max(1, r.x1 - r.x0))) : 0;
  return { gray: flat, bw: binary(flat, w, h), rules: rules.length, uprights: ups.length, tilt: Math.round(Math.atan(tilt) * 1800 / Math.PI) / 10 };
}
