// Unit test: the desk's offline code checks (js/codes.js, WebCrypto) give exactly what the SQL functions give.
//   node app/desk/tests/codes.test.js        (needs the local Postgres with migrations 0006+ and 0015+, see dev/db.sh)
// Compares rf_day_key, rf_qr2_sig, rf_qr2_code, rf_qr2_token, rf_staff_sig and rf_bucket_day for many inputs,
// then checks that tokens and codes made by SQL are accepted by the desk and that tampered ones are refused.
// v1.3: day keys follow the gym's time zone. Every check runs for a gym in Cairo, New York and Tokyo, and the day of
// a bucket must move with the zone (the same moment is a different calendar day in New York and in Tokyo).
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const C = require(path.join(__dirname, '../../../dev/common.js'));

(async () => {
  const codes = await import(pathToFileURL(path.join(__dirname, '../js/codes.js')).href);
  const pool = C.makePool();
  const q = async (sql, args) => (await pool.query(sql, args)).rows[0].v;
  let n = 0;
  const eq = (a, b, what) => { n++; if (a !== b) throw new Error(`${what}: desk ${a} != sql ${b}`); };
  try {
    const have = await q(`select count(*)::int as v from pg_proc where proname in ('rf_day_key','rf_qr2_sig','rf_qr2_code','rf_staff_sig','rf_qr2_token','rf_bucket_day')`);
    if (have < 6) { console.log('SKIP: SQL functions of v1.1 are not in the database yet'); return; }

    const secrets = ['s3cr3t', 'Ego-gym-secret-' + 'x'.repeat(40), 'عربي-secret', require('crypto').randomBytes(24).toString('hex')];
    const days = ['2026-11-30', '2026-12-01', '2027-03-28', '2026-10-30'];
    const ids = ['3f2504e0-4f89-41d3-9a0c-0305e82c3301', require('crypto').randomUUID(), require('crypto').randomUUID()];
    const now = Date.now();
    for (const sec of secrets) for (const day of days) {
      const key = await q(`select public.rf_day_key($1, $2::date) as v`, [sec, day]);
      // the desk never sees qr_secret; it gets day keys. Recompute the key the same way to prove the formula.
      const { createHmac } = require('crypto');
      eq(createHmac('sha256', Buffer.from(sec, 'utf8')).update('day:' + day).digest('hex'), key, 'day key formula');
      for (const id of ids) for (const b of [Math.floor(now / 60000), Math.floor(now / 60000) - 1, 29400000, 0]) {
        const sig = await q(`select public.rf_qr2_sig($1, $2::uuid, $3::bigint) as v`, [key, id, b]);
        eq(await codes.memberSig(key, id, b), sig, 'member sig');
        eq(codes.codeFromSig(sig), await q(`select public.rf_qr2_code($1) as v`, [sig]), 'short code');
      }
    }
    const ZONES = ['Africa/Cairo', 'America/New_York', 'Asia/Tokyo'];
    // bucket day in the gym's zone, across DST changes and midnight (Cairo, New York and Tokyo)
    const edges = [Date.UTC(2026, 10, 29, 21, 59, 30), Date.UTC(2026, 10, 29, 22, 0, 30), Date.UTC(2026, 3, 24, 21, 30), Date.UTC(2026, 9, 29, 21, 30),
      Date.UTC(2026, 10, 30, 4, 59, 30), Date.UTC(2026, 10, 30, 5, 0, 30), Date.UTC(2026, 2, 8, 6, 59), Date.UTC(2026, 2, 8, 7, 1), Date.UTC(2026, 10, 1, 5, 30),
      Date.UTC(2026, 10, 29, 14, 59, 30), Date.UTC(2026, 10, 29, 15, 0, 30), now];
    for (const tz of ZONES) for (const ms of edges) {
      for (const sec of [60, 30]) {
        const b = Math.floor(ms / 1000 / sec);
        const d = await q(`select public.rf_bucket_day($1, $2::bigint)::text as v`, [tz, b * sec]);
        eq(codes.gymDay(b * sec * 1000, tz), d, 'bucket day ' + tz + ' ' + new Date(ms).toISOString());
      }
    }
    // the day moves with the zone: 2026-11-30 03:00 UTC is still the 29th in New York, already the 30th in Tokyo and Cairo
    const probe = Date.UTC(2026, 10, 30, 3, 0);
    eq(codes.gymDay(probe, 'America/New_York'), '2026-11-29', 'New York day'); eq(codes.gymDay(probe, 'Asia/Tokyo'), '2026-11-30', 'Tokyo day');
    eq(codes.gymDay(probe, 'Africa/Cairo'), '2026-11-30', 'Cairo day');
    // and the default zone is the one the desk was told (setZone), not Cairo
    codes.setZone('America/New_York'); eq(codes.gymDay(probe), '2026-11-29', 'default zone follows setZone'); codes.setZone('Africa/Cairo');

    // full tokens from SQL accepted offline; staff tokens equal; in every zone
    const sec = secrets[1], id = ids[1];
    for (const tz of ZONES) {
      const dayKeys = [];
      for (const off of [-1, 0, 1]) {
        const day = codes.gymDay(now + off * 864e5, tz);
        dayKeys.push({ day, key: await q(`select public.rf_day_key($1, $2::date) as v`, [sec, day]) });
      }
      const b60 = codes.bucket60(now);
      const tok = await q(`select public.rf_qr2_token($1, $2, $3::uuid, $4::bigint) as v`, [sec, tz, id, b60]);
      let r = await codes.checkMemberToken(tok, dayKeys, now, tz); n++;
      if (!r.ok || r.membership_id !== id) throw new Error(tz + ': SQL token refused by the desk: ' + JSON.stringify(r));
      r = await codes.checkMemberToken(tok, dayKeys, now + 60000, tz); n++;
      if (!r.ok) throw new Error(tz + ': token of the previous minute must be accepted');
      r = await codes.checkMemberToken(tok, dayKeys, now + 120000, tz); n++;
      if (r.ok || r.why !== 'old') throw new Error(tz + ': token two minutes old must be refused as old');
      const bad = tok.slice(0, -1) + (tok.endsWith('0') ? '1' : '0');
      r = await codes.checkMemberToken(bad, dayKeys, now, tz); n++;
      if (r.ok || r.why !== 'sig') throw new Error(tz + ': tampered token must be refused');
      r = await codes.checkMemberToken(tok, [], now, tz); n++;
      if (r.ok || r.why !== 'nokey') throw new Error(tz + ': no day key must say nokey');
      const today = dayKeys[1];
      const sigNow = await q(`select public.rf_qr2_sig($1, $2::uuid, $3::bigint) as v`, [today.key, id, b60]);
      const code = await q(`select public.rf_qr2_code($1) as v`, [sigNow]);
      const members = [{ id: ids[0] }, { id }, { id: ids[2] }];
      r = await codes.findByCode(code, members, dayKeys, now, tz); n++;
      if (!(r.ok && r.membership_id === id) && r.why !== 'many') throw new Error(tz + ': SQL code not found by the desk: ' + JSON.stringify(r));
      const b30 = codes.bucket30(now);
      const st = await codes.staffToken(dayKeys, now, tz);
      eq(st.token, 'stf.' + b30 + '.' + await q(`select public.rf_staff_sig($1, $2, $3::bigint) as v`, [sec, tz, b30]), tz + ' staff token');
    }
    // a key of the wrong zone's day is not used: a New York desk holding only Tokyo's "today" key must say nokey near midnight
    const nyNight = Date.UTC(2026, 10, 30, 3, 0), tokyoDay = codes.gymDay(nyNight, 'Asia/Tokyo');
    const onlyTokyo = [{ day: tokyoDay, key: await q(`select public.rf_day_key($1, $2::date) as v`, [sec, tokyoDay]) }];
    const r2 = await codes.checkMemberToken('rf2.' + id + '.' + codes.bucket60(nyNight) + '.' + '0'.repeat(32), onlyTokyo, nyNight, 'America/New_York'); n++;
    if (r2.ok || r2.why !== 'nokey') throw new Error('New York desk must not use the Tokyo day key: ' + JSON.stringify(r2));
    console.log(`codes.test: ${n} checks passed (desk WebCrypto == SQL; Cairo, New York, Tokyo)`);
  } finally { await pool.end(); }
})().catch(e => { console.error('codes.test FAILED:', e.message); process.exit(1); });
