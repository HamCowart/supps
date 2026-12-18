import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';

const T0 = new Date(2026, 10, 1, 8, 0).getTime(); // Nov 1 2026, 8:00 local
const at = (day, h = 8, m = 0) => { const d = new Date(T0); d.setDate(d.getDate() + day); d.setHours(h, m, 0, 0); return d.getTime(); };

function fixture() {
  const S = C.blankState();
  S.supps = [
    { id: 'multi', name: 'Multi', form: 'tablet', servingSize: 2, ingredients: [{ name: 'Vitamin D3', amount: 25, unit: 'mcg' }, { name: 'Zinc (as zinc oxide)', amount: 11, unit: 'mg' }, { name: 'Vitamin A (as retinyl palmitate)', amount: 900, unit: 'mcg' }] },
    { id: 'd3', name: 'D3', form: 'softgel', servingSize: 1, ingredients: [{ name: 'Vitamin D3 (as cholecalciferol)', amount: 5000, unit: 'IU' }] },
    { id: 'zinc', name: 'Zinc', form: 'capsule', servingSize: 1, ingredients: [{ name: 'Zinc picolinate', amount: 30, unit: 'mg' }] },
    { id: 'mag', name: 'Magnesium', form: 'capsule', servingSize: 2, ingredients: [{ name: 'Magnesium', amount: 200, unit: 'mg' }] },
  ];
  for (let d = 0; d < 10; d++) {
    S.logs.push({ id: 'm' + d, ts: at(d, 8), items: [{ s: 'multi', q: 2 }, { s: 'd3', q: 1 }, ...(d % 2 ? [{ s: 'zinc', q: 1 }] : [])] });
    S.logs.push({ id: 'e' + d, ts: at(d, 21), items: [{ s: 'mag', q: 2 }] });
  }
  return S;
}

test('averages, %DV, UL days and sources', () => {
  const S = fixture();
  const st = C.computeStats(S, { days: 30, now: at(9, 22) });
  assert.equal(st.N, 10, 'clamped to first activity');
  assert.equal(st.daysLogged, 10);
  assert.equal(st.streak, 10);
  const D = st.ings.find(i => i.key === 'Vitamin D');
  assert.equal(D.unit, 'mcg');
  assert.equal(C.inUnit(D.avg, D.unit), 150); // 25 + 125
  assert.equal(Math.round(D.dvPct), 750);
  assert.equal(D.ulDays, 10);
  assert.ok(D.overUL);
  assert.deepEqual(D.sources.map(s => [s.sid, Math.round(s.pct)]), [['d3', 83], ['multi', 17]]);
  const Z = st.ings.find(i => i.key === 'Zinc');
  assert.equal(C.inUnit(Z.avg, 'mg'), 11 + 15);
  assert.equal(C.inUnit(Z.max, 'mg'), 41);
  assert.equal(Z.ulDays, 5); // odd days: 11 + 30 = 41 > 40
  const M = st.ings.find(i => i.key === 'Magnesium');
  assert.equal(C.inUnit(M.avg, 'mg'), 200);
  assert.ok(!M.overUL);
  const A = st.ings.find(i => i.key === 'Vitamin A');
  assert.equal(A.unit, 'mcg RAE');
  const ins = C.insights(S, st);
  assert.ok(ins.some(x => x.kind === 'ul' && x.key === 'Vitamin D'));
  assert.ok(ins.some(x => x.kind === 'overlap' && x.key === 'Zinc'));
  const su = st.supps.find(x => x.sid === 'zinc');
  assert.equal(su.daysTaken, 5);
  assert.equal(su.adherence, 0.5);
  assert.equal(C.fmtClock(st.supps.find(x => x.sid === 'mag').typicalMin), '9 PM');
});

test('formula change keeps old amounts for old logs', () => {
  const S = fixture();
  const d3 = S.supps.find(s => s.id === 'd3');
  d3.past = [{ until: at(5, 0), servingSize: 1, ingredients: d3.ingredients }];
  d3.ingredients = [{ name: 'Vitamin D3', amount: 50, unit: 'mcg' }];
  const st = C.computeStats(S, { days: 0, now: at(9, 22) });
  const D = st.ings.find(i => i.key === 'Vitamin D');
  // days 0-4: 25 + 125 ; days 5-9: 25 + 50
  assert.equal(C.inUnit(D.total, 'mcg'), 5 * 150 + 5 * 75);
});

test('per-unit cache refreshes after an edit', () => {
  const S = fixture();
  const st1 = C.computeStats(S, { days: 0, now: at(9, 22) });
  const m1 = st1.ings.find(i => i.key === 'Magnesium').total;
  const mag = S.supps.find(s => s.id === 'mag');
  mag.ingredients = [{ name: 'Magnesium', amount: 100, unit: 'mg' }];
  const st2 = C.computeStats(S, { days: 0, now: at(9, 22) });
  assert.equal(st2.ings.find(i => i.key === 'Magnesium').total, m1 / 2);
});

test('period windows and DST-safe day lists', () => {
  const days = C.dayRange(new Date(2026, 2, 7).getTime(), new Date(2026, 2, 10).getTime());
  assert.deepEqual(days, ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10']);
  const fall = C.dayRange(new Date(2026, 9, 31).getTime(), new Date(2026, 10, 3).getTime());
  assert.equal(fall.length, 4);
  const S = fixture();
  const st = C.computeStats(S, { days: 7, now: at(9, 22) });
  assert.equal(st.N, 7);
  assert.equal(st.days[0], C.dayKey(at(3)));
});

test('quick order puts what is usually taken now first', () => {
  const S = fixture();
  const morning = C.quickOrder(S, at(10, 8, 30));
  assert.deepEqual(morning.order.slice(0, 2).map(s => s.id).sort(), ['d3', 'multi']);
  assert.equal(morning.usualQty('multi'), 2);
  const evening = C.quickOrder(S, at(10, 21, 15));
  assert.equal(evening.order[0].id, 'mag');
  assert.equal(C.similarLog(S, at(10, 20, 30)).id, 'e9');
});

test('csv exports are well-formed', () => {
  const S = fixture();
  S.logs[0].note = 'with "breakfast", eggs';
  const st = C.computeStats(S, { days: 0, now: at(9, 22) });
  const log = C.csvLog(S);
  assert.ok(log.startsWith('\uFEFFdate,time,supplement'));
  assert.ok(log.includes('"with ""breakfast"", eggs"'));
  const lines = log.trim().split('\r\n');
  assert.equal(lines.length, 1 + 10 * 3 + 10 * 1 + 5 * 1 + 10 * 1); // multi(3 ings) + d3 + zinc on odd days + mag
  assert.ok(C.csvDaily(S, st).split('\r\n')[1].startsWith('2026-11-01,'));
  assert.ok(C.csvTotals(S, st).includes('Vitamin D,150,'));
  assert.ok(C.csvRegimen(S, st).includes('Zinc,,capsule,1,Zinc picolinate,Zinc,30,mg,0.5,5,10'));
  const txt = C.textSummary(S, st, { name: 'Test' });
  assert.match(txt, /Vitamin D: 150 mcg \(750% DV; above UL of 100 mcg on 10 days\)/);
});

test('migrate v1 data', () => {
  const v1 = { version: 1, supps: [{ id: 'a', name: 'A', servingSize: '2', ingredients: [], photo: 'data:x' }], logs: [{ id: 'l', ts: 5, items: [{ sid: 'a', name: 'A', qty: 3, per: [] }] }], checkins: [], routines: [] };
  const S = C.migrate(v1);
  assert.equal(S.version, 2);
  assert.deepEqual(S.logs[0].items, [{ s: 'a', q: 3 }]);
  assert.equal(S.supps[0].thumb, 'data:x');
  assert.equal(S.supps[0].servingSize, 2);
});

test('check-in comparison', () => {
  const S = fixture();
  S.checkins = [];
  for (let d = 0; d < 10; d++) S.checkins.push({ id: 'c' + d, ts: at(d, 20), energy: d % 2 ? 4 : 2, pain: d % 2 ? 1 : 3 });
  const st = C.computeStats(S, { days: 0, now: at(9, 22) });
  const rows = C.compareMetrics(S, st);
  const z = rows.find(r => r.sid === 'zinc' && r.metric.k === 'energy' && r.type === 'with');
  assert.equal(z.a, 4); assert.equal(z.b, 2); assert.equal(z.d, 2);
  const zp = rows.find(r => r.sid === 'zinc' && r.metric.k === 'pain');
  assert.equal(zp.d, 2, 'lower pain counts as better');
});

test('number formatting', () => {
  assert.equal(C.fmtNum(41666.67), '41,667');
  assert.equal(C.fmtNum(12.25), '12.3');
  assert.equal(C.fmtNum(2.5), '2.5');
  assert.equal(C.fmtNum(0.125), '0.13');
  assert.equal(C.fmtNum(0.0125), '0.013');
  assert.equal(C.fmtNum(1000), '1,000');
  assert.equal(C.fmtNum(-0.0001), '0');
});
