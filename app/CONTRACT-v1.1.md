# Refka v1.1 contract: first live gym (Ego Gym, Benha)

Written 30 Nov 2026. Extends `app/CONTRACT.md` (v1, still valid unless changed here). Same golden rules:
the front end never touches tables; every read and write is one `security definer` Postgres function
(`set search_path = public, extensions, pg_temp`), RLS on with no policies, errors raised as short codes.
New functions must be added to the grants list in `0004_grants.sql` (or a new grants migration) and to
`supabase/deploy.sql` via `supabase/build-deploy.sh`. New migrations: `0005_*.sql` onwards. Never edit 0001-0004
in a way that changes existing data on re-run; the live database already has v1 applied.

Customer: Ego Gym (Benha), 500 to 1,000 members, staff = owner Ahmed (the only admin), HR/manager Baraa,
2 reception, 7 personal trainers (3 women, 4 men), 2 cleaners. Reception works on a Windows HP laptop in Chrome.
Gym location: lat 30.4802591, lng 31.1824282. Internet drops often: the desk must keep working offline.

## Surfaces (one platform, one database, one login system)
| Path | Who | Device |
|---|---|---|
| `/app/owner/` | Owner (admin) and staff with management permissions | phone or computer, anywhere |
| `/app/desk/` (NEW) | Reception desk screen: check-in, renew, cash, expenses, staff attendance code, day close. Works offline | laptop browser, installed as a web app |
| `/app/?g=<slug>` | Members, and staff on their phones (staff tab when the user is staff) | phones; installable web app (PWA) |
| `/app/clock/?g=<slug>&t=<token>` (NEW) | Staff clock-in/out page opened by scanning the desk's rotating staff code with the phone camera | staff phones |

All three apps are installable web apps: `manifest.webmanifest` per app with the gym name and icon where known,
and a service worker. supabase-js and qrcode-generator are SELF-HOSTED under `app/vendor/` (copies exist in
`app/*/tests/vendor/`), plus `jsQR` 1.4.0 for camera decoding in the desk. No CDN scripts at runtime.

## 1. Security fixes that ship with v1.1
- **F1 phone squatting.** `member_join` on a listed phone no longer activates directly: the membership becomes
  `status='pending'` (new status) linked to the user, and shows in the desk and owner "Needs you" as "claims to be
  <listed name>, approve?". Approve = active. Reject = back to `listed`, user unlinked. Owner or desk staff approve.
  The member app shows "Waiting for the gym to confirm it is you" for pending.
- **F7 minors and gender.** Social features (people, requests, chat, posting) only when the gym's record has a
  gender AND the member is 18+ by the gym-confirmed birth year if present, else self-declared 18+. Under 18:
  membership, QR and logs work; social is off. Gender from the gym record wins.
- **F17 look-alike gyms.** Accounts whose email ends in `@m.refka.tech` cannot create gyms.
- **Deletion.** `delete_my_account()` for members: unlinks memberships (back to listed), deletes profile, posts,
  messages, requests, private data. A trigger on `auth.users` delete does the same so the dashboard delete works.

## 2. Roles: one owner, any staff (Shopify-style)
`gyms.owner_id` stays the single admin. Staff are rows in a new `staff` table (replaces unused `gym_staff`):

```
staff(id uuid pk, gym_id, name, phone (nullable, +E164), role_key text, role_label text, role_label_ar text,
      perms jsonb, shift jsonb, show_to_members bool default true, avatar text null, gender 'm'|'f' null,
      user_id uuid null (linked when the staff member signs in), device_id text null, active bool,
      needs_login bool default true, created_at)
unique(gym_id, phone) where phone is not null
```
- Role templates (owner can rename or invent any role; `role_key` is free text, templates are suggestions):
  manager, hr, reception, trainer, cleaner, custom.
- `perms` keys (booleans): `desk` (check-in, renew, take payment, add member at desk), `expenses` (record money
  out), `money` (see money reports), `members` (see and edit members), `staff` (manage staff and shifts),
  `attendance` (see attendance reports), `settings`, `train` (log workouts for clients). Template defaults:
  manager = all except settings; hr = staff + attendance + members; reception = desk + expenses; trainer = train;
  cleaner = none (no login, `needs_login=false`).
- Staff sign in with the same phone + PIN system as members. When a signed-in user's phone matches an active
  `staff` row with `needs_login`, they are linked (`user_id`). A staff member can also be a member (trainers often are).
- Helper `rf_gym_for(p_gym text_or_uuid, p_perm text)` returns the gym if the caller is the owner or an active
  linked staff with that perm, else raises `not_allowed`. Every owner function in v1 must accept staff with the
  matching perm (owner_home: any perm; members: `members`; payments decide: `desk` or `money`; settings: owner or
  `settings`; staff functions: `staff`).
- Shift format: `{"days":[0..6 Sunday=0], "start":"16:00", "end":"24:00"}` or a list of such blocks.

RPCs:
- `staff_list(p_gym)` -> owner/`staff` perm: full rows (no device_id raw; `has_device` bool).
- `staff_upsert(p_gym, p jsonb)` / `staff_remove(p_id)` (soft: active=false) / `staff_reset_device(p_id)`.
- `staff_me()` -> for the signed-in user: list of `{gym, staff_id, role_label, perms}` (drives which tabs show).
- `gym_staff_public(p_gym)` -> for members of the gym: `[{name, role_label, role_label_ar, avatar, gender}]`
  where `show_to_members`; respects visibility of women staff the same way members do (vis default all for staff).

## 3. Reception desk (`/app/desk/`), offline-first
Desk login = a staff account with `desk` perm (or the owner). Never the owner's password.

### Offline model
- Service worker caches the desk app shell and vendor scripts. Opens without internet after first load.
- `desk_snapshot(p_gym)` (perm `desk`) returns everything the desk needs offline, cached in IndexedDB:
  `{gym, packages, members:[{id, member_no, name, phone, gender, package_id, ends, status}], staff:[{id, name,
  role_label, needs_login}], day_keys:[{day:'YYYY-MM-DD', key:'hex'}] (today and tomorrow, Africa/Cairo),
  totals_today, server_time}`. Refreshed on open, every 10 minutes online, and after each sync.
- Every desk action is an op with a client-generated uuid `op_id` and the client timestamp `at`, stored in an
  IndexedDB queue, applied to the local snapshot immediately (optimistic), and sent with
  `desk_sync(p_gym, p_ops jsonb)` when online. The server stores applied op ids in `desk_ops(op_id pk, gym_id,
  kind, at, by_user, result jsonb)` so a resent op is returned, never applied twice. Response: per-op
  `{op_id, ok, code?, result?}`. A rejected op (e.g. membership deleted meanwhile) shows in a "Needs a look" list.
- Op kinds:
  - `checkin {membership_id | code}`: writes `checkins` with `at` (client time, clamped to not in the future
    and not older than 7 days) and `via 'desk'|'qr'`. Expired member: still recorded with `expired:true` so the
    owner sees "trained while expired"; the desk shows a red warning and the Renew button.
  - `renew {membership_id, package_id, amount, method:'cash'|'instapay'|'wallet'|'card', ref?, starts?}`:
    extends `ends` from max(today, ends) by package months, sets package, writes a `money` row (in), and a
    `payments` row with status ok. Amount editable (discounts happen), must be > 0.
  - `new_member {name, phone, gender, birth_year?, package_id, amount, method}`: ONLINE ONLY (needs uniqueness check).
  - `cash_in {amount, method, category, note}` (e.g. supplements, PT session, day pass).
  - `cash_out {amount, category, note}` (perm `expenses`): electricity, cleaning, salaries advance, etc.
  - `staff_mark {staff_id, kind:'in'|'out'}`: only for staff with `needs_login=false` (cleaners). Desk cannot mark
    staff who have their own login. That is the anti-abuse rule.
  - `close_day {counted_cash, note}`: stores expected cash (sum of cash in - cash out since last close) vs counted.
- Member check-in code offline: member QR token v2 = `rf2.<membership_id>.<bucket60>.<sig>` where
  `day_key = hmac_sha256(qr_secret, 'day:'||YYYY-MM-DD)` and `sig = first 16 bytes hex of hmac_sha256(day_key,
  membership_id||':'||bucket)`. Short code = 6 digits from `sig` (first 4 bytes as uint32 mod 1,000,000, zero padded).
  The desk validates tokens and short codes offline with the cached day keys (current and previous bucket).
  For a short code it checks all cached members (1,000 HMACs, fine). Server validates the same way. v1 `rf1`
  tokens keep working until removed.
- `member_home` returns `qr:{token, code, exp}` (code = the 6 digits). The member app shows the code under the QR.
- The desk shows a permanent status pill: Online / Offline, N actions waiting.

### Desk screens (desktop layout, 1366x768 first; Arabic RTL and English)
1. Check-in: always-focused input (USB scanner or typing the 6-digit code or name/phone search), webcam scan
   button (jsQR). Result card: photo/initial, name, member number, package, days left, green/red, Renew button.
2. Members: search by name, phone or member number; member sheet: renew, edit end date (perm `members`),
   reset PIN (shows a one-time 6-digit PIN), approve pending/guest, history (check-ins, payments).
3. Money: today's in and out list, add income, add expense, close day.
4. Staff code: full-screen rotating staff attendance QR (30 s) + list of who is in now; buttons to mark cleaners.
5. Needs you: pending identity claims, guests, member payment requests (approve = money row).

## 4. Staff attendance without fingerprint
- Desk screen shows a rotating QR (30 s buckets) encoding
  `https://<site>/app/clock/?g=<slug>&t=<token>`, `token = stf.<bucket30>.<sig>` with `sig` from the day key.
- Staff scans with the phone's normal camera, the clock page opens (signs in with phone + PIN if needed, once),
  asks for location permission, then calls `staff_clock(p_gym, p_token, p_lat, p_lng, p_accuracy, p_device_id)`.
- Server checks, in order: token valid for current or previous 30 s bucket (so a photo sent to someone at home
  expires within a minute); caller is a linked active staff of that gym; location within `gyms.geo.radius_m`
  (default 120 m) of `gyms.geo` and accuracy <= 150 m; device: first clock stores `device_id` (random id kept in
  the phone's localStorage); a different device_id is recorded but flagged `new_device` and shown to owner/HR
  for approval (one tap "this is his new phone"); max one action per 2 minutes. Toggles in/out automatically
  (last action in -> out). Returns `{kind, at, late_minutes?}`.
- Every attendance row stores `via ('qr'|'desk'|'owner_edit')`, lat, lng, accuracy, device_id, flags text[].
  Owner and HR see flags: `new_device`, `far`, `desk_marked`, `edited`.
- `gyms.geo jsonb {lat, lng, radius_m}` set in owner settings (prefill Ego coordinates in seed for the demo).
- Reports: `attendance_report(p_gym, p_from, p_to)` -> per staff: days worked, total hours, late arrivals
  (minutes after shift start, grace 10 min), early leaves, absences on shift days, flags. And
  `attendance_today(p_gym)` -> who is in now. Owner/HR can correct a row (`attendance_edit`) which sets flag `edited`.

## 5. Money for the owner (Ahmed sees it live from anywhere)
`money(id, gym_id, dir 'in'|'out', amount int, method 'cash'|'instapay'|'wallet'|'card', category text,
note, membership_id null, staff_id null (who recorded), payment_id null, op_id null, at, created_at)`.
Every approved payment (desk renew or approved member request) writes one `in` row.
`owner_money(p_gym, p_from, p_to)` (perm `money`) -> `{totals:{in, out, net, cash_in, cash_out},
by_day:[...], by_method:{}, by_category:{}, by_staff:[...], rows:[last 200], closes:[day closes with
expected vs counted]}`. `owner_home` gains `money_today` and `money_month` and the new needs kinds
(`pending` identity claims, `new_device`).

## 6. Member app additions
- **Member number** per gym (sequential `member_no`), shown on the membership card; desk searches by it.
  Uniqueness: one membership per phone per gym (exists); the member number is the human-friendly unique id.
- **Onboarding questions** after join (skippable, editable later in Me):
  goal (lose fat, build muscle, get stronger, fitness, sport, health), level (beginner, intermediate, advanced),
  training days per week (1-7), usual time (early morning, morning, afternoon, evening, night), focus (weights,
  cardio, crossfit/functional, classes, mixed), looking for a partner (yes, maybe, no), partner preference
  (same gender, anyone), years training (0-1, 1-3, 3+), and private body data stored only for the member:
  height cm, weight kg, injuries text. Private fields go to `member_private(user_id pk, height_cm, weight_kg,
  injuries, updated_at)` readable only by the member (and later the AI coach), NEVER by the gym or staff.
  Public matching fields extend `profiles` (`days_per_week`, `focus`, `partner` , `partner_pref`, `years`).
  `people()` ranking uses shared time + goal + level + focus.
- **Gym staff page** (Gym tab): `gym_staff_public` list with role badges.
- **Pending state** for F1. **6-digit code** under the QR.
- **Workout log** (replaces the trainers' paper notebook):
  `workouts(id, gym_id, user_id (member), logged_by_user, by_staff_id null, day date, title, items jsonb
  [{exercise, sets:[{kg, reps, done}]}], note, created_at, updated_at)`.
  Member logs his own sessions; sees his history and best lifts per exercise.
  Trainer access: member sends "Let <trainer> log my workouts" (or trainer requests and member accepts):
  `trainer_links(id, gym_id, staff_id, user_id, status 'pending'|'active'|'ended', created_at)`; consent is required
  both ways, the member can end it any time. Trainers see only linked clients.
  RPCs: `workout_save(p_gym, p jsonb)`, `workouts_list(p_gym, p_user default me, p_before)`,
  `trainer_link_request(p_gym, p_staff_id)` (member), `trainer_link_invite(p_gym, p_member_user)` (trainer),
  `trainer_link_respond(p_id, p_accept)`, `trainer_clients(p_gym)`, `exercise_bests(p_gym, p_user)`.
  A starter exercise list (about 60 common gym exercises, EN + AR) lives in the front end.
- **Staff tab** in the member app when `staff_me()` returns the gym: my shift, clock-in status (link to scan the
  desk code), and for trainers: my clients and the workout logger.

## 7. Owner console additions (`/app/owner/`)
- Money tab (owner_money), Staff tab (staff list, add staff with role templates and custom roles, perms toggles,
  shifts, reset device, attendance report with flags and edits), settings for gym location (lat/lng/radius with
  "use my current location" while standing in the gym), desk link and how to install it.
- Responsive desktop layout (sidebar on >= 1024 px), mobile stays as is.
- Password reset: "Forgot password" uses `supabase.auth.resetPasswordForEmail` with redirect to
  `/app/owner/#reset`, and the reset screen calls `updateUser({password})`.

## 8. PIN reset for members and staff
`desk_reset_pin(p_gym, p_membership_id | p_staff_id)` (perm `desk` for members, `staff` for staff): sets a new
random 6-digit PIN by updating `auth.users.encrypted_password = crypt(pin, gen_salt('bf'))` for that user,
returns the PIN once. Logged in `audit_log`.

## 9. Audit log
`audit_log(id, gym_id, actor_user, actor_staff_id, action, target, detail jsonb, at)` written by every
owner/desk/staff write function.

## Errors added
not_allowed, pending_identity, offline_only_online (for ops that need internet), far_away, bad_token, too_soon,
new_device (returned as a flag, not an error), not_staff, consent_needed.
