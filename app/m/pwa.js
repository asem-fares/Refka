// Installable web app: service worker, offline banner, "Add to home screen" helper.
// Data always needs the internet; the service worker only keeps the app shell so it opens fast.
import { t } from './i18n.js';
import { h, icon, btn, closeToast, toast } from './ui.js';
import { S, hooks, render, gymName } from './core.js';

/* ---------- service worker ---------- */
export function registerSW(url, scope) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  // after load, so it never competes with the first paint
  const go = () => navigator.serviceWorker.register(url, { scope }).catch(() => { /* private mode or blocked: the app still works */ });
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
}

/* ---------- offline banner ---------- */
let bar = null;
function offBar() {
  if (!bar) bar = h('div', { class: 'offbar', role: 'status', id: 'offbar' }, icon('wifioff', 16), h('span', null, t('offline')));
  bar.lastChild.textContent = t('offline');
  return bar;
}
function placeBar() {
  const r = document.getElementById('root');
  if (!r) return;
  if (navigator.onLine !== false) { if (bar && bar.parentNode) bar.remove(); return; }
  const b = offBar();
  const head = r.querySelector(':scope > header.ah');
  const want = head ? head.nextSibling : r.firstChild;
  if (b.parentNode === r && (head ? b.previousSibling === head : r.firstChild === b)) return;
  r.insertBefore(b, want);
}
export function watchOnline(onBack) {
  const r = document.getElementById('root');
  if (r) new MutationObserver(placeBar).observe(r, { childList: true });
  window.addEventListener('offline', placeBar);
  window.addEventListener('online', () => { placeBar(); closeToast(); if (onBack) onBack(); });
  placeBar();
}

/* ---------- install helper ---------- */
const DISMISS = 'rf_install_hide';
let deferred = null;
export const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
function dismissed() {
  try { const v = Number(localStorage.getItem(DISMISS) || 0); return v && Date.now() - v < 14 * 86400000; } catch (e) { return false; }
}
function dismiss(card) {
  try { localStorage.setItem(DISMISS, String(Date.now())); } catch (e) { /* ignore */ }
  card.remove();
}
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); deferred = e;
  if (S.mode === 'app' && S.tab === 'home' && !S.stack.length && !document.getElementById('installcard') && hooks.installReady) hooks.installReady();
});
window.addEventListener('appinstalled', () => { deferred = null; const c = document.getElementById('installcard'); if (c) c.remove(); });
hooks.installReady = () => render();
/** Android and desktop Chrome: the browser's own install prompt, when it offered one. */
export const canPromptInstall = () => !!deferred && !standalone();
export async function promptInstall() {
  const ev = deferred; if (!ev) return false;
  deferred = null;
  try { ev.prompt(); const r = await ev.userChoice; if (r && r.outcome === 'accepted') { toast(t('instDone')); return true; } } catch (x) { /* the browser said no */ }
  return false;
}
/** The three Safari steps (Share, Add to Home Screen, Add), as a list. last replaces the third step's text. */
export function iosSteps(last) {
  const step = (n, ic, text) => h('li', null, h('span', { class: 'stepn' }, String(n)), h('span', { class: 'grow' }, text), h('span', { class: 'stepic' }, icon(ic, 20)));
  return h('ol', { class: 'steps' }, step(1, 'share', t('instIos1')), step(2, 'addsq', t('instIos2')), step(3, last ? 'bell' : 'check', last || t('instIos3')));
}

// A card for Home, or null when there is nothing to offer (already installed, dismissed, or no way to install).
export function installCard() {
  if (standalone() || dismissed()) return null;
  const close = h('button', { type: 'button', class: 'ib', 'aria-label': t('close'), onclick: () => dismiss(card) }, icon('x'));
  let card;
  if (deferred) {
    const go = btn([icon('download', 16), t('instGo')], async () => {
      const ev = deferred; if (!ev) return;
      deferred = null;
      try { ev.prompt(); const r = await ev.userChoice; if (r && r.outcome === 'accepted') { card.remove(); toast(t('instDone')); } }
      catch (x) { /* the browser said no */ }
    }, 'wide', { id: 'installgo' });
    card = h('section', { class: 'card inst', id: 'installcard', 'data-kind': 'android' },
      h('div', { class: 'row' }, h('span', { class: 'appic' }, h('img', { src: 'icons/icon-192.png', alt: '' })), h('div', { class: 'grow' }, h('h3', null, t('instH', { g: gymName() })), h('p', { class: 'mu' }, t('instP'))), close),
      go);
    return card;
  }
  if (isIOS()) {
    const step = (n, ic, text) => h('li', null, h('span', { class: 'stepn' }, String(n)), h('span', { class: 'grow' }, text), h('span', { class: 'stepic' }, icon(ic, 20)));
    card = h('section', { class: 'card inst', id: 'installcard', 'data-kind': 'ios' },
      h('div', { class: 'row' }, h('span', { class: 'appic' }, h('img', { src: 'icons/icon-192.png', alt: '' })), h('div', { class: 'grow' }, h('h3', null, t('instH', { g: gymName() })), h('p', { class: 'mu' }, t('instIosP'))), close),
      h('ol', { class: 'steps' }, step(1, 'share', t('instIos1')), step(2, 'addsq', t('instIos2')), step(3, 'check', t('instIos3'))));
    return card;
  }
  return null;
}
