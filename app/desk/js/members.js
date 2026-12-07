// Members: lists (all with filters and totals, due installments, frozen, guest visits), Excel export,
// and the member profile (details, payments, installments, check-ins, PT, freeze, refund, PIN, card, photo).
import { t } from './i18n.js';
import { h, fill, icon, sheet, run, field, seg, friendly, toast, confirmSheet, latinDigits, fmtDate, fmtDateTime, money, nameOf, debounce, phoneText } from './ui.js';
import { D, can, onChange, refreshSnapshot, todayGym } from './core.js';
import { member, members, search, standing, statusKey, daysLeft, packages, packageById, categories, installments, guestLog, ptSubs, addDays, isFrozen, loadDetail, detailOf } from './model.js';
import { avatar, memberFacts, quickActions, statusPill } from './checkin.js';
import { newMemberSheet, payBalanceSheet, freezeSheet, refundSheet, cardSheet, takePhoto, canRefund, ptAttend } from './actions.js';

const rf = window.rf;
const cur = () => (D.gym && D.gym.currency) || 'EGP';
export const canExport = () => can('desk') || can('members');
let tab = 'all';
const F = { q: '', status: '', pkg: '', cat: '', gender: '', exp: '', bal: false, from: '', to: '' };

// ---------------------------------------------------------------- filters
export function filtered(f = F) {
  const today = todayGym();
  let list = f.q.trim() ? search(f.q, 5000) : [...members().values()].sort((a, b) => (b.member_no || 0) - (a.member_no || 0));
  if (f.status) list = list.filter(m => statusKey(m) === f.status);
  if (f.pkg) list = list.filter(m => m.package_id === f.pkg);
  if (f.cat) list = list.filter(m => { const p = packageById(m.package_id); return p && p.category === f.cat; });
  if (f.gender) list = list.filter(m => m.gender === f.gender);
  if (f.exp !== '' && Number(f.exp) >= 0) { const lim = addDays(today, Number(f.exp)); list = list.filter(m => m.ends && m.ends >= today && m.ends <= lim); }
  if (f.bal) list = list.filter(m => m.balance_due > 0);
  if (f.from || f.to) {
    const key = f.from + '|' + f.to;
    list = joined.key === key && joined.ids ? list.filter(m => joined.ids.has(m.id)) : [];
  }
  return list;
}
// The join date is not in the offline list: the server answers this filter (online), the desk keeps the answer.
const joined = { key: '', ids: null, busy: false };
async function loadJoined(f, done) {
  const key = f.from + '|' + f.to;
  if (joined.key === key && joined.ids) return;
  if (D.net !== 'online') { joined.key = key; joined.ids = null; return done(); }
  joined.busy = true;
  try {
    const r = await rf.rpc('owner_members', { p_q: '', p_gym: D.gym.id, p_filter: Object.assign({ limit: 2000 }, f.from ? { joined_from: f.from } : {}, f.to ? { joined_to: f.to } : {}) });
    joined.key = key; joined.ids = new Set(((Array.isArray(r) ? r : r && r.rows) || []).map(x => x.id));
  } catch (e) { joined.key = key; joined.ids = null; }
  joined.busy = false; done();
}

// ---------------------------------------------------------------- CSV (Excel opens UTF-8 with a BOM, so Arabic shows right)
const COLS = ['member_no', 'card_code', 'name', 'phone', 'gender', 'package', 'starts', 'ends', 'status', 'visits_left', 'balance_due', 'last_checkin'];
function cell(v, keep) {
  let s = v == null ? '' : String(v);
  if (keep && s) return '="' + s.replace(/"/g, '""') + '"';          // keeps leading zeros and the + of phones as text
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                           // no formulas from member data
  return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCsv(list) {
  const head = COLS.map(c => t('csv_' + c)).join(',');
  const rows = list.map(m => { const p = packageById(m.package_id); return [cell(m.member_no), cell(m.card_code, true), cell(m.name), cell(m.phone, true),
    cell(m.gender ? t('g_' + m.gender) : ''), cell(p ? nameOf(p) : ''), cell(m.starts), cell(m.ends), cell(t('stk_' + statusKey(m))),
    cell(m.visits_left == null ? '' : m.visits_left), cell(m.balance_due || 0), cell(m.last_checkin ? fmtDateTime(m.last_checkin) : '')].join(','); });
  return '\uFEFF' + [head, ...rows].join('\r\n') + '\r\n';
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------- screen
export function membersScreen(main) {
  const body = h('div', { class: 'list', id: 'mbody' });
  const tabs = seg([['all', t('ml_all')], ['due', t('ml_due')], ['frozen', t('ml_frozen')], ['guests', t('ml_guests')]], tab, v => { tab = v; paint(); }, 'mtab');
  const add = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'new-member', onclick: () => newMemberSheet(id => memberSheet(id)) }, icon('plus'), t('mem_new'));
  const paint = () => {
    if (tab === 'all') return allList(body);
    if (tab === 'due') return dueList(body);
    if (tab === 'frozen') return frozenList(body);
    return guestsList(body);
  };
  fill(main, h('div', { class: 'page' },
    h('div', { class: 'page-hd' }, h('h2', null, t('nav_members')), h('span', { class: 'muted' }, t('mem_count', { n: members().size })), h('div', { class: 'sp' }), add),
    tabs.el, body));
  paint();
  const off = onChange(debounce(() => { if (tab !== 'all') paint(); else paintAll && paintAll(); }, 200));
  return () => { off(); paintAll = null; };
}

let paintAll = null;
function allList(body) {
  const q = h('input', { class: 'input big', id: 'mq', type: 'search', dir: 'auto', autocomplete: 'off', placeholder: t('mem_search_ph'), 'aria-label': t('mem_search_ph'), value: F.q });
  const sel = (name, label, opts, val) => {
    const s = h('select', { class: 'input', name, 'aria-label': label }, h('option', { value: '' }, label), opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
    s.addEventListener('change', () => { F[name] = s.value; paintRows(); });
    return s;
  };
  const statusSel = sel('status', t('flt_status'), ['active', 'expired', 'frozen', 'pending', 'guest', 'listed'].map(s => [s, t('stk_' + s)]), F.status);
  const pkgSel = sel('pkg', t('flt_package'), packages('membership').map(p => [p.id, nameOf(p)]), F.pkg);
  const cats = categories('membership');
  const catSel = cats.length ? sel('cat', t('flt_category'), cats.map(c => [c, c]), F.cat) : null;
  const gSel = sel('gender', t('flt_gender'), [['m', t('g_m')], ['f', t('g_f')]], F.gender);
  const exp = h('input', { class: 'input ltr num', name: 'exp', inputmode: 'numeric', maxlength: 3, value: F.exp, placeholder: '7', 'aria-label': t('flt_exp') });
  exp.addEventListener('input', debounce(() => { F.exp = latinDigits(exp.value).replace(/\D/g, ''); paintRows(); }, 200));
  const bal = h('input', { type: 'checkbox', name: 'bal', id: 'f-bal', checked: F.bal });
  bal.addEventListener('change', () => { F.bal = bal.checked; paintRows(); });
  const from = h('input', { class: 'input ltr', type: 'date', name: 'from', value: F.from, 'aria-label': t('flt_from') });
  const to = h('input', { class: 'input ltr', type: 'date', name: 'to', value: F.to, 'aria-label': t('flt_to') });
  const onDates = () => { F.from = from.value; F.to = to.value; if (F.from || F.to) loadJoined(F, paintRows); paintRows(); };
  from.addEventListener('change', onDates); to.addEventListener('change', onDates);
  const clear = h('button', { type: 'button', class: 'btn ghost', 'data-act': 'clear-filters', onclick: () => { Object.assign(F, { q: '', status: '', pkg: '', cat: '', gender: '', exp: '', bal: false, from: '', to: '' }); allList(body); } }, t('flt_clear'));
  const exportBtn = canExport() ? h('button', { type: 'button', class: 'btn ghost', 'data-act': 'export', onclick: () => {
    download('members-' + (D.gym && D.gym.slug || 'gym') + '-' + todayGym() + '.csv', toCsv(filtered())); toast(t('exported'), 'ok');
  } }, icon('download'), t('export_excel')) : null;
  q.addEventListener('input', debounce(() => { F.q = q.value; paintRows(); }, 150));
  const totals = h('div', { class: 'totals', id: 'mtotals', role: 'status' });
  const rows = h('div', { class: 'tablewrap', id: 'mlist' });
  function paintRows() {
    const list = filtered(), shown = list.slice(0, 300);
    const act = list.filter(m => statusKey(m) === 'active').length, owed = list.reduce((n, m) => n + (m.balance_due || 0), 0);
    fill(totals, h('span', null, h('b', { 'data-total': 'count' }, String(list.length)), ' ', t('tot_members')), h('span', null, h('b', null, String(act)), ' ', t('stk_active')),
      h('span', null, h('b', null, String(list.length - act)), ' ', t('tot_other')), owed ? h('span', { class: 'warn' }, t('tot_owed'), ' ', h('b', { class: 'ltr' }, money(owed, cur()))) : null);
    const jNote = (F.from || F.to) && !(joined.key === F.from + '|' + F.to && joined.ids) ? h('div', { class: 'notice warn' }, joined.busy ? t('loading') : t('flt_joined_net')) : null;
    fill(rows, jNote, shown.length ? memberTable(shown) : h('div', { class: 'empty' }, h('b', null, t('mem_none')), h('span', null, t('mem_none_h'))),
      list.length > shown.length ? h('p', { class: 'muted pad' }, t('mem_more', { n: list.length })) : null);
  }
  paintAll = paintRows;
  fill(body, h('div', { class: 'filters', role: 'search' }, q, statusSel, pkgSel, catSel, gSel,
    h('label', { class: 'inl' }, h('span', null, t('flt_exp')), exp),
    h('label', { class: 'check' }, bal, h('span', null, t('flt_bal'))),
    h('label', { class: 'inl' }, h('span', null, t('flt_joined')), from, h('span', null, '-'), to), clear, exportBtn), totals, rows);
  paintRows();
  setTimeout(() => q.focus(), 0);
}
function memberTable(list) {
  return h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['#', t('card_code'), t('col_name'), t('col_phone'), t('col_package'), t('col_ends'), t('col_left'), t('f_visits'), t('f_balance')].map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, list.map(m => {
      const st = standing(m), left = daysLeft(m.ends), pk = packageById(m.package_id);
      return h('tr', { tabindex: 0, 'data-member': m.id, onclick: () => memberSheet(m.id), onkeydown: e => { if (e.key === 'Enter') memberSheet(m.id); } },
        h('td', { class: 'ltr num' }, m.member_no != null ? String(m.member_no) : ''),
        h('td', { class: 'ltr' }, m.card_code || ''),
        h('td', null, h('b', null, m.name)),
        h('td', { class: 'ltr' }, phoneText(m.phone)),
        h('td', null, pk ? nameOf(pk) : '-'),
        h('td', null, m.ends ? fmtDate(m.ends) : '-'),
        h('td', null, statusPill(st, left)),
        h('td', { class: 'num' }, m.visits_left == null ? '∞' : String(m.visits_left)),
        h('td', { class: 'num ' + (m.balance_due > 0 ? 'warn-t' : '') }, m.balance_due > 0 ? money(m.balance_due, cur()) : ''));
    })));
}
function dueList(body) {
  const list = installments(), today = todayGym();
  const total = list.reduce((n, i) => n + i.left, 0), late = list.filter(i => i.due_date < today);
  fill(body, h('div', { class: 'totals', role: 'status' }, h('span', null, h('b', null, String(list.length)), ' ', t('tot_inst')),
    h('span', { class: 'warn' }, t('tot_owed'), ' ', h('b', { class: 'ltr' }, money(total, cur()))), late.length ? h('span', { class: 'bad' }, h('b', null, String(late.length)), ' ', t('tot_late')) : null),
  list.length ? h('div', { class: 'tablewrap', id: 'due-list' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, [t('col_name'), t('col_phone'), t('f_balance'), t('pay_due'), ''].map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, list.map(i => { const m = member(i.membership_id) || {};
      return h('tr', { 'data-inst': i.id, class: i.due_date < today ? 'late' : i.due_date === today ? 'today' : '' },
        h('td', null, h('button', { type: 'button', class: 'lnk', onclick: () => m.id && memberSheet(m.id) }, m.name || '')),
        h('td', { class: 'ltr' }, phoneText(m.phone)), h('td', { class: 'num warn-t' }, money(i.left, cur())),
        h('td', null, fmtDate(i.due_date), i.due_date < today ? h('span', { class: 'pill bad' }, t('late')) : i.due_date === today ? h('span', { class: 'pill warn' }, t('today')) : null),
        h('td', null, m.id ? h('button', { type: 'button', class: 'btn warn sm', 'data-act': 'pay-balance', onclick: () => payBalanceSheet(m.id) }, t('qa_pay')) : null)); })))) :
    h('div', { class: 'empty' }, h('b', null, t('due_none')), h('span', null, t('due_none_h'))));
}
function frozenList(body) {
  const list = [...members().values()].filter(m => isFrozen(m) || (m.frozen_from && m.frozen_from > todayGym()));
  fill(body, list.length ? h('div', { class: 'tablewrap', id: 'frozen-list' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, [t('col_name'), t('fz_from'), t('fz_until'), t('col_ends'), ''].map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, list.map(m => h('tr', { 'data-member': m.id },
      h('td', null, h('button', { type: 'button', class: 'lnk', onclick: () => memberSheet(m.id) }, m.name)), h('td', null, fmtDate(m.frozen_from)), h('td', null, fmtDate(m.frozen_until)),
      h('td', null, fmtDate(m.ends)), h('td', null, h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'unfreeze', onclick: () => freezeSheet(m.id) }, t('qa_unfreeze')))))))) :
    h('div', { class: 'empty' }, h('b', null, t('frz_none')), h('span', null, t('frz_none_h'))));
}
function guestsList(body) {
  const list = guestLog();
  fill(body, list.length ? h('div', { class: 'tablewrap', id: 'guest-list' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, [t('col_time'), t('gv_name'), t('gv_phone'), t('gv_with'), ''].map(x => h('th', { scope: 'col' }, x)))),
    h('tbody', null, list.map(g => { const m = member(g.membership_id) || {};
      return h('tr', null, h('td', null, fmtDateTime(g.at)), h('td', null, h('b', null, g.name || '')), h('td', { class: 'ltr' }, phoneText(g.phone)),
        h('td', null, m.name || ''), h('td', null, g.status === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : null)); })))) :
    h('div', { class: 'empty' }, h('b', null, t('gl_none')), h('span', null, t('gl_none_h'))));
}

// ---------------------------------------------------------------- profile
let openMember = null;
/** The member whose sheet is open (F4 renews him). */
export const sheetMemberId = () => openMember;
export function memberSheet(id) {
  const m0 = member(id); if (!m0) return;
  openMember = id;
  let box, ptab = 'overview';
  const close = sheet(() => (box = h('div', { class: 'list profile' })), { name: 'member', wide: true, onClose: () => { off(); if (openMember === id) openMember = null; } });
  loadDetail(id, true);
  const paint = () => {
    const m = member(id); if (!m || !box) return;
    const detail = detailOf(id);
    const st = standing(m), err = h('div', { class: 'err', role: 'alert' }), online = D.net === 'online';
    const tabs = seg([['overview', t('pf_overview')], ['payments', t('pf_payments')], ['installments', t('pf_installments')], ['checkins', t('pf_checkins')], ['pt', t('pf_pt')]],
      ptab, v => { ptab = v; paint(); }, 'ptab');
    const approve = (m.status === 'pending' || m.status === 'guest') ? h('div', { class: 'notice warn' },
      h('b', null, m.status === 'pending' ? t('mem_claim', { name: m.name }) : t('mem_guest_q')),
      h('p', null, m.status === 'pending' ? t('mem_claim_h') : t('mem_guest_h')),
      online ? h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn ok', 'data-act': 'approve', onclick: e => decide(e.currentTarget, err, m, true) }, t('approve')),
        h('button', { type: 'button', class: 'btn danger', 'data-act': 'reject', onclick: e => decide(e.currentTarget, err, m, false) }, t('reject')))
        : h('p', { class: 'muted' }, t('needs_net'))) : null;
    const admin = h('div', { class: 'row wrap admin' },
      st !== 'guest' && st !== 'pending' && st !== 'frozen' ? h('button', { type: 'button', class: 'btn primary', 'data-act': 'checkin', onclick: async () => { close(); const c = await import('./checkin.js'); if (location.hash !== '#/checkin') location.hash = '#/checkin'; setTimeout(() => c.checkin(member(id), 'desk'), 40); } }, icon('door'), t('ci_checkin')) : null,
      h('button', { type: 'button', class: 'btn ghost', 'data-act': 'set-card', onclick: () => cardSheet(id) }, icon('card'), m.card_code ? t('card_change') : t('card_set')),
      can('members') ? h('button', { type: 'button', class: 'btn ghost', 'data-act': 'edit-member', disabled: !online, title: online ? null : t('needs_net'), onclick: () => editSheet(id) }, t('pf_edit')) : null,
      m.joined || m.user_id ? h('button', { type: 'button', class: 'btn ghost', 'data-act': 'reset-pin', disabled: !online, title: online ? null : t('needs_net'), onclick: e => resetPin(e.currentTarget, err, m) }, icon('lock'), t('mem_reset_pin')) : null,
      canRefund() ? h('button', { type: 'button', class: 'btn danger', 'data-act': 'refund', onclick: () => refundSheet(id) }, t('rf_title')) : null);
    fill(box,
      h('div', { class: 'who' }, avatar(m, true),
        h('div', { class: 'tx' }, h('h2', null, m.name), h('div', { class: 'meta' }, m.member_no != null ? h('span', { class: 'no ltr' }, '#' + m.member_no) : null,
          m.card_code ? h('span', { class: 'ltr card-code' }, icon('card'), m.card_code) : null, h('span', { class: 'ltr' }, phoneText(m.phone)),
          m.gender ? h('span', null, t('g_' + m.gender)) : null, m.birth_year ? h('span', null, t('born', { y: m.birth_year })) : null)),
        statusPill(st, daysLeft(m.ends))),
      approve, tabs.el, tabBody(m, ptab, detail), err, admin);
  };
  const off = onChange(paint);
  paint();
}
function tabBody(m, tab, detail) {
  if (tab === 'overview') return h('div', { class: 'list' }, h('div', { class: 'facts' }, memberFacts(m)),
    m.notes ? h('p', { class: 'notes' }, icon('note'), h('span', null, m.notes)) : null, quickActions(m, { inProfile: true }));
  if (tab === 'installments') {
    const list = installments(m.id);
    return list.length ? h('ol', { class: 'feed' }, list.map(i => h('li', null, h('span', { class: 'tm' }, fmtDate(i.due_date)), h('b', { class: 'warn-t' }, money(i.left, cur())),
      i.due_date < todayGym() ? h('span', { class: 'pill bad' }, t('late')) : null))) : h('p', { class: 'muted' }, t('bal_none'));
  }
  if (tab === 'pt') {
    const list = ptSubs(m.id);
    return list.length ? h('ol', { class: 'feed' }, list.map(p => { const pk = packageById(p.package_id);
      return h('li', { 'data-pt': p.id }, h('span', { class: 'tm' }, p.starts ? fmtDate(p.starts) : ''), h('span', null, (pk ? nameOf(pk) : '') + '  ·  ' + (p.trainer || '')),
        h('b', null, t('pt_left', { n: p.sessions_left, of: p.sessions_total })),
        p.sessions_left > 0 ? h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'pt-session', onclick: () => ptAttend(p, m) }, t('qa_pt_session')) : null); }))
      : h('p', { class: 'muted' }, t('pt_none'));
  }
  const rows = [];
  const d = detail || {};
  if (tab === 'checkins') {
    for (const c of d.checkins || []) rows.push({ at: c.at, txt: t('h_checkin') + (c.expired ? '  ·  ' + t('ci_expired_tag') : ''), op_id: c.op_id });
    for (const o of D.ops) if (o.kind === 'checkin' && o.args.membership_id === m.id && o.status !== 'dismissed' && !rows.some(r => r.op_id === o.op_id)) rows.push({ at: o.at, txt: t('h_checkin'), st: o.status });
  } else {
    for (const p of d.payments || []) rows.push({ at: p.at || p.created_at, txt: t('h_paid', { a: money(p.amount, cur()), m: t('m_' + p.method) }) + (p.package ? '  ·  ' + nameOf(p.package) : '') + (p.discount ? '  ·  ' + t('h_disc', { a: money(p.discount, cur()) }) : ''), op_id: p.op_id });
    const kinds = { renew: 'h_renew', pt_sell: 'h_pt', pay_installment: 'h_inst', refund: 'h_refund' };
    for (const o of D.ops) {
      if (!kinds[o.kind] || o.args.membership_id !== m.id || o.status === 'dismissed' || rows.some(r => r.op_id === o.op_id)) continue;
      const pk = packageById(o.args.package_id);
      rows.push({ at: o.at, txt: t(kinds[o.kind], { p: pk ? nameOf(pk) : '', a: money(o.args.amount, cur()), m: t('m_' + (o.args.method || 'cash')) }), st: o.status });
    }
  }
  rows.sort((a, b) => (a.at < b.at ? 1 : -1));
  if (!rows.length) return h('p', { class: 'muted' }, D.net === 'online' || detail ? t('mem_no_history') : t('pf_offline_hist'));
  return h('ol', { class: 'feed', 'data-tab': tab }, rows.slice(0, 60).map(r => h('li', null, h('span', { class: 'tm' }, fmtDateTime(r.at)), h('span', null, r.txt),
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

/** Edit the gym's record (perm members, online): name, gender, birth year, end date, notes. */
function editSheet(id) {
  const m = member(id);
  sheet(close => {
    const name = h('input', { class: 'input big', dir: 'auto', name: 'name', maxlength: 60, value: m.name || '' });
    const year = h('input', { class: 'input big ltr', inputmode: 'numeric', name: 'birth_year', maxlength: 4, value: m.birth_year || '' });
    const ends = h('input', { class: 'input big ltr', type: 'date', name: 'ends', value: m.ends || '' });
    const notes = h('textarea', { class: 'input', dir: 'auto', name: 'notes', maxlength: 500, rows: 3 }, m.notes || '');
    const gender = seg([['m', t('g_m')], ['f', t('g_f')]], m.gender || null, null, 'gender');
    const fN = field(t('col_name'), name), fY = field(t('nm_year'), year, { optional: true }), fE = field(t('col_ends'), ends), fNo = field(t('pf_notes'), notes, { optional: true });
    const err = h('div', { class: 'err', role: 'alert' });
    const save = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'save-member-edit' }, t('save'));
    save.addEventListener('click', async () => {
      const r = await run(save, err, async () => {
        if (name.value.trim().length < 2) { fN.setErr(t('e_name')); throw friendly(t('e_fix')); }
        const y = latinDigits(year.value).trim();
        if (y && !/^(19|20)\d\d$/.test(y)) { fY.setErr(t('e_year')); throw friendly(t('e_fix')); }
        const p = { name: name.value.trim(), birth_year: y ? Number(y) : null };
        if (gender.get()) p.gender = gender.get();
        if (ends.value) p.ends = ends.value;
        if (notes.value.trim() !== (m.notes || '')) p.notes = notes.value.trim() || null;
        return rf.rpc('owner_update_member', { p_membership_id: id, p });
      });
      if (r.ok) { close(); toast(t('saved'), 'ok'); refreshSnapshot(); }
    });
    return [h('h3', null, t('pf_edit')), h('div', { class: 'grid2' }, fN, fY), h('div', { class: 'field' }, h('span', { class: 'label' }, t('nm_gender')), gender.el), fE, fNo, err, save];
  }, { name: 'edit-member' });
}
export { takePhoto };
