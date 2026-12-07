// Packages v2 (CONTRACT-v1.2 A): kind, category, duration in days, visits cap, guest passes, extras, freeze days,
// price and offer. Used by the setup wizard and by Settings. Cards are grouped by category.
import { t, lang } from './i18n.js';
import { h, fill, field, toggle, friendly, errText, confirmSheet, run, toast, today, money, latinDigits, nameOf, currencySign } from './ui.js';
import { S, rpc, loadGym } from './state.js';

const num = v => { const s = latinDigits(v).replace(/[^\d]/g, ''); if (!s) return null; const n = parseInt(s, 10); return Number.isFinite(n) ? n : null; };
export const DAY_PICKS = [30, 45, 60, 90, 180, 365];
const KINDS = ['membership', 'pt', 'single'];
const CAT_SUGGEST = { en: ['Men', 'Women', 'Kids', 'PT'], ar: ['رجالة', 'ستات', 'أطفال', 'تدريب خاص'] };

/** Default name of a package in a language, from its kind, days and sessions. */
export function autoName(d, l) {
  const kind = d.kind || 'membership', days = d.days || (d.months ? d.months * 30 : 30), s = d.sessions;
  const ar = l === 'ar';
  if (kind === 'single') return ar ? 'حصة واحدة' : 'Single session';
  if (kind === 'pt') return s ? (ar ? `${s} حصص تدريب خاص` : `${s} PT sessions`) : (ar ? 'تدريب خاص' : 'Personal training');
  const named = ar ? { 30: 'شهر', 45: 'شهر ونص', 60: 'شهرين', 90: '3 شهور', 120: '4 شهور', 180: '6 شهور', 270: '9 شهور', 365: 'سنة' }
    : { 30: '1 month', 45: 'Month and a half', 60: '2 months', 90: '3 months', 120: '4 months', 180: '6 months', 270: '9 months', 365: '1 year' };
  const base = named[days] || (ar ? `${days} يوم` : `${days} days`);
  return s ? base + (ar ? ` (${s} زيارة)` : ` (${s} visits)`) : base;
}
// The Smart Manager import files new packages under the category 'imported': shown in the screen language.
const IMPORTED = 'imported';
const catShow = c => (c === IMPORTED ? t('pk_cat_imported') : c || '');
const catIn = c => { const v = String(c || '').trim(); return v && v === t('pk_cat_imported') ? IMPORTED : v; };
const monthsOf = days => Math.min(36, Math.max(1, Math.round((days || 30) / 30)));
export const daysOf = p => (p ? p.days || (p.months ? p.months * 30 : null) : null);

function payload(d) {
  const single = d.kind === 'single';
  const extras = {};
  if (d.inbody) extras.inbody = d.inbody;
  if (d.steam) extras.steam = d.steam;
  d.custom.forEach(c => { const k = c.name.trim(); if (k && c.n) extras[k.slice(0, 30)] = c.n; });
  const o = {
    name: d.name.trim() || (!d.autoNames && d.name_ar.trim()) || autoName(d, 'en'), name_ar: d.name_ar.trim() || (!d.autoNames && d.name.trim()) || autoName(d, 'ar'),
    kind: d.kind, category: catIn(d.category) || null,
    days: single ? null : d.days, months: monthsOf(single ? 30 : d.days),
    sessions: single ? null : d.sessions || null,
    guest_passes: single ? 0 : d.guest_passes || 0, freeze_days: d.kind === 'membership' ? d.freeze_days || 0 : 0,
    extras: single ? {} : extras,
    price: d.price, before_price: d.offer ? d.before : null, until: d.offer ? d.until || null : null,
    active: d.active, sort: single ? 9000 : (d.kind === 'pt' ? 5000 : 0) + (d.days || 0),
  };
  if (d.id) o.id = d.id;
  return o;
}
function draftOf(p) {
  const ex = Object.assign({}, p.extras || {});
  const inbody = Number(ex.inbody || 0), steam = Number(ex.steam || 0); delete ex.inbody; delete ex.steam;
  const d = {
    id: p.id || null, kind: KINDS.includes(p.kind) ? p.kind : 'membership', category: p.category || '',
    days: p.kind === 'single' ? null : daysOf(p) || 30, sessions: p.sessions ?? null, guest_passes: p.guest_passes || 0, freeze_days: p.freeze_days || 0,
    inbody, steam, custom: Object.keys(ex).map(k => ({ name: k, n: Number(ex[k]) || 0 })),
    price: p.price ?? null, before: p.before_price ?? null, until: p.until || '', offer: p.before_price != null,
    active: p.active !== false, name: p.name || '', name_ar: p.name_ar || '',
  };
  d.autoNames = !p.id || (p.name === autoName(d, 'en') && p.name_ar === autoName(d, 'ar'));
  if (d.autoNames) { d.name = ''; d.name_ar = ''; }
  return d;
}

/** suggest: start with 30, 90, 180 and 365 days. showActive: show the "show to members" switch on saved packages. */
export function packagesEditor({ suggest = false, showActive = false } = {}) {
  const groupsEl = h('div', { class: 'list', id: 'pk-groups' });
  let cards = [];
  const empty = h('div', { class: 'empty' }, h('b', null, t('pk_empty')), t('pk_empty_h'));
  const dl = h('datalist', { id: 'pk-cats' });
  const paintCats = () => {
    const seen = new Set(CAT_SUGGEST[lang()].concat(CAT_SUGGEST[lang() === 'ar' ? 'en' : 'ar']).concat(cards.map(c => catShow(catIn(c.d.category))).filter(Boolean)));
    fill(dl, [...seen].map(v => h('option', { value: v })));
  };

  // Cards sit in one section per category; a card moves when its category changes.
  function regroup() {
    const byCat = new Map();
    cards.forEach(c => {   // saved packages come sorted from the server; new cards stay where they were added
      const k = catIn(c.d.category);
      if (!byCat.has(k)) byCat.set(k, []);
      byCat.get(k).push(c);
    });
    const keys = [...byCat.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, lang())));
    fill(groupsEl, keys.map(k => h('section', { class: 'pk-group', 'data-cat': k },
      keys.length > 1 || k ? h('div', { class: 'section-label', dir: 'auto' }, k ? catShow(k) : t('pk_cat_none')) : null,
      h('div', { class: 'list' }, byCat.get(k).map(c => c.card)))));
    empty.hidden = cards.length > 0;
    paintCats();
  }

  function addCard(d, focus) {
    const orig = d.id ? JSON.stringify(payload(d)) : null;
    const title = h('b', { class: 'tx', dir: 'auto' }), sub = h('small', { class: 'mini' });
    const err = h('div', { class: 'err', role: 'alert' });
    const del = h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('pk_delete') }, '✕');
    const inp = (k, v, attrs) => h('input', Object.assign({ class: 'input', inputmode: 'numeric', maxlength: 7, value: v ?? '', 'data-k': k }, attrs || {}));

    const kindSeg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('pk_kind') });
    const cat = h('input', { class: 'input', dir: 'auto', maxlength: 40, list: 'pk-cats', value: catShow(d.category), 'data-k': 'category', placeholder: t('pk_cat_ph') });
    const catChips = h('div', { class: 'chips' });
    const days = inp('days', d.days, { maxlength: 4 });
    const dayChips = h('div', { class: 'chips' });
    const price = inp('price', d.price, { placeholder: '0' });
    const sessions = inp('sessions', d.sessions, { maxlength: 4, placeholder: t('pk_unlimited') });
    const guests = inp('guests', d.guest_passes || '', { maxlength: 3, placeholder: '0' });
    const freeze = inp('freeze', d.freeze_days || '', { maxlength: 3, placeholder: '0' });
    const inbody = inp('inbody', d.inbody || '', { maxlength: 3, placeholder: '0' });
    const steam = inp('steam', d.steam || '', { maxlength: 3, placeholder: '0' });
    const customBox = h('div', { class: 'list' });
    const before = inp('before', d.before);
    const until = h('input', { class: 'input', type: 'date', min: today(), value: d.until || '', 'data-k': 'until' });
    const nm = h('input', { class: 'input ltr', dir: 'ltr', maxlength: 40, value: d.name, placeholder: autoName(d, 'en') });
    const nmAr = h('input', { class: 'input', dir: 'rtl', lang: 'ar', maxlength: 40, value: d.name_ar, placeholder: autoName(d, 'ar') });

    const fCat = field(t('pk_cat'), cat, { optional: true });
    fCat.appendChild(catChips);
    const fDays = field(t('pk_days'), days);
    dayChips.classList.add('day-picks');
    const fP = field(t('pk_price', { c: currencySign() }), price), fS = field(t('pk_sessions'), sessions, { hint: t('pk_sessions_h') });
    const fG = field(t('pk_guests'), guests), fF = field(t('pk_freeze'), freeze, { hint: t('pk_freeze_h') });
    const fB = field(t('pk_before'), before, { hint: t('pk_before_h') }), fU = field(t('pk_until'), until);
    const fN = field(t('pk_name_en'), nm, { optional: true }), fNa = field(t('pk_name_ar'), nmAr, { optional: true });
    const offerBox = h('div', { class: 'grid2' }, fB, fU);
    const offerBtn = h('button', { type: 'button', class: 'btn link', 'data-act': 'offer' });
    const moreBtn = h('button', { type: 'button', class: 'btn link', 'data-act': 'more', 'aria-expanded': 'false' });
    const extrasBox = h('div', { class: 'list' },
      h('div', { class: 'grid2' }, field(t('pk_inbody'), inbody), field(t('pk_steam'), steam)),
      customBox,
      h('button', { type: 'button', class: 'btn link', 'data-act': 'extra-add', onclick: () => { d.custom.push({ name: '', n: 1 }); paintCustom(true); } }, '+ ' + t('pk_extra_add')));
    const more = h('div', { class: 'list pk-more', hidden: true },
      h('div', { class: 'grid2' }, fS, fG), fF,
      h('div', { class: 'field' }, h('div', { class: 'label' }, t('pk_extras')), h('div', { class: 'hint' }, t('pk_extras_h')), extrasBox),
      h('div', { class: 'grid2' }, fN, fNa));
    const activeRow = showActive && d.id ? h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('pk_active')), h('small', null, t('pk_active_h'))),
      toggle(d.active, v => { d.active = v; }, t('pk_active'))) : null;
    const card = h('div', { class: 'card pkg', 'data-kind': d.kind },
      h('div', { class: 'hd' }, h('div', { class: 'tx' }, title, sub), del),
      kindSeg, fCat,
      h('div', { class: 'grid2 pk-main' }, fDays, fP), dayChips,
      offerBox, h('div', { class: 'row tight' }, offerBtn, moreBtn), more, activeRow, err);

    function paintCustom(focus) {
      fill(customBox, d.custom.map((c, i) => {
        const n1 = h('input', { class: 'input', dir: 'auto', maxlength: 30, value: c.name, placeholder: t('pk_extra_name'), 'aria-label': t('pk_extra_name') });
        const n2 = h('input', { class: 'input', inputmode: 'numeric', maxlength: 3, value: c.n || '', 'aria-label': t('pk_extra_count') });
        n1.addEventListener('input', () => { c.name = n1.value; });
        n2.addEventListener('input', () => { c.n = num(n2.value) || 0; });
        return h('div', { class: 'extra-row' }, n1, n2, h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('remove'), onclick: () => { d.custom.splice(i, 1); paintCustom(); } }, '✕'));
      }));
      if (focus) { const x = customBox.querySelectorAll('input'); if (x.length) x[x.length - 2].focus(); }
    }
    function paint() {
      const single = d.kind === 'single';
      card.dataset.kind = d.kind;
      card.dataset.months = String(monthsOf(d.days));
      card.dataset.days = single ? '' : String(d.days || '');
      fill(kindSeg, KINDS.map(k => h('button', { type: 'button', role: 'radio', class: d.kind === k ? 'on' : '', 'aria-checked': String(d.kind === k), 'data-pkind': k,
        onclick: () => { d.kind = k; if (k !== 'single' && !d.days) { d.days = k === 'pt' ? 30 : 30; days.value = d.days; } if (k === 'pt' && !d.sessions) { d.sessions = 8; sessions.value = 8; } if (k === 'single') { d.sessions = null; sessions.value = ''; } paint(); regroup(); } }, t('pk_kind_' + k))));
      fDays.hidden = single; dayChips.hidden = single;
      fill(dayChips, single ? null : DAY_PICKS.map(n => h('button', { type: 'button', class: 'chip sm' + (d.days === n ? ' on' : ''), 'data-days': n, 'aria-pressed': String(d.days === n),
        onclick: () => { d.days = n; days.value = n; fDays.setErr(''); paint(); } }, t('pk_dn', { n }))));
      fill(catChips, d.category.trim() ? null : CAT_SUGGEST[lang()].map(v => h('button', { type: 'button', class: 'chip sm', 'data-cat-pick': v, onclick: () => { d.category = v; cat.value = v; paint(); regroup(); } }, v)));
      fS.querySelector('label').firstChild.textContent = t(d.kind === 'pt' ? 'pk_sessions_pt' : 'pk_sessions');
      fS.hidden = single; fG.hidden = single; fF.hidden = d.kind !== 'membership'; extrasBox.parentElement.hidden = single;
      const auto = { en: autoName(d, 'en'), ar: autoName(d, 'ar') };
      if (d.autoNames) { nm.placeholder = auto.en; nmAr.placeholder = auto.ar; }
      title.textContent = (lang() === 'ar' ? nmAr.value || nm.value || auto.ar : nm.value || nmAr.value || auto.en);
      const bits = [d.price ? money(d.price) : null, single ? null : t('pk_dn', { n: d.days || '?' }), d.sessions ? t(d.kind === 'pt' ? 'pk_sn' : 'pk_vn', { n: d.sessions }) : null,
        d.guest_passes ? t('pk_gn', { n: d.guest_passes }) : null, d.active ? null : t('pk_hidden')].filter(Boolean);
      sub.textContent = bits.join(' · ');
      offerBox.hidden = !d.offer; offerBtn.textContent = d.offer ? t('pk_offer_off') : t('pk_offer_on');
      moreBtn.textContent = more.hidden ? t('pk_more') : t('pk_less');
    }
    days.addEventListener('input', () => { d.days = num(days.value); paint(); });
    price.addEventListener('input', () => { d.price = num(price.value); paint(); });
    sessions.addEventListener('input', () => { d.sessions = num(sessions.value); paint(); });
    guests.addEventListener('input', () => { d.guest_passes = num(guests.value) || 0; paint(); });
    freeze.addEventListener('input', () => { d.freeze_days = num(freeze.value) || 0; });
    inbody.addEventListener('input', () => { d.inbody = num(inbody.value) || 0; });
    steam.addEventListener('input', () => { d.steam = num(steam.value) || 0; });
    before.addEventListener('input', () => { d.before = num(before.value); });
    until.addEventListener('input', () => { d.until = until.value; });
    cat.addEventListener('input', () => { d.category = cat.value; paint(); });
    cat.addEventListener('change', () => regroup());
    [nm, nmAr].forEach(x => x.addEventListener('input', () => { d.autoNames = !nm.value && !nmAr.value; d.name = nm.value; d.name_ar = nmAr.value; paint(); }));
    offerBtn.addEventListener('click', () => { d.offer = !d.offer; paint(); if (d.offer) before.focus(); });
    moreBtn.addEventListener('click', () => { more.hidden = !more.hidden; moreBtn.setAttribute('aria-expanded', String(!more.hidden)); paint(); });

    const c = {
      d, card, err, orig, touched: false,
      blank() { return !d.id && d.price == null && !this.touched; },
      check() {
        let ok = true;
        [fDays, fP, fS, fB, fU].forEach(f => f.setErr(''));
        if (d.kind !== 'single' && (!d.days || d.days < 1 || d.days > 1500)) { fDays.setErr(t('e_days')); ok = false; }
        if (d.price == null || d.price <= 0) { fP.setErr(t('e_price')); ok = false; }
        if (d.kind === 'pt' && !d.sessions) { fS.setErr(t('e_sessions')); ok = false; more.hidden = false; }
        if (d.sessions != null && (d.sessions < 1 || d.sessions > 1000)) { fS.setErr(t('e_sessions')); ok = false; more.hidden = false; }
        if (d.offer) {
          if (d.before == null || d.before <= (d.price || 0)) { fB.setErr(t('e_before')); ok = false; }
          if (!d.until) { fU.setErr(t('err_before_needs_until')); ok = false; }
          else if (d.until < today()) { fU.setErr(t('e_until_past')); ok = false; }
        }
        paint();
        return ok;
      },
      dirty() { return !d.id || JSON.stringify(payload(d)) !== this.orig; },
    };
    // Changing the kind, category, sessions, names or offer of a suggested card means he wants it: no silent skip.
    card.addEventListener('input', e => { if (e.target !== price) c.touched = true; });
    card.addEventListener('click', e => { if (e.target.closest('[data-pkind], [data-cat-pick], [data-act="offer"], [data-act="extra-add"]')) c.touched = true; });
    del.addEventListener('click', async () => {
      if (d.id) {
        if (!await confirmSheet(t('pk_del_q', { n: title.textContent }), t('pk_del_h'), t('pk_delete'), true)) return;
        const r = await run(del, err, () => rpc('owner_delete_package', { p_id: d.id }));
        if (!r.ok) return;
        S.packages = S.packages.filter(p => p.id !== d.id);
        toast(t('deleted'));
      }
      cards = cards.filter(x => x !== c); regroup();
    });
    paintCustom(); paint();
    cards.push(c); regroup();
    if (focus) { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); price.focus({ preventScroll: true }); }
    return c;
  }

  const start = S.packages.length ? S.packages.map(draftOf) : (suggest ? [30, 90, 180, 365].map(n => draftOf({ days: n })) : []);
  start.forEach(d => addCard(d));
  regroup();
  const addBtn = h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'pk-add', onclick: () => {
    const last = cards[cards.length - 1];
    addCard(draftOf({ days: 30, category: last ? last.d.category : '' }), true);
  } }, '+ ' + t('pk_add'));
  const el = h('div', { class: 'list' }, dl, groupsEl, empty, addBtn);

  async function save({ requireOne = true } = {}) {
    // Suggested cards left without a price are simply not created.
    const live = cards.filter(c => !c.blank());
    const bad = live.filter(c => !c.check());
    if (bad.length) { bad[0].card.scrollIntoView({ block: 'center', behavior: 'smooth' }); throw friendly(t('e_fix')); }
    if (requireOne && !live.some(c => c.d.active && c.d.kind !== 'single')) throw friendly(t('err_need_package'));
    for (const c of live) {
      if (!c.dirty()) continue;
      c.err.textContent = '';
      try {
        const p = await rpc('owner_upsert_package', { p: payload(c.d) });
        if (p && p.id) c.d.id = p.id;
        c.orig = JSON.stringify(payload(c.d));
      } catch (e) { c.err.textContent = errText(e); c.card.scrollIntoView({ block: 'center', behavior: 'smooth' }); throw friendly(t('e_fix')); }
    }
    await loadGym();
  }
  return { el, save };
}
export { nameOf };
