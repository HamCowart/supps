/* Offline support. The app shell is cached per version; the label reader (ocr/) is cached on first use.
   Keep VERSION equal to APP_VERSION in js/core.js, BUILD in js/app.js and every ?v= in index.html: an update
   installs only when the files it downloaded say so. */
const VERSION = '2.8.0';
const SHELL_CACHE = 'supps-shell-' + VERSION;
const OCR_CACHE = 'supps-ocr-7.0.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/core.js', 'js/ui.js', 'js/store.js', 'js/ocr.js', 'js/prep.js', 'js/plan.js', 'js/health.js', 'js/pages.js', 'js/pdf.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

/* Install all app files together, fresh, and only if they are all from this version. Each file is fetched with
   ?v=VERSION, which no browser or CDN cache has seen, so a CDN still serving some old files right after an update
   can't mix two versions (new ocr.js with an old core.js fails to load). If anything is off the install fails,
   the current version keeps running, and the browser tries again on a later visit. */
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const got = await Promise.all(SHELL.map(async u => {
      const res = await fetch(new Request(`${u}?v=${VERSION}`, { cache: 'reload' }));
      if (!res.ok) throw new Error(`${u}: HTTP ${res.status}`);
      // Stored under the plain URL as a fresh Response, so it keeps no trace of the ?v= address.
      return [u, new Response(await res.blob(), { headers: { 'Content-Type': res.headers.get('Content-Type') || '' } })];
    }));
    const text = u => got.find(([f]) => f === u)[1].clone().text();
    if (!(await text('js/core.js')).includes(`APP_VERSION = '${VERSION}'`)) throw new Error('js/core.js is from another version');
    if (!(await text('js/app.js')).includes(`BUILD = '${VERSION}'`)) throw new Error('js/app.js is from another version');
    const vs = (await text('index.html')).match(/\?v=[\w.]+/g) || [];
    if (!vs.length || vs.some(v => v !== '?v=' + VERSION)) throw new Error('index.html is from another version');
    const c = await caches.open(SHELL_CACHE);
    await Promise.all(got.map(([u, res]) => c.put(u, res)));
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL_CACHE && k !== OCR_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const scope = new URL(self.registration.scope);
  const path = url.pathname.slice(scope.pathname.length);

  if (req.mode === 'navigate') {
    e.respondWith(caches.open(SHELL_CACHE).then(c => c.match('index.html')).then(r => r || fetch(req)));
    return;
  }
  if (path.startsWith('ocr/')) {
    e.respondWith(caches.open(OCR_CACHE).then(async c => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // App files come only from this version's own cache (never from another version's), whatever ?v= they carry.
  e.respondWith(caches.open(SHELL_CACHE).then(c => c.match(req, { ignoreSearch: true })).then(r => r || fetch(req)));
});
