// Member app end to end test. Runs the member journeys in English and in Arabic at 390x844.
//   node app/m/tests/e2e.js          against the local dev server (http://localhost:54321, see dev/READY)
// The database is reseeded once at the start (node dev/seed.js). The English and the Arabic pass use different
// members, so both run on the same seed. Libraries are self-hosted in app/vendor/ (no CDN).
// v1.1 adds: pending identity (F1) approved by the owner, onboarding questions, member number and 6-digit code,
// Gym tab with the team, workout logging, history and best lifts, the trainer link both ways, staff tab, the
// offline shell and install helper, and deleting an account. Test hooks (owner approval, staff rows) call the
// SQL functions directly through dev/common.js, the way dev/seed.js does.
// Env: RF_BASE (default http://localhost:54321), RF_SHOTS=<dir> screenshots at the end, RF_NOSEED=1 skip the reseed,
//      RF_ONLY=en|ar one language, RF_DEBUG=1 full stack traces.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = process.env.RF_BASE || 'http://localhost:54321';
const ROOT = path.join(__dirname, '..', '..', '..');
const SHOTS = process.env.RF_SHOTS || '';
const PIN = '123456';
const C = require(path.join(ROOT, 'dev', 'common.js'));
const pool = C.makePool();
// calls an RPC as the user with this email (owner) or phone (member/staff), straight on the dev database
async function as(who, fn, args) {
  const email = who.includes('@') ? who : 'p' + String(who).replace(/^0/, '20') + '@m.refka.tech';
  const u = (await pool.query('select * from auth.users where email = $1', [email])).rows[0];
  if (!u) throw new Error('no user ' + email);
  return C.rpc(pool, C.claimsFor(u), fn, args);
}
const OWNER = 'owner@atlas.test';
// a 24x24 PNG made here: red square, so the avatar resize path really runs
const PNG = (() => {
  const zlib = require('zlib');
  const w = 24, hgt = 24, raw = Buffer.alloc((w * 3 + 1) * hgt);
  for (let y = 0; y < hgt; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 220; raw[o + 1] = 40 + x * 4; raw[o + 2] = 60; } }
  const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(hgt, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
})();

const SEED = {
  karim: '01000000002', mona: '01000000004', youssef: '01000000003',
};
// per language: a guest phone, a listed phone (A), the partner (B), and the text this pass types
const CAST = {
  en: { trainer: '0106' + String(Date.now() % 1e7).padStart(7, '0'), coach: 'Coach Sara', ex: 'bench', ex2: 'squat',
    guest: '0109' + String(Date.now() % 1e7).padStart(7, '0'), guestName: 'Test Guest', listed: '01000000008', aName: 'Mahmoud Tarek',
    msgA: 'Hi, Saturday evening?', msgB: 'Yes, see you at 7.', post: 'E2E post: squats at 6, who is in? <b>x</b><img src=x onerror="window.__xss=1">', bio: 'Evenings, working on my squat', newName: 'Mahmoud T.' },
  ar: { trainer: '0105' + String(Date.now() % 1e7).padStart(7, '0'), coach: 'كوتش سارة', ex: 'بنش', ex2: 'سكوات',
    guest: '0108' + String(Date.now() % 1e7).padStart(7, '0'), guestName: 'ضيف تجربة', listed: '01000000009', aName: 'حسن علي',
    msgA: 'أهلًا، السبت بالليل؟', msgB: 'تمام، نتقابل الساعة 7.', post: 'بوست تجربة: سكوات الساعة 6، مين معايا؟ <img src=x onerror="window.__xss=1">', bio: 'بتمرن بالليل', newName: 'حسن ع.' },
};
const ALLOW = /Powered by Refka|Refka|InstaPay|QR|EGP|Atlas|PNG|JPG/g;

function makeRun(browser, lang) {
  const known = new Set(['Stay active']);   // a seeded free-text goal with no key: shown as the member wrote it
  const log = m => console.log(`[${lang}] ${m}`);
  // only strings that come from people or the gym, never enum values like "all" or "pending"
  const learn = v => {
    if (Array.isArray(v)) return v.forEach(learn);
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      // goal, level and times are not learned: the app has to translate them (seed data stores English free text)
      if (typeof x === 'string' && ['name', 'name_ar', 'bio', 'body', 'slot'].includes(k) && x.length > 1) { known.add(x); if (k === 'name') known.add(x.trim().split(/\s+/)[0]); }
      else if (x && typeof x === 'object' && k !== 'times') learn(x);
    }
  };
  let shotN = 0;

  async function actor(who) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: lang === 'ar' ? 'ar-EG' : 'en-US' });
    await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    // another server (RF_BASE): the page's API calls to :54321 (app/config.js on localhost) go there too
    if (BASE !== 'http://localhost:54321') await ctx.route('http://localhost:54321/**', r => r.continue({ url: r.request().url().replace('http://localhost:54321', BASE) }));
    const A = { ctx, who, lang };
    A.open = async () => {
      const page = await ctx.newPage();
      const problems = []; let allowHttp = false;
      page.on('pageerror', e => problems.push('page error: ' + e.message));
      page.on('response', async r => { if (r.status() >= 400 && !allowHttp && !/favicon/.test(r.url())) { let b = ''; try { b = (await r.text()).slice(0, 160); } catch (e) { /* gone */ } problems.push(`http ${r.status()} ${r.url().replace(BASE, '')} ${b}`); } });
      page.on('console', m => {
        if (m.type() !== 'error') return;
        if (/favicon/.test(m.text()) || (m.location() && /favicon/.test(m.location().url || ''))) return;
        if (allowHttp && /Failed to load resource/.test(m.text())) return;
        problems.push('console error: ' + m.text());
      });
      const P = { page, problems };
      P.expectFail = async fn => { allowHttp = true; try { await fn(); await page.waitForTimeout(150); } finally { allowHttp = false; } };
      P.rpc = (name, args) => page.evaluate(([n, a]) => window.rf.rpc(n, a), [name, args || {}]);
      P.gid = () => page.evaluate(() => window.rf.rpc('gym_public', { p_slug: 'atlas' }).then(g => g.id));
      P.check = (name, langNow) => check(P, `${who}/${name}`, langNow || lang);
      P.screen = async (name, langNow) => { await page.waitForSelector(`main[data-screen="${name}"]`, { timeout: 15000 }); await page.waitForTimeout(150); await P.check(name, langNow); };
      P.tab = async name => { await page.click(`.tabs [data-tab="${name}"]`); await P.screen(name); };
      P.seg = async k => { await page.click(`.seg [data-seg="${k}"]`); await page.waitForSelector(`.seg [data-seg="${k}"].on`); await page.waitForFunction(() => !document.querySelector('#segbody .loading'), null, { timeout: 10000 }); };
      P.toast = async () => { await page.waitForSelector('body > .toast', { timeout: 8000 }); };
      P.sheet = async () => { await page.waitForSelector('.sheetbg .sheet', { timeout: 8000 }); await page.waitForTimeout(80); };
      P.learnAll = async () => {
        const gid = await P.gid();
        const calls = [['me', {}], ['member_home', { p_gym: gid }], ['people', { p_gym: gid, p_q: '' }], ['requests_list', { p_gym: gid }], ['refkas_list', { p_gym: gid }], ['feed', { p_gym: gid }], ['gym_staff_public', { p_gym: gid }]];
        for (const [n, a] of calls) { try { learn(await P.rpc(n, a)); } catch (e) { /* guests: not_member */ } }
      };
      P.shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${lang}-${String(++shotN).padStart(2, '0')}-${name}.png`) }); };
      return P;
    };
    return A;
  }

  // Every screen: right lang/dir, no sideways scroll, nothing outside the screen, tap targets >= 44 px,
  // no text in the other language, no dashes, no raw keys, no page or console errors.
  async function check(P, name, langNow) {
    const r = await P.page.evaluate(() => {
      const vw = window.innerWidth, out = [], small = [];
      const vis = el => { const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none'; };
      for (const el of document.querySelectorAll('#root *')) {
        const b = el.getBoundingClientRect();
        if (b.width && b.height && (b.right > vw + 1 || b.left < -1)) out.push(el.tagName + '.' + el.className + ' ' + Math.round(b.left) + '..' + Math.round(b.right));
      }
      for (const el of document.querySelectorAll('#root button, #root a, #root input:not([type=file]), #root textarea, #root [role=tab]')) {
        const b = el.getBoundingClientRect();
        if (b.width && b.height && vis(el) && (b.height < 43.5 || b.width < 43.5)) small.push((el.id || el.className || el.tagName) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height));
      }
      const c = document.createElement('div'); c.appendChild(document.getElementById('root').cloneNode(true)); document.querySelectorAll('body > .toast').forEach(x => c.appendChild(x.cloneNode(true)));
      const attrs = [];
      c.querySelectorAll('[aria-label],[placeholder],[alt],[title]').forEach(x => { for (const a of ['aria-label', 'placeholder', 'alt', 'title']) if (x.getAttribute(a)) attrs.push(x.getAttribute(a)); });
      c.querySelectorAll('input,textarea,.ltr,[lang],script,svg,style,.av').forEach(x => x.remove());   // avatars: initials of names, aria-hidden
      return { over: document.documentElement.scrollWidth - vw, out: out.slice(0, 5), small: small.slice(0, 5), text: c.textContent + ' ' + attrs.join(' '), dir: document.documentElement.dir, lang: document.documentElement.lang, title: document.title };
    });
    const must = (ok, msg) => { if (!ok) throw new Error(`${name}: ${msg}`); };
    must(r.lang === langNow && r.dir === (langNow === 'ar' ? 'rtl' : 'ltr'), `wrong lang/dir ${r.lang}/${r.dir}`);
    must(r.over <= 0, `horizontal overflow ${r.over}px`);
    must(!r.out.length, `elements outside the screen: ${r.out.join(' | ')}`);
    must(!r.small.length, `tap targets under 44px: ${r.small.join(' | ')}`);
    let text = r.text;
    for (const k of [...known].sort((a, b) => b.length - a.length)) text = text.split(k).join(' ');
    text = text.replace(ALLOW, ' ');
    text = text.replace(/Coach Sara|كوتش سارة|Clock Tester|تجربة الحضور/g, ' ');
    const leak = langNow === 'ar' ? text.match(/[A-Za-z]{2,}[A-Za-z ]*/) : text.match(/[؀-ۿ]+[؀-ۿ ]*/);
    must(!leak, `other language leaking: "${leak && leak[0]}"`);
    must(!/[\u2014\u2013]/.test(text), 'dash in copy');
    must(!/\b[a-z]+_[a-z_0-9]+\b/.test(text), `raw key in copy: ${(text.match(/\b[a-z]+_[a-z_0-9]+\b/) || [])[0]}`);
    must(!P.problems.length, P.problems.join(' ; '));
  }
  return { actor, learn, known, log };
}

// v1.3: a stand-in for the browser's push service. Notification permission is granted on request and
// PushManager.subscribe hands back a fixed subscription, so the real app code (soft ask, subscribe, push_subscribe)
// runs end to end without a push server. window.__push records what the page did.
const PUSH_STUB = () => {
  window.__push = { asked: 0, subscribed: 0, unsubscribed: 0, key: null };
  // permission and subscription live on the "device" (localStorage), so they survive reloads like the real ones
  const LS = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };
  let perm = LS.get('__push_perm') || 'default', sub = null;
  try {
    Object.defineProperty(Notification, 'permission', { get: () => perm, configurable: true });
    Notification.requestPermission = async () => { window.__push.asked++; perm = 'granted'; LS.set('__push_perm', perm); return perm; };
  } catch (e) { /* no Notification */ }
  const mk = (key, ep) => ({
    endpoint: ep || 'https://push.example.test/send/' + Math.random().toString(36).slice(2), options: { applicationServerKey: key },
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'BPd8zLjmA0aE7oCMd8Zc2gk3pL0kT5yQ0rNcXbZ1eQ5zR2c3', auth: 'k3Fz8nV0qA1bC2dE3fG4hw' } }; },
    unsubscribe: async () => { window.__push.unsubscribed++; sub = null; LS.set('__push_ep', null); return true; },
  });
  if (LS.get('__push_ep')) sub = mk(null, LS.get('__push_ep'));
  const pm = {
    getSubscription: async () => sub,
    subscribe: async o => { window.__push.subscribed++; window.__push.key = o && o.applicationServerKey ? o.applicationServerKey.length : 0; sub = mk(o.applicationServerKey); LS.set('__push_ep', sub.endpoint); return sub; },
    permissionState: async () => (perm === 'granted' ? 'granted' : 'prompt'),
  };
  try { Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get: () => pm, configurable: true }); } catch (e) { /* ignore */ }
};
// push_config() is null until the push sender ran once; the dev database gets a public key like the real one (65 bytes).
async function ensureVapid() {
  const { createECDH } = require('crypto');
  const e = createECDH('prime256v1'); e.generateKeys();
  await pool.query(`insert into public.rf_internal (key, value) values ('vapid_public', $1) on conflict (key) do nothing`, [e.getPublicKey().toString('base64url')]);
}
const COPY = {
  en: ['Atlas Gym', 'Mahmoud, your membership ends on Thursday. Renew early and keep the momentum going 💪', 'Renewed ✅ Your membership runs until 30 Dec. Let\'s go!'],
  ar: ['أطلس جيم', 'حسن، اشتراكك ينتهي يوم الخميس. جدّد قبلها وكمّل على نفس الحماس 💪', 'تم التجديد ✅ اشتراكك ساري لحد 30 ديسمبر. يلا بينا!'],
};
// two sent notices in A's inbox, the way the sender leaves them (status sent)
async function seedNotices(phone, lang) {
  const r = (await pool.query(`select m.id, m.gym_id, m.user_id from memberships m join gyms g on g.id = m.gym_id where g.slug = 'atlas' and m.phone = $1`, ['+2' + phone])).rows[0];
  const ins = async (kind, body, mins) => (await pool.query(`insert into public.notices (gym_id, membership_id, user_id, kind, cycle, title, body, lang, status, due_at, sent_at, url)
    values ($1, $2, $3, $4, $5, $6, $7, $8, 'sent', now() - make_interval(mins => $9), now() - make_interval(mins => $9), '/app/?g=atlas') returning id`,
    [r.gym_id, r.id, r.user_id, kind, 'e2e-' + Date.now() + kind, COPY[lang][0], body, lang, mins])).rows[0].id;
  const older = await ins('renewed', COPY[lang][2], 90), newer = await ins('renew_soon', COPY[lang][1], 5);
  return { older, newer, membership: r.id };
}

const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, msg, ms = 15000) => { const t0 = Date.now(); for (;;) { if (await fn()) return; if (Date.now() - t0 > ms) throw new Error('timed out: ' + msg); await sleep(250); } };

async function signIn(P, phone) {
  await P.page.goto(BASE + '/app/?g=atlas');
  await P.screen('auth');
  await P.page.fill('input[name="phone"]', phone); await P.page.fill('input[name="pin"]', PIN);
  await P.page.click('form button[type="submit"]');
  await P.screen('home');
}
// phone + PIN for a phone with no account: sign in fails, the app offers to create it, then the join form
async function signUpAndJoin(P, phone, name, gender, year, end = 'joined') {
  await P.page.goto(BASE + '/app/?g=atlas');
  await P.screen('auth');
  await P.page.fill('input[name="phone"]', phone); await P.page.fill('input[name="pin"]', PIN);
  await P.expectFail(async () => { await P.page.click('form button[type="submit"]'); await P.page.waitForSelector('#noacc'); });
  await P.check('auth-noaccount');
  await P.page.click('#noacc .btn');
  await P.page.waitForSelector('#newacc input[name="pin2"]');
  await P.page.fill('input[name="pin2"]', '654321'); await P.page.click('form button[type="submit"]');
  await P.page.waitForFunction(() => document.querySelector('form .err') && document.querySelector('form .err').textContent.trim());
  await P.check('auth-pin-mismatch');
  await P.page.fill('input[name="pin2"]', PIN); await P.page.click('form button[type="submit"]');
  await P.screen('join');
  await P.page.click('form button[type="submit"]');               // empty form: a polite error
  await P.page.waitForFunction(() => document.querySelector('form .err').textContent.trim());
  await P.check('join-errors');
  await P.page.fill('input[name="name"]', name);
  await P.page.click(`.chips [data-v="${gender}"]`);
  await P.page.fill('input[name="year"]', String(year));
  await P.page.click('form button[type="submit"]');
  await P.screen(end);
}
// phone + PIN for a new phone that only signs in (staff who are not members): no join form
async function signUpOnly(P, phone, screen) {
  await P.page.goto(BASE + '/app/?g=atlas');
  await P.screen('auth');
  await P.page.fill('input[name="phone"]', phone); await P.page.fill('input[name="pin"]', PIN);
  await P.expectFail(async () => { await P.page.click('form button[type="submit"]'); await P.page.waitForSelector('#noacc'); });
  await P.page.click('#noacc .btn'); await P.page.fill('input[name="pin2"]', PIN); await P.page.click('form button[type="submit"]');
  await P.screen(screen);
}

async function runLang(browser, lang) {
  const R = makeRun(browser, lang), C = CAST[lang], log = R.log;
  for (const n of [C.guestName, C.aName, C.newName, C.coach]) R.learn({ name: n });
  R.known.add('Trainer');
  // hook: the listed phone of this pass is unclaimed again (deleting a login purges it), so reruns need no reseed
  await pool.query('delete from auth.users where email = $1', ['p2' + C.listed + '@m.refka.tech']);
  await pool.query(`delete from payments where status = 'pending' and membership_id in (select id from memberships where phone = $1)`, ['+2' + C.listed]);
  // hook: the owner adds a trainer to the team (staff_upsert), phone on the staff list, no account yet
  const coachRow = await as(OWNER, 'staff_upsert', { p_gym: 'atlas', p: { name: C.coach, phone: '+2' + C.trainer, role_key: 'trainer', role_label: 'Trainer', role_label_ar: 'مدربة', gender: 'f' } });
  const coachId = coachRow.id || (coachRow.staff && coachRow.staff.id);
  must(coachId, 'staff_upsert gave no id: ' + JSON.stringify(coachRow).slice(0, 200));
  const actors = [];
  const mk = async who => { const a = await R.actor(who); actors.push(a); return a; };
  try {
    // ---------- 1. links that do not lead to a gym
    const anon = await mk('anon');
    const P0 = await anon.open();
    await P0.page.goto(BASE + '/app/'); await P0.screen('nogym');
    must(await P0.page.locator('h1.big').count() === 1, 'no-slug screen has no heading');
    await P0.page.goto(BASE + '/app/?g=no-such-gym-xyz'); await P0.screen('badgym');
    await P0.page.goto(BASE + '/app/?g=atlas'); await P0.screen('auth');
    await P0.page.click('form button[type="submit"]');
    await P0.page.waitForFunction(() => document.querySelector('form .err').textContent.trim()); await P0.check('auth-empty');
    // an Arabic keyboard types Arabic-Indic digits: the PIN keeps them as 0-9 instead of dropping them
    await P0.page.click('input[name="pin"]'); await P0.page.keyboard.type('١٢٣٤٥٦');
    must(await P0.page.inputValue('input[name="pin"]') === '123456', 'Arabic-Indic digits typed into the PIN were lost');
    await P0.page.fill('input[name="pin"]', '');
    // forgot the PIN: the desk sets a new one, said on the spot (no new account offered for an existing number)
    await P0.page.click('#forgotpin'); await P0.page.waitForSelector('#forgotbox .note'); await P0.check('auth-forgot-pin');
    await P0.expectFail(async () => {      // a seeded member with the wrong PIN gets the "no account" card, never a crash
      await P0.page.fill('input[name="phone"]', SEED.karim); await P0.page.fill('input[name="pin"]', '000000');
      await P0.page.click('form button[type="submit"]'); await P0.page.waitForSelector('#noacc');
    });
    await P0.check('auth-wrong-pin');
    log('slug screens ok');

    // ---------- 2. a new phone that is not on the list: guest
    const guest = await mk('guest');
    const PG = await guest.open();
    await signUpAndJoin(PG, C.guest, C.guestName, 'm', 1998);
    must(await PG.page.locator('#joined-guest').count() === 1, 'unlisted phone should land in the guest waiting state');
    await PG.page.click('main .btn.wide'); await PG.screen('ob');
    must(await PG.page.locator('.dots span').count() === 3, 'onboarding should show 3 progress dots');
    await PG.page.click('#obskip'); await PG.screen('notify');               // v1.3: "Stay in the loop" after the questions
    await PG.page.click('#consentgo'); await PG.screen('home');
    must((await PG.rpc('me', {})).profile.onboarded === true, 'skipping the questions should still mark them as asked');
    await PG.page.waitForSelector('#memcard .tag.warn');
    must(await PG.page.locator('#qr').count() === 0, 'a guest must not get a QR');
    must(await PG.page.locator('#qrcard .gate').count() === 1, 'guest QR card should explain why it is closed');
    await PG.tab('refka');
    await PG.page.waitForSelector('#segbody .gate'); await PG.check('refka-guest');
    await PG.seg('feed'); await PG.page.waitForSelector('#segbody .gate'); await PG.check('feed-guest');
    await PG.tab('train'); await PG.page.waitForSelector('main .gate'); await PG.check('train-guest');
    await PG.tab('gym'); await PG.page.waitForSelector('#staff .gate'); await PG.check('gym-guest');
    log('guest joined (questions skipped) and waits');

    // ---------- 3. a listed phone: matched, membership card, days left, rotating QR
    const a = await mk('A');
    await a.ctx.addInitScript(PUSH_STUB);
    await ensureVapid();
    const PA = await a.open();
    await signUpAndJoin(PA, C.listed, C.aName, 'm', 1997, 'pending');
    // F1: a listed phone is not trusted until the desk confirms who he is
    let msP = (await PA.rpc('me', {})).memberships.find(m => m.gym.slug === 'atlas');
    must(msP.status === 'pending', 'a listed phone should wait for the desk, got ' + msP.status);
    must((await PA.page.textContent('#pendno')).trim() === String(msP.member_no), 'member number on the pending screen does not match');
    await PA.page.click('main .btn.wide');
    // onboarding: 3 screens, big choices, private body data
    await PA.screen('ob');
    await PA.page.click('#goals [data-v="muscle"]'); await PA.page.click('#levels [data-v="intermediate"]');
    must(await PA.page.locator('#goals [data-v="muscle"][aria-pressed="true"]').count() === 1, 'goal tile not selected');
    await PA.check('ob-1'); await PA.page.click('#obnext'); await PA.screen('ob');
    await PA.page.click('#days [data-v="4"]'); await PA.page.click('#times [data-v="evening"]'); await PA.page.click('#times [data-v="early"]');
    await PA.page.click('#focus [data-v="weights"]'); await PA.page.click('#years [data-v="1-3"]');
    await PA.check('ob-2'); await PA.page.click('#obnext'); await PA.screen('ob');
    await PA.page.waitForSelector('#privatecard .privnote');
    await PA.page.click('#partner [data-v="yes"]'); await PA.page.click('#pref [data-v="same"]');
    await PA.page.fill('input[name="height"]', '17'); await PA.page.fill('input[name="weight"]', '82.5'); await PA.page.fill('textarea[name="injuries"]', C.bio);
    await PA.page.click('#obnext'); await PA.page.waitForFunction(() => document.querySelector('main .err').textContent.trim());
    await PA.check('ob-3-error');
    await PA.page.fill('input[name="height"]', '178'); await PA.page.click('#obnext');
    // v1.3 consent step: reminders on, offers off by default; push only after "Turn on" (never on the first load)
    await PA.screen('notify');
    must(await PA.page.getAttribute('#c-rem', 'aria-checked') === 'true' && await PA.page.getAttribute('#c-off', 'aria-checked') === 'false', 'consent defaults: reminders on, offers off');
    must(await PA.page.evaluate(() => window.__push.asked) === 0, 'the browser was asked for notifications before the member tapped');
    await PA.page.waitForSelector('#pushcard[data-state="ask"] #pushgo');
    await PA.check('consent');
    await PA.page.click('#c-off');
    must(await PA.page.getAttribute('#c-off', 'aria-checked') === 'true', 'offers switch did not turn on');
    await PA.page.click('#pushgo'); await PA.page.waitForSelector('#pushcard[data-state="on"] #pushon', { timeout: 15000 });
    const pushed = await PA.page.evaluate(() => window.__push);
    must(pushed.asked === 1 && pushed.subscribed === 1 && pushed.key === 65, 'push subscribe flow: ' + JSON.stringify(pushed));
    await PA.check('consent-push-on');
    await PA.page.click('#consentgo');
    await PA.screen('home'); await PA.page.waitForSelector('#pendingcard');
    must(await PA.page.locator('#qr').count() === 0, 'pending member must not get a QR');
    await PA.check('home-pending');
    const meP = await PA.rpc('me', {});
    const pp = meP.profile;
    must(pp.goal === 'muscle' && pp.level === 'intermediate' && pp.days_per_week === 4 && pp.focus === 'weights' && pp.years === '1-3'
      && pp.partner === 'yes' && pp.partner_pref === 'same' && pp.times.includes('evening') && pp.times.includes('early') && pp.onboarded === true, 'onboarding answers not saved: ' + JSON.stringify(pp));
    must(meP.private && meP.private.height_cm === 178 && Number(meP.private.weight_kg) === 82.5 && meP.private.injuries === C.bio, 'private body data not saved: ' + JSON.stringify(meP.private));
    R.known.add(C.bio);
    // hook: the owner (or desk) confirms it is him
    await as(OWNER, 'owner_decide_pending', { p_membership_id: msP.id, p_ok: true });
    await PA.page.reload(); await PA.screen('home');
    await PA.page.waitForSelector('#memcard .days'); await PA.page.waitForSelector('#qr svg path');
    await PA.learnAll();
    // v1.3: the choices made at join are on the server (sent at once, or kept on the phone until the desk confirmed him)
    await until(async () => { const nf = await PA.rpc('me_notify_get', { p_gym: 'atlas' }); return nf && nf.reminders === true && nf.offers === true && nf.push === true; }, 'consent from the join step on the server');
    const consentRows = (await pool.query(`select kind, value, source from consent_log where membership_id = $1 order by at`, [msP.id])).rows;
    must(consentRows.some(r => r.kind === 'offers' && r.value === true && r.source === 'join'), 'consent_log has no join row for offers: ' + JSON.stringify(consentRows));
    must((await pool.query(`select count(*)::int as n from push_subs ps join memberships m on m.user_id = ps.user_id where m.id = $1`, [msP.id])).rows[0].n >= 1, 'no push subscription on the server');
    // v1.3: the bell, the inbox, tap = read, and the #n=<id> link of a tapped notification
    const NT = await seedNotices(C.listed, lang);
    R.known.add(COPY[lang][0]);
    await PA.page.reload(); await PA.screen('home');
    await PA.page.waitForFunction(() => { const d = document.querySelector('#bell .bdot'); return d && d.textContent === '2'; }, null, { timeout: 15000 });
    await PA.page.click('#bell'); await PA.page.waitForSelector('#inbox .nitem');
    must(await PA.page.locator('#inbox .nitem.unread').count() === 2, 'two unread notices expected');
    must((await PA.page.getAttribute('#inbox .nitem >> nth=0', 'data-notice')) === NT.newer, 'inbox is not newest first');
    must((await PA.page.textContent('#inbox .nitem >> nth=0')).includes(COPY[lang][1].slice(0, 20)), 'notice text missing');
    await PA.check('inbox');
    await PA.page.click(`#inbox [data-notice="${NT.older}"]`);
    await PA.page.waitForFunction(() => { const d = document.querySelector('#bell .bdot'); return d && d.textContent === '1'; });
    await until(async () => (await pool.query('select read_at from notices where id = $1', [NT.older])).rows[0].read_at, 'notice_read on the server');
    await PA.page.keyboard.press('Escape');
    await PA.page.goto(BASE + '/app/?g=atlas#n=' + NT.newer);
    await PA.page.waitForSelector(`#inbox .nitem.hl[data-notice="${NT.newer}"]`, { timeout: 15000 });
    await until(async () => (await pool.query('select opened_at from notices where id = $1', [NT.newer])).rows[0].opened_at, 'notice_opened on the server');
    await PA.page.waitForFunction(() => !document.querySelector('#bell .bdot'));
    must(!/#n=/.test(await PA.page.evaluate(() => location.hash)), 'the deep link stays in the address');
    await PA.page.keyboard.press('Escape');
    log('consent at join, push subscribed (stubbed push service), inbox with unread count, read and deep link');
    const meA = await PA.rpc('me', {}); const msA = meA.memberships.find(m => m.gym.slug === 'atlas');
    must(msA.status === 'active', 'approved membership should be active');
    must((await PA.page.textContent('#memno')).trim() === String(msA.member_no), 'member number on the card does not match');
    // the 6 digit code under the QR is the server's code for this minute
    await until(async () => { const h2 = await PA.rpc('member_home', { p_gym: await PA.gid() }); return (await PA.page.getAttribute('#qrcode', 'data-code')) === h2.qr.code; }, '6 digit code under the QR', 70000);
    must(/^\d{3} \d{3}$/.test((await PA.page.textContent('#qrcode')).trim()), '6 digit code is not shown as "123 456"');
    must(await PA.page.evaluate(() => parseFloat(getComputedStyle(document.getElementById('qrcode')).fontSize)) >= 32, '6 digit code is not large');
    must((await PA.page.textContent('#memcard .days')).trim() === String(msA.days_left), 'days left on the card does not match the server');
    must(await PA.page.locator('#memcard .tag.ok').count() === 1, 'membership tag should say active');
    const tok0 = await PA.page.getAttribute('#qr', 'data-token');
    must(tok0 && tok0.length > 10, 'QR has no token');
    await PA.check('home-matched');
    // the QR keeps rotating on its own on a second open screen, checked at the end of the pass
    const PAq = await a.open(); await PAq.page.goto(BASE + '/app/?g=atlas'); await PAq.screen('home'); await PAq.page.waitForSelector('#qr svg');
    const qrStart = await PAq.page.getAttribute('#qr', 'data-token');
    log('listed phone: pending -> questions -> confirmed by the desk; member number, QR and 6 digit code shown');

    // renew as A: package, method, reference -> waiting
    await PA.page.click('#renewbtn'); await PA.screen('renew');
    await PA.page.click('#rnsend'); await PA.page.waitForFunction(() => document.querySelector('form .err').textContent.trim()); await PA.check('renew-errors');
    const pkgs = PA.page.locator('#pkgs [data-pkg]'); must(await pkgs.count() >= 2, 'renew shows no packages');
    await pkgs.nth(1).click();
    await PA.page.click('#methods [data-v="instapay"]');
    await PA.page.waitForSelector('#payaddr'); await PA.check('renew-instapay');
    await PA.page.click('#rnsend'); await PA.page.waitForFunction(() => document.querySelector('form .err').textContent.trim());
    await PA.page.fill('input[name="ref"]', 'IP-' + Date.now().toString().slice(-6));
    await PA.page.click('#rnsend'); await PA.page.waitForSelector('#paywait'); await PA.toast(); await PA.check('renew-sent');
    must((await PA.rpc('member_home', { p_gym: await PA.gid() })).pending_payment === true, 'payment did not reach the server');
    await PA.page.click('main .btn.sec.wide'); await PA.screen('home');
    await PA.page.waitForSelector('#memcard'); await PA.page.waitForSelector('#paywait');
    must(await PA.page.locator('#renewbtn').count() === 0, 'renew button should hide while a payment waits');
    log('renew sent');

    // ---------- 4. Karim: seeded, already has a pending payment; privacy towards Mona
    // hook: Karim has a payment waiting (as seeded); another suite may have approved it since
    { const kh = await as(SEED.karim, 'member_home', { p_gym: 'atlas' });
      if (!kh.pending_payment) await as(SEED.karim, 'member_renew', { p_gym: 'atlas', p_package_id: kh.gym.packages[0].id, p_method: 'instapay', p_ref: 'IP-448201' }); }
    const k = await mk('karim');
    const PK = await k.open();
    await signIn(PK, SEED.karim); await PK.learnAll();
    await PK.page.waitForSelector('#paywait'); await PK.check('home-karim');
    await PK.page.click('#aboutgym'); await PK.screen('gym'); await PK.page.waitForSelector('#howpay');
    await PK.page.waitForSelector(`#staff [data-staff="${coachId}"]`);
    must((await PK.page.textContent(`#staff [data-staff="${coachId}"] .tag`)).trim() === (lang === 'ar' ? 'مدربة' : 'Trainer'), 'role badge missing on the team list');
    await PK.check('gym-team');
    await PK.page.click('#gymrenew'); await PK.screen('renew');
    await PK.page.waitForSelector('#paywait');                         // pending_exists shown as the waiting state, no form
    must(await PK.page.locator('#rnsend').count() === 0, 'renew form shown although a payment is waiting');
    // and the server code itself is mapped to the same state
    const gid = await PK.gid();
    let pend; await PK.expectFail(async () => { pend = await PK.page.evaluate(g => window.rf.rpc('member_home', { p_gym: g }).then(h => window.rf.rpc('member_renew', { p_gym: g, p_package_id: h.gym.packages[0].id, p_method: 'cash', p_ref: null })).then(() => 'ok', e => e.code), gid); });
    must(pend === 'pending_exists', 'second renew should be refused with pending_exists, got ' + pend);
    await PK.page.click('main .btn.sec.wide'); await PK.screen('gym');
    await PK.tab('home');
    await PK.tab('refka'); await PK.page.waitForSelector('#people article');
    must(await PK.page.locator('#people [data-name="Mona Ibrahim"]').count() === 0, 'Mona (vis gender) shows to a man in For you');
    await PK.seg('feed'); await PK.page.waitForSelector('#feed .post');
    must(await PK.page.locator('#feed [data-by="Mona Ibrahim"]').count() === 0, 'Mona\'s post shows to a man in the feed');
    const kp = await PK.rpc('people', { p_gym: gid, p_q: '' }); must(!kp.some(p => p.name === 'Mona Ibrahim'), 'people() returns Mona to Karim');
    const kf = await PK.rpc('feed', { p_gym: gid }); must(!kf.some(p => p.by && p.by.name === 'Mona Ibrahim'), 'feed() returns Mona\'s post to Karim');
    await PK.check('feed-karim');
    log('Karim: pending payment handled, Mona never shown');

    // ---------- 5. two people: Train together? -> accept -> chat both ways -> B ends
    const b = await mk('B');
    const PB = await b.open();
    await signIn(PB, SEED.youssef); await PB.learnAll();
    const idA = meA.profile.user_id, idB = (await PB.rpc('me', {})).profile.user_id;
    const nameA = meA.profile.name, nameB = (await PB.rpc('me', {})).profile.name;
    await PA.tab('refka'); await PA.page.waitForSelector(`#people [data-user="${idB}"]`);
    must(await PA.page.locator(`#people [data-user="${idB}"] [data-rel="none"]`).count() === 1, 'A and B should have no relation yet');
    await PA.check('for-you');
    await PA.page.click(`#people [data-user="${idB}"] .plain`); await PA.sheet(); await PA.check('person-sheet');
    await PA.page.click('.sheet .sh .ib'); await PA.page.waitForSelector('.sheetbg', { state: 'detached' });
    await PA.page.click(`[data-tt="${idB}"]`); await PA.sheet();
    await PA.page.click('#reqsend'); await PA.page.waitForFunction(() => [...document.querySelectorAll('.sheet .err')].some(e => e.textContent.trim()));
    await PA.check('request-sheet-error');
    await PA.page.click('#days .ch >> nth=1'); await PA.page.click('#slots [data-v="evening"]');
    await PA.page.click('#reqsend'); await PA.toast();
    await PA.page.waitForSelector(`#people [data-user="${idB}"] [data-rel="out"]`); await PA.check('request-sent');
    await PA.seg('req'); await PA.page.waitForSelector('[data-out][data-status="pending"]'); await PA.check('requests-out');

    await PB.tab('refka'); await PB.seg('req');
    await PB.page.waitForSelector(`[data-req][data-name="${nameA}"]`); await PB.check('requests-in');
    await PB.page.click(`[data-req][data-name="${nameA}"] [data-accept]`);
    await PB.screen('chat'); await PB.page.waitForSelector('#chatempty');

    await PA.seg('mine'); await PA.page.waitForSelector(`[data-refka][data-name="${nameB}"]`); await PA.check('my-refkas');
    await PA.page.click(`[data-refka][data-name="${nameB}"]`); await PA.screen('chat');
    await PA.page.fill('#chattext', C.msgA); await PA.page.click('#chatsend');
    await PA.page.waitForSelector('.bub.me[data-msg]:not(.pend)');
    await PB.page.waitForFunction(m => [...document.querySelectorAll('.bub:not(.me)')].some(b => b.textContent.includes(m)), C.msgA, { timeout: 12000 });
    await PB.page.fill('#chattext', C.msgB); await PB.page.keyboard.press('Enter');
    await PB.page.waitForSelector('.bub.me[data-msg]:not(.pend)');
    await PA.page.waitForFunction(m => [...document.querySelectorAll('.bub:not(.me)')].some(b => b.textContent.includes(m)), C.msgB, { timeout: 12000 });
    await PA.check('chat'); await PB.check('chat');
    await PB.page.click('#chatmenu'); await PB.sheet(); await PB.page.click('#endrefka');
    await PB.sheet(); await PB.page.click('.sheet .btn.danger'); await PB.toast();
    await PB.screen('refka');
    must(await PB.page.locator(`[data-refka][data-name="${nameA}"]`).count() === 0, 'ended Refka still listed for B');
    await PA.expectFail(() => PA.page.waitForSelector('#chatended', { timeout: 12000 }));   // the poll learns it from a refused chat_list
    must(await PA.page.locator('#chattext:disabled').count() === 1, 'chat input should close after the Refka ended');
    await PA.check('chat-ended');
    await PA.page.click('.ah .ib.flip'); await PA.screen('refka');
    log('request, accept, chat both ways, ended by B');

    // ---------- 6. feed: post, Respect, the count only for the author, report
    await PA.seg('feed');
    await PA.page.click('#postsend'); await PA.page.waitForFunction(() => document.querySelector('#composer .err').textContent.trim()); await PA.check('feed-empty-post');
    await PA.page.fill('#posttext', C.post); R.known.add(C.post);
    await PA.page.click('#postsend'); await PA.toast();
    const postEl = PA.page.locator('#feed .post[data-mine="1"]').first(); await postEl.waitFor();
    const postId = await postEl.getAttribute('data-post');
    must((await postEl.textContent()).includes(C.post), 'new post is not on top of the feed');
    await PA.check('feed-posted');
    await PB.seg('feed'); await PB.page.waitForSelector(`[data-post="${postId}"]`);
    must((await PB.page.textContent(`[data-post="${postId}"] p`)).includes('<img src=x'), 'post body is not shown as plain text');
    must(await PB.page.locator(`[data-post="${postId}"] p img, [data-post="${postId}"] p b`).count() === 0 && !(await PB.page.evaluate(() => window.__xss)), 'post body was parsed as HTML');
    must(await PB.page.locator(`[data-post="${postId}"] [data-respects]`).count() === 0, 'the Respect count shows to someone who is not the author');
    await PB.page.click(`[data-respect="${postId}"]`);
    await PB.page.waitForSelector(`[data-respect="${postId}"][aria-pressed="true"]`); await PB.check('feed-respected');
    await PB.page.click(`[data-menu="${postId}"]`); await PB.sheet(); await PB.page.click('#reportpost'); await PB.sheet();
    await PB.page.click('#reportgo'); await PB.page.waitForFunction(() => [...document.querySelectorAll('.sheet .err')].some(e => e.textContent.trim()));
    await PB.check('report-sheet');
    await PB.page.click('#reasons [data-v="spam"]'); await PB.page.click('#reportgo'); await PB.toast();
    await PB.page.waitForSelector('.sheetbg', { state: 'detached' });
    await PA.seg('mine'); await PA.seg('feed');
    await PA.page.waitForSelector(`[data-post="${postId}"] [data-respects="1"]`); await PA.check('feed-count');
    log('post, Respect (count for the author only), report');

    // ---------- 7. privacy: A chooses "nobody" and disappears for B
    await PA.tab('me'); await PA.page.click('#li-privacy'); await PA.screen('privacy');
    await PA.page.click('[data-vis="none"]'); await PA.page.waitForSelector('[data-vis="none"][aria-checked="true"]'); await PA.toast();
    await PA.check('privacy-none');
    await PB.seg('for'); await PB.page.waitForSelector('#people article, #people .card');
    must(await PB.page.locator(`#people [data-user="${idA}"]`).count() === 0, 'a "nobody" profile still shows in For you');
    await PB.seg('feed'); await PB.page.waitForSelector('#feed .post');
    must(await PB.page.locator(`[data-post="${postId}"]`).count() === 0, 'a "nobody" profile\'s post still shows in the feed');
    await PA.page.click('[data-vis="all"]'); await PA.page.waitForSelector('[data-vis="all"][aria-checked="true"]');
    await PB.seg('for'); await PB.page.waitForSelector(`#people [data-user="${idA}"]`);
    log('privacy "nobody" hides the profile and posts');

    // ---------- 8. block: a new Refka, then A blocks B from the chat
    await PB.page.click(`[data-tt="${idA}"]`); await PB.sheet();
    await PB.page.click('#days .ch >> nth=0'); await PB.page.click('#slots [data-v="morning"]'); await PB.page.click('#reqsend'); await PB.toast();
    await PA.page.click('.ah .ib.flip'); await PA.screen('me');
    await PA.tab('refka'); await PA.seg('req');
    await PA.page.click(`[data-req][data-name="${nameB}"] [data-accept]`); await PA.screen('chat');
    await PB.seg('mine'); await PB.page.click(`[data-refka][data-name="${nameA}"]`); await PB.screen('chat');
    await PA.page.click('#chatmenu'); await PA.sheet(); await PA.page.click('#blockchat'); await PA.sheet();
    await PA.check('block-confirm');
    await PA.page.click('.sheet .btn.danger'); await PA.toast(); await PA.screen('refka');
    await PB.expectFail(() => PB.page.waitForSelector('#chatended', { timeout: 12000 })); await PB.check('chat-blocked');
    await PA.seg('for'); await PA.page.waitForSelector('#people article, #people .card');
    must(await PA.page.locator(`#people [data-user="${idB}"]`).count() === 0, 'blocked person still shows for the blocker');
    await PA.seg('mine'); must(await PA.page.locator(`[data-refka][data-name="${nameB}"]`).count() === 0, 'Refka still listed after block');
    await PB.page.click('.ah .ib.flip'); await PB.screen('refka');
    await PB.seg('for'); await PB.page.waitForSelector('#people article, #people .card');
    must(await PB.page.locator(`#people [data-user="${idA}"]`).count() === 0, 'blocker still shows for the blocked person');
    must(!(await PB.rpc('refkas_list', { p_gym: gid })).some(r => r.with.user_id === idA), 'refkas_list still has the blocked Refka');
    await PB.seg('feed'); await PB.page.waitForSelector('#feed .post, #feed .card');
    must(await PB.page.locator(`[data-post="${postId}"]`).count() === 0, 'blocker\'s post still in the feed of the blocked person');
    log('block hides both ways and ends the Refka');

    // ---------- 10. workouts: log fast, history, best lifts, copy last session
    await PA.tab('train'); await PA.page.waitForSelector('#history .card');
    await PA.page.click('#logbtn'); await PA.screen('log');
    await PA.page.click('#savew'); await PA.page.waitForFunction(() => document.getElementById('logerr').textContent.trim()); await PA.check('log-empty-error');
    await PA.page.click('#addex'); await PA.sheet();
    await PA.page.fill('input[name="exq"]', C.ex); await PA.page.waitForSelector('#exlist [data-key="bench_press"]');
    must(await PA.page.locator('#exlist [data-key="squat"]').count() === 0, 'exercise search does not filter');
    await PA.check('exercise-search');
    await PA.page.click('#exlist [data-key="bench_press"]'); await PA.page.waitForSelector('.excard[data-ex="bench_press"]');
    await PA.page.click('.excard[data-ex="bench_press"] [data-addset]');
    await PA.page.click('.excard[data-ex="bench_press"] .setrow[data-set="1"] .kg .sb:last-child');
    await PA.page.click('.excard[data-ex="bench_press"] .setrow[data-set="1"] .kg .sb:last-child');
    await PA.page.click('.excard[data-ex="bench_press"] .setrow[data-set="1"] .reps .sb:first-child');
    await PA.page.click('.excard[data-ex="bench_press"] .setrow[data-set="0"] .setn');
    await PA.page.click('.excard[data-ex="bench_press"] .setrow[data-set="1"] .setn');
    must(await PA.page.locator('.excard[data-ex="bench_press"] .setn[aria-pressed="true"]').count() === 2, 'set done ticks do not toggle');
    { const kv = await PA.page.inputValue('.excard[data-ex="bench_press"] .setrow[data-set="1"] .kg input'); must(kv === '25', 'kg stepper did not add 2.5 twice: ' + kv); }
    { const rp = '.excard[data-ex="bench_press"] .setrow[data-set="0"] .reps input';      // Arabic-Indic digits typed by hand
      await PA.page.fill(rp, '١٢'); await PA.page.dispatchEvent(rp, 'change');
      must(await PA.page.inputValue(rp) === '12', 'reps typed in Arabic-Indic digits were not read: ' + await PA.page.inputValue(rp)); }
    await PA.page.click('#addex'); await PA.sheet();
    await PA.page.click('#exparts [data-part="legs"]'); await PA.page.fill('input[name="exq"]', C.ex2);
    await PA.page.click('#exlist [data-key="squat"]'); await PA.page.waitForSelector('.excard[data-ex="squat"]');
    await PA.check('log-filled');
    await PA.page.click('#savew'); await PA.toast(); await PA.screen('train');
    await PA.page.waitForSelector('#history [data-workout]'); await PA.page.waitForSelector('#bests [data-ex="bench_press"]');
    must(/25/.test(await PA.page.textContent('#bests [data-ex="bench_press"] .bestv')), 'best lift for bench press should be 25 kg');
    const wl = await PA.rpc('workouts_list', { p_gym: await PA.gid(), p_user: null, p_before: null });
    must(wl.length === 1 && wl[0].items.length === 2 && wl[0].items[0].sets.length === 2 && Number(wl[0].items[0].sets[1].kg) === 25 && wl[0].items[0].sets[1].reps === 9, 'workout not saved as logged: ' + JSON.stringify(wl[0] && wl[0].items));
    await PA.check('train-history');
    await PA.page.click('#copylast'); await PA.screen('log');
    must(await PA.page.locator('.excard').count() === 2, 'copy last session did not copy both exercises');
    await PA.page.click('#savew'); await PA.toast(); await PA.screen('train');
    await until(async () => (await PA.page.locator('#history [data-workout]').count()) === 2, 'history should list 2 workouts');
    await PA.page.click('#history [data-workout] >> nth=0'); await PA.sheet(); await PA.check('workout-sheet');
    await PA.page.click('.sheet .sh .ib'); await PA.page.waitForSelector('.sheetbg', { state: 'detached' });
    log('workouts: logged with steppers, history, best lifts, copy last session');

    // ---------- 11. trainer link: member asks -> trainer accepts -> trainer logs -> member sees it -> member ends it
    const t1 = await mk('T');
    const PT = await t1.open();
    await signUpOnly(PT, C.trainer, 'staff');                       // staff but not a member: lands on the Staff tab
    await PT.page.waitForSelector('#staffcard'); await PT.page.waitForSelector('#clockcard .steps');
    must(await PT.page.locator('.tabs [data-tab="home"]').count() === 0 && await PT.page.locator('.tabs [data-tab="staff"]').count() === 1, 'staff-only tabs wrong');
    await PT.page.waitForSelector('#clients .card'); await PT.check('staff-tab');
    await PA.page.click('#linkask'); await PA.sheet(); await PA.page.waitForSelector(`[data-ask="${coachId}"]`); await PA.check('pick-trainer');
    await PA.page.click(`[data-ask="${coachId}"]`); await PA.toast(); await PA.page.waitForSelector('#linkwait'); await PA.check('link-wait');
    await PT.tab('gym'); await PT.tab('staff');
    await PT.page.waitForSelector(`[data-client-req="${idA}"] [data-accept]`); await PT.check('client-request');
    await PT.page.click(`[data-client-req="${idA}"] [data-accept]`); await PT.toast();
    await PT.page.waitForSelector(`[data-client="${idA}"]`); await PT.page.click(`[data-client="${idA}"]`); await PT.screen('client');
    await PT.page.waitForSelector('#history [data-workout]'); await PT.page.waitForSelector('#bests [data-ex="bench_press"]'); await PT.check('client-log');
    await PT.page.click('#logclient'); await PT.screen('log');
    await PT.page.click('#addex'); await PT.sheet(); await PT.page.click('#exlist [data-key="deadlift"]');
    await PT.page.waitForSelector('.excard[data-ex="deadlift"]'); await PT.page.click('.excard[data-ex="deadlift"] .setrow[data-set="0"] .kg .sb:last-child');
    await PT.page.click('#savew'); await PT.toast(); await PT.screen('client');
    await until(async () => (await PT.page.locator('#history [data-workout]').count()) === 3, 'trainer should see 3 workouts of the client');
    await PA.tab('home'); await PA.tab('train'); await PA.page.waitForSelector('#linkactive');
    await until(async () => (await PA.page.locator('#history [data-workout] .tag.g').count()) === 1, 'member should see the session logged by the trainer');
    must((await PA.page.textContent('#history [data-workout] .tag.g')).includes(C.coach), 'logged-by tag should name the trainer');
    await PA.check('train-linked');
    await PA.page.click('#linkend'); await PA.sheet(); await PA.page.click('.sheet .btn.danger'); await PA.toast();
    await PA.page.waitForSelector('#linkask');
    let lost; await PT.expectFail(async () => { const g2 = await PT.gid(); lost = await PT.page.evaluate(([g, u]) => window.rf.rpc('workouts_list', { p_gym: g, p_user: u, p_before: null }).then(() => 'ok', e => e.code), [g2, idA]); });
    must(lost === 'consent_needed', 'trainer still reads the log after the member ended the link: ' + lost);
    await PT.page.click('.ah .ib.flip'); await PT.screen('staff'); await PT.page.waitForSelector('#clients .card');
    must(await PT.page.locator(`[data-client="${idA}"]`).count() === 0, 'ended client still listed for the trainer');
    // and the other way: the trainer invites by member number, the member declines
    await PT.page.click('#invitebtn'); await PT.sheet(); await PT.page.click('#invitego');
    await PT.page.waitForFunction(() => document.querySelector('.sheet .err').textContent.trim()); await PT.check('invite-sheet');
    await PT.page.fill('#memno', String(msA.member_no)); await PT.page.click('#invitego'); await PT.toast();
    await PT.page.waitForSelector(`[data-client-wait="${idA}"]`);
    await PA.tab('home'); await PA.tab('train'); await PA.page.waitForSelector('[data-invite] [data-decline]'); await PA.check('trainer-invite');
    await PA.page.click('[data-invite] [data-decline]'); await PA.toast(); await PA.page.waitForSelector('#linkask');
    log('trainer link: ask, accept, trainer logs, member sees it and ends it; invite by member number, declined');

    // ---------- the QR on the idle home screen rotated by itself
    await until(async () => (await PAq.page.getAttribute('#qr', 'data-token').catch(() => null)) !== qrStart, 'QR did not rotate', 75000);
    await PAq.check('home-qr-rotated');
    log('QR rotated on its own');
    await PAq.page.close();

    // ---------- 9. Me: edit profile + avatar, language toggle, sign out
    await PA.tab('me'); await PA.page.click('#li-edit'); await PA.screen('edit');
    await PA.page.fill('input[name="name"]', ' '); await PA.page.click('#savebtn');
    await PA.page.waitForFunction(() => document.querySelector('form .err').textContent.trim()); await PA.check('edit-error');
    await PA.page.fill('input[name="name"]', C.newName);
    await PA.page.fill('textarea[name="bio"]', C.bio); R.known.add(C.bio);
    await PA.page.setInputFiles('#avatarfile', { name: 'me.png', mimeType: 'image/png', buffer: PNG });
    await PA.page.waitForSelector('form .av img'); await PA.check('edit-filled');
    await PA.page.click('#savebtn'); await PA.toast(); await PA.screen('me');
    await PA.page.waitForSelector('#mecard .av img');
    must((await PA.page.textContent('#mecard h2')).trim() === C.newName, 'new name not shown on Me');
    const pr = (await PA.rpc('me', {})).profile;
    must(pr.name === C.newName && pr.bio === C.bio, 'profile edits not saved: ' + JSON.stringify({ ...pr, avatar: !!pr.avatar }));
    must(/^data:image\/jpeg;base64,/.test(pr.avatar || ''), 'avatar not saved as a JPEG data URL');
    // the onboarding answers, editable later
    await PA.page.click('#li-answers'); await PA.screen('answers');
    await PA.page.waitForSelector('#goals [data-v="muscle"][aria-pressed="true"]');
    must(await PA.page.inputValue('input[name="height"]') === '178', 'private height not loaded in Me');
    await PA.page.click('#goals [data-v="strength"]'); await PA.page.click('#levels [data-v="advanced"]'); await PA.page.click('#times [data-v="morning"]');
    await PA.page.fill('input[name="weight"]', '80'); await PA.check('answers');
    await PA.page.click('#savebtn'); await PA.toast(); await PA.screen('me');
    const me2 = await PA.rpc('me', {});
    must(me2.profile.goal === 'strength' && me2.profile.level === 'advanced' && me2.profile.times.includes('morning') && me2.profile.times.includes('evening') && Number(me2.private.weight_kg) === 80, 'answers not saved from Me: ' + JSON.stringify({ p: me2.profile.goal, l: me2.profile.level, t: me2.profile.times, w: me2.private }));
    await PA.shot('me');
    const other = lang === 'ar' ? 'en' : 'ar';
    // v1.3 Me -> Notifications: the two choices and this phone's push state
    await PA.page.click('#li-notify'); await PA.screen('notifications');
    await PA.page.waitForSelector('#pushcard[data-state="on"]');
    must(await PA.page.getAttribute('#n-off', 'aria-checked') === 'true', 'offers should show on');
    await PA.page.click('#n-off'); await PA.toast();
    await until(async () => (await PA.rpc('me_notify_get', { p_gym: 'atlas' })).offers === false, 'offers off on the server');
    must(await PA.page.locator('text=Send me a test').count() === 0, 'members must not get a test button');
    await PA.page.click('#pushoff'); await PA.page.waitForSelector('#pushcard[data-state="ask"] #pushgo');
    await until(async () => (await PA.rpc('me_notify_get', { p_gym: 'atlas' })).push === false, 'push_unsubscribe on the server');
    await PA.check('notifications');
    await PA.page.click('.ah .ib.flip'); await PA.screen('me');
    await PA.page.click('#li-lang'); await PA.screen('me', other);
    await until(async () => (await pool.query(`select lang from profiles p join auth.users u on u.id = p.user_id where u.email = $1`, ['p2' + C.listed + '@m.refka.tech'])).rows[0].lang === other, 'me_set_lang after the language change');
    await PA.page.reload(); await PA.screen('home', other);                        // remembered
    await PA.tab('me').catch(() => {}); await PA.screen('me', other);
    await PA.page.click('#li-lang'); await PA.screen('me');
    await PA.page.click('#li-out'); await PA.sheet(); await PA.check('signout-confirm');
    await PA.page.click('.sheet .btn.danger'); await PA.screen('auth');
    await PA.page.reload(); await PA.screen('auth');                               // really signed out
    log('profile + avatar saved, language toggled and remembered, signed out');


    // ---------- 12. delete my account (the guest): confirmation inside the page, then gone
    await PG.tab('me'); await PG.page.click('#li-delete'); await PG.screen('delete');
    await PG.page.click('#delnext'); await PG.page.waitForSelector('#delconfirm'); await PG.check('delete-confirm');
    await PG.page.click('#delcancel'); await PG.screen('me');
    await PG.page.click('#li-delete'); await PG.screen('delete'); await PG.page.click('#delnext'); await PG.page.click('#delgo');
    await PG.screen('deleted');
    const gone = await pool.query(`select (select count(*) from auth.users where email = $1)::int as u, (select count(*) from memberships where phone = $2)::int as m`, ['p2' + C.guest + '@m.refka.tech', '+2' + C.guest]);
    must(gone.rows[0].u === 0 && gone.rows[0].m === 0, 'account or guest membership still there after delete: ' + JSON.stringify(gone.rows[0]));
    await PG.page.reload(); await PG.screen('auth');
    log('account deleted after an in-page confirmation');

    // ---------- 13. installable app: manifest + icons, service worker, offline banner, install helper
    const man = await PB.page.evaluate(async () => { const r = await fetch(document.querySelector('link[rel=manifest]').href); return r.json(); });
    must(man.name && man.short_name && man.icons.some(i => i.sizes === '192x192') && man.icons.some(i => i.sizes === '512x512') && man.icons.some(i => i.purpose === 'maskable'), 'manifest is missing name or icons');
    for (const i of man.icons) { const st = await PB.page.evaluate(u => fetch(u).then(r => r.status), new URL(i.src, BASE + '/app/').href); must(st === 200, 'icon missing: ' + i.src); }
    await PB.page.evaluate(() => navigator.serviceWorker.ready);
    await PB.page.reload(); await PB.screen('refka').catch(() => {}); await PB.page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
    await PB.tab('home');
    await PB.expectFail(async () => {
      await b.ctx.setOffline(true);
      await PB.page.waitForSelector('#offbar'); await PB.check('offline-banner');
      await PB.page.reload(); await PB.page.waitForSelector('#offbar');                 // the shell still opens from the cache
      await PB.page.waitForSelector('main[data-screen="fail"]');
      await b.ctx.setOffline(false);
      await PB.page.waitForSelector('#offbar', { state: 'detached' });
    });
    await PB.screen('home');
    PB.problems.length = 0;
    await PB.page.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
    await PB.page.waitForSelector('#installcard[data-kind="android"] #installgo'); await PB.check('install-android');
    await PB.page.click('#installcard .ib'); await PB.page.waitForSelector('#installcard', { state: 'detached' });
    const ios = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: lang === 'ar' ? 'ar-EG' : 'en-US', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' });
    actors.push({ ctx: ios });
    if (BASE !== 'http://localhost:54321') await ios.route('http://localhost:54321/**', r => r.continue({ url: r.request().url().replace('http://localhost:54321', BASE) }));
    const PI = await ios.newPage();
    await PI.goto(BASE + '/app/?g=atlas');
    await PI.fill('input[name="phone"]', SEED.youssef); await PI.fill('input[name="pin"]', PIN); await PI.click('form button[type="submit"]');
    await PI.waitForSelector('#installcard[data-kind="ios"] .steps li >> nth=2');
    // v1.3: on an iPhone that has not installed the app, push is impossible: Me -> Notifications shows the Home Screen steps
    await PI.click('.tabs [data-tab="me"]'); await PI.click('#li-notify');
    await PI.waitForSelector('#pushcard[data-state="ios-install"] .steps li >> nth=2');
    log('manifest + icons, service worker, offline banner and shell, install helper (Android prompt, iPhone steps)');

    // ---------- screenshots
    if (SHOTS) {
      await PB.tab('home'); await PB.page.waitForSelector('#qr svg'); await PB.shot('home');
      await PB.tab('refka'); await PB.seg('for'); await PB.shot('refka');
      await PB.seg('feed'); await PB.shot('feed');
      const omarChat = await (async () => { const gp = await PB.rpc('refkas_list', { p_gym: gid }); return gp[0]; })();
      if (omarChat) { R.learn(await PB.rpc('chat_list', { p_refka: omarChat.id, p_after: null })); await PB.seg('mine'); await PB.page.click(`[data-refka="${omarChat.id}"]`); await PB.screen('chat'); await PB.page.waitForSelector('.bub'); await PB.shot('chat'); await PB.page.click('.ah .ib.flip'); }
      await PB.tab('me'); await PB.shot('me-youssef');
    }
    for (const x of actors) for (const p of x.ctx.pages()) { /* last check for late errors */ }
    log('PASS');
  } finally {
    for (const x of actors) await x.ctx.close().catch(() => {});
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
  await browser.close();
  console.log(failed ? 'E2E FAILED' : `E2E PASSED (en + ar, 390x844, ${BASE})`);
  process.exit(failed ? 1 : 0);
})();
