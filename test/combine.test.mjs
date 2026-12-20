/* Two photos of one label that wraps around the bottle: rows seen in both photos are kept once.
   Made-up labels only: never put a real person's label here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';

const head = 'Supplement Facts\nServing Size: 2 Capsules\nServings Per Container: 30\nAmount Per Serving % Daily Value\n';
const L = rows => C.parseLabel(head + rows.join('\n'));
const names = r => r.ingredients.map(i => i.name.replace(/\s*\(.*$/, ''));

test('overlapping halves: the shared rows are kept once, in label order', () => {
  const a = L(['Vitamin C (as Ascorbic Acid) 90 mg 100%', 'Vitamin D3 (as Cholecalciferol) 25 mcg 125%', 'Zinc (as Zinc Picolinate) 11 mg 100%', 'Selenium 55 mcg 100%']);
  const b = L(['Zinc (as Zinc Picolinate) 11 mg 100%', 'Selenium 55 mcg 100%', 'Magnesium (as Magnesium Glycinate) 84 mg 20%', 'Ashwagandha Root Extract 300 mg *']);
  assert.equal(a.ingredients.length, 4); assert.equal(b.ingredients.length, 4);
  const r = C.combineLabels(a, b);
  assert.deepEqual(names(r), ['Vitamin C', 'Vitamin D3', 'Zinc', 'Selenium', 'Magnesium', 'Ashwagandha Root Extract']);
  assert.ok(r.ingredients.every(i => !i.check), JSON.stringify(r.ingredients.filter(i => i.check)));
  assert.equal(r.servingSize, 2); assert.equal(r.servingsPerContainer, 30);
});

test('a row misread in one photo still counts as the same row', () => {
  const a = L(['Vitamin C 90 mg 100%', 'Biotin 30 mcg 100%', 'Ashwagandha Root Extract 300 mg *']);
  const b = L(['Ashwagandha Rool Extract 300 mg *', 'L-Theanine 200 mg *']);
  const r = C.combineLabels(a, b);
  assert.deepEqual(names(r), ['Vitamin C', 'Biotin', 'Ashwagandha Root Extract', 'L-Theanine']);
});

test('the clearer reading of a shared row wins', () => {
  const a = { ingredients: [{ name: 'Magnesiu', amount: 84, unit: 'mg', check: 'The name was hard to read' }] };
  const b = { ingredients: [{ name: 'Magnesium (as Magnesium Glycinate)', amount: 84, unit: 'mg', dv: 20 }] };
  const r = C.combineLabels(a, b);
  assert.equal(r.ingredients.length, 1);
  assert.equal(r.ingredients[0].name, 'Magnesium (as Magnesium Glycinate)');
  assert.equal(r.ingredients[0].check, undefined);
});

test('same row, two different amounts: kept once and marked to check', () => {
  const a = { ingredients: [{ name: 'Zinc (as Zinc Picolinate)', amount: 11, unit: 'mg', dv: 100 }] };
  const b = { ingredients: [{ name: 'Zinc (as Zinc Picolinate)', amount: 1, unit: 'mg' }] };
  const r = C.combineLabels(a, b);
  assert.equal(r.ingredients.length, 1);
  assert.equal(r.ingredients[0].amount, 11);
  assert.match(r.ingredients[0].check, /two photos read this differently/);
});

test('two forms of one nutrient at different amounts are both kept', () => {
  const a = { ingredients: [{ name: 'Vitamin E (as d-Alpha Tocopherol)', amount: 10, unit: 'mg' }] };
  const b = { ingredients: [{ name: 'Vitamin E (as Mixed Tocopherols)', amount: 5, unit: 'mg' }] };
  assert.equal(C.combineLabels(a, b).ingredients.length, 2);
});

test('different nutrients with the same amount stay separate', () => {
  const a = { ingredients: [{ name: 'Vitamin C', amount: 100, unit: 'mg' }] };
  const b = { ingredients: [{ name: 'Choline', amount: 100, unit: 'mg' }, { name: 'Vitamin C', amount: 100, unit: 'mg' }] };
  assert.deepEqual(C.combineLabels(a, b).ingredients.map(i => i.name), ['Choline', 'Vitamin C']);
});

test('the same amount in another unit is the same row (1,000 mcg = 1 mg)', () => {
  const a = { ingredients: [{ name: 'Vitamin B12', amount: 1000, unit: 'mcg' }] };
  const b = { ingredients: [{ name: 'Vitamin B12', amount: 1, unit: 'mg' }] };
  assert.equal(C.combineLabels(a, b).ingredients.length, 1);
});

test('one empty part leaves the other as it is', () => {
  const a = L(['Vitamin C 90 mg 100%']);
  assert.equal(C.combineLabels(a, { ingredients: [] }), a);
  assert.equal(C.combineLabels({ ingredients: [] }, a), a);
});

test('a scrap from the cut-off edge of a photo is dropped', () => {
  const a = { ingredients: [{ name: 'Vitamin A (as beta-carotene)', amount: 900, unit: 'mcg', dv: 100 }] };
  const b = { ingredients: [{ name: 'is', amount: 90, unit: 'mcg' }, { name: 'Vitamin B6', amount: 1.7, unit: 'mg', dv: 100 }] };
  assert.deepEqual(C.combineLabels(a, b).ingredients.map(i => i.name), ['Vitamin A (as beta-carotene)', 'Vitamin B6']);
});

test('counts the rows seen in both parts', () => {
  const a = L(['Zinc 11 mg 100%', 'Selenium 55 mcg 100%']), b = L(['Selenium 55 mcg 100%', 'Copper 0.9 mg 100%']);
  assert.equal(C.combineLabels(a, b).shared, 1);
});
