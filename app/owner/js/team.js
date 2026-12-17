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
const permsOf = tp => Object.fromEntries(PERMS.filter(k => !NEW_PERMS.includes(k) || (tp.login && tp.perms.includes(k))).map(k => [k, tp.login && tp.perms.includes(k)]));
/** A saved staff row back to what staff_upsert takes. */
const payloadOf = s => ({ id: s.id, name: s.name, phone: s.phone || null, role_key: s.role_key, role_label: s.role_label, role_label_ar: s.role_label_ar,
  perms: s.perms || {}, shift: Array.isArray(s.shift) ? s.shift : [], show_to_members: s.show_to_members !== false, gender: s.gender || null,
  needs_login: s.needs_login !== false, active: s.active !== false });
const label = (l, k) => (_T[l] && _T[l]['role_' + k]) || k;

export function teamQuick() {
  let list = [], role = 'reception', editing = null;   // editing: the row he tapped to fix
  const listEl = h('div', { class: 'list', id: 'team-list' });
  const err = h('div', { class: 'err', role: 'alert' });
  const roleRow = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': t('sf_role') });
  const name = h('input', { class: 'input', dir: 'auto', maxlength: 60, name: 'name', autocomplete: 'off' });
  const pb = phoneBox({ name: 'phone' }), phone = pb.input;
  const fName = field(t('sf_name'), name), fPhone = field(t('sf_phone'), phone, { wrap: pb.wrap, hint: '' });
  let picker = shiftPicker([]);
  const pickBox = h('div', null, picker.el);
  const add = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'team-add' }, '+ ' + t('wzt_add'));
  const cancel = h('button', { type: 'button', class: 'btn link', 'data-act': 'team-cancel', hidden: true, onclick: () => clearForm() }, t('cancel'));
  const removeBtn = h('button', { type: 'button', class: 'btn link danger', 'data-act': 'team-remove', hidden: true }, t('wzt_remove'));
  const formTitle = h('b', null, t('wzt_new'));
  function clearForm() {
    editing = null; name.value = ''; phone.value = ''; role = 'reception';
    picker = shiftPicker([]); fill(pickBox, picker.el);
    fill(add, '+ ' + t('wzt_add')); cancel.hidden = true; removeBtn.hidden = true; fill(formTitle, t('wzt_new'));
    paintRoles(); paintList();
  }
  function edit(s) {
    editing = s; name.value = s.name || ''; phone.value = s.phone ? showPhone(s.phone) : '';
    role = QUICK.includes(s.role_key) ? s.role_key : 'reception';
    picker = shiftPicker(Array.isArray(s.shift) ? s.shift : []); fill(pickBox, picker.el);
    fill(add, t('save')); cancel.hidden = false; removeBtn.hidden = false; fill(formTitle, t('wzt_edit', { n: s.name }));
    paintRoles(); paintList(); name.focus();
  }
  removeBtn.addEventListener('click', async () => {
    if (!editing) return;
    const s = editing;
    const r = await run(removeBtn, err, () => A.staffUpsert(Object.assign(payloadOf(s), { active: false })));
    if (r.ok) { toast(t('wzt_removed', { n: s.name })); clearForm(); load(); }
  });

  const login = () => TEMPLATES[role].login;
  function paintRoles() {
    fill(roleRow, QUICK.map(k => h('button', { type: 'button', role: 'radio', class: 'chip' + (role === k ? ' on' : ''), 'aria-checked': String(role === k), 'data-role': k,
      onclick: () => { role = k; paintRoles(); } }, t('role_' + k))));
    fPhone.querySelector('label').firstChild.textContent = t('sf_phone') + (login() ? '' : ' ' + t('optional'));
    const hint = fPhone.querySelector('.hint'); if (hint) hint.textContent = login() ? t('wzt_phone_h') : '';
  }
  async function load() {
    try { const r = await A.staffList(); list = (Array.isArray(r) ? r : (r && r.staff) || []).filter(s => s.active !== false); }
    catch (e) { fill(listEl, h('div', { class: 'notice warn' }, t('wzt_load_err'))); return; }   // never an empty team that invites duplicates
    paintList();
  }
  function paintList() {
    // a row opens in the form below to fix a typo, change the role or shift, or take the person off the team
    fill(listEl, list.length ? list.map(s => h('button', { type: 'button', class: 'card navrow' + (editing && editing.id === s.id ? ' next' : ''), 'data-staff': s.id, onclick: () => edit(s) },
      h('span', { class: 'tx' }, h('b', { dir: 'auto' }, s.name),
        h('small', null, (lang() === 'ar' ? s.role_label_ar || s.role_label : s.role_label || s.role_label_ar) + (s.phone ? ' · ' : ''), s.phone ? h('span', { class: 'ltr' }, showPhone(s.phone)) : null),
        h('small', null, shiftText(s.shift))), h('span', { class: 'pill todo' }, t('edit')))) : h('p', { class: 'hint' }, t('wzt_none')));
  }
  async function submit() {
    const r = await run(add, err, async () => {
      let bad = false;
      const nm = name.value.trim(), ph = latinDigits(phone.value).replace(/[^\d+]/g, '');
      if (nm.length < 2) { fName.setErr(t('e_name_staff')); bad = true; }
      if ((login() || ph) && !window.rf.validPhone(ph, gymCountry())) { fPhone.setErr(t('e_phone', { ex: phoneExample(gymCountry()) })); bad = true; }
      if (bad) throw friendly(t('e_fix'));
      const tp = TEMPLATES[role];
      const sameRole = editing && editing.role_key === role;
      const p = editing ? Object.assign(payloadOf(editing), { name: nm, phone: ph ? '+' + window.rf.phoneDigits(ph, gymCountry()) : null, shift: picker.value() }) : {
        name: nm, phone: ph ? '+' + window.rf.phoneDigits(ph, gymCountry()) : null, role_key: role, role_label: label('en', role), role_label_ar: label('ar', role),
        perms: permsOf(tp), shift: picker.value(), show_to_members: role === 'trainer' || role === 'manager', gender: null, needs_login: tp.login, active: true,
      };
      if (editing && !sameRole) Object.assign(p, { role_key: role, role_label: label('en', role), role_label_ar: label('ar', role), perms: permsOf(tp), needs_login: tp.login });
      return A.staffUpsert(p).catch(e => { throw e && e.code === 'dup' ? friendly(t('err_staff_dup')) : e; });
    });
    if (!r.ok) return false;
    toast(t(editing ? 'saved' : 'wzt_added', { n: name.value.trim() }));
    clearForm(); load(); return true;
  }
  add.addEventListener('click', submit);
  paintRoles(); load();
  const el = h('div', { class: 'list', id: 'team-quick' },
    listEl,
    h('div', { class: 'card soft list', id: 'team-form' }, formTitle,
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('sf_role')), roleRow),
      fName, fPhone,
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('sh_t')), pickBox),
      err, add, h('div', { class: 'row-actions' }, cancel, removeBtn)));
  return { el, count: () => list.length, pending: () => name.value.trim().length > 1, addNow: submit };
}
