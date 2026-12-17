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
      const hrs = hoursCard(S.gym);
      if (hrs) kids.push(h('div', { class: 'h2' }, t('hoursH')), hrs);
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

// ---------- v1.4: the gym's opening hours and women-only hours (set by the owner, shown as he set them)
const tmin = v => { const [a, b] = String(v || '').split(':').map(Number); return a * 60 + (b || 0); };
function clockOf(v) {
  const m = tmin(v);
  if (m === 0 || m === 1440) return t('hMid');
  if (m === 720) return t('hNoon');
  const hh = Math.floor(m / 60), h12 = ((hh + 11) % 12) + 1;
  return h12 + ':' + String(m % 60).padStart(2, '0') + ' ' + (hh < 12 ? t('hAm') : t('hPm'));
}
function daysOf(days, start) {
  if (days.length === 7) return t('hEvery');
  const s = Number.isInteger(start) ? start : 6;
  return [0, 1, 2, 3, 4, 5, 6].map(i => (s + i) % 7).filter(d => days.includes(d)).map(d => t('wd' + d)).join(t('hSep'));
}
const lineOf = (b, ws) => (tmin(b.start) === 0 && (b.end === '24:00' || b.end === '00:00')
  ? daysOf(b.days || [], ws) + ': ' + t('h24') : t('hLine', { d: daysOf(b.days || [], ws), a: clockOf(b.start), b: clockOf(b.end) }));
/** "now" in the gym's time zone: weekday 0-6 and minutes since midnight. */
function gymNow(tz) {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz || 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const g = k => (p.find(x => x.type === k) || {}).value;
    return { d: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), m: Number(g('hour')) * 60 + Number(g('minute')) };
  } catch (e) { return null; }
}
function inBlocks(blocks, now) {
  if (!now) return false;
  return (blocks || []).some(b => {
    const s = tmin(b.start); let e = tmin(b.end === '00:00' ? '24:00' : b.end);
    if (e > s) return (b.days || []).includes(now.d) && now.m >= s && now.m < e;
    // past midnight: the evening of a listed day, or the early hours after it
    return ((b.days || []).includes(now.d) && now.m >= s) || ((b.days || []).includes((now.d + 6) % 7) && now.m < e);
  });
}
function hoursCard(gym) {
  const info = (gym && gym.info) || {};
  const hours = Array.isArray(info.hours) ? info.hours : [], women = Array.isArray(info.women_hours) ? info.women_hours : [];
  if (!hours.length && !women.length && !info.audience) return null;
  const ws = Number.isInteger(Number(gym.week_start)) ? Number(gym.week_start) : 6, now = gymNow(gym.timezone);
  const open = hours.length ? inBlocks(hours, now) : null, wNow = info.audience === 'mixed' && inBlocks(women, now);
  const rows = [];
  if (open !== null) rows.push(h('div', { class: 'row' }, tag(wNow ? t('hWomenNow') : open ? t('hOpenNow') : t('hClosedNow'), open ? 'g' : '')));
  if (info.audience === 'women') rows.push(h('p', null, t('allWomen')));
  if (info.audience === 'men') rows.push(h('p', null, t('allMen')));
  hours.forEach(b => rows.push(h('p', { class: 'hline' }, lineOf(b, ws))));
  if (info.audience === 'mixed' && women.length) {
    rows.push(h('div', { class: 'lbl' }, t('womenH')));
    women.forEach(b => rows.push(h('p', { class: 'hline' }, lineOf(b, ws))));
  }
  return h('section', { class: 'card', id: 'gymhours' }, rows);
}
