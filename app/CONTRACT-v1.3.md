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

B1. (backend) `p_gym` arguments are `text` (gym id or slug), as in every earlier RPC: `notices_list(p_gym text, p_before timestamptz default null)`,
    `me_notify_get(p_gym text)`, `me_notify_set(p_gym text, p jsonb)`. Owner RPCs take an optional last `p_gym text default null`
    like the other owner RPCs: `owner_region_set(p jsonb, p_gym)`, `owner_notices_get(p_gym)`, `owner_notices_set(p jsonb, p_gym)`,
    `owner_notices_report(p_from date, p_to date, p_gym)`. `owner_notice_test(p_membership uuid, p_kind text)` finds the gym from the member.
B2. (backend) Region fields: `rf_gym_json` (used by `owner_home`, `owner_get_gym`, `desk_snapshot`, `owner_region_set`, `owner_create_gym`,
    `owner_update_gym`) and `gym_public` and `member_home.gym` and each `staff_me[].gym` carry `country`, `currency`, `timezone`,
    `week_start` (0 Sunday .. 6 Saturday) and `dial` (digits, no plus, e.g. `"20"`). `owner_region_set` returns `rf_gym_json`.
    Errors: `bad_country`, `bad_timezone`, `bad_currency`, `bad_input` (week_start or unknown key), `not_allowed` (needs perm `settings`).
B3. (backend) Phones: `rf_phone(p, country)` is exactly the rule in app/lib/api.js `phoneDigits`: EG keeps the v1 rule; any other
    country: digits only, a leading `00` is stripped (international), a leading `+` means international, otherwise one leading
    trunk prefix is dropped and the dial code prepended; 10 to 15 digits or null. Arabic-Indic digits are NOT converted in SQL
    (the EG result must stay identical); the front ends convert them before sending.
B4. (backend) `countries_list()` returns `[{code, dial, trunk, currency, tz, week_start, name_en, name_ar, lang}]` ordered by `name_en`;
    `lang` is the gym's first language for notices (`ar` for Arab League countries, else `en`). `app/lib/countries.js` is generated
    by `node tools/gen-countries.js` from the seed in `supabase/migrations/0015_v13_region.sql` and exports
    `export const COUNTRIES = [ ...same objects... ]` (ESM), sorted by `name_en` with EG first. Do not edit it by hand.
B5. (backend) `notices_list` returns `{items: [{id, kind, title, body, url, offer, sent_at, read_at, opened_at}], unread}` newest first,
    30 per page, `p_before` = the `sent_at` of the last item for the next page. `unread` counts all unread sent notices of the
    member in that gym. Statuses shown: `sent` and `failed` (a failed push still belongs in the inbox). `notice_read` and
    `notice_opened` return `{ok: true, unread}`; unknown or someone else's id -> `not_found`.
B6. (backend) `me_notify_get` / `me_notify_set` return `{reminders, offers, push}` where `push` is true when the caller has at least one
    push subscription. `me_notify_set` keys: `reminders`, `offers` (booleans, both optional), `source` (`settings` default, or `join`).
    `push_config()` returns `{vapid_public}` (null until the push-send function ran once). `push_subscribe(p)` returns `{ok: true}`;
    `endpoint` must be `https://`, at most 1000 chars; `p256dh` and `auth` base64url. At most 10 subscriptions per user (oldest dropped).
    `me_set_lang(p_lang)` accepts `ar` or `en`, returns `{ok: true}`.
B7. (backend) `member_join(p_slug, p_name, p_gender, p_birth_year, p_notify_reminders boolean default null, p_notify_offers boolean default null)`:
    null means the default (reminders on, offers off). Consent is logged with source `join` for the membership the call returns.
B8. (backend) `owner_notices_get` returns `{settings, preview, kinds}`: `settings` is the full object of 2.2 with defaults filled in;
    `preview` is `{<kind>: {ar: {title, body}, en: {title, body}}}` rendered for the sample member "Ahmed" / "Ahmed" with
    the gym's names, `{day}` = the weekday 3 days from today, `{n}` = 2, `{amount}` = 500 in the gym currency, and the offer text
    when set (shown as the offer variant); `kinds` is the ordered list of kinds. `owner_notices_set(p)` takes a partial object
    (deep-merged per kind) and returns the same as `owner_notices_get`. Ranges: renew_soon.days 1-7, after.days 1-10,
    winback.days 7-21, last.days 21-60, visits_low.left 1-5, miss_you.days 5-21, send_from 0-23, send_to 1-24 with send_from < send_to,
    offer text max 120 chars after stripping URLs and `<>`. Bad values -> `bad_input`.
B9. (backend) `owner_notice_test` returns `{ok, id, title, body}`; errors `not_found`, `no_app` (member has no user_id), `bad_input`
    (unknown kind), `rate_limited` (more than 5 per user per hour). It is rendered with real data where possible.
B10. (backend) `owner_notices_report(p_from, p_to)` returns `{from, to, kinds: [{kind, queued, sent, opened, renewed, revenue}],
    totals: {queued, sent, opened, renewed, revenue}, reach: {push, inbox, none}}`. `queued` and `sent` count notices due in the range,
    a renewal is attributed to the latest sent notice of that member in the 7 days before it (receipts and tests never count),
    `revenue` is the amount paid on the attributed renewals. `reach` counts current (not expired) members: `push` = in the app with
    at least one push subscription, `inbox` = in the app without push, `none` = not in the app. Perm `members` or `money`.
B11. (backend) Additive columns beyond 2.2 (clients never see the tables): `renewals.amount`, `renewals.payment_id` (unique, makes the
    backfill idempotent); `notices.note` (why a notice was cancelled: renewed, frozen, consent, setting, late, cap, gone),
    `notices.claimed_at` (sender lock); `rf_countries.lang`.
B12. (backend) `desk_snapshot.members[]` rows carry `app` (true when the member joined the app).
F1. (front end) Phones: `app/lib/api.js phoneDigits(raw, country)` and `app/lib/region.js phoneDigits` follow B3 exactly; Arabic-Indic
    digits are converted on the client first. `rf.memberSignIn/memberSignUp(phone, pin, country)` take the country as a third argument;
    `rf.setCountry(code)` (remembered on the device) is called whenever a gym is known, `rf.setCountries(list)` by lib/region.js.
    Before sign in there is no gym: the owner console's staff sign in uses the last country of this device, else the browser zone's
    country (else EG); the desk uses the last country, else EG. Phone inputs show `+<dial>`; typing `+` or `00` greys the prefix out.
F2. (front end) `app/lib/region.js` (ES module, no DOM) holds the shared region helpers: countries, zone to country, money
    (`Intl.NumberFormat('ar-u-nu-latn' | 'en', {style:'currency', maximumFractionDigits:0})`, Latin digits like the rest of the apps),
    day/hour/wall clock in a zone, week start, local phone display. `app/lib/countries.js` was a hand-made placeholder with the B4
    shape until `tools/gen-countries.js` writes the real one.
F3. (front end) Consent: the member app asks "Stay in the loop" as its own step after joining (after the onboarding questions when
    they are asked), so it records the choice with `me_notify_set(p_gym, {reminders, offers, source:'join'})` instead of the B7
    `member_join` arguments. If that call is refused (e.g. identity still pending) the choice stays on the phone and is sent on the
    next app start. Asked once per membership; never on a plain app open.
F4. (front end) Push: the browser prompt only follows a tap on "Turn on". `sw.js pushsubscriptionchange` re-subscribes with the old
    key but cannot call `push_subscribe` (a service worker has no sign in); it tells open tabs, and the app re-sends a changed
    subscription on every start (`syncPush`, also refreshed once a day). `notificationclick` focuses an open member tab and posts
    `{type:'rf-open', id}` (the tab opens the inbox on it and calls `notice_opened`), else opens `data.url` (`#n=<id>` is read on boot).
F5. (front end) Owner Member messages: the phone previews are rendered in the page from the 2.3 copy (`app/owner/js/noticecopy.js`)
    so timing and offer edits show at once; the owner e2e asserts they equal the server `preview` for every kind without a date.
    For `renew_soon` `{day}` is the weekday `days` from today. English `visits_low` with n = 1 reads "1 session left" (backend: please
    render the same). Edits are saved together with one `owner_notices_set` (save bar), the report and app reach come from
    `owner_notices_report` for the last 30 gym days; the page is readable with perm `members` or `money`, editable with `settings`.
F6. (front end) Owner routes: `#/settings/region`, `#/settings/messages`. Week reports and money ranges use `gyms.week_start`.
    Time hints say "Gym time" (no zone name, so no Latin city names in Arabic).
F7. (front end) Desk: the zone is `desk_snapshot.gym.timezone` (else `timezone`, else the saved gym, else Cairo); `codes.js` gained
    `setZone`, `gymDay(ms, tz)` and an optional `tz` on `checkMemberToken`, `findByCode`, `staffToken`. Members with `app` get a
    "Has the app" / "Not in the app yet" mark on the check-in card and a "Members app" fact. Desk SW caches lib/region.js and lib/countries.js.
F8. (front end) Tests: member, clock and owner e2e reroute the page's `localhost:54321` calls to `RF_BASE` (any dev server and
    `REFKA_DB`). The member e2e writes `rf_internal.vapid_public` when missing (B6: null until push-send ran) and inserts `sent`
    notices directly to test the inbox; push is tested with a stubbed `PushManager`/`Notification`. The clock e2e uses
    `rf_staff_sig(secret, tz, bucket)` and runs the phone on Los Angeles time (the time shown must be the gym's).
B13. (backend) F3 is supported: `me_notify_set(p_gym, {reminders, offers, source: 'join'})` works for a pending or guest membership
    too and logs both values with source `join`. `member_join` without the B7 arguments still logs the defaults (reminders on,
    offers off, source `join`), so a member who never answers the step has a recorded default.
B14. (backend) F5: English `visits_low` with n = 1 renders "1 session left in your package. ..."; the owner preview's `{day}` is the
    weekday `renew_soon.days` from today; `owner_notices_get` is readable with perm `settings`, `members` or `money`
    (`owner_notices_set` and `owner_notice_test` need `settings`).
B15. (backend) F8: `rf_internal.vapid_public` written alone (tests) is replaced by the first full key pair the sender stores; a stored
    pair is never replaced. `push_config()` returns whatever public key is stored.
B16. (backend) Additive columns: `renewals.new_ends`; `memberships.last_checkin_at` (kept by a trigger on `checkins`, backfilled; used
    by the member lists, export, inactive report and miss_you). `desk_snapshot`, `owner_members` and `rf_member_row` outputs are
    unchanged in shape.
B17. (backend) The sender's database side is three functions callable only by the service role: `rf_push_claim(p_token, p_limit)`,
    `rf_push_done(p_token, p_results)`, `rf_push_init(p_token, p_vapid_public, p_vapid_private)`; the Edge Function never reads
    tables directly. Notice status after sending: `sent` when at least one push was accepted, when the member has no
    subscription (inbox only) or when every subscription was gone; `failed` when every live subscription failed (still in the inbox).
    Push payload `icon` is the gym logo when it is an https URL, else `/app/icons/icon-192.png`.
B18. (backend) Engine details not fixed by 2.4: the 7-day cap counts every 7-day window that would contain the new reminder; a
    reminder moved by the 48 h cap is cancelled (`note = 'cap'`) when its new time is past the end of its relevance (renew_soon:
    the start of the end day; ends_today: the end of that day; after / winback: 3 days; last: 7 days; installment, visits_low,
    miss_you: 3 days; freeze_end: the end of the freeze). The adaptive median uses the member's last 6 renewals; L is rounded up.
    `renewed` receipts and owner tests ignore the send window. A freeze that starts today cancels queued renewal reminders,
    miss_you and visits_low right away (note `frozen`); later ones stop when the freeze day comes.
B19. (backend) `owner_notice_test` errors: `no_app` (member without user_id), `rate_limited`, `bad_input`, `not_found`; it ignores
    consent (the owner usually tests on himself) and offers are shown only when the member accepted offers.
