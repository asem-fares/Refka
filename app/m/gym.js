// Gym tab: who the gym is, its team (gym_staff_public) with role badges, packages and how to pay.
import { t, L } from './i18n.js';
import { h, fill, icon, btn, tag, gate, load, avatar, gymLogo } from './ui.js';
import { S, rf, screens, push, gymName, gid, isMember } from './core.js';
import { fetchHome, pkgCard, copyRow, pkgsFor } from './home.js';

let staffCache = null;          // {gym, rows}: the trainer picker in Train uses it too
export async function staffPublic(force) {
  if (!force && staffCache && staffCache.gym === gid()) return staffCache.rows;
  const rows = (await rf.rpc('gym_staff_public', { p_gym: gid() })) || [];
  staffCache = { gym: gid(), rows };
  return rows;
}
export const roleName = s => L(s.role_label, s.role_label_ar) || '';
export const roleKey = s => String(s.role_key || '').toLowerCase();
// Trainers: by role key when the server gives it, else by the label (owners rename roles, so this is a fallback only).
export const isTrainer = s => s.trains === true || (s.trains == null && roleKey(s) === 'trainer');
const ROLE_CLS = { owner: 'gold', manager: 'gold', trainer: 'g', reception: 'ok', hr: 'warn' };

export function staffRow(s, right) {
  return h('div', { class: 'row staffrow', 'data-staff': s.id || s.staff_id || '', 'data-name': s.name },
    avatar({ user_id: s.id || s.name, name: s.name, avatar: s.avatar }, 46),
    h('span', { class: 'grow' }, h('span', { class: 'nm', style: { display: 'block' } }, s.name),
      roleName(s) ? h('span', { class: 'tags', style: { 'margin-top': '3px' } }, tag(roleName(s), ROLE_CLS[roleKey(s)] || '')) : null),
    right || null);
}

screens.gym = () => ({
  title: gymName(),
  build(scr) {
    const box = h('div', { class: 'col' });
    const team = h('div', { class: 'col', id: 'staff' });
    scr.appendChild(box);
    function paint() {
      const pkgs = pkgsFor(S.gym.packages || []), pay = S.gym.pay || {};
      const kids = [h('section', { class: 'card g center', id: 'gymcard' }, gymLogo(S.gym, 'big'), h('h2', { class: 'big' }, gymName()))];
      kids.push(h('div', { class: 'h2' }, t('teamH')), team);
      kids.push(h('div', { class: 'h2' }, t('pkgs')));
      if (pkgs.length) pkgs.forEach(p => kids.push(pkgCard(p, false, null))); else kids.push(gate(t('noPkgs', { g: gymName() }), 'info'));
      kids.push(h('div', { class: 'h2' }, t('howPay')));
      const ways = [];
      if (pay.instapay && String(pay.instapay).trim()) ways.push(h('div', { class: 'fld' }, h('div', { class: 'lbl' }, t('payInstaL')), copyRow(pay.instapay)));
      if (pay.wallet && String(pay.wallet).trim()) ways.push(h('div', { class: 'fld' }, h('div', { class: 'lbl' }, t('payWalletL')), copyRow(pay.wallet)));
      if (pay.cash === true) ways.push(h('p', null, t('payCashL')));
      kids.push(ways.length ? h('section', { class: 'card', id: 'howpay' }, ways) : gate(t('noPay', { g: gymName() }), 'info'));
      if (isMember() && S.ms.status !== 'pending') kids.push(btn(S.ms && S.ms.package ? t('renew') : t('payFirst'), () => push('renew'), 'wide', { id: 'gymrenew' }));
      fill(box, kids);
      if (isMember() && S.ms.status !== 'active') { fill(team, gate(t('teamLater', { g: gymName() }), 'users')); return; }
      load(team, () => staffPublic(true).catch(e => { if (e && e.code === 'not_member') return null; throw e; }), rows => {
        if (rows === null) return fill(team, gate(t('teamLater', { g: gymName() }), 'users'));
        if (!rows.length) return fill(team, h('div', { class: 'card mu' }, t('teamEmpty')));
        fill(team, h('section', { class: 'card list' }, rows.map(s => staffRow(s, s.trains && roleKey(s) !== 'trainer' ? tag(t('trainsTag'), 'g') : null))));
      });
    }
    if (S.home || !isMember()) paint(); else load(box, fetchHome, paint);
  },
});
