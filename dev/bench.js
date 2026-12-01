#!/usr/bin/env node
// Times every owner, desk, member and staff RPC against the scale dataset (node dev/seed-scale.js first), the way
// PostgREST calls them (role, JWT claims, read-only for STABLE). Prints p50 / p95 per call and the desk_snapshot size.
// node dev/bench.js [--runs 15] [--json out.json] [--explain name]   --explain prints the nested plans (auto_explain,
// EXPLAIN ANALYZE BUFFERS of every statement inside the function) of one RPC.
'use strict';
const zlib = require('zlib');
const fs = require('fs');
const crypto = require('crypto');
const C = require('./common');

const DB = process.env.REFKA_SCALE_DB || 'refka_scale';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = Number(arg('--runs', 15));

(async () => {
  const pool = C.makePool(DB);
  const one = async (s, p) => (await pool.query(s, p)).rows[0];
  const g = await one(`select * from gyms where slug = 'scale-big'`);
  const owner = await one(`select * from auth.users where id = $1`, [g.owner_id]);
  const mem = await one(`select m.*, u.email from memberships m join auth.users u on u.id = m.user_id where m.gym_id = $1 and m.status = 'active'
                         and m.ends > current_date + 20 order by m.member_no limit 1`, [g.id]);
  const memUser = await one(`select * from auth.users where id = $1`, [mem.user_id]);
  // a trainer with a login, for the staff calls
  const tr = await one(`select * from staff where gym_id = $1 and role_key = 'trainer' order by name limit 1`, [g.id]);
  let trUser = await one(`select * from auth.users where email = $1`, ['p' + tr.phone.slice(1) + '@m.refka.tech']);
  if (!trUser) trUser = await one(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"kind":"member"}') returning *`, ['p' + tr.phone.slice(1) + '@m.refka.tech']);
  await pool.query(`update staff set user_id = $1 where id = $2`, [trUser.id, tr.id]);
  const pt = await one(`select * from pt_subs where staff_id = $1 limit 1`, [tr.id]);
  const pk = await one(`select * from packages where gym_id = $1 and kind = 'membership' order by sort limit 1`, [g.id]);
  const today = (await one(`select rf_today($1)::text d`, [g.id])).d;
  const back = n => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10);
  const O = C.claimsFor(owner), M = C.claimsFor(memUser), S = C.claimsFor(trUser);
  const op = (kind, data) => ({ op_id: crypto.randomUUID(), kind, at: new Date().toISOString(), data });

  const CALLS = [
    // owner console
    ['owner_home', O, () => ({ p_gym: g.slug })],
    ['owner_get_gym', O, () => ({ p_gym: g.slug })],
    ['owner_members (v1 list, all)', O, () => ({ p_q: '', p_gym: g.slug }), 'owner_members'],
    ['owner_members (filter, page)', O, () => ({ p_q: '', p_gym: g.slug, p_filter: { sort: 'last', limit: 50 } }), 'owner_members'],
    ['owner_members (search)', O, () => ({ p_q: 'member 00000123', p_gym: g.slug, p_filter: {} }), 'owner_members'],
    ['owner_members (expiring 7d)', O, () => ({ p_q: '', p_gym: g.slug, p_filter: { expiring_days: 7, visited_today: false } }), 'owner_members'],
    ['owner_export_members', O, () => ({ p_gym: g.slug })],
    ['owner_money (month)', O, () => ({ p_gym: g.slug }), 'owner_money'],
    ['owner_money (1 year)', O, () => ({ p_gym: g.slug, p_from: back(365), p_to: today }), 'owner_money'],
    ['owner_report subs (1 year)', O, () => ({ p_gym: g.slug, p_kind: 'subs', p_from: back(365), p_to: today }), 'owner_report'],
    ['owner_report payments (30 d)', O, () => ({ p_gym: g.slug, p_kind: 'payments', p_from: back(30), p_to: today }), 'owner_report'],
    ['owner_report installments', O, () => ({ p_gym: g.slug, p_kind: 'installments', p_from: back(30), p_to: today }), 'owner_report'],
    ['owner_report discounts', O, () => ({ p_gym: g.slug, p_kind: 'discounts', p_from: back(365), p_to: today }), 'owner_report'],
    ['owner_report inactive', O, () => ({ p_gym: g.slug, p_kind: 'inactive', p_from: null, p_to: null }), 'owner_report'],
    ['owner_report guests', O, () => ({ p_gym: g.slug, p_kind: 'guests', p_from: back(30), p_to: today }), 'owner_report'],
    ['owner_notices_get', O, () => ({ p_gym: g.slug })],
    ['owner_notices_report (30 d)', O, () => ({ p_gym: g.slug, p_from: back(30), p_to: today }), 'owner_notices_report'],
    ['attendance_report (30 d)', O, () => ({ p_gym: g.slug, p_from: back(30), p_to: today }), 'attendance_report'],
    ['attendance_today', O, () => ({ p_gym: g.slug })],
    ['staff_list', O, () => ({ p_gym: g.slug })],
    ['pt_report (30 d)', O, () => ({ p_gym: g.slug, p_from: back(30), p_to: today }), 'pt_report'],
    // desk
    ['desk_snapshot', O, () => ({ p_gym: g.slug })],
    ['desk_member', O, () => ({ p_gym: g.slug, p_membership_id: mem.id })],
    ['desk_sync (1 check-in)', O, () => ({ p_gym: g.slug, p_ops: [op('checkin', { q: '#' + (100 + Math.floor(Math.random() * 2800)) })] }), 'desk_sync'],
    ['desk_sync (1 renew)', O, () => ({ p_gym: g.slug, p_ops: [op('renew', { membership_id: mem.id, package_id: pk.id, amount: 600, method: 'cash' })] }), 'desk_sync'],
    ['owner_scan (card code miss)', O, () => ({ p_gym: g.slug, p_token: '#' + (100 + Math.floor(Math.random() * 2800)) }), null, true],
    // member app
    ['gym_public (anon)', null, () => ({ p_slug: g.slug }), 'gym_public'],
    ['countries_list (anon)', null, () => ({}), 'countries_list'],
    ['me', M, () => ({})],
    ['member_home', M, () => ({ p_gym: g.slug })],
    ['people', M, () => ({ p_gym: g.slug, p_q: '' })],
    ['feed', M, () => ({ p_gym: g.slug })],
    ['notices_list', M, () => ({ p_gym: g.slug })],
    ['me_notify_get', M, () => ({ p_gym: g.slug })],
    ['workouts_list', M, () => ({ p_gym: g.slug })],
    // staff
    ['staff_me', S, () => ({})],
    ['trainer_my_stats (30 d)', S, () => ({ p_gym: g.slug, p_from: back(30), p_to: today }), 'trainer_my_stats'],
    ['trainer_clients', S, () => ({ p_gym: g.slug })],
  ];

  const explainOnly = arg('--explain', null);
  const out = [];
  for (const [label, claims, args, fnName, allowErr] of CALLS) {
    const fn = fnName || label.split(' ')[0];
    if (explainOnly && explainOnly !== label && explainOnly !== fn) continue;
    if (explainOnly) {
      const c = await pool.connect();
      try {
        await c.query(`load 'auto_explain'`);
        await c.query(`set auto_explain.log_min_duration = 0; set auto_explain.log_analyze = on; set auto_explain.log_buffers = on;
                       set auto_explain.log_nested_statements = on; set auto_explain.log_timing = on; set client_min_messages = log`);
        c.on('notice', n => { if (/duration: ([0-9.]+) ms/.test(n.message) && Number(RegExp.$1) >= Number(arg('--min', 1))) console.log(n.message + '\n'); });
        const names = Object.keys(args());
        const a = args();
        await c.query('begin');
        if (claims) { await c.query(`set local role authenticated`); await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]); }
        await c.query(`select public.${fn}(${names.map((k, i) => `${k} := $${i + 1}`).join(', ')})`,
          names.map(k => a[k] !== null && typeof a[k] === 'object' ? JSON.stringify(a[k]) : a[k]));
        await c.query('rollback');
      } finally { c.release(); }
      continue;
    }
    const times = [];
    let size = null, err = null;
    for (let i = 0; i < RUNS + 2; i++) {
      const t = process.hrtime.bigint();
      try {
        const r = await C.rpc(pool, claims, fn, args());
        if (i === 0) size = Buffer.byteLength(JSON.stringify(r));
      } catch (e) { if (!allowErr) { err = e.message; break; } }
      if (i >= 2) times.push(Number(process.hrtime.bigint() - t) / 1e6);
    }
    times.sort((a, b) => a - b);
    const p = q => times.length ? times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)] : null;
    const row = { call: label, p50: p(0.5), p95: p(0.95), bytes: size, err };
    out.push(row);
    console.log(label.padEnd(34) + (err ? ' ERROR ' + err : ` p50 ${row.p50.toFixed(1).padStart(7)} ms   p95 ${row.p95.toFixed(1).padStart(7)} ms   ${String(size).padStart(8)} B`));
  }
  if (!explainOnly) {
    // the notice engine over all 50 gyms, at 17:50 local (the busiest moment: renew_soon / after / winback / last)
    const c = await pool.connect();
    const tt = [];
    try {
      for (let i = 0; i < 7; i++) {
        await c.query(`select set_config('rf.now', ((current_date + interval '17 hours 50 minutes') at time zone 'Africa/Cairo')::text, false)`);
        await c.query('begin');
        const t = process.hrtime.bigint();
        const r = (await c.query('select rf_notify_tick() as r')).rows[0].r;
        tt.push(Number(process.hrtime.bigint() - t) / 1e6);
        await c.query('rollback');
        if (i === 0) console.log('rf_notify_tick (first run) queued ' + r.queued + ', capped ' + r.capped);
      }
    } finally { await c.query(`select set_config('rf.now', '', false)`); c.release(); }
    tt.sort((a, b) => a - b);
    out.push({ call: 'rf_notify_tick (50 gyms)', p50: tt[3], p95: tt[6], bytes: null });
    console.log('rf_notify_tick (50 gyms)'.padEnd(34) + ` p50 ${tt[3].toFixed(1).padStart(7)} ms   p95 ${tt[6].toFixed(1).padStart(7)} ms`);
    const snap = JSON.stringify(await C.rpc(pool, O, 'desk_snapshot', { p_gym: g.slug }));
    const gz = zlib.gzipSync(snap).length;
    out.push({ call: 'desk_snapshot size', bytes: Buffer.byteLength(snap), gzip: gz });
    console.log(`desk_snapshot at 3,000 members: ${Buffer.byteLength(snap)} B JSON, ${gz} B gzip`);
    const jf = arg('--json', null);
    if (jf) fs.writeFileSync(jf, JSON.stringify(out, null, 1));
  }
  await pool.end();
})().catch(e => { console.error(e); process.exit(1); });
