// Staff tab (only when staff_me() returns this gym): my role and shift, clocking in by scanning the desk code,
// and for trainers: my clients, inviting a member, and logging a client's session with the member logger.
import { t, L, fdate, dayLabel, latin } from './i18n.js';
import { h, fill, icon, btn, tag, note, gate, empty, act, load, toast, avatar, openSheet, closeSheet } from './ui.js';
import { S, rf, screens, push, gymName, gid, canTrain } from './core.js';
import { W, historyBlock, bestsBlock, learnLast } from './train.js';
import { loadStaff } from './entry.js';

const pad = s => String(s || '').slice(0, 5);
export function shiftText(shift) {
  const blocks = Array.isArray(shift) ? shift : shift && Array.isArray(shift.days) ? [shift] : [];
  return blocks.filter(b => b && Array.isArray(b.days) && b.days.length).map(b => {
    const ws = S.gym && S.gym.week_start != null ? Number(S.gym.week_start) : 6;   // the gym's first day of the week
    const days = b.days.map(Number).sort((a, c) => ((a - ws + 7) % 7) - ((c - ws + 7) % 7)).map(d => t('d' + d)).join(' · ');
    return { days, time: pad(b.start) + ' ' + t('to') + ' ' + pad(b.end === '24:00' ? '00:00' : b.end) };
  });
}

screens.staff = () => ({
  title: t('tabStaff'),
  build(scr) {
    const box = h('div', { class: 'col' });
    scr.appendChild(box);
    load(box, async () => { S.staff = (await loadStaff()) || S.staff; return S.staff; }, st => {
      if (!st) return fill(box, gate(t('notStaff', { g: gymName() }), 'info'));
      const role = L(st.role_label, st.role_label_ar) || t('staffRole');
      const sh = shiftText(st.shift);
      const kids = [h('section', { class: 'card g', id: 'staffcard' },
        h('div', { class: 'between' }, h('span', { class: 'mu' }, t('myRole')), tag(role)),
        h('h2', { class: 'big' }, st.name || (S.profile && S.profile.name) || ''),
        sh.length ? h('div', { class: 'col shift', id: 'myshift' }, h('span', { class: 'mu' }, t('myShift')), sh.map(b => h('div', { class: 'between' }, h('span', null, b.days), h('b', { class: 'ltr' }, b.time))))
          : h('span', { class: 'mu' }, t('noShift')))];
      // clock status: in_now, and the last action {kind, at}
      const last = st.last || null;
      const inNow = typeof st.in_now === 'boolean' ? st.in_now : null;
      const at = last && last.kind === (inNow ? 'in' : 'out') ? last.at : null;
      kids.push(h('section', { class: 'card', id: 'clockcard' },
        h('div', { class: 'between' }, h('h3', null, t('clockH')),
          inNow == null ? null : tag(inNow ? t('clockedInTag') : t('clockedOutTag'), inNow ? 'ok' : '')),
        inNow != null && at ? h('p', { class: 'mu' }, (inNow ? t('clockedInAt') : t('clockedOutAt')) + ' ' + timeOf(at)) : null,
        h('ol', { class: 'steps' },
          h('li', null, h('span', { class: 'stepn' }, '1'), h('span', { class: 'grow' }, t('clk1')), h('span', { class: 'stepic' }, icon('camera', 20))),
          h('li', null, h('span', { class: 'stepn' }, '2'), h('span', { class: 'grow' }, t('clk2')), h('span', { class: 'stepic' }, icon('qr', 20))),
          h('li', null, h('span', { class: 'stepn' }, '3'), h('span', { class: 'grow' }, t('clk3')), h('span', { class: 'stepic' }, icon('pin', 20)))),
        note(t('clkNote'), 'lock')));
      if (canTrain()) {
        const clients = h('div', { class: 'col', id: 'clients' });
        kids.push(h('div', { class: 'h2' }, t('clientsH'), h('button', { type: 'button', class: 'linkb', id: 'invitebtn', onclick: () => inviteSheet(() => paintClients(clients)) }, icon('plus', 16), t('invite'))), clients);
        paintClients(clients);
      }
      fill(box, kids);
    });
  },
});
function timeOf(at) { const d = new Date(at); return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

function paintClients(box) {
  load(box, async () => (await W.clients()) || [], rows => {
    if (!rows.length) return fill(box, empty(t('clientsEmpty')));
    const person = r => r.member || r.user || r;
    fill(box, rows.map(r => {
      const p = person(r), uid = p.user_id || r.user_id, name = p.name || r.name || '';
      const status = r.status || 'active';
      const asked = status === 'pending' && (r.to_answer === true || r.initiated_by === 'member');
      if (status === 'active') {
        return h('button', { type: 'button', class: 'card client', 'data-client': uid, 'data-name': name, onclick: () => push('client', { user: uid, name, link: r.id || r.link_id }) },
          h('div', { class: 'row' }, avatar({ user_id: uid, name, avatar: p.avatar }, 46),
            h('span', { class: 'grow' }, h('b', { class: 'nm', style: { display: 'block' } }, name), h('span', { class: 'mu' }, r.last_workout ? t('lastW', { d: dayLabel(r.last_workout) }) : t('noWYet'))),
            h('span', { class: 'chev' }, icon('chev'))));
      }
      if (asked) {
        const yes = btn(t('accept'), () => act(yes, async () => { await W.respond(r.id || r.link_id, true); toast(t('clientOnT', { n: name })); paintClients(box); }), 'sm', { 'data-accept': r.id || r.link_id });
        const no = btn(t('decline'), () => act(no, async () => { await W.respond(r.id || r.link_id, false); paintClients(box); }), 'sm sec');
        return h('section', { class: 'card warn', 'data-client-req': uid, 'data-name': name },
          h('div', { class: 'row' }, avatar({ user_id: uid, name, avatar: p.avatar }, 40), h('span', { class: 'grow' }, h('b', { class: 'nm', style: { display: 'block' } }, name), h('span', { class: 'mu' }, t('clientAsks')))),
          h('div', { class: 'btns errhost' }, no, yes));
      }
      return h('section', { class: 'card', 'data-client-wait': uid, 'data-name': name },
        h('div', { class: 'row' }, avatar({ user_id: uid, name, avatar: p.avatar }, 40), h('b', { class: 'grow nm' }, name), tag(t('waitingTag'), 'warn')));
    }));
  });
}

// Invite a member by the member number on his Home screen (trainer_link_invite takes it). The member has to accept.
function inviteSheet(after) {
  openSheet(t('inviteH'), () => {
    const no = h('input', { class: 'in num', type: 'text', inputmode: 'numeric', name: 'memno', maxlength: '7', placeholder: '1042', autocomplete: 'off' });
    no.addEventListener('input', () => { const v = latin(no.value).replace(/[^\d]/g, '').slice(0, 7); if (v !== no.value) no.value = v; });
    const err = h('div', { class: 'err', role: 'alert' });
    const go = btn(t('inviteBtn'), null, 'wide', { type: 'submit', id: 'invitego' });
    const form = h('form', { class: 'col errhost', novalidate: true, onsubmit: ev => {
      ev.preventDefault(); err.textContent = '';
      if (!no.value) { err.textContent = t('e_memno'); no.focus(); return; }
      act(go, async () => { await W.invite(no.value); closeSheet(); toast(t('inviteSentT', { n: '#' + no.value })); after(); },
        { dup: t('e_inviteDup'), not_found: t('e_memnoNone'), bad_input: t('e_memno') });
    } }, h('div', { class: 'fld' }, h('label', { for: 'memno' }, t('memNo')), no, h('div', { class: 'hint' }, t('inviteHint'))), err, go);
    no.id = 'memno';
    return [h('p', { class: 'mu' }, t('inviteP')), form];
  });
}

// A client's log: his best lifts and sessions, and the button to record today's session for him.
screens.client = ({ user, name }) => ({
  title: name || '',
  build(scr) {
    const bestBox = h('div', { class: 'col' }), histBox = h('div', { class: 'col' });
    const logParams = { user, name };
    scr.append(
      btn([icon('plus', 18), t('logClient', { n: String(name || '').split(/\s+/)[0] })], () => push('log', logParams), 'wide big', { id: 'logclient' }),
      h('div', { class: 'h2' }, t('bestsH')), bestBox, h('div', { class: 'h2' }, t('histH')), histBox);
    bestsBlock(bestBox, user);
    historyBlock(histBox, user, { logParams, onData: all => learnLast(all, user), emptyText: t('clientHistEmpty') });
  },
});
