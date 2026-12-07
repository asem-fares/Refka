// Staff clock-in/out (contract v1.1 section 4). Opened by the phone camera from the desk's rotating code:
//   /app/clock/?g=<slug>&t=<token>
// Sign in once (phone + PIN, the session is remembered), share location, then staff_clock toggles in/out.
import { t, errCode, errText, applyLang, lang, setLang, ftime, latin } from '../m/i18n.js';
import { h, fill, icon, btn, field, act, applyGym, gymLogo, note, phoneInput } from '../m/ui.js';
import { country, dialText, phoneExample, timeIn } from '../lib/region.js';

const rf = window.rf;
const R = () => document.getElementById('root');
const q = new URLSearchParams(location.search);
const C = { slug: (q.get('g') || '').trim().toLowerCase(), token: (q.get('t') || '').trim(), gym: null, step: 'boot', phone: '' };
const L2 = (en, ar) => (lang() === 'ar' ? (ar || en) : (en || ar)) || '';
const gymName = () => (C.gym ? L2(C.gym.name, C.gym.name_ar) : '');
const cc = () => country(C.gym && C.gym.country).code;
// Times are the gym's clock (its time zone), whatever zone this phone is set to.
const gymTime = at => (C.gym && C.gym.timezone ? timeIn(Date.parse(at) || Date.now(), C.gym.timezone) : ftime(at));

function page(name, ...kids) {
  const langb = h('button', { type: 'button', class: 'langb', lang: lang() === 'ar' ? 'en' : 'ar', onclick: () => { setLang(lang() === 'ar' ? 'en' : 'ar'); paint(); } }, icon('globe', 16), t('otherLang'));
  fill(R(), h('main', { class: 'entry ck', 'data-screen': name },
    h('div', { class: 'between' }, C.gym ? h('div', { class: 'gymh' }, gymLogo(C.gym), h('b', null, gymName())) : h('span'), langb),
    ...kids, h('div', { class: 'pw' }, t('powered'))));
}
function result(kind, ic, title, big, lines, actions) {
  page('ck-' + kind, h('section', { class: 'card res ' + kind, id: 'ckresult', 'data-result': kind },
    h('span', { class: 'bigic' }, icon(ic, 44)), h('div', { class: 'kind' }, title), big ? h('div', { class: 'when ltr', id: 'cktime' }, big) : null, ...(lines || [])),
    ...(actions || []));
}
const scanAgain = () => note(t('ckScanAgain'), 'qr');

/* ---------- screens ---------- */
function paint() {
  applyLang();
  document.title = C.gym ? t('ckTitle') + ' · ' + gymName() : t('ckTitle');
  const s = C.step;
  if (s === 'boot' || s === 'working') return page(s, h('div', { class: 'center', style: { 'margin-top': '18vh' } }, h('span', { class: 'spin' }), h('p', { class: 'mu', role: 'status' }, s === 'working' ? t('ckWorking') : t('loading'))));
  if (s === 'notoken') return result('bad', 'qr', t('ckNoTokH'), null, [h('p', { class: 'mu' }, t('ckNoTokP'))]);
  if (s === 'nogym') return result('bad', 'search', t('badGymH'), null, [h('p', { class: 'mu' }, t('ckNoTokP'))]);
  if (s === 'fail') return result('bad', 'wifioff', t('loadFailH'), null, [h('p', { class: 'mu' }, C.msg || t('loadFailP'))], [btn(t('retry'), start, 'wide sec')]);
  if (s === 'auth') return authScreen();
  if (s === 'loc') return locScreen();
  if (s === 'done') return doneScreen();
  if (s === 'err') return errScreen();
}

function authScreen() {
  const phoneBox = phoneInput({ name: 'phone', value: C.phone || '' }, dialText(cc()), phoneExample(cc())), phone = phoneBox.input;
  const pin = h('input', { class: 'in num', type: 'password', inputmode: 'numeric', autocomplete: 'current-password', name: 'pin', maxlength: '6', pattern: '[0-9]*' });
  const pin2 = h('input', { class: 'in num', type: 'password', inputmode: 'numeric', autocomplete: 'new-password', name: 'pin2', maxlength: '6', pattern: '[0-9]*' });
  for (const el of [pin, pin2]) el.addEventListener('input', () => { const v = latin(el.value).replace(/[^\d]/g, '').slice(0, 6); if (v !== el.value) el.value = v; });
  const forgotBox = h('div', { class: 'col', id: 'forgotbox' });
  const forgot = h('button', { type: 'button', class: 'linkb forgotb', id: 'forgotpin', onclick: () => fill(forgotBox, note(t('ckForgotP'), 'lock')) }, t('forgotPin'));
  const err = h('div', { class: 'err', role: 'alert' });
  const extra = h('div', { class: 'col' });
  const go = btn(t('ckSignIn'), null, 'wide', { type: 'submit' });
  let mode = 'in';
  const setMode = m => {
    mode = m;
    if (m === 'in') { fill(extra); go.textContent = t('ckSignIn'); }
    if (m === 'offer') fill(extra, h('div', { class: 'card warn', id: 'noacc' }, h('h3', null, t('noAccH')), h('p', { class: 'mu' }, t('ckNoAccP')),
      btn(t('createAcc'), () => { setMode('up'); pin2.focus(); }, 'gold wide')));
    if (m === 'up') { go.textContent = t('createAcc'); fill(extra, h('div', { class: 'card', id: 'newacc' }, h('p', { class: 'mu' }, t('newAccP')), field(t('pin2L'), pin2))); }
  };
  phone.addEventListener('input', () => { if (mode === 'offer') setMode('in'); });
  const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => {
    ev.preventDefault(); err.textContent = '';
    if (!rf.validPhone(phone.value, cc())) { err.textContent = t('e_phone', { ex: phoneExample(cc()) }); phone.focus(); return; }
    if (!rf.validPin(pin.value)) { err.textContent = t('e_pin'); pin.focus(); return; }
    if (mode === 'up' && pin2.value !== pin.value) { err.textContent = t('e_pin2'); pin2.focus(); return; }
    C.phone = phone.value;
    act(go, async () => {
      try {
        if (mode === 'up') { const d = await rf.memberSignUp(phone.value, pin.value, cc()); if (!d || !d.session) await rf.memberSignIn(phone.value, pin.value, cc()); }
        else await rf.memberSignIn(phone.value, pin.value, cc());
      } catch (x) { if (x && x.code === 'bad_login' && mode !== 'up') { setMode('offer'); return; } throw x; }
      await afterAuth();
    });
  } }, field(t('phoneL'), phoneBox), field(t('pinL'), pin), forgot, forgotBox, extra, err, go);
  page('ck-auth', h('div', { class: 'col' }, h('h1', { class: 'big' }, t('ckAuthH')), h('p', { class: 'mu' }, t('ckAuthP', { g: gymName() }))), form,
    note(t('ckRemember'), 'lock'));
}

function locScreen() {
  const go = btn([icon('pin', 18), t('ckLocGo')], () => act(go, clock), 'wide big', { id: 'ckgo' });
  page('ck-loc', h('section', { class: 'card whybox' },
    h('span', { class: 'bigic' }, icon('pin', 32)), h('h1', { class: 'big' }, t('ckLocH')), h('p', null, t('ckLocP', { g: gymName() })),
    h('ul', null, h('li', null, t('ckLoc1')), h('li', null, t('ckLoc2')))), h('div', { class: 'errhost' }, go));
}

function doneScreen() {
  const r = C.res || {};
  const out = r.kind === 'out';
  const late = Number(r.late_minutes) > 0 ? Number(r.late_minutes) : 0;
  const flags = [].concat(r.flags || []);
  const newDev = r.new_device === true || flags.includes('new_device');
  const lines = [h('p', { class: 'mu' }, gymName())];
  if (late) lines.push(h('span', { class: 'tag warn late', id: 'cklate' }, t('ckLate', { n: late })));
  if (newDev) lines.push(note(t('ckNewDevice'), 'info'));
  result(out ? 'out' : 'ok', out ? 'out' : 'check', out ? t('ckOut') : t('ckIn'), gymTime(r.at || new Date().toISOString()), lines, [h('div', { id: 'ckflags', 'data-flags': flags.join(' ') + (newDev ? ' new_device' : '') }), note(out ? t('ckOutNext') : t('ckInNext'), 'clock')]);
}

const ERRS = {
  expired: ['qr', 'ckExpH', 'ckExpP'], bad_token: ['qr', 'ckExpH', 'ckExpP'], far_away: ['pin', 'ckFarH', 'ckFarP'],
  loc_off: ['pin', 'ckLocOffH', 'ckLocOffP'], loc_fail: ['pin', 'ckLocFailH', 'ckLocFailP'],
  not_staff: ['ban', 'ckNotStaffH', 'ckNotStaffP'], not_allowed: ['ban', 'ckNotStaffH', 'ckNotStaffP'],
  too_soon: ['clock', 'ckSoonH', 'ckSoonP'], offline: ['wifioff', 'loadFailH', 'loadFailP'],
};
function errScreen() {
  const code = C.code;
  const e = ERRS[code];
  const acts = [];
  if (code === 'far_away' || code === 'loc_fail' || code === 'offline') acts.push(btn(t('retry'), () => { C.step = 'loc'; paint(); }, 'wide sec', { id: 'ckretry' }));
  if (code === 'loc_off') acts.push(btn(t('retry'), () => { C.step = 'loc'; paint(); }, 'wide sec', { id: 'ckretry' }));
  if (code === 'not_staff' || code === 'not_allowed') acts.push(btn(t('ckOtherNum'), async () => { try { await rf.signOut(); } catch (x) { /* ignore */ } C.step = 'auth'; paint(); }, 'wide sec', { id: 'ckother' }));
  if (code === 'expired' || code === 'bad_token') acts.push(scanAgain());
  if (e) return result('bad', e[0], t(e[1]), null, [h('p', { class: 'mu', id: 'ckerr', 'data-code': code }, t(e[2], { g: gymName() }))], acts);
  result('bad', 'info', t('ckFailH'), null, [h('p', { class: 'mu', id: 'ckerr', 'data-code': code }, C.msg || errText({ code }))], [btn(t('retry'), () => { C.step = 'loc'; paint(); }, 'wide sec')]);
}

/* ---------- flow ---------- */
// A random id kept on this phone. The server stores the first one and flags any other (new_device).
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
let memId = null;
function deviceId() {
  const K = 'rf_device_id';
  try {
    let v = localStorage.getItem(K);
    if (!v || !/^[A-Za-z0-9_-]{8,100}$/.test(v)) { v = newId(); localStorage.setItem(K, v); }
    return v;
  } catch (e) { return memId || (memId = newId()); }     // private mode: a new id each visit, the owner sees it flagged
}
function position() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(Object.assign(new Error('loc'), { code: 'loc_fail' }));
    navigator.geolocation.getCurrentPosition(res, e => rej(Object.assign(new Error('loc'), { code: e && e.code === 1 ? 'loc_off' : 'loc_fail' })), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
async function clock() {
  let pos;
  try { pos = await position(); }
  catch (e) { C.code = e.code; C.step = 'err'; return paint(); }
  C.step = 'working'; paint();
  try {
    C.res = await rf.rpc('staff_clock', { p_gym: C.gym.id, p_token: C.token, p_lat: pos.coords.latitude, p_lng: pos.coords.longitude,
      p_accuracy: Math.round(pos.coords.accuracy || 0), p_device_id: deviceId() });
    C.step = 'done';
    try { history.replaceState(null, '', location.pathname + '?g=' + encodeURIComponent(C.slug)); } catch (x) { /* ignore */ }
  } catch (e) {
    const c = errCode(e);
    if (c === 'not_auth') { try { await rf.signOut(); } catch (x) { /* ignore */ } C.step = 'auth'; return paint(); }
    C.code = c; C.msg = ERRS[c] ? null : errText(e); C.step = 'err';
  }
  paint();
}
async function afterAuth() {
  // permission already granted: no extra tap, the code is only valid for about a minute
  let granted = false;
  try { granted = navigator.permissions && (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'; } catch (e) { /* Safari: ask */ }
  if (granted) { C.step = 'working'; paint(); return clock(); }
  C.step = 'loc'; paint();
}
async function start() {
  applyLang();
  C.step = 'boot'; paint();
  if (!C.slug) { C.step = 'notoken'; return paint(); }
  try {
    C.gym = await rf.rpc('gym_public', { p_slug: C.slug });
    if (!C.gym) { C.step = 'nogym'; return paint(); }
    applyGym(C.gym.brand);
    if (C.gym.country) rf.setCountry(C.gym.country);
    if (!C.token) { C.step = 'notoken'; return paint(); }
    if (await rf.session()) return afterAuth();
    C.step = 'auth'; paint();
  } catch (e) { C.step = 'fail'; C.msg = errCode(e) === 'offline' || errCode(e) === 'unknown' ? null : errText(e); paint(); }
}

if (!rf) {
  R().textContent = 'Could not load. Check your internet and scan again. · معرفناش نحمّل. راجع النت وصوّر الكود تاني.';
} else {
  start();
  if ('serviceWorker' in navigator && window.isSecureContext) window.addEventListener('load', () => navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {}), { once: true });
}
