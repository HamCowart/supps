// Builds a realistic sample state for tests (mirrors the in-app sample data).
import * as C from '../docs/js/core.js';
export function demoState(now = Date.now(), days = 41) {
  const mk = (name, brand, form, ss, ings, stock) => ({ id: C.uid(), name, brand, form, servingSize: ss, stock, created: now, ingredients: ings.map(([n, a, u]) => ({ name: n, amount: a, unit: u })) });
  const sp = [
    mk('Multivitamin', 'Sample Brand', 'tablet', 2, [['Vitamin A (as retinyl acetate and 50% as beta-carotene)', 900, 'mcg'], ['Vitamin C (as ascorbic acid)', 250, 'mg'], ['Vitamin D3 (as cholecalciferol)', 25, 'mcg'], ['Vitamin E (as d-alpha tocopheryl succinate)', 30, 'mg'], ['Thiamin', 1.2, 'mg'], ['Riboflavin', 1.3, 'mg'], ['Niacin (as niacinamide)', 16, 'mg'], ['Vitamin B6', 2, 'mg'], ['Folate (as L-methylfolate)', 680, 'mcg DFE'], ['Vitamin B12 (as methylcobalamin)', 50, 'mcg'], ['Biotin', 300, 'mcg'], ['Zinc (as zinc citrate)', 11, 'mg'], ['Selenium', 55, 'mcg'], ['Magnesium (as magnesium oxide)', 100, 'mg']], 60),
    mk('Vitamin D3 + K2', 'Sample Brand', 'softgel', 1, [['Vitamin D3 (as cholecalciferol)', 125, 'mcg'], ['Vitamin K2 (as menaquinone-7)', 100, 'mcg']], 40),
    mk('Magnesium Glycinate', 'Sample Brand', 'capsule', 2, [['Magnesium (as magnesium glycinate)', 200, 'mg']], 18),
    mk('Fish Oil', 'Sample Brand', 'softgel', 2, [['EPA', 650, 'mg'], ['DHA', 450, 'mg']], 60),
    mk('Vitamin C', 'Sample Brand', 'capsule', 1, [['Vitamin C (as ascorbic acid)', 500, 'mg']], 100),
    mk('Zinc', 'Sample Brand', 'capsule', 1, [['Zinc (as zinc picolinate)', 30, 'mg']], 50),
  ];
  const S = C.blankState(); S.supps = sp;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let d = days; d >= 1; d--) {
    const base = C.startOfDay(C.addDays(now, -d));
    if (rnd() < .9) {
      const its = [{ s: sp[0].id, q: 2 }, { s: sp[1].id, q: 1 }, { s: sp[3].id, q: 2 }];
      if (rnd() < .55) its.push({ s: sp[4].id, q: rnd() < .3 ? 2 : 1 });
      if (d < 25 && rnd() < .5) its.push({ s: sp[5].id, q: 1 });
      S.logs.push({ id: C.uid(), ts: base + 8 * 36e5 + Math.floor(rnd() * 50) * 6e4, items: its, ...(d === 12 ? { note: 'Took with breakfast (eggs, toast)' } : {}) });
    }
    if (rnd() < .82) S.logs.push({ id: C.uid(), ts: base + 21 * 36e5 + Math.floor(rnd() * 40) * 6e4, items: [{ s: sp[2].id, q: 2 }] });
    if (rnd() < .7) S.checkins.push({ id: C.uid(), ts: base + 20 * 36e5, energy: 2 + Math.round(rnd() * 3), mood: 3 + Math.round(rnd() * 2), sleep: 2 + Math.round(rnd() * 3), digestion: 3 + Math.round(rnd() * 2), ...(rnd() < .2 ? { pain: 2, note: 'Mild headache in the afternoon' } : {}) });
  }
  S.routines = [{ id: C.uid(), name: 'Morning', items: { [sp[0].id]: 2, [sp[1].id]: 1, [sp[3].id]: 2 } }, { id: C.uid(), name: 'Evening', items: { [sp[2].id]: 2 } }];
  return S;
}
