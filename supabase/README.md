# Refka backend (Supabase)

Everything the app needs lives in Postgres: 33 tables (RLS on, no policies, no table grants) and 82 RPC functions
(`security definer`, `search_path = public, extensions, pg_temp`). The front ends only call `rpc()`. See
`app/CONTRACT.md`, `app/CONTRACT-v1.1.md`, `app/CONTRACT-v1.2.md` and `app/CONTRACT-v1.3.md` for the API and their Deviations lists.

```
supabase/migrations/0001_schema.sql            tables, indexes, lock down
supabase/migrations/0002_functions.sql         helpers, visibility rule, public + owner RPCs
supabase/migrations/0003_member_functions.sql  member RPCs
supabase/migrations/0004_grants.sql            who may execute what (v1)
supabase/migrations/0005_v11_schema.sql        v1.1 tables, columns, member_no backfill
supabase/migrations/0006_v11_helpers.sql       permissions (rf_gym_for), QR v2 / day keys, geofence, shifts, F7
supabase/migrations/0007_v11_owner.sql         owner RPCs open to staff, staff, money, attendance reports
supabase/migrations/0008_v11_desk.sql          desk snapshot / sync, close day, staff clock, PIN reset
supabase/migrations/0009_v11_member.sql        F1, onboarding, workouts, trainer links, deletion (+ auth.users trigger)
supabase/migrations/0010_v11_grants.sql        who may execute what (v1 + v1.1)
supabase/migrations/0011_v12_schema.sql        packages v2, card codes, counters, freeze, PT, installments, guests
supabase/migrations/0012_v12_owner.sql         perms discount/refund, packages, import/export, filters, dashboard, money
supabase/migrations/0013_v12_desk.sql          check-in rules, new desk ops, snapshot, member sheet, PT reports
supabase/migrations/0014_v12_reports_grants.sql owner_report, who may execute what (v1.2)
supabase/migrations/0015_v13_region.sql        countries, gyms.timezone / week_start, zone helpers, rf_phone by country
supabase/migrations/0016_v13_region_functions.sql every function that used a fixed zone, re-defined for the gym's zone
supabase/migrations/0017_v13_notices_schema.sql consent_log, renewals, notices, push_subs, rf_internal, last_checkin_at
supabase/migrations/0018_v13_notices_engine.sql rf_notify_tick, renewals hooks + backfill, sender SQL side, cron entry points
supabase/migrations/0019_v13_notices_rpcs.sql  member inbox / consent / push RPCs, owner notice settings, test, report
supabase/migrations/0020_v13_perf.sql          indexes and rewrites of the performance pass (see PERF.md)
supabase/migrations/0021_v13_cron_grants.sql   pg_cron / pg_net jobs (when available), who may execute what (last word)
supabase/functions/push-send/                  Edge Function that sends Web Push (see its README for the deploy steps)
supabase/PERF.md                               scale dataset timings before / after the v1.3 pass
supabase/deploy.sql                            all migrations in one file (generated, do not edit)
supabase/build-deploy.sh                       regenerates deploy.sql
supabase/tests/local_prelude.sql               LOCAL ONLY: fakes auth.* and the roles on plain Postgres
supabase/tests/run.js                          the test suite
```

## Apply to a new Supabase project

1. Create the project (region close to Egypt, for example Frankfurt `eu-central-1`).
2. Dashboard, SQL Editor, New query: paste all of `supabase/deploy.sql` and run it. It runs in one transaction.
   It is safe to run again later: tables use `if not exists`, functions `create or replace`, and grants are re-applied.
   Never run `tests/local_prelude.sql` on Supabase.
3. Check: Table Editor shows the 33 tables with RLS enabled; Database, Functions lists the RPCs.
4. Project Settings, API: copy the Project URL and the `anon` public key into `app/config.js`.
   Never put the `service_role` key in the front end.

Member notices (v1.3) also need: Database, Extensions: enable `pg_net` and `pg_cron`, run `deploy.sql` again (it then
schedules the jobs), deploy the Edge Function and set `push_url` as described in `supabase/functions/push-send/README.md`.

Changing the backend later: edit or add a file in `migrations/`, run `supabase/build-deploy.sh`, run the tests,
then paste only the changed migration (or the whole `deploy.sql`) into the SQL editor. A change to an existing
table needs a new migration with `alter table`; `create table if not exists` will not change a table that exists.
If a function's return type or arguments change, `drop function` it first in that migration.

## Dashboard settings

Authentication, Sign In / Providers:
- Email provider: **on**. All other providers off (phone is not used: members log in with a synthetic email).
- Confirm email: **off** for the pilot. Member emails (`p<digits>@m.refka.tech`) cannot receive mail, and owners
  should be able to start right away.
- Minimum password length: **6** (the member PIN is 6 digits). The owner minimum of 8 is checked by the owner console.
- Allow new users to sign up: on.
- Secure email change: leave **on**. Users should not change their email (see Risks).

Authentication, URL Configuration: Site URL = the address where `/app/` is served; add it to Redirect URLs.

API settings: the exposed schema stays `public`. Nothing in it is readable as a table, so this is safe.

Rate limits (Authentication, Rate Limits): keep the defaults. Sign-ups from one gym's Wi-Fi share one IP, so raise
the sign-up limit if a gym onboards many members at once.

## Local development and tests

```
dev/db.sh start                 # local Postgres 16 on 127.0.0.1:55432
node supabase/tests/run.js      # resets the database refka_test, runs about 3,040 checks, exit 1 on any failure
node dev/seed-scale.js && node dev/bench.js   # scale dataset and timings (supabase/PERF.md)
node dev/seed.js                # resets the shared dev database refka with the demo gym (asks nobody, so warn people)
node dev/server.js              # Supabase-compatible mock on :54321
```

The tests drive every RPC as PostgREST would (one transaction per call, role anon or authenticated, JWT claims set,
STABLE functions read-only). They cover the owner and member journeys, the visibility matrix through every member
read function, QR rotation and replay, limits, size caps, cross-gym isolation, denied table access for anon and
authenticated on every table, function grants, phone and secret leaks, and that `deploy.sql` matches the migrations
and re-applies cleanly.

## Known risks for the pilot

- No proof of phone ownership: whoever signs up first with a phone's synthetic email owns that phone. The gym's list
  (or the owner's approval of a guest) is the only check. Members with a wrong account must be fixed by an admin.
- PIN reset: `desk_reset_pin` (desk staff) updates `auth.users.encrypted_password` from a security definer function owned by
  postgres. It relies on postgres keeping UPDATE on `auth.users`; old sessions are not revoked.
- Deleting a user in the dashboard runs the `rf_user_deleted` trigger (cleanup, memberships back to listed).
- If a user changes his auth email before he has a profile, he could take an unclaimed phone. Keep "Secure email
  change" on, and do not offer an email change in the app.
- The owner console shows members' phones by design. The member app never does.

## Leaving Supabase later

The app depends on Supabase in only four places, so moving to plain Postgres (any host) plus a small auth service is
straightforward:

1. **Database**: `pg_dump --schema=public --no-owner --no-privileges` for schema and data, then re-run
   `0004_grants.sql` on the new server. Supabase gives you the connection string under Project Settings, Database.
2. **auth.users**: export `id, email, encrypted_password, raw_user_meta_data, created_at` from `auth.users`. Passwords
   are bcrypt hashes and can be verified by any bcrypt library, so users keep their PINs and passwords. Keep the
   same user ids, because every public table references them.
3. **auth.uid() and auth.jwt()**: create them on the new server exactly as `supabase/tests/local_prelude.sql` does
   (they read `request.jwt.claims`, which PostgREST sets from a verified JWT). The JWT must carry `sub` and `email`.
4. **HTTP API**: run PostgREST against the database (the same `/rest/v1/rpc/<fn>` calls), or any server that does
   what `dev/server.js` + `dev/common.js` do: verify the JWT, open a transaction, `set local role`, set the claims,
   call the function. The login endpoints (`signUp`, `signInWithPassword`, refresh) are the only part to replace;
   `dev/server.js` is a working small example.

Since the front end never touches tables, only `app/lib/api.js` (the supabase-js client) would need to change.
