/* End-to-end check in headless Chrome at iPhone size.
   Run: (cd docs && python3 -m http.server 8080) & node test/e2e.mjs
   Env: BASE (default http://localhost:8080/), DARK=1, SHOTS=/tmp/shots, CHROME=/usr/bin/google-chrome */
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const { chromium, devices } = pw;
const SHOTS = process.env.SHOTS || '/tmp/shots';
const FIXTURE = new URL('./fixtures/label1-photo.jpg', import.meta.url).pathname; // Supplement Facts panel
const FRONT = new URL('./fixtures/front-d3k2.jpg', import.meta.url).pathname; // front of the same (fictional) bottle
// A made-up two-column Supplement Facts panel that wraps around a bottle, in two overlapping photos (fixtures/src/wrap*)
const WRAP = ['wrap-part1.jpg', 'wrap-part2.jpg'].map(f => new URL('./fixtures/' + f, import.meta.url).pathname);
fs.mkdirSync(SHOTS, { recursive: true });

const BASE = process.env.BASE || 'http://localhost:8080/';
const DARK = !!process.env.DARK, DSF = +(process.env.DSF || 1);
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const shot = async (page, name) => { if (ONLY && !ONLY.includes(name)) return; await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${DARK ? 'dark-' : ''}${name}.png` }); };
const errors = [];
let quiet = false; // steps that make the reader fail on purpose expect its warnings
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: DSF, colorScheme: DARK ? 'dark' : 'light', acceptDownloads: true });
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
// "Estimating resolution as N" is the OCR engine's own log line, not an app error.
page.on('console', m => { if (!quiet && (m.type() === 'error' || m.type() === 'warning') && !/^Estimating resolution as \d+$/.test(m.text())) errors.push(`console.${m.type()}: ${m.text()}`); });
page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
const step = async (label, fn) => { try { await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error('step took over 3 minutes')), 180000))]); console.log('ok  ', label); } catch (e) { console.log('FAIL', label, '-', e.message.split('\n')[0]); errors.push(label + ': ' + e.message.split('\n')[0]); await page.screenshot({ path: `${SHOTS}/fail-${label.replace(/\W+/g, '-')}.png` }).catch(() => {}); await page.keyboard.press('Escape').catch(() => {}); await page.evaluate(() => document.getElementById('dialog-wrap')?.remove()).catch(() => {}); } };
const tap = sel => page.locator(sel).first().tap();
const hist = async () => { await tap('#tabs [data-tab=more]'); await tap('[data-go=history]'); };
const sec = k => tap(`#st-sec [data-sec=${k}]`);
const pick = async (sel, file) => { const fc = page.waitForEvent('filechooser'); await tap(sel); await (await fc).setFiles(file); };
const downloads = [];
page.on('download', d => downloads.push(d));

await page.goto(BASE);
await step('boot (empty state)', async () => { await page.waitForSelector('#e-demo', { timeout: 8000 }); await shot(page, '01-empty'); });
await step('version shows in More; Check for updates says it is the latest', async () => {
  const v = await page.evaluate(() => window.__supps.C.APP_VERSION);
  await tap('#tabs [data-tab=more]');
  const t = await page.locator('#view .ver').innerText();
  if (!t.includes('Supps ' + v)) throw new Error(t);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await tap('#view [data-upd]');
  await page.waitForFunction(() => /is the latest version/.test((document.querySelector('#toast') || {}).textContent || ''), null, { timeout: 15000 });
  await tap('#tabs [data-tab=log]');
});
await step('sample data', async () => { await tap('#e-demo'); await page.waitForSelector('#ql .row'); await page.waitForSelector('#dm-rm'); await page.waitForTimeout(400); await shot(page, '02-today'); });
await step('select by tapping name and +', async () => {
  const rows = page.locator('#ql .row');
  await rows.nth(0).locator('.main').tap();
  await rows.nth(1).locator('.plus').tap(); await rows.nth(1).locator('.plus').tap();
  await rows.nth(2).locator('.plus').tap(); await rows.nth(2).locator('.minus').tap();
  const t = await page.locator('#d-log').innerText();
  if (!/Log 2 supplements/.test(t)) throw new Error('dock says ' + t);
  await shot(page, '03-selected');
});
await step('quantity picker', async () => { await page.locator('#ql .row').nth(0).locator('.q').tap(); await page.waitForSelector('.qpick'); await shot(page, '04-qty'); await page.locator('.qpick [data-v="3"]').tap(); const q = await page.locator('#ql .row').nth(0).locator('.q').innerText(); if (q !== '3') throw new Error('qty ' + q); });
await step('time picker', async () => { await tap('#d-when'); await page.waitForSelector('#wt'); await shot(page, '05-when'); await page.locator('.qpick [data-i="1"]').tap(); const w = await page.locator('#d-when').innerText(); if (/Now/.test(w)) throw new Error('when ' + w); });
await step('log it', async () => { const before = await page.evaluate(() => window.__supps.S.logs.length); await tap('#d-log'); await page.waitForTimeout(300); const after = await page.evaluate(() => window.__supps.S.logs.length); if (after !== before + 1) throw new Error(`logs ${before}->${after}`); await shot(page, '06-logged'); });
await step('routine: one tap logs it, Undo takes it back, pencil fills it in', async () => {
  const n = () => page.evaluate(() => window.__supps.S.logs.length), n0 = await n();
  const evening = page.locator('[data-rt]').nth(1);
  await evening.tap(); await page.waitForTimeout(200);
  if (await n() !== n0 + 1) throw new Error('not logged');
  if (await page.locator('.rt.done').count() !== 1) throw new Error('not shown as done');
  await evening.tap(); await page.waitForSelector('#dialog'); // done today: asks
  await page.locator('#dialog [data-i="1"]').tap(); if (await n() !== n0 + 1) throw new Error('logged twice');
  await page.locator('#toast button').tap(); await page.waitForTimeout(200); if (await n() !== n0) throw new Error('undo');
  await tap('[data-fill]'); if (await page.locator('#ql .row.sel').count() < 1) throw new Error('no rows selected');
  await shot(page, '07-routine'); await tap('#d-clr');
});
await step('check-in', async () => { await tap('#b-feel'); await page.waitForSelector('#cs'); await shot(page, '08-checkin'); const sc = page.locator('.scale').first(); await sc.locator('button').nth(3).tap(); await tap('#cs'); await page.waitForTimeout(200); });
await step('stats', async () => { await tap('#tabs [data-tab=stats]'); await page.waitForSelector('.kpis'); await shot(page, '09-stats'); for (const k of ['prod', 'feel', 'ing']) { await sec(k); await shot(page, '10-stats-' + k); } });
await step('ingredient detail', async () => { await page.locator('.ing[data-k]').nth(2).tap(); await page.waitForSelector('#sheet .kpis'); await shot(page, '12-ing'); await tap('#sheet [data-close]'); });
await step('compare', async () => { await sec('feel'); await tap('#b-cmp'); await page.waitForSelector('#sheet .card'); await shot(page, '13-compare'); await tap('#sheet [data-close]'); });
await step('history', async () => { await hist(); await page.waitForSelector('#cal'); await shot(page, '14-history'); const d = page.locator('#cal [data-day]').nth(5); await d.tap(); await page.waitForTimeout(200); await shot(page, '15-history-day'); });
await step('edit log entry', async () => { const e = page.locator('[data-log]').first(); if (await e.count()) { await e.tap(); await page.waitForSelector('#es'); await shot(page, '16-edit-log'); await tap('#es'); } });
await step('supplements', async () => { await tap('#tabs [data-tab=supps]'); await page.waitForSelector('#sl'); await shot(page, '17-supps'); });
await step('edit supplement', async () => { await page.locator('#sl .row').first().tap(); await page.waitForSelector('#s-save'); await shot(page, '18-edit-supp'); await tap('#sheet [data-close]'); });
await step('add sheet', async () => {
  await tap('#b-add'); await page.waitForSelector('#dialog'); await shot(page, '19a-sample-prompt');
  await page.locator('#dialog [data-i="1"]').tap(); // keep it for now
  await page.waitForSelector('#a-text'); await shot(page, '19-add');
});
const LABEL = `Supplement Facts
Serving Size 2 Capsules
Servings Per Container 30
Amount Per Serving %DV
Vitamin D3 (as cholecalciferol) 50 mcg (2,000 IU) 250%
Vitamin K2 (as menaquinone-7) 90 mcg 75%
Magnesium (as magnesium bisglycinate 100 mg 24%
chelate)
Zinc (as zinc picolinate) 15 mg 136%
Ashwagandha root extract 300 mg †
† Daily Value not established.`;
await step('Scan Text into the box → found → review', async () => {
  // iPhone's Scan Text inserts the label into the focused box in one go, like this fill
  await page.locator('#a-text').tap(); await page.fill('#a-text', LABEL);
  await page.waitForSelector('#a-go:not([disabled])'); await page.locator('#a-text').blur(); await page.waitForTimeout(150); await shot(page, '20-scantext');
  const f = await page.locator('#a-found').innerText(); if (!/Found 5 ingredients: Vitamin D3, Vitamin K2, Magnesium, Zinc/.test(f)) throw new Error('found: ' + f);
  await tap('#a-go'); await page.waitForSelector('#s-save'); await page.waitForTimeout(300); await shot(page, '21-review');
  const n = await page.locator('.irw').count(); if (n !== 5) throw new Error('ingredients ' + n);
});
await step('save pasted supplement', async () => { await tap('#s-save'); await page.waitForTimeout(300); const s = await page.evaluate(() => window.__supps.S.supps.at(-1)); if (!s || s.ingredients.length !== 5 || s.servingSize !== 2) throw new Error(JSON.stringify(s)); console.log('     saved as', s.name, s.ingredients.map(i => `${i.name}=${i.amount}${i.unit}`).join('; ')); });
await step('enzyme units: read from the label, fixed on a saved mg entry, or typed', async () => {
  const last = () => page.evaluate(() => window.__supps.S.supps.find(s => s.name === 'Enzyme test').ingredients);
  const openIt = async () => { await tap('#tabs [data-tab=supps]'); await page.getByText('Enzyme test').first().tap(); await page.waitForTimeout(400); if (!await page.locator('#s-save').count()) await page.getByText('Edit', { exact: true }).first().tap(); await page.waitForSelector('#s-save'); };
  await tap('#tabs [data-tab=supps]'); await page.getByText('Add', { exact: true }).first().tap(); await page.waitForSelector('#a-text');
  await page.fill('#a-text', 'Supplement Facts\nServing Size 1 Capsule\nServings Per Container 60\nZinc 11 mg 100%\nSerrapeptase 60,000 SPU** †\nNattokinase 1,500 FU*** †\n† Daily Value not established.');
  await page.waitForSelector('#a-go:not([disabled])'); await page.locator('#a-text').blur(); await tap('#a-go'); await page.waitForSelector('#s-save');
  await page.fill('#s-name', 'Enzyme test'); await shot(page, '34-enzyme-units');
  await tap('#s-save'); await page.waitForTimeout(400);
  let u = (await last()).map(i => i.amount + i.unit).join(); if (u !== '11mg,60000SPU,1500FU') throw new Error('read ' + u);
  // the entry as someone would have saved it before these units existed
  await page.evaluate(() => { const s = window.__supps.S.supps.find(x => x.name === 'Enzyme test'); s.ingredients = s.ingredients.map(i => ({ ...i, unit: 'mg' })); });
  await openIt(); await page.waitForSelector('[data-unit]'); await shot(page, '35-enzyme-fix');
  await page.locator('[data-unit]').first().tap();
  await page.locator('.irw').nth(2).locator('select[data-f=unit]').selectOption('FU');
  await page.locator('.irw').nth(0).locator('select[data-f=unit]').selectOption('__other');
  await tap('#s-save'); await page.waitForTimeout(200); if (!await page.locator('#s-save').count()) throw new Error('saved with an empty unit');
  await page.locator('.irw').nth(0).locator('input[data-f=unit]').fill('mEq');
  await tap('#s-save'); await page.waitForTimeout(400);
  u = (await last()).map(i => i.amount + i.unit).join(); if (u !== '11mEq,60000SPU,1500FU') throw new Error('fixed ' + u);
  await page.evaluate(() => { const S = window.__supps.S; S.supps = S.supps.filter(x => x.name !== 'Enzyme test'); });
});
await step('edit and delete an entry from Today', async () => {
  await tap('#tabs [data-tab=log]'); await tap('#tl-open'); await page.waitForSelector('#tl [data-log]');
  await shot(page, '32-today-entries');
  const n0 = await page.evaluate(() => window.__supps.S.logs.length);
  await page.locator('#tl [data-log]').first().tap(); await page.waitForSelector('#ed'); await shot(page, '33-edit-entry');
  await tap('#ed'); await page.waitForSelector('#dialog'); await page.locator('#dialog [data-i="0"]').tap();
  await page.waitForTimeout(200);
  const n1 = await page.evaluate(() => window.__supps.S.logs.length); if (n1 !== n0 - 1) throw new Error(`logs ${n0} -> ${n1}`);
  await page.locator('#toast button').tap(); await page.waitForTimeout(200);
  const n2 = await page.evaluate(() => window.__supps.S.logs.length); if (n2 !== n0) throw new Error('undo failed ' + n2);
  await page.locator('#ql .row [data-edit]').first().tap(); await page.waitForSelector('#ed'); await tap('#sheet [data-close]');
});
await step('stock drops on log, Undo restores it', async () => {
  await tap('#tabs [data-tab=log]');
  const id = await page.evaluate(() => window.__supps.S.supps.find(s => s.name === 'Zinc').id);
  const before = await page.evaluate(id => window.__supps.S.supps.find(s => s.id === id).stock, id);
  await page.locator(`#ql .row[data-id="${id}"] .plus`).tap(); await tap('#d-log');
  const mid = await page.evaluate(id => window.__supps.S.supps.find(s => s.id === id).stock, id);
  await page.locator('#toast button').tap(); await page.waitForTimeout(200);
  const after = await page.evaluate(id => window.__supps.S.supps.find(s => s.id === id).stock, id);
  if (mid !== before - 1 || after !== before) throw new Error(`stock ${before} -> ${mid} -> ${after}`);
});
await step('duplicate within an hour asks first', async () => {
  if (await page.locator('#d-clr').count()) await tap('#d-clr');
  const id = await page.evaluate(() => window.__supps.S.supps.find(s => s.name === 'Vitamin C').id);
  const plus = page.locator(`#ql .row[data-id="${id}"] .plus`);
  await plus.tap(); await tap('#d-log'); await page.waitForTimeout(150);
  if (await page.locator('#dialog').count()) throw new Error('asked on first log');
  await plus.tap(); await tap('#d-log');
  await page.waitForSelector('#dialog'); const t = await page.locator('#dialog h3').innerText();
  if (!/Already logged/.test(t)) throw new Error(t);
  await shot(page, '31-duplicate');
  await page.locator('#dialog [data-i="1"]').tap(); // Cancel
  const sel = await page.locator('#ql .row.sel').count(); if (sel !== 1) throw new Error('selection lost');
  await tap('#d-clr');
});
await step('routine: long-press opens manage sheet', async () => {
  await page.locator('[data-rt]').first().dispatchEvent('contextmenu');
  await page.waitForSelector('#r-ren'); await shot(page, '30-routine-manage'); await tap('#sheet [data-close]');
});
await step('formula change keeps past logs', async () => {
  await tap('#tabs [data-tab=supps]');
  const sid = await page.evaluate(() => window.__supps.S.supps.find(s => s.name === 'Vitamin C').id);
  const st0 = await page.evaluate(() => { const { C, S } = window.__supps; return C.computeStats(S, { days: 30, now: C.startOfDay(Date.now()) - 1 }).ings.find(i => i.key === 'Vitamin C').total; });
  await page.locator(`#sl .row[data-id="${sid}"]`).tap(); await page.waitForSelector('#s-save');
  await page.locator('.irw [data-f=amount]').first().fill('1000');
  await tap('#s-save'); await page.waitForSelector('#dialog');
  await page.locator('#dialog [data-i="1"]').tap(); // only from today
  await page.waitForTimeout(200);
  const r = await page.evaluate(sid => { const { C, S } = window.__supps; const s = S.supps.find(x => x.id === sid); return { past: (s.past || []).length, amt: s.ingredients[0].amount, total: C.computeStats(S, { days: 30, now: C.startOfDay(Date.now()) - 1 }).ings.find(i => i.key === 'Vitamin C').total }; }, sid);
  if (r.past !== 1 || r.amt !== 1000 || Math.abs(r.total - st0) > 1e-6) throw new Error(JSON.stringify({ ...r, st0 }));
});
await step('archive and restore a supplement', async () => {
  const sid = await page.evaluate(() => window.__supps.S.supps.find(s => s.name === 'Zinc').id);
  await page.locator(`#sl .row[data-id="${sid}"]`).tap(); await page.waitForSelector('#s-arch'); await tap('#s-arch');
  await tap('#tabs [data-tab=log]'); const vis = await page.locator(`#ql .row[data-id="${sid}"]`).count(); if (vis) throw new Error('archived still on Today');
  await tap('#tabs [data-tab=supps]'); await page.locator('details.more summary').first().tap();
  await page.locator(`#sl2 .row[data-id="${sid}"]`).tap(); await page.waitForSelector('#s-arch'); await tap('#s-arch');
  await tap('#tabs [data-tab=log]'); if (!(await page.locator(`#ql .row[data-id="${sid}"]`).count())) throw new Error('not restored');
});
await step('change what you rate', async () => {
  await tap('#b-feel'); await tap('#cm'); await page.waitForSelector('#mt');
  await page.fill('#mt', 'Energy\nMood\nSleep quality\nHeadache *\nFocus');
  await tap('#msave'); await page.waitForSelector('#cs');
  const labels = await page.$$eval('.srow .sl', xs => xs.map(x => x.firstChild.textContent));
  if (labels.join('|') !== 'Energy|Mood|Sleep quality|Headache|Focus') throw new Error(labels.join('|'));
  await tap('#sheet [data-close]');
});
await step('invalid backup file is rejected', async () => {
  fs.writeFileSync('/tmp/not-a-backup.json', '{"hello": 1}');
  await hist(); await tap('#b-share2'); await page.waitForSelector('[data-x=restore]');
  const fc = page.waitForEvent('filechooser'); await tap('[data-x=restore]'); (await fc).setFiles('/tmp/not-a-backup.json');
  await page.waitForTimeout(300); const t = await page.locator('#toast').innerText(); if (!/isn.t a Supps backup/.test(t)) throw new Error(t);
  await tap('#sheet [data-close]');
});
const openScan = async () => {
  await tap('#tabs [data-tab=supps]'); await tap('#b-add');
  await page.waitForSelector('#a-scan, #dialog');
  if (await page.locator('#dialog').count()) await page.locator('#dialog [data-i="1"]').tap(); // keep the sample data
  await tap('#a-scan'); await page.waitForSelector('.slot[data-k=front]');
};
const reloadWith = async flags => {
  await page.evaluate(f => { for (const k of ['supps.ocrTest', 'supps.ocrBuild']) { if (f[k]) localStorage.setItem(k, f[k]); else localStorage.removeItem(k); } }, flags);
  await page.reload(); await page.waitForSelector('#tabs');
};
await step('reader fails: says why, Details tests it, Live Text keeps both photos', async () => {
  quiet = true;
  await reloadWith({ 'supps.ocrTest': 'fail-all' });
  await openScan();
  await pick('.slot[data-k=front] [data-lib]', FRONT);
  await pick('.slot[data-k=facts] [data-lib]', FIXTURE);
  await page.waitForFunction(() => document.querySelectorAll('.slot .sl-t span.warn').length === 2, null, { timeout: 60000 });
  const msgs = await page.$$eval('.slot .sl-t span.warn', s => s.map(x => x.textContent));
  if (!msgs.every(m => /couldn’t start on this phone/.test(m) && /Details/.test(m))) throw new Error(msgs.join(' / '));
  if (!(await page.locator('#sc-lt').count())) throw new Error('no Live Text button');
  await shot(page, '22c-reader-failed');
  await tap('.slot[data-k=facts] [data-det]'); await page.waitForSelector('#dialog.diag');
  const info = await page.locator('.dg-info').innerText();
  if (!/step: engine/.test(info) || !/missing-core/.test(info) || !/app: 2\.\d+\.\d+/.test(info)) throw new Error(info.slice(0, 300));
  await shot(page, '22d-details');
  await tap('#dialog [data-a=test]');
  await page.waitForSelector('.dg-res.bad', { timeout: 60000 });
  await shot(page, '22e-details-test');
  await tap('#dialog [data-a=close]');
  await tap('#sc-lt'); await page.waitForSelector('#pt');
  const kept = await page.locator('#sheet .sh-body').innerText(); if (!/Both photos/.test(kept)) throw new Error('paste sheet: ' + kept.slice(0, 120));
  await page.fill('#pt', LABEL); await tap('#pr'); await page.waitForSelector('#s-save');
  const got = { photos: await page.locator('.pht img').count(), n: await page.locator('.irw').count() };
  if (got.photos !== 2 || got.n !== 5) throw new Error(JSON.stringify(got));
  await shot(page, '22f-live-text-kept-photos');
  await tap('#sheet [data-close]');
  await reloadWith({});
  quiet = false;
});
await step('reader: a build that won\'t start falls back to the other', async () => {
  quiet = true;
  await reloadWith({ 'supps.ocrTest': 'fail-first' });
  await openScan();
  await pick('.slot[data-k=facts] [data-lib]', FIXTURE);
  await page.waitForFunction(() => document.querySelector('.slot[data-k=facts] .sl-t span.ok, .slot[data-k=facts] .sl-t span.warn'), null, { timeout: 90000 });
  const t = await page.locator('.slot[data-k=facts] .sl-t span').first().innerText();
  if (!/Found \d+ ingredient/.test(t)) throw new Error(t);
  const d = await page.evaluate(async () => ({ ...(await import('./js/ocr.js')).diagnose(), stored: localStorage.getItem('supps.ocrBuild') }));
  if (!/basic → auto/.test(d.tried) || d.stored !== 'auto') throw new Error(JSON.stringify(d));
  await tap('#sheet [data-close]');
  await reloadWith({});
  quiet = false;
});
await step('scan label: front + Supplement Facts (on-device OCR)', async () => {
  await openScan();
  await shot(page, '22a-scan');
  const t0 = Date.now();
  await pick('.slot[data-k=front] [data-lib]', FRONT);
  await pick('.slot[data-k=facts] [data-lib]', FIXTURE);
  await shot(page, '22-reading');
  await page.waitForFunction(() => document.querySelectorAll('.slot .sl-t span.ok, .slot .sl-t span.warn').length === 2, null, { timeout: 90000 });
  console.log('     both photos read in', Date.now() - t0, 'ms');
  await shot(page, '22b-scan-done');
  await tap('#sc-go'); await page.waitForSelector('#s-save', { timeout: 30000 });
  await page.waitForTimeout(400); await shot(page, '23-scanned');
  const got = { name: await page.inputValue('#s-name'), brand: await page.inputValue('#s-brand'), stock: await page.inputValue('#s-stock'), n: await page.locator('.irw').count(), photos: await page.locator('.pht img').count() };
  console.log('     ' + JSON.stringify(got));
  const ings = await page.$$eval('.irw', rs => rs.map(r => [...r.querySelectorAll('input,select')].map(i => i.value).join(' | ')));
  console.log('     ' + ings.join('\n     '));
  if (got.name !== 'Vitamin D3 + K2' || got.brand !== 'Northfield Labs' || got.stock !== '60' || got.n < 2 || got.photos !== 2) throw new Error(JSON.stringify(got));
  await tap('#s-save'); await page.waitForTimeout(300);
  const s = await page.evaluate(async () => { const s = window.__supps.S.supps.at(-1); const k = await window.__supps.store.photos.keys(); return { face: /^data:image\/jpeg/.test(s.face || ''), hasFront: s.hasFront, hasPhoto: s.hasPhoto, keys: k.filter(x => x.startsWith(s.id)).length, icon: !!document.querySelector(`#sl .row[data-id="${s.id}"] .av.img img`) }; });
  if (!s.face || !s.hasFront || !s.hasPhoto || s.keys !== 2 || !s.icon) throw new Error(JSON.stringify(s));
  await shot(page, '23c-supps-icons');
});
await step('scan: a label that wraps around the bottle, in two photos, each row once', async () => {
  await openScan();
  const t0 = Date.now();
  await pick('.slot[data-k=facts] [data-lib]', WRAP[0]);
  await pick('.slot[data-k=more] [data-lib]', WRAP[1]);
  await page.waitForFunction(() => document.querySelectorAll('.slot .sl-t span.ok, .slot .sl-t span.warn').length === 2, null, { timeout: 120000 });
  console.log('     both parts read in', Date.now() - t0, 'ms');
  await shot(page, '23d-wrap-slots');
  await tap('#sc-go'); await page.waitForSelector('#s-save', { timeout: 60000 });
  const toastT = await page.locator('#toast').innerText();
  const names = await page.$$eval('.irw [data-f=name]', r => r.map(i => i.value.replace(/\s*\(.*$/, '')));
  console.log('     ' + toastT + '\n     ' + names.join(', '));
  const want = ['Vitamin A', 'Vitamin C', 'Vitamin D3', 'Vitamin E', 'Thiamin', 'Riboflavin', 'Niacin', 'Vitamin B6', 'Vitamin B12', 'Biotin', 'Zinc', 'Selenium', 'Copper', 'Manganese'];
  if (names.length !== want.length || want.some((w, i) => !names[i].startsWith(w))) throw new Error('rows: ' + names.join(', '));
  if (await page.locator('.pht img').count() !== 2) throw new Error('photos ' + await page.locator('.pht img').count());
  await shot(page, '23e-wrap-review');
  await page.fill('#s-name', 'Two-photo multi'); await tap('#s-save'); await page.waitForTimeout(300);
  const s = await page.evaluate(async () => { const s = window.__supps.S.supps.at(-1); const k = await window.__supps.store.photos.keys(); return { hasPhoto: s.hasPhoto, hasFacts2: s.hasFacts2, keys: k.filter(x => x.startsWith(s.id)).sort(), id: s.id }; });
  if (!s.hasPhoto || !s.hasFacts2 || s.keys.join() !== [s.id, s.id + ':facts2'].join()) throw new Error(JSON.stringify(s));
});
await step('Scan Text in two parts: the rest of the label, shared rows once', async () => {
  await tap('#tabs [data-tab=supps]'); await tap('#b-add'); await page.waitForSelector('#a-text');
  if (await page.locator('#dialog').count()) await page.locator('#dialog [data-i="1"]').tap();
  const H = 'Supplement Facts\nServing Size 1 Tablet\nServings Per Container 90\nAmount Per Serving % Daily Value\n';
  await page.locator('#a-text').tap(); await page.fill('#a-text', H + 'Vitamin C (as ascorbic acid) 250 mg 278%\nVitamin D3 (as cholecalciferol) 25 mcg 125%\nZinc (as zinc picolinate) 11 mg 100%');
  await page.waitForSelector('#a-more:not([hidden])'); await tap('#a-more');
  const mid = await page.locator('#a-found').innerText(); if (!/First part saved/.test(mid)) throw new Error('after part 1: ' + mid);
  await page.fill('#a-text', 'Zinc (as zinc picolinate) 11 mg 100%\nSelenium (as selenomethionine) 55 mcg 100%\nCopper (as copper glycinate) 0.9 mg 100%');
  await page.waitForFunction(() => /Found 5 ingredients/.test(document.querySelector('#a-found').textContent));
  const f = await page.locator('#a-found').innerText(); if (!/1 row seen twice, kept once/.test(f)) throw new Error(f);
  await page.locator('#a-text').blur(); await shot(page, '20b-scantext-two-parts');
  await tap('#a-go'); await page.waitForSelector('#s-save');
  const n = await page.locator('.irw').count(); if (n !== 5) throw new Error('rows ' + n);
  await tap('#sheet [data-close]');
});
await step('magnesium printed twice (mineral + whole compound): only the mineral counts', async () => {
  await tap('#tabs [data-tab=supps]'); await tap('#b-add'); await page.waitForSelector('#a-text');
  if (await page.locator('#dialog').count()) await page.locator('#dialog [data-i="1"]').tap();
  await page.locator('#a-text').tap();
  await page.fill('#a-text', 'Supplement Facts\nServing Size 2 Capsules\nAmount Per Serving % Daily Value\nMagnesium (as magnesium malate) 200 mg 48%\nMagnesium Malate 1,300 mg †\n† Daily Value not established.');
  await page.waitForSelector('#a-go:not([disabled])'); await tap('#a-go'); await page.waitForSelector('#s-save');
  const hint = await page.locator('.irw').nth(1).innerText(); if (!/not added to Magnesium/.test(hint)) throw new Error('hint: ' + hint);
  await page.waitForTimeout(200); await shot(page, '21b-compound-row');
  await page.fill('#s-name', 'Mg test'); await tap('#s-save'); await page.waitForTimeout(300);
  const per = await page.evaluate(() => { const s = window.__supps.S.supps.at(-1); return window.__supps.C ? null : s.ingredients.map(i => i.name + ' ' + i.amount); });
  console.log('     saved', JSON.stringify(per));
});
await step('scan: a Supplement Facts photo in the first slot still reads', async () => {
  await openScan();
  await pick('.slot[data-k=front] [data-lib]', FIXTURE);
  await tap('#sc-go'); await page.waitForSelector('#s-save', { timeout: 90000 });
  const got = { n: await page.locator('.irw').count(), front: await page.locator('.pht[data-ph=front] img').count(), facts: await page.locator('.pht[data-ph=facts] img').count() };
  if (got.n < 2 || got.front !== 0 || got.facts !== 1) throw new Error(JSON.stringify(got));
  await tap('#sheet [data-close]');
});
await step('add a front photo to a supplement you already have', async () => {
  const sid = await page.evaluate(() => window.__supps.S.supps.find(s => !s.hasFront && !s.archived).id);
  await page.locator(`#sl .row[data-id="${sid}"]`).tap(); await page.waitForSelector('.pht.add[data-ph=front]');
  await pick('.pht.add[data-ph=front]', FRONT);
  await page.waitForSelector('.pht[data-ph=front] img');
  const s = await page.evaluate(sid => { const s = window.__supps.S.supps.find(x => x.id === sid); return { hasFront: s.hasFront, face: !!s.face }; }, sid);
  if (!s.hasFront || !s.face) throw new Error(JSON.stringify(s));
  await tap('.pht[data-ph=front]'); await page.waitForSelector('.pv [data-c]'); await shot(page, '23b-photo-view'); await tap('.pv [data-c]');
  await tap('#sheet [data-close]');
  if (!(await page.locator(`#sl .row[data-id="${sid}"] .av.img`).count())) throw new Error('no icon in the list');
});
await step('share sheet + PDF', async () => {
  await tap('#tabs [data-tab=stats]'); await tap('#b-share'); await page.waitForSelector('[data-x=pdf]'); await shot(page, '24-share');
  await page.fill('#x-name', 'Test Person');
  const n0 = downloads.length; await tap('[data-x=pdf]');
  for (let i = 0; i < 50 && downloads.length === n0; i++) await page.waitForTimeout(100);
  if (downloads.length === n0) throw new Error('no download');
  const d = downloads.at(-1); await d.saveAs('/tmp/e2e-report.pdf'); console.log('     pdf', d.suggestedFilename(), fs.statSync('/tmp/e2e-report.pdf').size, 'bytes');
});
await step('CSV files', async () => {
  const n0 = downloads.length; await tap('[data-x=csv]');
  for (let i = 0; i < 50 && downloads.length < n0 + 5; i++) await page.waitForTimeout(100);
  const got = downloads.slice(n0); for (const d of got) await d.saveAs('/tmp/e2e-' + d.suggestedFilename());
  console.log('     csv', got.map(d => d.suggestedFilename()).join(', '));
  if (got.length < 4) throw new Error('csv count ' + got.length);
});
await step('text summary to clipboard', async () => {
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await tap('[data-x=txt]'); await page.waitForTimeout(300);
  const t = await page.evaluate(() => navigator.clipboard.readText());
  if (!/Supplement summary/.test(t)) throw new Error('clipboard: ' + t.slice(0, 80));
  fs.writeFileSync('/tmp/e2e-summary.txt', t);
});
await step('check the label reader (Share → More)', async () => {
  await page.locator('#sheet details.more summary').tap();
  await tap('#x-ocr'); await page.waitForSelector('#dialog.diag');
  await tap('#dialog [data-a=test]'); await page.waitForSelector('.dg-res.ok', { timeout: 60000 });
  const r = await page.locator('.dg-res').innerText(); if (!/works on this phone/.test(r)) throw new Error(r);
  await shot(page, '24b-reader-check');
  await tap('#dialog [data-a=copy]'); await page.waitForTimeout(200);
  const c = await page.evaluate(() => navigator.clipboard.readText()); if (!/test: passed \(basic build/.test(c)) throw new Error(c.slice(0, 200));
  await tap('#dialog [data-a=close]');
});
await step('backup → erase → restore', async () => {
  const n0 = downloads.length; await tap('[data-x=backup]');
  for (let i = 0; i < 50 && downloads.length === n0; i++) await page.waitForTimeout(100);
  const d = downloads.at(-1); await d.saveAs('/tmp/e2e-backup.json');
  const before = await page.evaluate(() => ({ s: window.__supps.S.supps.length, l: window.__supps.S.logs.length, c: window.__supps.S.checkins.length }));
  await tap('#sheet [data-close]'); await tap('#tabs [data-tab=stats]'); await tap('#b-share'); await page.waitForSelector('[data-x=pdf]');
  await page.locator('details.more summary').tap(); await tap('#x-wipe');
  await page.locator('#dialog [data-i="0"]').tap(); await page.locator('#dialog [data-i="0"]').tap();
  await page.waitForTimeout(300);
  const mid = await page.evaluate(() => window.__supps.S.logs.length); if (mid !== 0) throw new Error('not erased');
  await page.evaluate(() => document.querySelector('#tabs [data-tab=more]').click()); await tap('[data-go=history]');
  await tap('#b-share2'); await page.waitForSelector('[data-x=restore]');
  const fc = page.waitForEvent('filechooser'); await tap('[data-x=restore]'); const ch = await fc; await ch.setFiles('/tmp/e2e-backup.json');
  await page.locator('#dialog [data-i="0"]').tap(); await page.waitForTimeout(500);
  const after = await page.evaluate(() => ({ s: window.__supps.S.supps.length, l: window.__supps.S.logs.length, c: window.__supps.S.checkins.length }));
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error(JSON.stringify({ before, after }));
  const photos = await page.evaluate(() => window.__supps.store.photos.keys());
  console.log('     restored', JSON.stringify(after), 'photos', photos.length);
});
await step('deleting a supplement removes both photos', async () => {
  await tap('#tabs [data-tab=supps]');
  const sid = await page.evaluate(() => window.__supps.S.supps.find(s => s.name === 'Vitamin D3 + K2' && s.hasFront).id);
  await page.locator(`#sl .row[data-id="${sid}"]`).tap(); await page.waitForSelector('#s-del'); await tap('#s-del');
  await page.waitForSelector('#dialog'); await page.locator('#dialog [data-i="0"]').tap(); await page.waitForTimeout(300);
  const left = await page.evaluate(async sid => ({ supp: !!window.__supps.S.supps.find(s => s.id === sid), keys: (await window.__supps.store.photos.keys()).filter(k => k.startsWith(sid)) }), sid);
  if (left.supp || left.keys.length) throw new Error(JSON.stringify(left));
});
await step('remove sample data keeps own supplements', async () => {
  await tap('#tabs [data-tab=log]'); await page.waitForSelector('#dm-rm');
  const own = await page.evaluate(() => window.__supps.S.supps.filter(s => !s.demo).map(s => s.name));
  await tap('#dm-rm'); await page.waitForSelector('#dialog'); await shot(page, '34-remove-sample');
  await page.locator('#dialog [data-i="0"]').tap(); await page.waitForTimeout(300);
  const left = await page.evaluate(() => ({ names: window.__supps.S.supps.map(s => s.name), logs: window.__supps.S.logs.length, demo: window.__supps.S.demo, banner: !!document.querySelector('#dm-rm') }));
  if (JSON.stringify(left.names) !== JSON.stringify(own) || left.banner || left.demo) throw new Error(JSON.stringify(left));
  console.log('     kept', left.names.join(', '), '|', left.logs, 'own log entries');
  await shot(page, '35-after-remove');
});
await step('reload keeps data', async () => { const n0 = await page.evaluate(() => window.__supps.S.supps.length); await page.reload(); await page.waitForSelector('#ql .row'); const n = await page.evaluate(() => window.__supps.S.supps.length); if (n !== n0) throw new Error('supps ' + n0 + ' -> ' + n); });
await step('works offline (app + label reader)', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('#ql .row', { timeout: 8000 });
  await openScan();
  await pick('.slot[data-k=front] [data-lib]', FRONT);
  await pick('.slot[data-k=facts] [data-lib]', FIXTURE);
  await tap('#sc-go'); await page.waitForSelector('#s-save', { timeout: 60000 });
  const name = await page.inputValue('#s-name'); if (name !== 'Vitamin D3 + K2') throw new Error('offline front read: ' + name);
  const n = await page.locator('.irw').count(); if (n < 2) throw new Error('offline OCR found ' + n);
  await ctx.setOffline(false);
});
console.log('\nERRORS:', errors.length ? '\n' + errors.join('\n') : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
