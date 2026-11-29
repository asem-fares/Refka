// Money tab (owner_money): what came in and went out, by day, method, category and staff, plus the desk's day closes.
import { t, lang } from './i18n.js';
import { h, fill, run, field, friendly, money, nameOf, cairoDay, addDays, weekStart, monthStart, fmtDay, fmtTime, svgEl, isWide, wideMq } from './ui.js';
import { S } from './state.js';
import { go, onLeave } from './nav.js';
import { frame } from './shell.js';
import { A, amt, pairs } from './api11.js';
import { methodName } from './console.js';

let custom = { from: null, to: null };   // remembered while the page is open
const RANGES = [['today', 'mr_today'], ['week', 'mr_week'], ['month', 'mr_month'], ['custom', 'mr_custom']];

export function rangeOf(k) {
  const d = cairoDay();
  if (k === 'week') return { from: weekStart(d), to: d };
  if (k === 'month') return { from: monthStart(d), to: d };
  if (k === 'custom') return { from: custom.from || addDays(d, -6), to: custom.to || d };
  return { from: d, to: d };
}
/** Range picker used by money and attendance: seg + custom dates. onPick(key) re-renders. */
export function rangePicker(cur, base, maxDays = 366) {
  const seg = h('div', { class: 'seg', role: 'tablist', 'aria-label': t('mr_label') }, RANGES.map(([k, key]) =>
    h('button', { type: 'button', role: 'tab', class: cur === k ? 'on' : '', 'aria-selected': String(cur === k), 'data-range': k, onclick: () => go(base + '/' + k) }, t(key))));
  if (cur !== 'custom') return seg;
  const r = rangeOf('custom');
  const from = h('input', { class: 'input', type: 'date', value: r.from, max: cairoDay(), name: 'from' });
  const to = h('input', { class: 'input', type: 'date', value: r.to, max: cairoDay(), name: 'to' });
  const fF = field(t('mr_from'), from), fT = field(t('mr_to'), to), err = h('div', { class: 'err', role: 'alert' });
  const ok = h('button', { type: 'button', class: 'btn primary sm', 'data-act': 'range-apply' }, t('mr_show'));
  ok.addEventListener('click', () => {
    if (!from.value || !to.value || from.value > to.value) { err.textContent = t('e_range'); return; }
    if (addDays(from.value, maxDays) < to.value) { err.textContent = t(maxDays < 300 ? 'e_range_92' : 'e_range_long'); return; }
    custom = { from: from.value, to: to.value }; go(base + '/custom');
  });
  return h('div', { class: 'list' }, seg, h('div', { class: 'grid2' }, fF, fT), err, ok);
}
export const periodText = r => (r.from === r.to ? fmtDay(r.from) : t('mr_period', { a: fmtDay(r.from), b: fmtDay(r.to) }));

// ---------------------------------------------------------------- the chart: one pair of bars per day, inline SVG
function dayChart(byDay, r) {
  const map = new Map((byDay || []).map(x => [String(x.day || x.d || '').slice(0, 10), x]));
  const days = []; for (let d = r.from; d <= r.to && days.length < 400; d = addDays(d, 1)) days.push(d);
  const pts = days.map(d => { const x = map.get(d) || {}; return { d, in: Number(x.in || 0), out: Number(x.out || 0) }; });
  const max = Math.max(1, ...pts.map(p => Math.max(p.in, p.out)));
  const W = isWide() ? 760 : 340, H = 170, top = 18, bottom = 22, left = 4, right = 4, ch = H - top - bottom;
  const gw = (W - left - right) / pts.length, bw = Math.max(1, Math.min(14, gw * 0.36));
  const every = Math.max(1, Math.ceil(pts.length / Math.floor((W - 8) / 30)));
  const y = v => top + ch - (v / max) * ch;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': t('mc_aria', { n: pts.length }) },
    svgEl('line', { x1: 0, x2: W, y1: top + ch + 0.5, y2: top + ch + 0.5, class: 'axis' }),
    svgEl('line', { x1: 0, x2: W, y1: top + 0.5, y2: top + 0.5, class: 'grid' }),
    svgEl('text', { x: W - 2, y: top - 5, 'text-anchor': 'end', class: 'lbl' }, money(max)));
  pts.forEach((p, i) => {
    const cx = left + gw * i + gw / 2;
    const g = svgEl('g', { 'data-day': p.d }, svgEl('title', null, `${fmtDay(p.d)}: ${t('mn_in')} ${money(p.in)}, ${t('mn_out')} ${money(p.out)}`));
    if (p.in) g.appendChild(svgEl('rect', { x: cx - bw - 0.5, y: y(p.in), width: bw, height: Math.max(1, top + ch - y(p.in)), rx: Math.min(3, bw / 2), class: 'bar-in' }));
    if (p.out) g.appendChild(svgEl('rect', { x: cx + 0.5, y: y(p.out), width: bw, height: Math.max(1, top + ch - y(p.out)), rx: Math.min(3, bw / 2), class: 'bar-out' }));
    g.appendChild(svgEl('rect', { x: cx - gw / 2, y: top, width: gw, height: ch, class: 'hit' }));
    svg.appendChild(g);
    if (i % every === 0) svg.appendChild(svgEl('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'lbl' }, String(Number(p.d.slice(8, 10)))));
  });
  return h('div', { class: 'card', id: 'money-chart' },
    h('div', { class: 'hd' }, h('b', { class: 'tx' }, t('mc_t')),
      h('span', { class: 'legend' }, h('i', { class: 'k-in' }), t('mn_in')), h('span', { class: 'legend' }, h('i', { class: 'k-out' }), t('mn_out'))),
    h('div', { class: 'chart-wrap', dir: 'ltr' }, svg));
}

const catName = c => { if (!c) return t('cat_other'); const k = 'cat_' + String(c).toLowerCase().replace(/[^a-z]+/g, '_'); const s = t(k); return s === k ? c : s; };
const ownerWord = v => (v === 'owner' ? t('role_owner') : v);
const staffName = r => ownerWord(r.staff_name || r.by_name || (r.by && typeof r.by === 'object' ? r.by.name : r.by) || (r.staff && r.staff.name) || null);
const memberName = r => r.member_name || (r.member && typeof r.member === 'object' ? r.member.name : r.member) || null;

function splitList(title, items, label, id) {
  if (!items.length) return null;
  const tot = Math.max(1, ...items.map(x => x.in + x.out));
  return h('div', { class: 'card', id },
    h('b', null, title),
    h('div', { class: 'blist' }, items.sort((a, b) => (b.in + b.out) - (a.in + a.out)).map(x => h('div', { class: 'brow' },
      h('div', { class: 'brow-hd' }, h('span', { dir: 'auto', class: 'tx' }, label(x)),
        x.in ? h('span', { class: 'in' }, '+' + money(x.in)) : null, x.out ? h('span', { class: 'out' }, '−' + money(x.out)) : null),
      h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { class: 'm-in', style: { width: (x.in / tot * 100) + '%' } }), h('i', { class: 'm-out', style: { width: (x.out / tot * 100) + '%' } }))))));
}

function rowsBlock(rows) {
  if (!rows.length) return h('div', { class: 'empty', id: 'money-empty' }, h('b', null, t('mn_none')), h('span', null, t('mn_none_h')));
  const when = r => (cairoDay(r.at) === cairoDay() ? fmtTime(r.at) : fmtDay(cairoDay(r.at)) + ' ' + fmtTime(r.at));
  const sign = r => (r.dir === 'out' ? '−' : '+') + money(r.amount);
  if (isWide()) {
    return h('table', { class: 'tbl', id: 'money-rows' },
      h('thead', null, h('tr', null, ['mt_when', 'mt_what', 'mt_who', 'mt_method', 'mt_by', 'mt_amount'].map(k => h('th', { scope: 'col' }, t(k))))),
      h('tbody', null, rows.map(r => h('tr', { 'data-money-row': r.id || '', class: r.dir === 'out' ? 'is-out' : 'is-in' },
        h('td', null, when(r)),
        h('td', null, h('span', { dir: 'auto' }, catName(r.category)), r.note ? h('small', { class: 'mini', dir: 'auto' }, r.note) : null),
        h('td', { dir: 'auto' }, memberName(r) || ''),
        h('td', null, r.method ? methodName(r.method) : ''),
        h('td', { dir: 'auto' }, staffName(r) || t('mn_by_app')),
        h('td', { class: 'num ' + (r.dir === 'out' ? 'out' : 'in') }, sign(r))))));
  }
  return h('div', { class: 'list', id: 'money-rows' }, rows.map(r => h('div', { class: 'card row-card', 'data-money-row': r.id || '' },
    h('div', { class: 'tx' },
      h('b', { dir: 'auto' }, [catName(r.category), memberName(r)].filter(Boolean).join(' · ')),
      h('small', null, [when(r), r.method ? methodName(r.method) : null, staffName(r) || t('mn_by_app')].filter(Boolean).join(' · ')),
      r.note ? h('small', { dir: 'auto' }, r.note) : null),
    h('span', { class: 'num ' + (r.dir === 'out' ? 'out' : 'in') }, sign(r)))));
}

function closesBlock(closes) {
  if (!closes.length) return h('p', { class: 'hint', id: 'closes-none' }, t('cl_none'));
  return h('div', { class: 'list', id: 'closes' }, closes.map(c => {
    const exp = Number(c.expected ?? c.expected_cash ?? 0), cnt = Number(c.counted ?? c.counted_cash ?? 0);
    const diff = c.diff != null ? Number(c.diff) : cnt - exp;
    const k = diff === 0 ? 'ok' : diff < 0 ? 'short' : 'over';
    const at = c.at || c.closed_at || c.created_at;
    return h('div', { class: 'card close-' + k, 'data-close': k },
      h('div', { class: 'hd' }, h('div', { class: 'tx' }, h('b', null, fmtDay(c.day || cairoDay(at))), h('small', { dir: 'auto' }, [at ? fmtTime(at) : null, staffName(c)].filter(Boolean).join(' · '))),
        h('span', { class: 'pill ' + (k === 'ok' ? 'done' : k === 'short' ? 'bad' : 'warn'), 'data-diff': diff },
          k === 'ok' ? t('cl_ok') : t(k === 'short' ? 'cl_short' : 'cl_over', { n: money(Math.abs(diff)) }))),
      h('div', { class: 'kv' }, h('span', null, t('cl_expected')), h('b', null, money(exp)), h('span', null, t('cl_counted')), h('b', null, money(cnt)),
        h('span', null, t('cl_diff')), h('b', { class: 'diff ' + k }, (diff > 0 ? '+' : diff < 0 ? '−' : '') + money(Math.abs(diff)))),
      c.note ? h('div', { class: 'quote', dir: 'auto' }, c.note) : null);
  }));
}

export function moneyScreen(k) {
  if (!RANGES.some(x => x[0] === k)) return go('money/today', true);
  const r = rangeOf(k);
  const body = h('div', { class: 'list', id: 'money-body' }, h('div', { class: 'boot', style: { minHeight: '160px' } }, h('span', { class: 'spin big' })));
  const err = h('div', { class: 'err', role: 'alert' });
  let alive = true, last = null;
  function paint(d) {
    const tot = d.totals || {}, inn = Number(tot.in || 0), out = Number(tot.out || 0), net = tot.net != null ? Number(tot.net) : inn - out;
    const methods = pairs(d.by_method, 'method'), cats = pairs(d.by_category, 'category'), staff = pairs(d.by_staff, 'staff_id');
    fill(body,
      h('div', { class: 'stats', id: 'money-totals' },
        h('div', { class: 'stat', 'data-total': 'in' }, h('b', { class: 'in' }, money(inn)), h('span', null, t('mn_in'))),
        h('div', { class: 'stat', 'data-total': 'out' }, h('b', { class: 'out' }, money(out)), h('span', null, t('mn_out'))),
        h('div', { class: 'stat', 'data-total': 'net' }, h('b', { class: net < 0 ? 'out' : '' }, (net < 0 ? '−' : '') + money(Math.abs(net))), h('span', null, t('mn_net')))),
      tot.cash_in != null || tot.cash_out != null ? h('p', { class: 'hint' }, t('mn_cash', { a: money(tot.cash_in || 0), b: money(tot.cash_out || 0) })) : null,
      r.from !== r.to ? dayChart(d.by_day, r) : null,
      h('div', { class: 'money-grid' },
        splitList(t('mn_by_method'), methods, x => methodName(x.key), 'by-method'),
        splitList(t('mn_by_cat'), cats, x => catName(x.key), 'by-category'),
        splitList(t('mn_by_staff'), staff, x => ownerWord(x.name) || t('mn_by_app'), 'by-staff')),
      h('div', { class: 'section-label' }, t('cl_t')), closesBlock(d.closes || []),
      h('div', { class: 'section-label' }, t('mn_rows')), rowsBlock(d.rows || []),
      (d.rows || []).length >= 200 ? h('p', { class: 'hint center' }, t('mn_rows_more')) : null);
  }
  async function load() {
    const res = await run(null, err, () => A.money(r.from, r.to));
    if (!alive) return;
    if (!res.ok) return fill(body, h('button', { type: 'button', class: 'btn ghost full', onclick: load }, t('retry')));
    last = res.data || {}; paint(last);
  }
  const onMq = () => { if (last) paint(last); };
  wideMq.addEventListener('change', onMq);
  const timer = setInterval(() => { if (document.visibilityState === 'visible' && r.to === cairoDay()) load(); }, 60000);
  onLeave(() => { alive = false; clearInterval(timer); wideMq.removeEventListener('change', onMq); });
  frame({ title: t('tab_money'), tabs: true, name: 'money' },
    rangePicker(k, 'money'),
    h('p', { class: 'hint', id: 'money-period' }, periodText(r) + ' · ' + t('mn_tz')),
    err, body);
  load();
}
export { amt, nameOf, lang, S, friendly };
