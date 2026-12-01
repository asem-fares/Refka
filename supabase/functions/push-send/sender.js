// The push sender's logic, free of Deno and Node specifics so the Edge Function (index.ts) and the Node test
// (supabase/tests/push-sender.js) run the same code. Dependencies are passed in:
//   rpc(fn, args)  -> calls a public SQL function as the service role (throws an Error whose message is the SQL code)
//   webpush        -> the web-push module (npm:web-push@3.6.7): generateVAPIDKeys, sendNotification
//   token          -> the x-rf-token header of the request
//   randomToken()  -> a new random token (hex), used only when the database has no cron token yet
//   agent          -> optional https.Agent (tests only)
// Returns {init?, sent, failed, batches, subs_ok, subs_gone, subs_failed}.

export const BATCH = 200;
export const DEADLINE_MS = 50000;
export const TTL_SECONDS = 12 * 3600;
export const DEFAULT_ICON = '/app/icons/icon-192.png';

export async function runSender({ rpc, webpush, token, randomToken, agent, deadlineMs = DEADLINE_MS, batch = BATCH, concurrency = 20,
  now = () => Date.now() }) {
  const started = now();
  const out = { sent: 0, failed: 0, batches: 0, subs_ok: 0, subs_gone: 0, subs_failed: 0 };
  let tok = String(token || '');
  let claim = await rpc('rf_push_claim', { p_token: tok, p_limit: batch });

  if (claim && claim.init) {
    // first run: VAPID keys (and a cron token when the database has none). Keys already stored are never replaced.
    const keys = webpush.generateVAPIDKeys();
    if (tok.length < 32) tok = randomToken();
    await rpc('rf_push_init', { p_token: tok, p_vapid_public: keys.publicKey, p_vapid_private: keys.privateKey });
    out.init = true;
    claim = await rpc('rf_push_claim', { p_token: tok, p_limit: batch });
    if (!claim || claim.init) return out;
  }

  while (claim && Array.isArray(claim.items) && claim.items.length) {
    out.batches++;
    const vapid = { subject: claim.subject, publicKey: claim.vapid_public, privateKey: claim.vapid_private };
    const results = [];
    const items = claim.items.slice();
    const worker = async () => {
      for (let it = items.shift(); it; it = items.shift()) results.push(await sendOne(webpush, it, vapid, agent));
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
    for (const r of results) {
      if (r.status === 'failed') out.failed++; else out.sent++;
      out.subs_ok += r.ok.length; out.subs_gone += r.gone.length; out.subs_failed += r.failed.length;
    }
    await rpc('rf_push_done', { p_token: tok, p_results: results });
    if (now() - started > deadlineMs || claim.items.length < batch) break;
    claim = await rpc('rf_push_claim', { p_token: tok, p_limit: batch });
  }
  return out;
}

export function payloadOf(it) {
  return JSON.stringify({ title: it.title, body: it.body, url: it.url, icon: it.icon || DEFAULT_ICON, tag: it.kind, id: it.id, lang: it.lang });
}

// one notice to every subscription of its member. sent: at least one push accepted, or no subscription at all
// (the inbox still shows it), or every subscription is gone. failed: every live subscription failed.
export async function sendOne(webpush, it, vapid, agent) {
  const res = { id: it.id, status: 'sent', ok: [], gone: [], failed: [] };
  const payload = payloadOf(it);
  for (const s of it.subs || []) {
    try {
      const opts = { TTL: TTL_SECONDS, urgency: 'normal', vapidDetails: vapid };
      if (agent) opts.agent = agent;
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts);
      res.ok.push(s.id);
    } catch (e) {
      const code = e && e.statusCode;
      if (code === 404 || code === 410) res.gone.push(s.id); else res.failed.push(s.id);
    }
  }
  if (res.failed.length && !res.ok.length) res.status = 'failed';
  return res;
}
