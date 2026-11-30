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
