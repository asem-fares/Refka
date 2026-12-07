// Refka member app + staff clock: service worker. Keeps the app shell so the app opens fast and opens at all
// without internet (data still needs the internet; the app shows an offline banner).
// Only the member app's own files are handled. Everything else (the API, /app/owner/, /app/desk/) goes straight
// to the network untouched, so this worker never changes how the other apps behave.
const VERSION = 'rf-member-v1.3.2';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'config.js', 'lib/api.js', 'lib/region.js', 'lib/countries.js', 'lib/brand.js',
  'm/app.css', 'm/app.js', 'm/core.js', 'm/ui.js', 'm/i18n.js', 'm/entry.js', 'm/home.js', 'm/social.js', 'm/me.js',
  'm/pwa.js', 'm/notify.js', 'm/onboard.js', 'm/gym.js', 'm/train.js', 'm/staff.js', 'm/exercises.js',
  'clock/', 'clock/index.html', 'clock/clock.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-180.png',
  'vendor/supabase.js', 'vendor/qrcode.js',
  '../assets/css/fonts.css',
];
const BASE = new URL('./', self.location).pathname;               // "/app/"
const MINE = [/^m\//, /^clock\//, /^vendor\//, /^icons\//, /^lib\/(api|region|countries|brand)\.js$/, /^config\.js$/, /^manifest\.webmanifest$/, /^index\.html$/, /^$/];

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

// ---------------------------------------------------------------- member notices (CONTRACT-v1.3 2.7)
// Payload from the push-send function: {title, body, url, icon, tag, id, lang}. The title is the gym's name.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  const lang = d.lang === 'en' ? 'en' : d.lang === 'ar' ? 'ar' : undefined;
  const icon = typeof d.icon === 'string' && /^(https:\/\/|\/)/.test(d.icon) ? d.icon : BASE + 'icons/icon-192.png';
  const url = typeof d.url === 'string' && d.url ? d.url : BASE + (d.id ? '#n=' + d.id : '');
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || 'Refka', {
      body: d.body || '', icon, badge: BASE + 'icons/icon-192.png', tag: d.tag || d.kind || 'rf', renotify: !!d.tag,
      lang, dir: lang === 'ar' ? 'rtl' : lang === 'en' ? 'ltr' : 'auto', data: { url, id: d.id || null },
    });
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'rf-push', id: d.id || null });
  })());
});
// A tap: focus an open app tab (it opens the notice) or open the notice's link.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const data = e.notification.data || {};
  const target = new URL(data.url || BASE, self.location.origin);
  if (target.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = all.find(c => new URL(c.url).pathname.startsWith(BASE) && !new URL(c.url).pathname.startsWith(BASE + 'owner/') && !new URL(c.url).pathname.startsWith(BASE + 'desk/'));
    if (tab) {
      await tab.focus();
      tab.postMessage({ type: 'rf-open', id: data.id || null, url: target.href });
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
// The browser replaced the subscription: subscribe again with the same key. The worker has no sign-in, so the open
// app (now, or on its next start) sends the new one to push_subscribe.
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    const old = e.oldSubscription;
    let sub = e.newSubscription || null;
    if (!sub && old && old.options && old.options.applicationServerKey) {
      try { sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: old.options.applicationServerKey }); } catch (x) { sub = null; }
    }
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'rf-resub' });
  })());
});
