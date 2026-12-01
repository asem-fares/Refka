// Member notices (CONTRACT-v1.3 part 2.7): the bell + inbox, the "Stay in the loop" step after joining,
// Me -> Notifications, Web Push on this phone, and the #n=<id> deep link from a tapped notification.
// Free channels only: the inbox always works; push is extra and only after the member taps "Turn on".
import { t, lang, ago, errCode, errText } from './i18n.js';
import { h, fill, icon, btn, act, toast, openSheet, closeSheet, note, switchEl, loading, load } from './ui.js';
import { S, rf, screens, hooks, gid, gymName, isMember } from './core.js';
import { standalone, isIOS, canPromptInstall, promptInstall, iosSteps } from './pwa.js';

/* ---------------------------------------------------------------- inbox */
const N = { items: [], unread: 0, at: 0, more: false, gym: null };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const inboxOn = () => S.mode === 'app' && isMember() && S.gym;
function norm(r) {
  const items = Array.isArray(r) ? r : (r && (r.items || r.notices || r.rows)) || [];
  const unread = r && !Array.isArray(r) && r.unread != null ? Number(r.unread) || 0 : items.filter(x => !x.read_at).length;
  return { items, unread };
}
export async function refreshInbox(force) {
  if (!inboxOn()) return;
  if (N.gym !== gid()) { N.items = []; N.unread = 0; N.at = 0; N.gym = gid(); }
  if (!force && Date.now() - N.at < 30000) return paintBell();
  N.at = Date.now();
  try {
    const r = norm(await rf.rpc('notices_list', { p_gym: gid() }));
    N.items = r.items; N.unread = r.unread; N.more = r.items.length >= 30;
  } catch (e) { /* the bell is not worth an error message */ }
  paintBell();
  paintList();
}
function bellLabel() { return N.unread ? t('nInboxN', { n: N.unread }) : t('nInbox'); }
export function bellButton() {
  if (!inboxOn()) return null;
  const b = h('button', { type: 'button', class: 'ib bell', id: 'bell', 'aria-label': bellLabel(), onclick: () => openInbox() }, icon('bell', 20));
  paintBell(b);
  return b;
}
function paintBell(b) {
  b = b || document.getElementById('bell');
  if (!b) return;
  b.setAttribute('aria-label', bellLabel());
  let d = b.querySelector('.bdot');
  if (!N.unread) { if (d) d.remove(); return; }
  if (!d) { d = h('span', { class: 'bdot', id: 'bellcount' }); b.appendChild(d); }
  d.textContent = N.unread > 9 ? '9+' : String(N.unread);
}
hooks.bell = bellButton;

let listBox = null, focusId = null;
function item(n) {
  const unread = !n.read_at;
  const when = n.sent_at || n.created_at || n.due_at;
  const el = h('button', { type: 'button', class: 'nitem' + (unread ? ' unread' : '') + (n.id === focusId ? ' hl' : ''), 'data-notice': n.id, 'aria-label': null, onclick: () => markRead(n, el) },
    h('span', { class: 'nic' }, icon(n.offer ? 'gift' : n.kind === 'renewed' ? 'check' : 'bell', 18)),
    h('span', { class: 'grow' },
      h('span', { class: 'nhd' }, h('b', { dir: 'auto' }, n.title || gymName()), h('small', { class: 'mu' }, when ? ago(when) : ''), unread ? h('span', { class: 'ndot', 'aria-label': t('nNew') }) : null),
      h('span', { class: 'nbody wrapany', dir: 'auto' }, n.body || '')));
  return el;
}
async function markRead(n, el) {
  if (n.read_at) return;
  n.read_at = new Date().toISOString(); N.unread = Math.max(0, N.unread - 1);
  if (el) { el.classList.remove('unread'); const d = el.querySelector('.ndot'); if (d) d.remove(); }
  paintBell();
  try { await rf.rpc('notice_read', { p_id: n.id }); } catch (e) { /* shown as read here; the server catches up next time */ }
}
function paintList() {
  if (!listBox || !listBox.isConnected) return;
  if (!N.items.length) {
    return fill(listBox, h('div', { class: 'center nempty', id: 'inboxempty' }, h('span', { class: 'bigic' }, icon('bell', 30)), h('b', null, t('nEmptyH')), h('p', { class: 'mu' }, t('nEmptyP', { g: gymName() }))));
  }
  const older = N.more ? btn(t('nOlder'), () => act(older, async () => {
    const last = N.items[N.items.length - 1];
    const r = norm(await rf.rpc('notices_list', { p_gym: gid(), p_before: last.sent_at || last.created_at }));
    const have = new Set(N.items.map(x => x.id));
    N.items = N.items.concat(r.items.filter(x => !have.has(x.id))); N.more = r.items.length >= 30;
    paintList();
  }), 'sec sm', { id: 'inboxolder' }) : null;
  fill(listBox, h('div', { class: 'nlist', id: 'inboxlist' }, N.items.map(item)), older);
  const f = focusId && listBox.querySelector('[data-notice="' + focusId + '"]');
  if (f) f.scrollIntoView({ block: 'nearest' });
}
export function openInbox(id) {
  focusId = id || null;
  openSheet(t('nInboxH', { g: gymName() }), sheet => {
    sheet.id = 'inbox'; sheet.classList.add('tall');
    listBox = h('div', { class: 'col' }, N.items.length ? null : loading());
    return listBox;
  });
  paintList();
  refreshInbox(true);
}
/** A tapped notification (#n=<id>): open the inbox on it and tell the server it was opened. */
export async function openNotice(id) {
  if (!UUID.test(String(id || ''))) return;
  const n = N.items.find(x => x.id === id);
  if (n && !n.read_at) { n.read_at = new Date().toISOString(); N.unread = Math.max(0, N.unread - 1); paintBell(); }
  openInbox(id);
  try { await rf.rpc('notice_opened', { p_id: id }); } catch (e) { /* not this member's, or gone */ }
  refreshInbox(true);
}
export function takeHashNotice() {
  const m = /[#&]n=([0-9a-f-]{36})/i.exec(location.hash || '');
  if (!m) return null;
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  return m[1].toLowerCase();
}
window.addEventListener('hashchange', () => { const id = takeHashNotice(); if (id && inboxOn()) openNotice(id); else if (id) S.openNotice = id; });
if ('serviceWorker' in navigator) {
  // The service worker focused this tab for a tapped notification.
  navigator.serviceWorker.addEventListener('message', e => {
    const d = e.data || {};
    if (d.type === 'rf-open' && d.id) { if (inboxOn()) openNotice(d.id); else S.openNotice = d.id; }
    if (d.type === 'rf-push') refreshInbox(true);
    if (d.type === 'rf-resub') syncPush(true);
  });
}
let poll = 0;
/** Entering the app: the bell count, a waiting deep link, push kept in step, the language on the server. */
export function onEnterApp() {
  clearInterval(poll);
  poll = setInterval(() => { if (document.visibilityState === 'visible') refreshInbox(false); }, 60000);
  refreshInbox(true);
  const id = S.openNotice || takeHashNotice();
  S.openNotice = null;
  if (id) setTimeout(() => openNotice(id), 0);
  syncPush(false);
  syncLang();
  retryConsent();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshInbox(false); });

/* ---------------------------------------------------------------- language */
export function syncLang(force) {
  if (!S.profile) return;
  if (!force && S.profile.lang === lang()) return;
  S.profile.lang = lang();
  rf.rpc('me_set_lang', { p_lang: lang() }).catch(() => { if (S.profile) S.profile.lang = null; });
}
hooks.langChanged = () => syncLang(true);

/* ---------------------------------------------------------------- push */
const pushApi = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
/** 'ios-install' | 'unsupported' | 'denied' | 'ask' */
export function pushMode() {
  if (isIOS() && !standalone()) return 'ios-install';
  if (!pushApi()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'ask';
}
const wait = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('push_timeout'), { code: 'push_timeout' })), ms))]);
async function swReg() {
  let r = await navigator.serviceWorker.getRegistration('./');
  if (!r) r = await navigator.serviceWorker.register('sw.js', { scope: './' });
  return wait(navigator.serviceWorker.ready, 10000);
}
/** 'on' when this phone has a subscription and permission, else the pushMode(). */
export async function pushState() {
  const m = pushMode();
  if (m !== 'ask' || Notification.permission !== 'granted') return m;
  try { const r = await swReg(); return (await r.pushManager.getSubscription()) ? 'on' : 'ask'; } catch (e) { return 'ask'; }
}
function b64ToBytes(s) {
  const b = (String(s) + '='.repeat((4 - String(s).length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b), out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
const SYNC = 'rf_push_sync';
async function sendSub(sub) {
  const j = sub.toJSON ? sub.toJSON() : sub;
  const keys = j.keys || {};
  await rf.rpc('push_subscribe', { p: { endpoint: j.endpoint, p256dh: keys.p256dh, auth: keys.auth, ua: String(navigator.userAgent || '').slice(0, 200) } });
  try { localStorage.setItem(SYNC, JSON.stringify({ e: j.endpoint, at: Date.now() })); } catch (e) { /* private mode */ }
}
/** Only after a tap on "Turn on": the browser asks, then this phone subscribes and the server learns it. */
export async function turnOnPush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw Object.assign(new Error('push_denied'), { code: 'push_denied' });
  const reg = await swReg();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const cfg = await rf.rpc('push_config', {});
    const key = cfg && (cfg.vapid_public || cfg.key);
    if (!key) throw Object.assign(new Error('push_unavailable'), { code: 'push_unavailable' });
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  }
  await sendSub(sub);
  return true;
}
export async function turnOffPush() {
  const reg = await swReg();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  const ep = sub.endpoint;
  try { await sub.unsubscribe(); } catch (e) { /* already gone */ }
  try { localStorage.removeItem(SYNC); } catch (e) { /* ignore */ }
  await rf.rpc('push_unsubscribe', { p_endpoint: ep });
}
/** Keeps the server's copy of this phone's subscription fresh (new endpoint after the browser renewed it). */
export async function syncPush(force) {
  try {
    if (pushMode() !== 'ask' || Notification.permission !== 'granted') return;
    const reg = await swReg();
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    let last = null; try { last = JSON.parse(localStorage.getItem(SYNC) || 'null'); } catch (e) { last = null; }
    if (!force && last && last.e === sub.endpoint && Date.now() - last.at < 864e5) return;
    await sendSub(sub);
  } catch (e) { /* tried again next time */ }
}

/** The push part of the consent step and of Me -> Notifications. */
export function pushCard(opts = {}) {
  const box = h('section', { class: 'card pushcard', id: 'pushcard' });
  const paint = async () => {
    const st = await pushState();
    box.dataset.state = st;
    const head = (ic, title, text) => h('div', { class: 'row' }, h('span', { class: 'pic' }, icon(ic, 20)), h('div', { class: 'grow' }, h('h3', null, title), text ? h('p', { class: 'mu' }, text) : null));
    if (st === 'on') {
      const off = opts.allowOff ? h('button', { type: 'button', class: 'linkb', id: 'pushoff', onclick: () => act(off, async () => { await turnOffPush(); toast(t('pOffDone')); paint(); }) }, t('pOffBtn')) : null;
      return fill(box, h('div', { class: 'row okrow', id: 'pushon' }, h('span', { class: 'pic ok' }, icon('check', 20)), h('b', { class: 'grow' }, t('pIsOn'))), off);
    }
    if (st === 'ios-install') {
      return fill(box, head('phone', t('pIosH'), null), iosSteps(t('pIos3', { g: gymName() })), note(t('pIosP'), 'bell'));
    }
    if (st === 'unsupported') {
      if (canPromptInstall()) {
        const go = btn([icon('download', 16), t('instGo')], async () => { if (await promptInstall()) paint(); }, 'wide', { id: 'pushinstall' });
        return fill(box, head('download', t('pAndH'), t('instP')), go, note(t('pIosP'), 'bell'));
      }
      return fill(box, note(t('pNone'), 'bell'));
    }
    if (st === 'denied') return fill(box, note(t('pDenied'), 'bellOff'));
    const on = btn([icon('bell', 16), t('pOn')], () => act(on, async () => {
      try { await turnOnPush(); }
      catch (e) {
        if (e && e.code === 'push_denied') { paint(); return; }
        if (errCode(e) === 'not_auth' || errCode(e) === 'offline') throw e;
        throw Object.assign(new Error('push'), { code: 'push_fail' });
      }
      toast(t('pDone')); paint();
    }, { push_fail: t('pFail'), push_timeout: t('pFail') }), 'wide ghost', { id: 'pushgo' });
    fill(box, head('bell', t('pH'), t('pP')), h('div', { class: 'errhost' }, on));
  };
  box.appendChild(loading());
  paint();
  return box;
}

/* ---------------------------------------------------------------- consent */
const CONSENT_KEY = 'rf_consent_wait';
async function saveConsent(reminders, offers, source) {
  return rf.rpc('me_notify_set', { p_gym: gid(), p: { reminders: !!reminders, offers: !!offers, source } });
}
// The desk has not confirmed a pending member yet: his choice waits on this phone and is sent once it works.
async function retryConsent() {
  let w = null; try { w = JSON.parse(localStorage.getItem(CONSENT_KEY) || 'null'); } catch (e) { w = null; }
  if (!w || !S.gym || w.g !== S.gym.id) return;
  try { await saveConsent(w.r, w.o, 'join'); localStorage.removeItem(CONSENT_KEY); } catch (e) { /* later */ }
}
function choiceRow(id, title, hint, on, onChange) {
  const sw = switchEl(on, onChange, title, { id });
  return h('div', { class: 'swrow' }, h('label', { class: 'grow', for: id }, h('b', null, title), hint ? h('span', { class: 'mu' }, hint) : null), sw);
}
/** Entry step after joining (and after the onboarding questions): two choices, then the soft push ask. */
export function consentStep(e, page, done) {
  e.c = e.c || { r: true, o: false };
  const err = h('div', { class: 'err', role: 'alert' });
  const go = btn(t('go'), null, 'wide', { id: 'consentgo' });
  go.addEventListener('click', () => act(go, async () => {
    try { await saveConsent(e.c.r, e.c.o, 'join'); }
    catch (x) {
      if (['pending_identity', 'not_member', 'not_found'].includes(errCode(x))) {
        try { localStorage.setItem(CONSENT_KEY, JSON.stringify({ g: S.gym.id, r: e.c.r, o: e.c.o })); } catch (y) { /* ignore */ }
      } else throw x;
    }
    done();
  }));
  page(h('div', { class: 'col', id: 'consent' },
    h('span', { class: 'bigic' }, icon('bell', 32)),
    h('h1', { class: 'big' }, t('cH')), h('p', { class: 'mu' }, t('cP', { g: gymName() })),
    h('section', { class: 'card swcard' },
      choiceRow('c-rem', t('cRem'), t('cRemH'), e.c.r, v => { e.c.r = v; }),
      choiceRow('c-off', t('cOff', { g: gymName() }), t('cOffH', { g: gymName() }), e.c.o, v => { e.c.o = v; })),
    pushCard({ allowOff: false }),
    h('div', { class: 'errhost' }, err, go)));
}

/* ---------------------------------------------------------------- Me -> Notifications */
screens.notifications = () => ({
  title: t('meNotif'),
  build(scr) {
    const box = h('div', { class: 'col', id: 'notify' });
    scr.appendChild(box);
    load(box, () => rf.rpc('me_notify_get', { p_gym: gid() }), d => {
      const st = { r: d ? d.reminders !== false : true, o: !!(d && d.offers) };
      const save = async () => { await saveConsent(st.r, st.o, 'settings'); toast(t('savedT')); };
      const guard = fn => async v => { fn(v); try { await save(); } catch (e) { fn(!v); toast(errText(e)); return false; } };
      fill(box,
        h('div', { class: 'h2' }, t('nfWhat', { g: gymName() })),
        h('section', { class: 'card swcard' },
          choiceRow('n-rem', t('cRem'), t('cRemH'), st.r, guard(v => { st.r = v; })),
          choiceRow('n-off', t('cOff', { g: gymName() }), t('cOffH', { g: gymName() }), st.o, guard(v => { st.o = v; }))),
        note(t('nfRenewedNote'), 'receipt'),
        h('div', { class: 'h2' }, t('nfPhone')),
        pushCard({ allowOff: true }));
    });
  },
});
export const closeInbox = closeSheet;
