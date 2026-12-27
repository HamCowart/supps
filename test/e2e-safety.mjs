/* End-to-end checks of data protection, reminders, medicines and long names, in headless Chrome at iPhone size.
   Run: (cd docs && python3 -m http.server 8080) & node test/e2e-safety.mjs   (same env as e2e.mjs) */
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const BASE = process.env.BASE || 'http://localhost:8080/', SHOTS = process.env.SHOTS || '/tmp/shots', DARK = !!process.env.DARK;
fs.mkdirSync(SHOTS, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const fails = [];
const now = Date.now(), DAY = 864e5;
const seed = { version: 2, settings: { lastBackup: 0 }, checkins: [], supps: [
  { id: 'mg1', name: 'Magnesium Glycinate', form: 'capsule', servingSize: 2, stock: 60, created: now, ingredients: [{ name: 'Magnesium (as magnesium bisglycinate chelate)', amount: 200, unit: 'mg' }] },
  { id: 'd31', name: 'Vitamin D3', form: 'softgel', servingSize: 1, stock: '', created: now, ingredients: [{ name: 'Vitamin D3 (as cholecalciferol)', amount: 50, unit: 'mcg' }] },
], logs: [1, 2, 3].map(d => ({ id: 'l' + d, ts: now - d * DAY, items: [{ s: 'mg1', q: 2 }, { s: 'd31', q: 1 }] })), routines: [{ id: 'r1', name: 'Morning', items: { mg1: 2, d31: 1 } }] };
// Each check gets its own fresh phone.
async function check(name, fn, { state = seed, init } = {}) {
  const ctx = await browser.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1, colorScheme: DARK ? 'dark' : 'light', acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  if (init) await page.addInitScript(init);
  const h = {
    page, tap: s => page.locator(s).first().tap(), S: f => page.evaluate(f),
    boot: async () => { await page.goto(BASE); await page.waitForFunction(() => window.__supps); },
    shot: async n => { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${DARK ? 'dark-' : ''}${n}.png` }); },
    eq: (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); },
    counts: () => page.evaluate(() => [window.__supps.S.supps.length, window.__supps.S.logs.length]),
  };
  try {
    await h.boot();
    if (state) { await page.evaluate(s => localStorage.setItem('supps.v2', JSON.stringify(s)), state); await h.boot(); await page.waitForTimeout(300); }
    await fn(h);
    if (errs.length) throw new Error('page errors: ' + errs.join(' | '));
    console.log('ok  ', name);
  } catch (e) { fails.push(name); console.log('FAIL', name, '-', e.message.split('\n')[0]); await page.screenshot({ path: `${SHOTS}/fail-${name.replace(/\W+/g, '-')}.png` }).catch(() => {}); }
  await ctx.close();
}
await Promise.all([
  check('damaged data: set aside, copy offered, everything back', async ({ page, tap, boot, eq, counts, shot }) => {
    await page.evaluate(() => { const r = localStorage.getItem('supps.v2'); localStorage.setItem('supps.v2', r.slice(0, r.length / 2)); });
    await boot(); await page.waitForSelector('#dialog'); await shot('40-damaged');
    if (!/couldn’t be read/.test(await page.locator('#dialog').innerText())) throw new Error('wording');
    // closing the app without choosing keeps the offer
    await boot(); await page.waitForSelector('#dialog');
    await page.locator('#dialog [data-i="0"]').tap(); await page.waitForSelector('#ql .row');
    eq(await counts(), [2, 3], 'restored'); await boot(); await page.waitForTimeout(400); eq(await counts(), [2, 3], 'after reload');
    eq(await page.locator('#dialog').count(), 0, 'asks again');
  }),
  check('damaged data, Not now, then new entries: the good copy is still there', async ({ page, tap, boot, eq, counts }) => {
    await page.evaluate(() => localStorage.setItem('supps.v2', '{"supps":[{'));
    await boot(); await page.waitForSelector('#dialog'); await page.locator('#dialog .ghost').tap();
    await page.evaluate(() => { const { S, store } = window.__supps; S.supps.push({ id: 'n', name: 'New one', form: 'capsule', servingSize: 1, ingredients: [], stock: '' }); store.save(S); return store.flushCopies(); });
    await boot(); await page.waitForTimeout(300); eq(await counts(), [1, 0], 'new state');
    await tap('#tabs [data-tab=stats]'); await tap('#b-share');
    await tap('[data-x=copies]'); await page.waitForSelector('[data-c]');
    await page.locator('[data-c]', { hasText: 'Before the data problem' }).tap(); await page.locator('#dialog [data-i="0"]').tap();
    await page.waitForSelector('#ql .row'); eq(await counts(), [2, 3], 'went back');
  }),
  check('data gone from storage: copy offered', async ({ page, boot, eq, counts }) => {
    await page.evaluate(() => localStorage.clear()); await boot(); await page.waitForSelector('#dialog');
    if (!/missing/.test(await page.locator('#dialog').innerText())) throw new Error('wording');
    await page.locator('#dialog [data-i="0"]').tap(); await page.waitForSelector('#ql .row'); eq(await counts(), [2, 3], 'restored');
  }),
  check('delete by mistake: recovery copy brings it back; erase clears copies', async ({ page, tap, boot, eq, counts, shot }) => {
    await tap('#tabs [data-tab=supps]'); await shot('41-supps-menu'); await tap('#sl .row'); await tap('#s-del'); await page.locator('#dialog [data-i="1"]').tap(); await page.waitForTimeout(300);
    eq((await counts())[0], 1, 'deleted');
    await tap('#tabs [data-tab=more]'); await tap('[data-go=share]'); await tap('[data-x=copies]'); await page.waitForSelector('[data-c]'); await shot('42-copies');
    await page.locator('[data-c]', { hasText: 'Before deleting' }).tap(); await page.locator('#dialog [data-i="0"]').tap(); await page.waitForSelector('#ql .row');
    eq(await counts(), [2, 3], 'back');
    await tap('#tabs [data-tab=supps]'); await tap('#tabs [data-tab=more]'); await tap('[data-go=share]'); await page.locator('#sheet details.more summary').tap(); await tap('#x-wipe');
    await page.locator('#dialog [data-i="0"]').tap(); await page.locator('#dialog [data-i="0"]').tap(); await page.waitForTimeout(1500);
    eq((await page.evaluate(() => window.__supps.store.listCopies())).length, 0, 'copies after erase');
    await boot(); await page.waitForTimeout(400); eq(await page.locator('#dialog').count(), 0, 'offers erased data');
  }),
  check('new phone: no questions', async ({ page, eq }) => { await page.waitForTimeout(500); eq(await page.locator('#dialog').count(), 0, 'dialog'); }, { state: null }),
  check('one-tap routine logs, stock drops, Undo restores, other picks stay', async ({ page, tap, eq, S, shot }) => {
    await page.locator('#ql .row[data-id=d31] .plus').tap();
    const dbl = page.locator('[data-rt]').first(); await dbl.tap(); await shot('43-routine-logged');
    eq(await S(() => [window.__supps.S.logs.length, window.__supps.S.supps[0].stock]), [4, 58], 'logged');
    eq(await page.locator('#ql .row.sel').count(), 1, 'other pick kept');
    const box = await page.locator('#toast').boundingBox(), row = await page.locator('#ql').boundingBox();
    if (box.y + box.height > row.y) throw new Error('toast covers the list');
    await page.locator('#toast button').tap(); eq(await S(() => [window.__supps.S.logs.length, window.__supps.S.supps[0].stock]), [3, 60], 'undo');
  }),
  check('reminders in the installed iPhone app: link opens Safari with names and times only', async ({ page, tap, eq, shot }) => {
    await tap('#tabs [data-tab=supps]'); await tap('#s-rt'); await page.locator('[data-t]').fill('08:15'); await page.locator('[data-t]').blur();
    const href = await page.locator('a#rem-add').getAttribute('href'); await shot('44-reminders');
    if (!href.startsWith('x-safari-' + BASE + '#remind=')) throw new Error(href);
    eq(JSON.parse(decodeURIComponent(href.split('#remind=')[1])), [['r1', 'Morning supplements', '08:15']], 'link');
    eq(await page.evaluate(() => JSON.parse(localStorage.getItem('supps.v2')).routines[0].time), '08:15', 'saved');
  }, { init: () => Object.defineProperty(navigator, 'standalone', { get: () => true }) }),
  check('reminders in Safari: the link shows them and hands over a calendar file', async ({ page, shot }) => {
    await page.goto(BASE + '#remind=' + encodeURIComponent('[["r1","Morning supplements","08:15"]]')); await page.reload(); await page.waitForSelector('#rl-add'); await shot('45-reminders-safari');
    let got; const file = new Promise(r => { got = r; }); await page.exposeFunction('__got', (type, t) => got([type, t]));
    await page.evaluate(() => { URL.createObjectURL = b => { b.text().then(t => window.__got(b.type, t)); return '#handed-over'; }; });
    await page.locator('#rl-add').tap();
    const [type, t] = await file; if (!/^text\/calendar/.test(type) || !/T081500/.test(t) || !/SUMMARY:Morning supplements/.test(t)) throw new Error(type + t.slice(0, 80));
  }, { state: null }),
  check('medications: own page, own colour on Today, logged apart from supplements', async ({ page, tap, eq, S, shot }) => {
    await tap('#tabs [data-tab=meds]'); await shot('46-meds-empty'); await tap('#e-addm');
    await page.fill('#m-name', 'Levothyroxine'); await page.fill('#m-str', '50 mcg'); await page.fill('#m-stock', '30'); await page.fill('[data-mt]', '09:00'); await shot('46-med-edit'); await tap('#m-save');
    const t = await page.locator('.spc').innerText(); if (!/at least 4 hours apart/.test(t) || !/Magnesium Glycinate/.test(t)) throw new Error(t);
    await shot('46-medications'); await tap('#tabs [data-tab=log]');
    const id = await S(() => window.__supps.S.meds[0].id), sub = s => page.locator(`.row[data-id="${s}"] .sub`).innerText();
    if (!/9 AM not logged/.test(await sub(id))) throw new Error(await sub(id));
    const bg = sel => page.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor); if (await bg('#qm') === await bg('#ql')) throw new Error('same colour');
    const before = await S(() => JSON.stringify(window.__supps.C.computeStats(window.__supps.S, { days: 30 }).ings));
    await page.locator(`#qm .row .main`).tap(); await page.locator('#ql .row[data-id=d31] .plus').tap(); eq(await page.locator('#d-log').innerText(), 'Log 2 items', 'button'); await shot('47-today-meds');
    await page.locator('#ql .row[data-id=d31] .minus').tap(); eq(await page.locator('#d-log').innerText(), 'Log 1 medication', 'button');
    await tap('#d-log'); eq(await S(() => [window.__supps.S.logs.length, window.__supps.S.meds[0].stock]), [4, 29], 'logged');
    eq(await S(() => JSON.stringify(window.__supps.C.computeStats(window.__supps.S, { days: 30 }).ings.map(i => i.key))), JSON.stringify(JSON.parse(before).map(i => i.key)), 'ingredients');
    if (!/Wait until 2(:0\d)? PM · Levothyroxine/.test(await sub('mg1'))) throw new Error(await sub('mg1')); // from the logged 10 AM dose
    eq(await page.locator('#ql .row[data-id=d31] .low').count(), 0, 'vitamin D warned'); await shot('47-too-close');
    // the day's only dose is logged: a second one always asks
    await page.locator('#qm .plus').tap(); await tap('#d-log'); await page.waitForSelector('#dialog'); await page.locator('#dialog [data-i="1"]').tap(); eq(await S(() => window.__supps.S.logs.length), 4, 'double dose');
    await tap('#d-clr'); await tap('#tabs [data-tab=stats]'); await tap('[data-sec=prod]'); if (!/Medications/.test(await page.locator('.card.med').innerText())) throw new Error('stats'); await page.locator('.card.med').scrollIntoViewIfNeeded(); await shot('49-stats-meds');
    await tap('#tabs [data-tab=more]'); await tap('[data-go=history]'); eq(await page.locator('.tag.med').count(), 1, 'history'); await tap('.entry'); await page.waitForSelector('#el .row.med'); await tap('#sheet [data-close]');
    const pdf = await page.evaluate(async () => { const { reportPDF } = await import('./js/pdf.js'); const { C, S } = window.__supps; return new TextDecoder('latin1').decode(reportPDF(S, C.computeStats(S, { days: 30 }))); }); if (!/Levothyroxine/.test(pdf)) throw new Error('pdf');
  }, { init: `{ const R = Date, off = (() => { const d = new R(); d.setHours(10, 0, 0, 0); return d.getTime() - R.now(); })(); window.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off); } static now() { return R.now() + off; } }; }` }),
  check('medications: in a routine, archive, delete, recovery copy, unknown name', async ({ page, tap, eq, S }) => {
    if (!/Test med/.test(await page.locator('#qm').innerText())) throw new Error('listed in 2.6.0, missing on Today');
    await page.locator('[data-rt]').first().tap(); eq(await S(() => window.__supps.S.logs.at(-1).items.map(i => i.s)), ['mg1', 'd31', 'med1'], 'routine');
    await tap('#tabs [data-tab=meds]'); if (!/no spacing rule for Test med/.test(await page.locator('#view').innerText())) throw new Error('unknown medication');
    await tap('#ml .row'); await tap('#m-arch'); await tap('#tabs [data-tab=log]'); eq(await page.locator('#qm').count(), 0, 'archived on Today');
    await tap('#tabs [data-tab=meds]'); await page.locator('details.more summary').tap(); await tap('#ml2 .row'); await tap('#m-del'); await page.locator('#dialog [data-i="1"]').tap(); await page.waitForTimeout(300);
    eq(await S(() => [window.__supps.S.meds.length, 'med1' in window.__supps.S.routines[0].items]), [0, false], 'deleted');
    await tap('#tabs [data-tab=supps]'); await tap('#tabs [data-tab=more]'); await tap('[data-go=share]'); await tap('[data-x=copies]'); await page.locator('[data-c]', { hasText: 'Before deleting Test med' }).tap(); await page.locator('#dialog [data-i="0"]').tap(); await page.waitForSelector('#ql .row');
    eq(await S(() => window.__supps.S.meds.map(m => m.name)), ['Test med'], 'back');
  }, { state: { ...seed, meds: [{ id: 'med1', name: 'Test med', times: ['08:00'] }], routines: [{ ...seed.routines[0], items: { mg1: 2, d31: 1, med1: 1 } }] } }),
  check('only a medication: Today works and sample data cannot replace it', async ({ page, tap, eq }) => {
    await tap('#e-med'); await page.fill('#m-name', 'Solo'); await tap('#m-save'); await page.waitForSelector('#qm .row'); eq(await page.locator('#ql').isVisible(), false, 'empty list');
    await tap('#tabs [data-tab=more]'); await tap('[data-go=history]'); await tap('#b-share2'); await page.locator('#sheet details.more summary').tap(); eq(await page.locator('#x-demo').count(), 0, 'sample data offered');
  }, { state: null }),
  check('long ingredient names are shown in full and saved unchanged', async ({ page, tap, eq, shot }) => {
    await tap('#tabs [data-tab=supps]'); await page.locator('#sl .row[data-id=mg1]').tap(); await page.waitForSelector('#s-save'); await shot('48-long-names');
    const cut = await page.$$eval('[data-f=name]', xs => xs.filter(x => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 2).map(x => x.value)); eq(cut, [], 'cut off');
    await tap('#s-save'); eq(await page.evaluate(() => window.__supps.S.supps[0].ingredients[0].name), 'Magnesium (as magnesium bisglycinate chelate)', 'name');
  }),
]);
console.log(fails.length ? '\nFAILED: ' + fails.join('; ') : '\nall passed');
await browser.close();
process.exit(fails.length ? 1 : 0);
