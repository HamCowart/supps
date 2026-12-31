/* Ingredient groups, comparisons, symptoms, lab results, one-change trials and cost. No DOM.
   Everything here counts and compares what was logged. It never says why something changed. */
import { DAY, dayKey, startOfDay, addDays, dayRange, parseDayKey, computeStats, dailyMetric, metricsOf, regimenDates, NUTRIENTS, inUnit, fmtNum, toCSV, isoLocal, fmtDate, plural } from './core.js';

const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

/* ------------------------------------------------------- ingredient groups */
export const GROUPS = [['vit', 'Vitamins'], ['min', 'Minerals'], ['herb', 'Herbs'], ['enz', 'Enzymes'], ['amino', 'Amino acids'], ['fat', 'Omega and oils'], ['gut', 'Probiotics and fiber'], ['other', 'Other'], ['macro', 'Food values']];
export const groupName = g => (GROUPS.find(x => x[0] === g) || [])[1] || 'Other';
const VITAMINS = /^vitamin |\(B\d+\)$|^(choline|beta-carotene|inositol)$/i;
const GROUP_RE = [
  ['enz', /\b(\w*(?:pept(?:id)?ase|kinase|protease|amylase|lipase|lactase|cellulase|galactosidase|glucoamylase|invertase|phytase|hemicellulase|xylanase|catalase|pectinase|diastase|glucanase)|bromelain|papain|trypsin|chymotrypsin|pancreatin|pepsin|rutozyme|enzymes?)\b/i],
  ['gut', /probiotic|lactobacill|bifido|saccharomyces|bacillus|psyllium|inulin|prebiotic|oligosaccharide|\b(fos|gos|xos)\b|butyrate|fiber/i],
  ['fat', /omega|\b(epa|dha|dpa|mct|cla|gla)\b|(fish|krill|algal|cod liver|flax\w*|borage|evening primrose|black seed|coconut|olive|hemp\w*) oil|linolenic|linoleic|phosphatidyl|lecithin|phospholipid/i],
  ['amino', /^(l-|d-|dl-|n-acetyl|acetyl-l-|acetyl l-)|\b(nac|glycine|taurine|creatine|theanine|carnitine|tyrosine|glutamine|arginine|citrulline|lysine|leucine|isoleucine|valine|bcaas?|eaas?|methionine|cysteine|tryptophan|5-htp|gaba|glutathione|collagen|beta-alanine|betaine|same|sam-e|ornithine|proline|serine|histidine|phenylalanine)\b/i],
  ['herb', /extract|root|\bleaf|leaves|\bbark\b|\bberry|berries|\bseeds?\b|flower|\bherb|mushroom|\bpowder\b|ashwagandha|curcumin|turmeric|rhodiola|ginkgo|ginseng|milk thistle|silymarin|garlic|ginger|cinnamon|green tea|egcg|bacopa|lion's mane|reishi|cordyceps|chaga|turkey tail|maitake|shiitake|spirulina|chlorella|black pepper|piperine|elderberry|echinacea|saw palmetto|berberine|quercetin|resveratrol|boswellia|valerian|chamomile|passionflower|lemon balm|holy basil|tulsi|maca|fenugreek|hawthorn|st\.? john|feverfew|cranberry|astragalus|licorice|nettle|dandelion|oregano|olive|pycnogenol|rutin|hesperidin|bioflavonoid|devil's claw|cat's claw|white willow|tart cherry|beet/i],
];
export function groupOf(i) {
  const key = typeof i === 'string' ? i : i.key, r = NUTRIENTS[key];
  if (r && r.macro) return 'macro';
  if (VITAMINS.test(key)) return 'vit';
  if (r || /^(silicon|lithium|strontium|sulfur|germanium)$/i.test(key)) return 'min';
  for (const [g, re] of GROUP_RE) if (re.test(key)) return g;
  return 'other';
}
// The groups present, in a fixed order, each with its own count and (where it can be added up) its daily weight.
export function ingredientGroups(ings) {
  return GROUPS.map(([g, name]) => {
    const list = ings.filter(i => groupOf(i) === g), mass = list.filter(i => i.fam === 'mass');
    return { g, name, n: list.length, weight: mass.reduce((a, i) => a + i.avg, 0), unweighed: list.length - mass.length };
  }).filter(x => x.n);
}
export const fmtWeight = v => (v >= 1e6 ? `${fmtNum(v / 1e6, 1)} g` : v >= 1e3 ? `${fmtNum(v / 1e3, 0)} mg` : `${fmtNum(v, 0)} mcg`);
export const ING_SORTS = [['dv', '% Daily Value'], ['amount', 'Amount'], ['taken', 'Most often taken'], ['name', 'Name']];
export function sortIngs(ings, by) {
  const name = (a, b) => a.key.localeCompare(b.key), rank = i => (i.fam === 'mass' ? 0 : i.fam === 'cfu' ? 1 : 2);
  const f = { dv: (a, b) => (b.dvPct ?? -1) - (a.dvPct ?? -1), amount: (a, b) => rank(a) - rank(b) || b.avg - a.avg, taken: (a, b) => b.daysTaken - a.daysTaken, name }[by] || name;
  return ings.slice().sort((a, b) => f(a, b) || name(a, b));
}

/* -------------------------------------------------------- the person's own groups */
export const GROUP_IDEAS = ['Sleep', 'Joints', 'Heart', 'Energy', 'Immune', 'Gut', 'Brain', 'Muscle'];
export const myGroups = S => [...new Set(S.supps.flatMap(s => s.groups || []))].sort((a, b) => a.localeCompare(b));
export const inGroup = (S, g) => new Set(S.supps.filter(s => (s.groups || []).includes(g)).map(s => s.id));

/* ------------------------------------------------------------ stock and cost */
export function daysLeft(S, s, now = Date.now()) {
  if (s.stock === '' || s.stock == null) return null;
  const since = now - 14 * DAY;
  let used = 0, first = Infinity;
  for (const l of S.logs) if (l.ts >= since) for (const it of l.items) if (it.s === s.id) { used += it.q; first = Math.min(first, l.ts); }
  if (!used) return null;
  const days = Math.max(1, Math.min(14, (now - first) / DAY + 1));
  return Math.floor(s.stock / (used / days));
}
export const unitCost = s => (+s.price > 0 && +s.size > 0 ? +s.price / +s.size : null);
export const money = v => (v > 0 && v < 0.01 ? 'under $0.01' : '$' + (Math.round(v * 100) / 100).toFixed(2));
// What was taken in the period, priced per capsule/scoop. Products without a price are listed, never guessed.
export function costs(S, st) {
  const rows = [], missing = [];
  for (const su of st.supps) {
    const s = st.byId.get(su.sid); if (!s) continue;
    const c = unitCost(s);
    if (c == null) { if (!s.archived) missing.push(s); continue; }
    rows.push({ s, perDay: c * su.units / st.N, unit: c });
  }
  rows.sort((a, b) => b.perDay - a.perDay);
  return { rows, missing, perDay: rows.reduce((a, r) => a + r.perDay, 0) };
}
export function reorderList(S, within = 14, now = Date.now()) {
  return [...S.supps, ...(S.meds || [])].filter(s => !s.archived).map(s => ({ s, days: s.stock !== '' && s.stock != null && +s.stock <= 0 ? 0 : daysLeft(S, s, now) })).filter(x => x.days != null && x.days <= within).sort((a, b) => a.days - b.days);
}

/* ------------------------------------------------------------ symptoms */
export const sevWord = n => (n <= 3 ? 'mild' : n <= 6 ? 'moderate' : 'severe');
export const symKey = n => String(n || '').trim().toLowerCase();
export function symptomSummary(S, from = 0, to = Infinity) {
  const m = new Map();
  for (const x of S.symptoms || []) {
    if (x.ts < from || x.ts > to) continue;
    const k = symKey(x.name); if (!m.has(k)) m.set(k, []); m.get(k).push(x);
  }
  return [...m.entries()].map(([k, xs]) => {
    xs.sort((a, b) => b.ts - a.ts);
    return { k, name: xs[0].name, n: xs.length, days: new Set(xs.map(x => dayKey(x.ts))).size, avg: mean(xs.map(x => x.sev)), worst: Math.max(...xs.map(x => x.sev)), last: xs[0], list: xs };
  }).sort((a, b) => b.last.ts - a.last.ts);
}

/* ------------------------------------------------------------ lab results */
// Common tests with their usual US unit and the ingredient people chart them against. No ranges: labs differ, so the
// range comes from the person's own report.
export const LAB_TESTS = [
  ['Vitamin D, 25-hydroxy', 'ng/mL', 'Vitamin D'], ['Vitamin B12', 'pg/mL', 'Vitamin B12'], ['Folate', 'ng/mL', 'Folate (B9)'],
  ['Ferritin', 'ng/mL', 'Iron'], ['Iron', 'mcg/dL', 'Iron'], ['Hemoglobin', 'g/dL', 'Iron'], ['Magnesium', 'mg/dL', 'Magnesium'], ['Zinc', 'mcg/dL', 'Zinc'],
  ['Calcium', 'mg/dL', 'Calcium'], ['Potassium', 'mmol/L', 'Potassium'], ['Sodium', 'mmol/L', 'Sodium'], ['Homocysteine', 'umol/L', 'Folate (B9)'],
  ['Total cholesterol', 'mg/dL'], ['LDL cholesterol', 'mg/dL'], ['HDL cholesterol', 'mg/dL'], ['Triglycerides', 'mg/dL', 'EPA'],
  ['Hemoglobin A1c', '%'], ['Glucose', 'mg/dL'], ['TSH', 'mIU/L'], ['Free T4', 'ng/dL'], ['hs-CRP', 'mg/L'], ['Creatinine', 'mg/dL'], ['eGFR', 'mL/min'], ['ALT', 'U/L'], ['AST', 'U/L'], ['Testosterone, total', 'ng/dL'],
];
export const labInfo = name => LAB_TESTS.find(t => symKey(t[0]) === symKey(name));
export const labFlag = l => (l.high != null && l.value > l.high ? 'above' : l.low != null && l.value < l.low ? 'below' : l.low != null || l.high != null ? 'in' : null);
export const labRange = l => (l.low != null && l.high != null ? `${fmtNum(l.low)}–${fmtNum(l.high)}` : l.high != null ? `up to ${fmtNum(l.high)}` : l.low != null ? `${fmtNum(l.low)} or more` : '');
export function labGroups(S) {
  const m = new Map();
  for (const l of S.labs || []) { const k = symKey(l.name); if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
  return [...m.entries()].map(([k, xs]) => { xs.sort((a, b) => a.ts - b.ts); return { k, name: xs[xs.length - 1].name, list: xs, last: xs[xs.length - 1], prev: xs.length > 1 ? xs[xs.length - 2] : null }; }).sort((a, b) => b.last.ts - a.last.ts || a.name.localeCompare(b.name));
}
// Average daily intake of one ingredient in the days before a blood draw. Null when nothing was being logged yet.
export function intakeBefore(S, ingKey, ts, days = 30) {
  const st = computeStats(S, { from: addDays(ts, -days), to: addDays(ts, -1) });
  if (!st.N || !st.logs.length) return null;
  const i = st.ings.find(x => x.key === ingKey);
  return { days: st.N, avg: i ? i.avg : 0, unit: i ? i.unit : (NUTRIENTS[ingKey] || {}).unit || 'mg' };
}

/* --------------------------------------------------- compare two periods */
export function periodPresets(now = Date.now()) {
  const t0 = startOfDay(now), d = new Date(t0), m0 = new Date(d.getFullYear(), d.getMonth(), 1).getTime(), p0 = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const last = n => ({ a: { from: addDays(t0, -(2 * n - 1)), to: addDays(t0, -n), label: `The ${n} days before` }, b: { from: addDays(t0, -(n - 1)), to: now, label: `Last ${n} days` } });
  return [
    { k: '30', name: 'Last 30 days and the 30 before', ...last(30) },
    { k: 'month', name: 'This month and last month', a: { from: p0, to: addDays(m0, -1), label: 'Last month' }, b: { from: m0, to: now, label: 'This month' } },
    { k: '7', name: 'Last 7 days and the 7 before', ...last(7) },
    { k: '90', name: 'Last 90 days and the 90 before', ...last(90) },
  ];
}
// Before and after a date: up to 30 days on each side, the same length where possible.
export function aroundDate(ts, now = Date.now(), n = 30) {
  const t = startOfDay(ts), after = Math.max(1, Math.min(n, dayRange(t, now).length));
  return { a: { from: addDays(t, -after), to: addDays(t, -1), label: 'Before' }, b: { from: t, to: Math.min(now, addDays(t, after) - 1), label: 'After' } };
}
export function comparePeriods(S, a, b) {
  const A = computeStats(S, a), B = computeStats(S, b);
  const keys = new Map([...A.ings, ...B.ings].map(i => [i.k, i]));
  const change = (x, y) => (x > 0 ? (y - x) / x * 100 : y > 0 ? Infinity : 0);
  const ings = [...keys.values()].filter(i => !i.macro).map(i => {
    const x = A.ings.find(q => q.k === i.k), y = B.ings.find(q => q.k === i.k), va = x ? x.avg : 0, vb = y ? y.avg : 0;
    return { k: i.k, key: i.key, unit: (y || x).unit, a: va, b: vb, change: change(va, vb) };
  }).sort((p, q) => Math.min(1e6, Math.abs(q.change)) - Math.min(1e6, Math.abs(p.change)) || p.key.localeCompare(q.key));
  const supps = [...new Set([...A.supps, ...B.supps].map(s => s.sid))].filter(id => A.byId.has(id)).map(id => {
    const x = A.supps.find(s => s.sid === id), y = B.supps.find(s => s.sid === id);
    return { id, name: A.byId.get(id).name, a: x ? x.daysTaken : 0, b: y ? y.daysTaken : 0 };
  });
  const feel = metricsOf(S).map(m => { const v = st => st.checks.filter(c => c[m.k]).map(c => c[m.k]), x = v(A), y = v(B); return { m, a: mean(x), b: mean(y), na: x.length, nb: y.length }; }).filter(r => r.na || r.nb);
  const sa = symptomSummary(S, A.from, A.to), sb = symptomSummary(S, B.from, B.to);
  const symptoms = [...new Map([...sb, ...sa].map(x => [x.k, x.name])).entries()].map(([k, name]) => { const x = sa.find(q => q.k === k), y = sb.find(q => q.k === k); return { name, a: x ? x.days : 0, b: y ? y.days : 0 }; });
  return { A, B, ings, supps, feel, symptoms, ok: !!(A.N && B.N && (A.logs.length || A.checks.length) && (B.logs.length || B.checks.length)) };
}

/* ---------------------------------------------------- compare anything
   A series is one value a day (null = nothing recorded). Intake with no entry is a real 0; a rating or symptom with no
   entry is unknown for ratings and "none logged" for symptoms. Each keeps its own scale: they are never put on one axis. */
export function comparables(S, st) {
  return [
    ...st.supps.filter(x => st.byId.has(x.sid)).map(x => ({ id: 's:' + x.sid, name: st.byId.get(x.sid).name, kind: 'Supplements' })),
    ...st.meds.map(x => ({ id: 's:' + x.sid, name: st.byId.get(x.sid).name, kind: 'Medications' })),
    ...st.ings.filter(i => !i.macro).map(i => ({ id: 'i:' + i.k, name: i.key, kind: 'Ingredients' })).sort((a, b) => a.name.localeCompare(b.name)),
    ...metricsOf(S).filter(m => st.checks.some(c => c[m.k])).map(m => ({ id: 'm:' + m.k, name: m.l, kind: 'How you feel' })),
    ...symptomSummary(S, st.from, st.to).map(x => ({ id: 'y:' + x.k, name: x.name, kind: 'Symptoms' })),
    ...labGroups(S).filter(g => g.list.some(l => l.ts >= st.from && l.ts <= st.to)).map(g => ({ id: 'l:' + g.k, name: g.name, kind: 'Lab results' })),
  ];
}
export function series(S, st, id) {
  const t = id[0], k = id.slice(2), idx = new Map(st.days.map((d, i) => [d, i])), out = { id, t };
  const known = n => parseDayKey(st.days[n]) >= st.since; // before anything was logged, intake is unknown, not zero
  if (t === 'i') { const i = st.ings.find(x => x.k === k); if (!i) return null; return { ...out, name: i.key, unit: i.unit, intake: true, vals: i.perDay.map((v, n) => (known(n) ? inUnit(v, i.unit) : null)) }; }
  if (t === 's') {
    const s = st.byId.get(k), su = st.supps.find(x => x.sid === k); if (!s) return null;
    const vals = su ? su.perDay.slice() : new Array(st.N).fill(0);
    if (!su) for (const l of st.logs) for (const it of l.items) if (it.s === k && idx.has(dayKey(l.ts))) vals[idx.get(dayKey(l.ts))] += +it.q || 0;
    return { ...out, name: s.name, unit: '', form: s.form, intake: true, vals: vals.map((v, n) => (known(n) ? v : null)) };
  }
  if (t === 'm') { const m = metricsOf(S).find(x => x.k === k); if (!m) return null; return { ...out, name: m.l, unit: 'of 5', low: !!m.low, min: 1, max: 5, vals: dailyMetric(st.checks, st.days, k) }; }
  if (t === 'y') {
    const vals = new Array(st.N).fill(0); let name = k;
    for (const x of S.symptoms || []) if (symKey(x.name) === k && idx.has(dayKey(x.ts))) { const i = idx.get(dayKey(x.ts)); vals[i] = Math.max(vals[i], x.sev); name = x.name; }
    return { ...out, name, unit: 'of 10', low: true, symptom: true, max: 10, vals };
  }
  if (t === 'l') {
    const g = labGroups(S).find(x => x.k === k); if (!g) return null;
    const vals = new Array(st.N).fill(null);
    for (const l of g.list) if (l.unit === g.last.unit && idx.has(dayKey(l.ts))) vals[idx.get(dayKey(l.ts))] = l.value;
    return { ...out, name: g.name, unit: g.last.unit, lab: true, vals };
  }
  return null;
}
// Over about three months, one bar a day is too thin to read: use weekly averages.
export function bucket(vals, days, size = 7) {
  const v = [], d = [];
  for (let i = 0; i < vals.length; i += size) { const xs = vals.slice(i, i + size).filter(x => x != null); v.push(mean(xs)); d.push(days[i]); }
  return { vals: v, days: d };
}
// Average rating (or, for a symptom, the share of days it was logged) on days with and without an intake. Null until there are 3 of each.
export function withWithout(intake, other, minN = 3) {
  const w = [], wo = [];
  other.vals.forEach((v, i) => { if (v != null) (intake.vals[i] > 0 ? w : wo).push(other.symptom ? +(v > 0) : v); });
  return w.length >= minN && wo.length >= minN ? { a: mean(w), b: mean(wo), na: w.length, nb: wo.length } : null;
}

/* ------------------------------------------------------------ trials
   { id, sid, kind: 'start' | 'stop' | 'more' | 'less', from: start of first day, days, watch: ['m:energy', 'y:headache'], ended } */
export const TRIAL_KINDS = [['start', 'Start'], ['stop', 'Stop'], ['more', 'Take more'], ['less', 'Take less']];
export const trialTitle = (t, name) => `${({ start: 'Start', stop: 'Stop', more: 'More', less: 'Less' })[t.kind] || 'Try'} ${name || 'removed item'}`;
// Last moment of the trial's last day, whether planned or ended early.
export const trialEnd = t => Math.min(addDays(t.from, t.days) - 1, t.ended || Infinity);
export function trialState(t, now = Date.now()) {
  if (now < t.from) return { state: 'soon', day: 0 };
  const done = now > trialEnd(t);
  return { state: done ? 'done' : 'on', day: Math.min(t.days, dayRange(t.from, Math.min(now, trialEnd(t))).length) };
}
export function trialSummary(S, t, now = Date.now()) {
  const end = Math.min(trialEnd(t), now), n = dayRange(t.from, end).length;
  const before = { from: addDays(t.from, -Math.max(n, Math.min(14, t.days))), to: t.from - 1 }, during = { from: t.from, to: end };
  const A = computeStats(S, before), B = computeStats(S, during);
  const val = (st, id) => {
    const xs = id[0] === 'm' ? st.checks.filter(c => c[id.slice(2)]).map(c => c[id.slice(2)]) : null;
    if (xs) return { v: mean(xs), n: xs.length };
    const y = symptomSummary(S, st.from, st.to).find(x => x.k === id.slice(2));
    return { v: st.N ? (y ? y.days : 0) / st.N * 7 : null, n: st.N, sev: y ? y.avg : null };
  };
  const rows = t.watch.map(id => {
    const m = id[0] === 'm' ? metricsOf(S).find(x => x.k === id.slice(2)) : null, a = val(A, id), b = val(B, id);
    const sym = id[0] === 'y' ? (S.symptoms || []).find(x => symKey(x.name) === id.slice(2)) : null;
    if (id[0] === 'm' && !m) return null;
    return { id, name: m ? m.l : sym ? sym.name : id.slice(2), low: m ? !!m.low : true, perWeek: !m, a, b, enough: a.n >= 3 && b.n >= 3 };
  }).filter(Boolean);
  const taken = st => { let d = 0; const x = [...st.supps, ...st.meds].find(s => s.sid === t.sid); if (x) d = x.daysTaken; return d; };
  // Anything else that changed at the same time makes the result harder to read, so name it.
  const first = regimenDates(S), other = [];
  for (const s of [...S.supps, ...(S.meds || [])]) {
    if (s.id === t.sid) continue;
    const get = st => { const x = [...st.supps, ...st.meds].find(q => q.sid === s.id); return st.N ? (x ? x.daysTaken : 0) / st.N : 0; }, ra = get(A), rb = get(B), d = first.get(s.id);
    if (d && d.first >= t.from && d.first <= end) other.push(`${s.name} was new`);
    else if (n >= 5 && A.N >= 5 && ra >= 0.4 && rb < 0.1) other.push(`${s.name} stopped`);
    else if (n >= 5 && A.N >= 5 && Math.abs(ra - rb) >= 0.4) other.push(`${s.name} was taken ${rb > ra ? 'more' : 'less'} often`);
  }
  return { n, before: A, during: B, rows, takenBefore: taken(A), takenDuring: taken(B), other };
}

/* ------------------------------------------------------------ exports */
export const csvSymptoms = S => toCSV([['date', 'time', 'symptom', 'severity_1_to_10', 'note'], ...[...(S.symptoms || [])].sort((a, b) => a.ts - b.ts).map(x => [...isoLocal(x.ts).split(' '), x.name, x.sev, x.note])]);
export const csvLabs = S => toCSV([['date', 'test', 'value', 'unit', 'range_low', 'range_high', 'compared_with_range', 'note'], ...[...(S.labs || [])].sort((a, b) => a.ts - b.ts).map(l => [dayKey(l.ts), l.name, l.value, l.unit, l.low, l.high, ({ in: 'within', above: 'above', below: 'below' })[labFlag(l)] || '', l.note])]);
// Lines for the text summary and the PDF report.
export function healthLines(S, st) {
  return {
    symptoms: symptomSummary(S, st.from, st.to).map(x => `${x.name}: ${plural(x.n, 'time')} on ${plural(x.days, 'day')}, average severity ${fmtNum(x.avg, 1)} of 10, worst ${x.worst}`),
    labs: labGroups(S).flatMap(g => g.list.slice(-4)).map(l => { const f = labFlag(l), r = labRange(l); return `${l.name}: ${fmtNum(l.value)} ${l.unit} on ${fmtDate(l.ts)}${r ? ` (range on report ${r}${f === 'above' || f === 'below' ? `, ${f}` : ''})` : ''}`; }),
    trials: (S.trials || []).filter(t => t.from <= st.to && trialEnd(t) >= st.from).map(t => { const x = trialSummary(S, t, Math.min(Date.now(), trialEnd(t))), s = [...S.supps, ...(S.meds || [])].find(q => q.id === t.sid);
      return `${trialTitle(t, s && s.name)}, from ${fmtDate(t.from)}, ${plural(x.n, 'day')}${x.rows.filter(r => r.enough).map(r => `; ${r.name} ${fmtNum(r.a.v, 1)} before, ${fmtNum(r.b.v, 1)} during${r.perWeek ? ' (days a week)' : ''}`).join('')}${x.other.length ? `. Also changed: ${x.other.join(', ')}` : ''}`; }),
  };
}
