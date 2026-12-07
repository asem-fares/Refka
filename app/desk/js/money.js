// Money: today or this shift, income by type (memberships, PT, singles, other), expenses, refunds, discounts,
// add income / expense, and close the day or shift with counted vs expected cash.
import { t } from './i18n.js';
import { h, fill, icon, sheet, field, seg, toast, undoBar, latinDigits, fmtTime, fmtDateTime, money, nameOf, curSign } from './ui.js';
import { D, addOp, undoOp, can, onChange, todayGym } from './core.js';
import { moneyToday, moneyTotals, totalsOf, lastClose, member, incomeGroup } from './model.js';
import { METHODS } from './actions.js';

const cur = () => (D.gym && D.gym.currency) || 'EGP';
export const IN_CATS = ['supplements', 'pt', 'day_pass', 'drinks', 'locker', 'other'];
export const OUT_CATS = ['electricity', 'water', 'cleaning', 'salary_advance', 'maintenance', 'supplies', 'rent', 'other'];
const catText = c => { const k = 'cat_' + c; const s = t(k); return s === k ? (c || '') : s; };
let view = 'today', viewOf = null;

export function moneyScreen(main) {
  // Today or this shift is a choice of the person at the desk: the next one to sign in starts on today again.
  const who = D.desk && D.desk.user_id; if (viewOf !== who) { view = 'today'; viewOf = who; }
  const summary = h('div', { id: 'money-summary' });
  const list = h('div', { class: 'tablewrap', id: 'money-list' });
  const closeInfo = h('div', { id: 'close-info' });
  const views = seg([['today', t('mo_today')], ['shift', t('mo_shift')]], view, v => { view = v; paint(); }, 'mview');
  const addIn = h('button', { type: 'button', class: 'btn ok big', 'data-act': 'add-income', onclick: () => moneySheet('in') }, icon('plus'), t('mo_add_in'));
  const addOut = can('expenses') ? h('button', { type: 'button', class: 'btn danger big', 'data-act': 'add-expense', onclick: () => moneySheet('out') }, icon('minus'), t('mo_add_out')) : null;
  const closeBtn = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'close-day', onclick: closeDaySheet }, t('mo_close'));
  const paint = () => {
    const all = moneyToday(), lc = lastClose();
    const rows = view === 'shift' && lc ? all.filter(r => r.at > lc.at) : all;
    const T = totalsOf(rows), M = moneyTotals();
    fill(summary, summaryCard(T, M));
    fill(list, rows.length ? h('table', { class: 'tbl' },
      h('caption', { class: 'sr' }, t('mo_rows')),
      h('thead', null, h('tr', null, [t('col_time'), t('col_what'), t('col_method'), t('mo_by'), t('col_amount'), ''].map((x, i) => h('th', { scope: 'col', class: i === 4 ? 'num' : null }, x)))),
      h('tbody', null, rows.map(r => {
        const m = r.membership_id ? member(r.membership_id) : null, who = m ? m.name : r.member && r.member.name;
        return h('tr', { 'data-dir': r.dir, 'data-op': r.op_id || '', 'data-cat': r.category || '' },
          h('td', null, fmtTime(r.at)),
          h('td', null, h('span', { class: 'dirmark ' + r.dir, 'aria-label': r.dir === 'in' ? t('mo_in') : t('mo_out') }, r.dir === 'in' ? '+' : '-'),
            h('b', null, catText(r.category)), who ? h('small', null, '  ' + who) : null, r.note ? h('small', { class: 'note' }, '  ' + (r.note === 'new member' ? t('op_new_member') : r.note)) : null,
            r.discount ? h('small', { class: 'warn-t' }, '  ' + t('h_disc', { a: money(r.discount, cur()) })) : null),
          h('td', null, r.method ? t('m_' + r.method) : ''),
          h('td', null, r.by === 'owner' ? t('owner') : (r.by || '')),
          h('td', { class: 'num ' + (r.dir === 'in' ? 'pos' : 'neg') }, (r.dir === 'in' ? '+' : '-') + Number(r.amount).toLocaleString('en-US')),
          h('td', null, r.status === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : r.status === 'failed' ? h('span', { class: 'pill bad' }, t('failed')) : h('span', { class: 'pill done' }, t('sent'))));
      }))) : h('div', { class: 'empty' }, h('b', null, t('mo_none')), h('span', null, t('mo_none_h'))));
    fill(closeInfo, lc ? h('p', { class: 'muted' }, t('mo_last_close', { t: fmtDateTime(lc.at), c: money(lc.counted, cur()) })) : null);
  };
  paint();
  fill(main, h('div', { class: 'page' },
    h('div', { class: 'page-hd' }, h('h2', null, t('mo_title')), views.el, h('div', { class: 'sp' }), addIn, addOut, closeBtn),
    summary, closeInfo, list));
  return onChange(paint);
}

/** The day at a glance: income by type with bars, money out, discounts, and the drawer. */
function summaryCard(T, M) {
  const max = Math.max(1, ...Object.values(T.by));
  const bar = (key, label) => h('div', { class: 'bar-row', 'data-stat': 'in-' + key },
    h('span', { class: 'bl' }, label), h('span', { class: 'track', 'aria-hidden': 'true' }, h('i', { style: { width: Math.round(T.by[key] / max * 100) + '%' } })),
    h('b', { class: 'ltr' }, money(T.by[key], cur())));
  const stat = (k, label, v, cls) => h('div', { class: 'stat ' + (cls || ''), 'data-stat': k }, h('span', null, label), h('b', { class: 'ltr' }, v));
  return h('div', { class: 'msum' },
    h('section', { class: 'card income', 'aria-label': t('mo_by_type') },
      h('div', { class: 'hd' }, h('h3', null, t('mo_by_type')), h('b', { class: 'ltr pos', 'data-stat': 'in' }, money(T.in, cur()))),
      bar('memberships', t('ig_memberships')), bar('pt', t('ig_pt')), bar('singles', t('ig_singles')), bar('other', t('ig_other'))),
    h('div', { class: 'stats' },
      stat('out', t('mo_out'), money(T.out, cur()), 'bad'),
      stat('refunds', t('mo_refunds'), money(T.refunds, cur()), T.refunds ? 'bad' : ''),
      stat('discounts', t('mo_discounts'), money(T.discounts, cur()), T.discounts ? 'warn' : ''),
      stat('net', t('mo_net'), money(T.net, cur()), ''),
      stat('drawer', t('mo_drawer'), money(M.drawer, cur()), 'accent')));
}

function moneySheet(dir) {
  sheet(close => {
    const cats = dir === 'in' ? IN_CATS : OUT_CATS;
    const amount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'amount', autocomplete: 'off', autofocus: true });
    const note = h('input', { class: 'input big', dir: 'auto', name: 'note', maxlength: 120, autocomplete: 'off' });
    const fA = field(t('rn_amount') + ' (' + curSign(cur()) + ')', amount), fN = field(t('mo_note'), note, { optional: true });
    const cat = seg(cats.map(c => [c, catText(c)]), cats[0], null, 'category'); cat.el.classList.add('wrap');
    const method = dir === 'in' ? seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', null, 'method') : null;
    const ok = h('button', { type: 'button', class: 'btn big full ' + (dir === 'in' ? 'ok' : 'danger-solid'), 'data-act': 'save-money' }, dir === 'in' ? t('mo_save_in') : t('mo_save_out'));
    ok.addEventListener('click', async () => {
      const a = Number(latinDigits(amount.value).replace(/[,\s]/g, ''));
      if (!Number.isFinite(a) || a <= 0 || Math.round(a) !== a) { fA.setErr(t('e_amount')); amount.focus(); return; }
      if (cat.get() === 'other' && !note.value.trim()) { fN.setErr(t('e_note_other')); note.focus(); return; }
      close();
      const args = dir === 'in' ? { amount: a, method: method.get(), category: cat.get(), note: note.value.trim() || null }
        : { amount: a, method: 'cash', category: cat.get(), note: note.value.trim() || null };
      const op = await addOp(dir === 'in' ? 'cash_in' : 'cash_out', args);
      undoBar(t(dir === 'in' ? 'mo_done_in' : 'mo_done_out', { a: money(a, cur()) }), 5000, async () => { if (await undoOp(op.op_id)) toast(t('undone')); }, null);
    });
    return [h('h3', null, dir === 'in' ? t('mo_add_in') : t('mo_add_out')), fA,
      h('div', { class: 'field' }, h('span', { class: 'label' }, t('mo_cat')), cat.el),
      method ? h('div', { class: 'field' }, h('span', { class: 'label' }, t('rn_method')), method.el) : null, fN, ok];
  }, { name: dir === 'in' ? 'income' : 'expense' });
}

function closeDaySheet() {
  sheet(close => {
    const M = moneyTotals(), expected = M.drawer;
    const counted = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'counted', autocomplete: 'off', autofocus: true });
    const note = h('input', { class: 'input big', dir: 'auto', name: 'note', maxlength: 200, autocomplete: 'off' });
    const fC = field(t('cd_counted') + ' (' + curSign(cur()) + ')', counted, { hint: t('cd_counted_h') }), fN = field(t('mo_note'), note, { optional: true });
    const diff = h('div', { class: 'diff', id: 'cd-diff', 'aria-live': 'polite' });
    const paintDiff = () => {
      const c = Number(latinDigits(counted.value).replace(/[,\s]/g, ''));
      if (!counted.value.trim() || !Number.isFinite(c)) return fill(diff);
      const d = c - expected;
      fill(diff, h('span', { class: d === 0 ? 'pos' : 'neg' }, d === 0 ? t('cd_match') : d > 0 ? t('cd_over', { a: money(d, cur()) }) : t('cd_short', { a: money(-d, cur()) })));
    };
    counted.addEventListener('input', paintDiff);
    const ok = h('button', { type: 'button', class: 'btn primary big full', 'data-act': 'confirm-close' }, t('cd_confirm'));
    ok.addEventListener('click', async () => {
      const c = Number(latinDigits(counted.value).replace(/[,\s]/g, ''));
      if (!counted.value.trim() || !Number.isFinite(c) || c < 0 || Math.round(c) !== c) { fC.setErr(t('e_amount0')); counted.focus(); return; }
      close();
      const lc = lastClose(), rows = moneyToday().filter(r => !lc || r.at > lc.at);
      const T = totalsOf(rows);
      const op = await addOp('close_day', { counted_cash: c, expected_cash: expected, note: note.value.trim() || null }, { hold: false });
      summarySheet({ at: op.at, T, M, expected, counted: c, note: note.value.trim(), by: D.desk && D.desk.name });
    });
    return [h('h3', null, t('mo_close')), h('p', { class: 'muted' }, t('cd_l')),
      h('div', { class: 'kv big' }, h('span', null, t('cd_expected')), h('b', { class: 'ltr', id: 'cd-expected' }, money(expected, cur())),
        h('span', null, t('cd_cash_in')), h('b', { class: 'ltr small' }, money(M.shift_in, cur())), h('span', null, t('cd_cash_out')), h('b', { class: 'ltr small' }, money(M.shift_out, cur()))),
      fC, diff, fN, ok];
  }, { name: 'close-day', noEnter: true });
}

/** Day / shift close summary card. Print is optional. */
function summarySheet(s) {
  const d = s.counted - s.expected;
  const line = (k, v, cls) => h('div', { class: 'rl ' + (cls || '') }, h('span', null, k), h('b', { class: 'ltr' }, v));
  sheet(close => [
    h('div', { class: 'receipt', id: 'receipt' },
      h('div', { class: 'rh' }, h('b', null, nameOf(D.gym)), h('span', null, t('cd_summary')), h('small', null, fmtDateTime(s.at))),
      line(t('ig_memberships'), money(s.T.by.memberships, cur())), line(t('ig_pt'), money(s.T.by.pt, cur())),
      line(t('ig_singles'), money(s.T.by.singles, cur())), line(t('ig_other'), money(s.T.by.other, cur())),
      line(t('mo_in'), money(s.T.in, cur()), 'strong'),
      line(t('mo_out'), money(s.T.out - s.T.refunds, cur())), line(t('mo_refunds'), money(s.T.refunds, cur())), line(t('mo_discounts'), money(s.T.discounts, cur())),
      h('hr'), line(t('cd_expected'), money(s.expected, cur())), line(t('cd_counted'), money(s.counted, cur())),
      line(t('cd_diff'), (d > 0 ? '+' : '') + money(d, cur()), d === 0 ? 'pos' : 'neg'),
      s.note ? h('p', { class: 'rn' }, s.note) : null,
      h('div', { class: 'rf' }, h('span', null, t('cd_by', { n: s.by || '' })), h('span', null, D.net === 'online' ? t('cd_sent') : t('cd_queued')))),
    h('div', { class: 'row end' },
      typeof window.print === 'function' ? h('button', { type: 'button', class: 'btn ghost', onclick: () => printReceipt() }, t('print')) : null,
      h('button', { type: 'button', class: 'btn primary', 'data-act': 'done', onclick: close }, t('done')))], { name: 'summary' });
}
function printReceipt() {
  const r = document.getElementById('receipt'), p = document.getElementById('print');
  if (!r || !p) return;
  while (p.firstChild) p.removeChild(p.firstChild);
  p.appendChild(r.cloneNode(true));
  try { window.print(); } catch (e) { /* no printer */ }
}
export { incomeGroup, todayGym };
