import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import * as C from '../docs/js/core.js';
import { reportPDF, _test } from '../docs/js/pdf.js';
import { demoState } from './demo.mjs';

const latin1 = b => Buffer.from(b).toString('latin1');

test('pdf: structure, xref offsets and page tree are valid', () => {
  const S = demoState(Date.parse('2026-12-18T12:00:00'));
  for (const days of [7, 30, 0]) {
    const st = C.computeStats(S, { days, now: Date.parse('2026-12-18T12:00:00') });
    const b = reportPDF(S, st, { name: 'Test Person' });
    const s = latin1(b);
    assert.ok(s.startsWith('%PDF-1.4'));
    assert.ok(s.trimEnd().endsWith('%%EOF'));
    const xref = +s.match(/startxref\n(\d+)/)[1];
    assert.equal(s.slice(xref, xref + 4), 'xref');
    const [, , count] = s.slice(xref).match(/xref\n(\d+) (\d+)/).map(Number);
    const entries = s.slice(xref).split('\n').slice(3, 3 + count - 1);
    entries.forEach((e, i) => { const off = +e.slice(0, 10); assert.equal(s.slice(off, off + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `object ${i + 1} offset`); });
    // stream lengths match
    for (const m of s.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
      const start = m.index + m[0].length, len = +m[1];
      assert.equal(s.slice(start + len, start + len + 10), '\nendstream');
    }
    const pages = +s.match(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/)[1];
    assert.ok(pages >= 1 && pages < 40, 'page count ' + pages);
    assert.ok(!/[^\x00-\xff]/.test(s));
  }
});

test('pdf: text encoding handles typography and unknown characters', () => {
  const { enc } = _test;
  assert.deepEqual(enc('a–b’c•'), [97, 150, 98, 146, 99, 149]);
  assert.deepEqual(enc('≥5 µg μg'), [62, 61, 53, 32, 181, 103, 32, 181, 103]);
  assert.deepEqual(enc('é漢'), [233, 63]);
  assert.deepEqual(enc('ﬁ'), [102]); // NFKD fallback keeps first letter
});

test('pdf: report text is extractable and has the key sections', { skip: !fs.existsSync('/usr/bin/pdftotext') }, () => {
  const now = Date.parse('2026-12-18T12:00:00');
  const S = demoState(now);
  S.logs[5].note = 'Felt jittery (after coffee) – 2nd dose';
  const st = C.computeStats(S, { days: 0, now });
  fs.writeFileSync('/tmp/supps-test.pdf', reportPDF(S, st, { name: 'Test Person' }));
  const txt = execFileSync('pdftotext', ['-layout', '/tmp/supps-test.pdf', '-']).toString();
  for (const k of ['Supplement report', 'Test Person', 'Worth reviewing', 'Supplements taken', 'Average daily intake', 'How I felt', 'Product labels', 'Daily log', 'About the numbers', 'Vitamin D3 + K2', 'Felt jittery (after coffee) – 2nd dose', 'Page 1 of'])
    assert.ok(txt.includes(k), 'missing ' + k);
  assert.match(txt, /Vitamin D \*\s+\d/);
});
