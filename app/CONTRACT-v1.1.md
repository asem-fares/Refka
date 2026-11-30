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

## Deviations v1.1
(backend, 30 Nov 2026. Items marked (+) only add keys or optional arguments; old calls keep working.)

Schema and migrations
1. Migrations `0005_v11_schema` (tables, columns, constraints, member_no backfill), `0006_v11_helpers`, `0007_v11_owner`,
   `0008_v11_desk`, `0009_v11_member`, `0010_v11_grants`. They apply on top of the live v1 database and on a fresh one, and
   `deploy.sql` re-applies cleanly (verified: fresh twice, and over a v1-only database with data). No row is deleted.
2. `gym_staff` is kept (not dropped) so no live row is destroyed; `owner_create_gym` still writes its owner row. Staff live in `staff`.
3. `memberships.status` gains `pending`; new columns `member_no` (not null, unique per gym, assigned by a trigger from
   `gyms.member_seq`; existing rows backfilled in join order), `birth_year` (gym-confirmed), `claimed_at`, `rejected_user`.
   `payments.method` gains `card`. `checkins` gains `expired, staff_id, by_user, op_id`. Gaps in member numbers are possible
   (a rejected guest's membership is deleted); numbers are never reused.
4. Extra tables besides the contract's: `day_closes` (day close records), `desk_ops`, `audit_log`, `member_private`.
   `staff` has extra columns `vis` (all|gender|none, default all), `new_device_id`, `new_device_at`.
5. Deleting a user in the dashboard used to fail (memberships check constraint vs `on delete set null`). A `before delete`
   trigger on `auth.users` now runs the same cleanup as `delete_my_account`. An owner who still owns a gym cannot be deleted
   (FK restrict, as in v1).

Roles and permissions
6. v1 owner RPCs without a gym argument gain an optional trailing `p_gym` (+): `owner_get_gym(p_gym)`, `owner_update_gym(p_patch,
   p_gym)`, `owner_upsert_package(p, p_gym)`, `owner_import_members(p_rows, p_gym)`, `owner_go_live(p_gym)`, `owner_home(p_gym)`,
   `owner_members(p_q, p_gym)`, `owner_scan(p_token, p_gym)`. Null means the caller's own gym, or the one gym where he is staff
   with the needed permission (`bad_input` if several). RPCs that take a row id find the gym from the row; an id of a gym where
   the caller has no right answers `not_found` (so ids of other gyms look unknown).
7. Errors: a caller who is neither an owner nor staff anywhere still gets `not_owner` (v1 front ends keep working); staff
   without the permission get `not_allowed`.
8. Permission map: owner_home and owner_get_gym any flag; owner_members `members` or `desk` (the desk searches members);
   owner_decide_payment `desk` or `money`; owner_decide_guest / owner_decide_pending `desk` or `members`; posts and reports
   `members`; owner_update_gym, packages, go live `settings`; import and owner_update_member `members`; owner_money `money`;
   staff_* `staff`; attendance_report `attendance`; attendance_today `attendance`, `desk` or `staff`; attendance_edit `staff`;
   desk_snapshot, desk_sync, close_day, owner_scan, owner_checkin `desk` (cash_out also needs `expenses`);
   desk_reset_pin `desk` for members, `staff` for staff. owner_home `needs` are filtered by the same flags; `money_today`
   and `money_month` are null without `money`.
9. Anti escalation (owner exempt): a staff member cannot change his own perms, phone, active or needs_login, cannot grant a
   flag he does not hold, and cannot edit, remove, reset the device or reset the PIN of someone holding a flag he lacks.
   `train` is exempt from this rule (harmless), so HR can add trainers. Consequence: HR (template: members, staff,
   attendance) cannot add or edit reception staff (desk, expenses); the owner or a manager does that.
10. Staff with `needs_login = false` hold no permissions (forced to all false) and can never sign in as staff, even if someone
    signs up with their phone. Staff are matched to a login by phone: linked rows (`user_id`) or, before linking, the login
    phone (`my_phone()`, never user_metadata). `staff_me`, `member_join`, `staff_clock`, `workout_save` and
    `trainer_link_invite` write the link. Changing a staff phone unlinks the login and the device.
11. `staff_list` rows: `id, name, phone, role_key, role_label(_ar), perms, shift, show_to_members, avatar, gender, vis, linked,
    has_device, new_device, new_device_at, active, needs_login, created_at` (no raw device id or user id). Shifts are stored
    in the list form `[{days, start, end}]`; end `24:00` allowed; end <= start means the next day.
12. `staff_upsert` with the phone of a removed staff member brings that row back (phone is unique per gym). `dup` for an active
    duplicate. At most 200 staff rows per gym.
13. `staff_reset_device(p_id)`: approves the waiting new phone ("this is his new phone"); with none waiting it clears the
    binding and the next clock-in binds. Result `{ok, device:'approved'|'cleared'}`.
14. `staff_me()` (+) includes the owner's own gym with `role_key 'owner'`, `is_owner true` and every flag, plus `shift`,
    `in_now`, `last`. `me()` (+) `staff` (read only, same matching) and `private`.
15. `gym_staff_public` rows (+) `id` (needed for `trainer_link_request`), `role_key`, `trains`. A staff member of the other
    gender shows only when the gym's `cross` is on and his/her `vis` is 'all'; `vis 'none'` hides from members. The gym's own
    staff and owner see everyone with show_to_members. Callers must be active members (grace included) or staff.

F1, F7, F17, deletion
16. `member_join` on a listed phone returns `{membership:{status:'pending'}, matched:false, pending:true}` (+ `pending`).
    Approve/reject: new `owner_decide_pending(p_membership_id, p_ok)`, and `owner_decide_guest` also accepts pending rows.
    Approve keeps the listed package and dates (unless p_package_id/p_ends are given) and fills a missing gym gender from the
    profile (the staff saw the person). Reject sets status back to `listed`, unlinks the user, and stores him in
    `rejected_user`: the same user joining that phone again gets `not_allowed` (no spam loop).
    Pending members: no QR, no social, `member_renew` -> `pending_identity`, desk check-in/renew -> `pending_identity`.
17. F7: social RPCs (people, request_send, requests_list, refkas_list, feed, post_create, report) raise `not_allowed` when
    social is off (no gym gender on the membership, or under 18 by the gym birth year, else the profile's). `can_see` requires
    both sides to qualify, so the v1 "minors see minors" rule is gone (minors have no social at all). `member_home` (+)
    `social` bool and `social_reason` ('gender'|'age'|null). request_respond / chat on existing refkas stay hidden via can_see.
    `owner_import_members` (+) optional `birth_year` per row (error code `bad_year`).
18. F17: `owner_create_gym` raises `not_allowed` for emails ending `@m.refka.tech` (any case) and for any account that has a
    member profile.
19. `delete_my_account()` -> `{ok, login_deleted}`: guest memberships are deleted, other memberships go back to `listed`
    (the gym keeps name, phone, dates, check-ins, payments, money); profile, private data, posts, respects, messages, refkas,
    requests, blocks, own reports, workouts and trainer links are deleted; staff rows are unlinked. It then deletes the
    `auth.users` row. If the database role may not delete from auth.users, the data is still removed and `login_deleted`
    is false. A gym owner gets `not_allowed`.

QR, desk, money
20. Exact crypto (the tests contain a JS reference implementation, see `dev/READY-v1.1`): `day_key = hex(HMAC-SHA256(key =
    utf8(qr_secret), msg = 'day:' || YYYY-MM-DD))`; member `sig = hex(HMAC-SHA256(key = raw bytes of the day key (hex
    decoded), msg = membership_id || ':' || bucket60))[0:32]`; code = first 8 hex of sig as uint32 mod 1,000,000, 6 digits;
    staff `sig = hex(HMAC-SHA256(key = raw day key bytes, msg = 'stf:' || bucket30))[0:32]`. The day of a bucket is the Cairo
    date of its first second. `desk_snapshot.day_keys` holds yesterday too (a previous bucket at midnight belongs to it).
21. `member_home.qr` is now rf2 with `code` (+); `owner_scan` accepts rf1, rf2 and the 6 digit code (code needs p_gym or the
    caller's single gym) with the same replay rules as v1; results (+) `membership_id, member_no`. Only members who joined
    (user linked) are searched for a code; two members matching one code (rare) answer `bad_input`.
22. `desk_snapshot` (+) `perms, is_owner, cash_since_close, last_close, money_today` (today's rows), `needs` (pending,
    guest, pay) and package `active`; members carry `starts, joined` and never avatars (size); staff never phones.
23. `desk_sync` returns `{results:[{op_id, ok, code?, result?, replayed?}], server_time}`. The op kind is the top level
    `kind`; other fields may be at the top level or in `data` (or `payload`). `staff_mark`'s in/out is `data.kind` (nested)
    or `mark`/`dir` (any level). Refusals with a short code are stored in desk_ops too, so a resent op always gets the same
    answer; unexpected errors are not stored (`bad_input`, the op may be retried). An op id already used in another gym
    answers `dup`. Max 200 ops per call (`limit`). `at` is clamped to [now - 7 days, now]; dates derived from `at` (renew
    start, expiry check, close day) use the Cairo date of the clamped `at`.
24. Check-ins (desk ops and online) are de-duplicated within 3 hours around their time (`already:true`), as in v1.
    A checkin op with a code/token is validated against the bucket of the op's `at` (the desk validated it offline then).
25. `renew`: from `greatest(day, ends)`; with `starts` (allowed within +/- 31 days) from `greatest(starts, ends)`, so a renewal
    never shortens a running membership. Amount: whole number 1..10,000,000. A guest renewed at the desk becomes active.
26. `new_member` is accepted whenever it arrives (the server checks phone uniqueness then: `dup`); `offline_only_online` is
    reserved and not raised. It creates a `listed` membership (the person signs up later and is matched by phone, then
    goes through F1 pending like any listed phone).
27. `close_day`: also a direct RPC `close_day(p_gym, p_counted_cash, p_note)` (+). Expected cash = cash-method money in minus
    out recorded (by server time) since the previous close; result `{close_id, day, cash_in, cash_out, expected_cash,
    counted_cash, diff}`. Non-cash methods are not in the drawer.
28. Every approved payment writes exactly one `money` row (unique by payment_id): desk renew/new_member and
    `owner_decide_payment(true)` (also for v1 member requests). `money.staff_id` null means the owner recorded it.
29. `owner_money(p_gym, p_from default first of this month, p_to default today)` (Cairo dates, max 400 days):
    `by_method` and `by_category` are `{key:{in, out}}`; `by_staff` `[{staff_id, name, in, out, count}]` (name 'owner' for
    null); rows (+) `member{name, member_no}`, `by`; closes (+) `cash_in, cash_out, diff`.
30. `owner_home` (+) `money_today`, `money_month` (`{in, out, net}`), `perms`, `is_owner`, stats (+) `trained_expired_today`,
    `staff_in`; needs (+) `pending {name (listed), claimed_name, claimed_gender, phone, member_no}` and
    `new_device {id: staff_id, name, role_label}`; existing needs (+) `member_no`.
31. New `owner_update_member(p_membership_id, p)` (perm members): keys name, gender (null allowed), birth_year, package_id,
    starts, ends. This is the desk "edit end date".

Attendance
32. `staff_clock` errors: `bad_token` for any token problem (malformed, wrong signature, older than the previous 30 s bucket,
    future); `not_staff`; `far_away` for outside the radius, accuracy > 150 m, or a gym without `geo` (nothing can be
    proven, so it is refused; HR can add the row with attendance_edit); `bad_input` for missing lat/lng/accuracy or a device
    id not matching `[A-Za-z0-9_-]{8,100}`; `too_soon` within 2 minutes of the last row. Result (+) `flags, name, distance_m`;
    `late_minutes` is the raw minutes after today's shift start on an 'in' (null without a shift; grace is applied in the
    report). An 'in' older than 16 hours counts as closed, so the next action is 'in' again.
33. `owner_update_gym` key `geo {lat, lng, radius_m 20..2000 (default 120)}` or null.
34. `attendance_report(p_gym, p_from, p_to)` (max 93 days) -> `{from, to, grace_minutes:10, staff:[{staff_id, name, role_key,
    role_label, active, needs_login, shift, days_worked, total_minutes, total_hours, late:[{day, minutes, at}], late_count,
    late_minutes, early:[...], early_count, absences:[day], absence_count, open_sessions, flags:{flag:count}, flagged:[rows],
    rows:[rows]}]}`. Sessions pair each 'in' with the next row if it is an 'out', and belong to the Cairo day of the 'in'.
    Late = first in more than 10 minutes after the day's shift start (minutes counted from the start). Early = last out more
    than 10 minutes before the shift end (only when no session is open). Absence = shift day already over with no 'in'.
35. `attendance_edit(p_gym, p)`: `{id, at?, kind?, note?, delete?}` edits (flag `edited`) or deletes a row;
    `{staff_id, kind, at, note?}` adds one (`via 'owner_edit'`, flag `edited`). Nobody but the owner may edit his own rows.
36. `attendance_today(p_gym)` -> `[{staff_id, name, role_key, role_label(_ar), needs_login, in_now, since, last, shift_today}]`.

Workouts and trainers
37. `workout_save(p_gym, p)`: p `{id?, user_id? (trainer for a linked client), day (default today; -400..+1 days), title,
    items, note}`; items at most 40 exercises x 30 sets, `kg` 0..1000 (2 decimals), `reps` integer, `done` defaults true.
    A trainer edits only rows he logged; the member edits all of his own. 20 workouts per user per day (`limit`).
    Members need an active-status membership (expired members may still log); minors may log.
38. `workouts_list(p_gym, p_user, p_before date)` 30 per page by day. `exercise_bests` -> `[{exercise, kg, reps, day, est_1rm
    (Epley), sessions}]`, heaviest done set with reps > 0, exercises merged case-insensitively.
39. `trainer_link_invite(p_gym, p_member_user text)`: a user id or a member number (`"12"` or `"#12"`). Request and invite
    accept an open link from the other side (both consented). `trainer_link_respond(p_id, p_accept)`: the other side accepts
    or declines; the initiator accepting his own -> `consent_needed`; `false` on an active link ends it (either side).
    Result `{ok, status, link}`. Reading or logging without an active link -> `consent_needed`; not a trainer -> `not_staff`.
40. `trainer_clients(p_gym)` -> `[{id (link), status, initiated_by, to_answer, user_id, name, avatar, member_no, goal, level,
    since, created_at, last_workout}]` for pending and active links (never phones or private data). Members see their links
    in `member_home.trainer_links` `[{id, staff_id, name, role_label(_ar), avatar, status, initiated_by, to_answer, since}]`.

Profile
41. `update_profile` (+) keys `days_per_week` (number 1-7), `focus`, `partner_pref`, `years` (short tokens `[a-z0-9_+-]`),
    `partner` ('yes'|'maybe'|'no'), `onboarded` (bool, marks the onboarding done or skipped), and private `height_cm`
    (50-260), `weight_kg` (20-400), `injuries` (<= 500). goal/level stay free text <= 40 (front ends send keys). Result (+)
    the onboarding fields, `onboarded`, and `private` (own data only). `member_private` is read by no RPC except the member's
    own `me()` and `update_profile()`.
42. `people()` (+) `focus, days_per_week, partner, years, score`; order: people with partner 'no' last, then score
    (2 per shared time, 2 same goal, 1 same level, 1 same focus); a `partner_pref` starting with `same` shows the same gender only.

PIN reset and audit
43. `desk_reset_pin(p_gym, p_membership_id default null, p_staff_id default null)` (exactly one) -> `{ok, pin, name}`. Refused
    (`not_allowed`) for the caller himself, gym owners, non-phone accounts, and accounts holding staff rights in another gym or
    rights the caller lacks; `not_found` when nobody signed up yet. Writes `crypt(pin, gen_salt('bf', 10))` (the format GoTrue
    stores). RISK (Supabase): the function is security definer owned by `postgres`; updating `auth.users` from it works on
    Supabase today but depends on postgres keeping UPDATE on `auth.users` (owned by supabase_auth_admin). If Supabase ever
    revokes it the call fails with a permission error and nothing changes. Existing sessions of that user are not revoked
    (they expire with their refresh token). The PIN is never written to `audit_log`.
44. `audit_log` is written by every owner/desk/staff write (gym, packages, import, member edits, decisions, check-ins, desk ops,
    staff changes, device approvals, clock in/out, attendance edits, PIN resets, trainer actions). There is no RPC to read it
    yet (owner console item for later).

Dev
45. `dev/server.js` also accepts bcrypt hashes (`$2a$/$2b$`, checked by pgcrypto) so a PIN reset works locally.
    `node dev/seed.js` seeds Atlas (unchanged logins; its joined members are confirmed) and Ego Gym (`dev/seed-ego.js`).
