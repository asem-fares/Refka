// Owner console end to end test. Runs the whole journey in English and in Arabic at 390x844.
//   node app/owner/tests/e2e.js            against the local dev server (http://localhost:54321, see dev/READY)
//   RF_MOCK=1 RF_BASE=http://localhost:8099 node app/owner/tests/e2e.js   no backend: window.rf is replaced by tests/mock-api.js
// v1.1 journey (staff, money, attendance, claims, location, password reset) runs at 390x844 and 1366x768.
// Scripts and fonts are self-hosted (app/vendor, assets/fonts): the test fails if the page asks any other host.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.RF_BASE || 'http://localhost:54321';
const MOCK = !!process.env.RF_MOCK;
const SHOTS = process.env.RF_SHOTS || '';
const ATLAS = { email: 'owner@atlas.test', password: 'atlas1234' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFklEQVR4nGNkaGDACpiwC48sCWoAABFtAI8WMZq5AAAAAElFTkSuQmCC', 'base64');
const stamp = Date.now().toString(36);
const iso = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

const TXT = {
  en: { owner: 'Hany Test', gym: 'Iron House', gymAr: 'بيت الحديد', m1: 'Ahmed Ali', m2: 'Mona Samir', m3: 'Tarek Fathy', m4: 'Nour Emad' },
  ar: { owner: 'هاني تجربة', gym: 'Power Zone', gymAr: 'باور زون', m1: 'أحمد علي', m2: 'منى سمير', m3: 'طارق فتحي', m4: 'نور عماد' },
};

// Shared by both journeys: console/page errors, other hosts, and the per screen layout and language checks.
async function kit(browser, lang, L, viewport, extra) {
  const log = m => console.log(`[${lang} ${viewport.width}] ${m}`);
  const ctx = await browser.newContext(Object.assign({ viewport, locale: lang === 'ar' ? 'ar-EG' : 'en-US', permissions: ['clipboard-read', 'clipboard-write'] }, extra || {}));
  const origin = new URL(BASE).origin, foreign = [];
  const API = 'http://localhost:54321';   // app/config.js on localhost; another server (RF_BASE) gets these calls too
  await ctx.route('**/*', r => { const u = new URL(r.request().url());
    if (!MOCK && u.origin === API && origin !== API) return r.continue({ url: u.href.replace(API, origin) });
    if (u.origin !== origin && !/^(data|blob):/.test(u.protocol)) { foreign.push(u.href); return r.abort(); } return r.fallback(); });
  if (MOCK) await ctx.route('**/app/lib/api.js', r => r.fulfill({ contentType: 'application/javascript', body: fs.readFileSync(path.join(__dirname, 'mock-api.js'), 'utf8') }));
  const page = await ctx.newPage();
  const problems = []; let allowHttp = false; const known = new Set(Object.values(L));
  page.on('pageerror', e => problems.push('page error: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    // A refused request (wrong password, taken link...) is logged by the browser itself; allowed only where the test expects one.
    if (allowHttp && /Failed to load resource/.test(m.text())) return;
    problems.push('console error: ' + m.text());
  });
  const expectFail = async fn => { allowHttp = true; try { await fn(); await page.waitForTimeout(150); } finally { allowHttp = false; } };
  const must = (ok, msg) => { if (!ok) throw new Error(msg); };
  const rpc = (name, args) => page.evaluate(([n, a]) => window.rf.rpc(n, a), [name, args || {}]);
  const learn = v => { if (typeof v === 'string') { if (v.length > 1) known.add(v); } else if (v && typeof v === 'object') Object.values(v).forEach(learn); };
  let shot = 0;

  // Every screen: no sideways scroll, nothing sticking out, and no text in the other language.
  async function check(name) {
    const r = await page.evaluate(() => {
      const vw = window.innerWidth, out = [];
      for (const el of document.querySelectorAll('#app *, #layer *')) {
        if (el.closest('.chips.scroll')) continue;
        const b = el.getBoundingClientRect();
        if (b.width && b.height && (b.right > vw + 1 || b.left < -1)) out.push(el.tagName + '.' + el.className + ' ' + Math.round(b.left) + '..' + Math.round(b.right));
      }
      const small = [];
      for (const el of document.querySelectorAll('#app button, #app a, #layer button')) {
        const b = el.getBoundingClientRect(), hit = el.classList.contains('toggle') ? b.height + 12 : b.height;
        if (b.width && hit < 40 && !el.closest('.pwbox')) small.push(el.className + ' ' + Math.round(b.height));
      }
      const c = document.createElement('div');
      for (const id of ['app', 'layer']) c.appendChild(document.getElementById(id).cloneNode(true));
      c.querySelectorAll('input,textarea,code,.ltr,.plink,.pw,[lang],script,title').forEach(x => x.remove());
      return { over: document.documentElement.scrollWidth - vw, out: out.slice(0, 5), small: small.slice(0, 5), text: c.textContent, dir: document.documentElement.dir, lang: document.documentElement.lang };
    });
    must(r.lang === lang && r.dir === (lang === 'ar' ? 'rtl' : 'ltr'), `${name}: wrong lang/dir ${r.lang}/${r.dir}`);
    must(r.over <= 0, `${name}: horizontal overflow ${r.over}px`);
    must(!r.out.length, `${name}: elements outside the screen: ${r.out.join(' | ')}`);
    must(!r.small.length, `${name}: tap targets under 40px: ${r.small.join(' | ')}`);
    let text = r.text;
    for (const k of [...known].sort((a, b) => b.length - a.length)) text = text.split(k).join(' ');
    text = text.replace(/[\w.+-]+@[\w.-]+|Powered by Refka|Refka|PNG|JPG|QR/g, ' ');
    const leak = lang === 'ar' ? text.match(/[A-Za-z]{2,}[A-Za-z ]*/) : text.match(/[؀-ۿ]+[؀-ۿ ]*/);
    must(!leak, `${name}: other language leaking: "${leak && leak[0]}"`);
    must(!/[—–]/.test(text), `${name}: dash in copy`);
    must(!/\b[a-z]+_[a-z_0-9]+\b/.test(text), `${name}: raw key in copy: ${(text.match(/\b[a-z]+_[a-z_0-9]+\b/) || [])[0]}`);
    must(!problems.length, `${name}: ${problems.join(' ; ')}`);
    must(!foreign.length, `${name}: asked another host: ${foreign.slice(0, 3).join(' ')}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${lang}-${viewport.width}-${String(++shot).padStart(2, '0')}-${name}.png`), fullPage: true });
  }
  const screen = async name => {
    try { await page.waitForSelector(`main[data-screen="${name}"]`, { timeout: 15000 }); }
    catch (e) { const cur = await page.evaluate(() => { const m = document.querySelector('main'); return (m ? m.dataset.screen : 'none') + ' ' + location.hash + ' ' + ((document.querySelector('.err:not(:empty)') || {}).textContent || ''); }).catch(() => '?'); throw new Error(`waiting for screen ${name}, showing ${cur}; ${problems.join(' ; ')}`); }
    await page.waitForTimeout(120); await check(name);
  };
  const errShown = async sel => { await page.waitForFunction(s => [...document.querySelectorAll(s)].some(e => e.textContent.trim()), sel, { timeout: 8000 }); };
  const toast = async () => { await page.waitForSelector('#layer .toast', { timeout: 8000 }); };
  return { ctx, page, log, problems, known, expectFail, must, rpc, learn, check, screen, errShown, toast, foreign };
}

async function runLang(browser, lang) {
  const L = TXT[lang];
  const { ctx, page, log, problems, known, expectFail, must, rpc, learn, check, screen, errShown, toast } = await kit(browser, lang, L, { width: 390, height: 844 });
  const next = () => page.click('[data-act="next"]');
  const tab = async name => { await page.click(`.tabs [data-tab="${name}"]`); await screen(name); };
  const toScan = async () => { await tab('home'); await page.click('[data-act="scan"]'); await screen('scan'); };   // Scan opens from Home since v1.2
  const signOut = async () => {
    await tab('settings'); await page.click('[data-act="signout"]'); await page.click('#layer .sheet .btn.danger'); await screen('signin');
  };

  // ---------- 1. sign up
  await page.goto(BASE + '/app/owner/');
  await screen('signup');                                   // the language comes from the browser language
  await page.click('[data-act="auth"]'); await errShown('.field .err'); await check('signup-errors');
  const email = `e2e-${lang}-${stamp}@owner.test`;
  await page.fill('input[name="name"]', L.owner); await page.fill('input[name="email"]', email); await page.fill('input[name="password"]', 'secret-pass-1');
  await page.click('[data-act="auth"]');
  log('signed up ' + email);

  // ---------- 2. wizard
  await screen('setup-1');
  const slug = `e2e-${lang}-${stamp}`; known.add(slug);
  await page.fill('main .input.ltr', L.gym); await page.fill('main input[lang="ar"]', L.gymAr);
  must((await page.inputValue('.slugbox input')).length >= 3, 'link name was not suggested from the gym name');
  await page.fill('.slugbox input', 'a'); await errShown('.slugbox ~ .err'); await check('setup-1-slug-bad');
  await page.fill('.slugbox input', 'atlas');                // a live gym: found as taken while typing
  await page.waitForSelector('.slugbox.bad', { timeout: 8000 }); await page.waitForSelector('.field .chips .chip'); await check('setup-1-slug-taken');
  await expectFail(async () => { await next(); await errShown('main > .list > .err'); });   // and refused by the server too
  await page.fill('.slugbox input', slug); await page.waitForSelector('.slugbox.good', { timeout: 8000 });
  await next();

  await screen('setup-2');
  // no logo yet: Refka's colours, nothing to pick; a logo makes the gym's own look at once; Refka's colours stay one tap away
  must(await page.getAttribute('#look-seg [data-mode="refka"]', 'aria-checked') === 'true' && await page.isDisabled('#look-seg [data-mode="gym"]'), 'without a logo: Refka colours, gym colours not yet possible');
  await page.setInputFiles('main input[type="file"]', { name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('.lk-logo img'); await check('setup-2-logo');
  must(await page.getAttribute('#look-seg [data-mode="gym"]', 'aria-checked') === 'true', 'a logo should switch to the gym colours by itself');
  must(await page.locator('.lk-card').count() === 0 && await page.locator('.swatches').count() === 0, 'no palette to choose from');
  await page.click('#look-seg [data-mode="refka"]'); await page.click('#look-seg [data-mode="gym"]');
  await next(); await screen('setup-3');
  const gb = (await rpc('owner_get_gym', {})) || {};
  const br = (gb.gym || gb).brand || {};
  must(br.logo && br.theme === 'gym' && br.look && br.look !== 'refka' && br.primary, 'gym look from the logo not saved: ' + JSON.stringify(Object.assign({}, br, { logo: !!br.logo })));

  // hours: open every day 06:00 to midnight by default, two shifts suggested from them; women's hours on
  must(await page.locator('#gym-hours [data-block]').count() === 1 && await page.locator('#gym-shifts [data-shift]').count() === 2, 'hours and suggested shifts');
  // the suggested shifts follow the hours as he changes them
  await page.selectOption('#gym-hours [data-block="0"] select[data-k="start"]', '08:00');
  await page.selectOption('#gym-hours [data-block="0"] select[data-k="end"]', '23:00');
  must(await page.inputValue('#gym-shifts [data-shift="0"] select[data-k="start"]') === '08:00' && await page.inputValue('#gym-shifts [data-shift="1"] select[data-k="end"]') === '23:00', 'shifts did not follow the hours');
  await page.click('#audience [data-audience="women"]'); must(await page.isHidden('[data-act="women-hours"]'), "women's hours must hide for a women-only gym");
  await page.click('#audience [data-audience="mixed"]'); await page.click('[data-act="women-hours"]');
  await page.waitForSelector('#women-hours [data-block]'); await check('setup-3-hours');
  await next(); await screen('setup-4');
  const gh = (await rpc('owner_get_gym', {})) || {};
  const sg = (gh.gym || gh).settings || {};
  must(sg.hours[0].start === '08:00' && sg.hours[0].end === '23:00', 'hours not saved as picked: ' + JSON.stringify(sg.hours));
  must(sg.audience === 'mixed' && sg.hours.length === 1 && sg.women_hours.length === 1 && sg.shifts.length === 2 && sg.shifts[0].name && sg.shifts[0].name_ar, 'hours not saved: ' + JSON.stringify(sg));

  must(await page.locator('.pkg').count() === 4, 'expected 4 suggested packages');
  await next(); await errShown('main > .list > .err'); await check('setup-4-empty');           // no price yet
  await page.fill('.pkg[data-months="1"] [data-k="price"]', '500');
  await page.fill('.pkg[data-months="3"] [data-k="price"]', '1300');
  await page.click('.pkg[data-months="3"] .row .btn.link >> nth=0');                            // add an offer
  await page.fill('.pkg[data-months="3"] [data-k="before"]', '1500');
  await next(); await errShown('.pkg[data-months="3"] .field .err'); await check('setup-4-offer-needs-date');
  await page.fill('.pkg[data-months="3"] [data-k="until"]', iso(20));
  await page.click('.pkg[data-months="12"] .iconbtn');                                         // remove a suggestion
  await page.click('[data-act="pk-add"]');                                                    // add a package
  await page.fill('.pkg >> nth=3 >> [data-k="days"]', '60'); await page.fill('.pkg >> nth=3 >> [data-k="price"]', '950');
  await next();

  await screen('setup-5');
  must(await page.getAttribute('main .toggle', 'aria-checked') === 'true', 'cash at the desk should start on for a new gym');
  await page.click('main .toggle');                                                            // off: no way to pay left
  await next(); await errShown('main > .list > .err'); await check('setup-5-empty');           // need_pay, said in plain words
  await page.fill('main .field >> nth=0 >> input', 'e2e@instapay'); await page.fill('main .field >> nth=1 >> input', '010 1234 5678');
  await page.click('main .toggle');
  await next();

  await screen('setup-6');
  // the team: one receptionist on the morning shift, from the wizard
  await page.click('#team-quick [data-role="reception"]'); await page.fill('#team-quick input[name="name"]', L.m1 + (lang === 'ar' ? ' استقبال' : ' Desk'));
  await page.fill('#team-quick input[name="phone"]', '0109' + String(Date.now() % 1e7).padStart(7, '0') .slice(0, 7));
  await page.click('#team-quick [data-gshift="0"]'); await page.click('[data-act="team-add"]'); await toast();
  await page.waitForSelector('#team-list [data-staff]'); await check('setup-6-team');
  await next();

  await screen('setup-7');
  const ph = n => '0100' + String(Date.now() % 1e6).padStart(6, '0').slice(0, 5) + (lang === 'ar' ? 5 : 1) + n;
  const pk3 = lang === 'ar' ? '3 شهور' : '3 months';
  await page.fill('main textarea', [`${L.m1}\t${ph(1)}\t${pk3}\t31/12/2027`, `${L.m2}\t${ph(2).slice(1)}\t${lang === 'ar' ? 'ست' : 'f'}`, `${L.m3}\t12345`].join('\n'));
  await page.click('[data-act="imp-read"]');
  await page.waitForSelector('.irow.bad'); must(await page.locator('.irow').count() === 3, 'expected 3 rows in the preview');
  must(await page.locator('.irow.bad').count() === 1, 'expected exactly one row with an error'); await check('setup-7-preview');
  await page.click('.irow.bad .btn'); await page.waitForSelector('#layer .sheet'); await check('setup-7-fix-sheet');
  await page.fill('#layer .sheet input.ltr', ph(3)); await page.click('[data-act="row-ok"]');
  await page.click('[data-act="imp-hand"]'); await page.fill('#layer .sheet input >> nth=0', L.m4); await page.fill('#layer .sheet input.ltr', ph(4)); await page.click('[data-act="row-ok"]');
  must(await page.locator('.irow.bad').count() === 0, 'rows should be clean after the fix');
  await page.click('[data-act="imp-send"]'); await page.waitForSelector('#imp-result:not([hidden])');
  must(await page.locator('.irow').count() === 0, 'imported rows should leave the preview'); await check('setup-7-done');
  await next();

  await screen('setup-8');
  must(await page.locator('.navrow .pill.bad').count() === 0, 'review shows a missing required step');
  await page.click('[data-act="golive"]');

  // ---------- 3. live: link + QR + poster
  await screen('live');
  const link = await page.textContent('#member-link');
  must(link === `${new URL(BASE).origin}/app/?g=${slug}`, 'wrong member link: ' + link);
  must(await page.locator('#qr svg path').count() === 1, 'QR code missing');
  await page.click('[data-act="copy"]'); await toast();
  must(await page.evaluate(() => navigator.clipboard.readText()) === link, 'copy did not put the link on the clipboard');
  const pub = await rpc('gym_public', { p_slug: slug }); must(pub && pub.status === 'live', 'gym_public does not show the gym as live');
  await page.click('[data-act="poster"]'); await screen('poster');
  must(await page.locator('main .poster .qr svg').count() === 1, 'poster has no QR');
  await page.goBack(); await screen('live');
  await page.click('[data-act="to-home"]');
  log('wizard done, live at ' + link);

  // ---------- new gym: home, members, scan, settings
  await screen('home'); await page.waitForSelector('#needs-empty');
  must((await page.textContent('[data-stat="st_members"] b')).trim() === '4', 'home should count 4 members'); await check('home-empty');
  await page.reload(); await screen('home');                 // the session survives a reload
  await tab('members'); await page.waitForSelector('[data-member]');
  must(await page.locator('[data-member]').count() === 4, 'expected 4 imported members'); await check('members-new');
  await toScan();
  await expectFail(async () => { await page.fill('main input', 'not-a-code'); await page.click('[data-act="scan-send"]'); await page.waitForSelector('[data-result="bad"]'); });
  await check('scan-bad');
  await tab('settings');
  await page.click('[data-posts="approve"]'); await errShown('main .okmsg');
  await page.click('[data-act="cross"]'); await page.waitForTimeout(400);
  const st = (await rpc('owner_get_gym')).gym.settings; must(st.posts === 'approve' && st.cross === false, 'settings were not saved: ' + JSON.stringify(st));
  await page.click('[data-go="settings/packages"]'); await screen('settings-packages');
  must(await page.locator('.pkg').count() === 3, 'expected 3 saved packages');
  await page.fill('.pkg >> nth=0 >> [data-k="price"]', '550'); await page.click('[data-act="save"]'); await toast();
  must((await rpc('owner_get_gym')).packages.some(p => p.price === 550), 'package edit was not saved');
  await page.click('.bar .back'); await screen('settings');
  for (const s of ['gym', 'brand', 'pay']) { await page.click(`[data-go="settings/${s}"]`); await screen('settings-' + s); await page.click('[data-act="save"]'); await toast(); await page.click('.bar .back'); await screen('settings'); }
  await page.click('[data-go="link"]'); await screen('live'); await page.click('.bar .back'); await screen('settings');
  // language toggle is remembered
  const other = lang === 'ar' ? 'en' : 'ar';
  await page.click(`[data-lang="${other}"]`); await page.waitForFunction(o => document.documentElement.lang === o, other);
  await page.reload(); await page.waitForSelector('main[data-screen="settings"]');
  must(await page.evaluate(() => document.documentElement.lang) === other, 'language choice was not remembered');
  await page.click(`[data-lang="${lang}"]`); await screen('settings');
  await signOut();

  // ---------- 4. the seeded Atlas owner
  await expectFail(async () => { await page.fill('input[name="email"]', ATLAS.email); await page.fill('input[name="password"]', 'wrong-password'); await page.click('[data-act="auth"]'); await errShown('form > .err'); });
  await check('signin-wrong');
  await page.fill('input[name="password"]', ATLAS.password); await page.click('[data-act="auth"]');
  await page.waitForSelector('main[data-screen="home"]'); await page.waitForSelector('#needs .card, #needs-empty');
  learn(await rpc('owner_get_gym')); learn(await rpc('owner_home')); learn(await rpc('owner_members', { p_q: '' }));
  await check('home');
  const needs = async k => (await rpc('owner_home')).needs.filter(n => n.k === k);
  const before = { pay: await needs('pay'), guest: await needs('guest'), post: await needs('post') };
  for (const k of ['pay', 'guest', 'post']) must(before[k].length > 0, `Atlas has no "${k}" item waiting; the test needs one`);

  // approve a payment
  const pay = before.pay[0];
  await page.click(`.card[data-need="pay"][data-id="${pay.id}"] [data-act="approve"]`); await toast();
  await page.waitForSelector(`.card[data-id="${pay.id}"]`, { state: 'detached' });
  must(!(await needs('pay')).some(n => n.id === pay.id), 'payment is still waiting after approve');
  // approve a guest with a package and an end date
  const guest = before.guest[0];
  await page.click(`.card[data-need="guest"][data-id="${guest.id}"] [data-act="approve"]`);
  await page.waitForSelector('#layer .sheet select'); await check('guest-sheet');
  await page.selectOption('#layer .sheet select', { index: 0 }); await page.fill('#layer .sheet input[type="date"]', iso(45));
  await page.click('[data-act="guest-confirm"]'); await page.waitForSelector(`.card[data-id="${guest.id}"]`, { state: 'detached' });
  const gm = (await rpc('owner_members', { p_q: '' })).find(m => m.id === guest.id);
  must(gm && gm.status === 'active' && gm.ends === iso(45) && gm.package, 'guest was not accepted with package and end date: ' + JSON.stringify(gm));
  // hide a waiting post
  const post = before.post[0];
  await page.click(`.card[data-need="post"][data-id="${post.id}"] [data-act="hide"]`); await toast();
  await page.waitForSelector(`.card[data-id="${post.id}"]`, { state: 'detached' });
  must(!(await needs('post')).some(n => n.id === post.id), 'post is still waiting after hide');
  // a report, when there is one: mark done
  const rep = (await needs('report'))[0];
  if (rep) { await page.click(`.card[data-need="report"][data-id="${rep.id}"] [data-act="done"]`); await page.waitForSelector(`.card[data-id="${rep.id}"]`, { state: 'detached' }); must(!(await needs('report')).some(n => n.id === rep.id), 'report still open'); }
  await page.waitForTimeout(300); await check('home-after');
  log(`approved payment, accepted guest, hid post${rep ? ', closed report' : ''}`);

  // members: search + manual check-in
  await tab('members'); await page.waitForSelector('[data-member]');
  const all = await rpc('owner_members', { p_q: '' });
  const total = await page.locator('[data-member]').count(); must(total === Math.min(all.length, 300), 'member list does not match the server');
  const pick = all.find(m => m.id === guest.id);
  await page.fill('main input[type="search"]', pick.name);
  await page.waitForFunction(n => { const c = document.querySelectorAll('[data-member]'); return c.length >= 1 && c.length < n; }, total);
  must(await page.locator(`[data-member="${pick.id}"]`).count() === 1, 'search did not find the member'); await check('members-search');
  await page.fill('main input[type="search"]', 'zzzz-nobody'); await page.waitForSelector('main .empty'); await check('members-none');
  await page.fill('main input[type="search"]', pick.phone.replace(/^\+20/, '0'));
  await page.waitForSelector(`[data-member="${pick.id}"]`);
  const inToday = (await rpc('owner_home')).stats.checkins_today;
  await page.click(`[data-member="${pick.id}"] [data-act="checkin"]`); await errShown(`[data-member="${pick.id}"] .okmsg`);
  must((await rpc('owner_home')).stats.checkins_today === inToday + 1, 'manual check-in was not counted'); await check('members-checkin');
  await page.fill('main input[type="search"]', ''); await page.click('[data-f="soon"]'); await page.waitForTimeout(150); await check('members-chip');
  await page.click('[data-act="add-members"]'); await screen('members-add'); await page.click('.bar .back'); await screen('members');
  await toScan(); await tab('home');
  await signOut();
  must(!problems.length, problems.join(' ; '));
  await ctx.close();
  log('PASS');
}


// ================================================================ v1.1
const T11 = {
  en: { owner: 'Salma Owner', gym: 'Delta Fit', gymAr: 'دلتا فيت', m1: 'Hassan Ends Soon', m2: 'Rania Renew', m3: 'Khaled Listed', claim: 'Khaled K',
    hr: 'Baraa HR', rec: 'Mai Reception', cl: 'Saeed Cleaner', tr: 'Omar Trainer', note: 'Big order', close: 'Shift end' },
  ar: { owner: 'سلمى صاحبة الجيم', gym: 'Nile Fit', gymAr: 'نايل فيت', m1: 'حسن قرب يخلص', m2: 'رانيا تجديد', m3: 'خالد في القايمة', claim: 'خالد ك',
    hr: 'براء شؤون', rec: 'مي استقبال', cl: 'سعيد نضافة', tr: 'عمر كابتن', note: 'طلبية كبيرة', close: 'آخر الشيفت' },
};
const cairo = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: (+p.hour % 24) * 60 + +p.minute, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
};
const hhmm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

async function runV11(browser, lang, viewport) {
  const L = T11[lang], wide = viewport.width >= 1024, tag = `${lang}${viewport.width}${stamp}`.replace(/[^a-z0-9]/g, '');
  const K = await kit(browser, lang, L, viewport, { geolocation: { latitude: 30.4802591, longitude: 31.1824282, accuracy: 12 }, permissions: ['clipboard-read', 'clipboard-write', 'geolocation'] });
  const { ctx, page, log, must, rpc, learn, check, screen, errShown, toast, known, expectFail } = K;
  const tab = async name => { await page.click(`.tabs [data-tab="${name}"] >> visible=true`); };
  const n = Number(String(Date.now()).slice(-5)) + (lang === 'ar' ? 50000 : 0) + (wide ? 20000 : 0);
  const ph = k => '010' + String((n * 10 + k) % 1e8).padStart(8, '0');     // 01 0 + 8 digits, unique per run
  const P = { m1: ph(1), m2: ph(2), m3: ph(3), hr: ph(4), rec: ph(5), tr: ph(6) };
  const email = `e2e11-${tag}@owner.test`, pass = 'owner-pass-11', slug = `e2e11-${tag}`.slice(0, 30);
  known.add(slug); [L.m1, L.m2, L.m3, L.claim, L.hr, L.rec, L.cl, L.tr, L.note, L.close, L.gym, L.gymAr].forEach(x => known.add(x));
  const ownerIn = () => page.evaluate(([e, p]) => window.rf.ownerSignIn(e, p), [email, pass]);
  const out = () => page.evaluate(() => window.rf.signOut());
  const open = async hash => { await page.goto('about:blank'); await page.goto(BASE + '/app/owner/' + hash); };   // a fresh load, so the app reads the session again

  // ---------- setup by RPC: a live gym with three members (one ends in 3 days, one gets renewed at the desk, one to be claimed)
  await page.goto(BASE + '/app/owner/');
  await page.waitForSelector('main[data-screen]');
  const gym = await page.evaluate(async ([e, p, L, slug, P]) => {
    const rf = window.rf, iso = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    await rf.ownerSignUp(e, p, L.owner);
    const g = await rf.rpc('owner_create_gym', { p_name: L.gym, p_name_ar: L.gymAr, p_slug: slug });
    const pk = await rf.rpc('owner_upsert_package', { p: { name: '1 month', name_ar: 'شهر', months: 1, price: 500, active: true, sort: 1 } });
    await rf.rpc('owner_update_gym', { p_patch: { pay: { cash: true }, settings: { hours: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '06:00', end: '24:00' }], shifts: [{ name: 'Morning', name_ar: 'صباحي', start: '06:00', end: '15:00' }, { name: 'Evening', name_ar: 'مسائي', start: '15:00', end: '24:00' }] } } });
    await rf.rpc('owner_import_members', { p_rows: [{ phone: P.m1, name: L.m1, gender: 'm', package_id: pk.id, ends: iso(3) }, { phone: P.m2, name: L.m2, gender: 'f', package_id: pk.id, ends: iso(20) }, { phone: P.m3, name: L.m3, gender: 'm' }] });
    await rf.rpc('owner_go_live');
    return { id: g.id, pk: pk.id };
  }, [email, pass, L, slug, P]);
  learn(await rpc('owner_get_gym'));
  await open('#/home');
  await screen('home');
  if (wide) must(await page.isVisible('.tabs nav .side-brand'), 'desktop: no sidebar');
  else must(await page.isVisible('.tabs nav') && !(await page.isVisible('.tabs nav .side-brand')), 'phone: bottom bar changed');
  for (const t of ['home', 'members', 'money', 'reports', 'staff', 'settings']) must(await page.isVisible(`.tabs [data-tab="${t}"]`), 'owner should see tab ' + t);
  must(await page.isVisible('[data-act="scan"]'), 'owner should reach Scan from Home');

  // ending this week, with WhatsApp
  await page.waitForSelector('#ending [data-ending]');
  const wa = await page.getAttribute('#ending [data-ending] a[data-act="wa"]', 'href');
  must(wa && wa.startsWith('https://wa.me/2' + P.m1 + '?text='), 'WhatsApp link is not wa.me/<digits>: ' + wa);
  must(await page.locator('#ending [data-ending]').count() === 1, 'only one membership ends this week');
  await page.waitForSelector('[data-money="today"]'); await check('home-v11');
  // a tile opens the filtered member list
  await page.click('[data-stat="st_expiring"]'); await screen('members');
  must(await page.getAttribute('[data-f="soon"]', 'aria-selected') === 'true', 'tile did not open the "ending soon" filter');
  await page.waitForSelector('[data-member]'); must(await page.locator('[data-member]').count() === 1, 'ending soon should list one member');
  if (wide) {
    await page.click('[data-f="all"]');
    await page.waitForFunction(() => document.querySelectorAll('#members-table tbody tr').length >= 3, null, { timeout: 8000 });
    const names = () => page.$$eval('#members-table tbody tr', rs => rs.map(r => r.querySelector('td:nth-child(2) b').textContent));
    await page.click('[data-sort="ends"]');
    await page.waitForFunction(n => { const b = document.querySelector('#members-table tbody tr td:nth-child(2) b'); return b && b.textContent === n && document.querySelector('[data-sort="ends"]').closest('th').getAttribute('aria-sort') === 'ascending'; }, L.m1, { timeout: 8000 })
      .catch(async () => { throw new Error('sort by end date: ' + (await names()).join(', ')); });
    await page.click('[data-sort="ends"]');
    await page.waitForFunction(n => { const r = [...document.querySelectorAll('#members-table tbody tr td:nth-child(2) b')]; return r.length >= 3 && r[0].textContent !== n && document.querySelector('[data-sort="ends"]').closest('th').getAttribute('aria-sort') === 'descending'; }, L.m1, { timeout: 8000 })
      .catch(async () => { throw new Error('sort direction did not change: ' + (await names()).join(', ')); });
    await check('members-table');
  }
  log('home and members ok');

  // ---------- money: rows written by the desk through desk_sync
  const ms = await rpc('owner_members', { p_q: '' }); learn(ms);
  const m2 = ms.find(m => m.name === L.m2);
  const sync = await page.evaluate(async ([g, mid, pk, note, close]) => {
    const op = (kind, data) => ({ op_id: crypto.randomUUID(), kind, at: new Date(Date.now() - 6e4).toISOString(), data });
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());   // the gym's today, not UTC's
    const a = await window.rf.rpc('desk_sync', { p_gym: g, p_ops: [op('renew', { membership_id: mid, package_id: pk, amount: 450, method: 'cash' }), op('cash_in', { amount: 150, method: 'cash', category: 'supplements', note }), op('cash_out', { amount: 80, method: 'cash', category: 'electricity', note: null })] });
    const b = await window.rf.rpc('desk_sync', { p_gym: g, p_ops: [op('close_day', { counted_cash: 500, note: close })] });
    return [a, b];
  }, [gym.id, m2.id, gym.pk, L.note, L.close]);
  const res = [...sync[0].results, ...sync[1].results];
  must(res.length === 4 && res.every(r => r.ok), 'desk_sync refused an op: ' + JSON.stringify(res));
  await tab('money'); await screen('money');
  await page.waitForSelector('#money-totals');
  const tot = await page.$$eval('#money-totals .stat b', bs => bs.map(b => b.textContent.replace(/[^\d−-]/g, '')));
  must(tot[0] === '600' && tot[1] === '80' && tot[2] === '520', 'money totals in/out/net: ' + tot.join(' '));
  must(await page.locator('#money-rows [data-money-row]').count() === 3, 'expected 3 money rows');
  must(await page.locator('#by-method').count() === 1 && await page.locator('#by-category').count() === 1 && await page.locator('#by-staff').count() === 1, 'money splits missing');
  await page.waitForSelector('#closes [data-close="short"]');
  must((await page.getAttribute('#closes [data-diff]', 'data-diff')) === '-20', 'day close difference should be -20');
  await check('money-today');
  // the month so far is one day on the 1st (gym time): no day chart then, only the totals
  const firstOfMonth = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).endsWith('-01');
  await page.click('[data-range="month"]'); await page.waitForSelector(firstOfMonth ? '[data-range="month"].on, [data-range="month"][aria-checked="true"], #money-totals' : '#money-chart svg rect.bar-in'); await check('money-month');
  await page.click('[data-range="custom"]'); await page.waitForSelector('[data-act="range-apply"]');
  await page.click('[data-act="range-apply"]'); await page.waitForSelector('#money-totals'); await check('money-custom');
  log('money ok');

  // ---------- staff: reception, cleaner with a shift that started 90 minutes ago, trainer with a shift, HR
  await tab('staff'); await screen('staff'); await check('staff-empty');
  const addStaff = async (role, name, phone, shift) => {
    await page.click('[data-act="add-staff"]'); await screen('staff-new');
    await page.click(`[data-role="${role}"]`);
    await page.fill('input[name="name"]', name);
    if (phone) await page.fill('input[name="phone"]', phone);
    if (shift && shift.gym != null) {
      // one tap on one of the gym's shifts
      await page.click(`#shift-pick [data-gshift="${shift.gym}"]`);
    } else if (shift) {
      // custom hours instead of the gym's shifts
      await page.click('[data-act="shift-custom"]'); await page.click('#shift [data-act="block-add"]');
      for (const d of [0, 1, 2, 3, 4, 5, 6]) {
        const on = await page.getAttribute(`#shift [data-block="0"] [data-day="${d}"]`, 'aria-pressed') === 'true';
        if (on !== shift.days.includes(d)) await page.click(`#shift [data-block="0"] [data-day="${d}"]`);
      }
      await page.selectOption('#shift [data-block="0"] select[data-k="start"]', shift.start);
      await page.selectOption('#shift [data-block="0"] select[data-k="end"]', shift.end === '00:00' ? '24:00' : shift.end);
    }
    await check('staff-new-' + role);
    await page.click('[data-act="save"]'); await toast(); await screen('staff');
  };
  const now = cairo(), start = Math.max(0, Math.floor((now.min - 90) / 30) * 30);   // shift times are in half hours
  await addStaff('reception', L.rec, P.rec);
  await addStaff('cleaner', L.cl, null, { days: [0, 1, 2, 3, 4, 5, 6], start: hhmm(start), end: '00:00' });
  await addStaff('trainer', L.tr, P.tr, { days: [6, 1, 3], start: '10:00', end: '14:00' });
  await addStaff('hr', L.hr, P.hr, { gym: 1 });
  const staff = await rpc('staff_list', { p_gym: gym.id }); learn(staff);
  const S = k => staff.find(x => x.name === L[k]);
  must(S('cl') && S('cl').needs_login === false && !Object.values(S('cl').perms || {}).some(Boolean), 'cleaner should have no login and no permissions');
  const cs = (S('cl').shift || [])[0] || {};
  must(S('cl').shift.length === 1 && [...cs.days].sort().join() === '0,1,2,3,4,5,6' && cs.start === hhmm(start) && cs.end === '24:00', 'cleaner shift: ' + JSON.stringify(S('cl').shift));
  must(S('tr').shift && S('tr').shift[0].start === '10:00' && S('tr').shift[0].days.length === 3, 'trainer shift not saved: ' + JSON.stringify(S('tr').shift));
  must(S('rec').perms.desk && S('rec').perms.expenses && !S('rec').perms.money, 'reception permissions');
  must(S('hr').perms.staff && S('hr').perms.attendance && S('hr').perms.members && !S('hr').perms.money, 'HR permissions');
  must(S('hr').shift && S('hr').shift.length === 1 && S('hr').shift[0].start === '15:00' && S('hr').shift[0].end === '24:00', 'HR on the evening shift: ' + JSON.stringify(S('hr').shift));
  must(await page.locator('[data-staff]').count() === 4, 'staff list should show 4');
  await check('staff-list');
  // edit: the editor opens with the saved values and explains each permission
  await page.click(`[data-staff="${S('hr').id}"]`); await screen('staff-edit');
  must(await page.getAttribute('[data-perm="attendance"]', 'aria-checked') === 'true' && await page.getAttribute('[data-perm="money"]', 'aria-checked') === 'false', 'editor shows wrong permissions');
  await page.click('.bar .back'); await screen('staff');
  // the owner moves the evening shift: the people on it are offered the new times and move with it
  await open('#/settings/hours'); await screen('settings-hours');
  await page.selectOption('#gym-shifts [data-shift="1"] select[data-k="start"]', '16:00');
  await page.click('[data-act="save"]'); await page.waitForSelector('#layer .sheet'); await check('hours-move-staff');
  await page.click('#layer .sheet .btn.primary'); await toast();
  const moved = (await rpc('staff_list', { p_gym: gym.id })).find(x => x.name === L.hr);
  must(moved && moved.shift && moved.shift[0].start === '16:00', 'HR did not move with the evening shift: ' + JSON.stringify(moved && moved.shift));
  await open('#/staff'); await screen('staff');
  log('staff added');

  // ---------- attendance: the desk marks the cleaner in 30 minutes after the shift start (late)
  const markAt = new Date(Date.now() - Math.min(60, Math.max(0, now.min - 1)) * 6e4).toISOString();   // still today in Cairo, even just after midnight
  const mk = await page.evaluate(async ([g, sid, at]) => window.rf.rpc('desk_sync', { p_gym: g, p_ops: [{ op_id: crypto.randomUUID(), kind: 'staff_mark', at, data: { staff_id: sid, kind: 'in' } }] }), [gym.id, S('cl').id, markAt]);
  must(mk.results[0].ok, 'staff_mark refused: ' + JSON.stringify(mk));
  const lateOk = now.min >= 120;    // a shift that started 90 minutes ago (or a bit more) is still today in Cairo
  await page.click('[data-sub="attendance"]'); await screen('attendance');
  await page.waitForSelector(`#in-now [data-in="${S('cl').id}"]`);
  const card = `[data-att-staff="${S('cl').id}"]`;
  await page.waitForSelector(card);
  if (lateOk) must((await page.textContent(`${card} [data-k="at_late"] b`)).trim() !== '0', 'attendance report does not show the late arrival');
  must(await page.locator(`${card} [data-flag="desk_marked"]`).count() >= 1, 'desk mark flag missing');
  await page.click(`${card} [data-act="att-rows"]`);
  if (lateOk) await page.waitForSelector(`${card} .att-row .late`);
  await check('attendance');
  // correct the row with a reason: it gets the "edited" flag
  await page.click(`${card} [data-act="att-edit"]`); await page.waitForSelector('#layer .sheet [data-act="att-save"]');
  await page.click('[data-act="att-save"]'); await errShown('#layer .sheet .err'); await check('attendance-edit-noreason');
  await page.fill('#layer .sheet textarea', lang === 'ar' ? 'نسي يسجّل' : 'Forgot to mark');
  known.add(lang === 'ar' ? 'نسي يسجّل' : 'Forgot to mark');
  await page.click('[data-act="att-save"]'); await toast();
  await page.waitForSelector(`${card} [data-flag="edited"]`);
  await page.click('#flags-help summary'); await check('attendance-edited');
  log('attendance ok' + (lateOk ? ' (late shown)' : ' (late check skipped near Cairo midnight)'));

  // ---------- settings: location from the (mocked) phone position, desk link
  await tab('settings'); await screen('settings');
  await page.click('[data-go="settings/location"]'); await screen('settings-location');
  await page.click('[data-act="here"]'); await page.waitForSelector('#loc-acc:not([hidden])');
  must((await page.inputValue('input[name="lat"]')).startsWith('30.48025') && (await page.inputValue('input[name="lng"]')).startsWith('31.18242'), 'location was not filled from the phone');
  must((await page.getAttribute('[data-act="maps"]', 'href')).startsWith('https://www.google.com/maps?q=30.48'), 'Google Maps link');
  await page.fill('input[name="radius"]', '150');
  await page.click('[data-act="save"]'); await errShown('main .okmsg'); await check('location');
  const geo = (await rpc('owner_get_gym')).gym.geo;
  must(geo && Math.abs(geo.lat - 30.4802591) < 1e-6 && Math.abs(geo.lng - 31.1824282) < 1e-6 && geo.radius_m === 150, 'location not saved: ' + JSON.stringify(geo));
  await page.click('.bar .back'); await screen('settings');
  await page.click('[data-go="settings/desk"]'); await screen('settings-desk');
  must((await page.textContent('#desk-link')) === new URL(BASE).origin + '/app/desk/', 'desk link');
  await page.click('.bar .back'); await screen('settings');

  // ---------- other phones: a member claims a listed phone; HR and reception make their accounts once
  await out();
  await page.evaluate(async ([P, L, slug]) => {
    const rf = window.rf;
    await rf.memberSignUp(P.m3, '135790'); await rf.rpc('member_join', { p_slug: slug, p_name: L.claim, p_gender: 'm', p_birth_year: 1995 }); await rf.signOut();
    await rf.memberSignUp(P.hr, '111222'); await rf.rpc('staff_me'); await rf.signOut();
    await rf.memberSignUp(P.rec, '333444'); await rf.rpc('staff_me'); await rf.signOut();
  }, [P, L, slug]);
  await ownerIn(); await open('#/home'); await screen('home');
  const m3 = (await rpc('owner_members', { p_q: '' })).find(m => m.name === L.m3);
  must(m3 && m3.status === 'pending', 'claim should be pending: ' + JSON.stringify(m3));
  await page.waitForSelector(`.card[data-need="pending"][data-id="${m3.id}"]`); await check('home-claim');
  await page.click(`.card[data-need="pending"][data-id="${m3.id}"] [data-act="approve"]`); await toast();
  await page.waitForSelector(`.card[data-id="${m3.id}"]`, { state: 'detached' });
  must((await rpc('owner_members', { p_q: '' })).find(m => m.id === m3.id).status === 'active', 'claim approve did not activate');
  log('identity claim approved');

  // reset the HR PIN: shown once
  await tab('staff'); await screen('staff');
  await page.click(`[data-staff="${S('hr').id}"]`); await screen('staff-edit');
  await page.click('[data-act="reset-pin"]'); await page.click('#layer .sheet .btn.primary');
  await page.waitForSelector('#new-pin'); const pin = (await page.textContent('#new-pin')).trim();
  must(/^\d{6}$/.test(pin), 'new PIN not shown: ' + pin); await check('pin-shown');
  await page.click('[data-act="pin-done"]');

  // ---------- forgot password screen, then a reset from the email link
  await out(); await open('#/auth/in'); await screen('signin');
  let recover = null;
  if (!MOCK) await page.route('**/auth/v1/recover**', r => { recover = r.request().url(); r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await page.click('[data-act="forgot"]'); await screen('forgot');
  await page.fill('input[name="email"]', email); await page.click('[data-act="fp-send"]'); await page.waitForSelector('#fp-sent:not([hidden])');
  if (!MOCK) must(recover && decodeURIComponent(recover).includes(new URL(BASE).origin + '/app/owner/#reset'), 'reset email redirect: ' + recover);
  await check('forgot-sent');
  await ownerIn(); await open('#reset'); await screen('reset');
  await page.fill('input[name="password"]', 'brand-new-pass'); await page.fill('input[name="password2"]', 'brand-new-pass2');
  await page.click('[data-act="rp-save"]'); await errShown('form .field .err'); await check('reset-mismatch');
  await page.fill('input[name="password2"]', 'brand-new-pass'); await page.click('[data-act="rp-save"]'); await screen('home');
  await out();
  must(await page.evaluate(([e]) => window.rf.ownerSignIn(e, 'brand-new-pass').then(() => true, () => false), [email]), 'new password does not work');
  await out();
  log('forgot + reset ok');

  // ---------- HR signs in with phone + the new PIN: staff and attendance, no money
  await open('#/auth/staff'); await screen('signin-staff');
  await expectFail(async () => { await page.fill('input[name="phone"]', P.hr); await page.fill('input[name="pin"]', '000000'); await page.click('[data-act="auth"]'); await errShown('form > .err'); });
  await page.fill('input[name="pin"]', pin); await page.click('[data-act="auth"]');
  await screen('home');
  for (const t of ['home', 'members', 'reports', 'staff', 'settings']) must(await page.isVisible(`.tabs [data-tab="${t}"]`), 'HR should see tab ' + t);
  for (const t of ['money', 'scan']) must(!(await page.isVisible(`.tabs [data-tab="${t}"]`)), 'HR should not see tab ' + t);
  must(await page.locator('[data-money]').count() === 0, 'HR sees money on home');
  await tab('staff'); await screen('staff'); must(await page.locator('[data-staff]').count() === 4, 'HR should see the team');
  await page.click('[data-sub="attendance"]'); await screen('attendance');
  await page.goto(BASE + '/app/owner/#/money'); await screen('no-perm');
  await tab('settings'); await screen('settings');
  must(await page.locator('[data-go="settings/location"]').count() === 0, 'HR should not edit gym settings');
  await page.click('[data-act="signout"]'); await page.click('#layer .sheet .btn.danger');
  await page.waitForSelector('main[data-screen="signin-staff"], main[data-screen="signin"]');
  log('HR ok');

  // ---------- reception: the console is not for the desk role
  await open('#/auth/staff'); await screen('signin-staff');
  await page.fill('input[name="phone"]', P.rec); await page.fill('input[name="pin"]', '333444'); await page.click('[data-act="auth"]');
  await screen('no-access');
  for (const r of ['money', 'staff', 'staff/team', 'members']) { await page.goto(BASE + '/app/owner/#/' + r); await screen('no-access'); }
  must(await page.locator('.tabs').count() === 0, 'reception sees console tabs');
  await page.click('[data-act="signout"]'); await page.waitForSelector('main[data-screen="signin"], main[data-screen="signin-staff"]');
  log('reception kept out');

  must(!K.problems.length, K.problems.join(' ; '));
  await ctx.close();
  log('PASS');
}


// ================================================================ v1.2: Smart Manager parity
const XLSX = require(path.join(__dirname, '..', 'vendor', 'xlsx.full.min.js'));
const T12 = {
  en: { owner: 'Ahmed Owner', gym: 'Ego Test', gymAr: 'إيجو تجربة', tr: 'Kareem Coach', pass: 'Day pass', passAr: 'يوم واحد', massage: 'Massage', women: 'Women', men: 'Men' },
  ar: { owner: 'أحمد صاحب الجيم', gym: 'Ego Test', gymAr: 'إيجو تجربة', tr: 'كريم كابتن', pass: 'Day pass', passAr: 'يوم واحد', massage: 'مساج', women: 'ستات', men: 'رجالة' },
};
const dmy = n => { const d = new Date(Date.now() + n * 864e5); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
/** A Smart Manager "all members" export: Arabic headers, codes with leading zeros, dd/mm/yyyy dates, one real date cell. */
function smFile(tag, n) {
  const ph = k => '011' + String((n * 10 + k) % 1e8).padStart(8, '0');
  const rows = [
    ['#', 'اسم اللاعب', 'كود اللاعب', 'حالة العضوية', 'بداية الاشتراك', 'مدة الاشتراك', 'انتهاء الاشتراك', 'التليفون', 'التمارين المتبقية'],
    [1, 'إياد أحمد منير', '0000000555', 'نشط', dmy(-10), '1', dmy(20), ph(1), '0'],
    [2, 'مصطفى منير', `00${tag}1`, 'نشط', dmy(-5), '1', dmy(25), '', ''],
    [3, 'ممحمود خالد', '', 'غير نشط', dmy(-60), '1', dmy(-30), '', ''],
    [4, 'علي عماد', '0000000555', 'نشط', dmy(-3), '1', dmy(27), ph(4), ''],
    [5, 'نور السيد محمد', `00${tag}5`, 'نشط', dmy(-2), 'ست شهور + شهر', null, ph(5), ''],
    [6, 'tamara ahmed', `00${tag}6`, 'نشط', dmy(-1), '8 Sessions', dmy(27), ph(6), '6'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['G6'] = { t: 'd', v: new Date(Date.now() + 43 * 864e5), z: 'dd/mm/yyyy' };   // a real Excel date cell
  ['C2', 'C3', 'C5', 'C6', 'C7'].forEach(c => { if (ws[c]) ws[c].t = 's'; });
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'الأعضاء');
  return { buf: Buffer.from(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))), rows, ph };
}

async function runV12(browser, lang, viewport) {
  const L = T12[lang], wide = viewport.width >= 1024, tag = `${lang}${viewport.width}${stamp.slice(-5)}`.replace(/[^a-z0-9]/g, '');
  const K = await kit(browser, lang, L, viewport, { acceptDownloads: true });
  const { ctx, page, log, must, rpc, learn, check, screen, errShown, toast, known } = K;
  const tab = async name => { await page.click(`.tabs [data-tab="${name}"] >> visible=true`); };
  const n = Number(String(Date.now()).slice(-6)) + (lang === 'ar' ? 300000 : 0) + (wide ? 600000 : 0);
  const email = `e2e12-${tag}@owner.test`, slug = `e2e12-${tag}`.slice(0, 30);
  known.add(slug); Object.values(L).forEach(x => known.add(x));
  const file = smFile(tag, n);
  file.rows.forEach(r => r.forEach(c => { if (typeof c === 'string' && c) known.add(c); }));   // the file's own headers and cells are data
  ['smart-manager.xlsx', 'members.csv', 'tamara', 'ahmed'].forEach(x => known.add(x));
  ['Sessions', '8 Sessions'].forEach(x => known.add(x));
  const open = async hash => { await page.goto('about:blank'); await page.goto(BASE + '/app/owner/' + hash); };
  const download = async fn => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), fn()]); const p = await d.path(); return { name: d.suggestedFilename(), text: fs.readFileSync(p, 'utf8') }; };

  // ---------- a live gym with v2 packages, a trainer and two members, by RPC
  await page.goto(BASE + '/app/owner/'); await page.waitForSelector('main[data-screen]');
  const G = await page.evaluate(async ([e, L, slug, n]) => {
    const rf = window.rf, iso = k => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10), ph = k => '012' + String((n * 10 + k) % 1e8).padStart(8, '0');
    await rf.ownerSignUp(e, 'owner-pass-12', L.owner);
    const g = await rf.rpc('owner_create_gym', { p_name: L.gym, p_name_ar: L.gymAr, p_slug: slug });
    const m30 = await rf.rpc('owner_upsert_package', { p: { name: '1 month', name_ar: 'شهر', kind: 'membership', days: 30, months: 1, category: L.men, price: 500, guest_passes: 1, active: true, sort: 30 } });
    const pt8 = await rf.rpc('owner_upsert_package', { p: { name: '8 PT sessions', name_ar: '8 حصص تدريب خاص', kind: 'pt', days: 28, months: 1, sessions: 8, category: 'PT', price: 1200, active: true, sort: 5028 } });
    await rf.rpc('owner_update_gym', { p_patch: { pay: { cash: true } } });
    await rf.rpc('owner_import_members', { p_rows: [{ phone: ph(1), name: 'Sara Due', gender: 'f', package_id: m30.id, ends: iso(10) }, { phone: ph(2), name: 'Hany Freeze', gender: 'm', package_id: m30.id, ends: iso(15) }] });
    await rf.rpc('owner_go_live');
    const tr = await rf.rpc('staff_upsert', { p_gym: g.id, p: { name: L.tr, phone: ph(3), role_key: 'trainer', role_label: 'Trainer', role_label_ar: 'كابتن', perms: { train: true }, needs_login: true } });
    return { id: g.id, m30: m30.id, pt8: pt8.id, tr: tr.id };
  }, [email, L, slug, n]);
  ['Sara Due', 'Hany Freeze', '1 month', '8 PT sessions', 'Trainer', 'PT'].forEach(x => known.add(x));
  log('gym ready');

  // ---------- packages v2: grouped by category, a women's package with every option, and a single item
  await open('#/settings/packages'); await screen('settings-packages');
  must(await page.locator(`.pk-group[data-cat="${L.men}"] .pkg`).count() === 1 && await page.locator('.pk-group[data-cat="PT"] .pkg').count() === 1, 'packages are not grouped by category');
  // a new card takes the focus on its price: tag it so the test follows it when it moves to its category
  const addPk = async id => { await page.click('[data-act="pk-add"]'); await page.waitForFunction(() => document.activeElement && document.activeElement.closest('.pkg')); await page.evaluate(i => { document.activeElement.closest('.pkg').id = i; }, id); return '#' + id; };
  const wcard = await addPk('pk-w');
  await page.fill(`${wcard} [data-k="category"]`, L.women); await page.press(`${wcard} [data-k="category"]`, 'Tab');
  await page.waitForSelector(`.pk-group[data-cat="${L.women}"] ${wcard}`);
  await page.click(`${wcard} [data-days="45"]`); await page.fill(`${wcard} [data-k="price"]`, '700');
  await page.click(`${wcard} [data-act="more"]`);
  await page.fill(`${wcard} [data-k="sessions"]`, '12'); await page.fill(`${wcard} [data-k="guests"]`, '2'); await page.fill(`${wcard} [data-k="freeze"]`, '7');
  await page.fill(`${wcard} [data-k="inbody"]`, '1'); await page.fill(`${wcard} [data-k="steam"]`, '2');
  await page.click(`${wcard} [data-act="extra-add"]`); await page.fill(`${wcard} .extra-row input >> nth=0`, L.massage); await page.fill(`${wcard} .extra-row input >> nth=1`, '1');
  await check('packages-v2-women');
  const scard = await addPk('pk-s');
  await page.fill(`${scard} [data-k="category"]`, ''); await page.press(`${scard} [data-k="category"]`, 'Tab');
  await page.click(`${scard} [data-pkind="single"]`); await page.fill(`${scard} [data-k="price"]`, '100');
  await page.click(`${scard} [data-act="more"]`); await page.fill(`${scard} input.ltr[dir="ltr"]:not([data-k])`, L.pass); await page.fill(`${scard} input[lang="ar"]`, L.passAr);
  must(await page.isHidden(`${scard} [data-k="days"]`), 'a single item has no duration');
  await check('packages-v2-single');
  await page.click('[data-act="save"]'); await page.waitForSelector('#layer .toast, main .err:not(:empty)', { timeout: 10000 });
  const saveErr = await page.$$eval('main .err', es => es.map(e => e.textContent.trim()).filter(Boolean).join(' | '));
  must(!saveErr, 'packages save: ' + saveErr);
  const pks = (await rpc('owner_get_gym')).packages; learn(pks);
  const W = pks.find(p => p.category === L.women), P1 = pks.find(p => p.kind === 'single');
  must(W && W.days === 45 && W.sessions === 12 && W.guest_passes === 2 && W.freeze_days === 7 && W.price === 700, 'women package fields: ' + JSON.stringify(W));
  const exs = Object.fromEntries(Object.entries((W && W.extras) || {}).map(([k, v]) => [k.toLowerCase(), v]));   // the server keeps extra names in lower case
  must(exs.inbody === 1 && exs.steam === 2 && exs[L.massage.toLowerCase()] === 1, 'extras: ' + JSON.stringify(W && W.extras));
  known.add(L.massage.toLowerCase());
  must(P1 && P1.price === 100 && P1.name === L.pass && !P1.days, 'single item: ' + JSON.stringify(P1));
  log('packages v2 ok');

  // ---------- import the Smart Manager export
  await open('#/members/add'); await screen('members-add');
  await page.click('[data-go="members/import"]'); await screen('members-import');
  await page.setInputFiles('input[data-act="imx-file"]', { name: 'smart-manager.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file.buf });
  await page.waitForSelector('#imx-sum');
  const colOf = async f => page.$eval(`select[data-col="${f}"]`, s => s.value);
  must(await colOf('name') === '1' && await colOf('card_code') === '2' && await colOf('phone') === '7' && await colOf('starts') === '4' && await colOf('ends') === '6' && await colOf('duration') === '5' && await colOf('visits_left') === '8',
    'column guesses: ' + JSON.stringify(await page.$$eval('select[data-col]', ss => ss.map(s => s.dataset.col + '=' + s.value))));
  const sum = async k => Number((await page.textContent(`#imx-sum [data-k="${k}"] b`)).replace(/[^\d]/g, ''));
  must(await sum('ok') === 4 && await sum('bad') === 2 && await sum('nophone') === 1, `import preview counts ok/bad/nophone: ${await sum('ok')}/${await sum('bad')}/${await sum('nophone')}`);
  must(await page.$eval('select[data-pkmap="1"]', s => s.value) === 'p:' + G.m30, '"1" should map to the 30 day package');
  must((await page.$eval('select[data-pkmap="8 Sessions"]', s => s.value)) === 'p:' + G.pt8, '"8 Sessions" should map to the 8 session PT package');
  must((await page.$eval('select[data-pkmap="ست شهور + شهر"]', s => s.value)) === 'new', 'an unknown package should become a new hidden one');
  await page.click('[data-view="bad"]'); await page.waitForSelector('#imx-preview .irow.bad');
  must(await page.locator('#imx-preview .irow').count() === 2, 'problem filter');
  await check('import-preview');
  const bad = await download(() => page.click('[data-act="imx-bad-csv"]'));
  must(bad.text.charCodeAt(0) === 0xFEFF && bad.text.split('\r\n').length >= 3, 'problem rows CSV');
  await page.click('[data-act="imx-send"]'); await page.waitForSelector('#imx-result:not([hidden])', { timeout: 30000 });
  await check('import-done');
  const all1 = await rpc('owner_members', { p_q: '', p_filter: { limit: 2000 } });
  const rows1 = Array.isArray(all1) ? all1 : all1.rows;
  must(rows1.length === 6, 'members after import: ' + rows1.length);
  const coded = rows1.find(m => m.card_code === '0000000555');
  must(coded && coded.visits_left === 0 && coded.ends, 'imported member with code, visits and end date: ' + JSON.stringify(coded));
  const nophone = rows1.find(m => m.card_code === `00${tag}1`); must(nophone && !nophone.phone, 'phone-less member with a code');
  const half = rows1.find(m => m.card_code === `00${tag}5`); must(half && half.ends && half.package, 'real Excel date cell and new package: ' + JSON.stringify(half));
  // safe to run again: nothing is added twice
  await page.setInputFiles('input[data-act="imx-file"]', { name: 'smart-manager.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: file.buf });
  await page.waitForSelector('#imx-sum'); await page.click('[data-act="imx-send"]'); await page.waitForFunction(() => /\d/.test(document.querySelector('#imx-result').textContent) && !document.querySelector('#imx-result').hidden, null, { timeout: 30000 });
  const all2 = await rpc('owner_members', { p_q: '', p_filter: { limit: 2000 } });
  must((Array.isArray(all2) ? all2 : all2.rows).length === 6, 're-import added members twice');
  // a CSV export works too (UTF-8 with BOM, Arabic headers)
  const csv = '﻿' + 'اسم اللاعب,كود اللاعب,التليفون,انتهاء الاشتراك\r\n' + `سلمى من ملف,00${tag}9,,${dmy(30)}\r\n`;
  known.add('سلمى من ملف');
  await page.setInputFiles('input[data-act="imx-file"]', { name: 'members.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await page.waitForFunction(() => document.querySelector('#imx-sum [data-k="ok"] b') && document.querySelector('#imx-sum [data-k="ok"] b').textContent.trim() === '1', null, { timeout: 8000 });
  await page.click('[data-act="imx-send"]'); await page.waitForFunction(() => !document.querySelector('#imx-result').hidden, null, { timeout: 30000 });
  learn(await rpc('owner_get_gym')); learn(await rpc('owner_members', { p_q: '', p_filter: { limit: 2000 } }));
  log('import ok');

  // ---------- the desk sells: renewal with a discount and an installment, refund, PT with commission, a guest, a freeze
  const mem = (await rpc('owner_members', { p_q: '', p_filter: { limit: 2000 } })); const ms = Array.isArray(mem) ? mem : mem.rows;
  const sara = ms.find(m => m.name === 'Sara Due'), hany = ms.find(m => m.name === 'Hany Freeze');
  const ops = await page.evaluate(async ([G, sara, hany]) => {
    const op = (kind, data) => ({ op_id: crypto.randomUUID(), kind, at: new Date(Date.now() - 6e4).toISOString(), data });
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());   // the gym's today, not UTC's
    return window.rf.rpc('desk_sync', { p_gym: G.id, p_ops: [
      op('renew', { membership_id: sara, package_id: G.m30, amount: 300, discount: 50, method: 'cash', due_date: day }),
      op('refund', { membership_id: sara, amount: 40, method: 'cash', reason: 'Double paid' }),   // at most what was paid
      op('pt_sell', { membership_id: hany, staff_id: G.tr, package_id: G.pt8, amount: 1200, discount: 0, method: 'cash', commission_pct: 30 }),
      op('guest_visit', { membership_id: sara, guest_name: 'Mona Guest', guest_phone: null }),
      op('freeze', { membership_id: hany, from: day, days: 7, note: 'Travel' }),   // beyond the package days: owner with a note
    ] });
  }, [G, sara.id, hany.id]);
  must(ops.results.every(r => r.ok), 'desk ops: ' + JSON.stringify(ops.results.map(r => [r.ok, r.code])));
  const ptSub = ops.results[2].result && ops.results[2].result.pt_sub_id;
  if (ptSub) await page.evaluate(async ([g, id]) => window.rf.rpc('desk_sync', { p_gym: g, p_ops: [{ op_id: crypto.randomUUID(), kind: 'pt_attend', at: new Date().toISOString(), data: { pt_sub_id: id } }] }), [G.id, ptSub]);
  ['Mona Guest', 'Double paid', 'Travel'].forEach(x => known.add(x));

  // ---------- dashboard
  await open('#/home'); await screen('home');
  await page.waitForSelector('#hour-chart svg');
  const stat = async k => (await page.textContent(`[data-stat="${k}"] b`)).replace(/[^\d]/g, '');
  must(await stat('st_frozen') === '1', 'frozen tile: ' + await stat('st_frozen'));
  must(await stat('st_pt') === '1', 'PT tile');
  must(Number(await stat('st_balance')) === 150, 'balance due tile: ' + await stat('st_balance'));
  must(await page.isVisible('#gender-split'), 'men and women split');
  must(await page.locator('.card[data-need="installment_due"]').count() === 1, 'installment due card');
  await check('dashboard');
  await page.click('[data-stat="st_frozen"]'); await screen('members');
  must(await page.getAttribute('[data-f="frozen"]', 'aria-selected') === 'true', 'frozen tile opens the frozen filter');
  await page.waitForFunction(() => document.querySelectorAll('[data-member]').length === 1);
  // members: add a phone to the member who came without one, and export
  await page.click('[data-f="all"]'); await page.fill('main input[type="search"]', `00${tag}1`);
  await page.waitForFunction(id => { const r = document.querySelectorAll('[data-member]'); return r.length === 1 && r[0].dataset.member === id; }, nophone.id);
  await page.click(`[data-member="${nophone.id}"] [data-act="member-edit"]`); await page.waitForSelector('#layer .sheet input[name="m-phone"]');
  const newPhone = '0155' + String(n % 1e7).padStart(7, '0');
  await page.fill('#layer .sheet input[name="m-phone"]', newPhone); await check('member-edit');
  await page.click('[data-act="member-save"]'); await toast();
  const upd = (await rpc('owner_members', { p_q: `00${tag}1`, p_filter: { limit: 5 } })); const u1 = (Array.isArray(upd) ? upd : upd.rows)[0];
  if (!(u1 && u1.phone === '+2' + newPhone)) { const allm = await rpc('owner_members', { p_q: '', p_filter: { limit: 50 } }); throw new Error('phone was not added: ' + JSON.stringify(u1) + ' sheet title: ' + JSON.stringify((allm.rows || allm).map(m => [m.name, m.card_code, m.phone]))); }
  await page.fill('main input[type="search"]', '');
  const ex = await download(() => page.click('[data-act="mem-export"]'));
  must(ex.text.charCodeAt(0) === 0xFEFF && ex.text.split('\r\n').filter(Boolean).length === 1 + 7, 'members CSV: ' + ex.text.split('\r\n').length + ' lines');
  must(ex.name.endsWith('.csv'), 'members CSV name');
  log('dashboard and members ok');

  // ---------- reports
  await tab('reports'); await screen('reports');
  const rep = async (k, rk) => { await page.click(`[data-report="${k}"]`); await page.waitForFunction(x => location.hash.includes('/' + x + '/') && document.querySelector('#report-totals, #report-empty'), k); if (rk) { await page.click(`[data-range="${rk}"]`); await page.waitForFunction(r => location.hash.endsWith('/' + r), rk); } await page.waitForSelector('#report-totals'); await page.waitForTimeout(200); };
  const rowsN = async () => page.locator('#report-table tbody tr, #report-cards [data-row]').count();
  const total = async k => (await page.textContent(`#report-totals [data-total="${k}"] b`)).replace(/[^\d]/g, '');
  await rep('subs', 'today'); must(await rowsN() >= 1, 'memberships report rows'); await check('report-subs');
  const dl = await download(() => page.click('[data-act="report-csv"]'));
  must(dl.text.charCodeAt(0) === 0xFEFF && dl.name.startsWith('refka-subs-'), 'report CSV: ' + dl.name);
  await rep('payments'); must(Number(await total('rt_amount')) >= 1500, 'payments total: ' + await total('rt_amount'));
  await rep('installments'); must(await rowsN() === 1, 'installments rows'); await check('report-installments');
  await rep('discounts'); must(await total('rt_discounts') === '50', 'discounts total'); must(await page.isVisible('#disc-by-staff'), 'discounts by staff');
  await rep('refunds'); must(await total('rt_refunds') === '40', 'refunds total');
  await rep('pt'); must(await total('rt_commission') === '360', 'PT commission: ' + await total('rt_commission')); await check('report-pt');
  await rep('inactive'); must(await rowsN() >= 5, 'stopped coming: ' + await rowsN());
  must(await page.locator('[data-act="wa"]').count() >= 1, 'WhatsApp links on stopped coming'); await check('report-inactive');
  await rep('guests'); must(await rowsN() === 1, 'guests log');
  log('reports ok');

  // ---------- new permission flags
  await tab('staff'); await screen('staff'); await page.click(`[data-staff="${G.tr}"]`); await screen('staff-edit');
  must(await page.locator('[data-perm="discount"]').count() === 1 && await page.locator('[data-perm="refund"]').count() === 1, 'discount and refund switches');
  await check('perms-v12');

  must(!K.problems.length, K.problems.join(' ; '));
  await ctx.close();
  log('PASS');
}


// ---------------------------------------------------------------- v1.3: region and member messages (CONTRACT-v1.3 1.4, 2.8)
const T13 = {
  en: { owner: 'Rana Region', gym: 'North Star', gymAr: 'نورث ستار', m1: 'Laila Apps', m2: 'Omar Noapp', offer: '10% off this week' },
  ar: { owner: 'رنا ريجن', gym: 'Desert Iron', gymAr: 'حديد الصحرا', m1: 'ليلى أبس', m2: 'عمر نو', offer: 'خصم 10% الأسبوع ده' },
};
async function runV13(browser, lang) {
  const L = T13[lang], viewport = { width: 390, height: 844 }, tag = `${lang}${stamp.slice(-6)}`.replace(/[^a-z0-9]/g, '');
  const K = await kit(browser, lang, L, viewport);
  const { ctx, page, log, must, rpc, check, screen, known } = K;
  const n = Number(String(Date.now()).slice(-6)) + (lang === 'ar' ? 500000 : 0);
  const email = `e2e13-${tag}@owner.test`, slug = `e2e13-${tag}`.slice(0, 30), ph = k => '015' + String((n * 10 + k) % 1e8).padStart(8, '0');
  known.add(slug); Object.values(L).forEach(x => known.add(x));
  const open = async hash => { await page.goto('about:blank'); await page.goto(BASE + '/app/owner/' + hash); };

  await page.goto(BASE + '/app/owner/'); await page.waitForSelector('main[data-screen]');
  const G = await page.evaluate(async ([e, L, slug, p1, p2]) => {
    const rf = window.rf, iso = k => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
    await rf.ownerSignUp(e, 'owner-pass-13', L.owner);
    const g = await rf.rpc('owner_create_gym', { p_name: L.gym, p_name_ar: L.gymAr, p_slug: slug });
    const pk = await rf.rpc('owner_upsert_package', { p: { name: '1 month', name_ar: 'شهر', kind: 'membership', days: 30, months: 1, price: 500, active: true, sort: 30 } });
    await rf.rpc('owner_update_gym', { p_patch: { pay: { cash: true } } });
    await rf.rpc('owner_import_members', { p_rows: [{ phone: p1, name: L.m1, gender: 'f', package_id: pk.id, ends: iso(10) }, { phone: p2, name: L.m2, gender: 'm', package_id: pk.id, ends: iso(20) }] });
    await rf.rpc('owner_go_live');
    return { id: g.id, slug: g.slug };
  }, [email, L, slug, ph(1), ph(2)]);
  ['1 month', 'Atlas Gym'].forEach(x => known.add(x));
  // the first member joins the app (another phone): in the mock by hand, against the server by really signing up
  if (MOCK) {
    await page.evaluate(p => { const db = window.rf._mock.db(); const m = db.members.find(x => x.phone === '+2' + p); m.user_id = 'u-app-' + p; window.rf._mock.save(); }, ph(1));
  } else {
    const c2 = await browser.newContext(); const p2 = await c2.newPage();
    const api = 'http://localhost:54321', o = new URL(BASE).origin;
    if (o !== api) await c2.route(api + '/**', r => r.continue({ url: r.request().url().replace(api, o) }));
    await p2.goto(BASE + '/app/?g=' + G.slug); await p2.waitForFunction(() => window.rf);
    await p2.evaluate(async ([phone, slug, name]) => { await window.rf.memberSignUp(phone, '123456', 'EG'); await window.rf.rpc('member_join', { p_slug: slug, p_name: name, p_gender: 'f', p_birth_year: 1995 }); }, [ph(1), G.slug, L.m1]);
    await c2.close();
  }
  log('gym ready');

  // ---------- Settings -> Region: the browser zone (UTC here) maps to no country, so Egypt; another country pre-fills the rest
  await open('#/settings'); await screen('settings');
  must(await page.isVisible('[data-go="settings/region"]') && await page.isVisible('[data-go="settings/messages"]'), 'settings has no Region or Member messages');
  await page.click('[data-go="settings/region"]'); await screen('settings-region');
  must(await page.inputValue('#region-editor select[name="country"]') === 'EG', 'region does not start at the gym country');
  must(await page.inputValue('#region-editor select[name="timezone"]') === 'Africa/Cairo', 'zone is not Cairo');
  const other = lang === 'en' ? { c: 'US', tz: 'America/New_York', cur: 'USD', ws: '0', money: '$1,500' } : { c: 'SA', tz: 'Asia/Riyadh', cur: 'SAR', ws: '0', money: 'ر.س' };
  await page.selectOption('#region-editor select[name="country"]', other.c);
  must(await page.inputValue('#region-editor select[name="timezone"]') === other.tz, 'country did not pre-fill the zone');
  must(await page.inputValue('#region-editor select[name="currency"]') === other.cur, 'country did not pre-fill the currency');
  must(await page.inputValue('#region-editor select[name="week_start"]') === other.ws, 'country did not pre-fill the week start');
  must((await page.textContent('[data-sample="money"]')).includes(other.money), 'money sample: ' + await page.textContent('[data-sample="money"]'));
  await check('region-picked');
  await page.click('[data-act="save"]'); await page.waitForSelector('main .okmsg:not(:empty)', { timeout: 10000 });
  let g = (await rpc('owner_get_gym')).gym;
  must(g.country === other.c && g.timezone === other.tz && g.currency === other.cur && Number(g.week_start) === Number(other.ws), 'region not saved: ' + JSON.stringify([g.country, g.timezone, g.currency, g.week_start]));
  await open('#/settings'); await screen('settings');
  // a money figure now uses the new currency (packages in Settings)
  await open('#/settings/packages'); await screen('settings-packages');
  const lab = await page.textContent('main [data-k="price"] >> xpath=ancestor::*[contains(@class,"field")][1] >> label').catch(() => '');
  if (lab) must(!/EGP|جنيه/.test(lab), 'price label still in pounds: ' + lab);
  // back to Egypt so the phones of this test stay Egyptian
  await rpc('owner_region_set', { p: { country: 'EG', timezone: 'Africa/Cairo', currency: 'EGP', week_start: 6 } });
  log('region ok');

  // ---------- Settings -> Member messages
  await open('#/settings/messages'); await page.waitForSelector('main[data-screen="settings-messages"] .nm-kind'); await screen('settings-messages');
  const body = async (k, lg) => page.textContent(`.npv[data-preview="${k}"][data-lang="${lg}"] .npv-body`);
  // previews follow the console language first, then the other one on demand; both use the gym's own name
  const other2 = lang === 'en' ? 'ar' : 'en';
  must((await body('renew_soon', lang)).includes(lang === 'en' ? 'your membership ends on' : 'اشتراكك ينتهي يوم'), 'renew_soon preview: ' + await body('renew_soon', lang));
  must((await body('after', lang)).includes(lang === 'en' ? L.gym : L.gymAr), 'gym name missing in the preview');
  await page.click(`#nm-prev-lang [data-pv="${other2}"]`);
  must((await body('ends_today', other2)).includes(other2 === 'en' ? 'Today is the last day of your membership' : 'اليوم آخر يوم في اشتراكك'), 'preview in the other language: ' + await body('ends_today', other2));
  await page.click('#nm-prev-lang [data-pv="ar"]');
  must((await body('visits_low', 'ar')).includes('فاضل لك حصتين'), 'Arabic count of two sessions: ' + await body('visits_low', 'ar'));
  await page.click('#nm-prev-lang [data-pv="en"]');
  must((await body('visits_low', 'en')).startsWith('2 sessions left'), 'English sessions: ' + await body('visits_low', 'en'));
  if (!MOCK) {   // the live previews say exactly what the server renders (for the kinds with no date in them)
    const srv = await rpc('owner_notices_get');
    for (const k of ['ends_today', 'after', 'winback', 'freeze_end', 'miss_you']) {
      for (const lg of ['en', 'ar']) {
        await page.click(`#nm-prev-lang [data-pv="${lg}"]`);
        const mine = (await body(k, lg)).trim(), theirs = String(srv.preview[k][lg].body || '').trim();
        must(mine === theirs, `preview ${k}/${lg} differs from the server:\n  page:   ${mine}\n  server: ${theirs}`);
      }
    }
    await page.click(`#nm-prev-lang [data-pv="${lang}"]`);
  } else await page.click(`#nm-prev-lang [data-pv="${lang}"]`);
  // switch one off, change a timing, write an offer: the save bar appears, saving keeps it after a reload
  await page.click('.nm-kind[data-kind="miss_you"] [data-toggle="miss_you"]');
  must(await page.isVisible('#nm-savebar'), 'no save bar after a change');
  await page.click('.nm-kind[data-kind="renew_soon"] [data-step="1"]'); await page.click('.nm-kind[data-kind="renew_soon"] [data-step="1"]');
  must((await page.textContent('.nm-kind[data-kind="renew_soon"] .nm-when')).includes(lang === 'en' ? '5 days' : '5 أيام'), 'timing text did not follow');
  await page.fill('.nm-kind[data-kind="winback"] textarea[name="offer-winback"]', L.offer);
  must((await body('winback', lang)).includes('🎁 ' + L.offer), 'offer not in the preview');
  must((await page.textContent('.nm-kind[data-kind="winback"]')).includes(lang === 'en' ? 'Sent only to members who accepted offers' : 'بيتبعت بس للأعضاء اللي وافقوا على العروض'), 'offer note missing');
  await check('messages-edited');
  await page.click('[data-act="nm-save"]'); await page.waitForSelector('#nm-savebar[hidden]', { state: 'attached', timeout: 10000 });
  const st = (await rpc('owner_notices_get')).settings;
  must(st.miss_you.on === false && st.renew_soon.days === 5 && st.winback.offer === L.offer, 'messages not saved: ' + JSON.stringify([st.miss_you, st.renew_soon, st.winback]));
  await open('#/settings/messages'); await page.waitForSelector('.nm-kind[data-kind="miss_you"]');
  must(await page.getAttribute('[data-toggle="miss_you"]', 'aria-checked') === 'false', 'miss_you is on again after a reload');
  must(await page.inputValue('textarea[name="offer-winback"]') === L.offer, 'offer text lost after a reload');
  // the report card and app reach
  await page.waitForSelector('#nm-report', { timeout: 10000 });
  must(await page.isVisible('#nm-reach'), 'no app reach on the report');
  // a test to the member with the app (the other one is not offered)
  await page.fill('input[name="nm-test-q"]', L.m1.split(' ')[0]);
  await page.waitForSelector('#nm-test-list [data-member]', { timeout: 10000 });
  await page.click('#nm-test-list [data-member]');
  await page.selectOption('select[name="nm-test-kind"]', 'renew_soon');
  await page.click('[data-act="nm-test-send"]'); await page.waitForSelector('#nm-test .okmsg:not(:empty)', { timeout: 10000 });
  await page.fill('input[name="nm-test-q"]', L.m2.split(' ')[0]);
  await page.waitForSelector('#nm-test-none', { timeout: 10000 });
  await check('messages-test-sent');
  log('member messages ok');

  // ---------- the dashboard tile
  await open('#/home'); await screen('home');
  await page.waitForSelector('#home-reminders .nm-tile', { timeout: 10000 });
  must(/\d/.test(await page.textContent('#home-reminders [data-stat="renewed_after"]')), 'tile has no number');
  log('PASS');
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  let failed = false;
  const only = process.env.RF_ONLY || '';   // "v1" or "v11" to run one journey
  for (const lang of ['en', 'ar']) {
    if (!only || only === 'v1') try { await runLang(browser, lang); } catch (e) { failed = true; console.error(`[${lang}] FAIL: ${e.message.split('\n')[0]}`); if (process.env.RF_DEBUG) console.error(e.stack); }
    for (const vp of [{ width: 390, height: 844 }, { width: 1366, height: 768 }]) {
      if (!only || only === 'v11') try { await runV11(browser, lang, vp); } catch (e) { failed = true; console.error(`[${lang} ${vp.width}] v1.1 FAIL: ${e.message.split('\n')[0]}`); if (process.env.RF_DEBUG) console.error(e.stack); }
      if (!only || only === 'v12') try { await runV12(browser, lang, vp); } catch (e) { failed = true; console.error(`[${lang} ${vp.width}] v1.2 FAIL: ${e.message.split('\n')[0]}`); if (process.env.RF_DEBUG) console.error(e.stack); }
    }
    if (!only || only === 'v13') try { await runV13(browser, lang); } catch (e) { failed = true; console.error(`[${lang}] v1.3 FAIL: ${e.message.split('\n')[0]}`); if (process.env.RF_DEBUG) console.error(e.stack); }
  }
  await browser.close();
  console.log(failed ? 'E2E FAILED' : `E2E PASSED (en + ar; v1 at 390x844, v1.1 and v1.2 at 390x844 and 1366x768, v1.3 region and member messages; ${MOCK ? 'in-page mock' : BASE})`);
  process.exit(failed ? 1 : 0);
})();
