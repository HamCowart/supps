import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';
import { demoState } from './demo.mjs';

const laterId = (ms, tag) => (Date.now() + ms).toString(36) + tag;

test('remove sample data loaded by an older version (unmarked), keep own entries', () => {
  const S = demoState(); S.demo = true; // older versions only set S.demo
  const fish = S.supps.find(s => s.name === 'Fish Oil');
  const mine = { id: laterId(60e3, 'mine1'), name: 'My Magnesium', brand: 'Real Co', form: 'capsule', servingSize: 1, created: Date.now() + 60e3, ingredients: [{ name: 'Magnesium', amount: 120, unit: 'mg' }] };
  S.supps.push(mine);
  S.logs.push({ id: laterId(61e3, 'log01'), ts: Date.now(), items: [{ s: mine.id, q: 1 }, { s: fish.id, q: 2 }] });
  S.logs.push({ id: laterId(62e3, 'log02'), ts: Date.now(), items: [{ s: fish.id, q: 1 }] }); // own log of only a sample item
  S.checkins.push({ id: laterId(63e3, 'chk01'), ts: Date.now(), energy: 4 });
  S.routines.push({ id: laterId(64e3, 'rt001'), name: 'Mine', items: { [mine.id]: 1, [fish.id]: 2 } });
  assert.ok(C.hasSampleData(S));
  const counts = C.sampleCounts(S);
  assert.equal(counts.supps, 6); assert.equal(counts.routines, 2);
  const { S: out, removed } = C.removeSampleData(S);
  assert.equal(removed.length, 6);
  assert.deepEqual(out.supps.map(s => s.name), ['My Magnesium']);
  assert.equal(out.logs.length, 1);
  assert.deepEqual(out.logs[0].items, [{ s: mine.id, q: 1 }]);
  assert.equal(out.checkins.length, 1);
  assert.equal(out.routines.length, 1);
  assert.deepEqual(out.routines[0].items, { [mine.id]: 1 });
  assert.equal(out.demo, undefined);
  assert.equal(C.hasSampleData(out), false);
  assert.equal(S.supps.length, 7, 'input not mutated');
});

test('remove sample data marked demo:true (own items added seconds later are kept)', () => {
  const S = demoState(); S.demo = true;
  for (const a of [S.supps, S.logs, S.checkins, S.routines]) for (const x of a) x.demo = true;
  const mine = { id: C.uid(), name: 'Mine', form: 'capsule', servingSize: 1, ingredients: [] };
  S.supps.push(mine); S.logs.push({ id: C.uid(), ts: Date.now(), items: [{ s: mine.id, q: 1 }] });
  const { S: out } = C.removeSampleData(S);
  assert.equal(out.supps.length, 1); assert.equal(out.logs.length, 1); assert.equal(out.checkins.length, 0); assert.equal(out.routines.length, 0);
});

test('no sample data: nothing flagged or removed', () => {
  const S = demoState(); // brand is "Sample Brand" but S.demo is not set and nothing is marked
  assert.equal(C.hasSampleData(S), false);
  const { S: out } = C.removeSampleData(S);
  assert.equal(out.supps.length, S.supps.length); assert.equal(out.logs.length, S.logs.length);
});

test('idTime reads the creation time from ids', () => {
  const t = Date.now(), id = C.uid();
  assert.ok(Math.abs(C.idTime(id) - t) < 1000);
  assert.equal(C.idTime('s1'), 0); assert.equal(C.idTime(undefined), 0);
});
