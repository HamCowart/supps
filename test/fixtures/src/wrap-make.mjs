import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = createRequire('/opt/node22/lib/node_modules/')('playwright'); }
const col = rows => `<table>${rows.map(r => `<tr><td><b>${r[0]}</b> ${r[1]}</td><td class=a>${r[2]}</td><td class=d>${r[3]}</td></tr>`).join('')}</table>`;
const A = [['Vitamin A', '(as beta-carotene)', '900 mcg', '100%'], ['Vitamin C', '(as ascorbic acid)', '250 mg', '278%'], ['Vitamin D3', '(as cholecalciferol)', '25 mcg', '125%'], ['Vitamin E', '(as d-alpha tocopherol)', '15 mg', '100%'], ['Thiamin', '(as thiamine HCl)', '1.2 mg', '100%'], ['Riboflavin', '', '1.3 mg', '100%'], ['Niacin', '(as niacinamide)', '16 mg', '100%']];
const B = [['Vitamin B6', '(as pyridoxine HCl)', '1.7 mg', '100%'], ['Vitamin B12', '(as methylcobalamin)', '6 mcg', '250%'], ['Biotin', '', '30 mcg', '100%'], ['Zinc', '(as zinc picolinate)', '11 mg', '100%'], ['Selenium', '(as selenomethionine)', '55 mcg', '100%'], ['Copper', '(as copper glycinate)', '0.9 mg', '100%'], ['Manganese', '(as manganese citrate)', '2.3 mg', '100%']];
const html = `<style>body{margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif}
.p{width:1500px;border:3px solid #000;padding:14px 18px;margin:20px}
h1{font-size:54px;margin:0;font-weight:900}.s{font-size:24px;border-bottom:12px solid #000;padding-bottom:6px}
.cols{display:flex;gap:40px}.cols>div{flex:1}.h{font-size:20px;font-weight:700;display:flex;justify-content:space-between;border-bottom:5px solid #000;padding:4px 0}
table{width:100%;border-collapse:collapse;font-size:25px}td{border-bottom:1.5px solid #000;padding:7px 0}.a{text-align:right;padding-right:14px;white-space:nowrap}.d{text-align:right;width:70px}
.f{font-size:19px;border-top:10px solid #000;padding-top:6px;margin-top:6px}</style>
<div class=p><h1>Supplement Facts</h1><div class=s>Serving Size 1 Tablet<br>Servings Per Container 90</div>
<div class=cols><div><div class=h><span>Amount Per Serving</span><span>% Daily Value</span></div>${col(A)}</div>
<div><div class=h><span>Amount Per Serving</span><span>% Daily Value</span></div>${col(B)}</div></div>
<div class=f>Other ingredients: cellulose, stearic acid.</div></div>`;
const b = await pw.chromium.launch(); const p = await b.newPage({ viewport: { width: 1560, height: 800 } });
await p.setContent(html); await (await p.$('.p')).screenshot({ path: 'panel.png' }); await b.close();
