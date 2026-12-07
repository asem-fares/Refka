// Train tab: log a workout fast on the gym floor, history, best lifts, and the trainer link.
// The same logger records a client's session for a trainer (workout_save with the client's user id).
import { t, L, fdate, dayLabel, localISO, latin, count } from './i18n.js';
import { h, fill, icon, btn, tag, note, gate, empty, act, load, toast, avatar, openSheet, closeSheet, confirmSheet, showErr, clearErr } from './ui.js';
import { S, rf, screens, push, back, render, gymName, gid } from './core.js';
import { PARTS, EXERCISES, exName, exKind, exInfo, partName, searchEx } from './exercises.js';
import { staffPublic, isTrainer, staffRow, roleName } from './gym.js';
import { fetchHome } from './home.js';

/* ---------- server calls (contract v1.1 section 6) ---------- */
export const W = {
  save: (p) => rf.rpc('workout_save', { p_gym: gid(), p }),
  list: (user, before) => rf.rpc('workouts_list', { p_gym: gid(), p_user: user || null, p_before: before || null }),
  bests: user => rf.rpc('exercise_bests', { p_gym: gid(), p_user: user || null }),
  links: async () => ((await fetchHome()) || {}).trainer_links || [],
  request: staffId => rf.rpc('trainer_link_request', { p_gym: gid(), p_staff_id: staffId }),
  invite: userId => rf.rpc('trainer_link_invite', { p_gym: gid(), p_member_user: userId }),
  respond: (id, ok) => rf.rpc('trainer_link_respond', { p_id: id, p_accept: ok }),
  end: id => rf.rpc('trainer_link_respond', { p_id: id, p_accept: false }),   // ends an active link or withdraws a request
  clients: () => rf.rpc('trainer_clients', { p_gym: gid() }),
};

/* ---------- formatting ---------- */
const num = v => { const n = Number(latin(v)); return Number.isFinite(n) ? n : 0; };
const kgText = v => { const n = num(v); return (Math.round(n * 100) / 100).toString(); };
export function setText(ex, s) {
  const k = exKind(ex);
  if (k === 't') return t('minN', { n: kgText(s.reps) });
  if (!num(s.kg)) return t('repsN', { n: kgText(s.reps) });
  return t('kgReps', { kg: kgText(s.kg), r: kgText(s.reps) });
}
const setsOf = w => (w.items || []).reduce((a, it) => a + ((it.sets || []).length), 0);
function workoutLine(w) {
  const names = (w.items || []).map(it => exName(it.exercise));
  return names.slice(0, 3).join(' · ') + (names.length > 3 ? ' ' + t('plusN', { n: names.length - 3 }) : '');
}
const byTrainer = w => w.by_staff_id || (w.logged_by && w.logged_by.name) || (w.by && w.by.name);
const byName = w => (w.logged_by && w.logged_by.name) || (w.by && w.by.name) || w.by_name || '';

/* ---------- history + bests blocks (member and trainer views share them) ---------- */
export function historyBlock(box, user, opts = {}) {
  let before = null, all = [];
  const list = h('div', { class: 'col', id: 'history' });
  const more = h('div', { class: 'errhost' });
  fill(box, list, more);
  const paintRows = rows => {
    for (const w of rows) {
      const tr = byTrainer(w);
      list.appendChild(h('button', { type: 'button', class: 'card wk', 'data-workout': w.id, onclick: () => openWorkout(w, opts) },
        h('div', { class: 'between' }, h('b', null, w.title || dayLabel(w.day)), h('span', { class: 'mu' }, w.title ? dayLabel(w.day) : '')),
        h('span', { class: 'mu wrapany' }, workoutLine(w)),
        h('div', { class: 'tags' }, tag(count('ex', (w.items || []).length)), tag(count('set', setsOf(w))), tr ? tag(t('byCoach', { n: byName(w) || t('coach') }), 'g') : null)));
    }
  };
  const page = async () => {
    const rows = (await W.list(user, before)) || [];
    all = all.concat(rows);
    if (opts.onData) opts.onData(all);
    if (rows.length) before = rows[rows.length - 1].day;
    return rows;
  };
  load(list, () => page().catch(e => { if (e && e.code === 'not_member') return null; throw e; }), rows => {
    if (rows === null) return fill(list, gate(t('trainLater', { g: gymName() }), 'lock'));
    if (!rows.length) return fill(list, empty(opts.emptyText || t('histEmpty')));
    paintRows(rows);
    if (rows.length >= 30) {
      const b = btn(t('more'), () => act(b, async () => { const r = await page(); paintRows(r); if (r.length < 30) b.remove(); }), 'sec wide');
      more.appendChild(b);
    }
  });
}
export function bestsBlock(box, user) {
  load(box, () => W.bests(user).catch(e => { if (e && e.code === 'not_member') return null; throw e; }), rows => {
    if (rows === null) return fill(box);
    rows = (rows || []).filter(r => r && r.exercise);
    if (!rows.length) return fill(box, empty(t('bestsEmpty')));
    fill(box, h('section', { class: 'card list', id: 'bests' }, rows.map(r =>
      h('div', { class: 'row best', 'data-ex': r.exercise },
        h('span', { class: 'ic gold' }, icon('trophy', 16)),
        h('span', { class: 'grow' }, h('b', { class: 'nm', style: { display: 'block' } }, exName(r.exercise)), r.day ? h('span', { class: 'mu' }, fdate(r.day)) : null),
        h('b', { class: 'bestv' }, setText(r.exercise, { kg: r.kg != null ? r.kg : r.best_kg, reps: r.reps != null ? r.reps : r.best_reps }))))));
  });
}
function openWorkout(w, opts) {
  openSheet(w.title || dayLabel(w.day), () => [
    h('div', { class: 'between' }, h('span', { class: 'mu' }, fdate(w.day)), byTrainer(w) ? tag(t('byCoach', { n: byName(w) || t('coach') }), 'g') : null),
    (w.items || []).map(it => h('div', { class: 'card wkd' }, h('b', null, exName(it.exercise)),
      h('div', { class: 'tags' }, (it.sets || []).map(s => tag(setText(it.exercise, s), s.done === false ? '' : 'g'))))),
    w.note ? h('p', { class: 'wrapany mu', dir: 'auto' }, w.note) : null,
    opts.canCopy !== false ? btn([icon('copy2', 16), t('copyToday')], () => { closeSheet(); push('log', { ...(opts.logParams || {}), copy: w }); }, 'sec wide', { id: 'copyw' }) : null,
  ]);
}

/* ---------- Train tab ---------- */
screens.train = () => ({
  title: t('tabTrain'),
  build(scr) {
    if (!S.ms || S.ms.status !== 'active') return void scr.appendChild(gate(t('trainLater', { g: gymName() }), 'lock'));
    const startBox = h('div', { class: 'col' });
    const linkBox = h('div', { class: 'col', id: 'trainerbox' });
    const bestBox = h('div', { class: 'col' });
    const histBox = h('div', { class: 'col' });
    let last = null;
    const start = btn([icon('plus', 18), t('logNew')], () => push('log', {}), 'wide big', { id: 'logbtn' });
    const copy = btn([icon('copy2', 16), t('copyLast')], () => last && push('log', { copy: last }), 'sec wide', { id: 'copylast', disabled: true });
    fill(startBox, h('section', { class: 'card trainhero' }, h('h2', { class: 'big' }, t('trainH')), h('p', { class: 'mu' }, t('trainP')), start, copy));
    scr.append(startBox, linkBox, h('div', { class: 'h2' }, t('bestsH')), bestBox, h('div', { class: 'h2' }, t('histH')), histBox);
    paintLinks(linkBox);
    bestsBlock(bestBox, null);
    historyBlock(histBox, null, { onData: all => { last = all[0] || null; copy.disabled = !last; learnLast(all, null); } });
  },
});

/* ---------- trainer link, member side ---------- */
function paintLinks(box) {
  load(box, async () => ((await W.links()) || []), links => {
    const active = links.find(l => l.status === 'active');
    const inv = links.filter(l => l.status === 'pending' && (l.to_answer === true || l.initiated_by === 'staff'));
    const mine = links.filter(l => l.status === 'pending' && !inv.includes(l));
    const kids = [];
    const coachOf = l => ({ id: l.staff_id, name: l.name, role_label: l.role_label, role_label_ar: l.role_label_ar, avatar: l.avatar });
    for (const l of inv) {
      const c = coachOf(l);
      const yes = btn(t('accept'), () => act(yes, async () => { await W.respond(l.id, true); toast(t('linkOnT', { n: c.name })); paintLinks(box); }), 'sm', { 'data-accept': l.id });
      const no = btn(t('decline'), () => act(no, async () => { await W.respond(l.id, false); toast(t('declinedT')); paintLinks(box); }), 'sm sec', { 'data-decline': l.id });
      kids.push(h('section', { class: 'card warn', 'data-invite': l.id }, h('h3', null, t('invH', { n: c.name })), h('p', { class: 'mu' }, t('invP')), h('div', { class: 'btns errhost' }, no, yes)));
    }
    if (active) {
      const c = coachOf(active);
      const end = btn(t('linkEnd'), () => confirmSheet({ title: t('linkEndH', { n: c.name }), text: t('linkEndP', { n: c.name }), yes: t('linkEndDo'), danger: true,
        run: async () => { await W.end(active.id); toast(t('linkEndedT')); paintLinks(box); } }), 'danger sm', { id: 'linkend' });
      kids.push(h('section', { class: 'card okb', id: 'linkactive', 'data-link': active.id }, staffRow(c), h('p', { class: 'mu' }, t('linkOnP', { n: c.name })), end));
    } else if (mine.length) {
      const l = mine[0], c = coachOf(l);
      const cancel = btn(t('cancelReq'), () => act(cancel, async () => { await W.end(l.id); paintLinks(box); }), 'sec sm', { id: 'linkcancel' });
      kids.push(h('section', { class: 'card', id: 'linkwait', 'data-link': l.id }, staffRow(c, tag(t('waitingTag'), 'warn')), h('p', { class: 'mu' }, t('linkWaitP', { n: c.name })), h('div', { class: 'errhost' }, cancel)));
    } else if (!inv.length) {
      kids.push(h('button', { type: 'button', class: 'card linkask', id: 'linkask', onclick: () => pickTrainer(box) },
        h('div', { class: 'row' }, h('span', { class: 'bigic sm' }, icon('users', 22)), h('span', { class: 'grow' }, h('b', { style: { display: 'block' } }, t('linkAsk')), h('span', { class: 'mu' }, t('linkAskP'))), h('span', { class: 'chev' }, icon('chev')))));
    }
    fill(box, kids);
  });
}
function pickTrainer(linkBox) {
  openSheet(t('pickTrainer'), sheet => {
    const list = h('div', { class: 'col', id: 'trainers' });
    load(list, () => staffPublic(false), rows => {
      const tr = rows.filter(isTrainer);
      if (!tr.length) return fill(list, gate(t('noTrainers', { g: gymName() }), 'info'));
      fill(list, tr.map(s => {
        const ask = btn(t('linkAskBtn'), () => act(ask, async () => {
          await W.request(s.id || s.staff_id);
          closeSheet(); toast(t('linkSentT', { n: s.name })); paintLinks(linkBox);
        }), 'sm', { 'data-ask': s.id || s.staff_id });
        return h('div', { class: 'card errhost' }, staffRow(s, ask));
      }));
    });
    return [h('p', { class: 'mu' }, t('pickTrainerP')), list];
  });
}

/* ---------- the logger ---------- */
const DKEY = 'rf_draft_';
const draftKey = user => DKEY + (S.gym ? S.gym.id : '') + '_' + (user || 'me');
function readDraft(user) { try { const s = localStorage.getItem(draftKey(user)); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
function writeDraft(user, d) { try { localStorage.setItem(draftKey(user), JSON.stringify(d)); } catch (e) { /* full or private: the draft lives in memory only */ } }
function dropDraft(user) { try { localStorage.removeItem(draftKey(user)); } catch (e) { /* ignore */ } }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function stepper(label, value, step, max, onChange, cls) {
  const inp = h('input', { class: 'in num stepin', type: 'text', inputmode: 'decimal', value: kgText(value), 'aria-label': label, autocomplete: 'off' });
  const grain = Number.isInteger(step) ? 1 : 0.25;     // kg go in quarter kilos (1.25 kg plates), reps and minutes whole
  const set = v => { v = clamp(Math.round(num(v) / grain) * grain, 0, max); inp.value = kgText(v); onChange(v); };
  inp.addEventListener('change', () => set(inp.value.replace(',', '.')));
  inp.addEventListener('focus', () => inp.select());
  return h('div', { class: 'step ' + (cls || '') },
    h('button', { type: 'button', class: 'sb', 'aria-label': label + ' ' + t('less'), onclick: () => set(num(inp.value) - step) }, icon('minus', 18)),
    inp,
    h('button', { type: 'button', class: 'sb', 'aria-label': label + ' ' + t('more2'), onclick: () => set(num(inp.value) + step) }, icon('plus', 18)));
}

screens.log = (params) => ({
  title: params.user ? t('logFor', { n: params.name || '' }) : t('logH'),
  scrClass: 'logscr',
  build(scr) {
    const user = params.user || null;
    let d = null;
    if (params.copy) {
      d = { title: params.copy.title || '', note: '', items: (params.copy.items || []).map(it => ({ exercise: it.exercise, sets: (it.sets || []).map(s => ({ kg: num(s.kg), reps: num(s.reps), done: false })) })) };
    } else d = readDraft(user) || { title: '', note: '', items: [] };
    d.day = localISO(new Date());
    const save = () => writeDraft(user, d);
    save();
    const list = h('div', { class: 'col', id: 'logitems' });
    const title = h('input', { class: 'in', type: 'text', name: 'title', maxlength: '60', placeholder: t('wTitlePh'), value: d.title || '' });
    title.addEventListener('input', () => { d.title = title.value; save(); });
    const noteIn = h('textarea', { class: 'in', rows: '2', name: 'note', maxlength: '500', placeholder: t('wNotePh') }); noteIn.value = d.note || '';
    noteIn.addEventListener('input', () => { d.note = noteIn.value; save(); });
    const err = h('div', { class: 'err', role: 'alert', id: 'logerr' });

    function paint() {
      if (!d.items.length) return fill(list, h('div', { class: 'card center mu', id: 'logempty' }, icon('dumbbell', 28), t('logEmpty')));
      fill(list, d.items.map((it, i) => exCard(it, i)));
    }
    function exCard(it, i) {
      const kind = exKind(it.exercise);
      const rows = h('div', { class: 'col sets' });
      const paintSets = () => fill(rows,
        h('div', { class: 'sethead' }, h('span', null, t('setL')), kind === 't' ? null : h('span', null, t('kgL')), h('span', null, kind === 't' ? t('minL') : t('repsL'))),
        it.sets.map((s, k) => h('div', { class: 'setrow' + (kind === 't' ? ' t' : ''), 'data-set': k },
          h('button', { type: 'button', class: 'setn' + (s.done ? ' on' : ''), 'aria-pressed': s.done ? 'true' : 'false', 'aria-label': t('setDone', { n: k + 1 }), onclick: ev => { s.done = !s.done; ev.currentTarget.classList.toggle('on', s.done); ev.currentTarget.setAttribute('aria-pressed', s.done ? 'true' : 'false'); save(); } },
            s.done ? icon('check', 18) : String(k + 1)),
          kind === 't' ? null : stepper(t('kgL'), s.kg, 2.5, 500, v => { s.kg = v; save(); }, 'kg'),
          stepper(kind === 't' ? t('minL') : t('repsL'), s.reps, 1, kind === 't' ? 300 : 100, v => { s.reps = v; save(); }, 'reps'))));
      paintSets();
      const addSet = btn([icon('plus', 16), t('addSet')], () => {
        const p = it.sets[it.sets.length - 1] || defaultSet(it.exercise, user);
        it.sets.push({ kg: p.kg, reps: p.reps, done: false }); save(); paintSets();
      }, 'sec sm', { 'data-addset': i });
      const rmSet = btn([icon('minus', 16), t('rmSet')], () => { if (it.sets.length) { it.sets.pop(); save(); paintSets(); } }, 'ghost sm');
      const rmEx = h('button', { type: 'button', class: 'ib', 'aria-label': t('rmEx', { n: exName(it.exercise) }), onclick: () => { d.items.splice(i, 1); save(); paint(); } }, icon('trash', 18));
      const info = exInfo(it.exercise);
      return h('section', { class: 'card excard', 'data-ex': it.exercise },
        h('div', { class: 'row' }, h('div', { class: 'grow' }, h('h3', null, exName(it.exercise)), info ? h('span', { class: 'mu' }, partName(info[1])) : null), rmEx),
        rows, h('div', { class: 'btns' }, rmSet, addSet));
    }
    function addExercise(key) {
      if (!d.items.some(x => x.exercise === key)) d.items.push({ exercise: key, sets: [defaultSet(key, user)] });
      save(); paint();
      requestAnimationFrame(() => { const c = list.querySelector(`[data-ex="${CSS.escape(key)}"]`); if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
    }
    const addBtn = btn([icon('plus', 18), t('addEx')], () => pickExercise(addExercise), 'sec wide', { id: 'addex' });
    const doSave = btn(t('saveW'), null, 'wide', { id: 'savew' });
    doSave.addEventListener('click', () => {
      err.textContent = '';
      // ticking sets is optional: when nothing was ticked, every set counts as done (and as a best lift)
      const ticked = d.items.some(it => it.sets.some(x => x.done === true));
      const items = d.items.map(it => ({ exercise: it.exercise, sets: it.sets.filter(x => num(x.reps) > 0 || num(x.kg) > 0).map(x => ({ kg: num(x.kg), reps: num(x.reps), done: ticked ? x.done === true : true })) })).filter(it => it.sets.length);
      if (!items.length) { err.textContent = t('e_log'); return; }
      act(doSave, async () => {
        const p = { day: d.day, title: (d.title || '').trim() || null, note: (d.note || '').trim() || null, items };
        if (user) p.user_id = user;
        await W.save(p);
        dropDraft(user); toast(user ? t('savedFor', { n: params.name || '' }) : t('savedW')); back();
      }, { consent_needed: t('e_consent'), not_allowed: t('e_consent') });
    });
    paint();
    scr.append(h('div', { class: 'row logtop' }, h('span', { class: 'tag g' }, icon('cal', 14), dayLabel(d.day)), d.items.length && !params.copy ? h('button', { type: 'button', class: 'linkb', id: 'clearlog', onclick: () => { d.items = []; d.title = ''; title.value = ''; save(); paint(); } }, t('clearLog')) : null),
      field2(t('wTitle'), title), list, addBtn, field2(t('wNote'), noteIn));
    this.footer.appendChild(h('div', { class: 'errhost' }, err, doSave));
  },
  footer: h('div', { class: 'logfoot' }),
});
const field2 = (lab, el) => { const id = 'f' + Math.random().toString(36).slice(2, 8); el.id = id; return h('div', { class: 'fld' }, h('label', { for: id }, lab), el); };
const lastUsed = {};
function defaultSet(key, user) {
  const k = exKind(key), u = lastUsed[(user || 'me') + ':' + key];
  if (u) return { ...u, done: false };
  return k === 't' ? { kg: 0, reps: 10, done: false } : k === 'b' ? { kg: 0, reps: 10, done: false } : { kg: 20, reps: 10, done: false };
}

function pickExercise(onPick) {
  openSheet(t('addEx'), sheet => {
    sheet.classList.add('tall');
    const q = h('input', { class: 'in', type: 'search', name: 'exq', placeholder: t('exSearch'), autocomplete: 'off', enterkeyhint: 'search' });
    let part = null;
    const parts = h('div', { class: 'chips', role: 'group', id: 'exparts' });
    const paintParts = () => fill(parts, [[null, t('allParts')], ...PARTS.map(p => [p[0], partName(p[0])])].map(([k, lab]) =>
      h('button', { type: 'button', class: 'ch' + (part === k ? ' on' : ''), 'aria-pressed': part === k ? 'true' : 'false', 'data-part': k || 'all', onclick: () => { part = k; paintParts(); paint(); } }, lab)));
    const list = h('div', { class: 'col exlist', id: 'exlist' });
    const pick = key => { closeSheet(); onPick(key); };
    function paint() {
      const qs = q.value.trim();
      const hits = searchEx(qs).filter(e => !part || e[1] === part);
      const kids = [];
      for (const p of PARTS) {
        const g = hits.filter(e => e[1] === p[0]);
        if (!g.length) continue;
        kids.push(h('div', { class: 'h2' }, partName(p[0])));
        kids.push(h('div', { class: 'card list' }, g.map(e => h('button', { type: 'button', class: 'li exli', 'data-key': e[0], onclick: () => pick(e[0]) }, h('b', { class: 'grow' }, exName(e[0])), h('span', { class: 'ic' }, icon('plus', 16))))));
      }
      if (qs && !hits.some(e => exName(e[0]).toLowerCase() === qs.toLowerCase())) {
        kids.push(btn([icon('plus', 16), t('addOwn', { n: qs })], () => pick(qs.slice(0, 60)), 'ghost wide', { id: 'addown' }));
      }
      if (!kids.length) kids.push(empty(t('exNone')));
      fill(list, kids);
    }
    q.addEventListener('input', paint);
    paintParts(); paint();
    setTimeout(() => { if (matchMedia('(pointer: fine)').matches) q.focus(); }, 50);
    return [q, parts, list];
  });
}

// keep the last kg/reps per exercise so a new set starts where the member left off
export function learnLast(workouts, user) {
  for (const w of (workouts || []).slice().reverse()) for (const it of (w.items || [])) {
    const s = (it.sets || [])[(it.sets || []).length - 1];
    if (s) lastUsed[(user || 'me') + ':' + it.exercise] = { kg: num(s.kg), reps: num(s.reps) };
  }
}
export { L, roleName, avatar, note };
