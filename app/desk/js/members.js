// Members: search list, member sheet (history, end date, PIN, approvals), renew sheet, new member.
import { t } from './i18n.js';
import { h, fill, icon, sheet, run, field, seg, friendly, toast, undoBar, confirmSheet, latinDigits, fmtDate, fmtTime, fmtDateTime, money, nameOf, initial, debounce } from './ui.js';
import { D, addOp, undoOp, now, can, onChange, sendNow, refreshSnapshot, todayCairo } from './core.js';
import { member, members, search, standing, daysLeft, packages, packageById, addMonths, renewFrom } from './model.js';

const rf = window.rf;
export const METHODS = ['cash', 'instapay', 'wallet', 'card'];
const cur = () => (D.gym && D.gym.currency) || 'EGP';

// ---------------------------------------------------------------- list
export function membersScreen(main) {
  let filter = 'all';
  const q = h('input', { class: 'input big', id: 'mq', type: 'search', dir: 'auto', autocomplete: 'off', placeholder: t('mem_search_ph'), 'aria-label': t('mem_search_ph') });
  const body = h('div', { class: 'tablewrap', id: 'mlist' });
  const F = [['all', t('f_all')], ['soon', t('f_soon')], ['ended', t('f_ended')], ['wait', t('f_wait')]];
  const chips = seg(F, filter, v => { filter = v; paint(); }, 'mfilter');
  const add = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'new-member', onclick: newMemberSheet }, icon('plus'), t('mem_new'));
  const paint = () => {
    const today = todayCairo();
    let list = q.value.trim() ? search(q.value, 300) : [...members().values()].sort((a, b) => (b.member_no || 0) - (a.member_no || 0));
    if (filter === 'soon') list = list.filter(m => m.ends && m.ends >= today && daysLeft(m.ends) <= 7);
    else if (filter === 'ended') list = list.filter(m => m.ends && m.ends < today);
    else if (filter === 'wait') list = list.filter(m => m.status === 'guest' || m.status === 'pending');
    const shown = list.slice(0, 200);
    fill(body, shown.length ? h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, t('col_name')), h('th', null, t('col_phone')), h('th', null, t('col_package')), h('th', null, t('col_ends')), h('th', null, t('col_left')))),
      h('tbody', null, shown.map(m => {
        const st = standing(m), left = daysLeft(m.ends), pk = packageById(m.package_id);
        return h('tr', { tabindex: 0, 'data-member': m.id, onclick: () => memberSheet(m.id), onkeydown: e => { if (e.key === 'Enter') memberSheet(m.id); } },
          h('td', { class: 'ltr num' }, m.member_no != null ? String(m.member_no) : ''),
          h('td', null, h('b', null, m.name), m.status === 'guest' ? h('span', { class: 'pill warn' }, t('guest')) : m.status === 'pending' ? h('span', { class: 'pill warn' }, t('st_pending_identity')) : null),
          h('td', { class: 'ltr' }, m.phone || ''),
          h('td', null, pk ? nameOf(pk) : '-'),
          h('td', null, m.ends ? fmtDate(m.ends) : '-'),
          h('td', null, h('span', { class: 'pill ' + (st === 'ok' ? (left <= 7 ? 'warn' : 'done') : 'bad') }, st === 'ok' ? t('days_n', { n: left }) : st === 'guest' ? t('guest') : t('ended'))));
      }))) : h('div', { class: 'empty' }, h('b', null, t('mem_none')), h('span', null, t('mem_none_h'))),
    list.length > shown.length ? h('p', { class: 'muted' }, t('mem_more', { n: list.length })) : null);
  };
  q.addEventListener('input', debounce(paint, 120));
  fill(main, h('div', { class: 'page' },
    h('div', { class: 'page-hd' }, h('h2', null, t('nav_members')), h('span', { class: 'muted' }, t('mem_count', { n: members().size })), h('div', { class: 'sp' }), add),
    h('div', { class: 'toolbar' }, q, chips.el), body));
  paint();
  setTimeout(() => q.focus(), 0);
  return onChange(debounce(paint, 200));
}

// ---------------------------------------------------------------- member sheet
let openMember = null;
/** The member whose sheet is open (F4 renews him). */
export const sheetMemberId = () => openMember;
export function memberSheet(id) {
  const m0 = member(id); if (!m0) return;
  openMember = id;
  let box;
  const close = sheet(close => {
    box = h('div', { class: 'list' });
    return box;
  }, { name: 'member', wide: true, onClose: () => { off(); if (openMember === id) openMember = null; } });
  const paint = () => {
    const m = member(id); if (!m || !box) return;
    const st = standing(m), left = daysLeft(m.ends), pk = packageById(m.package_id), err = h('div', { class: 'err', role: 'alert' });
    const online = D.net === 'online';
    const actions = h('div', { class: 'row wrap' },
      st !== 'guest' && st !== 'pending' ? h('button', { type: 'button', class: 'btn primary', 'data-act': 'checkin', onclick: async () => { close(); const c = await import('./checkin.js'); location.hash !== '#/checkin' && (location.hash = '#/checkin'); setTimeout(() => c.checkin(member(id), 'desk'), 30); } }, icon('door'), t('ci_checkin')) : null,
      st !== 'pending' ? h('button', { type: 'button', class: 'btn ' + (st === 'ok' ? 'ghost' : 'danger-solid'), 'data-act': 'renew', onclick: () => renewSheet(id) }, t('ci_renew'), h('kbd', null, 'F4')) : null,
      can('members') ? h('button', { type: 'button', class: 'btn ghost', 'data-act': 'edit-ends', disabled: !online, title: online ? null : t('needs_net'), onclick: () => endsSheet(id) }, t('mem_edit_ends')) : null,
      m.user_id || m.joined || m.status === 'active' || m.status === 'pending' ? h('button', { type: 'button', class: 'btn ghost', 'data-act': 'reset-pin', disabled: !online, title: online ? null : t('needs_net'), onclick: e => resetPin(e.currentTarget, err, m) }, icon('lock'), t('mem_reset_pin')) : null);
    const approve = (m.status === 'pending' || m.status === 'guest') ? h('div', { class: 'notice warn' },
      h('b', null, m.status === 'pending' ? t('mem_claim', { name: m.listed_name || m.name }) : t('mem_guest_q')),
      h('p', null, m.status === 'pending' ? t('mem_claim_h') : t('mem_guest_h')),
      online ? h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn ok', 'data-act': 'approve', onclick: e => decide(e.currentTarget, err, m, true) }, t('approve')),
        h('button', { type: 'button', class: 'btn danger', 'data-act': 'reject', onclick: e => decide(e.currentTarget, err, m, false) }, t('reject')))
        : h('p', { class: 'muted' }, t('needs_net'))) : null;
    fill(box,
      h('div', { class: 'who' }, h('span', { class: 'av big ' + (m.gender || '') }, initial(m.name)),
        h('div', { class: 'tx' }, h('h2', null, m.name), h('div', { class: 'meta' }, m.member_no != null ? h('span', { class: 'no ltr' }, '#' + m.member_no) : null, h('span', { class: 'ltr' }, m.phone || ''))),
        h('div', { class: 'left ' + (st === 'ok' ? (left <= 7 ? 'warn' : 'ok') : 'bad') }, h('b', { class: 'days' }, left == null ? '-' : String(Math.max(0, left))), h('span', null, t('days_left')))),
      h('div', { class: 'kv' },
        h('span', null, t('col_package')), h('b', null, pk ? nameOf(pk) : t('no_package')),
        h('span', null, t('col_ends')), h('b', null, m.ends ? fmtDate(m.ends) + (m._local ? ' ' + t('local_tag') : '') : '-'),
        h('span', null, t('mem_last')), h('b', null, m.last_checkin ? fmtDateTime(m.last_checkin) : t('never'))),
      approve, actions, err,
      h('h3', null, t('mem_history')), history(m));
  };
  const off = onChange(paint);
  paint();
}

function history(m) {
  const rows = [];
  for (const c of m.history || m.checkins || []) rows.push({ at: c.at, kind: 'checkin', txt: t('h_checkin') + (c.via === 'qr' ? ' (QR)' : '') });
  for (const p of m.payments || []) rows.push({ at: p.at || p.created_at, kind: 'pay', txt: t('h_paid', { a: money(p.amount, cur()), m: t('m_' + p.method) }) });
  const seen = new Set(rows.map(r => r.op_id).filter(Boolean));
  for (const o of D.ops) {
    if (!o.args || o.args.membership_id !== m.id || seen.has(o.op_id) || o.status === 'dismissed') continue;
    if (o.kind === 'checkin') rows.push({ at: o.at, kind: 'checkin', txt: t('h_checkin'), st: o.status });
    else if (o.kind === 'renew') { const pk = packageById(o.args.package_id); rows.push({ at: o.at, kind: 'pay', txt: t('h_renew', { p: pk ? nameOf(pk) : '', a: money(o.args.amount, cur()), m: t('m_' + o.args.method) }), st: o.status }); }
  }
  rows.sort((a, b) => (a.at < b.at ? 1 : -1));
  if (!rows.length) return h('p', { class: 'muted' }, t('mem_no_history'));
  return h('ol', { class: 'feed' }, rows.slice(0, 40).map(r => h('li', null, h('span', { class: 'tm' }, fmtDateTime(r.at)), h('span', null, r.txt),
    r.st === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : r.st === 'failed' ? h('span', { class: 'pill bad' }, t('failed')) : null)));
}

async function resetPin(btn, err, m) {
  const ok = await confirmSheet(t('pin_q'), t('pin_q_h', { name: m.name }), t('mem_reset_pin'));
  if (!ok) return;
  const r = await run(btn, err, () => rf.rpc('desk_reset_pin', { p_gym: D.gym.id, p_membership_id: m.id }));
  if (!r.ok) return;
  const pin = String((r.data && (r.data.pin || r.data)) || '');
  sheet(() => [h('h3', null, t('pin_new')), h('p', { class: 'muted' }, t('pin_new_h', { name: m.name })),
    h('div', { class: 'pinbig ltr', id: 'new-pin' }, pin), h('p', { class: 'hint' }, t('pin_once'))], { name: 'pin' });
}

export async function decide(btn, err, m, ok) {
  const r = await run(btn, err, () => (m.status === 'pending'
    ? rf.rpc('owner_decide_pending', { p_membership_id: m.id, p_ok: ok })
    : rf.rpc('owner_decide_guest', { p_membership_id: m.id, p_ok: ok, p_package_id: null, p_ends: null })));
  if (r.ok) { toast(ok ? t('approved') : t('rejected'), 'ok'); await refreshSnapshot(); }
  return r.ok;
}

function endsSheet(id) {
  const m = member(id);
  sheet(close => {
    const d = h('input', { class: 'input big ltr', type: 'date', value: m.ends || todayCairo(), name: 'ends' });
    const f = field(t('col_ends'), d), err = h('div', { class: 'err' });
    const save = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'save-ends', onclick: async () => {
      const r = await run(save, err, async () => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d.value)) { f.setErr(t('e_date')); throw friendly(t('e_fix')); }
        return rf.rpc('owner_update_member', { p_membership_id: id, p: { ends: d.value } });
      });
      if (r.ok) { close(); toast(t('saved'), 'ok'); refreshSnapshot(); }
    } }, t('save'));
    return [h('h3', null, t('mem_edit_ends')), h('p', { class: 'muted' }, m.name), f, err, h('div', { class: 'row end' }, save)];
  }, { name: 'ends' });
}

// ---------------------------------------------------------------- renew
export function renewSheet(id) {
  const m = member(id); if (!m) return;
  if (m.status === 'pending') { toast(t('err_pending_identity'), 'bad'); return; }
  const pks = packages();
  if (!pks.length) { toast(t('no_packages'), 'bad'); return; }
  let pk = pks.find(p => p.id === m.package_id) || pks[0];
  sheet(close => {
    const amount = h('input', { class: 'input big ltr num', id: 'amount', inputmode: 'numeric', name: 'amount', value: String(pk.price), autocomplete: 'off' });
    const ref = h('input', { class: 'input big ltr', id: 'ref', name: 'ref', maxlength: 60, autocomplete: 'off' });
    const fA = field(t('rn_amount') + ' (' + t('egp') + ')', amount, { hint: t('rn_amount_h') }), fR = field(t('rn_ref'), ref, { optional: true });
    const err = h('div', { class: 'err', role: 'alert' });
    const preview = h('div', { class: 'notice', id: 'rn-preview' });
    const method = seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', () => paintRef(), 'method');
    const paintRef = () => { fR.hidden = method.get() === 'cash'; };
    const paintPreview = () => fill(preview, t('rn_preview', { d: fmtDate(addMonths(renewFrom(member(id).ends), pk.months)) }));
    const pkSeg = seg(pks.map(p => [p.id, nameOf(p) + '  ·  ' + money(p.price, cur())]), pk.id, v => { pk = pks.find(p => p.id === v); amount.value = String(pk.price); paintPreview(); }, 'package');
    pkSeg.el.classList.add('wrap');
    paintRef(); paintPreview();
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'confirm-renew' }, t('rn_confirm'));
    ok.addEventListener('click', async () => {
      const a = Number(latinDigits(amount.value).replace(/[,\s]/g, ''));
      if (!Number.isFinite(a) || a <= 0 || Math.round(a) !== a) { fA.setErr(t('e_amount')); return; }
      const mth = method.get(), r = ref.value.trim();
      if ((mth === 'instapay' || mth === 'wallet') && r.length < 4) { fR.setErr(t('e_ref')); return; }
      close();
      const op = await addOp('renew', { membership_id: id, package_id: pk.id, amount: a, method: mth, ref: mth === 'cash' ? null : (r || null) });
      undoBar(t('rn_done', { name: m.name, d: fmtDate(member(id).ends) }), 5000, async () => { if (await undoOp(op.op_id)) toast(t('undone')); }, null);
    });
    return [h('h3', null, t('rn_title')), h('p', { class: 'muted' }, m.name + (m.member_no != null ? '  #' + m.member_no : '')),
      h('div', { class: 'field' }, h('span', { class: 'label' }, t('col_package')), pkSeg.el), fA,
      h('div', { class: 'field' }, h('span', { class: 'label' }, t('rn_method')), method.el), fR, preview, err, ok];
  }, { name: 'renew' });
}

// ---------------------------------------------------------------- new member (online only)
export function newMemberSheet() {
  sheet(close => {
    if (D.net !== 'online') return [h('h3', null, t('mem_new')), h('div', { class: 'notice warn', id: 'nm-offline' }, t('nm_offline')),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('close')))];
    const pks = packages();
    const name = h('input', { class: 'input big', dir: 'auto', name: 'name', maxlength: 60, autocomplete: 'off' });
    const phone = h('input', { class: 'input big ltr', dir: 'ltr', type: 'tel', name: 'phone', maxlength: 20, placeholder: '01xxxxxxxxx', autocomplete: 'off' });
    const year = h('input', { class: 'input big ltr', inputmode: 'numeric', name: 'birth_year', maxlength: 4, placeholder: '1998', autocomplete: 'off' });
    const amount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'amount', value: pks[0] ? String(pks[0].price) : '', autocomplete: 'off' });
    let pk = pks[0];
    const gender = seg([['m', t('g_m')], ['f', t('g_f')]], null, null, 'gender');
    const pkSeg = seg(pks.map(p => [p.id, nameOf(p) + '  ·  ' + money(p.price, cur())]), pk && pk.id, v => { pk = pks.find(p => p.id === v); amount.value = String(pk.price); }, 'package');
    pkSeg.el.classList.add('wrap');
    const method = seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', null, 'method');
    const fN = field(t('col_name'), name), fP = field(t('col_phone'), phone), fY = field(t('nm_year'), year, { optional: true }), fA = field(t('rn_amount') + ' (' + t('egp') + ')', amount);
    const fG = h('div', { class: 'field' }, h('span', { class: 'label' }, t('nm_gender')), gender.el), gErr = h('div', { class: 'err' });
    const err = h('div', { class: 'err', role: 'alert' });
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'save-member' }, t('nm_save'));
    ok.addEventListener('click', async () => {
      const r = await run(ok, err, async () => {
        let bad = false;
        if (name.value.trim().length < 2) { fN.setErr(t('e_name')); bad = true; }
        if (!rf.validPhone(latinDigits(phone.value))) { fP.setErr(t('e_phone')); bad = true; }
        if (!gender.get()) { gErr.textContent = t('e_gender'); bad = true; }
        const y = latinDigits(year.value).trim();
        if (y && !/^(19|20)\d\d$/.test(y)) { fY.setErr(t('e_year')); bad = true; }
        const a = Number(latinDigits(amount.value).replace(/[,\s]/g, ''));
        if (!pk) bad = true;
        if (!Number.isFinite(a) || a <= 0) { fA.setErr(t('e_amount')); bad = true; }
        if (bad) throw friendly(t('e_fix'));
        return sendNow('new_member', { name: name.value.trim(), phone: '+' + rf.phoneDigits(latinDigits(phone.value)), gender: gender.get(),
          birth_year: y ? Number(y) : null, package_id: pk.id, amount: a, method: method.get() });
      });
      if (!r.ok) return;
      close();
      const no = r.data && (r.data.member_no || (r.data.membership && r.data.membership.member_no));
      toast(t('nm_done', { n: no != null ? '#' + no : '' }), 'ok');
      await refreshSnapshot();
      const mid = r.data && (r.data.membership_id || (r.data.membership && r.data.membership.id));
      if (mid && member(mid)) memberSheet(mid);
    });
    return [h('h3', null, t('mem_new')), h('div', { class: 'grid2' }, fN, fP), h('div', { class: 'grid2' }, h('div', null, fG, gErr), fY),
      h('div', { class: 'field' }, h('span', { class: 'label' }, t('col_package')), pkSeg.el), h('div', { class: 'grid2' }, fA, h('div', { class: 'field' }, h('span', { class: 'label' }, t('rn_method')), method.el)), err, ok];
  }, { name: 'new-member', wide: true });
}
