// What the desk shows = the last snapshot + every op the snapshot does not include yet (optimistic).
// An op is "in" the snapshot when it was answered ok before that snapshot was requested.
import { D, todayGym, now, emit, gymTz } from './core.js';
import { kv } from './store.js';
import { gymDay } from './codes.js';
import { latinDigits } from './ui.js';

const reflected = o => o.status === 'done' && D.snap && (o.done_at || 0) <= (D.snap.fetched_at || 0);
const live = o => o.status === 'queued' || (o.status === 'done' && !reflected(o));
export const pendingOps = () => D.ops.filter(live);
const usable = o => o.status !== 'failed' && o.status !== 'dismissed';

// ---------------------------------------------------------------- dates
export function addMonths(iso, n) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}
export function addDays(iso, n) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  const p = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / 864e5);
}
/** Days left until ends (0 = last day today, negative = ended). null without an end date. */
export const daysLeft = ends => (ends ? daysBetween(todayGym(), ends) : null);
export const renewFrom = ends => (!ends || ends < todayGym() ? todayGym() : ends);
/** End date of a package started on `from` (days win over months, like Smart Manager). */
export const endFor = (pk, from) => (pk.days ? addDays(from, pk.days) : addMonths(from, pk.months || 1));

// ---------------------------------------------------------------- packages
const allPk = () => (D.snap && D.snap.packages) || [];
export const kindOf = p => p.kind || 'membership';
export const packages = (kind = 'membership') => allPk().filter(p => p.active !== false && kindOf(p) === kind);
export const packageById = id => allPk().find(p => p.id === id) || null;
export const categories = (kind = 'membership') => [...new Set(packages(kind).map(p => p.category).filter(Boolean))].sort();
export const priceAfter = (price, discount) => Math.max(0, (Number(price) || 0) - (Number(discount) || 0));

// ---------------------------------------------------------------- member details (online, cached)
// desk_member gives what the snapshot leaves out: photo, notes, last visit, birth year. Photos are kept in IndexedDB
// so the card still shows them offline later.
const details = new Map();
let detailsVer = 0;
const pending = new Set();
export async function loadDetail(id, force) {
  if (!D.gym || pending.has(id)) return details.get(id) || null;
  if (!details.has(id)) {
    const ph = await kv.get('ph:' + D.gym.id + ':' + id).catch(() => null);
    if (ph) { details.set(id, Object.assign({}, details.get(id), { photo: ph })); detailsVer++; emit(); }
  }
  if (D.net !== 'online' || (details.get(id) && details.get(id)._full && !force)) return details.get(id) || null;
  pending.add(id);
  try {
    const d = await window.rf.rpc('desk_member', { p_gym: D.gym.id, p_membership_id: id });
    details.set(id, Object.assign({ _full: true }, d));
    if (d && d.photo) kv.set('ph:' + D.gym.id + ':' + id, d.photo).catch(() => {});
    detailsVer++; emit();
    return d;
  } catch (e) { return details.get(id) || null; }
  finally { pending.delete(id); }
}
export const detailOf = id => details.get(id) || null;
/** A photo taken at this desk: shown at once and kept for offline. */
export function keepPhoto(id, photo) {
  details.set(id, Object.assign({}, details.get(id), { photo })); detailsVer++;
  if (D.gym) kv.set('ph:' + D.gym.id + ':' + id, photo).catch(() => {});
  emit();
}

// ---------------------------------------------------------------- members
let cacheKey = '', cache = null;
const opsKey = () => (D.snap ? D.snap.fetched_at : 0) + ':' + D.ops.length + ':' + D.ops.reduce((n, o) => n + (o.status === 'queued' ? 1 : 0) + (o.done_at || 0), 0);
/** Members map with every local op applied. */
export function members() {
  const key = opsKey() + ':' + detailsVer;
  if (key === cacheKey && cache) return cache;
  const map = new Map();
  for (const m of (D.snap && D.snap.members) || []) {
    const d = details.get(m.id), x = Object.assign({ balance_due: 0, guest_passes_left: 0, freeze_days_left: 0, extras_left: {} }, m);
    const lv = D.snap.last_visits && D.snap.last_visits[m.id]; if (lv && (!x.last_checkin || lv > x.last_checkin)) x.last_checkin = lv;
    if (d) { for (const k of ['photo', 'notes', 'last_checkin', 'birth_year', 'birth_date', 'created_at']) if (d[k] != null && x[k] == null) x[k] = d[k]; }
    map.set(m.id, x);
  }
  const today = todayGym();
  for (const o of pendingOps()) {
    if (!usable(o)) continue;
    const a = o.args || {}, m = a.membership_id && map.get(a.membership_id);
    if (!m) continue;
    m._local = true;
    if (o.kind === 'renew') {
      const pk = packageById(a.package_id);
      const from = a.starts && a.starts > renewFrom(m.ends) ? a.starts : renewFrom(m.ends);
      if (pk) {
        m.ends = endFor(pk, from); m.package_id = pk.id; m.visits_left = pk.sessions == null ? null : pk.sessions;
        m.guest_passes_left = pk.guest_passes || 0; m.freeze_days_left = pk.freeze_days || 0;
        if (!m.starts || m.starts > from || (m.ends && from > m.ends)) m.starts = from;
        m.balance_due = (m.balance_due || 0) + Math.max(0, priceAfter(pk.price, a.discount) - (Number(a.amount) || 0));
      }
      if (a.card_code) m.card_code = a.card_code;
    } else if (o.kind === 'checkin') {
      const sameDay = m.last_checkin && gymDay(Date.parse(m.last_checkin)) === gymDay(Date.parse(o.at)) && m._counted !== o.op_id;
      if (m.visits_left != null && m.visits_left > 0 && !sameDay) m.visits_left -= 1;
      if (!m.last_checkin || o.at > m.last_checkin) m.last_checkin = o.at;
    } else if (o.kind === 'freeze') {
      const days = Number(a.days) || 0, from = a.from || today;
      m.frozen_from = from; m.frozen_until = addDays(from, days - 1);
      if (m.ends) m.ends = addDays(m.ends, days);
      m.freeze_days_left = Math.max(0, (m.freeze_days_left || 0) - days);
    } else if (o.kind === 'unfreeze') {
      if (m.frozen_until && m.frozen_until >= today) {
        const back = daysBetween(today > m.frozen_from ? today : m.frozen_from, m.frozen_until) + 1;
        if (m.ends) m.ends = addDays(m.ends, -back);
        m.freeze_days_left = (m.freeze_days_left || 0) + back;
      }
      m.frozen_from = null; m.frozen_until = null;
    } else if (o.kind === 'pay_installment') {
      m.balance_due = Math.max(0, (m.balance_due || 0) - (Number(a.amount) || 0));
    } else if (o.kind === 'pt_sell') {
      const pk = packageById(a.package_id);
      if (pk) m.balance_due = (m.balance_due || 0) + Math.max(0, priceAfter(pk.price, a.discount) - (Number(a.amount) || 0));
    } else if (o.kind === 'refund') {
      if (a.cancel) { m.ends = addDays(today, -1); m.visits_left = m.visits_left == null ? null : 0; }
    } else if (o.kind === 'guest_visit') {
      m.guest_passes_left = Math.max(0, (m.guest_passes_left || 0) - 1);
    } else if (o.kind === 'set_card') {
      m.card_code = a.card_code || null;
    } else if (o.kind === 'set_photo') {
      m.photo = a.photo; m.has_photo = true;
    } else if (o.kind === 'use_extra') {
      const k = a.key, n = Number((m.extras_left || {})[k]) || 0;
      m.extras_left = Object.assign({}, m.extras_left); if (n <= 1) delete m.extras_left[k]; else m.extras_left[k] = n - 1;
    } else if (o.kind === 'set_phone') {
      m.phone = a.phone;
    } else if (o.kind === 'set_ends') {
      m.ends = a.ends;
    }
  }
  cacheKey = key; cache = map;
  return map;
}
export const member = id => members().get(id) || null;

const norm = s => latinDigits(String(s || '')).toLowerCase()
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '').replace(/\s+/g, ' ').trim();
const digitsOf = s => latinDigits(String(s || '')).replace(/\D/g, '');

/** Search by name, card code, phone digits or member number. Best matches first. */
export function search(q, limit = 30) {
  const raw = String(q || '').trim(); if (!raw) return [];
  const n = norm(raw), d = digitsOf(raw), out = [];
  const pd = d.replace(/^0+/, '');
  const allDigits = /^\d+$/.test(latinDigits(raw).replace(/\s/g, ''));
  for (const m of members().values()) {
    let score = 0;
    if (m.card_code && String(m.card_code).toLowerCase() === raw.toLowerCase()) score = 110;
    else if (d && allDigits) {
      if (String(m.member_no) === String(Number(d))) score = 100;
      else if (pd.length >= 4 && digitsOf(m.phone).includes(pd)) score = 60;
    } else {
      const nm = norm(m.name);
      if (nm === n) score = 90; else if (nm.startsWith(n)) score = 70; else if (nm.split(' ').some(w => w.startsWith(n))) score = 55; else if (nm.includes(n)) score = 40;
    }
    if (score) out.push([score, m]);
  }
  out.sort((a, b) => b[0] - a[0] || String(a[1].name).localeCompare(String(b[1].name)));
  return out.slice(0, limit).map(x => x[1]);
}
export const byMemberNo = no => { for (const m of members().values()) if (String(m.member_no) === String(no)) return m; return null; };
export const byCard = code => {
  const c = String(code || '').trim().toLowerCase(); if (!c) return null;
  for (const m of members().values()) if (m.card_code && String(m.card_code).toLowerCase() === c) return m;
  return null;
};
export const isFrozen = m => !!(m && m.frozen_from && m.frozen_until && m.frozen_from <= todayGym() && m.frozen_until >= todayGym());

/** Can this membership come in today?
 * 'ok' | 'ended' | 'none' (no end date) | 'guest' (not confirmed) | 'pending' (identity claim) | 'frozen' | 'novisits' */
export function standing(m) {
  if (!m) return 'none';
  if (m.status === 'guest') return 'guest';
  if (m.status === 'pending') return 'pending';
  if (isFrozen(m)) return 'frozen';
  if (!m.ends) return 'none';
  if (m.ends < todayGym()) return 'ended';
  if (m.visits_left === 0) return 'novisits';
  return 'ok';
}
/** Short status key for lists and filters. */
export function statusKey(m) {
  const s = standing(m);
  if (s === 'ok' || s === 'novisits') return 'active';
  if (s === 'ended' || s === 'none') return m.status === 'listed' && !m.ends ? 'listed' : 'expired';
  return s;
}

// ---------------------------------------------------------------- PT and installments
/** PT subscriptions of a member (or all): snapshot + local sales, with local sessions taken off. */
export function ptSubs(membershipId) {
  const list = ((D.snap && D.snap.pt_subs) || []).map(p => Object.assign({ status: 'active' }, p));
  const byId = new Map(list.map(p => [p.id, p]));
  for (const o of pendingOps()) {
    if (!usable(o)) continue;
    if (o.kind === 'pt_sell') {
      const pk = packageById(o.args.package_id), tr = staffById(o.args.staff_id);
      const s = { id: o.op_id, _local: true, membership_id: o.args.membership_id, staff_id: o.args.staff_id, trainer: tr && tr.name,
        package_id: o.args.package_id, sessions_total: pk && pk.sessions, sessions_left: pk && pk.sessions,
        starts: todayGym(), ends: pk ? endFor(pk, todayGym()) : null, status: 'active' };
      list.push(s); byId.set(s.id, s);
    } else if (o.kind === 'pt_attend') {
      const s = byId.get(o.args.pt_sub_id); if (s && s.sessions_left > 0) { s.sessions_left -= 1; s._local = true; }
    }
  }
  for (const s of list) { if (!s.trainer) { const tr = staffById(s.staff_id); s.trainer = tr ? tr.name : s.trainer_name || ''; } }
  const act = list.filter(s => s.status !== 'cancelled');
  return membershipId ? act.filter(s => s.membership_id === membershipId) : act;
}
/** Open installments (what members still owe), snapshot + local payments. */
export function installments(membershipId) {
  // the snapshot gives what is left of each installment (left); older shapes give amount and paid_amount
  const list = ((D.snap && D.snap.installments) || []).filter(i => !i.paid_at && !i.cancelled_at)
    .map(i => Object.assign({}, i, { amount: i.left != null ? Number(i.left) : Number(i.amount) || 0, paid_amount: i.left != null ? 0 : Number(i.paid_amount) || 0 }));
  const byId = new Map(list.map(i => [i.id, i]));
  for (const o of pendingOps()) {
    if (!usable(o) || o.kind !== 'pay_installment') continue;
    const i = byId.get(o.args.installment_id); if (i) { i.paid_amount += Number(o.args.amount) || 0; i._local = true; }
  }
  const open = list.filter(i => i.paid_amount < i.amount).map(i => Object.assign(i, { left: i.amount - i.paid_amount }));
  open.sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  return membershipId ? open.filter(i => i.membership_id === membershipId) : open;
}
export const dueInstallments = () => installments().filter(i => i.due_date <= todayGym());

// ---------------------------------------------------------------- guest passes and visits
export function guestLog() {
  const out = [], seen = new Set();
  for (const o of D.ops) {
    if (o.kind !== 'guest_visit' || !usable(o)) continue;
    seen.add(o.op_id);
    out.push({ op_id: o.op_id, membership_id: o.args.membership_id, name: o.args.guest_name, phone: o.args.guest_phone, at: o.at, status: o.status });
  }
  for (const g of (D.snap && D.snap.guest_visits) || []) if (!(g.op_id && seen.has(g.op_id))) out.push(Object.assign({ status: 'done' }, g));
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

// ---------------------------------------------------------------- today's check-ins
/** Check-ins of today: this desk's ops + the server's list in the snapshot. */
export function checkinsToday() {
  const day = todayGym(), seen = new Set(), out = [];
  for (const o of D.ops) {
    if (o.kind !== 'checkin' || o.status === 'dismissed' || gymDay(Date.parse(o.at)) !== day) continue;
    seen.add(o.op_id);
    out.push({ op_id: o.op_id, membership_id: o.args.membership_id, at: o.at, status: o.status, code: o.code, expired: !!o.args.expired, local: true });
  }
  for (const c of (D.snap && D.snap.checkins_today) || []) {
    if (c.op_id && seen.has(c.op_id)) continue;
    if (c.at && gymDay(Date.parse(c.at)) !== day) continue;
    out.push({ membership_id: c.membership_id, at: c.at, status: 'done', via: c.via, expired: !!c.expired });
  }
  // desk_snapshot has no list of today's check-ins: the last visit of each member (kept with the snapshot) tells who
  // came in today from other desks, the app or before this sign in. One row per member, at his last check-in.
  if (D.snap && !D.snap.checkins_today && D.snap.last_visits) {
    const here = new Set(out.map(c => c.membership_id));
    for (const [id, at] of Object.entries(D.snap.last_visits)) {
      if (here.has(id) || !at || gymDay(Date.parse(at)) !== day) continue;
      out.push({ membership_id: id, at, status: 'done', server: true });
    }
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}
/** A check-in for this member in the last 3 hours (local or from the server)? */
export function recentCheckin(id) {
  const lim = new Date(now() - 3 * 3600e3).toISOString();
  const local = checkinsToday().find(c => c.membership_id === id && c.at >= lim && c.status !== 'failed');
  if (local) return local;
  const m = member(id);
  return m && m.last_checkin && m.last_checkin >= lim ? { at: m.last_checkin } : null;
}
/** Check-ins per hour of today (gym time), 24 numbers. */
export function hourly() {
  const h = new Array(24).fill(0);
  const fmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: gymTz() });
  const srv = D.snap && D.snap.checkins_hourly, day = todayGym();
  if (Array.isArray(srv) && srv.length === 24 && D.snap.checkins_hourly_day === day) {
    srv.forEach((n, i) => { h[i] += Number(n) || 0; });
    // plus this desk's check-ins the server had not counted when the numbers were fetched
    for (const o of pendingOps()) if (o.kind === 'checkin' && usable(o) && gymDay(Date.parse(o.at)) === day) h[Number(fmt.format(new Date(o.at)))] += 1;
    return h;
  }
  for (const c of checkinsToday()) if (c.status !== 'failed') h[Number(fmt.format(new Date(c.at)))] += 1;
  return h;
}

// ---------------------------------------------------------------- money
const CAT = { renew: 'membership', new_member: 'membership', pt_sell: 'pt', sell_single: 'single', pay_installment: 'installment', refund: 'refund' };
const DIR = { renew: 'in', cash_in: 'in', cash_out: 'out', pt_sell: 'in', sell_single: 'in', pay_installment: 'in', refund: 'out' };
export const incomeGroup = c => (c === 'membership' || c === 'installment' ? 'memberships' : c === 'pt' ? 'pt' : c === 'single' ? 'singles' : 'other');
const opMoney = o => {
  const dir = DIR[o.kind]; if (!dir) return null;
  const amount = Number(o.args.amount) || 0;
  if (!amount && o.kind !== 'renew') return null;
  return { op_id: o.op_id, dir, amount, discount: Number(o.args.discount) || 0, method: o.args.method || 'cash',
    category: CAT[o.kind] || o.args.category, note: o.args.note || o.args.reason || o.args.name, membership_id: o.args.membership_id,
    at: o.at, status: o.status, code: o.code, by: o.by, local: true };
};
/** Today's money rows: server rows from the snapshot + local ops not in it yet. */
export function moneyToday() {
  const day = todayGym(), rows = [], seen = new Set();
  const srv = (D.snap && D.snap.money_today) || [];
  for (const r of srv) {
    if (r.op_id) seen.add(r.op_id);
    rows.push({ id: r.id, op_id: r.op_id, dir: r.dir, amount: Number(r.amount) || 0, discount: Number(r.discount) || 0, method: r.method, category: r.category,
      note: r.note, membership_id: r.membership_id, member: r.member, at: r.at, status: 'done', by: r.by });
  }
  for (const o of D.ops) {
    if (o.status === 'dismissed' || seen.has(o.op_id) || gymDay(Date.parse(o.at)) !== day) continue;
    if (reflected(o) && D.snap && D.snap.money_today) continue;   // the server list already has it
    const r = opMoney(o); if (r) rows.push(r);
  }
  return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
}
/** Totals of a list of money rows. */
export function totalsOf(rows) {
  const t = { in: 0, out: 0, cash_in: 0, cash_out: 0, discounts: 0, refunds: 0, by: { memberships: 0, pt: 0, singles: 0, other: 0 }, outBy: {}, n: 0 };
  for (const r of rows) {
    if (r.status === 'failed') continue;
    t.n++;
    if (r.dir === 'in') { t.in += r.amount; if (r.method === 'cash') t.cash_in += r.amount; t.by[incomeGroup(r.category)] += r.amount; }
    else { t.out += r.amount; if ((r.method || 'cash') === 'cash') t.cash_out += r.amount; if (r.category === 'refund') t.refunds += r.amount; t.outBy[r.category || 'other'] = (t.outBy[r.category || 'other'] || 0) + r.amount; }
    t.discounts += r.discount || 0;
  }
  t.net = t.in - t.out;
  return t;
}
/** Today's totals + the cash that should be in the drawer now (since the last close). */
export function moneyTotals() {
  const t = totalsOf(moneyToday());
  const since = (D.snap && D.snap.cash_since_close) || null;
  let drawer = since ? Number(since.expected) || 0 : t.cash_in - t.cash_out;
  let shiftIn = since ? Number(since.cash_in) || 0 : t.cash_in, shiftOut = since ? Number(since.cash_out) || 0 : t.cash_out;
  for (const o of pendingOps()) {
    if (!usable(o)) continue;
    if (o.kind === 'close_day') { drawer = 0; shiftIn = 0; shiftOut = 0; continue; }
    const r = opMoney(o); if (!r || r.method !== 'cash') continue;
    if (r.dir === 'in') { drawer += r.amount; shiftIn += r.amount; } else { drawer -= r.amount; shiftOut += r.amount; }
  }
  t.drawer = drawer; t.shift_in = shiftIn; t.shift_out = shiftOut;
  return t;
}
export const lastClose = () => {
  const local = D.ops.filter(o => o.kind === 'close_day' && usable(o) && !reflected(o)).slice(-1)[0];
  if (local) return { at: local.at, counted: local.args.counted_cash, expected: local.args.expected_cash, local: true, status: local.status };
  const s = D.snap && D.snap.last_close;
  return s ? { at: s.at, counted: s.counted_cash, expected: s.expected_cash } : null;
};

// ---------------------------------------------------------------- today's counters
// new members are sent at once; the ones added after the last refresh count until the next one
let newSince = [];
export const noteNewMember = () => newSince.push(Date.now());
const unsentNew = () => newSince.filter(t => !D.snap || t > (D.snap.fetched_at || 0)).length;
export function counters() {
  const today = todayGym(), T = (D.snap && D.snap.totals_today) || {};
  const list = checkinsToday().filter(c => c.status !== 'failed' && !c.server);
  const unsent = kind => D.ops.filter(o => o.kind === kind && usable(o) && !reflected(o) && gymDay(Date.parse(o.at)) === today).length;
  const checkins = D.snap && D.snap.checkins_today ? list.length : (Number(T.checkins) || 0) + unsent('checkin');
  const lim = new Date(now() - 2 * 3600e3).toISOString();
  const inGym = T.in_gym_now != null ? Number(T.in_gym_now) + list.filter(c => c.local && c.at >= lim && c.status !== 'failed' && !reflected(D.ops.find(o => o.op_id === c.op_id) || {})).length
    : new Set(list.filter(c => c.at >= lim).map(c => c.membership_id)).size;
  const rows = moneyToday();
  // a new member is one who joined today and paid today: people pasted or imported from the old system are not
  const paidToday = new Set(rows.filter(r => r.membership_id && r.dir === 'in').map(r => r.membership_id));
  let joined = 0; for (const m of members().values()) if (m.created_at && gymDay(Date.parse(m.created_at)) === today && paidToday.has(m.id)) joined++;
  const renewals = (T.renewals != null ? Number(T.renewals) : rows.filter(r => r.category === 'membership' && !r.local && r.dir === 'in').length) + unsent('renew');
  return { checkins, inGym, joined: joined + unsentNew(), renewals, cashIn: totalsOf(rows).cash_in };
}

// ---------------------------------------------------------------- staff
export const staffById = id => ((D.snap && D.snap.staff) || []).find(s => s.id === id) || null;
export const trainers = () => ((D.snap && D.snap.staff) || []).filter(s => s.role_key === 'trainer' || (s.perms && s.perms.train) || s.trains);
/** Staff with their in/out state: snapshot + local marks. */
export function staffList() {
  const list = ((D.snap && D.snap.staff) || []).map(s => Object.assign({}, s, { in: false, since: null }));
  const byId = new Map(list.map(s => [s.id, s]));
  for (const a of (D.snap && D.snap.attendance_today) || []) {
    const s = byId.get(a.staff_id); if (s) { s.in = !!a.in_now; s.since = a.since || null; }
  }
  for (const o of pendingOps()) {
    if (o.kind !== 'staff_mark' || !usable(o)) continue;
    const s = byId.get(o.args.staff_id); if (s) { s.in = o.args.kind === 'in'; s.since = o.at; s._local = true; }
  }
  return list;
}

// ---------------------------------------------------------------- insights
export function expiringSoon(days = 7) {
  const today = todayGym(), lim = addDays(today, days);
  return [...members().values()].filter(m => m.ends && m.ends >= today && m.ends <= lim && m.status !== 'guest').sort((a, b) => (a.ends < b.ends ? -1 : 1));
}
/** Active members with no check-in for `days` days (needs last_checkin in the snapshot). */
export function stoppedComing(days = 14) {
  const lim = new Date(now() - days * 864e5).toISOString();
  if (!(D.snap && D.snap.last_visits_ok)) return null;   // unknown until the desk has been online once
  return [...members().values()].filter(m => standing(m) === 'ok' && (m.last_checkin ? m.last_checkin < lim : m.starts && m.starts < lim.slice(0, 10)))
    .sort((a, b) => String(a.last_checkin || '').localeCompare(String(b.last_checkin || '')));
}
export function birthdaysToday() {
  const md = todayGym().slice(5);
  return [...members().values()].filter(m => m.birth_date && String(m.birth_date).slice(5, 10) === md);
}
