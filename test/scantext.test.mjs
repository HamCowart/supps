/* Labels read with iPhone's Scan Text (Apple's reader types the label into the Add box), in the layouts it produces.
   A made-up label: never put a real person's label here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';

const rows = [
  ['Vitamin C (as Sodium Ascorbate)', '120', 'mg', '133%'],
  ['Thiamin (as Thiamine Mononitrate)', '1.2', 'mg', '100%'],
  ['Vitamin B12 (as Methylcobalamin)', '50', 'mcg', '2,083%'],
  ['Calcium (as Calcium Lactate and|Calcium Citrate)', '130', 'mg', '10%'],
  ['Magnesium (as Magnesium Bisglycinate)', '84', 'mg', '20%'],
  ['Sodium (as Sodium Citrate)', '230', 'mg', '10%'],
  ['Potassium (as Potassium Chloride)', '470', 'mg', '10%'],
  ['Hibiscus Flower Powder', '40', 'mg', '*'],
];
const head = 'Supplement Facts\nServing Size: 1 Stick Pack (5 g)\nServings Per Container: 20\nAmount Per Serving\n% Daily Value\n';
const foot = '\n* Daily Value not established.\nOther Ingredients: Citric Acid, Natural Flavor.';
const one = r => r[0].replace('|', ' '), nm = r => r[0].replace('|', '\n');
const line = r => `${one(r)} ${r[1]} ${r[2]} ${r[3]}`;
const LAYOUTS = {
  'one row per line': rows.map(line).join('\n'),
  'each cell on its own line': rows.map(r => `${nm(r)}\n${r[1]} ${r[2]}\n${r[3]}`).join('\n'),
  'column by column': rows.map(nm).join('\n') + '\n' + rows.map(r => `${r[1]} ${r[2]}`).join('\n') + '\n' + rows.map(r => r[3]).join('\n'),
  'numbers and units apart': rows.map(nm).join('\n') + '\n' + rows.map(r => r[1]).join('\n') + '\n' + rows.map(r => r[2]).join('\n') + '\n' + rows.map(r => r[3]).join('\n'),
  'one long line': rows.map(line).join(' '),
};
const WANT = [['Vitamin C', 120, 'mg', 133], ['Thiamin', 1.2, 'mg', 100], ['Vitamin B12', 50, 'mcg', 2083], ['Calcium', 130, 'mg', 10],
  ['Magnesium', 84, 'mg', 20], ['Sodium', 230, 'mg', 10], ['Potassium', 470, 'mg', 10], ['Hibiscus Flower Powder', 40, 'mg', '*']];

for (const [k, body] of Object.entries(LAYOUTS)) {
  for (const text of [head + body + foot, (head + body + foot).replace(/\n/g, ' ')].slice(0, k === 'one long line' ? 2 : 1)) {
    test(`Scan Text layout: ${k}${text.includes('\n') ? '' : ' (header too)'}`, () => {
      const r = C.parseLabel(text);
      assert.equal(r.ingredients.length, WANT.length, r.ingredients.map(i => i.name).join(' | '));
      r.ingredients.forEach((i, j) => {
        const [name, amount, unit, dv] = WANT[j];
        assert.ok(i.name === name || i.name.startsWith(name + ' (as '), `${i.name} should be ${name}`);
        assert.equal(i.amount, amount, i.name); assert.equal(i.unit, unit, i.name); assert.equal(i.dv, dv, i.name);
        assert.equal(i.check, undefined, `${i.name}: ${i.check}`);
      });
      assert.equal(r.servingsPerContainer, 20);
    });
  }
}

test('vitamin and mineral rows get the name labels print, with the source kept in "(as …)"', () => {
  const r = C.parseLabel(`Supplement Facts
Serving Size 2 Capsules
Vitamin D3 (as Cholecalciferol) 25 mcg 125%
Vit. B-12 (as methylcobalamin) 500 mcg 20,833%
Cyanocobalamin 6 mcg 250%
Folic Acid 400 mcg DFE 100%
Magnesium Glycinate 200 mg 48%
Zinc Picolinate 11 mg 100%
Niacinamide 16 mg 100%
Ashwagandha Root Extract 300 mg *`);
  assert.deepEqual(r.ingredients.map(i => i.name), ['Vitamin D3 (as Cholecalciferol)', 'Vitamin B12 (as methylcobalamin)', 'Vitamin B12 (as Cyanocobalamin)',
    'Folic Acid', 'Magnesium (as Magnesium Glycinate)', 'Zinc (as Zinc Picolinate)', 'Niacin (as Niacinamide)', 'Ashwagandha Root Extract']);
  assert.ok(r.ingredients.every(i => !i.check), r.ingredients.map(i => i.check).join(' | '));
});

test('an amount that does not fit the label’s %DV is flagged', () => {
  const r = C.parseLabel('Supplement Facts\nServing Size 1 Scoop\nMagnesium (as Magnesium Citrate) 6 mg 24%\nSodium (as Sodium Chloride) 230 mg 10%');
  assert.match(r.ingredients[0].check, /24% DV \(≈ 101 mg\)/);
  assert.equal(r.ingredients[1].check, undefined);
});

test('a row whose nutrient name is missing is named from its %DV, and flagged', () => {
  // "Calcium Ascorbate…" words point at vitamin C, but 130 mg is 10% DV of calcium, not of vitamin C
  const r = C.parseLabel('Supplement Facts\nServing Size 1 Scoop\nCalcium Ascorbate and Calcium Citrate 130 mg 10%');
  assert.match(r.ingredients[0].name, /^Calcium \(as Calcium Ascorbate and Calcium Citrate\)$/);
  assert.match(r.ingredients[0].check, /best guess/);
});

test('smudges under a row (camera text) are dropped, real notes are kept', () => {
  const r = C.parseLabel('Supplement Facts\nServing Size 1 Scoop\nMagnesium (as Magnesium Citrate) 84 mg 20%\nate) SS TT 1_mag i IR.\nTurmeric Root Extract 500 mg *\nStandardized to 95% Curcuminoids', { ocr: true });
  assert.equal(r.ingredients[0].detail, undefined);
  assert.match(r.ingredients[1].detail || '', /Standardized to 95% Curcuminoids/);
});
