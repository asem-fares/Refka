// Sales: single items (session, day pass, cupping ...) in one tap, and personal training (sell, log sessions).
import { t } from './i18n.js';
import { h, fill, icon, money, nameOf, fmtDate, fmtTime, debounce, phoneText } from './ui.js';
import { D, onChange } from './core.js';
import { packages, packageById, search, ptSubs, member, moneyToday, standing, daysLeft } from './model.js';
import { singleSheet, ptSellSheet, ptAttend } from './actions.js';
import { memberSheet } from './members.js';
import { avatar, statusPill } from './checkin.js';

const cur = () => (D.gym && D.gym.currency) || 'EGP';

export function salesScreen(main) {
  const singles = h('div', { class: 'tiles-sale', id: 'singles' });
  const q = h('input', { class: 'input big', type: 'search', dir: 'auto', id: 'pt-q', autocomplete: 'off', placeholder: t('sa_pt_find'), 'aria-label': t('sa_pt_find') });
  const found = h('ul', { class: 'found', id: 'pt-found' });
  const active = h('div', { class: 'tablewrap', id: 'pt-active' });
  const today = h('div', { id: 'sales-today' });
  const paintFound = () => fill(found, search(q.value, 6).map(m => h('li', { 'data-member': m.id },
    avatar(m), h('span', { class: 'tx' }, h('b', null, m.name), h('small', { class: 'ltr' }, (m.member_no != null ? '#' + m.member_no + '  ' : '') + phoneText(m.phone))),
    statusPill(standing(m), daysLeft(m.ends)),
    h('button', { type: 'button', class: 'btn primary', 'data-act': 'sell-pt', onclick: () => ptSellSheet(m.id) }, t('qa_pt')))));
  q.addEventListener('input', debounce(paintFound, 120));
  const paint = () => {
    const pks = packages('single');
    fill(singles, pks.length ? pks.map(p => h('button', { type: 'button', class: 'sale', 'data-single': p.id, onclick: () => singleSheet(p.id) },
      h('b', null, nameOf(p)), h('span', { class: 'ltr' }, money(p.price, cur())))) : h('p', { class: 'muted' }, t('sl_none')));
    const subs = ptSubs().filter(p => p.status === 'active' && p.sessions_left > 0);
    fill(active, subs.length ? h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, [t('col_name'), t('pt_trainer'), t('col_package'), t('pt_sessions_left'), t('col_ends'), ''].map(x => h('th', { scope: 'col' }, x)))),
      h('tbody', null, subs.map(p => { const m = member(p.membership_id) || {}, pk = packageById(p.package_id);
        return h('tr', { 'data-pt': p.id }, h('td', null, h('button', { type: 'button', class: 'lnk', onclick: () => m.id && memberSheet(m.id) }, m.name || '')),
          h('td', null, p.trainer || ''), h('td', null, pk ? nameOf(pk) : ''), h('td', { class: 'num' }, h('b', null, String(p.sessions_left)), ' / ' + (p.sessions_total || '')),
          h('td', null, p.ends ? fmtDate(p.ends) : ''),
          h('td', null, h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'pt-session', onclick: () => ptAttend(p, m) }, t('qa_pt_session')))); })))
      : h('div', { class: 'empty' }, h('b', null, t('pt_active_none')), h('span', null, t('pt_active_none_h'))));
    const rows = moneyToday().filter(r => r.dir === 'in' && (r.category === 'single' || r.category === 'pt'));
    fill(today, rows.length ? h('ol', { class: 'feed' }, rows.map(r => h('li', null, h('span', { class: 'tm' }, fmtTime(r.at)),
      h('span', null, t('cat_' + r.category) + (r.note ? '  ·  ' + r.note : '') + (r.membership_id && member(r.membership_id) ? '  ·  ' + member(r.membership_id).name : '')),
      h('b', { class: 'ltr pos' }, '+' + money(r.amount, cur())), r.status === 'queued' ? h('span', { class: 'pill todo' }, t('waiting')) : null)))
      : h('p', { class: 'muted' }, t('sa_today_none')));
  };
  fill(main, h('div', { class: 'page sales' },
    h('div', { class: 'page-hd' }, h('h2', null, t('nav_sales'))),
    h('section', { class: 'card', 'aria-labelledby': 'sa-single' }, h('h3', { id: 'sa-single' }, icon('cash'), ' ', t('sa_singles')), h('p', { class: 'muted' }, t('sa_singles_h')), singles),
    h('div', { class: 'cols2' },
      h('section', { class: 'card', 'aria-labelledby': 'sa-pt' }, h('h3', { id: 'sa-pt' }, t('sa_pt')), h('p', { class: 'muted' }, t('sa_pt_h')), q, found),
      h('section', { class: 'card', 'aria-labelledby': 'sa-today' }, h('h3', { id: 'sa-today' }, t('sa_today')), today)),
    h('section', { class: 'card', 'aria-labelledby': 'sa-act' }, h('h3', { id: 'sa-act' }, t('sa_pt_active')), active)));
  paint();
  return onChange(debounce(paint, 150));
}
