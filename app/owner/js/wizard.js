// Setup wizard: eight steps, each saved on "Save and continue". He can leave and come back; the step is remembered.
import { t, lang } from './i18n.js';
import * as R from '../../lib/region.js';
import { h, run, fmtDate, money, nameOf, icon, confirmSheet } from './ui.js';
import { S, rpc, setGym, loadGym, brandOf, payOf, hasPay, activePackages, mem, linkPrefix } from './state.js';
import { go } from './nav.js';
import { frame, langButton } from './shell.js';
import { gymEditor, brandEditor, packagesEditor, payEditor, importer, regionEditor } from './parts.js';
import { smImport } from './smimport.js';
import { hoursEditor, blocksText } from './hours.js';
import { teamQuick } from './team.js';
import { A } from './api11.js';

export const STEPS = 8;
// 1 gym, 2 look, 3 hours and shifts, 4 packages, 5 payment, 6 team, 7 members, 8 review
const stepKey = () => 'step_' + (S.gym ? S.gym.id : 'new');
// The first step the server says is not done yet (works on a new phone or laptop); this device's own memory can only move it forward.
const serverStep = () => {
  const g = S.gym, st = g.settings || {};
  if (!(g.brand && g.brand.primary)) return 2;
  if (!(st.hours && st.hours.length)) return 3;
  if (!activePackages().length) return 4;
  if (!hasPay(g)) return 5;
  return 6;
};
export const savedStep = () => (S.gym ? Math.min(STEPS, Math.max(serverStep(), parseInt(mem.get(stepKey()), 10) || 2)) : 1);
const remember = n => { if (S.gym) mem.set(stepKey(), String(n)); };

let lastNext = 0;   // when the last step was saved
function nextBar(label, onNext, extra) {
  const err = h('div', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'next' }, label);
  // A double tap on "Save and continue": the second tap (click count 2) lands on the next step's button and must not
  // save that step too. A second tap after he did something on the step is a real one.
  let worked = false;
  const mark = e => { if (!btn.isConnected) return off(); if (!btn.contains(e.target)) worked = true; };
  const off = () => ['pointerdown', 'input', 'change', 'keydown'].forEach(k => document.removeEventListener(k, mark, true));
  ['pointerdown', 'input', 'change', 'keydown'].forEach(k => document.addEventListener(k, mark, true));
  btn.addEventListener('click', async e => {
    if (!worked && e.detail > 1 && Date.now() - lastNext < 800) return;
    const r = await run(btn, err, onNext);
    if (r.ok && r.data) { lastNext = Date.now(); go(r.data); }
  });
  return h('div', { class: 'list' }, err, btn, extra || null);
}

export function wizard(n) {
  if (!S.gym && n !== 1) return go('setup/1', true);
  if (S.gym && S.gym.status === 'live') return go('home', true);
  n = Math.min(STEPS, Math.max(1, n || 1));
  remember(Math.max(n, 2));
  const opts = { title: t('wz_title'), step: [n, STEPS], right: langButton(), back: n > 1 ? 'setup/' + (n - 1) : null, name: 'setup-' + n };
  const to = k => 'setup/' + k;

  if (n === 1) {
    // Name and link, then where the gym is (country, time zone, currency, week start), saved together.
    const ed = gymEditor(), rg = regionEditor();
    // where the gym is: guessed from the phone, shown as one line he opens only to change
    const v = rg.value(), regionSum = h('small', { id: 'region-sum' });
    const paintSum = () => { const x = rg.value(), L = lang(); regionSum.textContent = [R.countryName(R.country(x.country), L), R.currencyName(x.currency, L)].join(' · '); };
    rg.el.addEventListener('change', paintSum); paintSum();
    return frame(opts, h('h2', null, t('wz1_t')), h('p', { class: 'lead' }, t('wz1_l')), ed.el,
      h('details', { class: 'more', id: 'region-more', open: S.gym ? null : (v.country !== 'EG' ? true : null) },
        h('summary', null, h('b', null, t('wz1_region')), regionSum), h('div', { class: 'list' }, rg.el)),
      nextBar(t('save_next'), async () => { const fresh = !S.gym; await ed.save(); await rg.save(fresh); return to(2); }));
  }
  if (n === 2) {
    const ed = brandEditor();
    return frame(opts, h('h2', null, t('wz2_t')), h('p', { class: 'lead' }, t('wz2_l')), ed.el,
      nextBar(t('save_next'), async () => { await ed.save(); return to(3); }));
  }
  if (n === 3) {
    const ed = hoursEditor();
    return frame(opts, h('h2', null, t('wzh_t')), h('p', { class: 'lead' }, t('wzh_l')), ed.el,
      nextBar(t('save_next'), async () => { await ed.save(); return to(4); }));
  }
  if (n === 4) {
    const ed = packagesEditor({ suggest: true });
    return frame(opts, h('h2', null, t('wz3_t')), h('p', { class: 'lead' }, t(S.packages.length ? 'wz3_l2' : 'wz3_l')), ed.el,
      nextBar(t('save_next'), async () => { await ed.save(); return to(5); }));
  }
  if (n === 5) {
    const ed = payEditor();
    return frame(opts, h('h2', null, t('wz4_t')), h('p', { class: 'lead' }, t('wz4_l')), ed.el,
      nextBar(t('save_next'), async () => { await ed.save(); return to(6); }));
  }
  if (n === 6) {
    const tm = teamQuick();
    const cont = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'next', onclick: async e => {
      if (e.detail > 1 && Date.now() - lastNext < 800) return;
      // a typed name that was never added: add it and continue (or stay to finish it)
      if (tm.pending()) { if (!await confirmSheet(t('wzt_pending_q'), t('wzt_pending_h'), t('wzt_pending_go'))) return; if (!await tm.addNow()) return; }
      lastNext = Date.now(); go(to(7));
    } }, t('continue'));
    return frame(opts, h('h2', null, t('wzt_t')), h('p', { class: 'lead' }, t('wzt_l')), tm.el, cont,
      h('p', { class: 'hint center' }, t('wzt_later')));
  }
  if (n === 7) {
    const im = importer();
    // Rows he read but did not add yet would be lost by moving on: ask first.
    const cont = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'next', onclick: async e => {
      if (e.detail > 1 && Date.now() - lastNext < 800) return;
      const n = im.pending();
      if (n && !await confirmSheet(t('wz5_pending_q', { n }), t('wz5_pending_h'), t('wz5_pending_go'))) return;
      go(to(8));
    } }, t('continue'));
    // Coming from Smart Manager: the Excel export goes in as is.
    let smBox = null;
    const smBtn = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'imx-open', 'aria-expanded': 'false', onclick: () => {
      if (!smBox) { smBox = smImport().el; smBtn.after(smBox); smBtn.setAttribute('aria-expanded', 'true'); }
      else { smBox.hidden = !smBox.hidden; smBtn.setAttribute('aria-expanded', String(!smBox.hidden)); }
    } }, t('imx_t'));
    return frame(opts, h('h2', null, t('wz5_t')), h('p', { class: 'lead' }, t('wz5_l')),
      S.counts.members ? h('div', { class: 'notice ok' }, t('wz5_have', { n: S.counts.members })) : null,
      smBtn, h('div', { class: 'section-label' }, t('imx_or_paste')),
      im.el, cont,
      S.counts.members ? null : h('button', { type: 'button', class: 'btn link', 'data-act': 'skip', onclick: () => go(to(8)) }, t('wz5_skip')),
      h('p', { class: 'hint center' }, t('wz5_later')));
  }
  return review(opts);
}

function review(opts) {
  const g = S.gym, b = brandOf(g), p = payOf(g), pk = activePackages(), st = g.settings || {};
  const payBits = [p.instapay ? t('pay_insta') : null, p.wallet ? t('pay_wallet') : null, p.cash ? t('pay_cash') : null].filter(Boolean);
  const line = (step, ic, title, detail, done, must) => h('button', { type: 'button', class: 'card navrow' + (!done && must ? ' next' : ''), 'data-step': step, onclick: () => go('setup/' + step) },
    h('span', { class: 'ic' + (done ? ' ok' : must ? ' danger' : '') }, icon(done ? 'check' : ic)),
    h('span', { class: 'tx' }, h('b', null, title), h('small', null, detail)),
    h('span', { class: 'pill ' + (done ? 'done' : must ? 'bad' : 'todo') }, done ? t('done') : must ? t('needed') : t('later')));
  // the team count comes from the staff list (not in the gym's counts)
  let teamLine = line(6, 'team', t('wzt_t'), t('rv_no_team'), false, false);
  A.staffList().then(r => {
    const n = (Array.isArray(r) ? r : (r && r.staff) || []).length;
    if (n) { const key = n === 1 ? 'rv_team_1' : n === 2 && lang() === 'ar' ? 'rv_team_2' : n > 10 && lang() === 'ar' ? 'rv_team_11' : 'rv_team_n';
    const nl = line(6, 'team', t('wzt_t'), t(key, { n }), true, false); teamLine.replaceWith(nl); teamLine = nl; }
  }).catch(() => {});
  const err = h('div', { class: 'err', role: 'alert' });
  const fix = h('div');
  const btn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'golive' }, t('go_live'));
  btn.addEventListener('click', async () => {
    fix.replaceChildren();
    const r = await run(btn, err, async () => { setGym(await rpc('owner_go_live')); await loadGym(); });
    if (r.ok) return go('live/new');
    const code = r.error && r.error.code, step = code === 'need_package' ? 4 : code === 'need_pay' ? 5 : 0;
    if (step) fix.appendChild(h('button', { type: 'button', class: 'btn ghost full', onclick: () => go('setup/' + step) }, t(step === 4 ? 'fix_packages' : 'fix_pay')));
  });
  const ready = pk.length > 0 && hasPay(g);
  return frame(opts, h('h2', null, t('wz6_t')), h('p', { class: 'lead' }, t(ready ? 'wz6_l' : 'wz6_l_miss')),
    h('div', { class: 'list' },
      line(1, 'gym', nameOf(g), h('span', { class: 'ltr' }, linkPrefix() + g.slug), true, true),
      line(2, 'brush', t('wz2_t'), b.logo ? t('rv_brand_logo') : t('rv_brand'), !!(g.brand && g.brand.primary), false),
      line(3, 'clock', t('wzh_t'), st.hours && st.hours.length ? blocksText(st.hours) : t('rv_no_hours'), !!(st.hours && st.hours.length), false),
      line(4, 'tag', t('wz3_t'), pk.length ? pk.slice(0, 6).map(x => nameOf(x) + ' ' + money(x.price)).join(' · ') + (pk.length > 6 ? ' …' : '') : t('rv_no_pk'), pk.length > 0, true),
      line(5, 'cash', t('wz4_t'), payBits.length ? payBits.join(' · ') : t('rv_no_pay'), hasPay(g), true),
      teamLine,
      line(7, 'users', t('wz5_t'), S.counts.members ? t('rv_members', { n: S.counts.members }) : t('rv_no_members'), !!S.counts.members, false)),
    h('div', { class: 'notice' }, t('wz6_note')),
    h('div', { class: 'list' }, err, fix, btn));
}
export { fmtDate };
