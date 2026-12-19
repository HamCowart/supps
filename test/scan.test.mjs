// Reading labels from camera text and Live Text, and the photo clean-up (prep.js). The label here is made up
// (an electrolyte powder laid out like a real tub's panel: wrapped names, a brand name, a %DV column).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';
import * as P from '../docs/js/prep.js';

const brief = r => r.ingredients.map(i => `${C.canonKey(i.name, i.unit)}=${i.amount} ${i.unit}`);
const ROWS = [
  ['Vitamin C (as Ascorbic Acid)', '180', 'mg', '200%'],
  ['Niacin', '8', 'mg', '50%'],
  ['Vitamin B6 (as Pyridoxine HCl)', '2', 'mg', '118%'],
  ['Vitamin B12 (as Cyanocobalamin)', '60', 'mcg', '2,500%'],
  ['Pantothenic Acid (as Calcium-D-Pantothenate)', '5', 'mg', '100%'],
  ['Magnesium (as Magnesium Citrate)', '84', 'mg', '20%'],
  ['Zinc (as Zinc Gluconate)', '2.2', 'mg', '20%'],
  ['Manganese (as Manganese Gluconate)', '0.5', 'mg', '22%'],
  ['Sodium (as Sodium Chloride|and Sea Salt)', '230', 'mg', '10%'],
  ['Potassium (as Potassium Citrate and|Dipotassium Phosphate)', '470', 'mg', '10%'],
  ['Beet Root Powder', '50', 'mg', '*'],
  ['Brandix® L-Glutathione', '20', 'mg', '*'],
];
const WANT = ['Vitamin C=180 mg', 'Niacin (B3)=8 mg', 'Vitamin B6=2 mg', 'Vitamin B12=60 mcg', 'Pantothenic acid (B5)=5 mg', 'Magnesium=84 mg',
  'Zinc=2.2 mg', 'Manganese=0.5 mg', 'Sodium=230 mg', 'Potassium=470 mg', 'Beet root powder=50 mg', 'Glutathione=20 mg'];
const DV = [200, 50, 118, 2500, 100, 20, 20, 22, 10, 10, '*', '*'];
const HEAD = 'Supplement Facts\nServing Size: 6.5 Grams (Approx. 1 Scoop)\nServings Per Container: 30\nAmount Per Serving\n% Daily Value\n';
const FOOT = '\n* Daily Value not established.\nOther Ingredients: Citric Acid, Natural Flavors.';
const nm = r => r[0].replace('|', '\n');
const LAYOUTS = {
  'one row per line': ROWS.map(r => `${r[0].replace('|', ' ')} ${r[1]} ${r[2]} ${r[3]}`).join('\n'),
  'wrapped names, %DV on the second line': ROWS.map(r => (r[0].includes('|') ? `${r[0].split('|')[0]} ${r[1]} ${r[2]}\n${r[0].split('|')[1]} ${r[3]}` : `${r[0]} ${r[1]} ${r[2]} ${r[3]}`)).join('\n'),
  'each cell on its own line': ROWS.map(r => `${nm(r)}\n${r[1]} ${r[2]}\n${r[3]}`).join('\n'),
  'number and unit on separate lines': ROWS.map(r => `${nm(r)}\n${r[1]}\n${r[2]}\n${r[3]}`).join('\n'),
  'columns: names, amounts, %DV': ROWS.map(nm).join('\n') + '\n' + ROWS.map(r => `${r[1]} ${r[2]}`).join('\n') + '\n' + ROWS.map(r => r[3]).join('\n'),
  'columns: names, numbers, units, %DV': ROWS.map(nm).join('\n') + '\n' + ROWS.map(r => r[1]).join('\n') + '\n' + ROWS.map(r => r[2]).join('\n') + '\n' + ROWS.map(r => r[3]).join('\n'),
  'columns: names, then amount with %DV': ROWS.map(nm).join('\n') + '\n' + ROWS.map(r => `${r[1]} ${r[2]} ${r[3]}`).join('\n'),
  'columns: names, %DV, amounts': ROWS.map(nm).join('\n') + '\n' + ROWS.map(r => r[3]).join('\n') + '\n' + ROWS.map(r => `${r[1]} ${r[2]}`).join('\n'),
  'rows without %DV, then the %DV column': ROWS.map(r => `${r[0].replace('|', ' ')} ${r[1]} ${r[2]}`).join('\n') + '\n' + ROWS.map(r => r[3]).join('\n'),
};
for (const [name, body] of Object.entries(LAYOUTS)) {
  test(`Live Text layout: ${name}`, () => {
    const r = C.parseLabel(HEAD + body + FOOT);
    assert.deepEqual(brief(r), WANT);
    assert.deepEqual(r.ingredients.map(i => i.dv), DV);
    assert.ok(!r.ingredients.some(i => i.check), r.ingredients.filter(i => i.check).map(i => i.check).join('; '));
    assert.equal(r.ingredients[8].name, 'Sodium (as Sodium Chloride and Sea Salt)');
    assert.equal(r.servingSize, 1);
    assert.equal(r.form, 'scoop');
    assert.equal(r.stock, 30);
  });
}

test('serving size given as a weight: "6.5 Grams (Approx. 1 Scoop)" is one scoop', () => {
  assert.deepEqual(C.parseServing('Serving Size: 6.5 Grams (Approx. 1 Scoop)\nServings Per Container: 30'), { servingSize: 1, form: 'scoop', servingsPerContainer: 30 });
  assert.deepEqual(C.parseServing('Serving Size 2 Capsules\nServings Per Container 60'), { servingSize: 2, form: 'capsule', servingsPerContainer: 60 });
  assert.equal(C.parseServing('Serving Size: 1 Scoop (6.5 g)').servingSize, 1);
});

test('a brand name marked ® is not part of the ingredient', () => {
  assert.equal(C.canonKey('Brandix® L-Glutathione'), 'Glutathione');
  assert.equal(C.canonKey('Albion® Magnesium Bisglycinate'), 'Magnesium');
  assert.equal(C.canonKey('L-Glutathione (reduced)'), 'Glutathione');
});

test('camera text: garbled names, smudged units, lost decimal points and border bits are repaired', () => {
  const r = C.parseLabel(`Supplement Facts
Serving Size: 6.5 Grams (Approx. 1 Scoop)
Servings Per Container: 30
| Vitamun C (as Ascorbic Acid)              180 mg    200%
{ Neaan                         8 mg    50%
Yramin B6 (as Pyridoxine HCI)                2 m9    118%
© Vitamin B12 (as Cyanocobalamin)           60 meg 2.500%
1 Pantothenic Acid (as Calcium-D-Pantothenate)      5S mg   100%
| Magnesium (as Magn@sium Citrate) ~~ 84 mM    20%
| Manganese (as Manganese Gluconate)          05 mg    22%
| Potassium (as Potassium Citrate and         470 mg    10%
4 Dipotassium Phosphate)    ES, a
{| Brandix® L-Ghtathione         20 mg   oll`, { ocr: true });
  assert.deepEqual(brief(r), ['Vitamin C=180 mg', 'Niacin (B3)=8 mg', 'Vitamin B6=2 mg', 'Vitamin B12=60 mcg', 'Pantothenic acid (B5)=5 mg',
    'Magnesium=84 mg', 'Manganese=0.5 mg', 'Potassium=470 mg', 'Glutathione=20 mg']);
  const by = k => r.ingredients.find(i => C.canonKey(i.name, i.unit) === k);
  assert.equal(by('Vitamin C').name, 'Vitamin C (as Ascorbic Acid)');
  assert.equal(by('Vitamin B12').name, 'Vitamin B12 (as Cyanocobalamin)');
  assert.equal(by('Vitamin B12').dv, 2500);
  assert.equal(by('Pantothenic acid (B5)').name, 'Pantothenic Acid (as Calcium-D-Pantothenate)');
  assert.equal(by('Magnesium').name, 'Magnesium (as Magnesium Citrate)');
  assert.equal(by('Potassium').name, 'Potassium (as Potassium Citrate and Dipotassium Phosphate)');
  assert.equal(by('Glutathione').name, 'Brandix® L-Glutathione');
  // guessed names say so; names read correctly are not flagged
  assert.match(by('Niacin (B3)').check, /hard to read/);
  assert.match(by('Vitamin B6').check, /hard to read/);
  for (const k of ['Vitamin C', 'Vitamin B12', 'Pantothenic acid (B5)', 'Magnesium', 'Manganese', 'Potassium', 'Glutathione']) assert.ok(!by(k).check, k + ': ' + by(k).check);
});

test('camera text: names that are right are never changed', () => {
  const t = `Supplement Facts
Serving Size 1 Capsule
Vitamin D3 (as Cholecalciferol) 25 mcg 125%
Ashwagandha Root Extract 300 mg *
Black Pepper Fruit Extract 5 mg *
Lion's Mane Mushroom 500 mg *`;
  const a = C.parseLabel(t), b = C.parseLabel(t, { ocr: true });
  assert.deepEqual(b.ingredients.map(i => i.name), a.ingredients.map(i => i.name));
  assert.ok(!b.ingredients.some(i => i.check));
});

test('two readings of one photo are combined row by row', () => {
  const a = C.parseLabel(`Supplement Facts
Neaan 8 mg 80%
Vitamin B12 (as Cyanocobalamin) 60 mcg 250%
Zinc (as Zinc Gluconate) 2.2 mg`, { ocr: true });
  const b = C.parseLabel(`Supplement Facts
Niacin 8 mg 50%
Vitamin B12 (as Cyanocobalamin) 60 mcg 2,500%
Zrnc (as Zinc Gluconate) 2.2 mg 20%
Manganese (as Manganese Gluconate) 0.5 mg 22%`, { ocr: true });
  // the first reading "fixed" B12 to 6 mcg to match its misread 250%: the second reading shows 60 mcg is right
  assert.equal(a.ingredients[1].amount, 6);
  const r = C.mergeReads(a, b);
  assert.deepEqual(brief(r), ['Niacin (B3)=8 mg', 'Vitamin B12=60 mcg', 'Zinc=2.2 mg', 'Manganese=0.5 mg']);
  assert.deepEqual(r.ingredients.map(i => i.dv), [50, 2500, 20, 22]);
  assert.ok(!r.ingredients.some(i => i.check), r.ingredients.map(i => i.check).join('; '));
});

/* ---------- photo clean-up ---------- */
// A grey "panel": white paper, rows of dark blobs for text, thin printed lines between rows, all tilted by `tilt`
// degrees and bowed by `bow` px (like a tub), plus a border line down the left side.
function panel(w, h, tilt, bow) {
  const g = new Uint8Array(w * h).fill(235);
  const yAt = (x, y) => y + Math.tan(tilt * Math.PI / 180) * (x - w / 2) + bow * ((x - w / 2) / (w / 2)) ** 2;
  for (let row = 0; row < 12; row++) {
    const top = 80 + row * 60;
    for (let x = 30; x < w - 30; x++) {
      const yl = Math.round(yAt(x, top + 55));                  // the line under the row (3 px)
      for (let d = 0; d < 3; d++) if (yl + d >= 0 && yl + d < h) g[(yl + d) * w + x] = 30;
      if ((x % 40) < 22 && (x < w * 0.55 || (x > w * 0.7 && x < w * 0.8))) {  // "letters": name and amount columns
        const yt = Math.round(yAt(x, top + 20));
        for (let d = 0; d < 22; d++) if (yt + d >= 0 && yt + d < h) g[(yt + d) * w + x] = 40;
      }
    }
  }
  for (let y = 20; y < h - 20; y++) for (let x = 12; x < 16; x++) g[y * w + x] = 30; // border
  return g;
}
test('printed lines are found, the rows are straightened and the lines erased', () => {
  const w = 1200, h = 900;
  for (const [tilt, bow] of [[0, 0], [3, 0], [-2.5, 12], [6, -8]]) {
    const ink = P.inkMask(P.normalize(panel(w, h, tilt, bow), w, h), w, h);
    const rules = P.findRules(ink, w, h);
    assert.equal(rules.length, 12, `tilt ${tilt}, bow ${bow}: found ${rules.length} lines`);
    const r = P.cleanPanel(panel(w, h, tilt, bow), w, h);
    // after straightening, each text row is level: its "letters" start on the same image row everywhere
    const firstDark = x => { for (let y = 60; y < h; y++) if (r.gray[y * w + x] < 128) return y; return -1; };
    const ys = [100, 300, 500, 900].map(firstDark);
    assert.ok(Math.max(...ys) - Math.min(...ys) <= 3, `tilt ${tilt}, bow ${bow}: rows start at ${ys}`);
    // and no printed line is left: no image row is dark along most of its width
    let longest = 0;
    for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (r.gray[y * w + x] < 128) n++; longest = Math.max(longest, n); }
    assert.ok(longest < w * 0.6, `tilt ${tilt}, bow ${bow}: a line is left (${longest} dark px in one row)`);
    assert.ok(r.uprights >= 1, 'the border line is found');
  }
});

test('the white panel is found on a coloured tub, and not on a plain photo', () => {
  const w = 400, h = 300, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, inside = x >= 100 && x < 300 && y >= 60 && y < 260;
    const text = inside && y % 12 < 4 && x % 9 < 5;
    const [r, g, b] = text ? [20, 20, 20] : inside ? [240, 240, 236] : [225, 95, 40]; // orange tub, white panel
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
  }
  const box = P.findPanel(px, w, h);
  assert.ok(box, 'found');
  assert.ok(Math.abs(box.x - 0.25) < 0.03 && Math.abs(box.w - 0.5) < 0.05 && Math.abs(box.y - 0.2) < 0.03 && Math.abs(box.h - 0.667) < 0.05, JSON.stringify(box));
  const dark = new Uint8ClampedArray(w * h * 4).fill(60);
  assert.equal(P.findPanel(dark, w, h), null);
});

test('camera text: words split in two are joined, real word pairs are left alone', () => {
  assert.equal(C.fixWords('Pantothenic Acid (as Calcium-D-Pantc henate)'), 'Pantothenic Acid (as Calcium-D-Pantothenate)');
  assert.equal(C.fixWords('Calcium (as Calcium Ascorbate and C Icium Citrate)'), 'Calcium (as Calcium Ascorbate and Calcium Citrate)');
  for (const s of ['Beet Root Powder', 'Sea Salt', 'Black Pepper Fruit Extract', 'Saw Palmetto Berry', 'Vitamin K2 (as MK-7)', 'Vitamin C (as Ascorbic Acid)']) assert.equal(C.fixWords(s), s);
});

test('combining readings never takes a "name" that swallowed other rows', () => {
  const a = C.parseLabel(`Supplement Facts
Potassium (as Potassium Citrate) 470 mg 10%
Beet Root Powder 50 mg *
Brandix® L-Glutathione 20 mg *`, { ocr: true });
  const b = C.parseLabel(`Supplement Facts
Potassium (as Potassium Citrate and YY 7777470 'mg ~~ 10% [KEL
{ Dipotassium Phosphate)     EE     Con Te
{ Beet RootPowder =. =~... 50 mg =. .*  El
| Brandix® L-Glutathione © TTT 20 mg`, { ocr: true });
  const r = C.mergeReads(a, b);
  assert.deepEqual(brief(r), ['Potassium=470 mg', 'Beet root powder=50 mg', 'Glutathione=20 mg']);
  assert.equal(r.ingredients[1].name, 'Beet Root Powder');
});
