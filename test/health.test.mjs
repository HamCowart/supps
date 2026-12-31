/* Ingredient groups, comparisons, symptoms, labs, trials and cost: checked against numbers worked out by hand. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';
import * as H from '../docs/js/health.js';
import { reportPDF } from '../docs/js/pdf.js';

const NOW = new Date(2026, 11, 20, 18).getTime(), day = n => C.addDays(new Date(2026, 11, 20, 9).getTime(), -n);
const base = () => {
  const S = C.blankState();
  S.supps = [
    { id: 'mg', name: 'Magnesium', form: 'capsule', servingSize: 2, stock: 10, price: 24, size: 120, groups: ['Sleep'], ingredients: [{ name: 'Magnesium', amount: 200, unit: 'mg' }] },
    { id: 'd3', name: 'Vitamin D3', form: 'softgel', servingSize: 1, stock: '', ingredients: [{ name: 'Vitamin D3', amount: 50, unit: 'mcg' }] },
  ];
  // d3 daily for 40 days; mg (2 capsules) only in the last 10
  for (let i = 39; i >= 0; i--) S.logs.push({ id: 'l' + i, ts: day(i), items: [{ s: 'd3', q: 1 }, ...(i < 10 ? [{ s: 'mg', q: 2 }] : [])] });
  return S;
};

test('ingredients land in sensible groups', () => {
  const want = { vit: ['Vitamin D', 'Thiamin (B1)', 'Vitamin B12', 'Choline'], min: ['Magnesium', 'Zinc', 'Silicon'], enz: ['Serrapeptase', 'Nattokinase', 'Bromelain', 'Protease'], amino: ['L-Theanine', 'NAC', 'Creatine', '5-HTP', 'Collagen'], fat: ['EPA', 'Fish oil', 'Omega-3 (total)', 'ALA (omega-3)'], herb: ['Ashwagandha', 'Curcumin', 'Milk thistle', 'Green tea extract'], gut: ['Probiotics', 'Psyllium'], macro: ['Protein', 'Dietary fiber'], other: ['CoQ10', 'Melatonin', 'Something new'] };
  for (const [g, ks] of Object.entries(want)) for (const k of ks) assert.equal(H.groupOf(k), g, k);
});

test('group totals add up weights only, and say what they left out', () => {
  const ings = [{ key: 'Bromelain', fam: 'mass', avg: 200e3 }, { key: 'Papain', fam: 'mass', avg: 50e3 }, { key: 'Serrapeptase', fam: 'SPU', avg: 40000 }];
  assert.deepEqual(H.ingredientGroups(ings), [{ g: 'enz', name: 'Enzymes', n: 3, weight: 250e3, unweighed: 1 }]);
  assert.equal(H.fmtWeight(250e3), '250 mg');
  assert.deepEqual(H.sortIngs(ings, 'amount').map(i => i.key), ['Bromelain', 'Papain', 'Serrapeptase']);
});

test('a past period counts only its own days', () => {
  const S = base(); S.checkins = [{ id: 'c', ts: day(9), energy: 5 }];
  const st = C.computeStats(S, { from: day(19), to: C.startOfDay(day(9)) - 1 });
  assert.equal(st.N, 10); assert.equal(st.logs.length, 10); assert.equal(st.checks.length, 0);
  assert.deepEqual(st.ings.map(i => i.key), ['Vitamin D']);
});

test('filtering by one of your groups keeps averages per calendar day', () => {
  const S = base(), st = C.computeStats(S, { days: 30, now: NOW, only: H.inGroup(S, 'Sleep') });
  assert.equal(st.N, 30); assert.deepEqual(st.ings.map(i => i.key), ['Magnesium']);
  assert.ok(Math.abs(C.inUnit(st.ings[0].avg, 'mg') - 200 * 10 / 30) < 1e-9);
});

test('compare two periods: new, unchanged, and an empty side', () => {
  const S = base(), p = H.aroundDate(day(9), NOW);
  assert.equal(p.a.label, 'Before');
  const c = H.comparePeriods(S, p.a, p.b);
  assert.equal(c.A.N, 10); assert.equal(c.B.N, 10); assert.ok(c.ok);
  const mg = c.ings.find(i => i.key === 'Magnesium'), d = c.ings.find(i => i.key === 'Vitamin D');
  assert.equal(mg.change, Infinity); assert.equal(d.change, 0); assert.equal(c.ings[0], mg);
  assert.equal(H.comparePeriods(S, { from: day(400), to: day(380) }, p.b).ok, false);
});

test('month preset covers the whole of last month', () => {
  const m = H.periodPresets(new Date(2027, 0, 5, 12).getTime()).find(x => x.k === 'month');
  assert.equal(C.dayKey(m.a.from), '2026-12-01'); assert.equal(C.dayKey(m.a.to), '2026-12-31'); assert.equal(C.dayKey(m.b.from), '2027-01-01');
});

test('series: unrated days are unknown, days before the first log are unknown, not zero', () => {
  const S = base(); S.checkins = [{ id: 'c', ts: day(1), energy: 4 }]; S.symptoms = [{ id: 'y', ts: day(2), name: 'Headache', sev: 6 }, { id: 'z', ts: day(2), name: 'headache ', sev: 3 }];
  const st = C.computeStats(S, { from: day(49), to: NOW, whole: true });
  assert.equal(st.N, 50);
  const mg = H.series(S, st, 's:mg'), en = H.series(S, st, 'm:energy'), y = H.series(S, st, 'y:headache');
  assert.equal(mg.vals[0], null); assert.equal(mg.vals[20], 0); assert.equal(mg.vals[49], 2);
  assert.equal(en.vals.filter(v => v != null).length, 1); assert.equal(y.vals[47], 6);
  assert.deepEqual(H.bucket([1, null, 3, 5], ['a', 'b', 'c', 'd'], 2), { vals: [1, 4], days: ['a', 'c'] });
});

test('with and without needs three of each; symptoms compare as a share of days', () => {
  const x = { vals: [1, 1, 1, 0, 0, 0] };
  assert.deepEqual(H.withWithout(x, { vals: [5, 4, 3, 2, 2, 2] }), { a: 4, b: 2, na: 3, nb: 3 });
  assert.equal(H.withWithout(x, { vals: [5, 4, null, 2, 2, 2] }), null);
  assert.equal(H.withWithout(x, { symptom: true, vals: [0, 0, 0, 7, 7, 7] }).b, 1);
});

test('labs: range flags, and what was taken before the blood draw', () => {
  assert.equal(H.labFlag({ value: 24, low: 30, high: 100 }), 'below'); assert.equal(H.labFlag({ value: 30, low: 30 }), 'in'); assert.equal(H.labFlag({ value: 5 }), null);
  const b = H.intakeBefore(base(), 'Vitamin D', day(0)); assert.equal(b.days, 30); assert.equal(C.fmtAmount(b.avg, b.unit), '50 mcg');
  assert.equal(H.intakeBefore(base(), 'Vitamin D', day(100)), null);
});

test('a trial compares the same length before, and names other changes', () => {
  const S = base();
  for (let i = 0; i < 20; i++) S.checkins.push({ id: 'c' + i, ts: day(i), sleep: i < 10 ? 4 : 2 });
  const t = { id: 't', sid: 'mg', kind: 'start', from: C.startOfDay(day(9)), days: 10, watch: ['m:sleep', 'y:headache'] };
  S.symptoms = [{ id: 'y', ts: day(15), name: 'Headache', sev: 5 }]; S.trials = [t];
  assert.deepEqual(H.trialState(t, NOW), { state: 'on', day: 10 }); assert.equal(H.trialState(t, NOW + C.DAY).state, 'done');
  let x = H.trialSummary(S, t, NOW);
  assert.equal(x.n, 10); assert.equal(x.before.N, 10); assert.equal(x.takenBefore, 0); assert.equal(x.takenDuring, 10);
  assert.deepEqual([x.rows[0].a.v, x.rows[0].b.v, x.rows[0].enough], [2, 4, true]);
  assert.ok(Math.abs(x.rows[1].a.v - 0.7) < 1e-9); assert.equal(x.rows[1].b.v, 0); assert.deepEqual(x.other, []);
  S.supps.push({ id: 'zn', name: 'Zinc', form: 'capsule', servingSize: 1, ingredients: [] }); S.logs.push({ id: 'q', ts: day(5), items: [{ s: 'zn', q: 1 }] });
  assert.deepEqual(H.trialSummary(S, t, NOW).other, ['Zinc was new']);
  // ended early: later days don't count
  t.ended = day(5); assert.equal(H.trialSummary(S, t, NOW).n, 5); assert.equal(H.trialState(t, NOW).state, 'done');
});

test('cost: per day from what was logged; unpriced products are listed, not guessed', () => {
  const S = base(), c = H.costs(S, C.computeStats(S, { days: 30, now: NOW }));
  assert.ok(Math.abs(c.perDay - 0.2 * 20 / 30) < 1e-9); assert.deepEqual(c.missing.map(s => s.id), ['d3']);
  assert.equal(H.money(0.2), '$0.20'); assert.equal(H.money(0.004), 'under $0.01');
  assert.deepEqual(H.reorderList(S, 14, NOW).map(x => [x.s.id, x.days]), [['mg', 5]]);
});

test('2.7.0 data opens unchanged, and bad new records are dropped', () => {
  const old = { version: 2, supps: [{ id: 'a', name: 'A', form: 'capsule', servingSize: 1, ingredients: [] }], logs: [{ id: 'l', ts: 1, items: [{ s: 'a', q: 1 }] }], checkins: [], routines: [], meds: [], settings: { lastBackup: 5 } };
  const S = C.migrate(JSON.parse(JSON.stringify(old)));
  for (const k of Object.keys(old)) assert.deepEqual(S[k], old[k], k);
  const T = C.migrate({ ...old, symptoms: [null, { id: 'y', ts: 1, name: 'x', sev: 3 }, { id: 'n' }], labs: 'no', trials: [{ id: 't', sid: 'a', from: 1, days: 7 }] });
  assert.equal(T.symptoms.length, 1); assert.deepEqual(T.labs, []); assert.deepEqual(T.trials[0].watch, []);
});

test('Today: your own order wins, tucked and long-unused items are not on the first screen', () => {
  const S = base(); let q = C.quickOrder(S, NOW); assert.equal(q.order[0].id, 'd3');
  S.settings.order = 'mine'; S.supps[0].order = 0; S.supps[1].order = 1; q = C.quickOrder(S, NOW); assert.equal(q.order[0].id, 'mg');
  assert.ok(q.often(S.supps[0])); S.supps[0].offToday = true; assert.ok(!q.often(S.supps[0]));
  assert.ok(!C.quickOrder(S, NOW + 60 * C.DAY).often(S.supps[1]));
});

test('exports carry symptoms, labs and trials', () => {
  const S = base(); S.symptoms = [{ id: 'y', ts: day(2), name: 'Headache, left', sev: 6 }]; S.labs = [{ id: 'b', ts: day(3), name: 'Ferritin', value: 20, unit: 'ng/mL', low: 30 }];
  S.trials = [{ id: 't', sid: 'mg', kind: 'start', from: C.startOfDay(day(9)), days: 10, watch: ['m:sleep'] }];
  assert.match(H.csvSymptoms(S), /"Headache, left",6/); assert.match(H.csvLabs(S), /Ferritin,20,ng\/mL,30,,below/);
  const st = C.computeStats(S, { days: 30, now: NOW }), h = H.healthLines(S, st), t = C.textSummary(S, st, h);
  assert.match(t, /Symptoms I logged:\n- Headache, left: 1 time on 1 day/); assert.match(t, /Ferritin: 20 ng\/mL .*range on report 30 or more, below/); assert.match(t, /Start Magnesium/);
  const pdf = new TextDecoder('latin1').decode(reportPDF(S, st)); for (const w of ['Symptoms', 'Lab results', 'One-change trials']) assert.ok(pdf.includes(w), w);
});
