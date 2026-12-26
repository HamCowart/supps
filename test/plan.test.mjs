/* Reminders (calendar file, Safari link) and medicine spacing. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';
import * as P from '../docs/js/plan.js';

const at = (h, m = 0) => new Date(2026, 5, 10, h, m).getTime();
const mk = (name, ings) => ({ id: name, name, form: 'capsule', servingSize: 1, ingredients: ings.map(([n, a, u]) => ({ name: n, amount: a, unit: u })) });
const mg = mk('Mag', [['Magnesium (as magnesium glycinate)', 200, 'mg']]);
const multi = mk('Multi', [['Calcium (as calcium carbonate)', 200, 'mg'], ['Iron (as ferrous fumarate)', 18, 'mg'], ['Zinc', 11, 'mg'], ['Vitamin K2 (as menaquinone-7)', 90, 'mcg']]);
const natto = mk('Natto', [['Nattokinase', 2000, 'FU']]);
const state = (meds, supps = [mg, multi, natto]) => ({ ...C.blankState(), supps, meds });

test('reminder file: daily event with an alert, starting at the next time it is due', () => {
  const t = P.remindersICS([{ id: 'r1', name: 'Morning; supplements, daily', time: '08:00' }, { id: 'r2', name: 'Evening', time: '21:30' }, { id: 'x', name: 'Bad', time: '25:00' }], at(12));
  assert.equal((t.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.ok(t.includes('DTSTART:20260611T080000\r\n'), 'already passed today: tomorrow');
  assert.ok(t.includes('DTSTART:20260610T213000\r\n'), 'still to come: today');
  assert.ok(t.includes('SUMMARY:Morning\\; supplements\\, daily\r\n'));
  assert.ok(t.includes('RRULE:FREQ=DAILY\r\n') && t.includes('TRIGGER:PT0M'));
  assert.ok(t.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
  const long = P.remindersICS([{ id: 'r', name: '早上补充剂'.repeat(12), time: '08:00' }], at(12));
  assert.ok(long.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
  assert.ok(long.replace(/\r\n /g, '').includes('早上补充剂'.repeat(12)));
});
test('reminder link survives a round trip and ignores anything malformed', () => {
  const it = [{ id: 'a1', name: 'Morning & <b>', time: '07:15' }];
  assert.deepEqual(P.parseRemindersHash(P.remindersHash(it)), it);
  for (const h of ['', '#other', '#remind=', '#remind=%7B', '#remind=' + encodeURIComponent('[["a","x","99:99"]]'), '#remind=' + encodeURIComponent('{"a":1}')]) assert.equal(P.parseRemindersHash(h), null, h);
});
test('medicine names are matched as whole words', () => {
  assert.equal(P.medClass('Levothyroxine 50 mcg'), 'thyroid');
  assert.equal(P.medClass('SYNTHROID'), 'thyroid');
  assert.equal(P.medClass('Cipro'), 'quinolone');
  assert.equal(P.medClass('moxifloxacin'), 'moxifloxacin'); // needs a longer gap than its class: a question, not a number
  assert.equal(P.medClass('ibandronate'), null);
  assert.equal(P.medClass('Ciprotest'), null);
});
test('rules find the right supplements, and archived ones are left out', () => {
  const r = P.medRules(state([{ id: 'm', name: 'Levothyroxine', times: ['07:00'] }]));
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].supps.map(s => s.name), ['Mag', 'Multi']);
  assert.deepEqual(r[0].keys.sort(), ['Calcium', 'Iron', 'Magnesium']);
  assert.equal(P.ruleText(r[0].rule), 'Keep them at least 4 hours apart.');
  assert.equal(P.medRules(state([{ id: 'm', name: 'Levothyroxine', times: [] }], [{ ...mg, archived: true }])).length, 0);
  const w = P.medRules(state([{ id: 'm', name: 'Warfarin', times: [] }]));
  assert.deepEqual(w.map(x => x.keys[0]), ['Vitamin K', 'Nattokinase']);
  assert.ok(w.every(x => x.rule.ask));
});
test('timing: too close before, after, across midnight, and never for ask-only rules', () => {
  const S = state([{ id: 'm', name: 'Levothyroxine', times: ['07:00'] }]);
  assert.equal(P.timingAt(S, mg, at(9)).until, at(11));
  assert.equal(P.timingAt(S, mg, at(11)), null);
  assert.equal(P.timingAt(S, mg, at(2)), null);
  const b = P.timingAt(S, mg, at(4)); assert.equal(b.until, null); assert.equal(b.at, at(7));
  assert.equal(P.timingAt(S, natto, at(9)), null);
  const L = state([{ id: 'm', name: 'Synthroid', times: ['23:00'] }]);
  assert.equal(P.timingAt(L, mg, at(1)).until, at(3)); // yesterday's 11 PM dose
  assert.equal(P.timingAt(state([{ id: 'm', name: 'Warfarin', times: ['09:00'] }]), multi, at(9)), null);
  const D = state([{ id: 'm', name: 'doxycycline', times: ['20:00'] }]);
  assert.ok(P.timingAt(D, mg, at(15)) && !P.timingAt(D, mg, at(13)) && !P.timingAt(D, mg, at(22)));
});
test('every rule links its source, uses known ingredient names and has a gap or a question', () => {
  for (const [k, c] of Object.entries(P.MED_CLASSES)) for (const r of c.rules) {
    assert.match(r.src[1], /^https:\/\//, k);
    assert.ok(r.ask || r.after + r.before > 0, k);
    for (const w of r.with) assert.equal(C.canonKey(w, 'mg'), w);
  }
});
const med = (o = {}) => ({ id: 'm', name: 'Levothyroxine', strength: '50 mcg', form: 'tablet', dose: 1, stock: '', notes: '', times: ['07:00'], ...o });
const log = (id, h, items, m = 0) => ({ id, ts: at(h, m), items: items.map(([s, q]) => ({ s, q })) });

test('a medication listed in 2.6.0 gets the new fields; bad entries are dropped', () => {
  assert.deepEqual(C.migrate({ version: 2, supps: [], logs: [] }).meds, []);
  const S = C.migrate({ version: 2, supps: [], logs: [], meds: [{ id: 'm', name: 'X 5 mg', times: ['07:00', 'bad'] }, null, {}] });
  assert.deepEqual(S.meds, [{ id: 'm', name: 'X 5 mg', times: ['07:00'], form: 'tablet', dose: 1, strength: '', notes: '', stock: '' }]);
});
test('medications never enter supplement totals, units or day counts', () => {
  const S = state([med()]); S.logs = [log('a', 9, [['Mag', 1]]), log('b', 9, [['m', 1], ['Mag', 1]], 5)];
  const base = C.computeStats({ ...S, meds: [], logs: S.logs.map(l => ({ ...l, items: l.items.filter(i => i.s !== 'm') })) }, { days: 7, now: at(12) });
  // medication logged a week before the first supplement: doesn't stretch the period either
  S.logs.unshift({ id: 'z', ts: C.addDays(at(7), -5), items: [{ s: 'm', q: 1 }] });
  const st = C.computeStats(S, { days: 7, now: at(12) });
  assert.deepEqual(st.ings, base.ings); assert.deepEqual(st.supps, base.supps);
  assert.deepEqual([st.N, st.unitsPerDay, st.daysLogged], [base.N, base.unitsPerDay, base.daysLogged]);
  assert.deepEqual([st.meds.length, st.meds[0].doses, st.meds[0].daysTaken], [1, 1, 1]);
});
test('reports name medications, with the strength in use at the time', () => {
  const S = state([med({ strength: '75 mcg', past: [{ until: at(8), strength: '50 mcg' }] })]);
  S.logs = [log('a', 7, [['m', 1]]), log('b', 9, [['m', 2], ['Mag', 1]])];
  const st = C.computeStats(S, { days: 7, now: at(12) });
  const rows = C.csvLog(S).split('\r\n');
  assert.match(rows[1], /Levothyroxine,,1,tablet,50 mcg,.*medication$/);
  assert.match(rows[2], /Levothyroxine,,2,tablets,75 mcg,.*medication$/);
  assert.match(rows[3], /Mag,.*Magnesium,200,mg,,supplement$/);
  const t = C.textSummary(S, st, { meds: C.medReport(S, st).map(x => x.line) });
  assert.match(t, /Medications I listed:\n- Levothyroxine 75 mcg: 1 tablet at 7 AM, logged on 1 of 1 days/);
  assert.doesNotMatch(C.textSummary(S, st), /Medications/);
  assert.match(C.csvMeds(S, st), /Levothyroxine,75 mcg,tablet,1,07:00,2,1,1/);
});
test('spacing follows the logged dose, not only the usual time', () => {
  const S = state([med()]); S.logs = [log('a', 9, [['m', 1]])]; // two hours late
  assert.equal(P.timingAt(S, mg, at(12)).until, at(13));
  assert.equal(P.timingAt(S, mg, at(13)), null);
  const none = state([med({ times: [] })]); assert.equal(P.timingAt(none, mg, at(12)), null);
  none.logs = [log('a', 9, [['m', 1]])]; assert.equal(P.timingAt(none, mg, at(12)).until, at(13));
  assert.equal(P.medRules(state([med({ archived: true })])).length, 0);
});
test('a supplement already taken within the gap is noted for the medication', () => {
  const S = state([med({ times: ['12:00'] })]); S.logs = [log('a', 9, [['Mag', 1]])];
  assert.deepEqual([P.suppNear(S, S.meds[0], at(12)).gap, P.suppNear(S, S.meds[0], at(12)).at], [4, at(9)]);
  assert.equal(P.suppNear(S, S.meds[0], at(13)), null);
});
test('a usual time counts as not logged half an hour later, until a dose is logged', () => {
  const S = state([med({ times: ['07:00', '21:00'] })]);
  assert.equal(P.missedTime(S, S.meds[0], at(7, 20)), null);
  assert.equal(P.missedTime(S, S.meds[0], at(8)), '07:00');
  S.logs = [log('a', 8, [['m', 1]])];
  assert.equal(P.missedTime(S, S.meds[0], at(12)), null);
  assert.equal(P.missedTime(S, S.meds[0], at(22)), '21:00');
});
