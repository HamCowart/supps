import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLabel, canonKey, normUnit, toCanon, dvCheck, guessName } from '../docs/js/core.js';
import * as C from '../docs/js/core.js';

const names = r => r.ingredients.map(i => i.name);
const brief = r => r.ingredients.map(i => `${canonKey(i.name, i.unit)}=${i.amount} ${i.unit}`);

test('single-line rows with alternate units and footnotes', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 1 Softgel
Servings Per Container 120
Amount Per Serving % Daily Value
Vitamin D3 (as cholecalciferol) 125 mcg (5,000 IU) 625%
Vitamin K2 (as menaquinone-7) 100 mcg 83%
† Daily Value not established.
Other ingredients: extra virgin olive oil, softgel (gelatin, glycerin, water).`);
  assert.equal(r.servingSize, 1);
  assert.equal(r.form, 'softgel');
  assert.equal(r.servingsPerContainer, 120);
  assert.equal(r.stock, 120);
  assert.deepEqual(brief(r), ['Vitamin D=125 mcg', 'Vitamin K=100 mcg']);
  assert.equal(r.ingredients[0].dv, 625);
  assert.equal(r.ingredients[0].name, 'Vitamin D3 (as cholecalciferol)');
  assert.equal(r.name, 'Vitamin D3 + K2');
  assert.ok(!r.ingredients.some(i => i.check), 'no %DV warnings');
});

test('wrapped "(as ...)" text stays with its own ingredient (old bug)', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 2 Vegetarian Capsules
Servings Per Container 30
Amount Per Serving %DV
Vitamin B6 (as pyridoxal-5-                10 mg     588%
phosphate)
Folate (as L-methylfolate                  680 mcg DFE  170%
calcium) (400 mcg L-methylfolate)
Vitamin B12 (as methylcobalamin)           1,000 mcg  41,667%
Magnesium (as magnesium glycinate)         120 mg     29%
Zinc (as zinc picolinate)                  15 mg      136%
Ashwagandha root extract                   300 mg     †`);
  assert.equal(r.servingSize, 2);
  assert.equal(r.form, 'capsule');
  assert.equal(r.stock, 60);
  assert.deepEqual(brief(r), ['Vitamin B6=10 mg', 'Folate (B9)=680 mcg DFE', 'Vitamin B12=1000 mcg', 'Magnesium=120 mg', 'Zinc=15 mg', 'Ashwagandha=300 mg']);
  assert.equal(r.ingredients[0].name, 'Vitamin B6 (as pyridoxal-5-phosphate)');
  assert.match(r.ingredients[1].name, /^Folate \(as L-methylfolate calcium\)/);
  assert.equal(r.ingredients[2].name, 'Vitamin B12 (as methylcobalamin)');
  assert.equal(r.ingredients[5].dv, '*');
  assert.ok(!r.ingredients.some(i => i.check));
});

test('wrapped name where the amount is on the second line', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 1 Capsule
Vitamin K2 (as menaquinone-7
[MK-7] from natto)                  100 mcg   83%
Calcium (from 1,500 mg calcium
carbonate)                          600 mg    46%`);
  assert.deepEqual(brief(r), ['Vitamin K=100 mcg', 'Calcium=600 mg']);
  assert.match(r.ingredients[0].name, /menaquinone-7 \[MK-7\] from natto\)$/);
});

test('Live Text paste: name, amount and %DV on separate lines', () => {
  const r = parseLabel(`Supplement Facts
Serving Size: 3 Tablets
Servings Per Container: 30
Amount Per Serving
% Daily Value
Vitamin C (as ascorbic acid)
500 mg
556%
Calcium (as calcium carbonate)
600 mg
46%
Iron (as ferrous bisglycinate)
18 mg
100%
Turmeric Root Extract
500 mg
*
*Daily Value not established.`);
  assert.equal(r.servingSize, 3);
  assert.equal(r.form, 'tablet');
  assert.deepEqual(brief(r), ['Vitamin C=500 mg', 'Calcium=600 mg', 'Iron=18 mg', 'Turmeric=500 mg']);
  assert.deepEqual(r.ingredients.map(i => i.dv), [556, 46, 100, '*']);
});

test('Live Text paste: column by column', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 1 Capsule
Amount Per Serving
Vitamin D3 (as cholecalciferol)
Vitamin K2 (as MK-7)
Magnesium (as magnesium citrate)
25 mcg (1,000 IU)
90 mcg
100 mg
% Daily Value
125%
75%
24%`);
  assert.deepEqual(brief(r), ['Vitamin D=25 mcg', 'Vitamin K=90 mcg', 'Magnesium=100 mg']);
  assert.deepEqual(r.ingredients.map(i => i.dv), [125, 75, 24]);
});

test('amounts listed before names', () => {
  const r = parseLabel(`Supplement Facts
125 mcg
100 mcg
Vitamin D3
Vitamin K2`);
  assert.deepEqual(brief(r), ['Vitamin D=125 mcg', 'Vitamin K=100 mcg']);
});

test('noisy OCR: misread units, digits and vitamin names', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 2 Capsules
Amount Per Serving %Daily Value
Vitamin C (as Ascorbic Acid)........ 1O0 rng 111%
Vitamin 812 (as Methylcobalamin) 500 meg 20,833%
Zinc (as Zinc Gluconate)    l5 mg 136%
Elderberry Fruit Extract    250mg   *
* Daily Value not established`);
  assert.deepEqual(brief(r), ['Vitamin C=100 mg', 'Vitamin B12=500 mcg', 'Zinc=15 mg', 'Elderberry=250 mg']);
  assert.equal(r.ingredients[0].name, 'Vitamin C (as Ascorbic Acid)');
});

test('gummy panel with sugars and calories', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 2 Gummies
Servings Per Container 30
Amount Per Serving % Daily Value
Calories 15
Total Carbohydrate 4 g 1%*
Total Sugars 3 g †
Includes 3 g Added Sugars 6%*
Vitamin C (as ascorbic acid) 90 mg 100%
Zinc (as zinc citrate) 5 mg 45%
Elderberry (Sambucus nigra) fruit extract 50 mg †
*Percent Daily Values are based on a 2,000 calorie diet.
† Daily Value not established.
Ingredients: Glucose syrup, sugar, water, pectin`);
  assert.equal(r.form, 'gummy');
  assert.deepEqual(brief(r), ['Total carbohydrate=4 g', 'Total sugars=3 g', 'Added sugars=3 g', 'Vitamin C=90 mg', 'Zinc=5 mg', 'Elderberry=50 mg']);
  assert.equal(r.name, 'Vitamin C + Zinc + Elderberry');
});

test('proprietary blend members become detail, not names', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 1 Capsule
Amount Per Serving
Vitamin B6 (as pyridoxine HCl)  2 mg  118%
Proprietary Sleep Blend  450 mg  †
  L-Theanine, Chamomile flower extract,
  Lemon balm leaf extract, GABA
Melatonin  3 mg  †
† Daily Value not established.`);
  assert.deepEqual(names(r), ['Vitamin B6 (as pyridoxine HCl)', 'Proprietary Sleep Blend', 'Melatonin']);
  assert.match(r.ingredients[1].detail, /L-Theanine.*GABA/);
});

test('two ingredient columns on one line', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 1 Tablet
Amount Per Serving %DV Amount Per Serving %DV
Vitamin A 900 mcg 100%   Calcium 200 mg 15%
Vitamin C 90 mg 100%     Iron 8 mg 44%`);
  assert.deepEqual(brief(r), ['Vitamin A=900 mcg', 'Calcium=200 mg', 'Vitamin C=90 mg', 'Iron=8 mg']);
});

test('old-style label in IU passes the %DV check', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 1 Softgel
Vitamin D3 (as cholecalciferol) 5000 IU 1250%
Vitamin A (as retinyl palmitate) 5000 IU 100%
Vitamin E (as dl-alpha tocopheryl acetate) 30 IU 100%
Folic Acid 400 mcg 100%`);
  assert.deepEqual(brief(r), ['Vitamin D=5000 IU', 'Vitamin A=5000 IU', 'Vitamin E=30 IU', 'Folate (B9)=400 mcg']);
  assert.ok(!r.ingredients.some(i => i.check), JSON.stringify(r.ingredients.filter(i => i.check)));
});

test('%DV cross-check suggests a fix for a lost decimal point', () => {
  const r = parseLabel(`Supplement Facts
Vitamin C (as ascorbic acid) 5000 mg 556%
Vitamin B6 (as pyridoxine HCl) 25 mg 1471%
Zinc 15 mg 50%`);
  assert.equal(r.ingredients[0].amount, 500, 'decimal point restored');
  assert.equal(r.ingredients[0].orig, 5000);
  assert.match(r.ingredients[0].check, /556% DV/);
  assert.ok(!r.ingredients[1].check);
  assert.ok(r.ingredients[2].check && !r.ingredients[2].fix);
});

test('larger mismatches are only suggested, not changed', () => {
  const r = parseLabel('Supplement Facts\nVitamin D3 12500 mcg 625%');
  assert.equal(r.ingredients[0].amount, 12500);
  assert.equal(r.ingredients[0].fix, 125);
});

test('one unclosed bracket does not swallow the following rows', () => {
  const r = parseLabel(`Supplement Facts
Vitamin A (as retinyl acetate and 50% as        900 mcg                 100%
Vitamin C (as ascorbic acid)                         250 m n an
Thiamin (as thiamine mononitrate)                 12mg               100%
Riboflavin                                                 13mg              100%
Folate (as folic acid)                          680 mcg DFE        170%
Pantothenic Acid (as d-calcium                       10mg                        200%
pantothenate)
lodine (as potassium iodide)                        150 meg                 100%`);
  // "250 m n an" is a smudged "250 mg"
  assert.deepEqual(brief(r), ['Vitamin A=900 mcg', 'Vitamin C=250 mg', 'Thiamin (B1)=1.2 mg', 'Riboflavin (B2)=1.3 mg', 'Folate (B9)=680 mcg DFE', 'Pantothenic acid (B5)=10 mg', 'Iodine=150 mcg']);
  assert.equal(r.ingredients[5].name, 'Pantothenic Acid (as d-calcium pantothenate)');
});

test('wrapped alternate amount in the amount column', () => {
  const r = parseLabel(`Supplement Facts
Folate (as L-methylfolate)                     680 mcg DFE (400      170%
meg L-
methylfolate)
Vitamin B12 (as methylcobalamin)          1,000 mcg              41,667%`);
  assert.deepEqual(brief(r), ['Folate (B9)=680 mcg DFE', 'Vitamin B12=1000 mcg']);
  assert.equal(r.ingredients[0].name, 'Folate (as L-methylfolate)');
  assert.equal(r.ingredients[0].dv, 170);
});

test('probiotic and fish oil', () => {
  const r = parseLabel(`Supplement Facts
Serving Size 2 Softgels
Fish Oil Concentrate 2,000 mg †
Total Omega-3 Fatty Acids 1,200 mg †
EPA (Eicosapentaenoic Acid) 650 mg †
DHA (Docosahexaenoic Acid) 450 mg †`);
  assert.deepEqual(brief(r), ['Fish oil=2000 mg', 'Omega-3 (total)=1200 mg', 'EPA=650 mg', 'DHA=450 mg']);
  const p = parseLabel(`Supplement Facts
Serving Size 1 Capsule
Probiotic Blend 50 Billion CFU †
Lactobacillus acidophilus, Bifidobacterium lactis,
Lactobacillus plantarum
† Daily Value not established.`);
  assert.deepEqual(brief(p), ['Probiotics=50 B CFU']);
  assert.match(p.ingredients[0].detail, /acidophilus/);
  assert.equal(p.name, 'Probiotic');
});

test('front-of-bottle junk before the panel is ignored', () => {
  const r = parseLabel(`NATURE'S BEST
Vitamin D3
Supports bone & immune health*
5,000 IU
120 Softgels
Supplement Facts
Serving Size 1 Softgel
Amount Per Serving % Daily Value
Vitamin D3 (as cholecalciferol) 125 mcg 625%
Other ingredients: olive oil`);
  assert.deepEqual(brief(r), ['Vitamin D=125 mcg']);
});

test('serving size variants', () => {
  assert.equal(parseLabel('Serving Size: 1 Scoop (5.2 g)\nCreatine Monohydrate 5 g').servingSize, 1);
  assert.equal(parseLabel('Serving Size: 1 Scoop (5.2 g)\nCreatine Monohydrate 5 g').form, 'scoop');
  assert.deepEqual(brief(parseLabel('Serving Size: 1 Scoop (5.2 g)\nCreatine Monohydrate 5 g')), ['Creatine=5 g']);
  assert.equal(parseLabel('Serving Size: two tablets\nZinc 15 mg').servingSize, 2);
  assert.equal(parseLabel('Serving size 1/2 teaspoon\nMagnesium 200 mg').servingSize, 0.5);
  assert.equal(parseLabel('Serving size 1/2 teaspoon\nMagnesium 200 mg').form, 'tsp');
  // the count is in drops, so one logged unit is a drop (it used to say mL with 30 per serving, which didn't add up)
  assert.equal(parseLabel('Serving Size: 1 mL (about 30 drops)\nVitamin D3 25 mcg').form, 'drop');
  assert.equal(parseLabel('Serving Size: 1 mL (about 30 drops)\nVitamin D3 25 mcg').servingSize, 30);
});

test('single-line Live Text (everything on one line)', () => {
  const r = parseLabel('Supplement Facts Serving Size 1 Capsule Amount Per Serving % Daily Value Vitamin C (as ascorbic acid) 500 mg 556% Zinc (as zinc picolinate) 15 mg 136% Quercetin 250 mg *');
  // serving line is skipped as a whole, so we only insist that nothing crashes and the serving is read
  assert.equal(r.servingSize, 1);
});

test('empty and garbage input', () => {
  assert.deepEqual(parseLabel('').ingredients, []);
  assert.deepEqual(parseLabel('hello world\nno numbers here').ingredients, []);
  assert.equal(parseLabel('Serving Size 2 Tablets').servingSize, 2);
});

test('canonical names', () => {
  const cases = {
    'Vitamin D3 (as cholecalciferol)': 'Vitamin D', 'Vitamin D-3': 'Vitamin D', 'Cholecalciferol': 'Vitamin D',
    'Vitamin B-6 (as pyridoxine HCl)': 'Vitamin B6', 'P-5-P': 'Vitamin B6', 'Vitamin B 12': 'Vitamin B12', 'Methylcobalamin': 'Vitamin B12',
    'Thiamine HCl': 'Thiamin (B1)', 'Niacinamide': 'Niacin (B3)', 'Nicotinamide Riboside Chloride': 'Nicotinamide riboside',
    'Calcium Pantothenate': 'Pantothenic acid (B5)', 'd-Calcium Pantothenate': 'Pantothenic acid (B5)', 'Calcium (as calcium citrate)': 'Calcium',
    'Sodium Selenite': 'Selenium', 'Potassium Iodide': 'Iodine', 'Ferrous Bisglycinate': 'Iron', 'Cupric Oxide': 'Copper',
    'Folate (as L-methylfolate calcium)': 'Folate (B9)', 'Folic Acid': 'Folate (B9)', 'Quatrefolic®': 'Folate (B9)',
    'Vitamin K2 (MK-7)': 'Vitamin K', 'Magnesium (as Magnesium Bisglycinate Chelate)': 'Magnesium', 'Magnesium Glycinate': 'Magnesium',
    'CoQ10 (as Ubiquinol)': 'CoQ10', 'Coenzyme Q-10': 'CoQ10', 'Omega-3 Fatty Acids': 'Omega-3 (total)', 'EPA (Eicosapentaenoic Acid)': 'EPA',
    'Vitamin E (as d-alpha tocopheryl acetate)': 'Vitamin E', 'Mixed Tocopherols': 'Mixed tocopherols', 'Ashwagandha Root Extract (KSM-66®)': 'Ashwagandha',
    'Turmeric Root Extract standardized to 95% curcuminoids': 'Turmeric', 'Vitamin A (as beta-carotene)': 'Vitamin A', 'Beta-Carotene': 'Beta-carotene',
    'Saffron extract': 'Saffron extract', 'N-Acetyl L-Cysteine': 'NAC', 'Vitamin C, as ascorbic acid': 'Vitamin C', 'Sodium': 'Sodium',
  };
  for (const [n, k] of Object.entries(cases)) assert.equal(canonKey(n), k, n);
  assert.equal(canonKey('Lactobacillus rhamnosus GG', 'B CFU'), 'Probiotics');
});

test('unit normalization and conversion', () => {
  assert.equal(normUnit('µg'), 'mcg'); assert.equal(normUnit('MCG DFE'), 'mcg DFE'); assert.equal(normUnit('I.U'), 'IU');
  assert.equal(normUnit('Billion CFU'), 'B CFU'); assert.equal(normUnit('mg α-TE'), 'mg'); assert.equal(normUnit('Grams'), 'g');
  assert.equal(normUnit('HUT'), 'HUT');
  assert.deepEqual(toCanon(5000, 'IU', 'Vitamin D', 'D3'), { fam: 'mass', v: 125, ulv: 125 });
  assert.equal(toCanon(1000, 'IU', 'Vitamin A', 'Vitamin A (as retinyl palmitate)').v, 300);
  assert.equal(toCanon(1000, 'IU', 'Vitamin A', 'Vitamin A (as beta-carotene)').ulv, 0);
  assert.equal(toCanon(1000, 'IU', 'Vitamin A', 'Vitamin A (50% as beta-carotene)').ulv, 150);
  assert.equal(toCanon(100, 'IU', 'Vitamin E', 'd-alpha tocopherol').v, 67000);
  assert.equal(toCanon(100, 'IU', 'Vitamin E', 'dl-alpha tocopherol').v, 45000);
  assert.equal(toCanon(400, 'mcg', 'Folate (B9)', 'Folic acid').v, 680);
  assert.equal(toCanon(680, 'mcg DFE', 'Folate (B9)', 'Folate').v, 680);
  assert.equal(toCanon(2, 'B CFU', 'Probiotics').v, 2e9);
});

test('name guesses', () => {
  assert.equal(guessName([{ name: 'Magnesium (as magnesium glycinate)', amount: 200, unit: 'mg' }]), 'Magnesium Glycinate');
  assert.equal(guessName([{ name: 'Vitamin D3 (as cholecalciferol)', amount: 125, unit: 'mcg' }, { name: 'Vitamin K2 (as MK-7)', amount: 100, unit: 'mcg' }]), 'Vitamin D3 + K2');
  const multi = ['Vitamin A', 'Vitamin C', 'Vitamin D', 'Vitamin E', 'Thiamin', 'Riboflavin', 'Niacin', 'Vitamin B6', 'Folate', 'Vitamin B12', 'Zinc'].map(n => ({ name: n, amount: 1, unit: 'mg' }));
  assert.equal(guessName(multi), 'Multivitamin');
  const b = ['Thiamin', 'Riboflavin', 'Niacin', 'Vitamin B6', 'Folate', 'Vitamin B12', 'Biotin', 'Pantothenic acid'].map(n => ({ name: n, amount: 1, unit: 'mg' }));
  assert.equal(guessName(b), 'B Complex');
});

test('dvCheck ignores unknown and non-numeric DVs', () => {
  assert.equal(dvCheck({ name: 'Turmeric', amount: 500, unit: 'mg', dv: '*' }), null);
  assert.equal(dvCheck({ name: 'Turmeric', amount: 500, unit: 'mg', dv: 50 }), null);
  assert.equal(dvCheck({ name: 'Vitamin D3', amount: 50, unit: 'mcg', dv: 250 }), null);
});

test('servings per container survives OCR typos', () => {
  assert.equal(C.parseServing('SevingS per Container 60').servingsPerContainer, 60);
  assert.equal(C.parseServing('Servlngs Per Contalner 90').servingsPerContainer, 90);
  assert.equal(C.parseServing('Amount Per Serving 2').servingsPerContainer, null);
});
