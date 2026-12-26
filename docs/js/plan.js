/* Reminders (calendar file) and spacing between medications and supplements. No DOM, nothing leaves the phone.
   The spacing rules are a short list, each taken from the source it links to. They are not a full interaction
   checker, and the app says so wherever it shows them. */
import { perUnit, pad, fmtClock, startOfDay, addDays, dayKey } from './core.js';

/* ---------------------------------------------------------------- reminders */
export const validTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ''));
export const timeMin = t => (validTime(t) ? +t.slice(0, 2) * 60 + +t.slice(3) : null);
export const timeLabel = t => (validTime(t) ? fmtClock(timeMin(t)) : '');

const icsText = s => String(s).replace(/[\r\n]+/g, ' ').replace(/([\\;,])/g, '\\$1');
// Lines over 75 bytes are folded; counting every character as up to 3 bytes keeps this simple and safe.
const fold = l => { const cs = [...l], out = []; while (cs.length > 24 && new TextEncoder().encode(cs.join('')).length > 74) out.push(cs.splice(0, 24).join('')); out.push(cs.join('')); return out.join('\r\n '); };
/* One repeating daily event with an alert per reminder. Times have no time zone, so 8:00 stays 8:00 when travelling.
   items: [{ id, name, time: 'HH:MM' }]. Only the reminder's name is in the file, never supplement names. */
export function remindersICS(items, now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Supps//Reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const it of items) {
    if (!validTime(it.time)) continue;
    const m = timeMin(it.time), d = new Date(now), passed = d.getHours() * 60 + d.getMinutes() >= m;
    if (passed) d.setDate(d.getDate() + 1);
    L.push('BEGIN:VEVENT', `UID:${String(it.id).replace(/[^\w-]/g, '')}-${it.time.replace(':', '')}@supps`, `DTSTAMP:${stamp}`,
      `DTSTART:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${it.time.replace(':', '')}00`, 'DURATION:PT5M', 'RRULE:FREQ=DAILY',
      `SUMMARY:${icsText(it.name)}`, 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(it.name)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
// The reminders in an address (after #, which browsers never send to a server), so Safari can add them to Calendar.
export const remindersHash = items => '#remind=' + encodeURIComponent(JSON.stringify(items.map(i => [i.id, i.name, i.time])));
export function parseRemindersHash(hash) {
  const m = String(hash || '').match(/^#remind=(.+)$/);
  if (!m) return null;
  try {
    const a = JSON.parse(decodeURIComponent(m[1]));
    const out = a.slice(0, 20).map(([id, name, time]) => ({ id: String(id).slice(0, 40), name: String(name).slice(0, 60), time })).filter(i => i.name && validTime(i.time));
    return out.length ? out : null;
  } catch (e) { return null; }
}

/* --------------------------------------------------------------- medications */
const SRC = {
  thyroid: ['Levothyroxine label (DailyMed)', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=2704cdb8-72a4-45cd-b718-d9723a284506'],
  cipro: ['Ciprofloxacin label (DailyMed)', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=e659af2b-b240-4afe-894e-962ae9c3d87f'],
  mg: ['NIH: Magnesium', 'https://ods.od.nih.gov/factsheets/Magnesium-HealthProfessional/'],
  zn: ['NIH: Zinc', 'https://ods.od.nih.gov/factsheets/Zinc-HealthProfessional/'],
  hse: ['Irish HSE: Tetracyclines', 'https://hse.ie/eng/services/list/2/gp/antibiotic-prescribing/drug-interactions/tetracyclines.html'],
  fe: ['GoodRx: Iron interactions', 'https://www.goodrx.com/classes/iron-supplements/interactions'],
  alen: ['Alendronate label (DailyMed)', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=00b5de12-6ee7-400f-92da-dcdc17249328'],
  tiv: ['Dolutegravir label (DailyMed)', 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=63df5af3-b8ac-4e76-9830-2dbb340af922'],
  gab: ['GoodRx: Magnesium interactions', 'https://www.goodrx.com/well-being/supplements-herbs/magnesium-interactions'],
  k: ['NIH: Vitamin K', 'https://ods.od.nih.gov/factsheets/VitaminK-HealthProfessional/'],
  e: ['NIH: Vitamin E', 'https://ods.od.nih.gov/factsheets/VitaminE-Consumer/'],
  natto: ['Memorial Sloan Kettering: Nattokinase', 'https://www.mskcc.org/cancer-care/integrative-medicine/herbs/nattokinase'],
};
/* names: matched as whole words in what the person types.
   rules: with = ingredient keys; after = hours to wait after the medication before taking the supplement;
   before = hours the supplement must come before the medication. A rule with `ask` has no safe gap: it is a question
   for the prescriber or pharmacist. Where a source gives a range, the longer gap is used. */
export const MED_CLASSES = {
  thyroid: { names: ['levothyroxine', 'synthroid', 'levoxyl', 'unithroid', 'euthyrox', 'tirosint', 'levo-t'], rules: [
    { with: ['Calcium', 'Iron', 'Magnesium'], after: 4, before: 4, src: SRC.thyroid }] },
  quinolone: { names: ['ciprofloxacin', 'cipro', 'levofloxacin', 'levaquin', 'ofloxacin'], rules: [
    { with: ['Calcium', 'Iron', 'Magnesium', 'Zinc'], after: 2, before: 6, src: SRC.cipro }] },
  moxifloxacin: { names: ['moxifloxacin', 'avelox', 'delafloxacin', 'baxdela'], rules: [
    { with: ['Calcium', 'Iron', 'Magnesium', 'Zinc'], ask: 'Minerals can lower how much of this antibiotic you absorb. Ask how many hours to leave between them.', src: SRC.zn }] },
  tetracycline: { names: ['doxycycline', 'minocycline', 'tetracycline', 'demeclocycline', 'vibramycin', 'doryx', 'minocin', 'solodyn'], rules: [
    { with: ['Magnesium'], after: 2, before: 6, src: SRC.mg }, { with: ['Zinc'], after: 2, before: 6, src: SRC.zn },
    { with: ['Calcium'], after: 3, before: 3, src: SRC.hse }, { with: ['Iron'], after: 3, before: 4, src: SRC.fe }] },
  bisphosphonate: { names: ['alendronate', 'fosamax', 'binosto'], rules: [
    { with: ['Magnesium'], after: 2, before: 2, src: SRC.mg },
    { with: ['Calcium', 'Iron', 'Zinc'], after: 0.5, before: 0, src: SRC.alen }] },
  dolutegravir: { names: ['dolutegravir', 'tivicay', 'triumeq', 'dovato', 'juluca'], rules: [
    { with: ['Calcium', 'Iron'], after: 2, before: 6, note: 'The label allows them together when both are taken with food.', src: SRC.tiv },
    { with: ['Magnesium'], after: 2, before: 6, src: SRC.tiv }] },
  penicillamine: { names: ['penicillamine', 'cuprimine', 'depen'], rules: [{ with: ['Zinc'], after: 1, before: 1, src: SRC.zn }] },
  gabapentin: { names: ['gabapentin', 'neurontin', 'gralise'], rules: [{ with: ['Magnesium'], after: 0, before: 2, src: SRC.gab }] },
  warfarin: { names: ['warfarin', 'coumadin', 'jantoven'], rules: [
    { with: ['Vitamin K'], ask: 'Sudden changes in vitamin K can change how warfarin works. Keep the amount steady, and tell the person who manages your warfarin.', src: SRC.k },
    { with: ['Nattokinase'], ask: 'The source says people on blood thinners should avoid nattokinase because of bleeding risk. Ask before taking them together.', src: SRC.natto },
    { with: ['Vitamin E'], ask: 'Vitamin E supplements can raise bleeding risk with blood thinners. Ask whether your amount is fine.', src: SRC.e }] },
  bloodthinner: { names: ['apixaban', 'eliquis', 'rivaroxaban', 'xarelto', 'dabigatran', 'pradaxa', 'edoxaban', 'savaysa', 'clopidogrel', 'plavix', 'prasugrel', 'effient', 'ticagrelor', 'brilinta', 'aspirin', 'enoxaparin', 'lovenox', 'heparin'], rules: [
    { with: ['Nattokinase'], ask: 'The source warns of bleeding risk with blood thinners and aspirin. Ask before taking them together.', src: SRC.natto },
    { with: ['Vitamin E'], ask: 'Vitamin E supplements can raise bleeding risk with blood thinners. Ask whether your amount is fine.', src: SRC.e }] },
};
const words = s => ` ${String(s || '').toLowerCase().replace(/[^a-z0-9-]+/g, ' ').trim()} `;
export function medClass(name) {
  const w = words(name);
  for (const [k, c] of Object.entries(MED_CLASSES)) if (c.names.some(n => w.includes(` ${n} `))) return k;
  return null;
}
export const MED_NAMES = Object.values(MED_CLASSES).flatMap(c => c.names).map(n => n[0].toUpperCase() + n.slice(1)).sort();
const keysOf = s => new Set(perUnit(s).map(p => p.key));

/* Every rule that applies between the listed medications and the supplements in use. */
export function medRules(S) {
  const out = [];
  for (const m of (S.meds || []).filter(m => !m.archived)) {
    const c = MED_CLASSES[medClass(m.name)];
    if (!c) continue;
    for (const r of c.rules) {
      const hits = S.supps.filter(s => !s.archived).map(s => { const k = keysOf(s); return { s, keys: r.with.filter(x => k.has(x)) }; }).filter(x => x.keys.length);
      if (hits.length) out.push({ med: m, rule: r, supps: hits.map(h => h.s), keys: [...new Set(hits.flatMap(h => h.keys))] });
    }
  }
  return out;
}
export const hrs = h => (h === 0.5 ? '30 minutes' : `${h} hour${h === 1 ? '' : 's'}`);
export function ruleText(r) {
  if (r.ask) return r.ask;
  const n = r.note ? ' ' + r.note : '';
  if (r.after === r.before) return `Keep them at least ${hrs(r.after)} apart.${n}`;
  if (!r.before) return `Wait at least ${hrs(r.after)} after the medication.${n}`;
  if (!r.after) return `Take the medication at least ${hrs(r.before)} after the supplement.${n}`;
  return `Take the supplement at least ${hrs(r.after)} after the medication, or at least ${hrs(r.before)} before it.${n}`;
}
/* When a medication is (or was) taken on one day: logged entries, plus the usual times not yet covered by one.
   So a late dose moves the window, and a medication logged without a usual time still counts. */
function dosesOn(S, med, day) {
  const start = startOfDay(day), k = dayKey(start);
  const logged = S.logs.filter(l => dayKey(l.ts) === k && l.items.some(i => i.s === med.id)).map(l => l.ts).sort((a, b) => a - b);
  const usual = (med.times || []).filter(validTime).slice(logged.length).map(t => new Date(start).setHours(+t.slice(0, 2), +t.slice(3), 0, 0));
  return [...logged, ...usual];
}
/* Is this moment too close to a medication for this supplement?
   Returns null, or { med, at, until } (until = when the wait ends; null when the medication is still to come). */
export function timingAt(S, supp, ts, rules = medRules(S)) {
  let best = null;
  for (const x of rules) {
    if (x.rule.ask || !x.supps.includes(supp)) continue;
    for (const dd of [-1, 0, 1]) for (const at of dosesOn(S, x.med, addDays(ts, dd))) {
      const end = at + x.rule.after * 36e5;
      if (ts >= at && ts < end) { if (!best || best.until == null || end > best.until) best = { med: x.med, at, until: end }; }
      else if (ts < at && ts > at - x.rule.before * 36e5 && !best) best = { med: x.med, at, until: null };
    }
  }
  return best;
}
/* The other way round: a supplement already logged within the published gap before this medication. */
export function suppNear(S, med, ts, rules = medRules(S)) {
  let best = null;
  for (const x of rules) if (x.med === med && !x.rule.ask && x.rule.before) for (const l of S.logs) {
    if (l.ts > ts || l.ts <= ts - x.rule.before * 36e5) continue;
    const supp = x.supps.find(s => l.items.some(i => i.s === s.id));
    if (supp && (!best || l.ts > best.at)) best = { supp, at: l.ts, gap: x.rule.before };
  }
  return best;
}
// The latest usual time that has passed today (by more than 30 minutes) without enough doses logged.
export function missedTime(S, med, now) {
  const d = new Date(now), min = d.getHours() * 60 + d.getMinutes(), k = dayKey(now);
  const passed = (med.times || []).filter(t => validTime(t) && timeMin(t) + 30 <= min);
  const n = S.logs.filter(l => dayKey(l.ts) === k && l.items.some(i => i.s === med.id)).length;
  return passed.length > n ? passed[passed.length - 1] : null;
}
