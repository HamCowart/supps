/* Provider report as a PDF, built on the phone. No libraries, nothing uploaded.
   Uses the PDF standard fonts (Helvetica), so the file is small and opens anywhere. */
import * as C from './core.js';
import { medRules, ruleText } from './plan.js';
import { healthLines } from './health.js';

const { fmtNum, plural, NUTRIENTS, formWord, fmtDate, fmtClock } = C;

/* Helvetica and Helvetica-Bold advance widths (1/1000 em) for WinAnsi codes 32..255, from the Adobe AFM files. */
const FW = {
  r: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,0,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,500,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],
  b: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,0,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,556,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556],
};

/* ------------------------------------------------------------------ text encoding */
const WIN = { 0x20AC: 128, 0x201A: 130, 0x0192: 131, 0x201E: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02C6: 136, 0x2030: 137, 0x0160: 138, 0x2039: 139, 0x0152: 140, 0x017D: 142, 0x2018: 145, 0x2019: 146, 0x201C: 147, 0x201D: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x02DC: 152, 0x2122: 153, 0x0161: 154, 0x203A: 155, 0x0153: 156, 0x017E: 158, 0x0178: 159 };
const SUBS = { '≥': '>=', '≤': '<=', '≈': '~', '→': '->', '←': '<-', '−': '-', '‐': '-', '‑': '-', 'μ': 'µ', '✓': '', '✔': '', '\u2009': ' ', '\u202F': ' ', '\u200B': '' };
function code(ch) {
  const u = ch.codePointAt(0);
  if (u === 9 || u === 10 || u === 13) return 32;
  if ((u >= 32 && u < 127) || (u >= 160 && u <= 255)) return u;
  if (WIN[u]) return WIN[u];
  const d = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (d && d !== ch) { const c = d.codePointAt(0); if (c >= 32 && c < 127) return c; }
  return 63;
}
function enc(str) {
  const out = [];
  for (const ch of String(str ?? '')) {
    const s = SUBS[ch];
    if (s != null) { for (const c of s) out.push(code(c)); } else out.push(code(ch));
  }
  return out;
}
const cw = (c, bold) => (bold ? FW.b : FW.r)[c - 32] || 556;
const widthOf = (codes, size, bold) => { let w = 0; for (const c of codes) w += cw(c, bold); return w * size / 1000; };
const lit = codes => '(' + codes.map(c => (c === 40 || c === 41 || c === 92) ? '\\' + String.fromCharCode(c)
  : (c < 32 || c > 126) ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c)).join('') + ')';
const n = v => String(Math.round(v * 100) / 100);
// Document-info strings use UTF-16BE (not WinAnsi).
const u16 = str => '<FEFF' + [...String(str)].map(ch => { const c = ch.codePointAt(0); return c > 0xFFFF ? '' : c.toString(16).padStart(4, '0').toUpperCase(); }).join('') + '>';
const rgb = hex => { const h = hex.replace('#', ''); return [0, 2, 4].map(i => n(parseInt(h.slice(i, i + 2), 16) / 255)).join(' '); };

/* ------------------------------------------------------------------ page geometry & palette */
const PW = 612, PH = 792, M = 40, TOP = 40, BOTTOM = 44, CW = PW - 2 * M;
const INK = '#1c1c1e', MUTED = '#6b6b72', FAINT = '#9b9ba2', LINE = '#dcdce1', FILL = '#f3f3f6', ACC = '#0b8a7e', ACC_SOFT = '#e4f4f1', WARN = '#9a5200', WARN_SOFT = '#fff2df', BAD = '#c0392b';

class Doc {
  constructor() { this.pages = []; this.newPage(); }
  newPage() { this.ops = []; this.pages.push(this.ops); this.y = TOP; if (this.onPage) this.onPage(); }
  room(h) { if (this.y + h > PH - BOTTOM) { this.newPage(); return false; } return true; }
  // y = baseline (from top)
  text(x, y, str, { size = 9, bold = false, color = INK, align = 'left', maxW = 0 } = {}) {
    let codes = enc(str);
    if (maxW && widthOf(codes, size, bold) > maxW) {
      const ell = widthOf([133], size, bold);
      while (codes.length && widthOf(codes, size, bold) + ell > maxW) codes.pop();
      codes = [...codes, 133];
    }
    const w = widthOf(codes, size, bold);
    const xx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(color)} rg ${n(xx)} ${n(PH - y)} Td ${lit(codes)} Tj ET`);
    return w;
  }
  width(str, size = 9, bold = false) { return widthOf(enc(str), size, bold); }
  wrap(str, maxW, size = 9, bold = false) {
    const lines = [];
    for (const para of String(str ?? '').split('\n')) {
      const words = para.split(/ +/);
      let cur = '';
      for (let w of words) {
        const t = cur ? cur + ' ' + w : w;
        if (this.width(t, size, bold) <= maxW) { cur = t; continue; }
        if (cur) lines.push(cur);
        while (this.width(w, size, bold) > maxW) { // break very long words
          let k = w.length - 1;
          while (k > 1 && this.width(w.slice(0, k), size, bold) > maxW) k--;
          lines.push(w.slice(0, k)); w = w.slice(k);
        }
        cur = w;
      }
      lines.push(cur);
    }
    return lines;
  }
  rect(x, y, w, h, fill, r = 0) {
    const X = x, Y = PH - y - h;
    if (!r) { this.ops.push(`${rgb(fill)} rg ${n(X)} ${n(Y)} ${n(w)} ${n(h)} re f`); return; }
    r = Math.min(r, w / 2, h / 2); const k = 0.5523 * r;
    this.ops.push(`${rgb(fill)} rg ${n(X + r)} ${n(Y)} m ${n(X + w - r)} ${n(Y)} l ${n(X + w - r + k)} ${n(Y)} ${n(X + w)} ${n(Y + r - k)} ${n(X + w)} ${n(Y + r)} c ${n(X + w)} ${n(Y + h - r)} l ${n(X + w)} ${n(Y + h - r + k)} ${n(X + w - r + k)} ${n(Y + h)} ${n(X + w - r)} ${n(Y + h)} c ${n(X + r)} ${n(Y + h)} l ${n(X + r - k)} ${n(Y + h)} ${n(X)} ${n(Y + h - r + k)} ${n(X)} ${n(Y + h - r)} c ${n(X)} ${n(Y + r)} l ${n(X)} ${n(Y + r - k)} ${n(X + r - k)} ${n(Y)} ${n(X + r)} ${n(Y)} c f`);
  }
  line(x1, y1, x2, y2, color = LINE, w = 0.6, dash = '') {
    this.ops.push(`${dash ? `[${dash}] 0 d ` : ''}${n(w)} w ${rgb(color)} RG ${n(x1)} ${n(PH - y1)} m ${n(x2)} ${n(PH - y2)} l S${dash ? ' [] 0 d' : ''}`);
  }
  poly(pts, color = ACC, w = 1.2) {
    if (pts.length < 2) return;
    this.ops.push(`${n(w)} w 1 J 1 j ${rgb(color)} RG ${pts.map(([x, y], i) => `${n(x)} ${n(PH - y)} ${i ? 'l' : 'm'}`).join(' ')} S`);
  }
  dot(x, y, r, color) { this.rect(x - r, y - r, 2 * r, 2 * r, color, r); }
  bytes(title) {
    const objs = [null, null, null, null, null], kids = [];
    const add = s => { objs.push(s); return objs.length; };
    for (const ops of this.pages) {
      const content = ops.join('\n');
      const cn = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cn} 0 R >>`));
    }
    const d = new Date(), p2 = v => String(v).padStart(2, '0');
    objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[1] = `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    objs[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    objs[4] = `<< /Title ${u16(title)} /Creator (Supps) /Producer (Supps) /CreationDate (D:${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}) >>`;
    let s = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = s.length;
    s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
    s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255;
    return b;
  }
}

/* ------------------------------------------------------------------ building blocks */
function heading(doc, title, note) {
  doc.room(40);
  doc.y += 16;
  doc.text(M, doc.y, title, { size: 12.5, bold: true });
  if (note) doc.text(PW - M, doc.y, note, { size: 8, color: MUTED, align: 'right' });
  doc.y += 6;
  doc.line(M, doc.y, PW - M, doc.y, INK, 0.8);
  doc.y += 4;
}
function para(doc, str, { size = 8.5, color = MUTED, bold = false, indent = 0, gap = 2 } = {}) {
  const lh = size * 1.3;
  for (const l of doc.wrap(str, CW - indent, size, bold)) {
    doc.room(lh);
    doc.y += lh;
    doc.text(M + indent, doc.y - lh * 0.25, l, { size, color, bold });
  }
  doc.y += gap;
}
function bullets(doc, items, { size = 9, color = INK } = {}) {
  const lh = size * 1.32;
  for (const it of items) {
    const lines = doc.wrap(it, CW - 14, size);
    doc.room(lh * lines.length + 2);
    lines.forEach((l, i) => {
      doc.y += lh;
      if (!i) doc.dot(M + 4, doc.y - size * 0.35 - lh * 0.25, 1.4, color);
      doc.text(M + 12, doc.y - lh * 0.25, l, { size, color });
    });
    doc.y += 2;
  }
}
/* cols: [{ h, w, align }]; rows: [{ cells: [cell], fill }]; cell = string | { t, b, c, sub, bar: { pct, warn } } */
function table(doc, cols, rows, { size = 8.6, head = true } = {}) {
  const lh = size * 1.28, sub = size * 0.86, slh = sub * 1.25, padY = 4.2, padX = 5;
  const xs = []; let x = M;
  for (const c of cols) { xs.push(x); x += c.w; }
  const drawHead = () => {
    if (!head) return;
    doc.rect(M, doc.y, CW, 16, FILL, 3);
    cols.forEach((c, i) => doc.text(c.align === 'right' ? xs[i] + c.w - padX : xs[i] + padX, doc.y + 10.8, c.h, { size: 7.4, bold: true, color: MUTED, align: c.align === 'right' ? 'right' : 'left', maxW: c.w - padX * 2 }));
    doc.y += 17;
  };
  drawHead();
  for (const r of rows) {
    const cells = r.cells.map((cell, i) => {
      const o = typeof cell === 'object' && cell ? cell : { t: cell };
      const w = cols[i].w - padX * 2 - (o.bar ? 40 : 0);
      if (o.spark) return { ...o, lines: [], subs: [] };
      return { ...o, lines: o.t == null || o.t === '' ? [] : doc.wrap(String(o.t), w, size, !!o.b), subs: o.sub ? doc.wrap(o.sub, cols[i].w - padX * 2, sub) : [] };
    });
    const h = Math.max(...cells.map(c => c.lines.length * lh + c.subs.length * slh), lh) + padY * 2;
    if (doc.y + h > PH - BOTTOM) { doc.newPage(); drawHead(); }
    if (r.fill) doc.rect(M, doc.y, CW, h, r.fill, 2);
    cells.forEach((c, i) => {
      const col = cols[i], right = col.align === 'right';
      let yy = doc.y + padY;
      if (c.spark) {
        const vals = c.spark, NN = Math.max(1, vals.length - 1), x0 = xs[i] + padX, w0 = col.w - padX * 2, y0 = doc.y + padY + 1, h0 = h - padY * 2 - 2;
        doc.line(x0, y0 + h0, x0 + w0, y0 + h0, LINE, 0.4);
        const pts = []; vals.forEach((v, j) => { if (v != null) pts.push([x0 + j / NN * w0, y0 + h0 - (v - 1) / 4 * h0]); });
        if (pts.length > 1) doc.poly(pts, ACC, 0.9); else if (pts.length) doc.dot(pts[0][0], pts[0][1], 1.4, ACC);
      }
      if (c.bar) {
        const bw = 34, bx = xs[i] + padX, by = yy + lh / 2 - 2.5, pct = Math.max(0, c.bar.pct || 0);
        doc.rect(bx, by, bw, 5, '#e6e6ea', 2.5);
        if (pct > 0) doc.rect(bx, by, Math.max(2.5, Math.min(1, pct / 200) * bw), 5, c.bar.warn ? WARN : ACC, 2.5);
        doc.line(bx + bw / 2, by - 1.5, bx + bw / 2, by + 6.5, INK, 0.5);
      }
      for (const l of c.lines) { yy += lh; doc.text(right ? xs[i] + col.w - padX : xs[i] + padX + (c.bar ? 40 : 0), yy - lh * 0.24, l, { size, bold: !!c.b, color: c.c || INK, align: right ? 'right' : 'left' }); }
      for (const l of c.subs) { yy += slh; doc.text(right ? xs[i] + col.w - padX : xs[i] + padX, yy - slh * 0.22, l, { size: sub, color: MUTED, align: right ? 'right' : 'left' }); }
    });
    doc.y += h;
    if (!r.fill) doc.line(M, doc.y, PW - M, doc.y, LINE, 0.5);
  }
}

/* ------------------------------------------------------------------ the report */
export function reportPDF(S, st, { name = '' } = {}) {
  const doc = new Doc();
  const range = `${fmtDate(st.from)} – ${fmtDate(st.to)}`;
  const dates = C.regimenDates(S);
  const sName = sid => (st.byId.get(sid) || {}).name || 'Removed item';
  doc.onPage = () => {
    doc.text(M, 26, `Supplement report${name ? ' · ' + name : ''}`, { size: 7.5, color: FAINT, maxW: CW * 0.6 });
    doc.text(PW - M, 26, range, { size: 7.5, color: FAINT, align: 'right' });
    doc.y = 40;
  };
  doc.ops.length = 0;

  /* title */
  doc.y = 52;
  doc.text(M, doc.y, 'Supplement report', { size: 21, bold: true });
  doc.text(PW - M, doc.y, `Created ${fmtDate(Date.now())}`, { size: 8.5, color: MUTED, align: 'right' });
  doc.y += 18;
  doc.text(M, doc.y, `${name ? name + '  ·  ' : ''}${range}  (${plural(st.N, 'day')})`, { size: 11, color: INK, maxW: CW });
  doc.y += 6;
  para(doc, 'Self-recorded with the Supps app. Ingredient amounts come from product labels as entered by the person; they are not verified. Amounts and averages cover supplements only, not food or medications.', { size: 8, color: MUTED });

  /* key numbers */
  const inUse = st.supps.filter(su => st.byId.get(su.sid));
  const totalUnits = st.unitsPerDay.reduce((a, b) => a + b, 0);
  const kpis = [
    ['Days with supplements', `${st.daysLogged} of ${st.N}`, `${Math.round(st.daysLogged / Math.max(1, st.N) * 100)}% of days`],
    ['Taken per day', fmtNum(totalUnits / Math.max(1, st.N), 1), 'pills, capsules or scoops (avg)'],
    ['Products taken', String(inUse.length), `${plural(st.logs.length, 'log entry', 'log entries')}`],
    ['Wellbeing check-ins', String(st.checks.length), st.checks.length ? 'self-rated, 1 to 5' : 'none in this period'],
  ];
  doc.y += 6;
  const kw = (CW - 3 * 8) / 4;
  kpis.forEach(([l, v, s], i) => {
    const x = M + i * (kw + 8);
    doc.rect(x, doc.y, kw, 50, FILL, 6);
    doc.text(x + 9, doc.y + 14, l, { size: 7.6, color: MUTED, bold: true, maxW: kw - 14 });
    doc.text(x + 9, doc.y + 31, v, { size: 15, bold: true });
    doc.text(x + 9, doc.y + 43, s, { size: 7.2, color: MUTED, maxW: kw - 14 });
  });
  doc.y += 58;

  /* units per day chart */
  if (st.N > 1) {
    const ch = 40, max = Math.max(...st.unitsPerDay, 1), N = st.N, gap = N > 120 ? 0 : N > 45 ? 0.5 : 1.2;
    const bw = (CW - gap * (N - 1)) / N;
    doc.room(ch + 26);
    doc.text(M, doc.y + 8, 'Pills, capsules or scoops taken each day', { size: 7.6, bold: true, color: MUTED });
    doc.text(PW - M, doc.y + 8, `max ${fmtNum(max)}`, { size: 7, color: FAINT, align: 'right' });
    const base = doc.y + 14 + ch;
    st.unitsPerDay.forEach((v, i) => { if (v > 0) doc.rect(M + i * (bw + gap), base - v / max * ch, Math.max(0.4, bw), v / max * ch, ACC); });
    doc.line(M, base + 0.5, PW - M, base + 0.5, LINE, 0.6);
    doc.text(M, base + 9, fmtDate(st.from, { year: false }), { size: 6.8, color: FAINT });
    doc.text(PW - M, base + 9, fmtDate(st.to, { year: false }), { size: 6.8, color: FAINT, align: 'right' });
    doc.y = base + 12;
  }

  /* worth reviewing */
  const ins = C.insights(S, st);
  if (ins.length) {
    const items = ins.map(i => i.text);
    const lines = items.reduce((a, t) => a + doc.wrap(t, CW - 34, 8.8).length, 0);
    const h = 26 + lines * 11.6 + items.length * 2;
    doc.room(h + 10);
    doc.y += 8;
    doc.rect(M, doc.y, CW, h, WARN_SOFT, 6);
    doc.text(M + 12, doc.y + 16, 'Worth reviewing with a healthcare provider', { size: 9.5, bold: true, color: WARN });
    let yy = doc.y + 22;
    for (const t of items) {
      const ls = doc.wrap(t, CW - 34, 8.8);
      ls.forEach((l, i) => { yy += 11.6; if (!i) doc.dot(M + 16, yy - 3.4, 1.4, WARN); doc.text(M + 23, yy, l, { size: 8.8 }); });
      yy += 2;
    }
    doc.y += h;
  }

  /* what I take */
  heading(doc, 'Supplements taken', 'in this period');
  table(doc, [
    { h: 'Supplement', w: 182 }, { h: 'Serving', w: 66 }, { h: 'Usual amount', w: 74 }, { h: 'Days taken', w: 76 }, { h: 'Usual time', w: 64 }, { h: 'First logged', w: 70 },
  ], inUse.map(su => {
    const s = st.byId.get(su.sid), dt = dates.get(su.sid);
    const ss = +s.servingSize > 0 ? +s.servingSize : 1;
    const tpd = su.timesPerDay >= 1.5 ? `, ${fmtNum(su.timesPerDay, 1)}×/day` : '';
    return { cells: [
      { t: s.name, b: true, sub: [s.brand, s.archived ? 'no longer taking' : ''].filter(Boolean).join(' · ') },
      `${fmtNum(ss)} ${formWord(s.form, ss)}`,
      { t: `${fmtNum(su.avgOnDays, 1)} ${formWord(s.form, su.avgOnDays)}`, sub: 'on days taken' },
      `${su.daysTaken} of ${st.N} (${Math.round(su.adherence * 100)}%)`,
      su.typicalMin != null ? fmtClock(Math.round(su.typicalMin / 15) * 15) + tpd : '',
      dt ? fmtDate(dt.first) : '',
    ] };
  }));
  const notTaken = S.supps.filter(s => !s.archived && !inUse.some(su => su.sid === s.id));
  if (notTaken.length) para(doc, `Also on file but not taken in this period: ${notTaken.map(s => s.name).join(', ')}.`, { size: 8, gap: 0 });

  const mr = C.medReport(S, st);
  if (mr.length) {
    heading(doc, 'Medications', 'as listed and logged by the person');
    table(doc, [{ h: 'Medication', w: 200 }, { h: 'Usual amount', w: 90 }, { h: 'Usual times', w: 120 }, { h: 'Days logged', w: 122 }],
      mr.map(({ m, u, usual, times }) => ({ cells: [{ t: m.name, b: true, sub: [m.strength, m.archived ? 'no longer taking' : '', m.notes].filter(Boolean).join(' · ') }, usual, times || { t: 'not set', c: FAINT }, u ? `${u.daysTaken} of ${st.N} (${plural(u.doses, 'dose')})` : { t: 'not logged', c: FAINT }] })));
    doc.y += 4;
  }
  const rules = medRules(S);
  if (rules.length) bullets(doc, rules.map(x => `${x.med.name} and ${C.joinNames(x.keys.map(k => k.toLowerCase().replace(/^vitamin (.)/, (_, l) => 'vitamin ' + l.toUpperCase())))} (${x.supps.map(s => s.name).join(', ')}): ${ruleText(x.rule)} Source: ${x.rule.src[0]}.`), { size: 8.2 });

  /* intake */
  heading(doc, 'Average daily intake from supplements', 'food not included');
  const flagged = new Set();
  table(doc, [
    { h: 'Ingredient', w: 168 }, { h: 'Avg per day', w: 72, align: 'right' }, { h: 'On days taken', w: 72, align: 'right' },
    { h: '% Daily Value', w: 86 }, { h: 'Upper limit', w: 70, align: 'right' }, { h: 'Days over', w: 64, align: 'right' },
  ], st.ings.map(i => {
    const r = NUTRIENTS[i.key];
    if (r && r.ulNote) flagged.add(i.key);
    const srcs = i.sources.length > 1 ? 'from ' + i.sources.map(x => `${sName(x.sid)} ${Math.round(x.pct)}%`).join(', ') : '';
    return {
      fill: i.overUL ? WARN_SOFT : null,
      cells: [
        { t: i.key + (r && r.ulNote ? ' *' : ''), b: true, sub: srcs },
        C.fmtAmount(i.avg, i.unit),
        C.fmtAmount(i.avgTaken, i.unit),
        i.dvPct != null ? { t: `${fmtNum(i.dvPct, 0)}%`, bar: { pct: i.dvPct, warn: i.overUL } } : { t: '–', c: FAINT },
        r && r.ul && i.fam === 'mass' ? `${fmtNum(r.ul)} ${r.unit}` : { t: r && i.fam === 'mass' ? 'not set' : '–', c: FAINT },
        i.ulPct != null ? { t: i.ulDays ? `${i.ulDays} of ${st.N}` : '0', b: !!i.ulDays, c: i.ulDays ? WARN : INK } : { t: '–', c: FAINT },
      ],
    };
  }));
  doc.y += 4;
  para(doc, 'Avg per day = total over the period divided by every day in it. On days taken = average on days with any intake. % Daily Value bars: the tick marks 100%, a full bar is 200% or more. Days over = days the daily total was above the adult upper limit (UL).', { size: 7.6 });
  for (const k of flagged) para(doc, `* ${k}: ${NUTRIENTS[k].ulNote}`, { size: 7.6, gap: 0 });

  /* how I felt */
  if (st.checks.length) {
    heading(doc, 'How I felt', 'self-rated, 1 = poor, 5 = great');
    const rows = [];
    for (const m of C.metricsOf(S)) {
      const xs = st.checks.filter(c => c[m.k]).map(c => c[m.k]);
      if (!xs.length) continue;
      rows.push({ m, avg: xs.reduce((a, b) => a + b, 0) / xs.length, n: xs.length, daily: C.dailyMetric(st.checks, st.days, m.k) });
    }
    table(doc, [{ h: 'Measure', w: 150 }, { h: 'Average', w: 70, align: 'right' }, { h: 'Ratings', w: 70, align: 'right' }, { h: '', w: 24 }, { h: 'Day by day (higher = better' + (rows.some(r => r.m.low) ? ', except pain-type measures)' : ')'), w: CW - 314 }],
      rows.map(r => ({ cells: [{ t: r.m.l, b: true, sub: r.m.low ? '1 = none, 5 = severe' : '' }, fmtNum(r.avg, 1), String(r.n), '', { spark: r.daily }] })));
    const cmp = C.compareMetrics(S, st, 5).filter(x => Math.abs(x.d) >= 0.4).slice(0, 5);
    if (cmp.length) {
      doc.y += 8;
      para(doc, 'Patterns in the ratings', { size: 9, bold: true, color: INK, gap: 0 });
      bullets(doc, cmp.map(x => x.type === 'with'
        ? `${x.metric.l} averaged ${fmtNum(x.a, 1)} on days with ${x.name} vs ${fmtNum(x.b, 1)} on days without (${x.na} vs ${x.nb} days).`
        : `${x.metric.l} averaged ${fmtNum(x.a, 1)} in the 3 weeks after starting ${x.name} on ${fmtDate(x.since)} vs ${fmtNum(x.b, 1)} in the 3 weeks before.`), { size: 8.6 });
      para(doc, 'These are simple averages of self-ratings. They can reflect chance or other changes and do not show cause and effect.', { size: 7.6 });
    }
  }

  /* symptoms, lab results, trials */
  const more = healthLines(S, st);
  for (const [title, lines, note] of [
    ['Symptoms', more.symptoms, ''], ['Lab results', more.labs, 'Typed in by the person, with the ranges printed on their reports. The latest 4 per test.'],
    ['One-change trials', more.trials, 'Averages before and during each change. They can reflect chance or other changes and do not show cause and effect.'],
  ]) if (lines.length) { heading(doc, title); bullets(doc, lines, { size: 8.8 }); if (note) para(doc, note, { size: 7.6 }); }

  /* notes */
  const notes = [
    ...st.logs.filter(l => l.note).map(l => ({ ts: l.ts, t: l.note, k: 'Log' })),
    ...st.checks.filter(c => c.note).map(c => ({ ts: c.ts, t: c.note, k: 'Check-in' })),
  ].sort((a, b) => a.ts - b.ts);
  if (notes.length) {
    heading(doc, 'Notes');
    table(doc, [{ h: 'When', w: 120 }, { h: 'Note', w: CW - 120 }],
      notes.map(x => ({ cells: [{ t: `${fmtDate(x.ts)}, ${fmtClock(C.minutesOfDay(x.ts))}`, sub: x.k }, x.t] })));
  }

  /* product details */
  heading(doc, 'Product labels', 'amounts per serving, as entered');
  for (const su of inUse) {
    const s = st.byId.get(su.sid), ss = +s.servingSize > 0 ? +s.servingSize : 1;
    const ings = C.ingList(s);
    const lines = ings.map(i => `${i.name}  ${fmtNum(+i.amount)} ${C.normUnit(i.unit)}`);
    const half = Math.ceil(lines.length / 2), colW = CW / 2 - 8;
    const wrapped = [lines.slice(0, half), lines.slice(half)].map(col => col.map(l => doc.wrap(l, colW - 8, 8)));
    const h = 18 + Math.max(...wrapped.map(col => col.reduce((a, w) => a + w.length * 10.2, 0)), 10.2) + 6;
    doc.room(h);
    doc.y += 13;
    doc.text(M, doc.y, s.name, { size: 9.4, bold: true });
    const meta = [s.brand, `serving: ${fmtNum(ss)} ${formWord(s.form, ss)}`, s.past && s.past.length ? 'formula changed during use' : ''].filter(Boolean).join(' · ');
    doc.text(M + doc.width(s.name, 9.4, true) + 8, doc.y, meta, { size: 8, color: MUTED, maxW: CW - doc.width(s.name, 9.4, true) - 8 });
    const y0 = doc.y + 3;
    wrapped.forEach((col, ci) => {
      let yy = y0;
      for (const w of col) w.forEach((l, li) => { yy += 10.2; doc.text(M + ci * (CW / 2) + (li ? 14 : 6), yy, l, { size: 8, color: INK }); });
    });
    if (!lines.length) doc.text(M + 6, y0 + 10.2, 'No ingredients entered', { size: 8, color: FAINT });
    doc.y = y0 + Math.max(...wrapped.map(col => col.reduce((a, w) => a + w.length * 10.2, 0)), 10.2) + 4;
    if (s.notes) para(doc, `Note: ${s.notes}`, { size: 8, indent: 6, gap: 0 });
  }

  /* full log, one row per day */
  heading(doc, 'Daily log', plural(st.logs.length, 'entry', 'entries'));
  const byDay = new Map();
  for (const l of st.logs) { const k = C.dayKey(l.ts); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(l); }
  table(doc, [{ h: 'Date', w: 84 }, { h: 'Taken', w: CW - 84 }], [...byDay.entries()].map(([k, ls]) => ({
    cells: [
      { t: fmtDate(C.parseDayKey(k)), b: true, sub: new Date(C.parseDayKey(k)).toLocaleDateString('en-US', { weekday: 'short' }) },
      { t: ls.map(l => `${fmtClock(C.minutesOfDay(l.ts))}: ${l.items.map(it => `${sName(it.s)}${it.q !== 1 ? ' ×' + fmtNum(it.q) : ''}`).join(', ')}${l.note ? ` (${l.note})` : ''}`).join('\n') },
    ],
  })), { size: 8.2 });

  /* references */
  heading(doc, 'About the numbers');
  para(doc, `${C.REF_SOURCE} Vitamin amounts in IU were converted: vitamin D 40 IU = 1 mcg; vitamin A 1 IU = 0.3 mcg RAE; vitamin E 1 IU = 0.67 mg (natural) or 0.45 mg (synthetic, dl-). Folic acid is counted as 1.7 mcg DFE per mcg. Reference values are general adult values, not personal targets.`, { size: 8 });

  /* footers */
  const total = doc.pages.length;
  doc.pages.forEach((ops, i) => {
    doc.ops = ops;
    doc.line(M, PH - 30, PW - M, PH - 30, LINE, 0.5);
    doc.text(M, PH - 19, 'Made with Supps. For discussion with a healthcare provider; not medical advice.', { size: 7, color: FAINT });
    doc.text(PW - M, PH - 19, `Page ${i + 1} of ${total}`, { size: 7, color: FAINT, align: 'right' });
  });
  return doc.bytes(`Supplement report ${range}`);
}

export const _test = { enc, widthOf, Doc };
