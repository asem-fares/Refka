# Refka v1.3 performance pass

Measured 1 Dec 2026 on the local Postgres 16 (one laptop-class core, fsync off, data in RAM) with the scale dataset
from `node dev/seed-scale.js` and the timings from `node dev/bench.js` (every call made the way PostgREST makes it:
role, JWT claims, read-only transaction for STABLE functions; JSON parse included).

Dataset (`refka_scale`): 50 live gyms, 12,800 memberships, 495,000 check-ins, 59,656 payments (+ money rows),
2,000 renewals, 6,000 staff attendance rows, 20,700 notices. The measured gym `scale-big` has 3,000 memberships
(900 in the app), 250,000 check-ins over 2 years, 30,000 payments, 2,000 renewals, 10 staff with 300 attendance days.
The other 49 gyms have 200 members and 5,000 check-ins each.

Targets (contract part 3): p95 under 150 ms for single-member and list calls, under 400 ms for reports and
`desk_snapshot`, `rf_notify_tick()` under 500 ms for all gyms, `desk_snapshot` under 600 KB gzip at 3,000 members.

## Headline

| | before | after |
|---|---|---|
| owner_report subs, 1 year (30,000 payments) | 19.3 s p50 | 339 ms p50, 397 ms p95 |
| owner_members, all 3,000 rows (v1 form) | 414 ms p50 | 85 ms p50 |
| owner_members, filtered page | 127 ms p50 | 16 ms p50 |
| people (member social list) | 210 ms p50 | 28 ms p50 |
| rf_notify_tick, 50 gyms, busiest moment (17:50) | 412 ms p50 | 139 ms p50, 189 ms p95 |
| desk_snapshot, 3,000 members | 83 ms p50, 172 KB gzip | 80 ms p50, 118 ms p95, 175 KB gzip (1.52 MB JSON) |

Every call is inside its target after the pass. The slowest remaining are reports over a whole year (owner_report subs
returns 30,000 rows, 3.3 MB) and the unpaged v1 member list (2 MB); the owner console pages and filters instead.

## Before / after (ms; before = migrations 0015-0019 without 0020 and the rewrites, 5 runs; after = 15 runs)

| call | before p50 | before p95 | after p50 | after p95 | response bytes |
|---|---|---|---|---|---|
| owner_home | 45.5 | 48.9 | 43.2 | 64.4 | 84,587 |
| owner_get_gym | 2.7 | 3.6 | 3.7 | 5.4 | 1,941 |
| owner_members (v1 list, all) | 414.1 | 530.1 | 84.9 | 126.1 | 1,952,367 |
| owner_members (filter, page) | 126.8 | 142.4 | 15.9 | 24.2 | 32,651 |
| owner_members (search) | 17.4 | 29.9 | 15.5 | 25.9 | 7,367 |
| owner_members (expiring 7d) | 78.7 | 105.3 | 46.1 | 49.7 | 54,240 |
| owner_export_members | 153.4 | 163.9 | 88.6 | 125.0 | 887,547 |
| owner_money (month) | 2.4 | 4.2 | 3.8 | 5.4 | 17,762 |
| owner_money (1 year) | 57.2 | 58.6 | 56.1 | 74.6 | 98,586 |
| owner_report subs (1 year) | 19278.4 | 30246.9 | 339.0 | 396.9 | 3,297,380 |
| owner_report payments (30 d) | 3.0 | 5.0 | 2.8 | 9.6 | 6,535 |
| owner_report installments | 8.1 | 9.5 | 4.2 | 6.4 | 55,641 |
| owner_report discounts | 6.8 | 8.0 | 7.1 | 8.3 | 114 |
| owner_report inactive | 37.8 | 39.6 | 11.8 | 16.6 | 90,513 |
| owner_report guests | 1.7 | 2.4 | 1.5 | 3.2 | 86 |
| owner_notices_get | 6.6 | 7.1 | 6.1 | 8.4 | 3,331 |
| owner_notices_report (30 d) | 53.7 | 55.4 | 55.3 | 67.1 | 942 |
| attendance_report (30 d) | 55.7 | 72.2 | 51.7 | 82.8 | 72,421 |
| attendance_today | 3.4 | 4.3 | 2.2 | 2.8 | 2,744 |
| staff_list | 2.0 | 2.6 | 1.5 | 4.6 | 4,502 |
| pt_report (30 d) | 35.4 | 44.0 | 18.5 | 19.2 | 76,373 |
| desk_snapshot | 83.1 | 93.0 | 79.8 | 117.5 | 1,515,455 |
| desk_member | 5.4 | 6.3 | 4.3 | 13.1 | 12,431 |
| desk_sync (1 check-in) | 4.1 | 5.1 | 3.7 | 10.6 | 709 |
| desk_sync (1 renew) | 6.4 | 9.0 | 4.2 | 8.7 | 524 |
| owner_scan (card code miss) | 1.9 | 3.5 | 1.5 | 5.0 |  |
| gym_public (anon) | 1.8 | 2.1 | 1.7 | 2.4 | 1,213 |
| countries_list (anon) | 1.6 | 2.4 | 1.6 | 2.0 | 10,883 |
| me | 3.3 | 4.5 | 1.6 | 2.8 | 849 |
| member_home | 6.7 | 8.4 | 4.0 | 4.7 | 2,094 |
| people | 210.3 | 213.0 | 27.5 | 36.6 | 25,201 |
| feed | 1.7 | 1.9 | 1.5 | 3.6 | 2 |
| notices_list | 1.7 | 2.3 | 1.3 | 5.1 | 4,997 |
| me_notify_get | 1.6 | 1.9 | 0.8 | 1.5 | 46 |
| workouts_list | 1.4 | 1.6 | 0.7 | 1.5 | 2 |
| staff_me | 2.2 | 2.6 | 1.2 | 4.6 | 515 |
| trainer_my_stats (30 d) | 14.7 | 16.5 | 8.3 | 10.7 | 37,659 |
| trainer_clients | 2.2 | 2.3 | 1.1 | 2.1 | 2 |
| rf_notify_tick (50 gyms) | 412.0 | 473.3 | 138.7 | 188.8 |  |

## What changed (0020_v13_perf.sql, and the v1.3 re-definitions in 0016 / 0018)

1. Indexes for every foreign key that had none and is used in joins or cascades: `money.membership_id` (with `at`),
   `money.staff_id`, `money.pt_sub_id`, `money.installment_id`, `payments.membership_id`, `payments.package_id`,
   `payments.decided_by`, `memberships.package_id`, `pt_subs.package_id`, `installments.pt_sub_id`,
   `installments.paid_money_id`, `guest_visits.membership_id`, `gym_staff.user_id`, `post_respects.user_id`,
   `reports.by_user / about_user / about_post`, `workouts.gym_id / by_staff_id / logged_by_user`, `trainer_links.gym_id`,
   `day_closes.staff_id`, `consent_log.user_id` (partial where the column is mostly null). The query at the end of this file finds
   them; it returns no rows now.
2. `memberships.last_checkin_at`, kept by a trigger on `checkins` (insert and delete), indexed with the gym. The member
   row, member list sort "last visit", export, inactive report and the notice engine read it instead of a
   `max(at)` over check-ins per member.
3. `owner_report` subs: "new or renewal" was a correlated scan of the member's money per row (19 s at 30,000 rows);
   now the first membership payment per member is computed once (`distinct on`) and joined.
4. `owner_members`: the derived state is computed once per row (it was computed up to six times through function
   calls), the row filters run only when a filter is given, only the requested page is rendered, and the v1 list is
   one query with the packages joined.
5. `can_see` (every social list): the gym's day, zone and settings are read once per pair and the active / adult
   checks use the rows already loaded (v1.3 had made each pair do four extra zone lookups).
6. `rf_notify_tick`: the gym settings with defaults are computed once per gym (materialized), not once per member.
   Candidates are found from columns only; the history lookups (renewals, check-in count, earlier miss_you) run only
   for the few members whose moment is near.
7. Functions that only read are `stable` (checked by the test suite for every public function).

## desk_snapshot size

3,000 members: 1,522,352 bytes of JSON, 175,238 bytes gzip (limit 600 KB gzip). Nothing had to be trimmed. The member
row is the bulk (about 470 bytes per member); `app` was added in v1.3 (B12).

## EXPLAIN ANALYZE

`node dev/bench.js --explain <rpc> [--min ms]` loads `auto_explain` in the session (log_analyze, log_buffers,
log_nested_statements) and prints the EXPLAIN (ANALYZE, BUFFERS) plan of every statement inside the function that
took at least `--min` ms. All the RPCs in the table were run through it; the plans of the slow ones led to the changes
above. auto_explain's per-node timing roughly doubles the times, so use the table above for the real numbers.

Foreign keys without an index (should return nothing):

```sql
select c.conrelid::regclass, a.attname from pg_constraint c
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
  and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]);
```

## Security checks of the pass

RLS is enabled on every table including the six new ones, no table grants to anon or authenticated, and
`rf_internal` is unreadable by both (supabase/tests/run.js and tests/v13.js assert all three).

## Reproduce

```
dev/db.sh start
node dev/seed-scale.js          # about 20 s, database refka_scale
node dev/bench.js               # about 2 minutes
node dev/bench.js --explain owner_report --min 5
```
