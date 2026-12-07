// Settings -> Member messages (CONTRACT-v1.3 2.8) and Settings -> Region (1.4), plus the dashboard tile.
// Member messages are free: the inbox in the members app and Web Push. The owner chooses which go out and when,
// and sees each one as the member will, in Arabic and in English, with the gym's name.
import { t, lang, _T } from './i18n.js';
import { h, fill, run, toast, field, toggle, icon, friendly, nameOf, money, debounce, addDays, gymDay, gymTz, fmtDate, latinDigits, showPhone, gymCurrency, confirmSheet } from './ui.js';
import { S, rpc, can, brandOf } from './state.js';
import { go, onLeave } from './nav.js';
import { frame } from './shell.js';
import { regionEditor, safeLogo } from './parts.js';
import { render as renderCopy, KINDS as COPY_KINDS, OFFER_KINDS } from './noticecopy.js';
import * as R from '../../lib/region.js';

// ---------------------------------------------------------------- settings shape (2.2) and limits (B8)
export const DEFAULTS = {
  on: true,
  renew_soon: { on: true, days: 3 }, ends_today: { on: true }, after: { on: true, days: 3, adaptive: true },
  winback: { on: true, days: 10, offer: '' }, last: { on: true, days: 30, offer: '' }, renewed: { on: true },
  visits_low: { on: true, left: 2 }, freeze_end: { on: true }, installment: { on: true }, miss_you: { on: true, days: 8 },
  send_from: 10, send_to: 21,
};
// [kind, group, {key, min, max, label, unit}]
const KINDS = [
  ['renew_soon', 'before', { key: 'days', min: 1, max: 7, label: 'nm_days_before', unit: 'day' }],
  ['ends_today', 'before'],
  ['after', 'after', { key: 'days', min: 1, max: 10, label: 'nm_days_after', unit: 'day' }],
  ['winback', 'after', { key: 'days', min: 7, max: 21, label: 'nm_days_after', unit: 'day' }],
  ['last', 'after', { key: 'days', min: 21, max: 60, label: 'nm_days_after', unit: 'day' }],
  ['renewed', 'along'],
  ['visits_low', 'along', { key: 'left', min: 1, max: 5, label: 'nm_left', unit: 'ses' }],
  ['freeze_end', 'along'],
  ['installment', 'along'],
  ['miss_you', 'along', { key: 'days', min: 5, max: 21, label: 'nm_days_away', unit: 'day' }],
];
const clone = o => JSON.parse(JSON.stringify(o));
function merged(srv) {
  const out = clone(DEFAULTS), s = (srv && (srv.settings || srv)) || {};
  for (const k in s) {
    if (k === 'preview' || k === 'kinds') continue;
    if (out[k] && typeof out[k] === 'object' && s[k] && typeof s[k] === 'object') Object.assign(out[k], s[k]);
    else if (s[k] != null) out[k] = s[k];
  }
  return out;
}
const enabledCount = st => KINDS.filter(([k]) => st[k] && st[k].on).length;
/** "3 days" / "3 أيام" in a language (the Arabic counts: يوم, يومين, 3-10 أيام, 11+ يوم). */
function countText(unit, n, L) {
  const T = _T[L === 'ar' ? 'ar' : 'en'], tx = (k, v) => String(T[k] || _T.en[k] || k).split('{n}').join(v);
  n = Number(n);
  if (n === 1) return tx(unit + '_1', n);
  if (n === 2 && T[unit + '_2']) return tx(unit + '_2', n);
  if (n > 10 && T[unit + '_nn']) return tx(unit + '_nn', n);
  return tx(unit + '_n', n);
}

// ---------------------------------------------------------------- preview
const gymNameIn = L => (L === 'ar' ? (S.gym && (S.gym.name_ar || S.gym.name)) : (S.gym && (S.gym.name || S.gym.name_ar))) || 'Refka';
const fmtIn = (L, iso, o) => new Intl.DateTimeFormat(L === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', Object.assign({ timeZone: 'UTC' }, o)).format(new Date(iso + 'T12:00:00Z'));
function sampleVars(kind, st, L) {
  const today = gymDay();
  const ends = kind === 'renew_soon' ? addDays(today, Number(st.renew_soon.days) || 3) : addDays(today, 30);
  return {
    name: (_T[L] || _T.en).nm_sample, gym: gymNameIn(L), day: fmtIn(L, ends, { weekday: 'long' }), date: fmtIn(L, ends, { day: 'numeric', month: 'short' }),
    n: st.visits_low.left, amount: R.money(500, gymCurrency(), L), offer: st[kind] && st[kind].offer,
  };
}
const appIcon = () => { const l = safeLogo(brandOf(S.gym).logo); return l ? h('img', { src: l, alt: '' }) : h('img', { src: '../icons/icon-192.png', alt: '' }); };
/** A phone lock screen notification, in one language (marked with lang so it never counts as the console's language). */
function phonePreview(kind, st, L) {
  const T = _T[L] || _T.en;
  return h('div', { class: 'npv', lang: L, dir: L === 'ar' ? 'rtl' : 'ltr', 'data-preview': kind, 'data-lang': L },
    h('div', { class: 'npv-card' },
      h('div', { class: 'npv-head' }, h('span', { class: 'npv-ic' }, appIcon()), h('b', { dir: 'auto' }, gymNameIn(L)), h('small', null, T.nm_now)),
      h('div', { class: 'npv-body', 'data-body': kind }, renderCopy(kind, L, sampleVars(kind, st, L)))));
}

// ---------------------------------------------------------------- controls
function stepper(value, min, max, label, onChange, show) {
  let v = Number(value);
  const out = h('output', { class: 'stp-v', 'aria-live': 'polite' });
  const minus = h('button', { type: 'button', class: 'stp-b', 'aria-label': t('nm_less') + ' · ' + label, 'data-step': '-1' }, '−');
  const plus = h('button', { type: 'button', class: 'stp-b', 'aria-label': t('nm_more') + ' · ' + label, 'data-step': '1' }, '+');
  const paint = () => { out.textContent = show(v); minus.disabled = v <= min; plus.disabled = v >= max; };
  const set = n => { n = Math.max(min, Math.min(max, n)); if (n === v) return; v = n; paint(); onChange(v); };
  minus.addEventListener('click', () => set(v - 1)); plus.addEventListener('click', () => set(v + 1));
  paint();
  return h('div', { class: 'stp', role: 'group', 'aria-label': label }, h('span', { class: 'stp-l' }, label), h('div', { class: 'stp-c' }, minus, out, plus));
}
const hourText = n => String(n % 24).padStart(2, '0') + ':00';

// ---------------------------------------------------------------- report (B10)
const sum = (o, k) => Number((o && o[k]) || 0);
async function loadReport() {
  const to = gymDay(), from = addDays(to, -29);
  return rpc('owner_notices_report', { p_from: from, p_to: to });
}
function reachBar(reach) {
  const a = sum(reach, 'push'), b = sum(reach, 'inbox'), c = sum(reach, 'none'), all = a + b + c;
  const pct = n => (all ? (n / all * 100) : 0) + '%';
  return h('div', { class: 'reach', id: 'nm-reach' },
    h('div', { class: 'meter big', role: 'img', 'aria-label': t('hm_reach', { a, b, c }) },
      h('i', { class: 'r-push', style: { width: pct(a) } }), h('i', { class: 'r-inbox', style: { width: pct(b) } }), h('i', { class: 'r-none', style: { width: pct(c) } })),
    h('div', { class: 'reach-k' },
      h('span', { 'data-reach': 'push' }, h('i', { class: 'r-push' }), h('b', null, a.toLocaleString('en-US')), ' ', t('nr_push')),
      h('span', { 'data-reach': 'inbox' }, h('i', { class: 'r-inbox' }), h('b', null, b.toLocaleString('en-US')), ' ', t('nr_inbox')),
      h('span', { 'data-reach': 'none' }, h('i', { class: 'r-none' }), h('b', null, c.toLocaleString('en-US')), ' ', t('nr_none'))));
}
function reportCard(d) {
  const tot = (d && d.totals) || {}, kinds = Array.isArray(d && d.kinds) ? d.kinds : [];
  const rows = kinds.filter(k => sum(k, 'sent') || sum(k, 'queued') || sum(k, 'renewed'));
  return h('section', { class: 'card nm-report', id: 'nm-report' },
    h('div', { class: 'hd' }, h('div', { class: 'tx' }, h('small', null, t('nr_t')), h('b', null, t('nr_renewed'))),
      h('span', { class: 'pill done', id: 'nm-renewed', 'data-n': sum(tot, 'renewed') }, renewedText(tot))),
    h('div', { class: 'stats' },
      h('div', { class: 'stat', 'data-total': 'sent' }, h('b', null, sum(tot, 'sent').toLocaleString('en-US')), h('span', null, t('nr_sent'))),
      h('div', { class: 'stat', 'data-total': 'opened' }, h('b', null, sum(tot, 'opened').toLocaleString('en-US')), h('span', null, t('nr_opened'))),
      h('div', { class: 'stat', 'data-total': 'renewed' }, h('b', null, sum(tot, 'renewed').toLocaleString('en-US')), h('span', null, t('nr_ren')))),
    rows.length ? h('div', { class: 'nm-krows', id: 'nm-kinds' }, rows.map(k => h('div', { class: 'nm-krow', 'data-kind': k.kind },
      h('b', null, t('k_' + k.kind)),
      h('small', null, [t('nr_sent') + ' ' + sum(k, 'sent'), t('nr_opened') + ' ' + sum(k, 'opened'), t('nr_ren') + ' ' + sum(k, 'renewed'), can('money') ? money(sum(k, 'revenue')) : null].filter(Boolean).join(' · ')))))
      : h('p', { class: 'mini' }, t('nr_empty')),
    h('div', { class: 'section-label' }, t('nr_reach')), reachBar(d && d.reach));
}

// ---------------------------------------------------------------- test send (B9)
function testCard(st) {
  let picked = null;
  const q = h('input', { class: 'input', type: 'search', dir: 'auto', name: 'nm-test-q', autocomplete: 'off', placeholder: t('nm_test_q') });
  const list = h('div', { class: 'list nm-pick', id: 'nm-test-list', role: 'radiogroup', 'aria-label': t('nm_test_t') });
  const kind = h('select', { class: 'input', name: 'nm-test-kind' }, KINDS.map(([k]) => h('option', { value: k }, t('k_' + k))));
  const err = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
  const send = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'nm-test-send' }, t('nm_test_send'));
  const sub = m => [m.member_no ? '#' + m.member_no : null, m.phone ? showPhone(m.phone) : null].filter(Boolean).join(' · ');
  const paint = rows => fill(list, rows.length ? rows.map(m => h('button', { type: 'button', class: 'card navrow pickrow' + (picked && picked.id === m.id ? ' on' : ''), role: 'radio', 'aria-checked': String(!!(picked && picked.id === m.id)), 'data-member': m.id,
    onclick: () => { picked = m; paint(rows); } },
  h('span', { class: 'ic' }, icon('phone')), h('span', { class: 'tx' }, h('b', { dir: 'auto' }, m.name || t('someone')), h('small', { class: 'ltr' }, sub(m))), h('span', { class: 'pill team' }, t('nm_app'))))
    : h('p', { class: 'mini', id: 'nm-test-none' }, t('nm_test_none')));
  const search = debounce(async () => {
    const v = latinDigits(q.value).trim();
    if (!v) return fill(list);
    try {
      const r = await rpc('owner_members', { p_q: v, p_filter: { limit: 20 } });
      const rows = ((r && r.rows) || (Array.isArray(r) ? r : [])).filter(m => m.joined || m.app || m.user_id).slice(0, 6);
      paint(rows);
    } catch (e) { fill(list, h('div', { class: 'err' }, t('err_unknown'))); }
  }, 300);
  q.addEventListener('input', () => { ok.textContent = ''; search(); });
  send.addEventListener('click', async () => {
    ok.textContent = '';
    const r = await run(send, err, async () => {
      if (!picked) throw friendly(t('nm_test_pick'));
      return rpc('owner_notice_test', { p_membership: picked.id, p_kind: kind.value });
    });
    if (r.ok) { ok.textContent = t('nm_test_done', { n: picked.name || '' }); toast(t('nm_test_done', { n: picked.name || '' })); }
  });
  return h('section', { class: 'card', id: 'nm-test' }, h('b', null, t('nm_test_t')), h('small', null, t('nm_test_h')),
    field(t('nm_test_q'), q), list, field(t('nm_test_kind'), kind), err, ok, send);
}

// ---------------------------------------------------------------- the page
export function messagesScreen() {
  const full = can('settings'), seeReport = can('members') || can('money') || full;
  const body = h('div', { class: 'list', id: 'nm-body' }, h('div', { class: 'boot', style: { minHeight: '160px' } }, h('span', { class: 'spin big' })));
  const reportBox = h('div', { id: 'nm-report-box' });
  const err = h('div', { class: 'err', role: 'alert' });
  let saved = null, st = null, pv = lang(), alive = true;
  onLeave(() => { alive = false; });
  const dirty = () => saved && JSON.stringify(st) !== JSON.stringify(saved);

  const saveBar = h('div', { class: 'savebar', id: 'nm-savebar', hidden: true });
  const saveBtn = h('button', { type: 'button', class: 'btn primary', 'data-act': 'nm-save' }, t('nm_save'));
  const saveErr = h('div', { class: 'err', role: 'alert' });
  fill(saveBar, h('span', { class: 'mini' }, t('nm_unsaved')), saveErr, saveBtn);
  const touched = () => { saveBar.hidden = !dirty(); saveErr.textContent = ''; };
  saveBtn.addEventListener('click', async () => {
    const r = await run(saveBtn, saveErr, async () => {
      if (!(Number(st.send_from) < Number(st.send_to))) throw friendly(t('e_window'));
      return rpc('owner_notices_set', { p: st });
    });
    if (!r.ok) return;
    st = merged(r.data || st); saved = clone(st); toast(t('saved')); paint();
  });

  function kindCard(def) {
    const [k, , ctl] = def, c = st[k];
    const prevBox = h('div', { class: 'npv-wrap' });
    const paintPrev = () => fill(prevBox, phonePreview(k, st, pv));
    const when = h('small', { class: 'nm-when' });
    const paintWhen = () => { when.textContent = t('w_' + k, { d: ctl && ctl.unit === 'day' ? countText('day', c[ctl.key], lang()) : '', n: ctl && ctl.unit === 'ses' ? countText('ses', c[ctl.key], lang()) : '' }); };
    const card = h('section', { class: 'card nm-kind' + (c.on ? '' : ' off'), 'data-kind': k });
    const sw = toggle(c.on, v => { c.on = v; card.classList.toggle('off', !v); touched(); }, t('k_' + k));
    sw.dataset.toggle = k;
    const kids = [h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('k_' + k)), when), sw)];
    const extra = h('div', { class: 'nm-extra list' });
    if (ctl) extra.appendChild(stepper(c[ctl.key], ctl.min, ctl.max, t(ctl.label), v => { c[ctl.key] = v; paintWhen(); paintPrev(); touched(); }, v => countText(ctl.unit, v, lang())));
    if (k === 'after') {
      const ad = toggle(c.adaptive !== false, v => { c.adaptive = v; touched(); }, t('nm_adaptive'));
      ad.dataset.toggle = 'adaptive';
      extra.appendChild(h('div', { class: 'trow sub' }, h('div', { class: 'tx' }, h('b', null, t('nm_adaptive')), h('small', null, t('nm_adaptive_h'))), ad));
    }
    if (OFFER_KINDS.includes(k)) {
      const ta = h('textarea', { class: 'input nm-offer', dir: 'auto', maxlength: 120, rows: 2, name: 'offer-' + k, placeholder: t('nm_offer_ph') }); ta.value = c.offer || '';
      const cnt = h('small', { class: 'mini cnt' });
      const paintCnt = () => { cnt.textContent = t('nm_offer_n', { n: ta.value.length }); };
      ta.addEventListener('input', () => { c.offer = ta.value.replace(/[<>]/g, ''); paintCnt(); paintPrev(); touched(); });
      paintCnt();
      extra.appendChild(field(t('nm_offer'), ta, { optional: true, hint: t('nm_offer_h') }));
      extra.lastChild.appendChild(cnt);
    }
    if (extra.childNodes.length) kids.push(extra);
    kids.push(prevBox);
    paintWhen(); paintPrev();
    card.append(...kids);
    card.repaint = paintPrev;
    return card;
  }

  function paint() {
    if (!alive) return;
    const master = toggle(st.on, v => { st.on = v; groups.classList.toggle('muted-all', !v); touched(); }, t('nm_master'));
    master.dataset.toggle = 'master';
    const langSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('nm_prev_lang'), id: 'nm-prev-lang' },
      [['ar', 'العربية'], ['en', 'English']].map(([v, l]) => h('button', { type: 'button', role: 'radio', lang: v, 'aria-checked': String(pv === v), class: pv === v ? 'on' : '', 'data-pv': v,
        onclick: () => { pv = v; langSeg.querySelectorAll('button').forEach(b => { const on = b.dataset.pv === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); cards.forEach(c => c.repaint()); } }, l)));
    const cards = KINDS.map(kindCard);
    const group = (g, key) => [h('div', { class: 'section-label' }, t(key)), ...cards.filter((c, i) => KINDS[i][1] === g)];
    const groups = h('div', { class: 'list nm-groups' + (st.on ? '' : ' muted-all') },
      h('div', { class: 'nm-pvbar' }, h('span', { class: 'label' }, t('nm_prev_lang')), langSeg),
      group('before', 'nm_g_before'), group('after', 'nm_g_after'), group('along', 'nm_g_along'));
    const hours = (n0, n1) => Array.from({ length: n1 - n0 + 1 }, (_, i) => n0 + i);
    const from = h('select', { class: 'input', name: 'send_from' }, hours(0, 23).map(n => h('option', { value: String(n) }, hourText(n))));
    const to = h('select', { class: 'input', name: 'send_to' }, hours(1, 24).map(n => h('option', { value: String(n) }, n === 24 ? '24:00' : hourText(n))));
    from.value = String(st.send_from); to.value = String(st.send_to);
    const winErr = h('div', { class: 'err', role: 'alert' });
    const onWin = () => { st.send_from = Number(from.value); st.send_to = Number(to.value); winErr.textContent = st.send_from < st.send_to ? '' : t('e_window'); touched(); };
    from.addEventListener('change', onWin); to.addEventListener('change', onWin);
    fill(body,
      h('section', { class: 'card nm-master' }, h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('nm_master')), h('small', null, t('nm_master_h'))), master)),
      groups,
      h('div', { class: 'section-label' }, t('nm_window')),
      h('section', { class: 'card', id: 'nm-window' }, h('small', null, t('nm_window_h')), h('div', { class: 'grid2' }, field(t('nm_from'), from), field(t('nm_to'), to)), winErr),
      full ? testCard(st) : null);
    touched();
  }

  async function load() {
    const r = await run(null, err, () => rpc('owner_notices_get'));
    if (!alive) return;
    if (!r.ok) return fill(body, h('button', { type: 'button', class: 'btn ghost full', onclick: () => load() }, t('retry')));
    st = merged(r.data); saved = clone(st); paint();
  }
  async function loadRep() {
    if (!seeReport) return;
    try { const d = await loadReport(); if (alive) fill(reportBox, reportCard(d)); } catch (e) { /* the report is extra */ }
  }
  // Leaving with changes not saved: ask, the switches and times he set are not lost by a tap on the arrow.
  const back = async () => { if (dirty() && !await confirmSheet(t('nm_leave_q'), t('nm_leave_h'), t('nm_leave_go'), true)) return; go('settings'); };
  frame({ title: t('nm_t'), back, name: 'settings-messages' },
    h('div', { class: 'narrow list' },
      h('p', { class: 'lead', style: { margin: 0 } }, t('nm_l', { g: nameOf(S.gym) })),
      reportBox, err, body, saveBar));
  if (full) load(); else fill(body);
  loadRep();
}

// Renewals after a reminder; the money they brought only for people who may see money.
const renewedText = tot => (can('money') ? t('nr_renewed_v', { n: sum(tot, 'renewed').toLocaleString('en-US'), a: money(sum(tot, 'revenue')) }) : t('nr_renewed_n', { n: sum(tot, 'renewed').toLocaleString('en-US') }));
/** Dashboard tile: renewals after a reminder in the last 30 days, and how many members the app reaches. */
export function remindersTile() {
  const box = h('div', { id: 'home-reminders' });
  if (!(can('members') || can('money'))) return box;
  loadReport().then(d => {
    if (!d || !box.isConnected) return;
    const tot = d.totals || {}, r = d.reach || {};
    fill(box, h('button', { type: 'button', class: 'card navrow nm-tile', 'data-go': 'settings/messages', onclick: () => go('settings/messages') },
      h('span', { class: 'ic ok' }, icon('chat')),
      h('span', { class: 'tx' }, h('small', null, t('hm_reminders')), h('b', { 'data-stat': 'renewed_after' }, renewedText(tot)),
        h('small', { 'data-stat': 'reach' }, t('hm_reach', { a: sum(r, 'push'), b: sum(r, 'inbox'), c: sum(r, 'none') }))),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›')));
  }).catch(() => { /* the tile is extra */ });
  return box;
}

/** Settings -> Region: country, time zone, currency, week start. */
export function regionScreen() {
  const ed = regionEditor();
  const err = h('div', { class: 'err', role: 'alert' }), ok = h('div', { class: 'okmsg', role: 'status' });
  const btn = h('button', { type: 'button', class: 'btn primary full', 'data-act': 'save' }, t('save'));
  btn.addEventListener('click', async () => {
    ok.textContent = '';
    const r = await run(btn, err, () => ed.save());
    if (r.ok) { ok.textContent = t('saved'); toast(t('saved')); }
  });
  frame({ title: t('rg_t'), back: 'settings', name: 'settings-region' },
    h('div', { class: 'narrow list' }, h('p', { class: 'lead', style: { margin: 0 } }, t('rg_l')), ed.el, err, ok, btn));
}
export const regionSummary = () => {
  const g = S.gym || {}, c = R.country(g.country);
  return t('rg_nav', { c: R.countryName(c, lang()), cur: R.currencySign(g.currency || c.currency, lang()) });
};
export const messagesSummary = () => {
  const n = S.gym && S.gym.settings && S.gym.settings.notices;
  if (n && n.on === false) return t('nm_nav_off');
  return t('nm_nav_on', { n: n ? enabledCount(merged(n)) : KINDS.length });
};
export { COPY_KINDS };
