/* Supps: supplement log. All data stays on this device. */
import * as C from './core.js';
import * as store from './store.js';
import * as P from './plan.js';
import { $, $$, esc, ic, toast, sheet, closeSheet, sheetOpen, dialog, confirmBox, promptBox, barChart, sparkline } from './ui.js';

/* This file's version. It must match core.js (and every ?v= in index.html, and VERSION in sw.js). If the browser
   handed us files from two versions (Safari can keep an old copy of a file in memory), don't run on them: drop the
   offline copy and load the app fresh. Your data is never touched. At most once a minute, so it can't loop; if it
   still doesn't match, index.html shows "Reload Supps". */
const BUILD = '2.7.0';
async function repairInstall() {
  try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch (e) {}
  try { for (const k of await caches.keys()) if (k.startsWith('supps-shell-')) await caches.delete(k); } catch (e) {}
  location.reload();
}
if (C.APP_VERSION !== BUILD) {
  let last = 0;
  try { last = +sessionStorage.getItem('supps.repairAt') || 0; sessionStorage.setItem('supps.repairAt', Date.now()); } catch (e) {}
  if (Date.now() - last > 60e3) repairInstall();
  throw new Error(`Supps ${BUILD} was given files from version ${C.APP_VERSION || 'older'}; reloading fresh`);
}

const { fmtNum, plural, dayKey, DAY, NUTRIENTS, formWord } = C;
let S = store.load();
let tab = 'log', qty = {}, logWhen = null, search = '', statDays = 30, activeRoutine = null;
let calMonth = null, selDay = null;
const save = () => store.save(S);
// Supplements and medications share ids in logs and routines, so either can be logged the same way.
const byId = id => S.supps.find(s => s.id === id) || S.meds.find(m => m.id === id);
const isMed = id => S.meds.some(m => m.id === id);
const active = () => S.supps.filter(s => !s.archived);
const medTime = m => (m.times.length ? m.times[0] : '99');
const activeMeds = () => S.meds.filter(m => !m.archived).sort((a, b) => medTime(a).localeCompare(medTime(b)) || a.name.localeCompare(b.name));
// "2 supplements", "1 medication" or "3 items" when mixed
const countItems = ids => { const m = ids.filter(isMed).length; return !m ? plural(ids.length, 'supplement') : m === ids.length ? plural(m, 'medication') : plural(ids.length, 'item'); };
const fmtTime = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDay = ts => {
  const k = dayKey(ts);
  if (k === dayKey(Date.now())) return 'Today';
  if (k === dayKey(C.addDays(Date.now(), -1))) return 'Yesterday';
  return new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
};
const longDate = ts => new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

/* ---------- avatars ---------- */
const SYM = { Magnesium: 'Mg', Zinc: 'Zn', Iron: 'Fe', Calcium: 'Ca', Selenium: 'Se', Potassium: 'K', Copper: 'Cu', Iodine: 'I', Chromium: 'Cr', Manganese: 'Mn', Boron: 'B', Lithium: 'Li' };
function initials(name) {
  const n = String(name || '?').trim();
  const v = n.match(/^vit(?:amin|\.)?\s*([a-z])\s*-?\s*(\d{0,2})/i);
  if (v) return (v[1] + v[2]).toUpperCase();
  const k = C.canonKey(n);
  if (SYM[k]) return SYM[k];
  const w = n.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (w.length > 1 && !/^\d/.test(w[1])) return (w[0][0] + w[1][0]).toUpperCase();
  return (w[0] || '?').slice(0, 2).replace(/^./, c => c.toUpperCase());
}
const HUES = [172, 205, 228, 262, 292, 330, 14, 34, 52, 96, 140];
function hue(s) { let h = 0; for (const c of String(s.name || s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return s.hue ?? HUES[h % HUES.length]; }
const FACE_OK = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const avatar = s => s.face && FACE_OK.test(s.face) ? `<div class="av img" aria-hidden="true"><img src="${s.face}" alt=""></div>`
  : isMed(s.id) ? `<div class="av med" aria-hidden="true">${ic('pill')}</div>` : `<div class="av" style="--h:${hue(s)}" aria-hidden="true">${esc(initials(s.name))}</div>`;

/* ---------- header / tabs ---------- */
function header(title, sub = '', actions = '') {
  $('#title').textContent = title;
  $('#subtitle').textContent = sub;
  $('#subtitle').hidden = !sub;
  $('#actions').innerHTML = actions;
}
function render() {
  $$('#tabs button').forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
  $('#dock').hidden = true;
  ({ log: renderLog, stats: renderStats, history: renderHistory, supps: renderSupps, meds: renderMeds })[tab]();
  // which version is running, and a way to get the latest one now
  if (tab === 'log' || tab === 'supps' || tab === 'meds') {
    $('#view').insertAdjacentHTML('beforeend', `<p class="ver tiny muted">Supps ${esc(BUILD)} · <button class="link" data-upd>Check for updates</button></p>`);
    $('#view [data-upd]').onclick = checkForUpdate;
  }
}
/* Ask the server for a newer version now. A new version downloads, then applies itself and reloads (see the
   service worker code at the end); with none, say so. */
let wantUpdate = false;
async function checkForUpdate() {
  try {
    const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
    if (!reg) { location.reload(); return; }
    wantUpdate = true;
    if (reg.waiting) { toast('Updating to the latest version…', null, null, 3000); reg.waiting.postMessage('skipWaiting'); return; }
    toast('Checking for updates…', null, null, 8000);
    await reg.update();
    if (reg.installing || reg.waiting) toast('Downloading the latest version…', null, null, 8000);
    else toast(`Supps ${BUILD} is the latest version.`);
  } catch (e) { toast('Couldn’t check for updates. Check your connection, then try again.'); }
}
function go(t) { tab = t; $('#view').scrollTop = 0; render(); }
$$('#tabs button').forEach(b => b.onclick = () => { if (tab === b.dataset.tab) $('#view').scrollTo({ top: 0, behavior: 'smooth' }); else go(b.dataset.tab); });

/* ================================================================ LOG */
const todayLogs = () => S.logs.filter(l => dayKey(l.ts) === dayKey(Date.now()));
function takenToday(id) {
  let n = 0, last = 0, lastId = null;
  for (const l of todayLogs()) for (const it of l.items) if (it.s === id) { n += it.q; if (l.ts > last) { last = l.ts; lastId = l.id; } }
  return n ? { n, last, lastId } : null;
}
function daysLeft(s) {
  if (s.stock === '' || s.stock == null) return null;
  const since = Date.now() - 14 * DAY;
  let used = 0, first = Infinity;
  for (const l of S.logs) if (l.ts >= since) for (const it of l.items) if (it.s === s.id) { used += it.q; first = Math.min(first, l.ts); }
  if (!used) return null;
  const days = Math.max(1, Math.min(14, (Date.now() - first) / DAY + 1));
  return Math.floor(s.stock / (used / days));
}
function routineDone(r) {
  const tot = {};
  for (const l of todayLogs()) for (const it of l.items) tot[it.s] = (tot[it.s] || 0) + it.q;
  const ids = Object.keys(r.items).filter(id => byId(id) && !byId(id).archived);
  return ids.length > 0 && ids.every(id => (tot[id] || 0) >= r.items[id]);
}
// The routine has a reminder time, that time has passed today, and it isn't logged yet.
const routineDue = r => P.validTime(r.time) && C.minutesOfDay(Date.now()) >= P.timeMin(r.time);
let orderCache = null, rulesCache = [];
// Nothing entered at all, so sample data can't replace anything.
const isBlank = () => !S.supps.length && !S.meds.length && !S.logs.length && !S.checkins.length;
function renderLog() {
  const tl = todayLogs(), units = tl.reduce((a, l) => a + C.logUnits(l), 0);
  header('Today', `${longDate(Date.now())} · ${tl.length ? `${plural(tl.length, 'log')}, ${plural(units, 'unit')}` : 'nothing logged yet'}`,
    `<button class="pill" id="b-feel" aria-label="How do you feel?">${ic('smile')}Feel</button>`);
  $('#b-feel').onclick = () => openCheckin();
  const v = $('#view');
  const acts = active(), meds = activeMeds();
  if (!acts.length && !meds.length) {
    v.innerHTML = installBanner() + `<div class="empty"><div class="art">${ic('pill')}</div><h2>Add your supplements</h2>
      <p>Snap the <b>front of the bottle</b> and its <b>Supplement Facts</b>, and the details fill in for you.</p>
      <button class="btn" id="e-add" style="max-width:320px;margin:0 auto">${ic('camera')}Add a supplement</button>
      <p class="small" style="margin-top:14px"><button class="link" id="e-med">Add a medication</button></p>
      ${isBlank() ? '<p class="small" style="margin-top:10px">Just looking? <button class="link" id="e-demo">Try it with sample data</button></p>' : ''}</div>`;
    $('#e-add').onclick = () => openAdd();
    $('#e-med').onclick = () => editMed();
    if ($('#e-demo')) $('#e-demo').onclick = loadDemo;
    bindBanner();
    return;
  }
  orderCache = C.quickOrder(S);
  rulesCache = P.medRules(S);
  const sim = C.similarLog(S);
  const chips = [
    ...S.routines.map(r => {
      const done = routineDone(r), on = activeRoutine === r.id, due = !done && routineDue(r);
      return `<div class="rt ${on ? 'on' : ''} ${done && !on ? 'done' : ''} ${due ? 'due' : ''}"><button class="chip" data-rt="${esc(r.id)}" aria-label="Log ${esc(r.name)} now${done ? ' (already done today)' : ''}">${ic('log')}${esc(r.name)}${due ? `<small>${esc(P.timeLabel(r.time))}</small>` : ''}</button><button class="rt-ed" data-fill="${esc(r.id)}" aria-label="Change amounts before logging ${esc(r.name)}">${ic('edit')}</button></div>`;
    }),
    sim && !S.routines.length ? `<button class="chip ${activeRoutine === 'sim' ? 'on' : ''}" id="c-sim">${ic('repeat')}Same as ${esc(fmtDay(sim.ts))} ${esc(fmtTime(sim.ts))}</button>` : '',
    `<button class="chip ghost" id="c-rt">${ic('plus')}${S.routines.length ? 'Routine' : 'Save as routine'}</button>`,
  ].join('');
  v.innerHTML = banners() +
    `<div class="chips" role="toolbar" aria-label="Routines">${chips}</div>` +
    (acts.length > 10 ? `<input class="search" id="q" type="search" placeholder="Search ${acts.length} supplements" value="${esc(search)}" autocomplete="off">` : '') +
    (meds.length ? `<div class="sec-h med-h"><span>Medications</span></div><div class="list med" id="qm" role="list"></div>${acts.length ? '<div class="sec-h"><span>Supplements</span></div>' : ''}` : '') +
    `<div class="list" id="ql" role="list" ${acts.length ? '' : 'hidden'}></div><p class="tiny muted" style="text-align:center;margin:12px 0 0">${S.routines.length ? 'Tap a routine to log it, or its pencil to change it first<br>' : ''}Tap a name to check it · +/− for amount · tap the number to type it</p>` +
    (() => { const ev = dayEvents(dayKey(Date.now())); return ev.length ? `<div class="sec-h"><span>Logged today</span><span>tap an entry to edit or delete</span></div><div class="list" id="tl">${ev.map(entryHtml).join('')}</div>` : ''; })();
  bindBanner();
  bindEntries(v);
  drawRows();
  const tapRow = e => {
    const ed = e.target.closest('[data-edit]');
    if (ed) return editLog(S.logs.find(l => l.id === ed.dataset.edit));
    const row = e.target.closest('.row'); if (!row) return;
    const id = row.dataset.id;
    if (e.target.closest('.q')) return pickQty(id);
    const b = e.target.closest('[data-d]');
    if (b) setQty(id, Math.max(0, (qty[id] || 0) + +b.dataset.d));
    else if (e.target.closest('.main, .av')) setQty(id, qty[id] ? 0 : usualQty(id));
  };
  $('#ql').onclick = tapRow; if ($('#qm')) $('#qm').onclick = tapRow;
  const q = $('#q'); if (q) q.oninput = () => { search = q.value; drawRows(); };
  $$('[data-rt]', v).forEach(b => {
    b.onclick = () => logRoutine(b.dataset.rt);
    let t; b.addEventListener('touchstart', () => { t = setTimeout(() => { t = 'fired'; manageRoutine(b.dataset.rt); }, 550); }, { passive: true });
    b.addEventListener('touchend', e => { if (t === 'fired') e.preventDefault(); clearTimeout(t); });
    b.addEventListener('touchmove', () => clearTimeout(t), { passive: true });
    b.oncontextmenu = e => { e.preventDefault(); manageRoutine(b.dataset.rt); };
  });
  $$('[data-fill]', v).forEach(b => b.onclick = () => applyRoutine(b.dataset.fill));
  if ($('#c-sim')) $('#c-sim').onclick = () => { if (activeRoutine === 'sim') { qty = {}; activeRoutine = null; } else { qty = {}; for (const it of sim.items) if (byId(it.s) && !byId(it.s).archived) qty[it.s] = it.q; activeRoutine = 'sim'; } renderLog(); };
  $('#c-rt').onclick = () => (Object.keys(qty).length ? saveRoutine() : routinesSheet());
  dock();
}
const usualQty = id => (isMed(id) && byId(id).dose) || orderCache.usualQty(id);
function rowHtml(s) {
  const med = isMed(s.id);
  const n = qty[s.id] || 0, tt = takenToday(s.id), dl = daysLeft(s);
  const bits = [];
  if (tt) bits.push(`<button class="ok" data-edit="${esc(tt.lastId)}" aria-label="Edit or delete today's entry for ${esc(s.name)}">✓ ${tt.n > 1 ? `${fmtNum(tt.n)} · ` : ''}${esc(fmtTime(tt.last))}</button>`);
  if (dl != null && dl <= 7) bits.push(`<span class="low">${dl <= 0 ? 'Out of stock?' : `~${dl} day${dl === 1 ? '' : 's'} left`}</span>`);
  const near = !med && P.timingAt(S, s, logWhen ?? Date.now(), rulesCache);
  if (med) {
    // Facts only: what was taken when, and the published gap. It never says to delay a medication.
    const x = P.suppNear(S, s, logWhen ?? Date.now(), rulesCache);
    if (x) bits.push(`<span class="low">${esc(x.supp.name)} taken ${esc(fmtTime(x.at))} · usual gap ${esc(P.hrs(x.gap))}</span>`);
    const late = logWhen == null && P.missedTime(S, s, Date.now());
    if (late) bits.push(`<span class="low">${esc(P.timeLabel(late))} not logged</span>`);
    else if (!tt && s.times.length) bits.push(esc(s.times.map(P.timeLabel).join(', ')));
  }
  if (near) bits.unshift(`<span class="low">${near.until && logWhen == null ? `Wait until ${esc(fmtTime(near.until))} · ${esc(near.med.name)}` : `Too close to ${esc(near.med.name)} at ${esc(fmtTime(near.at))}`}</span>`);
  if (med ? !tt || !bits.length : !tt) bits.push(esc(med ? medSummary(s) : ingSummary(s))); // what one tap logs: one pill, drop or dropper, not a whole serving
  return `<div class="row ${n ? 'sel' : ''}" data-id="${esc(s.id)}" role="listitem">${avatar(s)}<div class="main"><div class="nm">${esc(s.name)}</div><div class="sub">${bits.filter(Boolean).join(' · ') || esc(formWord(s.form, 1))}</div></div>
    <div class="step"><button class="minus" data-d="-1" aria-label="One less ${esc(s.name)}">−</button><button class="q" aria-label="${esc(s.name)} amount">${fmtNum(n)}</button><button class="plus" data-d="1" aria-label="One more ${esc(s.name)}">+</button></div></div>`;
}
const medSummary = m => (m.strength ? `1 ${formWord(m.form, 1)} = ${m.strength}` : `${fmtNum(m.dose || 1)} ${formWord(m.form, m.dose || 1)}`);
// What one tap logs: one capsule, drop, dropper… (not a whole serving), with what is in it.
function ingSummary(s) {
  const l = C.ingList(s), ss = +s.servingSize > 0 ? +s.servingSize : 1, comp = C.compoundRows(l);
  const one = `1 ${formWord(s.form, 1)}`;
  if (!l.length) return one;
  const shown = l.filter(i => !comp.has(i));
  if (shown.length > 3) return `${one} · ${shown.length} ingredients`;
  return `${one} = ` + shown.map(i => `${C.shortName(i.name).replace(/^Vitamin /, '')} ${fmtNum(+(+i.amount / ss).toPrecision(3))} ${C.normUnit(i.unit)}`).join(' · ');
}
function drawRows() {
  if ($('#qm')) $('#qm').innerHTML = activeMeds().map(rowHtml).join('');
  const q = search.trim().toLowerCase();
  const rows = orderCache.order.filter(s => !q || `${s.name} ${s.brand || ''}`.toLowerCase().includes(q));
  $('#ql').innerHTML = rows.map(rowHtml).join('') || `<div class="empty small" style="padding:20px">No match for “${esc(search)}”</div>`;
}
function setQty(id, n) {
  n = Math.round(n * 100) / 100;
  if (n > 0) qty[id] = n; else delete qty[id];
  if (activeRoutine) activeRoutine = null, $$('.chip.on, .rt.on').forEach(c => c.classList.remove('on'));
  const row = $(`.row[data-id="${CSS.escape(id)}"]`);
  if (row) {
    row.classList.toggle('sel', n > 0);
    const qe = row.querySelector('.q'); qe.textContent = fmtNum(n);
    qe.classList.remove('bump'); void qe.offsetWidth; qe.classList.add('bump');
  }
  dock();
}
function pickQty(id) {
  const s = byId(id), cur = qty[id] || 0;
  const opts = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10];
  const ss = +s.servingSize > 0 ? +s.servingSize : 1;
  sheet(`${s.name}`, `<p class="muted small" style="margin-top:0">How many ${esc(formWord(s.form, 2))}?${ss !== 1 ? ` The label’s serving is ${fmtNum(ss)} ${esc(formWord(s.form, ss))}; log what you actually took.` : ''}</p>
    <div class="qpick">${opts.map(o => `<button data-v="${o}" class="${o === cur ? 'on' : ''}">${o === 0.5 ? '½' : o === 1.5 ? '1½' : o}</button>`).join('')}</div>
    <label class="f">Other amount</label><div class="row-btns"><input class="in" id="qv" inputmode="decimal" placeholder="e.g. 2.5" value="${cur || ''}"><button class="btn sm" id="qok" style="flex:none">Set</button></div>
    ${cur ? '<button class="btn sec" id="q0" style="margin-top:12px">Clear</button>' : ''}`, {
    onMount: sh => {
      $('.qpick', sh).onclick = e => { const b = e.target.closest('[data-v]'); if (b) { setQty(id, +b.dataset.v); closeSheet(); } };
      $('#qok').onclick = () => { const v = parseFloat($('#qv').value.replace(',', '.')); if (isFinite(v) && v >= 0) { setQty(id, v); closeSheet(); } };
      if ($('#q0')) $('#q0').onclick = () => { setQty(id, 0); closeSheet(); };
    },
  });
}
function dock() {
  if (tab !== 'log' || !(active().length || activeMeds().length)) { $('#dock').hidden = true; return; }
  const d = $('#dock'); d.hidden = false;
  const ids = Object.keys(qty), n = ids.reduce((a, k) => a + qty[k], 0);
  const custom = logWhen != null;
  d.innerHTML = `<button class="when ${custom ? 'custom' : ''}" id="d-when">${ic('clock')}${custom ? esc(fmtDay(logWhen) === 'Today' ? fmtTime(logWhen) : `${fmtDay(logWhen)} ${fmtTime(logWhen)}`) : 'Now'}</button>
    <button class="btn" id="d-log" ${ids.length ? '' : 'disabled'}>${ids.length ? `Log ${countItems(ids)}${n !== ids.length ? ` · ${fmtNum(n)}` : ''}` : 'Tap what you took'}</button>
    ${ids.length ? `<button class="clr" id="d-clr" aria-label="Clear selection">${ic('x')}</button>` : ''}`;
  $('#d-when').onclick = pickWhen;
  $('#d-log').onclick = saveLog;
  if ($('#d-clr')) $('#d-clr').onclick = () => { qty = {}; activeRoutine = null; renderLog(); };
}
function pickWhen() {
  const now = new Date(), at = (dd, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + dd); d.setHours(h, m, 0, 0); return d.getTime(); };
  const opts = [['Now', null], ['15 min ago', Date.now() - 15 * 6e4], ['30 min ago', Date.now() - 30 * 6e4], ['1 hour ago', Date.now() - 36e5], ['2 hours ago', Date.now() - 72e5]];
  if (now.getHours() >= 11) opts.push(['This morning 8 AM', at(0, 8)]);
  if (now.getHours() >= 15) opts.push(['Today 12 PM', at(0, 12)]);
  opts.push(['Last night 9 PM', at(-1, 21)], ['Yesterday 8 AM', at(-1, 8)]);
  const cur = logWhen ?? Date.now();
  const local = ts => { const d = new Date(ts); return `${dayKey(ts)}T${C.pad(d.getHours())}:${C.pad(d.getMinutes())}`; };
  sheet('When did you take them?', `<div class="qpick">${opts.map(([l, t], i) => `<button data-i="${i}" class="${(t == null && logWhen == null) ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
    <label class="f">Pick a date and time</label><input class="in" type="datetime-local" id="wt" value="${local(cur)}" max="${local(Date.now() + DAY)}">
    <button class="btn" id="wok" style="margin-top:12px">Use this time</button>`, {
    onMount: sh => {
      $('.qpick', sh).onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; logWhen = opts[+b.dataset.i][1]; closeSheet(); drawRows(); dock(); };
      $('#wok').onclick = () => { const t = new Date($('#wt').value).getTime(); if (isFinite(t)) logWhen = Math.abs(t - Date.now()) < 6e4 ? null : t; closeSheet(); drawRows(); dock(); };
    },
  });
}
async function saveLog() {
  const items = Object.entries(qty).filter(([s, q]) => q > 0 && byId(s)).map(([s, q]) => ({ s, q }));
  const prev = { qty, logWhen, activeRoutine };
  await commitLog(items, '', () => { qty = {}; logWhen = null; activeRoutine = null; }, () => { ({ qty, logWhen, activeRoutine } = prev); });
}
// Log a whole routine with one tap. Anything already picked on the list stays picked.
async function logRoutine(id) {
  const r = S.routines.find(x => x.id === id); if (!r) return;
  if (activeRoutine === id) return saveLog(); // its amounts are filled in (and maybe changed): log those
  const items = Object.entries(r.items).filter(([k, n]) => n > 0 && byId(k) && !byId(k).archived).map(([s, q]) => ({ s, q }));
  if (!items.length) return toast('Nothing in this routine is active. Press and hold it to edit it.');
  if (routineDone(r) && logWhen == null && !(await confirmBox(`${r.name} is already logged today`, 'Log it again?', 'Log again'))) return;
  const when = logWhen;
  await commitLog(items, r.name, () => { logWhen = null; }, () => { logWhen = when; }, routineDone(r));
}
let logging = false; // a second tap while a question is open must not log twice
async function commitLog(items, label, after, undo, asked = false) {
  if (!items.length || logging) return;
  logging = true;
  try {
    const ts = logWhen ?? Date.now();
    // Every usual dose for the day is already logged: always ask, however long ago that was.
    const full = items.map(it => byId(it.s)).filter(m => isMed(m.id) && m.times.length && S.logs.filter(l => dayKey(l.ts) === dayKey(ts) && l.items.some(x => x.s === m.id)).length >= m.times.length);
    if (full.length && !asked && !(await confirmBox('Already logged?', `${C.joinNames(full.map(m => m.name))}: every usual dose for ${fmtDay(ts) === 'Today' ? 'today' : fmtDay(ts)} is already logged. Log another?`, 'Log again'))) return;
    const recent = full.length ? [] : items.map(it => { const l = S.logs.find(l => Math.abs(l.ts - ts) < 3600e3 && l.items.some(x => x.s === it.s)); return l ? { s: byId(it.s), l } : null; }).filter(Boolean);
    if (recent.length && !(asked && logWhen == null)) {
      const r = recent[0];
      const ok = await confirmBox('Already logged?', `${r.s.name}${recent.length > 1 ? ` and ${plural(recent.length - 1, 'other')}` : ''} logged at ${fmtTime(r.l.ts)}. Log again?`, 'Log again');
      if (!ok) return;
    }
    const log = { id: C.uid(), ts, items }, stock = items.map(it => [it.s, byId(it.s).stock]);
    S.logs.push(log);
    for (const it of items) { const s = byId(it.s); if (s.stock !== '' && s.stock != null) s.stock = Math.max(0, +s.stock - it.q); }
    save();
    after();
    renderLog();
    toast(`Logged ${label ? label + ' · ' : ''}${countItems(items.map(i => i.s))}${ts < Date.now() - 5 * 6e4 ? ' · ' + fmtDay(ts) + ' ' + fmtTime(ts) : ''}`, 'Undo', () => {
      S.logs = S.logs.filter(l => l.id !== log.id);
      for (const [id, n] of stock) { const s = byId(id); if (s && stockTracked(s)) s.stock = n; }
      save(); undo(); render();
    }, 6000);
  } finally { logging = false; }
}

/* routines */
function applyRoutine(id) {
  if (activeRoutine === id) { qty = {}; activeRoutine = null; renderLog(); return; }
  const r = S.routines.find(x => x.id === id); if (!r) return;
  qty = {};
  for (const [k, n] of Object.entries(r.items)) if (byId(k) && !byId(k).archived) qty[k] = n;
  activeRoutine = id;
  renderLog();
}
async function saveRoutine() {
  const hr = new Date().getHours();
  const guess = hr < 11 ? 'Morning' : hr < 15 ? 'Midday' : hr < 19 ? 'Evening' : 'Bedtime';
  const name = await promptBox('Name this routine', { value: guess, suggestions: ['Morning', 'Midday', 'Evening', 'Bedtime', 'With dinner'].filter(x => x !== guess) });
  if (!name) return;
  S.routines.push({ id: C.uid(), name, items: { ...qty } });
  save(); activeRoutine = S.routines[S.routines.length - 1].id; renderLog();
  toast(`“${name}” saved. Next time, one tap logs it.`);
}
function routinesSheet() {
  sheet('Routines and reminders', S.routines.length
    ? `<p class="muted small" style="margin-top:0">On Today, tap a routine to log all of it. Tap one here to change it.</p><div class="menu">${S.routines.map(r => `<button data-r="${esc(r.id)}"><span class="ic">${ic('repeat')}</span><span><b>${esc(r.name)}</b><small>${esc(Object.entries(r.items).map(([k, n]) => `${byId(k)?.name || 'removed'} ×${fmtNum(n)}`).join(', '))}</small></span></button>`).join('')}</div>
      <div class="card"><h3>Reminders</h3>
        <p class="small muted" style="margin:0 0 6px">Set the times, then add them to your iPhone’s Calendar, which alerts you every day. The calendar shows only the words below, never what you take.</p>
        ${S.routines.map(r => `<div class="rem"><span>${esc(r.name)} supplements</span><input class="in" type="time" data-t="${esc(r.id)}" value="${esc(P.validTime(r.time) ? r.time : '')}" aria-label="Reminder time for ${esc(r.name)}"></div>`).join('')}
        <div id="rem-go"></div></div>`
    : `<div class="empty" style="padding:16px"><p>Pick what you usually take together on Today (for example your morning supplements), then tap <b>Save as routine</b>. After that, one tap logs them all, and you can set a daily reminder here.</p></div>`, {
    onMount: sh => {
      $$('[data-r]', sh).forEach(b => b.onclick = () => manageRoutine(b.dataset.r));
      const go = $('#rem-go', sh); if (!go) return;
      const items = () => S.routines.filter(r => P.validTime(r.time)).map(r => ({ id: r.id, name: `${r.name} supplements`, time: r.time }));
      const draw = () => {
        const it = items();
        if (!it.length) { go.innerHTML = '<p class="tiny muted" style="margin:8px 0 0">Set at least one time.</p>'; return; }
        // The installed app can't hand a file to Calendar, but Safari can: open this same page there with the
        // reminder names and times after the # (that part of an address is never sent to a server).
        const viaSafari = isIOS && standalone();
        go.innerHTML = `${viaSafari ? `<a class="btn" id="rem-add" href="x-safari-${esc(location.origin + location.pathname + P.remindersHash(it))}">Add to Calendar</a>
          <p class="tiny muted" style="margin:8px 0 0">This opens Safari. Tap <b>Add to Calendar</b> there.</p>` : '<button class="btn" id="rem-add">Add to Calendar</button>'}
          <p class="tiny muted" style="margin:6px 0 0">If you change a time later, delete the old event in Calendar, then add it again.</p>
          <button class="link small" id="rem-alt" style="margin-top:6px">Didn’t work? Set it by hand</button>`;
        if (!viaSafari) $('#rem-add').onclick = () => addToCalendar(it);
        $('#rem-alt').onclick = () => dialog('Set it in the Reminders app', `Open Reminders, tap New Reminder and type “${it[0].name}”. Tap the calendar button to set the time to ${P.timeLabel(it[0].time)}, then set Repeat to Daily.`, [{ label: 'OK', value: true }]);
      };
      $$('[data-t]', sh).forEach(i => i.onchange = () => { const r = S.routines.find(x => x.id === i.dataset.t); if (P.validTime(i.value)) r.time = i.value; else delete r.time; save(); draw(); });
      draw();
    },
    onClose: () => { if (tab === 'log') renderLog(); },
  });
}
// Hand the reminders to Calendar. iPhone Safari shows its "Add All" sheet when it opens the file directly.
function addToCalendar(items) {
  const url = URL.createObjectURL(new Blob([P.remindersICS(items)], { type: 'text/calendar;charset=utf-8' }));
  if (isIOS) location.href = url;
  else { const a = document.createElement('a'); a.href = url; a.download = 'supps-reminders.ics'; document.body.appendChild(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
// Opened in Safari from the installed app's "Add to Calendar".
function remindersFromLink() {
  const items = P.parseRemindersHash(location.hash); if (!items) return false;
  sheet('Add your reminders', `<div class="card">${items.map(i => `<div class="kv"><span>${esc(i.name)}</span><span class="bold">${esc(P.timeLabel(i.time))} daily</span></div>`).join('')}</div>
    <p class="small muted" style="margin:0 2px">Tap <b>Add to Calendar</b>, then <b>Add All</b> (or <b>Add</b>). After that you can close Safari and go back to Supps on your Home Screen.</p>`, {
    foot: '<button class="btn" id="rl-add">Add to Calendar</button>',
    onMount: () => { $('#rl-add').onclick = () => addToCalendar(items); },
    onClose: () => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); },
  });
  return true;
}
function manageRoutine(id) {
  const r = S.routines.find(x => x.id === id); if (!r) return;
  const sel = Object.keys(qty).length;
  sheet(r.name, `<div class="card">${Object.entries(r.items).map(([k, n]) => `<div class="kv"><span>${esc(byId(k)?.name || '(removed)')}</span><span class="bold">×${fmtNum(n)}</span></div>`).join('')}</div>
    <button class="btn sec" id="r-up" ${sel ? '' : 'disabled'}>Replace with current selection</button>
    <p class="tiny muted" style="margin:6px 4px 12px">${sel ? `Uses the ${countItems(Object.keys(qty))} selected on the Today screen.` : 'Select amounts on the Today screen first to update this routine.'}</p>
    <button class="btn sec" id="r-rem" style="margin-bottom:8px">${ic('clock')}${P.validTime(r.time) ? `Reminder: ${esc(P.timeLabel(r.time))}` : 'Set a reminder'}</button>
    <div class="row-btns"><button class="btn sec" id="r-ren">Rename</button><button class="btn danger" id="r-del">Delete</button></div>`, {
    onMount: () => {
      $('#r-rem').onclick = routinesSheet;
      $('#r-up').onclick = () => { r.items = { ...qty }; save(); closeSheet(); renderLog(); toast('Routine updated'); };
      $('#r-ren').onclick = async () => { const n = await promptBox('Rename routine', { value: r.name }); if (n) { r.name = n; save(); closeSheet(); render(); } };
      $('#r-del').onclick = async () => { if (await confirmBox(`Delete “${r.name}”?`, 'Your past logs are not affected.', 'Delete', true)) { S.routines = S.routines.filter(x => x !== r); if (activeRoutine === id) activeRoutine = null; save(); closeSheet(); render(); } };
    },
  });
}

/* ================================================================ MEDICATIONS */
const MED_CAUTION = 'This is a short list of published spacing rules, not a full interaction check. No match doesn’t mean it’s safe. Ask your pharmacist or doctor, and don’t change a medication because of this app.';
function renderMeds() {
  const act = activeMeds(), arch = S.meds.filter(m => m.archived).sort((a, b) => a.name.localeCompare(b.name));
  header('Medications', S.meds.length ? `${act.length} active${arch.length ? ` · ${arch.length} archived` : ''}` : '', `<button class="pill med" id="b-addm">${ic('plus')}Add</button>`);
  $('#b-addm').onclick = () => editMed();
  const v = $('#view');
  if (!S.meds.length) {
    v.innerHTML = `<div class="empty"><div class="art med">${ic('pill')}</div><h2>Add your first medication</h2><p>Log medications on Today next to your supplements, and see which supplements to keep hours apart from them.</p><button class="btn med" id="e-addm" style="max-width:320px;margin:0 auto">${ic('plus')}Add a medication</button></div>`;
    $('#e-addm').onclick = () => editMed();
    return;
  }
  const row = m => {
    const dl = daysLeft(m);
    return `<div class="row" data-id="${esc(m.id)}" style="cursor:pointer">${avatar(m)}<div class="main"><div class="nm">${esc(m.name)}</div><div class="sub">${esc([m.strength, `${fmtNum(m.dose || 1)} ${formWord(m.form, m.dose || 1)}`, m.times.length ? m.times.map(P.timeLabel).join(', ') : 'no usual time'].filter(Boolean).join(' · '))}</div></div>
      <div class="small muted" style="text-align:right;flex:none;padding-right:6px">${stockTracked(m) ? `${fmtNum(+m.stock)} left${dl != null ? `<br><span style="${dl <= 7 ? 'color:var(--warn);font-weight:700' : ''}">~${dl} days</span>` : ''}` : ''}</div></div>`;
  };
  const rules = P.medRules(S), without = act.filter(m => !rules.some(x => x.med === m));
  v.innerHTML = `${backupBanner()}<div class="list med" id="ml">${act.map(row).join('')}</div>
    ${arch.length ? `<details class="more" style="margin-top:12px"><summary>Archived (${arch.length})</summary><div class="list med" id="ml2">${arch.map(row).join('')}</div></details>` : ''}
    ${act.length ? `<div class="sec-h"><span>Spacing from your supplements</span></div>
    ${rules.map(x => `<div class="card spc ${x.rule.ask ? 'ask' : ''}"><b>${esc(x.med.name)} and ${esc(C.joinNames(x.keys))}</b>
      <p>${esc(P.ruleText(x.rule))}</p><p class="tiny muted">In your ${esc(C.joinNames(x.supps.map(s => s.name)))} · <a href="${esc(x.rule.src[1])}" target="_blank" rel="noopener noreferrer">${esc(x.rule.src[0])}</a></p></div>`).join('')}
    ${without.length ? `<div class="card small">Supps has no spacing rule for <b>${esc(C.joinNames(without.map(m => m.name)))}</b> with your supplements. That doesn’t mean there is no interaction: ask your pharmacist.</div>` : ''}
    <p class="tiny muted" style="margin:4px 2px 0">${MED_CAUTION}</p>` : ''}`;
  bindBanner();
  $$('.row[data-id]', v).forEach(r => r.onclick = () => editMed(byId(r.dataset.id)));
}
function editMed(m) {
  const row = t => `<div class="rem"><span>Usual time</span><input class="in" type="time" data-mt value="${esc(t)}" aria-label="Usual time"></div>`;
  const form = m ? m.form : 'tablet';
  sheet(m ? 'Edit medication' : 'Add a medication', `<label class="f">Name</label><input class="in" id="m-name" list="mednames" value="${esc(m ? m.name : '')}" placeholder="as printed on the bottle" autocomplete="off" autocapitalize="words">
    <datalist id="mednames">${P.MED_NAMES.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="grid2"><div><label class="f">Strength of one</label><input class="in" id="m-str" value="${esc(m ? m.strength : '')}" placeholder="e.g. 50 mcg" autocomplete="off" autocapitalize="off"></div>
      <div><label class="f">Form</label><select class="in" id="m-form">${C.MED_FORMS.map(f => `<option value="${f}" ${f === form ? 'selected' : ''}>${esc(formWord(f, 1))}</option>`).join('')}</select></div>
      <div><label class="f">Usual amount</label><input class="in" id="m-dose" inputmode="decimal" value="${esc(m ? m.dose : 1)}"></div>
      <div><label class="f">In bottle</label><input class="in" id="m-stock" inputmode="decimal" value="${esc(m ? m.stock : '')}" placeholder="optional"></div></div>
    <div id="m-times" style="margin-top:10px">${(m && m.times.length ? m.times : ['']).map(row).join('')}</div>
    <button class="link small" id="m-more">Add another time</button>
    <label class="f">Notes</label><input class="in" id="m-notes" value="${esc(m ? m.notes : '')}" placeholder="e.g. prescribed by, take with food" autocomplete="off">
    <p class="tiny muted" style="margin:10px 2px 0">Copy the amounts from your prescription. They stay on this phone and are included in your backups and the reports you share.</p>
    ${m ? `<div class="row-btns" style="margin-top:14px"><button class="btn sec sm" id="m-arch">${m.archived ? 'Unarchive' : 'Archive'}</button><button class="btn danger sm" id="m-del">Delete</button></div>` : ''}`, {
    foot: `<button class="btn med" id="m-save">${m ? 'Save changes' : 'Save medication'}</button>`,
    onMount: sh => {
      $('#m-more').onclick = () => $('#m-times').insertAdjacentHTML('beforeend', row(''));
      $('#m-save').onclick = () => {
        const name = $('#m-name').value.trim(); if (!name) { $('#m-name').focus(); return toast('Type the medication’s name'); }
        const num = sel => parseFloat($(sel).value.replace(',', '.')), dose = num('#m-dose'), stock = num('#m-stock');
        if (!(dose > 0)) { $('#m-dose').focus(); return toast('The usual amount needs to be a number above 0'); }
        const obj = { name, strength: $('#m-str').value.trim(), form: $('#m-form').value, dose, stock: stock >= 0 ? stock : '', notes: $('#m-notes').value.trim(), times: [...new Set($$('[data-mt]', sh).map(i => i.value).filter(P.validTime))].sort() };
        if (!m || String(obj.stock) !== String(m.stock ?? '')) obj.stockAt = Date.now();
        // A new strength mustn't rewrite what past entries say was taken.
        if (m && (obj.strength !== m.strength) && m.strength && S.logs.some(l => l.items.some(i => i.s === m.id))) m.past = [...(m.past || []), { until: Date.now(), strength: m.strength }];
        if (m) Object.assign(m, obj); else S.meds.push({ id: C.uid(), created: Date.now(), ...obj });
        save(); closeSheet(); render(); toast(m ? 'Saved ✓' : `${name} added ✓`);
      };
      if (m) {
        $('#m-arch').onclick = () => { m.archived = !m.archived; delete qty[m.id]; save(); closeSheet(); render(); toast(m.archived ? `${m.name} archived. History kept; hidden from Today.` : `${m.name} restored`); };
        $('#m-del').onclick = () => deleteSupp(m);
      }
    },
  });
}

/* banners */
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function installBanner() {
  if (!isIOS || standalone() || S.settings.hideInstall) return '';
  return `<div class="banner" id="bn-inst"><span class="bi" style="color:var(--acc)">${ic('share')}</span><div><b>Install first:</b> tap <b>Share</b> (on iOS 26 it’s under <b>•••</b>), then <b>Add to Home Screen</b>. Safari and the installed app keep separate data.</div><button class="x" data-x="hideInstall" aria-label="Dismiss">×</button></div>`;
}
function backupBanner() {
  const last = S.settings.lastBackup || 0, snooze = S.settings.backupSnooze || 0;
  if (S.demo || S.logs.length < 5 || Date.now() - last < 30 * DAY || Date.now() < snooze) return '';
  return `<div class="banner warn" id="bn-bak"><span class="bi">${ic('save')}</span><div><b>${last ? `Last backup ${esc(fmtDay(last))}.` : 'No backup yet.'}</b> <button class="link" id="bk-now">Back up now</button></div><button class="x" data-x="backupSnooze" aria-label="Remind me later">×</button></div>`;
}
function demoBanner() {
  if (!C.hasSampleData(S)) return '';
  return `<div class="banner demo" id="bn-demo"><span class="bi">${ic('info')}</span><div><b>You're seeing sample data.</b> <button class="link" id="dm-rm">Remove sample data</button></div></div>`;
}
const banners = () => installBanner() + (demoBanner() || backupBanner());
async function removeSample(skipConfirm) {
  const n = C.sampleCounts(S);
  const parts = [n.supps && plural(n.supps, 'supplement'), n.logs && plural(n.logs, 'log entry', 'log entries'), n.checkins && plural(n.checkins, 'check-in'), n.routines && plural(n.routines, 'routine')].filter(Boolean);
  if (!skipConfirm && !(await confirmBox('Remove sample data?', `This removes the sample's ${parts.join(', ')}. Anything you added yourself stays.`, 'Remove sample data', true))) return false;
  await store.copyBefore(S, 'Before removing sample data');
  const { S: out, removed } = C.removeSampleData(S);
  S = out;
  for (const id of removed) { delete qty[id]; store.photos.del(id); store.photos.del(id + ':front'); store.photos.del(id + ':facts2'); }
  activeRoutine = null; orderCache = null;
  save(); closeSheet(); render(); toast('Sample data removed');
  return true;
}
function bindBanner() {
  $$('.banner [data-x]').forEach(b => b.onclick = () => { const k = b.dataset.x; S.settings[k] = k === 'backupSnooze' ? Date.now() + 14 * DAY : true; save(); b.closest('.banner').remove(); });
  if ($('#bk-now')) $('#bk-now').onclick = exportBackup;
  if ($('#dm-rm')) $('#dm-rm').onclick = () => removeSample();
}

/* ================================================================ CHECK-IN */
function openCheckin(existing) {
  const c = existing ? { ...existing } : { ts: Date.now() };
  const ms = C.metricsOf(S);
  const local = ts => { const d = new Date(ts); return `${dayKey(ts)}T${C.pad(d.getHours())}:${C.pad(d.getMinutes())}`; };
  sheet(existing ? 'Edit check-in' : 'How do you feel?', `
    <p class="tiny muted" style="margin:0 0 4px">1 = poor, 5 = great${ms.some(m => m.low) ? `. For ${esc(ms.filter(m => m.low).map(m => m.l).join(', '))}: 1 = none, 5 = severe` : ''}. Skip any you like.</p>
    ${ms.map(m => `<div class="srow"><span class="sl">${esc(m.l)}${m.low ? '<small>lower is better</small>' : ''}</span><div class="scale" data-k="${esc(m.k)}">${[1, 2, 3, 4, 5].map(n => `<button class="${c[m.k] === n ? 'on' : ''}" data-n="${n}" aria-label="${esc(m.l)} ${n}">${n}</button>`).join('')}</div></div>`).join('')}
    <label class="f">Notes or symptoms</label><textarea class="in" id="cn" rows="2" placeholder="e.g. headache after lunch, slept 6 hours">${esc(c.note || '')}</textarea>
    <label class="f">When</label><input class="in" type="datetime-local" id="ct" value="${local(c.ts)}">
    <div style="display:flex;justify-content:space-between;margin-top:10px">${existing ? `<button class="btn danger sm" id="cdel">${ic('trash')}Delete</button>` : '<span></span>'}<button class="link" id="cm">Change what you rate</button></div>`, {
    foot: `<button class="btn" id="cs">${existing ? 'Save changes' : 'Save check-in'}</button>`,
    onMount: sh => {
      $$('.scale', sh).forEach(sc => sc.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        const k = sc.dataset.k, n = +b.dataset.n;
        c[k] = c[k] === n ? undefined : n;
        $$('button', sc).forEach(x => x.classList.toggle('on', +x.dataset.n === c[k]));
      });
      $('#cs').onclick = () => {
        c.note = $('#cn').value.trim() || undefined;
        c.ts = new Date($('#ct').value).getTime() || Date.now();
        if (!ms.some(m => c[m.k]) && !c.note) return toast('Pick at least one rating or write a note');
        if (existing) Object.assign(existing, c); else S.checkins.push({ id: C.uid(), ...c });
        save(); closeSheet(); render(); toast(existing ? 'Check-in updated' : 'Check-in saved ✓');
      };
      if ($('#cdel')) $('#cdel').onclick = async () => { if (await confirmBox('Delete this check-in?', '', 'Delete', true)) { S.checkins = S.checkins.filter(x => x !== existing); save(); closeSheet(); render(); } };
      $('#cm').onclick = editMetrics;
    },
  });
}
function editMetrics() {
  const ms = C.metricsOf(S);
  sheet('What you rate', `<p class="muted small" style="margin-top:0">One per line. Add <b>*</b> after a name if lower is better (like pain). Old ratings stay saved.</p>
    <textarea class="in" id="mt" rows="7">${esc(ms.map(m => m.l + (m.low ? ' *' : '')).join('\n'))}</textarea>
    <p class="tiny muted">Ideas: Headache *, Anxiety *, Joint pain *, Focus, Bloating *, Skin, Libido.</p>`, {
    foot: '<button class="btn" id="msave">Save</button>',
    onMount: () => {
      $('#msave').onclick = () => {
        const lines = $('#mt').value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 12);
        if (!lines.length) return toast('Add at least one');
        const used = new Set();
        S.settings.metrics = lines.map(l => {
          const low = /\*\s*$/.test(l), label = l.replace(/\s*\*\s*$/, '').trim();
          const old = ms.find(m => m.l.toLowerCase() === label.toLowerCase());
          let k = old ? old.k : label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'm';
          while (used.has(k)) k += '_';
          used.add(k);
          return { k, l: label, ...(low ? { low: true } : {}) };
        });
        save(); closeSheet(); toast('Saved'); openCheckin();
      };
    },
  });
}

/* ================================================================ STATS */
const RANGES = [[7, '7D'], [30, '30D'], [90, '90D'], [365, '1Y'], [0, 'All']];
function renderStats() {
  const st = C.computeStats(S, { days: statDays });
  header('Stats', S.logs.length ? `${C.fmtDate(st.from, { year: false })} – ${C.fmtDate(st.to, { year: false })} · ${plural(st.N, 'day')}` : '', `<button class="pill acc" id="b-share">${ic('share')}Share</button>`);
  $('#b-share').onclick = () => openShare();
  const v = $('#view');
  if (!S.logs.length) { v.innerHTML = `<div class="empty"><div class="art">${ic('stats')}</div><h2>No data yet</h2><p>Log your supplements for a few days and your daily averages show up here.</p></div>`; return; }
  const ins = C.insights(S, st);
  const ul = ins.filter(x => x.kind === 'ul'), ov = ins.filter(x => x.kind === 'overlap');
  const avgUnits = st.unitsPerDay.reduce((a, b) => a + b, 0) / st.N;
  const ings = st.ings;
  v.innerHTML = demoBanner() + `
    <div class="seg" role="tablist">${RANGES.map(([d, l]) => `<button data-r="${d}" class="${d === statDays ? 'on' : ''}" role="tab" aria-selected="${d === statDays}">${l}</button>`).join('')}</div>
    <div class="kpis">
      <div class="kpi"><b>${st.daysLogged}<span style="display:inline;font-size:13px;color:var(--muted)">/${st.N}</span></b><span>days logged</span></div>
      <div class="kpi"><b>${Math.round(st.daysLogged / st.N * 100)}%</b><span>consistency</span></div>
      <div class="kpi"><b>${fmtNum(avgUnits, 1)}</b><span>units a day</span></div>
      <div class="kpi"><b>${st.streak}</b><span>day streak</span></div>
    </div>
    ${ul.length ? `<div class="notice"><b>Above the adult upper limit</b><ul>${ul.map(x => `<li>${esc(x.text)}</li>`).join('')}</ul><div class="tiny" style="margin-top:6px">From supplements alone (food not counted). Worth reviewing with your provider.</div></div>` : ''}
    <div class="card"><h3><span>Ingredients · average per day</span><span class="tiny">% Daily Value</span></h3>
      ${ings.map(i => {
        const pct = i.dvPct;
        return `<div class="ing" data-k="${esc(i.k)}"><div class="n">${esc(i.key)}${i.overUL ? '<span class="flag">UL</span>' : ''}</div><div class="v">${esc(C.fmtAmount(i.avg, i.unit))}</div>
          ${pct != null ? `<div class="bar"><i class="${i.overUL ? 'over' : ''}" style="width:${Math.max(2, Math.min(100, pct))}%"></i></div><div class="p">${fmtNum(pct, 0)}%</div>` : `<div class="p">–</div><div class="nb">${i.daysTaken} of ${st.N} days · no Daily Value</div>`}</div>`;
      }).join('') || '<p class="muted small">Your supplements have no ingredient amounts yet. Add them in the Supps tab.</p>'}
      <p class="tiny muted" style="margin:8px 0 0">Average over all ${plural(st.N, 'day')}. Bar fills at 100% of the Daily Value. Tap an ingredient for details.</p>
    </div>
    ${ov.length ? `<div class="card"><h3>From more than one product</h3>${ov.map(x => `<div class="small" style="padding:3px 0">${esc(x.text)}</div>`).join('')}</div>` : ''}
    <div class="card"><h3><span>By supplement</span><span class="tiny">days taken</span></h3>
      ${st.supps.map(su => { const s = byId(su.sid); if (!s) return ''; return `<div class="adh"><span><b style="font-weight:620">${esc(s.name)}</b></span><span class="r">${su.daysTaken}/${st.N} · ${fmtNum(su.avgOnDays, 1)} ${esc(formWord(s.form, su.avgOnDays))}${su.typicalMin != null ? ` · ~${C.fmtClock(Math.round(su.typicalMin / 30) * 30)}` : ''}</span><div class="bar"><i style="width:${Math.round(su.adherence * 100)}%"></i></div></div>`; }).join('')}
    </div>
    ${st.meds.length ? `<div class="card med"><h3><span>Medications</span><span class="tiny">days logged</span></h3>
      ${st.meds.map(x => { const m = byId(x.sid); return `<div class="adh"><span><b style="font-weight:620">${esc(m.name)}</b></span><span class="r">${x.daysTaken}/${st.N} · ${plural(x.doses, 'dose')}</span><div class="bar"><i style="width:${Math.round(x.daysTaken / st.N * 100)}%"></i></div></div>`; }).join('')}</div>` : ''}
    <div class="card"><h3>Supplement units per day</h3>${barChart(st.unitsPerDay, { labels: [C.fmtDate(st.from, { year: false }), 'Today'] })}</div>
    ${feelCard(st)}`;
  $$('[data-r]', v).forEach(b => b.onclick = () => { statDays = +b.dataset.r; renderStats(); });
  bindBanner();
  $$('.ing[data-k]', v).forEach(r => r.onclick = () => ingDetail(st, st.ings.find(i => i.k === r.dataset.k)));
  if ($('#b-cmp')) $('#b-cmp').onclick = () => compareSheet(st);
  if ($('#b-feel2')) $('#b-feel2').onclick = () => openCheckin();
}
function feelCard(st) {
  const ms = C.metricsOf(S);
  if (!st.checks.length) return `<div class="card"><h3>How you feel</h3><p class="small muted" style="margin:0 0 10px">Rate energy, mood, sleep and more with <b>Feel</b> on the Today screen. Over time you can see how you felt alongside what you took.</p><button class="btn sec sm" id="b-feel2">${ic('smile')}Add a check-in</button></div>`;
  const rows = ms.map(m => {
    const d = C.dailyMetric(st.checks, st.days, m.k), xs = d.filter(x => x != null);
    if (!xs.length) return '';
    return `<div class="ck"><span>${esc(m.l)}</span>${sparkline(d)}<b>${fmtNum(xs.reduce((a, b) => a + b, 0) / xs.length, 1)}</b></div>`;
  }).join('');
  return `<div class="card"><h3><span>How you feel</span><span class="tiny">average of 1–5 · ${plural(st.checks.length, 'check-in')}</span></h3>${rows}
    <button class="btn sec sm" id="b-cmp" style="margin-top:8px">Compare with what you took</button></div>`;
}
function ingDetail(st, i) {
  const r = NUTRIENTS[i.key], base = r && i.fam === 'mass' ? (u => u * (C.inUnit(1, r.unit) ? 1 / C.inUnit(1, r.unit) : 1)) : null;
  const dvBase = r && r.dv && i.fam === 'mass' ? r.dv / C.inUnit(1, r.unit) : null;
  const ulBase = r && r.ul && i.fam === 'mass' ? r.ul / C.inUnit(1, r.unit) : null;
  const names = [...new Set(st.logs.flatMap(l => l.items.map(it => byId(it.s)).filter(Boolean)).flatMap(s => { const l = C.ingList(s), comp = C.compoundRows(l); return l.filter(x => C.ingKey(x, comp) === i.key).map(x => x.name); }))];
  void base;
  sheet(i.key, `
    <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      <div class="kpi"><b style="font-size:17px">${esc(C.fmtAmount(i.avg, i.unit))}</b><span>average a day</span></div>
      <div class="kpi"><b style="font-size:17px">${esc(C.fmtAmount(i.avgTaken, i.unit))}</b><span>on days taken (${i.daysTaken})</span></div>
      <div class="kpi"><b style="font-size:17px">${esc(C.fmtAmount(i.max, i.unit))}</b><span>highest day${i.maxDay ? ` (${esc(C.fmtDate(C.parseDayKey(i.maxDay), { year: false }))})` : ''}</span></div>
    </div>
    <div class="card"><h3><span>Per day</span><span class="tiny">${dvBase ? '- - Daily Value' : ''}${ulBase ? ' · orange = upper limit' : ''}</span></h3>${barChart(i.perDay, { labels: [C.fmtDate(st.from, { year: false }), 'Today'], ref: dvBase, ul: ulBase, warnAbove: ulBase })}</div>
    <div class="card"><h3>Reference for adults</h3>
      ${r ? `<div class="kv"><span>Daily Value (DV)</span><span>${r.dv ? `${fmtNum(r.dv)} ${esc(r.unit)}${i.dvPct != null ? ` · you average ${fmtNum(i.dvPct, 0)}%` : ''}` : 'none'}</span></div>
      <div class="kv"><span>Upper limit (UL)</span><span>${r.ul ? `${fmtNum(r.ul)} ${esc(r.unit)}${i.ulPct != null ? ` · highest day ${fmtNum(i.ulPct, 0)}%` : ''}` : 'none set'}</span></div>
      ${i.overUL ? `<div class="kv"><span>Days above UL</span><span style="color:var(--warn);font-weight:700">${i.ulDays} of ${st.N}</span></div>` : ''}
      ${r.ulNote ? `<p class="tiny muted" style="margin:8px 0 0">${esc(r.ulNote)}</p>` : ''}` : '<p class="small muted" style="margin:0">No official daily value or upper limit for this ingredient.</p>'}
      <p class="tiny muted" style="margin:8px 0 0">${esc(C.REF_SOURCE)} Counts supplements only, not food.</p></div>
    <div class="card"><h3>Where it comes from</h3>${i.sources.map(x => `<div class="src"><span>${esc(byId(x.sid)?.name || '(removed)')}</span><span class="muted">${fmtNum(x.pct, 0)}%</span><div class="bar"><i style="width:${x.pct}%"></i></div></div>`).join('')}
      ${names.length ? `<p class="tiny muted" style="margin:8px 0 0">On labels as: ${esc(names.join('; '))}</p>` : ''}</div>`);
}
function compareSheet(st) {
  const rows = C.compareMetrics(S, st);
  const fmtRow = r => `<div class="kv"><span><b>${esc(r.name)}</b><br><span class="small muted">${esc(r.metric.l)} · ${r.type === 'with' ? 'days taken vs. not' : `3 weeks after vs. before starting (${esc(C.fmtDate(r.since, { year: false }))})`}</span></span>
    <span style="white-space:nowrap"><b style="color:${r.d > 0.05 ? 'var(--good)' : r.d < -0.05 ? 'var(--warn)' : 'inherit'}">${fmtNum(r.a, 1)}</b> vs ${fmtNum(r.b, 1)}<br><span class="tiny muted">${r.na} vs ${r.nb} ratings</span></span></div>`;
  sheet('Compare', `<p class="small muted" style="margin-top:0">Average rating on days you took each supplement vs. days you didn't, and before vs. after you started one. Needs at least 3 ratings on each side. This shows patterns, not cause and effect: sleep, stress, food and other changes matter too.</p>
    <div class="card">${rows.slice(0, 30).map(fmtRow).join('') || '<p class="small muted" style="margin:0">Not enough check-ins yet. Keep rating how you feel and check back in a week or two.</p>'}</div>`);
}

/* ---------- entries (logs + check-ins) for a day, shared by Today and History ---------- */
function dayEvents(k) {
  return [...S.logs.filter(l => dayKey(l.ts) === k).map(l => ({ t: 'l', ts: l.ts, l })), ...S.checkins.filter(c => dayKey(c.ts) === k).map(c => ({ t: 'c', ts: c.ts, c }))].sort((a, b) => a.ts - b.ts);
}
function entryHtml(e) {
  const ms = C.metricsOf(S), pen = `<span class="chev" aria-hidden="true">${ic('edit')}</span>`;
  return e.t === 'l'
    ? `<div class="entry" role="button" tabindex="0" data-log="${esc(e.l.id)}" aria-label="Edit or delete the ${esc(fmtTime(e.ts))} entry"><div class="t">${esc(fmtTime(e.ts))}</div><div class="d">${e.l.items.map(i => `<span class="tag ${isMed(i.s) ? 'med' : ''}">${esc(byId(i.s)?.name || '(removed)')} ×${fmtNum(i.q)}</span>`).join('')}${e.l.note ? `<div class="small muted" style="margin-top:2px">${esc(e.l.note)}</div>` : ''}</div>${pen}</div>`
    : `<div class="entry" role="button" tabindex="0" data-ck="${esc(e.c.id)}" aria-label="Edit or delete the ${esc(fmtTime(e.ts))} check-in"><div class="t">${esc(fmtTime(e.ts))}</div><div class="d">${ms.filter(m => e.c[m.k]).map(m => `<span class="tag feel">${esc(m.l)} ${e.c[m.k]}</span>`).join('')}${e.c.note ? `<div class="small muted" style="margin-top:2px">${esc(e.c.note)}</div>` : ''}</div>${pen}</div>`;
}
function bindEntries(root) {
  $$('[data-log]', root).forEach(r => r.onclick = () => editLog(S.logs.find(l => l.id === r.dataset.log)));
  $$('[data-ck]', root).forEach(r => r.onclick = () => openCheckin(S.checkins.find(c => c.id === r.dataset.ck)));
}

/* ================================================================ HISTORY */
function renderHistory() {
  const now = new Date();
  if (!calMonth) calMonth = { y: now.getFullYear(), m: now.getMonth() };
  if (!selDay) selDay = dayKey(Date.now());
  header('History', `${plural(S.logs.length, 'log')} · ${plural(S.checkins.length, 'check-in')}`, `<button class="pill" id="b-share2">${ic('share')}Export</button>`);
  $('#b-share2').onclick = () => openShare();
  const v = $('#view');
  const units = {}, feel = {};
  for (const l of S.logs) { const k = dayKey(l.ts); units[k] = (units[k] || 0) + C.logUnits(l); }
  for (const c of S.checkins) feel[dayKey(c.ts)] = true;
  const vals = Object.values(units).sort((a, b) => a - b), med = vals.length ? vals[Math.floor(vals.length / 2)] : 1;
  const first = new Date(calMonth.y, calMonth.m, 1), startDow = first.getDay(), dim = new Date(calMonth.y, calMonth.m + 1, 0).getDate();
  const todayK = dayKey(Date.now());
  let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<div class="dn">${d}</div>`).join('');
  for (let i = 0; i < startDow; i++) cells += '<button class="out" tabindex="-1" aria-hidden="true"></button>';
  for (let d = 1; d <= dim; d++) {
    const k = `${calMonth.y}-${C.pad(calMonth.m + 1)}-${C.pad(d)}`, u = units[k] || 0;
    const lvl = u ? (u >= med ? 'l2' : 'l1') : '';
    cells += `<button data-day="${k}" class="${k === todayK ? 'today' : ''} ${k === selDay ? 'selday' : ''} ${k > todayK ? 'future' : ''}" aria-label="${k}${u ? `, ${u} units` : ''}">${d}<span class="ds"><span class="d ${lvl}"></span>${feel[k] ? '<span class="c"></span>' : ''}</span></button>`;
  }
  const mName = first.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const dayTs = C.parseDayKey(selDay);
  const ev = dayEvents(selDay);
  const dayLogs = ev.filter(e => e.t === 'l').map(e => e.l);
  const ms = C.metricsOf(S);
  v.innerHTML = `
    <div class="card" style="padding:10px 10px 8px"><div class="cal-h"><button class="ibtn" id="cm-p" aria-label="Previous month" style="box-shadow:none;background:var(--fill)">${ic('left')}</button><b>${esc(mName)}</b><button class="ibtn" id="cm-n" aria-label="Next month" style="box-shadow:none;background:var(--fill)">${ic('right')}</button></div>
      <div class="cal" id="cal">${cells}</div><div class="cal-k"><span><i class="kd"></i>supplements logged</span><span><i class="kc"></i>check-in</span></div></div>
    <div class="sec-h"><span style="color:var(--ink);font-size:17px">${esc(fmtDay(dayTs) === 'Today' || fmtDay(dayTs) === 'Yesterday' ? fmtDay(dayTs) + ', ' + C.fmtDate(dayTs, { year: false }) : longDate(dayTs))}</span>
      <span>${dayLogs.length ? plural(dayLogs.reduce((a, l) => a + C.logUnits(l), 0), 'unit') : ''}</span></div>
    ${ev.length ? `<div class="list">${ev.map(entryHtml).join('')}</div><p class="tiny muted" style="margin:6px 4px 0">Tap an entry to edit or delete it.</p>`
      : `<div class="card small muted" style="text-align:center">Nothing logged ${selDay === todayK ? 'today yet' : 'this day'}.</div>`}
    <div class="row-btns" style="margin-top:10px">${selDay <= todayK ? `<button class="btn sec sm" id="h-add">${ic('plus')}Log for this day</button>` : ''}<button class="btn sec sm" id="h-feel">${ic('smile')}Check-in</button></div>
    ${dayLogs.length ? `<details class="more" style="margin-top:10px"><summary>Ingredient totals for this day</summary><div class="card" id="h-tot"></div></details>` : ''}`;
  $('#cm-p').onclick = () => { calMonth = calMonth.m ? { y: calMonth.y, m: calMonth.m - 1 } : { y: calMonth.y - 1, m: 11 }; renderHistory(); };
  $('#cm-n').onclick = () => { calMonth = calMonth.m < 11 ? { y: calMonth.y, m: calMonth.m + 1 } : { y: calMonth.y + 1, m: 0 }; renderHistory(); };
  $('#cal').onclick = e => { const b = e.target.closest('[data-day]'); if (b) { selDay = b.dataset.day; renderHistory(); } };
  bindEntries(v);
  if ($('#h-add')) $('#h-add').onclick = () => {
    if (selDay !== todayK) { const d = new Date(dayTs), n = new Date(); d.setHours(n.getHours(), n.getMinutes(), 0, 0); logWhen = d.getTime(); }
    go('log'); if (logWhen) toast(`Logging for ${fmtDay(logWhen)}. Change the time with the clock button.`);
  };
  $('#h-feel').onclick = () => { const d = new Date(dayTs), n = new Date(); d.setHours(n.getHours(), n.getMinutes(), 0, 0); openCheckin(null); if (selDay !== todayK) { const ct = $('#ct'); if (ct) ct.value = `${selDay}T${C.pad(d.getHours())}:${C.pad(d.getMinutes())}`; } };
  const det = $('details.more', v);
  if (det) det.ontoggle = () => {
    if (!det.open) return;
    const st = C.computeStats({ ...S, logs: dayLogs }, { days: 1, now: dayTs + DAY / 2 });
    $('#h-tot').innerHTML = st.ings.map(i => `<div class="kv"><span>${esc(i.key)}${i.overUL ? '<span class="flag">UL</span>' : ''}</span><span><b>${esc(C.fmtAmount(i.total, i.unit))}</b>${i.dvPct != null ? ` <span class="muted small">${fmtNum(i.dvPct, 0)}%</span>` : ''}</span></div>`).join('') || '<span class="muted small">No ingredient data.</span>';
  };
}
const stockTracked = s => !!s && s.stock !== '' && s.stock != null;
// Keep the bottle count in step when an entry is changed or deleted, unless the count was re-entered after the entry was logged.
function adjustStock(sid, delta, l) {
  const s = byId(sid);
  if (!stockTracked(s) || !delta) return;
  const made = C.idTime(l && l.id);
  if (made && s.stockAt && made < s.stockAt) return;
  s.stock = Math.max(0, Math.round((+s.stock + delta) * 100) / 100);
}
async function deleteLog(l) {
  if (!(await confirmBox('Delete this entry?', `${fmtDay(l.ts)} ${fmtTime(l.ts)}: ${l.items.map(i => `${byId(i.s)?.name || '(removed)'} ×${fmtNum(i.q)}`).join(', ')}`, 'Delete', true))) return false;
  S.logs = S.logs.filter(x => x !== l);
  for (const it of l.items) adjustStock(it.s, it.q, l);
  save(); closeSheet(); render();
  toast('Entry deleted', 'Undo', () => { S.logs.push(l); for (const it of l.items) adjustStock(it.s, -it.q, l); save(); render(); }, 5000);
  return true;
}
function editLog(l) {
  if (!l) return;
  const q = Object.fromEntries(l.items.map(i => [i.s, i.q]));
  const local = ts => { const d = new Date(ts); return `${dayKey(ts)}T${C.pad(d.getHours())}:${C.pad(d.getMinutes())}`; };
  const draw = () => Object.keys(q).map(id => { const s = byId(id); const n = q[id] || 0;
    return `<div class="row ${n ? 'sel' : ''} ${isMed(id) ? 'med' : ''}" data-id="${esc(id)}">${s ? avatar(s) : '<div class="av">?</div>'}<div class="main"><div class="nm">${esc(s?.name || '(removed)')}</div></div><div class="step"><button class="minus" data-d="-1" aria-label="less">−</button><span class="q">${fmtNum(n)}</span><button class="plus" data-d="1" aria-label="more">+</button></div></div>`; }).join('');
  const others = () => [...active(), ...activeMeds()].filter(s => !(s.id in q));
  sheet('Edit entry', `<label class="f">When</label><input class="in" type="datetime-local" id="et" value="${local(l.ts)}">
    <label class="f">What you took</label><div class="list" id="el">${draw()}</div>
    ${others().length ? `<select class="in" id="eadd" style="margin-top:8px"><option value="">＋ Add something else…</option>${others().map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>` : ''}
    <label class="f">Note</label><input class="in" id="en" value="${esc(l.note || '')}" placeholder="optional, e.g. with breakfast">
    <button class="btn danger sm" id="ed" style="margin-top:16px;width:100%">${ic('trash')}Delete this entry</button>`, {
    foot: '<button class="btn" id="es">Save changes</button>',
    onMount: () => {
      $('#el').onclick = e => { const b = e.target.closest('[data-d]'); if (!b) return; const row = b.closest('.row'), id = row.dataset.id; q[id] = Math.max(0, (q[id] || 0) + +b.dataset.d); row.classList.toggle('sel', !!q[id]); $('.q', row).textContent = fmtNum(q[id]); };
      if ($('#eadd')) $('#eadd').onchange = e => { const id = e.target.value; if (!id) return; q[id] = 1; $('#el').innerHTML = draw(); e.target.querySelector(`option[value="${CSS.escape(id)}"]`).remove(); e.target.value = ''; };
      $('#es').onclick = () => {
        const items = Object.entries(q).filter(([, n]) => n > 0).map(([s, n]) => ({ s, q: n }));
        if (!items.length) return deleteLog(l);
        const before = Object.fromEntries(l.items.map(i => [i.s, i.q]));
        for (const id of new Set([...Object.keys(before), ...items.map(i => i.s)])) adjustStock(id, (before[id] || 0) - ((items.find(i => i.s === id) || {}).q || 0), l);
        l.items = items; l.ts = new Date($('#et').value).getTime() || l.ts; l.note = $('#en').value.trim() || undefined;
        save(); closeSheet(); render(); toast('Entry updated');
      };
      $('#ed').onclick = () => deleteLog(l);
    },
  });
}

/* ================================================================ SUPPS */
function renderSupps() {
  header('Supplements', S.supps.length ? `${active().length} active${S.supps.length > active().length ? ` · ${S.supps.length - active().length} archived` : ''}` : '', `<button class="pill acc" id="b-add">${ic('plus')}Add</button>`);
  $('#b-add').onclick = () => openAdd();
  const v = $('#view');
  if (!S.supps.length) {
    v.innerHTML = `<div class="empty"><div class="art">${ic('camera')}</div><h2>Add your first supplement</h2><p>Photograph the Supplement Facts panel and the ingredients fill in automatically. You check them before saving.</p><button class="btn" id="e-add2" style="max-width:320px;margin:0 auto">${ic('camera')}Add a supplement</button></div>`;
    $('#e-add2').onclick = () => openAdd();
    return;
  }
  const row = s => {
    const dl = daysLeft(s), n = C.ingList(s).length;
    return `<div class="row" data-id="${esc(s.id)}" style="cursor:pointer">${avatar(s)}<div class="main"><div class="nm">${esc(s.name)}</div><div class="sub">${esc([s.brand, n ? plural(n, 'ingredient') : 'no ingredients yet', `${fmtNum(s.servingSize)} ${formWord(s.form, s.servingSize)}/serving`].filter(Boolean).join(' · '))}</div></div>
      <div class="small muted" style="text-align:right;flex:none;padding-right:6px">${s.stock !== '' && s.stock != null ? `${fmtNum(+s.stock)} left${dl != null ? `<br><span class="${dl <= 7 ? 'bold' : ''}" style="${dl <= 7 ? 'color:var(--warn)' : ''}">~${dl} days</span>` : ''}` : ''}</div></div>`;
  };
  const act = active().sort((a, b) => a.name.localeCompare(b.name)), arch = S.supps.filter(s => s.archived).sort((a, b) => a.name.localeCompare(b.name));
  v.innerHTML = (demoBanner() || backupBanner()) + `<div class="list" id="sl">${act.map(row).join('')}</div>
    ${arch.length ? `<details class="more" style="margin-top:12px"><summary>Archived (${arch.length})</summary><div class="list" id="sl2">${arch.map(row).join('')}</div></details>` : ''}
    <div class="menu" style="margin-top:14px"><button id="s-rt"><span class="ic">${ic('repeat')}</span><span><b>Routines and reminders</b><small>${S.routines.length ? esc(S.routines.map(r => r.name + (P.validTime(r.time) ? ' ' + P.timeLabel(r.time) : '')).join(', ')) : 'Log your usual stack with one tap'}</small></span></button>
    <button id="s-med"><span class="ic med">${ic('pill')}</span><span><b>Medications and spacing</b><small>${activeMeds().length ? esc(activeMeds().map(m => m.name).join(', ')) : 'What to keep hours apart from your supplements'}</small></span></button>
    <button id="s-share"><span class="ic">${ic('share')}</span><span><b>Share, export &amp; backup</b><small>${S.settings.lastBackup ? `Last backup ${esc(fmtDay(S.settings.lastBackup))}` : '<span class="warnt">Never backed up</span>'}</small></span></button></div>`;
  bindBanner();
  $$('.row[data-id]', v).forEach(r => r.onclick = () => editSupp(byId(r.dataset.id)));
  $('#s-rt').onclick = routinesSheet;
  $('#s-med').onclick = () => go('meds');
  $('#s-share').onclick = () => openShare();
}
let askedSample = false;
async function openAdd() {
  if (!askedSample && C.hasSampleData(S)) {
    askedSample = true;
    const v = await dialog('Remove the sample data first?', 'Then your stats and reports only include what you really take.', [
      { label: 'Remove sample data', value: 'rm', cls: 'danger' }, { label: 'Keep it for now', value: 'keep', cls: 'sec' }]);
    if (!v) return;
    if (v === 'rm') await removeSample(true);
  }
  sheet('Add supplement', `
    <div class="card st">
      <b class="st-h">Read the label with your iPhone camera</b>
      <ol class="st-steps">
        <li>Tap the box below, then tap it <b>again</b> to open the menu.</li>
        <li>Tap <b>AutoFill</b>, then <b>Scan Text</b>. (If you see <b>Scan Text</b> right away, tap that.)</li>
        <li>Point the camera at the <b>Supplement Facts</b>. When the text is highlighted, tap <b>Insert</b>.</li>
      </ol>
      <textarea class="in st-box" id="a-text" rows="5" placeholder="Tap here, tap again, then AutoFill › Scan Text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Supplement Facts text"></textarea>
      <div class="st-found tiny" id="a-found" aria-live="polite"></div>
      <button class="btn sec sm st-more" id="a-more" hidden>${ic('plus')}Scan the rest of the label</button>
      <button class="btn" id="a-go" disabled>Continue</button>
    </div>
    <p class="tiny muted" style="margin:4px 2px 8px">Other ways</p>
    <div class="scan three">
      <button class="tile" id="a-paste"><span class="ic">${ic('paste')}</span><b>Paste</b><span>Text you copied</span></button>
      <button class="tile" id="a-scan"><span class="ic">${ic('camera')}</span><b>Photos</b><span>Less accurate</span></button>
      <button class="tile" id="a-man"><span class="ic">${ic('edit')}</span><b>Type it in</b><span>By hand</span></button>
    </div>
    <p class="tiny muted" style="margin:0 2px">Labels are read on your phone. Nothing is uploaded.</p>`, {
    onMount: () => {
      // iPhone's Scan Text (Apple's own reader, on the phone) types the label into the box; read it as it arrives.
      // A label that wraps around the bottle can be scanned in parts: "Scan the rest" keeps what was read so far and
      // empties the box for the next part. Rows seen in more than one part are kept once (C.combineLabels).
      const box = $('#a-text'), found = $('#a-found'), go = $('#a-go'), more = $('#a-more');
      let r = null, t = 0, parts = [];
      const read = () => {
        const text = box.value;
        const cur = text.trim() ? C.parseLabel(text) : null;
        const all = [...parts.map(p => p.r), cur].filter(x => x && x.ingredients.length);
        r = all.length ? all.reduce((a, b) => C.combineLabels(a, b)) : null;
        const n = r ? r.ingredients.length : 0, flagged = n ? r.ingredients.filter(i => i.check).length : 0;
        const both = (r && r.shared) || 0;
        go.disabled = !n;
        more.hidden = !(cur && cur.ingredients.length);
        found.className = `st-found tiny ${n ? 'ok' : text.trim() ? 'warn' : ''}`;
        const sofar = parts.length ? `${parts.length === 1 ? 'First part' : `${parts.length} parts`} saved. ` : '';
        found.innerHTML = !text.trim() && !parts.length ? ''
          : !text.trim() ? `${sofar}Now tap the box and Scan Text the rest of the label (turn the bottle).`
          : n && cur && cur.ingredients.length
            ? `✓ Found ${plural(n, 'ingredient')}${both ? ` (${plural(both, 'row')} seen twice, kept once)` : ''}: ${esc(r.ingredients.slice(0, 6).map(i => i.name.replace(/\s*\(.*$/, '')).join(', '))}${n > 6 ? ', …' : ''}${flagged ? `. <b>${flagged} to check</b>` : ''}`
            : `${sofar}No ingredients found yet. Get the whole Supplement Facts table in the frame, then Insert.`;
      };
      box.addEventListener('input', () => { clearTimeout(t); t = setTimeout(read, 250); });
      more.onclick = () => {
        clearTimeout(t);
        const cur = box.value.trim() ? C.parseLabel(box.value) : null;
        if (!cur || !cur.ingredients.length) return;
        parts.push({ r: cur, text: box.value });
        box.value = ''; read(); box.focus();
      };
      go.onclick = () => {
        clearTimeout(t); read();
        if (!r || !r.ingredients.length) return;
        box.blur();
        const rawText = [...parts.map(p => p.text), box.value].filter(x => x.trim()).join('\n\n');
        editSupp(null, { ...r, name: r.name || '', rawText, scanned: true });
        const flagged = r.ingredients.filter(i => i.check).length;
        toast(`Found ${plural(r.ingredients.length, 'ingredient')}.${flagged ? ` ${plural(flagged, 'row')} marked to check.` : ''} Check them, then save.`, null, null, 5000);
      };
      $('#a-paste').onclick = async () => {
        try { const x = await navigator.clipboard.readText(); if (!x || !x.trim()) return toast('Nothing copied yet'); box.value = x; read(); }
        catch (e) { box.focus(); toast('Tap the box and choose Paste'); }
      };
      $('#a-scan').onclick = () => { import('./ocr.js').then(m => m.prewarm()).catch(() => {}); scanSheet(); };
      $('#a-man').onclick = () => editSupp(null, {});
    },
  });
}
function pickPhoto(sel, onFile) {
  const inp = $(sel); inp.value = '';
  inp.onchange = () => { const f = inp.files && inp.files[0]; if (f) onFile(f); };
  inp.click();
}
// Name, brand, bottle count, form, photo and icon from the front of the bottle, into a new supplement's draft.
function addFront(draft, front, formToo) {
  const id = front.ideas || {};
  Object.assign(draft, { frontBlob: front.photo, face: front.face, ideas: id });
  if (id.name) draft.name = id.name;
  if (id.brand) draft.brand = id.brand;
  if (draft.stock == null && id.count) draft.stock = id.count;
  if (formToo && id.form) draft.form = id.form;
  return draft;
}
/* What went wrong with a photo, for the screen. The reader's own errors say which step failed (ocr.js ReadError);
   anything else is shown with its technical detail so a screenshot is enough to find it. */
function readProblem(e, ocr) {
  if (e && e.step) return e;
  const detail = ocr && ocr.describe ? ocr.describe(e) : `${(e && e.name) || 'Error'}: ${(e && e.message) || e}`;
  if (!ocr) return { step: 'update', message: 'The app didn’t finish updating. Swipe it closed, open it again, then try again.', detail };
  return { step: 'app', message: 'Something went wrong reading this photo. Retake it, or continue.', detail };
}
const TEST_FAIL = {
  engine: 'The reader couldn’t start on this phone.', language: 'The reader’s English data didn’t load.',
  reading: 'The reader stopped while reading the test label.', memory: 'The phone ran low on memory.',
  wasm: 'The reader is turned off in this browser (no WebAssembly; Lockdown Mode does this).', offline: 'The reader needs internet the first time.',
};
/* Label reader details: what failed and why, a quick test of the reader on this phone, and the details to copy. */
async function readerDetails(err = null) {
  const ocr = await import('./ocr.js').catch(e => { err = err || readProblem(e, null); return null; });
  const w = document.createElement('div');
  w.id = 'dialog-wrap';
  let test = '', busy = false;
  const info = () => {
    const rows = err ? [['problem', err.message], ['step', err.step], ['detail', err.detail]] : [];
    if (test) rows.push(['test', test]);
    const d = ocr ? ocr.diagnose() : { app: C.APP_VERSION, reader: 'its code didn’t load', device: navigator.userAgent };
    for (const k in d) rows.push([k, d[k]]);
    return rows.map(([k, v]) => `${k}: ${v}`).join('\n');
  };
  const draw = (res = '', cls = '') => {
    w.innerHTML = `<div id="dialog" class="diag" role="dialog" aria-modal="true" aria-labelledby="dg-h">
      <h3 id="dg-h">${err ? 'Why it didn’t read' : 'Label reader'}</h3>
      <p>${err ? esc(err.message) : 'Reads a small test label to check that the reader works on this phone. Nothing is uploaded.'}</p>
      <div class="dg-res ${cls}" id="dg-res" aria-live="polite">${esc(res)}</div>
      <pre class="dg-info">${esc(info())}</pre>
      <button class="btn" data-a="test" ${ocr && !busy ? '' : 'disabled'}>${busy ? 'Testing…' : 'Test the reader'}</button>
      <button class="btn sec" data-a="copy">Copy details</button>
      <button class="btn sec" data-a="close">Close</button></div>`;
  };
  draw();
  document.body.appendChild(w);
  w.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'close' || e.target === w) { w.remove(); return; } // a running test finishes on its own
    if (a === 'copy') {
      try { await navigator.clipboard.writeText(info()); e.target.closest('[data-a]').textContent = 'Copied ✓'; }
      catch (x) { const r = document.createRange(); r.selectNodeContents($('.dg-info', w)); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Press Copy on the selected text'); }
      return;
    }
    if (a !== 'test' || busy || !ocr) return;
    busy = true; draw('Starting the reader…');
    const r = await ocr.selfTest((p, msg) => { const el = $('#dg-res', w); if (el) el.textContent = `${msg} ${Math.round(p * 100)}%`; });
    busy = false;
    if (r.ok) {
      test = `passed (${r.build} build, ${(r.ms / 1000).toFixed(1)} s)`;
      draw(`✓ The reader works on this phone.${!err ? '' : ['photo', 'reading', 'app', 'memory'].includes(err.step)
        ? ' So it was this photo: retake it filling the frame, straight on, without glare.' : ' Retake the photos to read them now.'}`, 'ok');
    } else {
      test = r.error ? `failed: ${r.error.step}: ${r.error.detail}` : `misread the test label as “${r.text}”`;
      const why = err && r.error && r.error.step === err.step ? 'The test failed too.' : TEST_FAIL[r.error?.step] || 'The reader misread the test label.';
      draw(`✗ ${why} For now, add labels with Paste (Live Text). Copy details to share what went wrong.`, 'bad');
    }
  };
}
/* Scan: photo 1 = front of the bottle (name, brand, icon), photo 2 = Supplement Facts (ingredients), optional photo 3 =
   the rest of a Supplement Facts panel that wraps around the bottle (rows seen in both are kept once: C.combineLabels).
   Each photo starts reading as soon as it is taken, so the results are usually ready by the time you tap Continue. */
function scanSheet() {
  const sl = {
    front: { n: 1, t: 'Front of the bottle', d: 'Name and brand · optional', gen: 0 },
    facts: { n: 2, t: 'Supplement Facts', d: 'Ingredients and amounts', gen: 0 },
    more: { n: 3, t: 'Rest of the Supplement Facts', d: 'Optional · if the list wraps around the bottle', gen: 0 },
  };
  const KS = ['front', 'facts', 'more'];
  let closed = false, going = false;
  const ocrP = import('./ocr.js');
  ocrP.catch(() => {}); // handled where it's used
  const urls = [];
  const status = k => {
    const s = sl[k];
    if (!s.file) return { t: s.d };
    if (s.err) return { t: s.err.message, warn: true, det: true };
    if (!s.res) return { t: s.msg || 'Waiting…', busy: true };
    if (k === 'front') { const i = s.res.ideas, b = [i.name, i.brand].filter(Boolean); return b.length ? { t: b.join(' · '), ok: true } : { t: 'Photo saved. No name found; you can type it.', ok: true }; }
    const n = s.res.ingredients.length;
    return n ? { t: `Found ${plural(n, 'ingredient')}`, ok: true } : { t: 'No ingredients found. Retake it closer and straight on, or continue.', warn: true };
  };
  const next = () => !sl.front.file && !sl.facts.file ? 'front' : !sl.facts.file ? 'facts' : null;
  const slotHtml = k => {
    const s = sl[k], st = status(k);
    return `<div class="slot ${s.file ? 'has' : ''}" data-k="${k}">
      <div class="sl-ph">${s.thumb ? `<img src="${s.thumb}" alt="">` : `<b>${s.n}</b>`}</div>
      <div class="sl-t"><b>${s.t}</b><span class="${st.ok ? 'ok' : st.warn ? 'warn' : ''}">${st.ok ? '✓ ' : ''}${esc(st.t)}${st.det ? ` <button class="lnk" data-det>Details</button>` : ''}</span>${st.busy ? `<div class="progress"><i style="width:${Math.round((s.p || 0) * 100)}%"></i></div>` : ''}</div>
      <div class="sl-b"><button class="btn sm ${next() === k ? '' : 'sec'}" data-cam ${going ? 'disabled' : ''} ${s.file ? 'aria-label="Retake"' : ''}>${ic('camera')}${s.file ? '' : 'Take'}</button><button class="btn sec sm" data-lib aria-label="Choose from your photos" ${going ? 'disabled' : ''}>${ic('image')}</button></div>
    </div>`;
  };
  const paint = () => {
    const box = $('#sc-slots'), go = $('#sc-go');
    if (!box || closed) return;
    box.innerHTML = KS.map(slotHtml).join('');
    // When the reader can't help with the Supplement Facts, offer Live Text (it keeps the photos).
    const f = sl.facts, readerDown = KS.some(k => sl[k].err && sl[k].err.step !== 'photo');
    $('#sc-alt').innerHTML = f.err || (f.res && !f.res.ingredients.length) ? `<div class="notice sc-alt"><span>${readerDown
      ? 'You can still add this bottle: copy the Supplement Facts with Live Text and paste them, or tap Continue and type them in.'
      : 'Live Text often reads labels better: copy the Supplement Facts and paste them.'}</span><button class="btn sec sm" id="sc-lt" ${going ? 'disabled' : ''}>${ic('paste')}Paste</button></div>` : '';
    const any = KS.some(k => sl[k].file), noFacts = !sl.facts.file && !sl.more.file;
    go.disabled = !any || going;
    go.className = 'btn' + (any && noFacts ? ' sec' : '');
    go.textContent = going ? 'Reading labels…' : any && noFacts ? 'Continue without Supplement Facts' : 'Continue';
  };
  const progress = k => (p, msg) => {
    const s = sl[k]; s.p = p; if (msg) s.msg = msg;
    const el = $(`.slot[data-k=${k}]`); if (!el || closed) return;
    const i = $('.progress i', el), t = $('.sl-t span', el);
    if (i) i.style.width = Math.round(p * 100) + '%';
    if (t && msg) t.textContent = msg;
  };
  const take = (k, file) => {
    const s = sl[k], gen = ++s.gen;
    const url = URL.createObjectURL(file); urls.push(url);
    Object.assign(s, { file, thumb: url, res: null, err: null, p: 0, msg: 'Waiting…' });
    paint();
    s.job = (async () => {
      let ocr;
      try { ocr = await ocrP; } catch (e) { throw readProblem(e, null); }
      try { return await (k === 'front' ? ocr.readFront : ocr.readLabel)(file, progress(k)); } catch (e) { throw readProblem(e, ocr); }
    })()
      .then(r => { if (gen !== s.gen) return; s.res = r; s.thumb = r.face || (r.photo && URL.createObjectURL(r.photo)) || s.thumb; if (s.thumb.startsWith('blob:')) urls.push(s.thumb); })
      .catch(e => { console.warn(e); if (gen !== s.gen) return; s.err = e; })
      .finally(() => { if (gen === s.gen) paint(); });
  };
  // Live Text instead of the reader: keep both photos and whatever the front gave, then paste the Supplement Facts.
  const liveText = async () => {
    if (going) return;
    going = true; paint();
    try {
      await Promise.all(KS.map(k => sl[k].job && sl[k].job.catch(() => {})));
      const ocr = await ocrP.catch(() => null);
      const keep = (s, face) => (s.file && ocr ? ocr.photoOnly(s.file, face).catch(() => null) : null);
      const front = sl.front.res || await keep(sl.front, true);
      const pic = async k => (sl[k].res ? sl[k].res.photo : (await keep(sl[k], false))?.photo);
      const facts = await pic('facts'), more = await pic('more');
      if (closed) return;
      const extra = front ? addFront({}, front, true) : {};
      if (facts || more) extra.photoBlob = facts || more;
      if (facts && more) extra.photo2Blob = more;
      pasteSheet(extra);
    } finally { going = false; paint(); }
  };
  const go = async () => {
    if (going || !KS.some(k => sl[k].file)) return;
    going = true; paint();
    try {
      await Promise.all(KS.map(k => sl[k].job && sl[k].job.catch(() => {})));
      if (closed) return;
      const ocr = await ocrP.catch(() => null);
      if (!ocr) return finish(null, null); // the reader's code didn't load: carry on without it
      // The two Supplement Facts photos together, each row once.
      let front = sl.front.res, facts = sl.facts.res, more = sl.more.res, both = 0, photo2 = null;
      if (sl.facts.file && sl.more.file) photo2 = more ? more.photo : (await ocr.photoOnly(sl.more.file).catch(() => null))?.photo || null;
      if (facts && more) {
        const c = C.combineLabels(facts, more);
        both = c.shared || 0;
        facts = { ...c, photo: facts.photo };
      } else if (!facts && more) facts = more;
      if (front && (front.parsed.ingredients.length >= 2 || C.looksLikeFacts(front.text)) && !(facts && facts.ingredients.length)) {
        // A Supplement Facts panel in the first slot (or the two photos swapped): read it properly as the label.
        const r = await ocr.readLabel(sl.front.file, progress('front')).catch(() => null);
        if (closed) return;
        if (r && r.ingredients.length) {
          facts = r;
          front = sl.facts.file ? await ocr.readFront(sl.facts.file).catch(() => null) : null;
        }
      } else {
        // Keep the photos even when the reader failed.
        if (!front && sl.front.file) front = await ocr.photoOnly(sl.front.file, true).then(r => ({ ...r, ideas: {}, parsed: { ingredients: [] }, text: '' })).catch(() => null);
        if (!facts && sl.facts.file) facts = await ocr.photoOnly(sl.facts.file).then(r => ({ photo: r.photo, ingredients: [], text: '', failed: true })).catch(() => null);
      }
      if (closed) return;
      finish(front, facts, photo2, both);
    } finally { going = false; paint(); }
  };
  const finish = (front, facts, photo2 = null, both = 0) => {
    const draft = { scanned: true };
    if (photo2) draft.photo2Blob = photo2;
    if (facts) Object.assign(draft, facts, { photoBlob: facts.photo, rawText: facts.text });
    else if (front && front.parsed.ingredients.length) {
      const p = front.parsed;
      Object.assign(draft, { servingSize: p.servingSize, form: p.form, rawText: front.text,
        ingredients: p.ingredients.map(i => ({ ...i, check: i.check || 'Read from the front of the bottle. Check it against the Supplement Facts.' })) });
    }
    if (front) addFront(draft, front, !facts);
    const ings = draft.ingredients || [], n = ings.length, flagged = ings.filter(i => i.check).length;
    editSupp(null, draft);
    toast(n ? `Found ${plural(n, 'ingredient')}${both ? ` (${plural(both, 'row')} in both photos, kept once)` : ''}${flagged ? ` · ${flagged} to check` : ''}. Compare with the label, then save.`
      : facts?.failed || (facts && !n) ? 'Couldn’t read the ingredients. Try Paste text (Live Text) or type them in.'
        : 'Add the ingredients from the Supplement Facts, then save.', null, null, 6000);
  };
  sheet('Scan label', `<div id="sc-slots"></div><div id="sc-alt"></div>
    <p class="tiny muted" style="margin:10px 2px 0">Fill the frame, hold the phone straight on, and avoid glare. Text is read on your phone; nothing is uploaded.</p>`, {
    foot: `<button class="btn" id="sc-go" disabled>Continue</button>`,
    onClose: () => { closed = true; setTimeout(() => urls.forEach(u => URL.revokeObjectURL(u)), 1000); },
    onMount: () => {
      paint();
      $('#sc-slots').addEventListener('click', e => {
        const d = e.target.closest('[data-det]');
        if (d) return readerDetails(sl[d.closest('.slot').dataset.k].err);
        const b = e.target.closest('[data-cam],[data-lib]'); if (!b) return;
        const k = b.closest('.slot').dataset.k;
        pickPhoto(b.matches('[data-cam]') ? '#f-cam' : '#f-lib', f => take(k, f));
      });
      $('#sc-alt').addEventListener('click', e => { if (e.target.closest('#sc-lt')) liveText(); });
      $('#sc-go').onclick = go;
    },
  });
}
function pasteSheet(extra = {}) {
  const kept = (extra.frontBlob ? 1 : 0) + (extra.photoBlob ? 1 : 0) + (extra.photo2Blob ? 1 : 0);
  sheet('Paste label text', `
    ${kept ? `<p class="tiny muted" style="margin:0 2px 8px">${kept === 3 ? 'All three photos' : kept === 2 ? 'Both photos' : 'Your photo'}${extra.name ? ` and the name ${esc(extra.name)}` : ''} will be kept with this supplement.</p>` : ''}
    <div class="card small" style="margin-bottom:10px"><b>Use your iPhone camera (most accurate)</b>
      <ol class="muted" style="margin:6px 0 0;padding-left:18px;line-height:1.45"><li>Tap the box below, then tap it <b>again</b> to open the menu.</li><li>Tap <b>AutoFill</b>, then <b>Scan Text</b>.</li><li>Point the camera at the <b>Supplement Facts</b>. When the text is highlighted, tap <b>Insert</b>.</li></ol>
      <div class="muted" style="margin-top:6px">Or copy the text with Live Text in the Camera or Photos app, then tap <b>Paste</b>.</div></div>
    <textarea class="in" id="pt" rows="8" placeholder="Tap here, tap again, then AutoFill › Scan Text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>`, {
    foot: `<div class="row-btns"><button class="btn sec" id="pp">${ic('paste')}Paste</button><button class="btn" id="pr">Read text</button></div>`,
    onMount: () => {
      $('#pp').onclick = async () => { try { const t = await navigator.clipboard.readText(); if (t) $('#pt').value = t; else toast('Clipboard is empty'); } catch (e) { $('#pt').focus(); toast('Tap the box and choose Paste'); } };
      $('#pr').onclick = () => { const t = $('#pt').value; if (!t.trim()) return toast('Paste or type the label text first'); const r = C.parseLabel(t); editSupp(null, { ...extra, ...r, name: r.name || extra.name || '', rawText: t, scanned: true }); toast(r.ingredients.length ? `Found ${plural(r.ingredients.length, 'ingredient')}. Check them, then save.` : 'No ingredients found. Check the text or type them in.', null, null, 5000); };
    },
  });
}
const FORM_LIST = Object.keys(C.FORMS).filter(f => !['puff', 'patch', 'injection'].includes(f));
const NUTRIENT_NAMES = [...Object.keys(NUTRIENTS).filter(k => !NUTRIENTS[k].macro), 'Omega-3 (total)', 'EPA', 'DHA', 'Fish oil', 'CoQ10', 'Melatonin', 'L-Theanine', 'Ashwagandha', 'Turmeric', 'Curcumin', 'Creatine', 'Collagen', 'Probiotics', 'Lutein', 'Glycine', 'NAC', 'Alpha-lipoic acid', 'Quercetin', 'Elderberry', 'Berberine', 'Inositol', 'Serrapeptase', 'Nattokinase', 'Bromelain', 'Papain', 'Amylase', 'Protease', 'Lipase', 'Lactase', 'Cellulase'];
const OTHER_UNIT = '__other';
function editSupp(s, draft = {}) {
  const isNew = !s;
  const d = s ? JSON.parse(JSON.stringify({ name: s.name, brand: s.brand || '', form: s.form, servingSize: s.servingSize, ingredients: s.ingredients, stock: s.stock ?? '', notes: s.notes || '' }))
    : { name: draft.name || '', brand: draft.brand || '', form: draft.form || 'capsule', servingSize: draft.servingSize || 1, ingredients: (draft.ingredients || []).map(i => ({ ...i })), stock: draft.stock ?? '', notes: '' };
  if (!d.ingredients.length) d.ingredients.push({ name: '', amount: '', unit: 'mg' });
  // Photos: the front of the bottle (also gives the list icon), the Supplement Facts panel, and the rest of the panel
  // when it wraps around the bottle (shown only when there is one).
  const ph = { front: { blob: draft.frontBlob || null }, facts: { blob: draft.photoBlob || null }, facts2: { blob: draft.photo2Blob || null } };
  for (const k in ph) ph[k].url = ph[k].blob ? URL.createObjectURL(ph[k].blob) : null;
  let face = draft.face || null;
  const ideas = draft.ideas || null;
  const rawText = draft.rawText || '';
  const ingRow = (i, idx) => {
    const u = C.normUnit(i.unit), listed = [...C.UNIT_CHOICES, ...C.ENZYME_UNITS].includes(u);
    const key = i.name ? C.canonKey(i.name, i.unit) : '';
    // "Magnesium Malate 1,500 mg" under "Magnesium (as magnesium malate) 225 mg": the compound's weight, not more magnesium
    const compound = !!i.name && C.compoundRows(d.ingredients).has(i);
    const opt = x => `<option value="${esc(x)}" ${x === u ? 'selected' : ''}>${esc(x)}</option>`;
    // an enzyme entered as a weight: its label almost certainly says SPU or FU
    const usual = i.name && +i.amount >= 1000 && /^(mg|mcg|g)$/.test(u) ? C.usualUnit(i.name) : null;
    const known = key && NUTRIENTS[key] && !NUTRIENTS[key].macro, len = String(i.name || '').length;
    // Long names get the full width, so nothing is cut off; the note goes beside the amount.
    const note = !i.check && !usual && !compound && known && key !== i.name ? `<div class="ikey">counts as ${esc(key)}${typeof i.dv === 'number' ? ` · label ${fmtNum(i.dv)}% DV` : ''}</div>` : '';
    return `<div class="irw" data-i="${idx}"><div class="ir ${i.check ? 'chk' : ''} ${len > 16 ? 'long' : ''}">${len > 36 ? `<textarea data-f="name" rows="2" autocomplete="off" aria-label="Ingredient name">${esc(i.name)}</textarea>` : `<input data-f="name" value="${esc(i.name)}" placeholder="Ingredient" list="nutrients" autocomplete="off" aria-label="Ingredient name">`}<input data-f="amount" inputmode="decimal" value="${esc(i.amount)}" placeholder="0" aria-label="Amount"><select data-f="unit" aria-label="Unit">${listed ? '' : opt(u)}${C.UNIT_CHOICES.map(opt).join('')}<optgroup label="Enzyme units">${C.ENZYME_UNITS.map(opt).join('')}</optgroup><option value="${OTHER_UNIT}">Other…</option></select><button class="x" data-del aria-label="Remove">×</button>${len > 16 ? note : ''}</div>
      ${i.check ? `<div class="ihint">${esc(i.check)}${i.fix != null ? `<button data-fix="${idx}">Use ${fmtNum(i.fix)}</button>` : ''}${i.orig != null ? `<button data-undo="${idx}">Undo</button>` : ''}</div>` : usual ? `<div class="ihint">${esc(key)} is usually measured in ${usual}, not ${esc(u)}. Check the label.<button data-unit="${idx}" data-u="${usual}">Use ${usual}</button></div>` : compound ? `<div class="ikey">whole compound’s weight · not added to ${esc(key)} (the row above is the ${esc(key.toLowerCase())} in it)</div>` : len > 16 ? '' : note}
      ${i.detail ? `<div class="idet">${esc(i.detail.length > 120 ? i.detail.slice(0, 117) + '…' : i.detail)}</div>` : ''}</div>`;
  };
  const thumbs = () => ['front', 'facts', 'facts2'].filter(k => k !== 'facts2' || ph[k].url).map(k => {
    const p = ph[k], what = k === 'front' ? 'front of the bottle' : k === 'facts2' ? 'rest of the Supplement Facts' : 'Supplement Facts';
    return p.url ? `<button class="pht" data-ph="${k}" aria-label="Photo of the ${what}"><img src="${p.url}" alt=""></button>`
      : `<button class="pht add" data-ph="${k}" aria-label="Add a photo of the ${what}">${ic('camera')}<span>${k === 'front' ? 'Front' : 'Facts'}</span></button>`;
  }).join('');
  // Name/brand ideas read from the front of the bottle, offered as one-tap chips under each box.
  const chips = (which, name, brand) => {
    if (!ideas) return '';
    const cur = [name, brand].map(x => String(x || '').trim().toLowerCase());
    const list = (which === 'name' ? [...(ideas.names || []), ...(ideas.brands || [])] : ideas.brands || []).filter(t => !cur.includes(t.toLowerCase()));
    return [...new Set(list)].slice(0, 3).map(t => `<button class="chip sm" data-idea="${which}">${esc(t)}</button>`).join('');
  };
  const title = isNew ? (draft.scanned ? 'Check & save' : 'New supplement') : 'Edit supplement';
  sheet(title, `
    <div class="sp-top"><div class="phs" id="s-phs">${thumbs()}</div><div style="flex:1;min-width:0">
      <input class="in" id="s-name" value="${esc(d.name)}" placeholder="Name, e.g. Vitamin D3 + K2" aria-label="Name" autocomplete="off" style="font-weight:650">
      <div class="ideas" id="s-in-name">${chips('name', d.name, d.brand)}</div>
      <input class="in" id="s-brand" value="${esc(d.brand)}" placeholder="Brand (optional)" aria-label="Brand" autocomplete="off" style="margin-top:6px">
      <div class="ideas" id="s-in-brand">${chips('brand', d.name, d.brand)}</div></div></div>
    <div class="grid3" style="margin-top:4px">
      <div><label class="f">Form</label><select class="in" id="s-form">${FORM_LIST.map(f => `<option value="${f}" ${f === d.form ? 'selected' : ''}>${esc(formWord(f, 1))}</option>`).join('')}</select></div>
      <div><label class="f">Per serving</label><input class="in" id="s-ss" inputmode="decimal" value="${esc(d.servingSize)}" aria-label="Units per serving"></div>
      <div><label class="f">In bottle</label><input class="in" id="s-stock" inputmode="numeric" value="${esc(d.stock)}" placeholder="optional" aria-label="Count in bottle"></div></div>
    <label class="f" style="display:flex;justify-content:space-between"><span>Ingredients per serving</span><span style="font-weight:500">as printed on the label</span></label>
    <div class="ingt" id="s-ing">${d.ingredients.map(ingRow).join('')}</div>
    <button class="btn sec sm" id="s-addi" style="margin-top:8px">${ic('plus')}Ingredient</button>
    <label class="f">Notes</label><input class="in" id="s-notes" value="${esc(d.notes)}" placeholder="e.g. take with food" autocomplete="off">
    <p class="tiny muted" style="margin:10px 2px 0" id="s-explain"></p>
    ${rawText ? `<details class="more"><summary>Text read from the label</summary><textarea class="in" id="s-raw" rows="7" style="font-size:13px;margin-top:4px">${esc(rawText)}</textarea><button class="btn sec sm" id="s-reparse" style="margin-top:6px">Read this text again</button></details>` : ''}
    ${!isNew ? `<div class="row-btns" style="margin-top:14px"><button class="btn sec sm" id="s-arch">${s.archived ? 'Unarchive' : 'Archive'}</button><button class="btn danger sm" id="s-del">Delete</button></div>` : ''}
    <datalist id="nutrients">${NUTRIENT_NAMES.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`, {
    foot: `<button class="btn" id="s-save">${isNew ? 'Save supplement' : 'Save changes'}</button>`,
    onClose: () => setTimeout(() => { for (const k in ph) if (ph[k].url) URL.revokeObjectURL(ph[k].url); }, 1000),
    onMount: sh => {
      const tb = $('#s-ing');
      const sync = () => { d.ingredients = $$('.irw', tb).map(r => { const i = d.ingredients[+r.dataset.i] || {}; const name = $('[data-f=name]', r).value.replace(/\s+/g, ' ').trim(), amount = $('[data-f=amount]', r).value.trim().replace(',', '.'), unit = C.normUnit($('[data-f=unit]', r).value); const changed = name !== i.name || String(amount) !== String(i.amount) || unit !== C.normUnit(i.unit); return changed ? { name, amount, unit, detail: i.detail } : i; }); };
      const redraw = () => { tb.innerHTML = d.ingredients.map(ingRow).join(''); explain(); };
      const explain = () => { const f = $('#s-form').value, ss = parseFloat($('#s-ss').value) || 1; $('#s-explain').textContent = `Logging counts single ${formWord(f, 2)}. ${ss !== 1 ? `One ${formWord(f, 1)} = 1/${fmtNum(ss)} of the amounts above.` : 'One ' + formWord(f, 1) + ' = the amounts above.'}`; };
      explain();
      $('#s-form').onchange = explain; $('#s-ss').oninput = explain;
      tb.addEventListener('click', e => {
        const del = e.target.closest('[data-del]'), fix = e.target.closest('[data-fix]'), undo = e.target.closest('[data-undo]'), useUnit = e.target.closest('[data-unit]');
        if (del) { sync(); d.ingredients.splice(+del.closest('.irw').dataset.i, 1); if (!d.ingredients.length) d.ingredients.push({ name: '', amount: '', unit: 'mg' }); redraw(); }
        if (fix) { sync(); const i = d.ingredients[+fix.dataset.fix]; i.amount = i.fix; delete i.fix; delete i.check; redraw(); }
        if (undo) { sync(); const i = d.ingredients[+undo.dataset.undo]; i.amount = i.orig; delete i.orig; delete i.check; redraw(); }
        if (useUnit) { sync(); const i = d.ingredients[+useUnit.dataset.unit]; i.unit = useUnit.dataset.u; redraw(); }
      });
      // "Other…": the picker becomes a box, for a unit that isn't in the list
      tb.addEventListener('change', e => {
        if (!e.target.matches('select[data-f=unit]') || e.target.value !== OTHER_UNIT) return;
        const box = document.createElement('input');
        Object.assign(box, { placeholder: 'unit', maxLength: 12, autocomplete: 'off' });
        box.dataset.f = 'unit'; box.setAttribute('aria-label', 'Unit, as printed'); box.setAttribute('autocapitalize', 'off');
        e.target.replaceWith(box); box.focus();
      });
      tb.addEventListener('change', e => { if (e.target.matches('[data-f=name]')) { sync(); const idx = +e.target.closest('.irw').dataset.i, row = d.ingredients[idx]; if (row.name && row.amount === '' && row.unit === 'mg' && C.usualUnit(row.name)) row.unit = C.usualUnit(row.name); const keep = document.activeElement; redraw(); void keep; const next = $$('.irw', tb)[idx]; if (next) $('[data-f=amount]', next).focus(); } });
      $('#s-addi').onclick = () => { sync(); d.ingredients.push({ name: '', amount: '', unit: 'mg' }); redraw(); $$('.irw:last-child [data-f=name]', tb)[0].focus(); };
      if ($('#s-reparse')) $('#s-reparse').onclick = () => { const r = C.parseLabel($('#s-raw').value); if (!r.ingredients.length) return toast('No ingredients found in that text'); d.ingredients = r.ingredients; redraw(); $('#s-ss').value = r.servingSize; if (r.form) $('#s-form').value = r.form; if (!$('#s-name').value.trim()) $('#s-name').value = r.name; toast(`Read ${plural(r.ingredients.length, 'ingredient')}`); };
      const phs = $('#s-phs');
      const redrawChips = () => { const n = $('#s-name').value, b = $('#s-brand').value; $('#s-in-name').innerHTML = chips('name', n, b); $('#s-in-brand').innerHTML = chips('brand', n, b); };
      $('.sp-top', sh).addEventListener('click', e => { const c = e.target.closest('[data-idea]'); if (!c) return; $(c.dataset.idea === 'name' ? '#s-name' : '#s-brand').value = c.textContent; redrawChips(); });
      const photoKey = k => k === 'front' ? s.id + ':front' : k === 'facts2' ? s.id + ':facts2' : s.id;
      const addPhoto = k => pickPhoto('#f-lib', async f => {
        try {
          const r = await (await import('./ocr.js')).photoOnly(f, k === 'front');
          if (!isNew) {
            await store.photos.put(photoKey(k), r.photo);
            if (k === 'front') Object.assign(s, { hasFront: true, face: r.face }); else if (k === 'facts2') s.hasFacts2 = true; else s.hasPhoto = true;
            save(); render();
          }
          if (k === 'front') face = r.face;
          if (ph[k].url) URL.revokeObjectURL(ph[k].url);
          ph[k] = { blob: r.photo, url: URL.createObjectURL(r.photo) };
          if (phs.isConnected) phs.innerHTML = thumbs();
          toast(isNew ? 'Photo added' : 'Photo saved');
        } catch (e) { toast('Couldn’t use that photo'); }
      });
      phs.onclick = e => { const b = e.target.closest('[data-ph]'); if (!b) return; const k = b.dataset.ph; if (ph[k].url) showPhoto(ph[k].url, () => addPhoto(k)); else addPhoto(k); };
      if (!isNew) {
        for (const k of ['front', 'facts', 'facts2']) if ((k === 'front' ? s.hasFront : k === 'facts2' ? s.hasFacts2 : s.hasPhoto) && !ph[k].url) store.photos.get(photoKey(k)).then(b => {
          if (!b || !phs.isConnected || ph[k].url) return;
          ph[k] = { blob: b, url: URL.createObjectURL(b) }; phs.innerHTML = thumbs();
        }).catch(() => {});
        $('#s-arch').onclick = () => { s.archived = !s.archived; save(); closeSheet(); render(); toast(s.archived ? `${s.name} archived. History kept; hidden from Today.` : `${s.name} restored`); };
        $('#s-del').onclick = () => deleteSupp(s);
      }
      $('#s-save').onclick = async () => {
        sync();
        const name = $('#s-name').value.trim();
        if (!name) { $('#s-name').focus(); return toast('Give it a name'); }
        const bad = d.ingredients.filter(i => (i.name && (i.amount === '' || !isFinite(parseFloat(i.amount)))) || (!i.name && i.amount !== '' && i.amount != null));
        if (bad.length) return toast('Each ingredient needs a name and an amount');
        const noUnit = $$('input[data-f=unit]', tb).find(x => !x.value.trim() && $('[data-f=name]', x.closest('.irw')).value.trim());
        if (noUnit) { noUnit.focus(); return toast('Type the unit printed on the label'); }
        const ings = d.ingredients.filter(i => i.name && isFinite(parseFloat(i.amount))).map(i => ({ name: i.name, amount: parseFloat(i.amount), unit: C.normUnit(i.unit) }));
        const stockV = $('#s-stock').value.trim();
        const obj = { name, brand: $('#s-brand').value.trim(), form: $('#s-form').value, servingSize: parseFloat($('#s-ss').value.replace(',', '.')) > 0 ? parseFloat($('#s-ss').value.replace(',', '.')) : 1, stock: stockV === '' ? '' : Math.max(0, parseFloat(stockV) || 0), notes: $('#s-notes').value.trim() };
        if (isNew || String(obj.stock) !== String(s.stock ?? '')) obj.stockAt = Date.now();
        if (isNew) {
          const id = C.uid();
          S.supps.push({ id, created: Date.now(), ...obj, ingredients: ings, hasPhoto: !!ph.facts.blob, ...(ph.front.blob ? { hasFront: true, face } : {}), ...(ph.facts2.blob ? { hasFacts2: true } : {}) });
          if (ph.facts2.blob) store.photos.put(id + ':facts2', ph.facts2.blob).catch(() => {});
          if (ph.facts.blob) store.photos.put(id, ph.facts.blob).catch(() => {});
          if (ph.front.blob) store.photos.put(id + ':front', ph.front.blob).catch(() => {});
        } else {
          const changed = JSON.stringify(ings) !== JSON.stringify(C.ingList(s).map(i => ({ name: i.name, amount: +i.amount, unit: C.normUnit(i.unit) }))) || obj.servingSize !== s.servingSize;
          const used = S.logs.some(l => l.items.some(it => it.s === s.id));
          if (changed && used) {
            const how = await dialog('Apply to past logs?', 'You changed the ingredients or serving size.', [
              { label: 'Fix all past logs too', value: 'fix' }, { label: 'Only from today (new formula)', value: 'new', cls: 'sec' }, { label: 'Cancel', value: null, cls: 'ghost' }]);
            if (!how) return;
            if (how === 'new') { s.past = s.past || []; s.past.push({ until: C.startOfDay(Date.now()), servingSize: s.servingSize, ingredients: s.ingredients }); }
          }
          Object.assign(s, obj, { ingredients: ings });
        }
        save(); closeSheet();
        if (isNew && tab === 'log') render(); else render();
        toast(isNew ? `${name} added ✓` : 'Saved ✓');
      };
    },
  });
}
function showPhoto(url, onReplace) {
  if (!url) return;
  const w = document.createElement('div'); w.id = 'dialog-wrap'; w.className = 'pv';
  w.innerHTML = `<img src="${url}" alt="Label photo">${onReplace ? `<div class="pv-b"><button class="btn sec" data-r>${ic('camera')}Replace</button><button class="btn" data-c>Done</button></div>` : ''}`;
  w.onclick = e => { w.remove(); if (e.target.closest('[data-r]')) onReplace(); };
  document.body.appendChild(w);
}
async function deleteSupp(s) {
  const n = S.logs.filter(l => l.items.some(it => it.s === s.id)).length;
  const v = await dialog(`Delete ${s.name}?`, n ? `It appears in ${plural(n, 'log entry', 'log entries')}. Archiving hides it but keeps your history.` : 'This can’t be undone.',
    n ? [{ label: 'Archive instead', value: 'arch' }, { label: `Delete it and remove it from ${plural(n, 'entry', 'entries')}`, value: 'del', cls: 'danger' }, { label: 'Cancel', value: null, cls: 'ghost' }]
      : [{ label: 'Delete', value: 'del', cls: 'danger' }, { label: 'Cancel', value: null, cls: 'sec' }]);
  if (!v) return;
  if (v === 'arch') { s.archived = true; save(); closeSheet(); render(); return toast(`${s.name} archived`); }
  await store.copyBefore(S, `Before deleting ${s.name}`);
  S.supps = S.supps.filter(x => x !== s); S.meds = S.meds.filter(x => x !== s);
  for (const l of S.logs) l.items = l.items.filter(it => it.s !== s.id);
  S.logs = S.logs.filter(l => l.items.length);
  for (const r of S.routines) delete r.items[s.id];
  S.routines = S.routines.filter(r => Object.keys(r.items).length);
  delete qty[s.id];
  store.photos.del(s.id); store.photos.del(s.id + ':front'); store.photos.del(s.id + ':facts2');
  save(); closeSheet(); render(); toast(`${s.name} deleted`);
}

/* ================================================================ SHARE / EXPORT */
const stamp = () => dayKey(Date.now());
const mkFile = (name, text, type) => new File([text], name, { type });
async function shareFiles(files, title) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files, title }); return true; } catch (e) {
      if (e && e.name === 'AbortError') return false;
      // iOS only allows sharing right after a tap. If preparing the file took too long, ask for one more tap.
      if (e && e.name === 'NotAllowedError') {
        const go = await dialog(files.length > 1 ? 'Your files are ready' : 'Your file is ready', files.map(f => f.name).join(', '), [{ label: 'Share', value: true }, { label: 'Cancel', value: false, cls: 'sec' }]);
        if (!go) return false;
        try { await navigator.share({ files, title }); return true; } catch (e2) { if (e2 && e2.name === 'AbortError') return false; console.warn(e2); }
      } else console.warn(e);
    }
  }
  for (const f of files) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  return true;
}
async function exportBackup() {
  const text = await store.backupJSON(S);
  const ok = await shareFiles([mkFile(`supps-backup-${stamp()}.json`, text, 'application/json')], 'Supps backup');
  if (ok) { S.settings.lastBackup = Date.now(); save(); toast('Backup created. Keep it in Files or iCloud Drive.'); if (tab === 'log' || tab === 'supps' || tab === 'meds') render(); }
}
function openShare(defDays) {
  import('./pdf.js').catch(() => {});
  let days = defDays ?? (statDays || 30);
  const draw = () => {
    const st = C.computeStats(S, { days });
    sheet('Share & export', `
      <div class="seg" id="x-r">${[[30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'All']].map(([d, l]) => `<button data-d="${d}" class="${d === days ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="tiny muted" style="margin:-4px 4px 10px">${S.logs.length ? `Covers ${esc(C.fmtDate(st.from))} to ${esc(C.fmtDate(st.to))}: ${plural(st.logs.length, 'log')}, ${plural(st.checks.length, 'check-in')}.` : 'Nothing logged yet.'}</p>
      <div class="menu">
        <button data-x="pdf"><span class="ic">${ic('doc')}</span><span><b>PDF report for your provider</b><small>Your regimen, daily averages vs. reference values, flags, how you felt, full log</small></span></button>
        <button data-x="csv"><span class="ic">${ic('table')}</span><span><b>Spreadsheets (CSV)</b><small>Log, daily totals, averages, regimen, check-ins. Opens in Excel, Numbers, Google Sheets</small></span></button>
        <button data-x="txt"><span class="ic">${ic('text')}</span><span><b>Copy text summary</b><small>Paste into a patient-portal message or email</small></span></button>
      </div>
      <div class="menu">
        <button data-x="backup"><span class="ic">${ic('save')}</span><span><b>Back up everything</b><small>${S.settings.lastBackup ? `Last backup ${esc(fmtDay(S.settings.lastBackup))}` : 'Never backed up'} · save to Files or iCloud Drive</small></span></button>
        <button data-x="restore"><span class="ic">${ic('upload')}</span><span><b>Restore from backup</b><small>Replaces the data on this phone</small></span></button>
        <button data-x="copies"><span class="ic">${ic('repeat')}</span><span><b>Recovery copies</b><small>Made automatically on this phone. Undo a mistake or a data problem</small></span></button>
      </div>
      <label class="f">Name on reports (optional)</label><input class="in" id="x-name" value="${esc(S.settings.reportName || '')}" placeholder="e.g. your name and date of birth" autocomplete="off">
      <p class="tiny muted" style="margin:10px 4px">Your data lives only on this phone. Nothing leaves it unless you share a file.</p>
      <details class="more"><summary>More</summary>
        ${C.hasSampleData(S) ? '<button class="btn sec" id="x-rmdemo" style="margin-bottom:8px">Remove sample data</button>' : ''}
        ${isBlank() ? '<button class="btn sec" id="x-demo" style="margin-bottom:8px">Load sample data</button>' : ''}
        <button class="btn sec" id="x-ocr" style="margin-bottom:8px">Check the label reader</button>
        <button class="btn danger" id="x-wipe">Erase all data on this phone</button>
        <p class="tiny muted" style="margin:10px 4px 0;text-align:center">Supps ${esc(C.APP_VERSION)}</p></details>`, {
      onMount: sh => {
        $('#x-r').onclick = e => { const b = e.target.closest('[data-d]'); if (b) { days = +b.dataset.d; draw(); } };
        $('#x-name').onchange = e => { S.settings.reportName = e.target.value.trim(); save(); };
        $$('[data-x]', sh).forEach(b => b.onclick = () => doExport(b.dataset.x, days));
        if ($('#x-demo')) $('#x-demo').onclick = () => { closeSheet(); loadDemo(); };
        if ($('#x-rmdemo')) $('#x-rmdemo').onclick = () => removeSample();
        $('#x-ocr').onclick = () => readerDetails();
        $('#x-wipe').onclick = wipe;
      },
    });
  };
  draw();
}
async function doExport(kind, days) {
  const nm = $('#x-name'); if (nm) { S.settings.reportName = nm.value.trim(); save(); }
  if ((kind === 'pdf' || kind === 'csv' || kind === 'txt') && !S.logs.length) return toast('Log some supplements first');
  const st = C.computeStats(S, { days });
  const tag = `${dayKey(st.from)}_to_${dayKey(st.to)}`;
  if (kind === 'pdf') {
    toast('Making PDF…', null, null, 1500);
    try {
      const { reportPDF } = await import('./pdf.js');
      const bytes = reportPDF(S, st, { name: S.settings.reportName });
      await shareFiles([new File([bytes], `supplement-report-${tag}.pdf`, { type: 'application/pdf' })], 'Supplement report');
    } catch (e) { console.error(e); toast('Couldn’t make the PDF'); }
  }
  if (kind === 'csv') {
    await shareFiles([
      mkFile(`supps-log-${tag}.csv`, C.csvLog(S, st.from), 'text/csv'),
      mkFile(`supps-daily-totals-${tag}.csv`, C.csvDaily(S, st), 'text/csv'),
      mkFile(`supps-averages-${tag}.csv`, C.csvTotals(S, st), 'text/csv'),
      mkFile(`supps-regimen-${tag}.csv`, C.csvRegimen(S, st), 'text/csv'),
      ...(S.meds.length ? [mkFile(`supps-medications-${tag}.csv`, C.csvMeds(S, st), 'text/csv')] : []),
      ...(S.checkins.length ? [mkFile(`supps-checkins-${stamp()}.csv`, C.csvCheckins(S), 'text/csv')] : []),
    ], 'Supplement data');
  }
  if (kind === 'txt') {
    const t = C.textSummary(S, st, { name: S.settings.reportName, meds: C.medReport(S, st).map(x => x.line) });
    try { await navigator.clipboard.writeText(t); toast('Summary copied. Paste it into a message.'); }
    catch (e) { await shareFiles([mkFile(`supplement-summary-${tag}.txt`, t, 'text/plain')], 'Supplement summary'); }
  }
  if (kind === 'copies') return copiesSheet();
  if (kind === 'backup') exportBackup();
  if (kind === 'restore') pickPhoto('#f-json', async f => {
    try {
      const text = await f.text();
      const d = JSON.parse(text);
      if (!Array.isArray(d.supps) || !Array.isArray(d.logs)) throw new Error('bad');
      if (!(await confirmBox('Replace data on this phone?', `The backup has ${plural(d.supps.length, 'supplement')} and ${plural(d.logs.length, 'log')}. What's on this phone now will be replaced.`, 'Restore', true))) return;
      await store.copyBefore(S, 'Before restoring a backup');
      S = await store.restoreJSON(text);
      save(); closeSheet(); qty = {}; go('log'); toast('Backup restored ✓');
    } catch (e) { if (e.message !== 'bad' && !(e instanceof SyntaxError)) console.error(e); toast('That file isn’t a Supps backup'); }
  });
}
const copyTime = c => `${fmtDay(c.ts)} ${fmtTime(c.ts)}`;
const copySize = c => `${plural(c.supps, 'supplement')}, ${plural(c.logs, 'log')}`;
async function useCopy(c) {
  const next = await store.readCopy(c.id);
  next.settings.lastBackup = Math.max(next.settings.lastBackup || 0, S.settings.lastBackup || 0);
  S = next; qty = {}; activeRoutine = null; logWhen = null; orderCache = null;
  save(); closeSheet(); go('log');
}
async function copiesSheet() {
  const list = await store.listCopies();
  sheet('Recovery copies', `<p class="small muted" style="margin-top:0">Supps keeps these on this phone by itself: the latest state, one a day for a week, and one before each big change. They don’t include photos, and they’re lost if the phone is lost or Supps is deleted, so still save a backup to Files or iCloud Drive.</p>
    ${list.length ? `<div class="menu">${list.map(c => `<button data-c="${esc(c.id)}"><span class="ic">${ic('clock')}</span><span><b>${esc(copyTime(c))}</b><small>${esc(c.why)} · ${esc(copySize(c))}</small></span></button>`).join('')}</div>` : '<div class="card small muted">No copies yet. The first is made after you save something.</div>'}`, {
    onMount: sh => $$('[data-c]', sh).forEach(b => b.onclick = async () => {
      const c = list.find(x => x.id === b.dataset.c);
      if (!(await confirmBox('Go back to this copy?', `From ${copyTime(c)}: ${copySize(c)}. What’s in Supps now is kept as another copy first.`, 'Go back to it'))) return;
      if (!(await store.copyBefore(S, 'Before going back to a copy')) && !(await confirmBox('Continue without a copy?', 'What’s in Supps now couldn’t be saved as a copy first.', 'Continue', true))) return;
      try { await useCopy(c); toast('Done. Your data is back to that copy.'); } catch (e) { console.error(e); toast('That copy couldn’t be read'); }
    }),
  });
}
/* Started with nothing saved, or with data that can't be read: offer the newest good copy before anything else. */
async function rescue() {
  const bad = store.found === 'damaged';
  await store.pinLatest(bad ? 'Before the data problem' : 'Before the data went missing');
  const c = (await store.listCopies()).find(x => x.supps || x.logs);
  if (!c && !bad) return; // a new install
  for (;;) {
    const v = await dialog(bad ? 'Your saved data couldn’t be read' : 'Your data is missing',
      c ? `Supps kept a copy from ${copyTime(c)}: ${copySize(c)}. Bring it back?` : 'There is no recovery copy on this phone. If you saved a backup file, restore it now.',
      [c ? { label: 'Bring it back', value: 'copy' } : { label: 'Restore from a backup file', value: 'file' },
        ...(bad ? [{ label: 'Save the damaged file', value: 'raw', cls: 'sec' }] : []), { label: 'Not now', value: null, cls: 'ghost' }]);
    if (v === 'raw') { await shareFiles([mkFile(`supps-damaged-${stamp()}.txt`, store.damagedText() || '', 'text/plain')], 'Supps damaged file'); continue; }
    if (v === 'file') { doExport('restore'); return; }
    if (v === 'copy') try { await useCopy(c); toast('Your data is back.', null, null, 6000); return; } catch (e) { console.error(e); toast('That copy couldn’t be read. Try another one.'); return copiesSheet(); }
    toast('The copies stay in Stats › Share › Recovery copies.', null, null, 6000);
    return;
  }
}
async function wipe() {
  if (!(await confirmBox('Erase everything?', 'All supplements, logs, check-ins and photos on this phone will be deleted, including the recovery copies. Make a backup first if unsure.', 'Erase', true))) return;
  if (!(await confirmBox('Really erase?', 'This can’t be undone.', 'Erase everything', true))) return;
  S = C.blankState(); await store.clearCopies(); save(); await store.photos.clear(); qty = {}; closeSheet(); go('log'); toast('All data erased');
}

/* ================================================================ SAMPLE DATA */
function loadDemo() {
  if (!isBlank()) return;
  const mk = (name, brand, form, ss, ings, stock) => ({ id: C.uid(), demo: true, name, brand, form, servingSize: ss, stock, created: Date.now(), ingredients: ings.map(([n, a, u]) => ({ name: n, amount: a, unit: u })) });
  const sp = [
    mk('Multivitamin', 'Sample Brand', 'tablet', 2, [['Vitamin A (as retinyl acetate and 50% as beta-carotene)', 900, 'mcg'], ['Vitamin C (as ascorbic acid)', 250, 'mg'], ['Vitamin D3 (as cholecalciferol)', 25, 'mcg'], ['Vitamin E (as d-alpha tocopheryl succinate)', 30, 'mg'], ['Thiamin', 1.2, 'mg'], ['Riboflavin', 1.3, 'mg'], ['Niacin (as niacinamide)', 16, 'mg'], ['Vitamin B6', 2, 'mg'], ['Folate (as folic acid)', 680, 'mcg DFE'], ['Vitamin B12', 50, 'mcg'], ['Zinc (as zinc oxide)', 11, 'mg'], ['Selenium', 55, 'mcg'], ['Magnesium (as magnesium oxide)', 100, 'mg']], 90),
    mk('Vitamin D3 + K2', 'Sample Brand', 'softgel', 1, [['Vitamin D3 (as cholecalciferol)', 125, 'mcg'], ['Vitamin K2 (as menaquinone-7)', 100, 'mcg']], 40),
    mk('Magnesium Glycinate', 'Sample Brand', 'capsule', 2, [['Magnesium (as magnesium glycinate)', 200, 'mg']], 18),
    mk('Fish Oil', 'Sample Brand', 'softgel', 2, [['EPA', 650, 'mg'], ['DHA', 450, 'mg']], 60),
    mk('Vitamin C', 'Sample Brand', 'capsule', 1, [['Vitamin C (as ascorbic acid)', 500, 'mg']], 100),
    mk('Zinc', 'Sample Brand', 'capsule', 1, [['Zinc (as zinc picolinate)', 30, 'mg']], 50),
  ];
  S = C.blankState(); S.supps = sp; S.demo = true;
  const now = Date.now();
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let d = 41; d >= 1; d--) {
    const base = C.startOfDay(C.addDays(now, -d));
    if (rnd() < .9) {
      const its = [{ s: sp[0].id, q: 2 }, { s: sp[1].id, q: 1 }, { s: sp[3].id, q: 2 }];
      if (rnd() < .55) its.push({ s: sp[4].id, q: rnd() < .3 ? 2 : 1 });
      if (d < 25 && rnd() < .5) its.push({ s: sp[5].id, q: 1 });
      S.logs.push({ id: C.uid(), demo: true, ts: base + 8 * 36e5 + Math.floor(rnd() * 50) * 6e4, items: its });
    }
    if (rnd() < .82) S.logs.push({ id: C.uid(), demo: true, ts: base + 21 * 36e5 + Math.floor(rnd() * 40) * 6e4, items: [{ s: sp[2].id, q: 2 }] });
    if (rnd() < .7) S.checkins.push({ id: C.uid(), demo: true, ts: base + 20 * 36e5, energy: 2 + Math.round(rnd() * 3), mood: 3 + Math.round(rnd() * 2), sleep: 2 + Math.round(rnd() * 3), digestion: 3 + Math.round(rnd() * 2), ...(rnd() < .2 ? { pain: 2, note: 'Mild headache in the afternoon' } : {}) });
  }
  S.routines = [{ id: C.uid(), demo: true, name: 'Morning', items: { [sp[0].id]: 2, [sp[1].id]: 1, [sp[3].id]: 2 } }, { id: C.uid(), demo: true, name: 'Evening', items: { [sp[2].id]: 2 } }];
  save(); qty = {}; go('log');
  toast('Sample data loaded. Remove it anytime with the button at the top.', null, null, 5000);
}

/* ================================================================ BOOT */
window.addEventListener('supps:save-error', () => toast('Phone storage is full. Make a backup, then remove old photos.', 'Backup', exportBackup, 8000));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && tab === 'log' && !sheetOpen()) renderLog(); });
let lastDay = dayKey(Date.now());
setInterval(() => { const k = dayKey(Date.now()); if (k !== lastDay) { lastDay = k; store.dailyCopy(S, k); if (!sheetOpen()) render(); } }, 60000);
$('#sheet-bg').onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
render();
store.persist();
if (store.found !== 'ok') rescue(); else store.dailyCopy(S, dayKey(Date.now()));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') store.flushCopies(); });
remindersFromLink();
window.addEventListener('hashchange', remindersFromLink);
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if ((hadController || wantUpdate) && !reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    // A new version waits until the app is idle (nothing half-done), then applies itself.
    const busy = () => sheetOpen() || Object.values(qty).some(v => v > 0) || document.getElementById('dialog-wrap');
    const apply = () => { if (reg.waiting && !busy()) reg.waiting.postMessage('skipWaiting'); };
    const offer = () => { if ((hadController || wantUpdate) && !busy()) { toast('Updating to the latest version…', null, null, 3000); setTimeout(apply, 1200); } };
    if (reg.waiting) offer();
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed') offer(); });
    });
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (reg.waiting) apply();
      else if (Date.now() - lastCheck > 30 * 60e3) { lastCheck = Date.now(); reg.update().catch(() => {}); }
    });
  }).catch(() => {});
}
window.__supps = { C, get S() { return S; }, set S(v) { S = v; }, render, store };
