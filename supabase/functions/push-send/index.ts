// Supabase Edge Function "push-send" (Deno). Deployed with JWT verification OFF: pg_cron calls it through pg_net
// every 10 minutes with the header x-rf-token, which the database checks against rf_internal.cron_token.
// It sends every queued notice that is due to the member's Web Push subscriptions (see sender.js), in batches of
// 200, and stops after 50 s. The database work happens in SQL functions callable only by the service role:
// rf_push_claim, rf_push_done, rf_push_init. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are built-in secrets.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { runSender } from './sender.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const randomToken = () => {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
};

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return json(500, { error: 'missing_env' });
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message || 'rpc_failed');
    return data;
  };
  try {
    const out = await runSender({ rpc, webpush, token: req.headers.get('x-rf-token') || '', randomToken });
    return json(200, out);
  } catch (e) {
    const code = e instanceof Error ? e.message : 'error';
    return json(code === 'not_allowed' ? 401 : 500, { error: code });
  }
});
