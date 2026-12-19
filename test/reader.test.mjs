/* The label reader's error reporting, and the version check the service worker relies on. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { APP_VERSION } from '../docs/js/core.js';
import { ReadError, describe } from '../docs/js/ocr.js';

test('one version everywhere: sw.js, core.js, app.js and every ?v= in index.html (else updates never install)', () => {
  const read = f => fs.readFileSync(new URL('../docs/' + f, import.meta.url), 'utf8');
  const V = read('sw.js').match(/const VERSION = '([^']+)'/)[1];
  assert.equal(V, APP_VERSION);
  // the install step looks for exactly these texts
  assert.ok(read('js/core.js').includes(`APP_VERSION = '${V}'`));
  assert.ok(read('js/app.js').includes(`const BUILD = '${V}'`));
  const html = read('index.html');
  const vs = html.match(/\?v=[\w.]+/g) || [];
  assert.ok(vs.length >= 10, 'versioned addresses in index.html');
  assert.deepEqual([...new Set(vs)], ['?v=' + V]);
  // every app module gets a versioned address through the import map, which comes before any module loads
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  for (const f of fs.readdirSync(new URL('../docs/js/', import.meta.url)).filter(f => f.endsWith('.js'))) assert.equal(map['./js/' + f], `./js/${f}?v=${V}`, f);
  assert.ok(html.includes(`<script type="module" src="js/app.js?v=${V}">`));
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('rel="modulepreload"'));
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
});

test('every file the service worker installs exists', () => {
  const sw = fs.readFileSync(new URL('../docs/sw.js', import.meta.url), 'utf8');
  const list = JSON.parse(sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  for (const f of list) assert.ok(fs.existsSync(new URL('../docs/' + (f === './' ? 'index.html' : f), import.meta.url)), f);
});

test('reader errors say which step failed, in plain words', () => {
  const e = new ReadError('engine', "NetworkError: Failed to execute 'importScripts'");
  assert.equal(e.step, 'engine');
  assert.match(e.message, /couldn’t start on this phone/);
  assert.match(e.detail, /importScripts/);
  assert.match(new ReadError('photo', 'x').message, /photo couldn’t be opened/);
  assert.match(new ReadError('offline', 'x').message, /needs internet the first time/);
  assert.match(new ReadError('nonsense', 'x').message, /stopped on this photo/);
});

test('running out of memory is reported as memory, whatever step it hit', () => {
  for (const d of ['RuntimeError: Aborted(OOM)', 'RangeError: Out of memory', 'Cannot enlarge memory arrays to size 2147549184 bytes (OOM)', 'RangeError: Array buffer allocation failed']) {
    const e = new ReadError('reading', d);
    assert.equal(e.step, 'memory', d);
    assert.match(e.message, /low on memory/);
  }
  assert.equal(new ReadError('photo', 'Out of memory').step, 'photo'); // a photo that won't open is still about the photo
});

test('describe keeps detail from strings, events and errors (with where a bug happened)', () => {
  assert.equal(describe('NetworkError: Load failed'), 'NetworkError: Load failed');
  assert.equal(describe({ type: 'error' }), 'error event');
  assert.equal(describe(null), 'no detail');
  assert.equal(describe(new ReadError('engine', 'inner')), 'inner');
  let bug; try { null.x; } catch (e) { bug = e; }
  assert.match(describe(bug), /^TypeError: .* at .*reader\.test\.mjs:\d+:\d+/);
  const safari = Object.assign(new TypeError("undefined is not an object (evaluating 'a.b')"), { stack: 'frontIdeas@https://hamcowart.github.io/supps/js/core.js:990:31\nreadFront@https://hamcowart.github.io/supps/js/ocr.js:360:40' });
  assert.equal(describe(safari), "TypeError: undefined is not an object (evaluating 'a.b') at frontIdeas@core.js:990:31 < readFront@ocr.js:360:40");
  assert.ok(describe('x'.repeat(1000)).length <= 400);
});
