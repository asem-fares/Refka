// Staff clock page end to end test (/app/clock/?g=<slug>&t=<token>), English and Arabic at 390x844.
//   node app/clock/tests/e2e.js        against the local dev server (http://localhost:54321)
// Uses the seeded gym "atlas" (node dev/seed.js; RF_NOSEED=1 skips the reseed). Test hooks go straight to the dev
// database through dev/common.js: the owner sets the gym location (Ego Gym coordinates) and adds a staff row,
// the desk token is made with the same SQL the desk uses, and the 2 minute throttle is skipped by moving the last
// attendance row back in time.
// Covers: no token, sign up + sign in, location refused, clock in inside the gym (with lateness), too soon,
// clock out after the throttle, outside the gym, an expired code, a second phone (new_device flag), a member who
// is not staff, and the remembered session. Env: RF_BASE, RF_ONLY=en|ar, RF_SHOTS=<dir>, RF_DEBUG=1.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = process.env.RF_BASE || 'http://localhost:54321';
const ROOT = path.join(__dirname, '..', '..', '..');
const SHOTS = process.env.RF_SHOTS || '';
const C = require(path.join(ROOT, 'dev', 'common.js'));
const pool = C.makePool();
const PIN = '123456';
const EGO = { latitude: 30.4802591, longitude: 31.1824282, accuracy: 15 };
const NEAR = { latitude: 30.4806, longitude: 31.1828, accuracy: 25 };      // about 50 m away, still inside 120 m
const CAIRO = { latitude: 30.0444, longitude: 31.2357, accuracy: 15 };     // 50 km away
const ALLOW = /Powered by Refka|Refka|QR/g;

const must = (ok, msg) => { if (!ok) throw new Error(msg); };
async function as(email, fn, args) {
  const u = (await pool.query('select * from auth.users where email = $1', [email])).rows[0];
  if (!u) throw new Error('no user ' + email);
  return C.rpc(pool, C.claimsFor(u), fn, args);
}
// the desk's staff code for now (back = how many 30 s buckets ago)
async function token(back = 0) {
  const r = await pool.query(`select 'stf.' || b || '.' || public.rf_staff_sig(g.qr_secret, g.timezone, b) as t
    from public.gyms g, lateral (select floor(extract(epoch from clock_timestamp()) / 30)::bigint - $1 as b) x where g.slug = 'atlas'`, [back]);
  return r.rows[0].t;
}
const skipThrottle = phone => pool.query(`update public.attendance set at = at - interval '3 minutes', created_at = created_at - interval '3 minutes'
  where staff_id = (select id from public.staff where phone = $1)`, [phone]);
const lastRow = async phone => (await pool.query(`select * from public.attendance where staff_id = (select id from public.staff where phone = $1) order by at desc limit 1`, [phone])).rows[0];

async function runLang(browser, lang) {
  const log = m => console.log(`[${lang}] ${m}`);
  const local = '0107' + String(Date.now() % 1e7).padStart(7, '0').slice(0, 6) + (lang === 'en' ? '1' : '2');
  const e164 = '+2' + local;
  const known = new Set();
  let shotN = 0;
  // ---- hooks: gym location and a staff row whose shift started an hour ago (so clocking in shows lateness)
  await as('owner@atlas.test', 'owner_update_gym', { p_patch: { geo: { lat: EGO.latitude, lng: EGO.longitude, radius_m: 120 } } });
  const now = (await pool.query(`select extract(dow from (now() at time zone 'Africa/Cairo'))::int as d,
    to_char((now() at time zone 'Africa/Cairo') - interval '61 minutes', 'HH24:MI') as s, ((now() at time zone 'Africa/Cairo') - interval '61 minutes')::date <> (now() at time zone 'Africa/Cairo')::date as y`)).rows[0];
  const startsYesterday = now.y === true;      // just after midnight in Cairo: no lateness to check
  await as('owner@atlas.test', 'staff_upsert', { p_gym: 'atlas', p: { name: lang === 'en' ? 'Clock Tester' : 'تجربة الحضور', phone: e164, role_key: 'reception',
    role_label: 'Reception', role_label_ar: 'ريسبشن', shift: { days: [now.d], start: startsYesterday ? '00:00' : now.s, end: '23:59' } } });
  known.add('Reception');

  const contexts = [];
  async function open(opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: lang === 'ar' ? 'ar-EG' : 'en-US', timezoneId: 'America/Los_Angeles', ...opts });
    if (BASE !== 'http://localhost:54321') await ctx.route('http://localhost:54321/**', r => r.continue({ url: r.request().url().replace('http://localhost:54321', BASE) }));
    contexts.push(ctx);
    await ctx.addInitScript(l => { try { if (!localStorage.getItem('rf_lang')) localStorage.setItem('rf_lang', l); } catch (e) { /* ignore */ } }, lang);
    const page = await ctx.newPage();
    const problems = []; let allowHttp = false;
    page.on('pageerror', e => problems.push('page error: ' + e.message));
    page.on('response', async r => { if (r.status() >= 400 && !allowHttp && !/favicon/.test(r.url())) problems.push(`http ${r.status()} ${r.url().replace(BASE, '')}`); });
    page.on('console', m => { if (m.type() === 'error' && !(allowHttp && /Failed to load resource/.test(m.text()))) problems.push('console error: ' + m.text()); });
    const P = { ctx, page, problems };
    P.expectFail = async fn => { allowHttp = true; try { await fn(); await page.waitForTimeout(150); } finally { allowHttp = false; } };
    P.go = async t => { await page.goto(BASE + '/app/clock/?g=atlas' + (t ? '&t=' + encodeURIComponent(t) : '')); };
    P.screen = async (name, sel) => { await page.waitForSelector(`main[data-screen="${name}"]` + (sel ? ' ' + sel : ''), { timeout: 15000 }); await page.waitForTimeout(120); await check(P, name); };
    P.err = async code => { await P.screen('ck-bad'); const c = await page.getAttribute('#ckerr', 'data-code'); must(c === code, `expected error ${code}, got ${c}`); };
    P.shot = async n => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `clock-${lang}-${String(++shotN).padStart(2, '0')}-${n}.png`) }); };
    return P;
  }
  async function check(P, name) {
    const r = await P.page.evaluate(() => {
      const vw = innerWidth, out = [], small = [];
      for (const el of document.querySelectorAll('#root *')) { const b = el.getBoundingClientRect(); if (b.width && b.height && (b.right > vw + 1 || b.left < -1)) out.push(el.tagName + '.' + el.className); }
      for (const el of document.querySelectorAll('#root button, #root a, #root input')) { const b = el.getBoundingClientRect(); if (b.width && b.height && (b.height < 43.5 || b.width < 43.5)) small.push((el.id || el.className) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height)); }
      const c = document.getElementById('root').cloneNode(true);
      const attrs = []; c.querySelectorAll('[aria-label],[placeholder]').forEach(x => attrs.push(x.getAttribute('aria-label') || x.getAttribute('placeholder')));
      c.querySelectorAll('input,.ltr,[lang],svg,script,style').forEach(x => x.remove());
      return { over: document.documentElement.scrollWidth - vw, out, small, text: c.textContent + ' ' + attrs.join(' '), dir: document.documentElement.dir, lang: document.documentElement.lang };
    });
    const m = (ok, msg) => must(ok, `${name}: ${msg}`);
    m(r.lang === lang && r.dir === (lang === 'ar' ? 'rtl' : 'ltr'), `wrong lang/dir ${r.lang}/${r.dir}`);
    m(r.over <= 0, `horizontal overflow ${r.over}px`);
    m(!r.out.length, 'outside the screen: ' + r.out.slice(0, 3).join(' | '));
    m(!r.small.length, 'tap targets under 44px: ' + r.small.slice(0, 3).join(' | '));
    let text = r.text; for (const k of known) text = text.split(k).join(' ');
    text = text.replace(ALLOW, ' ');
    const leak = lang === 'ar' ? text.match(/[A-Za-z]{2,}[A-Za-z ]*/) : text.match(/[؀-ۿ]+[؀-ۿ ]*/);
    m(!leak, `other language leaking: "${leak && leak[0]}"`);
    m(!/[—–]/.test(text), 'dash in copy');
    m(!P.problems.length, P.problems.join(' ; '));
    await P.shot(name);
  }

  try {
    // 1. opened without a code: explains how to get here
    const A = await open();
    await A.go(null); await A.screen('ck-bad', '#ckresult');
    log('no token: scan the desk code');

    // 2. first time: no account -> create it; location not allowed yet -> clear "location is off"
    await A.go(await token()); await A.screen('ck-auth');
    await A.page.fill('input[name="phone"]', local); await A.page.fill('input[name="pin"]', PIN);
    await A.expectFail(async () => { await A.page.click('form button[type="submit"]'); await A.page.waitForSelector('#noacc'); });
    await check(A, 'ck-auth-noacc');
    await A.page.click('#noacc .btn'); await A.page.fill('input[name="pin2"]', PIN); await A.page.click('form button[type="submit"]');
    await A.screen('ck-loc');
    await A.page.click('#ckgo');
    await A.err('loc_off'); must(await A.page.locator('#ckretry').count() === 1, 'location off has no retry');
    log('signed up, location refused -> "location is off"');

    // 3. allow location inside the gym: clocked in, with lateness against the shift
    await A.ctx.grantPermissions(['geolocation'], { origin: BASE });
    await A.ctx.setGeolocation(EGO);
    await A.page.click('#ckretry'); await A.screen('ck-loc');
    // the code on the screen may have rotated while we read the error: scan a fresh one
    await A.go(await token()); await A.screen('ck-ok', '#cktime');
    const r1 = await lastRow(e164);
    must(r1 && r1.kind === 'in' && r1.via === 'qr' && !r1.flags.includes('new_device'), 'clock in not stored: ' + JSON.stringify(r1 && { kind: r1.kind, flags: r1.flags }));
    must(Math.abs(r1.lat - EGO.latitude) < 1e-6 && r1.device_id && r1.device_id.length >= 16, 'location or device id not stored');
    const shown = (await A.page.textContent('#cktime')).trim();
    // v1.3: the time is the gym's clock (its time zone), not this phone's (the browser here runs on Los Angeles time)
    const gtz = (await pool.query(`select timezone from gyms where slug = 'atlas'`)).rows[0].timezone;
    const at = new Date(r1.at), want = new Intl.DateTimeFormat('en-GB', { timeZone: gtz, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
    must(shown === want, `time shown ${shown} is not the server time in the gym's zone (${want} ${gtz})`);
    if (!startsYesterday) { await A.page.waitForSelector('#cklate'); must(/(6[0-3])/.test(await A.page.textContent('#cklate')), 'lateness should be about 61 minutes'); }
    must(!/\bt=/.test(await A.page.evaluate(() => location.search)), 'the code stays in the address bar after clocking');
    log('clocked in at the gym ' + shown + (startsYesterday ? '' : ', late shown'));

    // 4. scanning again at once: too soon (2 minute throttle)
    await A.expectFail(async () => { await A.go(await token()); await A.err('too_soon'); });
    log('second scan within 2 minutes -> too soon');

    // 5. after the throttle (hook): the next scan clocks out; the session was remembered (no sign in)
    await skipThrottle(e164);
    await A.ctx.setGeolocation(NEAR);
    await A.go(await token()); await A.screen('ck-out', '#cktime');
    must((await lastRow(e164)).kind === 'out', 'second clock should be out');
    log('after the throttle -> clocked out, session remembered');

    // 6. outside the gym
    await skipThrottle(e164);
    await A.ctx.setGeolocation(CAIRO);
    await A.expectFail(async () => { await A.go(await token()); await A.err('far_away'); });
    must((await lastRow(e164)).kind === 'out', 'a far scan must not write attendance');
    log('outside the gym -> not at the gym');

    // 7. an expired code (a photo of the screen sent to someone at home)
    await A.ctx.setGeolocation(EGO);
    await A.expectFail(async () => { await A.go(await token(4)); await A.err('bad_token'); });
    must(await A.page.locator('main[data-screen="ck-bad"] .note').count() >= 1, 'expired code should say scan again');
    log('expired code -> scan again');

    // 8. a different phone (another device id): clocks, but flagged new_device for the owner
    await A.page.evaluate(() => localStorage.setItem('rf_device_id', 'another-phone-0001'));
    await A.go(await token()); await A.screen('ck-ok', '#cktime');
    must((await A.page.getAttribute('#ckflags', 'data-flags')).includes('new_device'), 'new device not flagged on screen');
    const r8 = await lastRow(e164);
    must(r8.kind === 'in' && r8.flags.includes('new_device') && r8.device_id === 'another-phone-0001', 'new device not flagged in the database');
    log('another phone -> clocked in, flagged new device');

    // 9. language switch on the result screen, then back
    await A.page.click('.langb'); await A.page.waitForFunction(l => document.documentElement.lang === l, lang === 'ar' ? 'en' : 'ar');
    await A.page.click('.langb'); await A.page.waitForFunction(l => document.documentElement.lang === l, lang);
    await check(A, 'ck-ok-lang');

    // 10. a member who is not on the team
    const B = await open({ permissions: ['geolocation'], geolocation: EGO });
    await B.go(await token()); await B.screen('ck-auth');
    await B.page.fill('input[name="phone"]', '01000000002'); await B.page.fill('input[name="pin"]', PIN);
    await B.expectFail(async () => { await B.page.click('form button[type="submit"]'); await B.err('not_staff'); });
    must(await B.page.locator('#ckother').count() === 1, 'not staff should offer another number');
    await B.page.click('#ckother'); await B.screen('ck-auth');
    log('member who is not staff -> not on the team list');
    log('PASS');
  } finally {
    for (const c of contexts) await c.close().catch(() => {});
  }
}

(async () => {
  if (!process.env.RF_NOSEED) execFileSync('node', [path.join(ROOT, 'dev', 'seed.js')], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  let failed = false;
  for (const lang of ['en', 'ar']) {
    if (process.env.RF_ONLY && process.env.RF_ONLY !== lang) continue;
    try { await runLang(browser, lang); } catch (e) { failed = true; console.error(`[${lang}] FAIL: ${e.message.split('\n')[0]}`); if (process.env.RF_DEBUG) console.error(e.stack); }
  }
  await browser.close(); await pool.end();
  console.log(failed ? 'CLOCK E2E FAILED' : `CLOCK E2E PASSED (en + ar, 390x844, ${BASE})`);
  process.exit(failed ? 1 : 0);
})();
