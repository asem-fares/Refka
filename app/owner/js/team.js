// v1.4 setup wizard: add the team quickly. Role, name, phone (when the role signs in) and shift; the role gives the rest
// (permissions, sign in) from the same templates as the full staff editor, which stays one tap away for details.
import { t, lang, _T } from './i18n.js';
import { h, fill, field, run, friendly, latinDigits, phoneBox, gymCountry, showPhone, toast } from './ui.js';
import { phoneExample } from '../../lib/region.js';
import { S, PERMS, NEW_PERMS } from './state.js';
import { A } from './api11.js';
import { TEMPLATES, shiftText } from './staff.js';
import { shiftPicker } from './hours.js';

const QUICK = ['reception', 'trainer', 'manager', 'cleaner'];
const label = (l, k) => (_T[l] && _T[l]['role_' + k]) || k;

export function teamQuick() {
  let list = [], role = 'reception';
  const listEl = h('div', { class: 'list', id: 'team-list' });
  const err = h('div', { class: 'err', role: 'alert' });
  const roleRow = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': t('sf_role') });
  const name = h('input', { class: 'input', dir: 'auto', maxlength: 60, name: 'name', autocomplete: 'off' });
  const pb = phoneBox({ name: 'phone' }), phone = pb.input;
  const fName = field(t('sf_name'), name), fPhone = field(t('sf_phone'), phone, { wrap: pb.wrap, hint: t('wzt_phone_h') });
  let picker = shiftPicker([]);
  const pickBox = h('div', null, picker.el);
  const add = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'team-add' }, '+ ' + t('wzt_add'));

  const login = () => TEMPLATES[role].login;
  function paintRoles() {
    fill(roleRow, QUICK.map(k => h('button', { type: 'button', role: 'radio', class: 'chip' + (role === k ? ' on' : ''), 'aria-checked': String(role === k), 'data-role': k,
      onclick: () => { role = k; paintRoles(); } }, t('role_' + k))));
    fPhone.querySelector('label').firstChild.textContent = t('sf_phone') + (login() ? '' : ' ' + t('optional'));
  }
  async function load() {
    try { const r = await A.staffList(); list = Array.isArray(r) ? r : (r && r.staff) || []; } catch (e) { list = []; }
    paintList();
  }
  function paintList() {
    fill(listEl, list.length ? list.map(s => h('div', { class: 'card navrow', 'data-staff': s.id },
      h('span', { class: 'tx' }, h('b', { dir: 'auto' }, s.name),
        h('small', null, (lang() === 'ar' ? s.role_label_ar || s.role_label : s.role_label || s.role_label_ar) + (s.phone ? ' · ' : ''), s.phone ? h('span', { class: 'ltr' }, showPhone(s.phone)) : null),
        h('small', null, shiftText(s.shift))))) : h('p', { class: 'hint' }, t('wzt_none')));
  }
  add.addEventListener('click', async () => {
    const r = await run(add, err, async () => {
      let bad = false;
      const nm = name.value.trim(), ph = latinDigits(phone.value).replace(/[^\d+]/g, '');
      if (nm.length < 2) { fName.setErr(t('e_name_staff')); bad = true; }
      if ((login() || ph) && !window.rf.validPhone(ph, gymCountry())) { fPhone.setErr(t('e_phone', { ex: phoneExample(gymCountry()) })); bad = true; }
      if (bad) throw friendly(t('e_fix'));
      const tp = TEMPLATES[role];
      const p = {
        name: nm, phone: ph ? '+' + window.rf.phoneDigits(ph, gymCountry()) : null, role_key: role, role_label: label('en', role), role_label_ar: label('ar', role),
        perms: Object.fromEntries(PERMS.filter(k => !NEW_PERMS.includes(k) || (tp.login && tp.perms.includes(k))).map(k => [k, tp.login && tp.perms.includes(k)])),
        shift: picker.value(), show_to_members: role === 'trainer' || role === 'manager', gender: null, needs_login: tp.login, active: true,
      };
      return A.staffUpsert(p).catch(e => { throw e && e.code === 'dup' ? friendly(t('err_staff_dup')) : e; });
    });
    if (!r.ok) return;
    toast(t('wzt_added', { n: name.value.trim() }));
    name.value = ''; phone.value = '';
    picker = shiftPicker([]); fill(pickBox, picker.el);
    load();
  });
  paintRoles(); load();
  const el = h('div', { class: 'list', id: 'team-quick' },
    listEl,
    h('div', { class: 'card soft list' },
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('sf_role')), roleRow),
      fName, fPhone,
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('sh_t')), pickBox),
      err, add));
  return { el, count: () => list.length, pending: () => name.value.trim().length > 1 };
}
