# Refka v1.2 contract: replace Smart Manager at Ego Gym

Written 30 Nov 2026. Extends v1 and v1.1 (all their rules hold). Source: photos of Ego Gym's current desktop
system "Smart Manager" (4,252 member records, member codes printed on cards read by a USB QR/barcode reader,
PT session packages like "8 Sessions / 28 days", durations like "month and a half") and the vendor's own
walkthrough video. Goal: on go-live day the reception must be able to do everything it does today in
Smart Manager, plus what Refka adds (cloud, owner live from anywhere, offline desk, member app, staff
attendance by phone, workouts). New migrations start at 0011. Same golden rules.

## Must have before go-live

### A. Packages v2
`packages` gains: `kind 'membership'|'pt'|'single'` (default membership), `days int` (duration in days;
if null use `months`; Smart Manager thinks in days: 30, 45, 60, 180, 365), `sessions int null` (visits allowed in the
period; null = unlimited), `category text null` (free text the owner types: "Men", "Women", "Kids", "PT", ...,
used to group and filter), `guest_passes int default 0`, `extras jsonb default '{}'` (counts like
`{"inbody":1,"steam":2}`; keys free text), `freeze_days int default 0` (allowed freeze days per period).
`single` packages are pay-once items (single session, day pass, cupping) with a price and no duration.
`owner_upsert_package` accepts all of these.

### B. Card codes (keep the cards members already carry)
`memberships.card_code text null`, unique per gym when not null, digits/letters up to 32. Import maps the old
system's member code. The desk check-in input matches, in order: rf2 token, 6-digit rotating code, card_code
exact, member_no, phone, name. A USB scanner typing the card code + Enter checks the member in. The desk can set or
change a card code (perm `desk`). `desk_snapshot.members[]` includes `card_code`.

### C. Visits, guest passes and extras per membership
`memberships` gains `visits_left int null`, `guest_passes_left int default 0`, `extras_left jsonb default '{}'`,
`balance_due int default 0`, `frozen_from date null`, `frozen_until date null`, `freeze_days_left int default 0`,
`photo text null` (data URL <= 60,000 chars, taken by the desk webcam; the gym's own record, shown on the
check-in card; members can see their own photo; other members never see it).
Renew/new member sets them from the package. Each check-in decrements `visits_left` when not null; at 0 the check-in
is still recorded but flagged `no_visits` and the desk shows red. Same day second check-in does not decrement.

### D. Freeze
Desk op `freeze {membership_id, from, days}` (perm `desk`): only within `freeze_days_left` (owner can exceed with
perm `members` and a note), moves `ends` forward by `days`, check-ins during a freeze are refused with
`frozen`. `unfreeze {membership_id}` ends it early and returns unused days.

### E. Partial payments (installments)
Renew/new member/PT sale accept `amount` lower than the price after discount: the rest becomes `balance_due`
on the membership plus an `installments(id, gym_id, membership_id, pt_sub_id null, amount, due_date, paid_at,
paid_money_id)` row (due date chosen at the desk, default +7 days). Desk op `pay_installment {installment_id,
amount, method}` writes money in. Needs list kind `installment_due` (due today or late). Check-in card shows the
balance due in amber.

### F. Discounts and refunds
Renew/new member/PT sale carry `discount` (amount, int) separate from `amount`; a discount above 0 needs perm
`discount` (new flag; owner always) or the op is rejected `not_allowed`. `owner_money` adds `discounts` totals and a
`by_staff` discount list. Desk op `refund {membership_id|pt_sub_id, amount, method, reason}` (perm `money` or
`refund`, new flag): money out with category `refund`; `cancel` flag in the op ends the membership today.

### G. Personal training (PT) sold at the desk
`pt_subs(id, gym_id, membership_id, staff_id (trainer), package_id (kind pt), sessions_total, sessions_left,
starts, ends, price, discount, paid, commission_pct int null, status 'active'|'done'|'cancelled', created_at)`.
Desk op `pt_sell {membership_id, staff_id, package_id, amount, discount, method, commission_pct?}`: writes money in
(or installment), creates the pt_sub, and creates or activates a `trainer_links` row as `pending` for the member to
accept in the app (consent stays with the member; selling PT does not give the trainer the member's logs).
PT session attendance: op `pt_attend {pt_sub_id}` from the desk, and the trainer from his phone
`pt_attend_trainer(p_pt_sub_id)` (only his own subs); decrements `sessions_left`, logs `pt_sessions(id, pt_sub_id,
at, by_user, via)`. Reports: `pt_report(p_gym, p_from, p_to)` per trainer: subs sold, sessions done, revenue,
commission = sum(paid * pct / 100) (perm `money` or `staff`); trainers see their own numbers in the app
`trainer_my_stats(p_gym, p_from, p_to)`.

### H. Guest passes and single sales
Op `guest_visit {membership_id, guest_name, guest_phone?}` decrements `guest_passes_left` and logs
`guest_visits(id, gym_id, membership_id, name, phone, at)`. Op `sell_single {package_id (kind single), name?, phone?,
amount, discount, method}` writes money in with category `single`.

### I. Member photo at the desk
Desk captures a photo with the webcam (getUserMedia), resizes to 320 px JPEG under 60,000 chars, op `set_photo`
(online only, large payload) or queued with the payload; shown on check-in results.

### J. Import from Smart Manager and export
`owner_import_members` rows gain `card_code`, `package_name` (matched case-insensitively to an existing package name, else
error `unknown_package` per row unless `create_packages:true` is passed, which creates them as inactive placeholders
the owner then prices), `starts`, `ends`, `visits_left`, `balance_due`, `birth_year`, `notes`. Rows are matched by phone
first, then card_code (update), so re-importing is safe. Up to 5,000 rows per call.
`owner_export_members(p_gym, p_filter jsonb)` (perm `members`) returns rows for a CSV/Excel download: member_no,
card_code, name, phone, gender, package, starts, ends, status, visits_left, balance_due, last_checkin.

### K. Dashboard numbers Ahmed expects (Smart Manager parity)
`owner_home` (+): `active`, `expired`, `frozen`, `total`, `male`, `female`, `checkins_today`, `expiring_7d`
(list available through `owner_members` filters), `balance_due_total`, `pt_active`. `owner_members` (+) filters:
status (active, expired, frozen, pending, guest, listed), package, category, gender, expiring within N days,
has balance, joined within dates, with totals.

## After go-live (v1.3, do not build now)
Products and stock with barcode POS, classes (Zumba etc.) with attendance, WhatsApp bulk messages with filters,
salaries and advances, printed receipts, diet plans, upgrade/downgrade pricing, sales staff attribution.

## Deviations v1.2
(backend, 30 Nov 2026. (+) = only adds keys or optional arguments. Migrations 0011_v12_schema, 0012_v12_owner,
0013_v12_desk, 0014_v12_reports_grants; verified fresh (twice) and over a v1.1 database with data.)

Packages, permissions
1. New flags `discount` and `refund` (allowed perm keys of staff_upsert). The manager template gets both; hr, reception,
   trainer none. Existing staff rows have them false until the owner turns them on. The anti-escalation rule covers them.
2. `owner_upsert_package` (+) `kind, days, sessions, category, guest_passes (0-100), extras ({key: count}, keys lower cased,
   at most 20, counts 0-9999; zero counts dropped), freeze_days (0-365)`. `days` 1-1500 wins over `months`; when only days
   are given, months is derived (round(days/30), 1-36) for display. `pt` needs `sessions`. `single` is forced to no
   duration (months 1, days null) and no counts. Up to 200 packages per gym (was 20). Package json everywhere (+) the new keys.
3. `gym_public`, `member_home.gym.packages` and `member_renew` use membership packages only (PT and single items are sold
   at the desk). Durations everywhere (desk, approvals, import) use days when set.

Memberships, check-in
4. New membership columns as listed in C, plus `notes` (<= 500). `photo` data URL png/jpeg/webp <= 60,000 chars.
5. Package counters on a new period: when the old period has not ended, what is left is kept and the package's visits,
   guest passes, freeze days and extras are added; otherwise they are replaced. Unlimited packages set visits_left null.
6. Every check-in path (desk ops, owner_scan, owner_checkin) goes through one writer: `frozen` during a freeze; nothing
   written within 3 hours of another check-in (`already`, v1 rule); the first check-in of a Cairo day takes one visit;
   later ones that day take none; at 0 the check-in is written with `no_visits` (flag on the check-in row and in results).
7. Card codes: `[A-Za-z0-9_-]{1,32}`, unique per gym case-insensitively (the same code may exist in another gym). The desk
   `checkin` op (+) accepts `q` (the input box): rf2/rf1 token, 6 digit rotating code, card code, member number (`12` or
   `#12`), phone, exact name; two members with the name -> `dup`, nothing -> `not_found`, broken token -> `bad_token`.
   `owner_scan` (+) also accepts a card code (needs p_gym or the caller's single gym); a card check-in has no replay window
   and works for listed members who never joined (QR still needs a joined active member). Results (+) the card fields
   (`card_code, state, visits_left, guest_passes_left, extras_left, balance_due, frozen_*, has_photo, no_visits, pt`).
8. Checkin results and the snapshot carry `has_photo`, never the photo (size: 60 KB per check-in would be stored in desk_ops
   and the snapshot would reach hundreds of MB). New RPC `desk_member(p_gym, p_membership_id)` (perm desk) returns the
   member sheet with `photo`, PT subs, installments, last 30 check-ins, payments and guest visits. Members see their own
   photo in `member_home.membership.photo`; no other member-facing output ever contains it (tested).
9. Phone is optional (decision of the lead): constraint `phone is not null or (status = 'listed' and card_code is not null)`.
   Such members check in by card; the desk adds the phone with op `set_phone {membership_id, phone}` (perm desk) or
   `owner_update_member` (+ keys `phone, card_code, notes`, perm members). The phone of a joined member never changes
   (`not_allowed`); a used phone -> `dup`. They cannot join the app until a phone is set.

New desk ops (desk_sync; every op is idempotent by op_id as in v1.1)
10. `freeze {membership_id, days 1-365 (number), from? (default the op's day, -7..+60 days), note?}`: refused `expired`
    (no end date or ended before `from`), `dup` (a freeze is running or planned), `not_allowed` beyond
    `freeze_days_left` unless the caller has `members` and gives a note. Sets frozen_from/until (inclusive), ends += days,
    freeze_days_left -= days (not below 0).
    `unfreeze {membership_id}`: returns the unused days (today included) to ends and freeze_days_left; a freeze that has not
    started is removed. Not frozen -> `bad_input`.
11. Sales (`renew`, `new_member`, `pt_sell`): price = effective package price; `discount` (whole number) > 0 needs the
    `discount` flag (`not_allowed`); discount >= price -> `bad_input`; `amount` 1 .. price - discount (more -> `bad_input`;
    amount 0 is still refused as in v1.1). The rest becomes an installment due `due_date` (default +7 days, allowed today
    .. +366). Consequence for v1.1 clients: an amount below the price without a discount is now a balance owed, never an
    unrecorded discount. `renew`/`new_member` refuse PT and single packages (`bad_input`). `new_member` (+) `card_code`, `photo`.
12. `balance_due` is always the sum still owed by open installments (kept by the server). `pay_installment {installment_id,
    amount? (default all that is left), method}`: more than is left -> `bad_input`; already paid -> `dup`; writes money in
    category `installment` (with installment_id, and pt_sub_id for PT, which also raises pt_subs.paid).
13. `refund {membership_id | pt_sub_id, amount, method, reason (2-200, required), cancel?}` (perm money or refund): at most
    what was paid for that membership (membership and installment money, minus earlier refunds) or that PT sub; money out
    category `refund`. `cancel` on a membership: ends = today (if later), visits 0 (if counted), freeze cleared, open
    installments cancelled; on a PT sub: status cancelled and its open installments cancelled. `cash_in`/`cash_out` may not
    use the category `refund` (`bad_input`).
14. `pt_sell {membership_id, staff_id (active trainer with login and train), package_id (kind pt), amount, discount?, method,
    commission_pct? (0-100), due_date?}`: ends = today + package days (or months). A pending trainer link (initiated by
    staff) is created only when the member has the app and no open link exists; the member still decides (tested: selling
    PT gives no access to the log). Result (+) `link_id` (null when none was created).
15. `pt_attend {pt_sub_id}` (desk): `expired` after ends, `no_sessions` at 0 (status becomes `done` at the last session),
    `not_found` for cancelled. `pt_attend_trainer(p_pt_sub_id)`: only the sub's own trainer (`not_found` for anyone else),
    at most once per Cairo day per sub (`too_soon`), audited.
16. `pt_report(p_gym, p_from, p_to)` (perm money or staff, max 400 days) -> `{from, to, trainers:[{staff_id, name, subs_sold,
    sessions_done, revenue, commission, active_subs, subs:[...]}]}`: sessions and revenue count within the dates (revenue =
    PT money in minus PT refunds); commission = sum over subs sold within the dates of floor(paid * pct / 100) where paid is
    what has been paid on the sub so far (installments included, refunds deducted). `trainer_my_stats` returns the same
    object for the caller's own staff row (`not_staff` otherwise); never phones.
17. `guest_visit {membership_id, guest_name (2-60), guest_phone?}`: `no_passes` at 0, `frozen`, `expired`, `not_member` for
    pending/guest. `sell_single {package_id (kind single), amount, discount?, method, name?, phone?}`: the amount must be
    exactly price - discount (no installments); money category `single`.
18. Extra kinds not named in the contract: `set_photo {membership_id, photo|null}`, `set_card {membership_id,
    card_code|null}` (`dup` if used), `set_phone` (9), `use_extra {membership_id, key}` (`no_extras` at 0).
19. New error codes: `frozen`, `no_sessions`, `no_passes`, `no_extras`; import row codes below.

Import, export, lists, dashboard
20. `owner_import_members(p_rows, p_gym, p_create_packages boolean default false)` (signature from the lead; the 2 argument
    form was replaced). Up to 5,000 rows (tested: 5,000 rows in about 7 s, re-import in about 1.5 s locally). Matching: phone,
    then card_code. A card known under another phone updates the phone unless that member joined the app
    (`card_conflict`); a phone whose row holds a different card -> `card_taken`. `balance_due` replaces the balance an
    earlier import gave (one open installment with source `import`, due today); sales made in Refka are kept. New rows
    take guest passes, freeze days and extras from the package, and visits from `visits_left` or the package.
    Placeholder packages: inactive, price 1, months 1, category `imported`; listed in `created_packages`.
    Row codes (+): unknown_package, bad_card, card_taken, card_conflict, bad_visits, bad_balance, bad_notes; `bad_phone`
    for a bad phone or for neither phone nor card. `gender` accepts the Arabic words as before.
21. `owner_members(p_q, p_gym, p_filter jsonb default null)`: without p_filter the v1 array (unchanged); with it
    `{rows, total, counts, limit, offset}`. Filter keys as the lead listed; `status` may also be a list; unknown keys or
    values -> `bad_input`. `soon` = active and ending within 7 days. `counts` (+ `balance_due`) apply every filter except
    `status`, and p_q. Rows (+) `card_code, state, visits_left, guest_passes_left, extras_left, balance_due, frozen_from,
    frozen_until, freeze_days_left, has_photo, notes`. The text search also matches an exact card code.
22. `owner_export_members(p_gym, p_filter)` (perm members) -> `{columns, rows, count}` with every matching row (sort, limit,
    offset ignored), plus `category` and `joined`; audited as `members_export`.
23. `owner_home.stats` (+) `total, active, expired, frozen, male, female, balance_due_total, pt_active, guests_today,
    checkins_hourly (24 ints, Cairo hours, today), checkins_prev (same weekday last week up to the current time)`;
    `money_prev_month {in, out, net}` (day 1 to today's day of month of the previous month, capped at its last day; null
    without money); `money_today`/`money_month` (+) `discounts`. `active`/`expired` count listed and active rows by date;
    frozen ones count as frozen. New need `installment_due {id, due_date, late_days, amount (left), membership_id,
    member_no, name, phone, pt_sub_id}` (perm desk or money; also in desk_snapshot.needs).
24. `owner_money` (+) `totals.discounts, totals.refunds`, `by_day[].discounts`, `by_staff[].discount`, `discounts:[{staff_id,
    name, discount, count}]`, rows (+) `discount, pt_sub_id`.
25. `desk_snapshot` (+) members' card and counter fields (no photo), packages of every kind with v2 fields, `pt_subs`
    (active), `installments` (open), staff (+) `trains`, `totals_today.guests`, money rows (+) `discount`.
26. `owner_report(p_gym, p_kind, p_from, p_to)` as specified by the lead. Choices: `subs` counts membership money linked to
    a payment (desk renew/new member and approved app requests); `kind` is `new` for the first such payment of that
    membership, else `renewal`; rows (+) `member_no`. `installments` lists installments due within the dates or paid within
    them; `due`/`late` sum what is still owed (late = due date before today), `collected` = installment money received within
    the dates. `discounts` rows (+) `paid, category, member_no`; totals (+) `count`. `refunds` rows (+) `pt_sub_id,
    member_no`. `inactive` ignores the dates (`from`/`to` null in the result) and lists active, not frozen, listed or joined
    members with no check-in for 14+ Cairo days (or never), oldest first. `guests` totals `{count}`. A bad kind ->
    `bad_input` (checked after the caller's rights).
27. Grants: the new RPCs (`owner_export_members, owner_report, desk_member, pt_attend_trainer, pt_report, trainer_my_stats`)
    are for authenticated users only; nothing new for anon; helpers closed.
