/* Enzymes are printed in activity units (SPU, FU, HUT...), never mg. Made-up labels only: never put a real person's
   label here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';

const rowsOf = r => r.ingredients.map(i => [C.canonKey(i.name, i.unit), i.amount, i.unit]);
const HEAD = 'Supplement Facts\nServing Size 2 Capsules\nServings Per Container 30\n';
const WANT = [['Zinc', 11, 'mg'], ['Serrapeptase', 60000, 'SPU'], ['Nattokinase', 1500, 'FU'], ['Amylase', 9000, 'DU']];

test('enzyme rows keep their printed units, with footnote marks', () => {
  const r = C.parseLabel(HEAD + 'Amount Per Serving % Daily Value\nZinc (as zinc oxide) 11 mg 100%\nSerrapeptase 60,000 SPU** †\n(from a bacterial culture)\nNattokinase 1,500 FU*** †\nAmylase 9,000 DU †\n† Daily Value not established.');
  assert.deepEqual(rowsOf(r), WANT);
});
test('the same label copied column by column', () => {
  const r = C.parseLabel(HEAD + 'Zinc\n(as zinc oxide)\nSerrapeptase\nNattokinase\nAmylase\nAmount Per Serving\n11 mg\n60,000 SPU**\n1,500 FU***\n9,000 DU\n% Daily Value\n100%\n†\n†\n†\n† Daily Value not established.');
  assert.deepEqual(rowsOf(r), WANT);
});
test('the same label as one long line', () => {
  const r = C.parseLabel((HEAD + 'Amount Per Serving % Daily Value\nZinc 11 mg 100%\n(from zinc oxide and zinc citrate)\nSerrapeptase 60,000 SPU** †\n(from a bacterial culture)\nNattokinase 1,500 FU*** †\nAmylase 9,000 DU †\n† Daily Value not established.').replace(/\n/g, ' '));
  assert.deepEqual(rowsOf(r), WANT);
});
test('a digestive blend: every unit is kept, none becomes mg', () => {
  const units = ['HUT', 'SAPU', 'GDU', 'MCU', 'FIP', 'ALU', 'CU', 'GalU', 'AGU', 'XU', 'DP', 'USP units'];
  const r = C.parseLabel(HEAD + units.map((u, i) => `Enzyme${String.fromCharCode(97 + i)}ase ${(i + 1) * 100} ${u} †`).join('\n'));
  assert.deepEqual(r.ingredients.map(i => i.unit), units);
});
test('FCC lipase units, and LU that is really a misread IU', () => {
  const r = C.parseLabel(HEAD + 'Lipase 3,000 FCC LU †\nVitamin D3 1,000 LU 125%');
  assert.deepEqual(r.ingredients.map(i => i.unit), ['LU', 'IU']);
});
test('a chosen or typed unit never turns into mg', () => {
  for (const u of [...C.ENZYME_UNITS, ...C.UNIT_CHOICES, 'mEq', 'MU', 'PFU']) assert.equal(C.normUnit(u), u);
  assert.equal(C.normUnit('spu'), 'SPU'); assert.equal(C.normUnit('lu'), 'IU');
});
test('a smudged mg from the camera is still mg', () => {
  assert.equal(C.parseLabel(HEAD + 'Taurine 500 mq\nGlycine 200 m9').ingredients.map(i => i.unit).join(), 'mg,mg');
});
test('totals: units add up only with the same unit', () => {
  const now = new Date(2026, 11, 20, 12).getTime();
  const S = { ...C.blankState(), supps: [
    { id: 'a', name: 'A', form: 'capsule', servingSize: 1, ingredients: [{ name: 'Serratiopeptidase', amount: 60000, unit: 'SPU' }] },
    { id: 'b', name: 'B', form: 'capsule', servingSize: 1, ingredients: [{ name: 'Serrapeptase', amount: 20000, unit: 'SPU' }, { name: 'Nattokinase', amount: 100, unit: 'mg' }, { name: 'Nattokinase', amount: 2000, unit: 'FU' }] }],
  logs: [{ id: 'l', ts: now, items: [{ s: 'a', q: 1 }, { s: 'b', q: 1 }] }] };
  const st = C.computeStats(S, { days: 1, now });
  const got = st.ings.map(i => `${i.key} ${C.fmtAmount(i.total, i.unit)}`).sort();
  assert.deepEqual(got, ['Nattokinase 100 mg', 'Nattokinase 2,000 FU', 'Serrapeptase 80,000 SPU']);
  assert.match(C.csvRegimen(S, st), /60000,SPU/);
});
test('a long run of asterisks does not hang the reader', () => {
  const t0 = Date.now();
  C.parseLabel(HEAD + 'Zinc 11 mg Copper 1 mg Iron 5 mg ' + '*'.repeat(300) + ' x');
  assert.ok(Date.now() - t0 < 1000);
});
