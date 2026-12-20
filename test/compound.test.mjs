/* Mineral labels that print the mineral and then the whole compound ("Magnesium Malate 1,500 mg"): only the mineral
   counts. Made-up labels only: never put a real person's label here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';

const label = rows => C.parseLabel('Supplement Facts\nServing Size 2 Capsules\nAmount Per Serving % Daily Value\n' + rows.join('\n') + '\n† Daily Value not established.');
const DAY = 864e5, now = new Date(2026, 11, 20, 12).getTime();
const statsFor = ings => {
  const S = { ...C.blankState(), supps: [{ id: 's1', name: 'Test', form: 'capsule', servingSize: 2, ingredients: ings }],
    logs: [0, 1, 2].map(d => ({ id: 'l' + d, ts: now - d * DAY, items: [{ s: 's1', q: 2 }] })) };
  return C.computeStats(S, { days: 7, now });
};
const mg = st => st.ings.find(i => i.key === 'Magnesium');

for (const [salt, el, whole, dv] of [['malate', 200, 1300, 48], ['glycinate', 100, 600, 24], ['bisglycinate chelate', 120, 800, 29], ['citrate', 150, 1000, 36]]) {
  test(`Magnesium (as magnesium ${salt}) + Magnesium ${salt} row: only ${el} mg counts`, () => {
    const r = label([`Magnesium (as magnesium ${salt}) ${el} mg ${dv}%`, `Magnesium ${C.titleCase(salt)} ${whole.toLocaleString('en-US')} mg †`]);
    assert.equal(r.ingredients.length, 2);
    assert.equal(r.ingredients[1].name, 'Magnesium ' + C.titleCase(salt), 'the compound keeps its printed name');
    assert.equal(r.ingredients[1].amount, whole);
    const comp = C.compoundRows(r.ingredients);
    assert.equal(comp.size, 1); assert.ok(comp.has(r.ingredients[1]));
    const st = statsFor(r.ingredients.map(({ name, amount, unit }) => ({ name, amount, unit })));
    assert.equal(Math.round(C.inUnit(mg(st).avg, 'mg')), el);
  });
}

test('already saved as "Magnesium (as Magnesium Malate) 1500 mg" next to the 225 mg row: still not counted twice', () => {
  const st = statsFor([{ name: 'Magnesium (as magnesium malate)', amount: 225, unit: 'mg' }, { name: 'Magnesium (as Magnesium Malate)', amount: 1500, unit: 'mg' }]);
  assert.equal(Math.round(C.inUnit(mg(st).avg, 'mg')), 225);
  assert.ok(st.ings.some(i => i.key === 'Magnesium malate'), 'the compound is listed on its own');
});

test('a label with only a compound row still counts it as the mineral', () => {
  const st = statsFor([{ name: 'Magnesium Glycinate', amount: 200, unit: 'mg' }]);
  assert.equal(Math.round(C.inUnit(mg(st).avg, 'mg')), 200);
});

test('two different minerals, or one mineral in two different forms, are both counted', () => {
  assert.equal(C.compoundRows([{ name: 'Zinc (as zinc picolinate)', amount: 15, unit: 'mg' }, { name: 'Magnesium (as magnesium oxide)', amount: 100, unit: 'mg' }]).size, 0);
  assert.equal(C.compoundRows([{ name: 'Magnesium (as magnesium oxide)', amount: 100, unit: 'mg' }, { name: 'Magnesium (as magnesium glycinate)', amount: 50, unit: 'mg' }]).size, 0);
});

test('CSV regimen names the compound row as its own ingredient', () => {
  const S = { ...C.blankState(), supps: [{ id: 's1', name: 'Test', form: 'capsule', servingSize: 2, ingredients: [{ name: 'Magnesium (as magnesium malate)', amount: 225, unit: 'mg' }, { name: 'Magnesium Malate', amount: 1500, unit: 'mg' }] }] };
  const csv = C.csvRegimen(S, C.computeStats(S, { days: 7, now }));
  assert.match(csv, /Magnesium Malate,Magnesium malate,1500/);
});

test('after removing the compound row by hand, the one magnesium row counts as before', () => {
  const st = statsFor([{ name: 'Magnesium (as magnesium malate)', amount: 225, unit: 'mg' }]);
  assert.equal(Math.round(C.inUnit(mg(st).avg, 'mg')), 225);
});

test('serving given in mL with a drop count: one unit is a drop', () => {
  assert.deepEqual(C.parseServing('Serving Size: 0.5 mL (approx. 15 drops)').form, 'drop');
  assert.deepEqual(C.parseServing('Serving Size: 1 Dropperful (1 mL)').form, 'dropper');
});
