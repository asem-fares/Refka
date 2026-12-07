// Refka desk service worker. The desk must open with no internet after the first visit.
//   App files (html, css, js, config): network first with a short timeout, cache as fallback. A new deploy is
//   picked up on the next online load; the cache keeps the last good copy for offline.
//   Pinned vendor scripts, fonts and icons: cache first (they never change at the same URL).
//   Supabase calls (/auth/v1, /rest/v1) are never cached.
// Bump VERSION when the file list changes; old caches are deleted on activate.
const VERSION = 'refka-desk-v1.3.10';
const SHELL = [
  './', 'index.html', 'desk.css', 'manifest.webmanifest',
  'js/main.js', 'js/core.js', 'js/store.js', 'js/codes.js', 'js/model.js', 'js/ui.js', 'js/i18n.js', 'js/nav.js',
  'js/checkin.js', 'js/members.js', 'js/money.js', 'js/staffcode.js', 'js/needs.js',
  'js/actions.js', 'js/sales.js', 'js/insights.js', 'js/sound.js', 'js/camera.js',
  '../config.js', '../lib/api.js', '../lib/region.js', '../lib/countries.js', '../lib/brand.js',
  '../vendor/supabase.js', '../vendor/qrcode.js', '../vendor/jsQR.js',
  '../../assets/css/fonts.css', '../../assets/icons/favicon.svg', '../../assets/icons/refka-icon-192.png',
];
const PINNED = /\/(app\/vendor|assets\/fonts|assets\/icons)\//;
const NEVER = /\/(auth|rest|realtime|storage|functions)\/v1\/|\/__health/;
const TIMEOUT = 3500;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('refka-desk-') && k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

function timeout(p, ms) {
  return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });
}

async function networkFirst(req, key) {
  const c = await caches.open(VERSION);
  try {
    // A navigate request cannot be copied with options; other requests revalidate with the server.
    const res = await timeout(fetch(req.mode === 'navigate' ? req : new Request(req, { cache: 'no-cache' })), TIMEOUT);
    if (res && res.ok) { c.put(key || req, res.clone()); return res; }
    const hit = await c.match(key || req, { ignoreSearch: true });
    return hit || res;
  } catch (err) {
    const hit = await c.match(key || req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}
async function cacheFirst(req) {
  const c = await caches.open(VERSION);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok) c.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  const scope = new URL(self.registration.scope);
  if (req.mode === 'navigate') {
    if (!url.pathname.startsWith(scope.pathname)) return;
    e.respondWith(networkFirst(req, new URL('index.html', scope).href));
    return;
  }
  if (PINNED.test(url.pathname)) { e.respondWith(cacheFirst(req)); return; }
  if (/\.(js|css|webmanifest|json|svg|png)$/.test(url.pathname)) e.respondWith(networkFirst(req));
});
