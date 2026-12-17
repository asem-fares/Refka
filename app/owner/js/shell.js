// Page frame: top bar, optional progress, content, optional tabs (bottom bar on phones, sidebar on computers).
import { t, lang, setLang } from './i18n.js';
import { h, fill, icon, logoMark, nameOf } from './ui.js';
import { go, render, route } from './nav.js';
import { S, can, canManage } from './state.js';

// The gym's own logo where the gym is named (Refka is the skeleton, the gym is the skin); Refka's mark before there is one.
const gymMark = () => {
  const l = S.gym && S.gym.brand && S.gym.brand.logo;
  return typeof l === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(l)
    ? h('span', { class: 'gmark' }, h('img', { src: l, alt: '' })) : logoMark();
};

export function langButton() {
  return h('button', { type: 'button', class: 'chip-btn', 'data-act': 'lang', lang: lang() === 'ar' ? 'en' : 'ar',
    onclick: () => { setLang(lang() === 'ar' ? 'en' : 'ar'); render(); } }, t('lang_other'));
}

// [route, icon, label, who may see it]
const ALL_TABS = [
  ['home', 'home', 'tab_home', () => true],
  ['members', 'users', 'tab_members', () => can('members')],
  ['money', 'money', 'tab_money', () => can('money')],
  ['reports', 'report', 'tab_reports', () => can('money') || can('members') || can('staff')],
  ['staff', 'team', 'tab_staff', () => can('staff') || can('attendance')],
  ['scan', 'scan', 'tab_scan', () => S.role === 'owner' || can('desk'), 'off-bar'],   // opened from Home; the desk does most check-ins now
  ['settings', 'gear', 'tab_settings', () => true],
];
export const visibleTabs = () => ALL_TABS.filter(x => x[3]() && !x[4]).map(x => x[0]);
export const tabAllowed = name => { const x = ALL_TABS.find(y => y[0] === name); return !x || x[3](); };

/** opts: {title, back (path or fn), right (node), brand (bool), step:[n,total], tabs (bool), name (data-screen), wide (bool)} */
export function frame(opts, ...content) {
  const app = document.getElementById('app');
  // Inside the console every screen keeps the sidebar on a computer; the bottom bar shows only on tab screens.
  const side = !!opts.tabs || (opts.side !== false && !opts.step && !!S.session && !!S.gym && (S.role === 'staff' ? canManage() : S.gym.status === 'live'));
  app.className = 'shell' + (side ? ' wide' : '');
  const bar = h('header', { class: 'bar' },
    opts.back ? h('button', { type: 'button', class: 'back', 'aria-label': t('back'), onclick: () => (typeof opts.back === 'function' ? opts.back() : go(opts.back)) }, '←') : null,
    opts.brand ? h('div', { class: 'brand' }, gymMark(), h('span', { dir: 'auto' }, opts.title || 'Refka')) : h('h1', { dir: 'auto' }, opts.title || ''),
    opts.step ? h('span', { class: 'steps-mini' }, t('step_of', { n: opts.step[0], t: opts.step[1] })) : null,
    opts.right || null);
  const screen = h('main', { class: 'screen' + (opts.tabs ? ' has-tabs' : ''), 'data-screen': opts.name || '' }, content);
  fill(app, bar,
    opts.step ? h('div', { class: 'prog', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': opts.step[1], 'aria-valuenow': opts.step[0] }, h('i', { style: { width: Math.round(opts.step[0] / opts.step[1] * 100) + '%' } })) : null,
    screen,
    side ? tabs(!opts.tabs) : null);
  document.title = (opts.title ? opts.title + ' · ' : '') + 'Refka';
  return screen;
}

const who = () => {
  if (S.role === 'owner') return t('role_owner');
  const s = S.staff || {};
  return (lang() === 'ar' ? s.role_label_ar || s.role_label : s.role_label || s.role_label_ar) || t('role_staff');
};

function tabs(sideOnly) {
  const cur = route()[0] || 'home';
  return h('div', { class: 'tabs' + (sideOnly ? ' side-only' : '') }, h('nav', { 'aria-label': t('nav') },
    h('div', { class: 'side-brand' }, gymMark(), h('span', { dir: 'auto' }, nameOf(S.gym) || 'Refka')),
    ALL_TABS.filter(x => x[3]() && !x[4]).map(([path, ic, key]) =>
      h('button', { type: 'button', class: cur === path ? 'on' : '', 'data-tab': path, 'aria-current': cur === path ? 'page' : null, onclick: () => go(path) },
        icon(ic), h('span', null, t(key)),
        path === 'home' && S.needsCount ? h('span', { class: 'dot', id: 'needs-dot' }, S.needsCount > 99 ? '99+' : S.needsCount) : null)),
    h('div', { class: 'side-who' }, h('small', null, who()))));
}
export function setNeedsDot(n) {
  S.needsCount = n;
  const btn = document.querySelector('.tabs [data-tab=home]'); if (!btn) return;
  let dot = btn.querySelector('.dot');
  if (!n) { if (dot) dot.remove(); return; }
  if (!dot) { dot = h('span', { class: 'dot' }); btn.appendChild(dot); }
  dot.textContent = n > 99 ? '99+' : n;
}
