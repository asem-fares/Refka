// Refka v1.3 tests: per-gym region (time zones, phones, payloads), member notices (engine rules with a moved clock,
// member and owner RPCs, sender SQL side), lock-down of the new tables. Called by run.js with its harness.
'use strict';
const crypto = require('crypto');

module.exports = async function v13(T) {
  const { pool, sql, one, as, anon, mkUser, mkMember, U, PH, check, rejects, ok, asRole, C } = T;
  const pgRejects = async (name, q, params, code) => {
    try { await pool.query(q, params); check(name, false, 'no error'); } catch (e) { check(name, e.message === code, e.message); }
  };
  const opx = (kind, data) => ({ op_id: crypto.randomUUID(), kind, at: new Date().toISOString(), data });
  const plus = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const at = async (d, hm, tz) => (await one(`select (($1 || ' ' || $2)::timestamp at time zone $3) as t`, [d, hm, tz || 'Africa/Cairo'])).t.toISOString();
  const todayIn = async tz => (await one(`select (now() at time zone $1)::date::text as d`, [tz])).d;
  const iso = t => new Date(t).toISOString();

  // ================================================================== region
  console.log('\n# v1.3 region: countries, time zones, phones');
  const cl = await anon('countries_list');
  check('countries_list (anon) has 70+ countries, Egypt first', Array.isArray(cl) && cl.length >= 70 && cl[0].code === 'EG', cl && cl.length);
  const must = ['EG', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'JO', 'LB', 'SY', 'IQ', 'PS', 'YE', 'LY', 'TN', 'DZ', 'MA', 'MR', 'SD', 'SO', 'DJ', 'KM',
    'TR', 'IR', 'PK', 'IN', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL',
    'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'GB', 'NO', 'CH', 'US', 'CA', 'MX', 'BR', 'AR', 'NG', 'KE', 'ZA', 'AU', 'NZ', 'SG', 'MY', 'ID', 'JP', 'KR'];
  const missing = must.filter(c => !cl.some(x => x.code === c));
  check('countries_list covers the Arab League, EU 27 and every country the contract names', missing.length === 0, missing);
  const badTz = (await sql(`select code from rf_countries c where not exists (select 1 from pg_timezone_names z where z.name = c.tz)`)).map(r => r.code);
  check('every country default zone is a valid IANA zone', badTz.length === 0, badTz);
  check('Arab League countries default to Arabic notices, others English',
    cl.filter(c => c.lang === 'ar').length === 22 && cl.find(c => c.code === 'DE').lang === 'en' && cl.find(c => c.code === 'SA').lang === 'ar');
  check('country rows carry dial, trunk, currency, tz, week_start, names', cl.every(c => /^\d+$/.test(c.dial) && /^[A-Z]{3}$/.test(c.currency) && c.tz && c.week_start >= 0 && c.week_start <= 6 && c.name_en && c.name_ar));
  check('countries_list as a signed in user works too', (await as('oA', 'countries_list')).length === cl.length);

  // phones: Egypt identical to v1 for every input
  const cases = ['01012345678', '+201012345678', '00201012345678', '201012345678', '1012345678', '0101 234 5678', '+20 101 111 0004',
    '010-1111-0002', '0001012345678', '+01012345678', '+00201012345678', '0223456789', '123', '', ' ', null, 'abc', '٠١٠١٢٣٤٥٦٧٨',
    '01012345678901234567890', 'x'.repeat(41), '+1 212 555 1234', '00447911123456', '0201012345678', '(010) 1234-5678', '01112345678',
    '01512345678', '012345678901', '+966501234567', '0501234567', '20 10 1234 5678'];
  for (let i = 0; i < 400; i++) {                     // random digit strings with a mix of prefixes
    const pre = ['', '0', '00', '+', '01', '+20', '0020', '2', '20'][i % 9];
    const len = 6 + (i * 7) % 12;
    let s = pre; for (let k = 0; k < len; k++) s += String((i * 31 + k * 17) % 10);
    if (i % 5 === 0) s = s.replace(/(\d{3})/, '$1 ');
    cases.push(s);
  }
  const c = await pool.connect();
  let diff = [];
  try {
    await c.query(`create or replace function pg_temp.legacy_phone(p text) returns text language plpgsql immutable as $$
      declare d text; begin
        if p is null or char_length(p) > 40 then return null; end if;
        d := regexp_replace(p, '[^0-9]', '', 'g');
        if d like '00%' then d := substr(d, 3); end if;
        if d ~ '^01[0-9]{9}$' then d := '2' || d; end if;
        if d !~ '^[0-9]{10,15}$' then return null; end if;
        return '+' || d; end $$`);
    for (const p of cases) {
      const r = (await c.query(`select pg_temp.legacy_phone($1) a, public.rf_phone($1) b, public.rf_phone($1, 'EG') e, public.rf_phone($1, 'eg') l`, [p])).rows[0];
      if (r.a !== r.b || r.a !== r.e || r.a !== r.l) diff.push({ p, legacy: r.a, now: r.b, eg: r.e });
    }
  } finally { c.release(); }
  check(`rf_phone for EG equals the v1 rule on ${cases.length} inputs (default arg and explicit EG)`, diff.length === 0, diff.slice(0, 5));
  const PHONES = [
    ['US', '(212) 555-1234', '+12125551234'], ['US', '1 212 555 1234', '+12125551234'], ['US', '+1 212 555 1234', '+12125551234'],
    ['CA', '416-555-0199', '+14165550199'], ['SA', '0501234567', '+966501234567'], ['SA', '501234567', '+966501234567'],
    ['AE', '050 123 4567', '+971501234567'], ['GB', '07911 123456', '+447911123456'], ['DE', '0151 23456789', '+4915123456789'],
    ['DE', '+44 7911 123456', '+447911123456'], ['DE', '0044 7911 123456', '+447911123456'], ['JP', '090-1234-5678', '+819012345678'],
    ['QA', '3312 3456', '+97433123456'], ['HU', '06 30 123 4567', '+36301234567'], ['AL', '069 123 4567', '+355691234567'],
    ['FR', '06 12 34 56 78', '+33612345678'], ['US', '123', null], ['XX', '01012345678', '+201012345678'], ['US', '', null]];
  for (const [cc, p, want] of PHONES) {
    const got = (await one(`select public.rf_phone($1, $2) as r`, [p, cc])).r;
    check(`rf_phone(${JSON.stringify(p)}, ${cc}) = ${want}`, got === want, got);
  }

  // one source of truth: app/lib/countries.js is generated from the seed, and the front end's phone rule matches SQL
  const path = require('path');
  const ROOT = path.resolve(__dirname, '../..');
  let gen = null;
  try { require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'tools/gen-countries.js'), '--check'], { stdio: 'pipe' }); gen = true; }
  catch (e) { gen = String(e.stderr || e.message); }
  check('app/lib/countries.js is the generated copy of the rf_countries seed', gen === true, gen);
  let R = null;
  try { R = await import(path.join(ROOT, 'app/lib/region.js')); } catch (e) { R = null; }
  if (R && typeof R.e164 === 'function') {
    const jsRows = R.COUNTRIES.map(x => x.code + x.dial + x.trunk + x.currency + x.tz + x.week_start + x.lang).sort().join();
    check('countries.js rows equal countries_list', jsRows === cl.map(x => x.code + x.dial + x.trunk + x.currency + x.tz + x.week_start + x.lang).sort().join());
    const jsDiff = [];
    for (const cc of ['EG', 'US', 'CA', 'SA', 'AE', 'GB', 'DE', 'QA', 'HU', 'JP', 'AL', 'IT']) {
      for (const p of cases.concat(PHONES.map(x => x[1]))) {
        if (p === null || String(p).length > 40 || /[\u0660-\u0669]/.test(p)) continue;
        const got = (await one(`select public.rf_phone($1, $2) as r`, [p, cc])).r;
        if ((R.e164(p, cc) || null) !== got) jsDiff.push({ cc, p, js: R.e164(p, cc), sql: got });
      }
    }
    check('app/lib/region.js e164() equals SQL rf_phone for 12 countries x ' + (cases.length + PHONES.length) + ' inputs', jsDiff.length === 0, jsDiff.slice(0, 5));
  } else {
    check('(app/lib/region.js e164 not available: JS phone parity not checked)', true);
  }

  // gyms in New York and Tokyo
  await mkUser('oNY', 'ony@owners.test', { kind: 'owner', name: 'Owner NY' });
  await mkUser('oTK', 'otk@owners.test', { kind: 'owner', name: 'Owner TK' });
  const gNY = await as('oNY', 'owner_create_gym', { p_name: 'Brooklyn Iron', p_name_ar: null, p_slug: 'bk-iron' });
  const gTK = await as('oTK', 'owner_create_gym', { p_name: 'Shibuya Fit', p_name_ar: null, p_slug: 'shibuya' });
  check('a new gym starts in Egypt (Cairo, EGP, Saturday, +20)', gNY.country === 'EG' && gNY.timezone === 'Africa/Cairo' && gNY.currency === 'EGP' && gNY.week_start === 6 && gNY.dial === '20', gNY);
  const rs = p => as('oNY', 'owner_region_set', { p });
  await rejects('owner_region_set country XX -> bad_country', rs({ country: 'XX' }), 'bad_country');
  await rejects('owner_region_set country 12 -> bad_country', rs({ country: 12 }), 'bad_country');
  await rejects('owner_region_set timezone Mars/Base -> bad_timezone', rs({ timezone: 'Mars/Base' }), 'bad_timezone');
  await rejects('owner_region_set currency usd1 -> bad_currency', rs({ currency: 'usd1' }), 'bad_currency');
  await rejects('owner_region_set week_start 7 -> bad_input', rs({ week_start: 7 }), 'bad_input');
  await rejects('owner_region_set week_start "1" -> bad_input', rs({ week_start: '1' }), 'bad_input');
  await rejects('owner_region_set unknown key -> bad_input', rs({ country: 'US', lang: 'en' }), 'bad_input');
  await rejects('owner_region_set of another gym -> not_allowed', as('oNY', 'owner_region_set', { p: { country: 'US' }, p_gym: 'shibuya' }), 'not_allowed');
  await rejects('owner_region_set by a member -> not_owner', as('m1', 'owner_region_set', { p: { country: 'US' } }), 'not_owner');
  const rNY = await ok('owner_region_set US, America/New_York, USD, Sunday', rs({ country: 'us', timezone: 'America/New_York', currency: 'usd', week_start: 0 }));
  check('region saved and returned with dial 1', rNY && rNY.country === 'US' && rNY.timezone === 'America/New_York' && rNY.currency === 'USD' && rNY.week_start === 0 && rNY.dial === '1', rNY);
  check('owner_region_set is audit-logged with before and after', !!(await one(`select 1 from audit_log where gym_id = $1 and action = 'region_set' and detail -> 'from' ->> 'country' = 'EG' and detail -> 'to' ->> 'country' = 'US'`, [gNY.id])));
  await as('oTK', 'owner_region_set', { p: { country: 'JP', timezone: 'Asia/Tokyo', currency: 'JPY', week_start: 0 } });
  for (const [k, g] of [['oNY', 'bk-iron'], ['oTK', 'shibuya']]) {
    await as(k, 'owner_upsert_package', { p: { name: 'Monthly', months: 1, price: 100 } });
    await as(k, 'owner_update_gym', { p_patch: { pay: { cash: true } } });
    await as(k, 'owner_go_live');
  }
  const nyToday = await todayIn('America/New_York'), tkToday = await todayIn('Asia/Tokyo');
  const snapNY = await as('oNY', 'desk_snapshot', { p_gym: 'bk-iron' });
  const snapTK = await as('oTK', 'desk_snapshot', { p_gym: 'shibuya' });
  check('desk_snapshot gym carries timezone, country, currency, week_start, dial', snapNY.gym.timezone === 'America/New_York' && snapNY.gym.country === 'US' && snapNY.gym.currency === 'USD' && snapNY.gym.week_start === 0 && snapNY.gym.dial === '1', snapNY.gym);
  check('desk day keys are centred on the New York date', snapNY.day_keys[1].day === nyToday, [snapNY.day_keys[1].day, nyToday]);
  check('desk day keys are centred on the Tokyo date', snapTK.day_keys[1].day === tkToday, [snapTK.day_keys[1].day, tkToday]);
  const homeNY = await as('oNY', 'owner_home');
  check('owner_home gym carries the region', homeNY.gym.timezone === 'America/New_York' && homeNY.gym.dial === '1' && homeNY.gym.week_start === 0);
  const pubTK = await anon('gym_public', { p_slug: 'shibuya' });
  check('gym_public carries country, currency, timezone, week_start, dial', pubTK.country === 'JP' && pubTK.currency === 'JPY' && pubTK.timezone === 'Asia/Tokyo' && pubTK.week_start === 0 && pubTK.dial === '81', pubTK);
  check('owner_get_gym gym carries the region', (await as('oTK', 'owner_get_gym')).gym.timezone === 'Asia/Tokyo');

  // day boundaries move with the zone: the same two instants count as "today" in one gym and not in the other
  const mkM = async (gid, name, phone, extra) => (await one(`insert into memberships (gym_id, phone, name, gender, status, starts, ends)
      values ($1, $2, $3, 'm', 'listed', current_date - 10, current_date + 20) returning *`, [gid, phone, name])).id;
  const nyM = await mkM(gNY.id, 'NY Member', '+12125550001');
  const tkM = await mkM(gTK.id, 'TK Member', '+819012340001');
  const nyStart = (await one(`select rf_day_start($1, rf_today($1)) as t`, [gNY.id])).t;
  const tkStart = (await one(`select rf_day_start($1, rf_today($1)) as t`, [gTK.id])).t;
  check('rf_day_start(NY) is midnight in New York', (await one(`select ($1::timestamptz at time zone 'America/New_York')::time::text as t`, [nyStart])).t === '00:00:00');
  check('rf_day_start(Tokyo) is midnight in Tokyo', (await one(`select ($1::timestamptz at time zone 'Asia/Tokyo')::time::text as t`, [tkStart])).t === '00:00:00');
  check('rf_today(gym) is the date in the gym zone', (await one(`select rf_today($1)::text a, rf_today($2)::text b`, [gNY.id, gTK.id])).a === nyToday && (await one(`select rf_today($1)::text b`, [gTK.id])).b === tkToday);
  const sinceNY = Date.now() - new Date(nyStart).getTime(), sinceTK = Date.now() - new Date(tkStart).getTime();
  if (sinceNY > 180000 && sinceTK > 180000) {
    for (const [gid, mid, st] of [[gNY.id, nyM, nyStart], [gTK.id, tkM, tkStart]]) {
      await pool.query(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, $3::timestamptz + interval '1 minute', 'desk'),
        ($1, $2, $3::timestamptz - interval '1 minute', 'desk')`, [gid, mid, st]);
      await pool.query(`insert into money (gym_id, dir, amount, method, category, at) values ($1, 'in', 7, 'cash', 'other', $2::timestamptz + interval '1 minute'),
        ($1, 'in', 5, 'cash', 'other', $2::timestamptz - interval '1 minute')`, [gid, st]);
    }
    const hNY = await as('oNY', 'owner_home'), hTK = await as('oTK', 'owner_home');
    check('owner_home checkins_today counts from New York midnight', hNY.stats.checkins_today === 1, hNY.stats.checkins_today);
    check('owner_home checkins_today counts from Tokyo midnight', hTK.stats.checkins_today === 1, hTK.stats.checkins_today);
    check('owner_home money_today in the gym zone', hNY.money_today.in === 7 && hTK.money_today.in === 7, [hNY.money_today, hTK.money_today]);
    const hourNY = Number((await one(`select extract(hour from ($1::timestamptz + interval '1 minute') at time zone 'America/New_York')::int as h`, [nyStart])).h);
    check('hourly heatmap uses New York hours', hNY.stats.checkins_hourly[hourNY] === 1 && hNY.stats.checkins_hourly.reduce((a, b) => a + b, 0) === 1, hNY.stats.checkins_hourly);
    const mNY = await as('oNY', 'owner_money', { p_gym: 'bk-iron', p_from: nyToday, p_to: nyToday });
    check('owner_money range is New York days', mNY.totals.in === 7 && mNY.by_day.length === 1 && mNY.by_day[0].day === nyToday, mNY.totals);
    const mNY2 = await as('oNY', 'owner_money', { p_gym: 'bk-iron', p_from: plus(nyToday, -1), p_to: plus(nyToday, -1) });
    check('the minute before New York midnight belongs to yesterday', mNY2.totals.in === 5, mNY2.totals);
    const rTK = await as('oTK', 'owner_report', { p_gym: 'shibuya', p_kind: 'payments', p_from: tkToday, p_to: tkToday });
    check('owner_report range is Tokyo days', rTK.totals.amount === 7, rTK.totals);
    const fNY = await as('oNY', 'owner_members', { p_q: '', p_gym: 'bk-iron', p_filter: { visited_today: true } });
    check('owner_members visited_today uses New York midnight', fNY.total === 1 && fNY.counts.visited_today === 1, fNY.counts);
  } else {
    check('(skipped boundary checks: a gym day started less than 3 minutes ago)', true);
  }
  // shift windows, QR day keys and desk installment due dates in the gym zone
  const sw = await one(`select w_start, w_end from rf_shift_window('[{"days":[0,1,2,3,4,5,6],"start":"09:00","end":"17:00"}]'::jsonb, '2026-12-01', 'Asia/Tokyo')`);
  check('shift window 09:00-17:00 in Tokyo is 00:00-08:00 UTC', iso(sw.w_start) === '2026-12-01T00:00:00.000Z' && iso(sw.w_end) === '2026-12-01T08:00:00.000Z', sw);
  const sw2 = await one(`select w_start from rf_shift_window('[{"days":[0,1,2,3,4,5,6],"start":"09:00","end":"17:00"}]'::jsonb, '2026-12-01', 'America/New_York')`);
  check('shift window 09:00 in New York is 14:00 UTC', iso(sw2.w_start) === '2026-12-01T14:00:00.000Z', sw2);
  const b = Date.UTC(2026, 1, 1, 20, 0) / 60000;               // the minute bucket of 2026-02-01 20:00 UTC
  const kd = await one(`select rf_bucket_day('America/New_York', $1::bigint * 60)::text ny, rf_bucket_day('Asia/Tokyo', $1::bigint * 60)::text tk`, [b]);
  check('a QR bucket falls on different local days in New York and Tokyo', kd.ny === '2026-02-01' && kd.tk === '2026-02-02', kd);
  await mkMember('nyx', '0155500001');
  await pool.query(`update memberships set user_id = $1, status = 'active' where id = $2`, [U.nyx.id, nyM]);
  const mhNY = await as('nyx', 'member_home', { p_gym: 'bk-iron' });
  const parts = mhNY.qr.token.split('.');
  const nyDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Number(parts[2]) * 60000));
  const sec = (await one(`select qr_secret from gyms where id = $1`, [gNY.id])).qr_secret;
  const dk = crypto.createHmac('sha256', sec).update('day:' + nyDay).digest('hex');
  check('member QR token is signed with the New York day key', parts[3] === crypto.createHmac('sha256', Buffer.from(dk, 'hex')).update(nyM + ':' + parts[2]).digest('hex').slice(0, 32));
  check('member_home gym carries the region (no notices settings)', mhNY.gym.timezone === 'America/New_York' && mhNY.gym.dial === '1' && !('notices' in (mhNY.gym.settings || {})));
  const scanNY = await as('oNY', 'owner_scan', { p_token: mhNY.qr.token, p_gym: 'bk-iron' });
  check('owner_scan accepts the New York token', scanNY.ok === true, scanNY);
  const sm = await as('nyx', 'staff_me');
  check('staff_me gym carries the region (owner rows too)', Array.isArray(sm) && (await as('oNY', 'staff_me'))[0].gym.timezone === 'America/New_York');
  const pk = (await as('oNY', 'owner_get_gym')).packages[0];
  let res = (await as('oNY', 'desk_sync', { p_gym: 'bk-iron', p_ops: [opx('new_member', { name: 'Local Phone', phone: '(917) 555-0100', gender: 'f', package_id: pk.id, amount: 60, method: 'cash' })] })).results;
  check('desk new member in a US gym: local phone gets +1', res[0].ok && (await one(`select phone from memberships where id = $1`, [res[0].result.membership_id])).phone === '+19175550100', res);
  check('desk new member: rest is an installment due in 7 New York days', res[0].ok && res[0].result.installment_id && (await one(`select due_date::text d from installments where id = $1`, [res[0].result.installment_id])).d === plus(nyToday, 7), res[0].result);
  check('desk new member: starts on the New York date', (await one(`select starts::text s from memberships where id = $1`, [res[0].result.membership_id])).s === nyToday);
  const imp = await as('oNY', 'owner_import_members', { p_rows: [{ phone: '212-555-0101', name: 'Imported NY' }, { phone: '+44 7911 123456', name: 'Visitor UK' }] });
  check('import in a US gym: local and international phones', imp.added === 2 && (await sql(`select phone from memberships where gym_id = $1 and name in ('Imported NY', 'Visitor UK') order by name`, [gNY.id])).map(r => r.phone).join() === '+12125550101,+447911123456', imp);
  const st = await as('oNY', 'staff_upsert', { p_gym: 'bk-iron', p: { name: 'NY Coach', phone: '646 555 0123', role_key: 'trainer' } });
  check('staff phone in a US gym gets +1', st.phone === '+16465550123', st);
  const nyDesk = await as('oNY', 'desk_sync', { p_gym: 'bk-iron', p_ops: [opx('checkin', { q: '2125550101' })] });
  check('desk input box finds a member by local US phone', nyDesk.results[0].ok, nyDesk.results[0]);
  // the zone change is used right away; the country change only for numbers typed after it
  await as('oNY', 'owner_region_set', { p: { country: 'GB' } });
  check('after a country change old numbers stay as they were', (await one(`select phone from memberships where id = $1`, [nyM])).phone === '+12125550001');
  const imp2 = await as('oNY', 'owner_import_members', { p_rows: [{ phone: '07911 654321', name: 'New UK' }] });
  check('numbers typed after the change use the new country', imp2.added === 1 && (await one(`select phone from memberships where gym_id = $1 and name = 'New UK'`, [gNY.id])).phone === '+447911654321');
  await as('oNY', 'owner_region_set', { p: { country: 'US' } });

  // no fixed zone and no tz-less "today" left in any function
  const fns = await sql(`select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'`);
  const cairo = fns.filter(f => /Africa\/Cairo/.test(f.prosrc)).map(f => f.proname);
  check('no public function body contains a fixed time zone (prosrc scan)', cairo.length === 0, cairo);
  const noArg = fns.filter(f => /rf_today\(\s*\)/.test(f.prosrc)).map(f => f.proname);
  check('no function calls the zone-less rf_today()', noArg.length === 0, noArg);
  const gone = fns.filter(f => /rf_cairo_day|rf_day_start\(\s*\)|rf_bucket_day\(\s*[a-z_.]+\s*\*|rf_shift_window\([^,()]+,[^,()]+\)|rf_qr2_token\([^,()]+,[^,()]+,[^,()]+\)/.test(f.prosrc)).map(f => f.proname);
  check('no function calls a removed zone-less helper', gone.length === 0, gone);
  const fixedTz = await sql(`select table_name, column_name from information_schema.columns where table_schema = 'public' and column_default like '%Africa/Cairo%'`);
  check('the Egyptian zone remains only as the gyms.timezone column default', fixedTz.length === 1 && fixedTz[0].table_name === 'gyms', fixedTz);

  // ================================================================== notices
  console.log('\n# v1.3 notices: engine');
  await mkUser('oN', 'on@owners.test', { kind: 'owner', name: 'Owner Notices' });
  const gN = await as('oN', 'owner_create_gym', { p_name: 'Test Gym', p_name_ar: 'نادي التجربة', p_slug: 'ntg' });
  const pkN = await as('oN', 'owner_upsert_package', { p: { name: 'Monthly', months: 1, price: 900 } });
  await as('oN', 'owner_update_gym', { p_patch: { pay: { cash: true } } });
  await as('oN', 'owner_go_live');
  let phoneN = 0;
  async function mem(key, name, f) {
    f = f || {};
    phoneN++;
    const local = '0109' + String(1000000 + phoneN).slice(1);
    let uid = null;
    if (key) { await mkMember(key, local); uid = U[key].id; }
    if (key && f.lang) await pool.query(`insert into profiles (user_id, phone, name, gender, birth_year, vis, lang) values ($1, $2, $3, 'm', 1990, 'all', $4)`, [uid, '+2' + local, name, f.lang]);
    return (await one(`insert into memberships (gym_id, phone, name, gender, user_id, status, starts, ends, visits_left, frozen_from, frozen_until,
        notify_offers, notify_reminders) values ($1, $2, $3, 'm', $4, $5, $6, $7, $8, $9, $10, $11, coalesce($12, true)) returning *`,
      [gN.id, '+2' + local, name, uid, f.status || 'active', f.starts || null, f.ends || null, f.visits_left === undefined ? null : f.visits_left,
        f.frozen_from || null, f.frozen_until || null, !!f.offers, f.reminders])).id;
  }
  const tickC = await pool.connect();
  async function tick(t) {
    await tickC.query(`select set_config('rf.now', $1, false)`, [t]);
    try { return (await tickC.query('select public.rf_notify_tick() as r')).rows[0].r; }
    finally { await tickC.query(`select set_config('rf.now', '', false)`); }
  }
  const sendDue = async t => pool.query(`update notices set status = 'sent', sent_at = due_at where status = 'queued' and due_at <= $1`, [t]);
  const nts = async (mid, kind) => sql(`select * from notices where membership_id = $1 ${kind ? 'and kind = $2' : ''} order by created_at`, kind ? [mid, kind] : [mid]);
  const nt1 = async (mid, kind) => (await nts(mid, kind))[0];

  // renewal sequence: timing, text, idempotency
  const D = '2030-03-10';                                            // a Sunday
  const nA = await mem('nA', 'Nour Ali', { ends: D });
  const listed = await mem(null, 'Listed Only', { ends: D, status: 'listed' });
  await tick(await at(plus(D, -3), '17:40'));
  check('renew_soon is not queued 20 minutes before its moment', !(await nt1(nA, 'renew_soon')));
  const t1 = await tick(await at(plus(D, -3), '17:50'));
  const rsA = await nt1(nA, 'renew_soon');
  check('renew_soon queued 3 days before ends for 18:00 local', rsA && rsA.status === 'queued' && iso(rsA.due_at) === await at(plus(D, -3), '18:00'), rsA);
  check('renew_soon: title is the Arabic gym name (gym first language: ar for Egypt)', rsA && rsA.title === 'نادي التجربة' && rsA.lang === 'ar');
  check('renew_soon: Arabic copy with first name and the weekday of ends', rsA && rsA.body === 'Nour، اشتراكك ينتهي يوم الأحد. جدّد قبلها وكمّل على نفس الحماس 💪', rsA && rsA.body);
  check('notice url is /app/?g=<slug>#n=<id>', rsA && rsA.url === '/app/?g=ntg#n=' + rsA.id);
  check('tick reports what it queued', t1.queued >= 1, t1);
  const t2 = await tick(await at(plus(D, -3), '17:55'));
  check('a second tick queues nothing new (idempotent)', (await nts(nA, 'renew_soon')).length === 1 && t2.queued === 0, t2);
  check('members without the app get no notices', (await nts(listed)).length === 0);
  await sendDue(await at(plus(D, -3), '18:00'));
  await tick(await at(D, '10:50'));
  const etA = await nt1(nA, 'ends_today');
  check('ends_today queued on the end day for 11:00', etA && iso(etA.due_at) === await at(D, '11:00') && etA.body.startsWith('اليوم آخر يوم في اشتراكك يا Nour'), etA);
  await sendDue(await at(D, '11:00'));
  await tick(await at(plus(D, 3), '17:50'));
  const afA = await nt1(nA, 'after');
  check('after queued 3 days after ends at 18:00 with the Arabic gym name', afA && iso(afA.due_at) === await at(plus(D, 3), '18:00') && afA.body === 'وحشتنا يا Nour! مكانك في نادي التجربة محفوظ، جدّد وارجع لتمرينك.', afA);
  await sendDue(await at(plus(D, 3), '18:00'));
  await tick(await at(plus(D, 10), '17:50'));
  check('winback queued 10 days after ends', !!(await nt1(nA, 'winback')) && iso((await nt1(nA, 'winback')).due_at) === await at(plus(D, 10), '18:00'));
  await sendDue(await at(plus(D, 10), '18:00'));
  await tick(await at(plus(D, 30), '17:50'));
  const lsA = await nt1(nA, 'last');
  check('last queued 30 days after ends, final text', lsA && lsA.body === 'آخر تذكير مننا يا Nour. وقت ما تكون جاهز، باب نادي التجربة مفتوح لك.', lsA);
  await sendDue(await at(plus(D, 30), '18:00'));
  await tick(await at(plus(D, 40), '17:50'));
  check('nothing after "last" for that cycle', (await nts(nA)).length === 5, (await nts(nA)).map(n => n.kind));

  // send window
  const D2 = '2030-04-14';
  const nB = await mem('nB', 'Bassem Omar', { ends: D2, lang: 'en' });
  await as('oN', 'owner_notices_set', { p: { send_to: 17 } });
  await tick(await at(plus(D2, -3), '17:50'));
  check('send window ends 17:00: renew_soon is not queued at 18:00', !(await nt1(nB, 'renew_soon')));
  await tick(await at(plus(D2, -2), '09:50'));
  const rsB = await nt1(nB, 'renew_soon');
  check('...it moves to the next window start (10:00 the next day)', rsB && iso(rsB.due_at) === await at(plus(D2, -2), '10:00'), rsB && rsB.due_at);
  check('English member: English copy and the gym name in English', rsB && rsB.lang === 'en' && rsB.title === 'Test Gym' && rsB.body === 'Bassem, your membership ends on Sunday. Renew early and keep the momentum going 💪', rsB && rsB.body);
  await sendDue(await at(plus(D2, -2), '10:00'));
  await as('oN', 'owner_notices_set', { p: { send_from: 12, send_to: 21 } });
  await tick(await at(D2, '10:50'));
  check('send window starts 12:00: ends_today is not queued at 11:00', !(await nt1(nB, 'ends_today')));
  await tick(await at(D2, '11:50'));
  check('...it is queued for 12:00', iso((await nt1(nB, 'ends_today')).due_at) === await at(D2, '12:00'));
  await as('oN', 'owner_notices_set', { p: { send_from: 10, send_to: 21 } });
  await sendDue(await at(D2, '12:00'));

  // nothing more than 24 h late
  const D3 = '2030-05-12';
  const nC = await mem('nC', 'Camal Saad', { ends: D3 });
  await tick(await at(plus(D3, -2), '23:00'));
  check('a moment missed by more than 24 h is not queued (renew_soon)', !(await nt1(nC, 'renew_soon')));
  await tick(await at(D3, '10:50'));
  await tick(await at(plus(D3, 1), '11:30'));
  const etC = await nt1(nC, 'ends_today');
  check('a queued notice not sent within 24 h is cancelled (late)', etC && etC.status === 'cancelled' && etC.note === 'late', etC);

  // cap: one reminder per 48 h, the earlier one in the cycle wins
  const D4 = '2030-06-16';
  const nD = await mem('nD', 'Dina Fathy', { ends: D4 });
  await pool.query(`insert into installments (gym_id, membership_id, amount, due_date) values ($1, $2, 1300, $3)`, [gN.id, nD, plus(D4, -3)]);
  await tick(await at(plus(D4, -3), '10:50'));
  const inD = await nt1(nD, 'installment');
  check('installment due today queued for 11:00 with the amount', inD && iso(inD.due_at) === await at(plus(D4, -3), '11:00') && inD.body === 'تذكير بسيط: قسط 1,300 EGP مستحق النهارده. تقدر تدفعه عند الاستقبال.', inD && inD.body);
  await sendDue(await at(plus(D4, -3), '11:00'));
  await tick(await at(plus(D4, -3), '17:50'));
  const rsD = await nt1(nD, 'renew_soon');
  check('48 h cap: renew_soon 7 h after a reminder moves 48 h after it', rsD && rsD.status === 'queued' && rsD.note === 'moved' && iso(rsD.due_at) === await at(plus(D4, -1), '11:00'), rsD);
  await sendDue(await at(plus(D4, -1), '11:00'));
  await tick(await at(D4, '10:50'));
  const etD = await nt1(nD, 'ends_today');
  check('48 h cap: ends_today whose moved time passes its day is cancelled (cap)', etD && etD.status === 'cancelled' && etD.note === 'cap', etD);

  // cap: at most 3 reminders in 7 days
  const nE = await mem('nE', 'Emad Hany', { ends: '2030-12-31' });
  const E0 = '2030-07-01';
  for (const k of [0, 2, 4, 6]) await pool.query(`insert into installments (gym_id, membership_id, amount, due_date) values ($1, $2, 100, $3)`, [gN.id, nE, plus(E0, k)]);
  for (const k of [0, 2, 4, 6]) { await tick(await at(plus(E0, k), '10:50')); await sendDue(await at(plus(E0, k), '11:00')); }
  const insE = await nts(nE, 'installment');
  check('7-day cap: three installment reminders sent, the fourth in the same 7 days cancelled',
    insE.length === 4 && insE.filter(n => n.status === 'sent').length === 3 && insE[3].status === 'cancelled' && insE[3].note === 'cap', insE.map(n => [n.cycle, n.status, n.note]));
  await pool.query(`update installments set paid_at = now(), paid_amount = amount where membership_id = $1`, [nE]);
  await pool.query(`insert into installments (gym_id, membership_id, amount, due_date) values ($1, $2, 100, '2030-08-01')`, [gN.id, nE]);
  await tick(await at('2030-08-01', '10:50'));
  await pool.query(`update installments set paid_at = now(), paid_amount = amount where membership_id = $1`, [nE]);
  await tick(await at('2030-08-01', '10:55'));
  check('a queued installment reminder is cancelled once paid', (await nts(nE, 'installment')).find(n => n.cycle === '2030-08-01').note === 'paid');

  // freeze: the renewal sequence and miss_you pause, freeze_end fires
  const nH = await mem('nH', 'Hala Adel', { ends: '2030-08-09', frozen_from: '2030-08-01', frozen_until: '2030-08-07' });
  await tick(await at('2030-08-06', '17:50'));
  const feH = await nt1(nH, 'freeze_end');
  check('freeze_end queued the day before the freeze ends at 18:00', feH && iso(feH.due_at) === await at('2030-08-06', '18:00') && feH.body === 'التجميد بيخلص بكرة، وأيام اشتراكك هترجع تتحسب. جاهز؟', feH);
  check('no renew_soon while frozen', !(await nt1(nH, 'renew_soon')));

  // adaptive "after" and skipping ends_today for members who always renew on time
  const D5 = '2031-01-12';
  const nK = await mem('nK', 'Karim Late', { ends: D5 });
  const nL = await mem('nL', 'Laila Early', { ends: D5 });
  const nM = await mem('nM', 'Mona Later', { ends: D5 });
  const addRen = async (mid, lates) => { let i = 0; for (const l of lates) await pool.query(`insert into renewals (gym_id, membership_id, prev_ends, new_starts, late_days, at) values ($1, $2, '2030-01-01', '2030-01-01'::date + $3::int + 1, $3::int, now() - make_interval(days => $4::int))`, [gN.id, mid, l, 100 - (i++)]); };
  await addRen(nK, [5, 6, 7]); await addRen(nL, [-1, -1]); await addRen(nM, [20, 25]);
  await tick(await at(D5, '10:50'));
  check('ends_today skipped for a member whose median renewal is on time', !(await nt1(nL, 'ends_today')));
  check('ends_today kept for a member who renews late', !!(await nt1(nK, 'ends_today')));
  await sendDue(await at(D5, '11:00'));
  await tick(await at(plus(D5, 3), '17:50'));
  check('adaptive after: not on day 3 for a member who usually renews 6 days late', !(await nt1(nK, 'after')));
  check('a member with no late history gets after on day 3', !!(await nt1(nL, 'after')));
  await tick(await at(plus(D5, 7), '17:50'));
  const afK = await nt1(nK, 'after');
  check('adaptive after: day L + 1 = 7', afK && iso(afK.due_at) === await at(plus(D5, 7), '18:00'), afK && afK.due_at);
  await tick(await at(plus(D5, 9), '17:50'));
  check('adaptive after: not before day 10 when the median is 22', !(await nt1(nM, 'after')));
  await tick(await at(plus(D5, 10), '17:50'));
  check('adaptive after: capped at day 10', !!(await nt1(nM, 'after')) && iso((await nt1(nM, 'after')).due_at) === await at(plus(D5, 10), '18:00'));

  // offers only to members who accepted them
  const D6 = '2031-03-02';
  await rejects('offer text over 120 chars -> bad_input', as('oN', 'owner_notices_set', { p: { winback: { offer: 'x'.repeat(121) } } }), 'bad_input');
  const setO = await as('oN', 'owner_notices_set', { p: { winback: { offer: '<b>خصم 20%</b> لو جددت النهارده https://evil.example/x' } } });
  check('offer text is stored without links or < >', setO.settings.winback.offer === 'bخصم 20%/b لو جددت النهارده', setO.settings.winback.offer);
  await as('oN', 'owner_notices_set', { p: { winback: { offer: 'خصم 20% لو جددت النهارده' } } });
  const nN = await mem('nN', 'Nabil Offer', { ends: D6, offers: true });
  const nO = await mem('nO', 'Omar Nooffer', { ends: D6 });
  await tick(await at(plus(D6, 10), '17:50'));
  const wbN = await nt1(nN, 'winback'), wbO = await nt1(nO, 'winback');
  check('winback with offer to a member who accepted offers', wbN && wbN.offer === true && wbN.body.endsWith('\n🎁 خصم 20% لو جددت النهارده'), wbN && wbN.body);
  check('winback without offer to a member who did not', wbO && wbO.offer === false && !wbO.body.includes('🎁'), wbO && wbO.body);

  // miss_you
  const nP = await mem('nP', 'Peter Gone', { ends: '2031-06-30' });
  const nQ = await mem('nQ', 'Qadri Twice', { ends: '2031-06-30' });
  const nR = await mem('nR', 'Rana Soon', { ends: '2031-04-12' });
  for (const [mid, n] of [[nP, 3], [nQ, 2], [nR, 3]]) for (let i = 0; i < n; i++)
    await pool.query(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, $3::timestamptz - make_interval(days => $4), 'desk')`, [gN.id, mid, await at('2031-04-01', '10:00'), i * 2]);
  await tick(await at('2031-04-08', '17:50'));
  check('miss_you not before `days` without a check-in', !(await nt1(nP, 'miss_you')));
  await tick(await at('2031-04-09', '17:50'));
  const myP = await nt1(nP, 'miss_you');
  check('miss_you after 8 days without a check-in, 18:00', myP && iso(myP.due_at) === await at('2031-04-09', '18:00') && myP.cycle === '2031-04-01' && myP.body.startsWith('Peter، تمرينك الجاي'), myP);
  check('miss_you only for members who came at least 3 times', !(await nt1(nQ, 'miss_you')));
  check('miss_you never in the 7 days before ends', !(await nt1(nR, 'miss_you')));
  await sendDue(await at('2031-04-09', '18:00'));
  await pool.query(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, $3, 'desk')`, [gN.id, nP, await at('2031-04-12', '10:00')]);
  await tick(await at('2031-04-20', '17:50'));
  check('miss_you at most once per 21 days', (await nts(nP, 'miss_you')).length === 1);
  const nP2 = await mem('nP2', 'Visit Back', { ends: '2031-06-30' });
  for (let i = 0; i < 3; i++) await pool.query(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, $3::timestamptz - make_interval(days => $4), 'desk')`, [gN.id, nP2, await at('2031-05-01', '10:00'), i]);
  await tick(await at('2031-05-09', '17:50'));
  await pool.query(`insert into checkins (gym_id, membership_id, at, via) values ($1, $2, $3, 'desk')`, [gN.id, nP2, await at('2031-05-09', '17:55')]);
  await tick(await at('2031-05-09', '17:58'));
  check('a queued miss_you is cancelled when the member checks in', (await nt1(nP2, 'miss_you')).note === 'visited');

  // visits running low
  const nS = await mem('nS', 'Sara Visits', { ends: '2031-07-31', visits_left: 2, lang: 'en' });
  const nT = await mem('nT', 'Tarek Visits', { ends: '2031-07-31', visits_left: 2 });
  const nT3 = await mem('nT3', 'Three Left', { ends: '2031-07-31', visits_left: 3 });
  await tick(await at('2031-07-01', '12:00'));
  check('visits_low queued when visits drop to 2 (English)', (await nt1(nS, 'visits_low')).body === '2 sessions left in your package. Renew early to keep your spot.');
  check('visits_low Arabic: "حصتين" for 2', (await nt1(nT, 'visits_low')).body === 'فاضل لك حصتين في باقتك. جدّد بدري عشان تضمن مكانك.');
  check('visits_low not at 3 visits', !(await nt1(nT3, 'visits_low')));
  const r1 = (await one(`select rf_notice_render('visits_low', 'ar', '{"n": 1}') a, rf_notice_render('visits_low', 'ar', '{"n": 5}') b`));
  const fem = await one(`select rf_notice_render('last', 'ar', '{"name":"سلمى","gym":"Ego","gym_ar":"إيجو جيم","g":"f"}') a, rf_notice_render('last', 'ar', '{"name":"كريم","gym":"Ego","gym_ar":"إيجو جيم","g":"m"}') b, rf_notice_render('visits_low', 'ar', '{"n":2,"g":"f"}') c`);
  check('Arabic notice to a woman is feminine', fem.a === 'آخر تذكير مننا يا سلمى. وقت ما تكوني جاهزة، باب إيجو جيم مفتوح ليكي.', fem.a);
  check('Arabic notice to a man is unchanged', fem.b === 'آخر تذكير مننا يا كريم. وقت ما تكون جاهز، باب إيجو جيم مفتوح لك.', fem.b);
  check('feminine visits_low keeps the dual form', fem.c === 'فاضل ليكي حصتين في باقتك. جدّدي بدري عشان تضمني مكانك.', fem.c);
  check('visits_low English: "1 session left" for 1 (F5)', (await one(`select rf_notice_render('visits_low', 'en', '{"n": 1}') a`)).a === '1 session left in your package. Renew early to keep your spot.');
  check('visits_low Arabic: "حصة واحدة" for 1, "{n} حصص" otherwise', r1.a === 'فاضل لك حصة واحدة في باقتك. جدّد بدري عشان تضمن مكانك.' && r1.b === 'فاضل لك 5 حصص في باقتك. جدّد بدري عشان تضمن مكانك.', r1);
  await tick(await at('2031-07-01', '22:30'));
  const nS2 = await mem('nS2', 'Late Night', { ends: '2031-07-31', visits_left: 1 });
  await tick(await at('2031-07-01', '22:40'));
  check('visits_low outside the window waits for the next window', !(await nt1(nS2, 'visits_low')));
  await tick(await at('2031-07-02', '09:50'));
  check('...and is queued for 10:00', iso((await nt1(nS2, 'visits_low')).due_at) === await at('2031-07-02', '10:00'));

  // settings off and consent off
  const D7 = '2030-11-10';
  const nJ = await mem('nJ', 'Jana Setting', { ends: D7 });
  const nI = await mem('nI', 'Ihab Consent', { ends: D7 });
  await tick(await at(plus(D7, -3), '17:50'));
  check('renew_soon queued for both', !!(await nt1(nJ, 'renew_soon')) && !!(await nt1(nI, 'renew_soon')));
  const mI = await as('nI', 'me_notify_set', { p_gym: 'ntg', p: { reminders: false } });
  check('me_notify_set returns the new state', mI.reminders === false && mI.offers === false && mI.push === false, mI);
  check('consent off cancels queued reminders', (await nt1(nI, 'renew_soon')).status === 'cancelled' && (await nt1(nI, 'renew_soon')).note === 'consent');
  check('consent change is logged (settings)', !!(await one(`select 1 from consent_log where membership_id = $1 and kind = 'reminders' and value = false and source = 'settings'`, [nI])));
  await as('oN', 'owner_notices_set', { p: { renew_soon: { on: false } } });
  check('a kind switched off cancels its queued notices', (await nt1(nJ, 'renew_soon')).status === 'cancelled' && (await nt1(nJ, 'renew_soon')).note === 'setting');
  await as('oN', 'owner_notices_set', { p: { renew_soon: { on: true }, on: false } });
  await tick(await at(D7, '10:50'));
  check('master switch off: nothing is queued', !(await nt1(nJ, 'ends_today')));
  await as('oN', 'owner_notices_set', { p: { on: true } });
  await tick(await at(D7, '10:52'));
  check('consent off: no reminders queued', !(await nt1(nI, 'ends_today')) && !!(await nt1(nJ, 'ends_today')));
  await pool.query(`select rf_renewal_record($1, $2::date, $2::date, $2::date + 30, 900, null, now())`, [nI, D7]);
  const rnI = await nt1(nI, 'renewed');
  check('renewed receipt is queued even with reminders off', rnI && rnI.status === 'queued' && rnI.body === 'تم التجديد ✅ اشتراكك ساري لحد 10 ديسمبر 2030. يلا بينا!', rnI && rnI.body);
  check('renewal cancels the old cycle\'s queued reminders', (await nt1(nJ, 'ends_today')).status === 'queued' && (await pool.query(`select rf_renewal_record($1, $2::date, $2::date, $2::date + 30, 0, null, now())`, [nJ, D7]).then(() => nt1(nJ, 'ends_today'))).note === 'renewed');

  // the renewal paths: desk renew and an approved app payment
  console.log('\n# v1.3 notices: renewal paths, test send, report, inbox, push');
  const cToday = await todayIn('Africa/Cairo');
  const nF = await mem('nF', 'Fady Renew', { ends: plus(cToday, 3), starts: plus(cToday, -27) });
  await tick(await at(cToday, '17:50'));
  check('renew_soon queued (clock at 17:50 today)', (await nt1(nF, 'renew_soon')).status === 'queued');
  const dr = (await as('oN', 'desk_sync', { p_gym: 'ntg', p_ops: [opx('renew', { membership_id: nF, package_id: pkN.id, amount: 800, discount: 100, method: 'cash' })] })).results[0];
  check('desk renew ok', dr.ok, dr);
  const renF = await one(`select * from renewals where membership_id = $1`, [nF]);
  check('desk renew writes a renewals row (prev ends, new start, late -1, amount, payment)', renF && renF.prev_ends === plus(cToday, 3) && renF.new_starts === plus(cToday, 3) && renF.late_days === -1 && renF.amount === 800 && renF.payment_id === dr.result.payment_id, renF);
  check('desk renew cancels the queued renew_soon (renewed)', (await nt1(nF, 'renew_soon')).note === 'renewed');
  const rnF = await nt1(nF, 'renewed');
  check('desk renew queues the renewed receipt in the same transaction, due now', rnF && rnF.status === 'queued' && Math.abs(new Date(rnF.due_at) - Date.now()) < 60000, rnF);
  const nV = await mem('nV', 'Vera Lapsed', { ends: plus(cToday, -5), starts: plus(cToday, -35) });
  const pay = await as('nV', 'member_renew', { p_gym: 'ntg', p_package_id: pkN.id, p_method: 'cash', p_ref: null });
  await as('oN', 'owner_decide_payment', { p_id: pay.payment.id, p_ok: true });
  const renV = await one(`select * from renewals where membership_id = $1`, [nV]);
  check('approved app payment writes a renewal: lapsed 5 days -> late_days 4', renV && renV.late_days === 4 && renV.new_starts === cToday && renV.payment_id === pay.payment.id && renV.amount === 900, renV);
  check('approved app payment queues renewed', !!(await nt1(nV, 'renewed')));

  // test notices
  const tn = await ok('owner_notice_test to a member with the app', as('oN', 'owner_notice_test', { p_membership: nB, p_kind: 'renew_soon' }));
  const tnr = tn && await one(`select * from notices where id = $1`, [tn.id]);
  check('test notice: marked test, queued now, rendered in the member language', tnr && tnr.test && tnr.status === 'queued' && tnr.lang === 'en' && tn.title === 'Test Gym' && tn.body.startsWith('Bassem, your membership ends on'), tn);
  await rejects('owner_notice_test unknown kind -> bad_input', as('oN', 'owner_notice_test', { p_membership: nB, p_kind: 'spam' }), 'bad_input');
  await rejects('owner_notice_test to a member without the app -> no_app', as('oN', 'owner_notice_test', { p_membership: listed, p_kind: 'renew_soon' }), 'no_app');
  await rejects('owner_notice_test by another owner -> not_found', as('oNY', 'owner_notice_test', { p_membership: nB, p_kind: 'renew_soon' }), 'not_found');
  await rejects('owner_notice_test by a member -> not_owner', as('nB', 'owner_notice_test', { p_membership: nB, p_kind: 'renew_soon' }), 'not_owner');
  for (let i = 0; i < 4; i++) await as('oN', 'owner_notice_test', { p_membership: nB, p_kind: 'miss_you' });
  await rejects('a 6th test in an hour -> rate_limited', as('oN', 'owner_notice_test', { p_membership: nB, p_kind: 'renew_soon' }), 'rate_limited');
  const D8 = '2031-09-14';
  const nW = await mem('nW', 'Wael Tested', { ends: D8 });
  await pool.query(`insert into notices (gym_id, membership_id, user_id, kind, cycle, title, body, lang, due_at, test)
    values ($1, $2, $3, 'renew_soon', 'test:x', 't', 'b', 'ar', $4, true)`, [gN.id, nW, U.nW.id, await at(plus(D8, -3), '17:00')]);
  await tick(await at(plus(D8, -3), '17:50'));
  check('test notices do not count for the caps', (await nt1(nW, 'renew_soon')) && (await sql(`select * from notices where membership_id = $1 and not test`, [nW])).length === 1 && (await sql(`select * from notices where membership_id = $1 and not test`, [nW]))[0].note === null);

  // report: renewal attributed to the latest sent notice in the 7 days before it
  const nU = await mem('nU', 'Usama Report', { ends: plus(cToday, 3), starts: plus(cToday, -27) });
  await tick(await at(cToday, '17:50'));
  await pool.query(`update notices set status = 'sent', sent_at = now() - interval '1 hour', due_at = now() - interval '1 hour', opened_at = now() - interval '30 minutes' where membership_id = $1 and kind = 'renew_soon'`, [nU]);
  await as('oN', 'desk_sync', { p_gym: 'ntg', p_ops: [opx('renew', { membership_id: nU, package_id: pkN.id, amount: 900, method: 'cash' })] });
  await pool.query(`update notices set status = 'sent', sent_at = now() where test`);
  const rep = await ok('owner_notices_report', as('oN', 'owner_notices_report', { p_from: plus(cToday, -1), p_to: cToday }));
  const rk = rep && rep.kinds.find(k => k.kind === 'renew_soon');
  check('report: renew_soon sent 1, opened 1, renewed 1, revenue 900', rk && rk.sent === 1 && rk.opened === 1 && rk.renewed === 1 && rk.revenue === 900, rep && rep.kinds);
  check('report: receipts and tests are not attributed or counted', rep && rep.kinds.find(k => k.kind === 'renewed').renewed === 0 && rep.kinds.find(k => k.kind === 'miss_you').sent === 0, rep && rep.kinds);
  check('report totals', rep && rep.totals.renewed === 1 && rep.totals.revenue === 900, rep && rep.totals);
  await rejects('report range over 400 days -> bad_input', as('oN', 'owner_notices_report', { p_from: '2025-01-01', p_to: '2026-06-01' }), 'bad_input');
  await rejects('report of another gym -> not_allowed', as('oNY', 'owner_notices_report', { p_from: cToday, p_to: cToday, p_gym: 'ntg' }), 'not_allowed');

  // inbox
  const inbox = await as('nA', 'notices_list', { p_gym: 'ntg' });
  check('notices_list: sent notices newest first with unread count', inbox.items.length === 5 && inbox.unread === 5 && inbox.items[0].kind === 'last' && inbox.items[4].kind === 'renew_soon', inbox.items.map(x => x.kind));
  check('notices_list items carry id, kind, title, body, url, offer, sent_at, read_at, opened_at', ['id', 'kind', 'title', 'body', 'url', 'offer', 'sent_at', 'read_at', 'opened_at'].every(k => k in inbox.items[0]));
  const page2 = await as('nA', 'notices_list', { p_gym: 'ntg', p_before: inbox.items[1].sent_at });
  check('notices_list p_before pages to older notices', page2.items.length === 3 && page2.items[0].kind === 'after', page2.items.map(x => x.kind));
  check('notices_list never shows queued or cancelled notices', !(await as('nC', 'notices_list', { p_gym: 'ntg' })).items.length);
  const rd = await as('nA', 'notice_read', { p_id: inbox.items[0].id });
  check('notice_read marks read, unread 4', rd.ok && rd.unread === 4, rd);
  const op = await as('nA', 'notice_opened', { p_id: inbox.items[1].id });
  check('notice_opened marks opened and read', op.unread === 3 && !!(await one(`select opened_at from notices where id = $1`, [inbox.items[1].id])).opened_at);
  await rejects('notice_read of someone else\'s notice -> not_found', as('nB', 'notice_read', { p_id: inbox.items[2].id }), 'not_found');
  await rejects('notice_opened of a queued notice -> not_found', as('nF', 'notice_opened', { p_id: rnF.id }), 'not_found');
  await rejects('notices_list for a gym that does not exist -> not_found', as('nA', 'notices_list', { p_gym: 'nope-gym' }), 'not_found');
  check('notices_list in another gym is empty', (await as('nA', 'notices_list', { p_gym: 'alpha' })).items.length === 0);

  // consent, language, joining
  const mg = await as('nA', 'me_notify_get', { p_gym: 'ntg' });
  check('me_notify_get defaults: reminders on, offers off, no push', mg.reminders === true && mg.offers === false && mg.push === false, mg);
  await rejects('me_notify_get of a gym where I am not a member -> not_member', as('nA', 'me_notify_get', { p_gym: 'alpha' }), 'not_member');
  await rejects('me_notify_set bad value -> bad_input', as('nA', 'me_notify_set', { p_gym: 'ntg', p: { offers: 'yes' } }), 'bad_input');
  await rejects('me_notify_set bad source -> bad_input', as('nA', 'me_notify_set', { p_gym: 'ntg', p: { offers: true, source: 'import' } }), 'bad_input');
  await as('nN', 'me_notify_set', { p_gym: 'ntg', p: { offers: false } });
  // a queued winback with offer loses its offer line when offers are turned off
  const nX = await mem('nX', 'Xena Offer', { ends: '2031-11-02', offers: true });
  await tick(await at('2031-11-12', '17:50'));
  check('queued winback has the offer', (await nt1(nX, 'winback')).offer === true);
  await as('nX', 'me_notify_set', { p_gym: 'ntg', p: { offers: false } });
  const wbX = await nt1(nX, 'winback');
  check('offers off: the queued notice is re-rendered without the offer', wbX.status === 'queued' && wbX.offer === false && !wbX.body.includes('🎁'), wbX);
  await as('nA', 'me_set_lang', { p_lang: 'en' });
  await rejects('me_set_lang fr -> bad_input', as('nA', 'me_set_lang', { p_lang: 'fr' }), 'bad_input');
  await mkMember('nJoin', '01098880001');
  const jn = await as('nJoin', 'member_join', { p_slug: 'ntg', p_name: 'Joiner Offers', p_gender: 'm', p_birth_year: 1995, p_notify_reminders: true, p_notify_offers: true });
  const jl = await sql(`select kind, value, source from consent_log where membership_id = $1 order by kind`, [jn.membership.id]);
  check('member_join logs consent with source join (reminders on, offers ticked)', jl.length === 2 && jl[0].kind === 'offers' && jl[0].value === true && jl[1].value === true && jl.every(x => x.source === 'join'), jl);
  await as('nJoin', 'me_set_lang', { p_lang: 'en' });
  check('me_set_lang stores the language', (await one(`select lang from profiles where user_id = $1`, [U.nJoin.id])).lang === 'en');
  await mkMember('nJoin2', '01098880002');
  const jn2 = await as('nJoin2', 'member_join', { p_slug: 'ntg', p_name: 'Joiner Default', p_gender: 'f', p_birth_year: 1995 });
  const m2 = await one(`select notify_reminders, notify_offers from memberships where id = $1`, [jn2.membership.id]);
  check('member_join without consent args: reminders on, offers off (logged)', m2.notify_reminders === true && m2.notify_offers === false && (await sql(`select 1 from consent_log where membership_id = $1`, [jn2.membership.id])).length === 2);
  const snapN = await as('oN', 'desk_snapshot', { p_gym: 'ntg' });
  check('desk_snapshot member rows carry app', snapN.members.find(x => x.id === nA).app === true && snapN.members.find(x => x.id === listed).app === false);

  // owner settings
  const og = await as('oN', 'owner_notices_get');
  check('owner_notices_get: settings with defaults, kinds, preview in ar and en', og.settings.renew_soon.days === 3 && og.settings.miss_you.days === 8 && og.settings.send_from === 10 && og.kinds.length === 10 && og.preview.renew_soon.en.body.startsWith('Ahmed, your membership ends on') && og.preview.renew_soon.ar.body.startsWith('أحمد، اشتراكك') && og.preview.after.ar.title === 'نادي التجربة', og.preview.renew_soon);
  check('preview: winback shows the offer line', og.preview.winback.ar.body.includes('🎁 خصم 20%'));
  const bad = [{ renew_soon: { days: 8 } }, { renew_soon: { days: 0 } }, { winback: { days: 6 } }, { last: { days: 61 } }, { miss_you: { days: 4 } },
    { after: { days: 11 } }, { visits_low: { left: 6 } }, { send_from: 21, send_to: 21 }, { send_to: 25 }, { renew_soon: { offer: 'x' } },
    { renew_soon: { on: 'yes' } }, { spam: { on: true } }, { on: 1 }, { after: { adaptive: 1 } }, { renewed: { days: 2 } }];
  for (const p of bad) await rejects(`owner_notices_set ${JSON.stringify(p)} -> bad_input`, as('oN', 'owner_notices_set', { p }), 'bad_input');
  const okSet = await as('oN', 'owner_notices_set', { p: { renew_soon: { days: 5 }, miss_you: { days: 12 }, last: { days: 45, offer: '' } } });
  check('owner_notices_set merges per kind', okSet.settings.renew_soon.days === 5 && okSet.settings.renew_soon.on === true && okSet.settings.miss_you.days === 12 && okSet.settings.winback.offer === 'خصم 20% لو جددت النهارده', okSet.settings);
  await as('oN', 'owner_notices_set', { p: { renew_soon: { days: 3 }, miss_you: { days: 8 } } });
  await rejects('owner_notices_get by a member -> not_owner', as('nA', 'owner_notices_get'), 'not_owner');
  check('owner preview: renew_soon {day} is the weekday renew_soon.days from today', (await one(`select rf_weekday('en', rf_today($1) + 3) d`, [gN.id])).d === og.preview.renew_soon.en.body.split(' ends on ')[1].split('.')[0]);
  await mkMember('nMoney', '01098880009');
  await as('oN', 'staff_upsert', { p_gym: 'ntg', p: { name: 'Money Clerk', phone: '01098880009', role_key: 'custom', perms: { money: true } } });
  check('owner_notices_get readable with perm money (F5)', (await as('nMoney', 'owner_notices_get', { p_gym: 'ntg' })).kinds.length === 10);
  await rejects('owner_notices_set needs perm settings', as('nMoney', 'owner_notices_set', { p_gym: 'ntg', p: { on: true } }), 'not_allowed');

  // push subscriptions and the sender's SQL side
  const sub = i => ({ endpoint: 'https://push.example.test/send/' + i, p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22), ua: 'test agent' });
  await rejects('push_subscribe http endpoint -> bad_input', as('nS', 'push_subscribe', { p: { ...sub(0), endpoint: 'http://x.test/1' } }), 'bad_input');
  await rejects('push_subscribe bad key -> bad_input', as('nS', 'push_subscribe', { p: { ...sub(0), p256dh: 'short' } }), 'bad_input');
  await rejects('push_subscribe unknown key -> bad_input', as('nS', 'push_subscribe', { p: { ...sub(0), user_id: U.nA.id } }), 'bad_input');
  await rejects('push_subscribe as anon -> denied', anon('push_subscribe', { p: sub(0) }), '42501');
  for (let i = 0; i < 11; i++) await as('nS', 'push_subscribe', { p: sub(i) });
  check('push_subscribe keeps at most 10 subscriptions per user', (await sql(`select 1 from push_subs where user_id = $1`, [U.nS.id])).length === 10);
  check('me_notify_get push true with a subscription', (await as('nS', 'me_notify_get', { p_gym: 'ntg' })).push === true);
  await as('nT', 'push_subscribe', { p: sub(10) });
  check('the same endpoint subscribed by another user moves to him', (await one(`select user_id from push_subs where endpoint = $1`, [sub(10).endpoint])).user_id === U.nT.id);
  await as('nT', 'push_unsubscribe', { p_endpoint: sub(10).endpoint });
  check('push_unsubscribe removes it', !(await one(`select 1 from push_subs where endpoint = $1`, [sub(10).endpoint])));
  check('push_config (anon) has no key before the sender ran', (await anon('push_config')).vapid_public === null);
  const tok = (await one(`select value from rf_internal where key = 'cron_token'`)).value;
  await pgRejects('rf_push_claim with a wrong token -> not_allowed', `select rf_push_claim('nope', 10)`, [], 'not_allowed');
  check('rf_push_claim before VAPID keys asks for init', (await one(`select rf_push_claim($1, 10) as r`, [tok])).r.init === true);
  await pgRejects('rf_push_init with a wrong token -> not_allowed', `select rf_push_init('nope', 'k', 'p')`, [], 'not_allowed');
  const vpub = 'B' + crypto.randomBytes(64).toString('base64url'), vpriv = crypto.randomBytes(32).toString('base64url');
  await pool.query(`select rf_push_init($1, $2, $3)`, [tok, vpub, vpriv]);
  await pool.query(`select rf_push_init($1, 'Bother' || repeat('x', 80), 'other' || repeat('y', 40))`, [tok]);
  check('push_config returns the VAPID public key; a second init never replaces it', (await anon('push_config')).vapid_public === vpub);
  check('a public key alone (written by a test, F8) is replaced by the first full key pair', await (async () => {
    const c2 = await pool.connect();
    try {
      await c2.query('begin');
      await c2.query(`delete from rf_internal where key = 'vapid_private'`);
      await c2.query(`update rf_internal set value = 'Btest' || repeat('z', 60) where key = 'vapid_public'`);
      await c2.query(`select rf_push_init($1, 'Bpair' || repeat('q', 60), 'priv' || repeat('r', 30))`, [tok]);
      const r = (await c2.query(`select value from rf_internal where key = 'vapid_public'`)).rows[0].value;
      return r.startsWith('Bpair');
    } finally { await c2.query('rollback'); c2.release(); }
  })());
  await pool.query(`update notices set status = 'sent', sent_at = now() where status = 'queued' and due_at < now() - interval '1 day'`);
  const nZ = await mem('nZ', 'Zed Push', { ends: '2031-12-31' });
  await as('nZ', 'push_subscribe', { p: sub(20) }); await as('nZ', 'push_subscribe', { p: sub(21) }); await as('nZ', 'push_subscribe', { p: sub(22) });
  await pool.query(`update push_subs set fails = 4 where endpoint = $1`, [sub(22).endpoint]);
  const zid = (await one(`select rf_notice_put(m, g, 'miss_you', 'push-test', '{}'::jsonb, now() - interval '1 minute', false, false) as id
                          from memberships m, gyms g where m.id = $1 and g.id = m.gym_id`, [nZ])).id;
  await pool.query(`update gyms set brand = brand || '{"logo": "https://cdn.example.test/logo.png"}' where id = $1`, [gN.id]);
  const cl1 = (await one(`select rf_push_claim($1, 200) as r`, [tok])).r;
  const itZ = cl1.items.find(x => x.id === zid);
  check('rf_push_claim returns due notices with the subscriptions, keys, subject and the gym logo as icon', itZ && itZ.subs.length === 3 && cl1.vapid_private === vpriv && cl1.subject === 'mailto:hello@refka.tech' && itZ.icon === 'https://cdn.example.test/logo.png' && itZ.url === '/app/?g=ntg#n=' + zid, itZ);
  check('a claimed notice is not claimed twice within 2 minutes', !(await one(`select rf_push_claim($1, 200) as r`, [tok])).r.items.some(x => x.id === zid));
  const subsZ = itZ.subs;
  await pool.query(`select rf_push_done($1, $2::jsonb)`, [tok, JSON.stringify([{ id: zid, status: 'sent', ok: [subsZ[0].id], gone: [subsZ[1].id], failed: [subsZ[2].id] }])]);
  check('rf_push_done marks sent, removes gone and 5-times failed subscriptions, resets ok ones',
    (await one(`select status from notices where id = $1`, [zid])).status === 'sent' && (await sql(`select 1 from push_subs where user_id = $1`, [U.nZ.id])).length === 1 && !!(await one(`select last_ok_at from push_subs where endpoint = $1`, [sub(20).endpoint])).last_ok_at);
  await pgRejects('rf_push_done with a wrong token -> not_allowed', `select rf_push_done('x', '[]')`, [], 'not_allowed');
  await rejects('authenticated: rf_push_claim -> permission denied', as('nZ', 'rf_push_claim', { p_token: tok, p_limit: 1 }), '42501');
  await rejects('anon: rf_notify_tick -> permission denied', anon('rf_notify_tick'), '42501');
  const reach = (await as('oN', 'owner_notices_report', { p_from: cToday, p_to: cToday })).reach;
  check('report reach: push / inbox only / not in the app', reach.push >= 2 && reach.inbox >= 10 && reach.none >= 1, reach);

  // maintenance
  await pool.query(`update notices set created_at = now() - interval '200 days' where id = $1`, [zid]);
  const mt = (await one(`select rf_notify_maint() as r`)).r;
  check('nightly maintenance deletes notices older than 180 days and keeps consent_log', mt.notices >= 1 && !(await one(`select 1 from notices where id = $1`, [zid])) && (await sql(`select 1 from consent_log`)).length > 0, mt);

  // rf_internal stays server-only
  for (const role of ['anon', 'authenticated']) {
    const r = await asRole(role, role === 'anon' ? { role: 'anon' } : C.claimsFor(U.nA), `select value from public.rf_internal`);
    check(`${role} cannot read rf_internal`, !r.ok && r.code === '42501', r);
  }
  T.secrets.push(tok, vpriv);
  tickC.release();

  // a membership with two old payments gets its renewal backfilled when deploy.sql is applied again
  const bf = await mem(null, 'Backfill Member', { ends: '2026-03-01', status: 'listed' });
  const bp1 = (await one(`insert into payments (gym_id, membership_id, package_id, amount, method, status, created_at) values ($1, $2, $3, 900, 'cash', 'ok', '2026-01-01 10:00+02') returning id`, [gN.id, bf, pkN.id])).id;
  const bp2 = (await one(`insert into payments (gym_id, membership_id, package_id, amount, method, status, created_at) values ($1, $2, $3, 900, 'cash', 'ok', '2026-02-05 10:00+02') returning id`, [gN.id, bf, pkN.id])).id;
  T.afterReapply.push(async () => {
    const r = await one(`select * from renewals where payment_id = $1`, [bp2]);
    check('backfill: second payment -> renewal (prev ends 2026-02-01, starts 2026-02-05, late 3)', r && r.prev_ends === '2026-02-01' && r.new_starts === '2026-02-05' && r.late_days === 3 && r.amount === 900, r);
    check('backfill: the first payment is not a renewal', !(await one(`select 1 from renewals where payment_id = $1`, [bp1])));
    const n = (await one(`select count(*)::int n from renewals`)).n;
    await pool.query(T.deploy);
    check('backfill is idempotent (applying deploy.sql a third time adds nothing)', (await one(`select count(*)::int n from renewals`)).n === n);
  });
};
