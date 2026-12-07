// Needs you: identity claims, guests and member payment requests (from the snapshot; deciding needs internet),
// plus desk actions the server refused ("Needs a look").
import { t } from './i18n.js';
import { h, fill, run, toast, fmtAgo, fmtTime, fmtDate, money, nameOf, phoneText } from './ui.js';
import { D, onChange, failed, dismissOp, refreshSnapshot } from './core.js';
import { member, packageById } from './model.js';
import { payBalanceSheet } from './actions.js';

const rf = window.rf;
const KINDS = ['pending', 'guest', 'pay', 'installment_due'];
const done = new Set();   // decided here, hidden until the next snapshot drops them
const needs = () => ((D.snap && D.snap.needs) || []).filter(n => KINDS.includes(n.k) && !done.has(n.k + n.id));
export const needsCount = () => needs().length;
export const loadNeeds = () => refreshSnapshot();
const cur = () => (D.gym && D.gym.currency) || 'EGP';
const errFor = c => { const k = 'err_' + c; const s = t(k); return s === k ? t('err_unknown') : s; };

export function needsScreen(main) {
  const box = h('div', { class: 'list', id: 'needs' });
  const look = h('div', { class: 'list', id: 'needs-look' });
  const paint = () => {
    const fl = failed();
    fill(look, fl.length ? [h('h3', null, t('nd_look')), h('p', { class: 'muted' }, t('nd_look_h')), fl.map(o => {
      const m = o.args && o.args.membership_id ? member(o.args.membership_id) : null;
      return h('div', { class: 'card row-card', 'data-op': o.op_id },
        h('div', { class: 'tx' }, h('b', null, t('op_' + o.kind) + (m ? '  ·  ' + m.name : '')), h('small', null, fmtTime(o.at) + '  ·  ' + errFor(o.code))),
        h('button', { type: 'button', class: 'btn ghost', 'data-act': 'dismiss', onclick: () => dismissOp(o.op_id) }, t('nd_dismiss')));
    })] : null);
    const list = needs();
    fill(box, D.net !== 'online' ? h('div', { class: 'notice warn', id: 'needs-offline' }, t('nd_offline')) : null,
      list.length ? list.map(needCard) : h('div', { class: 'empty' }, h('b', null, t('nd_none')), h('span', null, t('nd_none_h'))));
  };
  fill(main, h('div', { class: 'page' }, h('div', { class: 'page-hd' }, h('h2', null, t('nav_needs')), h('div', { class: 'sp' }),
    h('button', { type: 'button', class: 'btn ghost', 'data-act': 'reload-needs', onclick: () => refreshSnapshot() }, t('refresh'))), look, box));
  paint();
  refreshSnapshot();
  return onChange(paint);
}

function needCard(n) {
  const err = h('div', { class: 'err', role: 'alert' });
  const online = D.net === 'online';
  const act = (ok, fn) => async e => {
    const r = await run(e.currentTarget, err, fn);
    if (r.ok) { done.add(n.k + n.id); toast(ok ? t('approved') : t('rejected'), 'ok'); window.dispatchEvent(new Event('desk-change')); refreshSnapshot(); }
  };
  let title, body, yes, no;
  if (n.k === 'pending') {
    title = t('nd_claim', { name: n.name || '' });
    body = [n.member_no != null ? '#' + n.member_no + '  ' : null, n.phone ? h('span', { class: 'ltr' }, phoneText(n.phone)) : null, n.claimed_name ? '  ·  ' + t('nd_claimed_as', { n: n.claimed_name }) : null];
    yes = act(true, () => rf.rpc('owner_decide_pending', { p_membership_id: n.id, p_ok: true }));
    no = act(false, () => rf.rpc('owner_decide_pending', { p_membership_id: n.id, p_ok: false }));
  } else if (n.k === 'guest') {
    title = t('nd_guest', { name: n.name || '' });
    body = [n.phone ? h('span', { class: 'ltr' }, phoneText(n.phone)) : null, n.gender ? '  ·  ' + t('g_' + n.gender) : null];
    yes = act(true, () => rf.rpc('owner_decide_guest', { p_membership_id: n.id, p_ok: true, p_package_id: null, p_ends: null }));
    no = act(false, () => rf.rpc('owner_decide_guest', { p_membership_id: n.id, p_ok: false, p_package_id: null, p_ends: null }));
  } else if (n.k === 'installment_due') {
    const mid = n.membership_id;
    return h('div', { class: 'card row-card', 'data-need': n.k, 'data-id': n.id },
      h('div', { class: 'tx' }, h('b', null, t('nd_inst', { name: n.name || '' })), h('small', null, money(n.amount_left != null ? n.amount_left : n.amount, cur()), '  ·  ', t('due_on', { d: n.due_date ? fmtDate(n.due_date) : '' }))),
      mid ? h('button', { type: 'button', class: 'btn warn', 'data-act': 'pay-balance', onclick: () => payBalanceSheet(mid) }, t('qa_pay')) : null);
  } else {
    const pk = n.package && (n.package.name ? n.package : packageById(n.package.id));
    title = t('nd_pay', { name: n.name || '' });
    body = [money(n.amount, cur()), '  ·  ', t('m_' + n.method), n.ref ? '  ·  ' : null, n.ref ? h('span', { class: 'ltr' }, n.ref) : null, pk ? '  ·  ' + nameOf(pk) : null];
    yes = act(true, () => rf.rpc('owner_decide_payment', { p_id: n.id, p_ok: true }));
    no = act(false, () => rf.rpc('owner_decide_payment', { p_id: n.id, p_ok: false }));
  }
  return h('div', { class: 'card row-card', 'data-need': n.k, 'data-id': n.id },
    h('div', { class: 'tx' }, h('b', null, title), h('small', null, body), h('small', { class: 'muted' }, fmtAgo(n.at)), err),
    h('button', { type: 'button', class: 'btn ok', 'data-act': 'approve', disabled: !online, onclick: yes }, n.k === 'pay' ? t('nd_pay_ok') : t('approve')),
    h('button', { type: 'button', class: 'btn danger', 'data-act': 'reject', disabled: !online, onclick: no }, t('reject')));
}
