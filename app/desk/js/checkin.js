// Check-in: one always-focused box for the USB scanner (types the code and Enter), a 6 digit code,
// a member number, a phone or a name. Codes are checked offline with the cached day keys.
import { t } from './i18n.js';
import { h, fill, icon, sheet, sheetOpen, undoBar, toast, latinDigits, fmtDate, fmtTime, nameOf, initial } from './ui.js';
import { D, addOp, undoOp, now, onChange, sendNow } from './core.js';
import { checkMemberToken, findByCode } from './codes.js';
import { member, members, search, byMemberNo, standing, daysLeft, packageById, checkinsToday, recentCheckin } from './model.js';
import { memberSheet, renewSheet, decide } from './members.js';

let input = null, resultBox = null, current = null, hint = null;
export const currentMember = () => (current ? member(current) : null);
export function focusCheckin(msg) {
  if (input && document.contains(input)) { input.focus(); input.select(); if (msg && hint) { hint.textContent = msg; hint.classList.add('flash'); } }
}

// Keys the scanner sends, read by physical key so an Arabic keyboard layout does not turn "rf2." into Arabic letters.
function codeChar(code) {
  let m = /^Key([A-Z])$/.exec(code); if (m) return m[1].toLowerCase();
  m = /^(?:Digit|Numpad)(\d)$/.exec(code); if (m) return m[1];
  if (code === 'Period' || code === 'NumpadDecimal') return '.';
  if (code === 'Minus' || code === 'NumpadSubtract') return '-';
  return null;
}

export function checkinScreen(main) {
  current = null;
  input = h('input', { class: 'input scan', id: 'scan', type: 'text', dir: 'auto', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': t('ci_label'), placeholder: t('ci_ph'), maxlength: 200 });
  hint = h('div', { class: 'hint big-hint', id: 'scan-hint' }, t('ci_hint'));
  resultBox = h('section', { class: 'result', id: 'result', 'aria-live': 'polite' }, idle());
  const camBtn = h('button', { type: 'button', class: 'btn ghost big', 'data-act': 'camera', onclick: cameraSheet }, icon('cam'), t('ci_camera'));
  const goBtn = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'go', onclick: () => submit() }, t('ci_go'));
  const todayBox = h('aside', { class: 'today card', id: 'today' });

  let keys = [];
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); return; }
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) keys.push(codeChar(e.code));
    else if (e.key === 'Backspace' || e.key === 'Delete') keys = null;
  });
  input.addEventListener('input', () => { if (!input.value) keys = []; hint.classList.remove('flash'); hint.textContent = t('ci_hint'); });
  input.addEventListener('paste', () => { keys = null; });
  // Keep the box focused so a scan never goes nowhere (unless a sheet or another field is in use).
  input.addEventListener('blur', () => setTimeout(() => {
    if (!document.contains(input) || sheetOpen()) return;
    const a = document.activeElement;
    if (a && a !== document.body && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    input.focus({ preventScroll: true });
  }, 400));

  function submit() {
    const raw = input.value;
    const alt = keys && keys.length === raw.length && keys.every(Boolean) ? keys.join('') : null;
    keys = [];
    input.value = '';
    if (!raw.trim()) { input.focus(); return; }
    handle(raw, alt).catch(e => { console.warn('[desk]', e); show(card('bad', t('oops'), t('err_unknown'))); });
    input.focus();
  }

  const paintToday = () => {
    const list = checkinsToday();
    fill(todayBox, h('div', { class: 'hd' }, h('h3', null, t('ci_today')), h('b', { class: 'count', id: 'today-count' }, String(list.length))),
      list.length ? h('ol', { class: 'feed' }, list.slice(0, 40).map(c => {
        const m = member(c.membership_id);
        return h('li', { 'data-op': c.op_id || '' }, h('span', { class: 'tm' }, fmtTime(c.at)),
          h('button', { type: 'button', class: 'lnk', onclick: () => m && memberSheet(m.id) }, m ? m.name : t('unknown_member')),
          c.expired ? h('span', { class: 'pill bad' }, t('ci_expired_tag')) : null,
          c.status === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : c.status === 'failed' ? h('span', { class: 'pill bad' }, t('failed')) : null);
      })) : h('p', { class: 'muted' }, t('ci_today_none')));
  };
  paintToday();
  const off = onChange(paintToday);
  const onEsc = () => { current = null; show(idle()); input.focus(); };
  window.addEventListener('desk-escape', onEsc);

  fill(main, h('div', { class: 'ci-grid' },
    h('div', { class: 'ci-main' },
      h('div', { class: 'scanrow' }, h('span', { class: 'scan-ic' }, icon('search')), input, goBtn, camBtn),
      hint, noKeysNote(), resultBox),
    todayBox));
  input.focus();
  setTimeout(() => { if (input && !sheetOpen()) input.focus(); }, 0);
  return () => { off(); window.removeEventListener('desk-escape', onEsc); input = null; resultBox = null; };
}

function noKeysNote() {
  const keys = (D.snap && D.snap.day_keys) || [];
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(now()));
  if (keys.some(k => k.day === day)) return null;
  return h('div', { class: 'notice warn', id: 'nokeys' }, t('ci_nokeys'));
}

function idle() {
  return h('div', { class: 'idle' }, h('div', { class: 'big-ic' }, icon('door')), h('p', null, t('ci_idle')));
}
function show(node) { if (resultBox) fill(resultBox, node); }

// ---------------------------------------------------------------- input handling
async function handle(raw, alt) {
  let v = latinDigits(raw).trim();
  const tok = s => /^rf[12]\./i.test(s || '');
  if (!tok(v) && tok(alt)) v = alt;
  if (tok(v)) return token(v);
  const digits = v.replace(/[\s-]/g, '');
  if (/^\d+$/.test(digits)) {
    if (digits.length === 6) {
      const r = await findByCode(digits, [...members().values()], D.snap && D.snap.day_keys, now());
      if (r.ok) return checkin(member(r.membership_id), 'desk');
      const byNo = byMemberNo(Number(digits));
      if (byNo) return checkin(byNo, 'desk');
      if (r.why === 'nokey') return show(card('warn', t('ci_cant_check'), t('ci_nokeys')));
      if (r.why === 'many') return show(card('warn', t('ci_code_many'), t('ci_code_many_h')));
      return show(card('bad', t('ci_code_bad'), t('ci_code_bad_h')));
    }
    if (digits.length <= 5) {
      const m = byMemberNo(Number(digits));
      if (m) return checkin(m, 'desk');
      return show(card('bad', t('ci_no_number', { n: digits }), t('ci_try_name')));
    }
  }
  const list = search(v, 12);
  if (!list.length) return show(card('bad', t('ci_nobody'), t('ci_nobody_h', { q: v })));
  current = list.length === 1 ? list[0].id : null;
  show(choices(list, v));
}

async function token(v) {
  if (/^rf1\./i.test(v)) {
    // v1 tokens are checked by the server only.
    if (D.net !== 'online') return show(card('warn', t('ci_v1_offline'), t('ci_v1_offline_h')));
    try {
      const r = await sendNow('checkin', { code: v, via: 'qr' });
      const m = r.membership_id ? member(r.membership_id) : null;
      if (m) return showMember(m, { done: true, already: r.already, expired: r.expired });
      return show(card(r.expired ? 'bad' : 'ok', r.name || t('ci_welcome'), r.ends ? t('ci_until', { d: fmtDate(r.ends) }) : ''));
    } catch (e) {
      return show(card('bad', e.code === 'expired' ? t('ci_old') : t('ci_bad'), e.code === 'expired' ? t('ci_old_h') : t('ci_bad_h')));
    }
  }
  const r = await checkMemberToken(v, D.snap && D.snap.day_keys, now());
  if (!r.ok) {
    if (r.why === 'old') return show(card('bad', t('ci_old'), t('ci_old_h')));
    if (r.why === 'nokey') return show(card('warn', t('ci_cant_check'), t('ci_nokeys')));
    return show(card('bad', t('ci_bad'), t('ci_bad_h')));
  }
  const m = member(r.membership_id);
  if (!m) return show(card('bad', t('ci_bad'), t('ci_not_in_list')));
  return checkin(m, 'qr');
}

/** Check a member in (op with 5 s undo), or explain why not. */
export async function checkin(m, via) {
  if (!m) return;
  current = m.id;
  const st = standing(m);
  if (st === 'guest' || st === 'pending') { beep(false); return showMember(m, { guest: st }); }
  const recent = recentCheckin(m.id);
  if (recent) return showMember(m, { already: recent.at });
  const expired = st !== 'ok';
  const op = await addOp('checkin', { membership_id: m.id, via: via || 'desk', expired });
  showMember(m, { done: true, expired, op });
  undoBar(t(expired ? 'ci_done_red' : 'ci_done_toast', { name: m.name }), 5000, async () => {
    if (await undoOp(op.op_id)) { toast(t('undone')); if (current === m.id) showMember(m, { undone: true }); }
  }, null);
  if (!expired) beep(true); else beep(false);
}

// ---------------------------------------------------------------- cards
function card(kind, title, body) {
  return h('div', { class: 'rcard ' + kind, 'data-result': kind }, h('div', { class: 'mark' }, icon(kind === 'ok' ? 'check' : kind === 'warn' ? 'warn' : 'x')),
    h('div', { class: 'tx' }, h('h2', null, title), body ? h('p', null, body) : null));
}
function showMember(m, o = {}) {
  const st = standing(m), left = daysLeft(m.ends), pk = packageById(m.package_id);
  const red = o.guest || st !== 'ok';
  const kind = o.undone ? 'neutral' : o.already ? 'warn' : red ? 'bad' : 'ok';
  const headline = o.undone ? t('ci_undone') : o.guest === 'pending' ? t('ci_pending') : o.guest ? t('ci_guest') : o.already ? t('ci_already', { t: fmtTime(o.already) })
    : st === 'none' ? t('ci_no_end') : red ? t('ci_ended', { n: Math.abs(left || 0) }) : t('ci_welcome');
  const renew = h('button', { type: 'button', class: 'btn big ' + (red ? 'danger-solid' : 'ghost'), 'data-act': 'renew', onclick: () => renewSheet(m.id) },
    red ? t('ci_renew_now') : t('ci_renew'), h('kbd', null, 'F4'));
  show(h('div', { class: 'rcard member ' + kind, 'data-result': kind, 'data-member': m.id },
    h('div', { class: 'strip' }, h('span', { class: 'mark' }, icon(kind === 'ok' ? 'check' : kind === 'bad' ? 'x' : 'warn')), h('b', { class: 'headline' }, headline)),
    h('div', { class: 'who' },
      h('span', { class: 'av big ' + (m.gender || '') }, initial(m.name)),
      h('div', { class: 'tx' },
        h('h2', { class: 'nm' }, m.name),
        h('div', { class: 'meta' }, m.member_no != null ? h('span', { class: 'no ltr' }, '#' + m.member_no) : null,
          h('span', null, pk ? nameOf(pk) : t('no_package')), m.status === 'pending' ? h('span', { class: 'pill warn' }, t('st_pending_identity')) : null)),
      h('div', { class: 'left ' + (red ? 'bad' : left != null && left <= 7 ? 'warn' : 'ok') },
        h('b', { class: 'days' }, left == null ? '-' : String(Math.max(0, left))), h('span', null, t('days_left')),
        m.ends ? h('small', null, (red ? t('ended_on') : t('ends_on')) + ' ' + fmtDate(m.ends)) : null)),
    o.guest ? h('p', { class: 'muted' }, o.guest === 'pending' ? t('mem_claim_h') : t('ci_guest_h')) : null,
    o.guest ? decideRow(m) : null,
    h('div', { class: 'row' }, o.guest === 'pending' ? null : renew,
      !o.done && !o.guest && !o.already && !o.undone ? null : null,
      (o.undone || o.already) && !o.guest ? h('button', { type: 'button', class: 'btn ghost big', 'data-act': 'checkin-anyway', onclick: () => forceCheckin(m) }, t('ci_again')) : null,
      h('button', { type: 'button', class: 'btn ghost big', 'data-act': 'open-member', onclick: () => memberSheet(m.id) }, t('ci_open')))));
}
function decideRow(m) {
  const err = h('div', { class: 'err', role: 'alert' });
  if (D.net !== 'online') return h('p', { class: 'muted' }, t('needs_net'));
  return h('div', { class: 'row' },
    h('button', { type: 'button', class: 'btn ok big', 'data-act': 'approve', onclick: async e => { if (await decide(e.currentTarget, err, m, true)) { const n = member(m.id); if (n) showMember(n, {}); } } }, t('approve')),
    h('button', { type: 'button', class: 'btn danger big', 'data-act': 'reject', onclick: async e => { if (await decide(e.currentTarget, err, m, false)) show(idle()); } }, t('reject')), err);
}
async function forceCheckin(m) {
  const op = await addOp('checkin', { membership_id: m.id, via: 'desk', expired: standing(m) !== 'ok' });
  showMember(m, { done: true, op });
  undoBar(t('ci_done_toast', { name: m.name }), 5000, async () => { if (await undoOp(op.op_id)) toast(t('undone')); }, null);
}
function choices(list, q) {
  return h('div', { class: 'choices', 'data-result': 'list' }, h('h3', null, t('ci_pick', { n: list.length })),
    h('ul', null, list.map(m => {
      const st = standing(m), left = daysLeft(m.ends);
      return h('li', { class: 'choice', 'data-member': m.id },
        h('button', { type: 'button', class: 'pick', onclick: () => memberSheet(m.id) },
          h('span', { class: 'av ' + (m.gender || '') }, initial(m.name)),
          h('span', { class: 'tx' }, h('b', null, m.name), h('small', { class: 'ltr' }, (m.member_no != null ? '#' + m.member_no + '  ' : '') + (m.phone || ''))),
          h('span', { class: 'pill ' + (st === 'ok' ? (left <= 7 ? 'warn' : 'done') : 'bad') }, st === 'ok' ? t('days_n', { n: left }) : st === 'guest' ? t('guest') : st === 'pending' ? t('st_pending_identity') : t('ended'))),
        h('button', { type: 'button', class: 'btn primary', 'data-act': 'checkin', onclick: () => checkin(m, 'desk') }, t('ci_checkin')));
    })));
}

// Short sound so the receptionist knows without looking. Fails silently without audio.
let actx = null;
function beep(ok) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = ok ? 880 : 220; g.gain.value = 0.05;
    o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + (ok ? 0.12 : 0.35));
  } catch (e) { /* no audio */ }
}

// ---------------------------------------------------------------- camera
function cameraSheet() {
  let stream = null, timer = null, stopped = false;
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const canvas = h('canvas', { hidden: true });
  const msg = h('p', { class: 'muted', id: 'cam-msg' }, t('cam_wait'));
  const stop = () => { stopped = true; clearTimeout(timer); if (stream) stream.getTracks().forEach(x => x.stop()); stream = null; };
  const close = sheet(() => [h('h3', null, t('ci_camera')), h('div', { class: 'cam' }, video), canvas, msg], { name: 'camera', onClose: stop });
  (async () => {
    try {
      if (typeof window.jsQR !== 'function') throw Object.assign(new Error('nolib'), { name: 'NotSupportedError' });
      const fake = window.__deskFakeCamera;   // test hook: a MediaStream from a canvas
      if (fake) stream = await fake();
      else if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      else throw Object.assign(new Error('nocam'), { name: 'NotSupportedError' });
      if (stopped) return stop();
      video.srcObject = stream;
      await video.play().catch(() => {});
      msg.textContent = t('cam_hold');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const tick = () => {
        if (stopped) return;
        const w = video.videoWidth, hh = video.videoHeight;
        if (w && hh) {
          const sc = Math.min(1, 720 / Math.max(w, hh));
          canvas.width = Math.round(w * sc); canvas.height = Math.round(hh * sc);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const r = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
          if (r && r.data) { close(); handle(r.data, null).catch(e => console.warn('[desk]', e)); return; }
        }
        timer = setTimeout(tick, 120);
      };
      tick();
    } catch (e) {
      msg.textContent = e && e.name === 'NotAllowedError' ? t('cam_denied') : e && e.name === 'NotFoundError' ? t('cam_none') : t('cam_unsupported');
      msg.className = 'err';
    }
  })();
}
