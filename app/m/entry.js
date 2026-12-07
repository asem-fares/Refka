// Entry: gym lookup, phone + PIN (sign in, or sign up when there is no account), join the gym.
import { t, errText, errCode, applyLang, latin } from './i18n.js';
import { h, fill, icon, btn, tag, field, chips, act, applyGym, gymLogo, loading, onAuthLost, phoneInput, note } from './ui.js';
import { S, rf, root, hooks, render, gymName, langButton, setTitle, signOutToEntry, firstTab } from './core.js';
import { onboarding } from './onboard.js';
import { pendingCard } from './home.js';
import { consentStep, onEnterApp, takeHashNotice } from './notify.js';
import { country, dialText, phoneExample } from '../lib/region.js';

// The gym's country decides how a local phone number is read (CONTRACT-v1.3 1.3).
export const gymCountry = () => country(S.gym && S.gym.country).code;

const top = () => h('div', { class: 'top' }, langButton());
const powered = () => h('div', { class: 'pw' }, t('powered'));
export function page(...kids) { fill(root(), h('main', { class: 'entry', 'data-screen': (S.entry && S.entry.step) || 'entry' }, top(), ...kids, powered())); }
function message(ic, title, text, action) {
  page(h('div', { class: 'center', style: { 'margin-top': '12vh' } }, h('span', { class: 'bigic' }, icon(ic, 34)), h('h1', { class: 'big' }, title), h('p', { class: 'mu' }, text), action || null));
}

hooks.entry = function () {
  const e = S.entry || (S.entry = { step: 'boot' });
  if (e.step === 'boot') return fill(root(), h('div', { class: 'boot', role: 'status' }, h('span', { class: 'spin' })));
  if (e.step === 'nogym') return message('link', t('noGymH'), t('noGymP'));
  if (e.step === 'badgym') return message('search', t('badGymH'), t('badGymP'));
  if (e.step === 'fail') return message('refresh', t('loadFailH'), e.msg || t('loadFailP'), btn(t('retry'), boot, 'sec'));
  if (e.step === 'auth') return authScreen(e);
  if (e.step === 'join') return joinScreen(e);
  if (e.step === 'joined') return joinedScreen(e);
  if (e.step === 'pending') return pendingScreen(e);
  if (e.step === 'ob') return onboarding(e, page, () => { S.entry = { step: 'notify' }; render(); });
  if (e.step === 'notify') return consentStep(e, page, enterApp);
  if (e.step === 'deleted') return message('check', t('delDoneH'), t('delDoneP'), btn(t('delDoneGo'), () => { S.entry = { step: 'auth' }; render(); }, 'sec'));
};

// The installed app opens at /app/ without ?g=. The last gym opened on this phone is remembered for that.
const SLUG_KEY = 'rf_slug';
function pickSlug() {
  const q = (new URLSearchParams(location.search).get('g') || '').trim().toLowerCase();
  if (q) return q;
  let s = '';
  try { s = (localStorage.getItem(SLUG_KEY) || '').trim().toLowerCase(); } catch (e) { /* private mode */ }
  if (/^[a-z0-9-]{3,30}$/.test(s)) {
    try { history.replaceState(history.state, '', location.pathname + '?g=' + encodeURIComponent(s)); } catch (e) { /* ignore */ }
    return s;
  }
  return '';
}

export async function boot() {
  applyLang();
  onAuthLost(() => signOutToEntry(t('signedOutT')));
  hooks.authLost = () => signOutToEntry(t('signedOutT'));
  S.mode = 'entry'; S.entry = { step: 'boot' }; render();
  const nid = takeHashNotice(); if (nid) S.openNotice = nid;    // opened from a notification: show it once inside
  S.slug = pickSlug();
  if (!S.slug) { S.entry = { step: 'nogym' }; return render(); }
  try {
    const gym = await rf.rpc('gym_public', { p_slug: S.slug });
    if (!gym) { try { localStorage.removeItem(SLUG_KEY); } catch (x) { /* ignore */ } S.entry = { step: 'badgym' }; return render(); }
    try { localStorage.setItem(SLUG_KEY, S.slug); } catch (x) { /* ignore */ }
    S.gym = gym; applyGym(gym.brand); setTitle();
    if (gym.country) rf.setCountry(gym.country);
    const sess = await rf.session();
    if (sess) return await afterAuth();
    S.entry = { step: 'auth' }; render();
  } catch (e) {
    if (errCode(e) === 'not_auth') return signOutToEntry();
    S.entry = { step: 'fail', msg: errCode(e) === 'offline' || errCode(e) === 'unknown' ? null : errText(e) }; render();
  }
}

// Loads me() and decides: straight into the app, or the join form.
async function afterAuth() {
  const [me, staff] = await Promise.all([rf.rpc('me', {}), loadStaff()]);
  S.profile = me.profile || null;
  S.ms = (me.memberships || []).find(m => m.gym && (m.gym.id === S.gym.id || m.gym.slug === S.gym.slug)) || null;
  S.staff = staff;
  if (S.profile && S.ms) return enterApp();
  if (S.staff && !S.ms) return enterApp();          // works here but is not a member: staff, gym and me tabs
  S.entry = { step: 'join' }; render();
}
// staff_me() -> [{gym, staff_id, role_label, perms, ...}]; the row for this gym, or null. Never blocks the member app.
export async function loadStaff() {
  try {
    const rows = await rf.rpc('staff_me', {});
    // the owner is listed too (all permissions) but works from the owner console, not from a staff tab
    return (rows || []).find(r => r && !r.is_owner && r.staff_id && r.gym && (r.gym.id === S.gym.id || r.gym.slug === S.gym.slug)) || null;
  } catch (e) { return null; }
}
export function enterApp() { S.mode = 'app'; S.tab = firstTab(); S.stack = []; S.entry = null; render(); onEnterApp(); }

function hero() {
  return h('section', { class: 'hero' }, gymLogo(S.gym, 'big'), h('h1', { class: 'big' }, t('joinH', { g: gymName() })), h('p', null, t('joinP')));
}

function authScreen(e) {
  const cc = gymCountry();
  const phoneBox = phoneInput({ name: 'phone', value: e.phone || '' }, dialText(cc), phoneExample(cc)), phone = phoneBox.input;
  const pin = h('input', { class: 'in num', type: 'password', inputmode: 'numeric', autocomplete: 'current-password', name: 'pin', maxlength: '6', pattern: '[0-9]*', value: '' });
  const pin2 = h('input', { class: 'in num', type: 'password', inputmode: 'numeric', autocomplete: 'new-password', name: 'pin2', maxlength: '6', pattern: '[0-9]*' });
  const digitsOnly = el => el.addEventListener('input', () => { const v = latin(el.value).replace(/[^\d]/g, '').slice(0, 6); if (v !== el.value) el.value = v; });
  digitsOnly(pin); digitsOnly(pin2);
  const err = h('div', { class: 'err', role: 'alert' });
  const extra = h('div', { class: 'col' });
  const go = btn(t('go'), null, 'wide', { type: 'submit' });
  let mode = 'in';   // 'in' = sign in first; 'offer' = no account found; 'up' = creating the account

  function check() {
    err.textContent = '';
    if (!rf.validPhone(phone.value, cc)) { err.textContent = t('e_phone', { ex: phoneExample(cc) }); phone.focus(); return false; }
    if (!rf.validPin(pin.value)) { err.textContent = t('e_pin'); pin.focus(); return false; }
    if (mode === 'up' && pin2.value !== pin.value) { err.textContent = t('e_pin2'); pin2.focus(); return false; }
    return true;
  }
  function setMode(m) {
    mode = m;
    if (m === 'in') { fill(extra); go.textContent = t('go'); }
    if (m === 'offer') {
      go.textContent = t('go');
      const mk = btn(t('createAcc'), () => { setMode('up'); pin2.focus(); }, 'gold wide');
      fill(extra, h('div', { class: 'card warn', id: 'noacc' }, h('h3', null, t('noAccH')), h('p', { class: 'mu' }, t('noAccP')), mk,
        h('button', { type: 'button', class: 'linkb', id: 'noaccforgot', onclick: showForgot }, t('forgotPinNoAcc'))));
    }
    if (m === 'up') {
      go.textContent = t('createAcc');
      fill(extra, h('div', { class: 'card', id: 'newacc' }, h('h3', null, t('newAccH')), h('p', { class: 'mu' }, t('newAccP')), field(t('pin2L'), pin2),
        h('button', { type: 'button', class: 'linkb', onclick: () => { setMode('in'); phone.focus(); } }, t('changeNum'))));
    }
  }
  // Forgot the PIN: only the desk can set a new one (desk_reset_pin), so say that plainly instead of offering a new account.
  const forgotBox = h('div', { class: 'col', id: 'forgotbox' });
  function showForgot() { fill(forgotBox, note(t('forgotPinP', { g: gymName() }), 'lock')); forgotBox.scrollIntoView({ block: 'nearest' }); }
  const forgot = h('button', { type: 'button', class: 'linkb forgotb', id: 'forgotpin', onclick: showForgot }, t('forgotPin'));
  const resetOnEdit = () => { if (mode === 'offer') setMode('in'); };
  phone.addEventListener('input', resetOnEdit); pin.addEventListener('input', resetOnEdit);

  async function submit() {
    if (!check()) return;
    e.phone = phone.value;
    try {
      if (mode === 'up') {
        const d = await rf.memberSignUp(phone.value, pin.value, cc);
        if (!d || !d.session) await rf.memberSignIn(phone.value, pin.value, cc);
      } else {
        await rf.memberSignIn(phone.value, pin.value, cc);
      }
    } catch (x) {
      if (x && x.code === 'bad_login' && mode !== 'up') { setMode('offer'); return; }
      throw x;
    }
    await afterAuth();
  }
  const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => { ev.preventDefault(); act(go, submit); } },
    field(t('phoneL'), phoneBox), field(t('pinL'), pin, t('pinHint')), forgot, forgotBox, extra, err, go);
  page(hero(), form, h('div', { class: 'note' }, icon('lock', 14), h('span', null, t('joinSafe'))));
}

function joinScreen(e) {
  const signOut = h('button', { type: 'button', class: 'linkb', style: { 'align-self': 'center' }, onclick: () => signOutToEntry() }, t('notYou'));
  const overrides = { dup: t('e_joinDup'), limit: t('e_joinFull') };
  async function join(name, gender, year) {
    const r = await rf.rpc('member_join', { p_slug: S.slug, p_name: name, p_gender: gender, p_birth_year: year });
    const me = await rf.rpc('me', {});
    S.profile = me.profile;
    S.ms = (me.memberships || []).find(m => m.gym && (m.gym.id === S.gym.id || m.gym.slug === S.gym.slug)) || r.membership;
    const pending = (S.ms && S.ms.status === 'pending') || (r.membership && r.membership.status === 'pending');
    S.entry = pending ? { step: 'pending' } : { step: 'joined', matched: !!r.matched }; render();
  }
  if (S.profile) {   // already has a Refka profile from another gym: one tap
    const go = btn(t('joinGo', { g: gymName() }), () => act(go, () => join(S.profile.name, S.profile.gender, S.profile.birth_year), overrides), 'wide');
    return page(hero(), h('div', { class: 'col errhost' }, h('p', null, t('joinAgainP', { n: S.profile.name, g: gymName() })), go), signOut);
  }
  const name = h('input', { class: 'in', type: 'text', autocomplete: 'name', name: 'name', maxlength: '60', value: e.name || '' });
  const year = h('input', { class: 'in num', type: 'text', inputmode: 'numeric', name: 'year', maxlength: '4', placeholder: '1998', value: e.year || '' });
  year.addEventListener('input', () => { const v = latin(year.value).replace(/[^\d]/g, '').slice(0, 4); if (v !== year.value) year.value = v; });
  let gender = e.gender || null;
  const sex = chips([['m', t('man')], ['f', t('woman')]], v => v === gender, v => { gender = v; e.gender = v; }, { 'aria-label': t('sex') });
  const err = h('div', { class: 'err', role: 'alert' });
  const go = btn(t('joinGo', { g: gymName() }), null, 'wide', { type: 'submit' });
  const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => {
    ev.preventDefault(); err.textContent = '';
    const n = name.value.replace(/\s+/g, ' ').trim(), y = parseInt(year.value, 10), now = new Date().getFullYear();
    e.name = name.value; e.year = year.value;
    if (!n || !gender || !year.value) { err.textContent = t('e_about'); return; }
    if (Array.from(n).length < 2) { err.textContent = t('e_nameShort'); name.focus(); return; }
    if (!(y >= now - 90 && y <= now - 13)) { err.textContent = t('e_year'); year.focus(); return; }
    act(go, () => join(n, gender, y), overrides);
  } }, field(t('nameL'), name), h('div', { class: 'fld' }, h('div', { class: 'lbl' }, t('sex')), sex), field(t('by'), year), err, go);
  page(h('div', { class: 'row' }, gymLogo(S.gym), h('div', { class: 'grow' }, h('h1', { class: 'big' }, t('aboutH')), h('p', { class: 'mu' }, t('aboutP', { g: gymName() })))), form, signOut);
}

function joinedScreen(e) {
  const n = String(S.profile.name || '').trim().split(/\s+/)[0];
  const ok = e.matched;
  page(h('div', { class: 'center', id: ok ? 'joined-matched' : 'joined-guest', style: { 'margin-top': '8vh' } },
    gymLogo(S.gym, 'big'),
    tag(ok ? t('matchedTag') : t('guestTag'), ok ? 'ok' : 'warn'),
    h('h1', { class: 'big' }, ok ? t('matchedH', { n }) : t('guestH', { n })),
    h('p', { class: 'mu' }, ok ? t('matchedP', { g: gymName() }) : t('guestP', { g: gymName() })),
    btn(t('openApp'), afterJoin, 'wide')));
}
// New members answer a few questions first (skippable). Someone who already answered them at another gym goes straight in.
// Then the "Stay in the loop" choices for this gym (asked once per membership, never on a plain app open).
function afterJoin() {
  if (S.profile && !S.profile.onboarded) { S.entry = { step: 'ob', i: 0 }; return render(); }
  S.entry = { step: 'notify' }; render();
}
function pendingScreen() {
  page(h('div', { class: 'col', id: 'joined-pending', style: { 'margin-top': '4vh' } },
    pendingCard(true),
    btn(t('openApp'), afterJoin, 'wide sec')));
}
export { loading };
