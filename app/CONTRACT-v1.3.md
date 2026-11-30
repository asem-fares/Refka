# Refka v1.3 contract: any gym in any country, member notices, performance

Written 30 Nov 2026. Extends v1, v1.1 and v1.2 (all their rules hold, golden rules unchanged: no table
access from clients, every call a `security definer` RPC with `set search_path = public, extensions, pg_temp`,
short error codes, idempotent `deploy.sql`, all existing tests stay green). New migrations start at 0015.

Refka is a global product. Ego Gym (Egypt) is the first customer, nothing here is built for one gym.
Egypt stays the default for gyms that do not choose otherwise, so nothing changes for existing data.

---

## Part 1. Per-gym region (remove every Egypt hard-code)

### 1.1 Schema
- `gyms.timezone text not null default 'Africa/Cairo'` (IANA name, validated against `pg_timezone_names`
  inside the setter RPCs; bad value -> `bad_timezone`).
- `gyms.week_start smallint not null default 6` (0 = Sunday ... 6 = Saturday).
- `gyms.country` and `gyms.currency` already exist. Validate country against `rf_countries`, currency as
  `^[A-Z]{3}$`.
- New reference table `rf_countries(code text pk, dial text, trunk text, currency text, tz text,
  week_start smallint, name_en text, name_ar text)`, seeded idempotently with at least: all Arab League
  countries, Turkey, Iran, Pakistan, India, the EU 27, UK, Norway, Switzerland, US, Canada, Mexico, Brazil,
  Argentina, Nigeria, Kenya, South Africa, Australia, New Zealand, Singapore, Malaysia, Indonesia, Japan,
  Korea. RPC `countries_list()` (anon + authenticated) returns them for pickers.

### 1.2 Time
- `rf_tz(p_gym uuid) returns text` (stable) and `rf_today(p_gym uuid) returns date` (stable).
  `rf_day_start(p_gym uuid, p_day date) returns timestamptz`.
- Replace every `'Africa/Cairo'` literal in functions (about 28 places in 0002-0014) with the gym's zone.
  Re-define the affected functions in new migrations (do not edit old migration files).
  After this, `grep "Africa/Cairo"` over function bodies may match only column defaults and `rf_countries` seed.
  A test asserts it by scanning `pg_proc.prosrc`.
- The no-arg `rf_today()` stays for backward compatibility but no gym-scoped code calls it.
- Desk day keys, staff clock buckets, "visited today", hourly heatmap, month boundaries, report ranges,
  installment due dates, freeze ends: all computed in the gym's zone. Add a test with a gym in
  `America/New_York` and one in `Asia/Tokyo` proving day boundaries move with the zone.
- `desk_snapshot`, `owner_gym`/`owner_home`, `gym_public`, `staff_me` return `timezone`, `country`,
  `currency`, `week_start`, `dial`.

### 1.3 Phone numbers
- `rf_phone(p text, p_country text default 'EG')`: digits only; a leading `+` or `00` means already
  international; otherwise drop one leading trunk prefix (`trunk` from `rf_countries`, usually `0`) and
  prepend `dial`. For EG the result must equal today's result for every input (regression test with the
  existing cases). Length 10-15 digits or null.
- Every RPC that takes a phone uses the gym's country. Member login stays `p<digits>@m.refka.tech`
  from the full international number, so existing accounts are untouched.
- Front ends: `app/lib/api.js phoneDigits(raw, country)` mirrors the SQL using `app/lib/countries.js`
  (generated from the same seed, one source of truth: a script in `tools/` writes the JS from the SQL seed).
  Phone inputs show the gym's dial code as a prefix (`+20`) and accept local or international input.

### 1.4 Settings and onboarding
- `owner_region_set(p jsonb)` keys: `country`, `timezone`, `currency`, `week_start`. Allowed any time.
  Changing country affects only numbers entered after the change. Audit-logged.
- Owner wizard: first step gets Country (defaults from the browser `Intl` time zone mapped to a country,
  else EG), which pre-fills time zone (browser zone if it belongs to that country, else the country default),
  currency and week start. Owner can change all four.
- Money everywhere is shown with `Intl.NumberFormat(lang, {style:'currency', currency, maximumFractionDigits: 0})`.
  Week-based reports use `week_start`. Languages stay Arabic and English.

---

## Part 2. Member notices (free, in the app)

### 2.1 Principles
1. Free channels only: an in-app inbox (always) plus Web Push to the installed app (when allowed).
   No WhatsApp or SMS cost in v1.3. The data model keeps a `channel` column so WhatsApp can be added later.
2. The sender is the gym: push title is the gym name, icon is the gym logo when it is a URL, else the Refka app icon.
3. Few and useful. Hard caps below. A member must never feel chased.
4. Consent is recorded per membership with timestamps. Reminders default on (they serve the member and
   can be turned off any time). Offers default off and need an explicit tick.
5. Every notice stops the moment it no longer applies (renewed, frozen, left, consent off).

### 2.2 Schema
- `profiles.lang text check (lang in ('ar','en'))` set by the member app on load (`me_set_lang`).
- `memberships.notify_reminders bool not null default true`, `memberships.notify_offers bool not null default false`.
- `consent_log(id, gym_id, membership_id, user_id, kind text check in ('reminders','offers'), value bool,
  source text check in ('join','settings','desk','import'), at timestamptz default now())`. Append-only.
- `renewals(id, gym_id, membership_id, prev_ends date, new_starts date, late_days int, at timestamptz)`.
  Written by every path that extends a membership (desk renew op, owner renew, import does not count).
  `late_days = new_starts - prev_ends - 1` when the old one had lapsed, else `<= 0`. Backfill what can be
  derived from `payments` history; skip what cannot.
- `notices(id uuid pk, gym_id, membership_id, user_id, kind text, cycle text, params jsonb,
  title text, body text, lang text, offer bool not null default false, url text,
  status text check in ('queued','sent','cancelled','failed') default 'queued',
  due_at timestamptz not null, sent_at timestamptz, opened_at timestamptz, read_at timestamptz,
  channel text not null default 'push', test bool not null default false, created_at)`.
  Unique `(membership_id, kind, cycle)` so the scheduler is idempotent. `cycle` is the `ends` date (ISO)
  for the renewal sequence, the due date for installments, etc.
- `push_subs(id, user_id, endpoint text unique, p256dh text, auth text, ua text, created_at, last_ok_at,
  fails int default 0)`. Deleted on HTTP 404/410 from the push service or after 5 consecutive fails.
- `rf_internal(key text pk, value text)`. No grants to anon or authenticated. Holds `vapid_public`,
  `vapid_private`, `cron_token`, `push_url`. Never returned by any RPC except `vapid_public` via `push_config()`.
- Gym settings `gyms.settings.notices` (defaults applied in SQL when missing):
```json
{ "on": true,
  "renew_soon": {"on": true, "days": 3},
  "ends_today": {"on": true},
  "after":      {"on": true, "days": 3, "adaptive": true},
  "winback":    {"on": true, "days": 10, "offer": ""},
  "last":       {"on": true, "days": 30},
  "renewed":    {"on": true},
  "visits_low": {"on": true, "left": 2},
  "freeze_end": {"on": true},
  "installment":{"on": true},
  "miss_you":   {"on": true, "days": 8},
  "send_from": 10, "send_to": 21 }
```

### 2.3 The notices (kind, when, text)
Push title = gym name in the member's language (`name_ar` when lang ar and set). Body below.
`{name}` = member first name, `{gym}`, `{day}` = weekday name in the member's language, `{date}` = local
short date, `{n}`, `{amount}` = formatted money, `{offer}` = owner text. Copy is final; do not rewrite it.

| kind | when (gym time zone) | category |
|---|---|---|
| renew_soon | `days` before `ends` (1-7, default 3), 18:00 | reminder |
| ends_today | on `ends`, 11:00 | reminder |
| after | `days` after `ends` (default 3), 18:00; adaptive, see 2.4 | reminder |
| winback | `days` after `ends` (default 10, 7-21), 18:00 | reminder, offer if text set |
| last | `days` after `ends` (default 30, 21-60), 18:00. Final message for this cycle | reminder, offer if text set |
| renewed | immediately when a renewal is recorded (cap exempt) | receipt |
| visits_low | when `visits_left` drops to `left` (session packages only), next send window | reminder |
| freeze_end | the day before `frozen_until`, 18:00 | reminder |
| installment | on the installment due date, 11:00, while unpaid | reminder |
| miss_you | active, not expired, no check-in for `days` (5-21, default 8), 18:00; at most once per 21 days | reminder |

Copy (Arabic / English):

- **renew_soon**
  AR: `{name}، اشتراكك ينتهي يوم {day}. جدّد قبلها وكمّل على نفس الحماس 💪`
  EN: `{name}, your membership ends on {day}. Renew early and keep the momentum going 💪`
- **ends_today**
  AR: `اليوم آخر يوم في اشتراكك يا {name}. نشوفك في التمرين، والتجديد ياخد دقيقة عند الاستقبال.`
  EN: `Today is the last day of your membership, {name}. See you at training, renewing takes a minute at the front desk.`
- **after**
  AR: `وحشتنا يا {name}! مكانك في {gym} محفوظ، جدّد وارجع لتمرينك.`
  EN: `We miss you, {name}! Your spot at {gym} is waiting. Renew and get back to it.`
- **winback**
  AR: `{name}، جسمك فاكر كل تمرين عملته. خطوة صغيرة وترجع، وإحنا مستنيينك.`
  EN: `{name}, your body remembers every session. One small step and you're back. We're waiting for you.`
  With offer (only to `notify_offers = true`): append a new line `🎁 {offer}`.
- **last**
  AR: `آخر تذكير مننا يا {name}. وقت ما تكون جاهز، باب {gym} مفتوح لك.`
  EN: `Last reminder from us, {name}. Whenever you're ready, {gym}'s door is open.`
  With offer: same rule as winback.
- **renewed**
  AR: `تم التجديد ✅ اشتراكك ساري لحد {date}. يلا بينا!`
  EN: `Renewed ✅ Your membership runs until {date}. Let's go!`
- **visits_low**
  AR: `فاضل لك {n} حصص في باقتك. جدّد بدري عشان تضمن مكانك.`
  EN: `{n} sessions left in your package. Renew early to keep your spot.`
- **freeze_end**
  AR: `التجميد بيخلص بكرة، وأيام اشتراكك هترجع تتحسب. جاهز؟`
  EN: `Your freeze ends tomorrow and your days start counting again. Ready?`
- **installment**
  AR: `تذكير بسيط: قسط {amount} مستحق النهارده. تقدر تدفعه عند الاستقبال.`
  EN: `Friendly reminder: an installment of {amount} is due today. You can pay at the front desk.`
- **miss_you**
  AR: `{name}، تمرينك الجاي ممكن يكون أحسن تمرين ليك. نشوفك النهارده؟`
  EN: `{name}, your next workout could be your best one. See you today?`

`{n}` in visits_low: Arabic uses `حصة` for 1 and 2 as `حصتين` (render: n=1 `حصة واحدة`, n=2 `حصتين`, else `{n} حصص`).

### 2.4 Rules (enforced in SQL, tested)
- Only members with `user_id` (they joined the app) get notices. Listed or card-only members get none.
- `notify_reminders = false` -> no notices except `renewed`. `offer` text only to `notify_offers = true`.
- Gym `notices.on = false` -> nothing is queued; queued ones are cancelled.
- Send window: only between `send_from` and `send_to` local time (default 10-21). A notice due outside
  the window moves to the next window start. Nothing is sent more than 24 h late; it is cancelled instead.
- Cap: at most one reminder per member per 48 h and at most 3 per rolling 7 days (receipts exempt).
  If two are due, the one earlier in the cycle wins and the other moves 48 h, or is cancelled when its moment passed.
- Cancel on: renewal (`ends` moved later or a new cycle started), membership frozen (renewal sequence and
  miss_you pause; freeze_end still fires), membership removed, consent off, setting off.
- Adaptive `after`: if the member has >= 2 rows in `renewals` with `late_days >= 1`, let L = median of
  `late_days` over the last 6. Send `after` at day `min(10, max(days, L + 1))` after `ends`. If the member
  has >= 2 renewals and the median is <= 0 (always renews on time), skip `ends_today` for them.
- `miss_you` only when the member has checked in at least 3 times before (not for people who never came),
  and never in the 7 days before `ends` (renew_soon covers that).
- `renewed` is queued by the renewal path itself (same transaction), so it is never missed.

### 2.5 Engine
- `rf_notify_tick()` (security definer, not granted to clients): for every live gym, queue due notices for
  the next 15 minutes and cancel stale ones, render `title`/`body` in `profiles.lang` (default the gym's
  first language: ar for Arab League countries, else en), set `url = '/app/?g=<slug>#n=<id>'`.
  Must be idempotent and fast: one pass with set-based queries, target < 500 ms for 50 gyms x 3,000 members.
- Scheduling with `pg_cron`: every 10 minutes run `rf_notify_tick()` then
  `net.http_post(push_url, headers {'x-rf-token': cron_token})` via `pg_net`. Nightly at 01:30 UTC a
  maintenance job (2.8). `deploy.sql` creates the extensions and jobs only when the extensions exist, and
  is safe to re-run (unschedule by name, then schedule).
- Edge Function `supabase/functions/push-send/index.ts` (Deno, `npm:web-push@3.6.7`, deployed with JWT
  verification off). It checks `x-rf-token` against `rf_internal.cron_token` (service role client from the
  built-in env), on first run generates VAPID keys and the cron token if missing and stores them in
  `rf_internal`, then sends every `queued` notice with `due_at <= now()` and `channel = 'push'` to each of
  the member's `push_subs` (payload `{title, body, url, icon, tag: kind, id}`, TTL 12 h, urgency normal),
  marks `sent` (inbox still shows it even with no subscription: status `sent`, no push), records failures,
  deletes dead subscriptions. Batches of 200, stops at 50 s. Subject `mailto:hello@refka.tech`.
  Provide `supabase/functions/push-send/README.md` with the exact dashboard steps to deploy it.
- Local: tests cannot run pg_cron or Deno; test `rf_notify_tick()` directly with a clock override
  (`rf_now()` stable function reading `current_setting('rf.now', true)` falling back to `now()`, used by the
  engine only), and test the push sender logic in Node against a local fake push endpoint.

### 2.6 RPCs
Member (authenticated):
- `push_config()` -> `{vapid_public}` (also anon).
- `push_subscribe(p jsonb {endpoint, p256dh, auth, ua})`, `push_unsubscribe(p_endpoint text)`.
- `notices_list(p_gym uuid, p_before timestamptz default null)` -> latest 30 sent notices for me in that gym,
  plus `unread` count. `notice_read(p_id uuid)` (sets read_at), `notice_opened(p_id uuid)` (sets opened_at
  and read_at; called when a push is tapped).
- `me_notify_get(p_gym)` / `me_notify_set(p_gym, p jsonb {reminders, offers, source})` writes consent_log.
- `me_set_lang(p_lang text)`.
- Joining (`join`/claim paths) accepts `notify_reminders`, `notify_offers` and logs consent with source `join`.
Owner (perm `settings` to change, `members` or `money` to view the report):
- `owner_notices_get()` -> settings with defaults + `preview` rendered for a sample member in ar and en.
- `owner_notices_set(p jsonb)` validates ranges, offer text max 120 chars, plain text (strip URLs and `<>`).
- `owner_notice_test(p_membership uuid, p_kind text)` sends one notice now with `test = true` to a member who
  has `user_id`; max 5 per owner per hour (`rate_limited`); excluded from reports and caps.
- `owner_notices_report(p_from date, p_to date)` -> per kind: queued, sent, opened, renewed within 7 days of
  the notice (a renewal attributed to the latest notice before it), renewal revenue attributed; totals; and
  how many members have the app with push on / inbox only / no app.
Desk: `desk_snapshot` member rows get `app` (has user_id) so reception can suggest joining the app.

### 2.7 Member app (front end)
- Language: call `me_set_lang` when the language changes.
- Join / onboarding: last step "Stay in the loop" with two toggles: "Reminders about my membership and
  payments" (on) and "Offers and news from {gym}" (off), short explanation, then the push permission ask
  (soft card first; the browser prompt only after the member taps "Turn on"). Never ask on first load.
- iPhone not installed: push is impossible until installed, show the "Add to Home Screen" guide (Share ->
  Add to Home Screen) and offer the inbox meanwhile. Android: use `beforeinstallprompt` when available.
- Bell in the header with unread count, inbox sheet listing notices (newest first, relative time),
  tap marks read; `#n=<id>` deep link opens it and calls `notice_opened`.
- Me -> Notifications: the two toggles, push on/off state with a "Turn on" button, and a "Send me a test"
  is NOT offered to members.
- `app/sw.js`: `push` handler (showNotification with title, body, icon, badge `icons/icon-192.png`, tag,
  data.url, lang, dir rtl for Arabic), `notificationclick` (focus an open app tab or open `data.url`),
  `pushsubscriptionchange` (re-subscribe and call `push_subscribe`). Bump VERSION.

### 2.8 Owner console (front end)
- Settings -> "Member messages": master switch; each notice as a card with its switch, timing control where
  it applies, the exact text shown in a phone-style preview in Arabic and English with the gym name; offer
  text box for winback/last with the note "Sent only to members who accepted offers"; send window.
  "Send a test to a member" picker (members with the app only).
- Report card on the same page and a small tile on the dashboard: "Renewed after a reminder: N members,
  {amount}" for the last 30 days, plus app reach (push on / inbox only / not in the app).
- Settings -> "Region": country, time zone, currency, week start (1.4).

### 2.9 Maintenance job (nightly)
- Delete `notices` older than 180 days, `desk_ops` older than 180 days, `consent_log` kept forever,
  `push_subs` with `fails >= 5`. `analyze` the hot tables.

---

## Part 3. Performance and operations pass

- Seed a scale dataset locally (`dev/seed-scale.js`): 50 gyms; one gym with 3,000 memberships, 250,000
  check-ins over 2 years, 30,000 payments, 2,000 renewals, 300 staff attendance days; others smaller.
- Run every owner, desk, member and staff RPC against it with `EXPLAIN (ANALYZE, BUFFERS)`. Target p95
  under 150 ms locally for single-member and list calls, under 400 ms for reports and `desk_snapshot`.
  Add indexes (partial where useful), rewrite slow queries, mark functions `stable` where correct, and make
  sure every foreign key used in joins or cascades is indexed.
- `desk_snapshot` size at 3,000 members: report bytes; keep under 600 KB gzip-equivalent JSON; trim fields
  the desk does not use.
- Write the results to `supabase/PERF.md` (before / after table).
- Check RLS stays on for every new table, no grants to clients, and `rf_internal` unreadable by anon and
  authenticated (test).

## Deviations v1.3
(implementers add numbered entries here)
