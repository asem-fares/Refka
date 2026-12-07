// Refka owner console entry: session, routing, sign up / sign in (owner by email, staff by phone + PIN), password reset.
import { t, lang, applyLang } from './i18n.js';
import { h, fill, run, field, friendly, logoMark, latinDigits, toast, icon, phoneBox } from './ui.js';
import { guessCountry, phoneExample } from '../../lib/region.js';
import { S, loadGym, loadStaff, canManage, can, deskLink, mem } from './state.js';
import { go, render, route, setRenderer } from './nav.js';
import { frame, langButton, tabAllowed } from './shell.js';
import { wizard, savedStep } from './wizard.js';
import { liveScreen, posterScreen, homeScreen, scanScreen, settingsScreen, settingsEdit, deskScreen, locationScreen } from './console.js';
import { membersScreen, addMembersScreen, importScreen } from './members.js';
import { reportsScreen } from './reports.js';
import { moneyScreen } from './money.js';
import { staffScreen, staffEditScreen } from './staff.js';
import { messagesScreen, regionScreen } from './messages.js';

const rf = window.rf;
const app = () => document.getElementById('app');
let recovery = !!window.RF_OWNER_RECOVERY;

function fatal(msg, retry) {
  app().className = 'shell';
  fill(app(), h('main', { class: 'screen center', style: { justifyContent: 'center' } },
    h('h2', null, t('oops')), h('p', { class: 'lead', style: { margin: 0 } }, msg),
    retry ? h('button', { type: 'button', class: 'btn primary', onclick: retry }, t('retry')) : null));
}

const pwInput = (name, auto) => {
  const pw = h('input', { class: 'input ltr', dir: 'ltr', type: 'password', autocomplete: auto, maxlength: 72, name });
  const eye = h('button', { type: 'button', onclick: () => { const s = pw.type === 'password'; pw.type = s ? 'text' : 'password'; eye.textContent = t(s ? 'hide' : 'show'); } }, t('show'));
  return { pw, wrap: h('div', { class: 'pwbox' }, pw, eye) };
};

// ---------------------------------------------------------------- auth
function authScreen(mode) {
  const up = mode === 'up', staff = mode === 'staff';
  const name = h('input', { class: 'input', dir: 'auto', autocomplete: 'name', maxlength: 60, name: 'name' });
  const email = h('input', { class: 'input ltr', dir: 'ltr', type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false', maxlength: 120, name: 'email', placeholder: 'name@gmail.com' });
  const { pw, wrap } = pwInput('password', up ? 'new-password' : 'current-password');
  // No gym yet at sign in: the country this device used last, else the one its time zone is in.
  const cc = (() => { try { if (localStorage.getItem('rf_country')) return rf.country(); } catch (e) { /* private mode */ } return guessCountry(); })();
  const pb = phoneBox({ name: 'phone', autocomplete: 'tel' }, cc), phone = pb.input;
  const pin = h('input', { class: 'input ltr', dir: 'ltr', type: 'password', inputmode: 'numeric', autocomplete: 'current-password', maxlength: 6, name: 'pin', placeholder: '••••••' });
  const fN = field(t('au_name'), name), fE = field(t('au_email'), email);
  const fP = field(t('au_pw'), pw, { wrap, hint: up ? t('au_pw_h') : null });
  const fPh = field(t('au_phone'), phone, { wrap: pb.wrap }), fPin = field(t('au_pin'), pin, { hint: t('au_pin_h') });
  const err = h('div', { class: 'err', role: 'alert' }), info = h('div', { class: 'notice ok', hidden: true, role: 'status' });
  const btn = h('button', { type: 'submit', class: 'btn primary full', 'data-act': 'auth' }, t(up ? 'au_up_btn' : 'au_in_btn'));
  const form = h('form', { class: 'list', novalidate: true }, up ? fN : null, staff ? [fPh, fPin] : [fE, fP], err, info, btn);
  form.addEventListener('submit', async ev => {
    ev.preventDefault(); info.hidden = true;
    const r = await run(btn, err, async () => {
      let bad = false;
      if (staff) {
        const p = latinDigits(phone.value), k = latinDigits(pin.value).trim();
        if (!rf.validPhone(p, cc)) { fPh.setErr(t('e_phone', { ex: phoneExample(cc) })); bad = true; }
        if (!/^\d{6}$/.test(k)) { fPin.setErr(t('e_pin')); bad = true; }
        if (bad) throw friendly(t('e_fix'));
        const d = await rf.memberSignIn(p, k, cc).catch(e => { throw e && e.code === 'bad_login' ? friendly(t('err_bad_pin_staff')) : e; });
        return d && d.session ? d.session : await rf.session();
      }
      const em = email.value.trim().toLowerCase();
      if (up && name.value.trim().length < 2) { fN.setErr(t('e_name')); bad = true; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) { fE.setErr(t('e_email')); bad = true; }
      if (pw.value.length < 8) { fP.setErr(t(up ? 'e_pw' : 'e_pw_in')); bad = true; }
      if (bad) throw friendly(t('e_fix'));
      const d = up ? await rf.ownerSignUp(em, pw.value, name.value.trim()) : await rf.ownerSignIn(em, pw.value);
      return d && d.session ? d.session : await rf.session();
    });
    if (!r.ok) {
      if (r.error && r.error.code === 'account_exists') fill(err, t('err_account_exists') + ' ', h('button', { type: 'button', class: 'btn link', onclick: () => go('auth/in') }, t('au_to_in_btn')));
      return;
    }
    if (!r.data) { info.hidden = false; info.textContent = t('au_confirm'); return; }   // hosted project asks to confirm the email first
    if (staff) mem.set('signin', 'staff'); else mem.del('signin');
    await start();
  });
  const who = up ? null : h('div', { class: 'seg', role: 'tablist', 'aria-label': t('au_who') },
    h('button', { type: 'button', role: 'tab', class: staff ? '' : 'on', 'aria-selected': String(!staff), 'data-who': 'owner', onclick: () => go('auth/in') }, t('au_owner')),
    h('button', { type: 'button', role: 'tab', class: staff ? 'on' : '', 'aria-selected': String(staff), 'data-who': 'staff', onclick: () => go('auth/staff') }, t('au_staff')));
  frame({ title: 'Refka', brand: true, right: langButton(), name: up ? 'signup' : staff ? 'signin-staff' : 'signin' },
    h('h2', null, t(up ? 'au_up_t' : 'au_in_t')), h('p', { class: 'lead' }, t(up ? 'au_up_l' : staff ? 'au_staff_l' : 'au_in_l')), who, form,
    !up && !staff ? h('button', { type: 'button', class: 'btn link', 'data-act': 'forgot', onclick: () => go('forgot') }, t('fp_link')) : null,
    staff ? h('p', { class: 'hint' }, t('au_staff_h')) : null,
    staff ? null : h('button', { type: 'button', class: 'btn link', 'data-act': 'auth-switch', onclick: () => go(up ? 'auth/in' : 'auth/up') }, t(up ? 'au_to_in' : 'au_to_up')));
}

// ---------------------------------------------------------------- forgot password + reset
function forgotScreen() {
  const email = h('input', { class: 'input ltr', dir: 'ltr', type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false', maxlength: 120, name: 'email', placeholder: 'name@gmail.com' });
  const fE = field(t('au_email'), email);
  const err = h('div', { class: 'err', role: 'alert' }), info = h('div', { class: 'notice ok', hidden: true, role: 'status', id: 'fp-sent' });
  const btn = h('button', { type: 'submit', class: 'btn primary full', 'data-act': 'fp-send' }, t('fp_btn'));
  const form = h('form', { class: 'list', novalidate: true }, fE, err, info, btn);
  form.addEventListener('submit', async ev => {
    ev.preventDefault(); info.hidden = true;
    const r = await run(btn, err, async () => {
      const em = email.value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) { fE.setErr(t('e_email')); throw friendly(t('e_fix')); }
      const { error } = await rf.sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + '/app/owner/#reset' });
      if (error) throw friendly(t(/rate|seconds|many/i.test(error.message || '') ? 'err_slow_down' : 'err_unknown'));
    });
    if (r.ok) { info.hidden = false; info.textContent = t('fp_sent'); }
  });
  frame({ title: t('fp_t'), back: 'auth/in', right: langButton(), name: 'forgot' },
    h('h2', null, t('fp_t')), h('p', { class: 'lead' }, t('fp_l')), form);
}

function resetScreen() {
  if (!S.session) {
    return frame({ title: t('rp_t'), right: langButton(), name: 'reset-expired', side: false },
      h('h2', null, t('rp_gone_t')), h('p', { class: 'lead' }, t('rp_gone_l')),
      h('button', { type: 'button', class: 'btn primary full', onclick: () => { recovery = false; go('forgot'); } }, t('fp_again')),
      h('button', { type: 'button', class: 'btn link', onclick: () => { recovery = false; go('auth/in'); } }, t('au_in_btn')));
  }
  const a = pwInput('password', 'new-password'), b = pwInput('password2', 'new-password');
  const fA = field(t('rp_new'), a.pw, { wrap: a.wrap, hint: t('au_pw_h') }), fB = field(t('rp_again'), b.pw, { wrap: b.wrap });
  const err = h('div', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'btn primary full', 'data-act': 'rp-save' }, t('rp_btn'));
  const form = h('form', { class: 'list', novalidate: true }, fA, fB, err, btn);
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const r = await run(btn, err, async () => {
      if (a.pw.value.length < 8) { fA.setErr(t('e_pw')); throw friendly(t('e_fix')); }
      if (a.pw.value !== b.pw.value) { fB.setErr(t('e_pw_same')); throw friendly(t('e_fix')); }
      const { error } = await rf.sb.auth.updateUser({ password: a.pw.value });
      if (error) throw friendly(t(/different|same/i.test(error.message || '') ? 'e_pw_old' : 'err_unknown'));
    });
    if (!r.ok) return;
    recovery = false; window.RF_OWNER_RECOVERY = false;
    toast(t('rp_done'));
    history.replaceState(null, '', location.pathname + location.search + '#/home');
    await start();
  });
  const email = S.session.user ? S.session.user.email : '';
  frame({ title: t('rp_t'), right: langButton(), name: 'reset', side: false },
    h('h2', null, t('rp_t')), h('p', { class: 'lead' }, t('rp_l')), email ? h('div', { class: 'hint ltr' }, email) : null, form);
}

// ---------------------------------------------------------------- staff without console rights, members
function signOutBtn(err) {
  const b = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'signout' }, t('sign_out'));
  b.addEventListener('click', async () => { const r = await run(b, err, () => rf.signOut()); if (r.ok) { S.session = null; S.gym = null; S.role = null; go('auth/in'); } });
  return b;
}
function noAccessScreen() {
  const err = h('div', { class: 'err', role: 'alert' });
  const staffRow = !!S.staff;
  frame({ title: 'Refka', brand: true, right: langButton(), name: 'no-access', side: false },
    h('h2', null, t(staffRow ? 'na_t' : 'no_owner_t')), h('p', { class: 'lead' }, t(staffRow ? 'na_l' : 'no_owner_l')),
    staffRow && can('desk') ? h('div', { class: 'card' }, h('div', { class: 'hd' }, h('span', { class: 'ic' }, icon('desk')), h('div', { class: 'tx' }, h('b', null, t('na_desk')), h('small', null, t('na_desk_h')))),
      h('a', { class: 'btn primary full', href: deskLink(), 'data-act': 'open-desk' }, t('desk_open'))) : null,
    staffRow ? h('p', { class: 'hint' }, t('na_app')) : null,
    err, signOutBtn(err));
}
function noPermScreen() {
  frame({ title: t('np_t'), tabs: true, name: 'no-perm' },
    h('div', { class: 'empty' }, h('b', null, t('np_t')), h('span', null, t('np_l')),
      h('button', { type: 'button', class: 'btn primary sm', onclick: () => go('home') }, t('np_home'))));
}

// ---------------------------------------------------------------- routing
const isMemberLogin = () => { const u = S.session && S.session.user; return !!(u && u.user_metadata && u.user_metadata.kind === 'member'); };

function view() {
  const [a, b, c] = route();
  if (recovery || a === 'reset') return resetScreen();
  if (!S.session) {
    if (a === 'forgot') return forgotScreen();
    if (a === 'auth' && b === 'staff') return authScreen('staff');
    return authScreen(a === 'auth' && b === 'up' ? 'up' : a === 'auth' && b === 'in' ? 'in' : (S.signup ? 'up' : mem.get('signin') === 'staff' ? 'staff' : S.returning ? 'in' : 'up'));
  }
  if (S.role === 'staff') {
    if (!S.gym || !canManage()) return noAccessScreen();
  } else {
    if (!S.gym) return a === 'setup' && b === '1' ? wizard(1) : go('setup/1', true);
    if (S.gym.status !== 'live') return a === 'setup' ? wizard(parseInt(b, 10) || savedStep()) : go('setup/' + savedStep(), true);
  }
  if (['members', 'money', 'staff', 'scan', 'reports'].includes(a) && !tabAllowed(a)) return noPermScreen();
  switch (a) {
    case 'live': return liveScreen(b === 'new');
    case 'link': return liveScreen(false);
    case 'poster': return posterScreen();
    case 'members':
      if ((b === 'add' || b === 'import') && !can('members')) return noPermScreen();
      return b === 'add' ? addMembersScreen() : b === 'import' ? importScreen() : membersScreen(b === 'f' ? c : null);
    case 'reports': return reportsScreen(b || null, c || null);
    case 'money': return moneyScreen(b || null);
    case 'staff': return b === 'edit' ? (can('staff') ? staffEditScreen(c || null) : noPermScreen()) : staffScreen(b || null, c || null);
    case 'scan': return scanScreen();
    case 'settings':
      if (b === 'desk') return deskScreen();
      if (b === 'messages') return can('settings') || can('members') || can('money') ? messagesScreen() : noPermScreen();
      if (b && !can('settings')) return noPermScreen();
      if (b === 'region') return regionScreen();
      if (b === 'location') return locationScreen();
      return b ? settingsEdit(b) : settingsScreen();
    case 'home': return homeScreen();
    default: return go('home', true);
  }
}

async function start() {
  app().className = 'shell';
  fill(app(), h('div', { class: 'boot' }, h('span', { class: 'spin big' })));
  try {
    S.session = await rf.session();
    S.gym = null; S.staff = null; S.perms = {}; S.staffGyms = [];
    if (!S.session) S.role = null;
    else if (recovery) S.role = isMemberLogin() ? 'staff' : 'owner';
    else if (isMemberLogin()) { S.role = 'staff'; await loadStaff(); }
    else { S.role = 'owner'; await loadGym(); }
  } catch (e) {
    if (e && (e.code === 'not_auth')) { try { await rf.signOut(); } catch (x) { /* already out */ } S.session = null; S.role = null; }
    else if (e && (e.code === 'not_staff' || e.code === 'not_allowed') && S.role === 'staff') { S.staff = null; }
    else return fatal(t(e && e.code === 'not_owner' ? 'err_not_owner' : 'err_offline'), start);
  }
  render();
}

applyLang();
try { S.returning = !!localStorage.getItem('rf_owner_seen'); } catch (e) { S.returning = false; }
S.signup = new URLSearchParams(location.search).get('signup') === '1';   // "Join now" on refka.tech
setRenderer(() => {
  applyLang();
  if (S.session) { try { localStorage.setItem('rf_owner_seen', '1'); } catch (e) { /* private mode */ } }
  view();
});
if (!rf) fatal(t('err_offline'), () => location.reload());
else {
  // The session ran out in the middle of work: back to sign in, nothing is lost on the server.
  window.addEventListener('rf-owner-signedout', async () => { try { await rf.signOut(); } catch (e) { /* already out */ } S.session = null; S.gym = null; S.role = null; go('auth/in'); });
  // The link in the reset email opened this page: supabase-js signs in for the reset only.
  if (rf.sb && rf.sb.auth && rf.sb.auth.onAuthStateChange) {
    rf.sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY' && !recovery) { recovery = true; start(); } });
  }
  start();
}
export { lang, logoMark };
