/* Small UI toolkit: DOM helpers, icons, toast, bottom sheet, dialogs. */
import { fmtNum, formWord, plural, fmtDate, parseDayKey } from './core.js';
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const P = {
  log: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><path d="M8.5 12.2l2.4 2.4 4.8-5"/>',
  stats: '<path d="M4 20V11M10 20V5M16 20v-8M21.5 20h-19"/>',
  history: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  pill: '<rect x="2.6" y="8.4" width="18.8" height="7.2" rx="3.6" transform="rotate(-40 12 12)"/><path d="M9.3 8.9l5.4 6.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  camera: '<path d="M4 8.5A2.5 2.5 0 016.5 6H8l1.4-2h5.2L16 6h1.5A2.5 2.5 0 0120 8.5v8A2.5 2.5 0 0117.5 19h-11A2.5 2.5 0 014 16.5z"/><circle cx="12" cy="12.5" r="3.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-5-5-8 8.5"/>',
  paste: '<rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 4.5V3.8A1.3 1.3 0 0110.3 2.5h3.4A1.3 1.3 0 0115 3.8v.7M9 10.5h6M9 14.5h4"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  share: '<path d="M12 3v12M7.5 7.5L12 3l4.5 4.5"/><path d="M6 11H5a1.5 1.5 0 00-1.5 1.5v7A1.5 1.5 0 005 21h14a1.5 1.5 0 001.5-1.5v-7A1.5 1.5 0 0019 11h-1"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2a4.2 4.2 0 006.8 0"/><path d="M9.2 9.6h.01M14.8 9.6h.01" stroke-width="2.6"/>',
  left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>',
  repeat: '<path d="M4 12a8 8 0 0113.7-5.6L20 8.7"/><path d="M20 4v4.7h-4.7"/><path d="M20 12a8 8 0 01-13.7 5.6L4 15.3"/><path d="M4 20v-4.7h4.7"/>',
  doc: '<path d="M14 3H7.5A2.5 2.5 0 005 5.5v13A2.5 2.5 0 007.5 21h9a2.5 2.5 0 002.5-2.5V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15"/>',
  text: '<path d="M5 6h14M5 10h14M5 14h9M5 18h6"/>',
  save: '<path d="M12 3v12M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 15v3.5A2.5 2.5 0 007 21h10a2.5 2.5 0 002.5-2.5V15"/>',
  upload: '<path d="M12 15V3M7.5 7.5L12 3l4.5 4.5"/><path d="M4.5 15v3.5A2.5 2.5 0 007 21h10a2.5 2.5 0 002.5-2.5V15"/>',
  trash: '<path d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.8 11.5A2.5 2.5 0 009.8 21h4.4a2.5 2.5 0 002.5-2.5L17.5 7M9.5 7V4.5h5V7"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8h.01"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0112 7.4 4.2 4.2 0 0119.5 10c0 5.4-7.5 10-7.5 10z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
  flask: '<path d="M9 3h6M10 3v6.5L4.8 18a2 2 0 001.7 3h11a2 2 0 001.7-3L14 9.5V3M7.5 15h9"/>',
  trial: '<path d="M4 8h13M13.5 4.5L17 8l-3.5 3.5M20 16H7M10.5 12.5L7 16l3.5 3.5"/>',
  cart: '<path d="M3 4h2.5l2.2 11h10l2-7.5H6.3"/><circle cx="9" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/>',
  sort: '<path d="M4 7h16M4 12h11M4 17h6"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeoff: '<path d="M4 4l16 16M9.5 5.9A9 9 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 01-2.8 3.5M6.2 7.6A16 16 0 002.5 12S6 18.5 12 18.5a9 9 0 004-.9"/>',
  grip: '<path d="M5 9h14M5 15h14"/>', down: '<path d="M7 10l5 5 5-5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
};
export const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;

let toastT;
export function toast(msg, action, fn, ms = 4000) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  el.hidden = false;
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  clearTimeout(toastT);
  if (action) el.querySelector('button').onclick = () => { el.hidden = true; fn(); };
  toastT = setTimeout(() => { el.hidden = true; }, ms);
}

/* Bottom sheet. html = body; foot = optional fixed footer (e.g. Save button). */
let onCloseFn = null;
export function sheet(title, html, { foot = '', onMount, onClose, headRight = '' } = {}) {
  const prev = onCloseFn; onCloseFn = null; if (prev) prev(); // the sheet being replaced is gone too
  const s = $('#sheet');
  s.innerHTML = `<div class="sh-head"><h2>${esc(title)}</h2><div style="display:flex;gap:8px;align-items:center">${headRight}<button class="close" data-close aria-label="Close">${ic('x')}</button></div></div>
    <div class="sh-body">${html}</div>${foot ? `<div class="sh-foot" style="padding:10px 16px calc(var(--sab) + 12px);border-top:1px solid var(--line);background:var(--bg)">${foot}</div>` : ''}`;
  if (foot) s.querySelector('.sh-body').style.paddingBottom = '14px';
  if ($('#sheet-wrap').hidden) $('#toast').hidden = true; // a toast from the screen underneath is stale now
  $('#sheet-wrap').hidden = false;
  document.body.classList.add('sheet-open');
  onCloseFn = onClose || null;
  s.querySelector('[data-close]').onclick = closeSheet;
  if (onMount) onMount(s);
  return s;
}
export function closeSheet() {
  if ($('#sheet-wrap').hidden) return;
  $('#sheet-wrap').hidden = true;
  $('#sheet').innerHTML = '';
  document.body.classList.remove('sheet-open');
  const f = onCloseFn; onCloseFn = null; if (f) f();
}
export const sheetOpen = () => !$('#sheet-wrap').hidden;

/* Dialogs (layered above sheets). Resolve with the chosen button value. */
export function dialog(title, text, buttons) {
  return new Promise(res => {
    const w = document.createElement('div');
    w.id = 'dialog-wrap';
    w.innerHTML = `<div id="dialog" role="alertdialog" aria-modal="true"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>`;
    document.body.appendChild(w);
    const done = v => { w.remove(); res(v); };
    w.onclick = e => { const b = e.target.closest('[data-i]'); if (b) done(buttons[+b.dataset.i].value); else if (e.target === w) done(null); };
  });
}
export const confirmBox = (title, text, okLabel = 'OK', danger = false) =>
  dialog(title, text, [{ label: okLabel, value: true, cls: danger ? 'danger' : '' }, { label: 'Cancel', value: false, cls: 'sec' }]);

export function promptBox(title, { value = '', placeholder = '', suggestions = [], okLabel = 'Save', inputmode = 'text' } = {}) {
  return new Promise(res => {
    const w = document.createElement('div');
    w.id = 'dialog-wrap';
    w.innerHTML = `<div id="dialog" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>
      <input class="in" id="pb-in" value="${esc(value)}" placeholder="${esc(placeholder)}" inputmode="${inputmode}" autocomplete="off" style="margin:6px 0 10px">
      ${suggestions.length ? `<div class="qpick" style="margin-bottom:12px">${suggestions.map(s => `<button class="chip" data-s="${esc(s)}" style="height:34px">${esc(s)}</button>`).join('')}</div>` : ''}
      <button class="btn" data-ok>${esc(okLabel)}</button><button class="btn sec" data-cancel style="margin-top:8px">Cancel</button></div>`;
    document.body.appendChild(w);
    const inp = w.querySelector('#pb-in');
    setTimeout(() => inp.focus(), 50);
    const done = v => { w.remove(); res(v); };
    w.onclick = e => {
      const s = e.target.closest('[data-s]');
      if (s) { inp.value = s.dataset.s; inp.focus(); return; }
      if (e.target.closest('[data-ok]')) done(inp.value.trim() || null);
      else if (e.target.closest('[data-cancel]') || e.target === w) done(null);
    };
    inp.onkeydown = e => { if (e.key === 'Enter') done(inp.value.trim() || null); };
  });
}

/* Simple SVG charts (drawn at a fixed viewBox, scaled to width). */
export function barChart(vals, { h = 74, labels, ref, ul, warnAbove } = {}) {
  const n = Math.max(1, vals.length), w = 320;
  const max = Math.max(...vals, ref || 0, ul || 0, 1e-9) * 1.05;
  const gap = n > 120 ? 0 : n > 60 ? .6 : n > 20 ? 1.4 : 3, bw = Math.max(.6, (w - gap * (n - 1)) / n);
  let s = `<svg class="chart" viewBox="0 0 ${w} ${h + 14}" preserveAspectRatio="none" role="img">`;
  vals.forEach((v, i) => {
    const bh = v > 0 ? Math.max(2, v / max * h) : 2;
    const cls = v > 0 ? (warnAbove && v > warnAbove ? 'bw' : 'b') : 'b0';
    s += `<rect class="${cls}" x="${(i * (bw + gap)).toFixed(2)}" y="${(h - bh).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" rx="${Math.min(2.5, bw / 2).toFixed(2)}"/>`;
  });
  if (ref) { const y = (h - ref / max * h).toFixed(1); s += `<line class="ref" x1="0" x2="${w}" y1="${y}" y2="${y}"/>`; }
  if (ul) { const y = (h - ul / max * h).toFixed(1); s += `<line class="ul" x1="0" x2="${w}" y1="${y}" y2="${y}"/>`; }
  if (labels) s += `<text x="0" y="${h + 12}">${esc(labels[0])}</text><text x="${w}" y="${h + 12}" text-anchor="end">${esc(labels[1])}</text>`;
  return s + '</svg>';
}
export function sparkline(vals, { h = 28, min = 1, max = 5 } = {}) {
  const pts = vals.map((v, i) => (v == null ? null : [i, v])).filter(Boolean);
  if (pts.length < 2) return `<span class="tiny muted">${pts.length ? 'one rating so far' : 'no ratings'}</span>`;
  const w = 200, n = Math.max(1, vals.length - 1);
  const xy = ([i, v]) => `${(i / n * w).toFixed(1)},${(h - 3 - (v - min) / (max - min) * (h - 6)).toFixed(1)}`;
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" style="height:${h}px"><polyline class="pl" points="${pts.map(xy).join(' ')}"/></svg>`;
}

/* A small native picker that looks like a pill. options: [[value, label]] */
export const selPill = (id, options, val, label) => `<label class="pill selp"><span>${esc((options.find(o => String(o[0]) === String(val)) || options[0])[1])}</span>${ic('down')}<select id="${id}" aria-label="${esc(label)}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;

/* Up to three series on one shared date axis, each in its own row with its own scale (never two scales on one axis).
   series: { name, unit, form, vals, intake | symptom (bars), lab (dots), min, max, band: [low, high] } */
const laneVal = (x, v) => (v == null ? '–' : `${fmtNum(v, v < 10 ? 2 : 1)}${x.form ? ' ' + formWord(x.form, v) : x.unit ? ' ' + x.unit : ''}`);
const laneAvg = x => { const v = x.vals.filter(q => q != null); return x.lab ? laneVal(x, v[v.length - 1]) + ' latest' : x.symptom ? `${plural(v.filter(q => q > 0).length, 'day')}` : laneVal(x, v.length ? v.reduce((a, b) => a + b, 0) / v.length : null) + ' avg'; };
export function lanes(series, days, { weekly = false } = {}) {
  const w = 320, h = 50;
  const lane = (x, n) => {
    const v = x.vals.filter(q => q != null), [bl, bh] = x.band || [];
    let lo = x.min ?? 0, hi = x.max ?? Math.max(...v, bh || 0, 1e-9) * 1.08;
    if (x.lab) { const all = [...v, bl, bh].filter(q => q != null), a = Math.min(...all), b = Math.max(...all), m = (b - a || Math.abs(b) || 1) * .2; lo = a - m; hi = b + m; }
    const step = w / x.vals.length, X = i => (i + .5) * step, Y = q => h - 4 - (q - lo) / (hi - lo) * (h - 9);
    let g = '';
    if (x.band && (bl != null || bh != null)) { const y1 = bh != null ? Y(bh) : 0, y2 = bl != null ? Y(bl) : h; g += `<rect class="band" x="0" width="${w}" y="${y1.toFixed(1)}" height="${Math.max(1, y2 - y1).toFixed(1)}"/>`; }
    if (x.intake || x.symptom) x.vals.forEach((q, i) => { if (q > 0) { const y = Math.min(h - 2, h - q / hi * (h - 5)); g += `<rect x="${(X(i) - step * .38).toFixed(2)}" width="${Math.max(1, step * .76).toFixed(2)}" y="${y.toFixed(1)}" height="${(h - y).toFixed(1)}" rx="${Math.min(2, step * .3).toFixed(1)}"/>`; } });
    else {
      const pts = x.vals.map((q, i) => (q == null ? null : [X(i), Y(q)])).filter(Boolean);
      if (pts.length > 1) g += `<polyline points="${pts.map(p => p.map(c => c.toFixed(1)).join()).join(' ')}"/>`;
      if (x.lab || pts.length <= 40) g += pts.map(p => `<path class="pt ${x.lab ? 'big' : ''}" d="M${p[0].toFixed(1)} ${p[1].toFixed(1)}h.01"/>`).join('');
    }
    return `<div class="lane k${n}"><div class="ln-h"><i class="key k${n}"></i><b>${esc(x.name)}</b><span data-lv="${n}">${esc(laneAvg(x))}</span></div>
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(x.name)}: ${esc(laneAvg(x))}">${g}<line class="base" x1="0" x2="${w}" y1="${h}" y2="${h}"/></svg></div>`;
  };
  const d = k => fmtDate(parseDayKey(k), { year: false });
  return `<div class="lanes"><div class="cross" hidden></div>${series.map(lane).join('')}</div><div class="ln-x"><span>${d(days[0])}</span><span class="ln-d" aria-live="polite">${weekly ? 'weekly averages' : ''}</span><span>${d(days[days.length - 1])}</span></div>`;
}
// Which position along the chart is being touched, then back to the summary when the finger lifts.
function track(el, n, show, clear) {
  const at = e => { const r = el.getBoundingClientRect(), f = Math.max(0, Math.min(.9999, (e.clientX - r.left) / r.width)); show(Math.floor(f * n), f); };
  el.addEventListener('pointerdown', at); el.addEventListener('pointermove', at);
  for (const ev of ['pointerleave', 'pointercancel']) el.addEventListener(ev, clear);
}
export function bindLanes(root, series, days, label) {
  const el = $('.lanes', root), cross = $('.cross', el), d = $('.ln-d', root), was = d.textContent, n = days.length;
  track(el, n, i => {
    cross.hidden = false; cross.style.left = `${(i + .5) / n * 100}%`; d.textContent = label(i);
    series.forEach((x, k) => { $(`[data-lv="${k}"]`, el).textContent = laneVal(x, x.vals[i]); });
  }, () => { cross.hidden = true; d.textContent = was; series.forEach((x, k) => { $(`[data-lv="${k}"]`, el).textContent = laneAvg(x); }); });
}
// A single bar chart: the touched day's value replaces the note above it.
export function bindRead(box, days, text) {
  const rd = $('.rd', box.parentNode); if (!rd) return; const was = rd.textContent;
  track(box, days.length, i => { rd.textContent = text(i); }, () => { rd.textContent = was; });
}
