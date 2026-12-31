/* Supps core logic: units, ingredient matching, label parsing, dose math and stats.
   Pure functions only (no DOM), so the same code runs in the app and in Node tests. */

// Bump with VERSION in sw.js: the service worker checks they match before it installs an update.
export const APP_VERSION = '2.8.0';
export const DAY = 864e5;
export const pad = n => String(n).padStart(2, '0');
export const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const startOfDay = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const addDays = (ts, n) => { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); };
export const parseDayKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export function dayRange(from, to) {
  const out = [], end = startOfDay(to), d = new Date(startOfDay(from));
  while (d.getTime() <= end) { out.push(dayKey(d.getTime())); d.setDate(d.getDate() + 1); }
  return out;
}
export const minutesOfDay = ts => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* Number formatting: US style, sensible precision, no trailing zeros. */
export function fmtNum(n, maxDp) {
  if (n == null || !isFinite(n)) return '–';
  const a = Math.abs(n);
  let dp = a >= 100 ? 0 : a >= 10 ? 1 : a >= 0.1 ? 2 : 3;
  if (maxDp != null) dp = Math.min(dp, maxDp);
  let s = (Math.round(n * 10 ** dp) / 10 ** dp).toFixed(dp);
  if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  const [i, f] = s.split('.');
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? '.' + f : '');
}
export const plural = (n, one, many) => `${fmtNum(n)} ${n === 1 ? one : (many || one + 's')}`;

/* ------------------------------------------------------------------ units */
export const UNIT_CHOICES = ['mg', 'mcg', 'g', 'IU', 'mcg DFE', 'mcg RAE', 'mg NE', 'B CFU', 'M CFU', 'ml', 'kcal'];
/* Enzymes are measured by activity, not weight. These units can't be converted to mg or to each other, so an amount
   stays exactly as printed and only adds up with the same unit. */
export const ENZYME_UNITS = ['SPU', 'FU', 'SU', 'DU', 'HUT', 'SAPU', 'PU', 'GDU', 'MCU', 'LU', 'FIP', 'ALU', 'CU', 'HCU', 'GalU',
  'AGU', 'BGU', 'XU', 'FTU', 'DP', 'DPPU', 'INVU', 'PGU', 'SKB', 'USP units', 'units'];
const ENZYME_BY_LC = new Map(ENZYME_UNITS.map(u => [u.toLowerCase(), u]));
// The activity unit an enzyme's label normally uses, for a row that was entered as a weight.
const USUAL_UNIT = { Serrapeptase: 'SPU', Nattokinase: 'FU' };
export const usualUnit = name => USUAL_UNIT[canonKey(name)] || null;
const MCG_RE = 'mcg|µg|μg|ug|meg|mog|mcq|mc9|mca|rncg|mcg\\.|micrograms?';
export function normUnit(u) {
  const s = String(u ?? '').trim();
  const l = s.toLowerCase().replace(/\s+/g, ' ').replace(/\.$/, '');
  if (!l) return 'mg';
  const enz = ENZYME_BY_LC.get(l.replace(/^fcc /, '').replace(/^usp( units?)?$/, 'usp units').replace(/^(activity )?units?$/, 'units'));
  if (enz && s !== 'lu' && s !== 'lU') return enz; // "lu" is a misread IU; "LU" is lipase units
  if (new RegExp(`^(${MCG_RE}) ?dfe$`).test(l)) return 'mcg DFE';
  if (new RegExp(`^(${MCG_RE}) ?rae$`).test(l)) return 'mcg RAE';
  if (new RegExp(`^(${MCG_RE})$`).test(l)) return 'mcg';
  if (/^mg ?ne$/.test(l)) return 'mg NE';
  if (/^mg ?(α-?te|a-?te|alpha-?te|at|alpha-tocopherol|dfe|gae)$/.test(l)) return 'mg';
  if (/^(mg|rng|mq|mgs|milligrams?)$/.test(l)) return 'mg';
  if (/^(g|gm|grams?)$/.test(l)) return 'g';
  if (/^(iu|i\.u|l\.u|1u|lu|ius)$/.test(l)) return 'IU';
  if (/^(billion|bil|b)( ?cfus?)?$/.test(l)) return 'B CFU';
  if (/^(million|mil|m) ?cfus?$|^million$/.test(l)) return 'M CFU';
  if (/^cfus?$/.test(l)) return 'CFU';
  if (/^(ml|milliliters?)$/.test(l)) return 'ml';
  if (/^(kcal|cal|calories)$/.test(l)) return 'kcal';
  return s;
}
// A unit read from a label, where "m" plus a smudge is "mg". Only for label text: a unit someone picked or typed
// ("mEq") must never turn into mg.
function readUnit(u) {
  const n = normUnit(u);
  return /^(m[a-z0-9]{0,2}|™)$/i.test(n) && !ENZYME_BY_LC.has(n.toLowerCase()) && !/^(mcg|mg|ml|min|mo|mon)$/i.test(n) ? 'mg' : n;
}
const MASS = { mcg: 1, 'mcg DFE': 1, 'mcg RAE': 1, mg: 1e3, 'mg NE': 1e3, g: 1e6 };
const CFU = { CFU: 1, 'M CFU': 1e6, 'B CFU': 1e9 };

/* -------------------------------------------------------- reference values
   dv  = FDA Daily Value, adults & children 4+ (2016 rule, used on current labels)
   ul  = Tolerable Upper Intake Level, adults 19+ (National Academies; NIH ODS)
   old = pre-2016 label DV [amount, unit], only used to sanity-check %DV on older labels */
export const NUTRIENTS = {
  'Vitamin A': { unit: 'mcg RAE', dv: 900, ul: 3000, old: [5000, 'IU'], ulNote: 'The UL counts only preformed vitamin A (retinol, retinyl palmitate/acetate). Beta-carotene does not count.' },
  'Vitamin C': { unit: 'mg', dv: 90, ul: 2000, old: [60, 'mg'] },
  'Vitamin D': { unit: 'mcg', dv: 20, ul: 100, old: [400, 'IU'], ulNote: '100 mcg = 4,000 IU.' },
  'Vitamin E': { unit: 'mg', dv: 15, ul: 1000, old: [30, 'IU'], ulNote: 'UL applies to supplemental alpha-tocopherol (1,000 mg ≈ 1,500 IU natural or 2,200 IU synthetic).' },
  'Vitamin K': { unit: 'mcg', dv: 120, old: [80, 'mcg'], ulNote: 'No UL set. People on warfarin should keep vitamin K intake steady; ask your provider.' },
  'Thiamin (B1)': { unit: 'mg', dv: 1.2, old: [1.5, 'mg'] },
  'Riboflavin (B2)': { unit: 'mg', dv: 1.3, old: [1.7, 'mg'] },
  'Niacin (B3)': { unit: 'mg', dv: 16, ul: 35, old: [20, 'mg'], ulNote: 'UL applies to niacin from supplements and fortified foods (flushing).' },
  'Pantothenic acid (B5)': { unit: 'mg', dv: 5, old: [10, 'mg'] },
  'Vitamin B6': { unit: 'mg', dv: 1.7, ul: 100, old: [2, 'mg'], ulNote: 'US UL is 100 mg. Europe (EFSA, 2023) set a lower limit of 12 mg/day.' },
  'Biotin (B7)': { unit: 'mcg', dv: 30, old: [300, 'mcg'], ulNote: 'No UL set. High-dose biotin can distort some lab tests (e.g. thyroid, troponin): tell the lab you take it.' },
  'Folate (B9)': { unit: 'mcg DFE', dv: 400, ul: 1700, old: [400, 'mcg'], ulNote: 'UL is 1,000 mcg of folic acid (= 1,700 mcg DFE) from supplements and fortified foods.' },
  'Vitamin B12': { unit: 'mcg', dv: 2.4, old: [6, 'mcg'] },
  'Choline': { unit: 'mg', dv: 550, ul: 3500 },
  'Calcium': { unit: 'mg', dv: 1300, ul: 2500, old: [1000, 'mg'], ulNote: 'UL is 2,500 mg for ages 19–50 and 2,000 mg for 51+.' },
  'Iron': { unit: 'mg', dv: 18, ul: 45, old: [18, 'mg'] },
  'Phosphorus': { unit: 'mg', dv: 1250, ul: 4000, old: [1000, 'mg'], ulNote: 'UL is 4,000 mg (3,000 mg over age 70).' },
  'Iodine': { unit: 'mcg', dv: 150, ul: 1100, old: [150, 'mcg'] },
  'Magnesium': { unit: 'mg', dv: 420, ul: 350, old: [400, 'mg'], ulNote: 'UL counts magnesium from supplements and medicines only, not food.' },
  'Zinc': { unit: 'mg', dv: 11, ul: 40, old: [15, 'mg'] },
  'Selenium': { unit: 'mcg', dv: 55, ul: 400, old: [70, 'mcg'] },
  'Copper': { unit: 'mg', dv: 0.9, ul: 10, old: [2, 'mg'] },
  'Manganese': { unit: 'mg', dv: 2.3, ul: 11, old: [2, 'mg'] },
  'Chromium': { unit: 'mcg', dv: 35, old: [120, 'mcg'] },
  'Molybdenum': { unit: 'mcg', dv: 45, ul: 2000, old: [75, 'mcg'] },
  'Chloride': { unit: 'mg', dv: 2300, ul: 3600, old: [3400, 'mg'] },
  'Sodium': { unit: 'mg', dv: 2300, old: [2400, 'mg'] },
  'Potassium': { unit: 'mg', dv: 4700, old: [3500, 'mg'] },
  'Boron': { unit: 'mg', ul: 20 },
  'Nickel': { unit: 'mg', ul: 1 },
  'Vanadium': { unit: 'mg', ul: 1.8 },
  'Fluoride': { unit: 'mg', ul: 10 },
  'Total carbohydrate': { unit: 'g', dv: 275, macro: 1 },
  'Total sugars': { unit: 'g', macro: 1 },
  'Added sugars': { unit: 'g', dv: 50, macro: 1 },
  'Dietary fiber': { unit: 'g', dv: 28, macro: 1 },
  'Protein': { unit: 'g', dv: 50, macro: 1 },
  'Total fat': { unit: 'g', dv: 78, macro: 1 },
  'Saturated fat': { unit: 'g', dv: 20, macro: 1 },
  'Cholesterol': { unit: 'mg', dv: 300, macro: 1 },
};
export const REF_SOURCE = 'Daily Values: FDA (2016 label rule). Upper limits (UL): National Academies, as published by NIH Office of Dietary Supplements, adults 19+.';

/* ------------------------------------------------------ ingredient names */
const VIT = '(?:vitamin|vit\\.?|vltamin|vitamln|vitarnin)\\s*';
const ALIASES = [
  [/nicotinamide riboside|\bniagen\b/, 'Nicotinamide riboside'],
  [/nicotinamide mononucleotide|^nmn\b/, 'NMN'],
  [/^(β|beta)[- ]?nadh?\b|^nadh?\+?$|^nad\b/, 'NAD+'],
  [new RegExp(`^${VIT}a\\b|^retinol|^retinyl|^vitamin a palmitate`), 'Vitamin A'],
  [new RegExp(`^${VIT}c\\b|^(l-)?ascorb|^(sodium|calcium|magnesium|potassium|zinc|buffered) ascorbate|^ester-?c\\b`), 'Vitamin C'],
  [new RegExp(`^${VIT}d\\s*-?[23]?\\b|^d3\\b|^cholecalciferol|^ergocalciferol`), 'Vitamin D'],
  [new RegExp(`^${VIT}e\\b|^(d|dl|rrr|all-rac)-?\\s*(alpha|α)[- ]?tocopher|^(alpha|α)[- ]?tocopher|^tocopheryl`), 'Vitamin E'],
  [new RegExp(`^${VIT}k\\s*-?[12]?\\b|^phylloquinone|^phytonadione|^menaquinone|^mk-?[47]\\b|^menatetrenone`), 'Vitamin K'],
  [new RegExp(`^${VIT}b\\s*-?\\s*1\\b|^thiamin|^benfotiamine`), 'Thiamin (B1)'],
  [new RegExp(`^${VIT}b\\s*-?\\s*2\\b|^riboflavin`), 'Riboflavin (B2)'],
  [new RegExp(`^${VIT}b\\s*-?\\s*3\\b|^niacin|^nicotinic acid|^inositol hexa-?nicotinate|^nicotinamide\\b`), 'Niacin (B3)'],
  [new RegExp(`^${VIT}b\\s*-?\\s*5\\b|^pantothen|^(d-)?calcium pantothenate|^pantethine`), 'Pantothenic acid (B5)'],
  [new RegExp(`^${VIT}b\\s*-?\\s*6\\b|^pyridox|^p-?5-?p\\b`), 'Vitamin B6'],
  [new RegExp(`^${VIT}b\\s*-?\\s*7\\b|^(d-)?biotin|^${VIT}h\\b`), 'Biotin (B7)'],
  [new RegExp(`^${VIT}b\\s*-?\\s*9\\b|^folate|^folic|^(l-|6s-)?(5-)?methyl-?folate|^(l-)?5-?mthf|^metafolin|^quatrefolic|^folinic|^calcium folinate|^methyltetrahydrofolate`), 'Folate (B9)'],
  [new RegExp(`^${VIT}b\\s*-?\\s*12\\b|^b-?12\\b|cobalamin|^dibencozide`), 'Vitamin B12'],
  [/^choline\b/, 'Choline'],
  [/^(myo-?)?inositol\b/, 'Inositol'],
  [/^(ferrous|ferric|iron)\b|^carbonyl iron/, 'Iron'],
  [/^(cupric|copper)\b/, 'Copper'],
  [/^(potassium|sodium) iodide|^iodine\b|^iodide\b/, 'Iodine'],
  [/^(sodium )?selen(ite|ate)|^(l-)?selenomethionine|^selenium\b/, 'Selenium'],
  [/^((sodium|ammonium) )?molybd/, 'Molybdenum'],
  [/^chromium\b/, 'Chromium'],
  [/^boron\b|^calcium fructoborate/, 'Boron'],
  [/^calcium\b(?!.*\b(pantothen|ascorb|folinate|hmb|d-glucarate|alpha-ketoglutarate|akg)\b)/, 'Calcium'],
  [/^magnesium\b(?!.*\b(ascorb|stearate)\b)/, 'Magnesium'],
  [/^zinc\b/, 'Zinc'],
  [/^manganese\b/, 'Manganese'],
  [/^phosph(orus|ate)\b/, 'Phosphorus'],
  [/^potassium\b(?!.*\biodide\b)/, 'Potassium'],
  [/^sodium\b(?!.*\b(selen\w*|molybd\w*|iodide|ascorbate|alginate|bicarbonate|hyaluronate|r-lipoate)\b)/, 'Sodium'],
  [/^chloride\b/, 'Chloride'],
  [/^silic(on|a)\b|^orthosilicic/, 'Silicon'],
  [/^vanad/, 'Vanadium'],
  [/^nickel\b/, 'Nickel'],
  [/^lithium\b/, 'Lithium'],
  [/^strontium\b/, 'Strontium'],
  [/^fluorid/, 'Fluoride'],
  [/^total carb|^carbohydrates?\b/, 'Total carbohydrate'],
  [/^(total )?sugars?\b/, 'Total sugars'],
  [/^(incl(udes|\.)? )?added sugars?/, 'Added sugars'],
  [/^(total )?(dietary )?fiber|^soluble fiber/, 'Dietary fiber'],
  [/^protein\b/, 'Protein'],
  [/^saturated fat/, 'Saturated fat'],
  [/^total fat\b|^fat\b/, 'Total fat'],
  [/^cholesterol\b/, 'Cholesterol'],
  [/^calories\b/, 'Calories'],
  [/^(total )?omega-?3s?\b(?! fish)/, 'Omega-3 (total)'],
  [/^epa\b|^eicosapentaenoic/, 'EPA'],
  [/^dha\b|^docosahexaenoic/, 'DHA'],
  [/^dpa\b|^docosapentaenoic/, 'DPA'],
  [/^fish oil/, 'Fish oil'], [/^krill oil/, 'Krill oil'], [/^cod liver oil/, 'Cod liver oil'], [/^(algal|algae) oil/, 'Algal oil'],
  [/^co-?enzyme q-?10|^co-?q-?10|^ubiquin(one|ol)/, 'CoQ10'],
  [/^melatonin/, 'Melatonin'],
  [/^(l-)?theanine/, 'L-Theanine'],
  [/^n-?acetyl[- ]?(l-)?cysteine|^nac\b/, 'NAC'],
  [/glutathione\b/, 'Glutathione'],
  [/^(alpha|α|r)[- ]?lipoic|^r-?ala\b/, 'Alpha-lipoic acid'],
  [/^(alpha|α)[- ]?linolenic/, 'ALA (omega-3)'],
  [/^curcumin/, 'Curcumin'], [/^turmeric/, 'Turmeric'],
  [/^ashwagandha|^withania/, 'Ashwagandha'],
  [/^creatine/, 'Creatine'], [/^collagen/, 'Collagen'], [/^glucosamine/, 'Glucosamine'], [/^chondroitin/, 'Chondroitin'],
  [/^msm\b|^methylsulfonylmethane/, 'MSM'], [/^glycine\b/, 'Glycine'], [/^taurine\b/, 'Taurine'],
  [/^quercetin/, 'Quercetin'], [/^(trans-)?resveratrol/, 'Resveratrol'], [/^berberine/, 'Berberine'],
  [/^lutein\b/, 'Lutein'], [/^(meso-)?zeaxanthin/, 'Zeaxanthin'], [/^lycopene/, 'Lycopene'], [/^astaxanthin/, 'Astaxanthin'],
  [/^(beta|β)[- ]?carotene/, 'Beta-carotene'],
  [/^elderberr|^sambucus/, 'Elderberry'], [/^echinacea/, 'Echinacea'], [/^saw palmetto/, 'Saw palmetto'],
  [/^serr?[ao]peptase|^serratiopeptidase|^serratia peptidase/, 'Serrapeptase'], [/^natto-?kinase/, 'Nattokinase'],
  [/^psyllium/, 'Psyllium'], [/^caffeine/, 'Caffeine'],
  [/^acetyl[- ]?l-?carnitine|^alcar\b/, 'Acetyl-L-carnitine'], [/^(l-)?carnitine/, 'L-Carnitine'],
  [/^5-?htp\b/, '5-HTP'], [/^gaba\b/, 'GABA'], [/^(l-)?tyrosine/, 'L-Tyrosine'], [/^(l-)?glutamine/, 'L-Glutamine'],
  [/^(l-)?arginine/, 'L-Arginine'], [/^(l-)?citrulline/, 'L-Citrulline'], [/^(l-)?lysine/, 'L-Lysine'],
  [/^rhodiola/, 'Rhodiola'], [/^ginkgo/, 'Ginkgo'], [/^((panax|asian|american|korean|siberian) )?ginseng/, 'Ginseng'],
  [/^milk thistle|^silymarin/, 'Milk thistle'], [/^garlic|^allicin/, 'Garlic'], [/^ginger\b/, 'Ginger'],
  [/^cinnamon/, 'Cinnamon'], [/^green tea|^egcg\b/, 'Green tea extract'], [/^bacopa/, 'Bacopa'],
  [/^lion'?s mane/, "Lion's mane"], [/^reishi/, 'Reishi'], [/^spirulina/, 'Spirulina'], [/^chlorella/, 'Chlorella'],
  [/^black pepper|^piperine|^bioperine/, 'Black pepper extract'], [/^hyaluronic|^sodium hyaluronate/, 'Hyaluronic acid'],
  [/^(probiotic|lactobacillus|bifidobacterium|lacticaseibacillus|limosilactobacillus|lactiplantibacillus|saccharomyces|streptococcus|bacillus|l\.|b\.|s\.)/, 'Probiotics'],
];
const ACRONYMS = /\b(dha|epa|dpa|nac|msm|gaba|egcg|coq10|hcl|hmb|nmn|nad|dfe|rae|mk-7|mk-4|ala|alcar|htp|pqq|sam-e|cbd|dim|mct|b\d+|d3|k2)\b/gi;
export function sentenceCase(s) {
  s = String(s || '').trim().toLowerCase();
  s = s.charAt(0).toUpperCase() + s.slice(1);
  return s.replace(ACRONYMS, w => w.toUpperCase()).replace(/\bCOQ10\b/, 'CoQ10');
}
export function stripName(name) {
  return String(name || '').toLowerCase()
    .replace(/^[a-z][\w\-]*\s*[®™]\s*(?=[a-z])/, '') // a trademark first ("Albion® Magnesium ...") is the brand
    .replace(/[®™©*†‡§]/g, ' ').replace(/[’`]/g, "'")
    .replace(/\([^)]*\)?|\[[^\]]*\]?/g, ' ')
    .replace(/\s*[,;]?\s+\b(as|from|providing|supplying|yielding|standardized)\b.*$/, '')
    .replace(/:.*$/, '')
    .replace(/\s+/g, ' ').trim();
}
const keyCache = new Map();
export function canonKey(name, unit) {
  const fam = unit ? unitFamily(normUnit(unit)) : null;
  if (fam === 'cfu') return 'Probiotics';
  const ck = name;
  if (keyCache.has(ck)) return keyCache.get(ck);
  const s = stripName(name);
  let key = null;
  for (const [re, k] of ALIASES) if (re.test(s)) { key = k; break; }
  if (key === 'Probiotics') key = null; // only lump strains together when measured in CFU
  if (!key) key = sentenceCase(s.replace(/[^a-z0-9 '\-+/&.]/g, '').replace(/\s+/g, ' ')) || 'Unnamed';
  if (keyCache.size > 2000) keyCache.clear();
  keyCache.set(ck, key);
  return key;
}
export function unitFamily(u) {
  if (MASS[u]) return 'mass';
  if (CFU[u]) return 'cfu';
  return u; // IU (when not convertible), ml, kcal, enzyme units (SPU, FU...)
}

// Share of vitamin A that is preformed (counts toward the UL). Conservative: unknown mix counts fully.
export function preformedShare(name) {
  const s = String(name || '').toLowerCase();
  let m = s.match(/(\d{1,3})\s*%\s*(as\s+)?(beta|β|mixed|carot)/);
  if (m) return Math.max(0, 1 - m[1] / 100);
  m = s.match(/(\d{1,3})\s*%\s*(as\s+)?(retin|vitamin a (palmitate|acetate)|preformed)/);
  if (m) return Math.min(1, m[1] / 100);
  const caro = /beta[- ]?carotene|β-carotene|carotenoid|provitamin/.test(s);
  const ret = /retin|palmitate|acetate|fish liver|cod liver/.test(s);
  if (caro && !ret) return 0;
  return 1;
}

/* Convert one ingredient amount to the canonical measure for its key.
   Returns { fam: 'mass'|'cfu'|unit, v, ulv } where mass is in mcg (RAE for vitamin A, DFE for folate). */
export function toCanon(amount, unit, key, name) {
  const u = normUnit(unit), a = +amount;
  if (!isFinite(a)) return { fam: u, v: 0, ulv: 0 };
  let fam = unitFamily(u), v = a, ulv;
  if (fam === 'mass') v = a * MASS[u];
  else if (fam === 'cfu') v = a * CFU[u];
  else if (u === 'IU') {
    if (key === 'Vitamin D') { fam = 'mass'; v = a * 0.025; }
    else if (key === 'Vitamin A') { fam = 'mass'; v = a * 0.3; }
    else if (key === 'Vitamin E') { fam = 'mass'; v = a * (/\bdl-|synthetic|all-rac/i.test(name || '') ? 450 : 670); }
  }
  if (key === 'Folate (B9)' && fam === 'mass' && (u === 'mcg' || u === 'mg')) v *= 1.7; // folic acid/methylfolate mass -> DFE
  ulv = key === 'Vitamin A' ? v * preformedShare(name) : v;
  return { fam, v, ulv };
}

/* Display unit for an aggregated value (v in base units). */
export function displayUnit(key, fam, v) {
  if (fam === 'mass') {
    const r = NUTRIENTS[key];
    if (r) {
      if (r.unit === 'mcg' && v >= 1e5) return 'mg';
      return r.unit;
    }
    return v >= 1e7 ? 'g' : v >= 1e3 ? 'mg' : 'mcg';
  }
  if (fam === 'cfu') return v >= 1e9 ? 'B CFU' : 'M CFU';
  return fam;
}
const DIV = { mcg: 1, 'mcg DFE': 1, 'mcg RAE': 1, mg: 1e3, 'mg NE': 1e3, g: 1e6, 'B CFU': 1e9, 'M CFU': 1e6, CFU: 1 };
export const inUnit = (v, u) => v / (DIV[u] || 1);
export const fmtAmount = (v, u) => `${fmtNum(inUnit(v, u))} ${u}`;
export function refPct(key, fam, v, kind) {
  const r = NUTRIENTS[key];
  if (!r || fam !== 'mass' || !r[kind]) return null;
  return v / (r[kind] * MASS[r.unit]) * 100;
}

/* ------------------------------------------------------------ forms */
export const FORMS = {
  capsule: ['capsule', 'capsules'], softgel: ['softgel', 'softgels'], tablet: ['tablet', 'tablets'],
  gummy: ['gummy', 'gummies'], chewable: ['chewable', 'chewables'], lozenge: ['lozenge', 'lozenges'],
  scoop: ['scoop', 'scoops'], tsp: ['tsp', 'tsp'], tbsp: ['tbsp', 'tbsp'], ml: ['ml', 'ml'],
  drop: ['drop', 'drops'], dropper: ['dropper', 'droppers'], packet: ['packet', 'packets'],
  spray: ['spray', 'sprays'], serving: ['serving', 'servings'],
  puff: ['puff', 'puffs'], patch: ['patch', 'patches'], injection: ['injection', 'injections'],
};
// Offered for medications; puff, patch and injection are only offered there.
export const MED_FORMS = ['tablet', 'capsule', 'softgel', 'chewable', 'lozenge', 'ml', 'tsp', 'drop', 'spray', 'puff', 'patch', 'injection', 'packet', 'serving'];
export const formWord = (form, n) => (FORMS[form] || FORMS.serving)[n === 1 ? 0 : 1];
export function guessForm(s) {
  s = String(s || '').toLowerCase();
  if (/soft ?gels?|gel ?caps?|liquid caps?|fish oil caps/.test(s)) return 'softgel';
  if (/gumm(y|ies)/.test(s)) return 'gummy';
  if (/chewable|chews?\b/.test(s)) return 'chewable';
  if (/lozenges?|pastilles?|troches?/.test(s)) return 'lozenge';
  if (/caps(ules?)?\b|vcaps?|veg(gie|etarian)? ?caps?/.test(s)) return 'capsule';
  if (/tab(let)?s?\b|caplets?/.test(s)) return 'tablet';
  if (/scoops?/.test(s)) return 'scoop';
  if (/tablespoons?|tbsp/.test(s)) return 'tbsp';
  if (/teaspoons?|tsp/.test(s)) return 'tsp';
  if (/droppers?(ful)?/.test(s)) return 'dropper';
  if (/drops?\b/.test(s)) return 'drop';
  if (/\bml\b|milliliters?/.test(s)) return 'ml';
  if (/packets?|sticks?|sachets?|pouch/.test(s)) return 'packet';
  if (/sprays?|pumps?/.test(s)) return 'spray';
  return null;
}

/* ------------------------------------------------------------ label parser */
const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)`;
const UNIT = String.raw`(mcg\s*DFE|mcg\s*RAE|mg\s*NE|mg\s*(?:α-?TE|a-?TE|alpha-?TE|AT)|mcg|µg|μg|mg|grams?|g|IU|billion(?:\s*CFUs?)?|million\s*CFUs?|CFUs?|kcal|mL|(?:FCC\s*)?(?:HUT|FIP|SKB|DP|[A-Z][A-Z]{0,3}U)|(?:USP\s*)?units?|m[a-z0-9]{0,2}|™)`;
// Activity units count only as printed, in capitals ("40,000 SPU"), so ordinary words after a number don't match.
const realUnit = u => /^(mcg|µg|μg|mg|g|grams?|iu|billion|million|cfus?|kcal|ml|m[a-z0-9]{0,2}|™)(\W|\s|$)/i.test(u)
  || /^(FCC\s*)?(HUT|FIP|SKB|DP|[A-Z][A-Za-z]{0,3}U)$/.test(u) || /^(USP\s*)?units?$/i.test(u);
const CLEAN_UNIT = /^(mcg|µg|μg|mg|grams?|g|iu|kcal|ml|billion|million|cfus?)\b/i;
const AMT_RE = new RegExp(`${NUM}\\s*${UNIT}(?![a-z0-9])`, 'gi');
const END_RE = /^\W{0,3}(percent daily values?|%?\s*daily values? (is |are )?not established|other ingredients|other ingr|ingredients\s*:|inactive ingredients|contains\s*:|allergen|suggested use|directions|recommended use|warning|caution|keep out of reach|store (in|at)|manufactured|distributed|made in|packaged|these statements|this statement|free of|does not contain|no (artificial|gluten)|gluten[- ]free|vegan|non-?gmo)/i;
const SKIP_RE = /serving\s*size|servings?\s*per|amount\s*per|^\W*%\s*(daily value|dv)\W*$|^\W*(daily value|%dv|dv)\W*$|^\W*amount\W*$|^\W*each\b.*\bcontains?\W*$|^\W*supplement\s*facts\W*$|^\W*nutrition\s*facts\W*$|^\W*calories\b(?!.*\bkcal\b)|^\W*per serving\W*$/i;
const DV_ONLY_RE = /^\W{0,2}(<\s*1|\d[\d,]*(?:\.\d+)?)\s*%\s*[*†‡]*\W{0,2}$/;
const MARK_ONLY_RE = /^\s*[*†‡]{1,3}\s*$/;
const WORDNUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 };

export function normalizeOcrText(text, ocr = false) {
  let t = String(text || '').replace(/\r/g, '').replace(/\t/g, '  ')
    .replace(/[|¦]/g, ' ').replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/\u00a0/g, ' ')
    .replace(/[—–]/g, '-');
  t = t.replace(/(\d{1,3}),\s+(\d{3})(?=\s*(?:mcg|mg|iu|g)\b)/gi, '$1,$2');
  // OCR digit confusions next to units: 1O0 mg -> 100 mg, l5 mg -> 15 mg
  t = t.replace(/(^|[\s(])([0-9OolI]{1,6}(?:[.,][0-9OolI]{1,3})*)(\s*(?:mcg|mg|meg|mog|rng|iu|g\b|µg|ug))/gi, (m, a, n, u) =>
    /\d/.test(n) ? a + n.replace(/[Oo]/g, '0').replace(/[lI]/g, '1') + u : m);
  t = t.replace(/(^|[\s(])0(\d)(?=\s*(?:mcg|mg|meg|g)\b)/gi, (m, a, d) => `${a}0.${d}`); // "05 mg": the point was lost
  t = t.replace(/(\d)\s*(?:µg|μg|ug|meg|mog|mcq|rncg|pg|yg)(?![a-z])/gi, '$1 mcg')
    .replace(/(\d)\s*(?:rng|mq|mgs|mg\.)(?![a-z])/gi, '$1 mg')
    .replace(/(\d)\s*(?:I\.\s?U\.?|l\.\s?U\.?|1U|lU|IUs)(?![a-z])/g, '$1 IU')
    .replace(/(\d)\s*(?:mcg\.)/gi, '$1 mcg');
  // bits of the panel's border at line starts: "| Niacin", "{| Zinc", "4 and Sea Salt)"
  t = t.replace(/(\d)\.(\d{3})(?=\s*%)/g, '$1,$2'); // "4.167%" is 4,167%
  t = t.replace(/^[ \t]*[|{}\[\]!¦©®™•·“”"'‘’:;]+[ \t]+/gm, '').replace(/^[ \t]*[\d|{}\[\]!]{1,2}[ \t]+(?=(?:and|or|as|from|with|providing|plus)\b)/gm, '');
  // camera text: "5S mg" (a smudge after the 5) and "§ mg" (a 5 read as §)
  if (ocr) t = t.replace(/([A-Za-z])['’`]@/g, '$1@')
    .replace(/(\d)\s*['’‘`"]\s*(?=(?:mcg|mg|meg|g)\b)/g, '$1 ')   // "200 'mg"
    .replace(/(^|\s)7{3,}(?=\d)/g, '$1');                         // "7777200 mg": a smudged rule line before 200
  if (ocr) t = t.replace(/(\d)[Ss§](?=\s*(?:mcg|mg|meg|g)\b)/g, '$1').replace(/(^|\s)§(?=\s*(?:mcg|mg|meg|g)\b)/g, (m, a) => a + '5');
  // camera text: a stray digit from the panel's border before a wrapped name ("4 Calcium Citrate)")
  if (ocr) t = t.split('\n').map(l => (findAmount(l) ? l : l.replace(/^[ \t]*\d{1,2}[ \t]+(?=[A-Za-z])/, ''))).join('\n');
  // common OCR slips in names
  t = t.replace(/\bv[il1|]t[a@]?(?:m|rn)[il1|]n\b/gi, 'Vitamin')
    .replace(/\bvitamin\s*8\s*-?\s*(\d{1,2})\b/gi, 'Vitamin B$1')
    .replace(/\bvitamin\s*b\s*-?\s*l\s*2\b/gi, 'Vitamin B12')
    .replace(/\bvitamin\s*b\s*-?\s*l\b/gi, 'Vitamin B1')
    .replace(/\bvitamin\s*0\s*3\b/gi, 'Vitamin D3')
    .replace(/\bvitamin\s*b\s+(\d{1,2})\b/gi, 'Vitamin B$1')
    .replace(/\bvitamin\s*€/gi, 'Vitamin E').replace(/\blodine\b/g, 'Iodine').replace(/\blron\b/g, 'Iron')
    .replace(/\bHCI\b/g, 'HCl').replace(/\b(Bio|Nia|Ribo|Thia)(?:rn|m)/g, '$1m');
  return t;
}

/* Text that arrives as one long line (Scan Text into a one-line box, or a pasted run) gets one row per line, so
   "… % Daily Value Vitamin C 250 mg 278% Niacin 10 mg 63% …" reads like the printed table. */
const ROW_END = new RegExp(`(${NUM}\\s*${UNIT}(?![a-z0-9])(?:\\s*(?:<\\s*1|\\d[\\d,]*(?:\\.\\d+)?)\\s*%)?(?:\\s*[*†‡][\\s*†‡]*)?(?:\\s*\\((?:as|from)\\s[^)]*\\))?)\\s+(?=[A-Z])`, 'g');
function splitRuns(t) {
  return t.split('\n').map(l => [...l.matchAll(AMT_RE)].filter(m => realUnit(m[2])).length < 3 ? l : l
    .replace(/\s+(?=(?:supplement|nutrition)\s+facts|serving\s+size|servings?\s+per|amount\s+per|%\s*daily\s+value|\*+\s*daily\s+value|percent\s+daily|other\s+ingredients)/gi, '\n')
    .replace(/((?:[Dd]aily|DAILY)\s+(?:[Vv]alue|VALUE)|(?:[Pp]er|PER)\s+(?:[Ss]erving|SERVING))\s+(?=[A-Z])/g, '$1\n')
    .replace(ROW_END, '$1\n')).join('\n');
}

// Find the first amount+unit outside parentheses. depth0 = paren depth carried in from earlier lines.
// An amount after an unclosed "(" counts as outside (the bracket wraps onto the next line and the
// amount sits in the next column), unless it directly follows "(" or "(from ...".
function findAmount(line, depth0 = 0) {
  AMT_RE.lastIndex = 0;
  let m;
  while ((m = AMT_RE.exec(line))) {
    if (!realUnit(m[2])) continue;
    let d = depth0, openAt = -1;
    for (let i = 0; i < m.index; i++) {
      const c = line[i];
      if (c === '(' || c === '[') { d++; openAt = i; } else if ((c === ')' || c === ']') && d > 0) d--;
    }
    if (d > 0) {
      let d2 = d, closes = false;
      for (let i = m.index + m[0].length; i < line.length; i++) {
        const c = line[i];
        if (c === '(' || c === '[') d2++; else if (c === ')' || c === ']') { d2--; if (d2 < d) { closes = true; break; } }
      }
      const lead = openAt >= 0 ? line.slice(openAt + 1, m.index) : line.slice(0, m.index);
      if (closes || /^\s*(from|providing|supplying|containing|yielding|equivalent to|equiv\.?|as|of)?\s*$/i.test(lead)) continue;
    }
    return { index: m.index, end: m.index + m[0].length, num: m[1], unit: m[2] };
  }
  return null;
}
// Where the next ingredient starts within one line (two-column panels), or -1.
function nextNameAt(s) {
  let m = s.match(/\s{2,}(?=[A-Za-z][A-Za-z ,'\-()]{2,}\s+\d)/);
  let at = m ? m.index : -1;
  const m2 = s.match(/(%|[*†‡])\s+(?=[A-Z][a-z])/);
  if (m2) { const i = m2.index + m2[1].length; if (at < 0 || i < at) at = i; }
  return at;
}
function parenDelta(s) { let d = 0; for (const c of s) { if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; } return d; }
function cleanFrag(s) {
  return String(s || '')
    .replace(/^[\s•·\-–—*>~"'.,:;_=»«°]+/, '')
    .replace(/^[a-z]\s+(?=[A-Z])/, '')
    .replace(/\s+$/, '')
    .replace(/\s*[.…_=·]{2,}[\s.…_=·:\-–—]*$/, '')
    .replace(/\s+[\-–—]+$/, '')
    .replace(/[\s,:;=]+$/, '')
    .replace(/\s{2,}/g, ' ').trim();
}
const startsKnown = s => { const x = stripName(cleanFrag(s)); return !!x && ALIASES.some(([re, k]) => k !== 'Probiotics' && re.test(x)); };
// Does this line continue the previous (wrapped) name rather than start a new ingredient?
function isCont(line) {
  const s = cleanFrag(line);
  if (/^[^\s(\[]*[)\]]/.test(s)) return true;           // "pantothenate)", "calcium) ..."
  if (/^[(\[]/.test(s)) return true;                    // "(5,000 IU)", "[MK-7] from natto)"
  if (/^[a-z]/.test(s) && !startsKnown(s)) return true; // lowercase, not an OCR'd "vitamin ..."
  return false;
}
const joinFrag = (a, b) => (/[-\/]$/.test(a) && /^[a-z0-9]/i.test(b) ? a + b : a + ' ' + b).trim();
const looksName = s => /[a-z]{2,}/i.test(s) && !/^\W*\d+\W*$/.test(s);
const continues = s => /^[a-z(\[]/.test(s) || /^(and|or|as|from|providing|supplying|yielding|standardized|containing|with|plus)\b/i.test(s);
const openEnd = s => parenDelta(s) > 0 || /[,(&+\-\/]$|\b(and|or|as|from|of|with|providing|plus)$/i.test(s);

const COUNT = String.raw`(\d\s*\/\s*\d|\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half)`;
const FORM_WORD = String.raw`(?:level\s+|rounded\s+|heaping\s+|full\s+)?(scoops?|sticks?|stick\s*packs?|packets?|sachets?|capsules?|caps|vcaps?|softgels?|tablets?|caplets?|gumm(?:y|ies)|chewables?|lozenges?|tsp|teaspoons?|tbsp|tablespoons?|droppers?|drops?|sprays?|pumps?)`;
const toCount = raw => { raw = String(raw || '').toLowerCase().replace(/\s/g, ''); return raw.includes('/') ? raw.split('/')[0] / raw.split('/')[1] : WORDNUM[raw] || parseFloat(raw) || null; };
export function parseServing(t) {
  const out = { servingSize: null, form: null, servingsPerContainer: null };
  const ss = t.match(/serving\s*size\s*[:\-]?\s*([^\n]*)/i);
  if (ss) {
    const s = ss[1];
    const lead = s.match(new RegExp(`^${COUNT}\\s*([a-z.]*)`, 'i'));
    const counted = s.match(new RegExp(`${COUNT}\\s*${FORM_WORD}`, 'i'));
    if (lead && !/^(g|gm|grams?|mg|mcg|ml|oz|fl|kcal|cal|calories)\.?$/i.test(lead[2])) out.servingSize = toCount(lead[1]);
    else if (counted) out.servingSize = toCount(counted[1]); // "6.5 Grams (Approx. 1 Scoop)": the weight comes first
    else if (lead) out.servingSize = 1;
    out.form = guessForm(s.replace(/\(.*$/, '')) || guessForm(s);
    // "0.5 mL (approx. 15 drops)": the count is in drops, so one unit is a drop
    if (counted && out.servingSize === toCount(counted[1]) && (!lead || out.servingSize !== toCount(lead[1]) || /^(ml|g|gm|grams?)\.?$/i.test(lead[2]))) out.form = guessForm(counted[0]) || out.form;
  }
  if (!out.servingSize) {
    const ap = t.match(/amount\s*per\s*(\d+|one|two|three|four)\s+([a-z ]+)/i);
    if (ap) { out.servingSize = WORDNUM[ap[1].toLowerCase()] || +ap[1]; out.form = out.form || guessForm(ap[2]); }
  }
  const spc = t.match(/servings?\s*per\s*(?:container|bottle|package|pack|jar|box)?\s*[:\-]?\s*(?:about|approx\.?|approximately|~)?\s*(\d{1,4})/i)
    // OCR typos such as "Sevings Per Contalner"
    || t.match(/\bs[a-z]{3,8}\s*per\s*(?:c[o0]nt[a-z]{0,6}|bottle|package|pack|jar|box)\s*[:\-]?\s*(?:about|approx\.?|approximately|~)?\s*(\d{1,4})/i);
  if (spc) out.servingsPerContainer = +spc[1];
  return out;
}

export function parseLabel(text, opts = {}) {
  const raw = String(text || '');
  const ocr = !!opts.ocr;
  const t = splitRuns(normalizeOcrText(raw, ocr));
  const sv = parseServing(t);
  const out = {
    servingSize: sv.servingSize || 1,
    form: sv.form || guessForm(t.slice(0, 600)) || 'capsule',
    servingsPerContainer: sv.servingsPerContainer,
    ingredients: [], name: '', text: raw,
  };
  const lines = t.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim());
  // Try a few start points (after the facts-panel header, or from the top) and keep the best parse.
  const HDR = /supplement\s*facts|nutrition\s*facts|amount\s*per|daily\s*value|serving\s*size|servings\s*per/i;
  const facts = lines.findIndex(l => /supplement\s*facts|nutrition\s*facts/i.test(l));
  const starts = new Set([facts >= 0 ? facts + 1 : 0]);
  let lastHdr = -1;
  for (let i = Math.max(0, facts); i < Math.min(lines.length, Math.max(0, facts) + 80); i++) {
    if (HDR.test(lines[i]) && !findAmount(lines[i])) { lastHdr = i; if (starts.size < 4) starts.add(i + 1); }
    else if (findAmount(lines[i]) && lastHdr >= 0) break;
  }
  if (lastHdr >= 0) starts.add(lastHdr + 1);
  let best = null;
  const consider = r => {
    if (!r) return;
    r = finish(r, ocr);
    const score = r.length * 10 + r.filter(i => i.dv != null).length + r.filter(i => isKnown(canonKey(i.name, i.unit))).length * 2 - r.filter(i => i.check).length;
    if (!best || score > best.score) best = { score, r };
  };
  for (const st of starts) {
    if (st >= lines.length) continue;
    consider(parseLines(lines, st));
  }
  // Live Text often copies a table column by column: all names, then all amounts (or numbers, then units), then %DV.
  consider(parseColumns(lines, facts >= 0 ? facts + 1 : 0));
  out.ingredients = best ? best.r : [];
  out.name = guessName(out.ingredients);
  if (out.servingsPerContainer) out.stock = Math.round(out.servingsPerContainer * out.servingSize);
  return out;
}

// How messy a name looks: stray symbols and odd short bits ("Hl Brndx* Glutathione" > "Brandix® L-Glutathione")
const junk = n => String(n || '').split(/\s+/).filter(w => /[*@~_=|<>{}\\"“”]|^\W+$/.test(w) || (/^[A-Za-z]{1,2}$/.test(w) && !/^(as|of|or|in|to|from|and|a|b|c|d|e|k|l|n)$/i.test(w))).length;
/* Two readings of one photo (e.g. grey and black-and-white): line their rows up by amount, then keep for each row
   the clearer name and the %DV that fits. Rows that only the other reading found are added when they look clean. */
export function mergeReads(a, b) {
  const sc = r => r.ingredients.reduce((s, i) => s + 1 + (typeof i.dv === 'number' && !i.check ? 0.5 : 0) - (i.check ? 0.7 : 0), 0);
  const [P, Q] = sc(b) > sc(a) ? [b, a] : [a, b];
  const A = P.ingredients, B = Q.ingredients, n = A.length, m = B.length;
  const amt = x => (x.orig != null ? x.orig : x.amount);
  const same = (x, y) => (amt(x) === amt(y) || x.amount === y.amount) && normUnit(x.unit) === normUnit(y.unit);
  const key = x => canonKey(x.name, x.unit);
  const nameOk = x => !/name was hard/.test(x.check || '') && isKnown(key(x));
  // longest common run of rows with the same amounts, in order
  const L = [];
  for (let i = 0; i <= n; i++) L.push(new Int16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = same(A[i], B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  const both = (x, y) => {
    const known = z => isKnown(key(z));
    // a "name" that swallowed other rows ("Potassium (... 7777200 'mg 4% ... Pomegranate ...") is never taken
    const sane = z => z.name.length <= 90 && !/%|daily\s*value|\d\s*\W?\s*(mg|mcg)\b/i.test(z.name) && junk(z.name) <= 2;
    const clean = z => sane(z) && !z.check && !junk(z.name);
    // a clean name from the better reading stays; otherwise the first sane name that is recognised
    let pick = clean(x) && (key(x) !== key(y) || !nameOk(y)) ? x
      : [x, y].find(z => sane(z) && nameOk(z)) || [x, y].find(z => sane(z) && known(z)) || [x, y].find(sane) || x;
    if (nameOk(x) && nameOk(y) && key(x) === key(y) && sane(y) && junk(y.name) < junk(x.name)) pick = y; // the cleaner spelling
    const r = { ...pick }, other = pick === x ? y : x;
    if (!known(r)) {
      // neither reading got the name: guess it from either reading's name and %DV
      guess: for (const nm of [x.name, y.name]) for (const d of [x.dv, y.dv]) {
        const g = guessNutrient({ ...r, name: nm, dv: d });
        if (!g) continue;
        const cut = nm.search(/[(\[]/);
        r.name = (g.shown + (cut >= 0 && cleanForm(nm.slice(cut)) ? ' ' + nm.slice(cut) : '')).trim(); r.dv = d; delete r.fix;
        r.check = `The name was hard to read (“${nm.length > 40 ? nm.slice(0, 38) + '…' : nm}”), so this is a best guess. Please check.`;
        break guess;
      }
    }
    const fits = d => typeof d === 'number' && dvFits({ ...r, dv: d }, key(r));
    // an amount "fixed" to match a misread %DV, while the other reading has the amount as printed with a %DV that fits
    if (r.orig != null && other.amount === r.orig && typeof other.dv === 'number' && dvFits({ ...r, amount: r.orig, dv: other.dv }, key(r))) {
      r.amount = r.orig; r.dv = other.dv; delete r.orig; delete r.check; delete r.fix;
    }
    if (r.orig == null && /% DV/.test(r.check || '') && !/name was hard/.test(r.check || '')) { delete r.check; delete r.fix; }
    if (!fits(r.dv) && fits(other.dv)) r.dv = other.dv;
    else if (r.dv == null && other.dv != null) r.dv = other.dv;
    if (!r.check) { const c = dvCheck(r); if (c) Object.assign(r, c); }
    return r;
  };
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && same(A[i], B[j])) { out.push(both(A[i], B[j])); i++; j++; }
    else if (j >= m || (i < n && L[i + 1][j] >= L[i][j + 1])) out.push({ ...A[i++] });
    else {
      const y = B[j++];
      if (isKnown(key(y)) && !out.some(x => key(x) === key(y)) && !A.slice(i).some(x => key(x) === key(y))) out.push({ ...y });
    }
  }
  const r = { ...P, ingredients: out };
  for (const k of ['servingsPerContainer', 'stock']) if (r[k] == null && Q[k] != null) r[k] = Q[k];
  if (!P.servingsPerContainer && Q.servingsPerContainer) { r.servingSize = Q.servingSize; r.form = Q.form; }
  r.name = guessName(out);
  return r;
}

/* Two photos (or two scans) of different parts of one label, e.g. the two halves of a panel that wraps around the
   bottle. Rows seen in both are kept once: same nutrient and amount, or names a misread letter or two apart. When the
   two disagree on the amount, one row is kept with a note to check. Rows only one part has are kept in label order. */
export function combineLabels(a, b) {
  if (!b || !(b.ingredients || []).length) return a;
  if (!a || !(a.ingredients || []).length) return b;
  const key = x => canonKey(x.name, x.unit);
  const full = x => String(x.name || '').toLowerCase().replace(/[®™©*†‡§]/g, '').replace(/[^a-z0-9()]+/g, ' ').trim();
  const near = (p, q) => { const n = Math.max(p.length, q.length); return n > 0 && lev(p, q, Math.ceil(n * 0.3)) <= Math.max(1, Math.round(n * 0.2)); };
  const famV = x => toCanon(+x.amount, x.unit, key(x), x.name);
  const sameAmt = (x, y) => { const p = famV(x), q = famV(y); return p.fam === q.fam && p.v > 0 && Math.abs(p.v - q.v) <= p.v * 0.005; };
  // 'same' row in both, 'differs' = same row read with two amounts, null = different rows
  const match = (x, y) => {
    const sk = key(x) === key(y), sn = near(stripName(x.name), stripName(y.name)), sf = near(full(x), full(y));
    if (sameAmt(x, y)) return sk || sn || sf ? 'same' : null;
    // the same nutrient twice at different amounts can be two forms ("Vitamin E (as d-alpha ...)", "(as mixed ...)")
    return (sk || sn) && sf ? 'differs' : null;
  };
  const score = z => (z.check ? 0 : 2) + (isKnown(key(z)) ? 1 : 0) + (typeof z.dv === 'number' && !dvCheck(z) ? 1 : 0) - junk(z.name) * 0.5;
  const out = a.ingredients.map(i => ({ ...i })), used = new Set(), seen2 = new Set();
  // rows of the second part go after the last shared row before them; rows before its first shared row go before that
  let at = null, early = [];
  for (const y of b.ingredients) {
    let hit = -1, how = null;
    for (let i = 0; i < out.length && hit < 0; i++) if (!used.has(out[i]) && (how = match(out[i], y))) hit = i;
    if (hit < 0) { const z = { ...y }; used.add(z); if (at == null) early.push(z); else out.splice(++at, 0, z); continue; }
    if (at == null) { out.splice(hit, 0, ...early); hit += early.length; early = []; }
    const x = out[hit], pick = score(y) > score(x) ? { ...y } : { ...x }, other = pick === x ? y : x;
    if (pick.dv == null && other.dv != null) pick.dv = other.dv;
    if (!pick.detail && other.detail) pick.detail = other.detail;
    if (how === 'differs') {
      Object.assign(pick, { check: `The two photos read this differently (${fmtNum(+x.amount)} ${x.unit} and ${fmtNum(+y.amount)} ${y.unit}). Check the label.` });
      delete pick.fix; delete pick.orig;
    }
    out[hit] = pick; used.add(pick); seen2.add(pick); at = hit;
  }
  out.push(...early);
  // A row cut off at the edge of a photo (the label curving away) can leave a scrap like "is 90 mcg": drop rows with
  // no real word in the name that the other part didn't confirm.
  const scrap = z => !seen2.has(z) && !isKnown(key(z)) && !/[a-z]{3}/i.test(stripName(z.name));
  const r = { ...a, ingredients: out.filter(z => !scrap(z)) };
  for (const k of ['servingsPerContainer', 'stock']) if (r[k] == null && b[k] != null) r[k] = b[k];
  if (!a.servingsPerContainer && b.servingsPerContainer) { r.servingSize = b.servingSize; r.form = b.form; }
  r.text = [a.text, b.text].filter(Boolean).join('\n\n');
  r.shared = (a.shared || 0) + seen2.size; // rows seen in both parts
  r.name = guessName(r.ingredients);
  return r;
}

function parseLines(lines, start) {
  const ings = [];
  let queue = [];          // pending name fragments without amounts (each: {text})
  const orphans = [];      // amounts that appeared before any name (column-major OCR)
  let prevWasAmount = false;
  let seenAmount = false;
  const last = () => ings[ings.length - 1];
  const lastOpen = () => last() && parenDelta(last().name) > 0;
  const addDetail = (ing, txt) => {
    if (!ing || !txt) return;
    if (parenDelta(ing.name) > 0 || (/^[a-z]/.test(txt) && !/\d/.test(txt) && txt.split(/\s+/).length <= 3 && !ing.detail)) ing.name = joinFrag(ing.name, txt);
    else ing.detail = ing.detail ? joinFrag(ing.detail, txt) : txt;
  };

  function pushIng(name, amt, rest) {
    name = cleanFrag(name).replace(/^includes?\s*$/i, 'Added sugars');
    const amount = parseFloat(String(amt.num).replace(/,/g, ''));
    if (!isFinite(amount) || amount <= 0) return null;
    let unit = readUnit(amt.unit);
    if (/^grams?$/i.test(amt.unit)) unit = 'g';
    const unitGuess = unit === 'mg' && !CLEAN_UNIT.test(String(amt.unit).trim());
    let dv = null;
    const tail = String(rest || '');
    const r = tail.replace(/\([^)]*\)/g, ' ');
    const dm = r.match(/(?:^|[\s(])(<\s*1|\d[\d,]*(?:\.\d+)?)\s*%\s*[*†‡]*\s*$/) || r.replace(/\(.*$/, '').match(/^[^a-z]*?(<\s*1|\d[\d,]*(?:\.\d+)?)\s*%/i);
    if (dm) dv = /</.test(dm[1]) ? 0.5 : parseFloat(dm[1].replace(/,/g, ''));
    else if (/[*†‡]\s*$/.test(r) || /^\s*[*†‡]/.test(r)) dv = '*';
    const ing = { name, amount, unit, dv };
    if (unitGuess) ing.unitGuess = true;
    if (parenDelta(tail) > 0) ing.tailOpen = parenDelta(tail);
    ings.push(ing);
    return ing;
  }

  for (let li = start; li < lines.length; li++) {
    let line = lines[li];
    const trimmed = line.trim();
    if (seenAmount && END_RE.test(trimmed)) break;
    if (!seenAmount && END_RE.test(trimmed) && /other ingredients|ingredients\s*:|percent daily|not established/i.test(trimmed)) continue;
    if (SKIP_RE.test(trimmed)) { prevWasAmount = false; continue; }
    // "Includes 3 g Added Sugars" has its amount in the middle
    const inc = trimmed.match(/^includes?\s+(\d+(?:\.\d+)?)\s*g\s+added\s+sugars?(.*)$/i);
    if (inc) { pushIng('Added sugars', { num: inc[1], unit: 'g' }, inc[2]); seenAmount = true; prevWasAmount = true; continue; }
    if (DV_ONLY_RE.test(trimmed) || MARK_ONLY_RE.test(trimmed)) {
      const dvm = trimmed.match(/(<\s*1|\d[\d,]*(?:\.\d+)?)\s*%/);
      const dv = dvm ? (/</.test(dvm[1]) ? 0.5 : parseFloat(dvm[1].replace(/,/g, ''))) : '*';
      // several %DV lines in a row are a column of their own (Live Text copies tables by column): fill rows in order
      const isDv = l => !!l && (DV_ONLY_RE.test(l.trim()) || MARK_ONLY_RE.test(l.trim()));
      const inColumn = isDv(lines[li + 1]) || (li > start && isDv(lines[li - 1]));
      const target = prevWasAmount && !inColumn && last() && last().dv == null ? last() : ings.find(x => x.dv == null);
      if (target) target.dv = dv;
      continue;
    }
    // A line may hold several ingredients side by side (two-column panels).
    // A text line that closes the previous name's bracket finishes that name: "Calcium Citrate)   4%"
    const cont = isCont(line) || (!queue.length && lastOpen() && parenDelta(line) < 0 && !findAmount(line));
    let depth = !cont ? 0 : queue.length ? Math.max(0, parenDelta(queue.map(q => q.text).join(' '))) : (lastOpen() ? parenDelta(last().name) : 0);
    let rest = line, handled = false, guard = 0;
    while (rest.trim() && guard++ < 6) {
      const a = findAmount(rest, depth);
      if (!a) break;
      handled = true; seenAmount = true;
      const before = cleanFrag(rest.slice(0, a.index));
      let after = rest.slice(a.end);
      // remainder up to the next name (keeps "(5,000 IU) 625%" with this ingredient)
      const nextName = nextNameAt(after);
      const tail = nextName >= 0 ? after.slice(0, nextName) : after;
      rest = nextName >= 0 ? after.slice(nextName) : '';
      let name;
      if (depth > 0 && cont && lastOpen() && !queue.length) {
        // still inside the previous ingredient's parenthesis: e.g. "(from 1,500 mg ...) 600 mg"
        last().name = joinFrag(last().name, before); name = null;
      } else if (!before || !looksName(before)) {
        if (queue.length) name = queue.shift().text;
        else if (before && /^\(/.test(before)) name = null;
        else { orphans.push({ amt: a, tail }); name = null; }
      } else if (queue.length) {
        const q = queue[queue.length - 1].text;
        if ((openEnd(q) && !startsKnown(before)) || isCont(before)) {
          const joined = joinFrag(q, before);
          const lead = queue.slice(0, -1).map(x => x.text);
          queue = [];
          if (lead.length) { if (last()) lead.forEach(x => addDetail(last(), x)); }
          name = joined;
        } else {
          // complete-looking leftovers belong to the previous ingredient (blend members, notes)
          if (last()) queue.forEach(x => addDetail(last(), x.text));
          queue = [];
          name = before;
        }
      } else name = before;
      if (name != null) pushIng(name, a, tail);
      depth = 0;
    }
    if (handled) { prevWasAmount = true; continue; }
    prevWasAmount = false;
    // text-only line: a name waiting for its amount, or a continuation of the previous ingredient
    const frag = cleanFrag(line);
    if (!frag || !looksName(frag)) continue;
    const qLast = queue[queue.length - 1];
    if (qLast && ((openEnd(qLast.text) && !startsKnown(frag)) || cont)) { qLast.text = joinFrag(qLast.text, frag); continue; }
    if (!queue.length && last() && cont) {
      // the %DV often sits on a wrapped name's second line: "and Sea Salt)   10%"
      const dm = frag.match(/(?:^|\s)(<\s*1|\d[\d,]*(?:\.\d+)?)\s*%\s*[*†‡]?\s*$/);
      if (dm && last().dv == null) last().dv = /</.test(dm[1]) ? 0.5 : parseFloat(dm[1].replace(/,/g, ''));
      if (last().tailOpen > 0) { last().tailOpen += parenDelta(frag); continue; }
      const rest = dm ? frag.slice(0, dm.index).trim() : frag;
      if (rest) addDetail(last(), rest);
      continue;
    }
    queue.push({ text: frag });
  }
  // amounts that came before their names (column-major text): pair them up in order
  if (orphans.length && queue.length) {
    const n = Math.min(orphans.length, queue.length);
    for (let i = 0; i < n; i++) pushIng(queue[i].text, orphans[i].amt, orphans[i].tail);
    queue = queue.slice(n);
  }
  // leftover text (e.g. strains listed under a probiotic blend) describes the last ingredient
  if (queue.length && last()) queue.forEach(x => addDetail(last(), x.text));
  return ings;
}
/* Shared tidy-up for both parsers: names, duplicates, junk, garbled names and units, the %DV cross-check. */
function finish(ings, ocr) {
  const seen = new Set();
  for (const ing of ings) {
    ing.name = tidyName(ing.name);
    if (ing.detail) { ing.detail = cleanFrag(ing.detail); if (junkText(ing.detail)) delete ing.detail; }
    const k = (ing.name + '|' + ing.amount + '|' + ing.unit).toLowerCase();
    if (!ing.name || ing.name.length < 2 || seen.has(k) || /^(each|per|amount|size|total|serving)$/i.test(ing.name)) { ing.drop = true; continue; }
    seen.add(k);
    repairIng(ing, ocr);
    canonName(ing);
    const chk = dvCheck(ing);
    // a guessed name whose amount doesn't fit the label's %DV either: say both
    if (chk && ing.check) { ing.check = `${ing.check} ${chk.check.replace(/\.?$/, '.')}`; if (chk.fix != null) ing.fix = chk.fix; continue; }
    if (chk) {
      Object.assign(ing, chk);
      // a lost decimal point ("12 mg" for 1.2 mg) is the most common misread: fix it, keep the flag
      if (chk.fix && Math.abs(ing.amount / chk.fix - 10) < 1e-9 && Number.isInteger(ing.amount)) {
        ing.orig = ing.amount; ing.amount = chk.fix;
        ing.check = `Read as ${fmtNum(ing.orig)} ${ing.unit}; changed to ${fmtNum(ing.amount)} to match the label's ${fmtNum(ing.dv)}% DV. Please confirm.`;
        delete ing.fix;
      }
    }
  }
  const kept = ings.filter(i => !i.drop && canonKey(i.name) !== 'Calories').map(({ drop, tailOpen, unitGuess, ...i }) => i);
  for (const i of compoundRows(kept)) {
    i.name = titleCase(saltOf(i.name));
    if (/% ?DV/.test(i.check || '')) { delete i.check; delete i.fix; if (i.orig != null) { i.amount = i.orig; delete i.orig; } }
  }
  return kept;
}

/* --------------------------------------------- reading repair (camera text and Live Text) */
// Words printed on supplement labels. Camera text is spell-checked against them: a word one or two letters
// away from exactly one of these is corrected ("Chioride" -> "Chloride", "Magnesiun" -> "Magnesium").
const VOCAB = new Set(`vitamin vitamins niacin niacinamide nicotinamide nicotinic thiamin thiamine riboflavin pantothenic pantothenate
biotin folate folic choline inositol calcium iron phosphorus iodine iodide magnesium zinc selenium copper manganese chromium
molybdenum chloride sodium potassium boron silicon silica vanadium nickel fluoride lithium strontium carnitine glutathione glycine
taurine creatine collagen melatonin theanine tyrosine glutamine arginine citrulline lysine cysteine acetyl quercetin resveratrol
berberine curcumin curcuminoids turmeric ashwagandha rhodiola ginseng ginkgo echinacea elderberry pomegranate beetroot spirulina
chlorella lutein zeaxanthin lycopene astaxanthin carotene carotenoids bioflavonoids hesperidin rutin probiotic probiotics
lactobacillus bifidobacterium enzymes bromelain papain protease amylase lipase lactase omega krill flaxseed borage primrose
ascorbate ascorbic ascorbyl palmitate cholecalciferol ergocalciferol menaquinone phylloquinone retinyl retinol acetate tocopherol
tocopheryl tocopherols succinate mononitrate hydrochloride pyridoxine pyridoxal phosphate cyanocobalamin methylcobalamin
adenosylcobalamin hydroxocobalamin methylfolate methyltetrahydrofolate glucosamine chondroitin citrate citrates carbonate oxide
glycinate bisglycinate gluconate picolinate sulfate lactate malate aspartate orotate taurate threonate chelate fumarate
selenomethionine selenite selenate molybdate nicotinate polynicotinate hydroxide bicarbonate dipotassium tricalcium trimagnesium
monopotassium disodium anhydrous dihydrate himalayan coral hydroxyapatite microcrystalline cellulose stearate dioxide rebaudioside
stevia erythritol sucralose natural flavor flavors flavoring color colors extract extracts powder powders fruit root leaf seed bark
flower berry berries juice concentrate standardized providing containing proprietary blend complex formula organic fermented yeast
supplement facts serving servings size container amount daily value values calories total carbohydrate carbohydrates sugar
sugars added includes protein saturated cholesterol fiber dietary other ingredients scoop scoops capsule capsules tablet tablets
softgel softgels gummy gummies packet packets stick sticks grams approx percent based calorie diet established distributed
manufactured citric beet salt pink sea vegetable vegetarian capsule gelatin hypromellose rice flour magnesium sunflower lecithin
alpha beta gamma mixed natural acid acids amino black pepper green white red tea mushroom mane lion reishi cordyceps chaga
maca palmetto milk thistle garlic ginger cinnamon fish cod liver apple cider vinegar cranberry bilberry grape olive coconut
hemp whey isolate casein oat barley wheat grass alfalfa kelp moringa matcha coffee caffeine cocoa cacao licorice valerian
chamomile lavender passionflower lemon balm holy basil tulsi saffron fennel peppermint spearmint orange cherry tart blueberry
raspberry strawberry acai goji noni aloe vera nettle dandelion burdock parsley spinach kale broccoli sprout sprouts tomato
carrot pumpkin flax chia sesame soy soybean pea bone broth beef chicken marine bovine porcine type hydrolyzed peptides
enzyme digestive fiber psyllium husk inulin prebiotic culture cultures strain strains plant leaves flowers bulb rhizome
bran germ oil oils softgels vcaps veggie liquid drops spray chewable chewables effervescent tablet caplet`.split(/\s+/));
const VOCAB_BY_LEN = new Map();
for (const w of VOCAB) { if (!VOCAB_BY_LEN.has(w.length)) VOCAB_BY_LEN.set(w.length, []); VOCAB_BY_LEN.get(w.length).push(w); }
// Levenshtein distance, giving up (returns max + 1) once it can't be <= max.
export function lev(a, b, max = 99) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
export function fixWord(w) {
  if (w.includes('@')) {
    for (const r of ['a', 'e', 'o', 'ne']) { const v = w.replace(/@/g, r); if (VOCAB.has(v.toLowerCase())) return fixWord(v); }
    return w;
  }
  const l = w.toLowerCase();
  if (VOCAB.has(l) && !/^([A-Z]+|[a-z]+|[A-Z][a-z]+)$/.test(w)) return w[0] + l.slice(1); // "MagneSium"
  if (l.length < 4 || VOCAB.has(l)) return w;
  const maxD = l.length >= 9 ? 2 : 1; // stricter for short words: "Pepper" is one letter swap from nothing
  let best = null, bestD = maxD + 1, tie = false;
  for (let L = l.length - maxD; L <= l.length + maxD; L++) {
    for (const v of VOCAB_BY_LEN.get(L) || []) {
      const d = lev(l, v, maxD);
      if (d < bestD) { bestD = d; best = v; tie = false; } else if (d === bestD && v !== best) tie = true;
    }
  }
  if (!best && l.length >= 8) {
    // the start of a long word is often lost at the panel's edge: "LGhsathione" ends like "glutathione"
    const end = l.slice(-6), hits = [];
    for (let L = l.length - 2; L <= l.length + 2; L++) for (const v of VOCAB_BY_LEN.get(L) || []) if (v.endsWith(end)) hits.push(v);
    if (hits.length === 1) best = hits[0], tie = false;
  }
  if (!best || tie) return w;
  return w === w.toUpperCase() ? best.toUpperCase() : /^[A-Z]/.test(w) ? best[0].toUpperCase() + best.slice(1) : best;
}
// A word the camera split in two ("Calcium-D-Pantc henate", "C Icium"): join the halves when together they are
// one or two letters from exactly one label word, and neither half is a word by itself.
function joinSplit(s) {
  return s.replace(/\b([A-Za-z]{1,8})[:.;'’]? ([a-z][A-Za-z]{1,9}|I[a-z]{2,9})\b/g, (m, a, b) => {
    if (VOCAB.has(a.toLowerCase()) || VOCAB.has(b.toLowerCase()) || /^(as|of|or|and|from|with|in)$/i.test(a)) return m;
    const j = (a + b).toLowerCase();
    if (j.length < 5) return m;
    let best = null, bestD = 3, tie = false;
    for (let L = j.length - 2; L <= j.length + 2; L++) for (const v of VOCAB_BY_LEN.get(L) || []) {
      if (v.length < 7) continue;
      const d = lev(j, v, 2);
      if (d < bestD) { bestD = d; best = v; tie = false; } else if (d === bestD && v !== best) tie = true;
    }
    return best && !tie ? (/^[A-Z]/.test(a) ? best[0].toUpperCase() + best.slice(1) : best) : m;
  });
}
export const fixWords = s => joinSplit(String(s || '')).replace(/[A-Za-z@]{4,}/g, w => (/^@|@$/.test(w) ? w : fixWord(w)));

// Label-style names for nutrient keys, and what each looks like in print.
const SHOWN = { 'Niacin (B3)': 'Niacin', 'Pantothenic acid (B5)': 'Pantothenic Acid', 'Thiamin (B1)': 'Thiamin', 'Riboflavin (B2)': 'Riboflavin', 'Biotin (B7)': 'Biotin', 'Folate (B9)': 'Folate' };
const PRINTED = [
  ['Vitamin A', 'vitamin a'], ['Vitamin C', 'vitamin c'], ['Vitamin D', 'vitamin d3'], ['Vitamin D', 'vitamin d'], ['Vitamin E', 'vitamin e'],
  ['Vitamin K', 'vitamin k2'], ['Vitamin K', 'vitamin k'], ['Thiamin (B1)', 'thiamin'], ['Thiamin (B1)', 'vitamin b1'], ['Riboflavin (B2)', 'riboflavin'],
  ['Riboflavin (B2)', 'vitamin b2'], ['Niacin (B3)', 'niacin'], ['Niacin (B3)', 'vitamin b3'], ['Pantothenic acid (B5)', 'pantothenic acid'],
  ['Pantothenic acid (B5)', 'vitamin b5'], ['Vitamin B6', 'vitamin b6'], ['Biotin (B7)', 'biotin'], ['Folate (B9)', 'folate'], ['Folate (B9)', 'folic acid'],
  ['Vitamin B12', 'vitamin b12'], ['Choline', 'choline'], ['Calcium', 'calcium'], ['Iron', 'iron'], ['Phosphorus', 'phosphorus'], ['Iodine', 'iodine'],
  ['Magnesium', 'magnesium'], ['Zinc', 'zinc'], ['Selenium', 'selenium'], ['Copper', 'copper'], ['Manganese', 'manganese'], ['Chromium', 'chromium'],
  ['Molybdenum', 'molybdenum'], ['Chloride', 'chloride'], ['Sodium', 'sodium'], ['Potassium', 'potassium'],
];
// Words in the "(as ...)" part that point to a nutrient.
const FORM_HINTS = [
  [/ascorb/, 'Vitamin C'], [/pyridox/, 'Vitamin B6'], [/cobalamin/, 'Vitamin B12'], [/niacinamide|nicotin/, 'Niacin (B3)'], [/pantothen/, 'Pantothenic acid (B5)'],
  [/thiamin/, 'Thiamin (B1)'], [/riboflavin/, 'Riboflavin (B2)'], [/folate|folic|mthf/, 'Folate (B9)'], [/biotin/, 'Biotin (B7)'], [/calciferol/, 'Vitamin D'],
  [/retin|carotene/, 'Vitamin A'], [/tocopher/, 'Vitamin E'], [/menaquinone|phylloquinone/, 'Vitamin K'], [/calcium/, 'Calcium'], [/magnesium/, 'Magnesium'],
  [/zinc/, 'Zinc'], [/potassium/, 'Potassium'], [/sodium/, 'Sodium'], [/manganese/, 'Manganese'], [/copper|cupric/, 'Copper'], [/selen/, 'Selenium'],
  [/chromium/, 'Chromium'], [/molybd/, 'Molybdenum'], [/iodide|iodine|kelp/, 'Iodine'], [/ferr(ous|ic)|\biron\b/, 'Iron'], [/chloride/, 'Chloride'],
];
const ALIAS_KEYS = new Set(ALIASES.map(a => a[1]));
const isKnown = key => ALIAS_KEYS.has(key) || !!NUTRIENTS[key];
const dvFits = (ing, key, unit = ing.unit) => {
  const r = NUTRIENTS[key];
  if (!r || !r.dv || typeof ing.dv !== 'number' || ing.dv < 1) return false;
  const c = toCanon(ing.amount, unit, key, '');
  if (c.fam !== 'mass') return false;
  const pct = c.v / (r.dv * MASS[r.unit]) * 100, close = p => Math.abs(p - ing.dv) <= Math.max(2, ing.dv * 0.12);
  if (close(pct)) return true;
  if (r.old) { const oc = toCanon(r.old[0], r.old[1], key, ''); if (oc.v && close(c.v / oc.v * 100)) return true; }
  return false;
};
// How much a garbled name looks like a printed one. OCR often loses the left edge, so compare endings too.
function nameLike(base, printed) {
  const a = base.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (a.length < 2) return 0;
  let best = 1 - lev(a, printed, 99) / Math.max(a.length, printed.length);
  if (a.length < printed.length) {
    const tail = printed.slice(-a.length), s = (1 - lev(a, tail, 99) / a.length) * Math.min(1, a.length / 7);
    if (s > best) best = s;
  }
  // a matching vitamin designator ("B12", "B6", "C") is strong evidence on its own
  const des = printed.match(/^vitamin ([a-z]\d{0,2})$/), aDes = a.match(/(?:^|\s)([abcdek]\d{0,2})$/);
  if (des && aDes && des[1] === aDes[1] && /[a-z]{2,}/.test(a.slice(0, -aDes[1].length))) best = Math.max(best, 0.75);
  return Math.max(0, best);
}
/* A name the camera garbled ("Yramin BS (as Pyridoxine HCl)", "Rossum (as Potassium Chloride"): work out the nutrient
   from what's left of the name, the "(as ...)" text and the label's own %DV. Returns { key, why } or null. */
export function guessNutrient(ing) {
  const name = String(ing.name || '');
  const cut = name.search(/[(\[]|\s(as|from)\s/i);
  const base = (cut >= 0 ? name.slice(0, cut) : name).replace(/[^A-Za-z0-9 ]/g, ' ').trim();
  const form = cut >= 0 ? name.slice(cut).toLowerCase() : '';
  const score = new Map();
  const add = (k, v) => score.set(k, (score.get(k) || 0) + v);
  const nameBest = new Map();
  for (const [k, p] of PRINTED) { const v = nameLike(base, p); if (v > (nameBest.get(k) || 0)) nameBest.set(k, v); }
  for (const [k, v] of nameBest) if (v > 0.45) add(k, 2 * v, 'name');
  // the nutrient's own word anywhere in the text ("Calcium Ascorbate and Calcium Citrate" names calcium)
  const words = name.toLowerCase(), named = new Set();
  for (const [k, p] of PRINTED) if (!named.has(k) && new RegExp(`\\b${p}\\b`).test(words)) { named.add(k); add(k, 0.8); }
  let first = true;
  for (const m of form.matchAll(/[a-z][a-z\-]+/g)) {
    for (const [re, k] of FORM_HINTS) if (re.test(m[0])) { add(k, first ? 1.2 : 0.5); first = false; }
  }
  if (typeof ing.dv === 'number') for (const k of new Set(PRINTED.map(p => p[0]))) if (dvFits(ing, k)) add(k, 1.5);
  const ranked = [...score].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  const [k, s] = ranked[0], second = ranked[1] ? ranked[1][1] : 0;
  if (s < 1.4 || s - second < 0.35) return null;
  return { key: k, shown: SHOWN[k] || k };
}
// Unit "m" + smudge: milligrams unless the nutrient is measured in micrograms (or the %DV says so).
function settleUnit(ing, key) {
  const r = NUTRIENTS[key];
  if (!r) return;
  const mcg = /mcg/.test(r.unit) ? r.unit : null;
  if (mcg && (typeof ing.dv !== 'number' || dvFits(ing, key, mcg) || !dvFits(ing, key, 'mg'))) {
    ing.unit = mcg === 'mcg RAE' || mcg === 'mcg DFE' ? mcg : 'mcg';
  }
}
/* Vitamins and minerals get the name labels print, whatever the text said: "Cyanocobalamin" becomes
   "Vitamin B12 (as Cyanocobalamin)", "Magnesium Glycinate" becomes "Magnesium (as Magnesium Glycinate)", "Vit. B-12"
   becomes "Vitamin B12". A name already printed that way ("Vitamin D3 (as Cholecalciferol)") is left as it is. */
function canonName(ing) {
  let key = canonKey(ing.name, ing.unit);
  if (!NUTRIENTS[key] || NUTRIENTS[key].macro) return;
  const name = ing.name, cut = name.search(/\s*[(\[]|\s+(?:as|from)\s/i);
  const head = (cut >= 0 ? name.slice(0, cut) : name).trim(), rest = cut >= 0 ? name.slice(cut).trim() : '';
  const plain = head.toLowerCase().replace(/[®™*†‡.]/g, '').replace(/\s+/g, ' ').trim();
  if (PRINTED.some(([k, p]) => k === key && p === plain)) return;
  // the nutrient's name is missing ("Calcium Ascorbate and Calcium Citrate"): its words can point to the wrong
  // nutrient, so the label's %DV decides
  if (typeof ing.dv === 'number' && !dvFits(ing, key)) {
    const g = guessNutrient(ing);
    if (g && g.key !== key && dvFits(ing, g.key)) {
      key = g.key;
      ing.check = ing.check || `The name was hard to read (“${name.length > 40 ? name.slice(0, 38) + '…' : name}”), so this is a best guess. Please check.`;
    }
  }
  const shown = SHOWN[key] || key;
  const vit = head.match(/^vit(?:amin|\.)?\s*([a-k])\s*-?\s*(\d{0,2})$/i);
  if (vit && /^Vitamin /.test(shown) && shown === canonKey(head)) { ing.name = `Vitamin ${vit[1].toUpperCase()}${vit[2]}${rest ? ' ' + rest : ''}`; return; }
  const src = (rest || head).replace(/^[(\[]\s*/, '').replace(/[)\]]\s*$/, '').replace(/^(?:as|from)\s+/i, '').trim();
  ing.name = src && src.toLowerCase() !== shown.toLowerCase() && /\p{L}{3}/u.test(src) && !junkText(src) ? `${shown} (as ${src})` : shown;
}
// Smudges, not words: "ate) SS TT 1_mag i IR.", 'PS") 000'
function junkText(s) {
  const t = String(s || '').replace(/\s/g, ''), letters = (t.match(/\p{L}/gu) || []).length;
  return /[_~|"=<>{}\\]/.test(t) || letters < t.length * 0.6 || !/\p{L}{3,}/u.test(t);
}
// "(as Sodium Chloride)" reads like words; "(asSodiumChioride ~~ 77)" doesn't, so a guessed name leaves it out.
const cleanForm = f => /^[(\[](as|from|providing)\s+[A-Za-z]/i.test(f) && !/[~_=|<>{}\\]/.test(f);
/* After parsing: correct camera-garbled words, recognise garbled nutrient names, settle smudged units. */
function repairIng(ing, ocr) {
  // "Vitamin D3 5,000 LU" is a misread IU; only enzymes are measured in LU
  if (/^[A-Z]U$/.test(ing.unit) && ['Vitamin A', 'Vitamin D', 'Vitamin E'].includes(canonKey(ing.name))) ing.unit = 'IU';
  if (ocr) {
    ing.name = fixWords(ing.name)
      .replace(/^[^\p{L}\p{N}(]+/u, '')                              // "© Vitamin B12"
      .replace(/^(?:[\d|!{}\[\]\\\/]{1,2}\s+)+(?=[A-Z])/, '')   // "1 Vitamin B12": a bit of the border
      .replace(/\)(?:\s+(?:[^\s()]{1,2}|[^\s()]*[^A-Za-z\s()][^\s()]*)){1,3}$/, ')') // "...Citrate) ES, a": smudges after the name
      .split(' ').filter(w => !/^([^\p{L}\p{N}()])\1*$|^([A-Za-z0-9])\2+\)?$/u.test(w) || /^(i{2,3}|x{2,3})\)?$/i.test(w)).join(' ') // "~~", "TTT", "77"
      .replace(/\s+\)/g, ')');
  }
  let key = canonKey(ing.name, ing.unit);
  if (!isKnown(key)) {
    const g = guessNutrient(ing);
    if (g) {
      const orig = ing.name, cut = orig.search(/[(\[]/), form = cut >= 0 && cleanForm(orig.slice(cut)) ? orig.slice(cut) : '';
      ing.name = (g.shown + (form ? ' ' + form : '')).trim();
      key = g.key;
      ing.check = `The name was hard to read (“${orig.length > 40 ? orig.slice(0, 38) + '…' : orig}”), so this is a best guess. Please check.`;
    } else if (ocr && /[\]\[|"~_=<>{}\\]|^\W*\S{1,2}\s|\d[a-z]|[a-z]\d(?!\d*\b)/i.test(ing.name.replace(/\([^)]*\)/g, ''))) {
      ing.check = 'The name was hard to read. Please check it against the label.';
    }
  }
  if (ing.unitGuess) { settleUnit(ing, key); delete ing.unitGuess; }
}

/* Text copied column by column (Live Text does this with tables): names in order, then the amounts (or the numbers,
   then the units), then the %DV values. Rows printed whole ("Niacin 10 mg 63%") are kept as they are. */
const AMT_LINE = new RegExp(`^\\W{0,2}${NUM}\\s*${UNIT}(?![a-z0-9])\\s*(?:(<\\s*1|\\d[\\d,]*(?:\\.\\d+)?)\\s*%|([*†‡]))?\\W{0,3}$`, 'i');
const NUM_LINE = new RegExp(`^\\W{0,2}${NUM}\\W{0,2}$`);
const UNIT_LINE = new RegExp(`^\\W{0,2}${UNIT}\\W{0,2}$`, 'i');
const COL_HDR = /^\W*(%\s*)?(daily\s*value|dv)\b|^\W*amount\s*per\b|^\W*per\s*serving\W*$/i;
function parseColumns(lines, start) {
  const names = [], amts = [], whole = [];
  let lastAmt = null, n = 0;
  const dvOf = s => { const m = s.match(/(<\s*1|\d[\d,]*(?:\.\d+)?)\s*%/); return m ? (/</.test(m[1]) ? 0.5 : parseFloat(m[1].replace(/,/g, ''))) : /[*†‡]/.test(s) ? '*' : null; };
  const looseDv = [];
  const isDv = l => !!l && (DV_ONLY_RE.test(l.trim()) || MARK_ONLY_RE.test(l.trim()));
  for (let i = start; i < lines.length; i++) {
    const s = lines[i].trim();
    if (!s) continue;
    if (END_RE.test(s)) { if (amts.length || whole.length) break; continue; }
    if (SKIP_RE.test(s) || COL_HDR.test(s)) { lastAmt = null; continue; }
    let m;
    if ((m = s.match(AMT_LINE)) && realUnit(m[2])) {
      lastAmt = { num: m[1], unit: m[2], dv: m[3] != null ? dvOf(m[3] + '%') : m[4] ? '*' : null, at: n++ };
      amts.push(lastAmt); continue;
    }
    if (NUM_LINE.test(s) && !/%/.test(s)) { lastAmt = { num: s.match(new RegExp(NUM))[1], unit: null, dv: null, at: n++ }; amts.push(lastAmt); continue; }
    if ((m = s.match(UNIT_LINE)) && realUnit(m[1])) { const a = amts.find(x => !x.unit); if (a) { a.unit = m[1]; lastAmt = a; } continue; }
    if (DV_ONLY_RE.test(s) || MARK_ONLY_RE.test(s)) {
      const dv = dvOf(s);
      // one %DV right after its amount belongs to it; a run of them is the %DV column, in row order
      if (lastAmt && lastAmt.dv == null && !isDv(lines[i + 1]) && !isDv(lines[i - 1])) lastAmt.dv = dv; else looseDv.push(dv);
      continue;
    }
    lastAmt = null;
    if (findAmount(s)) { whole.push({ line: s, at: n++ }); continue; }
    const f = cleanFrag(s);
    if (!looksName(f)) continue;
    const prev = names[names.length - 1];
    if (prev && !prev.closed && (openEnd(prev.text) || isCont(f))) prev.text = joinFrag(prev.text, f);
    else { if (prev) prev.closed = true; names.push({ text: f, at: n++ }); }
  }
  const sized = amts.filter(a => a.unit);
  if (sized.length < 2 || names.length < 2) return null; // not a column layout
  // %DV values listed on their own, in order
  if (looseDv.length) { const open = sized.filter(a => a.dv == null); if (looseDv.length === open.length) open.forEach((a, i) => { a.dv = looseDv[i]; }); }
  const ings = [];
  const take = Math.min(names.length, sized.length);
  for (let i = 0; i < take; i++) {
    const a = sized[i], unit = readUnit(a.unit), amount = parseFloat(String(a.num).replace(/,/g, ''));
    if (!(amount > 0)) continue;
    const ing = { name: names[i].text, amount, unit: /^grams?$/i.test(a.unit) ? 'g' : unit, dv: a.dv };
    if (unit === 'mg' && !CLEAN_UNIT.test(String(a.unit).trim())) ing.unitGuess = true;
    ings.push({ ing, at: names[i].at });
  }
  for (const w of whole) { const r = parseLines([w.line], 0); for (const ing of r) ings.push({ ing, at: w.at }); }
  return ings.sort((a, b) => a.at - b.at).map(x => x.ing);
}
function tidyName(n) {
  n = cleanFrag(n).replace(/\s+([),\]])/g, '$1').replace(/([(\[])\s+/g, '$1');
  // balance a dangling "(" left by OCR
  const d = parenDelta(n);
  if (d > 0) n += ')'.repeat(d);
  if (d < 0) n = n.replace(/\)/, '');
  // Title-ish case for ALL CAPS OCR text
  if (n === n.toUpperCase() && /[A-Z]{4}/.test(n)) n = n.toLowerCase().replace(/(^|[\s(\-\/])([a-z])/g, (m, a, c) => a + c.toUpperCase()).replace(/\b(As|And|Of|From|Or|With)\b/g, w => w.toLowerCase());
  return n.replace(/\bvitamin\b/gi, 'Vitamin').replace(/\b(b\d{1,2}|d3|d2|k1|k2)\b/gi, w => w.toUpperCase());
}

/* Compare the amount with the label's own %DV to catch misread numbers. */
export function dvCheck(ing) {
  if (typeof ing.dv !== 'number' || ing.dv < 2) return null;
  const key = canonKey(ing.name), r = NUTRIENTS[key];
  if (!r || !r.dv) return null;
  const c = toCanon(ing.amount, ing.unit, key, ing.name);
  if (c.fam !== 'mass') return null;
  const pct = c.v / (r.dv * MASS[r.unit]) * 100;
  const close = p => Math.abs(p - ing.dv) <= Math.max(2, ing.dv * 0.12);
  if (close(pct)) return null;
  if (r.old) {
    const [od, ou] = r.old;
    const oc = toCanon(od, ou, key, ing.name);
    if (oc.v && close(c.v / oc.v * 100)) return null;
  }
  // Suggest a fix when a decimal point or digit was probably lost
  const expected = ing.dv / 100 * r.dv * MASS[r.unit]; // base units
  for (const f of ing.dv >= 10 ? [10, 100, 1000, 0.1, 0.01, 0.001] : []) {
    if (close(c.v / f / (r.dv * MASS[r.unit]) * 100)) {
      return { check: `Label says ${fmtNum(ing.dv)}% DV, which matches ${fmtNum(ing.amount / f)} ${ing.unit}`, fix: +(ing.amount / f).toPrecision(6) };
    }
  }
  const exp = inUnit(expected, normUnit(ing.unit) in DIV ? normUnit(ing.unit) : r.unit);
  return { check: `Doesn't match the label's ${fmtNum(ing.dv)}% DV (≈ ${fmtNum(exp)} ${normUnit(ing.unit) in DIV ? normUnit(ing.unit) : r.unit}). Please check.` };
}

export function shortName(name) {
  let s = String(name || '').replace(/[®™*†‡]/g, '').trim();
  const key = canonKey(s);
  const inner = (s.match(/\(\s*as\s+([^)]+)\)/i) || [])[1];
  const base = s.replace(/\s*\([^)]*\)?/g, '').replace(/\s+(as|from)\s.*$/i, '').trim();
  const mineral = ['Magnesium', 'Zinc', 'Iron', 'Calcium', 'Selenium', 'Copper', 'Chromium', 'Potassium', 'Manganese'].includes(key);
  if (mineral && inner && new RegExp('^' + key, 'i').test(inner.trim())) return inner.trim().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(And|Of|With)\b/g, w => w.toLowerCase());
  return base || key;
}
export function guessName(ings) {
  const real = ings.filter(i => !(NUTRIENTS[canonKey(i.name)] || {}).macro);
  const keys = [...new Set(real.map(i => canonKey(i.name, i.unit)))];
  if (!keys.length) return '';
  const vitMin = keys.filter(k => NUTRIENTS[k] && !NUTRIENTS[k].macro).length;
  const bs = keys.filter(k => /\(B\d\)|B6|B12/.test(k)).length;
  if (vitMin >= 9) return 'Multivitamin';
  if (bs >= 5 && bs >= keys.length - 2) return 'B Complex';
  if (keys.length === 1) return keys[0] === 'Probiotics' ? 'Probiotic' : shortName(real[0].name);
  const label = i => {
    const k = canonKey(i.name, i.unit);
    if (/^vitamin /i.test(k)) return String(i.name).replace(/\s*\([^)]*\)?/g, '').replace(/\s+(as|from)\s.*$/i, '').trim() || k;
    return k.replace(/\s*\(B\d+\)$/, '');
  };
  const seen = new Set(), names = [];
  for (const i of real) { const k = canonKey(i.name, i.unit); if (!seen.has(k)) { seen.add(k); names.push(label(i)); } }
  if (names.length <= 3) {
    if (names.every(n => /^vitamin /i.test(n))) return names[0] + ' + ' + names.slice(1).map(n => n.replace(/^vitamin /i, '')).join(' + ');
    return names.join(' + ');
  }
  const two = /^vitamin /i.test(names[0]) && /^vitamin /i.test(names[1]) ? `${names[0]} + ${names[1].replace(/^vitamin /i, '')}` : `${names[0]} + ${names[1]}`;
  return `${two} + ${names.length - 2} more`;
}

/* ------------------------------------------------------- mineral compounds
   Mineral labels often print two rows: "Magnesium (as magnesium malate) 225 mg 54%" is the magnesium itself, and
   "Magnesium Malate 1,500 mg †" is the weight of the whole compound (magnesium + malic acid), which holds that same
   225 mg. Only the first counts as magnesium. The second is kept as its own ingredient ("Magnesium malate"), with no
   %DV or upper limit, so it is never added to the mineral twice. */
const MINERALS = new Set(['Magnesium', 'Calcium', 'Zinc', 'Iron', 'Potassium', 'Selenium', 'Chromium', 'Copper', 'Manganese', 'Iodine', 'Molybdenum', 'Sodium', 'Boron', 'Phosphorus', 'Chloride']);
const SALT = /\b(?:(?:bis|di|tri)?glycinates?|malates?|citrates?|oxides?|carbonates?|gluconates?|picolinates?|chelates?|aspartates?|(?:l-)?threonates?|taurates?|taurinates?|orotates?|lactates?|sulfates?|sulphates?|chlorides?|ascorbates?|phosphates?|fumarates?|succinates?|bicarbonates?|hydroxides?|iodides?|iodates?|selenates?|selenites?|selenomethionine|methionine|polynicotinate|nicotinates?|molybdates?|borates?|citramate|hydroxyapatite|amino acid)\b/i;
// the compound a row names: "Magnesium Malate" -> "magnesium malate"; "Magnesium (as Magnesium Malate)" -> same
function saltOf(name) {
  const n = String(name || '').toLowerCase().replace(/[®™*†‡]/g, ' ');
  const inner = n.match(/\((?:as|from)\s+([^)]*)\)?/);
  const s = (inner ? inner[1] : n.replace(/\(.*$/, '')).replace(/\s+/g, ' ').trim();
  return SALT.test(s) ? s : '';
}
const isBareSalt = name => { const head = String(name || '').replace(/\(.*$/, '').trim(); return !!saltOf(head) && SALT.test(head); };
const saltWords = s => new Set((s.match(new RegExp(SALT.source, 'gi')) || []).map(w => w.toLowerCase().replace(/^(bis|di|tri)(?=glycinate)/, '').replace(/s$/, '')));
/* The rows of one label that are a compound's own weight, not more of the mineral: for a mineral printed twice, the
   larger row is the compound when it is named as one ("Magnesium Malate") or names the same compound as the smaller
   row, and the smaller row is a plausible share of it (4-70%). */
export function compoundRows(ings) {
  const out = new Set(), by = new Map();
  for (const i of ings || []) {
    if (!i || !i.name || !(+i.amount > 0)) continue;
    const k = canonKey(i.name, i.unit);
    if (!MINERALS.has(k)) continue;
    const c = toCanon(+i.amount, i.unit, k, i.name);
    if (c.fam !== 'mass') continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push({ i, v: c.v, salt: saltOf(i.name) });
  }
  for (const rows of by.values()) {
    if (rows.length < 2) continue;
    rows.sort((a, b) => a.v - b.v);
    for (let j = rows.length - 1; j > 0; j--) {
      const big = rows[j];
      if (!big.salt) continue;
      const bw = saltWords(big.salt);
      const el = rows.slice(0, j).find(r => !out.has(r.i) && r.v / big.v >= 0.04 && r.v / big.v <= 0.7
        && (isBareSalt(big.i.name) || !r.salt || [...saltWords(r.salt)].some(w => bw.has(w))));
      if (el) out.add(big.i);
    }
  }
  return out;
}
// What a row counts as in this label: the nutrient, or for a compound row the compound itself ("Magnesium malate").
export function ingKey(i, compounds) {
  if (compounds && compounds.has(i)) return sentenceCase(saltOf(i.name));
  return canonKey(i.name, i.unit);
}

/* ------------------------------------------------------- supplements & logs */
export const ingList = s => (s.ingredients || []).filter(i => i && i.name && isFinite(+i.amount) && +i.amount > 0);
// Definition in force at time ts (supports "formula changed" history).
export function defAt(s, ts) {
  if (s.past && s.past.length) for (const p of s.past) if (ts < p.until) return p;
  return s;
}
// Per-unit canonical amounts for one definition, cached by object identity.
const perUnitCache = new WeakMap();
export function perUnit(def) {
  const hit = perUnitCache.get(def);
  if (hit && hit.ings === def.ingredients && hit.ss === def.servingSize) return hit.val;
  let c;
  const ss = +def.servingSize > 0 ? +def.servingSize : 1;
  const list = ingList(def), comp = compoundRows(list);
  c = list.map(i => {
    const key = ingKey(i, comp);
    const k = toCanon(+i.amount / ss, i.unit, key, i.name);
    return { key, fam: k.fam, v: k.v, ulv: k.ulv, name: i.name };
  });
  perUnitCache.set(def, { ings: def.ingredients, ss: def.servingSize, val: c });
  return c;
}
export const logUnits = l => l.items.reduce((a, i) => a + (+i.q || 0), 0);

export function firstActivity(S) {
  let t = Infinity;
  for (const l of S.logs) if (l.ts < t) t = l.ts;
  for (const c of S.checkins || []) if (c.ts < t) t = c.ts;
  return t === Infinity ? null : t;
}

/* Stats for a period. opts: { days: 7|30|90|365|0(all), now }, or { from, to } for a past period.
   opts.only: a Set of supplement ids; the period stays the same, so averages remain per calendar day.
   opts.whole: keep the asked-for start even if nothing was logged yet (for charts of labs and symptoms). */
export function computeStats(S, opts = {}) {
  const now = opts.to ?? opts.now ?? Date.now(), past = opts.from != null, only = opts.only || null;
  // Medications are kept apart from supplement totals, averages and day counts (st.meds).
  const medIds = new Set((S.meds || []).map(m => m.id));
  const first = firstActivity(medIds.size ? { ...S, logs: S.logs.filter(l => l.items.some(i => !medIds.has(i.s))) } : S) ?? firstActivity(S) ?? now;
  let from = past ? startOfDay(opts.from) : opts.days ? startOfDay(addDays(now, -(opts.days - 1))) : startOfDay(first);
  if (!opts.whole && from < startOfDay(first)) from = startOfDay(first);
  const to = now;
  const days = dayRange(from, to), N = days.length;
  const idx = new Map(days.map((d, i) => [d, i]));
  const byId = new Map([...S.supps, ...(S.meds || [])].map(s => [s.id, s]));
  const inPeriod = past ? x => idx.has(dayKey(x.ts)) : x => x.ts >= from && x.ts <= to + DAY;
  const logs = S.logs.filter(inPeriod).sort((a, b) => a.ts - b.ts);
  const unitsPerDay = new Array(N).fill(0);
  const ing = new Map();
  const sup = new Map(), medm = new Map();
  for (const l of logs) {
    const di = idx.get(dayKey(l.ts));
    if (di == null) continue;
    for (const it of l.items) {
      const q = +it.q || 0;
      if (!q || (only && !only.has(it.s))) continue;
      if (medIds.has(it.s)) {
        let m = medm.get(it.s);
        if (!m) medm.set(it.s, m = { sid: it.s, units: 0, doses: 0, days: new Set(), first: l.ts, last: l.ts });
        m.units += q; m.doses++; m.days.add(di); m.last = l.ts;
        continue;
      }
      unitsPerDay[di] += q;
      let su = sup.get(it.s);
      if (!su) sup.set(it.s, su = { sid: it.s, units: 0, perDay: new Array(N).fill(0), times: [] });
      su.units += q; su.perDay[di] += q; su.times.push(minutesOfDay(l.ts));
      const s = byId.get(it.s);
      if (!s) continue;
      for (const p of perUnit(defAt(s, l.ts))) {
        const k = p.key + '|' + p.fam;
        let e = ing.get(k);
        if (!e) ing.set(k, e = { k, key: p.key, fam: p.fam, total: 0, perDay: new Array(N).fill(0), ulDay: new Array(N).fill(0), sources: new Map(), names: new Set() });
        e.total += p.v * q; e.perDay[di] += p.v * q; e.ulDay[di] += p.ulv * q;
        e.sources.set(it.s, (e.sources.get(it.s) || 0) + p.v * q);
        e.names.add(p.name);
      }
    }
  }
  const ings = [...ing.values()].map(e => {
    const daysTaken = e.perDay.filter(v => v > 0).length;
    let max = 0, maxDay = null, ulMax = 0, ulDays = 0;
    e.perDay.forEach((v, i) => { if (v > max) { max = v; maxDay = days[i]; } });
    const r = NUTRIENTS[e.key];
    const ulBase = r && r.ul && e.fam === 'mass' ? r.ul * MASS[r.unit] : null;
    e.ulDay.forEach(v => { if (v > ulMax) ulMax = v; if (ulBase && v > ulBase * 1.0001) ulDays++; });
    const avg = e.total / N;
    return {
      k: e.k, key: e.key, fam: e.fam, unit: displayUnit(e.key, e.fam, Math.max(max, avg)),
      total: e.total, avg, avgTaken: daysTaken ? e.total / daysTaken : 0, daysTaken, max, maxDay, perDay: e.perDay,
      dvPct: refPct(e.key, e.fam, avg, 'dv'), ulPct: ulBase ? ulMax / ulBase * 100 : null, ulDays,
      overUL: !!ulBase && ulDays > 0,
      sources: [...e.sources.entries()].map(([sid, v]) => ({ sid, v, pct: e.total ? v / e.total * 100 : 0 })).sort((a, b) => b.v - a.v),
      macro: !!(r && r.macro), known: !!r,
    };
  }).sort((a, b) => (a.macro - b.macro) || (b.dvPct ?? -1) - (a.dvPct ?? -1) || a.key.localeCompare(b.key));
  const supps = [...sup.values()].map(su => {
    const t = su.times.slice().sort((a, b) => a - b);
    const daysTaken = su.perDay.filter(v => v > 0).length;
    return { ...su, daysTaken, avgPerDay: su.units / N, avgOnDays: daysTaken ? su.units / daysTaken : 0, adherence: daysTaken / N, typicalMin: t.length ? t[Math.floor(t.length / 2)] : null, timesPerDay: su.times.length / Math.max(1, daysTaken) };
  }).sort((a, b) => b.daysTaken - a.daysTaken || b.units - a.units);
  const daysLogged = unitsPerDay.filter(v => v > 0).length;
  let streak = 0;
  for (let i = N - 1; i >= 0; i--) { if (unitsPerDay[i] > 0) streak++; else if (i === N - 1) continue; else break; }
  const checks = (S.checkins || []).filter(inPeriod);
  const meds = [...medm.values()].map(({ days: d, ...m }) => ({ ...m, daysTaken: d.size })).sort((a, b) => b.doses - a.doses);
  return { from, to, days, N, logs, unitsPerDay, daysLogged, streak, ings, supps, meds, checks, byId, since: startOfDay(first) };
}

/* Things worth raising with a provider (factual comparisons only, no advice). */
export function insights(S, st) {
  const out = [];
  for (const i of st.ings) if (i.overUL) {
    const r = NUTRIENTS[i.key];
    out.push({ kind: 'ul', key: i.key, text: `${i.key} was above the adult upper limit (${fmtNum(r.ul)} ${r.unit}) on ${plural(i.ulDays, 'day')}; highest ${fmtAmount(i.max, i.unit)}.` });
  }
  for (const i of st.ings) if (i.known && !i.macro && i.sources.length > 1) {
    const names = i.sources.map(x => (st.byId.get(x.sid) || {}).name || 'removed item');
    out.push({ kind: 'overlap', key: i.key, text: `${i.key} comes from ${names.length} products: ${names.join(', ')}.` });
  }
  return out;
}

/* First/last time each supplement was taken (all data). */
export function regimenDates(S) {
  const m = new Map();
  for (const l of S.logs) for (const it of l.items) {
    if (!(+it.q > 0)) continue;
    const e = m.get(it.s);
    if (!e) m.set(it.s, { first: l.ts, last: l.ts, n: 1 });
    else { if (l.ts < e.first) e.first = l.ts; if (l.ts > e.last) e.last = l.ts; e.n++; }
  }
  return m;
}

/* Check-in metrics */
export const DEFAULT_METRICS = [
  { k: 'energy', l: 'Energy' }, { k: 'mood', l: 'Mood' }, { k: 'sleep', l: 'Sleep quality' },
  { k: 'digestion', l: 'Digestion' }, { k: 'pain', l: 'Pain', low: true },
];
export const metricsOf = S => (S.settings && S.settings.metrics) || DEFAULT_METRICS;
export function dailyMetric(checks, days, k) {
  const sum = new Map(), cnt = new Map();
  for (const c of checks) if (c[k]) { const d = dayKey(c.ts); sum.set(d, (sum.get(d) || 0) + c[k]); cnt.set(d, (cnt.get(d) || 0) + 1); }
  return days.map(d => cnt.get(d) ? sum.get(d) / cnt.get(d) : null);
}
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
/* Average rating on days with vs. without each supplement, and before vs. after starting it. */
export const joinNames = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
export function compareMetrics(S, st, minN = 3) {
  const rows = [];
  const metrics = metricsOf(S);
  const dates = regimenDates(S);
  const daily = new Map(metrics.map(m => [m.k, dailyMetric(st.checks, st.days, m.k)]));
  // Supplements taken on exactly the same days give identical comparisons: report them once, together.
  const groups = new Map();
  for (const su of st.supps) {
    const s = st.byId.get(su.sid); if (!s) continue;
    const key = su.perDay.map(v => (v > 0 ? 1 : 0)).join('');
    if (!groups.has(key)) groups.set(key, { sids: [], names: [], perDay: su.perDay });
    const g = groups.get(key); g.sids.push(su.sid); g.names.push(s.name);
  }
  for (const g of groups.values()) {
    for (const m of metrics) {
      const w = [], wo = [];
      daily.get(m.k).forEach((v, i) => { if (v != null) (g.perDay[i] > 0 ? w : wo).push(v); });
      if (w.length >= minN && wo.length >= minN) rows.push({ type: 'with', sid: g.sids[0], sids: g.sids, name: joinNames(g.names), metric: m, a: mean(w), b: mean(wo), na: w.length, nb: wo.length, d: (mean(w) - mean(wo)) * (m.low ? -1 : 1) });
    }
  }
  const allChecks = S.checkins || [];
  for (const su of st.supps) {
    const s = st.byId.get(su.sid); if (!s) continue;
    const dt = dates.get(su.sid);
    if (!dt || dt.first <= st.from + 7 * DAY) continue;
    for (const m of metrics) {
      const before = allChecks.filter(c => c[m.k] && c.ts < dt.first && c.ts >= dt.first - 21 * DAY).map(c => c[m.k]);
      const after = allChecks.filter(c => c[m.k] && c.ts >= dt.first && c.ts < dt.first + 21 * DAY).map(c => c[m.k]);
      if (before.length >= minN && after.length >= minN) rows.push({ type: 'start', sid: su.sid, sids: [su.sid], name: s.name, metric: m, a: mean(after), b: mean(before), na: after.length, nb: before.length, d: (mean(after) - mean(before)) * (m.low ? -1 : 1), since: dt.first });
    }
  }
  return rows.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
}

/* ------------------------------------------------------------- exports */
const csvCell = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
export const toCSV = rows => '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
export const isoLocal = ts => { const d = new Date(ts); return `${dayKey(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const round = (n, sig = 5) => (n ? +n.toPrecision(sig) : 0);

/* Medications for reports: what is listed, and what was logged in the period. */
export const strengthAt = (m, ts) => { for (const p of m.past || []) if (p.strength != null && ts < p.until) return p.strength; return m.strength || ''; };
export function medReport(S, st) {
  return (S.meds || []).map(m => ({ m, u: st.meds.find(x => x.sid === m.id) })).filter(x => !x.m.archived || x.u).map(({ m, u }) => {
    const usual = `${fmtNum(m.dose || 1)} ${formWord(m.form, m.dose || 1)}`;
    const times = (m.times || []).map(t => fmtClock(+t.slice(0, 2) * 60 + +t.slice(3))).join(', ');
    return { m, u, usual, times, line: `${m.name}${m.strength ? ' ' + m.strength : ''}: ${usual}${times ? ' at ' + times : ''}${u ? `, logged on ${u.daysTaken} of ${st.N} days` : ', not logged in this period'}${m.archived ? ' (no longer taking)' : ''}` };
  });
}
export function csvMeds(S, st) {
  return toCSV([['medication', 'strength', 'form', 'usual_amount', 'usual_times', 'doses_logged', 'days_logged', 'days_in_period', 'archived', 'notes'],
    ...medReport(S, st).map(({ m, u }) => [m.name, m.strength, m.form, m.dose, (m.times || []).join(' '), u ? u.doses : 0, u ? u.daysTaken : 0, st.N, m.archived ? 'yes' : '', m.notes])]);
}

export function csvLog(S, from = 0) {
  const byId = new Map(S.supps.map(s => [s.id, s])), meds = new Map((S.meds || []).map(m => [m.id, m]));
  const rows = [['date', 'time', 'supplement', 'brand', 'quantity', 'form', 'ingredient_on_label', 'ingredient', 'amount', 'unit', 'note', 'type']];
  for (const l of [...S.logs].filter(l => l.ts >= from).sort((a, b) => a.ts - b.ts)) for (const it of l.items) {
    const [d, t] = isoLocal(l.ts).split(' '), m = meds.get(it.s);
    if (m) { rows.push([d, t, m.name, '', it.q, formWord(m.form, it.q), strengthAt(m, l.ts), '', '', '', l.note, 'medication']); continue; }
    const s = byId.get(it.s), def = s ? defAt(s, l.ts) : null;
    const base = [d, t, s ? s.name : '(removed)', s && s.brand, it.q, s ? formWord(s.form, it.q) : ''];
    const ss = def && +def.servingSize > 0 ? +def.servingSize : 1;
    const list = def ? ingList(def) : [], comp = compoundRows(list);
    if (!list.length) rows.push([...base, '', '', '', '', l.note, 'supplement']);
    for (const i of list) rows.push([...base, i.name, ingKey(i, comp), round(+i.amount / ss * it.q), normUnit(i.unit), l.note, 'supplement']);
  }
  return toCSV(rows);
}
export function csvDaily(S, st) {
  const cols = st.ings;
  const rows = [['date', 'units_taken', ...cols.map(i => `${i.key} (${i.unit})`)]];
  st.days.forEach((d, idx) => rows.push([d, st.unitsPerDay[idx], ...cols.map(i => round(inUnit(i.perDay[idx], i.unit)))]));
  return toCSV(rows);
}
export function csvRegimen(S, st) {
  const dates = regimenDates(S);
  const rows = [['supplement', 'brand', 'form', 'units_per_serving', 'ingredient_on_label', 'ingredient', 'amount_per_serving', 'unit', 'avg_units_per_day', 'days_taken', 'days_in_period', 'first_taken', 'last_taken', 'archived', 'notes']];
  for (const s of S.supps) {
    const su = st.supps.find(x => x.sid === s.id), dt = dates.get(s.id);
    const tail = [su ? round(su.avgPerDay, 3) : 0, su ? su.daysTaken : 0, st.N, dt ? dayKey(dt.first) : '', dt ? dayKey(dt.last) : '', s.archived ? 'yes' : '', s.notes];
    const list = ingList(s), comp = compoundRows(list);
    if (!list.length) rows.push([s.name, s.brand, s.form, s.servingSize, '', '', '', '', ...tail]);
    for (const i of list) rows.push([s.name, s.brand, s.form, s.servingSize, i.name, ingKey(i, comp), +i.amount, normUnit(i.unit), ...tail]);
  }
  return toCSV(rows);
}
export function csvTotals(S, st) {
  const rows = [['ingredient', 'avg_per_day', 'avg_on_days_taken', 'highest_day', 'unit', 'days_taken', 'days_in_period', 'percent_daily_value', 'daily_value', 'upper_limit', 'days_above_upper_limit', 'sources']];
  for (const i of st.ings) {
    const r = NUTRIENTS[i.key];
    rows.push([i.key, round(inUnit(i.avg, i.unit), 4), round(inUnit(i.avgTaken, i.unit), 4), round(inUnit(i.max, i.unit), 4), i.unit, i.daysTaken, st.N,
      i.dvPct != null ? Math.round(i.dvPct) : '', r && r.dv ? `${r.dv} ${r.unit}` : '', r && r.ul ? `${r.ul} ${r.unit}` : '', i.ulPct != null ? i.ulDays : '',
      i.sources.map(x => `${(st.byId.get(x.sid) || {}).name || 'removed'} ${Math.round(x.pct)}%`).join('; ')]);
  }
  return toCSV(rows);
}
export function csvCheckins(S) {
  const ms = metricsOf(S);
  return toCSV([['date', 'time', ...ms.map(m => m.k + (m.low ? '_1none_5severe' : '_1poor_5great')), 'note'],
    ...[...(S.checkins || [])].sort((a, b) => a.ts - b.ts).map(c => { const [d, t] = isoLocal(c.ts).split(' '); return [d, t, ...ms.map(m => c[m.k] ?? ''), c.note]; })]);
}
export const fmtClock = min => { if (min == null) return ''; const h = Math.floor(min / 60), m = min % 60; return `${(h % 12) || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'AM' : 'PM'}`; };
export function fmtDate(ts, opts) {
  const d = new Date(ts), M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${M[d.getMonth()]} ${d.getDate()}${opts && opts.year === false ? '' : ', ' + d.getFullYear()}`;
}
export function textSummary(S, st, opts = {}) {
  const extra = (title, xs) => { if (xs && xs.length) { L.push(''); L.push(title); xs.forEach(x => L.push('- ' + x)); } };
  const L = [];
  const dates = regimenDates(S);
  L.push(`Supplement summary${opts.name ? ' for ' + opts.name : ''}`);
  L.push(`${fmtDate(st.from)} to ${fmtDate(st.to)} (${st.N} days). Supplements logged on ${st.daysLogged} of ${st.N} days.`);
  L.push('');
  L.push('What I take:');
  const active = st.supps.filter(su => st.byId.get(su.sid));
  if (!active.length) L.push('- nothing logged in this period');
  for (const su of active) {
    const s = st.byId.get(su.sid);
    const dt = dates.get(su.sid);
    L.push(`- ${s.name}${s.brand ? ' (' + s.brand + ')' : ''}: ${fmtNum(su.avgOnDays, 1)} ${formWord(s.form, su.avgOnDays)} a day on ${su.daysTaken} of ${st.N} days${su.typicalMin != null ? ', usually ~' + fmtClock(Math.round(su.typicalMin / 30) * 30) : ''}${dt && dt.first >= st.from ? ', started ' + fmtDate(dt.first, { year: false }) : ''}`);
  }
  if ((opts.meds || []).length) { L.push(''); L.push('Medications I listed:'); opts.meds.forEach(x => L.push('- ' + x)); }
  L.push('');
  L.push('Average daily intake from supplements (food not included):');
  for (const i of st.ings.filter(x => !x.macro)) {
    const r = NUTRIENTS[i.key];
    const bits = [];
    if (i.dvPct != null) bits.push(`${fmtNum(i.dvPct, 0)}% DV`);
    if (i.overUL) bits.push(`above UL of ${fmtNum(r.ul)} ${r.unit} on ${plural(i.ulDays, 'day')}`);
    L.push(`- ${i.key}: ${fmtAmount(i.avg, i.unit)}${bits.length ? ' (' + bits.join('; ') + ')' : ''}`);
  }
  const ins = insights(S, st).filter(x => x.kind === 'overlap');
  if (ins.length) { L.push(''); L.push('From more than one product:'); ins.forEach(x => L.push('- ' + x.text)); }
  if (st.checks.length) {
    L.push(''); L.push('How I felt (average, 1-5):');
    for (const m of metricsOf(S)) { const xs = st.checks.filter(c => c[m.k]).map(c => c[m.k]); if (xs.length) L.push(`- ${m.l}: ${fmtNum(mean(xs), 1)}${m.low ? ' (1 = none, 5 = severe)' : ''} from ${plural(xs.length, 'rating')}`); }
  }
  extra('Symptoms I logged:', opts.symptoms); extra('Lab results I entered:', opts.labs); extra('One-change trials:', opts.trials);
  L.push(''); L.push('DV = FDA Daily Value; UL = adult upper limit (National Academies/NIH). Amounts are from supplement labels.');
  return L.join('\n');
}

/* ------------------------------------------------------- front of the bottle */
// Known ingredient anywhere in a line ("EXTRA STRENGTH VITAMIN D3" -> "Vitamin D").
export function knownIn(text) {
  const w = stripName(text).split(' ');
  for (let i = 0; i < w.length; i++) {
    const t = w.slice(i).join(' ');
    for (const [re, k] of ALIASES) if (re.test(t)) return k === 'Probiotics' ? null : k;
  }
  return null;
}
// "NATURE'S PEAK VITAMIN D3" -> "Nature's Peak Vitamin D3"; short codes with digits stay upper case (D3, K2, B12, MK-7, 5-HTP).
export function titleCase(t) {
  return String(t).toLowerCase().replace(/[a-z0-9][a-z0-9'’\-+.]*/g, w => /^\d+(mcg|mg|ml|g)$/.test(w) ? w
    : /\d/.test(w) && (w.match(/[a-z]/g) || []).length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))
    .replace(/\bCoq10\b|\bCOQ10\b/i, 'CoQ10').replace(/\b(Usp|Epa|Dha|Nad|Nmn|Msm|Dhea|Gaba|Hmb|Mct|Cfu|Dfe|Iu|Nac|Pqq)\b/g, m => m.toUpperCase())
    .replace(/\b(Mcg|Mg|Ml)\b/g, m => m.toLowerCase());
}
const FRONT_JUNK = /\b(dietary|supplement|softgels?|capsules?|caps|veg(etarian|gie)?|tablets?|caplets?|gumm(y|ies)|chewables?|lozenges?|count|ct|servings?|non[- ]?gmo|gluten|vegan|usp|verified|certified|natural(ly)?|tested|free|artificial|since|www|com|net|wt|per|daily|supports|healthy|health|formula|potency|strength|value|size|bonus|new|improved|quality|premium|maximum|absorption|burpless|odorless|enteric|coated|release|kosher|halal|guaranteed|grade|clinically)\b/i;
const UNIT_WORD = /^(mcg|mg|ml|iu|dfe|rae|cfu|msm|nmn|nsf|pqq)$/i;
// Join pieces of one printed line (Tesseract's sparse mode splits them) and "+ K2" lines under a product name.
function frontRows(lines) {
  const ls = lines.map(l => ({ text: String(l.text || '').trim(), conf: l.conf ?? 100, h: l.h || 0, y: l.y || 0, x: l.x || 0, x1: l.x1 || l.x || 0 }))
    .filter(l => l.text).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const l of ls) {
    const r = rows.find(r => { const hi = Math.max(r.h, l.h), gap = Math.max(l.x - r.x1, r.x - l.x1);
      return Math.abs(r.y + r.h / 2 - (l.y + l.h / 2)) < 0.35 * hi && Math.min(r.h, l.h) / (hi || 1) > 0.7 && gap < 1.5 * hi; });
    if (r) { r.parts.push(l); r.x = Math.min(r.x, l.x); r.x1 = Math.max(r.x1, l.x1); r.h = Math.max(r.h, l.h); r.conf = Math.min(r.conf, l.conf); }
    else rows.push({ ...l, parts: [l] });
  }
  for (const r of rows) { r.text = r.parts.sort((a, b) => a.x - b.x).map(p => p.text).join(' '); r.b = r.y + r.h; }
  // A product name printed on two lines ("WOMEN'S" over "MULTI", "VITAMIN D3" over "+ K2") is one name.
  const maxH = Math.max(1, ...rows.map(r => r.h)), out = [];
  for (const r of rows.sort((a, b) => a.y - b.y)) {
    const p = out[out.length - 1];
    if (p) {
      const ratio = Math.min(p.h, r.h) / (Math.max(p.h, r.h) || 1), gap = r.y - p.b;
      const overlap = Math.min(p.x1, r.x1) - Math.max(p.x, r.x) > 0.3 * Math.min(p.x1 - p.x, r.x1 - r.x);
      const joins = /^(\+|&|and\b|with\b|plus\b)/i.test(r.text) ? ratio > 0.6 && gap < 0.9 * p.h
        : ratio > 0.85 && overlap && Math.min(p.h, r.h) >= 0.85 * maxH && gap < 0.6 * Math.max(p.h, r.h);
      if (joins) { p.text += ' ' + r.text; p.h = Math.max(p.h, r.h); p.b = r.b; p.x = Math.min(p.x, r.x); p.x1 = Math.max(p.x1, r.x1); p.conf = Math.min(p.conf, r.conf); continue; }
    }
    out.push(r);
  }
  return out;
}
// Text that reads like a Supplement Facts panel (headings), even when the rows themselves came out jumbled.
export function looksLikeFacts(text) {
  const t = String(text || '');
  return [/\bfacts\b/i, /serving\s*size/i, /servings?\s*per/i, /amount\s*per/i, /daily\s*value/i, /other\s*ingredients/i].filter(re => re.test(t)).length >= 2;
}
// "60 SOFTGELS" / "120 Veg Capsules" on the front -> { count: 60, form: 'softgel' }
export function frontCount(text) {
  const m = String(text || '').match(/\b(\d{2,4})\s*(?:(?:veg(?:etarian|gie|an)?\.?|liquid|vegan|mini|easy[- ]to[- ]swallow|easy[- ]swallow|delayed[- ]release|rapid[- ]release)\s*)?(soft\s?gels?|capsules?|caps\b|vcaps?|tablets?|tabs\b|caplets?|gumm(?:y|ies)|chewables?|lozenges?|count\b|ct\b)/i);
  if (!m || +m[1] < 10 || +m[1] > 1000) return null;
  return { count: +m[1], form: guessForm(m[2]) || null };
}
/* Name and brand ideas from the text on the front of a bottle.
   lines: [{ text, conf, h: text height in px, y: top, x, x1: left/right in px }].
   Returns { name, brand, names: [], brands: [] (all ideas, best first, for one-tap choices), count, form }. */
const nextTo = (a, b) => { const hi = Math.max(a.h, b.h);
  return Math.min(a.h, b.h) / (hi || 1) > 0.8 && Math.abs(a.y < b.y ? b.y - (a.y + a.h) : a.y - (b.y + b.h)) < 0.6 * hi
    && Math.min(a.x1 || 0, b.x1 || 0) - Math.max(a.x || 0, b.x || 0) > 0; };
export function frontIdeas(lines) {
  const all = lines || [], good = all.filter(l => (l.conf ?? 100) >= 55);
  // The reader is sometimes unsure of big title words it read right ("WOMEN'S" over "MULTI"):
  // keep a clean-looking line that sits right next to a confident line of the same size.
  for (const l of all) if ((l.conf ?? 100) < 55 && (l.conf ?? 0) >= 5 && /^[A-Za-z][A-Za-z'’\- ]{2,}$/.test(String(l.text || '').trim())
    && String(l.text).trim().split(/\s+/).every(w => /[aeiouy]/i.test(w)) && good.some(g => nextTo(g, l))) good.push(l);
  const rows = frontRows(good);
  const seen = new Set(), c = [];
  let maxH = 1, maxY = 1;
  for (const l of rows) { maxH = Math.max(maxH, l.h); maxY = Math.max(maxY, l.y); }
  for (const l of rows) {
    let t = l.text.replace(/\([^)]*\)?/g, ' ').replace(/[®™©|_~=<>{}\[\]\\"“”•·*†‡]/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(/^[^A-Za-z0-9+]+/, '').replace(/[^A-Za-z0-9+)%]+$/, '');
    while (/\s[a-z]{1,2}$/.test(t) && !/\s(mg|iu|ml)$/i.test(t)) t = t.replace(/\s[a-z]{1,2}$/, ''); // OCR crumbs like " mo"
    if (t.length < 3) continue;
    const letters = (t.match(/[A-Za-z]/g) || []).length, chars = t.replace(/\s/g, '').length;
    if (letters < 3 || letters / chars < 0.6) continue;
    if (t.split(' ').some(w => w.length > 2 && !/[aeiouy0-9]/i.test(w) && !UNIT_WORD.test(w))) continue; // noise like "Hfgrkt"
    const key = knownIn(t);
    if (!key && FRONT_JUNK.test(t)) continue;
    const nice = /[a-z]/.test(t) && /[A-Z]/.test(t) ? t : titleCase(t);
    const id = nice.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    c.push({ t: nice.length > 40 ? nice.slice(0, 40).replace(/\s+\S*$/, '') : nice, h: l.h / maxH, y: l.y / maxY, key });
  }
  // Product name: the biggest line naming an ingredient; with none, the biggest line of all.
  // Brand: of the rest, big and near the top (logos sit above the product name).
  const named = c.filter(x => x.key).sort((a, b) => b.h - a.h), others = c.filter(x => !x.key);
  const top = x => x.h * 0.6 + (1 - x.y) * 0.4, byTop = a => [...a].sort((x, y) => top(y) - top(x));
  let name = named[0], rest = others;
  if (!name && others.length) { name = [...others].sort((a, b) => b.h - a.h)[0]; rest = others.filter(x => x !== name); }
  const brand = byTop(rest)[0];
  const cnt = frontCount(good.map(l => l.text).join('\n'));
  return { name: name ? name.t : null, brand: brand ? brand.t : null, names: named.map(x => x.t).slice(0, 3), brands: byTop(others).map(x => x.t).slice(0, 3),
    count: cnt ? cnt.count : null, form: cnt ? cnt.form : null };
}

/* ------------------------------------------------------------ sample data */
// When an id was made: ids from uid() start with the creation time in base 36.
export const idTime = id => { const t = parseInt(String(id || '').slice(0, 8), 36); return t > 1.5e12 && t < 3e12 ? t : 0; };
// Sample items are marked demo:true. Sample data loaded before that marking is recognised by its ids,
// which were all made in the same moment as the 'Sample Brand' supplements.
export function sampleMarker(S) {
  if (!S.demo || (S.supps || []).some(s => s.demo)) return null; // marked sample data needs no guessing
  const t = S.supps.filter(s => s.brand === 'Sample Brand').map(s => idTime(s.id) || s.created || 0).filter(Boolean);
  return t.length ? Math.min(...t) : null;
}
export function isSample(x, t0) {
  if (!x) return false;
  if (x.demo) return true;
  if (t0 == null) return false;
  const c = idTime(x.id);
  return !!c && Math.abs(c - t0) < 10000;
}
export function sampleCounts(S) {
  const t0 = sampleMarker(S), n = a => (a || []).filter(x => isSample(x, t0)).length;
  return { supps: n(S.supps), logs: n(S.logs), checkins: n(S.checkins), routines: n(S.routines) };
}
export const hasSampleData = S => Object.values(sampleCounts(S)).some(Boolean);
/* Removes sample supplements, logs, check-ins and routines; keeps everything the person entered.
   Their own logs that included a sample supplement keep their other items. */
export function removeSampleData(S) {
  const t0 = sampleMarker(S);
  const gone = new Set(S.supps.filter(s => isSample(s, t0)).map(s => s.id));
  const out = { ...S };
  out.supps = S.supps.filter(s => !gone.has(s.id));
  out.logs = S.logs.filter(l => !isSample(l, t0)).map(l => ({ ...l, items: l.items.filter(i => !gone.has(i.s)) })).filter(l => l.items.length);
  out.checkins = (S.checkins || []).filter(c => !isSample(c, t0));
  out.routines = (S.routines || []).filter(r => !isSample(r, t0))
    .map(r => ({ ...r, items: Object.fromEntries(Object.entries(r.items).filter(([k]) => !gone.has(k))) }))
    .filter(r => Object.keys(r.items).length);
  out.trials = (S.trials || []).filter(t => !gone.has(t.sid));
  delete out.demo;
  return { S: out, removed: [...gone] };
}

/* ------------------------------------------------------------ state */
export const blankState = () => ({ version: 2, supps: [], logs: [], checkins: [], routines: [], meds: [], symptoms: [], labs: [], trials: [], settings: { lastBackup: 0 } });
export function migrate(d) {
  const S = Object.assign(blankState(), d || {});
  S.settings = Object.assign({ lastBackup: 0 }, S.settings || {});
  if (!d || d.version !== 2) {
    S.logs = (S.logs || []).map(l => ({ id: l.id || uid(), ts: l.ts, note: l.note, items: (l.items || []).map(i => ({ s: i.s ?? i.sid, q: +(i.q ?? i.qty) || 0 })).filter(i => i.s && i.q) }));
    S.supps = (S.supps || []).map(s => { const { photo, ...rest } = s; return { ...rest, thumb: s.thumb || photo || null }; });
    S.version = 2;
  }
  for (const s of S.supps) { s.ingredients = s.ingredients || []; s.servingSize = +s.servingSize > 0 ? +s.servingSize : 1; s.form = s.form || 'capsule'; }
  S.logs = S.logs.filter(l => l && isFinite(l.ts) && Array.isArray(l.items));
  S.checkins = (S.checkins || []).filter(c => c && isFinite(c.ts));
  S.routines = (S.routines || []).filter(r => r && r.items);
  const list = k => (Array.isArray(S[k]) ? S[k] : []);
  S.symptoms = list('symptoms').filter(x => x && x.id && x.name && isFinite(x.ts) && +x.sev >= 1);
  S.labs = list('labs').filter(x => x && x.id && x.name && isFinite(x.ts) && isFinite(x.value));
  S.trials = list('trials').filter(x => x && x.id && x.sid && isFinite(x.from) && +x.days > 0).map(x => ({ ...x, watch: Array.isArray(x.watch) ? x.watch : [] }));
  for (const s of S.supps) if (s.groups && !Array.isArray(s.groups)) delete s.groups;
  S.meds = (Array.isArray(S.meds) ? S.meds : []).filter(m => m && m.id && m.name);
  for (const m of S.meds) {
    m.times = (Array.isArray(m.times) ? m.times : []).filter(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
    m.form = m.form || 'tablet'; m.dose = +m.dose > 0 ? +m.dose : 1; m.strength = m.strength || ''; m.notes = m.notes || ''; m.stock = m.stock ?? '';
  }
  return S;
}
// Most recent earlier log taken around the same time of day (for "repeat" suggestions).
export function similarLog(S, now = Date.now(), windowMin = 150) {
  const today = dayKey(now), nm = minutesOfDay(now);
  let best = null;
  for (const l of S.logs) {
    if (dayKey(l.ts) === today) continue;
    let dm = Math.abs(minutesOfDay(l.ts) - nm); dm = Math.min(dm, 1440 - dm);
    if (dm <= windowMin && (!best || l.ts > best.ts)) best = l;
  }
  return best;
}
// Order for the quick-log list: what is usually taken around now first.
export function quickOrder(S, now = Date.now()) {
  const nm = minutesOfDay(now), since = now - 45 * DAY;
  const near = new Map(), all = new Map(), usual = new Map();
  for (const l of S.logs) {
    if (l.ts < since) continue;
    let dm = Math.abs(minutesOfDay(l.ts) - nm); dm = Math.min(dm, 1440 - dm);
    for (const it of l.items) {
      all.set(it.s, (all.get(it.s) || 0) + 1);
      if (dm <= 150) near.set(it.s, (near.get(it.s) || 0) + 1);
      const u = usual.get(it.s) || new Map(); u.set(it.q, (u.get(it.q) || 0) + 1); usual.set(it.s, u);
    }
  }
  const act = S.supps.filter(s => !s.archived);
  const mine = S.settings && S.settings.order === 'mine' ? (a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) : () => 0;
  const order = act.slice().sort((a, b) => mine(a, b) || (near.get(b.id) || 0) - (near.get(a.id) || 0) || (all.get(b.id) || 0) - (all.get(a.id) || 0) || (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name));
  const usualQty = id => { const u = usual.get(id); if (!u) return 1; return [...u.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]; };
  // Taken in the last three weeks, or new and not taken yet: these belong on the first screen. The rest sit one tap away.
  const recent = new Set(S.logs.filter(l => l.ts >= now - 21 * DAY).flatMap(l => l.items.map(i => i.s)));
  const often = s => !s.offToday && (recent.has(s.id) || (s.created || 0) >= now - 21 * DAY);
  return { order, usualQty, often };
}
