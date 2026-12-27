/* End-to-end checks of the 2.8 screens (Today, Stats sections, comparisons, More) in headless Chrome at iPhone size.
   Run: (cd docs && python3 -m http.server 8080) & node test/e2e-pages.mjs   (same env as e2e.mjs) */
import { createRequire } from 'module';
import fs from 'fs';
import { demoState } from './demo.mjs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const BASE = process.env.BASE || 'http://localhost:8080/', SHOTS = process.env.SHOTS || '/tmp/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const fails = [];
const state = () => { const S = demoState(); for (const n of ['Old One', 'Old Two']) S.supps.push({ id: 'x' + n, name: n, form: 'capsule', servingSize: 1, stock: '', created: 1, ingredients: [] }); S.settings.lastBackup = Date.now(); return S; };
async function check(name, fn, S = state()) {
  const ctx = await browser.newContext({ ...pw.devices['iPhone 13'], deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(s => { Object.defineProperty(navigator, 'standalone', { get: () => true }); if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('supps.v2', s); } }, JSON.stringify(S));
  const h = { page, tap: s => page.locator(s).first().tap(), S: (f, a) => page.evaluate(f, a), text: s => page.locator(s).first().innerText(),
    boot: async () => { await page.goto(BASE); await page.waitForFunction(() => window.__supps); },
    more: async k => { await page.locator('#tabs [data-tab=more]').tap(); await page.locator(`[data-go=${k}]`).tap(); },
    saved: () => page.evaluate(() => JSON.parse(localStorage.getItem('supps.v2'))),
    eq: (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); }, has: (t, re) => { if (!re.test(t)) throw new Error(`${re} not in: ${t.slice(0, 300)}`); } };
  try { await h.boot(); await fn(h); if (errs.length) throw new Error('page errors: ' + errs.join(' | ')); console.log('ok  ', name); }
  catch (e) { fails.push(name); console.log('FAIL', name, '-', e.message.split('\n')[0]); await page.screenshot({ path: `${SHOTS}/fail-${name.replace(/\W+/g, '-')}.png` }).catch(() => {}); }
  await ctx.close();
}
await Promise.all([
  check('Today: what is new shows once; rarely taken items are one tap away; Log button only when needed', async ({ page, tap, eq, has, text, boot }) => {
    await tap('#nw-go'); has(await text('#sheet'), /History, symptoms/); await tap('#nw-ok'); await boot(); eq(await page.locator('#bn-news').count(), 0, 'banner again');
    eq(await page.locator('#dock').isVisible(), false, 'dock'); eq(await page.locator('#ql .row').count(), 6, 'first screen'); has(await text('#ql-more'), /Show 2 more/);
    await tap('#ql-more'); eq(await page.locator('#ql .row').count(), 8, 'all'); await page.locator('#ql .row', { hasText: 'Old One' }).locator('.plus').tap(); await tap('#ql-more');
    eq(await page.locator('#ql .row', { hasText: 'Old One' }).count(), 1, 'a picked item stays visible'); has(await text('#d-log'), /Log 1 supplement/);
    await tap('#d-log'); eq(await page.locator('#dock').isVisible(), false, 'dock after'); has(await text('#tl-open'), /1 item taken today/);
    await tap('#b-hist'); has(await text('#title'), /History/); await tap('#back'); has(await text('#title'), /Today/);
  }),
  check('Today: save picks as a routine', async ({ page, tap, eq, saved }) => {
    eq(await page.locator('#c-rt').isVisible(), false, 'shown with nothing picked'); await page.locator('#ql .plus').nth(0).tap(); await page.locator('#ql .plus').nth(1).tap(); await tap('#c-rt'); await page.fill('#pb-in', 'Lunch'); await tap('[data-ok]');
    eq((await saved()).routines.map(r => r.name), ['Morning', 'Evening', 'Lunch'], 'routines');
  }),
  check('arrange: keyboard and drag set your order; eye tucks an item away', async ({ page, more, eq, tap, saved }) => {
    await more('arrange'); await page.evaluate(() => Promise.all(document.querySelector('#sheet').getAnimations().map(a => a.finished))); const names = () => page.$$eval('#ar-l .nm', x => x.map(e => e.textContent)), n0 = await names();
    await page.locator('[data-grip]').nth(0).focus(); await page.keyboard.press('ArrowDown'); eq((await names()).slice(0, 2), [n0[1], n0[0]], 'arrow');
    const a = await page.locator('[data-grip]').nth(3).boundingBox(), b = await page.locator('[data-grip]').nth(0).boundingBox();
    await page.mouse.move(a.x + 20, a.y + 20); await page.mouse.down(); for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + 20, a.y + 20 + (b.y - a.y - 16) * i / 12); await page.mouse.up();
    const n1 = await names(); eq(n1[0], n0[3], 'drag'); await page.locator('[data-eye]').nth(1).tap(); await tap('#ar-ok'); await tap('#tabs [data-tab=log]');
    eq(await page.$$eval('#ql .nm', x => x.map(e => e.textContent).slice(0, 2)), [n1[0], n1[2]], 'Today'); eq((await saved()).settings.order, 'mine', 'saved');
  }),
  check('arrange: a quick flick reaches the top; holding at the bottom edge scrolls a long list to its end', async ({ page, more, eq }) => {
    await more('arrange'); await page.evaluate(() => Promise.all(document.querySelector('#sheet').getAnimations().map(a => a.finished)));
    const names = () => page.$$eval('#ar-l .nm', x => x.map(e => e.textContent)), box = i => page.locator('[data-grip]').nth(i).boundingBox(), n0 = await names(), last = n0.length - 1;
    const flick = async (i, to, hold) => { const a = await box(i); await page.mouse.move(a.x + 20, a.y + 20); await page.mouse.down(); await page.mouse.move(a.x + 20, to); if (hold) await hold(); await page.mouse.up(); };
    await flick(3, (await box(0)).y - 60); eq((await names())[0], n0[3], 'top');
    const bottom = await page.evaluate(() => innerHeight - 5); await flick(0, bottom, () => page.waitForFunction(n => [...document.querySelectorAll('#ar-l .nm')].pop().textContent === n, n0[3])); eq((await names())[last], n0[3], 'bottom'); eq((await names()).length, n0.length, 'none lost');
  }),
  check('stats: groups, sorting, your own groups, and the chart reads a day', async ({ page, tap, eq, has, text, S }) => {
    await S(() => { const { S, store } = window.__supps; S.supps[2].groups = ['Sleep']; store.save(S); });
    await tap('#tabs [data-tab=stats]'); await page.locator('.read').hover(); has(await text('.rd'), /unit/); await tap('[data-sec=ing]');
    has(await text('[data-cat=vit]'), /Vitamins 1\d/); await tap('[data-cat=min]'); eq((await page.$$eval('.ing .n', x => x.map(e => e.firstChild.textContent))).sort(), ['Magnesium', 'Selenium', 'Zinc'], 'minerals');
    await page.locator('#st-sort').selectOption('name'); eq(await page.$$eval('.ing .n', x => x[0].firstChild.textContent), 'Magnesium', 'by name');
    await page.locator('#st-grp').selectOption('Sleep'); eq(await page.locator('.ing').count(), 1, 'Sleep group'); await tap('[data-sec=prod]'); eq(await page.locator('.adh').count(), 1, 'products');
    await tap('[data-sec=over]'); has(await text('.kpi'), /\d+\/30/); await page.locator('#st-r').selectOption('7'); has(await text('.kpi'), /\/7/);
    eq(await page.evaluate(() => { const v = document.querySelector('#view'); return v.scrollWidth <= v.clientWidth + 1; }), true, 'fits the width');
  }),
  check('compare anything: change, add and remove series; touch reads the values', async ({ page, tap, eq, has, text }) => {
    await tap('#tabs [data-tab=stats]'); await tap('#b-any'); eq(await page.locator('.lane').count(), 2, 'starts with two');
    await page.locator('[data-p="2"]').selectOption({ label: 'Magnesium' }); eq(await page.locator('.lane').count(), 3, 'three'); eq(await page.locator('[data-p="3"]').count(), 0, 'no fourth');
    const b = await page.locator('.lanes').boundingBox(); await page.mouse.move(b.x + b.width - 60, b.y + 40); has(await text('.ln-d'), /^\w+ \d+$/); has(await text('[data-lv="2"]'), /mg$|–/);
    await tap('#sheet details summary'); eq(await page.locator('.tbl tr').count(), 31, 'table'); await page.locator('[data-rm="0"]').tap(); eq(await page.locator('.lane').count(), 2, 'removed');
    await tap('[data-close]'); await page.locator('#st-r').selectOption('0'); await tap('#b-any'); eq(await page.locator('.lane').count(), 2, 'remembered');
  }),
  check('compare two periods, and before and after a date', async ({ page, tap, has, text }) => {
    await tap('#tabs [data-tab=stats]'); await tap('#b-per'); has(await text('#sheet'), /Days logged/); has(await text('#sheet'), /Zinc/);
    await page.locator('#cp-k').selectOption('month'); await page.locator('#cp-k').selectOption('date'); has(await text('#sheet'), /After/);
    await page.locator('#cp-k').selectOption('90'); has(await text('#sheet'), /nothing logged in one of these periods/);
  }),
  check('symptom: from Feel, in History and Stats, edit, delete with Undo', async ({ page, tap, more, eq, has, text, saved }) => {
    await tap('#b-feel'); await tap('[data-f=sym]'); await tap('#sy-ok'); has(await text('#toast'), /Name the symptom/); await tap('[data-n=Headache]'); await tap('#sy-ok'); has(await text('#toast'), /how bad/); await tap('[data-v="7"]'); await tap('#sy-ok');
    eq((await saved()).symptoms.map(x => [x.name, x.sev]), [['Headache', 7]], 'saved'); await tap('#tl-open'); has(await text('#tl'), /Headache 7\/10/); await tap('[data-sy]'); await tap('[data-v="4"]'); await tap('#sy-ok'); eq((await saved()).symptoms[0].sev, 4, 'edited');
    await more('symptoms'); await tap('.lrow'); await tap('[data-e]'); await tap('#sy-del'); eq((await saved()).symptoms.length, 0, 'deleted'); await page.locator('#toast button').tap(); eq((await saved()).symptoms.length, 1, 'undo');
    await tap('#tabs [data-tab=stats]'); await tap('[data-sec=feel]'); has(await text('#b-sym'), /Headache, 1 day/);
  }),
  check('labs: add, range, next result keeps unit and range, chart against intake', async ({ page, tap, more, eq, has, text, saved, S }) => {
    await more('labs'); await tap('#lb-add'); await page.fill('#lb-n', 'Vitamin D, 25-hydroxy'); await page.locator('#lb-v').focus(); eq(await page.inputValue('#lb-u'), 'ng/mL', 'unit filled');
    await tap('#lb-ok'); has(await text('#toast'), /as a number/); await page.fill('#lb-v', '24'); await page.fill('#lb-lo', '100'); await page.fill('#lb-hi', '30'); await tap('#lb-ok'); has(await text('#toast'), /Check the range/);
    await page.fill('#lb-lo', '30'); await page.fill('#lb-hi', '100'); await tap('#lb-ok'); has(await text('.lrow'), /below range/);
    await tap('.lrow'); eq(await page.locator('.lane').count(), 2, 'lab and intake'); has(await text('#sheet .list'), /Vitamin D in the 30 days before: \d+/);
    await tap('#ld-add'); eq([await page.inputValue('#lb-u'), await page.inputValue('#lb-lo'), await page.inputValue('#lb-v')], ['ng/mL', '30', ''], 'carried'); await page.fill('#lb-v', '4,5'); await tap('#lb-ok'); eq((await saved()).labs.map(l => l.value), [24, 4.5], 'comma'); 
  }),
  check('trial: plan, clash question, summary, end early', async ({ page, tap, more, eq, has, text, saved, S }) => {
    await more('trials'); await tap('#tr-new'); await page.locator('#tr-s').selectOption({ label: 'Zinc' }); const d = await S(() => window.__supps.C.dayKey(Date.now() - 24 * 864e5)); await page.fill('#tr-d', d); await tap('#tr-ok');
    has(await text('.lrow'), /Start Zinc\s+Day 25 of 28/); await tap('.lrow'); has(await text('#sheet'), /compared with the 1\d days before/); has(await text('#sheet'), /0\/1\d/); await tap('[data-close]');
    await tap('#tr-add'); await tap('#tr-ok'); await page.waitForSelector('#dialog'); has(await text('#dialog'), /Two trials at once/); await page.locator('#dialog [data-i="1"]').tap(); eq((await saved()).trials.length, 1, 'not added'); await tap('[data-close]');
    await tap('.lrow'); await tap('#td-end'); await page.locator('#dialog [data-i="0"]').tap(); has(await text('#sheet'), /Day 25 of 28|Finished/);
    // a finished trial is offered on Today once
    await S(() => { const { S, store } = window.__supps; S.settings.news28 = true; S.trials[0].ended = Date.now() - 864e5; delete S.trials[0].seen; store.save(S); }); await tap('[data-close]'); await tap('#tabs [data-tab=log]'); await tap('[data-trial]'); has(await text('#sheet'), /Finished/); await tap('[data-close]'); eq(await page.locator('[data-trial]').count(), 0, 'offered again');
  }),
  check('cost: price a product, restock with Undo', async ({ page, tap, more, eq, has, text, saved }) => {
    await more('cost'); has(await text('#view'), /Add a price to see/); await page.locator('.lmain', { hasText: 'Fish Oil' }).last().tap(); await page.fill('#s-price', '30'); await page.fill('#s-size', '60'); await tap('#s-save'); has(await text('.kpis'), /\$0\.\d\d/);
    await page.locator('.lmain', { hasText: 'Magnesium' }).last().tap(); await page.fill('#s-price', '12'); await page.fill('#s-size', '120'); await tap('#s-save'); const s0 = (await saved()).supps[2].stock;
    await tap('[data-re]'); eq((await saved()).supps[2].stock, s0 + 120, 'restocked'); await page.locator('#toast button').tap(); eq((await saved()).supps[2].stock, s0, 'undo');
  }),
  check('supplements: search by ingredient, sort, groups, color', async ({ page, tap, eq, saved }) => {
    await tap('#tabs [data-tab=supps]'); await page.fill('#sq', 'selenium'); eq(await page.$$eval('#sl .nm', x => x.map(e => e.textContent)), ['Multivitamin'], 'search'); await page.fill('#sq', ''); await page.locator('#s-sort').selectOption('low'); eq(await page.locator('#sl .nm').first().innerText(), 'Magnesium Glycinate', 'low first');
    await page.locator('#sl .row').first().tap(); await tap('#s-org summary'); await tap('[data-gr=Sleep]'); await tap('[data-gr=""]'); await page.fill('#pb-in', 'Night'); await tap('[data-ok]'); await tap('[data-h="262"]'); await tap('#s-save');
    const s = (await saved()).supps[2]; eq([s.groups, s.hue], [['Sleep', 'Night'], 262], 'saved'); await tap('[data-g=Night]'); eq(await page.locator('#sl .row').count(), 1, 'filter');
  }),
  check('text size: larger on every screen, kept after reopening, nothing wider than the screen', async ({ page, more, tap, eq, boot }) => {
    const size = () => page.locator('#title').evaluate(e => e.getBoundingClientRect().height); const h0 = await size(); await more('text'); await tap('[data-z="2"]'); await tap('[data-close]'); await boot(); if (!(await size() > h0 * 1.1)) throw new Error('not larger');
    for (const t of ['log', 'stats', 'supps', 'meds', 'more']) { await tap(`#tabs [data-tab=${t}]`); eq(await page.evaluate(() => { const v = document.querySelector('#view'); return v.scrollWidth <= v.clientWidth + 2; }), true, t + ' fits'); }
  }),
]);
console.log(fails.length ? '\nFAILED: ' + fails.join('; ') : '\nall passed');
await browser.close();
process.exit(fails.length ? 1 : 0);
