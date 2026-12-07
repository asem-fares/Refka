// Reports (Smart Manager parity, done better): each one for a period, with totals, a table on computers,
// cards on phones, and a CSV download (UTF-8 with BOM, opens right in Excel with Arabic).
import { t, lang } from './i18n.js';
import { h, fill, run, money, nameOf, gymDay, fmtDay, fmtTime, fmtDate, fmtAgo, showPhone, waLink, isWide, wideMq, downloadCsv, icon, gymTimeNote } from './ui.js';
import { S, rpc, can } from './state.js';
import { go, onLeave } from './nav.js';
import { frame } from './shell.js';
import { rangePicker, rangeOf, periodText } from './money.js';
import { methodName } from './console.js';

const G = () => S.gym.id;
// A package that comes as its saved (English) name is shown in the screen language when it is one of ours.
const pkgName = x => { if (x && typeof x === 'object') return nameOf(x); const p = x && S.packages.find(y => y.name === x || y.name_ar === x); return p ? nameOf(p) : x || ''; };
// Columns and totals with money in them: hidden from people without the money permission (HR sees the PT report).
const MONEY_COLS = ['revenue', 'commission'], MONEY_TOTALS = ['rt_revenue', 'rt_commission'];
const who = v => (v === 'owner' ? t('role_owner') : v || '');
const when = at => (at ? fmtDay(gymDay(at)) + ' ' + fmtTime(at) : '');
const dayOf = d => (d ? fmtDay(String(d).slice(0, 10)) : '');
const num = v => Number(v || 0);
const mname = r => r.name || r.member_name || (r.member && r.member.name) || '';
const mno = r => r.member_no || (r.member && r.member.member_no) || '';

/** A report: who may see it, how to load it, its columns [key, label, cell(row) -> text or node, csv(row) -> text], and totals. */
const R = {
  subs: { perm: () => can('money'), load: (f, to) => rep('subs', f, to),
    cols: [['at', 'rc_when', r => when(r.at)], ['name', 'rc_member', mname], ['no', 'rc_no', mno], ['package', 'rc_package', r => pkgName(r.package || r.package_name)],
      ['kind', 'rc_kind', r => t(r.kind === 'new' ? 'rk_new' : 'rk_renewal')], ['amount', 'rc_amount', r => money(r.amount), r => num(r.amount)],
      ['discount', 'rc_discount', r => (num(r.discount) ? money(r.discount) : ''), r => num(r.discount)], ['method', 'rc_method', r => (r.method ? methodName(r.method) : '')], ['by', 'rc_by', r => who(r.by)]],
    totals: (x, rows) => [['rt_count', x.count ?? rows.length], ['rt_new', x.new ?? rows.filter(r => r.kind === 'new').length], ['rt_renewal', x.renewal ?? rows.filter(r => r.kind !== 'new').length], ['rt_amount', money(x.amount ?? sum(rows, 'amount'))]] },
  payments: { perm: () => can('money'), load: (f, to) => rep('payments', f, to),
    cols: [['at', 'rc_when', r => when(r.at)], ['name', 'rc_member', mname], ['category', 'rc_what', r => cat(r.category)], ['method', 'rc_method', r => (r.method ? methodName(r.method) : '')],
      ['amount', 'rc_amount', r => money(r.amount), r => num(r.amount)], ['discount', 'rc_discount', r => (num(r.discount) ? money(r.discount) : ''), r => num(r.discount)], ['by', 'rc_by', r => who(r.by)]],
    totals: (x, rows) => [['rt_count', x.count ?? rows.length], ['rt_amount', money(x.amount ?? sum(rows, 'amount'))]] },
  installments: { perm: () => can('money'), load: (f, to) => rep('installments', f, to),
    cols: [['due', 'rc_due', r => dayOf(r.due_date)], ['name', 'rc_member', mname], ['phone', 'rc_phone', r => showPhone(r.phone)], ['amount', 'rc_amount', r => money(r.amount), r => num(r.amount)],
      ['state', 'rc_state', r => h('span', { class: 'pill ' + (r.state === 'paid' ? 'done' : r.state === 'late' ? 'bad' : 'warn') }, t('ri_' + (r.state || 'due'))), r => t('ri_' + (r.state || 'due'))],
      ['paid', 'rc_paid', r => (r.paid_at ? when(r.paid_at) : '')]],
    totals: (x, rows) => [['rt_due', money(x.due ?? sumIf(rows, 'amount', r => r.state === 'due'))], ['rt_late', money(x.late ?? sumIf(rows, 'amount', r => r.state === 'late'))], ['rt_collected', money(x.collected ?? sumIf(rows, 'amount', r => r.state === 'paid'))]],
    wa: r => (r.state !== 'paid' ? t('wa_due', { n: first(mname(r)), a: money(r.amount), g: nameOf(S.gym) }) : null) },
  discounts: { perm: () => can('money'), load: (f, to) => rep('discounts', f, to),
    cols: [['at', 'rc_when', r => when(r.at)], ['name', 'rc_member', mname], ['package', 'rc_package', r => pkgName(r.package || r.package_name)], ['amount', 'rc_discount', r => money(r.amount ?? r.discount), r => num(r.amount ?? r.discount)], ['by', 'rc_by', r => who(r.by)]],
    totals: (x, rows) => [['rt_discounts', money(x.amount ?? rows.reduce((a, r) => a + num(r.amount ?? r.discount), 0))], ['rt_count', rows.length]],
    side: x => (x.by_staff || []).length ? h('div', { class: 'card', id: 'disc-by-staff' }, h('b', null, t('rd_by_staff')),
      h('div', { class: 'blist' }, x.by_staff.map(s => h('div', { class: 'brow-hd' }, h('span', { class: 'tx', dir: 'auto' }, who(s.name)), h('span', null, t('rd_times', { n: s.count || 0 })), h('span', { class: 'out' }, money(s.amount)))))) : null },
  refunds: { perm: () => can('money'), load: (f, to) => rep('refunds', f, to),
    cols: [['at', 'rc_when', r => when(r.at)], ['name', 'rc_member', mname], ['amount', 'rc_amount', r => money(r.amount), r => num(r.amount)], ['method', 'rc_method', r => (r.method ? methodName(r.method) : '')],
      ['reason', 'rc_reason', r => r.reason || r.note || ''], ['by', 'rc_by', r => who(r.by)]],
    totals: (x, rows) => [['rt_refunds', money(x.amount ?? sum(rows, 'amount'))], ['rt_count', x.count ?? rows.length]] },
  pt: { perm: () => can('money') || can('staff'), load: async (f, to) => { const d = await rpc('pt_report', { p_gym: G(), p_from: f, p_to: to }); const rows = Array.isArray(d) ? d : (d && (d.trainers || d.rows)) || []; return { rows, totals: (d && d.totals) || {} }; },
    cols: [['name', 'rc_trainer', r => r.name || r.trainer || ''], ['subs', 'rc_subs', r => num(r.subs_sold ?? r.subs), r => num(r.subs_sold ?? r.subs)], ['sessions', 'rc_sessions', r => num(r.sessions_done ?? r.sessions), r => num(r.sessions_done ?? r.sessions)],
      ['active', 'rc_active', r => num(r.active_subs ?? r.active), r => num(r.active_subs ?? r.active)], ['revenue', 'rc_revenue', r => money(r.revenue), r => num(r.revenue)], ['commission', 'rc_commission', r => money(r.commission), r => num(r.commission)]],
    totals: (x, rows) => [['rt_subs', rows.reduce((a, r) => a + num(r.subs_sold ?? r.subs), 0)], ['rt_sessions', rows.reduce((a, r) => a + num(r.sessions_done ?? r.sessions), 0)], ['rt_revenue', money(sum(rows, 'revenue'))], ['rt_commission', money(sum(rows, 'commission'))]] },
  inactive: { perm: () => can('members'), noRange: true, load: () => rep('inactive', null, null),
    cols: [['name', 'rc_member', mname], ['no', 'rc_no', mno], ['phone', 'rc_phone', r => showPhone(r.phone)], ['package', 'rc_package', r => pkgName(r.package || r.package_name)],
      ['ends', 'rc_ends', r => (r.ends ? fmtDate(r.ends) : '')], ['last', 'rc_last', r => (r.last_checkin ? t('ri_days_ago', { n: r.days_since ?? '' }) : t('mem_never'))]],
    totals: (x, rows) => [['rt_inactive', rows.length]],
    wa: r => t('wa_miss', { n: first(mname(r)), g: nameOf(S.gym) }) },
  guests: { perm: () => can('members') || can('desk'), load: (f, to) => rep('guests', f, to),
    cols: [['at', 'rc_when', r => when(r.at)], ['guest', 'rc_guest', r => r.guest_name || r.name || ''], ['gphone', 'rc_phone', r => showPhone(r.guest_phone)], ['member', 'rc_with', r => r.member_name || (r.member && r.member.name) || '']],
    totals: (x, rows) => [['rt_guests', rows.length]] },
};
export const KINDS = Object.keys(R);
const first = s => String(s || '').split(' ')[0];
const sum = (rows, k) => rows.reduce((a, r) => a + num(r[k]), 0);
const sumIf = (rows, k, f) => rows.filter(f).reduce((a, r) => a + num(r[k]), 0);
const cat = c => { if (!c) return t('cat_other'); const k = 'cat_' + String(c).toLowerCase().replace(/[^a-z]+/g, '_'); const s = t(k); return s === k ? c : s; };
async function rep(kind, from, to) {
  const d = await rpc('owner_report', { p_gym: G(), p_kind: kind, p_from: from, p_to: to });
  return { rows: (d && d.rows) || (Array.isArray(d) ? d : []), totals: (d && d.totals) || {} };
}

export function reportsScreen(kind, rk) {
  const allowed = KINDS.filter(k => R[k].perm());
  if (!allowed.length) return go('home', true);
  if (!allowed.includes(kind)) return go('reports/' + allowed[0] + '/' + (rk || 'month'), true);
  if (!['today', 'week', 'month', 'custom'].includes(rk)) rk = 'month';
  const rep0 = R[kind], range = rangeOf(rk);
  const body = h('div', { class: 'list', id: 'report-body' }, h('div', { class: 'boot', style: { minHeight: '160px' } }, h('span', { class: 'spin big' })));
  const err = h('div', { class: 'err', role: 'alert' });
  const csvBtn = h('button', { type: 'button', class: 'chip-btn', 'data-act': 'report-csv', disabled: true }, t('rp_csv'));
  let alive = true, last = null;

  function paint(d) {
    const rows = d.rows || [];
    const tots = rep0.totals(d.totals || {}, rows).filter(x => can('money') || !MONEY_TOTALS.includes(x[0]));
    const cols = rep0.cols.filter(c => can('money') || !MONEY_COLS.includes(c[0]));
    const waCell = r => { const msg = rep0.wa && rep0.wa(r); const l = msg && waLink(r.phone, msg); return l ? h('a', { class: 'btn ghost sm wa', href: l, target: '_blank', rel: 'noopener noreferrer', 'data-act': 'wa', 'aria-label': t('wa_aria', { n: mname(r) }) }, icon('chat'), h('span', null, t('wa'))) : null; };
    const cell = (c, r) => { const v = c[2](r); return v instanceof Node ? v : String(v ?? ''); };
    fill(body,
      h('div', { class: 'stats', id: 'report-totals' }, tots.map(([k, v]) => h('div', { class: 'stat', 'data-total': k }, h('b', null, typeof v === 'number' ? v.toLocaleString('en-US') : v), h('span', null, t(k))))),
      rep0.side ? rep0.side(d.totals || {}) : null,
      !rows.length ? h('div', { class: 'empty', id: 'report-empty' }, h('b', null, t('rp_none')), h('span', null, t('rp_none_h')))
        : isWide() ? h('table', { class: 'tbl', id: 'report-table' },
          h('thead', null, h('tr', null, cols.map(c => h('th', { scope: 'col' }, t(c[1]))), rep0.wa ? h('th', { scope: 'col' }, t('wa')) : null)),
          h('tbody', null, rows.slice(0, 500).map(r => h('tr', { 'data-row': r.id || r.membership_id || r.staff_id || '' },
            cols.map(c => h('td', { dir: 'auto', class: c[3] ? 'num' : '' }, cell(c, r))), rep0.wa ? h('td', null, waCell(r)) : null))))
        : h('div', { class: 'list', id: 'report-cards' }, rows.slice(0, 300).map(r => h('div', { class: 'card row-card', 'data-row': r.id || r.membership_id || r.staff_id || '' },
          h('div', { class: 'tx' }, h('b', { dir: 'auto' }, cell(cols[0], r) || cell(cols[1], r)),
            cols.slice(1).map(c => { const v = cell(c, r); return v === '' ? null : h('small', { dir: 'auto' }, h('span', { class: 'mini' }, t(c[1]) + ': '), v); })),
          waCell(r)))),
      rows.length > (isWide() ? 500 : 300) ? h('p', { class: 'hint center' }, t('rp_more_csv', { n: rows.length.toLocaleString('en-US') })) : null);
    csvBtn.disabled = !rows.length;
  }
  csvBtn.addEventListener('click', () => {
    if (!last) return;
    const cols = rep0.cols.filter(c => can('money') || !MONEY_COLS.includes(c[0]));
    downloadCsv(`refka-${kind}-${rep0.noRange ? gymDay() : range.from + '-' + range.to}.csv`, cols.map(c => t(c[1])),
      (last.rows || []).map(r => cols.map(c => { if (c[3]) return c[3](r); const v = c[2](r); return v instanceof Node ? v.textContent : v; })));
  });
  async function load() {
    const res = await run(null, err, () => rep0.load(range.from, range.to));
    if (!alive) return;
    if (!res.ok) return fill(body, h('button', { type: 'button', class: 'btn ghost full', onclick: load }, t('retry')));
    last = res.data; paint(last);
  }
  const onMq = () => { if (last) paint(last); };
  wideMq.addEventListener('change', onMq);
  onLeave(() => { alive = false; wideMq.removeEventListener('change', onMq); });
  frame({ title: t('tab_reports'), tabs: true, name: 'reports', right: csvBtn },
    h('div', { class: 'chips scroll', role: 'tablist', id: 'report-kinds' }, allowed.map(k =>
      h('button', { type: 'button', role: 'tab', class: 'chip' + (k === kind ? ' on' : ''), 'aria-selected': String(k === kind), 'data-report': k, onclick: () => go('reports/' + k + '/' + rk) }, t('rp_' + k)))),
    h('p', { class: 'lead', style: { margin: 0 } }, t('rp_' + kind + '_h')),
    rep0.noRange ? null : rangePicker(rk, 'reports/' + kind),
    rep0.noRange ? null : h('p', { class: 'hint', id: 'report-period' }, periodText(range) + ' · ' + gymTimeNote()),
    err, body);
  load();
}
export { lang, fmtAgo };
