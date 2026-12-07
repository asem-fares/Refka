// Desk core: the cached snapshot, the op queue, the sync loop and connectivity.
// The desk works from IndexedDB first. Every action is an op (client uuid + time) applied to the local view at once
// and sent with desk_sync when the internet is there. The server keeps applied op ids, so sending again is safe.
import { kv, ops as opStore, results as resStore } from './store.js';
import { gymDay, setZone } from './codes.js';
import { uuid } from './ui.js';

const rf = window.rf;
const cfg = window.REFKA_CONFIG || {};

export const D = {
  desk: null,          // {user_id, name, gym:{...}, staff_id, role_label, perms, is_owner}
  gym: null,
  snap: null,          // desk_snapshot + {fetched_at (local ms when the request started), offset (server - local ms)}
  ops: [],             // this gym's ops, oldest first
  net: navigator.onLine ? 'online' : 'offline',
  syncing: false,
  auth: null,          // null | 'expired' (sign in again) | 'not_allowed' (desk access removed)
  lastSync: 0,
  lastSnapErr: null,
};

const HOLD_MS = 5000;
const SNAP_EVERY = 10 * 60 * 1000;
const BATCH = 50;

// ---------------------------------------------------------------- events
export function emit() { window.dispatchEvent(new Event('desk-change')); }
export const onChange = fn => { window.addEventListener('desk-change', fn); return () => window.removeEventListener('desk-change', fn); };

// ---------------------------------------------------------------- time (server corrected)
export const now = () => Date.now() + ((D.snap && D.snap.offset) || 0);
/** The gym's time zone: from the snapshot (desk_snapshot.gym.timezone), else the saved gym, else Egypt's. */
export const gymTz = () => setZone((D.snap && ((D.snap.gym && D.snap.gym.timezone) || D.snap.timezone)) || (D.gym && D.gym.timezone) || 'Africa/Cairo');
/** The gym's country (phone numbers typed at the desk follow it). */
export const gymCountry = () => (D.snap && D.snap.gym && D.snap.gym.country) || (D.gym && D.gym.country) || 'EG';
export const todayGym = () => { gymTz(); return gymDay(now()); };

// ---------------------------------------------------------------- permissions
export const can = p => !!(D.desk && (D.desk.is_owner || (D.desk.perms && D.desk.perms[p])));

// ---------------------------------------------------------------- load / save
export async function loadDesk() {
  D.desk = await kv.get('desk');
  D.gym = D.desk ? D.desk.gym : null;
  if (!D.gym) return false;
  D.snap = await kv.get('snap:' + D.gym.id);
  gymTz();
  D.ops = (await opStore.all()).filter(o => o.gym === D.gym.id);
  // An op that was still inside its undo window when the page closed was not undone: send it.
  const stale = D.ops.filter(o => o.status === 'queued' && o.hold_until > 0);
  stale.forEach(o => { o.hold_until = 0; });
  if (stale.length) await opStore.putMany(stale);
  await prune();
  return true;
}
export async function saveDesk(desk) {
  D.desk = desk; D.gym = desk.gym;
  await kv.set('desk', desk);
  D.ops = (await opStore.all()).filter(o => o.gym === D.gym.id);
  D.snap = await kv.get('snap:' + D.gym.id);
}
export async function forgetDesk() {
  if (D.gym) await kv.del('snap:' + D.gym.id);
  await kv.del('desk');
  D.desk = null; D.gym = null; D.snap = null; D.ops = [];
}
async function prune() {
  const keepFrom = Date.now() - 3 * 864e5;
  const old = D.ops.filter(o => o.status === 'done' && (o.done_at || 0) < keepFrom && o.done_at <= ((D.snap && D.snap.fetched_at) || 0));
  for (const o of old) await opStore.del(o.op_id);
  if (old.length) D.ops = D.ops.filter(o => !old.includes(o));
}

// ---------------------------------------------------------------- snapshot
export async function refreshSnapshot() {
  if (!D.gym || D.net !== 'online' || D.auth) return false;
  const started = Date.now();
  try {
    const s = await rf.rpc('desk_snapshot', { p_gym: D.gym.id });
    const back = Date.now();
    const st = s && s.server_time ? Date.parse(s.server_time) : NaN;
    s.offset = isNaN(st) ? 0 : Math.round(st - (started + back) / 2);
    if (Math.abs(s.offset) < 1500) s.offset = 0;
    s.fetched_at = started;
    // Who is in now (staff). Not in the snapshot itself; kept with it so the staff screen works offline.
    // Extras the snapshot leaves out, fetched in parallel and kept with it for offline use: staff in now, today's
    // check-ins per hour and people in the gym, last visit of active members, members who joined today.
    const prev = D.snap || {}, today = gymDay(Date.now() + (s.offset || 0), (s.gym && s.gym.timezone) || s.timezone || gymTz());
    const [att, home, act, joined] = await Promise.allSettled([
      rf.rpc('attendance_today', { p_gym: D.gym.id }),
      rf.rpc('owner_home', { p_gym: D.gym.id }),
      rf.rpc('owner_members', { p_q: '', p_gym: D.gym.id, p_filter: { status: ['active'], sort: 'last', limit: 2000 } }),
      rf.rpc('owner_members', { p_q: '', p_gym: D.gym.id, p_filter: { joined_from: today, joined_to: today, limit: 200 } })]);
    s.attendance_today = att.status === 'fulfilled' ? att.value : prev.attendance_today || [];
    const hs = home.status === 'fulfilled' && home.value && home.value.stats;
    s.checkins_hourly = hs && Array.isArray(hs.checkins_hourly) ? hs.checkins_hourly : (prev.checkins_hourly_day === today ? prev.checkins_hourly : null);
    s.checkins_hourly_day = today;
    if (hs && s.totals_today) { s.totals_today.in_gym_now = hs.active_now; }
    const rows = v => (v && (Array.isArray(v) ? v : v.rows)) || null;
    const ar = act.status === 'fulfilled' ? rows(act.value) : null;
    s.last_visits = ar ? Object.fromEntries(ar.filter(r => r.last_checkin).map(r => [r.id, r.last_checkin])) : prev.last_visits || {};
    s.last_visits_ok = ar ? true : !!prev.last_visits_ok;
    const jr = joined.status === 'fulfilled' ? joined.value : null;
    if (jr && s.totals_today) s.totals_today.new_members = jr.total != null ? jr.total : (rows(jr) || []).length;
    D.snap = s; D.lastSnapErr = null;
    if (D.desk && (s.perms || s.is_owner != null)) { D.desk.perms = s.perms || D.desk.perms; D.desk.is_owner = !!s.is_owner; }
    if (s.gym) { D.gym = Object.assign({}, D.gym, s.gym); D.desk.gym = D.gym; await kv.set('desk', D.desk); }
    if (D.gym && D.gym.country && rf.setCountry) rf.setCountry(D.gym.country);   // phones typed here follow the gym
    gymTz();
    await kv.set('snap:' + D.gym.id, s);
    await prune();
    emit();
    return true;
  } catch (e) {
    D.lastSnapErr = e;
    handleRpcError(e);
    return false;
  }
}

// ---------------------------------------------------------------- ops
let seq = Date.now() * 1000;
/** Queue an action. Applied to the local view at once; sent after the undo window (hold) unless undone. */
export async function addOp(kind, args, opts = {}) {
  const op = {
    op_id: uuid(), seq: seq++, gym: D.gym.id, kind, args: args || {}, at: new Date(now()).toISOString(),
    hold_until: opts.hold === false ? 0 : Date.now() + (opts.hold || HOLD_MS),
    status: 'queued', tries: 0, next_try: 0, by: D.desk && D.desk.name, created: Date.now(),
    uid: D.desk && D.desk.user_id,   // who did it: only that person's session sends it, so money stays under her name
  };
  await opStore.put(op);
  D.ops.push(op);
  emit();
  if (!op.hold_until) kick();
  else setTimeout(kick, op.hold_until - Date.now() + 50);
  return op;
}
/** Undo inside the hold window. Returns false if it already left. */
export async function undoOp(id) {
  const op = D.ops.find(o => o.op_id === id);
  if (!op || op.status !== 'queued' || op.inflight || !held(op)) return false;
  await opStore.del(id);
  D.ops = D.ops.filter(o => o !== op);
  emit();
  return true;
}
export async function releaseOp(id) {
  const op = D.ops.find(o => o.op_id === id);
  if (!op || !op.hold_until) return;
  op.hold_until = 0; await opStore.put(op); emit(); kick();
}
export async function dismissOp(id) {
  const op = D.ops.find(o => o.op_id === id);
  if (!op || op.status !== 'failed') return;
  op.status = 'dismissed'; await opStore.put(op); emit();
}
export const held = o => (o.hold_until || 0) > Date.now();
/** An op made by another person at this desk (shift changed before it was sent). It waits for that person. */
export const mine = o => !o.uid || !D.desk || o.uid === D.desk.user_id;
export const waiting = () => D.ops.filter(o => o.status === 'queued' && mine(o));
export const othersWaiting = () => D.ops.filter(o => o.status === 'queued' && !mine(o));
export const failed = () => D.ops.filter(o => o.status === 'failed');

/** The shape desk_sync takes: {op_id, kind, at, data:{fields of the kind}} (staff_mark keeps its in/out in data.kind). */
export const wire = op => ({ op_id: op.op_id, kind: op.kind, at: op.at, data: op.args || {} });

// ---------------------------------------------------------------- send one op now (online only actions)
/** Sends one op right away and waits for the answer (new member, v1 tokens). Not queued when offline. */
export async function sendNow(kind, args) {
  if (D.net !== 'online') { const e = new Error('offline'); e.code = 'offline_only_online'; throw e; }
  await ensureSession();
  const op = { op_id: uuid(), kind, at: new Date(now()).toISOString(), args };
  const out = await rf.rpc('desk_sync', { p_gym: D.gym.id, p_ops: [wire(op)] });
  const r = (Array.isArray(out) ? out : (out && out.results) || [])[0];
  if (!r) { const e = new Error('unknown'); e.code = 'unknown'; throw e; }
  await resStore.put(Object.assign({ at: Date.now(), kind }, r));
  if (!r.ok) { const e = new Error(r.code || 'unknown'); e.code = r.code || 'unknown'; throw e; }
  refreshSnapshot();
  return r.result || {};
}

// ---------------------------------------------------------------- auth
async function ensureSession() {
  let s = await rf.session();   // supabase-js refreshes an expired access token here
  if (s && s.expires_at && s.expires_at * 1000 < Date.now() + 30000) {
    const r = await rf.sb.auth.refreshSession();
    s = r.data && r.data.session;
  }
  if (!s) { setAuth('expired'); const e = new Error('not_auth'); e.code = 'not_auth'; throw e; }
  if (D.desk && s.user && s.user.id !== D.desk.user_id) { setAuth('expired'); const e = new Error('not_auth'); e.code = 'not_auth'; throw e; }
  return s;
}
export function setAuth(v) { if (D.auth !== v) { D.auth = v; emit(); } }
export function clearAuth() { setAuth(null); kick(); refreshSnapshot(); }

const isNetErr = e => {
  if (!e) return false;
  if (e.code === 'offline') return true;
  const raw = e.raw ? String(e.raw.message || '') + ' ' + String(e.raw.details || '') : String(e.message || '');
  return e.code === 'unknown' && /fetch|network|load failed|timed? ?out|aborted/i.test(raw);
};
function handleRpcError(e) {
  if (isNetErr(e)) { setNet('offline'); schedulePing(3000); return 'net'; }
  if (e && e.code === 'not_auth') { setAuth('expired'); return 'auth'; }
  if (e && (e.code === 'not_allowed' || e.code === 'not_owner')) { setAuth('not_allowed'); return 'auth'; }
  return 'other';
}

// ---------------------------------------------------------------- sync loop
let kickTimer = null;
export function kick(delay) {
  clearTimeout(kickTimer);
  kickTimer = setTimeout(syncNow, delay || 0);
}
const withLock = fn => (navigator.locks && navigator.locks.request) ? navigator.locks.request('refka-desk-sync', fn) : fn();

let again = false;
export async function syncNow() {
  if (D.syncing) { again = true; return; }   // a send that comes in during a sync runs right after it
  if (!D.gym) return;
  if (D.net !== 'online' || D.auth) return;
  const due = () => D.ops.filter(o => o.status === 'queued' && mine(o) && !held(o) && (o.next_try || 0) <= Date.now());
  if (!due().length) { scheduleRetry(); return; }
  D.syncing = true; emit();
  let anyDone = false;
  try {
    await withLock(async () => {
      for (let guard = 0; guard < 40; guard++) {
        const batch = due().slice(0, BATCH);
        if (!batch.length) break;
        try { await ensureSession(); }
        catch (e) { if (handleRpcError(e) === 'net') backoff(batch); break; }
        batch.forEach(o => { o.inflight = true; });
        let out;
        try {
          out = await rf.rpc('desk_sync', { p_gym: D.gym.id, p_ops: batch.map(wire) });
        } catch (e) {
          batch.forEach(o => { o.inflight = false; });
          let kind = handleRpcError(e);
          if (kind === 'auth' && e.code === 'not_auth') {
            // The token ran out while we were offline: refresh once and try again. The queue stays either way.
            try { const r = await rf.sb.auth.refreshSession(); if (r.data && r.data.session) { setAuth(null); continue; } } catch (x) { /* keep the queue */ }
          }
          if (kind === 'net' || kind === 'other') backoff(batch);
          if (kind !== 'other') break;
          continue;
        }
        batch.forEach(o => { o.inflight = false; });
        const list = Array.isArray(out) ? out : (out && out.results) || [];
        const byId = new Map(list.map(r => [r.op_id, r]));
        for (const o of batch) {
          const r = byId.get(o.op_id);
          if (!r) { o.tries++; o.next_try = Date.now() + delayFor(o.tries); continue; }
          if (r.ok) { o.status = 'done'; o.result = r.result || null; o.done_at = Date.now(); anyDone = true; }
          else { o.status = 'failed'; o.code = r.code || 'unknown'; o.done_at = Date.now(); }
          await resStore.put(Object.assign({ at: Date.now(), kind: o.kind }, r));
        }
        await opStore.putMany(batch);
        D.lastSync = Date.now();
        emit();
      }
    });
  } finally {
    D.syncing = false; emit();
  }
  if (anyDone) await refreshSnapshot();
  if (again) { again = false; kick(); return; }
  scheduleRetry();
}
const delayFor = n => Math.min(120000, 2000 * Math.pow(2, Math.min(n, 6))) + Math.floor(Math.random() * 1000);
async function backoff(batch) {
  for (const o of batch) { o.tries = (o.tries || 0) + 1; o.next_try = Date.now() + delayFor(o.tries); }
  await opStore.putMany(batch);
}
let retryTimer = null;
function scheduleRetry() {
  clearTimeout(retryTimer);
  const q = D.ops.filter(o => o.status === 'queued');
  if (!q.length) return;
  const next = Math.max(1000, Math.min(...q.map(o => Math.max(o.next_try || 0, o.hold_until || 0) - Date.now())));
  retryTimer = setTimeout(syncNow, next);
}

// ---------------------------------------------------------------- connectivity
export function setNet(v) {
  if (D.net === v) return;
  const was = D.net; D.net = v; emit();
  if (v === 'online' && was !== 'online') onBackOnline();
}
async function onBackOnline() {
  // Everything waiting goes now, no matter how long it backed off.
  D.ops.forEach(o => { if (o.status === 'queued') o.next_try = 0; });
  if (D.auth === 'expired') { const s = await rf.session().catch(() => null); if (s && (!D.desk || s.user.id === D.desk.user_id)) setAuth(null); }
  kick();
  if (!D.snap || Date.now() - (D.snap.fetched_at || 0) > 60000) refreshSnapshot();
}
/** A real request: navigator.onLine only knows about the cable, not the internet. */
export async function ping() {
  if (!navigator.onLine) { setNet('offline'); return false; }
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const tm = setTimeout(() => ctl && ctl.abort(), 5000);
  try {
    const r = await fetch(String(cfg.url).replace(/\/$/, '') + '/auth/v1/settings?ping=' + Date.now(),
      { headers: { apikey: cfg.anon }, cache: 'no-store', signal: ctl ? ctl.signal : undefined });
    const ok = r.status < 500;
    setNet(ok ? 'online' : 'offline');
    return ok;
  } catch (e) {
    setNet('offline');
    return false;
  } finally { clearTimeout(tm); }
}
let pingTimer = null;
function schedulePing(ms) { clearTimeout(pingTimer); pingTimer = setTimeout(pingLoop, ms); }
async function pingLoop() {
  const ok = await ping();
  schedulePing(ok ? 20000 : (navigator.onLine ? 4000 : 15000));
}
let started = false;
export function startLoops() {
  if (started) return; started = true;
  window.addEventListener('offline', () => { setNet('offline'); schedulePing(15000); });
  window.addEventListener('online', () => schedulePing(0));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedulePing(0); });
  schedulePing(0);
  setInterval(() => {
    if (D.net === 'online' && !D.auth && (!D.snap || Date.now() - (D.snap.fetched_at || 0) >= SNAP_EVERY)) refreshSnapshot();
  }, 30000);
  setInterval(() => { if (D.net === 'online') kick(); }, 15000);
}
