// Refka reception desk: boot, sign in, the shell (nav + status pill), routing and keyboard shortcuts.
import { palette } from '../../lib/brand.js';
import { t, lang, setLang, applyLang } from './i18n.js';
import { h, fill, icon, logoMark, run, field, friendly, sheet, confirmSheet, closeTopSheet, closeAllSheets, sheetOpen, toast, latinDigits, nameOf, fmtAgo, fmtTime, errText, phoneBox } from './ui.js';
import { D, loadDesk, saveDesk, forgetDesk, refreshSnapshot, startLoops, onChange, waiting, othersWaiting, failed, kick, ping, clearAuth, can, setNet, now as deskNow } from './core.js';
import { persist, isMemoryOnly } from './store.js';
import { checkinScreen, focusCheckin, currentMember, takeKey, showFresh } from './checkin.js';
import { membersScreen, sheetMemberId } from './members.js';
import { renewSheet, newMemberSheet, singleSheet } from './actions.js';
import { salesScreen } from './sales.js';
import { insightsScreen } from './insights.js';
import { muted, setMuted, play } from './sound.js';
import { moneyScreen } from './money.js';
import { staffScreen } from './staffcode.js';
import { needsScreen, needsCount } from './needs.js';
import { route, go, setRenderer } from './nav.js';

const rf = window.rf;
const app = () => document.getElementById('app');

// ---------------------------------------------------------------- service worker
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { scope: './' }).then(reg => {
    reg.update().catch(() => {});
    setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
  }).catch(e => console.warn('[desk] service worker', e && e.message));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (had) showUpdate();
    had = true;
  });
}
function showUpdate() {
  const bar = document.getElementById('update');
  if (!bar) return;
  fill(bar, h('span', null, t('update_ready')), h('button', { type: 'button', class: 'btn sm light', onclick: () => location.reload() }, t('update_now')));
  bar.hidden = false;
}

// ---------------------------------------------------------------- sign in
function signInForm(onDone, opts = {}) {
  let mode = opts.mode || 'staff';
  const err = h('div', { class: 'err', role: 'alert' });
  // Before sign in the desk does not know its gym: the country this device used last (else Egypt).
  const cc = (rf.country && rf.country()) || 'EG', pb = phoneBox({ autocomplete: 'username', name: 'phone' }, cc), phone = pb.input;
  const pin = h('input', { class: 'input ltr big', dir: 'ltr', type: 'password', inputmode: 'numeric', autocomplete: 'current-password', maxlength: 6, name: 'pin', placeholder: '••••••' });
  const email = h('input', { class: 'input ltr big', dir: 'ltr', type: 'email', autocomplete: 'username', maxlength: 120, name: 'email', placeholder: 'name@gmail.com' });
  const pw = h('input', { class: 'input ltr big', dir: 'ltr', type: 'password', autocomplete: 'current-password', maxlength: 72, name: 'password' });
  const fPh = field(t('si_phone'), phone, { wrap: pb.wrap }), fPin = field(t('si_pin'), pin), fEm = field(t('si_email'), email), fPw = field(t('si_pw'), pw);
  // First time at the desk: the owner added this number as staff, but no PIN exists yet. Offer to make one here.
  const pin2 = h('input', { class: 'input ltr big', dir: 'ltr', type: 'password', inputmode: 'numeric', autocomplete: 'new-password', maxlength: 6, name: 'pin2', placeholder: '••••••' });
  const fPin2 = field(t('si_pin2'), pin2);
  let creating = false;
  const newBox = h('div', { class: 'card', id: 'si-new', hidden: true });
  const showNew = on => {
    creating = on === 'up';
    if (!on) { newBox.hidden = true; return; }
    if (on === 'offer') fill(newBox, h('b', null, t('si_new_h')), h('p', { class: 'muted' }, t('si_new_p')),
      h('button', { type: 'button', class: 'btn', 'data-act': 'si-create', onclick: () => { err.textContent = ''; showNew('up'); pin2.focus(); } }, t('si_new_btn')));
    else fill(newBox, h('p', { class: 'muted' }, t('si_new_up')), fPin2);
    newBox.hidden = false;
    btn.textContent = creating ? t('si_new_btn') : t('si_btn');
  };
  phone.addEventListener('input', () => { if (!creating) showNew(null); });
  const staffBox = h('div', { class: 'list' }, fPh, fPin, newBox), ownerBox = h('div', { class: 'list', hidden: true }, fEm, fPw);
  const tabs = h('div', { class: 'seg', role: 'tablist' },
    h('button', { type: 'button', role: 'tab', class: 'on', 'data-mode': 'staff', onclick: () => setMode('staff') }, t('si_staff')),
    h('button', { type: 'button', role: 'tab', 'data-mode': 'owner', onclick: () => setMode('owner') }, t('si_owner')));
  function setMode(m) {
    mode = m; staffBox.hidden = m !== 'staff'; ownerBox.hidden = m !== 'owner'; err.textContent = '';
    tabs.querySelectorAll('button').forEach(b => { const on = b.getAttribute('data-mode') === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    (m === 'staff' ? phone : email).focus();
  }
  const btn = h('button', { type: 'submit', class: 'btn primary big full', 'data-act': 'signin' }, t('si_btn'));
  const form = h('form', { class: 'list', novalidate: true }, tabs, staffBox, ownerBox, err, btn);
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const r = await run(btn, err, async () => {
      if (!navigator.onLine) throw friendly(t('si_offline'));
      if (mode === 'staff') {
        let bad = false;
        if (!rf.validPhone(latinDigits(phone.value), cc)) { fPh.setErr(t('e_phone')); bad = true; }
        if (!rf.validPin(latinDigits(pin.value))) { fPin.setErr(t('e_pin')); bad = true; }
        if (bad) throw friendly(t('e_fix'));
        if (creating) {
          if (latinDigits(pin2.value) !== latinDigits(pin.value)) { fPin2.setErr(t('e_pin2')); throw friendly(t('e_fix')); }
          const d = await rf.memberSignUp(latinDigits(phone.value), latinDigits(pin.value), cc);
          if (!d || !d.session) await rf.memberSignIn(latinDigits(phone.value), latinDigits(pin.value), cc);
        } else {
          try { await rf.memberSignIn(latinDigits(phone.value), latinDigits(pin.value), cc); }
          catch (x) { if (x && x.code === 'bad_login') showNew('offer'); throw x; }
        }
      } else {
        const em = email.value.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) { fEm.setErr(t('e_email')); throw friendly(t('e_fix')); }
        if (pw.value.length < 6) { fPw.setErr(t('e_pw')); throw friendly(t('e_fix')); }
        await rf.ownerSignIn(em, pw.value);
      }
      return await deskChoices();
    });
    if (r.ok) onDone(r.data);
  });
  setTimeout(() => (opts.phone ? pin : phone).focus(), 0);
  if (opts.phone) phone.value = opts.phone;
  return form;
}

/** Which gyms this account may run a desk for. [{gym, staff_id, role_label, perms, is_owner}] */
async function deskChoices() {
  const s = await rf.session();
  let list = [];
  try { list = (await rf.rpc('staff_me')) || []; } catch (e) { if (e.code !== 'not_found') throw e; }
  list = (Array.isArray(list) ? list : list.gyms || []).map(x => Object.assign({}, x, { is_owner: !!(x.is_owner || x.role_key === 'owner') }));
  if (!list.some(x => x.is_owner)) {
    // The owner is not a staff row: staff_me may leave his gym out. owner_get_gym tells.
    try { const g = await rf.rpc('owner_get_gym'); if (g && g.gym && !list.some(x => x.gym && x.gym.id === g.gym.id)) list.push({ gym: g.gym, is_owner: true, role_label: t('owner'), perms: {} }); }
    catch (e) { /* not an owner */ }
  }
  const ok = list.filter(x => x.gym && (x.is_owner || (x.perms && x.perms.desk)));
  const meta = (s && s.user && s.user.user_metadata) || {};
  return { user: s && s.user, name: meta.name || (s && s.user && s.user.email) || '', list: ok, none: !ok.length };
}

async function enterGym(choice, who) {
  await saveDesk({ user_id: who.user.id, name: choice.name || who.name, gym: choice.gym, staff_id: choice.staff_id || null,
    role_label: choice.role_label || '', perms: choice.perms || {}, is_owner: !!choice.is_owner, at: Date.now() });
  persist();
  // A new sign in starts at check-in (not on the screen the last person left open, like the money of his shift).
  if (route() !== 'checkin') history.replaceState(null, '', location.pathname + location.search + '#/checkin');
  const got = await refreshSnapshot();
  if (!got && !D.snap) throw D.lastSnapErr || friendly(t('err_unknown'));
  startLoops();
  kick();
  shell();
}

function pickGym(who, done) {
  return h('div', { class: 'list' }, h('h2', null, t('pick_gym')),
    who.list.map(c => h('button', { type: 'button', class: 'card navrow', 'data-gym': c.gym.slug, onclick: () => done(c) },
      h('span', { class: 'av' }, (nameOf(c.gym)[0] || 'G')), h('span', { class: 'tx' }, h('b', null, nameOf(c.gym)), h('small', null, c.is_owner ? t('owner') : (c.role_label || ''))))));
}

function authScreen(note) {
  const box = h('div', { class: 'auth-card' });
  const err = h('div', { class: 'err', role: 'alert' });
  const done = async who => {
    if (who.none) {
      fill(box, h('h2', null, t('no_desk_t')), h('p', { class: 'muted' }, t('no_desk_l')),
        h('button', { type: 'button', class: 'btn ghost big', onclick: async () => { await rf.signOut().catch(() => {}); authScreen(); } }, t('sign_out')));
      return;
    }
    const go = async c => {
      fill(box, h('div', { class: 'boot' }, h('span', { class: 'spin big' })));
      try { await enterGym(c, who); }
      catch (e) { fill(box, h('h2', null, t('oops')), h('p', { class: 'err' }, errText(e)), h('button', { type: 'button', class: 'btn primary big', onclick: () => authScreen() }, t('retry'))); }
    };
    if (who.list.length === 1) return go(who.list[0]);
    fill(box, pickGym(who, go));
  };
  fill(box, h('div', { class: 'auth-hd' }, h('span', { class: 'logo' }, logoMark()), h('div', null, h('h1', null, t('desk_title')), h('p', { class: 'muted' }, t('desk_sub')))),
    note ? h('div', { class: 'notice warn' }, note) : null, signInForm(done), err);
  fill(app(), h('main', { class: 'auth', 'data-screen': 'signin' }, h('div', { class: 'auth-top' }, langButton()), box));
}

/** Sign in again over the desk (token ran out). The queue stays; the same account and gym continue. */
export function reauthSheet() {
  sheet(close => {
    const err = h('div', { class: 'err', role: 'alert' });
    return [h('h3', null, t('reauth_t')), h('p', { class: 'muted' }, t('reauth_l', { n: waiting().length })),
      signInForm(async who => {
        if (!who.user || (D.desk && who.user.id !== D.desk.user_id && !who.list.some(c => c.gym.id === D.gym.id))) { err.textContent = t('reauth_other'); return; }
        const c = who.list.find(x => x.gym.id === D.gym.id);
        if (!c) { err.textContent = t('reauth_other'); return; }
        await saveDesk(Object.assign({}, D.desk, { user_id: who.user.id, name: c.name || who.name, perms: c.perms || {}, staff_id: c.staff_id || null, is_owner: !!c.is_owner }));
        close(); clearAuth(); toast(t('reauth_ok'), 'ok');
      }, { mode: D.desk && D.desk.is_owner ? 'owner' : 'staff' }), err];
  }, { name: 'reauth' });
}

// ---------------------------------------------------------------- shell
const NAV = [
  ['checkin', 'door', 'nav_checkin', 'F2'],
  ['members', 'users', 'nav_members', 'F3'],
  ['sales', 'bag', 'nav_sales', 'F7'],
  ['money', 'cash', 'nav_money', 'F8'],
  ['insights', 'chart', 'nav_insights'],
  ['staff', 'qr', 'nav_staff'],
  ['needs', 'bell', 'nav_needs'],
];

function langButton() {
  return h('button', { type: 'button', class: 'chip-btn', 'data-act': 'lang', lang: lang() === 'ar' ? 'en' : 'ar',
    onclick: () => { setLang(lang() === 'ar' ? 'en' : 'ar'); D.desk ? shell() : authScreen(); } }, t('lang_other'));
}

function pill() {
  const n = waiting().length, f = failed().length;
  const st = D.auth ? 'auth' : D.net !== 'online' ? 'offline' : D.syncing ? 'syncing' : 'online';
  const label = { online: t('st_online'), offline: t('st_offline'), syncing: t('st_syncing'), auth: t('st_auth') }[st];
  return h('button', { type: 'button', class: 'pill-st ' + st + (f ? ' has-failed' : ''), id: 'status', 'data-state': st, 'data-waiting': n, 'aria-live': 'polite', onclick: statusSheet },
    h('span', { class: 'dotst' }), h('b', null, label),
    h('span', { class: 'q', 'data-q': n }, n === 1 ? t('st_waiting_1') : n ? t('st_waiting', { n }) : t('st_all_sent')),
    f ? h('span', { class: 'qf' }, t('st_failed', { n: f })) : null);
}
function statusSheet() {
  sheet(close => {
    const list = waiting().slice(-30).reverse();
    return [h('h3', null, t('st_title')),
      h('div', { class: 'kv' },
        h('span', null, t('st_net')), h('b', null, D.net === 'online' ? t('st_online') : t('st_offline')),
        h('span', null, t('st_last_sync')), h('b', null, D.lastSync ? fmtAgo(D.lastSync) : t('never')),
        h('span', null, t('st_snap')), h('b', null, D.snap && D.snap.fetched_at ? fmtAgo(D.snap.fetched_at) : t('never')),
        h('span', null, t('st_queue')), h('b', null, String(waiting().length))),
      isMemoryOnly() ? h('div', { class: 'notice warn' }, t('st_memory')) : null,
      othersWaiting().length ? h('div', { class: 'notice warn', id: 'others-waiting' }, t('st_others', { n: othersWaiting().length, who: [...new Set(othersWaiting().map(o => o.by).filter(Boolean))].join('، ') || '?' })) : null,
      D.auth ? h('div', { class: 'notice warn' }, D.auth === 'expired' ? t('auth_expired', { n: waiting().length }) : t('auth_removed')) : null,
      list.length ? h('ul', { class: 'oplist' }, list.map(o => h('li', null, h('b', null, t('op_' + o.kind)), ' ', h('small', null, fmtTime(o.at))))) : null,
      h('div', { class: 'row end' },
        D.auth === 'expired' ? h('button', { type: 'button', class: 'btn primary', onclick: () => { close(); reauthSheet(); } }, t('reauth_btn')) : null,
        h('button', { type: 'button', class: 'btn ghost', 'data-act': 'sync-now', onclick: async () => { await ping(); kick(); await refreshSnapshot(); close(); } }, icon('sync'), t('st_sync_now')))];
  }, { name: 'status' });
}

function authBanner() {
  if (!D.auth) return null;
  return h('div', { class: 'banner warn', id: 'auth-banner', role: 'alert' },
    icon('lock'), h('span', null, D.auth === 'expired' ? t('auth_expired', { n: waiting().length }) : t('auth_removed')),
    D.auth === 'expired' ? h('button', { type: 'button', class: 'btn sm light', 'data-act': 'reauth', onclick: reauthSheet }, t('reauth_btn'))
      : h('button', { type: 'button', class: 'btn sm light', onclick: signOutFlow }, t('sign_out')));
}

/** The gym's logo when it has one (a safe raster image), else the Refka mark. */
function gymMark() {
  const l = D.gym && D.gym.brand && D.gym.brand.logo;
  const ok = typeof l === 'string' && (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(l) || /^https:\/\/[^\s"'<>]+$/.test(l));
  return ok ? h('img', { src: l, alt: '', class: 'gym-logo' }) : logoMark();
}

// v1.4: during the gym's women-only hours the desk says so at the top, so a man is not let in by mistake
const tmin = v => { const [a, b] = String(v || '').split(':').map(Number); return a * 60 + (b || 0); };
function womenNow() {
  const st = (D.gym && D.gym.settings) || {};
  if (st.audience !== 'mixed' || !Array.isArray(st.women_hours) || !st.women_hours.length) return false;
  let now;
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: D.gym.timezone || 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(deskNow()));
    const g = k => (p.find(x => x.type === k) || {}).value;
    now = { d: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), m: Number(g('hour')) * 60 + Number(g('minute')) };
  } catch (e) { return false; }
  return st.women_hours.some(b => {
    const s0 = tmin(b.start), e0 = tmin(b.end === '00:00' ? '24:00' : b.end), days = b.days || [];
    return e0 > s0 ? days.includes(now.d) && now.m >= s0 && now.m < e0 : (days.includes(now.d) && now.m >= s0) || (days.includes((now.d + 6) % 7) && now.m < e0);
  });
}
let topTimer = null;
function paintTop() {
  const top = document.getElementById('top'); if (!top) return;
  if (!topTimer) topTimer = setInterval(() => { if (document.getElementById('top')) paintTop(); }, 60000);
  fill(top,
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, gymMark()), h('div', { class: 'tx' }, h('b', null, nameOf(D.gym)), h('small', null, t('desk_title')))),
    pill(),
    womenNow() ? h('span', { class: 'women-now', id: 'women-now', role: 'status' }, t('women_now')) : null,
    h('div', { class: 'sp' }),
    h('span', { class: 'who' }, D.desk && D.desk.name ? D.desk.name : ''),
    h('button', { type: 'button', class: 'chip-btn icon-only', 'data-act': 'mute', 'aria-pressed': String(muted()), 'aria-label': muted() ? t('sound_on') : t('sound_off'), title: muted() ? t('sound_on') : t('sound_off'),
      onclick: () => { setMuted(!muted()); if (!muted()) play('ok'); paintTop(); } }, icon(muted() ? 'mute' : 'volume')),
    langButton(),
    h('button', { type: 'button', class: 'chip-btn', 'data-act': 'signout', onclick: signOutFlow }, t('sign_out')));
  const b = document.getElementById('banner-slot'); if (b) fill(b, authBanner());
}
function keysSheet() {
  const K = [['F2', t('k_search')], ['F3', t('nav_members')], ['F4', t('k_renew')], ['F6', t('mem_new')], ['F7', t('nav_sales')], ['F8', t('nav_money')], ['F9', t('sl_title')], ['Esc', t('k_close')], ['Enter', t('k_enter')]];
  sheet(() => [h('h3', null, t('k_title')), h('dl', { class: 'keys-list' }, K.map(([k, v]) => [h('dt', null, h('kbd', null, k)), h('dd', null, v)]))], { name: 'keys' });
}
function paintNav() {
  const nav = document.getElementById('nav'); if (!nav) return;
  const cur = route(), nc = needsCount() + failed().length;
  fill(nav, NAV.map(([r, ic, key, kb]) => h('button', { type: 'button', class: cur === r ? 'on' : '', 'data-nav': r, 'aria-current': cur === r ? 'page' : null,
    'aria-keyshortcuts': kb || null, title: kb ? t(key) + ' (' + kb + ')' : t(key), onclick: () => go(r) },
    icon(ic), h('span', { class: 'lb' }, t(key)),
    r === 'needs' && nc ? h('span', { class: 'badge', 'aria-label': t('nd_count', { n: nc }) }, nc > 99 ? '99+' : nc) : null)),
  h('div', { class: 'sp' }),
  h('button', { type: 'button', class: 'keys-btn', 'data-act': 'keys', 'aria-label': t('k_title'), onclick: keysSheet }, h('kbd', null, '?')));
}

let leave = null;
function renderMain() {
  const main = document.getElementById('main'); if (!main) return;
  if (leave) { try { leave(); } catch (e) { console.warn('[desk]', e); } leave = null; }
  closeAllSheets();
  const r = route();
  const screens = { checkin: checkinScreen, members: membersScreen, sales: salesScreen, money: moneyScreen, insights: insightsScreen, staff: staffScreen, needs: needsScreen };
  const fn = screens[r] || checkinScreen;
  clearChildren(main);
  main.setAttribute('data-screen', r in screens ? r : 'checkin');
  leave = fn(main) || null;
  window.scrollTo(0, 0);
  paintNav();
}
setRenderer(() => renderMain());
const clearChildren = el => { while (el.firstChild) el.removeChild(el.firstChild); };

function shell() {
  applyLang();
  fill(app(),
    h('header', { class: 'top', id: 'top' }),
    h('div', { id: 'banner-slot' }),
    h('div', { class: 'body' }, h('nav', { class: 'side', id: 'nav', 'aria-label': t('nav') }), h('main', { class: 'main', id: 'main' })));
  // The desk is a staff tool: it always runs on the Refka palette. The gym shows as its logo and a thin stripe in
  // the colour the brand engine lets run (Refka teal when the gym's own colour is black, white or grey).
  document.documentElement.style.setProperty('--brand', palette((D.gym && D.gym.brand) || {}, false).primary);
  paintTop(); renderMain();
  document.title = nameOf(D.gym) + ' · ' + t('desk_title');
}

async function signOutFlow() {
  const n = waiting().length;
  const ok = await confirmSheet(t('so_t'), n ? t('so_waiting', { n }) : t('so_l'), t('sign_out'), !!n);
  if (!ok) return;
  try { await rf.signOut(); } catch (e) { /* offline: the local session is gone anyway */ }
  try { Object.keys(localStorage).filter(k => /^sb-.*-auth-token$/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* private mode */ }
  await forgetDesk();
  authScreen(n ? t('so_kept', { n }) : null);
}

// ---------------------------------------------------------------- keys
document.addEventListener('keydown', e => {
  if (!D.desk || !document.getElementById('main')) return;
  if (e.key === 'F3') { e.preventDefault(); closeAllSheets(); go('members'); return; }
  if (e.key === 'F6') { e.preventDefault(); closeAllSheets(); newMemberSheet(route() === 'checkin' ? showFresh : null); return; }
  if (e.key === 'F7') { e.preventDefault(); closeAllSheets(); go('sales'); return; }
  if (e.key === 'F8') { e.preventDefault(); closeAllSheets(); go('money'); return; }
  if (e.key === 'F9') { e.preventDefault(); closeAllSheets(); singleSheet(); return; }
  if (e.key === 'F2') { e.preventDefault(); closeAllSheets(); if (route() !== 'checkin') go('checkin'); setTimeout(focusCheckin, 0); }
  else if (e.key === 'F4') {
    e.preventDefault();
    if (document.querySelector('[data-sheet=renew]')) return;
    const id = sheetMemberId() || (currentMember() && currentMember().id);
    if (id) renewSheet(id);
    else { closeAllSheets(); if (route() !== 'checkin') go('checkin'); setTimeout(() => focusCheckin(t('k_renew_first')), 0); }
  } else if (e.key === 'Escape') {
    if (closeTopSheet()) { e.preventDefault(); return; }
    window.dispatchEvent(new Event('desk-escape'));
  } else if (route() === 'checkin' && !sheetOpen() && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key.length === 1 || e.key === 'Enter')) {
    // The focus left the scan box (a button was clicked or pressed, a list re-drew): the next scan must not go nowhere.
    const a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    if (e.key === 'Enter' && a && a !== document.body && a.tagName === 'BUTTON') return;   // Enter on a focused button presses it
    if (e.key === ' ' && a && a.tagName === 'BUTTON') return;
    takeKey(e);
  }
});

// ---------------------------------------------------------------- boot
let paintQueued = false;
onChange(() => {
  // Light refresh of the pill, the nav badge and the banner, at most once per frame but always with the last state.
  if (paintQueued) return;
  paintQueued = true;
  setTimeout(() => { paintQueued = false; if (document.getElementById('top')) { paintTop(); paintNav(); } }, 16);
});
window.addEventListener('hashchange', () => { if (D.desk) renderMain(); });
window.addEventListener('desk-needs', () => paintNav());

async function boot() {
  applyLang();
  registerSW();
  try { const q = (new URLSearchParams(location.search).get('country') || '').toUpperCase(); if (rf && /^[A-Z]{2}$/.test(q) && rf.setCountry) rf.setCountry(q); } catch (e) { /* ignore */ }
  if (!rf) { fill(app(), h('main', { class: 'auth' }, h('h2', null, t('oops')), h('p', null, t('err_unknown')))); return; }
  let has = false;
  try { has = await loadDesk(); } catch (e) { console.warn('[desk]', e); }
  if (!has) {
    // A signed in account (owner console, earlier visit) can go straight in when online.
    const s = await rf.session().catch(() => null);
    if (s && navigator.onLine) {
      try { const who = await deskChoices(); if (who.list.length === 1) { await enterGym(who.list[0], who); return; } } catch (e) { /* show the form */ }
    }
    return authScreen();
  }
  shell();
  startLoops();
  // Online: confirm the session still belongs to this desk and refresh the permissions. Offline: carry on from the cache.
  if (navigator.onLine) {
    const s = await rf.session().catch(() => null);
    if (!s && navigator.onLine) { const live = await ping(); if (live) { const again = await rf.session().catch(() => null); if (!again) { D.auth = 'expired'; paintTop(); } } }
    else if (s) {
      try {
        const who = await deskChoices();
        const c = who.list.find(x => x.gym.id === D.gym.id);
        if (c) await saveDesk(Object.assign({}, D.desk, { perms: c.perms || {}, role_label: c.role_label || '', is_owner: !!c.is_owner, gym: Object.assign({}, D.gym, c.gym) }));
        else if (who.user) D.auth = 'not_allowed';
      } catch (e) { if (e.code === 'not_auth') D.auth = 'expired'; }
      refreshSnapshot(); kick();
      paintTop(); renderMain();
    }
  } else setNet('offline');
}
boot();

// For the end to end test only: read state without poking the UI.
window.__desk = { D, waiting, failed, kick, refreshSnapshot };
export { can };
