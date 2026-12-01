# push-send (Supabase Edge Function)

Sends member notices as Web Push. `pg_cron` runs `public.rf_cron_tick()` every 10 minutes: it queues due notices
(`rf_notify_tick()`) and then calls this function through `pg_net` with the header `x-rf-token`. The function sends
every queued notice that is due to the member's push subscriptions (payload `{title, body, url, icon, tag, id, lang}`,
TTL 12 h, urgency normal, VAPID subject `mailto:hello@refka.tech`), marks it sent (the in-app inbox shows it even
without a subscription), counts failures, and deletes dead subscriptions (HTTP 404 / 410, or 5 failures in a row).
Batches of 200, stops after 50 s.

Files: `index.ts` (Deno entry), `sender.js` (the logic, also tested in Node by `supabase/tests/push-sender.js`).

## Deploy from the dashboard (no CLI needed)

1. Apply `supabase/deploy.sql` first (SQL Editor). It creates the tables and functions this function calls.
2. Database, Extensions: enable **pg_net** (schema `extensions`) and **pg_cron**. Then run `supabase/deploy.sql` once
   more: with both extensions present it schedules the jobs `refka-notify` (every 10 minutes) and
   `refka-notify-maint` (01:30 UTC nightly). Running it again later keeps exactly one of each.
3. Edge Functions, Deploy a new function, "Via Editor". Name it exactly `push-send`.
   - Create the file `index.ts` with the content of `supabase/functions/push-send/index.ts`.
   - Add a second file `sender.js` with the content of `supabase/functions/push-send/sender.js`.
   - Deploy.
4. Open the function, Details (or Settings): turn **Enforce JWT verification OFF**. The function checks its own
   token (`x-rf-token`) against `rf_internal.cron_token` in the database. Save.
5. Copy the function URL (`https://<project-ref>.supabase.co/functions/v1/push-send`) and run once in the SQL Editor:

   ```sql
   insert into public.rf_internal (key, value)
   values ('push_url', 'https://<project-ref>.supabase.co/functions/v1/push-send')
   on conflict (key) do update set value = excluded.value;
   ```

6. Start it once by hand so it creates the VAPID keys (afterwards cron does this every 10 minutes):

   ```sql
   select public.rf_cron_tick();
   ```

   Within a few seconds `select key from public.rf_internal;` lists `cron_token`, `push_url`, `vapid_public` and
   `vapid_private`, and the member app's `push_config()` returns the public key. Never copy `vapid_private` or
   `cron_token` anywhere else; no RPC returns them.

## Check that it runs

- `select jobname, schedule, active from cron.job;` shows the two jobs.
- `select status, count(*) from public.notices group by 1;` shows notices moving from `queued` to `sent`.
- `select * from net._http_response order by created desc limit 5;` shows the function answers (status 200,
  body `{"sent": n, ...}`). A 401 means the token in the request does not match `rf_internal.cron_token`.
- Edge Functions, push-send, Logs shows each run.

## Notes

- SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions automatically; do not add them as secrets.
- To rotate the VAPID keys, delete `vapid_public` and `vapid_private` from `rf_internal` and run step 6. Every member
  then has to allow notifications again (old subscriptions stop working), so avoid it.
- To pause sending, unschedule the job: `select cron.unschedule('refka-notify');` (deploy.sql schedules it again).
