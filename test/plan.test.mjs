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
test('medicines survive migrate, and appear in the text summary only when listed', () => {
  assert.deepEqual(C.migrate({ version: 2, supps: [], logs: [] }).meds, []);
  const S = C.migrate({ version: 2, supps: [mg], logs: [{ id: 'l', ts: at(9), items: [{ s: 'Mag', q: 1 }] }], meds: [{ id: 'm', name: 'X', times: ['07:00'] }, null, {}] });
  assert.equal(S.meds.length, 1);
  const st = C.computeStats(S, { days: 7, now: at(12) });
  assert.match(C.textSummary(S, st, { meds: S.meds.map(P.medLine) }), /Medicines I listed: X \(7 AM\)/);
  assert.doesNotMatch(C.textSummary(S, st), /Medicines/);
});
