// Onboarding questions right after joining (3 short, skippable screens) and the same questions later in Me.
// Public answers go to profiles (update_profile); body data goes to member_private, which only the member reads.
import { t, keyOf, latin } from './i18n.js';
import { h, fill, icon, btn, field, act, toast, load } from './ui.js';
import { S, rf, screens, back } from './core.js';

export const Q = {
  goal: ['fat', 'muscle', 'strength', 'fit', 'sport', 'health'],
  level: ['beginner', 'intermediate', 'advanced'],
  times: ['early', 'morning', 'afternoon', 'evening', 'late'],
  focus: ['weights', 'cardio', 'functional', 'classes', 'mixed'],
  partner: ['yes', 'maybe', 'no'],
  partner_pref: ['same', 'any'],
  years: ['0-1', '1-3', '3+'],
};
const YKEY = { '0-1': 'y_0', '1-3': 'y_1', '3+': 'y_3' };
const PUBLIC = ['goal', 'level', 'days_per_week', 'times', 'focus', 'partner', 'partner_pref', 'years'];

// Answer state from a profile + private row. Older free-text values are mapped to keys where they can be.
export function stateFrom(p, priv) {
  p = p || {}; priv = priv || {};
  const lv = p.level && Q.level.includes(p.level) ? p.level : ({ new: 'beginner', mid: 'intermediate', adv: 'advanced', pro: 'advanced' }[keyOf('x_', p.level)] || null);
  return {
    goal: Q.goal.includes(p.goal) ? p.goal : (keyOf('g_', p.goal) && Q.goal.includes(keyOf('g_', p.goal)) ? keyOf('g_', p.goal) : null),
    level: lv,
    days_per_week: p.days_per_week != null ? Number(p.days_per_week) : null,
    times: new Set((p.times || []).map(x => keyOf('s_', x) || x).filter(x => Q.times.includes(x))),
    focus: Q.focus.includes(p.focus) ? p.focus : null,
    partner: Q.partner.includes(p.partner) ? p.partner : null,
    partner_pref: Q.partner_pref.includes(p.partner_pref) ? p.partner_pref : null,
    years: Q.years.includes(p.years) ? p.years : null,
    height: priv.height_cm != null ? String(priv.height_cm) : '',
    weight: priv.weight_kg != null ? String(priv.weight_kg) : '',
    injuries: priv.injuries || '',
  };
}

// Big tappable choices. multi: a Set in st[key]; single: tap again to clear.
function tiles(st, key, items, { id, multi, cols, onPick } = {}) {
  const wrap = h('div', { class: 'tiles' + (cols ? ' c' + cols : ''), role: 'group', id: id || key });
  const isOn = v => multi ? st[key].has(v) : st[key] === v;
  const paint = () => { for (const b of wrap.children) { const on = isOn(b.dataset.v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); } };
  for (const [v, lab] of items) {
    wrap.appendChild(h('button', { type: 'button', class: 'tile', 'data-v': String(v), onclick: () => {
      if (multi) { if (st[key].has(v)) st[key].delete(v); else st[key].add(v); }
      else st[key] = st[key] === v ? null : v;
      paint(); if (onPick) onPick();
    } }, lab));
  }
  paint();
  return wrap;
}
const q = (label, el, hint) => h('div', { class: 'fld q' }, h('div', { class: 'lbl' }, label), el, hint ? h('div', { class: 'hint' }, hint) : null);
const numOnly = (el, max) => el.addEventListener('input', () => { const v = latin(el.value).replace(/[^\d.]/g, '').slice(0, max); if (v !== el.value) el.value = v; });

export const blocks = {
  goal: st => q(t('qGoal'), tiles(st, 'goal', Q.goal.map(k => [k, t('g_' + k)]), { id: 'goals', cols: 2 })),
  level: st => q(t('qLevel'), tiles(st, 'level', Q.level.map(k => [k, t('lv_' + k)]), { id: 'levels', cols: 3 })),
  days: st => q(t('qDays'), tiles(st, 'days_per_week', [1, 2, 3, 4, 5, 6, 7].map(n => [n, String(n)]), { id: 'days', cols: 7 }), t('qDaysH')),
  times: st => q(t('qTimes'), tiles(st, 'times', Q.times.map(k => [k, t('s_' + k)]), { id: 'times', multi: true, cols: 2 }), t('timesH')),
  focus: st => q(t('qFocus'), tiles(st, 'focus', Q.focus.map(k => [k, t('f_' + k)]), { id: 'focus', cols: 2 })),
  years: st => q(t('qYears'), tiles(st, 'years', Q.years.map(k => [k, t(YKEY[k])]), { id: 'years', cols: 3 })),
  partner: (st, onPick) => q(t('qPartner'), tiles(st, 'partner', Q.partner.map(k => [k, t('pt_' + k)]), { id: 'partner', cols: 3, onPick })),
  pref: st => q(t('qPref'), tiles(st, 'partner_pref', Q.partner_pref.map(k => [k, t('pp_' + k)]), { id: 'pref', cols: 2 })),
  private: st => {
    const hgt = h('input', { class: 'in num', type: 'text', inputmode: 'numeric', name: 'height', maxlength: '3', placeholder: '175', value: st.height });
    const wgt = h('input', { class: 'in num', type: 'text', inputmode: 'decimal', name: 'weight', maxlength: '5', placeholder: '80', value: st.weight });
    const inj = h('textarea', { class: 'in', rows: '2', name: 'injuries', maxlength: '300', placeholder: t('injPh') }); inj.value = st.injuries;
    numOnly(hgt, 3); numOnly(wgt, 5);
    hgt.addEventListener('input', () => { st.height = hgt.value; });
    wgt.addEventListener('input', () => { st.weight = wgt.value; });
    inj.addEventListener('input', () => { st.injuries = inj.value; });
    return h('section', { class: 'card private', id: 'privatecard' },
      h('div', { class: 'privnote' }, icon('lock', 16), h('b', null, t('privOnly'))),
      h('div', { class: 'two' }, field(t('heightL'), hgt), field(t('weightL'), wgt)),
      field(t('injL'), inj, t('injH')));
  },
};

// Checks and turns the answers into the two patches. Returns {err} or {pub, priv}.
export function patches(st) {
  const pub = {};
  for (const k of PUBLIC) {
    const v = k === 'times' ? [...st.times] : st[k];
    if (v != null && !(Array.isArray(v) && !v.length)) pub[k] = v;
  }
  const hc = st.height.trim() ? Number(st.height) : null, wk = st.weight.trim() ? Number(st.weight) : null;
  if (hc != null && !(hc >= 100 && hc <= 230)) return { err: t('e_height') };
  if (wk != null && !(wk >= 30 && wk <= 300)) return { err: t('e_weight') };
  const priv = { height_cm: hc, weight_kg: wk == null ? null : Math.round(wk * 10) / 10, injuries: st.injuries.trim() || null };
  return { pub, priv, hasPriv: hc != null || wk != null || !!priv.injuries };
}
// One update_profile call: public answers, private body data (stored apart, member only) and "onboarded" so the
// questions are not asked again, also after Skip.
export async function saveAnswers(st, { all } = {}) {
  const p = patches(st);
  if (p.err) throw Object.assign(new Error('local'), { code: 'local', text: p.err });
  const patch = { ...(all ? nulls() : {}), ...p.pub, onboarded: true };
  if (all || p.hasPriv) Object.assign(patch, p.priv);
  const r = await rf.rpc('update_profile', { p_patch: patch });
  S.profile = { ...S.profile, ...r, onboarded: true };
  if (r && 'private' in r) S.priv = r.private;
}
const nulls = () => Object.fromEntries(PUBLIC.map(k => [k, k === 'times' ? [] : null]));
export const myPrivate = async () => (await rf.rpc('me', {})).private || null;

/* ---------- onboarding (entry flow) ---------- */
const STEPS = [
  { h: 'ob1H', p: 'ob1P', parts: ['goal', 'level'] },
  { h: 'ob2H', p: 'ob2P', parts: ['days', 'times', 'focus', 'years'] },
  { h: 'ob3H', p: 'ob3P', parts: ['partner', 'pref', 'private'] },
];
export function onboarding(e, page, done) {
  if (!e.st) e.st = stateFrom(S.profile, null);
  const st = e.st, i = Math.max(0, Math.min(STEPS.length - 1, e.i || 0)), step = STEPS[i];
  const err = h('div', { class: 'err', role: 'alert' });
  const go = btn(i < STEPS.length - 1 ? t('next') : t('obDone'), null, 'wide', { id: 'obnext' });
  const finish = async () => {
    try { await saveAnswers(st); }
    catch (x) { if (x.code === 'local') { err.textContent = x.text; return; } throw x; }
    done();
  };
  go.addEventListener('click', () => {
    err.textContent = '';
    if (i < STEPS.length - 1) { e.i = i + 1; return rerender(); }
    act(go, finish);
  });
  const skip = h('button', { type: 'button', class: 'linkb', id: 'obskip', onclick: () => act(skip, finish) }, t('obSkip'));
  const dots = h('div', { class: 'dots', role: 'progressbar', 'aria-valuemin': '1', 'aria-valuemax': String(STEPS.length), 'aria-valuenow': String(i + 1), 'aria-label': t('obStep', { n: i + 1, m: STEPS.length }) },
    STEPS.map((_, k) => h('span', { class: k === i ? 'on' : k < i ? 'done' : '' })));
  const body = h('div', { class: 'col' });
  const prefBox = h('div', { class: 'col' });
  const paintPref = () => fill(prefBox, st.partner && st.partner !== 'no' ? blocks.pref(st) : null);
  for (const part of step.parts) {
    if (part === 'partner') body.appendChild(blocks.partner(st, paintPref));
    else if (part === 'pref') { paintPref(); body.appendChild(prefBox); }
    else body.appendChild(blocks[part](st));
  }
  const nav = h('div', { class: 'btns errhost obnav' },
    i > 0 ? btn(t('back'), () => { e.i = i - 1; rerender(); }, 'sec', { id: 'obback' }) : null, go);
  function rerender() { onboarding(e, page, done); const m = document.querySelector('main.entry'); if (m) m.scrollTop = 0; }
  page(h('div', { class: 'between obtop' }, dots, skip),
    h('div', { class: 'col' }, h('h1', { class: 'big' }, t(step.h)), h('p', { class: 'mu' }, t(step.p))),
    body, err, nav);
}

/* ---------- Me: the same questions, editable ---------- */
screens.answers = () => ({
  title: t('answersH'),
  build(scr) {
    const box = h('div', { class: 'col' });
    scr.appendChild(box);
    load(box, myPrivate, priv => {
      const st = stateFrom(S.profile, priv);
      const prefBox = h('div', { class: 'col' });
      const paintPref = () => fill(prefBox, st.partner && st.partner !== 'no' ? blocks.pref(st) : null);
      paintPref();
      const err = h('div', { class: 'err', role: 'alert' });
      const save = btn(t('save'), null, 'wide', { type: 'submit', id: 'savebtn' });
      const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => {
        ev.preventDefault(); err.textContent = '';
        const p = patches(st);
        if (p.err) { err.textContent = p.err; return; }
        act(save, async () => { await saveAnswers(st, { all: true }); toast(t('savedT')); back(); });
      } },
      h('div', { class: 'h2' }, t('ob1H')), blocks.goal(st), blocks.level(st),
      h('div', { class: 'h2' }, t('ob2H')), blocks.days(st), blocks.times(st), blocks.focus(st), blocks.years(st),
      h('div', { class: 'h2' }, t('partnerH')), blocks.partner(st, paintPref), prefBox,
      h('div', { class: 'h2' }, t('privH')), blocks.private(st),
      err, save);
      fill(box, form);
    });
  },
});
