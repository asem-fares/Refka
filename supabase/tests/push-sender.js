// Node test of the push sender (supabase/functions/push-send/sender.js) against a local fake push service (HTTPS,
// self-signed). Real web-push@3.6.7 encrypts each payload; the fake service decrypts it with the subscription's
// private key, so the test proves what a phone would receive. SQL runs as the service role. Called by run.js.
'use strict';
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

module.exports = async function pushSenderTest(T) {
  const { pool, one, sql, check, mkMember, U } = T;
  console.log('\n# v1.3 push sender (Edge Function logic, Node) against a fake push service');
  const webpush = require(path.join(__dirname, '../../dev/node_modules/web-push'));
  const ece = require(path.join(__dirname, '../../dev/node_modules/http_ece'));
  const { runSender, payloadOf } = await import(path.join(__dirname, '../functions/push-send/sender.js'));

  // self-signed certificate for 127.0.0.1
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-push-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1',
    '-subj', '/CN=127.0.0.1', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  const got = [];
  const server = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      got.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      const code = req.url.startsWith('/gone') ? 410 : req.url.startsWith('/fail') ? 500 : 201;
      res.writeHead(code); res.end();
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'https://127.0.0.1:' + server.address().port;
  const agent = new https.Agent({ rejectUnauthorized: false });

  // service role rpc, like supabase-js with the service key
  const rpc = async (fn, args) => {
    const c = await pool.connect();
    try {
      await c.query('begin'); await c.query('set local role service_role');
      const names = Object.keys(args);
      const r = await c.query(`select public.${fn}(${names.map((k, i) => `${k} := $${i + 1}`).join(', ')}) as r`,
        names.map(k => (args[k] !== null && typeof args[k] === 'object') ? JSON.stringify(args[k]) : args[k]));
      await c.query('commit');
      return r.rows[0].r;
    } catch (e) { await c.query('rollback').catch(() => {}); throw new Error(e.message); }
    finally { c.release(); }
  };

  // a fresh state: no VAPID keys yet, nothing else due
  await pool.query(`delete from rf_internal where key in ('vapid_public', 'vapid_private')`);
  await pool.query(`update notices set status = 'cancelled', note = 'test reset' where status = 'queued'`);
  const tok = (await one(`select value from rf_internal where key = 'cron_token'`)).value;
  const g = await one(`select * from gyms where slug = 'ntg'`);
  await mkMember('ps1', '01097770001');
  const m = await one(`insert into memberships (gym_id, phone, name, gender, user_id, status, ends) values ($1, $2, 'Push Person', 'm', $3, 'active', current_date + 30) returning *`,
    [g.id, '+201097770001', U.ps1.id]);
  const subKeys = [];
  const addSub = async (p) => {
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    subKeys.push({ path: p, ecdh, auth });
    await pool.query(`insert into push_subs (user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)`,
      [U.ps1.id, base + p, ecdh.getPublicKey().toString('base64url'), auth.toString('base64url')]);
  };
  await addSub('/ok/1'); await addSub('/gone/1'); await addSub('/fail/1');
  await pool.query(`update push_subs set fails = 4 where endpoint = $1`, [base + '/fail/1']);
  const put = async (kind, cycle) => (await one(`select rf_notice_put(m, g, $3, $4, '{}'::jsonb, now() - interval '1 minute', false, false) as id
      from memberships m, gyms g where m.id = $1 and g.id = $2`, [m.id, g.id, kind, cycle])).id;
  const n1 = await put('miss_you', 'push-1');

  const bad = await runSender({ rpc, webpush, token: 'wrong-token', randomToken: () => 'x'.repeat(48), agent }).catch(e => e.message);
  check('sender with a wrong token is refused (not_allowed)', bad === 'not_allowed', bad);
  const r1 = await runSender({ rpc, webpush, token: tok, randomToken: () => crypto.randomBytes(24).toString('hex'), agent });
  check('first run creates the VAPID keys and then sends', r1.init === true && r1.sent === 1 && r1.batches === 1, r1);
  const pub = (await one(`select value from rf_internal where key = 'vapid_public'`)).value;
  check('VAPID public key stored and served by push_config', pub && (await T.anon('push_config')).vapid_public === pub);
  check('3 push requests reached the push service', got.length === 3, got.map(x => x.path));
  const okReq = got.find(x => x.path === '/ok/1');
  check('push request: aes128gcm, TTL 12 h, urgency normal, VAPID authorization for the public key',
    okReq && okReq.headers['content-encoding'] === 'aes128gcm' && okReq.headers.ttl === '43200' && okReq.headers.urgency === 'normal'
    && /^vapid t=.+, k=/.test(okReq.headers.authorization || '') && okReq.headers.authorization.includes('k=' + pub), okReq && okReq.headers);
  const jwt = okReq && /t=([^,]+)/.exec(okReq.headers.authorization)[1];
  const claims = jwt && JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  check('VAPID JWT: subject mailto:hello@refka.tech, audience = the push service origin', claims && claims.sub === 'mailto:hello@refka.tech' && claims.aud === base, claims);
  const k = subKeys[0];
  let payload = null;
  try { payload = JSON.parse(ece.decrypt(okReq.body, { version: 'aes128gcm', privateKey: k.ecdh, authSecret: k.auth }).toString()); } catch (e) { payload = String(e.message); }
  const n1r = await one(`select * from notices where id = $1`, [n1]);
  check('decrypted payload = {title, body, url, icon, tag, id, lang} of the notice', payload && payload.title === n1r.title && payload.body === n1r.body
    && payload.url === '/app/?g=ntg#n=' + n1 && payload.tag === 'miss_you' && payload.id === n1 && payload.lang === n1r.lang
    && payload.icon === 'https://cdn.example.test/logo.png', payload);
  check('notice marked sent with sent_at', n1r.status === 'sent' && !!n1r.sent_at);
  const subs = await sql(`select endpoint, fails, last_ok_at from push_subs where user_id = $1 order by endpoint`, [U.ps1.id]);
  check('410 subscription deleted, 5th failure deleted, ok one kept with last_ok_at', subs.length === 1 && subs[0].endpoint === base + '/ok/1' && !!subs[0].last_ok_at, subs);
  check('sender counts', r1.subs_ok === 1 && r1.subs_gone === 1 && r1.subs_failed === 1, r1);

  // only failing subscriptions -> failed; no subscription -> sent (inbox only); icon falls back to the app icon
  await pool.query(`update gyms set brand = brand - 'logo' where id = $1`, [g.id]);
  await pool.query(`delete from push_subs where user_id = $1`, [U.ps1.id]);
  await addSub('/fail/2');
  const n2 = await put('visits_low', 'push-2');
  const r2 = await runSender({ rpc, webpush, token: tok, randomToken: () => '', agent });
  const n2r = await one(`select status, sent_at from notices where id = $1`, [n2]);
  check('all subscriptions failing -> failed (still shown in the inbox), failure counted', n2r.status === 'failed' && r2.failed === 1 &&
    (await one(`select fails from push_subs where endpoint = $1`, [base + '/fail/2'])).fails === 1, [n2r, r2]);
  check('payload icon falls back to the Refka app icon', JSON.parse(payloadOf({ id: 'x', kind: 'k', title: 't', body: 'b', url: 'u', icon: null })).icon === '/app/icons/icon-192.png');
  await pool.query(`delete from push_subs where user_id = $1`, [U.ps1.id]);
  const n3 = await put('freeze_end', 'push-3');
  const before = got.length;
  await runSender({ rpc, webpush, token: tok, randomToken: () => '', agent });
  check('no subscription: marked sent for the inbox, nothing pushed', (await one(`select status from notices where id = $1`, [n3])).status === 'sent' && got.length === before);

  // batches: 450 due notices -> 200 + 200 + 50, nothing late or future
  await pool.query(`insert into notices (gym_id, membership_id, user_id, kind, cycle, title, body, lang, due_at)
    select $1, $2, $3, 'miss_you', 'bulk-' || i, 't', 'b', 'en', now() - interval '1 minute' from generate_series(1, 450) i`, [g.id, m.id, U.ps1.id]);
  await pool.query(`insert into notices (gym_id, membership_id, user_id, kind, cycle, title, body, lang, due_at) values
    ($1, $2, $3, 'miss_you', 'future', 't', 'b', 'en', now() + interval '1 hour'), ($1, $2, $3, 'miss_you', 'stale', 't', 'b', 'en', now() - interval '25 hours')`,
    [g.id, m.id, U.ps1.id]);
  const r4 = await runSender({ rpc, webpush, token: tok, randomToken: () => '', agent });
  check('450 due notices go out in batches of 200 (3 batches)', r4.batches === 3 && r4.sent === 450, r4);
  check('future and more-than-24h-late notices are not sent', (await one(`select count(*)::int n from notices where membership_id = $1 and cycle in ('future', 'stale') and status = 'queued'`, [m.id])).n === 2);
  const r5 = await runSender({ rpc, webpush, token: tok, randomToken: () => '', agent, deadlineMs: -1 });
  check('the deadline stops the loop after the current batch', r5.batches <= 1, r5);
  await pool.query(`update notices set status = 'cancelled' where membership_id = $1 and status = 'queued'`, [m.id]);

  server.close(); agent.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
};
