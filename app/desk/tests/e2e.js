// Reception desk end to end test, 1366x768, in Arabic and in English, against the local dev server.
//   node app/desk/tests/e2e.js                      (server on http://localhost:54321 with the v1.1 functions)
//   RF_BASE=http://localhost:54377 node app/desk/tests/e2e.js   another server: API calls to :54321 are routed there
//   RF_ONLY=en|ar  one language     RF_SHOTS=<dir>  screenshots
// Each language builds its own fresh gym through the real auth + RPCs (tests/fixtures.js), then drives the desk:
// sign in as reception; check in by member number, by 6 digit code (member_home as that member) and by scanning a QR
// through a fake camera (the real jsQR loop reads a canvas stream); goes OFFLINE (3 check-ins, a cash renewal, an
// expense), reloads offline (service worker), goes online and proves one server row per op, resends the same ops
// (idempotent), closes the day, checks the rotating staff code (decoded with jsQR and accepted by staff_clock),
// marks the cleaner in and out, proves a staff member with a login cannot be marked, and survives an expired
// session (refresh) and a dead session (sign in again, queue kept). No console errors, no page errors, no sideways overflow.
const { chromium } = require('playwright');
const path = require('path');
const { build, PIN } = require('./fixtures.js');

const BASE = (process.env.RF_BASE || 'http://localhost:54321').replace(/\/$/, '');
const API_IN_PAGE = 'http://localhost:54321';   // what app/config.js uses on localhost
const SHOTS = process.env.RF_SHOTS || '';
const ONLY = process.env.RF_ONLY || '';

async function runLang(browser, lang) {
  const log = m => console.log(`[${lang}] ${m}`);
  const F = await build(BASE, lang);
  const { c } = F;
  log(`gym ${F.slug}: members ${Object.values(F.m).map(x => x.key + '#' + x.no).join(' ')}`);

  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: lang === 'ar' ? 'ar-EG' : 'en-US', timezoneId: 'Africa/Cairo' });
  if (BASE !== API_IN_PAGE) await ctx.route(API_IN_PAGE + '/**', r => r.continue({ url: r.request().url().replace(API_IN_PAGE, BASE) }));
  const page = await ctx.newPage();
  const problems = []; let offline = false, allowAuthFail = false;
  page.on('pageerror', e => problems.push('page error: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const tx = m.text();
    // While the test cuts the internet, the browser logs the refused requests (pings, sync). That is the point.
    if (offline && /ERR_INTERNET_DISCONNECTED|Failed to fetch|Failed to load resource/.test(tx)) return;
    // The dead-session step breaks the refresh token on purpose: the browser logs the refused refresh and supabase-js
    // logs its own AuthApiError from the auto refresh tick. Allowed only inside that step.
    if (allowAuthFail && (/Failed to load resource: the server responded with a status of 400/.test(tx) || /AuthApiError: Invalid Refresh Token/.test(tx))) return;
    problems.push('console error: ' + tx);
  });
  const must = (ok, msg) => { if (!ok) throw new Error(`[${lang}] ${msg}`); };
  const waitFor = async (fn, what, ms = 20000) => {
    const end = Date.now() + ms; let last;
    while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await page.waitForTimeout(150); }
    const dbg = await page.evaluate(() => { const D = window.__desk && window.__desk.D; return D && { net: D.net, auth: D.auth, syncing: D.syncing, ops: D.ops.map(o => [o.kind, o.status, o.code, o.tries, o.hold_until > Date.now()]) }; }).catch(e => e.message);
    throw new Error(`[${lang}] timed out: ${what} (last: ${JSON.stringify(last)}, status ${JSON.stringify(await status().catch(() => null))}, desk ${JSON.stringify(dbg)})`);
  };
  const status = () => page.evaluate(() => { const s = document.getElementById('status'); return s ? { st: s.dataset.state, n: +s.dataset.waiting, text: s.textContent } : null; });
  const waitStatus = (st, n, ms) => waitFor(async () => { const s = await status(); return s && s.st === st && (n == null || s.n === n) && s; }, `status ${st} ${n}`, ms);
  let shot = 0;
  const snap = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${lang}-${String(++shot).padStart(2, '0')}-${name}.png`) }); };
  async function check(name) {
    const r = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth, out = [];
      if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls sideways: ' + document.documentElement.scrollWidth);
      const scroller = el => { for (let p = el.parentElement; p; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return p !== document.body && p !== document.documentElement; } return false; };
      for (const el of document.querySelectorAll('#app *, #layer *, #toasts *')) {
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height || scroller(el)) continue;
        if (b.right > vw + 1 || b.left < -1) { out.push(el.tagName + '.' + el.className + ' ' + Math.round(b.left) + '..' + Math.round(b.right)); if (out.length > 4) break; }
      }
      return out;
    });
    must(!r.length, `${name}: overflow ${r.join(' | ')}`);
    await snap(name);
  }
  // run a UI action that adds one op, then wait until the server has answered it
  const sent = async fn => {
    const n0 = await page.evaluate(() => window.__desk.D.ops.length);
    await fn();
    await waitFor(() => page.evaluate(n => window.__desk.D.ops.length > n, n0), 'op added');
    await waitFor(() => page.evaluate(() => window.__desk.D.ops.every(o => o.status !== 'queued')), 'op sent', 25000);
  };
  const scan = async v => { await page.fill('#scan', String(v)); await page.press('#scan', 'Enter'); };
  const resultFor = (id, kind) => page.waitForSelector(`#result .rcard[data-member="${id}"][data-result="${kind}"]`, { timeout: 8000 });
  const nav = async r => { await page.click(`[data-nav="${r}"]`); await page.waitForSelector(`main[data-screen="${r}"]`); await page.waitForTimeout(150); };
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  const ownerMoney = () => c.rpc(F.owner, 'owner_money', { p_gym: F.gym.id, p_from: today, p_to: today });
  const checkinsToday = async () => (await c.rpc(F.owner, 'owner_home', { p_gym: F.gym.id })).stats.checkins_today;

  // ---------------------------------------------------------------- sign in
  await page.goto(BASE + '/app/desk/');
  await page.waitForSelector('main[data-screen="signin"]');
  must(await page.evaluate(() => document.documentElement.dir) === (lang === 'ar' ? 'rtl' : 'ltr'), 'language follows the browser');
  await check('signin');
  await page.fill('input[name=phone]', F.recPhone);
  await page.fill('input[name=pin]', PIN);
  await page.click('[data-act=signin]');
  await page.waitForSelector('main[data-screen="checkin"]', { timeout: 15000 });
  await waitStatus('online', 0);
  must(await page.evaluate(() => document.activeElement && document.activeElement.id === 'scan'), 'scan box has focus');
  await waitFor(() => page.evaluate(async () => { const r = await navigator.serviceWorker.ready; const k = await caches.keys(); return !!r.active && k.some(x => x.startsWith('refka-desk-')); }), 'service worker ready');
  log('signed in as reception, service worker active');
  await check('checkin');

  // ---------------------------------------------------------------- online check-ins
  await scan(F.m.X.no);
  await resultFor(F.m.X.id, 'ok');
  log('check-in by member number');
  const home = await c.rpc(F.m.A.token, 'member_home', { p_gym: F.slug });
  must(home.qr && /^\d{6}$/.test(home.qr.code), 'member_home gives a 6 digit code');
  await scan(home.qr.code);
  await resultFor(F.m.A.id, 'ok');
  log('check-in by 6 digit code ' + home.qr.code);
  // QR through the camera button: a canvas stream stands in for the webcam, the real jsQR loop decodes it.
  const homeB = await c.rpc(F.m.B.token, 'member_home', { p_gym: F.slug });
  await page.evaluate(tok => {
    const q = window.qrcode(0, 'M'); q.addData(tok); q.make();
    const n = q.getModuleCount(), sc = 8, pad = 32, W = n * sc + pad * 2;
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const g = cv.getContext('2d');
    const draw = () => { g.fillStyle = '#777'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#fff'; const x0 = (640 - W) / 2, y0 = (480 - W) / 2; g.fillRect(x0, y0, W, W); g.fillStyle = '#000';
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect(x0 + pad + x * sc, y0 + pad + y * sc, sc, sc); };
    draw(); setInterval(draw, 100);
    window.__deskFakeCamera = async () => cv.captureStream(10);
  }, homeB.qr.token);
  await page.click('[data-act=camera]');
  await resultFor(F.m.B.id, 'ok');
  log('check-in by scanning a QR with the camera (jsQR)');
  await waitStatus('online', 0, 20000);
  must(await checkinsToday() === 3, 'server has 3 check-ins');
  // the same member again: told, nothing queued
  await scan(F.m.X.no);
  await resultFor(F.m.X.id, 'warn');
  must((await status()).n === 0, 'a repeat check-in is not queued');

  // ---------------------------------------------------------------- offline
  offline = true;
  await ctx.setOffline(true);
  await waitStatus('offline');
  log('offline');
  await scan(F.m.C.no); await resultFor(F.m.C.id, 'ok');
  await scan(F.m.D.no); await resultFor(F.m.D.id, 'ok');
  await scan(F.m.E.no); await resultFor(F.m.E.id, 'bad');
  must(await page.isVisible('#result [data-act=renew].danger-solid'), 'expired member shows Renew now');
  await check('offline-expired');
  await page.click('#result [data-act=renew]');
  await page.waitForSelector('[data-sheet=renew]');
  must(await page.inputValue('#amount') === '500', 'amount prefilled from the package');
  must(await page.getAttribute('[data-seg=method] [data-v=cash]', 'aria-checked') === 'true', 'cash is the default');
  await check('renew-sheet');
  await page.click('[data-act=confirm-renew]');
  await page.waitForSelector('[data-sheet=renew]', { state: 'detached' });
  await nav('money');
  await page.click('[data-act=add-expense]');
  await page.waitForSelector('[data-sheet=expense]');
  await page.fill('[data-sheet=expense] input[name=amount]', '150');
  await page.click('[data-sheet=expense] [data-seg=category] [data-v=cleaning]');
  await check('expense-sheet');
  await page.click('[data-act=save-money]');
  await page.waitForSelector('[data-sheet=expense]', { state: 'detached' });
  const OPS = 5;   // 3 check-ins + 1 renewal + 1 expense
  const st = await waitStatus('offline', OPS, 15000);
  if (lang === 'en') must(st.text.includes(`${OPS} actions waiting`), `pill says "${OPS} actions waiting": ${st.text}`);
  else must(st.text.includes(`${OPS} عمليات مستنية`), 'pill says the count in Arabic: ' + st.text);
  must(await page.$$eval('#money-list tr[data-op] .pill.todo', x => x.length) === 2, 'money list shows 2 waiting rows');
  await check('money-offline');
  log(`${OPS} actions waiting offline`);

  // reload with no internet: the service worker serves the desk, IndexedDB still has the queue
  await page.reload();
  await page.waitForSelector('main[data-screen="money"]', { timeout: 15000 });
  await waitStatus('offline', OPS);
  await nav('checkin');
  must(await page.$$eval('#today li[data-op]', x => x.length) >= 3, 'today list survived the reload');
  log('reloaded offline: served by the service worker, queue intact');
  await check('reloaded-offline');

  // ---------------------------------------------------------------- back online
  await ctx.setOffline(false);
  offline = false;
  await waitStatus('online', 0, 45000);
  log('back online: queue sent');
  let mo = await ownerMoney();
  const renewRows = mo.rows.filter(r => r.membership_id === F.m.E.id && r.dir === 'in');
  const outRows = mo.rows.filter(r => r.dir === 'out' && r.category === 'cleaning');
  must(renewRows.length === 1 && renewRows[0].amount === 500 && renewRows[0].method === 'cash', 'exactly one renewal money row: ' + JSON.stringify(renewRows));
  must(outRows.length === 1 && outRows[0].amount === 150, 'exactly one expense row');
  must(await checkinsToday() === 6, 'server has 6 check-ins (3 online + 3 offline)');
  const mem = await c.rpc(F.owner, 'owner_members', { p_q: '' });
  for (const k of ['C', 'D', 'E']) must(mem.find(x => x.id === F.m[k].id).last_checkin, `last_checkin of ${k}`);
  const eRow = mem.find(x => x.id === F.m.E.id);
  must(eRow.ends > today, 'renewal moved the end date: ' + eRow.ends);
  // resend every op this desk sent: all answered as replays, nothing doubles
  const replay = await page.evaluate(async () => {
    const { D } = window.__desk;
    const ops = D.ops.filter(o => o.status === 'done').map(o => ({ op_id: o.op_id, kind: o.kind, at: o.at, data: o.args }));
    const r = await window.rf.rpc('desk_sync', { p_gym: D.gym.id, p_ops: ops });
    return { n: ops.length, res: r.results };
  });
  must(replay.n >= 8 && replay.res.every(r => r.ok && r.replayed), 'resent ops are replays: ' + JSON.stringify(replay.res.filter(r => !r.replayed)));
  mo = await ownerMoney();
  must(mo.rows.filter(r => r.membership_id === F.m.E.id && r.dir === 'in').length === 1 && mo.rows.filter(r => r.dir === 'out').length === 1, 'still one row per op after resending');
  must(await checkinsToday() === 6, 'still 6 check-ins after resending');
  log(`resent ${replay.n} ops: all replays, no duplicates`);

  // ---------------------------------------------------------------- close the day
  await nav('money');
  await waitFor(() => page.$$eval('#money-list tr[data-op] .pill.todo', x => x.length === 0), 'money rows synced');
  await page.click('[data-act=close-day]');
  await page.waitForSelector('[data-sheet=close-day]');
  const expected = Number((await page.textContent('#cd-expected')).replace(/[^\d-]/g, ''));
  must(expected === 350, 'expected cash = 500 cash renewal - 150 expense: ' + expected);
  await page.fill('[data-sheet=close-day] input[name=counted]', '340');
  await waitFor(() => page.$eval('#cd-diff', e => e.textContent.length > 0), 'difference shown');
  await check('close-day');
  await page.click('[data-act=confirm-close]');
  await page.waitForSelector('#receipt');
  await check('day-summary');
  await page.click('[data-sheet=summary] [data-act=done]');
  await waitFor(() => page.evaluate(() => window.__desk.D.ops.every(o => o.status !== 'queued')), 'close sent', 25000);
  mo = await ownerMoney();
  const close = (mo.closes || [])[0];
  must(close && close.counted_cash === 340 && close.expected_cash === 350, 'day close stored: ' + JSON.stringify(mo.closes));
  log('closed the day: expected 350, counted 340');

  // ---------------------------------------------------------------- staff code
  await nav('staff');
  await page.waitForSelector('#staff-qr[data-token^="stf."]');
  await check('staff-code');
  const decoded = await page.evaluate(async () => {
    const svg = document.querySelector('#staff-qr svg');
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode();
    const cv = document.createElement('canvas'); cv.width = 400; cv.height = 400;
    const g = cv.getContext('2d'); g.drawImage(img, 0, 0, 400, 400);
    const d = g.getImageData(0, 0, 400, 400);
    const r = window.jsQR(d.data, 400, 400);
    return { data: r && r.data, url: document.getElementById('staff-qr').dataset.url, token: document.getElementById('staff-qr').dataset.token };
  });
  must(decoded.data === decoded.url && decoded.url === `${BASE}/app/clock/?g=${F.slug}&t=${encodeURIComponent(decoded.token)}`, 'QR encodes the clock link: ' + JSON.stringify(decoded));
  must(await page.isVisible('#sc-explain'), 'explains that staff scan with their own phone');
  const clocked = await c.rpc(F.trainerToken, 'staff_clock', { p_gym: F.slug, p_token: decoded.token, p_lat: 30.48026, p_lng: 31.18243, p_accuracy: 15, p_device_id: 'desk-e2e-' + lang + '-phone' });
  must(clocked.kind === 'in', 'staff_clock accepts the desk token');
  log('staff code decodes to the clock link and staff_clock accepts its token');
  const firstTok = decoded.token;
  await waitFor(() => page.$eval('#staff-qr', (e, t0) => e.dataset.token !== t0 && e.dataset.token.startsWith('stf.'), firstTok), 'staff code rotates', 35000);
  log('staff code rotated');
  await page.evaluate(() => window.__desk.refreshSnapshot());
  await page.waitForSelector(`#in-now li[data-staff="${F.trainer.id}"]`);
  // cleaner: one tap in and out; the trainer (own login) has no button and the server refuses a desk mark
  must(!(await page.$(`#cleaners li[data-staff="${F.trainer.id}"]`)), 'staff with a login are not in the desk list');
  await sent(() => page.click(`#cleaners li[data-staff="${F.cleaner.id}"] [data-act=mark-in]`));
  let att = await c.rpc(F.owner, 'attendance_today', { p_gym: F.gym.id });
  must(att.find(a => a.staff_id === F.cleaner.id).in_now === true, 'cleaner marked in on the server');
  await page.waitForSelector(`#cleaners li[data-staff="${F.cleaner.id}"] [data-act=mark-out]`);
  await check('cleaner-in');
  await sent(() => page.click(`#cleaners li[data-staff="${F.cleaner.id}"] [data-act=mark-out]`));
  att = await c.rpc(F.owner, 'attendance_today', { p_gym: F.gym.id });
  must(att.find(a => a.staff_id === F.cleaner.id).in_now === false, 'cleaner marked out on the server');
  const refused = await page.evaluate(async ([gym, sid]) => (await window.rf.rpc('desk_sync', { p_gym: gym, p_ops: [{ op_id: crypto.randomUUID(), kind: 'staff_mark', at: new Date().toISOString(), data: { staff_id: sid, kind: 'in' } }] })).results[0], [F.gym.id, F.trainer.id]);
  must(!refused.ok && refused.code === 'not_allowed', 'desk cannot mark staff with a login: ' + JSON.stringify(refused));
  log('cleaner marked in and out; trainer cannot be marked from the desk');

  // ---------------------------------------------------------------- v1.2: Smart Manager parity
  const dm = id => c.rpc(F.owner, 'desk_member', { p_gym: F.gym.id, p_membership_id: id });
  const sentOps = async n => waitFor(() => page.evaluate(k => { const q = window.__desk.D.ops; return q.length >= k && q.every(o => o.status !== 'queued'); }, n), 'ops sent', 25000);
  const opCount = () => page.evaluate(() => window.__desk.D.ops.length);
  await nav('checkin');
  // card code typed by the USB scanner + Enter
  await scan(F.m.G.card);
  await resultFor(F.m.G.id, 'ok');
  for (const f of ['package', 'starts', 'ends', 'visits', 'guests', 'balance', 'freeze', 'pt']) must(await page.$(`#result [data-fact="${f}"]`), 'card fact ' + f);
  await check('card-scan');
  log('check-in by card code with the full card');
  // renew G to the 12 visits package with a discount and half paid: the rest becomes an installment
  let n0 = await opCount();
  await page.click('#result [data-act=renew]');
  await page.waitForSelector('[data-sheet=renew]');
  if (await page.$('[data-sheet=renew] [data-seg=category-filter]')) await page.click('[data-sheet=renew] [data-seg=category-filter] button[data-v=""]');
  await page.click(`[data-sheet=renew] [data-seg=package] [data-v="${F.pkW.id}"]`);
  await page.fill('[data-sheet=renew] input[name=discount]', '50');
  must(await page.inputValue('#amount') === '400', 'amount follows the discount');
  await page.fill('#amount', '200');
  await page.waitForSelector('[data-sheet=renew] input[name=due_date]:visible');
  must((await page.textContent('#paysum')).includes('200'), 'rest shown as installment');
  await check('renew-installment');
  await page.click('[data-act=confirm-renew]');
  await sentOps(n0 + 1);
  let g = await dm(F.m.G.id);
  must(g.balance_due === 200 && g.visits_left === 12 && g.installments.length === 1, 'renewal with discount and installment: ' + JSON.stringify({ b: g.balance_due, v: g.visits_left, i: g.installments.length }));
  await page.waitForSelector('#result .rcard.member .owe');
  log('renewal with discount 50 and 200 left as an installment');
  // pay the balance
  await page.evaluate(() => window.__desk.refreshSnapshot());
  await page.click('#result [data-act=pay-balance]');
  await page.waitForSelector('[data-sheet=pay-balance] #amount');
  must(await page.inputValue('#amount') === '200', 'balance prefilled');
  n0 = await opCount();
  await page.click('[data-act=confirm-pay]');
  await sentOps(n0 + 1);
  g = await dm(F.m.G.id);
  must(g.balance_due === 0, 'balance paid: ' + g.balance_due);
  log('balance paid');
  // freeze 3 days: check-in is refused locally (nothing queued), then unfreeze
  n0 = await opCount();
  await page.click('#result [data-act=freeze]');
  await page.waitForSelector('[data-sheet=freeze]');
  await page.fill('[data-sheet=freeze] input[name=days]', '3');
  await page.click('[data-act=confirm-freeze]');
  await sentOps(n0 + 1);
  g = await dm(F.m.G.id);
  must(g.frozen_until && g.state === 'frozen', 'frozen on the server: ' + g.state);
  n0 = await opCount();
  await scan(F.m.G.card);
  await page.waitForSelector(`#result .rcard[data-member="${F.m.G.id}"][data-state="frozen"]`);
  must(await opCount() === n0, 'frozen member check-in not queued');
  await check('frozen-card');
  await page.click('#result [data-act=freeze]');
  await page.click('[data-act=yes]');
  await sentOps(n0 + 1);
  g = await dm(F.m.G.id);
  must(!g.frozen_until || g.state !== 'frozen', 'unfrozen');
  log('freeze refuses check-in, unfreeze returns it');
  // PT: sell 8 sessions to A with Youssef, then log one session
  await scan(F.m.A.no); await page.waitForSelector(`#result .rcard[data-member="${F.m.A.id}"]`);
  n0 = await opCount();
  await page.click('#result [data-act=sell-pt]');
  await page.waitForSelector('[data-sheet=pt-sell]');
  must(!(await page.$('[data-sheet=pt-sell] input[name=commission]')), 'commission hidden for reception');
  await page.click(`[data-sheet=pt-sell] [data-seg=trainer] [data-v="${F.trainer.id}"]`);
  await page.click(`[data-sheet=pt-sell] [data-seg=package] [data-v="${F.pkPT.id}"]`);
  await check('pt-sell');
  await page.click('[data-act=confirm-pt]');
  await sentOps(n0 + 1);
  await page.evaluate(() => window.__desk.refreshSnapshot());
  await page.waitForSelector('#result [data-act=pt-session]');
  n0 = await opCount();
  await page.click('#result [data-act=pt-session]');
  await sentOps(n0 + 1);
  const a = await dm(F.m.A.id);
  must(a.pt_subs.length === 1 && a.pt_subs[0].sessions_left === 7, 'PT sold and one session logged: ' + JSON.stringify(a.pt_subs));
  log('PT sold (8 sessions) and one session logged');
  // guest visit and an extra (InBody) on E, renewed earlier with the 1 month package (2 guests, 1 InBody)
  await page.evaluate(() => window.__desk.refreshSnapshot());
  await scan(F.m.E.no); await page.waitForSelector(`#result .rcard[data-member="${F.m.E.id}"]`);
  n0 = await opCount();
  await page.click('#result [data-act=guest-visit]');
  await page.fill('[data-sheet=guest] input[name=guest_name]', lang === 'ar' ? 'ضيف تجربة' : 'Guest Test');
  await page.click('[data-act=confirm-guest]');
  await page.click('#result [data-act=use-extra]');
  await sentOps(n0 + 2);
  const e = await dm(F.m.E.id);
  must(e.guest_passes_left === 1 && e.guest_visits.length === 1 && !(e.extras_left && e.extras_left.inbody), 'guest pass and InBody used: ' + JSON.stringify({ g: e.guest_passes_left, x: e.extras_left }));
  log('guest visit and InBody used');
  // card and photo from the profile (fake camera)
  await nav('members');
  await page.fill('#mq', F.m.B.name.split(' ')[0]);
  await page.click(`#mlist tr[data-member="${F.m.B.id}"]`);
  await page.waitForSelector('[data-sheet=member]');
  must(!(await page.$('[data-sheet=member] [data-act=refund]')), 'no refund button without the permission');
  const newCard = 'B' + F.stamp.slice(-5).toUpperCase();
  n0 = await opCount();
  await page.click('[data-sheet=member] [data-act=set-card]');
  await page.fill('[data-sheet=card] input[name=card_code]', newCard);
  await page.press('[data-sheet=card] input[name=card_code]', 'Enter');
  await page.evaluate(() => { const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480; const g = cv.getContext('2d');
    const draw = () => { g.fillStyle = '#2a6f97'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#f4d35e'; g.beginPath(); g.arc(320, 220, 120, 0, 7); g.fill(); };
    draw(); setInterval(draw, 100); window.__deskFakeCamera = async () => cv.captureStream(10); });
  await page.click('[data-sheet=member] [data-act=take-photo]');
  await page.waitForSelector('[data-sheet=photo] [data-act=snap]:not([disabled])', { timeout: 10000 });
  await page.click('[data-act=snap]');
  await page.click('[data-act=use-photo]');
  await sentOps(n0 + 2);
  const b = await dm(F.m.B.id);
  must(b.card_code === newCard && /^data:image\/jpeg;base64,/.test(b.photo || '') && b.photo.length <= 60000, 'card and photo saved: ' + b.card_code + ' ' + (b.photo || '').length);
  await page.waitForSelector('[data-sheet=member] img.av.photo');
  await check('profile-photo');
  await page.keyboard.press('Escape');
  await nav('checkin');
  await scan(newCard);
  await page.waitForSelector(`#result .rcard[data-member="${F.m.B.id}"] img.av.photo`);
  log('card code and webcam photo saved, photo shows on the check-in card');
  // quick sale (day pass) from Sales
  await nav('sales');
  await check('sales');
  n0 = await opCount();
  await page.click(`[data-single="${F.pkDay.id}"]`);
  await page.waitForSelector('[data-sheet=single]');
  await page.click('[data-act=confirm-single]');
  await sentOps(n0 + 1);
  let mo2 = await ownerMoney();
  must(mo2.rows.filter(r => r.category === 'single' && r.amount === 100).length === 1, 'day pass sold once');
  log('quick sale: day pass');
  // new member online with card code, partial payment; then offline it is refused with a clear message
  await nav('members');
  await page.click('[data-act=new-member]');
  await page.waitForSelector('[data-sheet=new-member] input[name=name]');
  const nmPhone = '011' + String(Math.floor(1e7 + Math.random() * 8e7));
  const nmCard = 'N' + F.stamp.slice(-6).toUpperCase();
  await page.fill('[data-sheet=new-member] input[name=name]', lang === 'ar' ? 'عضو جديد تجربة' : 'New Member Test');
  await page.fill('[data-sheet=new-member] input[name=phone]', nmPhone);
  await page.click('[data-sheet=new-member] [data-seg=gender] [data-v=m]');
  await page.fill('[data-sheet=new-member] input[name=card_code]', nmCard);
  await page.fill('[data-sheet=new-member] #amount', '300');
  await check('new-member');
  await page.click('[data-act=save-member]');
  await page.waitForSelector('[data-sheet=new-member]', { state: 'detached', timeout: 15000 });
  const nm = (await c.rpc(F.owner, 'owner_members', { p_q: nmPhone.slice(1) }))[0];
  must(nm && nm.card_code === nmCard && nm.balance_due === 200, 'new member with card and balance: ' + JSON.stringify(nm && { c: nm.card_code, b: nm.balance_due }));
  await page.waitForSelector('[data-sheet=member]');   // the new member's profile opens
  await page.keyboard.press('Escape');
  log('new member online: card code, 300 paid, 200 installment');
  // lists: filters, totals, export with a BOM
  await nav('members');
  await page.click('[data-act=clear-filters]');
  await page.check('input[name=bal]');
  const balWho = await page.evaluate(() => [...document.querySelectorAll('#mlist tr[data-member] td:nth-child(3)')].map(x => x.textContent));
  await waitFor(() => page.$eval('[data-total=count]', e => e.textContent === '1'), 'has-balance filter ' + JSON.stringify(balWho));
  await check('members-filter');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export]').catch(() => null)]).catch(() => [null]);
  if (dl) {
    const buf = await require('fs').promises.readFile(await dl.path());
    must(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF, 'CSV starts with a UTF-8 BOM');
    const txt = buf.toString('utf8');
    must(txt.includes(nmCard) && txt.split('\r\n').length >= 3, 'CSV has the filtered rows');
    if (lang === 'ar') must(txt.includes('الاسم'), 'Arabic header in the CSV');
    log('export to Excel (CSV with BOM)');
  } else must(false, 'export needs the members permission: the test gives reception members? ' + (await page.$('[data-act=export]') ? 'yes' : 'no'));
  await page.uncheck('input[name=bal]');
  await page.click('[data-seg=mtab] [data-v=due]');
  await page.waitForSelector('#due-list tr[data-inst]');
  await check('due-list');
  await page.click('[data-seg=mtab] [data-v=guests]');
  await page.waitForSelector('#guest-list tbody tr');
  await page.click('[data-seg=mtab] [data-v=all]');
  // money: by type and discounts
  await nav('money');
  await waitFor(() => page.$eval('[data-stat=discounts] b', e => /50/.test(e.textContent)), 'discount total shown');
  for (const k of ['in-memberships', 'in-pt', 'in-singles']) must(await page.$eval(`[data-stat="${k}"] b`, e => !/^0\D|^\D*0$/.test(e.textContent.trim())), 'income by type ' + k);
  await check('money-by-type');
  // insights: peak chart and WhatsApp links
  await nav('insights');
  await page.waitForSelector('#peak svg.chart rect.peak');
  await check('insights');
  // OFFLINE v1.2 ops: a quick sale and a PT session, then back online: one row each
  offline = true;
  await ctx.setOffline(true);
  await waitStatus('offline');
  await nav('sales');
  n0 = await opCount();
  await page.click(`[data-single="${F.pkCup.id}"]`);
  await page.click('[data-act=confirm-single]');
  await page.click(`#pt-active tr[data-pt] [data-act=pt-session]`);
  await waitStatus('offline', 2, 10000);
  await ctx.setOffline(false);
  offline = false;
  await waitStatus('online', 0, 45000);
  mo2 = await ownerMoney();
  must(mo2.rows.filter(r => r.category === 'single' && r.amount === 250).length === 1, 'offline quick sale sent once');
  must((await dm(F.m.A.id)).pt_subs[0].sessions_left === 6, 'offline PT session sent once');
  log('offline quick sale and PT session sent once each');
  // counters match the server
  await nav('checkin');
  await page.evaluate(() => window.__desk.refreshSnapshot());
  const srvCount = await checkinsToday();
  await waitFor(() => page.$eval('[data-counter=checkins] b', (e, n) => e.textContent === String(n), srvCount), 'check-in counter = server ' + srvCount);
  // big screen: no overflow at 1920x1080
  await page.setViewportSize({ width: 1920, height: 1080 });
  for (const r of ['checkin', 'members', 'sales', 'money', 'insights', 'staff']) { await nav(r); await check('1920-' + r); }
  await page.setViewportSize({ width: 1366, height: 768 });
  log('v1.2 parity flows pass');

  // ---------------------------------------------------------------- needs you, members, renew online
  await nav('needs');
  await check('needs');
  await nav('members');
  await page.fill('#mq', F.m.D.name.split(' ')[0]);
  await page.waitForSelector(`#mlist tr[data-member="${F.m.D.id}"]`);
  await page.click(`#mlist tr[data-member="${F.m.D.id}"]`);
  await page.waitForSelector('[data-sheet=member]');
  await check('member-sheet');
  await page.keyboard.press('F4');
  await page.waitForSelector('[data-sheet=renew]');
  await page.click('[data-sheet=renew] [data-seg=package] [data-v="' + F.pk3.id + '"]');
  must(await page.inputValue('#amount') === '1300', 'amount follows the package');
  await page.fill('#amount', '1200');
  await page.click('[data-sheet=renew] [data-seg=method] [data-v=instapay]');
  await page.click('[data-act=confirm-renew]');
  await page.waitForSelector('#ref.bad, [data-sheet=renew] .err:not(:empty)');   // InstaPay needs a reference
  await page.fill('#ref', 'IP-55821');
  await page.click('[data-act=confirm-renew]');
  await page.waitForSelector('[data-sheet=renew]', { state: 'detached' });
  await page.click('[data-act=undo]');   // undo inside 5 s: nothing is sent
  await page.waitForTimeout(6000);
  must((await status()).n === 0, 'undone renewal never queued');
  must((await ownerMoney()).rows.filter(r => r.membership_id === F.m.D.id).length === 0, 'undone renewal not on the server');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet=member]', { state: 'detached' });
  log('member sheet, F4 renew, InstaPay reference rule, undo');
  // new member is online only
  await page.click('[data-act=new-member]');
  await page.waitForSelector('[data-sheet=new-member] input[name=name]');
  await page.keyboard.press('Escape');

  // ---------------------------------------------------------------- session ran out while offline
  const key = await page.evaluate(() => Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k)));
  must(key, 'supabase session in storage');
  offline = true;
  await ctx.setOffline(true);
  await waitStatus('offline');
  await nav('money');
  await page.click('[data-act=add-income]');
  await page.fill('[data-sheet=income] input[name=amount]', '100');
  await page.click('[data-sheet=income] [data-seg=category] [data-v=pt]');
  await page.click('[data-act=save-money]');
  await waitStatus('offline', 1, 10000);
  await page.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); s.expires_at = Math.floor(Date.now() / 1000) - 120; localStorage.setItem(k, JSON.stringify(s)); }, key);
  await page.reload();
  await page.waitForSelector('main[data-screen="money"]', { timeout: 15000 });
  await waitStatus('offline', 1);
  await ctx.setOffline(false);
  offline = false;
  await waitStatus('online', 0, 45000);
  must((await ownerMoney()).rows.filter(r => r.category === 'pt' && r.amount === 100).length === 1, 'income sent after the token refresh');
  log('expired access token refreshed when back online, queue sent');
  // now a dead session: the refresh is refused, the desk asks to sign in again and keeps the queue
  offline = true;
  await ctx.setOffline(true);
  await waitStatus('offline');
  await page.click('[data-act=add-income]');
  await page.fill('[data-sheet=income] input[name=amount]', '200');
  await page.click('[data-sheet=income] [data-seg=category] [data-v=supplements]');
  await page.click('[data-act=save-money]');
  await waitStatus('offline', 1, 10000);
  await page.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); s.expires_at = Math.floor(Date.now() / 1000) - 120; s.refresh_token = 'dead-' + s.refresh_token; localStorage.setItem(k, JSON.stringify(s)); }, key);
  await page.reload();
  await page.waitForSelector('main[data-screen="money"]', { timeout: 15000 });
  allowAuthFail = true;
  await ctx.setOffline(false);
  offline = false;
  await waitStatus('auth', 1, 45000);
  await page.waitForSelector('#auth-banner');
  await check('auth-banner');
  must((await ownerMoney()).rows.filter(r => r.category === 'supplements').length === 0, 'nothing sent without a session');
  await page.click('#auth-banner [data-act=reauth]');
  await page.waitForSelector('[data-sheet=reauth] input[name=phone]');
  await page.fill('[data-sheet=reauth] input[name=phone]', F.recPhone);
  await page.fill('[data-sheet=reauth] input[name=pin]', PIN);
  await page.click('[data-sheet=reauth] [data-act=signin]');
  await waitStatus('online', 0, 30000);
  allowAuthFail = false;
  must((await ownerMoney()).rows.filter(r => r.category === 'supplements' && r.amount === 200).length === 1, 'kept op sent after signing in again');
  log('dead session: sign in again asked, queue kept and sent');

  // ---------------------------------------------------------------- keys and language toggle
  await nav('members');
  await page.keyboard.press('F2');
  await page.waitForSelector('main[data-screen="checkin"]');
  await waitFor(() => page.evaluate(() => document.activeElement && document.activeElement.id === 'scan'), 'F2 goes to the scan box', 3000);
  await page.click('[data-act=lang]');
  await page.waitForSelector('main[data-screen="checkin"]');
  must(await page.evaluate(() => document.documentElement.dir) === (lang === 'ar' ? 'ltr' : 'rtl'), 'language toggle');
  await check('toggled-language');
  await page.click('[data-act=lang]');

  must(!problems.length, 'problems:\n' + problems.join('\n'));
  await ctx.close();
  log('PASS');
}


// v1.3: a gym in New York on a desk computer set to Tokyo time. Day keys, "today", check-in times and money follow the
// gym (snapshot), never the computer: the 6 digit code is found offline with New York's day key, the repeat check-in
// shows New York's clock, amounts are in dollars, and members who joined the app are marked.
async function runNY(browser) {
  const lang = 'en', log = m => console.log(`[ny] ${m}`), must = (ok, msg) => { if (!ok) throw new Error('[ny] ' + msg); };
  const F = await build(BASE, 'ny'); const { c } = F;
  const g = await c.rpc(F.owner, 'owner_region_set', { p: { country: 'US', timezone: 'America/New_York', currency: 'USD', week_start: 0 } });
  must(g && g.timezone === 'America/New_York' && g.currency === 'USD', 'owner_region_set: ' + JSON.stringify(g));
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'en-US', timezoneId: 'Asia/Tokyo' });
  if (BASE !== API_IN_PAGE) await ctx.route(API_IN_PAGE + '/**', r => r.continue({ url: r.request().url().replace(API_IN_PAGE, BASE) }));
  const page = await ctx.newPage(); const problems = [];
  page.on('pageerror', e => problems.push('page error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push('console error: ' + m.text()); });
  try {
    await page.goto(BASE + '/app/desk/'); await page.waitForSelector('main[data-screen="signin"]');
    await page.fill('input[name=phone]', F.recPhone); await page.fill('input[name=pin]', PIN); await page.click('[data-act=signin]');
    await page.waitForSelector('main[data-screen="checkin"]', { timeout: 15000 });
    const z = await page.evaluate(() => { const D = window.__desk.D; return { tz: (D.snap.gym && D.snap.gym.timezone) || D.snap.timezone, keys: (D.snap.day_keys || []).map(k => k.day), browser: Intl.DateTimeFormat().resolvedOptions().timeZone }; });
    const nyToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
    must(z.tz === 'America/New_York' && z.browser === 'Asia/Tokyo', 'zones: ' + JSON.stringify(z));
    must(z.keys.includes(nyToday), `no day key for New York's today ${nyToday}: ${z.keys.join(',')}`);
    must(!(await page.isVisible('#nokeys')), 'the desk says it has no codes for today');
    log('snapshot in New York time, day keys include ' + nyToday + ' (desk computer on Tokyo time)');
    // the 6 digit code, checked by the desk with New York's day key
    const home = await c.rpc(F.m.A.token, 'member_home', { p_gym: F.slug });
    await page.fill('#scan', home.qr.code); await page.press('#scan', 'Enter');
    await page.waitForSelector(`#result .rcard[data-member="${F.m.A.id}"][data-result="ok"]`, { timeout: 8000 });
    must(await page.isVisible(`#result [data-member="${F.m.A.id}"] [data-app="yes"]`), 'member A joined the app: no "Has the app" mark');
    must(await page.isVisible('#result [data-fact="app"]'), 'no members app fact');
    // again: "already checked in at <New York time>"
    await page.waitForFunction(() => window.__desk.D.ops.every(o => o.status !== 'queued'), null, { timeout: 25000 });
    await page.fill('#scan', String(F.m.A.no)); await page.press('#scan', 'Enter');
    await page.waitForSelector(`#result .rcard[data-member="${F.m.A.id}"][data-result="warn"]`, { timeout: 8000 });
    const head = await page.textContent('#result .headline');
    const nyNow = Date.now(), fmt = t => new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(t));
    must([fmt(nyNow), fmt(nyNow - 60000), fmt(nyNow - 120000)].some(x => head.includes(x)), `repeat check-in time is not New York's: "${head}" (now ${fmt(nyNow)})`);
    const tokyo = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(nyNow));
    must(tokyo === fmt(nyNow) || !new RegExp('(^|[^0-9])' + tokyo + '($|[^0-9])').test(head), 'repeat check-in shows the computer clock (Tokyo)');
    log('6 digit code accepted with the New York key; repeat check-in at ' + head.replace(/.*at /, '') + ' New York time');
    // a member not in the app is marked so reception can suggest it
    await page.fill('#scan', String(F.m.X.no)); await page.press('#scan', 'Enter');
    await page.waitForSelector(`#result .rcard[data-member="${F.m.X.id}"]`, { timeout: 8000 });
    must(await page.isVisible(`#result [data-member="${F.m.X.id}"] [data-app="no"]`), 'member X is not in the app: no mark');
    // money in dollars: the renew sheet
    await page.click('#result [data-act=renew]'); await page.waitForSelector('[data-sheet=renew]');
    const sheetText = await page.textContent('[data-sheet=renew]');
    must(sheetText.includes('$500') && !/EGP|جنيه/.test(sheetText), 'renew sheet is not in dollars: ' + sheetText.slice(0, 200));
    await page.keyboard.press('Escape');
    // "today" on the desk is New York's day
    const deskToday = await page.evaluate(() => import('./js/core.js').then(m => m.todayGym()));
    must(deskToday === nyToday, `desk today ${deskToday} != New York ${nyToday}`);
    must(!problems.length, problems.join(' ; '));
    log('PASS');
  } finally { await ctx.close(); }
}

(async () => {
  const browser = await chromium.launch();
  let failed = false;
  try {
    for (const lang of ['ar', 'en']) {
      if (ONLY && ONLY !== lang) continue;
      try { await runLang(browser, lang); }
      catch (e) { failed = true; console.error(e.stack || e.message); }
    }
    if (!ONLY || ONLY === 'ny') { try { await runNY(browser); } catch (e) { failed = true; console.error(e.stack || e.message); } }
  } finally { await browser.close(); }
  if (failed) { console.error('desk e2e: FAILED'); process.exit(1); }
  console.log('desk e2e: all passed');
})();
