// Refka member app + staff clock: service worker. Keeps the app shell so the app opens fast and opens at all
// without internet (data still needs the internet; the app shows an offline banner).
// Only the member app's own files are handled. Everything else (the API, /app/owner/, /app/desk/) goes straight
// to the network untouched, so this worker never changes how the other apps behave.
const VERSION = 'rf-member-v1.1.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'config.js', 'lib/api.js',
  'm/app.css', 'm/app.js', 'm/core.js', 'm/ui.js', 'm/i18n.js', 'm/entry.js', 'm/home.js', 'm/social.js', 'm/me.js',
  'm/pwa.js', 'm/onboard.js', 'm/gym.js', 'm/train.js', 'm/staff.js', 'm/exercises.js',
  'clock/', 'clock/index.html', 'clock/clock.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-180.png',
  'vendor/supabase.js', 'vendor/qrcode.js',
  '../assets/css/fonts.css',
];
const BASE = new URL('./', self.location).pathname;               // "/app/"
const MINE = [/^m\//, /^clock\//, /^vendor\//, /^icons\//, /^lib\/api\.js$/, /^config\.js$/, /^manifest\.webmanifest$/, /^index\.html$/, /^$/];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('rf-member-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

function mine(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/assets/fonts/') || url.pathname === '/assets/css/fonts.css') return true;
  if (!url.pathname.startsWith(BASE)) return false;
  const rel = url.pathname.slice(BASE.length);
  return MINE.some(r => r.test(rel));
}
// Pages: network first (fresh code when online), the cached shell when offline or the network hangs.
async function page(req) {
  const c = await caches.open(VERSION);
  const url = new URL(req.url);
  const key = url.pathname.startsWith(BASE + 'clock/') ? BASE + 'clock/index.html' : BASE + 'index.html';
  try {
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(req, { signal: ctl.signal });
    clearTimeout(tm);
    if (res.ok) c.put(key, res.clone());
    return res;
  } catch (e) {
    const hit = await c.match(key);
    if (hit) return hit;
    throw e;
  }
}
// Files: from the cache at once, refreshed in the background for the next open.
async function asset(req, ev) {
  const c = await caches.open(VERSION);
  const hit = await c.match(req, { ignoreSearch: true });
  const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; });
  if (hit) { ev.waitUntil(net.catch(() => null)); return hit; }
  return net;
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!mine(url)) return;
  if (req.mode === 'navigate') return e.respondWith(page(req));
  e.respondWith(asset(req, e));
});
