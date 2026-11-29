// What the desk shows = the last snapshot + every op the snapshot does not include yet (optimistic).
// An op is "in" the snapshot when it was answered ok before that snapshot was requested.
import { D, todayCairo, now } from './core.js';
import { cairoDay } from './codes.js';
import { latinDigits } from './ui.js';

const reflected = o => o.status === 'done' && D.snap && (o.done_at || 0) <= (D.snap.fetched_at || 0);
const live = o => o.status === 'queued' || (o.status === 'done' && !reflected(o));
export const pendingOps = () => D.ops.filter(live);

export function addMonths(iso, n) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  const p = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / 864e5);
}
/** Days left until ends (0 = last day today, negative = ended). null without an end date. */
export const daysLeft = ends => (ends ? daysBetween(todayCairo(), ends) : null);
export const renewFrom = ends => (!ends || ends < todayCairo() ? todayCairo() : ends);

export const packages = () => ((D.snap && D.snap.packages) || []).filter(p => p.active !== false);
export const packageById = id => ((D.snap && D.snap.packages) || []).find(p => p.id === id) || null;

let cacheKey = '', cache = null;
/** Members map with local renewals and check-ins applied. */
export function members() {
  const key = (D.snap ? D.snap.fetched_at : 0) + ':' + D.ops.length + ':' + D.ops.reduce((n, o) => n + (o.status === 'queued' ? 1 : 0) + (o.done_at || 0), 0);
  if (key === cacheKey && cache) return cache;
  const map = new Map();
  for (const m of (D.snap && D.snap.members) || []) map.set(m.id, Object.assign({}, m));
  for (const o of pendingOps()) {
    const m = o.args && map.get(o.args.membership_id);
    if (!m) continue;
    if (o.kind === 'renew') {
      const pk = packageById(o.args.package_id);
      const from = o.args.starts && o.args.starts > renewFrom(m.ends) ? o.args.starts : renewFrom(m.ends);
      if (pk) { m.ends = addMonths(from, pk.months); m.package_id = pk.id; }
      m._local = true;
    } else if (o.kind === 'checkin') {
      if (!m.last_checkin || o.at > m.last_checkin) m.last_checkin = o.at;
    } else if (o.kind === 'set_ends') {
      m.ends = o.args.ends; m._local = true;
    }
  }
  cacheKey = key; cache = map;
  return map;
}
export const member = id => members().get(id) || null;

const norm = s => latinDigits(String(s || '')).toLowerCase()
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ً-ْـ]/g, '').replace(/\s+/g, ' ').trim();
const digitsOf = s => latinDigits(String(s || '')).replace(/\D/g, '');

/** Search by name, phone digits or member number. Best matches first. */
export function search(q, limit = 30) {
  const raw = String(q || '').trim(); if (!raw) return [];
  const n = norm(raw), d = digitsOf(raw), out = [];
  const pd = d.replace(/^0+/, '');
  for (const m of members().values()) {
    let score = 0;
    if (d && /^\d+$/.test(latinDigits(raw).replace(/\s/g, ''))) {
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

/** Can this membership come in today? 'ok' | 'ended' | 'none' (no end date) | 'guest' (not confirmed) | 'pending' (identity claim) */
export function standing(m) {
  if (!m) return 'none';
  if (m.status === 'guest') return 'guest';
  if (m.status === 'pending') return 'pending';
  if (!m.ends) return 'none';
  return m.ends >= todayCairo() ? 'ok' : 'ended';
}

// ---------------------------------------------------------------- today's check-ins
/** Check-ins made today at this desk (and in the snapshot, when the server lists them). */
export function checkinsToday() {
  const day = todayCairo(), seen = new Set(), out = [];
  for (const o of D.ops) {
    if (o.kind !== 'checkin' || o.status === 'dismissed' || cairoDay(Date.parse(o.at)) !== day) continue;
    seen.add(o.op_id);
    out.push({ op_id: o.op_id, membership_id: o.args.membership_id, at: o.at, status: o.status, code: o.code, expired: !!o.args.expired, local: true });
  }
  for (const c of (D.snap && D.snap.checkins_today) || []) {
    if (c.op_id && seen.has(c.op_id)) continue;
    out.push({ membership_id: c.membership_id, at: c.at, status: 'done', via: c.via });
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

// ---------------------------------------------------------------- money
const MONEY_KINDS = { renew: 'in', cash_in: 'in', cash_out: 'out' };
/** Today's money rows: server rows from the snapshot + local ops not in it yet. */
export function moneyToday() {
  const day = todayCairo(), rows = [], seen = new Set();
  const T = (D.snap && D.snap.totals_today) || {};
  for (const r of T.rows || D.snap?.money_today || []) {
    if (r.op_id) seen.add(r.op_id);
    rows.push({ id: r.id, op_id: r.op_id, dir: r.dir, amount: Number(r.amount) || 0, method: r.method, category: r.category, note: r.note,
      membership_id: r.membership_id, at: r.at, status: 'done', by: r.by || r.staff_name });
  }
  for (const o of D.ops) {
    const dir = MONEY_KINDS[o.kind];
    if (!dir || o.status === 'dismissed' || seen.has(o.op_id) || cairoDay(Date.parse(o.at)) !== day) continue;
    if (reflected(o) && (T.rows || D.snap?.money_today)) continue;   // the server list already has it
    rows.push({ op_id: o.op_id, dir, amount: Number(o.args.amount) || 0, method: o.kind === 'cash_out' ? (o.args.method || 'cash') : o.args.method,
      category: o.kind === 'renew' ? 'membership' : o.args.category, note: o.args.note, membership_id: o.args.membership_id,
      at: o.at, status: o.status, code: o.code, by: o.by, local: true });
  }
  return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
}
/**
 * Totals for today and the cash that should be in the drawer now.
 * Server totals (snapshot) + local ops not in the snapshot yet. A local close resets the drawer.
 */
export function moneyTotals() {
  const T = (D.snap && D.snap.totals_today) || {};
  const t = { in: Number(T.in) || 0, out: Number(T.out) || 0, cash_in: Number(T.cash_in) || 0, cash_out: Number(T.cash_out) || 0,
    checkins: Number(T.checkins) || 0 };
  const since = (D.snap && D.snap.cash_since_close) || null;
  let drawer = since ? Number(since.expected) || 0 : (Number(T.cash_in) || 0) - (Number(T.cash_out) || 0);
  for (const o of pendingOps()) {
    if (o.status === 'failed') continue;
    const a = Number(o.args.amount) || 0, cash = (o.args.method || 'cash') === 'cash';
    if (o.kind === 'renew' || o.kind === 'cash_in') { t.in += a; if (cash) { t.cash_in += a; drawer += a; } }
    else if (o.kind === 'cash_out') { t.out += a; t.cash_out += a; drawer -= a; }
    else if (o.kind === 'close_day') drawer = 0;
    else if (o.kind === 'checkin') t.checkins += 1;
  }
  t.net = t.in - t.out;
  t.drawer = drawer;
  return t;
}
export const lastClose = () => {
  const local = D.ops.filter(o => o.kind === 'close_day' && o.status !== 'dismissed' && o.status !== 'failed').slice(-1)[0];
  if (local) return { at: local.at, counted: local.args.counted_cash, expected: local.args.expected_cash, local: true, status: local.status };
  const s = D.snap && D.snap.last_close;
  return s ? { at: s.at, counted: s.counted_cash, expected: s.expected_cash } : null;
};

// ---------------------------------------------------------------- staff
/** Staff with their in/out state: snapshot + local marks. */
export function staffList() {
  const list = ((D.snap && D.snap.staff) || []).map(s => Object.assign({}, s, { in: !!(s.in ?? s.is_in ?? s.clocked_in), since: s.since || s.in_at || null }));
  const byId = new Map(list.map(s => [s.id, s]));
  for (const a of (D.snap && D.snap.attendance_today) || []) {
    const s = byId.get(a.staff_id); if (s) { s.in = !!a.in_now; s.since = a.since || null; }
  }
  for (const o of pendingOps()) {
    if (o.kind !== 'staff_mark' || o.status === 'failed') continue;
    const s = byId.get(o.args.staff_id); if (s) { s.in = o.args.kind === 'in'; s.since = o.at; s._local = true; }
  }
  return list;
}
