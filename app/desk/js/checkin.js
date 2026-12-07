// Check-in home: today's counters, one always-focused box for the scanner (card code + Enter), the 6 digit code,
// member number, phone or name, and a big result card with everything the desk needs and the quick actions.
// Codes are checked offline with the cached day keys.
import { t } from './i18n.js';
import { h, fill, icon, sheetOpen, toast, latinDigits, fmtDate, fmtTime, money, nameOf, initial, phoneText } from './ui.js';
import { D, addOp, undoOp, held, now, onChange, sendNow, can, todayGym, gymTz } from './core.js';
import { checkMemberToken, findByCode } from './codes.js';
import { member, members, search, byMemberNo, byCard, standing, daysLeft, packageById, checkinsToday, recentCheckin, counters, ptSubs, loadDetail } from './model.js';
import { memberSheet, decide } from './members.js';
import { renewSheet, freezeSheet, payBalanceSheet, ptSellSheet, ptAttend, guestSheet, takePhoto, useExtra, extraName } from './actions.js';
import { scanSheet } from './camera.js';
import { play } from './sound.js';

let input = null, resultBox = null, current = null, hint = null, shown = null;
// The list of people a name or phone search found: arrows move the choice, Enter on the empty box checks in.
let picks = null, pickAt = 0;
// Keys typed for the box, read by physical key (see codeChar).
let keys = [];
export const currentMember = () => (current ? member(current) : null);
/** Put the focus back in the scan box (after a check-in by mouse or keyboard), unless a sheet is open. */
function refocus() { if (input && document.contains(input) && !sheetOpen()) input.focus({ preventScroll: true }); }
/** A key typed while the focus is somewhere else on the check-in screen (a button, nothing): it goes to the box. */
export function takeKey(e) {
  if (!input || !document.contains(input) || sheetOpen()) return false;
  input.focus({ preventScroll: true });
  if (!input.value) keys = [];
  if (keys) keys.push(codeChar(e.code));
  return true;
}
export function focusCheckin(msg) {
  if (input && document.contains(input)) { input.focus(); input.select(); if (msg && hint) { hint.textContent = msg; hint.classList.add('flash'); } }
}
const cur = () => (D.gym && D.gym.currency) || 'EGP';

// Keys the scanner sends, read by physical key so an Arabic keyboard layout does not turn "rf2." into Arabic letters.
function codeChar(code) {
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1].toLowerCase();
  m = /^(?:Digit|Numpad)(\d)$/.exec(code); if (m) return m[1];
  if (code === 'Period' || code === 'NumpadDecimal') return '.';
  if (code === 'Minus' || code === 'NumpadSubtract') return '-';
  return null;
}

/** Safe photo: only image data URLs from the gym's record. */
export function avatar(m, big) {
  const ok = m && typeof m.photo === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(m.photo);
  return ok ? h('img', { class: 'av photo' + (big ? ' big' : ''), src: m.photo, alt: m.name || '' })
    : h('span', { class: 'av' + (big ? ' big' : '') + ' ' + ((m && m.gender) || ''), 'aria-hidden': 'true' }, initial(m && m.name));
}

export function checkinScreen(main) {
  current = null; shown = null;
  input = h('input', { class: 'input scan', id: 'scan', type: 'text', dir: 'auto', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': t('ci_label'), placeholder: t('ci_ph'), maxlength: 200 });
  hint = h('div', { class: 'hint big-hint', id: 'scan-hint' }, t('ci_hint'));
  resultBox = h('section', { class: 'result', id: 'result', 'aria-live': 'polite', 'aria-label': t('ci_result') }, idle());
  const camBtn = h('button', { type: 'button', class: 'btn ghost big', 'data-act': 'camera', onclick: () => scanSheet(v => handle(v, null).catch(e => console.warn('[desk]', e))) }, icon('cam'), t('ci_camera'));
  const goBtn = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'go', onclick: () => submit() }, t('ci_go'));
  const todayBox = h('aside', { class: 'today card', id: 'today', 'aria-label': t('ci_today') });
  const tiles = h('div', { class: 'counters', id: 'counters' });

  keys = [];
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && picks && !input.value) { e.preventDefault(); movePick(e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) keys.push(codeChar(e.code));
    else if (e.key === 'Backspace' || e.key === 'Delete') keys = null;
  });
  input.addEventListener('input', () => { if (!input.value) keys = []; hint.classList.remove('flash'); hint.textContent = t('ci_hint'); });
  input.addEventListener('paste', () => { keys = null; });
  // Keep the box focused so a scan never goes nowhere (unless a sheet or another field is in use).
  input.addEventListener('blur', () => setTimeout(() => {
    if (!input || !document.contains(input) || sheetOpen()) return;
    const a = document.activeElement;
    if (a && a !== document.body && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    input.focus({ preventScroll: true });
  }, 400));

  function submit() {
    const raw = input.value;
    const alt = keys && keys.length === raw.length && keys.every(Boolean) ? keys.join('') : null;
    keys = [];
    input.value = '';
    if (!raw.trim()) { if (picks) choosePick(); input.focus(); return; }
    picks = null;
    handle(raw, alt).catch(e => { console.warn('[desk]', e); show(card('bad', t('oops'), t('err_unknown'))); });
    input.focus();
  }

  const paint = () => {
    const c = counters();
    fill(tiles,
      tile('checkins', t('ct_checkins'), c.checkins, 'door'), tile('in_gym', t('ct_in_gym'), c.inGym, 'users'),
      tile('joined', t('ct_joined'), c.joined, 'plus'), tile('renewals', t('ct_renewals'), c.renewals, 'sync'),
      tile('cash', t('ct_cash'), money(c.cashIn, cur()), 'cash'));
    const list = checkinsToday(), total = Math.max(c.checkins, list.filter(x => x.status !== 'failed').length);
    fill(todayBox, h('div', { class: 'hd' }, h('h3', null, t('ci_today')), h('b', { class: 'count', id: 'today-count' }, String(total))),
      list.length ? h('ol', { class: 'feed' }, list.slice(0, 60).map(x => {
        const m = member(x.membership_id);
        return h('li', { 'data-op': x.op_id || '' }, h('span', { class: 'tm' }, fmtTime(x.at)),
          h('button', { type: 'button', class: 'lnk', onclick: () => m && memberSheet(m.id) }, m ? m.name : t('unknown_member')),
          x.expired ? h('span', { class: 'pill bad' }, t('ci_expired_tag')) : null,
          x.status === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : x.status === 'failed' ? h('span', { class: 'pill bad' }, t('failed')) : null);
      })) : h('p', { class: 'muted' }, total ? t('ci_today_others', { n: total }) : t('ci_today_none')));
    if (shown && member(shown.id)) showMember(member(shown.id), shown.o, true);
  };
  paint();
  const off = onChange(paint);
  const onEsc = () => { current = null; shown = null; picks = null; show(idle()); input.focus(); };
  window.addEventListener('desk-escape', onEsc);

  fill(main, h('div', { class: 'home' }, tiles,
    h('div', { class: 'ci-grid' },
      h('div', { class: 'ci-main' },
        h('div', { class: 'scanrow' }, h('span', { class: 'scan-ic' }, icon('search')), input, goBtn, camBtn),
        hint, noKeysNote(), resultBox),
      todayBox)));
  input.focus();
  setTimeout(() => { if (input && !sheetOpen()) input.focus(); }, 0);
  return () => { off(); window.removeEventListener('desk-escape', onEsc); input = null; resultBox = null; shown = null; picks = null; clearInterval(undoTick); };
}
const tile = (key, label, value, ic) => h('div', { class: 'tile', 'data-counter': key }, h('span', { class: 'ti' }, icon(ic)),
  h('div', { class: 'tx' }, h('b', { class: 'ltr' }, String(value)), h('span', null, label)));

function noKeysNote() {
  const keys = (D.snap && D.snap.day_keys) || [];
  const day = todayGym();
  if (keys.some(k => k.day === day)) return null;
  return h('div', { class: 'notice warn', id: 'nokeys' }, t('ci_nokeys'));
}
function idle() {
  return h('div', { class: 'idle' }, h('div', { class: 'big-ic' }, icon('door')), h('p', null, t('ci_idle')), h('small', null, t('ci_idle_h')));
}
function show(node) { if (resultBox) fill(resultBox, node); }

// ---------------------------------------------------------------- input handling
// Order (contract v1.2 B): rf2 token, 6 digit rotating code, card code, member number, phone, name.
async function handle(raw, alt) {
  let v = latinDigits(raw).trim();
  const tok = s => /^rf[12]\./i.test(s || '');
  if (!tok(v) && tok(alt)) v = alt;
  if (tok(v)) return token(v);
  const digits = v.replace(/[\s-]/g, '');
  let codeWhy = null;
  if (/^\d{6}$/.test(digits)) {
    const r = await findByCode(digits, [...members().values()], D.snap && D.snap.day_keys, now());
    if (r.ok) return checkin(member(r.membership_id), 'desk');
    codeWhy = r.why;
  }
  const card = byCard(v) || (alt && byCard(alt));
  if (card) return checkin(card, 'card');
  if (/^\d{1,7}$/.test(digits)) {
    const m = byMemberNo(Number(digits));
    if (m) return checkin(m, 'desk');
    if (codeWhy === 'many') return show(card2('warn', t('ci_code_many'), t('ci_code_many_h')));
    if (codeWhy === 'nokey') return show(card2('warn', t('ci_cant_check'), t('ci_nokeys')));
    if (codeWhy) return show(card2('bad', t('ci_code_bad'), t('ci_code_bad_h')));
    if (digits.length <= 5) return show(card2('bad', t('ci_no_number', { n: digits }), t('ci_try_name')));
  }
  // A full phone number is one person: straight in, like a card.
  if (/^\+?\d{8,15}$/.test(digits)) {
    const tail = digits.replace(/^\+/, '').replace(/^0+/, '').slice(-9);
    const exact = [...members().values()].filter(m => m.phone && String(m.phone).replace(/\D/g, '').endsWith(tail));
    if (exact.length === 1) return checkin(exact[0], 'desk');
  }
  const list = search(v, 12);
  if (!list.length) { play('bad'); return show(card2('bad', t('ci_nobody'), t('ci_nobody_h', { q: v }))); }
  current = list.length === 1 ? list[0].id : null;
  shown = null;   // the list stays until the next scan: a repaint must not bring the last member back over it
  picks = list.map(m => m.id); pickAt = 0;
  show(choices(list));
}
const card2 = (k, a, b) => { shown = null; picks = null; return card(k, a, b); };
function movePick(d) {
  if (!picks || !picks.length) return;
  pickAt = (pickAt + d + picks.length) % picks.length;
  if (resultBox) resultBox.querySelectorAll('.choice').forEach((li, i) => { li.classList.toggle('sel', i === pickAt); li.setAttribute('aria-selected', String(i === pickAt)); if (i === pickAt) li.scrollIntoView({ block: 'nearest' }); });
}
function choosePick() {
  const m = picks && member(picks[pickAt]);
  if (!m) return;
  const st = standing(m);
  if (st === 'frozen' || st === 'guest' || st === 'pending') { picks = null; return checkin(m, 'desk'); }   // explains why not
  picks = null;
  checkin(m, 'desk');
}

async function token(v) {
  if (/^rf1\./i.test(v)) {
    if (D.net !== 'online') return show(card2('warn', t('ci_v1_offline'), t('ci_v1_offline_h')));
    try {
      const r = await sendNow('checkin', { code: v, via: 'qr' });
      const m = r.membership_id ? member(r.membership_id) : null;
      if (m) return showMember(m, { done: true, already: r.already ? r.at : null });
      return show(card2(r.expired ? 'bad' : 'ok', r.name || t('ci_welcome'), r.ends ? t('ci_until', { d: fmtDate(r.ends) }) : ''));
    } catch (e) {
      return show(card2('bad', t('ci_bad'), t('ci_bad_h')));
    }
  }
  const r = await checkMemberToken(v, D.snap && D.snap.day_keys, now());
  if (!r.ok) {
    play('bad');
    if (r.why === 'old') return show(card2('bad', t('ci_old'), t('ci_old_h')));
    if (r.why === 'nokey') return show(card2('warn', t('ci_cant_check'), t('ci_nokeys')));
    return show(card2('bad', t('ci_bad'), t('ci_bad_h')));
  }
  const m = member(r.membership_id);
  if (!m) return show(card2('bad', t('ci_bad'), t('ci_not_in_list')));
  return checkin(m, 'qr');
}

/** Check a member in (op with 5 s undo), or explain why not. */
export async function checkin(m, via) {
  if (!m) return;
  current = m.id;
  const st = standing(m);
  if (st === 'guest' || st === 'pending') { play('bad'); return showMember(m, { guest: st }); }
  if (st === 'frozen') { play('bad'); return showMember(m, { frozen: true }); }   // the server refuses check-ins while frozen
  const recent = recentCheckin(m.id);
  if (recent) { play('warn'); return showMember(m, { already: recent.at }); }
  const red = st !== 'ok';
  const op = await addOp('checkin', { membership_id: m.id, via: via === 'qr' ? 'qr' : 'desk', expired: st === 'ended' || st === 'none' });
  showMember(member(m.id), { done: true, op: op.op_id });
  play(red ? 'bad' : 'ok');
  refocus();
}
// The undo of a check-in lives in the result card (no toast piling up over the lists in a rush).
let undoTick = null;
function undoButton(opId, m) {
  const op = D.ops.find(o => o.op_id === opId);
  if (!op || op.status !== 'queued' || !held(op)) return null;
  const cd = h('span', { class: 'cd ltr' });
  const btn = h('button', { type: 'button', class: 'btn sm light undo-in', 'data-act': 'undo-checkin', onclick: async () => {
    if (await undoOp(opId)) { toast(t('undone')); if (current === m.id) showMember(member(m.id), { undone: true }); refocus(); }
  } }, t('undo'), ' ', cd);
  const tick = () => {
    const o = D.ops.find(x => x.op_id === opId), left = o && o.status === 'queued' && held(o) ? Math.ceil((o.hold_until - Date.now()) / 1000) : 0;
    if (left <= 0) { btn.remove(); clearInterval(undoTick); return; }
    cd.textContent = '(' + left + ')';
  };
  clearInterval(undoTick); tick(); undoTick = setInterval(tick, 250);
  return btn;
}
/** A member just added at this desk: his card, with Check in ready. */
export function showFresh(id) { const m = member(id); if (m) { showMember(m, { fresh: true }); refocus(); } }

// ---------------------------------------------------------------- cards
function card(kind, title, body) {
  return h('div', { class: 'rcard ' + kind, 'data-result': kind }, h('div', { class: 'mark' }, icon(kind === 'ok' ? 'check' : kind === 'warn' ? 'warn' : 'x')),
    h('div', { class: 'tx' }, h('h2', null, title), body ? h('p', null, body) : null));
}
const fact = (key, label, value, cls) => h('div', { class: 'fact ' + (cls || ''), 'data-fact': key }, h('span', null, label), h('b', null, value));

function extrasFact(m) {
  const ex = Object.entries(m.extras_left || {}).filter(([, n]) => Number(n) > 0);
  return ex.length ? fact('extras', t('f_extras'), ex.map(([k, n]) => extraName(k) + ' ' + n).join('  ·  ')) : null;
}
function freezeText(m, st) {
  if (st === 'frozen') return t('frozen_until', { d: fmtDate(m.frozen_until) });
  if (m.frozen_from && m.frozen_from > todayGym()) return t('frozen_from', { d: fmtDate(m.frozen_from) });
  return t('fz_days_left', { n: m.freeze_days_left || 0 });
}
export function memberFacts(m) {
  const pk = packageById(m.package_id), st = standing(m), pts = ptSubs(m.id).filter(p => p.status !== 'done' && p.sessions_left > 0);
  return [
    fact('package', t('col_package'), pk ? nameOf(pk) : t('no_package')),
    fact('starts', t('col_starts'), m.starts ? fmtDate(m.starts) : '-'),
    fact('ends', st === 'ended' ? t('ended_on') : t('col_ends'), m.ends ? fmtDate(m.ends) : '-', st === 'ended' ? 'bad' : ''),
    fact('visits', t('f_visits'), m.visits_left == null ? t('unlimited') : String(m.visits_left), m.visits_left === 0 ? 'bad' : m.visits_left != null && m.visits_left <= 2 ? 'warn' : ''),
    fact('guests', t('f_guests'), String(m.guest_passes_left || 0)),
    fact('balance', t('f_balance'), m.balance_due > 0 ? money(m.balance_due, cur()) : t('none'), m.balance_due > 0 ? 'warn' : ''),
    fact('freeze', t('f_freeze'), freezeText(m, st), st === 'frozen' ? 'info' : ''),
    extrasFact(m),
    fact('pt', t('f_pt'), pts.length ? pts.map(p => t('pt_left_with', { n: p.sessions_left, tr: p.trainer || '' })).join('  ·  ') : t('none')),
    // v1.3: is he in the members app (reminders reach him), or should reception suggest it?
    m.app == null ? null : fact('app', t('f_app'), m.app ? t('app_yes') : t('app_no'), m.app ? 'ok' : 'info'),
  ];
}

export function quickActions(m, o = {}) {
  const st = standing(m), pts = ptSubs(m.id).filter(p => p.sessions_left > 0 && p.status !== 'done');
  const b = (act, label, fn, cls, kb) => h('button', { type: 'button', class: 'btn ' + (cls || 'ghost'), 'data-act': act, onclick: fn }, label, kb ? h('kbd', null, kb) : null);
  const red = st === 'ended' || st === 'none' || st === 'novisits';
  return h('div', { class: 'qa', role: 'group', 'aria-label': t('qa_label') },
    st !== 'pending' ? b('renew', red ? t('ci_renew_now') : t('ci_renew'), () => renewSheet(m.id), red ? 'danger-solid' : 'primary', 'F4') : null,
    st !== 'pending' && st !== 'guest' ? b('freeze', st === 'frozen' ? t('qa_unfreeze') : t('qa_freeze'), () => freezeSheet(m.id)) : null,
    m.balance_due > 0 ? b('pay-balance', t('qa_pay'), () => payBalanceSheet(m.id), 'warn') : null,
    st !== 'pending' && st !== 'guest' ? b('sell-pt', t('qa_pt'), () => ptSellSheet(m.id)) : null,
    pts.length ? b('pt-session', t('qa_pt_session'), () => ptAttend(pts[0], m)) : null,
    m.guest_passes_left > 0 && (st === 'ok' || st === 'novisits') ? b('guest-visit', t('qa_guest'), () => guestSheet(m.id)) : null,
    ...Object.entries(m.extras_left || {}).filter(([, n]) => Number(n) > 0 && st !== 'pending' && st !== 'guest').map(([k]) => b('use-extra', t('qa_extra', { k: extraName(k) }), () => useExtra(m, k))),
    b('take-photo', t('qa_photo'), () => takePhoto(m.id)),
    (o.undone || o.already) && st !== 'frozen' ? b('checkin-anyway', t('ci_again'), () => forceCheckin(m)) : null,
    (o.unfrozen || o.fresh) && st !== 'frozen' && st !== 'pending' && st !== 'guest' ? b('checkin-anyway', t('ci_checkin'), () => checkin(m, 'desk'), 'ok') : null,
    o.inProfile ? null : b('open-member', t('ci_open'), () => memberSheet(m.id)));
}

function showMember(m, o = {}, repaint) {
  const st = standing(m), left = daysLeft(m.ends);
  // The card follows what was just done to him from it: frozen now, or the freeze lifted.
  if (repaint && !o.guest) {
    if (o.frozen && st !== 'frozen') o = { unfrozen: true };
    else if (!o.frozen && st === 'frozen') o = { frozen: true };
  }
  shown = { id: m.id, o };
  picks = null;
  if (!repaint) loadDetail(m.id);
  const red = o.guest || o.frozen || (st !== 'ok' && st !== 'frozen');
  const kind = o.undone || o.unfrozen || o.fresh ? 'neutral' : o.already ? 'warn' : o.frozen ? 'info' : red ? 'bad' : 'ok';
  const ago = Math.abs(left || 0);
  const headline = o.undone ? t('ci_undone') : o.unfrozen ? t('ci_unfrozen') : o.fresh ? t('ci_fresh', { n: m.member_no != null ? '#' + m.member_no : '' })
    : o.guest === 'pending' ? t('ci_pending') : o.guest ? t('ci_guest')
    : o.frozen ? t('ci_frozen', { d: fmtDate(m.frozen_until) }) : o.already ? t('ci_already', { t: fmtTime(o.already) })
      : st === 'none' ? t('ci_no_end') : st === 'novisits' ? t('ci_no_visits') : st === 'ended' ? (ago <= 1 ? t('ci_ended_' + ago) : t('ci_ended', { n: ago })) : t('ci_welcome');
  const node = h('div', { class: 'rcard member ' + kind, 'data-result': kind, 'data-member': m.id, 'data-state': st },
    h('div', { class: 'strip' }, h('span', { class: 'mark' }, icon(kind === 'ok' ? 'check' : kind === 'bad' ? 'x' : kind === 'info' ? 'lock' : 'warn')), h('b', { class: 'headline' }, headline),
      m.balance_due > 0 ? h('span', { class: 'owe', 'data-owe': m.balance_due }, t('owes', { a: money(m.balance_due, cur()) })) : null,
      o.done && o.op ? undoButton(o.op, m) : null),
    h('div', { class: 'who' },
      avatar(m, true),
      h('div', { class: 'tx' },
        h('h2', { class: 'nm' }, m.name),
        h('div', { class: 'meta' }, m.member_no != null ? h('span', { class: 'no ltr' }, '#' + m.member_no) : null,
          m.card_code ? h('span', { class: 'ltr card-code', title: t('card_code') }, icon('card'), m.card_code) : null,
          m.status === 'pending' ? h('span', { class: 'pill warn' }, t('st_pending_identity')) : null,
          m.app == null ? null : h('span', { class: 'pill ' + (m.app ? 'done' : 'todo'), 'data-app': m.app ? 'yes' : 'no', title: m.app ? t('app_yes') : t('app_suggest') }, m.app ? t('app_yes') : t('app_no')))),
      h('div', { class: 'left ' + (red ? 'bad' : st === 'frozen' ? 'info' : left != null && left <= 7 ? 'warn' : 'ok') },
        h('b', { class: 'days' }, left == null ? '-' : String(Math.max(0, left))), h('span', null, t('days_left')))),
    h('div', { class: 'facts' }, memberFacts(m)),
    m.notes ? h('p', { class: 'notes' }, icon('note'), h('span', null, m.notes)) : null,
    o.guest ? h('p', { class: 'muted pad' }, o.guest === 'pending' ? t('mem_claim_h') : t('ci_guest_h')) : null,
    o.guest ? decideRow(m) : null,
    quickActions(m, o));
  if (resultBox) fill(resultBox, node);
  if (!repaint) current = m.id;
}
function decideRow(m) {
  const err = h('div', { class: 'err', role: 'alert' });
  if (D.net !== 'online') return h('p', { class: 'muted pad' }, t('needs_net'));
  return h('div', { class: 'row pad' },
    h('button', { type: 'button', class: 'btn ok big', 'data-act': 'approve', onclick: async e => { if (await decide(e.currentTarget, err, m, true)) { const n = member(m.id); if (n) showMember(n, {}); } } }, t('approve')),
    h('button', { type: 'button', class: 'btn danger big', 'data-act': 'reject', onclick: async e => { if (await decide(e.currentTarget, err, m, false)) { shown = null; show(idle()); } } }, t('reject')), err);
}
async function forceCheckin(m) {
  const op = await addOp('checkin', { membership_id: m.id, via: 'desk', expired: standing(m) !== 'ok' });
  showMember(member(m.id), { done: true, op: op.op_id });
  play(standing(m) === 'ok' ? 'ok' : 'bad');
  refocus();
}
function choices(list) {
  return h('div', { class: 'choices', 'data-result': 'list' }, h('h3', null, list.length === 1 ? t('ci_pick_1') : t('ci_pick', { n: list.length })),
    h('ul', { role: 'listbox', 'aria-label': t('ci_result') }, list.map((m, i) => {
      const st = standing(m), left = daysLeft(m.ends);
      return h('li', { class: 'choice' + (i === 0 ? ' sel' : ''), 'data-member': m.id, role: 'option', 'aria-selected': String(i === 0) },
        h('button', { type: 'button', class: 'pick', onclick: () => memberSheet(m.id) },
          avatar(m),
          h('span', { class: 'tx' }, h('b', null, m.name), h('small', { class: 'ltr' }, [m.member_no != null ? '#' + m.member_no : '', m.card_code || '', phoneText(m.phone)].filter(Boolean).join('  '))),
          statusPill(st, left)),
        st === 'frozen' || st === 'guest' || st === 'pending' ? null : h('button', { type: 'button', class: 'btn primary', 'data-act': 'checkin', onclick: () => checkin(m, 'desk') }, t('ci_checkin')));
    })));
}
export function statusPill(st, left) {
  const map = { ok: ['done', t('days_n', { n: left })], guest: ['warn', t('guest')], pending: ['warn', t('st_pending_identity')], frozen: ['info', t('st_frozen')],
    novisits: ['bad', t('st_no_visits')], ended: ['bad', t('ended')], none: ['bad', t('ended')] };
  const [cls, txt] = map[st] || map.none;
  return h('span', { class: 'pill ' + (st === 'ok' && left <= 7 ? 'warn' : cls) }, txt);
}
export { can };
