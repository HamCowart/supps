// Name, brand and bottle-count ideas from the front of a bottle (text lines as the on-device reader returns them).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../docs/js/core.js';

const L = rows => rows.map(([text, conf, h, y, x, x1]) => ({ text, conf, h, y, x, x1 }));

test('front of a D3 + K2 bottle: name, brand, count, form', () => {
  // As read from test/fixtures/front-d3k2.jpg
  const r = C.frontIdeas(L([
    ['ATT', 24, 160, 61, 289, 600], // ridges of the cap
    ['NORTHFIELD  LABS', 96, 57, 359, 240, 690],
    ['VITAMIN D3', 96, 78, 468, 234, 680],
    ['+ K2', 91, 57, 573, 366, 540],
    ['125 mcg (5,000 IU) | 100 mcg', 87, 55, 682, 221, 670],
    ['Supports Bone & Immune Health', 93, 49, 742, 214, 665],
    ['————', 5, 29, 806, 236, 640],
    ['DIETARY SUPPLEMENT', 96, 43, 882, 278, 590],
    ['60 SOFTGELS', 90, 43, 937, 294, 560],
  ]));
  assert.deepEqual(r, { name: 'Vitamin D3 + K2', brand: 'Northfield Labs', names: ['Vitamin D3 + K2'], brands: ['Northfield Labs'], count: 60, form: 'softgel' });
});

test('pieces of one printed line are joined; marketing text is not offered as a brand', () => {
  const r = C.frontIdeas(L([
    ['THORNE', 92, 40, 120, 300, 500],
    ['MAGNESIUM', 90, 60, 300, 100, 400],
    ['GLYCINATE', 90, 58, 304, 430, 720],
    ['NSF Certified for Sport', 88, 22, 420, 120, 420],
    ['Clinically Studied', 90, 22, 460, 120, 380],
    ['Hfgrkt', 70, 30, 500, 100, 200],
    ['120 Vegetarian Capsules', 90, 20, 800, 100, 400],
  ]));
  assert.deepEqual(r.names, ['Magnesium Glycinate']);
  assert.equal(r.name, 'Magnesium Glycinate');
  assert.equal(r.brand, 'Thorne');
  assert.ok(!r.brands.some(b => /certified|clinically|hfgrkt/i.test(b)), r.brands.join(', '));
  assert.equal(r.count, 120);
  assert.equal(r.form, 'capsule');
});

test('no ingredient word on the front: biggest text is the name, a two-line name is joined', () => {
  const r = C.frontIdeas(L([
    ['GARDEN OF LIFE', 90, 30, 100, 100, 500],
    ["WOMEN'S", 92, 70, 300, 150, 620],
    ['MULTI', 91, 68, 385, 230, 540],
    ['Whole Food Multivitamin', 85, 24, 500, 100, 500],
    ['DIETARY SUPPLEMENT', 90, 24, 700, 120, 480],
  ]));
  assert.equal(r.name, "Women's Multi"); // biggest line
  assert.equal(r.brand, 'Garden Of Life'); // near the top
  assert.ok(r.brands.includes("Women's Multi") && r.brands.includes('Whole Food Multivitamin'), JSON.stringify(r));
  assert.equal(r.count, null);
});

test('titleCase keeps units and short forms readable', () => {
  assert.equal(C.titleCase('VITAMIN D3 125 MCG (5000 IU)'), 'Vitamin D3 125 mcg (5000 IU)');
  assert.equal(C.titleCase("NATURE'S PEAK COQ10"), "Nature's Peak CoQ10");
  assert.equal(C.titleCase('OMEGA-3 FISH OIL EPA DHA'), 'Omega-3 Fish Oil EPA DHA');
});

test('frontCount finds the bottle count, not the serving size', () => {
  assert.deepEqual(C.frontCount('120 Vegetarian Capsules'), { count: 120, form: 'capsule' });
  assert.deepEqual(C.frontCount('Serving size 2 capsules\n90 SOFTGELS'), { count: 90, form: 'softgel' });
  assert.equal(C.frontCount('Take 2 capsules daily'), null);
  assert.equal(C.frontCount('5000 IU'), null);
});

test('knownIn spots an ingredient anywhere in a line', () => {
  assert.equal(C.knownIn('EXTRA STRENGTH VITAMIN D3'), 'Vitamin D');
  assert.equal(C.knownIn('NORTHFIELD LABS'), null);
});

test('looksLikeFacts tells a Supplement Facts panel from a bottle front', () => {
  assert.equal(C.looksLikeFacts('lement Facts\nServing Size\n1 Softgel\nAmount Per Serving\n9% Daily Value'), true);
  assert.equal(C.looksLikeFacts('NORTHFIELD LABS\nVITAMIN D3\n+ K2\nDIETARY SUPPLEMENT\n60 SOFTGELS'), false);
});

test('one readable line and no ingredient word: it is the product name', () => {
  const r = C.frontIdeas(L([['IMMUNE SUPPORT', 90, 60, 300, 100, 600], ['DIETARY SUPPLEMENT', 90, 20, 600, 100, 400]]));
  assert.equal(r.name, 'Immune Support'); assert.equal(r.brand, null);
});

test('an unsure big title word next to a sure one is kept', () => {
  // As read from a "WOMEN'S / MULTI" bottle: the reader got WOMEN'S right but gave it confidence 7.
  const r = C.frontIdeas(L([
    ['ATT', 24, 160, 61, 289, 600],
    ['GARDEN GROVE', 96, 47, 361, 296, 600],
    ["WOMEN'S", 7, 74, 470, 272, 630],
    ['MULTI', 91, 64, 567, 341, 560],
    ['Whole Food Multivitamin', 96, 45, 684, 260, 640],
    ['Energy, Bone and Heart Health', 96, 48, 742, 226, 670],
    ['DIETARY SUPPLEMENT', 96, 43, 882, 278, 590],
    ['90 TABLETS', 96, 41, 938, 311, 560],
  ]));
  assert.equal(r.name, "Women's Multi");
  assert.equal(r.brand, 'Garden Grove');
  assert.ok(r.brands.includes('Whole Food Multivitamin'), JSON.stringify(r));
  assert.equal(r.count, 90); assert.equal(r.form, 'tablet');
});
