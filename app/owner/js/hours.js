// v1.4: the gym's hours, who trains there, and its named shifts; one-tap shifts for staff.
// Hours and shifts use the same blocks as a staff shift: { days: [0-6, Sunday = 0], start: 'HH:MM', end: 'HH:MM' }
// (an end before the start runs past midnight; '24:00' is midnight). Saved in gyms.settings (migration 0026).
import { t, lang } from './i18n.js';
import { h, fill, field, toggle, friendly, confirmSheet, toast } from './ui.js';
import { A } from './api11.js';
import { S, rpc, setGym } from './state.js';

const DAYS = [0, 1, 2, 3, 4, 5, 6];
/** The gym's week, starting on its first day (Saturday in Egypt). */
export const weekOrder = () => { const s = Number.isInteger(Number(S.gym && S.gym.week_start)) ? Number(S.gym.week_start) : 6; return DAYS.map(i => (s + i) % 7); };
const toMin = v => { const [a, b] = String(v).split(':').map(Number); return a * 60 + (b || 0); };
const pad = n => String(n).padStart(2, '0');
const fromMin = m => pad(Math.floor(m / 60) % 24 === 0 && m >= 1440 ? 24 : Math.floor(m / 60)) + ':' + pad(m % 60);

/** "6:00 AM" / "6:00 ص", "12:00 midnight" for 24:00. */
export function clock(v) {
  const m = toMin(v);
  if (m === 0 || m === 1440) return t('hr_midnight');
  if (m === 720) return t('hr_noon');
  const hh = Math.floor(m / 60), mm = pad(m % 60), h12 = ((hh + 11) % 12) + 1;
  return h12 + ':' + mm + ' ' + (hh < 12 ? t('hr_am') : t('hr_pm'));
}

/** A time picker in half hours, in the owner's own way of saying time. end: offers midnight at the end of the list. */
export function timeSel(value, opts = {}) {
  const list = [];
  for (let m = 0; m < 1440; m += 30) list.push(fromMin(m));
  if (opts.end) { list.shift(); list.push('24:00'); }
  const v = value === '00:00' && opts.end ? '24:00' : value;
  if (v && !list.includes(v)) { list.push(v); list.sort((a, b) => toMin(a) - toMin(b)); }
  const sel = h('select', { class: 'input', 'data-k': opts.key || '', 'aria-label': opts.label || '' },
    list.map(x => h('option', { value: x }, clock(x))));
  sel.value = v || list[0];
  return sel;
}

export const daysLine = days => {
  const w = weekOrder().filter(d => days.includes(d));
  if (w.length === 7) return t('sh_every');
  return w.map(d => t('d' + d)).join(t('hr_sep'));
};
/** Blocks in one short line: "Every day 6:00 AM to midnight · Fri 2:00 PM to 10:00 PM". */
export function blocksText(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return '';
  return blocks.map(b => (toMin(b.start) === 0 && (b.end === '24:00' || b.end === '00:00') ? daysLine(b.days || []) + ' ' + t('hr_24')
    : t('sh_line', { d: daysLine(b.days || []), a: clock(b.start), b: clock(b.end) }))).join(' · ');
}

/** Editor for a list of blocks (gym hours, women's hours, a custom staff shift). Returns { el, value(), set(blocks) }. */
export function blocksEditor(initial, opts = {}) {
  let blocks = (initial || []).map(b => ({ days: (b.days || []).slice(), start: b.start, end: b.end }));
  if (!blocks.length && opts.fallback) blocks = opts.fallback.map(b => Object.assign({}, b, { days: b.days.slice() }));
  const wrap = h('div', { class: 'list hr-blocks', id: opts.id || null });
  function paint() {
    fill(wrap, blocks.map((b, i) => {
      const st = timeSel(b.start, { key: 'start', label: t('sh_start') }), en = timeSel(b.end, { end: true, key: 'end', label: t('sh_end') });
      st.addEventListener('change', () => { b.start = st.value; paintNote(); if (opts.onChange) opts.onChange(); });
      en.addEventListener('change', () => { b.end = en.value; paintNote(); if (opts.onChange) opts.onChange(); });
      const note = h('div', { class: 'hint', 'data-k': 'overnight' });
      const paintNote = () => { const on = b.end !== '24:00' && toMin(b.end) < toMin(b.start); note.textContent = on ? t('sh_overnight') : ''; note.hidden = !on; };
      paintNote();
      return h('div', { class: 'card soft hr-block', 'data-block': i },
        blocks.length > 1 || opts.removable ? h('div', { class: 'hd' }, h('b', { class: 'tx' }, opts.blockLabel ? opts.blockLabel(i) : t('sh_block', { n: i + 1 })),
          h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('sh_remove'), 'data-act': 'block-remove', onclick: () => { blocks.splice(i, 1); paint(); if (opts.onChange) opts.onChange(); } }, '✕')) : null,
        h('div', { class: 'days', role: 'group', 'aria-label': t('sh_days') }, weekOrder().map(d =>
          h('button', { type: 'button', class: 'chip day' + (b.days.includes(d) ? ' on' : ''), 'aria-pressed': String(b.days.includes(d)), 'data-day': d,
            onclick: () => {
              // a day belongs to one block: taking it here takes it from the others
              if (b.days.includes(d)) b.days = b.days.filter(x => x !== d);
              else { blocks.forEach(o => { if (o !== b && !opts.overlap) o.days = o.days.filter(x => x !== d); }); b.days = b.days.concat(d); }
              paint(); if (opts.onChange) opts.onChange();
            } }, t('d' + d)))),
        h('div', { class: 'grid2' }, field(t('hr_from'), st), field(t('hr_to'), en)), note);
    }), h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'block-add', onclick: () => {
      const last = blocks[blocks.length - 1];
      blocks.push(last ? { days: [], start: last.start, end: last.end } : { days: weekOrder().slice(), start: '06:00', end: '24:00' });
      paint(); if (opts.onChange) opts.onChange();
    } }, '+ ' + (opts.addLabel || t('sh_add'))));
  }
  paint();
  return {
    el: wrap,
    set(list) { blocks = list.map(b => Object.assign({}, b, { days: b.days.slice() })); paint(); },
    raw: () => blocks,
    value() {
      const out = [];
      for (const b of blocks) {
        if (!b.days.length) { if (opts.dropEmpty) continue; throw friendly(t('e_sh_days')); }
        if (b.start === b.end) throw friendly(t('e_sh_order'));
        out.push({ days: DAYS.filter(d => b.days.includes(d)), start: b.start, end: b.end === '00:00' ? '24:00' : b.end });
      }
      return out;
    },
  };
}

/** Named shifts that fit the hours: one shift up to 10 hours open, else a morning and an evening shift. */
export function suggestShifts(hours) {
  const b = (hours && hours[0]) || { start: '06:00', end: '24:00' };
  const s = toMin(b.start); let e = toMin(b.end); if (e <= s) e += 1440;
  const span = e - s, endTxt = b.end === '00:00' ? '24:00' : b.end;
  const at = m => fromMin(m % 1440 === 0 && m > 0 ? 1440 : m % 1440);
  if (span >= 1380) {   // open around the clock: three shifts of eight hours
    return [
      { name: 'Morning', name_ar: 'صباحي', start: '06:00', end: '14:00' },
      { name: 'Evening', name_ar: 'مسائي', start: '14:00', end: '22:00' },
      { name: 'Night', name_ar: 'ليلي', start: '22:00', end: '06:00' },
    ];
  }
  if (span <= 600) return [{ name: 'Full day', name_ar: 'اليوم كله', start: b.start, end: endTxt }];
  const mid = s + Math.round(span / 2 / 60) * 60;
  // name each half by when it starts: a gym opening at 4 PM has an evening and a night shift, not a "morning"
  const nm = m => { const hh = (m / 60) % 24; return hh >= 4 && hh < 12 ? ['Morning', 'صباحي'] : hh >= 12 && hh < 20 ? ['Evening', 'مسائي'] : ['Night', 'ليلي']; };
  const [n1, a1] = nm(s), [n2, a2] = nm(mid);
  return [
    { name: n1, name_ar: a1, start: b.start, end: at(mid) },
    { name: n2 === n1 ? n2 + ' 2' : n2, name_ar: a2 === a1 ? a2 + ' 2' : a2, start: at(mid) === '24:00' ? '00:00' : at(mid), end: endTxt },
  ];
}
const newId = () => Math.random().toString(36).slice(2, 8);
/** every shift carries a short stable id (kept when its name or times change) */
const withIds = list => list.map(x => (x.id ? x : Object.assign({ id: newId() }, x)));
export const shiftName = s => (lang() === 'ar' ? s.name_ar || s.name : s.name || s.name_ar) || '';

/** The gym's named shifts: name, from, to. Returns { el, value(), set(list) }. */
function shiftsEditor(initial) {
  let list = withIds((initial || []).map(x => Object.assign({}, x)));
  const wrap = h('div', { class: 'list', id: 'gym-shifts' });
  function paint() {
    fill(wrap, list.map((x, i) => {
      const nm = h('input', { class: 'input', dir: 'auto', maxlength: 30, 'data-k': 'shift-name', value: shiftName(x), placeholder: t('hr_shift_ph') });
      const sugg = { name: x.name, name_ar: x.name_ar };
      nm.addEventListener('input', () => {
        const mine = lang() === 'ar' ? 'name_ar' : 'name', other = mine === 'name' ? 'name_ar' : 'name';
        x[mine] = nm.value;
        // the other language follows while it is still our suggestion (or empty), so a renamed shift reads the same in both
        if (!x[other] || x[other] === sugg[other] || x._follow) { x[other] = nm.value; x._follow = true; }
      });
      const st = timeSel(x.start, { key: 'start', label: t('hr_from') }), en = timeSel(x.end, { end: true, key: 'end', label: t('hr_to') });
      st.addEventListener('change', () => { x.start = st.value; });
      en.addEventListener('change', () => { x.end = en.value; });
      return h('div', { class: 'card soft hr-shift', 'data-shift': i },
        h('div', { class: 'hd' }, nm, h('button', { type: 'button', class: 'iconbtn', 'aria-label': t('sh_remove'), 'data-act': 'shift-del', onclick: () => { list.splice(i, 1); paint(); } }, '✕')),
        h('div', { class: 'grid2' }, field(t('hr_from'), st), field(t('hr_to'), en)));
    }), list.length < 6 ? h('button', { type: 'button', class: 'btn ghost full', 'data-act': 'shift-new', onclick: () => {
      const last = list[list.length - 1];
      const st0 = last ? (last.end === '24:00' ? '00:00' : last.end) : '08:00';
      list.push({ id: newId(), name: '', name_ar: '', start: st0, end: fromMin((toMin(st0) + 480) % 1440 || 1440) }); paint();
      const inputs = wrap.querySelectorAll('[data-k="shift-name"]'); if (inputs.length) inputs[inputs.length - 1].focus();
    } }, '+ ' + t('hr_shift_add')) : null);
  }
  paint();
  return {
    el: wrap,
    // new suggestions keep the ids of the shifts they replace, so their people stay on them
    set(l) { const old = list; list = withIds(l.map((x, i) => Object.assign({}, x, old[i] && old[i].id ? { id: old[i].id } : {}))); paint(); },
    value() {
      return list.map(x => {
        const n = (x.name || '').trim(), na = (x.name_ar || '').trim();
        if (!n && !na) throw friendly(t('e_shift_name'));
        if (x.start === x.end) throw friendly(t('e_sh_order'));
        const o = { id: x.id || newId(), start: x.start, end: x.end === '00:00' ? '24:00' : x.end };
        if (n) o.name = n.slice(0, 30); if (na) o.name_ar = na.slice(0, 30);
        if (!o.name) o.name = o.name_ar; if (!o.name_ar) o.name_ar = o.name;
        return o;
      });
    },
  };
}

/** Wizard step and Settings: who trains here, opening hours, women's hours, named shifts. Returns { el, save }. */
export function hoursEditor() {
  const st = (S.gym && S.gym.settings) || {};
  let audience = st.audience || 'mixed';
  const firstTime = !st.hours;
  const hours = blocksEditor(st.hours, { id: 'gym-hours', fallback: [{ days: weekOrder(), start: '06:00', end: '24:00' }], addLabel: t('hr_add_days'),
    blockLabel: i => t('hr_block', { n: i + 1 }), onChange: () => { if (!shiftsTouched) shifts.set(suggestShifts(hours.raw())); } });
  let womenOn = Array.isArray(st.women_hours) && st.women_hours.length > 0;
  const women = blocksEditor(st.women_hours, { id: 'women-hours', fallback: [{ days: weekOrder(), start: '10:00', end: '14:00' }], addLabel: t('hr_add_days'), removable: false });
  const womenBox = h('div', { class: 'list' }, women.el);
  let shiftsTouched = Array.isArray(st.shifts) && st.shifts.length > 0;
  const shifts = shiftsEditor(shiftsTouched ? st.shifts : suggestShifts(st.hours || [{ start: '06:00', end: '24:00' }]));
  shifts.el.addEventListener('input', () => { shiftsTouched = true; });
  shifts.el.addEventListener('change', () => { shiftsTouched = true; });
  shifts.el.addEventListener('click', e => { if (e.target.closest('[data-act]')) shiftsTouched = true; });

  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': t('hr_who'), id: 'audience' });
  const womenRow = h('div', { class: 'card' });
  function paint() {
    fill(seg, ['mixed', 'women', 'men'].map(v => h('button', { type: 'button', class: audience === v ? 'on' : '', role: 'radio', 'aria-checked': String(audience === v), 'data-audience': v,
      onclick: () => { audience = v; paint(); } }, t('hr_aud_' + v))));
    womenRow.hidden = audience !== 'mixed';
    womenBox.hidden = audience !== 'mixed' || !womenOn;
  }
  const womenT = toggle(womenOn, v => { womenOn = v; paint(); }, t('hr_women'));
  womenT.dataset.act = 'women-hours';
  fill(womenRow, h('div', { class: 'trow' }, h('div', { class: 'tx' }, h('b', null, t('hr_women')), h('small', null, t('hr_women_h'))), womenT));
  paint();

  const el = h('div', { class: 'list', id: 'hours-editor' },
    h('div', { class: 'field' }, h('div', { class: 'label' }, t('hr_who')), seg),
    h('div', { class: 'section-label' }, t('hr_open')), h('p', { class: 'hint' }, t('hr_open_h')),
    h('button', { type: 'button', class: 'btn ghost sm', 'data-act': 'open-24', onclick: () => {
      hours.set([{ days: weekOrder(), start: '00:00', end: '24:00' }]);
      if (!shiftsTouched) shifts.set(suggestShifts(hours.raw()));
    } }, t('hr_24')),
    hours.el,
    womenRow, womenBox,
    h('div', { class: 'section-label' }, t('hr_shifts')), h('p', { class: 'hint' }, t(firstTime ? 'hr_shifts_h0' : 'hr_shifts_h')), shifts.el);

  async function save() {
    const settings = { audience, hours: hours.value(), women_hours: audience === 'mixed' && womenOn ? women.value() : [], shifts: shifts.value() };
    if (!settings.hours.length) throw friendly(t('e_hours'));
    const before = Array.isArray(st.shifts) ? st.shifts : [];
    setGym(await rpc('owner_update_gym', { p_patch: { settings } }));
    await moveStaff(before, settings.shifts);
  }
  return { el, save };
}

/**
 * A staff member's shift: tap one or more of the gym's shifts and the days they work, or set custom hours.
 * initial: saved blocks. Returns { el, value() } with blocks.
 */
export function shiftPicker(initial) {
  const gs = ((S.gym && S.gym.settings && S.gym.settings.shifts) || []).filter(x => x && x.start && x.end);
  const open = (S.gym && S.gym.settings && S.gym.settings.hours) || [];
  const openDays = open.length ? DAYS.filter(d => open.some(b => (b.days || []).includes(d))) : weekOrder();
  const init = Array.isArray(initial) ? initial : [];
  // read a saved shift back as gym shifts + work days when it is one
  const norm = v => (v === '00:00' ? '24:00' : v);
  let picked = [], days = openDays.slice(), custom = !gs.length;
  if (init.length) {
    const d0 = init[0].days || [];
    const sameDays = init.every(b => (b.days || []).slice().sort().join() === d0.slice().sort().join());
    const idx = init.map(b => gs.findIndex(x => norm(x.start) === norm(b.start) && norm(x.end) === norm(b.end)));
    if (gs.length && sameDays && idx.every(i => i >= 0)) { picked = idx; days = d0.slice(); custom = false; }
    else custom = true;
  }
  const adv = blocksEditor(init, { id: 'shift', removable: true, overlap: true, dropEmpty: false });
  const box = h('div', { class: 'list', id: 'shift-pick' });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('sh_t') });
  const dayRow = h('div', { class: 'days', role: 'group', 'aria-label': t('hr_workdays') });
  const sw = h('button', { type: 'button', class: 'btn link', 'data-act': 'shift-custom' });
  function paint() {
    fill(chips, gs.map((x, i) => h('button', { type: 'button', class: 'chip' + (picked.includes(i) ? ' on' : ''), 'aria-pressed': String(picked.includes(i)), 'data-gshift': i,
      onclick: () => { picked = picked.includes(i) ? picked.filter(y => y !== i) : picked.concat(i); paint(); } },
      h('b', null, shiftName(x)), ' ', h('small', null, t('hr_range', { a: clock(x.start), b: clock(x.end) })))));
    fill(dayRow, weekOrder().map(d => h('button', { type: 'button', class: 'chip day' + (days.includes(d) ? ' on' : ''), 'aria-pressed': String(days.includes(d)), 'data-day': d,
      onclick: () => { days = days.includes(d) ? days.filter(x => x !== d) : days.concat(d); paint(); } }, t('d' + d))));
    fill(sw, t(custom ? (gs.length ? 'hr_use_gym' : 'hr_no_gym_shifts') : 'hr_custom'));
    sw.disabled = !gs.length && custom;
    fill(box,
      custom ? null : chips,
      custom ? null : h('div', { class: 'field' }, h('div', { class: 'label' }, t('hr_workdays')), dayRow),
      custom ? adv.el : null, sw);
  }
  sw.addEventListener('click', () => {
    if (!gs.length) return;
    custom = !custom;
    if (custom && picked.length) adv.set(picked.map(i => ({ days: days.slice(), start: gs[i].start, end: gs[i].end })));
    if (!custom && !picked.length) {
      // back to the gym's shifts: start from the one nearest to the custom hours, and keep the custom days
      const cur = adv.raw().filter(b => b.days.length);
      if (cur.length) {
        const st0 = toMin(cur[0].start);
        let best = 0; gs.forEach((x, i) => { if (Math.abs(toMin(x.start) - st0) < Math.abs(toMin(gs[best].start) - st0)) best = i; });
        picked = [best]; days = DAYS.filter(d => cur.some(b => b.days.includes(d)));
      }
    }
    paint();
  });
  paint();
  return {
    el: box,
    value() {
      if (custom) return adv.value();
      // a person who had a shift never loses it by accident: no shift picked is refused, not saved as "no shift"
      if (!picked.length) { if (init.length) throw friendly(t('e_pick_shift')); return []; }
      if (!days.length) throw friendly(t('e_sh_days'));
      return picked.slice().sort((a, b) => toMin(gs[a].start) - toMin(gs[b].start)).map(i => ({ days: DAYS.filter(d => days.includes(d)), start: gs[i].start, end: norm(gs[i].end) }));
    },
  };
}

/**
 * A gym shift that changed its times takes its people along: staff on the old Morning (matched by its old times) are
 * offered the new Morning in one tap, instead of silently keeping the old hours as "custom".
 */
async function moveStaff(before, after) {
  const n = v => (v === '00:00' ? '24:00' : String(v || '').slice(0, 5));
  // the same shift before and after: by its id; a shift saved before ids existed is matched by its place in the list
  const twin = (o, i) => (o.id ? after.find(x => x.id === o.id) : !after[i] || after[i].id && before.some(b => b.id === after[i].id) ? null : after[i]);
  const changed = before.map((o, i) => ({ o, x: twin(o, i) })).filter(c => c.x && (n(c.o.start) !== n(c.x.start) || n(c.o.end) !== n(c.x.end)));
  if (!changed.length) return;
  let list;
  try { const r = await A.staffList(); list = Array.isArray(r) ? r : (r && r.staff) || []; } catch (e) { return; }
  const moves = [];
  for (const s of list) {
    const bl = Array.isArray(s.shift) ? s.shift : [];
    let hit = false;
    const nb = bl.map(b => {
      const c = changed.find(c => n(c.o.start) === n(b.start) && n(c.o.end) === n(b.end));
      if (!c) return b;
      hit = true; return { days: b.days, start: c.x.start, end: n(c.x.end) };
    });
    if (hit) moves.push({ s, nb });
  }
  if (!moves.length) return;
  const names = changed.map(c => shiftName(c.x)).join('، ');
  if (!await confirmSheet(t('hr_move_q', { n: moves.length, s: names }), t('hr_move_h'), t('hr_move_go'))) return;
  let ok = 0;
  for (const { s, nb } of moves) {
    const p = { id: s.id, name: s.name, phone: s.phone || null, role_key: s.role_key, role_label: s.role_label, role_label_ar: s.role_label_ar,
      perms: s.perms || {}, shift: nb, show_to_members: s.show_to_members !== false, gender: s.gender || null, needs_login: s.needs_login !== false, active: s.active !== false };
    try { await A.staffUpsert(p); ok++; } catch (e) { /* the rest still move; this one keeps its old hours and is counted as not moved */ }
  }
  // say exactly what happened: all moved, or how many of them
  toast(ok === moves.length ? t('hr_moved', { n: ok }) : t('hr_moved_part', { n: ok, of: moves.length }));
}
