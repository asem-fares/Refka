// Money: today's in and out (synced + waiting), add income, add expense (perm expenses), close the day.
import { t } from './i18n.js';
import { h, fill, icon, sheet, field, seg, toast, undoBar, latinDigits, fmtTime, fmtDateTime, money, nameOf } from './ui.js';
import { D, addOp, undoOp, can, onChange, todayCairo } from './core.js';
import { moneyToday, moneyTotals, lastClose, member } from './model.js';
import { METHODS } from './members.js';

const cur = () => (D.gym && D.gym.currency) || 'EGP';
export const IN_CATS = ['supplements', 'pt', 'day_pass', 'drinks', 'locker', 'other'];
export const OUT_CATS = ['electricity', 'water', 'cleaning', 'salary_advance', 'maintenance', 'supplies', 'rent', 'other'];
const catText = c => { const k = 'cat_' + c; const s = t(k); return s === k ? (c || '') : s; };

export function moneyScreen(main) {
  const sums = h('div', { class: 'stats', id: 'money-stats' });
  const list = h('div', { class: 'tablewrap', id: 'money-list' });
  const closeInfo = h('div', { id: 'close-info' });
  const addIn = h('button', { type: 'button', class: 'btn ok big', 'data-act': 'add-income', onclick: () => moneySheet('in') }, icon('plus'), t('mo_add_in'));
  const addOut = can('expenses') ? h('button', { type: 'button', class: 'btn danger big', 'data-act': 'add-expense', onclick: () => moneySheet('out') }, icon('minus'), t('mo_add_out')) : null;
  const closeBtn = h('button', { type: 'button', class: 'btn primary big', 'data-act': 'close-day', onclick: closeDaySheet }, t('mo_close'));
  const paint = () => {
    const T = moneyTotals(), rows = moneyToday();
    fill(sums,
      stat(t('mo_in'), money(T.in, cur()), 'ok', 'in'), stat(t('mo_out'), money(T.out, cur()), 'bad', 'out'),
      stat(t('mo_net'), money(T.net, cur()), '', 'net'), stat(t('mo_drawer'), money(T.drawer, cur()), 'accent', 'drawer'));
    fill(list, rows.length ? h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, t('col_time')), h('th', null, t('col_what')), h('th', null, t('col_method')), h('th', { class: 'num' }, t('col_amount')), h('th', null, ''))),
      h('tbody', null, rows.map(r => {
        const m = r.membership_id ? member(r.membership_id) : null;
        return h('tr', { 'data-dir': r.dir, 'data-op': r.op_id || '' },
          h('td', null, fmtTime(r.at)),
          h('td', null, h('b', null, r.category === 'membership' ? t('cat_membership') : catText(r.category)), m ? h('small', null, ' ' + m.name) : null, r.note ? h('small', { class: 'note' }, ' ' + r.note) : null),
          h('td', null, r.method ? t('m_' + r.method) : ''),
          h('td', { class: 'num ' + (r.dir === 'in' ? 'pos' : 'neg') }, (r.dir === 'in' ? '+' : '-') + Number(r.amount).toLocaleString('en-US')),
          h('td', null, r.status === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : r.status === 'failed' ? h('span', { class: 'pill bad' }, t('failed')) : h('span', { class: 'pill done' }, t('sent'))));
      }))) : h('div', { class: 'empty' }, h('b', null, t('mo_none')), h('span', null, t('mo_none_h'))));
    const lc = lastClose();
    fill(closeInfo, lc ? h('p', { class: 'muted' }, t('mo_last_close', { t: fmtDateTime(lc.at), c: money(lc.counted ?? lc.counted_cash, cur()) })) : null);
  };
  paint();
  fill(main, h('div', { class: 'page' },
    h('div', { class: 'page-hd' }, h('h2', null, t('mo_title')), h('span', { class: 'muted' }, todayCairo()), h('div', { class: 'sp' }), addIn, addOut, closeBtn),
    sums, closeInfo, list));
  return onChange(paint);
}
const stat = (label, value, cls, key) => h('div', { class: 'stat ' + (cls || ''), 'data-stat': key }, h('span', null, label), h('b', { class: 'ltr' }, value));

function moneySheet(dir) {
  sheet(close => {
    const cats = dir === 'in' ? IN_CATS : OUT_CATS;
    const amount = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'amount', autocomplete: 'off', autofocus: true });
    const note = h('input', { class: 'input big', dir: 'auto', name: 'note', maxlength: 120, autocomplete: 'off' });
    const fA = field(t('rn_amount') + ' (' + t('egp') + ')', amount), fN = field(t('mo_note'), note, { optional: true });
    const cat = seg(cats.map(c => [c, catText(c)]), cats[0], null, 'category'); cat.el.classList.add('wrap');
    const method = dir === 'in' ? seg(METHODS.map(x => [x, t('m_' + x)]), 'cash', null, 'method') : null;
    const ok = h('button', { type: 'button', class: 'btn big full ' + (dir === 'in' ? 'ok' : 'danger-solid'), 'data-act': 'save-money' }, dir === 'in' ? t('mo_save_in') : t('mo_save_out'));
    ok.addEventListener('click', async () => {
      const a = Number(latinDigits(amount.value).replace(/[,\s]/g, ''));
      if (!Number.isFinite(a) || a <= 0 || Math.round(a) !== a) { fA.setErr(t('e_amount')); amount.focus(); return; }
      if (cat.get() === 'other' && !note.value.trim()) { fN.setErr(t('e_note_other')); note.focus(); return; }
      close();
      const args = dir === 'in' ? { amount: a, method: method.get(), category: cat.get(), note: note.value.trim() || null }
        : { amount: a, category: cat.get(), note: note.value.trim() || null };
      const op = await addOp(dir === 'in' ? 'cash_in' : 'cash_out', args);
      undoBar(t(dir === 'in' ? 'mo_done_in' : 'mo_done_out', { a: money(a, cur()) }), 5000, async () => { if (await undoOp(op.op_id)) toast(t('undone')); }, null);
    });
    amount.addEventListener('keydown', e => { if (e.key === 'Enter') ok.click(); });
    return [h('h3', null, dir === 'in' ? t('mo_add_in') : t('mo_add_out')), fA,
      h('div', { class: 'field' }, h('span', { class: 'label' }, t('mo_cat')), cat.el),
      method ? h('div', { class: 'field' }, h('span', { class: 'label' }, t('rn_method')), method.el) : null, fN, ok];
  }, { name: dir === 'in' ? 'income' : 'expense' });
}

function closeDaySheet() {
  sheet(close => {
    const T = moneyTotals(), expected = T.drawer;
    const counted = h('input', { class: 'input big ltr num', inputmode: 'numeric', name: 'counted', autocomplete: 'off', autofocus: true });
    const note = h('input', { class: 'input big', dir: 'auto', name: 'note', maxlength: 200, autocomplete: 'off' });
    const fC = field(t('cd_counted') + ' (' + t('egp') + ')', counted, { hint: t('cd_counted_h') }), fN = field(t('mo_note'), note, { optional: true });
    const diff = h('div', { class: 'diff', id: 'cd-diff' });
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
      const op = await addOp('close_day', { counted_cash: c, expected_cash: expected, note: note.value.trim() || null }, { hold: false });
      summarySheet({ at: op.at, T, expected, counted: c, note: note.value.trim(), by: D.desk && D.desk.name });
    });
    return [h('h3', null, t('mo_close')), h('p', { class: 'muted' }, t('cd_l')),
      h('div', { class: 'kv big' }, h('span', null, t('cd_expected')), h('b', { class: 'ltr', id: 'cd-expected' }, money(expected, cur()))),
      fC, diff, fN, ok];
  }, { name: 'close-day' });
}

/** Receipt-style day summary. Print is optional (the button uses the browser print when there is one). */
function summarySheet(s) {
  const d = s.counted - s.expected;
  const line = (k, v, cls) => h('div', { class: 'rl ' + (cls || '') }, h('span', null, k), h('b', { class: 'ltr' }, v));
  sheet(close => [
    h('div', { class: 'receipt', id: 'receipt' },
      h('div', { class: 'rh' }, h('b', null, nameOf(D.gym)), h('span', null, t('cd_summary')), h('small', null, fmtDateTime(s.at))),
      line(t('mo_in'), money(s.T.in, cur())), line(t('cd_cash_in'), money(s.T.cash_in, cur())),
      line(t('mo_out'), money(s.T.out, cur())), line(t('mo_net'), money(s.T.net, cur())),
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
