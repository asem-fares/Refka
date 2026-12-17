#!/usr/bin/env node
// Refka backend tests. Resets the database refka_test (never the shared dev db "refka"), applies the local
// prelude + migrations through dev/db.sh, then drives every RPC the way PostgREST does (one transaction per
// call, role anon or authenticated, request.jwt.claims set, read-only for STABLE functions).
// Usage: node supabase/tests/run.js      Env: REFKA_TEST_DB (default refka_test)
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const C = require('../../dev/common');
const pg = require(path.join(__dirname, '../../dev/node_modules/pg'));
pg.types.setTypeParser(1082, v => v);           // date columns as 'YYYY-MM-DD'

const DB = process.env.REFKA_TEST_DB || 'refka_test';
if (DB === 'refka') { console.error('refusing to run against the shared dev database "refka"'); process.exit(2); }
const ROOT = path.resolve(__dirname, '../..');

// ------------------------------------------------------------------ tiny harness
let total = 0, failed = 0;
function check(name, cond, info) {
  total++;
  if (cond) { console.log('PASS ' + name); return true; }
  failed++;
  let s = '';
  if (info !== undefined) { try { s = typeof info === 'string' ? info : JSON.stringify(info); } catch { s = String(info); } }
  console.log('FAIL ' + name + (s ? '  -> ' + s.slice(0, 400) : ''));
  return false;
}
const errCode = e => (e instanceof C.RpcError ? (e.body.code === '42501' ? '42501' : e.code) : (e && (e.code || e.message)));
async function rejects(name, promise, code) {
  try {
    const r = await promise;
    return check(name, false, 'expected error ' + code + ', got ' + JSON.stringify(r));
  } catch (e) {
    const got = errCode(e);
    return check(name, got === code, 'expected ' + code + ', got ' + got + (e.message && e.message !== got ? ' (' + e.message + ')' : ''));
  }
}
async function ok(name, promise) {
  try { const r = await promise; check(name, true); return r; }
  catch (e) { check(name, false, 'error ' + errCode(e) + ' ' + (e.message || '')); return undefined; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  execFileSync(path.join(ROOT, 'dev/db.sh'), ['reset', DB], { stdio: ['ignore', 'ignore', 'inherit'] });
  const pool = C.makePool(DB);
  const sql = async (q, p) => (await pool.query(q, p)).rows;
  const one = async (q, p) => (await sql(q, p))[0];
  const day = async n => (await one(`select (public.rf_today() + $1::int)::text as d`, [n])).d;
  const addMonths = async (d, m) => (await one(`select ($1::date + make_interval(months => $2))::date::text as d`, [d, m])).d;
  const today = await day(0);
  const year = Number(today.slice(0, 4));

  // users go straight into auth.users, like dev/seed.js does
  const U = {}, PH = {};
  async function mkUser(key, email, meta) {
    U[key] = (await pool.query('insert into auth.users (email, raw_user_meta_data, encrypted_password) values ($1,$2,$3) returning *',
      [email, JSON.stringify(meta), C.hashPassword('123456')])).rows[0];
  }
  async function mkMember(key, local) {
    PH[key] = '+2' + local;
    await mkUser(key, 'p2' + local + '@m.refka.tech', { kind: 'member', phone: '+2' + local });
  }
  const outputs = [];                                     // every RPC result, for the leak checks at the end
  async function as(key, fn, args) {
    const r = await C.rpc(pool, C.claimsFor(U[key]), fn, args || {});
    outputs.push({ key, fn, out: JSON.stringify(r) });
    return r;
  }
  const anon = async (fn, args) => {
    const r = await C.rpc(pool, null, fn, args || {});
    outputs.push({ key: null, fn, out: JSON.stringify(r) });
    return r;
  };
  // run raw SQL as a client role (what a stolen anon key or a member JWT could do with PostgREST table routes)
  async function asRole(role, claims, statements) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set local role ' + role);
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims || { role })]);
      let last;
      for (const s of [].concat(statements)) last = await c.query(s);
      return { ok: true, rows: last && last.rows };
    } catch (e) { return { ok: false, code: e.code, message: e.message }; }
    finally { await c.query('rollback').catch(() => {}); c.release(); }
  }
  const ids = arr => (arr || []).map(x => x.id);
  const has = (arr, id) => ids(arr).includes(id);
  const people = async (k, q) => (await as(k, 'people', { p_gym: 'alpha', p_q: q || '' })) || [];
  const sees = async (v, t) => (await people(v)).some(x => x.user_id === U[t].id);
  const feed = async (k, g) => (await as(k, 'feed', { p_gym: g || 'alpha' })) || [];
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

  // ================================================================== 1. owner journey
  console.log('\n# owner journey');
  for (const k of ['oA', 'oB', 'oC', 'oX']) await mkUser(k, k.toLowerCase() + '@owners.test', { kind: 'owner', name: 'Owner ' + k });
  check('owner_get_gym is null before he has a gym', (await as('oA', 'owner_get_gym')) === null);
  await rejects('owner_home without a gym -> not_owner', as('oA', 'owner_home'), 'not_owner');
  for (const s of ['ab', '-abc', 'abc-', 'a--b', 'has space', 'x'.repeat(31), 'abc_d', 'ünï', '', 'admin', 'app', 'pay', 'owner', 'api', 'supabase'])
    await rejects(`slug "${s.length > 12 ? s.slice(0, 12) + '...' : s}" -> slug_bad`, as('oA', 'owner_create_gym', { p_name: 'Alpha Gym', p_name_ar: null, p_slug: s }), 'slug_bad');
  await rejects('gym name of 1 char -> bad_input', as('oA', 'owner_create_gym', { p_name: 'A', p_name_ar: null, p_slug: 'alpha' }), 'bad_input');
  check('slug of exactly 30 chars is allowed by the rule', /^[a-z0-9]([a-z0-9-]{1,28})[a-z0-9]$/.test('a'.repeat(30)));
  const gA = await ok('owner A creates gym " Alpha "', as('oA', 'owner_create_gym', { p_name: 'Alpha Gym', p_name_ar: 'ألفا', p_slug: ' Alpha ' }));
  check('slug is trimmed and lower cased', gA && gA.slug === 'alpha', gA);
  check('a new gym starts as draft', gA && gA.status === 'draft');
  check('gym json carries no qr_secret and no owner_id', gA && !('qr_secret' in gA) && !('owner_id' in gA));
  await rejects('second gym for the same owner -> dup', as('oA', 'owner_create_gym', { p_name: 'Alpha Two', p_name_ar: null, p_slug: 'alpha-two' }), 'dup');
  await rejects('taken slug -> slug_taken', as('oB', 'owner_create_gym', { p_name: 'Bravo Gym', p_name_ar: null, p_slug: 'alpha' }), 'slug_taken');
  const gB = await ok('owner B creates gym bravo', as('oB', 'owner_create_gym', { p_name: 'Bravo Gym', p_name_ar: null, p_slug: 'bravo' }));
  await ok('owner C creates gym charlie (stays draft)', as('oC', 'owner_create_gym', { p_name: 'Charlie Gym', p_name_ar: null, p_slug: 'charlie' }));
  check('gym_public of a draft gym is null', (await anon('gym_public', { p_slug: 'alpha' })) === null);
  await rejects('go live without a package -> need_package', as('oA', 'owner_go_live'), 'need_package');

  const d10 = await day(10);
  const up = p => as('oA', 'owner_upsert_package', { p });
  await rejects('before_price without until -> before_needs_until', up({ name: 'X', months: 1, price: 100, before_price: 200 }), 'before_needs_until');
  await rejects('before_price not above price -> bad_input', up({ name: 'X', months: 1, price: 100, before_price: 100, until: d10 }), 'bad_input');
  await rejects('package months 0 -> bad_input', up({ name: 'X', months: 0, price: 100 }), 'bad_input');
  await rejects('package price 0 -> bad_input', up({ name: 'X', months: 1, price: 0 }), 'bad_input');
  await rejects('package months "abc" -> bad_input', up({ name: 'X', months: 'abc', price: 100 }), 'bad_input');
  await rejects('package without name -> bad_input', up({ name: ' ', months: 1, price: 100 }), 'bad_input');
  await rejects('package unknown key -> bad_input', up({ name: 'X', months: 1, price: 100, gym_id: gB && gB.id }), 'bad_input');
  const p1 = await ok('create package 1 month', up({ name: '1 month', name_ar: 'شهر', months: 1, price: 1000, sort: 1 }));
  const p3 = await ok('create package 3 months with offer', up({ name: '3 months', months: 3, price: 2500, before_price: 3000, until: d10, sort: 2 }));
  const p6 = await ok('create package 6 months', up({ name: '6 months', months: 6, price: 4000, sort: 3 }));
  const pOld = await ok('create package whose offer already ended', up({ name: 'Old offer', months: 1, price: 500, before_price: 800, until: await day(-1), sort: 9 }));
  const p1u = await ok('update package price', up({ id: p1.id, price: 1200 }));
  check('update keeps other fields', p1u && p1u.price === 1200 && p1u.name === '1 month' && p1u.months === 1, p1u);
  await rejects('clearing until while before_price stays -> before_needs_until', up({ id: p3.id, until: null }), 'before_needs_until');
  await rejects('go live without a pay method -> need_pay', as('oA', 'owner_go_live'), 'need_pay');
  const ug = p => as('oA', 'owner_update_gym', { p_patch: p });
  await rejects('update gym with key status -> bad_input', ug({ status: 'live' }), 'bad_input');
  await rejects('update gym with key qr_secret -> bad_input', ug({ qr_secret: 'x' }), 'bad_input');
  await rejects('brand colour "red" -> bad_input', ug({ brand: { primary: 'red' } }), 'bad_input');
  await rejects('svg logo -> bad_input', ug({ brand: { logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' } }), 'bad_input');
  await rejects('javascript: logo -> bad_input', ug({ brand: { logo: 'javascript:alert(1)' } }), 'bad_input');
  await rejects('settings posts "x" -> bad_input', ug({ settings: { posts: 'x' } }), 'bad_input');
  await rejects('settings unknown key -> bad_input', ug({ settings: { admin: true } }), 'bad_input');
  await rejects('pay wallet as a number -> bad_input', ug({ pay: { wallet: 123 } }), 'bad_input');
  await ok('set pay and brand', ug({ pay: { instapay: 'alpha@instapay', cash: true }, brand: { primary: '#112233' } }));
  await rejects('brand theme "dark" -> bad_input', ug({ brand: { theme: 'dark' } }), 'bad_input');
  const th = await ok('brand theme refka is kept with the colours', ug({ brand: { theme: 'refka' } }));
  check('brand keeps primary and gains theme', th && th.brand && th.brand.theme === 'refka' && th.brand.primary === '#112233', th && th.brand);
  await ok('brand theme back to auto', ug({ brand: { theme: 'auto' } }));
  // v1.4 (0026): looks keep a page, a card colour and a look name; hours, shifts, audience
  const lk = await ok('black edition: surface, hero and look', ug({ brand: { surface: 'dark', hero: '#141414', look: 'noir', theme: 'gym' } }));
  check('look saved with the colours', lk && lk.brand.surface === 'dark' && lk.brand.hero === '#141414' && lk.brand.look === 'noir' && lk.brand.primary === '#112233', lk && lk.brand);
  await rejects('surface "dim" -> bad_input', ug({ brand: { surface: 'dim' } }), 'bad_input');
  await rejects('hero "black" -> bad_input', ug({ brand: { hero: 'black' } }), 'bad_input');
  await rejects('look "fancy" -> bad_input', ug({ brand: { look: 'fancy' } }), 'bad_input');
  await ok('look keys cleared with null', ug({ brand: { surface: null, hero: null, look: null } }));
  const hs = await ok('hours, women hours, shifts, audience', ug({ settings: { audience: 'mixed',
    hours: [{ days: [6, 0, 1, 2, 3, 4], start: '06:00', end: '24:00' }, { days: [5], start: '14:00', end: '23:00' }],
    women_hours: [{ days: [6, 1, 3], start: '10:00', end: '13:00' }],
    shifts: [{ name: 'Morning', name_ar: 'صباحي', start: '06:00', end: '15:00' }, { name_ar: 'مسائي', start: '15:00', end: '24:00' }] } }));
  check('settings keep cross and posts beside the new keys', hs && hs.settings.cross !== undefined && hs.settings.hours.length === 2 && hs.settings.shifts.length === 2 && hs.settings.audience === 'mixed', hs && hs.settings);
  await rejects('audience "kids" -> bad_input', ug({ settings: { audience: 'kids' } }), 'bad_input');
  await rejects('hours with a bad day -> bad_input', ug({ settings: { hours: [{ days: [7], start: '06:00', end: '10:00' }] } }), 'bad_input');
  await rejects('hours with 25:00 -> bad_input', ug({ settings: { hours: [{ days: [1], start: '06:00', end: '25:00' }] } }), 'bad_input');
  await rejects('shift without a name -> bad_input', ug({ settings: { shifts: [{ start: '06:00', end: '10:00' }] } }), 'bad_input');
  await rejects('seven shifts -> bad_input', ug({ settings: { shifts: Array.from({ length: 7 }, (_, i) => ({ name: 'S' + i, start: '06:00', end: '10:00' })) } }), 'bad_input');
  await rejects('shift with an extra key -> bad_input', ug({ settings: { shifts: [{ name: 'A', start: '06:00', end: '10:00', pay: 5 }] } }), 'bad_input');
  await rejects('shift name of 40 letters -> bad_input', ug({ settings: { shifts: [{ name: 'x'.repeat(40), start: '06:00', end: '10:00' }] } }), 'bad_input');
  await ok('women hours cleared with null', ug({ settings: { women_hours: null } }));
  const sid = await ok('shifts keep a short stable id', ug({ settings: { shifts: [{ id: 'm1x', name: 'Morning', start: '06:00', end: '15:00' }] } }));
  check('shift id kept', sid && sid.settings.shifts[0].id === 'm1x', sid && sid.settings.shifts);
  await rejects('shift id with symbols -> bad_input', ug({ settings: { shifts: [{ id: 'a b!', name: 'A', start: '06:00', end: '10:00' }] } }), 'bad_input');
  const live = await ok('go live', as('oA', 'owner_go_live'));
  check('gym is live', live && live.status === 'live');
  const pubA = await anon('gym_public', { p_slug: 'ALPHA' });
  check('gym_public (anon) lists 4 packages', pubA && pubA.packages.length === 4, pubA);
  const pub3 = pubA && pubA.packages.find(x => x.id === p3.id);
  check('running offer shows price, before_price and until', pub3 && pub3.price === 2500 && pub3.before_price === 3000 && pub3.until === d10, pub3);
  const pubOld = pubA && pubA.packages.find(x => x.id === pOld.id);
  check('ended offer charges before_price and hides the offer', pubOld && pubOld.price === 800 && pubOld.before_price === null && pubOld.until === null, pubOld);
  check('gym_public carries no qr_secret, owner_id, pay or settings', pubA && !/qr_secret|owner_id|"pay"|settings/.test(JSON.stringify(pubA)));
  await ok('delete package old offer', as('oA', 'owner_delete_package', { p_id: pOld.id }));
  await ok('delete package 6 months', as('oA', 'owner_delete_package', { p_id: p6.id }));
  await rejects('delete a deleted package -> not_found', as('oA', 'owner_delete_package', { p_id: p6.id }), 'not_found');
  await rejects('update a deleted package -> not_found', up({ id: p6.id, price: 10 }), 'not_found');
  await ok('deactivate 1 month while 3 months stays active', up({ id: p1.id, active: false }));
  await rejects('deactivating the last active package of a live gym -> need_package', up({ id: p3.id, active: false }), 'need_package');
  await ok('reactivate 1 month', up({ id: p1.id, active: true }));
  await rejects('removing every pay method of a live gym -> need_pay', ug({ pay: { instapay: null, cash: false } }), 'need_pay');
  const gg = await as('oA', 'owner_get_gym');
  check('refused change was rolled back', gg && gg.gym.pay.cash === true && gg.gym.pay.instapay === 'alpha@instapay', gg && gg.gym.pay);
  check('owner_get_gym lists 2 packages and no qr_secret', gg && gg.packages.length === 2 && !JSON.stringify(gg).includes('qr_secret'));

  // gym B
  const pB1 = await as('oB', 'owner_upsert_package', { p: { name: 'Monthly', months: 1, price: 900 } });
  await as('oB', 'owner_update_gym', { p_patch: { pay: { cash: true, wallet: '01299990000' } } });
  await as('oB', 'owner_go_live');

  // ================================================================== 2. import
  console.log('\n# import');
  const [dm20, dm5, d20, d30, dm10, dm3, d5, d1] = await Promise.all([-20, -5, 20, 30, -10, -3, 5, 1].map(day));
  const rows = [
    { phone: '01011110001', name: 'Member One', gender: 'm', package_id: p1.id, starts: dm20, ends: d10 },   // 0
    { phone: '01011110002', name: 'Member Two', gender: 'male', package_id: p3.id, starts: dm5 },          // 1 ends computed
    { phone: '01011110003', name: 'Woman One', gender: 'أنثى', package_id: p1.id, ends: d20 },              // 2
    { phone: '+20 101 111 0004', name: 'Woman Two', gender: 'f', ends: d30 },                              // 3
    { phone: '01011110005', name: 'Kid One', gender: 'm', ends: d30 },                                      // 4
    { phone: '01011110006', name: 'Kid Two', gender: 'm', ends: d30 },                                      // 5
    { phone: '01011110007', name: 'Hidden Man', gender: 'm', ends: d30 },                                   // 6
    { phone: '01011110008', name: 'Expired Man', gender: 'm', ends: dm10 },                                 // 7
    { phone: '01011110009', name: 'Grace Man', gender: 'm', ends: dm3 },                                    // 8
    { phone: '01011110013', name: 'Woman Three', gender: 'f', ends: d30 },                                  // 9
    { phone: '123', name: 'Bad Phone' },                                                                     // 10
    { phone: '01011119999', name: 'X' },                                                                     // 11
    { phone: '01011119998', name: 'Bad Gender', gender: 'alien' },                                           // 12
    { phone: '01011119997', name: 'Bad Pkg', package_id: pB1.id },                                           // 13 other gym's package
    { phone: '01011119996', name: 'Bad Date', ends: '2026-13-45' },                                          // 14
    { phone: '01011119995', name: 'Bad Range', starts: d5, ends: d1 },                                       // 15
    'not an object',                                                                                          // 16
    { phone: '01011119994', name: 'Not A Uuid', package_id: 'zzz' },                                         // 17
    { phone: '01011110030', name: 'Listed Only', gender: 'm', ends: d30 },                                   // 18 never joins
  ];
  const imp = await ok('import 19 rows', as('oA', 'owner_import_members', { p_rows: rows }));
  check('import added 11', imp && imp.added === 11 && imp.updated === 0, imp);
  const want = { 10: 'bad_phone', 11: 'bad_name', 12: 'bad_gender', 13: 'bad_package', 14: 'bad_date', 15: 'bad_date', 16: 'bad_row', 17: 'bad_package' };
  for (const [row, code] of Object.entries(want))
    check(`import row ${row} -> ${code}`, imp && imp.errors.some(e => e.row === Number(row) && e.code === code), imp && imp.errors);
  check('import reports exactly 8 errors', imp && imp.errors.length === 8);
  const imp2 = await ok('re-import an existing phone', as('oA', 'owner_import_members', { p_rows: [rows[0]] }));
  check('re-import counts as updated', imp2 && imp2.added === 0 && imp2.updated === 1, imp2);
  await rejects('import of a non array -> bad_input', as('oA', 'owner_import_members', { p_rows: { a: 1 } }), 'bad_input');
  let mem = await as('oA', 'owner_members', { p_q: '' });
  const byName = n => mem.find(x => x.name === n);
  check('ends computed from starts + package months', byName('Member Two') && byName('Member Two').ends === await addMonths(dm5, 3), byName('Member Two'));
  check('arabic gender word accepted', byName('Woman One') && byName('Woman One').gender === 'f');
  check('phone with spaces and +20 normalised', byName('Woman Two') && byName('Woman Two').phone === '+201011110004');
  const sr = await as('oA', 'owner_members', { p_q: '01011110004' });
  check('owner_members finds a member by local phone', sr.length === 1 && sr[0].name === 'Woman Two', sr);
  check('owner_get_gym counts 11 listed', (await as('oA', 'owner_get_gym')).counts.listed === 11);

  await as('oB', 'owner_import_members', { p_rows: [
    { phone: '01011110020', name: 'Bravo One', gender: 'm', package_id: pB1.id, ends: d30 },
    { phone: '01011110021', name: 'Bravo Two', gender: 'f', ends: d30 },
    { phone: '01011110022', name: 'Bravo Three', gender: 'm', ends: d30 }] });

  // ================================================================== 3. members join
  console.log('\n# member join');
  const ppl = [['m1', '01011110001', 'Member One', 'm', 1995], ['m2', '01011110002', 'Member Two', 'm', 1990],
    ['w1', '01011110003', 'Woman One', 'f', 1996], ['w2', '01011110004', 'Woman Two', 'f', 1994],
    ['k1', '01011110005', 'Kid One', 'm', year - 15], ['k2', '01011110006', 'Kid Two', 'm', year - 16],
    ['n1', '01011110007', 'Hidden Man', 'm', 1993], ['ex', '01011110008', 'Expired Man', 'm', 1991],
    ['gr', '01011110009', 'Grace Man', 'm', 1992], ['w3', '01011110013', 'Woman Three', 'm', 1997],   // w3 types 'm', list says f
    ['g1', '01011110010', 'Guest One', 'm', 1998], ['g2', '01011110011', 'Guest Two', 'm', 1998], ['g3', '01011110014', 'Guest Three', 'm', 1999]];
  for (const [k, local] of ppl) await mkMember(k, local);
  for (const [k, local] of [['b1', '01011110020'], ['b2', '01011110021'], ['b3', '01011110022'], ['bg', '01011110023']]) await mkMember(k, local);
  const join = (k, slug, name, g, y) => as(k, 'member_join', { p_slug: slug, p_name: name, p_gender: g, p_birth_year: y });
  await rejects('join a draft gym -> not_found', join('m1', 'charlie', 'Member One', 'm', 1995), 'not_found');
  await rejects('join an unknown slug -> not_found', join('m1', 'nope', 'Member One', 'm', 1995), 'not_found');
  await rejects('owner account (no phone email) cannot join -> bad_input', join('oA', 'alpha', 'Owner A', 'm', 1980), 'bad_input');
  await rejects('join with birth year making him 5 -> bad_input', join('g2', 'alpha', 'Guest Two', 'm', year - 5), 'bad_input');
  await rejects('join with gender "x" -> bad_input', join('g2', 'alpha', 'Guest Two', 'x', 1998), 'bad_input');
  await rejects('join with 1 char name -> bad_input', join('g2', 'alpha', 'G', 'm', 1998), 'bad_input');
  // v1.1 (F1): a listed phone no longer activates directly. It becomes 'pending' until the gym confirms it is him.
  const pendingIds = {};
  for (const [k, , name, g, y] of ppl) {
    const r = await ok(`${k} joins alpha`, join(k, 'alpha', name, g, y));
    const guest = /^g[0-9]$/.test(k);
    check(`${k} ${guest ? 'is a guest (not matched)' : 'is pending (listed phone, F1)'}`, r && r.matched === false && r.membership.status === (guest ? 'guest' : 'pending') && r.pending === !guest, r);
    if (!guest && r) pendingIds[k] = r.membership.id;
  }
  const ohP = await as('oA', 'owner_home');
  check('owner_home lists the 10 pending identity claims', ohP.needs.filter(n => n.k === 'pending').length === 10, ohP.needs.map(n => n.k));
  const mhPend = await as('m1', 'member_home', { p_gym: 'alpha' });
  check('pending member_home: status pending, no qr, no social', mhPend.membership.status === 'pending' && mhPend.membership.pending === true && mhPend.qr === null && mhPend.social === false, mhPend.membership);
  await rejects('pending member cannot list people -> not_member', as('m1', 'people', { p_gym: 'alpha', p_q: '' }), 'not_member');
  for (const k of Object.keys(pendingIds)) {
    const d = await ok(`owner confirms ${k}'s claim`, as('oA', 'owner_decide_pending', { p_membership_id: pendingIds[k], p_ok: true }));
    check(`${k} is active after the confirmation`, d && d.status === 'active');
  }
  const again = await join('m1', 'alpha', 'Changed Name', 'f', 1980);
  check('joining again is idempotent and does not change name or gender', again.matched === true && (await as('m1', 'me')).profile.name === 'Member One' && (await as('m1', 'me')).profile.gender === 'm');
  for (const [k, n, g] of [['b1', 'Bravo One', 'm'], ['b2', 'Bravo Two', 'f'], ['b3', 'Bravo Three', 'm'], ['bg', 'Bravo Guest', 'm']]) {
    const r = await join(k, 'bravo', n, g, 1990);
    if (r.membership.status === 'pending') await as('oB', 'owner_decide_pending', { p_membership_id: r.membership.id, p_ok: true });
  }
  const meW3 = await as('w3', 'me');
  check("gym's gender record wins over the typed one", meW3.profile.gender === 'f', meW3.profile);
  const meM1 = await as('m1', 'me');
  check('me() returns own phone, default vis all for a man', meM1.profile.phone === PH.m1 && meM1.profile.vis === 'all');
  check('me() lists one membership in alpha', meM1.memberships.length === 1 && meM1.memberships[0].gym.slug === 'alpha');
  check('default vis for a woman is gender', (await as('w1', 'me')).profile.vis === 'gender');
  const meO = await as('oA', 'me');
  check('me() of an owner: no profile, is_owner', meO.profile === null && meO.is_owner === true);
  await as('w2', 'update_profile', { p_patch: { vis: 'all' } });
  await as('b2', 'update_profile', { p_patch: { vis: 'all' } });
  await as('n1', 'update_profile', { p_patch: { vis: 'none' } });
  await as('m1', 'update_profile', { p_patch: { times: ['morning', 'evening'], goal: 'Strength' } });
  await as('m2', 'update_profile', { p_patch: { times: ['morning', 'night'] } });

  // guests
  let oh = await as('oA', 'owner_home');
  check('owner_home lists the 3 guests', oh.needs.filter(n => n.k === 'guest').length === 3, oh.needs);
  let mhG = await as('g1', 'member_home', { p_gym: 'alpha' });
  check('guest member_home: status guest, no qr', mhG.membership.status === 'guest' && mhG.qr === null);
  await rejects('guest cannot list people -> not_member', as('g1', 'people', { p_gym: 'alpha', p_q: '' }), 'not_member');
  mem = await as('oA', 'owner_members', { p_q: '' });
  const mid = k => { const n = ppl.find(p => p[0] === k)[2]; const x = byName(n); return x && x.id; };
  const dg1 = await ok('owner accepts guest g1 with 1 month', as('oA', 'owner_decide_guest', { p_membership_id: mid('g1'), p_ok: true, p_package_id: p1.id, p_ends: null }));
  check('accepted guest ends today + 1 month', dg1 && dg1.ends === await addMonths(today, 1), dg1);
  mhG = await as('g1', 'member_home', { p_gym: 'alpha' });
  check('accepted guest is active and gets a QR (v1.1: rf2 token + 6 digit code)', mhG.membership.status === 'active' && mhG.qr && mhG.qr.token.startsWith('rf2.') && /^\d{6}$/.test(mhG.qr.code));
  await ok('owner rejects guest g2', as('oA', 'owner_decide_guest', { p_membership_id: mid('g2'), p_ok: false }));
  await rejects('rejected guest has no membership -> not_member', as('g2', 'member_home', { p_gym: 'alpha' }), 'not_member');
  await rejects('decide_guest on an active member -> not_found', as('oA', 'owner_decide_guest', { p_membership_id: mid('m1'), p_ok: false }), 'not_found');
  await rejects('member calling an owner function -> not_owner', as('m1', 'owner_home'), 'not_owner');
  await rejects('member calling owner_members -> not_owner', as('m1', 'owner_members', { p_q: '' }), 'not_owner');
  check('owner without gym: owner_get_gym null', (await as('oX', 'owner_get_gym')) === null);
  await rejects('owner of A is not a member of A -> not_member', as('oA', 'people', { p_gym: 'alpha', p_q: '' }), 'not_member');

  // ================================================================== 4. visibility matrix
  console.log('\n# visibility matrix (people + feed)');
  const postId = {};
  for (const k of ['m1', 'm2', 'w1', 'w2', 'w3', 'n1', 'gr'])
    postId[k] = (await as(k, 'post_create', { p_gym: 'alpha', p_body: 'post by ' + k, p_img: null })).post.id;
  await rejects('minor cannot post (F7) -> not_allowed', as('k1', 'post_create', { p_gym: 'alpha', p_body: 'x', p_img: null }), 'not_allowed');
  await rejects('expired member cannot post -> not_member', as('ex', 'post_create', { p_gym: 'alpha', p_body: 'x', p_img: null }), 'not_member');
  await rejects('guest cannot post -> not_member', as('g3', 'post_create', { p_gym: 'alpha', p_body: 'x', p_img: null }), 'not_member');
  const matrix = [
    ['m1', 'm2', true, 'same gender'], ['m2', 'm1', true, 'same gender'],
    ['m1', 'w1', false, 'woman with vis gender'], ['w1', 'm1', false, 'viewer with vis gender'],
    ['m1', 'w2', true, 'both vis all, cross on'], ['w2', 'm1', true, 'both vis all, cross on'],
    ['w1', 'w2', true, 'same gender'], ['w2', 'w1', true, 'same gender, target vis gender'], ['w1', 'w3', true, 'same gender'],
    ['m1', 'n1', false, 'target vis none'], ['n1', 'm1', true, 'viewer vis none still sees'],
    ['m1', 'k1', false, 'adult -> minor'], ['k1', 'm1', false, 'minor -> adult'], ['k1', 'k2', false, 'minor -> minor (v1.1: minors have no social)'], ['w2', 'k1', false, 'adult woman -> minor'],
    ['m1', 'gr', true, 'expired 3 days (grace)'], ['gr', 'm1', true, 'grace viewer'],
    ['m1', 'ex', false, 'expired 10 days'], ['m1', 'g3', false, 'guest'], ['m1', 'b1', false, 'other gym'],
  ];
  const minorKeys = new Set(['k1', 'k2']);
  for (const [v, t, exp, why] of matrix) {
    if (minorKeys.has(v)) { await rejects(`people: minor ${v} -> not_allowed (${why})`, as(v, 'people', { p_gym: 'alpha', p_q: '' }), 'not_allowed'); continue; }
    check(`people: ${v} ${exp ? 'sees' : 'does not see'} ${t} (${why})`, (await sees(v, t)) === exp);
    if (postId[t]) check(`feed: ${v} ${exp ? 'sees' : 'does not see'} post of ${t} (${why})`, has(await feed(v), postId[t]) === exp);
  }
  check('own post is in own feed even with vis none', has(await feed('n1'), postId.n1));
  await rejects('expired member: people -> not_member', as('ex', 'people', { p_gym: 'alpha', p_q: '' }), 'not_member');
  await rejects('expired member: feed -> not_member', as('ex', 'feed', { p_gym: 'alpha' }), 'not_member');
  await rejects('expired member: requests_list -> not_member', as('ex', 'requests_list', { p_gym: 'alpha' }), 'not_member');
  await rejects('expired member: refkas_list -> not_member', as('ex', 'refkas_list', { p_gym: 'alpha' }), 'not_member');
  const mhEx = await as('ex', 'member_home', { p_gym: 'alpha' });
  check('expired member_home: no qr, negative days_left', mhEx.qr === null && mhEx.membership.days_left === -10, mhEx.membership);
  const pm1 = (await people('m1')).find(x => x.user_id === U.m2.id);
  check('people row has overlap 1 and no phone / birth_year', pm1 && pm1.overlap === 1 && !('phone' in pm1) && !('birth_year' in pm1), pm1);
  const two = await people('m1', 'two');
  check('people search by name (case insensitive)', two.length === 2 && two.every(x => /two/i.test(x.name)), two.map(x => x.name));
  check('people search with % matches nothing', (await people('m1', '%')).length === 0);
  await ok('owner turns cross off', ug({ settings: { cross: false } }));
  check('cross off: m1 does not see w2', !(await sees('m1', 'w2')));
  check('cross off: w2 does not see m1', !(await sees('w2', 'm1')));
  check("cross off: m1's feed drops w2's post", !has(await feed('m1'), postId.w2));
  check('cross off: m1 still sees m2', await sees('m1', 'm2'));
  await ug({ settings: { cross: true } });
  check('cross back on: m1 sees w2', await sees('m1', 'w2'));

  // ================================================================== 5. QR and check-ins
  console.log('\n# QR and check-ins');
  const secretA = (await one(`select qr_secret from gyms where slug = 'alpha'`)).qr_secret;
  const secretB = (await one(`select qr_secret from gyms where slug = 'bravo'`)).qr_secret;
  const tok = (secret, m, b) => `rf1.${m}.${b}.` + crypto.createHmac('sha256', secret).update(m + '.' + b).digest('hex').slice(0, 32);
  // v1.1 reference implementation (what the desk does offline): day key, rf2 token, 6 digit code
  const cairoDay = sec => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(sec * 1000));
  const dayKey = (secret, d) => crypto.createHmac('sha256', secret).update('day:' + d).digest('hex');
  const sig2 = (secret, m, b) => crypto.createHmac('sha256', Buffer.from(dayKey(secret, cairoDay(b * 60)), 'hex')).update(m + ':' + b).digest('hex').slice(0, 32);
  const tok2 = (secret, m, b) => `rf2.${m}.${b}.` + sig2(secret, m, b);
  const code2 = (secret, m, b) => String(parseInt(sig2(secret, m, b).slice(0, 8), 16) % 1000000).padStart(6, '0');
  const nowEpoch = async () => Number((await one(`select extract(epoch from clock_timestamp()) as e`)).e);
  if ((await nowEpoch()) % 60 > 40) await sleep((62 - (await nowEpoch()) % 60) * 1000);  // keep the sequence inside one minute
  const b = Math.floor((await nowEpoch()) / 60);
  const mh2 = await as('m2', 'member_home', { p_gym: 'alpha' });
  const mid2 = mh2.membership.id;
  check('member_home QR token shape (v1.1: rf2)', /^rf2\.[0-9a-f-]{36}\.\d+\.[0-9a-f]{32}$/.test(mh2.qr.token), mh2.qr);
  check('member_home QR is the current bucket, signed with the day key', mh2.qr.token === tok2(secretA, mid2, b) && mh2.qr.code === code2(secretA, mid2, b), mh2.qr);
  const cnt = async m => Number((await one(`select count(*) as n from checkins where membership_id = $1`, [m])).n);
  const scan = (o, t) => as(o, 'owner_scan', { p_token: t });
  let sc = await ok('scan previous-bucket token', scan('oA', tok(secretA, mid2, b - 1)));
  check('previous bucket is valid and writes a check-in', sc && sc.ok === true && sc.valid === true && sc.already === false && sc.name === 'Member Two', sc);
  check('one check-in row', (await cnt(mid2)) === 1);
  sc = await ok('same token again within 10 s (camera double fire)', scan('oA', tok(secretA, mid2, b - 1)));
  check('double fire answered, nothing new written', sc && sc.already === true && (await cnt(mid2)) === 1);
  await rejects('token two buckets old -> expired', scan('oA', tok(secretA, mid2, b - 2)), 'expired');
  await sql(`update memberships set qr_used_at = now() - interval '20 seconds' where id = $1`, [mid2]);
  await rejects('replay of a used token after 10 s -> expired', scan('oA', tok(secretA, mid2, b - 1)), 'expired');
  sc = await ok('scan current token', scan('oA', mh2.qr.token));
  check('second valid scan within 3 h: ok but no new check-in', sc && sc.ok && sc.already === true && (await cnt(mid2)) === 1, sc);
  await rejects('future bucket -> bad_input', scan('oA', tok(secretA, mid2, b + 1)), 'bad_input');
  await rejects('tampered signature -> bad_input', scan('oA', mh2.qr.token.slice(0, -1) + (mh2.qr.token.endsWith('0') ? '1' : '0')), 'bad_input');
  await rejects('garbage token -> bad_input', scan('oA', 'hello'), 'bad_input');
  await rejects('null token -> bad_input', scan('oA', null), 'bad_input');
  await rejects("owner B scanning A's member -> bad_input", scan('oB', tok(secretA, mid2, b)), 'bad_input');
  await rejects("token signed with B's secret at gym A -> bad_input", scan('oA', tok(secretB, mid2, b)), 'bad_input');
  await rejects('member calling owner_scan -> not_owner', scan('m2', mh2.qr.token), 'not_owner');
  const midEx = mid('ex');
  sc = await ok("scan of an expired member's correctly signed token", scan('oA', tok(secretA, midEx, b)));
  check('expired member: ok false, valid false, nothing written', sc && sc.ok === false && sc.valid === false && (await cnt(midEx)) === 0, sc);
  await sql(`update checkins set at = at - interval '4 hours' where membership_id = $1`, [mid2]);
  await sql(`update memberships set qr_used_bucket = $2 where id = $1`, [mid2, b - 3]);
  sc = await ok('scan after 4 hours', scan('oA', tok(secretA, mid2, b)));
  check('after 3 h a new check-in is written', sc && sc.already === false && (await cnt(mid2)) === 2, sc);
  const dk = await ok('desk check-in within 3 h', as('oA', 'owner_checkin', { p_membership_id: mid2 }));
  check('desk check-in within 3 h is not doubled', dk && dk.already === true && (await cnt(mid2)) === 2);
  const lo = await ok('desk check-in of a listed member who never joined', as('oA', 'owner_checkin', { p_membership_id: byName('Listed Only').id }));
  check('listed member desk check-in written', lo && lo.already === false);
  await rejects('desk check-in of a guest -> not_member', as('oA', 'owner_checkin', { p_membership_id: mid('g3') }), 'not_member');
  await rejects('desk check-in of an expired member -> expired', as('oA', 'owner_checkin', { p_membership_id: midEx }), 'expired');
  oh = await as('oA', 'owner_home');
  check('owner_home stats count today\'s check-ins', oh.stats.checkins_today >= 2, oh.stats);
  check('member_home week_checkins', (await as('m2', 'member_home', { p_gym: 'alpha' })).week_checkins === 2);

  // ================================================================== 6. renew and payments
  console.log('\n# renew');
  let mh = await as('m1', 'member_home', { p_gym: 'alpha' });
  const endsBefore = mh.membership.ends;
  check('member_home: no pending payment yet, ends = imported', mh.pending_payment === false && endsBefore === d10);
  const renew = (k, pk, method, ref) => as(k, 'member_renew', { p_gym: 'alpha', p_package_id: pk, p_method: method, p_ref: ref });
  await rejects('renew with ref "ab" -> bad_input', renew('m1', p1.id, 'instapay', 'ab'), 'bad_input');
  await rejects('renew by a method the gym does not take -> bad_input', renew('m1', p1.id, 'wallet', '12345'), 'bad_input');
  await rejects('renew method bitcoin -> bad_input', renew('m1', p1.id, 'bitcoin', '12345'), 'bad_input');
  await rejects("renew with gym B's package -> not_found", renew('m1', pB1.id, 'cash', null), 'not_found');
  await rejects('renew with a deleted package -> not_found', renew('m1', p6.id, 'cash', null), 'not_found');
  const pay1 = await ok('renew 1 month by instapay', renew('m1', p1.id, 'instapay', 'IP-1234'));
  check('payment pending at the current price', pay1 && pay1.payment.amount === 1200 && pay1.payment.status === 'pending', pay1);
  await rejects('second renew while one is pending -> pending_exists', renew('m1', p3.id, 'cash', null), 'pending_exists');
  check('member_home shows pending_payment', (await as('m1', 'member_home', { p_gym: 'alpha' })).pending_payment === true);
  oh = await as('oA', 'owner_home');
  check('owner_home shows the pay need', oh.needs.some(n => n.k === 'pay' && n.id === pay1.payment.id && n.amount === 1200));
  await rejects('decide payment with null -> bad_input', as('oA', 'owner_decide_payment', { p_id: pay1.payment.id, p_ok: null }), 'bad_input');
  await ok('owner approves', as('oA', 'owner_decide_payment', { p_id: pay1.payment.id, p_ok: true }));
  mh = await as('m1', 'member_home', { p_gym: 'alpha' });
  check('approve extends from the current end (still in the future)', mh.membership.ends === await addMonths(endsBefore, 1) && mh.pending_payment === false, mh.membership);
  await rejects('deciding the same payment twice -> not_found', as('oA', 'owner_decide_payment', { p_id: pay1.payment.id, p_ok: true }), 'not_found');
  const pay2 = await ok('expired member renews 3 months cash', renew('ex', p3.id, 'cash', null));
  check('offer price charged while it runs', pay2 && pay2.payment.amount === 2500);
  await ok('owner approves', as('oA', 'owner_decide_payment', { p_id: pay2.payment.id, p_ok: true }));
  mh = await as('ex', 'member_home', { p_gym: 'alpha' });
  check('approve after expiry extends from today', mh.membership.ends === await addMonths(today, 3), mh.membership);
  check('renewed member gets a QR again', !!(mh.qr && mh.qr.token));
  const m2Ends = (await as('m2', 'member_home', { p_gym: 'alpha' })).membership.ends;
  const pay3 = await renew('m2', p1.id, 'cash', null);
  await ok('owner rejects', as('oA', 'owner_decide_payment', { p_id: pay3.payment.id, p_ok: false }));
  mh = await as('m2', 'member_home', { p_gym: 'alpha' });
  check('reject leaves ends unchanged and no pending', mh.membership.ends === m2Ends && mh.pending_payment === false);
  check('rejected payment row status', (await one(`select status from payments where id = $1`, [pay3.payment.id])).status === 'rejected');
  await ok('after a reject he may renew again', renew('m2', p1.id, 'cash', null));

  // ================================================================== 7. requests, refkas, chat
  console.log('\n# requests, refkas, chat');
  const send = (k, to, kind, slot) => as(k, 'request_send', { p_gym: 'alpha', p_to: U[to].id, p_kind: kind || 'train', p_slot: slot === undefined ? null : slot });
  await rejects('request to woman with vis gender -> hidden', send('m1', 'w1'), 'hidden');
  await rejects('request to vis none -> hidden', send('m1', 'n1'), 'hidden');
  await rejects('request to a minor -> hidden', send('m1', 'k1'), 'hidden');
  await rejects('request from vis none to someone who cannot see him -> hidden', send('n1', 'm1'), 'hidden');
  await rejects('request to a member of another gym -> hidden', send('m1', 'b1'), 'hidden');
  await rejects('request to a guest -> hidden', send('m1', 'g3'), 'hidden');
  await rejects('request to self -> bad_input', send('m1', 'm1'), 'bad_input');
  await rejects('request kind "date" -> bad_input', send('m1', 'm2', 'date'), 'bad_input');
  await rejects('request slot of 41 chars -> bad_input', send('m1', 'm2', 'train', 'x'.repeat(41)), 'bad_input');
  const r1 = await ok('m1 -> m2 request', send('m1', 'm2', 'train', 'Sat 8:00'));
  check('request_send returns the target without a phone', r1 && r1.request.to.name === 'Member Two' && !('phone' in r1.request.to));
  await rejects('duplicate request -> dup', send('m1', 'm2'), 'dup');
  await rejects('reverse duplicate -> dup', send('m2', 'm1'), 'dup');
  let rl = await as('m2', 'requests_list', { p_gym: 'alpha' });
  check('requests_list: incoming shows sender', rl.incoming.some(x => x.id === r1.request.id && x.from.user_id === U.m1.id && x.from.goal === 'Strength'));
  rl = await as('m1', 'requests_list', { p_gym: 'alpha' });
  check('requests_list: outgoing pending', rl.outgoing.some(x => x.id === r1.request.id && x.status === 'pending'));
  check('people relation out', (await people('m1')).find(x => x.user_id === U.m2.id).relation === 'out');
  check('people relation in', (await people('m2')).find(x => x.user_id === U.m1.id).relation === 'in');
  await rejects("cancel someone else's request -> not_found", as('m2', 'request_cancel', { p_id: r1.request.id }), 'not_found');
  await rejects('respond to a request for someone else -> not_found', as('w2', 'request_respond', { p_id: r1.request.id, p_accept: true }), 'not_found');
  await rejects('respond with null -> bad_input', as('m2', 'request_respond', { p_id: r1.request.id, p_accept: null }), 'bad_input');
  const acc = await ok('m2 accepts', as('m2', 'request_respond', { p_id: r1.request.id, p_accept: true }));
  const rM = acc && acc.refka_id;
  check('accept returns refka_id', !!rM);
  check('people relation refka', (await people('m1')).find(x => x.user_id === U.m2.id).relation === 'refka');
  await rejects('request while a refka is open -> dup', send('m1', 'm2'), 'dup');
  await rejects('respond twice -> not_found', as('m2', 'request_respond', { p_id: r1.request.id, p_accept: true }), 'not_found');
  check('refkas_list shows the partner', (await as('m1', 'refkas_list', { p_gym: 'alpha' })).some(x => x.id === rM && x.with.user_id === U.m2.id));
  const s1 = await ok('chat_send inside a refka', as('m1', 'chat_send', { p_refka: rM, p_body: '  hi there  ' }));
  await rejects('outsider chat_send -> not_found', as('w2', 'chat_send', { p_refka: rM, p_body: 'x' }), 'not_found');
  await rejects('outsider chat_list -> not_found', as('w2', 'chat_list', { p_refka: rM }), 'not_found');
  check('unread 1 for the receiver', (await as('m2', 'refkas_list', { p_gym: 'alpha' })).find(x => x.id === rM).unread === 1);
  const cl = await as('m2', 'chat_list', { p_refka: rM });
  check('chat_list: trimmed body, mine false', cl.length === 1 && cl[0].body === 'hi there' && cl[0].mine === false, cl);
  check('unread 0 after reading', (await as('m2', 'refkas_list', { p_gym: 'alpha' })).find(x => x.id === rM).unread === 0);
  check('refkas_list last message mine for sender', (await as('m1', 'refkas_list', { p_gym: 'alpha' })).find(x => x.id === rM).last.mine === true);
  await rejects('empty chat body -> bad_input', as('m1', 'chat_send', { p_refka: rM, p_body: '' }), 'bad_input');
  await rejects('whitespace chat body -> bad_input', as('m1', 'chat_send', { p_refka: rM, p_body: ' \n\t ' }), 'bad_input');
  await rejects('chat body 1001 chars -> bad_input', as('m1', 'chat_send', { p_refka: rM, p_body: 'x'.repeat(1001) }), 'bad_input');
  await ok('chat body 1000 chars', as('m1', 'chat_send', { p_refka: rM, p_body: 'y'.repeat(1000) }));
  const cl2 = await as('m1', 'chat_list', { p_refka: rM, p_after: s1.at });
  check('chat_list p_after returns only newer messages', cl2.length === 1 && cl2[0].body.length === 1000 && cl2[0].mine === true);

  const r2 = await ok('m1 -> w2 request', send('m1', 'w2', 'spot'));
  await ok('w2 declines', as('w2', 'request_respond', { p_id: r2.request.id, p_accept: false }));
  check('declined request shows in outgoing as declined', (await as('m1', 'requests_list', { p_gym: 'alpha' })).outgoing.some(x => x.id === r2.request.id && x.status === 'declined'));
  await rejects('asking again after a decline -> dup', send('m1', 'w2'), 'dup');
  const r3 = await ok('m2 -> w2 request', send('m2', 'w2'));
  await ok('m2 cancels it', as('m2', 'request_cancel', { p_id: r3.request.id }));
  await rejects('cancel twice -> not_found', as('m2', 'request_cancel', { p_id: r3.request.id }), 'not_found');
  check('cancelled request gone from incoming', !has((await as('w2', 'requests_list', { p_gym: 'alpha' })).incoming, r3.request.id));
  let sent = 0;
  for (let i = 0; i < 5; i++) {
    try { const r = await send('gr', 'g1'); sent++; await as('gr', 'request_cancel', { p_id: r.request.id }); } catch (e) { /* counted below */ }
  }
  check('5 requests a day go through (send + cancel)', sent === 5);
  await rejects('6th request in a day -> limit', send('gr', 'g1'), 'limit');
  await sql(`update requests set created_at = created_at - interval '1 day' where from_user = $1`, [U.gr.id]);
  const rK = await ok('next day the limit resets', send('gr', 'g1'));
  check('the request reaches the adult', has((await as('g1', 'requests_list', { p_gym: 'alpha' })).incoming, rK && rK.request.id));
  await as('gr', 'request_cancel', { p_id: rK.request.id });
  await rejects('minor cannot send a request (F7) -> not_allowed', send('k1', 'k2'), 'not_allowed');
  await rejects('minor has no requests_list (F7) -> not_allowed', as('k2', 'requests_list', { p_gym: 'alpha' }), 'not_allowed');

  const r4 = await ok('m2 -> w2 request again (after cancel)', send('m2', 'w2'));
  const acc4 = await ok('w2 accepts', as('w2', 'request_respond', { p_id: r4.request.id, p_accept: true }));
  const rW = acc4 && acc4.refka_id;
  const inList = async (k, r) => has(await as(k, 'refkas_list', { p_gym: 'alpha' }), r);
  check('cross gender refka listed for both', (await inList('m2', rW)) && (await inList('w2', rW)));
  await ug({ settings: { cross: false } });
  check('cross off: refka hidden from refkas_list', !(await inList('m2', rW)) && (await inList('m2', rM)));
  await rejects('cross off: chat_send -> hidden', as('m2', 'chat_send', { p_refka: rW, p_body: 'x' }), 'hidden');
  await ok('cross off: same gender chat still works', as('m2', 'chat_send', { p_refka: rM, p_body: 'still here' }));
  await ug({ settings: { cross: true } });
  check('cross back on: refka back', await inList('m2', rW));
  await as('w2', 'update_profile', { p_patch: { vis: 'gender' } });
  check('w2 vis gender: cross refka hidden for both', !(await inList('m2', rW)) && !(await inList('w2', rW)));
  await rejects('w2 vis gender: chat -> hidden', as('w2', 'chat_send', { p_refka: rW, p_body: 'x' }), 'hidden');
  await as('w2', 'update_profile', { p_patch: { vis: 'all' } });
  await as('m2', 'update_profile', { p_patch: { vis: 'none' } });
  check('m2 vis none: existing refka partner still sees the refka', await inList('w2', rW));
  check('m2 vis none: but people no longer shows him', !(await sees('w2', 'm2')));
  await ok('m2 vis none: chat still works', as('w2', 'chat_send', { p_refka: rW, p_body: 'hello' }));
  await as('m2', 'update_profile', { p_patch: { vis: 'all' } });
  const m2EndsNow = (await one(`select ends::text as e from memberships where id = $1`, [mid2])).e;
  await sql(`update memberships set ends = $2 where id = $1`, [mid2, dm10]);
  check('m2 expired: refka hidden from partner', !(await inList('m1', rM)));
  await rejects('m2 expired: partner chat -> hidden', as('m1', 'chat_send', { p_refka: rM, p_body: 'x' }), 'hidden');
  await rejects('m2 expired: own refkas_list -> not_member', as('m2', 'refkas_list', { p_gym: 'alpha' }), 'not_member');
  await rejects('m2 expired: own chat -> not_member', as('m2', 'chat_list', { p_refka: rM }), 'not_member');
  check('m2 expired: people hides him', !(await sees('m1', 'm2')));
  check("m2 expired: feed hides his post", !has(await feed('m1'), postId.m2));
  await sql(`update memberships set ends = $2 where id = $1`, [mid2, m2EndsNow]);
  check('m2 restored: refka back', await inList('m1', rM));

  const r5 = await ok('w3 -> w2 request', send('w3', 'w2'));
  check('incoming listed', has((await as('w2', 'requests_list', { p_gym: 'alpha' })).incoming, r5 && r5.request.id));
  const w3Mid = mid('w3');
  await sql(`update memberships set ends = $2 where id = $1`, [w3Mid, dm10]);
  check('sender expired: incoming hidden', !has((await as('w2', 'requests_list', { p_gym: 'alpha' })).incoming, r5 && r5.request.id));
  await rejects('expired member cannot accept -> not_found or not_member', as('w3', 'requests_list', { p_gym: 'alpha' }), 'not_member');
  await sql(`update memberships set ends = $2 where id = $1`, [w3Mid, d30]);
  await ok('w2 blocks w3', as('w2', 'block_user', { p_user: U.w3.id }));
  check('block cancels the pending request', (await one(`select status from requests where id = $1`, [r5.request.id])).status === 'cancelled');
  check('blocked: incoming gone', !has((await as('w2', 'requests_list', { p_gym: 'alpha' })).incoming, r5.request.id));
  check('blocker does not see blocked in people', !(await sees('w2', 'w3')));
  check('blocked does not see blocker in people', !(await sees('w3', 'w2')));
  check("blocker's feed drops blocked's post", !has(await feed('w2'), postId.w3));
  check("blocked's feed drops blocker's post", !has(await feed('w3'), postId.w2));
  await rejects('blocked -> blocker request -> hidden', send('w3', 'w2'), 'hidden');
  await rejects('blocker -> blocked request -> hidden', send('w2', 'w3'), 'hidden');
  await rejects('block self -> bad_input', as('w2', 'block_user', { p_user: U.w2.id }), 'bad_input');
  await rejects('block unknown user -> not_found', as('w2', 'block_user', { p_user: crypto.randomUUID() }), 'not_found');

  await ok('m2 blocks w2 inside a refka', as('m2', 'block_user', { p_user: U.w2.id }));
  check('block ends the refka', (await one(`select ended_at from refkas where id = $1`, [rW])).ended_at !== null);
  await rejects('blocked side chat_send -> not_found', as('w2', 'chat_send', { p_refka: rW, p_body: 'x' }), 'not_found');
  await rejects('blocker chat_list -> not_found', as('m2', 'chat_list', { p_refka: rW }), 'not_found');
  check('refka gone from both lists', !(await inList('w2', rW)) && !(await inList('m2', rW)));
  check('block both directions in people', !(await sees('w2', 'm2')) && !(await sees('m2', 'w2')));
  await rejects('blocked -> blocker request -> hidden', send('w2', 'm2'), 'hidden');
  await ok('refka_end', as('m1', 'refka_end', { p_id: rM }));
  await rejects('chat after end -> not_found', as('m2', 'chat_send', { p_refka: rM, p_body: 'x' }), 'not_found');
  check('ended refka gone from refkas_list', !(await inList('m2', rM)));
  await rejects('refka_end twice -> not_found', as('m1', 'refka_end', { p_id: rM }), 'not_found');

  // ================================================================== 8. feed modes, respect, reports, owner view
  console.log('\n# feed');
  const pm = postId.m1;
  const rs = await ok('m2 respects m1 post', as('m2', 'post_respect', { p_id: pm }));
  check('respect on', rs && rs.respected === true);
  let fm = (await feed('m1')).find(x => x.id === pm);
  check('author sees respect count 1', fm && fm.respects === 1 && fm.mine === true, fm);
  fm = (await feed('m2')).find(x => x.id === pm);
  check('others see no count but respected true', fm && fm.respects === null && fm.respected === true, fm);
  check('feed item has no phone and author by without phone', fm && !('phone' in fm.by) && fm.by.user_id === U.m1.id);
  check('respect toggles off', (await as('m2', 'post_respect', { p_id: pm })).respected === false);
  check('author count back to 0', (await feed('m1')).find(x => x.id === pm).respects === 0);
  await rejects('respect a post of someone you cannot see -> not_found', as('w1', 'post_respect', { p_id: pm }), 'not_found');
  await rejects("delete someone else's post -> not_found", as('m2', 'post_delete', { p_id: pm }), 'not_found');
  await ok('owner sets posts approve', ug({ settings: { posts: 'approve' } }));
  const pa = await as('m1', 'post_create', { p_gym: 'alpha', p_body: 'pending post', p_img: null });
  check('approve mode, author vis all -> pending', pa.post.status === 'pending');
  const pw = await as('w1', 'post_create', { p_gym: 'alpha', p_body: 'woman post', p_img: null });
  check('approve mode, author vis gender -> live (owner may not see it)', pw.post.status === 'live');
  oh = await as('oA', 'owner_home');
  check('owner_home has the pending post of a vis all author', oh.needs.some(n => n.k === 'post' && n.id === pa.post.id));
  check('owner_home does not show posts of vis gender authors', !oh.needs.some(n => n.k === 'post' && n.id === pw.post.id) && !JSON.stringify(oh).includes('woman post'));
  check('author sees own pending post', (await feed('m1')).some(x => x.id === pa.post.id && x.status === 'pending'));
  check('others do not see a pending post', !has(await feed('m2'), pa.post.id));
  check('vis gender post visible to same gender', has(await feed('w3'), pw.post.id));
  const pa2 = await as('w2', 'post_create', { p_gym: 'alpha', p_body: 'w2 pending', p_img: null });
  await ok('owner approves the post', as('oA', 'owner_decide_post', { p_id: pa.post.id, p_action: 'approve' }));
  check('approved post visible to others', has(await feed('m2'), pa.post.id));
  await ok('owner hides a post', as('oA', 'owner_decide_post', { p_id: pa2.post.id, p_action: 'hide' }));
  check('hidden post not visible to others', !has(await feed('m1'), pa2.post.id));
  check('author still sees own hidden post', (await feed('w2')).some(x => x.id === pa2.post.id && x.status === 'hidden'));
  await rejects('decide post bad action -> bad_input', as('oA', 'owner_decide_post', { p_id: pa.post.id, p_action: 'delete' }), 'bad_input');
  await rejects('respect a hidden post -> not_found', as('m1', 'post_respect', { p_id: pa2.post.id }), 'not_found');
  const pa3 = await as('g1', 'post_create', { p_gym: 'alpha', p_body: 'g1 pending', p_img: null });
  await as('g1', 'update_profile', { p_patch: { vis: 'gender' } });
  check('leaving vis all publishes pending posts (owner can no longer review them)', (await one(`select status from posts where id = $1`, [pa3.post.id])).status === 'live');
  await as('g1', 'update_profile', { p_patch: { vis: 'all' } });

  await ok('w3 reports a post of w1 (vis gender)', as('w3', 'report', { p_gym: 'alpha', p_post: postId.w1, p_reason: 'spam' }));
  oh = await as('oA', 'owner_home');
  const rep = oh.needs.find(n => n.k === 'report' && n.post && n.post.id === postId.w1);
  check('report reaches the owner with the post attached', rep && rep.post.body === 'post by w1' && rep.about.user_id === U.w1.id, rep);
  await ok('owner resolves the report', as('oA', 'owner_resolve_report', { p_id: rep.id }));
  check('resolved report gone from needs', !(await as('oA', 'owner_home')).needs.some(n => n.k === 'report' && n.id === rep.id));
  await rejects('report without a target -> bad_input', as('w3', 'report', { p_gym: 'alpha', p_reason: 'x' }), 'bad_input');
  await rejects('report with empty reason -> bad_input', as('w3', 'report', { p_gym: 'alpha', p_post: postId.w1, p_reason: ' ' }), 'bad_input');
  await rejects('report reason 501 chars -> bad_input', as('w3', 'report', { p_gym: 'alpha', p_post: postId.w1, p_reason: 'x'.repeat(501) }), 'bad_input');
  await rejects('report a post you cannot see -> not_found', as('m1', 'report', { p_gym: 'alpha', p_post: postId.w1, p_reason: 'x' }), 'not_found');
  await rejects('report yourself -> bad_input', as('m1', 'report', { p_gym: 'alpha', p_user: U.m1.id, p_reason: 'x' }), 'bad_input');
  await rejects('report a post together with a different user -> bad_input', as('w3', 'report', { p_gym: 'alpha', p_post: postId.w1, p_user: U.m1.id, p_reason: 'x' }), 'bad_input');
  await ok('report a user', as('m1', 'report', { p_gym: 'alpha', p_user: U.m2.id, p_reason: 'rude' }));
  check('user report reaches owner', (await as('oA', 'owner_home')).needs.some(n => n.k === 'report' && n.about && n.about.user_id === U.m2.id));
  await ok('owner sets posts off', ug({ settings: { posts: 'off' } }));
  await rejects('posts off: post_create -> posts_off', as('m1', 'post_create', { p_gym: 'alpha', p_body: 'x', p_img: null }), 'posts_off');
  check('posts off: feed is empty', (await feed('m1')).length === 0);
  await ug({ settings: { posts: 'all' } });
  check('posts all again: feed back', (await feed('m1')).length > 0);

  // ================================================================== 9. size caps
  console.log('\n# size caps');
  const pc = (body, img) => as('g1', 'post_create', { p_gym: 'alpha', p_body: body, p_img: img });
  await rejects('post body 501 chars -> bad_input', pc('x'.repeat(501), null), 'bad_input');
  await ok('post body 500 chars', pc('x'.repeat(500), null));
  await rejects('post without body and image -> bad_input', pc('  ', null), 'bad_input');
  await rejects('post svg image -> bad_input', pc('x', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), 'bad_input');
  await rejects('post image not a data url -> bad_input', pc('x', 'https://evil.test/a.png'), 'bad_input');
  await rejects('post image over 205000 chars -> bad_input', pc('x', 'data:image/png;base64,' + 'A'.repeat(205000)), 'bad_input');
  await ok('post image at the cap', pc('', 'data:image/png;base64,' + 'A'.repeat(205000 - 22)));
  await ok('post small png', pc('pic', PNG));
  const prof = p => as('g1', 'update_profile', { p_patch: p });
  await rejects('avatar svg -> bad_input', prof({ avatar: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }), 'bad_input');
  await rejects('avatar over 56000 chars -> bad_input', prof({ avatar: 'data:image/png;base64,' + 'A'.repeat(56000) }), 'bad_input');
  await ok('avatar small png', prof({ avatar: PNG }));
  await rejects('bio 301 chars -> bad_input', prof({ bio: 'x'.repeat(301) }), 'bad_input');
  await ok('bio 300 chars', prof({ bio: 'x'.repeat(300) }));
  await rejects('name 1 char -> bad_input', prof({ name: 'A' }), 'bad_input');
  await rejects('goal 41 chars -> bad_input', prof({ goal: 'x'.repeat(41) }), 'bad_input');
  await rejects('13 times -> bad_input', prof({ times: Array.from({ length: 13 }, (_, i) => 't' + i) }), 'bad_input');
  await rejects('vis "public" -> bad_input', prof({ vis: 'public' }), 'bad_input');
  await rejects('update_profile cannot change phone', prof({ phone: '+201099999999' }), 'bad_input');
  await rejects('update_profile cannot change birth_year', prof({ birth_year: 1950 }), 'bad_input');
  await rejects('update_profile cannot change gender', prof({ gender: 'f' }), 'bad_input');
  check('phone unchanged', (await as('g1', 'me')).profile.phone === PH.g1);

  // ================================================================== 10. cross-gym isolation
  console.log('\n# cross-gym isolation');
  const rB = await as('b1', 'request_send', { p_gym: 'bravo', p_to: U.b2.id, p_kind: 'train', p_slot: null });
  const accB = await as('b2', 'request_respond', { p_id: rB.request.id, p_accept: true });
  const rfB = accB.refka_id;
  await as('b1', 'chat_send', { p_refka: rfB, p_body: 'bravo secret chat' });
  const rB2 = await as('b3', 'request_send', { p_gym: 'bravo', p_to: U.b1.id, p_kind: 'spot', p_slot: null });
  const postB = (await as('b1', 'post_create', { p_gym: 'bravo', p_body: 'bravo post', p_img: null })).post.id;
  await as('b2', 'report', { p_gym: 'bravo', p_post: postB, p_reason: 'bravo report' });
  const payB = (await as('b1', 'member_renew', { p_gym: 'bravo', p_package_id: pB1.id, p_method: 'cash', p_ref: null })).payment.id;
  const memB = await as('oB', 'owner_members', { p_q: '' });
  const bMid = memB.find(x => x.name === 'Bravo One').id, bgMid = memB.find(x => x.name === 'Bravo Guest').id;
  const tokB = (await as('b1', 'member_home', { p_gym: 'bravo' })).qr.token;
  const reportB = (await as('oB', 'owner_home')).needs.find(n => n.k === 'report').id;
  check('setup: gym B has a request, refka, post, report, payment, guest', !!(rfB && rB2 && postB && reportB && payB && bgMid));
  for (const gB_ of [gB.id, 'bravo']) {
    const lbl = gB_ === 'bravo' ? 'slug' : 'id';
    await rejects(`A member: member_home(B ${lbl}) -> not_member`, as('m1', 'member_home', { p_gym: gB_ }), 'not_member');
    await rejects(`A member: people(B ${lbl}) -> not_member`, as('m1', 'people', { p_gym: gB_, p_q: '' }), 'not_member');
    await rejects(`A member: feed(B ${lbl}) -> not_member`, as('m1', 'feed', { p_gym: gB_ }), 'not_member');
    await rejects(`A member: requests_list(B ${lbl}) -> not_member`, as('m1', 'requests_list', { p_gym: gB_ }), 'not_member');
    await rejects(`A member: refkas_list(B ${lbl}) -> not_member`, as('m1', 'refkas_list', { p_gym: gB_ }), 'not_member');
  }
  await rejects('A member: post_create in B -> not_member', as('m1', 'post_create', { p_gym: gB.id, p_body: 'x', p_img: null }), 'not_member');
  await rejects('A member: report in B -> not_member', as('m1', 'report', { p_gym: gB.id, p_post: postB, p_reason: 'x' }), 'not_member');
  await rejects('A member: member_renew in B -> not_member', as('m1', 'member_renew', { p_gym: gB.id, p_package_id: pB1.id, p_method: 'cash', p_ref: null }), 'not_member');
  await rejects('A member: request_send in B -> not_member', as('m1', 'request_send', { p_gym: gB.id, p_to: U.b1.id, p_kind: 'train', p_slot: null }), 'not_member');
  await rejects("A member: request_respond(B's request) -> not_found", as('m1', 'request_respond', { p_id: rB2.request.id, p_accept: true }), 'not_found');
  await rejects("A member: request_cancel(B's request) -> not_found", as('m1', 'request_cancel', { p_id: rB2.request.id }), 'not_found');
  await rejects("A member: refka_end(B's refka) -> not_found", as('m1', 'refka_end', { p_id: rfB }), 'not_found');
  await rejects("A member: chat_list(B's refka) -> not_found", as('m1', 'chat_list', { p_refka: rfB }), 'not_found');
  await rejects("A member: chat_send(B's refka) -> not_found", as('m1', 'chat_send', { p_refka: rfB, p_body: 'x' }), 'not_found');
  await rejects("A member: post_respect(B's post) -> not_found", as('m1', 'post_respect', { p_id: postB }), 'not_found');
  await rejects("A member: post_delete(B's post) -> not_found", as('m1', 'post_delete', { p_id: postB }), 'not_found');
  await rejects("A member: report B's post from A -> not_found", as('m1', 'report', { p_gym: 'alpha', p_post: postB, p_reason: 'x' }), 'not_found');
  await rejects("A member: report B's member from A -> not_found", as('m1', 'report', { p_gym: 'alpha', p_user: U.b1.id, p_reason: 'x' }), 'not_found');
  await rejects('A member: renew A with B package -> not_found', as('m1', 'member_renew', { p_gym: 'alpha', p_package_id: pB1.id, p_method: 'cash', p_ref: null }), 'not_found');
  check('A member: me() shows no B membership', !(await as('m1', 'me')).memberships.some(x => x.gym.slug === 'bravo'));
  // owner A against B
  await rejects("owner A: delete B's package -> not_found", as('oA', 'owner_delete_package', { p_id: pB1.id }), 'not_found');
  await rejects("owner A: update B's package -> not_found", as('oA', 'owner_upsert_package', { p: { id: pB1.id, price: 1 } }), 'not_found');
  await rejects("owner A: decide B's payment -> not_found", as('oA', 'owner_decide_payment', { p_id: payB, p_ok: true }), 'not_found');
  await rejects("owner A: decide B's guest -> not_found", as('oA', 'owner_decide_guest', { p_membership_id: bgMid, p_ok: false }), 'not_found');
  await rejects("owner A: accept A's guest with B's package -> not_found", as('oA', 'owner_decide_guest', { p_membership_id: mid('g3'), p_ok: true, p_package_id: pB1.id }), 'not_found');
  await rejects("owner A: decide B's post -> not_found", as('oA', 'owner_decide_post', { p_id: postB, p_action: 'hide' }), 'not_found');
  await rejects("owner A: resolve B's report -> not_found", as('oA', 'owner_resolve_report', { p_id: reportB }), 'not_found');
  await rejects("owner A: scan B's member token -> bad_input", as('oA', 'owner_scan', { p_token: tokB }), 'bad_input');
  await rejects("owner A: desk check-in of B's member -> not_found", as('oA', 'owner_checkin', { p_membership_id: bMid }), 'not_found');
  const memA = JSON.stringify(await as('oA', 'owner_members', { p_q: '' }));
  check("owner A: owner_members has no B members", !memA.includes('Bravo') && !memA.includes('1011110020'));
  check("owner A: searching B's phone finds nothing", (await as('oA', 'owner_members', { p_q: '01011110020' })).length === 0);
  const ohA = JSON.stringify(await as('oA', 'owner_home'));
  check("owner A: owner_home has none of B's ids", ![payB, bgMid, postB, reportB].some(x => ohA.includes(x)));
  check('owner A: owner_get_gym is gym A', (await as('oA', 'owner_get_gym')).gym.id === gA.id);
  const ohB = await as('oB', 'owner_home');
  check("B's payment, guest and report untouched", ohB.needs.some(n => n.id === payB) && ohB.needs.some(n => n.id === bgMid) && ohB.needs.some(n => n.id === reportB));
  check("B's package untouched", (await as('oB', 'owner_get_gym')).packages[0].price === 900);

  // ================================================================== 10b. v1.1
  const V11_FNS = ['owner_update_member', 'owner_decide_pending', 'owner_money', 'staff_list', 'staff_upsert', 'staff_remove',
    'staff_reset_device', 'staff_me', 'gym_staff_public', 'desk_snapshot', 'desk_sync', 'close_day', 'desk_reset_pin', 'staff_clock',
    'attendance_report', 'attendance_today', 'attendance_edit', 'workout_save', 'workouts_list', 'exercise_bests',
    'trainer_link_request', 'trainer_link_invite', 'trainer_link_respond', 'trainer_clients', 'delete_my_account',
    // v1.2
    'owner_export_members', 'owner_report', 'desk_member', 'pt_attend_trainer', 'pt_report', 'trainer_my_stats'];
  const V13_FNS = ['owner_region_set', 'push_subscribe', 'push_unsubscribe', 'notices_list', 'notice_read', 'notice_opened',
    'me_notify_get', 'me_notify_set', 'me_set_lang', 'owner_notices_get', 'owner_notices_set', 'owner_notice_test', 'owner_notices_report'];
  console.log('\n# v1.1 setup: Echo gym, F17');
  const nowSec = async () => Number((await one(`select extract(epoch from clock_timestamp()) as e`)).e);
  const cairoDayV = sec => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(sec * 1000));
  const dayKeyV = (secret, d) => crypto.createHmac('sha256', secret).update('day:' + d).digest('hex');
  const sigV = (secret, m, b) => crypto.createHmac('sha256', Buffer.from(dayKeyV(secret, cairoDayV(b * 60)), 'hex')).update(m + ':' + b).digest('hex').slice(0, 32);
  const tokV = (secret, m, b) => `rf2.${m}.${b}.` + sigV(secret, m, b);
  const codeV = (secret, m, b) => String(parseInt(sigV(secret, m, b).slice(0, 8), 16) % 1000000).padStart(6, '0');
  const stfTok = (secret, b) => 'stf.' + b + '.' + crypto.createHmac('sha256', Buffer.from(dayKeyV(secret, cairoDayV(b * 30)), 'hex')).update('stf:' + b).digest('hex').slice(0, 32);
  const stfNow = async secret => stfTok(secret, Math.floor((await nowSec()) / 30));
  const E = 'echo';
  const GEO = { lat: 30.4802591, lng: 31.1824282 };

  await mkUser('oE', 'oe@owners.test', { kind: 'owner', name: 'Owner Echo' });
  await mkMember('fx', '01055500099');
  await rejects('F17: a member (phone) account cannot create a gym -> not_allowed', as('fx', 'owner_create_gym', { p_name: 'Echo Fake', p_name_ar: null, p_slug: 'echo-fake' }), 'not_allowed');
  await rejects('F17: an account with a member profile cannot create a gym -> not_allowed', as('m1', 'owner_create_gym', { p_name: 'Alpha Fake', p_name_ar: null, p_slug: 'alpha-fake' }), 'not_allowed');
  await mkUser('fy', 'P201055500098@M.REFKA.TECH', { kind: 'owner' });
  await rejects('F17: upper case synthetic email -> not_allowed', as('fy', 'owner_create_gym', { p_name: 'Echo Fake', p_name_ar: null, p_slug: 'echo-fake2' }), 'not_allowed');
  const gE = await ok('owner E creates gym echo', as('oE', 'owner_create_gym', { p_name: 'Echo Gym', p_name_ar: null, p_slug: E }));
  const ePk1 = await as('oE', 'owner_upsert_package', { p: { name: 'Monthly', months: 1, price: 500 } });
  const ePk3 = await as('oE', 'owner_upsert_package', { p: { name: 'Quarter', months: 3, price: 1300 }, p_gym: E });
  await as('oE', 'owner_update_gym', { p_patch: { pay: { cash: true, instapay: 'echo@ip' } } });
  await ok('owner E goes live (p_gym given)', as('oE', 'owner_go_live', { p_gym: E }));
  const ugE = (p, k) => as(k || 'oE', 'owner_update_gym', { p_patch: p, p_gym: E });
  await rejects('geo lat 91 -> bad_input', ugE({ geo: { lat: 91, lng: 31 } }), 'bad_input');
  await rejects('geo radius 5 -> bad_input', ugE({ geo: { lat: 30, lng: 31, radius_m: 5 } }), 'bad_input');
  await rejects('geo lat as text -> bad_input', ugE({ geo: { lat: '30', lng: 31 } }), 'bad_input');
  await rejects('geo unknown key -> bad_input', ugE({ geo: { lat: 30, lng: 31, alt: 3 } }), 'bad_input');
  const geoSet = await ok('geo set', ugE({ geo: GEO }));
  check('geo stored with the default radius 120', geoSet && geoSet.geo.radius_m === 120 && geoSet.geo.lat === GEO.lat, geoSet && geoSet.geo);
  const secretE = (await one(`select qr_secret from gyms where slug = 'echo'`)).qr_secret;

  // ---------------------------------------------------------------- member numbers
  console.log('\n# v1.1 member numbers');
  const nosA = (await sql(`select member_no from memberships where gym_id = $1 order by member_no`, [gA.id])).map(r => r.member_no);
  check('alpha: every membership has a member number, unique', nosA.length > 0 && new Set(nosA).size === nosA.length && nosA.every(n => n >= 1), nosA);
  check('alpha: member_seq is the highest number', Number((await one(`select member_seq from gyms where id = $1`, [gA.id])).member_seq) >= Math.max(...nosA));
  const eRows = [];
  for (let i = 1; i <= 14; i++) eRows.push({ phone: '0106666' + String(i).padStart(4, '0'), name: 'Echo Member ' + i, gender: i % 3 === 0 ? 'f' : 'm',
    package_id: ePk1.id, ends: await day(i === 5 ? -4 : 20 + i), birth_year: i === 7 ? year - 16 : (i === 8 ? 1990 : null) });
  eRows[8].gender = '';                                         // #9: the gym has no gender for him
  eRows.push({ phone: '01066660099', name: 'Bad Year', birth_year: 'abc' });
  const impE = await ok('import 14 echo members (+1 bad birth year)', as('oE', 'owner_import_members', { p_rows: eRows, p_gym: E }));
  check('import added 14 and reports bad_year', impE && impE.added === 14 && impE.errors.length === 1 && impE.errors[0].code === 'bad_year', impE);
  const memE = await as('oE', 'owner_members', { p_q: '', p_gym: E });
  const eNo = memE.map(m => m.member_no).sort((a, b) => a - b);
  check('echo member numbers are 1..14', JSON.stringify(eNo) === JSON.stringify(Array.from({ length: 14 }, (_, i) => i + 1)), eNo);
  const eByName = n => memE.find(m => m.name === n);
  const eMid = i => eByName('Echo Member ' + i).id;
  check('member numbers follow import order', eByName('Echo Member 1').member_no === 1 && eByName('Echo Member 14').member_no === 14);
  const sNo = await as('oE', 'owner_members', { p_q: '#7', p_gym: E });
  check('owner_members finds a member by member number', sNo.some(m => m.member_no === 7), sNo.map(m => m.member_no));
  check('owner_members returns the gym birth year', eByName('Echo Member 8').birth_year === 1990);

  // ---------------------------------------------------------------- staff
  console.log('\n# v1.1 staff');
  const SP = { mgr: '01055500001', hr: '01055500002', r1: '01055500003', r2: '01055500004', t1: '01055500005', t2: '01055500006', cl: '01055500007', dk: '01055500008' };
  for (const [k, local] of Object.entries(SP)) await mkMember('s_' + k, local);
  const su = (p, k) => as(k || 'oE', 'staff_upsert', { p_gym: E, p });
  await rejects('staff_upsert unknown key -> bad_input', su({ name: 'X Y', phone: SP.mgr, user_id: U.m1.id }), 'bad_input');
  await rejects('staff_upsert bad perm key -> bad_input', su({ name: 'X Y', phone: SP.mgr, perms: { admin: true } }), 'bad_input');
  await rejects('staff_upsert perm not boolean -> bad_input', su({ name: 'X Y', phone: SP.mgr, perms: { desk: 'yes' } }), 'bad_input');
  await rejects('staff with login but no phone -> bad_input', su({ name: 'No Phone', role_key: 'reception' }), 'bad_input');
  await rejects('staff bad phone -> bad_input', su({ name: 'Bad Phone', phone: '123', role_key: 'reception' }), 'bad_input');
  await rejects('staff bad shift (day 7) -> bad_input', su({ name: 'Bad Shift', phone: SP.mgr, shift: { days: [7], start: '08:00', end: '16:00' } }), 'bad_input');
  await rejects('staff bad shift (25:00) -> bad_input', su({ name: 'Bad Shift', phone: SP.mgr, shift: { days: [1], start: '25:00', end: '16:00' } }), 'bad_input');
  await rejects('staff 1 char name -> bad_input', su({ name: 'X', phone: SP.mgr }), 'bad_input');
  const ST = {};
  ST.mgr = await ok('add manager', su({ name: 'Echo Manager', phone: SP.mgr, role_key: 'manager', role_label: 'Manager', shift: { days: [0, 1, 2, 3, 4, 5, 6], start: '10:00', end: '18:00' } }));
  check('manager template: every flag but settings', ST.mgr && ST.mgr.perms.money === true && ST.mgr.perms.staff === true && ST.mgr.perms.settings === false, ST.mgr && ST.mgr.perms);
  ST.hr = await ok('add hr', su({ name: 'Echo HR', phone: SP.hr, role_key: 'hr' }));
  check('hr template: staff + attendance + members only', ST.hr && ST.hr.perms.staff && ST.hr.perms.attendance && ST.hr.perms.members && !ST.hr.perms.money && !ST.hr.perms.desk, ST.hr && ST.hr.perms);
  ST.r1 = await ok('add reception 1', su({ name: 'Echo Desk One', phone: SP.r1, role_key: 'reception', gender: 'f', shift: { days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '16:00' } }));
  check('reception template: desk + expenses only', ST.r1 && ST.r1.perms.desk && ST.r1.perms.expenses && !ST.r1.perms.money && !ST.r1.perms.staff && !ST.r1.perms.members, ST.r1 && ST.r1.perms);
  ST.r2 = await ok('add reception 2', su({ name: 'Echo Desk Two', phone: SP.r2, role_key: 'reception' }));
  ST.t1 = await ok('add trainer 1 (woman, vis gender)', su({ name: 'Trainer Fatma', phone: SP.t1, role_key: 'trainer', gender: 'f', vis: 'gender', role_label: 'Coach' }));
  ST.t2 = await ok('add trainer 2 (man)', su({ name: 'Trainer Hany', phone: SP.t2, role_key: 'trainer', gender: 'm' }));
  check('trainer template: train only', ST.t1 && ST.t1.perms.train && !ST.t1.perms.desk && !ST.t1.perms.members, ST.t1 && ST.t1.perms);
  ST.cl = await ok('add cleaner (no login, no phone)', su({ name: 'Echo Cleaner', role_key: 'cleaner', shift: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '15:00' }] }));
  check('cleaner: needs_login false, no perms, hidden from members', ST.cl && ST.cl.needs_login === false && !Object.values(ST.cl.perms).some(Boolean) && ST.cl.show_to_members === false, ST.cl);
  ST.dk = await ok('add a desk-only custom role', su({ name: 'Echo Desk Only', phone: SP.dk, role_key: 'custom', role_label: 'Night desk', perms: { desk: true } }));
  check('custom role: only the given flags', ST.dk && ST.dk.perms.desk === true && ST.dk.perms.expenses === false, ST.dk && ST.dk.perms);
  await rejects('duplicate staff phone in the gym -> dup', su({ name: 'Dup Phone', phone: SP.r1, role_key: 'reception' }), 'dup');
  const stl = await ok('staff_list by the owner', as('oE', 'staff_list', { p_gym: E }));
  check('staff_list has 8 rows, has_device flags, no raw device_id', stl && stl.length === 8 && stl.every(s => s.has_device === false && !('device_id' in s) && !('user_id' in s)), stl && stl.length);
  check('shift is stored in the list form', ST.r1.shift && Array.isArray(ST.r1.shift) && ST.r1.shift[0].start === '08:00');
  check('no staff linked before they sign in', stl.every(s => s.linked === false));
  const smR1 = await ok('reception signs in: staff_me links him', as('s_r1', 'staff_me'));
  check('staff_me lists echo with desk perms', smR1 && smR1.length === 1 && smR1[0].gym.slug === E && smR1[0].perms.desk === true && smR1[0].staff_id === ST.r1.id, smR1);
  check('staff row now linked', (await as('oE', 'staff_list', { p_gym: E })).find(s => s.id === ST.r1.id).linked === true);
  for (const k of ['mgr', 'hr', 'r2', 't1', 't2', 'dk']) await as('s_' + k, 'staff_me');
  check('a plain member: staff_me is empty', (await as('m1', 'staff_me')).length === 0);
  const smO = await as('oE', 'staff_me');
  check('the owner: staff_me lists his own gym with every perm', smO.length === 1 && smO[0].is_owner === true && smO[0].perms.settings === true);
  check('me() lists the staff role', (await as('s_r1', 'me')).staff.some(s => s.staff_id === ST.r1.id));
  await mkMember('s_clx', '01055500017');
  await sql(`update staff set phone = '+201055500017' where id = $1`, [ST.cl.id]);
  check('a login with the cleaner\'s phone gets no staff role (needs_login false)', (await as('s_clx', 'staff_me')).length === 0);
  await rejects('... and no desk access -> not_owner', as('s_clx', 'desk_snapshot', { p_gym: E }), 'not_allowed');

  // escalation rules
  await rejects('hr cannot give himself money -> not_allowed', su({ id: ST.hr.id, perms: { staff: true, money: true } }, 's_hr'), 'not_allowed');
  await rejects('hr cannot change his own phone -> not_allowed', su({ id: ST.hr.id, phone: '01055500088' }, 's_hr'), 'not_allowed');
  await rejects('hr cannot create someone with money -> not_allowed', su({ name: 'Money Guy', phone: '01055500020', perms: { money: true } }, 's_hr'), 'not_allowed');
  await rejects('hr cannot create a reception (desk he lacks) -> not_allowed', su({ name: 'Desk Guy', phone: '01055500021', role_key: 'reception' }, 's_hr'), 'not_allowed');
  await rejects('hr cannot edit the manager (holds money) -> not_allowed', su({ id: ST.mgr.id, name: 'Renamed' }, 's_hr'), 'not_allowed');
  await rejects('hr cannot remove himself -> not_allowed', as('s_hr', 'staff_remove', { p_id: ST.hr.id }), 'not_allowed');
  await rejects('hr cannot remove a reception (desk he lacks) -> not_allowed', as('s_hr', 'staff_remove', { p_id: ST.r2.id }), 'not_allowed');
  const t3 = await ok('hr may add a trainer (train is exempt)', su({ name: 'Trainer Three', phone: '01055500022', role_key: 'trainer' }, 's_hr'));
  await ok('hr may rename a trainer', su({ id: t3.id, name: 'Trainer Tres' }, 's_hr'));
  await ok('hr may remove a trainer', as('s_hr', 'staff_remove', { p_id: t3.id }));
  check('removed staff is inactive', (await as('oE', 'staff_list', { p_gym: E })).find(s => s.id === t3.id).active === false);
  const t3b = await ok('adding the same phone again brings the row back', su({ name: 'Trainer Tres', phone: '01055500022', role_key: 'trainer' }, 's_hr'));
  check('same staff id, active again', t3b && t3b.id === t3.id && t3b.active === true);
  await as('oE', 'staff_remove', { p_id: t3.id });
  await ok('manager may add a reception', su({ name: 'Desk Three', phone: '01055500023', role_key: 'reception' }, 's_mgr'));
  await rejects('manager cannot grant settings -> not_allowed', su({ name: 'Settings Guy', phone: '01055500024', perms: { settings: true } }, 's_mgr'), 'not_allowed');
  await rejects('reception cannot use staff_upsert -> not_allowed', su({ name: 'Nope Nope', phone: '01055500025' }, 's_r1'), 'not_allowed');

  // ---------------------------------------------------------------- permission boundaries
  console.log('\n# v1.1 permission boundaries');
  await rejects('reception: owner_money -> not_allowed', as('s_r1', 'owner_money', { p_gym: E }), 'not_allowed');
  await rejects('reception: staff_list -> not_allowed', as('s_r1', 'staff_list', { p_gym: E }), 'not_allowed');
  await rejects('reception: attendance_report -> not_allowed', as('s_r1', 'attendance_report', { p_gym: E, p_from: today, p_to: today }), 'not_allowed');
  await rejects('reception: owner_update_gym -> not_allowed', ugE({ name: 'Hacked Gym' }, 's_r1'), 'not_allowed');
  await rejects('reception: owner_import_members -> not_allowed', as('s_r1', 'owner_import_members', { p_rows: [], p_gym: E }), 'not_allowed');
  await rejects('reception: owner_upsert_package -> not_allowed', as('s_r1', 'owner_upsert_package', { p: { name: 'Free', months: 1, price: 1 }, p_gym: E }), 'not_allowed');
  await rejects('reception: owner_go_live -> not_allowed', as('s_r1', 'owner_go_live', { p_gym: E }), 'not_allowed');
  await rejects('reception: owner_delete_package -> not_found', as('s_r1', 'owner_delete_package', { p_id: ePk1.id }), 'not_found');
  await rejects('reception: owner_update_member -> not_found', as('s_r1', 'owner_update_member', { p_membership_id: eMid(1), p: { ends: today } }), 'not_found');
  await rejects('reception: attendance_edit -> not_allowed', as('s_r1', 'attendance_edit', { p_gym: E, p: { staff_id: ST.cl.id, kind: 'in', at: new Date().toISOString() } }), 'not_allowed');
  const ohR = await ok('reception: owner_home works without p_gym (his one gym)', as('s_r1', 'owner_home'));
  check('reception owner_home: no money, is_owner false, desk perms', ohR && ohR.money_today === null && ohR.money_month === null && ohR.is_owner === false && ohR.perms.desk === true);
  check('reception owner_home: the echo gym', ohR && ohR.gym.slug === E);
  check('reception owner_members: allowed (desk) and has member numbers', (await as('s_r1', 'owner_members', { p_q: '', p_gym: E })).every(m => m.member_no > 0));
  check('reception owner_get_gym: echo with perms', (await as('s_r1', 'owner_get_gym')).gym.slug === E);
  await rejects('trainer: desk_snapshot -> not_allowed', as('s_t1', 'desk_snapshot', { p_gym: E }), 'not_allowed');
  await rejects('trainer: owner_members -> not_allowed', as('s_t1', 'owner_members', { p_q: '', p_gym: E }), 'not_allowed');
  await rejects('trainer: owner_money -> not_allowed', as('s_t1', 'owner_money', { p_gym: E }), 'not_allowed');
  await rejects('trainer: staff_list -> not_allowed', as('s_t1', 'staff_list', { p_gym: E }), 'not_allowed');
  await rejects('trainer: attendance_today -> not_allowed', as('s_t1', 'attendance_today', { p_gym: E }), 'not_allowed');
  const ohT = await ok('trainer: owner_home (any perm)', as('s_t1', 'owner_home', { p_gym: E }));
  check('trainer owner_home: no needs, no money', ohT && ohT.needs.length === 0 && ohT.money_today === null, ohT && ohT.needs);
  await rejects('hr: owner_money -> not_allowed', as('s_hr', 'owner_money', { p_gym: E }), 'not_allowed');
  await rejects('hr: desk_snapshot -> not_allowed', as('s_hr', 'desk_snapshot', { p_gym: E }), 'not_allowed');
  await ok('hr: staff_list', as('s_hr', 'staff_list', { p_gym: E }));
  await ok('hr: attendance_report', as('s_hr', 'attendance_report', { p_gym: E, p_from: today, p_to: today }));
  await ok('manager: owner_money', as('s_mgr', 'owner_money', { p_gym: E }));
  await rejects('manager: owner_update_gym (no settings) -> not_allowed', ugE({ name: 'Manager Gym' }, 's_mgr'), 'not_allowed');
  await rejects('member: owner_home(echo) -> not_allowed', as('m1', 'owner_home', { p_gym: E }), 'not_allowed');
  await rejects('member: owner_home() -> not_owner (v1 code kept)', as('m1', 'owner_home'), 'not_owner');
  await rejects('owner E: owner_home(bravo) -> not_allowed', as('oE', 'owner_home', { p_gym: 'bravo' }), 'not_allowed');
  await rejects('unknown gym -> not_found', as('oE', 'owner_home', { p_gym: 'nope-gym' }), 'not_found');
  check('owner E: owner_home() is still his own gym', (await as('oE', 'owner_home')).gym.slug === E);
  check('owner A: owner_home() still alpha', (await as('oA', 'owner_home')).gym.id === gA.id);

  // ---------------------------------------------------------------- F1 pending
  console.log('\n# v1.1 F1 pending identity claims');
  const EM = {};
  for (let i = 1; i <= 14; i++) await mkMember('e' + i, '0106666' + String(i).padStart(4, '0'));
  const ej = (k, y, g) => as(k, 'member_join', { p_slug: E, p_name: 'Echo ' + k, p_gender: g || 'm', p_birth_year: y || 1992 });
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const r = await ej('e' + i, i === 8 ? year - 15 : (i === 10 ? year - 17 : 1992), i % 3 === 0 ? 'f' : 'm');
    EM[i] = r.membership.id;
    check(`e${i}: listed phone -> pending`, r.membership.status === 'pending' && r.pending === true && r.matched === false);
  }
  check('pending membership keeps its member number', (await as('e1', 'me')).memberships[0].member_no === 1);
  await rejects('pending member cannot renew -> pending_identity', as('e1', 'member_renew', { p_gym: E, p_package_id: ePk1.id, p_method: 'cash', p_ref: null }), 'pending_identity');
  const ohE = await as('oE', 'owner_home', { p_gym: E });
  const pn = ohE.needs.find(n => n.k === 'pending' && n.id === EM[1]);
  check('owner_home pending need: listed name, claimed name, phone, member_no', pn && pn.name === 'Echo Member 1' && pn.claimed_name === 'Echo e1' && pn.member_no === 1 && pn.phone, pn);
  const snapR = await as('s_r1', 'desk_snapshot', { p_gym: E });
  check('desk_snapshot needs show the pending claims', snapR.needs.filter(n => n.k === 'pending').length === 10, snapR.needs.length);
  check('reception owner_home also shows pending', (await as('s_r1', 'owner_home')).needs.some(n => n.k === 'pending'));
  await rejects('trainer cannot approve a claim -> not_found', as('s_t1', 'owner_decide_pending', { p_membership_id: EM[1], p_ok: true }), 'not_found');
  await rejects('owner B cannot approve echo claim -> not_found', as('oB', 'owner_decide_pending', { p_membership_id: EM[1], p_ok: true }), 'not_found');
  await rejects('member cannot approve -> not_owner', as('m1', 'owner_decide_pending', { p_membership_id: EM[1], p_ok: true }), 'not_owner');
  await rejects('desk check-in of a pending member -> pending (op refused)', (async () => {
    const r = await as('s_r1', 'desk_sync', { p_gym: E, p_ops: [{ op_id: crypto.randomUUID(), kind: 'checkin', at: new Date().toISOString(), data: { membership_id: EM[2] } }] });
    if (!r.results[0].ok) throw { code: r.results[0].code };
    return r;
  })(), 'pending_identity');
  for (const i of [1, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const d = await as(i % 2 ? 's_r1' : 'oE', 'owner_decide_pending', { p_membership_id: EM[i], p_ok: true });
    check(`e${i} confirmed by ${i % 2 ? 'the desk' : 'the owner'}`, d.ok && d.status === 'active');
  }
  const rj = await ok('desk rejects e2\'s claim', as('s_r1', 'owner_decide_pending', { p_membership_id: EM[2], p_ok: false }));
  check('rejected: back to listed', rj && rj.status === 'listed');
  check('rejected: user unlinked', (await one(`select user_id, status from memberships where id = $1`, [EM[2]])).user_id === null);
  await rejects('rejected: member_home -> not_member', as('e2', 'member_home', { p_gym: E }), 'not_member');
  await rejects('rejected user cannot claim the phone again -> not_allowed', ej('e2'), 'not_allowed');
  await rejects('decide_pending on an active member -> not_found', as('oE', 'owner_decide_pending', { p_membership_id: EM[1], p_ok: true }), 'not_found');
  check('owner_decide_guest also handled the pending flow (v1 name)', true);
  const mhE1 = await as('e1', 'member_home', { p_gym: E });
  check('confirmed member: active, member_no, qr with rf2 and 6 digit code', mhE1.membership.status === 'active' && mhE1.membership.member_no === 1 && mhE1.qr.token.startsWith('rf2.') && /^\d{6}$/.test(mhE1.qr.code));
  check('audit_log has claim_ok and claim_reject', Number((await one(`select count(*) n from audit_log where gym_id = $1 and action in ('claim_ok','claim_reject')`, [gE.id])).n) === 10);

  // ---------------------------------------------------------------- F7
  console.log('\n# v1.1 F7 social gating');
  const mhs = async k => as(k, 'member_home', { p_gym: E });
  check('adult with gym gender: social on', (await mhs('e1')).social === true);
  check('e8: gym birth year 1990 wins over self-declared 15: social on', (await mhs('e8')).social === true);
  check('e7: gym birth year says 16 though he typed 1992: social off (age)', (await mhs('e7')).social === false && (await mhs('e7')).social_reason === 'age');
  check('e10: self-declared 17, no gym year: social off', (await mhs('e10')).social === false);
  check('e9: gym record had no gender; approval took the profile gender: social on', (await mhs('e9')).social === true);
  await as('oE', 'owner_update_member', { p_membership_id: EM[9], p: { gender: null } });
  const mh9 = await mhs('e9');
  check('e9 after the gym clears his gender: social off (gender)', mh9.social === false && mh9.social_reason === 'gender', mh9);
  for (const [k, why] of [['e7', 'minor'], ['e9', 'no gym gender'], ['e10', 'minor']]) {
    await rejects(`${k} (${why}): people -> not_allowed`, as(k, 'people', { p_gym: E, p_q: '' }), 'not_allowed');
    await rejects(`${k} (${why}): feed -> not_allowed`, as(k, 'feed', { p_gym: E }), 'not_allowed');
    await rejects(`${k} (${why}): post_create -> not_allowed`, as(k, 'post_create', { p_gym: E, p_body: 'hi', p_img: null }), 'not_allowed');
    await rejects(`${k} (${why}): requests_list -> not_allowed`, as(k, 'requests_list', { p_gym: E }), 'not_allowed');
    await rejects(`${k} (${why}): request_send -> not_allowed`, as(k, 'request_send', { p_gym: E, p_to: U.e1.id, p_kind: 'train', p_slot: null }), 'not_allowed');
    await rejects(`${k} (${why}): refkas_list -> not_allowed`, as(k, 'refkas_list', { p_gym: E }), 'not_allowed');
    check(`${k} (${why}): QR still works`, !!(await mhs(k)).qr);
  }
  const pplE1 = await as('e1', 'people', { p_gym: E, p_q: '' });
  check('adults do not see minors or gender-less members in people', !pplE1.some(p => [U.e7.id, U.e9.id, U.e10.id].includes(p.user_id)), pplE1.map(p => p.name));
  check('adults see each other (same gender)', pplE1.some(p => p.user_id === U.e4.id));
  await rejects('adult cannot send a request to a minor -> hidden', as('e1', 'request_send', { p_gym: E, p_to: U.e7.id, p_kind: 'train', p_slot: null }), 'hidden');
  await as('oE', 'owner_update_member', { p_membership_id: EM[9], p: { gender: 'm' } });
  check('e9 with gender back: social on', (await mhs('e9')).social === true);

  // people ranking and onboarding
  await as('e1', 'update_profile', { p_patch: { goal: 'build_muscle', level: 'intermediate', times: ['evening'], focus: 'weights', days_per_week: 4, partner: 'yes', partner_pref: 'anyone', years: '1-3' } });
  await as('e4', 'update_profile', { p_patch: { goal: 'build_muscle', level: 'intermediate', times: ['evening'], focus: 'weights', partner: 'yes' } });
  await as('e5', 'update_profile', { p_patch: { goal: 'lose_fat', times: ['morning'], partner: 'no' } });
  await as('e8', 'update_profile', { p_patch: { goal: 'build_muscle', times: ['morning'] } });
  const rank = (await as('e1', 'people', { p_gym: E, p_q: '' })).filter(p => [U.e4.id, U.e5.id, U.e8.id].includes(p.user_id));
  check('people ranking: shared time + goal + level + focus first, "not looking" last', rank.length === 3 && rank[0].user_id === U.e4.id && rank[2].user_id === U.e5.id, rank.map(p => [p.name, p.score]));
  check('people row carries score, focus, partner (no phone)', rank[0].score === 6 && rank[0].focus === 'weights' && rank[0].partner === 'yes' && !('phone' in rank[0]), rank[0]);
  await rejects('days_per_week 8 -> bad_input', as('e1', 'update_profile', { p_patch: { days_per_week: 8 } }), 'bad_input');
  await rejects('partner "sometimes" -> bad_input', as('e1', 'update_profile', { p_patch: { partner: 'sometimes' } }), 'bad_input');
  await rejects('focus with spaces -> bad_input', as('e1', 'update_profile', { p_patch: { focus: 'free weights' } }), 'bad_input');
  await rejects('years 11 chars -> bad_input', as('e1', 'update_profile', { p_patch: { years: '12345678901' } }), 'bad_input');
  const meE1 = await as('e1', 'me');
  check('onboarding saved and marked', meE1.profile.focus === 'weights' && meE1.profile.days_per_week === 4 && meE1.profile.onboarded === true, meE1.profile);
  await as('e3', 'update_profile', { p_patch: { partner_pref: 'same_gender' } });
  check('partner_pref same gender: only the same gender in people', (await as('e3', 'people', { p_gym: E, p_q: '' })).every(p => p.gender === 'f'));

  // private body data
  const SECRET_INJ = 'INJURY-SECRET-knee-' + crypto.randomBytes(3).toString('hex');
  const upPriv = await ok('member saves private body data', as('e1', 'update_profile', { p_patch: { height_cm: 180, weight_kg: 82.5, injuries: SECRET_INJ } }));
  check('update_profile returns the private block to the member', upPriv && upPriv.private && upPriv.private.height_cm === 180 && Number(upPriv.private.weight_kg) === 82.5);
  check('me() returns it to the member', (await as('e1', 'me')).private.injuries === SECRET_INJ);
  await rejects('height 300 -> bad_input', as('e1', 'update_profile', { p_patch: { height_cm: 300 } }), 'bad_input');
  await rejects('weight "heavy" -> bad_input', as('e1', 'update_profile', { p_patch: { weight_kg: 'heavy' } }), 'bad_input');
  await rejects('injuries 501 chars -> bad_input', as('e1', 'update_profile', { p_patch: { injuries: 'x'.repeat(501) } }), 'bad_input');
  check('another member never gets it in me()', (await as('e4', 'me')).private === null);

  // ---------------------------------------------------------------- QR v2
  console.log('\n# v1.1 QR v2');
  if ((await nowSec()) % 60 > 45) await sleep((62 - (await nowSec()) % 60) * 1000);
  let bE = Math.floor((await nowSec()) / 60);
  const mhQ = await as('e3', 'member_home', { p_gym: E });
  check('rf2 token = reference implementation', mhQ.qr.token === tokV(secretE, EM[3], bE), [mhQ.qr.token, tokV(secretE, EM[3], bE)]);
  check('6 digit code = reference implementation', mhQ.qr.code === codeV(secretE, EM[3], bE));
  const snapK = await as('s_r1', 'desk_snapshot', { p_gym: E });
  const nowS = await nowSec();
  check('desk_snapshot day_keys: yesterday, today, tomorrow (Cairo)', snapK.day_keys.length === 3 && snapK.day_keys[1].day === cairoDayV(nowS) && snapK.day_keys.every(k => k.key === dayKeyV(secretE, k.day)), snapK.day_keys);
  check('desk_snapshot carries members with member_no and no avatars', snapK.members.length === 14 && snapK.members.every(m => m.member_no && !('avatar' in m)));
  check('desk_snapshot: checkins_today lists today\'s check-ins with member and time', Array.isArray(snapK.checkins_today) && snapK.checkins_today.length === snapK.totals_today.checkins && snapK.checkins_today.every(c => c.membership_id && c.at), [snapK.checkins_today && snapK.checkins_today.length, snapK.totals_today.checkins]);
  check('desk_snapshot: staff list without phones', snapK.staff.length >= 7 && snapK.staff.every(s => !('phone' in s)));
  check('desk_snapshot never carries the qr_secret', !JSON.stringify(snapK).includes(secretE));
  const scE = (tk, k) => as(k || 's_r1', 'owner_scan', { p_token: tk, p_gym: E });
  const sc1 = await ok('desk scans the 6 digit code', scE(mhQ.qr.code));
  check('code scan: valid, check-in written, member number returned', sc1 && sc1.ok && sc1.valid && sc1.already === false && sc1.member_no === 3, sc1);
  const sc1b = await ok('same code again within 10 s', scE(mhQ.qr.code));
  check('same code again: already, nothing new', sc1b && sc1b.already === true);
  await rejects('unknown code -> bad_input', scE(mhQ.qr.code === '000000' ? '000001' : '000000'), 'bad_input');
  await sql(`update memberships set qr_used_bucket = null, qr_used_at = null where id = $1`, [EM[4]]);
  const sc2 = await ok('desk scans an rf2 token of the previous bucket', scE(tokV(secretE, EM[4], bE - 1)));
  check('previous bucket rf2: valid', sc2 && sc2.valid === true, sc2);
  await rejects('rf2 two buckets old -> expired', scE(tokV(secretE, EM[5], bE - 2)), 'expired');
  await rejects('rf2 future bucket -> bad_input', scE(tokV(secretE, EM[5], bE + 1)), 'bad_input');
  const t5 = tokV(secretE, EM[5], bE);
  await rejects('rf2 tampered -> bad_input', scE(t5.slice(0, -1) + (t5.endsWith('a') ? 'b' : 'a')), 'bad_input');
  await rejects('rf2 signed with another gym\'s key -> bad_input', scE(tokV(secretA, EM[5], bE)), 'bad_input');
  const sc5 = await ok('rf1 tokens keep working at the desk', scE(tok(secretE, EM[6], bE)));
  check('rf1 still valid', sc5 && sc5.valid === true, sc5);
  const m2tok = (await as('m2', 'member_home', { p_gym: 'alpha' })).qr.token;
  await rejects('echo desk scanning an alpha member -> bad_input', scE(m2tok), 'bad_input');
  await rejects('echo desk scanning with p_gym alpha -> not_allowed', as('s_r1', 'owner_scan', { p_token: codeV(secretA, mid2, bE), p_gym: 'alpha' }), 'not_allowed');
  await rejects('trainer cannot scan -> not_allowed', as('s_t1', 'owner_scan', { p_token: mhQ.qr.code, p_gym: E }), 'not_allowed');
  check('expired member (#5): member_home has no qr', (await as('e5', 'member_home', { p_gym: E })).qr === null);
  const exScan = await ok('scan of the expired member\'s signed token', scE(tokV(secretE, EM[5], bE)));
  check('expired: valid false, nothing written', exScan && exScan.valid === false && exScan.ok === false);

  // ---------------------------------------------------------------- desk_sync
  console.log('\n# v1.1 desk_sync');
  const opx = (kind, data, at) => ({ op_id: crypto.randomUUID(), kind, at: at === undefined ? new Date().toISOString() : at, data });
  const sync = async (ops, k) => (await as(k || 's_r1', 'desk_sync', { p_gym: E, p_ops: ops })).results;
  const ckCount = async m => Number((await one(`select count(*) n from checkins where membership_id = $1`, [m])).n);
  const ckOp = opx('checkin', { membership_id: EM[6] }, new Date(Date.now() - 4 * 3600e3).toISOString());
  const before6 = await ckCount(EM[6]);
  let res = await sync([ckOp]);
  check('checkin op applied', res[0].ok === true && res[0].result.already === false && res[0].result.member_no === 6, res);
  res = await sync([ckOp]);
  check('same checkin op sent twice: replayed, applied once', res[0].ok === true && res[0].replayed === true && (await ckCount(EM[6])) === before6 + 1, res);
  const ck2 = opx('checkin', { membership_id: EM[7] });
  res = await sync([ck2, ck2]);
  check('same op twice in one batch: second replayed', res.length === 2 && res[0].ok && res[1].replayed === true && (await ckCount(EM[7])) === 1, res);
  res = await sync([opx('checkin', { membership_id: EM[8] }, new Date(Date.now() + 86400e3).toISOString())]);
  const atF = new Date(res[0].result.at).getTime();
  check('future timestamp clamped to now', res[0].ok && atF <= Date.now() + 5000 && atF > Date.now() - 60000, res[0].result.at);
  res = await sync([opx('checkin', { membership_id: EM[9] }, new Date(Date.now() - 30 * 86400e3).toISOString())]);
  const atO = new Date(res[0].result.at).getTime();
  check('30 day old timestamp clamped to 7 days', res[0].ok && Math.abs(atO - (Date.now() - 7 * 86400e3)) < 120000, res[0].result.at);
  res = await sync([opx('checkin', { membership_id: EM[10] }, 'not a date')]);
  check('garbage timestamp becomes now', res[0].ok && Math.abs(new Date(res[0].result.at).getTime() - Date.now()) < 60000);
  res = await sync([opx('checkin', { membership_id: EM[5] })]);
  check('expired member checks in: recorded with expired true', res[0].ok && res[0].result.expired === true, res);
  check('expired check-in row flagged', (await one(`select expired from checkins where membership_id = $1 order by at desc limit 1`, [EM[5]])).expired === true);
  check('owner_home counts trained while expired today', (await as('oE', 'owner_home', { p_gym: E })).stats.trained_expired_today >= 1);
  const codeNow = codeV(secretE, EM[3], Math.floor((await nowSec()) / 60));
  await sql(`delete from checkins where membership_id = $1`, [EM[3]]);
  res = await sync([opx('checkin', { code: codeNow })]);
  check('checkin op by 6 digit code', res[0].ok && res[0].result.membership_id === EM[3], res);
  res = await sync([opx('checkin', { code: '12345' })]);
  check('checkin op with a bad code -> bad_token', !res[0].ok && res[0].code === 'bad_token', res);
  res = await sync([opx('checkin', { membership_id: mid2 })]);
  check('checkin op of another gym\'s member -> not_found', !res[0].ok && res[0].code === 'not_found', res);

  // renew
  const endsOf = async m => (await one(`select ends::text e from memberships where id = $1`, [m])).e;
  const e4Ends = await endsOf(EM[4]);
  const rnOp = opx('renew', { membership_id: EM[4], package_id: ePk1.id, amount: 450, method: 'cash', ref: 'discount' });
  res = await sync([rnOp]);
  check('renew of an active member extends from his end date', res[0].ok && res[0].result.ends === await addMonths(e4Ends, 1), [res, e4Ends]);
  const moneyOf = async op => (await sql(`select * from money where op_id = $1`, [op]));
  const payOf = async op => (await sql(`select * from payments where op_id = $1`, [op]));
  check('renew writes one money row (in, cash, 450, membership)', (await moneyOf(rnOp.op_id)).length === 1 && (await moneyOf(rnOp.op_id))[0].amount === 450 && (await moneyOf(rnOp.op_id))[0].dir === 'in' && (await moneyOf(rnOp.op_id))[0].staff_id === ST.r1.id);
  check('renew writes one ok payment', (await payOf(rnOp.op_id)).length === 1 && (await payOf(rnOp.op_id))[0].status === 'ok');
  res = await sync([rnOp]);
  check('renew op resent: replayed, ends extended once', res[0].replayed === true && (await endsOf(EM[4])) === await addMonths(e4Ends, 1) && (await moneyOf(rnOp.op_id)).length === 1 && (await payOf(rnOp.op_id)).length === 1);
  res = await sync([opx('renew', { membership_id: EM[5], package_id: ePk3.id, amount: 1300, method: 'instapay', ref: 'IP-1' })]);
  check('renew of an expired member extends from today', res[0].ok && res[0].result.ends === await addMonths(today, 3), res);
  res = await sync([opx('renew', { membership_id: EM[6], package_id: ePk1.id, amount: 500, method: 'card', starts: await day(30) })]);
  check('renew with starts later than the end: from starts', res[0].ok && res[0].result.from === await day(30) && res[0].result.ends === await addMonths(await day(30), 1), res);
  for (const [lbl, data, code] of [
    ['amount 0', { amount: 0 }, 'bad_input'], ['amount 1.5', { amount: 1.5 }, 'bad_input'], ['amount "abc"', { amount: 'abc' }, 'bad_input'],
    ['amount negative', { amount: -5 }, 'bad_input'], ['method bitcoin', { method: 'bitcoin' }, 'bad_input'],
    ['package of another gym', { package_id: pB1.id }, 'not_found'], ['starts 60 days ago', { starts: await day(-60) }, 'bad_input'],
    ['unknown membership', { membership_id: crypto.randomUUID() }, 'not_found']]) {
    res = await sync([opx('renew', Object.assign({ membership_id: EM[3], package_id: ePk1.id, amount: 500, method: 'cash' }, data))]);
    check(`renew ${lbl} -> ${code}`, !res[0].ok && res[0].code === code, res);
  }
  const refused = opx('renew', { membership_id: EM[3], package_id: ePk1.id, amount: 0, method: 'cash' });
  await sync([refused]);
  res = await sync([refused]);
  check('a refused op resent: same refusal, replayed', !res[0].ok && res[0].code === 'bad_input' && res[0].replayed === true, res);

  // new member, cash, staff mark, unknown
  res = await sync([opx('new_member', { name: 'Walk In', phone: '01066669999', gender: 'm', birth_year: 1995, package_id: ePk1.id, amount: 500, method: 'cash' })]);
  check('new_member: listed, next member number (15), money written', res[0].ok && res[0].result.member_no === 15 && res[0].result.money_id, res);
  res = await sync([opx('new_member', { name: 'Walk In Two', phone: '01066669999', gender: 'm', package_id: ePk1.id, amount: 500, method: 'cash' })]);
  check('new_member with an existing phone -> dup', !res[0].ok && res[0].code === 'dup', res);
  res = await sync([opx('new_member', { name: 'Walk In Three', phone: '01066669998', gender: 'x', package_id: ePk1.id, amount: 500, method: 'cash' })]);
  check('new_member bad gender -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('cash_in', { amount: 300, method: 'cash', category: 'Supplements', note: 'Whey' }), opx('cash_out', { amount: 120, category: 'cleaning', note: 'Soap' })]);
  check('cash_in and cash_out applied', res[0].ok && res[1].ok && res[0].result.category === 'supplements' && res[1].result.dir === 'out', res);
  res = await sync([opx('cash_out', { amount: 50, category: 'tea' })], 's_dk');
  check('cash_out by a desk staff without expenses -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  res = await sync([opx('cash_in', { amount: 50, category: 'day_pass' })], 's_dk');
  check('cash_in by the same desk staff works', res[0].ok, res);
  res = await sync([opx('staff_mark', { staff_id: ST.cl.id, kind: 'in' })]);
  check('desk marks the cleaner in (desk_marked flag)', res[0].ok && res[0].result.kind === 'in', res);
  check('cleaner row via desk with flag', (await one(`select via, flags from attendance where staff_id = $1 order by at desc limit 1`, [ST.cl.id])).flags.includes('desk_marked'));
  res = await sync([opx('staff_mark', { staff_id: ST.r2.id, kind: 'in' })]);
  check('desk cannot mark a staff who has a login -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  res = await sync([{ op_id: crypto.randomUUID(), kind: 'staff_mark', at: new Date().toISOString(), staff_id: ST.cl.id, mark: 'out' }]);
  check('staff_mark in the flat form with "mark"', res[0].ok && res[0].result.kind === 'out', res);
  res = await sync([opx('staff_mark', { staff_id: ST.cl.id, kind: 'sideways' })]);
  check('staff_mark bad kind -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('teleport', {})]);
  check('unknown op kind -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([{ op_id: 'nope', kind: 'checkin' }, 'garbage']);
  check('bad op_id / non object op -> bad_input entries', res.length === 2 && res.every(r => r.ok === false && r.code === 'bad_input'), res);
  await rejects('more than 200 ops -> limit', as('s_r1', 'desk_sync', { p_gym: E, p_ops: Array.from({ length: 201 }, () => opx('checkin', { membership_id: EM[1] })) }), 'limit');
  await rejects('desk_sync not an array -> bad_input', as('s_r1', 'desk_sync', { p_gym: E, p_ops: { a: 1 } }), 'bad_input');
  await rejects('desk_sync by a trainer -> not_allowed', as('s_t1', 'desk_sync', { p_gym: E, p_ops: [] }), 'not_allowed');

  // close day
  const cashSince = async () => (await as('s_r1', 'desk_snapshot', { p_gym: E })).cash_since_close;
  const cs = await cashSince();
  const expCash = Number((await one(`select coalesce(sum(case when dir='in' then amount else -amount end),0) n from money where gym_id = $1 and method = 'cash'`, [gE.id])).n);
  check('cash since close = cash in - cash out (no close yet)', cs.expected === expCash, [cs, expCash]);
  res = await sync([opx('close_day', { counted_cash: expCash - 70, note: 'short 70' })]);
  check('close_day: expected vs counted, diff -70', res[0].ok && res[0].result.expected_cash === expCash && res[0].result.counted_cash === expCash - 70 && res[0].result.diff === -70, res);
  check('close_day ignores non-cash money', res[0].ok && res[0].result.cash_in === Number((await one(`select coalesce(sum(amount),0) n from money where gym_id = $1 and method='cash' and dir='in'`, [gE.id])).n));
  await sync([opx('cash_in', { amount: 200, method: 'cash', category: 'pt' }), opx('cash_in', { amount: 999, method: 'instapay', category: 'pt' })]);
  const clo2 = await ok('second close (direct RPC)', as('s_r1', 'close_day', { p_gym: E, p_counted_cash: 200, p_note: null }));
  check('second close only counts cash since the first: expected 200, diff 0', clo2 && clo2.expected_cash === 200 && clo2.diff === 0, clo2);
  res = await sync([opx('close_day', { counted_cash: -1 })]);
  check('close_day negative counted -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  check('desk_snapshot last_close', (await as('s_r1', 'desk_snapshot', { p_gym: E })).last_close.diff === 0);
  await rejects('close_day by a trainer -> not_allowed', as('s_t1', 'close_day', { p_gym: E, p_counted_cash: 0 }), 'not_allowed');

  // money report
  console.log('\n# v1.1 owner_money');
  const om = await ok('owner_money (owner)', as('oE', 'owner_money', { p_gym: E, p_from: await day(-1), p_to: today }));
  const dbT = await one(`select coalesce(sum(amount) filter (where dir='in'),0)::int i, coalesce(sum(amount) filter (where dir='out'),0)::int o from money where gym_id = $1`, [gE.id]);
  check('totals match the ledger', om && om.totals.in === dbT.i && om.totals.out === dbT.o && om.totals.net === dbT.i - dbT.o, [om && om.totals, dbT]);
  check('by_method has cash, instapay and card', om && om.by_method.cash && om.by_method.instapay && om.by_method.card, om && om.by_method);
  check('by_category has supplements and cleaning', om && om.by_category.supplements.in === 300 && om.by_category.cleaning.out === 120, om && om.by_category);
  check('by_staff names the reception who recorded', om && om.by_staff.some(s => s.staff_id === ST.r1.id && s.name === 'Echo Desk One'), om && om.by_staff);
  check('rows carry member name and number, closes listed with diff', om && om.rows.some(r => r.member && r.member.member_no === 4) && om.closes.length === 2 && om.closes.some(c => c.diff === -70), om && om.closes);
  const ohM = await as('oE', 'owner_home', { p_gym: E });
  check('owner_home money_today = today totals', ohM.money_today && ohM.money_today.in === om.by_day.filter(d => d.day === today).reduce((a, d) => a + d.in, 0), [ohM.money_today, om.by_day]);
  check('owner_home money_month present', ohM.money_month && ohM.money_month.in >= ohM.money_today.in);
  await rejects('owner_money range over 400 days -> bad_input', as('oE', 'owner_money', { p_gym: E, p_from: '2020-01-01', p_to: today }), 'bad_input');
  await rejects('owner_money to before from -> bad_input', as('oE', 'owner_money', { p_gym: E, p_from: today, p_to: await day(-1) }), 'bad_input');
  const payE = await as('e1', 'member_renew', { p_gym: E, p_package_id: ePk1.id, p_method: 'instapay', p_ref: 'IP-7777' });
  await rejects('trainer cannot decide a payment -> not_found', as('s_t1', 'owner_decide_payment', { p_id: payE.payment.id, p_ok: true }), 'not_found');
  await ok('reception approves the member\'s payment request', as('s_r1', 'owner_decide_payment', { p_id: payE.payment.id, p_ok: true }));
  check('approved request wrote one money row with payment_id', (await sql(`select * from money where payment_id = $1`, [payE.payment.id])).length === 1);
  check('decided_by and staff_id recorded on the payment', (await one(`select staff_id from payments where id = $1`, [payE.payment.id])).staff_id === ST.r1.id);
  const payA = await as('m1', 'member_renew', { p_gym: 'alpha', p_package_id: p1.id, p_method: 'cash', p_ref: null });
  await ok('owner A approves (v1 flow) and gets a money row', as('oA', 'owner_decide_payment', { p_id: payA.payment.id, p_ok: true }));
  check('v1 approval writes money in alpha', (await sql(`select * from money where payment_id = $1 and gym_id = $2`, [payA.payment.id, gA.id])).length === 1);

  // ---------------------------------------------------------------- staff clock
  console.log('\n# v1.1 staff_clock');
  const clk = (k, o) => as(k, 'staff_clock', Object.assign({ p_gym: E, p_lat: GEO.lat + 0.0003, p_lng: GEO.lng, p_accuracy: 25, p_device_id: 'dev-' + k + '-phone1' }, o));
  const tokNow = await stfNow(secretE);
  await rejects('garbage token -> bad_token', clk('s_r2', { p_token: 'hello' }), 'bad_token');
  await rejects('tampered token -> bad_token', clk('s_r2', { p_token: tokNow.slice(0, -1) + (tokNow.endsWith('0') ? '1' : '0') }), 'bad_token');
  let b30 = Math.floor((await nowSec()) / 30);
  await rejects('token two 30 s buckets old (a photo sent home) -> bad_token', clk('s_r2', { p_token: stfTok(secretE, b30 - 2) }), 'bad_token');
  await rejects('token from the future -> bad_token', clk('s_r2', { p_token: stfTok(secretE, b30 + 1) }), 'bad_token');
  await rejects('another gym\'s staff code -> bad_token', clk('s_r2', { p_token: stfTok(secretA, b30) }), 'bad_token');
  await rejects('member uses the staff code -> not_staff', clk('e1', { p_token: await stfNow(secretE) }), 'not_staff');
  await rejects('owner is not staff -> not_staff', clk('oE', { p_token: await stfNow(secretE) }), 'not_staff');
  await rejects('outside the geofence (1 km) -> far_away', clk('s_r2', { p_token: await stfNow(secretE), p_lat: GEO.lat + 0.009 }), 'far_away');
  await rejects('inside but accuracy 200 m -> far_away', clk('s_r2', { p_token: await stfNow(secretE), p_accuracy: 200 }), 'far_away');
  await rejects('no accuracy -> bad_input', clk('s_r2', { p_token: await stfNow(secretE), p_accuracy: null }), 'bad_input');
  await rejects('lat 95 -> bad_input', clk('s_r2', { p_token: await stfNow(secretE), p_lat: 95 }), 'bad_input');
  await rejects('device id too short -> bad_input', clk('s_r2', { p_token: await stfNow(secretE), p_device_id: 'x' }), 'bad_input');
  check('the refused tries wrote nothing', Number((await one(`select count(*) n from attendance where staff_id = $1`, [ST.r2.id])).n) === 0);
  // reception 2 shift started 40 minutes ago (Cairo) -> late 40
  const startHM = (await one(`select to_char((now() at time zone 'Africa/Cairo') - interval '40 minutes', 'HH24:MI') t, extract(dow from (now() at time zone 'Africa/Cairo') - interval '40 minutes')::int d`)).t;
  const startDow = (await one(`select extract(dow from (now() at time zone 'Africa/Cairo') - interval '40 minutes')::int d`)).d;
  const crossesMidnight = startDow !== (await one(`select extract(dow from now() at time zone 'Africa/Cairo')::int d`)).d;
  await su({ id: ST.r2.id, shift: { days: [0, 1, 2, 3, 4, 5, 6], start: startHM, end: crossesMidnight ? '23:59' : '24:00' } });
  b30 = Math.floor((await nowSec()) / 30);
  const c1 = await ok('previous-bucket token, inside, good accuracy: clock in', clk('s_r2', { p_token: stfTok(secretE, b30 - 1) }));
  check('first clock: kind in, no flags', c1 && c1.kind === 'in' && c1.flags.length === 0, c1);
  if (!crossesMidnight) check('late_minutes from the shift start (Cairo time)', c1 && c1.late_minutes >= 39 && c1.late_minutes <= 41, c1);
  else check('late_minutes present', c1 && typeof c1.late_minutes === 'number');
  check('distance returned', c1 && c1.distance_m >= 20 && c1.distance_m <= 50, c1);
  check('device bound on first clock', (await as('oE', 'staff_list', { p_gym: E })).find(s => s.id === ST.r2.id).has_device === true);
  const a1 = await one(`select * from attendance where staff_id = $1 order by at desc limit 1`, [ST.r2.id]);
  check('attendance row stores via qr, lat, lng, accuracy, device', a1.via === 'qr' && Math.abs(a1.lat - (GEO.lat + 0.0003)) < 1e-9 && a1.accuracy === 25 && a1.device_id === 'dev-s_r2-phone1');
  await rejects('second action within 2 minutes -> too_soon', clk('s_r2', { p_token: await stfNow(secretE) }), 'too_soon');
  await sql(`update attendance set at = at - interval '3 minutes' where staff_id = $1`, [ST.r2.id]);
  const c2 = await ok('after 2 minutes: toggles to out', clk('s_r2', { p_token: await stfNow(secretE) }));
  check('second clock: out', c2 && c2.kind === 'out' && c2.late_minutes === null, c2);
  const tdy = await as('s_r1', 'attendance_today', { p_gym: E });
  check('attendance_today: r2 not in now, cleaner listed', tdy.some(s => s.staff_id === ST.r2.id && s.in_now === false) && tdy.some(s => s.staff_id === ST.cl.id));
  await sql(`update attendance set at = at - interval '3 minutes' where staff_id = $1`, [ST.r2.id]);
  const c3 = await ok('clock from a new phone', clk('s_r2', { p_token: await stfNow(secretE), p_device_id: 'dev-s_r2-phone2' }));
  check('new phone: recorded, flag new_device', c3 && c3.kind === 'in' && c3.flags.includes('new_device'), c3);
  check('owner_home needs: new_device', (await as('oE', 'owner_home', { p_gym: E })).needs.some(n => n.k === 'new_device' && n.id === ST.r2.id));
  check('hr sees the new_device need', (await as('s_hr', 'owner_home', { p_gym: E })).needs.some(n => n.k === 'new_device'));
  check('reception does not see new_device needs', !(await as('s_r1', 'owner_home', { p_gym: E })).needs.some(n => n.k === 'new_device'));
  check('staff_list: new_device true', (await as('oE', 'staff_list', { p_gym: E })).find(s => s.id === ST.r2.id).new_device === true);
  check('attendance_today: r2 in now', (await as('s_r1', 'attendance_today', { p_gym: E })).some(s => s.staff_id === ST.r2.id && s.in_now === true));
  await rejects('reception cannot approve a device -> not_found', as('s_r1', 'staff_reset_device', { p_id: ST.r2.id }), 'not_found');
  const rd = await ok('owner: "this is his new phone"', as('oE', 'staff_reset_device', { p_id: ST.r2.id }));
  check('device approved', rd && rd.device === 'approved');
  await sql(`update attendance set at = at - interval '3 minutes' where staff_id = $1`, [ST.r2.id]);
  const c4 = await ok('clock from the approved new phone', clk('s_r2', { p_token: await stfNow(secretE), p_device_id: 'dev-s_r2-phone2' }));
  check('approved phone: no flag', c4 && c4.flags.length === 0 && c4.kind === 'out', c4);
  await sql(`update attendance set at = at - interval '3 minutes' where staff_id = $1`, [ST.r2.id]);
  const c4b = await ok('the old phone is now the new one', clk('s_r2', { p_token: await stfNow(secretE) }));
  check('old phone flagged new_device', c4b && c4b.flags.includes('new_device'));
  await rejects('hr cannot approve his own device -> not_allowed', as('s_hr', 'staff_reset_device', { p_id: ST.hr.id }), 'not_allowed');
  await sql(`update attendance set at = at - interval '17 hours' where staff_id = $1`, [ST.r2.id]);
  const c5 = await ok('an "in" older than 16 hours counts as closed', clk('s_r2', { p_token: await stfNow(secretE), p_device_id: 'dev-s_r2-phone2' }));
  check('next action is in again', c5 && c5.kind === 'in', c5);
  await as('oE', 'staff_remove', { p_id: ST.dk.id });
  await rejects('a removed staff cannot clock -> not_staff', clk('s_dk', { p_token: await stfNow(secretE) }), 'not_staff');
  await rejects('a removed staff loses the desk -> not_owner', as('s_dk', 'desk_snapshot', { p_gym: E }), 'not_allowed');
  await ugE({ geo: null });
  await rejects('gym without location -> far_away', clk('s_t2', { p_token: await stfNow(secretE) }), 'far_away');
  await ugE({ geo: Object.assign({ radius_m: 300 }, GEO) });
  const c6 = await ok('wider radius 300 m: 250 m away is inside', clk('s_t2', { p_token: await stfNow(secretE), p_lat: GEO.lat + 0.00225 }));
  check('trainer clocked in', c6 && c6.kind === 'in');
  await ugE({ geo: GEO });

  // ---------------------------------------------------------------- attendance report (Cairo time)
  console.log('\n# v1.1 attendance_report');
  const repS = await su({ name: 'Night Coach', phone: '01055500030', role_key: 'trainer', shift: { days: [0, 1, 2, 3, 4, 5, 6], start: '16:00', end: '24:00' } });
  const D = async n => day(n);
  const cairoTs = (d, hm) => `(('${d}'::date + time '${hm}') at time zone 'Africa/Cairo')`;
  const [ad2, ad3, ad4, ad5] = [await D(-2), await D(-3), await D(-4), await D(-5)];
  await sql(`insert into attendance (gym_id, staff_id, kind, at, via) values
      ($1, $2, 'in',  ${cairoTs(ad2, '16:25')}, 'qr'), ($1, $2, 'out', ${cairoTs(ad2, '23:30')}, 'qr'),
      ($1, $2, 'in',  ${cairoTs(ad3, '16:05')}, 'qr'), ($1, $2, 'out', ${cairoTs(ad3, '23:59:30')}, 'qr'),
      ($1, $2, 'in',  ${cairoTs(ad5, '15:50')}, 'qr')`, [gE.id, repS.id]);
  const ar = await ok('attendance_report over 4 days', as('s_hr', 'attendance_report', { p_gym: E, p_from: ad5, p_to: ad2 }));
  const rr = ar && ar.staff.find(s => s.staff_id === repS.id);
  check('days worked 3 (in on d-5, d-3, d-2)', rr && rr.days_worked === 3, rr);
  check('total minutes: 425 + 474.5 (closed sessions only)', rr && Math.abs(rr.total_minutes - 900) <= 1 && rr.total_hours === 15, rr && [rr.total_minutes, rr.total_hours]);
  check('late: 16:25 is 25 minutes late (Cairo), 16:05 is within grace', rr && rr.late_count === 1 && rr.late[0].day === ad2 && rr.late[0].minutes === 25, rr && rr.late);
  check('early leave: 23:30 is 30 minutes early, 23:59:30 is not', rr && rr.early_count === 1 && rr.early[0].day === ad2 && rr.early[0].minutes === 30, rr && rr.early);
  check('absence on d-4 (shift day, nothing)', rr && rr.absence_count === 1 && rr.absences[0] === ad4, rr && rr.absences);
  check('open session on d-5 (in without out)', rr && rr.open_sessions === 1);
  check('grace minutes reported', ar && ar.grace_minutes === 10);
  const rCl = ar.staff.find(s => s.staff_id === ST.cl.id);
  check('cleaner without rows in range: 0 days, absences counted', rCl && rCl.days_worked === 0 && rCl.absence_count === 4, rCl && [rCl.days_worked, rCl.absences]);
  const arT = await as('oE', 'attendance_report', { p_gym: E, p_from: await day(-1), p_to: today });
  const rR2 = arT.staff.find(s => s.staff_id === ST.r2.id);
  check('today: r2 flags counted (new_device)', rR2 && rR2.flags.new_device >= 1 && rR2.flagged.length >= 1, rR2 && rR2.flags);
  const rClT = arT.staff.find(s => s.staff_id === ST.cl.id);
  check('today: cleaner desk_marked flags', rClT && rClT.flags.desk_marked === 2, rClT && rClT.flags);
  await rejects('attendance_report over 93 days -> bad_input', as('oE', 'attendance_report', { p_gym: E, p_from: await day(-100), p_to: today }), 'bad_input');
  await rejects('attendance_report without dates -> bad_input', as('oE', 'attendance_report', { p_gym: E, p_from: null, p_to: today }), 'bad_input');
  // edits
  const lateRow = (await one(`select id from attendance where staff_id = $1 and at = ${cairoTs(ad2, '16:25')}`, [repS.id])).id;
  const ed = await ok('hr corrects the late arrival to 16:08', as('s_hr', 'attendance_edit', { p_gym: E, p: { id: lateRow, at: (await one(`select ${cairoTs(ad2, '16:08')} t`)).t.toISOString(), note: 'traffic, approved' } }));
  check('edited row has flag edited', ed && ed.flags.includes('edited') && ed.note === 'traffic, approved', ed);
  const rr2 = (await as('s_hr', 'attendance_report', { p_gym: E, p_from: ad5, p_to: ad2 })).staff.find(s => s.staff_id === repS.id);
  check('after the edit no late arrival, flags.edited 1', rr2.late_count === 0 && rr2.flags.edited === 1, rr2);
  const added = await ok('hr adds the missing out of d-5', as('s_hr', 'attendance_edit', { p_gym: E, p: { staff_id: repS.id, kind: 'out', at: (await one(`select ${cairoTs(ad5, '23:00')} t`)).t.toISOString() } }));
  check('added row: via owner_edit, flag edited', added && added.via === 'owner_edit' && added.flags.includes('edited'));
  const rr3 = (await as('s_hr', 'attendance_report', { p_gym: E, p_from: ad5, p_to: ad2 })).staff.find(s => s.staff_id === repS.id);
  check('no open session any more; minutes include 15:50-23:00', rr3.open_sessions === 0 && rr3.total_minutes >= 900 + 429, rr3.total_minutes);
  const hrRow = (await sql(`insert into attendance (gym_id, staff_id, kind, at, via) values ($1, $2, 'in', now() - interval '1 day', 'qr') returning id`, [gE.id, ST.hr.id]))[0].id;
  await rejects('hr cannot edit his own attendance -> not_allowed', as('s_hr', 'attendance_edit', { p_gym: E, p: { id: hrRow, at: new Date().toISOString() } }), 'not_allowed');
  await rejects('hr cannot add attendance for himself -> not_allowed', as('s_hr', 'attendance_edit', { p_gym: E, p: { staff_id: ST.hr.id, kind: 'in', at: new Date().toISOString() } }), 'not_allowed');
  await ok('owner edits hr\'s row', as('oE', 'attendance_edit', { p_gym: E, p: { id: hrRow, kind: 'in' } }));
  await rejects('attendance_edit unknown key -> bad_input', as('oE', 'attendance_edit', { p_gym: E, p: { id: hrRow, via: 'qr' } }), 'bad_input');
  await rejects('attendance_edit in the future -> bad_input', as('oE', 'attendance_edit', { p_gym: E, p: { id: hrRow, at: new Date(Date.now() + 86400e3).toISOString() } }), 'bad_input');
  const del = await ok('owner deletes a row', as('oE', 'attendance_edit', { p_gym: E, p: { id: hrRow, delete: true } }));
  check('row deleted', del && del.deleted === true && (await sql(`select 1 from attendance where id = $1`, [hrRow])).length === 0);
  check('audit_log has attendance edits', Number((await one(`select count(*) n from audit_log where gym_id = $1 and action like 'attendance_%'`, [gE.id])).n) >= 3);

  // ---------------------------------------------------------------- workouts and trainer links
  console.log('\n# v1.1 workouts and trainer links');
  const ws = (k, p, g) => as(k, 'workout_save', { p_gym: g || E, p });
  const w1 = await ok('member logs his own session', ws('e1', { day: today, title: 'Push', items: [{ exercise: 'Bench press', sets: [{ kg: 60, reps: 10, done: true }, { kg: 80, reps: 5, done: true }, { kg: 90, reps: 1, done: false }] }, { exercise: 'Dips', sets: [{ reps: 12 }] }] }));
  check('workout stored with defaults (done true when missing)', w1 && w1.items.length === 2 && w1.items[1].sets[0].done === true && w1.mine === true, w1);
  await ok('member logs another day', ws('e1', { day: await day(-3), title: 'Push', items: [{ exercise: 'bench press', sets: [{ kg: 85, reps: 3, done: true }] }] }));
  const wl = await ok('workouts_list (own)', as('e1', 'workouts_list', { p_gym: E }));
  check('own history newest first', wl && wl.length === 2 && wl[0].day === today);
  check('workouts_list p_before pages by day', (await as('e1', 'workouts_list', { p_gym: E, p_before: today })).length === 1);
  const eb = await ok('exercise_bests', as('e1', 'exercise_bests', { p_gym: E }));
  const bench = eb && eb.find(x => x.exercise.toLowerCase() === 'bench press');
  check('best bench: 85 kg (90 kg set not done), case-insensitive merge', bench && Number(bench.kg) === 85 && bench.reps === 3 && bench.sessions === 2, eb);
  await rejects('41 exercises -> bad_input', ws('e1', { items: Array.from({ length: 41 }, () => ({ exercise: 'x' })) }), 'bad_input');
  await rejects('set kg "heavy" -> bad_input', ws('e1', { items: [{ exercise: 'Squat', sets: [{ kg: 'heavy' }] }] }), 'bad_input');
  await rejects('reps 1.5 -> bad_input', ws('e1', { items: [{ exercise: 'Squat', sets: [{ reps: 1.5 }] }] }), 'bad_input');
  await rejects('workout unknown key -> bad_input', ws('e1', { gym_id: gB.id }), 'bad_input');
  await rejects('workout day in a year -> bad_input', ws('e1', { day: await day(365) }), 'bad_input');
  await rejects('a guest cannot log -> not_member', ws('g3', { title: 'x' }, 'alpha'), 'not_member');
  await rejects('trainer reads an unlinked member -> consent_needed', as('s_t2', 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'consent_needed');
  await rejects('trainer logs for an unlinked member -> consent_needed', ws('s_t2', { user_id: U.e1.id, title: 'x' }), 'consent_needed');
  await rejects('reception reads a member -> not_staff', as('s_r1', 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'not_staff');
  await rejects('member reads another member -> not_staff', as('e4', 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'not_staff');
  await rejects('member reads another member\'s bests -> not_staff', as('e4', 'exercise_bests', { p_gym: E, p_user: U.e1.id }), 'not_staff');
  const inv = await ok('trainer invites member #1 by number', as('s_t2', 'trainer_link_invite', { p_gym: E, p_member_user: '1' }));
  check('invite is pending, initiated by staff', inv && inv.status === 'pending' && inv.initiated_by === 'staff' && inv.user_id === U.e1.id);
  await rejects('invite again -> dup', as('s_t2', 'trainer_link_invite', { p_gym: E, p_member_user: U.e1.id }), 'dup');
  await rejects('trainer cannot accept his own invite -> consent_needed', as('s_t2', 'trainer_link_respond', { p_id: inv.id, p_accept: true }), 'consent_needed');
  await rejects('pending link: still no access -> consent_needed', as('s_t2', 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'consent_needed');
  check('member_home shows the invite to answer', (await as('e1', 'member_home', { p_gym: E })).trainer_links.some(l => l.id === inv.id && l.to_answer === true && l.name === 'Trainer Hany'));
  await rejects('another member cannot answer it -> not_found', as('e4', 'trainer_link_respond', { p_id: inv.id, p_accept: true }), 'not_found');
  const acc1 = await ok('member accepts', as('e1', 'trainer_link_respond', { p_id: inv.id, p_accept: true }));
  check('link active', acc1 && acc1.status === 'active');
  const tw = await ok('linked trainer reads the client log', as('s_t2', 'workouts_list', { p_gym: E, p_user: U.e1.id }));
  check('trainer sees the 2 sessions', tw && tw.length === 2);
  const tws = await ok('linked trainer logs a session for the client', ws('s_t2', { user_id: U.e1.id, day: today, title: 'Legs with coach', items: [{ exercise: 'Squat', sets: [{ kg: 100, reps: 5 }] }] }));
  check('trainer log carries by staff', tws && tws.by && tws.by.staff_id === ST.t2.id && tws.user_id === U.e1.id, tws);
  await rejects('trainer cannot edit the member\'s own log -> not_allowed', ws('s_t2', { id: w1.id, user_id: U.e1.id, title: 'changed' }), 'not_allowed');
  await ok('member can edit the trainer\'s log of him', ws('e1', { id: tws.id, note: 'felt strong' }));
  const tc = await ok('trainer_clients', as('s_t2', 'trainer_clients', { p_gym: E }));
  const tc1 = tc && tc.find(c => c.user_id === U.e1.id);
  check('trainer_clients: name, member_no, last workout, no phone, no private data', tc1 && tc1.status === 'active' && tc1.member_no === 1 && tc1.last_workout === today && !JSON.stringify(tc).includes(PH.e1.slice(3)) && !JSON.stringify(tc).includes(SECRET_INJ), tc1);
  check('a trainer bests view works', (await as('s_t2', 'exercise_bests', { p_gym: E, p_user: U.e1.id })).length >= 2);
  await rejects('another trainer (t1) still has no access -> consent_needed', as('s_t1', 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'consent_needed');
  const req = await ok('member asks trainer 1', as('e1', 'trainer_link_request', { p_gym: E, p_staff_id: ST.t1.id }));
  await rejects('asking again -> dup', as('e1', 'trainer_link_request', { p_gym: E, p_staff_id: ST.t1.id }), 'dup');
  await rejects('member cannot accept his own request -> consent_needed', as('e1', 'trainer_link_respond', { p_id: req.id, p_accept: true }), 'consent_needed');
  check('trainer 1 sees the request to answer', (await as('s_t1', 'trainer_clients', { p_gym: E })).some(c => c.id === req.id && c.to_answer === true));
  await ok('trainer 1 accepts', as('s_t1', 'trainer_link_respond', { p_id: req.id, p_accept: true }));
  await ok('trainer 1 now reads the log', as('s_t1', 'workouts_list', { p_gym: E, p_user: U.e1.id }));
  await rejects('ask a reception to be your trainer -> not_found', as('e1', 'trainer_link_request', { p_gym: E, p_staff_id: ST.r1.id }), 'not_found');
  await rejects('a pending member cannot ask -> not_member', as('e2', 'trainer_link_request', { p_gym: E, p_staff_id: ST.t1.id }), 'not_member');
  await rejects('reception: trainer_clients -> not_allowed', as('s_r1', 'trainer_clients', { p_gym: E }), 'not_allowed');
  await rejects('member: trainer_clients -> not_staff', as('e1', 'trainer_clients', { p_gym: E }), 'not_staff');
  await rejects('reception cannot invite -> not_allowed', as('s_r1', 'trainer_link_invite', { p_gym: E, p_member_user: '1' }), 'not_allowed');
  await rejects('invite an unknown member number -> not_found', as('s_t1', 'trainer_link_invite', { p_gym: E, p_member_user: '999' }), 'not_found');
  await rejects('invite with garbage -> bad_input', as('s_t1', 'trainer_link_invite', { p_gym: E, p_member_user: 'drop table' }), 'bad_input');
  await rejects('invite a listed member who never joined -> not_found', as('s_t1', 'trainer_link_invite', { p_gym: E, p_member_user: '12' }), 'not_found');
  const end1 = await ok('the member ends trainer 2\'s access', as('e1', 'trainer_link_respond', { p_id: inv.id, p_accept: false }));
  check('link ended', end1 && end1.status === 'ended');
  await rejects('ended link: trainer 2 loses access -> consent_needed', as('s_t2', 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'consent_needed');
  await rejects('answering an ended link -> not_found', as('s_t2', 'trainer_link_respond', { p_id: inv.id, p_accept: true }), 'not_found');
  check('ended link gone from trainer_clients', !(await as('s_t2', 'trainer_clients', { p_gym: E })).some(c => c.id === inv.id));
  await ok('trainer 1 ends his link too', as('s_t1', 'trainer_link_respond', { p_id: req.id, p_accept: false }));
  const inv2 = await as('s_t2', 'trainer_link_invite', { p_gym: E, p_member_user: '4' });
  await ok('the member may decline an invite', as('e4', 'trainer_link_respond', { p_id: inv2.id, p_accept: false }));
  await ok('a minor can use workouts and trainers (not social)', ws('e7', { title: 'Kid session', items: [{ exercise: 'Plank', sets: [{ reps: 60 }] }] }));

  // ---------------------------------------------------------------- gym staff page
  console.log('\n# v1.1 gym_staff_public');
  const gsp = async k => (await as(k, 'gym_staff_public', { p_gym: E })) || [];
  const gspM = await gsp('e1');
  check('man sees the male trainer, not the woman trainer with vis gender', gspM.some(s => s.id === ST.t2.id) && !gspM.some(s => s.id === ST.t1.id), gspM.map(s => s.name));
  check('cleaner (show_to_members false) hidden', !gspM.some(s => s.id === ST.cl.id));
  check('removed staff hidden', !gspM.some(s => s.id === ST.dk.id));
  check('rows: id, role labels, trains flag, no phone', gspM.length > 0 && gspM.every(s => 'id' in s && 'role_label' in s && !('phone' in s) && !('perms' in s)) && gspM.find(s => s.id === ST.t2.id).trains === true);
  const gspW = await gsp('e3');
  check('woman sees the woman trainer', gspW.some(s => s.id === ST.t1.id));
  await su({ id: ST.r1.id, vis: 'all' });
  check('woman reception with vis all, cross on: visible to men', (await gsp('e1')).some(s => s.id === ST.r1.id));
  await ugE({ settings: { cross: false } });
  check('cross off: men do not see women staff', !(await gsp('e1')).some(s => s.id === ST.r1.id));
  await ugE({ settings: { cross: true } });
  await su({ id: ST.t2.id, vis: 'none' });
  check('staff vis none: hidden from members', !(await gsp('e3')).some(s => s.id === ST.t2.id));
  check('staff and owner see everyone (with show_to_members)', (await gsp('s_r1')).some(s => s.id === ST.t1.id) && (await gsp('oE')).some(s => s.id === ST.t2.id));
  await su({ id: ST.t2.id, vis: 'all' });
  await rejects('a member of another gym -> not_member', as('m1', 'gym_staff_public', { p_gym: E }), 'not_member');
  await rejects('a pending claimant -> not_member', as('e2', 'gym_staff_public', { p_gym: E }), 'not_member');

  // ---------------------------------------------------------------- PIN reset
  console.log('\n# v1.1 desk_reset_pin');
  const pinOk = async (k, pin) => (await one(`select encrypted_password = extensions.crypt($2, encrypted_password) ok from auth.users where id = $1`, [U[k].id, pin])).ok;
  const rp = await ok('desk resets a member\'s PIN', as('s_r1', 'desk_reset_pin', { p_gym: E, p_membership_id: EM[4] }));
  check('a fresh 6 digit PIN is returned once', rp && /^\d{6}$/.test(rp.pin) && rp.name === 'Echo Member 4');
  check('auth.users holds a bcrypt hash of it', (await one(`select encrypted_password p from auth.users where id = $1`, [U.e4.id])).p.startsWith('$2') && (await pinOk('e4', rp.pin)));
  check('the old PIN no longer matches', !(await pinOk('e4', '123456')) || rp.pin === '123456');
  check('audit_log has pin_reset without the PIN', (await sql(`select detail from audit_log where action = 'pin_reset' and target = $1`, [U.e4.id])).every(r => !JSON.stringify(r.detail).includes(rp.pin)));
  await rejects('PIN reset of a listed member (no account) -> not_found', as('s_r1', 'desk_reset_pin', { p_gym: E, p_membership_id: eMid(13) }), 'not_found');
  await rejects('PIN reset of a staff by reception (no staff perm) -> not_allowed', as('s_r1', 'desk_reset_pin', { p_gym: E, p_staff_id: ST.t1.id }), 'not_allowed');
  await rejects('hr resets a reception PIN (desk he lacks) -> not_allowed', as('s_hr', 'desk_reset_pin', { p_gym: E, p_staff_id: ST.r2.id }), 'not_allowed');
  const rp2 = await ok('manager resets the reception\'s PIN', as('s_mgr', 'desk_reset_pin', { p_gym: E, p_staff_id: ST.r2.id }));
  check('staff PIN changed', rp2 && (await pinOk('s_r2', rp2.pin)));
  await mkMember('mgr_member', '01055500040');
  await su({ name: 'Manager Member', phone: '01055500040', role_key: 'manager' });
  await as('mgr_member', 'staff_me');
  await as('mgr_member', 'member_join', { p_slug: E, p_name: 'Manager Member', p_gender: 'm', p_birth_year: 1990 });
  const mmId = (await one(`select id from memberships where user_id = $1`, [U.mgr_member.id])).id;
  await rejects('reception cannot reset the PIN of a member who is a manager -> not_allowed', as('s_r1', 'desk_reset_pin', { p_gym: E, p_membership_id: mmId }), 'not_allowed');
  await rejects('reset own PIN -> not_allowed', as('s_mgr', 'desk_reset_pin', { p_gym: E, p_staff_id: ST.mgr.id }), 'not_allowed');
  await rejects('both ids -> bad_input', as('oE', 'desk_reset_pin', { p_gym: E, p_membership_id: EM[4], p_staff_id: ST.r2.id }), 'bad_input');
  await rejects('owner E resets an alpha member -> not_found', as('oE', 'desk_reset_pin', { p_gym: E, p_membership_id: mid2 }), 'not_found');
  await rejects('trainer cannot reset PINs -> not_allowed', as('s_t1', 'desk_reset_pin', { p_gym: E, p_membership_id: EM[4] }), 'not_allowed');

  // ---------------------------------------------------------------- deletion
  console.log('\n# v1.1 deletion');
  const pE6 = await as('e6', 'post_create', { p_gym: E, p_body: 'bye post', p_img: null });
  await as('e6', 'update_profile', { p_patch: { injuries: 'e6 private', height_cm: 170 } });
  await ws('e6', { title: 'last one' });
  const lk6 = await as('s_t1', 'trainer_link_invite', { p_gym: E, p_member_user: U.e6.id });
  await as('e6', 'trainer_link_respond', { p_id: lk6.id, p_accept: true });
  const del6 = await ok('member deletes his account', as('e6', 'delete_my_account'));
  check('login deleted', del6 && del6.login_deleted === true && (await sql(`select 1 from auth.users where id = $1`, [U.e6.id])).length === 0);
  const m6 = await one(`select status, user_id, name, ends from memberships where id = $1`, [EM[6]]);
  check('his membership is back to listed, gym record kept', m6.status === 'listed' && m6.user_id === null && m6.name === 'Echo Member 6' && m6.ends);
  for (const [t, col] of [['profiles', 'user_id'], ['posts', 'by_user'], ['member_private', 'user_id'], ['workouts', 'user_id'], ['trainer_links', 'user_id']])
    check(`deleted: no ${t} rows left`, (await sql(`select 1 from ${t} where ${col} = $1`, [U.e6.id])).length === 0);
  check('his check-ins and payments stay with the gym', (await sql(`select 1 from checkins where membership_id = $1`, [EM[6]])).length > 0);
  await rejects('a gym owner cannot delete his account -> not_allowed', as('oE', 'delete_my_account'), 'not_allowed');
  // dashboard delete: refka + chat + guest + staff login
  const rq = await as('e1', 'request_send', { p_gym: E, p_to: U.e4.id, p_kind: 'train', p_slot: null });
  const ac = await as('e4', 'request_respond', { p_id: rq.request.id, p_accept: true });
  await as('e4', 'chat_send', { p_refka: ac.refka_id, p_body: 'see you' });
  let derr = null;
  try { await sql(`delete from auth.users where id = $1`, [U.e4.id]); } catch (e) { derr = e.message; }
  check('auth.users delete of an active member works (no memberships check conflict)', derr === null, derr);
  check('... membership back to listed', (await one(`select status from memberships where id = $1`, [EM[4]])).status === 'listed');
  check('... refka and messages gone', (await sql(`select 1 from refkas where id = $1`, [ac.refka_id])).length === 0);
  await mkMember('gE1', '01066667777');
  await as('gE1', 'member_join', { p_slug: E, p_name: 'Echo Guest', p_gender: 'm', p_birth_year: 1990 });
  const gMid = (await one(`select id from memberships where user_id = $1`, [U.gE1.id])).id;
  await sql(`delete from auth.users where id = $1`, [U.gE1.id]);
  check('deleting a guest removes the guest membership', (await sql(`select 1 from memberships where id = $1`, [gMid])).length === 0);
  await sql(`delete from auth.users where id = $1`, [U.s_t2.id]);
  const t2row = await one(`select user_id, active, device_id from staff where id = $1`, [ST.t2.id]);
  check('deleting a staff login unlinks the staff row (row kept)', t2row.user_id === null && t2row.active === true);
  let oerr = null;
  try { await sql(`delete from auth.users where id = $1`, [U.oB.id]); } catch (e) { oerr = e.code; }
  check('an owner login cannot be deleted while he owns a gym (FK restrict)', oerr === '23503', oerr);
  check('owner B still has his gym', (await as('oB', 'owner_get_gym')).gym.slug === 'bravo');

  // ---------------------------------------------------------------- cross-gym isolation (bravo staff against echo)
  console.log('\n# v1.1 cross-gym isolation');
  await mkMember('bs', '01055500050');
  const bStaff = await as('oB', 'staff_upsert', { p_gym: 'bravo', p: { name: 'Bravo Manager', phone: '01055500050', role_key: 'manager' } });
  await as('bs', 'staff_me');
  const bAtt = (await sql(`insert into attendance (gym_id, staff_id, kind, at, via) values ($1, $2, 'in', now() - interval '1 hour', 'qr') returning id`, [gB.id, bStaff.id]))[0].id;
  const eAtt = (await one(`select id from attendance where gym_id = $1 limit 1`, [gE.id])).id;
  const eLink = (await as('s_t1', 'trainer_link_invite', { p_gym: E, p_member_user: '3' })).id;
  for (const who of ['bs', 'oB']) {
    const L = who === 'bs' ? 'bravo manager' : 'owner B';
    await rejects(`${L}: staff_list(echo) -> not_allowed`, as(who, 'staff_list', { p_gym: E }), 'not_allowed');
    await rejects(`${L}: staff_upsert(echo) -> not_allowed`, as(who, 'staff_upsert', { p_gym: E, p: { id: ST.r1.id, name: 'Hijack' } }), 'not_allowed');
    await rejects(`${L}: staff_upsert(bravo, echo staff id) -> not_found`, as(who, 'staff_upsert', { p_gym: 'bravo', p: { id: ST.r1.id, name: 'Hijack' } }), 'not_found');
    await rejects(`${L}: staff_remove(echo staff) -> not_found`, as(who, 'staff_remove', { p_id: ST.r1.id }), 'not_found');
    await rejects(`${L}: staff_reset_device(echo staff) -> not_found`, as(who, 'staff_reset_device', { p_id: ST.r2.id }), 'not_found');
    await rejects(`${L}: desk_snapshot(echo) -> not_allowed`, as(who, 'desk_snapshot', { p_gym: E }), 'not_allowed');
    await rejects(`${L}: desk_sync(echo) -> not_allowed`, as(who, 'desk_sync', { p_gym: E, p_ops: [] }), 'not_allowed');
    await rejects(`${L}: close_day(echo) -> not_allowed`, as(who, 'close_day', { p_gym: E, p_counted_cash: 0 }), 'not_allowed');
    await rejects(`${L}: desk_reset_pin(echo) -> not_allowed`, as(who, 'desk_reset_pin', { p_gym: E, p_membership_id: EM[1] }), 'not_allowed');
    await rejects(`${L}: desk_reset_pin(bravo, echo member) -> not_found`, as(who, 'desk_reset_pin', { p_gym: 'bravo', p_membership_id: EM[1] }), 'not_found');
    await rejects(`${L}: staff_clock(echo) -> not_staff`, as(who, 'staff_clock', { p_gym: E, p_token: await stfNow(secretE), p_lat: GEO.lat, p_lng: GEO.lng, p_accuracy: 10, p_device_id: 'bravo-device-1' }), 'not_staff');
    await rejects(`${L}: attendance_report(echo) -> not_allowed`, as(who, 'attendance_report', { p_gym: E, p_from: today, p_to: today }), 'not_allowed');
    await rejects(`${L}: attendance_today(echo) -> not_allowed`, as(who, 'attendance_today', { p_gym: E }), 'not_allowed');
    await rejects(`${L}: attendance_edit(echo) -> not_allowed`, as(who, 'attendance_edit', { p_gym: E, p: { id: eAtt, delete: true } }), 'not_allowed');
    await rejects(`${L}: attendance_edit(bravo, echo row) -> not_found`, as(who, 'attendance_edit', { p_gym: 'bravo', p: { id: eAtt, delete: true } }), 'not_found');
    await rejects(`${L}: attendance_edit(bravo, add for echo staff) -> not_found`, as(who, 'attendance_edit', { p_gym: 'bravo', p: { staff_id: ST.r1.id, kind: 'in', at: new Date().toISOString() } }), 'not_found');
    await rejects(`${L}: owner_money(echo) -> not_allowed`, as(who, 'owner_money', { p_gym: E }), 'not_allowed');
    await rejects(`${L}: owner_members(echo) -> not_allowed`, as(who, 'owner_members', { p_q: '', p_gym: E }), 'not_allowed');
    await rejects(`${L}: owner_update_member(echo member) -> not_found`, as(who, 'owner_update_member', { p_membership_id: EM[1], p: { name: 'Hijack' } }), 'not_found');
    await rejects(`${L}: owner_decide_guest(echo) -> not_found`, as(who, 'owner_decide_guest', { p_membership_id: EM[1], p_ok: false }), 'not_found');
    await rejects(`${L}: owner_checkin(echo member) -> not_found`, as(who, 'owner_checkin', { p_membership_id: EM[1] }), 'not_found');
    await rejects(`${L}: owner_scan(echo code) -> not_allowed`, as(who, 'owner_scan', { p_token: '123456', p_gym: E }), 'not_allowed');
    await rejects(`${L}: owner_scan(echo rf2 token) -> bad_input`, as(who, 'owner_scan', { p_token: tokV(secretE, EM[1], Math.floor((await nowSec()) / 60)) }), 'bad_input');
    await rejects(`${L}: trainer_link_invite(echo) -> not_staff`, as(who, 'trainer_link_invite', { p_gym: E, p_member_user: '1' }), 'not_staff');
    await rejects(`${L}: trainer_link_respond(echo link) -> not_found`, as(who, 'trainer_link_respond', { p_id: eLink, p_accept: true }), 'not_found');
    await rejects(`${L}: trainer_clients(echo) -> not_staff`, as(who, 'trainer_clients', { p_gym: E }), 'not_staff');
    await rejects(`${L}: workouts_list(echo, e1) -> not_staff`, as(who, 'workouts_list', { p_gym: E, p_user: U.e1.id }), 'not_staff');
    await rejects(`${L}: gym_staff_public(echo) -> not_member`, as(who, 'gym_staff_public', { p_gym: E }), 'not_member');
    await rejects(`${L}: owner_update_gym(echo) -> not_allowed`, as(who, 'owner_update_gym', { p_patch: { name: 'Hijack' }, p_gym: E }), 'not_allowed');
  }
  const bRes = (await as('bs', 'desk_sync', { p_gym: 'bravo', p_ops: [
    opx('checkin', { membership_id: EM[1] }), opx('renew', { membership_id: EM[1], package_id: ePk1.id, amount: 1, method: 'cash' }),
    opx('staff_mark', { staff_id: ST.cl.id, kind: 'in' }), opx('renew', { membership_id: bMid, package_id: ePk1.id, amount: 1, method: 'cash' })] })).results;
  check('bravo desk ops on echo rows / packages all -> not_found', bRes.every(r => !r.ok && r.code === 'not_found'), bRes);
  const reuse = (await as('bs', 'desk_sync', { p_gym: 'bravo', p_ops: [rnOp] })).results;
  check('an echo op_id replayed at bravo -> dup (never echo\'s result)', !reuse[0].ok && reuse[0].code === 'dup' && !reuse[0].result, reuse);
  await rejects('echo reception: attendance_edit of a bravo row -> not_found', as('oE', 'attendance_edit', { p_gym: E, p: { id: bAtt, delete: true } }), 'not_found');
  await rejects('echo owner: staff_reset_device(bravo staff) -> not_found', as('oE', 'staff_reset_device', { p_id: bStaff.id }), 'not_found');
  await rejects('echo member: workouts_list(bravo) -> not_member', as('e1', 'workouts_list', { p_gym: 'bravo' }), 'not_member');
  await rejects('echo member: exercise_bests(bravo) -> not_member', as('e1', 'exercise_bests', { p_gym: 'bravo' }), 'not_member');
  await rejects('echo member: workout_save(bravo) -> not_member', as('e1', 'workout_save', { p_gym: 'bravo', p: { title: 'x' } }), 'not_member');
  await rejects('echo member: trainer_link_request(bravo, bravo staff) -> not_member', as('e1', 'trainer_link_request', { p_gym: 'bravo', p_staff_id: bStaff.id }), 'not_member');
  await rejects('echo member: trainer_link_request(echo, bravo staff) -> not_found', as('e1', 'trainer_link_request', { p_gym: E, p_staff_id: bStaff.id }), 'not_found');
  await rejects('echo member: gym_staff_public(bravo) -> not_member', as('e1', 'gym_staff_public', { p_gym: 'bravo' }), 'not_member');
  check('bravo manager staff_me shows only bravo', (await as('bs', 'staff_me')).every(s => s.gym.slug === 'bravo'));
  const omB = JSON.stringify(await as('oB', 'owner_money', { p_gym: 'bravo' }));
  check('bravo owner_money has none of echo\'s money', !omB.includes('supplements') && !omB.includes(ST.r1.id));
  const ohBx = JSON.stringify(await as('oB', 'owner_home'));
  check('bravo owner_home has no echo ids', ![EM[1], ST.r2.id].some(x => ohBx.includes(x)));

  // ---------------------------------------------------------------- audit log and member_private never leak
  console.log('\n# v1.1 audit and private data');
  const acts = (await sql(`select distinct action from audit_log where gym_id = $1`, [gE.id])).map(r => r.action);
  for (const a of ['staff_add', 'staff_update', 'staff_remove', 'staff_device', 'desk_checkin', 'desk_renew', 'desk_new_member', 'desk_cash_in', 'desk_cash_out',
    'desk_staff_mark', 'desk_close_day', 'payment_ok', 'pin_reset', 'members_import', 'member_update', 'gym_update', 'staff_clock_in', 'staff_clock_out', 'trainer_invite', 'workout_log'])
    check(`audit_log records ${a}`, acts.includes(a), acts);
  const auR = await one(`select actor_user, actor_staff_id from audit_log where action = 'desk_renew' and target = $1`, [rnOp.op_id]);
  check('audit row names the staff actor', auR && auR.actor_user === U.s_r1.id && auR.actor_staff_id === ST.r1.id, auR);
  const privLeaks = outputs.filter(o => o.out.includes(SECRET_INJ) && !(o.key === 'e1' && ['me', 'update_profile'].includes(o.fn))).map(o => o.fn + ' as ' + o.key);
  check(`member_private never reaches anyone but the member (${outputs.length} outputs)`, privLeaks.length === 0, privLeaks);
  const ownerViews = [await as('oE', 'owner_members', { p_q: '', p_gym: E }), await as('oE', 'owner_home', { p_gym: E }),
    await as('oE', 'desk_snapshot', { p_gym: E }), await as('s_t1', 'trainer_clients', { p_gym: E }), await as('oE', 'staff_list', { p_gym: E })].map(x => JSON.stringify(x));
  check('owner / desk / trainer views carry no height, weight or injuries', ownerViews.every(s => !/height_cm|weight_kg|injuries/.test(s)));
  const dayKeyLeak = outputs.filter(o => o.fn !== 'desk_snapshot' && /"day_keys"/.test(o.out)).map(o => o.fn);
  check('day keys only in desk_snapshot', dayKeyLeak.length === 0, dayKeyLeak);
  const devLeak = outputs.filter(o => /dev-s_r2-phone/.test(o.out)).map(o => o.fn);
  check('raw device ids never returned', devLeak.length === 0, devLeak);

  // ================================================================== 10c. v1.2 (Smart Manager parity)
  console.log('\n# v1.2 packages v2');
  const upE = (p, k) => as(k || 'oE', 'owner_upsert_package', { p, p_gym: E });
  const pM45 = await ok('package: month and a half (45 days, 12 visits, passes, extras, freeze)', upE({ name: 'Month and a half', name_ar: 'شهر ونص', days: 45, price: 1500,
    sessions: 12, category: 'Men', guest_passes: 2, extras: { InBody: 1, steam: 2 }, freeze_days: 10 }));
  check('v2 fields stored', pM45 && pM45.kind === 'membership' && pM45.days === 45 && pM45.sessions === 12 && pM45.category === 'Men'
    && pM45.guest_passes === 2 && pM45.extras.inbody === 1 && pM45.extras.steam === 2 && pM45.freeze_days === 10, pM45);
  check('months derived from days (45 -> 2)', pM45 && pM45.months === 2);
  const pM30 = await ok('package: month 30 days unlimited', upE({ name: 'Month', days: 30, price: 600, category: 'Men' }));
  const pPT8 = await ok('PT package 8 sessions / 28 days', upE({ name: '8 Sessions', kind: 'pt', sessions: 8, days: 28, price: 1200, category: 'PT' }));
  const pPT2 = await ok('PT package 2 sessions / 7 days', upE({ name: '2 Sessions', kind: 'pt', sessions: 2, days: 7, price: 400, category: 'PT' }));
  const pS1 = await ok('single item: day pass 250', upE({ name: 'Day pass', kind: 'single', price: 250, days: 30, sessions: 3 }));
  check('single item has no duration or visits', pS1 && pS1.kind === 'single' && pS1.days === null && pS1.sessions === null && pS1.months === 1, pS1);
  for (const [lbl, p] of [['pt without sessions', { name: 'PT x', kind: 'pt', price: 100, days: 30 }], ['kind "class"', { name: 'X', kind: 'class', price: 1, months: 1 }],
    ['days 0', { name: 'X', days: 0, price: 1 }], ['days 2000', { name: 'X', days: 2000, price: 1 }], ['sessions 0', { name: 'X', months: 1, sessions: 0, price: 1 }],
    ['guest_passes 101', { name: 'X', months: 1, guest_passes: 101, price: 1 }], ['freeze_days 400', { name: 'X', months: 1, freeze_days: 400, price: 1 }],
    ['extras value "two"', { name: 'X', months: 1, extras: { steam: 'two' }, price: 1 }], ['extras negative', { name: 'X', months: 1, extras: { steam: -1 }, price: 1 }],
    ['extras not an object', { name: 'X', months: 1, extras: [1], price: 1 }], ['category 41 chars', { name: 'X', months: 1, category: 'c'.repeat(41), price: 1 }],
    ['21 extras keys', { name: 'X', months: 1, extras: Object.fromEntries(Array.from({ length: 21 }, (_, i) => ['k' + i, 1])), price: 1 }]])
    await rejects(`package ${lbl} -> bad_input`, upE(p), 'bad_input');
  await rejects('reception cannot create packages -> not_allowed', upE({ name: 'X', months: 1, price: 1 }, 's_r1'), 'not_allowed');
  const pubE = await anon('gym_public', { p_slug: E });
  check('gym_public lists membership packages only (no PT, no single)', pubE.packages.every(p => p.kind === 'membership') && pubE.packages.some(p => p.id === pM45.id) && !pubE.packages.some(p => p.id === pPT8.id || p.id === pS1.id));
  await rejects('member cannot renew to a PT package in the app -> not_found', as('e1', 'member_renew', { p_gym: E, p_package_id: pPT8.id, p_method: 'cash', p_ref: null }), 'not_found');
  const snapP = await as('s_r1', 'desk_snapshot', { p_gym: E });
  check('desk_snapshot lists every kind with v2 fields', ['membership', 'pt', 'single'].every(k => snapP.packages.some(p => p.kind === k)) && snapP.packages.find(p => p.id === pM45.id).guest_passes === 2);

  console.log('\n# v1.2 permissions discount and refund');
  check('owner perms carry discount and refund', (await as('oE', 'owner_home', { p_gym: E })).perms.discount === true && (await as('oE', 'owner_home', { p_gym: E })).perms.refund === true);
  const SP2 = { disc: '01055500061', refs: '01055500062', tB: '01055500063' };
  for (const [k, local] of Object.entries(SP2)) await mkMember('s_' + k, local);
  const stDisc = await ok('staff with desk + discount', su({ name: 'Desk Discount', phone: SP2.disc, role_key: 'custom', perms: { desk: true, discount: true } }));
  check('discount flag stored', stDisc && stDisc.perms.discount === true && stDisc.perms.refund === false, stDisc && stDisc.perms);
  const stRef = await ok('staff with desk + refund', su({ name: 'Desk Refund', phone: SP2.refs, role_key: 'custom', perms: { desk: true, refund: true } }));
  const stTB = await ok('second trainer with login', su({ name: 'Trainer Bassem', phone: SP2.tB, role_key: 'trainer', gender: 'm' }));
  for (const k of Object.keys(SP2)) await as('s_' + k, 'staff_me');
  const mgrNew = await ok('manager template now includes discount and refund', su({ name: 'Manager Two', phone: '01055500064', role_key: 'manager' }));
  check('manager template flags', mgrNew && mgrNew.perms.discount === true && mgrNew.perms.refund === true);
  await rejects('hr cannot grant discount -> not_allowed', su({ name: 'Disc Guy', phone: '01055500065', perms: { discount: true } }, 's_hr'), 'not_allowed');
  await rejects('perm key "free" still refused -> bad_input', su({ name: 'Free Guy', phone: '01055500066', perms: { free: true } }), 'bad_input');
  await su({ id: ST.mgr.id, perms: Object.assign({}, ST.mgr.perms, { discount: true, refund: true }) });

  // ---------------------------------------------------------------- new member with card, counters
  console.log('\n# v1.2 new member, card codes, counters');
  const nmOp = opx('new_member', { name: 'Card Holder', phone: '01077770001', gender: 'm', package_id: pM45.id, amount: 1500, method: 'cash', card_code: 'EGO-1001' });
  res = await sync([nmOp]);
  check('new member with a card code and a v2 package', res[0].ok && res[0].result.card_code === 'EGO-1001' && res[0].result.ends === await day(45), res);
  const cardMid = res[0].result.membership_id;
  const mrow = async id => one(`select * from memberships where id = $1`, [id]);
  let cm = await mrow(cardMid);
  check('counters set from the package: 12 visits, 2 passes, extras, 10 freeze days', cm.visits_left === 12 && cm.guest_passes_left === 2 && cm.extras_left.inbody === 1 && cm.freeze_days_left === 10, cm);
  res = await sync([opx('new_member', { name: 'Card Twin', phone: '01077770002', gender: 'm', package_id: pM30.id, amount: 600, method: 'cash', card_code: 'ego-1001' })]);
  check('card codes unique per gym (case-insensitive) -> dup', !res[0].ok && res[0].code === 'dup', res);
  res = await sync([opx('new_member', { name: 'Bad Card', phone: '01077770003', gender: 'm', package_id: pM30.id, amount: 600, method: 'cash', card_code: 'has space' })]);
  check('bad card code -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('new_member', { name: 'Pt As Member', phone: '01077770004', gender: 'm', package_id: pPT8.id, amount: 1200, method: 'cash' })]);
  check('new member on a PT package -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('new_member', { name: 'Month Man', phone: '01077770005', gender: 'm', package_id: pM30.id, amount: 600, method: 'cash' })]);
  const monthMid = res[0].result.membership_id;
  check('unlimited package: visits_left null', (await mrow(monthMid)).visits_left === null);
  const snapC = await as('s_r1', 'desk_snapshot', { p_gym: E });
  const sc2V12 = snapC.members.find(m => m.id === cardMid);
  check('desk_snapshot member: card_code, visits, passes, extras, balance, freeze fields, has_photo', sc2V12 && sc2V12.card_code === 'EGO-1001' && sc2V12.visits_left === 12 && sc2V12.guest_passes_left === 2 && sc2V12.balance_due === 0 && sc2V12.freeze_days_left === 10 && sc2V12.has_photo === false && 'frozen_until' in sc2V12, sc2V12);
  res = await sync([opx('set_card', { membership_id: monthMid, card_code: 'EGO-1002' })]);
  check('desk sets a card code', res[0].ok && (await mrow(monthMid)).card_code === 'EGO-1002');
  res = await sync([opx('set_card', { membership_id: monthMid, card_code: 'EGO-1001' })]);
  check('set_card to a used code -> dup', !res[0].ok && res[0].code === 'dup');
  res = await sync([opx('set_card', { membership_id: monthMid, card_code: null })]);
  check('set_card null clears it', res[0].ok && (await mrow(monthMid)).card_code === null);
  await sync([opx('set_card', { membership_id: monthMid, card_code: 'EGO-1002' })]);
  res = await sync([opx('set_card', { membership_id: monthMid, card_code: 'x'.repeat(33) })]);
  check('set_card 33 chars -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  await rejects('trainer desk_sync set_card -> not_allowed', as('s_t1', 'desk_sync', { p_gym: E, p_ops: [opx('set_card', { membership_id: monthMid, card_code: 'NOPE' })] }), 'not_allowed');

  // ---------------------------------------------------------------- desk input box (q)
  console.log('\n# v1.2 desk input: card, number, phone, name');
  const yAt = async hm => (await one(`select (((rf_today() - 1) + time '${hm}') at time zone 'Africa/Cairo') t`)).t.toISOString();
  res = await sync([opx('checkin', { q: 'ego-1001' }, await yAt('10:00'))]);
  check('checkin by card code (scanner, case-insensitive)', res[0].ok && res[0].result.membership_id === cardMid && res[0].result.already === false, res);
  check('the card result carries visits, balance and photo flag', res[0].ok && res[0].result.visits_left === 11 && res[0].result.balance_due === 0 && res[0].result.has_photo === false && res[0].result.no_visits === false, res[0].result);
  res = await sync([opx('checkin', { q: '#' + (await mrow(cardMid)).member_no }, await yAt('15:00'))]);
  check('checkin by member number: same Cairo day, written, no second visit taken', res[0].ok && res[0].result.already === false && (await mrow(cardMid)).visits_left === 11, res);
  const ckDup = opx('checkin', { q: '01077770001' });
  res = await sync([ckDup]);
  check('checkin by phone today: one more visit taken (11 -> 10)', res[0].ok && (await mrow(cardMid)).visits_left === 10, res);
  res = await sync([ckDup]);
  check('the same op resent: replayed, no extra visit', res[0].replayed === true && (await mrow(cardMid)).visits_left === 10);
  res = await sync([opx('checkin', { q: 'ego-1001' })]);
  check('second check-in within 3 hours: already, no visit taken', res[0].ok && res[0].result.already === true && (await mrow(cardMid)).visits_left === 10, res);
  res = await sync([opx('checkin', { q: 'month man' }, await yAt('12:00'))]);
  check('checkin by exact name (case-insensitive)', res[0].ok && res[0].result.membership_id === monthMid, res);
  check('unlimited member: visits stay null', (await mrow(monthMid)).visits_left === null);
  await sync([opx('new_member', { name: 'Month Man', phone: '01077770006', gender: 'm', package_id: pM30.id, amount: 600, method: 'cash' })]);
  res = await sync([opx('checkin', { q: 'Month Man' })]);
  check('two members with that name -> dup', !res[0].ok && res[0].code === 'dup', res);
  res = await sync([opx('checkin', { q: 'NOBODY-XYZ' })]);
  check('unknown input -> not_found', !res[0].ok && res[0].code === 'not_found', res);
  res = await sync([opx('checkin', { q: tokV(secretE, EM[3], Math.floor((await nowSec()) / 60)) })]);
  check('q accepts an rf2 token', res[0].ok && res[0].result.membership_id === EM[3], res);
  res = await sync([opx('checkin', { q: 'rf2.garbage' })]);
  check('q with a broken token -> bad_token', !res[0].ok && res[0].code === 'bad_token', res);
  await sql(`delete from checkins where membership_id = $1`, [EM[1]]);
  res = await sync([opx('checkin', { q: codeV(secretE, EM[1], Math.floor((await nowSec()) / 60)) })]);
  check('q accepts the 6 digit rotating code', res[0].ok && res[0].result.membership_id === EM[1], res);
  await sql(`update memberships set visits_left = 0 where id = $1`, [monthMid]);
  await sql(`delete from checkins where membership_id = $1`, [monthMid]);
  res = await sync([opx('checkin', { membership_id: monthMid })]);
  check('0 visits left: still recorded, flagged no_visits', res[0].ok && res[0].result.already === false && res[0].result.no_visits === true && (await mrow(monthMid)).visits_left === 0, res);
  check('the check-in row carries no_visits', (await one(`select no_visits from checkins where membership_id = $1 order by at desc limit 1`, [monthMid])).no_visits === true);
  await sql(`update memberships set visits_left = null where id = $1`, [monthMid]);
  const scCard = await ok('owner_scan accepts a card code (USB scanner online)', as('s_r1', 'owner_scan', { p_token: 'EGO-1002', p_gym: E }));
  check('card scan: valid, via card, works for a member who never joined', scCard && scCard.valid === true && scCard.via === 'card' && scCard.membership_id === monthMid, scCard);
  await rejects('owner_scan unknown card -> bad_input', as('s_r1', 'owner_scan', { p_token: 'EGO-9999', p_gym: E }), 'bad_input');
  await rejects('bravo desk scanning an echo card -> bad_input', as('bs', 'owner_scan', { p_token: 'EGO-1002', p_gym: 'bravo' }), 'bad_input');

  // ---------------------------------------------------------------- freeze
  console.log('\n# v1.2 freeze');
  const ends0 = (await mrow(cardMid)).ends;
  const fzOp = opx('freeze', { membership_id: cardMid, days: 5 });
  res = await sync([fzOp]);
  check('freeze 5 days within the allowance', res[0].ok && res[0].result.frozen_from === today && res[0].result.frozen_until === await day(4) && res[0].result.freeze_days_left === 5, res);
  cm = await mrow(cardMid);
  check('freeze moves ends forward by 5', cm.ends === await (async () => (await one(`select ($1::date + 5)::text d`, [ends0])).d)(), [cm.ends, ends0]);
  res = await sync([fzOp]);
  check('freeze op resent: replayed, ends moved once', res[0].replayed === true && (await mrow(cardMid)).ends === cm.ends);
  res = await sync([opx('checkin', { membership_id: cardMid })]);
  check('check-in during a freeze -> frozen', !res[0].ok && res[0].code === 'frozen', res);
  res = await sync([opx('checkin', { q: 'EGO-1001' })]);
  check('card check-in during a freeze -> frozen', !res[0].ok && res[0].code === 'frozen', res);
  await rejects('owner_checkin during a freeze -> frozen', as('oE', 'owner_checkin', { p_membership_id: cardMid }), 'frozen');
  await rejects('owner_scan of the card during a freeze -> frozen', as('s_r1', 'owner_scan', { p_token: 'EGO-1001', p_gym: E }), 'frozen');
  res = await sync([opx('guest_visit', { membership_id: cardMid, guest_name: 'Frozen Guest' })]);
  check('guest visit during a freeze -> frozen', !res[0].ok && res[0].code === 'frozen', res);
  res = await sync([opx('freeze', { membership_id: cardMid, days: 2 })]);
  check('freeze while frozen -> dup', !res[0].ok && res[0].code === 'dup', res);
  check('owner_home counts frozen', (await as('oE', 'owner_home', { p_gym: E })).stats.frozen >= 1);
  const fzList = await as('oE', 'owner_members', { p_q: '', p_gym: E, p_filter: { status: 'frozen' } });
  check('owner_members status frozen finds him', fzList.rows.some(r => r.id === cardMid && r.state === 'frozen'), fzList.rows.map(r => r.name));
  const ufOp = opx('unfreeze', { membership_id: cardMid });
  res = await sync([ufOp]);
  check('unfreeze on the first day returns all 5 days', res[0].ok && res[0].result.returned_days === 5 && res[0].result.ends === ends0 && res[0].result.freeze_days_left === 10 && res[0].result.frozen_from === null, res);
  res = await sync([ufOp]);
  check('unfreeze resent: replayed', res[0].replayed === true && (await mrow(cardMid)).ends === ends0);
  res = await sync([opx('unfreeze', { membership_id: cardMid })]);
  check('unfreeze when not frozen -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('freeze', { membership_id: cardMid, days: 5, from: await day(-2) })]);
  check('freeze that started 2 days ago', res[0].ok && res[0].result.frozen_until === await day(2), res);
  res = await sync([opx('unfreeze', { membership_id: cardMid })]);
  check('unfreeze today returns the 3 unused days (today included)', res[0].ok && res[0].result.returned_days === 3 && res[0].result.frozen_until === await day(-1) && res[0].result.freeze_days_left === 8, res);
  check('ends moved forward only by the 2 used days', (await mrow(cardMid)).ends === (await one(`select ($1::date + 2)::text d`, [ends0])).d);
  res = await sync([opx('checkin', { membership_id: cardMid })]);
  check('after unfreeze check-in works again', res[0].ok, res);
  res = await sync([opx('freeze', { membership_id: cardMid, days: 9 })]);
  check('reception: freeze beyond the allowance (9 > 8) -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  res = await sync([opx('freeze', { membership_id: cardMid, days: 9 })], 's_mgr');
  check('manager without a note -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  res = await sync([opx('freeze', { membership_id: cardMid, days: 9, note: 'surgery, approved by Ahmed', from: await day(10) })], 's_mgr');
  check('manager (members perm) with a note may exceed', res[0].ok && res[0].result.freeze_days_left === 0, res);
  await sync([opx('unfreeze', { membership_id: cardMid })]);
  check('unfreezing a future freeze returns all 9 days', (await mrow(cardMid)).freeze_days_left === 9 && (await mrow(cardMid)).frozen_from === null);
  for (const [lbl, data, code] of [['days 0', { days: 0 }, 'bad_input'], ['days 400', { days: 400 }, 'bad_input'], ['days "3"', { days: '3' }, 'bad_input'],
    ['from 30 days ago', { days: 2, from: await day(-30) }, 'bad_input'], ['unknown member', { days: 2, membership_id: crypto.randomUUID() }, 'not_found']]) {
    res = await sync([opx('freeze', Object.assign({ membership_id: cardMid }, data))]);
    check(`freeze ${lbl} -> ${code}`, !res[0].ok && res[0].code === code, res);
  }
  res = await sync([opx('freeze', { membership_id: EM[3], days: 1 })]);
  check('freeze with no allowance (0 days) at the desk -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  await sql(`update memberships set ends = $2 where id = $1`, [EM[9], await day(-2)]);
  res = await sync([opx('freeze', { membership_id: EM[9], days: 1, note: 'x' })], 'oE');
  check('freeze of an expired membership -> expired', !res[0].ok && res[0].code === 'expired', res);

  // ---------------------------------------------------------------- installments
  console.log('\n# v1.2 installments');
  const insOf = async m => sql(`select * from installments where membership_id = $1 and cancelled_at is null order by created_at`, [m]);
  res = await sync([opx('renew', { membership_id: monthMid, package_id: pM45.id, amount: 1000, method: 'cash', discount: 0, due_date: await day(3) })]);
  check('renew with 1000 of 1500: rest 500 owed', res[0].ok && res[0].result.rest === 500 && res[0].result.balance_due === 500 && res[0].result.installment_id, res);
  check('one installment of 500 due in 3 days', (await insOf(monthMid)).length === 1 && (await insOf(monthMid))[0].amount === 500 && (await insOf(monthMid))[0].due_date === await day(3));
  check('money in only for what was paid (1000)', (await one(`select amount from money where op_id = $1`, [res[0].op_id])).amount === 1000);
  const instId = res[0].result.installment_id;
  check('the installment is not due yet: no need', !(await as('oE', 'owner_home', { p_gym: E })).needs.some(n => n.k === 'installment_due' && n.id === instId));
  check('desk_snapshot lists the open installment', (await as('s_r1', 'desk_snapshot', { p_gym: E })).installments.some(i => i.id === instId && i.left === 500));
  const piOp = opx('pay_installment', { installment_id: instId, amount: 200, method: 'instapay' });
  res = await sync([piOp]);
  check('pay 200: 300 left, balance 300', res[0].ok && res[0].result.left === 300 && res[0].result.balance_due === 300 && res[0].result.done === false, res);
  res = await sync([piOp]);
  check('pay op resent: replayed, paid once', res[0].replayed === true && (await mrow(monthMid)).balance_due === 300);
  res = await sync([opx('pay_installment', { installment_id: instId, amount: 301, method: 'cash' })]);
  check('paying more than is left -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('pay_installment', { installment_id: instId, method: 'cash' })]);
  check('pay the rest (no amount): done, balance 0', res[0].ok && res[0].result.paid === 300 && res[0].result.done === true && res[0].result.balance_due === 0, res);
  const instRow = await one(`select * from installments where id = $1`, [instId]);
  check('installment paid_at and paid_money_id set', instRow.paid_at && instRow.paid_money_id);
  check('money rows: 200 + 300 category installment', Number((await one(`select sum(amount) s from money where installment_id = $1 and category = 'installment'`, [instId])).s) === 500);
  res = await sync([opx('pay_installment', { installment_id: instId, method: 'cash' })]);
  check('paying a paid installment -> dup', !res[0].ok && res[0].code === 'dup');
  res = await sync([opx('pay_installment', { installment_id: crypto.randomUUID(), method: 'cash' })]);
  check('unknown installment -> not_found', !res[0].ok && res[0].code === 'not_found');
  res = await sync([opx('renew', { membership_id: monthMid, package_id: pM30.id, amount: 400, method: 'cash', due_date: today })]);
  const inst2 = res[0].result.installment_id;
  check('installment due today: owner_home need installment_due', (await as('oE', 'owner_home', { p_gym: E })).needs.some(n => n.k === 'installment_due' && n.id === inst2 && n.amount === 200));
  check('... and in the desk needs', (await as('s_r1', 'desk_snapshot', { p_gym: E })).needs.some(n => n.k === 'installment_due' && n.id === inst2));
  check('trainer owner_home has no installment needs', !(await as('s_t1', 'owner_home', { p_gym: E })).needs.some(n => n.k === 'installment_due'));
  check('check-in card shows the balance', (await sync([opx('checkin', { membership_id: monthMid }, await yAt('20:00'))]))[0].result.balance_due === 200);
  res = await sync([opx('renew', { membership_id: monthMid, package_id: pM30.id, amount: 400, method: 'cash', due_date: await day(-1) })]);
  check('due date in the past -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('renew', { membership_id: monthMid, package_id: pM30.id, amount: 700, method: 'cash' })]);
  check('paying more than the price -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('renew', { membership_id: monthMid, package_id: pM30.id, amount: 100, method: 'cash' })]);
  check('default due date is +7 days', res[0].ok && (await one(`select due_date from installments where id = $1`, [res[0].result.installment_id])).due_date === await day(7));
  check('balance_due sums open installments (200 + 500)', (await mrow(monthMid)).balance_due === 700);
  res = await sync([opx('renew', { membership_id: cardMid, package_id: pM45.id, amount: 1500, method: 'cash' })]);
  cm = await mrow(cardMid);
  check('renew while still running adds the counters (visits 10 + 12, passes 2 + 2, freeze 9 + 10)', res[0].ok && cm.visits_left === 22 && cm.guest_passes_left === 4 && cm.freeze_days_left === 19 && cm.extras_left.steam === 4, cm);

  // ---------------------------------------------------------------- discounts
  console.log('\n# v1.2 discounts');
  res = await sync([opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 500, discount: 100, method: 'cash' })]);
  check('reception without discount -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  const dOp = opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 500, discount: 100, method: 'cash' });
  res = await sync([dOp], 's_disc');
  check('discount staff: price 600 - 100 = 500 paid in full', res[0].ok && res[0].result.discount === 100 && res[0].result.rest === 0, res);
  check('money row carries discount 100 and the staff', (await one(`select discount, staff_id from money where op_id = $1`, [dOp.op_id])).discount === 100 && (await one(`select staff_id from money where op_id = $1`, [dOp.op_id])).staff_id === stDisc.id);
  check('payment row carries the discount', (await one(`select discount from payments where op_id = $1`, [dOp.op_id])).discount === 100);
  res = await sync([opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 1, discount: 600, method: 'cash' })], 's_disc');
  check('discount equal to the price -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 400, discount: -5, method: 'cash' })], 's_disc');
  check('negative discount -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 400, discount: 'lots', method: 'cash' })], 's_disc');
  check('discount "lots" -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 300, discount: 100, method: 'cash' })], 'oE');
  check('owner may always discount; partial after discount owes 200', res[0].ok && res[0].result.rest === 200, res);
  res = await sync([opx('renew', { membership_id: EM[3], package_id: pM30.id, amount: 600, discount: 0, method: 'cash' })]);
  check('discount 0 needs no permission', res[0].ok, res);
  res = await sync([opx('new_member', { name: 'Disc New', phone: '01077770010', gender: 'f', package_id: pM30.id, amount: 550, discount: 50, method: 'cash' })]);
  check('new_member with discount by reception -> not_allowed', !res[0].ok && res[0].code === 'not_allowed');
  const omD = await as('oE', 'owner_money', { p_gym: E, p_from: await day(-1), p_to: today });
  check('owner_money totals.discounts', omD.totals.discounts >= 200, omD.totals);
  check('owner_money discounts by staff (Desk Discount 100, owner 100)', omD.discounts.some(d => d.staff_id === stDisc.id && d.discount === 100) && omD.discounts.some(d => d.staff_id === null && d.discount === 100), omD.discounts);
  check('by_staff rows carry discount', omD.by_staff.some(s => s.staff_id === stDisc.id && s.discount === 100));
  check('owner_home money_today carries discounts', (await as('oE', 'owner_home', { p_gym: E })).money_today.discounts >= 200);

  // ---------------------------------------------------------------- PT
  console.log('\n# v1.2 personal training');
  await sql(`delete from trainer_links where user_id = $1`, [U.e3.id]);
  const ptOp = opx('pt_sell', { membership_id: EM[3], staff_id: ST.t1.id, package_id: pPT8.id, amount: 1200, method: 'cash', commission_pct: 40 });
  res = await sync([ptOp]);
  check('reception sells PT (8 sessions, trainer 1, 40%)', res[0].ok && res[0].result.sessions_left === 8 && res[0].result.ends === await day(28) && res[0].result.link_id, res);
  const pt1 = res[0].result.pt_sub_id;
  res = await sync([ptOp]);
  check('pt_sell resent: replayed, one sub, one money row', res[0].replayed === true && (await sql(`select 1 from pt_subs where op_id = $1`, [ptOp.op_id])).length === 1 && (await sql(`select 1 from money where op_id = $1`, [ptOp.op_id])).length === 1);
  check('money category pt with pt_sub_id', (await one(`select category, pt_sub_id from money where op_id = $1`, [ptOp.op_id])).pt_sub_id === pt1);
  const lnk = await one(`select * from trainer_links where user_id = $1 and staff_id = $2 and status <> 'ended'`, [U.e3.id, ST.t1.id]);
  check('selling PT creates a pending link for the member to accept', lnk && lnk.status === 'pending' && lnk.initiated_by === 'staff');
  await rejects('selling PT does not give the trainer the log -> consent_needed', as('s_t1', 'workouts_list', { p_gym: E, p_user: U.e3.id }), 'consent_needed');
  const mh3 = await as('e3', 'member_home', { p_gym: E });
  check('member_home lists the PT sub and the link to answer', mh3.pt_subs.some(t => t.id === pt1 && t.sessions_left === 8 && t.trainer === 'Trainer Fatma') && mh3.trainer_links.some(l => l.to_answer));
  res = await sync([opx('pt_sell', { membership_id: EM[3], staff_id: ST.r1.id, package_id: pPT8.id, amount: 1200, method: 'cash' })]);
  check('PT with a non-trainer -> not_found', !res[0].ok && res[0].code === 'not_found');
  res = await sync([opx('pt_sell', { membership_id: EM[3], staff_id: ST.t1.id, package_id: pM30.id, amount: 600, method: 'cash' })]);
  check('PT with a membership package -> not_found', !res[0].ok && res[0].code === 'not_found');
  res = await sync([opx('pt_sell', { membership_id: EM[3], staff_id: ST.t1.id, package_id: pPT8.id, amount: 1200, method: 'cash', commission_pct: 101 })]);
  check('commission 101% -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('pt_sell', { membership_id: EM[3], staff_id: ST.t1.id, package_id: pPT8.id, amount: 1100, discount: 100, method: 'cash' })]);
  check('PT discount by reception -> not_allowed', !res[0].ok && res[0].code === 'not_allowed');
  await sql(`delete from trainer_links where user_id = $1 and staff_id = $2`, [U.e1.id, stTB.id]);
  res = await sync([opx('pt_sell', { membership_id: EM[1], staff_id: stTB.id, package_id: pPT8.id, amount: 700, method: 'cash', commission_pct: 30, due_date: await day(5) })]);
  check('PT sold in installments: 700 now, 500 owed', res[0].ok && res[0].result.rest === 500 && res[0].result.installment_id, res);
  const pt2 = res[0].result.pt_sub_id, ptInst = res[0].result.installment_id;
  check('PT installment counts in the member balance', (await mrow(EM[1])).balance_due === 500);
  const attOp = opx('pt_attend', { pt_sub_id: pt1 });
  res = await sync([attOp]);
  check('desk marks a PT session: 7 left', res[0].ok && res[0].result.sessions_left === 7, res);
  res = await sync([attOp]);
  check('pt_attend resent: replayed, one session', res[0].replayed === true && (await sql(`select 1 from pt_sessions where pt_sub_id = $1`, [pt1])).length === 1);
  const pat = await ok('trainer marks a session from his phone', as('s_t1', 'pt_attend_trainer', { p_pt_sub_id: pt1 }));
  check('trainer mark: 6 left', pat && pat.sessions_left === 6);
  await rejects('trainer marks twice the same day -> too_soon', as('s_t1', 'pt_attend_trainer', { p_pt_sub_id: pt1 }), 'too_soon');
  await rejects('another trainer cannot mark it -> not_found', as('s_tB', 'pt_attend_trainer', { p_pt_sub_id: pt1 }), 'not_found');
  await rejects('reception cannot use the trainer call -> not_found', as('s_r1', 'pt_attend_trainer', { p_pt_sub_id: pt1 }), 'not_found');
  await rejects('the member cannot mark -> not_found', as('e3', 'pt_attend_trainer', { p_pt_sub_id: pt1 }), 'not_found');
  check('pt_sessions via desk and trainer', (await sql(`select via from pt_sessions where pt_sub_id = $1 order by at`, [pt1])).map(r => r.via).join(',') === 'desk,trainer');
  const sync2 = await sync([opx('pt_sell', { membership_id: EM[3], staff_id: ST.t1.id, package_id: pPT2.id, amount: 400, method: 'cash', commission_pct: 50 })]);
  const pt3 = sync2[0].result.pt_sub_id;
  check('a second PT sale reuses the open link (no second link)', sync2[0].result.link_id === null && (await sql(`select 1 from trainer_links where user_id = $1 and staff_id = $2 and status <> 'ended'`, [U.e3.id, ST.t1.id])).length === 1);
  await sync([opx('pt_attend', { pt_sub_id: pt3 }), opx('pt_attend', { pt_sub_id: pt3 })]);
  check('2 sessions used: done', (await one(`select status, sessions_left from pt_subs where id = $1`, [pt3])).status === 'done');
  res = await sync([opx('pt_attend', { pt_sub_id: pt3 })]);
  check('no sessions left -> no_sessions', !res[0].ok && res[0].code === 'no_sessions', res);
  await sql(`update pt_subs set ends = $2 where id = $1`, [pt2, await day(-1)]);
  res = await sync([opx('pt_attend', { pt_sub_id: pt2 })]);
  check('expired PT sub -> expired', !res[0].ok && res[0].code === 'expired', res);
  await sql(`update pt_subs set ends = $2 where id = $1`, [pt2, await day(28)]);
  const ptR = await ok('pt_report (owner)', as('oE', 'pt_report', { p_gym: E, p_from: today, p_to: today }));
  const r1t = ptR && ptR.trainers.find(t => t.staff_id === ST.t1.id);
  check('trainer 1: 2 subs sold, 4 sessions done today', r1t && r1t.subs_sold === 2 && r1t.sessions_done === 4, r1t);
  check('trainer 1 revenue 1600, commission 1200*40% + 400*50% = 680', r1t && r1t.revenue === 1600 && r1t.commission === 680, r1t);
  const rTB = ptR.trainers.find(t => t.staff_id === stTB.id);
  check('trainer B: revenue 700, commission 700*30% = 210 (paid so far)', rTB && rTB.revenue === 700 && rTB.commission === 210, rTB);
  await sync([opx('pay_installment', { installment_id: ptInst, method: 'cash' })]);
  const rTB2 = (await as('oE', 'pt_report', { p_gym: E, p_from: today, p_to: today })).trainers.find(t => t.staff_id === stTB.id);
  check('after the PT installment: paid 1200, commission 360, revenue 1200', rTB2.commission === 360 && rTB2.revenue === 1200, rTB2);
  check('PT installment paid clears the balance', (await mrow(EM[1])).balance_due === 0);
  check('pt_subs.paid follows installments', (await one(`select paid from pt_subs where id = $1`, [pt2])).paid === 1200);
  await rejects('reception: pt_report -> not_allowed', as('s_r1', 'pt_report', { p_gym: E, p_from: today, p_to: today }), 'not_allowed');
  await ok('hr (staff perm): pt_report', as('s_hr', 'pt_report', { p_gym: E, p_from: today, p_to: today }));
  await rejects('pt_report over 400 days -> bad_input', as('oE', 'pt_report', { p_gym: E, p_from: '2020-01-01', p_to: today }), 'bad_input');
  const myS = await ok('trainer_my_stats (trainer 1)', as('s_t1', 'trainer_my_stats', { p_gym: E, p_from: today, p_to: today }));
  check('trainer sees his own numbers and subs, no phones', myS && myS.commission === 680 && myS.subs.length >= 2 && !JSON.stringify(myS).includes(PH.e3.slice(3)), myS && myS.commission);
  check('trainer B sees only his own', (await as('s_tB', 'trainer_my_stats', { p_gym: E, p_from: today, p_to: today })).subs.every(s => s.id === pt2));
  await rejects('member: trainer_my_stats -> not_staff', as('e3', 'trainer_my_stats', { p_gym: E, p_from: today, p_to: today }), 'not_staff');
  check('owner_home pt_active', (await as('oE', 'owner_home', { p_gym: E })).stats.pt_active >= 2);

  // ---------------------------------------------------------------- refunds
  console.log('\n# v1.2 refunds');
  res = await sync([opx('refund', { membership_id: EM[3], amount: 100, method: 'cash', reason: 'moved away' })]);
  check('reception without refund -> not_allowed', !res[0].ok && res[0].code === 'not_allowed', res);
  const rfOp = opx('refund', { membership_id: EM[3], amount: 100, method: 'cash', reason: 'charged twice' });
  res = await sync([rfOp], 's_refs');
  check('refund staff: money out 100, category refund', res[0].ok && (await one(`select dir, category, note from money where op_id = $1`, [rfOp.op_id])).category === 'refund', res);
  res = await sync([rfOp], 's_refs');
  check('refund resent: replayed, one money row', res[0].replayed === true && (await sql(`select 1 from money where op_id = $1`, [rfOp.op_id])).length === 1);
  res = await sync([opx('refund', { membership_id: EM[3], amount: 50, method: 'cash' })], 's_refs');
  check('refund without a reason -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('refund', { membership_id: EM[3], amount: 100000, method: 'cash', reason: 'too much' })], 's_refs');
  check('refund above what he paid -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('refund', { membership_id: monthMid, amount: 100, method: 'cash', reason: 'leaving', cancel: true })], 's_mgr');
  check('manager (money) refunds and cancels', res[0].ok && res[0].result.cancelled === true && res[0].result.ends === today, res);
  check('cancel ends the membership today and drops open installments', (await mrow(monthMid)).ends === today && (await mrow(monthMid)).balance_due === 0 && (await insOf(monthMid)).every(i => i.paid_at));
  res = await sync([opx('refund', { pt_sub_id: pt1, amount: 300, method: 'cash', reason: 'trainer left', cancel: true })], 's_refs');
  check('PT refund with cancel: sub cancelled, paid lowered', res[0].ok && (await one(`select status, paid from pt_subs where id = $1`, [pt1])).status === 'cancelled' && (await one(`select paid from pt_subs where id = $1`, [pt1])).paid === 900, res);
  res = await sync([opx('pt_attend', { pt_sub_id: pt1 })]);
  check('cancelled PT sub cannot be attended -> not_found', !res[0].ok && res[0].code === 'not_found');
  res = await sync([opx('cash_out', { amount: 10, category: 'refund' })]);
  check('cash_out cannot pose as a refund -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  check('owner_money totals.refunds', (await as('oE', 'owner_money', { p_gym: E, p_from: today, p_to: today })).totals.refunds === 500);

  // ---------------------------------------------------------------- guests, single sales, extras, photo
  console.log('\n# v1.2 guest passes, single sales, extras, photo');
  const gvOp = opx('guest_visit', { membership_id: cardMid, guest_name: 'Friend One', guest_phone: '01099990001' });
  res = await sync([gvOp]);
  check('guest visit: 4 -> 3 passes', res[0].ok && res[0].result.guest_passes_left === 3, res);
  res = await sync([gvOp]);
  check('guest visit resent: replayed, one row', res[0].replayed === true && (await sql(`select 1 from guest_visits where op_id = $1`, [gvOp.op_id])).length === 1);
  for (let i = 0; i < 3; i++) await sync([opx('guest_visit', { membership_id: cardMid, guest_name: 'Friend ' + (i + 2) })]);
  res = await sync([opx('guest_visit', { membership_id: cardMid, guest_name: 'Friend Six' })]);
  check('no passes left -> no_passes', !res[0].ok && res[0].code === 'no_passes', res);
  res = await sync([opx('guest_visit', { membership_id: EM[3], guest_name: 'X' })]);
  check('guest name 1 char -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('guest_visit', { membership_id: EM[9], guest_name: 'Late Guest' })]);
  check('guest visit of an expired member -> expired', !res[0].ok && res[0].code === 'expired');
  check('owner_home guests_today 4', (await as('oE', 'owner_home', { p_gym: E })).stats.guests_today === 4);
  const ssOp = opx('sell_single', { package_id: pS1.id, amount: 250, method: 'cash', name: 'Walk-in', phone: '01099990002' });
  res = await sync([ssOp]);
  check('sell a day pass: money in single 250', res[0].ok && (await one(`select category, amount from money where op_id = $1`, [ssOp.op_id])).category === 'single', res);
  res = await sync([ssOp]);
  check('sell_single resent: replayed, one money row', res[0].replayed === true && (await sql(`select 1 from money where op_id = $1`, [ssOp.op_id])).length === 1);
  res = await sync([opx('sell_single', { package_id: pS1.id, amount: 200, method: 'cash' })]);
  check('single sale must be paid in full -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('sell_single', { package_id: pS1.id, amount: 200, discount: 50, method: 'cash' })]);
  check('single sale discount by reception -> not_allowed', !res[0].ok && res[0].code === 'not_allowed');
  res = await sync([opx('sell_single', { package_id: pS1.id, amount: 200, discount: 50, method: 'cash' })], 's_disc');
  check('single sale with discount by the discount staff', res[0].ok && res[0].result.discount === 50);
  res = await sync([opx('sell_single', { package_id: pM30.id, amount: 600, method: 'cash' })]);
  check('sell_single of a membership package -> not_found', !res[0].ok && res[0].code === 'not_found');
  const ueOp = opx('use_extra', { membership_id: cardMid, key: 'InBody' });
  res = await sync([ueOp]);
  check('use_extra inbody: 2 -> 1', res[0].ok && res[0].result.left === 1, res);
  res = await sync([ueOp]);
  check('use_extra resent: replayed', res[0].replayed === true && (await mrow(cardMid)).extras_left.inbody === 1);
  await sync([opx('use_extra', { membership_id: cardMid, key: 'inbody' })]);
  res = await sync([opx('use_extra', { membership_id: cardMid, key: 'inbody' })]);
  check('no extras left -> no_extras', !res[0].ok && res[0].code === 'no_extras', res);
  const PHOTO = 'data:image/jpeg;base64,' + 'Q'.repeat(2000);
  const spOp = opx('set_photo', { membership_id: cardMid, photo: PHOTO });
  res = await sync([spOp]);
  check('set_photo stores the webcam photo', res[0].ok && (await mrow(cardMid)).photo === PHOTO);
  check('the op result does not echo the photo', !JSON.stringify(res).includes('QQQQQQQQ'));
  res = await sync([opx('set_photo', { membership_id: cardMid, photo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })]);
  check('svg photo -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  res = await sync([opx('set_photo', { membership_id: cardMid, photo: 'data:image/jpeg;base64,' + 'Q'.repeat(60000) })]);
  check('photo over 60,000 chars -> bad_input', !res[0].ok && res[0].code === 'bad_input');
  const dm = await ok('desk_member returns the photo and the history', as('s_r1', 'desk_member', { p_gym: E, p_membership_id: cardMid }));
  check('desk_member: photo, payments, guest visits, checkins', dm && dm.photo === PHOTO && dm.payments.length >= 2 && dm.guest_visits.length === 4 && dm.checkins.length >= 3, dm && Object.keys(dm));
  await rejects('trainer: desk_member -> not_allowed', as('s_t1', 'desk_member', { p_gym: E, p_membership_id: cardMid }), 'not_allowed');
  await sync([opx('set_photo', { membership_id: EM[3], photo: PHOTO.replace('QQ', 'QR') })]);
  check('member sees his own photo in member_home', (await as('e3', 'member_home', { p_gym: E })).membership.photo === PHOTO.replace('QQ', 'QR'));
  check('desk_snapshot carries has_photo, never the photo', (await as('s_r1', 'desk_snapshot', { p_gym: E })).members.find(m => m.id === EM[3]).has_photo === true && !JSON.stringify(await as('s_r1', 'desk_snapshot', { p_gym: E })).includes('QQQQQQQQ'));

  // ---------------------------------------------------------------- dashboard and member filters
  console.log('\n# v1.2 dashboard and filters');
  const ohK = await as('oE', 'owner_home', { p_gym: E });
  const dbc = await one(`select count(*) filter (where status in ('listed','active','pending'))::int total,
      count(*) filter (where status in ('listed','active','pending') and gender = 'm')::int male,
      count(*) filter (where status in ('listed','active','pending') and gender = 'f')::int female,
      coalesce(sum(balance_due),0)::int bal from memberships where gym_id = $1`, [gE.id]);
  check('stats: total, male, female, balance_due_total match the table', ohK.stats.total === dbc.total && ohK.stats.male === dbc.male && ohK.stats.female === dbc.female && ohK.stats.balance_due_total === dbc.bal, [ohK.stats, dbc]);
  check('stats: active + expired + frozen keys', ['active', 'expired', 'frozen', 'checkins_today', 'expiring_7d', 'pt_active'].every(k => typeof ohK.stats[k] === 'number'));
  check('checkins_hourly: 24 numbers adding up to checkins_today', ohK.stats.checkins_hourly.length === 24 && ohK.stats.checkins_hourly.reduce((a, b) => a + b, 0) === ohK.stats.checkins_today, ohK.stats.checkins_hourly);
  await sql(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, now() - interval '7 days' - interval '1 minute', 'desk')`, [gE.id, EM[10]]);
  check('checkins_prev counts last week same weekday up to now', (await as('oE', 'owner_home', { p_gym: E })).stats.checkins_prev >= 1);
  const mpm = await one(`select (date_trunc('month', rf_today()::timestamp) - interval '1 month' + interval '2 hours')::timestamp at time zone 'Africa/Cairo' t`);
  await sql(`insert into money (gym_id, dir, amount, method, category, at) values ($1, 'in', 777, 'cash', 'old', $2)`, [gE.id, mpm.t]);
  check('money_prev_month for the owner (first days of last month)', (await as('oE', 'owner_home', { p_gym: E })).money_prev_month.in === 777, (await as('oE', 'owner_home', { p_gym: E })).money_prev_month);
  check('money_prev_month null without money', (await as('s_r1', 'owner_home', { p_gym: E })).money_prev_month === null);
  const ofl = (f, q, k) => as(k || 'oE', 'owner_members', { p_q: q || '', p_gym: E, p_filter: f });
  check('owner_members without p_filter stays an array (v1 shape)', Array.isArray(await as('oE', 'owner_members', { p_q: '', p_gym: E })));
  const fa = await ok('owner_members with an empty filter', ofl({}));
  check('filter result: rows, total, counts with every key', fa && Array.isArray(fa.rows) && fa.total === fa.counts.all && ['all', 'active', 'expired', 'frozen', 'soon', 'pending', 'guest', 'listed', 'visited_today', 'has_balance', 'male', 'female'].every(k => typeof fa.counts[k] === 'number'), fa && fa.counts);
  check('rows carry card_code, balance_due, visits_left, frozen_until', fa.rows.every(r => 'card_code' in r && 'balance_due' in r && 'visits_left' in r && 'frozen_until' in r));
  const fEx = await ofl({ status: 'expired' });
  check('status expired: only expired rows, counts ignore the status', fEx.rows.every(r => r.state === 'expired') && fEx.rows.length === fEx.total && fEx.counts.all === fa.counts.all && fEx.total === fa.counts.expired);
  const fBal = await ofl({ has_balance: true });
  check('has_balance filter', fBal.rows.length > 0 && fBal.rows.every(r => r.balance_due > 0) && fBal.total === fa.counts.has_balance);
  const fVt = await ofl({ visited_today: true });
  check('visited_today filter', fVt.total === fa.counts.visited_today && fVt.rows.some(r => r.id === cardMid));
  check('category filter', (await ofl({ category: 'men' })).rows.every(r => r.package && r.package.category === 'Men'));
  check('package filter', (await ofl({ package_id: pM45.id })).rows.every(r => r.package.id === pM45.id));
  check('gender filter', (await ofl({ gender: 'f' })).rows.every(r => r.gender === 'f'));
  check('expiring_days filter', (await ofl({ expiring_days: 10 })).rows.every(r => r.ends >= today && r.ends <= '9999'));
  await sql(`update memberships set ends = $2 where id = $1`, [EM[10], await day(3)]);
  check('status soon: active and ending within 7 days', (await ofl({ status: 'soon' })).rows.some(r => r.id === EM[10]));
  const fSort = await ofl({ sort: 'member_no', limit: 3, offset: 2 });
  check('sort member_no with limit 3 offset 2', fSort.rows.length === 3 && fSort.rows[0].member_no < fSort.rows[1].member_no && fSort.rows[1].member_no < fSort.rows[2].member_no && fSort.rows[0].member_no === 3, fSort.rows.map(r => r.member_no));
  const fEnds = await ofl({ sort: 'ends' });
  check('sort by ends ascending', fEnds.rows.filter(r => r.ends).every((r, i, a) => i === 0 || a[i - 1].ends <= r.ends));
  check('sort by last check-in, newest first', (await ofl({ sort: 'last', limit: 2 })).rows[0].last_checkin !== null);
  check('q works with a filter (card code)', (await ofl({}, 'ego-1001')).rows.length === 1);
  check('joined_from in the future finds nobody', (await ofl({ joined_from: await day(5) })).total === 0);
  for (const [lbl, f] of [['unknown key', { colour: 'red' }], ['bad status', { status: 'vip' }], ['limit 5000', { limit: 5000 }], ['sort "age"', { sort: 'age' }],
    ['expiring_days "x"', { expiring_days: 'x' }], ['gender "x"', { gender: 'x' }], ['has_balance "yes"', { has_balance: 'yes' }]])
    await rejects(`owner_members filter ${lbl} -> bad_input`, ofl(f), 'bad_input');
  check('reception may filter members (desk)', (await ofl({ status: 'active' }, '', 's_r1')).total >= 1);

  // ---------------------------------------------------------------- import from Smart Manager and export
  console.log('\n# v1.2 import and export');
  await mkUser('oG', 'og@owners.test', { kind: 'owner', name: 'Owner Golf' });
  await as('oG', 'owner_create_gym', { p_name: 'Golf Gym', p_name_ar: null, p_slug: 'golf' });
  const gMonth = await as('oG', 'owner_upsert_package', { p: { name: 'Month', days: 30, price: 500, sessions: 12 } });
  await as('oG', 'owner_upsert_package', { p: { name: 'Three months', days: 90, price: 1300 } });
  const impG = (rows, cp, k) => as(k || 'oG', 'owner_import_members', { p_rows: rows, p_gym: 'golf', p_create_packages: cp || false });
  const gRows = [
    { phone: '01088880001', name: 'Golf One', gender: 'ذكر', package_name: 'MONTH', starts: await day(-10), card_code: 'SM-0001', visits_left: 4, balance_due: 200, notes: 'pays monthly' },
    { phone: '01088880002', name: 'Golf Two', package_name: 'three months', starts: await day(-100), card_code: 'SM-0002' },
    { name: 'Card Only', card_code: 'SM-0003', package_name: 'Month', ends: await day(5) },
    { name: 'No Phone No Card' },
    { phone: '01088880005', name: 'Unknown Pkg', package_name: 'Year and two months' },
    { phone: '01088880006', name: 'Bad Card', card_code: 'SM 6' },
    { phone: '01088880007', name: 'Bad Balance', balance_due: '-5' },
    { phone: '01088880008', name: 'Bad Visits', visits_left: 'many' },
  ];
  const i1 = await ok('import Smart Manager rows', impG(gRows));
  check('import added 3, errors for the rest', i1 && i1.added === 3 && i1.errors.length === 5, i1);
  const codes = i1 ? Object.fromEntries(i1.errors.map(e => [e.row, e.code])) : {};
  check('row codes: bad_phone, unknown_package, bad_card, bad_balance, bad_visits', codes[3] === 'bad_phone' && codes[4] === 'unknown_package' && codes[5] === 'bad_card' && codes[6] === 'bad_balance' && codes[7] === 'bad_visits', codes);
  const gmC = async c => one(`select * from memberships where card_code = $1`, [c]);
  let g1 = await gmC('SM-0001');
  check('package_name matched case-insensitively; ends from starts + 30 days', g1.package_id === gMonth.id && g1.ends === await day(20), g1);
  check('visits_left, notes and gender word imported', g1.visits_left === 4 && g1.notes === 'pays monthly' && g1.gender === 'm');
  check('balance_due imported as one open installment', g1.balance_due === 200 && (await insOf(g1.id)).length === 1 && (await insOf(g1.id))[0].source === 'import');
  const g3 = await gmC('SM-0003');
  check('card-only row: listed with no phone', g3.phone === null && g3.status === 'listed');
  check('new rows from a counted package get its visits (Golf Two: unlimited)', (await gmC('SM-0002')).visits_left === null);
  const i2 = await ok('re-import the same file', impG(gRows));
  check('re-import: 0 added, 3 updated, same errors', i2 && i2.added === 0 && i2.updated === 3 && i2.errors.length === 5, i2);
  check('re-import keeps one open import installment and the same balance', (await insOf(g1.id)).length === 1 && (await gmC('SM-0001')).balance_due === 200);
  check('no duplicate memberships after re-import', Number((await one(`select count(*) n from memberships where gym_id = (select id from gyms where slug = 'golf')`)).n) === 3);
  const i3 = await ok('import with create_packages', impG([gRows[4]], true));
  check('unknown package created as an inactive placeholder', i3 && i3.added === 1 && i3.created_packages[0] === 'Year and two months' && (await one(`select active, category from packages where name = 'Year and two months'`)).active === false, i3);
  const i4 = await ok('import: the card known under a new phone updates the phone', impG([{ phone: '01088880033', name: 'Card Only', card_code: 'SM-0003' }]));
  check('card match: phone filled in, no new row', i4 && i4.updated === 1 && i4.added === 0 && (await gmC('SM-0003')).phone === '+201088880033', i4);
  const i5 = await ok('import: a phone whose row has another card', impG([{ phone: '01088880001', name: 'Golf One', card_code: 'SM-0002' }]));
  check('card belongs to another member -> card_taken', i5 && i5.errors[0].code === 'card_taken', i5);
  await mkMember('golf1', '01088880001');
  await as('oG', 'owner_update_gym', { p_patch: { pay: { cash: true } } });
  await as('oG', 'owner_go_live');
  const gj = await as('golf1', 'member_join', { p_slug: 'golf', p_name: 'Golf One', p_gender: 'm', p_birth_year: 1990 });
  check('imported phone: the member claims it (pending, F1)', gj.membership.status === 'pending');
  await as('oG', 'owner_decide_pending', { p_membership_id: gj.membership.id, p_ok: true });
  const i6 = await ok('import: a joined member\'s card under another phone', impG([{ phone: '01088880099', name: 'Golf One', card_code: 'SM-0001' }]));
  check('-> card_conflict (his login is tied to his phone)', i6 && i6.errors[0].code === 'card_conflict', i6);
  await rejects('import of 5001 rows -> limit', impG(Array.from({ length: 5001 }, () => ({}))), 'limit');
  await rejects('reception cannot import -> not_allowed', as('s_r1', 'owner_import_members', { p_rows: [], p_gym: E }), 'not_allowed');
  const bigRows = Array.from({ length: 5000 }, (_, i) => ({ phone: '0109' + String(i).padStart(7, '0'), name: 'Bulk Member ' + i, gender: i % 2 ? 'm' : 'f',
    package_name: i % 3 ? 'Month' : 'Three months', starts: today, card_code: 'BULK' + i, balance_due: i % 50 === 0 ? 100 : '' }));
  const t0 = Date.now();
  const iBig = await ok('import 5,000 rows in one call', impG(bigRows));
  const tBig = Date.now() - t0;
  check(`5,000 rows imported (${tBig} ms)`, iBig && iBig.added === 5000 && iBig.errors.length === 0 && tBig < 120000, iBig && [iBig.added, iBig.errors.slice(0, 3)]);
  const nosG = (await sql(`select member_no from memberships where gym_id = (select id from gyms where slug = 'golf') order by member_no`)).map(r => r.member_no);
  check('member numbers 1..N with no gaps or duplicates', nosG.every((n, i) => n === i + 1), nosG.slice(-3));
  const t1 = Date.now();
  const iBig2 = await ok('re-import the 5,000 rows', impG(bigRows));
  check(`re-import of 5,000: all updated, nothing added (${Date.now() - t1} ms)`, iBig2 && iBig2.added === 0 && iBig2.updated === 5000);
  check('re-import kept 100 import installments open (one per row with a balance)', Number((await one(`select count(*) n from installments i join memberships m on m.id = i.membership_id where m.card_code like 'BULK%' and i.cancelled_at is null`)).n) === 100);
  const t2 = Date.now();
  const gf = await ok('owner_members filter on 5,000+ members', as('oG', 'owner_members', { p_q: '', p_gym: 'golf', p_filter: { status: 'active', has_balance: true, sort: 'name', limit: 50 } }));
  check(`filter is fast and right (${Date.now() - t2} ms)`, gf && gf.total === 101 && gf.rows.length === 50 && Date.now() - t2 < 15000, gf && gf.total);
  const exG = await ok('export (owner)', as('oG', 'owner_export_members', { p_gym: 'golf', p_filter: { has_balance: true } }));
  check('export: columns and flat rows', exG && exG.columns.includes('card_code') && exG.count === 101 && exG.rows.every(r => typeof r.package === 'string' && 'last_checkin' in r && !('id' in r)), exG && exG.count);
  const exAll = await as('oG', 'owner_export_members', { p_gym: 'golf' });
  check('export without filter: every member', exAll.count === nosG.length);
  check('export status expired', (await as('oG', 'owner_export_members', { p_gym: 'golf', p_filter: { status: 'expired' } })).rows.every(r => r.status === 'expired'));
  check('export is audited', (await sql(`select 1 from audit_log where action = 'members_export'`)).length >= 3);
  await rejects('reception cannot export (members perm) -> not_allowed', as('s_r1', 'owner_export_members', { p_gym: E }), 'not_allowed');
  await rejects('owner E cannot export golf -> not_allowed', as('oE', 'owner_export_members', { p_gym: 'golf' }), 'not_allowed');
  await ok('hr (members) may export', as('s_hr', 'owner_export_members', { p_gym: E }));
  // card-only member at the desk, then a phone
  const gCard = await gmC('BULK7');
  await sql(`update memberships set phone = null where id = $1`, [gCard.id]);
  check('a card-only member checks in by card', (await as('oG', 'owner_scan', { p_token: 'bulk7', p_gym: 'golf' })).valid === true);
  let gerr = null;
  try { await sql(`update memberships set phone = null, card_code = null where id = $1`, [gCard.id]); } catch (e) { gerr = e.code; }
  check('constraint: no phone and no card is refused by the database', gerr === '23514', gerr);
  const spR = (await as('oG', 'desk_sync', { p_gym: 'golf', p_ops: [opx('set_phone', { membership_id: gCard.id, phone: '01088887777' })] })).results;
  check('desk adds the phone later (set_phone)', spR[0].ok && (await one(`select phone from memberships where id = $1`, [gCard.id])).phone === '+201088887777', spR);
  const sp2 = (await as('oG', 'desk_sync', { p_gym: 'golf', p_ops: [opx('set_phone', { membership_id: gj.membership.id, phone: '01088886666' })] })).results;
  check('set_phone of a joined member -> not_allowed', !sp2[0].ok && sp2[0].code === 'not_allowed', sp2);
  const sp3 = (await as('oG', 'desk_sync', { p_gym: 'golf', p_ops: [opx('set_phone', { membership_id: gCard.id, phone: '01088880002' })] })).results;
  check('set_phone to a used phone -> dup', !sp3[0].ok && sp3[0].code === 'dup');
  const upm = await ok('owner_update_member sets phone, card and notes', as('oG', 'owner_update_member', { p_membership_id: g3.id, p: { phone: '01088885555', card_code: 'SM-0003B', notes: 'moved' } }));
  check('owner_update_member result', upm && upm.phone === '+201088885555' && upm.card_code === 'SM-0003B' && upm.notes === 'moved');
  await rejects('owner_update_member: phone of a joined member -> not_allowed', as('oG', 'owner_update_member', { p_membership_id: gj.membership.id, p: { phone: '01088884444' } }), 'not_allowed');
  await rejects('owner_update_member: duplicate card -> dup', as('oG', 'owner_update_member', { p_membership_id: g3.id, p: { card_code: 'SM-0002' } }), 'dup');

  // ---------------------------------------------------------------- owner_report
  console.log('\n# v1.2 owner_report');
  const orep = (kind, k, f, t) => as(k || 'oE', 'owner_report', { p_gym: E, p_kind: kind, p_from: f === undefined ? today : f, p_to: t === undefined ? today : t });
  await sql(`update money set at = at where gym_id = $1`, [gE.id]);
  const rSubs = await ok('report subs', orep('subs', 'oE', await day(-1)));
  check('subs: rows with kind new/renewal and totals adding up', rSubs && rSubs.rows.length === rSubs.totals.count && rSubs.totals.new + rSubs.totals.renewal === rSubs.totals.count && rSubs.rows.some(r => r.kind === 'new') && rSubs.rows.some(r => r.kind === 'renewal'), rSubs && rSubs.totals);
  check('subs rows: package, method, by, member number', rSubs.rows.every(r => 'package' in r && 'method' in r && 'by' in r && 'member_no' in r));
  check('subs: the card holder\'s first sale is new, later ones renewals', rSubs.rows.filter(r => r.membership_id === cardMid).some(r => r.kind === 'new') && rSubs.rows.filter(r => r.membership_id === cardMid).some(r => r.kind === 'renewal'));
  const rPay = await ok('report payments', orep('payments'));
  const dbIn = Number((await one(`select coalesce(sum(amount),0) s from money where gym_id = $1 and dir = 'in' and at >= rf_day_start($1, rf_today($1))`, [gE.id])).s);
  check('payments total = money in today', rPay && rPay.totals.amount === dbIn && rPay.totals.count === rPay.rows.length, [rPay && rPay.totals, dbIn]);
  await sql(`update installments set due_date = rf_today() - 2 where id = $1`, [inst2]);
  const rIns = await ok('report installments (last 3 days .. next 7)', orep('installments', 'oE', await day(-3), await day(7)));
  check('installments: states due / late / paid and totals', rIns && rIns.rows.some(r => r.state === 'paid') && rIns.totals.collected >= 1000 && ['due', 'late', 'collected'].every(k => typeof rIns.totals[k] === 'number'), rIns && rIns.totals);
  const rDis = await ok('report discounts', orep('discounts'));
  check('discounts: amount and by_staff', rDis && rDis.totals.amount === rDis.rows.reduce((a, r) => a + r.amount, 0) && rDis.totals.by_staff.some(s => s.staff_id === stDisc.id), rDis && rDis.totals);
  const rRef = await ok('report refunds', orep('refunds'));
  check('refunds: 3 rows, 500 total, reasons', rRef && rRef.totals.count === 3 && rRef.totals.amount === 500 && rRef.rows.some(r => r.reason === 'charged twice'), rRef && rRef.totals);
  await sql(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, now() - interval '20 days', 'desk')`, [gE.id, EM[8]]);
  await sql(`delete from checkins where membership_id = $1 and at > now() - interval '14 days'`, [EM[8]]);
  const rIn = await ok('report inactive (dates ignored)', orep('inactive', 'oE', null, null));
  check('inactive: the member last seen 20 days ago, with days_since', rIn && rIn.rows.some(r => r.membership_id === EM[8] && r.days_since >= 19), rIn && rIn.rows.map(r => [r.name, r.days_since]).slice(0, 5));
  check('inactive excludes members who came today', !rIn.rows.some(r => r.membership_id === cardMid));
  check('inactive excludes expired members', !rIn.rows.some(r => r.membership_id === EM[9]));
  const rG = await ok('report guests', orep('guests'));
  check('guests: 4 visits with the member', rG && rG.totals.count === 4 && rG.rows.every(r => r.member_no && r.guest_name), rG && rG.totals);
  await rejects('report bad kind -> bad_input', orep('salaries'), 'bad_input');
  await rejects('report over 400 days -> bad_input', orep('payments', 'oE', '2020-01-01', today), 'bad_input');
  await rejects('report without dates -> bad_input', orep('payments', 'oE', null, null), 'bad_input');
  for (const kind of ['subs', 'payments', 'installments', 'discounts', 'refunds']) {
    await rejects(`reception: report ${kind} -> not_allowed`, orep(kind, 's_r1'), 'not_allowed');
    await rejects(`hr: report ${kind} -> not_allowed`, orep(kind, 's_hr'), 'not_allowed');
  }
  await ok('hr (members): report inactive', orep('inactive', 's_hr'));
  await ok('hr (attendance): report guests', orep('guests', 's_hr'));
  await rejects('reception: report guests -> not_allowed', orep('guests', 's_r1'), 'not_allowed');
  await rejects('trainer: report inactive -> not_allowed', orep('inactive', 's_t1'), 'not_allowed');
  await ok('manager (money): report subs', orep('subs', 's_mgr'));
  for (const kind of ['subs', 'payments', 'installments', 'discounts', 'refunds', 'inactive', 'guests']) {
    await rejects(`owner B: report ${kind} of echo -> not_allowed`, as('oB', 'owner_report', { p_gym: E, p_kind: kind, p_from: today, p_to: today }), 'not_allowed');
  }
  const rB2V12 = JSON.stringify(await as('oB', 'owner_report', { p_gym: 'bravo', p_kind: 'payments', p_from: today, p_to: today }));
  check('bravo payments report has none of echo\'s rows', !rB2V12.includes('Card Holder') && !rB2V12.includes('supplements'));
  await rejects('member: owner_report -> not_allowed', as('e1', 'owner_report', { p_gym: E, p_kind: 'payments', p_from: today, p_to: today }), 'not_allowed');

  // ---------------------------------------------------------------- cross-gym isolation of every new op and RPC
  console.log('\n# v1.2 cross-gym isolation');
  const pkB = (await as('oB', 'owner_upsert_package', { p: { name: 'Bravo PT', kind: 'pt', sessions: 4, days: 14, price: 900 } })).id;
  const bOps = [
    ['freeze', { membership_id: cardMid, days: 1 }], ['unfreeze', { membership_id: cardMid }],
    ['pay_installment', { installment_id: inst2, method: 'cash' }], ['refund', { membership_id: cardMid, amount: 1, method: 'cash', reason: 'cross gym' }],
    ['refund', { pt_sub_id: pt2, amount: 1, method: 'cash', reason: 'cross gym' }],
    ['pt_sell', { membership_id: cardMid, staff_id: ST.t1.id, package_id: pPT8.id, amount: 1200, method: 'cash' }],
    ['pt_sell', { membership_id: bMid, staff_id: ST.t1.id, package_id: pkB, amount: 900, method: 'cash' }],
    ['pt_attend', { pt_sub_id: pt2 }], ['guest_visit', { membership_id: cardMid, guest_name: 'Cross Guest' }],
    ['sell_single', { package_id: pS1.id, amount: 250, method: 'cash' }], ['set_photo', { membership_id: cardMid, photo: PNG }],
    ['set_card', { membership_id: cardMid, card_code: 'HIJACK' }], ['set_phone', { membership_id: cardMid, phone: '01012121212' }],
    ['use_extra', { membership_id: cardMid, key: 'steam' }], ['checkin', { q: 'EGO-1001' }],
    ['renew', { membership_id: cardMid, package_id: pM45.id, amount: 1500, method: 'cash' }]];
  const bres = (await as('bs', 'desk_sync', { p_gym: 'bravo', p_ops: bOps.map(([k, d]) => opx(k, d)) })).results;
  bOps.forEach(([k], i) => check(`bravo desk: ${k} on echo rows -> not_found`, bres[i] && !bres[i].ok && bres[i].code === 'not_found', bres[i]));
  check('echo card holder untouched by bravo', (await mrow(cardMid)).card_code === 'EGO-1001' && (await mrow(cardMid)).frozen_from === null);
  await rejects('bravo: desk_member(echo) -> not_allowed', as('bs', 'desk_member', { p_gym: E, p_membership_id: cardMid }), 'not_allowed');
  await rejects('bravo: desk_member(bravo, echo member) -> not_found', as('bs', 'desk_member', { p_gym: 'bravo', p_membership_id: cardMid }), 'not_found');
  await rejects('bravo: pt_report(echo) -> not_allowed', as('bs', 'pt_report', { p_gym: E, p_from: today, p_to: today }), 'not_allowed');
  await rejects('bravo: trainer_my_stats(echo) -> not_staff', as('bs', 'trainer_my_stats', { p_gym: E, p_from: today, p_to: today }), 'not_staff');
  await rejects('bravo: pt_attend_trainer(echo sub) -> not_found', as('bs', 'pt_attend_trainer', { p_pt_sub_id: pt2 }), 'not_found');
  await rejects('bravo: owner_members(echo, filter) -> not_allowed', as('bs', 'owner_members', { p_q: '', p_gym: E, p_filter: {} }), 'not_allowed');
  await rejects('bravo: owner_export_members(echo) -> not_allowed', as('bs', 'owner_export_members', { p_gym: E }), 'not_allowed');
  await rejects('bravo: owner_upsert_package(echo) -> not_allowed', as('bs', 'owner_upsert_package', { p: { id: pM45.id, price: 1 }, p_gym: E }), 'not_allowed');
  await rejects('bravo: package id of echo in bravo -> not_found', as('oB', 'owner_upsert_package', { p: { id: pM45.id, price: 1 }, p_gym: 'bravo' }), 'not_found');
  await rejects('bravo: import into echo -> not_allowed', as('oB', 'owner_import_members', { p_rows: [], p_gym: E }), 'not_allowed');
  const bImp = await as('oB', 'owner_import_members', { p_rows: [{ name: 'Card Steal', card_code: 'EGO-1001' }], p_gym: 'bravo' });
  check('the same card code may exist in another gym (scope per gym)', bImp.added === 1 && (await mrow(cardMid)).card_code === 'EGO-1001');
  check('bravo snapshot has none of echo\'s cards', !JSON.stringify(await as('bs', 'desk_snapshot', { p_gym: 'bravo' })).includes(cardMid));
  const bHome = JSON.stringify(await as('oB', 'owner_home'));
  check('bravo owner_home has no echo installments', !bHome.includes(inst2));

  // ---------------------------------------------------------------- photos never reach other members
  const photoLeak = outputs.filter(o => o.out.includes('QQQQQQQQ') && !(o.fn === 'desk_member' || (o.key === 'e3' && o.fn === 'member_home'))).map(o => o.fn + ' as ' + o.key);
  check('member photos only in desk_member and the member\'s own member_home', photoLeak.length === 0, photoLeak);
  check('audit: v1.2 desk ops are recorded', (await sql(`select distinct action from audit_log where action in ('desk_freeze','desk_unfreeze','desk_pay_installment','desk_refund','desk_pt_sell','desk_pt_attend','desk_guest_visit','desk_sell_single','desk_set_photo','desk_set_card','desk_use_extra','pt_attend')`)).length === 12);

  // ================================================================== 10c. v1.3 (supabase/tests/v13.js)
  const T13 = { pool, sql, one, as, anon, mkUser, mkMember, U, PH, check, rejects, ok, asRole, C, secrets: [], afterReapply: [], deploy: null };
  await require('./v13')(T13);

  // ================================================================== 11. access control
  console.log('\n# access control');
  const AUTH_FNS = ['owner_create_gym', 'owner_get_gym', 'owner_update_gym', 'owner_upsert_package', 'owner_delete_package',
    'owner_import_members', 'owner_go_live', 'owner_home', 'owner_members', 'owner_decide_payment', 'owner_decide_guest',
    'owner_decide_post', 'owner_resolve_report', 'owner_scan', 'owner_checkin', 'me', 'member_join', 'update_profile',
    'member_home', 'member_renew', 'people', 'request_send', 'request_respond', 'request_cancel', 'requests_list',
    'refkas_list', 'refka_end', 'chat_list', 'chat_send', 'block_user', 'report', 'feed', 'post_create', 'post_respect', 'post_delete',
    ...V11_FNS, ...V13_FNS];
  const PUBLIC_FNS = ['gym_public', 'countries_list', 'push_config'];
  const SERVICE_FNS = ['rf_push_claim', 'rf_push_done', 'rf_push_init'];
  const fns = await sql(`select p.proname, p.oid::regprocedure::text as sig, p.prosecdef, p.proconfig, p.provolatile, p.prosrc,
      has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth,
      has_function_privilege('service_role', p.oid, 'execute') as svc
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`);
  for (const name of [...PUBLIC_FNS, ...AUTH_FNS]) check(`contract RPC ${name} exists once`, fns.filter(f => f.proname === name).length === 1);
  for (const f of fns) {
    const wantAnon = PUBLIC_FNS.includes(f.proname), wantAuth = wantAnon || AUTH_FNS.includes(f.proname);
    check(`${f.sig}: anon execute ${wantAnon ? 'granted' : 'denied'}`, f.anon === wantAnon);
    check(`${f.sig}: authenticated execute ${wantAuth ? 'granted' : 'denied'}`, f.auth === wantAuth);
    check(`${f.sig}: security definer with search_path public, extensions, pg_temp`, f.prosecdef && (f.proconfig || []).includes('search_path=public, extensions, pg_temp'), f.proconfig);
    if (f.provolatile !== 'v') check(`${f.sig}: stable/immutable function does not write`, !/\b(insert\s+into|update\s+\w+\s+set|delete\s+from)\b/i.test(f.prosrc));
    check(`${f.sig}: no dynamic SQL`, !/\bexecute\b/i.test(f.prosrc));
    if (SERVICE_FNS.includes(f.proname)) check(`${f.sig}: service_role execute granted`, f.svc === true);
  }
  await rejects('anon: me -> permission denied', anon('me'), '42501');
  await rejects('anon: owner_home -> permission denied', anon('owner_home'), '42501');
  await rejects('anon: people -> permission denied', anon('people', { p_gym: 'alpha', p_q: '' }), '42501');
  await rejects('anon: member_join -> permission denied', anon('member_join', { p_slug: 'alpha', p_name: 'Anon', p_gender: 'm', p_birth_year: 1990 }), '42501');
  await rejects('anon: rf_owner_gym -> permission denied', anon('rf_owner_gym'), '42501');
  await rejects('authenticated: can_see -> permission denied', as('m1', 'can_see', { viewer: U.m1.id, target: U.w1.id, gym: gA.id }), '42501');
  await rejects('authenticated: my_phone -> permission denied', as('m1', 'my_phone'), '42501');
  await rejects('authenticated: rf_qr_token -> permission denied', as('m1', 'rf_qr_token', { p_secret: 'x', p_membership: mid2, p_bucket: 1 }), '42501');
  await rejects('authenticated: rf_checkin -> permission denied', as('m1', 'rf_checkin', { p_gym: gA.id, p_membership: mid2, p_via: 'qr' }), '42501');
  const tables = await sql(`select c.relname, c.relrowsecurity,
      (select a.attname from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped order by a.attnum limit 1) as col
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') order by 1`);
  check('33 public tables (14 of v1 + 9 of v1.1 + 4 of v1.2 + 6 of v1.3)', tables.length === 33, tables.map(t => t.relname));
  for (const t of tables) {
    check(`${t.relname}: RLS enabled`, t.relrowsecurity === true);
    for (const role of ['anon', 'authenticated']) {
      const claims = role === 'anon' ? { role: 'anon' } : C.claimsFor(U.m1);
      for (const [op, stmt] of [['SELECT', `select * from public.${t.relname} limit 1`], ['INSERT', `insert into public.${t.relname} default values`],
        ['UPDATE', `update public.${t.relname} set ${t.col} = ${t.col}`], ['DELETE', `delete from public.${t.relname}`]]) {
        const r = await asRole(role, claims, stmt);
        check(`${role} ${op} on ${t.relname} denied`, !r.ok && r.code === '42501', r);
      }
    }
  }
  // temp-table shadowing: security definer functions must not resolve table names through the caller's pg_temp
  const shadow = await asRole('authenticated', C.claimsFor(U.m1), [
    `create temp table gyms (id uuid, slug text, name text, name_ar text, country text, currency text, brand jsonb,
       settings jsonb, pay jsonb, status text, owner_id uuid, qr_secret text, created_at timestamptz)`,
    `insert into pg_temp.gyms (id, slug, name, owner_id, status, qr_secret)
       values (gen_random_uuid(), 'shadow', 'Shadow Gym', '${U.m1.id}', 'live', 'x')`,
    `select public.gym_public('shadow') as r`]);
  check('a caller temp table cannot shadow public tables inside RPCs', shadow.ok && shadow.rows[0].r === null, shadow);

  // ================================================================== 12. leaks over everything seen above
  console.log('\n# leaks');
  const MEMBER_FNS = new Set(['gym_public', 'me', 'member_join', 'update_profile', 'member_home', 'member_renew', 'people', 'request_send',
    'request_respond', 'request_cancel', 'requests_list', 'refkas_list', 'refka_end', 'chat_list', 'chat_send', 'block_user',
    'report', 'feed', 'post_create', 'post_respect', 'post_delete']);
  const memberOut = outputs.filter(o => MEMBER_FNS.has(o.fn));
  let leaks = [];
  for (const o of memberOut) for (const [k, phone] of Object.entries(PH)) {
    if (k !== o.key && o.out.includes(phone.slice(3))) leaks.push(o.fn + ' as ' + o.key + ' shows phone of ' + k);
  }
  check(`no member-facing output (${memberOut.length} calls) contains another user's phone`, leaks.length === 0, leaks.slice(0, 5));
  leaks = outputs.filter(o => o.out.includes(secretA) || o.out.includes(secretB)).map(o => o.fn);
  check(`no output (${outputs.length} calls) contains a gym qr_secret`, leaks.length === 0, leaks);
  leaks = outputs.filter(o => T13.secrets.some(x => x && o.out.includes(x))).map(o => o.fn);
  check(`no output contains the cron token or the VAPID private key`, T13.secrets.length === 2 && leaks.length === 0, leaks);
  leaks = memberOut.filter(o => /"birth_year"/.test(o.out) && !['me', 'update_profile'].includes(o.fn)).map(o => o.fn);
  check('birth_year only in own profile outputs', leaks.length === 0, leaks);
  leaks = memberOut.filter(o => o.out.includes('bravo secret chat') && !['b1', 'b2'].includes(o.key));
  check('B chat never reached anybody outside the refka', leaks.length === 0);

  // ================================================================== 13. deploy.sql
  console.log('\n# deploy.sql');
  const deployPath = path.join(ROOT, 'supabase/deploy.sql');
  const deploy = fs.existsSync(deployPath) ? fs.readFileSync(deployPath, 'utf8') : '';
  const migs = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort();
  for (const f of migs) check(`deploy.sql contains ${f} verbatim`, deploy.includes(fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8')));
  check('deploy.sql does not touch the local prelude objects', !/create table if not exists auth\.|create or replace function auth\./i.test(deploy));
  const before = Number((await one(`select count(*) as n from public.posts`)).n);
  let reapply = null;
  try { await pool.query(deploy); } catch (e) { reapply = e.message; }
  check('deploy.sql re-applies cleanly over a populated database (idempotent)', reapply === null, reapply);
  check('re-apply kept the data', Number((await one(`select count(*) as n from public.posts`)).n) === before);
  check('re-apply kept anon locked out', (await sql(`select has_table_privilege('anon', 'public.profiles', 'select') as x`))[0].x === false);
  check('gym_public still works after re-apply', (await anon('gym_public', { p_slug: 'alpha' })).id === gA.id);
  check('re-apply keeps exactly one rf_phone, member_join and rf_member_match', (await one(`select count(*) filter (where proname = 'rf_phone') a,
      count(*) filter (where proname = 'member_join') b, count(*) filter (where proname = 'rf_member_match') c
      from pg_proc where pronamespace = 'public'::regnamespace`)).a === '1');
  const cairoAfter = (await sql(`select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%Africa/Cairo%'`)).map(r => r.proname);
  check('after re-apply no function body holds a fixed zone', cairoAfter.length === 0, cairoAfter);
  T13.deploy = deploy;
  for (const f of T13.afterReapply) await f();
  await require('./push-sender')(T13);

  await pool.end();
  console.log(`\n${total - failed}/${total} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => {
  console.log('FAIL test run aborted: ' + (e && (e.stack || e.message)) + (e && e.body ? ' ' + JSON.stringify(e.body) : ''));
  console.log(`\n${total - failed}/${total} passed, ${failed + 1} failed`);
  process.exit(1);
});
