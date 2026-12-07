// Staff tab: the team (roles, permissions, shifts, PIN and phone resets) and attendance (who is in, reports, corrections).
import { t, lang, _T } from './i18n.js';
import { h, fill, run, toast, sheet, confirmSheet, field, toggle, icon, friendly, errText, latinDigits, waLink, nameOf, gymDay, fmtDay, fmtTime, gymLocal, fromGymLocal, hoursText, showPhone, isWide, wideMq, phoneBox, gymCountry } from './ui.js';
import { phoneExample } from '../../lib/region.js';
import { S, can, PERMS, NEW_PERMS, MANAGE, memberLink } from './state.js';
import { go, onLeave, render } from './nav.js';
import { frame } from './shell.js';
import { A, shiftBlocks } from './api11.js';
import { rangePicker, rangeOf, periodText } from './money.js';

// Role templates from the contract. The owner can rename any role or make a new one.
export const TEMPLATES = {
  manager: { perms: ['desk', 'expenses', 'discount', 'refund', 'money', 'members', 'staff', 'attendance', 'train'], login: true },
  hr: { perms: ['staff', 'attendance', 'members'], login: true },
  reception: { perms: ['desk', 'expenses'], login: true },
  trainer: { perms: ['train'], login: true },
  cleaner: { perms: [], login: false },
  custom: { perms: [], login: true },
};
const ROLE_KEYS = Object.keys(TEMPLATES);
const DAYS = [0, 1, 2, 3, 4, 5, 6];   // Sunday = 0, as in the contract
const FLAGS = ['new_device', 'far', 'desk_marked', 'edited'];

// The role name in the screen language; a ready role without a name in this language uses the template name.
const roleLabel = s => {
  const own = lang() === 'ar' ? s.role_label_ar : s.role_label;
  if (own) return own;
  if (TEMPLATES[s.role_key] && s.role_key !== 'custom') return t('role_' + s.role_key);
  return s.role_label || s.role_label_ar || t('role_staff');
};
const dayShort = d => t('d' + d);
const hm = s => String(s || '').slice(0, 5);
export function shiftText(shift) {
  const bl = shiftBlocks(shift);
  if (!bl.length) return t('sh_none');
  return bl.map(b => {
    const days = b.days.length === 7 ? t('sh_every') : b.days.slice().sort((a, c) => ((a + 1) % 7) - ((c + 1) % 7)).map(dayShort).join(' ');
    return t('sh_line', { d: days, a: hm(b.start), b: hm(b.end) === '24:00' ? '00:00' : hm(b.end) });
  }).join(' · ');
}
const flagList = f => {
  if (!f) return [];
  if (Array.isArray(f)) { const c = {}; f.forEach(x => { if (x) c[x] = (c[x] || 0) + 1; }); return Object.entries(c); }
  return Object.entries(f).filter(([, n]) => n);
};
const flagChips = (f, withCount) => flagList(f).map(([k, n]) => h('span', { class: 'pill warn flag', 'data-flag': k, title: t('fl_' + k + '_h') }, t('fl_' + k) + (withCount && n > 1 ? ' ×' + n : '')));

let cache = [];   // the last staff_list answer, so the editor opens at once
async function loadStaffList() { const r = await A.staffList(); cache = Array.isArray(r) ? r : (r && r.staff) || []; return cache; }

// ---------------------------------------------------------------- tab frame
export function staffScreen(sub, rk) {
  const canTeam = can('staff'), canAtt = can('attendance') || can('staff');
  if (!sub) sub = canTeam ? 'team' : 'attendance';
  if (sub === 'team' && !canTeam) return go('staff/attendance', true);
  if (sub === 'attendance' && !canAtt) return go('staff/team', true);
  const seg = canTeam && canAtt ? h('div', { class: 'seg', role: 'tablist' },
    h('button', { type: 'button', role: 'tab', class: sub === 'team' ? 'on' : '', 'aria-selected': String(sub === 'team'), 'data-sub': 'team', onclick: () => go('staff/team') }, t('st_team')),
    h('button', { type: 'button', role: 'tab', class: sub === 'attendance' ? 'on' : '', 'aria-selected': String(sub === 'attendance'), 'data-sub': 'attendance', onclick: () => go('staff/attendance') }, t('st_att'))) : null;
  return sub === 'team' ? teamScreen(seg) : attendanceScreen(seg, rk || 'today');
}

// ---------------------------------------------------------------- team list
function teamScreen(seg) {
  const listEl = h('div', { class: 'list', id: 'staff-list' }, h('div', { class: 'boot', style: { minHeight: '120px' } }, h('span', { class: 'spin big' })));
  const err = h('div', { class: 'err', role: 'alert' });
  let alive = true;
  onLeave(() => { alive = false; });
  const card = s => {
    const pills = [
      !s.needs_login ? h('span', { class: 'pill todo' }, t('sf_nologin')) : (s.user_id || s.linked) ? h('span', { class: 'pill done' }, t('sf_linked')) : h('span', { class: 'pill warn' }, t('sf_notyet')),
      s.show_to_members === false ? h('span', { class: 'pill todo' }, t('sf_hidden')) : null,
      s.new_device ? h('span', { class: 'pill warn' }, t('fl_new_device')) : null,
    ];
    return h('button', { type: 'button', class: 'card navrow staff-card', 'data-staff': s.id, onclick: () => go('staff/edit/' + s.id) },
      h('span', { class: 'ic' }, (s.name || '?').trim()[0] || '?'),
      h('span', { class: 'tx' }, h('b', { dir: 'auto' }, s.name || t('someone')),
        h('small', { dir: 'auto' }, [roleLabel(s), s.phone ? showPhone(s.phone) : null].filter(Boolean).join(' · ')),
        h('small', null, shiftText(s.shift)),
        h('span', { class: 'pills' }, pills)),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
  };
  async function load() {
    const r = await run(null, err, loadStaffList);
    if (!alive) return;
    if (!r.ok) return fill(listEl, h('button', { type: 'button', class: 'btn ghost full', onclick: load }, t('retry')));
    const on = cache.filter(s => s.active !== false), off = cache.filter(s => s.active === false);
    if (!on.length && !off.length) {
      return fill(listEl, h('div', { class: 'empty', id: 'staff-empty' }, h('b', null, t('sf_empty')), h('span', null, t('sf_empty_h')),
        h('button', { type: 'button', class: 'btn primary sm', onclick: () => go('staff/edit/new') }, t('sf_add'))));
    }
    fill(listEl, h('div', { class: 'cards-grid' }, on.map(card)),
      off.length ? h('details', { class: 'card soft' }, h('summary', null, t('sf_off', { n: off.length })), h('div', { class: 'list' }, off.map(card))) : null);
  }
  frame({ title: t('tab_staff'), tabs: true, name: 'staff',
    right: h('button', { type: 'button', class: 'chip-btn', 'data-act': 'add-staff', onclick: () => go('staff/edit/new') }, '+ ' + t('sf_add_short')) },
    seg, h('p', { class: 'lead', style: { margin: 0 } }, t('sf_l')), err, listEl);
  load();
}

// ---------------------------------------------------------------- add / edit staff
function shiftEditor(initial) {
  let blocks = shiftBlocks(initial).map(b => ({ days: b.days.slice(), start: hm(b.start), end: hm(b.end) === '24:00' ? '00:00' : hm(b.end) }));
  const wrap = h('div', { class: 'list', id: 'shift' });
  function paint() {
    fill(wrap, blocks.map((b, i) => {
      const st = h('input', { class: 'input ltr', dir: 'ltr', type: 'time', value: b.start, 'data-k': 'start', 'aria-label': t('sh_start') });
      const en = h('input', { class: 'input ltr', dir: 'ltr', type: 'time', value: b.end, 'data-k': 'end', 'aria-label': t('sh_end') });
      const night = h('div', { class: 'hint', 'data-k': 'overnight' });
      const paintNight = () => { const on = b.end && b.start && b.end !== '00:00' && b.end < b.start; night.textContent = on ? t('sh_overnight') : ''; night.hidden = !on; };
      st.addEventListener('input', () => { b.start = st.value; paintNight(); });
      en.addEventListener('input', () => { b.end = en.value; paintNight(); });
      paintNight();
      return h('div', { class: 'card soft shift-block', 'data-block': i },
        h('div', { class: 'hd' }, h('b', { class: 'tx' }, t('sh_block', { n: i + 1 })),
          h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('sh_remove'), 'data-act': 'shift-remove', onclick: () => { blocks.splice(i, 1); paint(); } }, '✕')),
        h('div', { class: 'days', role: 'group', 'aria-label': t('sh_days') }, [6, 0, 1, 2, 3, 4, 5].map(d =>
          h('button', { type: 'button', class: 'chip day' + (b.days.includes(d) ? ' on' : ''), 'aria-pressed': String(b.days.includes(d)), 'data-day': d,
            onclick: () => { b.days = b.days.includes(d) ? b.days.filter(x => x !== d) : b.days.concat(d); paint(); } }, dayShort(d)))),
        h('div', { class: 'grid2' }, field(t('sh_start'), st), field(t('sh_end'), en, { hint: t('sh_end_h') })), night);
    }), h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'shift-add', onclick: () => { const last = blocks[blocks.length - 1]; blocks.push(last ? { days: [], start: last.start, end: last.end } : { days: [6, 0, 1, 2, 3], start: '16:00', end: '00:00' }); paint(); } }, '+ ' + t('sh_add')));
  }
  paint();
  return {
    el: wrap,
    value() {
      for (const b of blocks) {
        if (!b.days.length) throw friendly(t('e_sh_days'));
        if (!/^\d\d:\d\d$/.test(b.start) || !/^\d\d:\d\d$/.test(b.end)) throw friendly(t('e_sh_time'));
        if (b.end === b.start) throw friendly(t('e_sh_order'));   // an end before the start runs past midnight (16:00 to 01:00)
      }
      return blocks.map(b => ({ days: DAYS.filter(d => b.days.includes(d)), start: b.start, end: b.end === '00:00' ? '24:00' : b.end }));
    },
  };
}

export function staffEditScreen(id) {
  const isNew = !id || id === 'new';
  const box = h('div', { class: 'list' }, h('div', { class: 'boot', style: { minHeight: '160px' } }, h('span', { class: 'spin big' })));
  frame({ title: t(isNew ? 'sf_new_t' : 'sf_edit_t'), back: 'staff/team', name: isNew ? 'staff-new' : 'staff-edit' }, box);
  const show = s => fill(box, editor(s));
  if (isNew) return show(null);
  const hit = cache.find(x => x.id === id);
  if (hit) return show(hit);
  loadStaffList().then(() => { const s = cache.find(x => x.id === id); if (s) show(s); else go('staff/team', true); },
    e => fill(box, h('div', { class: 'err' }, errText(e)), h('button', { type: 'button', class: 'btn ghost full', onclick: () => render() }, t('retry'))));
}

function editor(s) {
  const d = s ? JSON.parse(JSON.stringify(s)) : { role_key: 'reception', perms: {}, needs_login: true, show_to_members: true, shift: [], gender: null, name: '', phone: '' };
  let roleKey = ROLE_KEYS.includes(d.role_key) ? d.role_key : 'custom';
  // A staff manager (HR) can only hand out what he holds himself (the server refuses the rest): those switches are
  // locked, someone holding more than him is read only, and on his own row only the name, role name and shift change.
  const boss = S.role === 'owner', mine = S.perms || {};
  const canGive = p => boss || !!mine[p];
  const self = !boss && !!s && !!S.staff && (s.id === S.staff.id || s.id === S.staff.staff_id);
  const above = !boss && !!s && !self && PERMS.some(p => s.perms && s.perms[p] && !mine[p]);
  if (!s) TEMPLATES.reception.perms.filter(canGive).forEach(p => { d.perms[p] = true; });
  let labelsTouched = !!s && !!(d.role_label || d.role_label_ar) && !(d.role_label === t2('en', roleKey) && d.role_label_ar === t2('ar', roleKey));
  let perms = Object.assign({}, d.perms || {}), login = d.needs_login !== false, showM = d.show_to_members !== false, gender = d.gender || null;

  const name = h('input', { class: 'input', dir: 'auto', maxlength: 60, name: 'name', value: d.name || '', autocomplete: 'off' });
  const pb = phoneBox({ name: 'phone', value: d.phone ? showPhone(d.phone) : '' }), phone = pb.input;
  const lEn = h('input', { class: 'input ltr', dir: 'ltr', maxlength: 40, name: 'role_en', value: d.role_label || (s ? '' : t2('en', roleKey)) });
  const lAr = h('input', { class: 'input', dir: 'rtl', lang: 'ar', maxlength: 40, name: 'role_ar', value: d.role_label_ar || (s ? '' : t2('ar', roleKey)) });
  [lEn, lAr].forEach(x => x.addEventListener('input', () => { labelsTouched = true; }));
  const fName = field(t('sf_name'), name), fPhone = field(t('sf_phone'), phone, { wrap: pb.wrap, hint: t('sf_phone_h') });
  const fEn = field(t('sf_role_en'), lEn), fAr = field(t('sf_role_ar'), lAr);

  const roleChips = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': t('sf_role') });
  const permBox = h('div', { class: 'list', id: 'perms' });
  const loginT = toggle(login, v => { login = v; paintPerms(); phoneHint(); }, t('sf_login')); loginT.dataset.act = 'needs-login';
  const showT = toggle(showM, v => { showM = v; }, t('sf_show')); showT.dataset.act = 'show-members';
  const setToggle = (el, v) => { el.classList.toggle('on', v); el.setAttribute('aria-checked', String(v)); };
  const phoneHint = () => { fPhone.querySelector('label').firstChild.textContent = t('sf_phone') + (login ? '' : ' ' + t('optional')); };

  function paintRoles() {
    fill(roleChips, ROLE_KEYS.map(k => h('button', { type: 'button', role: 'radio', class: 'chip' + (roleKey === k ? ' on' : ''), 'aria-checked': String(roleKey === k), 'data-role': k,
      onclick: () => {
        roleKey = k;
        const tp = TEMPLATES[k];
        perms = {}; tp.perms.filter(canGive).forEach(p => { perms[p] = true; });
        login = tp.login; setToggle(loginT, login);
        if (!labelsTouched) { lEn.value = t2('en', k); lAr.value = t2('ar', k); }
        if (k === 'custom' && !labelsTouched) { lEn.value = ''; lAr.value = ''; lEn.focus(); }
        paintRoles(); paintPerms(); phoneHint();
      } }, t('role_' + k))));
  }
  function paintPerms() {
    if (!login) return fill(permBox, h('div', { class: 'notice', id: 'perms-off' }, t('sf_perms_off')));
    const missing = boss || self ? [] : (TEMPLATES[roleKey] || TEMPLATES.custom).perms.filter(p => !canGive(p));
    fill(permBox, missing.length ? h('div', { class: 'notice warn', id: 'perms-owner-only' }, t('sf_perms_owner', { p: missing.map(p => t('pm_' + p)).join('، ') })) : null,
      PERMS.map(p => {
        const tg = toggle(!!perms[p], v => { perms[p] = v; }, t('pm_' + p)); tg.dataset.perm = p;
        const locked = self || above || !canGive(p);
        if (locked) tg.disabled = true;
        return h('div', { class: 'trow perm' + (locked ? ' locked' : '') }, h('div', { class: 'tx' }, h('b', null, t('pm_' + p)), h('small', null, t('pm_' + p + '_h')),
          !self && !above && !canGive(p) ? h('small', { class: 'mini' }, t('sf_owner_only')) : null), tg);
      }));
  }
  const gSeg = h('div', { class: 'seg' });
  const paintG = () => fill(gSeg, [['m', t('g_m')], ['f', t('g_f')], [null, t('g_none')]].map(([v, l]) =>
    h('button', { type: 'button', class: gender === v ? 'on' : '', 'data-gender': v || 'none', onclick: () => { gender = v; paintG(); } }, l)));
  paintRoles(); paintPerms(); paintG(); phoneHint();
  const shift = shiftEditor(d.shift);

  const err = h('div', { class: 'err', role: 'alert' });
  const save = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'save' }, t(s ? 'save' : 'sf_add'));
  save.addEventListener('click', async () => {
    const r = await run(save, err, async () => {
      let bad = false;
      const nm = name.value.trim(), ph = latinDigits(phone.value).replace(/[^\d+]/g, '');
      if (nm.length < 2) { fName.setErr(t('e_name_staff')); bad = true; }
      if ((login || ph) && !window.rf.validPhone(ph, gymCountry())) { fPhone.setErr(t('e_phone', { ex: phoneExample(gymCountry()) })); bad = true; }
      let en = lEn.value.trim(), ar = lAr.value.trim();
      if (!en && !ar) { fEn.setErr(t('e_role')); bad = true; }
      if (bad) throw friendly(t('e_fix'));
      if (!en) en = ar; if (!ar) ar = en;
      const p = {
        name: nm, phone: ph ? '+' + window.rf.phoneDigits(ph, gymCountry()) : null, role_key: roleKey, role_label: en, role_label_ar: ar,
        perms: Object.fromEntries(PERMS.filter(k => !NEW_PERMS.includes(k) || (login && perms[k])).map(k => [k, login && !!perms[k]])),
        shift: shift.value(), show_to_members: showM, gender, needs_login: login, active: true,
      };
      if (s && s.id) p.id = s.id;
      if (self) { delete p.perms; delete p.needs_login; delete p.phone; delete p.active; }   // the server lets him change only the rest
      return A.staffUpsert(p).catch(e => { throw e && e.code === 'dup' ? friendly(t('err_staff_dup')) : e; });
    });
    if (!r.ok) return;
    toast(t(s ? 'saved' : 'sf_added'));
    go('staff/team');
  });

  const extra = s && !above && !self ? accountCard(s) : null;
  if (self) { [phone, loginT].forEach(x => { x.disabled = true; }); }
  if (above) { save.hidden = true; [name, phone, lEn, lAr, loginT, showT, ...roleChips.querySelectorAll('button'), ...gSeg.querySelectorAll('button')].forEach(x => { x.disabled = true; }); }
  const lockNote = self ? h('div', { class: 'notice', id: 'staff-self' }, t('sf_self')) : above ? h('div', { class: 'notice warn', id: 'staff-above' }, t('sf_above')) : null;
  return [lockNote,
    h('div', { class: 'edit-grid' },
      h('div', { class: 'list' },
        h('div', { class: 'section-label' }, t('sf_role')), roleChips, h('div', { class: 'grid2' }, fEn, fAr), h('p', { class: 'hint' }, t('sf_role_h')),
        h('div', { class: 'section-label' }, t('sf_who')), fName, fPhone,
        h('div', { class: 'field' }, h('div', { class: 'label' }, t('m_gender'), h('span', { class: 'optl' }, ' ' + t('optional'))), gSeg),
        h('div', { class: 'card' }, h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('sf_login')), h('small', null, t('sf_login_h'))), loginT)),
        h('div', { class: 'card' }, h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('sf_show')), h('small', null, t('sf_show_h'))), showT))),
      h('div', { class: 'list' },
        h('div', { class: 'section-label' }, t('sf_perms')), h('div', { class: 'card' }, permBox),
        h('div', { class: 'section-label' }, t('sh_t')), h('p', { class: 'hint' }, t('sh_h')), shift.el)),
    err, save, extra];
}
// Template label in a given language (labels are saved in both).
function t2(l, k) { return (_T[l] && _T[l]['role_' + k]) || k; }

function accountCard(s) {
  const err = h('div', { class: 'err', role: 'alert' });
  const pinBtn = h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'reset-pin' }, icon('key'), h('span', null, t('sf_pin')));
  pinBtn.addEventListener('click', async () => {
    if (!await confirmSheet(t('sf_pin_q', { n: s.name }), t('sf_pin_h'), t('sf_pin'))) return;
    const r = await run(pinBtn, err, () => A.staffResetPin(s.id).catch(e => { throw e.code === 'not_found' ? friendly(t('sf_pin_noacct')) : e; }));
    if (!r.ok) return;
    const pin = String((r.data && (r.data.pin || r.data.new_pin)) || r.data || '');
    sheet(close => [h('h3', null, t('sf_pin_t', { n: s.name })), h('p', { class: 'mini' }, t('sf_pin_once')),
      h('div', { class: 'pin-big ltr', id: 'new-pin', dir: 'ltr' }, pin),
      h('button', { type: 'button', class: 'btn primary full', 'data-act': 'pin-done', onclick: close }, t('sf_pin_done'))]);
  });
  const devBtn = h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'reset-device' }, icon('phone'), h('span', null, t('sf_dev')));
  devBtn.addEventListener('click', async () => {
    if (!await confirmSheet(t('sf_dev_q', { n: s.name }), t('sf_dev_h'), t('sf_dev'))) return;
    const r = await run(devBtn, err, () => A.staffResetDevice(s.id));
    if (r.ok) { s.has_device = false; toast(t('sf_dev_done')); devBtn.remove(); }
  });
  const offBtn = h('button', { type: 'button', class: 'btn danger sm', 'data-act': 'deactivate' }, t(s.active === false ? 'sf_off_already' : 'sf_deact'));
  offBtn.disabled = s.active === false;
  offBtn.addEventListener('click', async () => {
    if (!await confirmSheet(t('sf_deact_q', { n: s.name }), t('sf_deact_h'), t('sf_deact'), true)) return;
    const r = await run(offBtn, err, () => A.staffRemove(s.id));
    if (r.ok) { toast(t('sf_deact_done')); go('staff/team'); }
  });
  // Not signed in yet: the owner sends the first step himself, so nobody has to find it.
  const linked = !!(s.user_id || s.linked);
  const manages = MANAGE.some(p => s.perms && s.perms[p]);
  const inviteText = t(manages ? 'sf_invite_mgr' : 'sf_invite', { n: (s.name || '').split(' ')[0], g: nameOf(S.gym), app: memberLink(), c: location.origin + '/app/owner/' });
  const wa = s.needs_login && !linked && s.phone ? waLink(s.phone, inviteText) : null;
  const invite = wa ? h('a', { class: 'btn ok full', href: wa, target: '_blank', rel: 'noopener noreferrer', 'data-act': 'staff-invite' }, icon('chat'), h('span', null, t('sf_invite_btn'))) : null;
  return h('div', { class: 'card', id: 'staff-account' },
    h('b', null, t('sf_acct')),
    h('small', null, !s.needs_login ? t('sf_acct_nologin') : (s.user_id || s.linked) ? t('sf_acct_linked') : t('sf_acct_notyet')),
    invite,
    h('div', { class: 'row tight' }, s.needs_login && linked ? pinBtn : null, s.has_device ? devBtn : null, offBtn), err);
}

// ---------------------------------------------------------------- attendance
// attendance_today lists every active staff member with in_now; only those clocked in are shown.
const normToday = r => (Array.isArray(r) ? r : (r && (r.in_now || r.staff)) || [])
  .filter(x => x && (x.in_now === true || (x.in_now == null && (x.since || x.in_at))))
  .map(x => Object.assign({}, x, { since: x.since || x.in_at || (x.last && x.last.at), flags: x.flags || (x.last && x.last.flags) || [] }));
const cnt = (n, list) => (n != null ? Number(n) || 0 : Array.isArray(list) ? list.length : Number(list) || 0);
function normReport(r) {
  const list = Array.isArray(r) ? r : (r && (r.staff || r.report)) || [];
  return list.map(x => {
    const late = Array.isArray(x.late) ? x.late : [], notes = {};
    (x.flagged || []).forEach(f => { if (f && f.id) notes[f.id] = f.note; });
    const rows = (x.rows || []).map(row => {
      const l = late.find(e => e.at && row.kind === 'in' && new Date(e.at).getTime() === new Date(row.at).getTime());
      return Object.assign({}, row, { late_minutes: row.late_minutes || (l ? l.minutes : null), reason: row.note || row.reason || notes[row.id] || null });
    });
    return {
      id: x.staff_id || x.id, name: x.name, role_label: x.role_label, role_label_ar: x.role_label_ar, role_key: x.role_key,
      days: Number(x.days_worked ?? x.days ?? 0),
      minutes: x.total_minutes != null ? Number(x.total_minutes) : x.minutes != null ? Number(x.minutes) : Math.round(Number(x.total_hours ?? 0) * 60),
      late: cnt(x.late_count, x.late), lateMin: Number(x.late_minutes ?? late.reduce((a, e) => a + (e.minutes || 0), 0)),
      early: cnt(x.early_count ?? x.early_leaves, x.early), absences: cnt(x.absence_count, x.absences), open: Number(x.open_sessions || 0),
      flags: x.flags, rows,
    };
  });
}

function editRowSheet(row, done) {
  sheet(close => {
    const when = h('input', { class: 'input ltr', dir: 'ltr', type: 'datetime-local', value: gymLocal(row.at), max: gymLocal(), name: 'at' });
    let kind = row.kind === 'out' ? 'out' : 'in';
    const seg = h('div', { class: 'seg' });
    const paintK = () => fill(seg, [['in', t('at_in')], ['out', t('at_out')]].map(([v, l]) => h('button', { type: 'button', class: kind === v ? 'on' : '', 'data-kind': v, onclick: () => { kind = v; paintK(); } }, l)));
    paintK();
    const why = h('textarea', { class: 'input', dir: 'auto', maxlength: 200, name: 'reason', rows: 3, style: { minHeight: '80px' } });
    const fW = field(t('ae_when'), when, { hint: t('ae_when_h') }), fR = field(t('ae_why'), why, { hint: t('ae_why_h') });
    const err = h('div', { class: 'err', role: 'alert' });
    const ok = h('button', { type: 'button', class: 'btn primary', 'data-act': 'att-save' }, t('save'));
    ok.addEventListener('click', async () => {
      const r = await run(ok, err, () => {
        const at = fromGymLocal(when.value);
        if (!at) { fW.setErr(t('e_when')); throw friendly(t('e_fix')); }
        if (new Date(at) > new Date(Date.now() + 60000)) { fW.setErr(t('e_when_future')); throw friendly(t('e_fix')); }
        if (why.value.trim().length < 3) { fR.setErr(t('e_why')); throw friendly(t('e_fix')); }
        return A.attEdit(row.id, { at, kind, note: why.value.trim() });
      });
      if (r.ok) { close(); toast(t('ae_done')); done(); }
    });
    return [h('h3', null, t('ae_t')), h('p', { class: 'mini' }, t('ae_h')), h('div', { class: 'field' }, h('div', { class: 'label' }, t('ae_kind')), seg), fW, fR, err,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('cancel')), ok)];
  });
}

function attendanceScreen(seg, rk) {
  if (!['today', 'week', 'month', 'custom'].includes(rk)) rk = 'today';
  const r = rangeOf(rk);
  const nowEl = h('div', { class: 'list', id: 'in-now' }, h('div', { class: 'boot', style: { minHeight: '80px' } }, h('span', { class: 'spin big' })));
  const repEl = h('div', { class: 'list', id: 'att-report' }, h('div', { class: 'boot', style: { minHeight: '120px' } }, h('span', { class: 'spin big' })));
  const err = h('div', { class: 'err', role: 'alert' });
  let alive = true; const open = new Set();
  onLeave(() => { alive = false; });

  const stat = (k, v, cls) => h('div', { class: 'stat' + (cls ? ' ' + cls : ''), 'data-k': k }, h('b', null, v), h('span', null, t(k)));
  function staffCard(x) {
    const rowsEl = h('div', { class: 'list att-rows', hidden: !open.has(x.id) });
    const more = h('button', { type: 'button', class: 'btn link', 'data-act': 'att-rows', 'aria-expanded': String(open.has(x.id)) }, t(open.has(x.id) ? 'at_hide' : 'at_show'));
    const paintRows = () => fill(rowsEl, x.rows.length ? x.rows.slice().sort((a, b) => String(a.at).localeCompare(String(b.at))).map(row =>
      h('div', { class: 'att-row', 'data-att': row.id },
        h('span', { class: 'pill ' + (row.kind === 'out' ? 'todo' : 'team') }, t(row.kind === 'out' ? 'at_out' : 'at_in')),
        h('span', { class: 'tx' }, h('b', null, fmtDay(gymDay(row.at)) + ' ' + fmtTime(row.at)),
          row.late_minutes ? h('small', { class: 'late' }, t('at_late_by', { n: row.late_minutes })) : null,
          row.reason ? h('small', { dir: 'auto' }, row.reason) : null,
          h('span', { class: 'pills' }, flagChips(row.flags))),
        can('staff') ? h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'att-edit', onclick: () => editRowSheet(row, load) }, t('edit')) : null)) : h('p', { class: 'hint' }, t('at_norows')));
    paintRows();
    more.addEventListener('click', () => { const o = rowsEl.hidden; rowsEl.hidden = !o; if (o) open.add(x.id); else open.delete(x.id); more.textContent = t(o ? 'at_hide' : 'at_show'); more.setAttribute('aria-expanded', String(o)); });
    return h('div', { class: 'card', 'data-att-staff': x.id },
      h('div', { class: 'hd' }, h('span', { class: 'ic' }, (x.name || '?').trim()[0] || '?'), h('div', { class: 'tx' }, h('b', { dir: 'auto' }, x.name || t('someone')), h('small', { dir: 'auto' }, roleLabel(x)))),
      h('div', { class: 'stats att-stats' },
        stat('at_days', x.days), stat('at_hours', hoursText(x.minutes)),
        stat('at_late', x.late ? t('at_late_v', { n: x.late, m: x.lateMin }) : '0', x.late ? 'warn' : ''),
        stat('at_early', x.early, x.early ? 'warn' : ''), stat('at_absent', x.absences, x.absences ? 'bad' : '')),
      x.open ? h('small', { class: 'mini' }, t('at_open', { n: x.open })) : null,
      flagList(x.flags).length ? h('div', { class: 'pills' }, flagChips(x.flags, true)) : null,
      more, rowsEl);
  }
  async function load() {
    const [a, b] = await Promise.all([run(null, err, A.attToday), run(null, err, () => A.attReport(r.from, r.to))]);
    if (!alive) return;
    if (a.ok) {
      const list = normToday(a.data);
      fill(nowEl, list.length ? list.map(x => h('div', { class: 'card row-card', 'data-in': x.staff_id || x.id },
        h('span', { class: 'dot-live', 'aria-hidden': 'true' }),
        h('div', { class: 'tx' }, h('b', { dir: 'auto' }, x.name || t('someone')), h('small', { dir: 'auto' }, [roleLabel(x), x.since ? t('at_since', { t: fmtTime(x.since) }) : null].filter(Boolean).join(' · ')),
          h('span', { class: 'pills' }, flagChips(x.flags))))) : h('div', { class: 'empty', id: 'in-now-empty' }, h('span', null, t('at_none_in'))));
    } else fill(nowEl, h('button', { type: 'button', class: 'btn ghost full', onclick: load }, t('retry')));
    if (b.ok) {
      const list = normReport(b.data);
      fill(repEl, list.length ? h('div', { class: 'cards-grid' }, list.map(staffCard)) : h('div', { class: 'empty' }, h('b', null, t('at_empty')), h('span', null, t('at_empty_h'))));
    } else fill(repEl, h('button', { type: 'button', class: 'btn ghost full', onclick: load }, t('retry')));
  }
  frame({ title: t('tab_staff'), tabs: true, name: 'attendance' },
    seg,
    h('div', { class: 'section-label' }, t('at_now')), nowEl,
    h('div', { class: 'section-label' }, t('at_report')),
    rangePicker(rk, 'staff/attendance', 92),
    h('p', { class: 'hint', id: 'att-period' }, periodText(r) + ' · ' + t('at_rules')),
    err, repEl,
    h('details', { class: 'card soft', id: 'flags-help' }, h('summary', null, t('fl_t')),
      h('div', { class: 'list' }, FLAGS.map(k => h('div', { class: 'trow' }, h('span', { class: 'pill warn flag' }, t('fl_' + k)), h('small', { class: 'tx' }, t('fl_' + k + '_h')))))));
  load();
}
export { isWide, wideMq, S };
