// Members: search, filters done by the server (4,000+ members), table on computers, CSV export, edit (add a phone),
// add by hand or paste, and the Smart Manager import.
import { t, lang } from './i18n.js';
import { h, fill, run, toast, sheet, field, friendly, errText, daysLeft, fmtDate, fmtAgo, money, nameOf, debounce, gymDay, showPhone, isWide, wideMq, latinDigits, downloadCsv, icon, phoneBox, phoneEx } from './ui.js';
import { S, rpc, can, activePackages } from './state.js';
import { go, onLeave } from './nav.js';
import { frame } from './shell.js';
import { importer, normPhone } from './parts.js';
import { smImport } from './smimport.js';

/** What a member owes: the amount for people who may see money, only that he owes for the rest (HR). */
const dueEl = m => (m.balance_due ? h('small', { class: 'due' }, can('money') ? t('imx_due', { n: money(m.balance_due) }) : t('mem_owes')) : null);
const pkgName = x => (x && typeof x === 'object' ? nameOf(x) : x || '');
export function memberState(m) {
  if (m.status === 'guest') return { k: 'guest', pill: 'warn', label: t('ms_guest') };
  if (m.status === 'pending') return { k: 'pending', pill: 'warn', label: t('ms_pending') };
  if (m.frozen_until && m.frozen_until >= gymDay()) return { k: 'frozen', pill: 'team', label: t('ms_frozen', { d: fmtDate(m.frozen_until) }) };
  const d = daysLeft(m.ends);
  if (d == null) return { k: 'active', pill: 'done', label: t('ms_open') };
  if (d < 0) return { k: 'ended', pill: 'bad', label: t('ms_ended', { n: -d }) };
  if (d === 0) return { k: 'soon', pill: 'warn', label: t('ms_today') };
  if (d <= 7) return { k: 'soon', pill: 'warn', label: t('ms_days', { n: d }) };
  return { k: 'active', pill: 'done', label: t('ms_days', { n: d }) };
}
const visitedToday = m => !!m.last_checkin && gymDay(m.last_checkin) === gymDay();
// chip key, label, server filter, local test (used when the server answers the old plain list)
const FILTERS = [
  ['all', 'mf_all', {}, () => true],
  ['active', 'mf_active', { status: 'active' }, m => ['active', 'soon'].includes(memberState(m).k)],
  ['soon', 'mf_soon', { status: 'soon' }, m => memberState(m).k === 'soon'],
  ['ended', 'mf_ended', { status: 'expired' }, m => memberState(m).k === 'ended'],
  ['frozen', 'mf_frozen', { status: 'frozen' }, m => memberState(m).k === 'frozen'],
  ['today', 'mf_today', { visited_today: true }, visitedToday],
  ['balance', 'mf_balance', { has_balance: true }, m => (m.balance_due || 0) > 0],
  ['notjoined', 'mf_notjoined', { status: 'listed' }, m => m.status === 'listed' && !m.joined],
  ['pending', 'mf_pending', { status: 'pending' }, m => m.status === 'pending'],
  ['guest', 'mf_guest', { status: 'guest' }, m => m.status === 'guest'],
];
const COUNT_KEY = { all: 'all', active: 'active', soon: 'soon', ended: 'expired', frozen: 'frozen', today: 'visited_today', balance: 'has_balance', notjoined: 'listed', pending: 'pending', guest: 'guest' };
const PAGE = 300;

function editSheet(m, done) {
  sheet(close => {
    const nm = h('input', { class: 'input', dir: 'auto', maxlength: 60, value: m.name || '', name: 'm-name' });
    const pb = phoneBox({ value: m.phone ? showPhone(m.phone) : '', name: 'm-phone' }), ph = pb.input;
    const en = h('input', { class: 'input', type: 'date', value: m.ends || '', name: 'm-ends' });
    let g = m.gender || null;
    const seg = h('div', { class: 'seg' });
    const segPaint = () => fill(seg, [['m', t('g_m')], ['f', t('g_f')]].map(([v, l]) => h('button', { type: 'button', class: g === v ? 'on' : '', onclick: () => { g = v; segPaint(); } }, l)));
    segPaint();
    const fN = field(t('m_name'), nm), fP = field(t('m_phone'), ph, { wrap: pb.wrap, hint: m.phone ? null : t('me_phone_h') }), fE = field(t('m_ends'), en);
    const err = h('div', { class: 'err', role: 'alert' });
    const ok = h('button', { type: 'button', class: 'btn primary', 'data-act': 'member-save' }, t('save'));
    ok.addEventListener('click', async () => {
      const r = await run(ok, err, () => {
        const p = {};
        if (nm.value.trim().length < 2) { fN.setErr(t('e_row_name')); throw friendly(t('e_fix')); }
        if (nm.value.trim() !== m.name) p.name = nm.value.trim();
        const phv = latinDigits(ph.value).trim();
        if (phv) { const n = normPhone(phv); if (!n) { fP.setErr(t('e_row_phone', { ex: phoneEx() })); throw friendly(t('e_fix')); } if (n !== m.phone) p.phone = n; }
        if (g && g !== m.gender) p.gender = g;
        if (en.value && en.value !== m.ends) p.ends = en.value;
        if (!Object.keys(p).length) return null;
        return rpc('owner_update_member', { p_membership_id: m.id, p });
      });
      if (r.ok) { close(); if (r.data) { toast(t('saved')); done(); } }
    });
    return [h('h3', { dir: 'auto' }, m.name || t('someone')),
      h('p', { class: 'mini' }, [m.member_no ? '#' + m.member_no : null, m.card_code ? t('imx_code', { c: m.card_code }) : null].filter(Boolean).join(' · ')),
      fN, fP, h('div', { class: 'field' }, h('div', { class: 'label' }, t('m_gender')), seg), fE, err,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: close }, t('cancel')), ok)];
  });
}

export function membersScreen(start) {
  let all = [], filter = FILTERS.some(f => f[0] === start) ? start : 'all', alive = true, seq = 0, server = true, total = 0, counts = null, offset = 0;
  let sortKey = 'name', sortDir = 1, extra = { gender: '', package_id: '', category: '' }, loaded = false;
  const q = h('input', { class: 'input', type: 'search', dir: 'auto', placeholder: t('mem_search2'), 'aria-label': t('mem_search2'), enterkeyhint: 'search' });
  const chips = h('div', { class: 'chips scroll', role: 'tablist' }), listEl = h('div', { class: 'list', id: 'members' }), err = h('div', { class: 'err', role: 'alert' });
  const count = h('div', { class: 'hint', id: 'mem-count' });
  const moreF = h('button', { type: 'button', class: 'chip-btn', 'data-act': 'mem-filters' });
  const exp = can('members') ? h('button', { type: 'button', class: 'chip-btn', 'data-act': 'mem-export' }, t('mem_export')) : null;
  const tools = h('div', { class: 'row tight mem-tools' }, moreF, exp);
  const checkinBtn = (m, e, ok, last) => {
    const btn = h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'checkin' }, t('mem_checkin'));
    btn.addEventListener('click', async () => {
      ok.textContent = '';
      const r = await run(btn, e, () => rpc('owner_checkin', { p_membership_id: m.id }).catch(x => { throw x.code === 'expired' ? friendly(t('scan_expired')) : x.code === 'not_member' ? friendly(t('ms_guest')) : x.code === 'frozen' ? friendly(t('err_frozen')) : x; }));
      if (r.ok) { ok.textContent = t(r.data && r.data.already ? 'scan_already' : 'mem_checked'); m.last_checkin = new Date().toISOString(); last.textContent = t('mem_last', { t: fmtAgo(m.last_checkin) }); }
    });
    return btn;
  };
  const editBtn = m => can('members') ? h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'member-edit', onclick: () => editSheet(m, load) }, m.phone ? t('edit') : t('me_add_phone')) : null;
  const SORTS = {
    name: (a, b) => String(a.name || '').localeCompare(String(b.name || ''), lang()),
    ends: (a, b) => String(a.ends || '9999').localeCompare(String(b.ends || '9999')),
    last: (a, b) => String(b.last_checkin || '').localeCompare(String(a.last_checkin || '')),
    member_no: (a, b) => (a.member_no || 0) - (b.member_no || 0),
    pkg: (a, b) => pkgName(a.package).localeCompare(pkgName(b.package), lang()),
  };
  const subLine = m => [m.member_no ? '#' + m.member_no : null, m.card_code ? t('imx_code', { c: m.card_code }) : null, m.phone ? showPhone(m.phone) : t('me_nophone')].filter(Boolean).join(' · ');
  function card(m) {
    const st = memberState(m), e = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
    const last = h('small', null, m.last_checkin ? t('mem_last', { t: fmtAgo(m.last_checkin) }) : t('mem_never'));
    return h('div', { class: 'card', 'data-member': m.id },
      h('div', { class: 'hd' }, h('div', { class: 'tx' }, h('b', { dir: 'auto' }, m.name || t('someone')), h('small', { class: 'ltr-mixed' }, subLine(m))),
        h('span', { class: 'pill ' + st.pill }, st.label)),
      h('small', { dir: 'auto' }, [pkgName(m.package) || t('mem_nopkg'), m.ends ? t('ends_on', { d: fmtDate(m.ends) }) : null, m.visits_left != null ? t('imx_visits', { n: m.visits_left }) : null, m.joined || m.status !== 'listed' ? null : t('mem_notjoined')].filter(Boolean).join(' · ')),
      dueEl(m),
      h('div', { class: 'hd' }, h('div', { class: 'tx' }, last), editBtn(m), ['guest', 'pending'].includes(m.status) ? null : checkinBtn(m, e, ok, last)), e, ok);
  }
  function table(rows) {
    const th = (k, key) => h('th', { scope: 'col', 'aria-sort': sortKey === k ? (sortDir > 0 ? 'ascending' : 'descending') : null },
      k ? h('button', { type: 'button', class: 'sort' + (sortKey === k ? ' on' : ''), 'data-sort': k, onclick: () => { if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; } server ? reload() : paint(); } },
        t(key), sortKey === k ? h('span', { 'aria-hidden': 'true' }, sortDir > 0 ? ' ▲' : ' ▼') : null) : t(key));
    return h('table', { class: 'tbl', id: 'members-table' },
      h('thead', null, h('tr', null, th('member_no', 'm_no'), th('name', 'm_name'), th(null, 'm_phone'), th(null, 'm_pkg'), th('ends', 'm_ends'), th(null, 'm_status'), th('last', 'm_last'), th(null, 'm_action'))),
      h('tbody', null, rows.map(m => {
        const st = memberState(m), e = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
        const last = h('span', null, m.last_checkin ? fmtAgo(m.last_checkin) : t('mem_never'));
        return h('tr', { 'data-member': m.id },
          h('td', null, m.member_no ? '#' + m.member_no : '', m.card_code ? h('small', { class: 'mini ltr' }, m.card_code) : null),
          h('td', null, h('b', { dir: 'auto' }, m.name || t('someone')), dueEl(m)),
          h('td', { class: 'ltr' }, m.phone ? showPhone(m.phone) : h('small', { class: 'mini' }, t('me_nophone'))),
          h('td', { dir: 'auto' }, pkgName(m.package) || t('mem_nopkg'), m.visits_left != null ? h('small', { class: 'mini' }, t('imx_visits', { n: m.visits_left })) : null),
          h('td', null, m.ends ? fmtDate(m.ends) : ''),
          h('td', null, h('span', { class: 'pill ' + st.pill }, st.label)),
          h('td', null, last),
          h('td', null, h('div', { class: 'row tight' }, editBtn(m), ['guest', 'pending'].includes(m.status) ? null : checkinBtn(m, e, ok, last)), e, ok));
      })));
  }
  function paint() {
    const local = !server;
    fill(chips, FILTERS.map(([k, key, , test]) => {
      const n = counts ? counts[COUNT_KEY[k]] : local ? all.filter(test).length : null;
      return h('button', { type: 'button', class: 'chip' + (filter === k ? ' on' : ''), role: 'tab', 'aria-selected': String(filter === k), 'data-f': k, onclick: () => { filter = k; server ? reload() : paint(); } }, t(key) + (n != null ? ' ' + Number(n).toLocaleString('en-US') : ''));
    }));
    const nx = Object.values(extra).filter(Boolean).length;
    moreF.textContent = t('mem_more_f') + (nx ? ' (' + nx + ')' : '');
    let rows = all;
    if (local) {
      const test = FILTERS.find(f => f[0] === filter)[3];
      rows = all.filter(m => test(m) && (!extra.gender || m.gender === extra.gender) && (!extra.package_id || (m.package && m.package.id === extra.package_id)));
      if (isWide()) rows = rows.slice().sort((a, b) => SORTS[sortKey](a, b) * sortDir);
    }
    const shownTotal = server ? total : rows.length;
    count.textContent = shownTotal ? t('mem_count2', { n: rows.length.toLocaleString('en-US'), t: shownTotal.toLocaleString('en-US') }) : '';
    if (!loaded) return;   // still asking the server: keep the spinner, never "no members yet" on a slow line
    if (!rows.length) {
      const none = !q.value.trim() && filter === 'all' && !nx;
      return fill(listEl, h('div', { class: 'empty' }, h('b', null, t(none ? 'mem_empty' : 'mem_none')), h('span', null, t(none ? 'mem_empty_h' : 'mem_none_h')),
        none ? h('button', { type: 'button', class: 'btn primary sm', onclick: () => go('members/add') }, t('mem_add')) : null));
    }
    const view = local ? rows.slice(0, PAGE + offset) : rows;
    fill(listEl, isWide() ? table(view) : view.map(card),
      (server ? all.length < total : rows.length > view.length) ? h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'mem-more', onclick: () => { offset += PAGE; server ? load(true) : paint(); } }, t('mem_load_more')) : null);
  }
  function filterArg() {
    const f = Object.assign({}, FILTERS.find(x => x[0] === filter)[2]);
    if (extra.gender) f.gender = extra.gender;
    if (extra.package_id) f.package_id = extra.package_id;
    if (extra.category) f.category = extra.category;
    f.sort = sortKey === 'pkg' ? 'name' : sortKey;   // the server sorts one way; the other way is the list turned around
    return f;
  }
  function reload() { offset = 0; load(false); }
  async function load(more) {
    const my = ++seq;
    const f = Object.assign(filterArg(), { limit: PAGE, offset: more ? offset : 0 });
    // Arabic-Indic digits typed on an Arabic keyboard (٠١٠...) search like 010...
    const r = await run(null, err, () => rpc('owner_members', { p_q: latinDigits(q.value).trim(), p_filter: f }));
    if (!alive || my !== seq) return;
    loaded = true;
    if (!r.ok) return fill(listEl, h('button', { type: 'button', class: 'btn ghost full', onclick: () => load(false) }, t('retry')));
    const d = r.data;
    if (Array.isArray(d)) { server = false; all = d; counts = null; total = d.length; }
    else { server = true; all = more ? all.concat(d.rows || []) : (d.rows || []); total = d.total ?? all.length; counts = d.counts || null; if (sortDir < 0 && all.length >= total) all = all.slice().reverse(); }
    paint();
  }
  function filtersSheet() {
    sheet(close => {
      const g = h('select', { class: 'input', name: 'f-gender' }, [['', t('mf_any')], ['m', t('g_men')], ['f', t('g_women')]].map(([v, l]) => h('option', { value: v, selected: extra.gender === v }, l)));
      const p = h('select', { class: 'input', name: 'f-package' }, h('option', { value: '' }, t('mf_any')), S.packages.map(x => h('option', { value: x.id, selected: extra.package_id === x.id }, nameOf(x))));
      const cats = [...new Set(S.packages.map(x => x.category).filter(Boolean))];
      const c = cats.length ? h('select', { class: 'input', name: 'f-category' }, h('option', { value: '' }, t('mf_any')), cats.map(x => h('option', { value: x, selected: extra.category === x }, x))) : null;
      const apply = h('button', { type: 'button', class: 'btn primary', 'data-act': 'f-apply', onclick: () => { extra = { gender: g.value, package_id: p.value, category: c ? c.value : '' }; close(); server ? reload() : paint(); } }, t('mr_show'));
      return [h('h3', null, t('mem_more_f')), field(t('m_gender'), g), field(t('m_pkg'), p), c ? field(t('pk_cat'), c) : null,
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', 'data-act': 'f-clear', onclick: () => { extra = { gender: '', package_id: '', category: '' }; close(); server ? reload() : paint(); } }, t('mf_clear')), apply)];
    });
  }
  moreF.addEventListener('click', filtersSheet);
  if (exp) exp.addEventListener('click', async () => {
    const f = filterArg(); delete f.sort;
    const r = await run(exp, err, () => rpc('owner_export_members', { p_gym: S.gym.id, p_filter: f }));
    if (!r.ok) return;
    const rows = Array.isArray(r.data) ? r.data : (r.data && r.data.rows) || [];
    const H = ['member_no', 'card_code', 'name', 'phone', 'gender', 'package', 'starts', 'ends', 'status', 'visits_left', 'balance_due', 'last_checkin'].filter(k => k !== 'balance_due' || can('money'));
    downloadCsv(`refka-members-${gymDay()}.csv`, H.map(k => t('ex_' + k)), rows.map(m => H.map(k => k === 'package' ? pkgName(m.package) || m.package_name || '' : k === 'phone' ? showPhone(m.phone) : k === 'last_checkin' && m[k] ? String(m[k]).slice(0, 16).replace('T', ' ') : m[k] ?? '')));
    toast(t('ex_done', { n: rows.length.toLocaleString('en-US') }));
  });
  q.addEventListener('input', debounce(reload, 300));
  const onMq = () => { if (all.length) paint(); };
  wideMq.addEventListener('change', onMq);
  onLeave(() => { alive = false; wideMq.removeEventListener('change', onMq); });
  fill(listEl, h('div', { class: 'boot', style: { minHeight: '120px' } }, h('span', { class: 'spin big' })));
  frame({ title: t('tab_members'), tabs: true, name: 'members',
    right: can('members') ? h('button', { type: 'button', class: 'chip-btn', 'data-act': 'add-members', onclick: () => go('members/add') }, '+ ' + t('mem_add_short')) : null },
    q, chips, tools, count, err, listEl);
  paint(); load(false);
}

export function addMembersScreen() {
  const im = importer();
  frame({ title: t('mem_add'), back: 'members', name: 'members-add' },
    h('button', { type: 'button', class: 'card navrow', 'data-go': 'members/import', onclick: () => go('members/import') },
      h('span', { class: 'ic' }, icon('users')), h('span', { class: 'tx' }, h('b', null, t('imx_t')), h('small', null, t('imx_nav_h'))), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')),
    h('div', { class: 'section-label' }, t('imx_or_paste')),
    h('p', { class: 'lead', style: { margin: 0 } }, t('wz5_l')), im.el,
    h('button', { type: 'button', class: 'btn ghost full', onclick: () => go('members') }, t('mem_back')));
}
export function importScreen() {
  const x = smImport();
  frame({ title: t('imx_t'), back: 'members/add', name: 'members-import' }, h('div', { class: 'narrow list' }, h('p', { class: 'lead', style: { margin: 0 } }, t('imx_l')), x.el));
}
export { activePackages, errText };
