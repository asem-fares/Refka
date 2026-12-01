#!/usr/bin/env node
// Scale dataset for the v1.3 performance pass (CONTRACT-v1.3 part 3). Resets the database refka_scale (never the
// shared dev db) and fills it with set-based SQL:
//   50 live gyms. Gym "scale-big": 3,000 memberships (30% in the app), 250,000 check-ins over 2 years, 30,000 payments
//   (+ money rows), 2,000 renewals, 10 staff with 300 attendance days, unpaid installments, 20,000 old notices,
//   PT subscriptions. The other 49 gyms: 200 memberships and 5,000 check-ins each.
// Usage: node dev/seed-scale.js   then   node dev/bench.js
'use strict';
const path = require('path');
const { execFileSync } = require('child_process');
const C = require('./common');

const DB = process.env.REFKA_SCALE_DB || 'refka_scale';

async function main() {
  const t0 = Date.now();
  execFileSync(path.join(__dirname, 'db.sh'), ['reset', DB], { stdio: ['ignore', 'ignore', 'inherit'] });
  const pool = C.makePool(DB);
  const q = async (label, s, p) => { const t = Date.now(); const r = await pool.query(s, p); console.log(label.padEnd(34) + ' ' + String(Date.now() - t).padStart(6) + ' ms'); return r; };
  await q('setseed', `select setseed(0.42)`);
  await q('triggers off (bulk load)', `alter table public.checkins disable trigger rf_checkin_last`);
  await q('owners', `insert into auth.users (id, email, raw_user_meta_data, encrypted_password)
    select gen_random_uuid(), 'owner' || i || '@scale.test', '{"kind":"owner","name":"Scale Owner"}', $1 from generate_series(0, 49) i`, [C.hashPassword('scale12345')]);
  await q('gyms', `insert into public.gyms (slug, name, name_ar, owner_id, status, pay)
    select case when u.n = 0 then 'scale-big' else 'scale-' || u.n end, 'Scale Gym ' || u.n, 'نادي ' || u.n, u.id, 'live', '{"cash": true}'
    from (select id, (regexp_replace(email, '[^0-9]', '', 'g'))::int as n from auth.users where email like 'owner%@scale.test') u`);
  await q('gym_staff (owners)', `insert into public.gym_staff (gym_id, user_id, role, name) select id, owner_id, 'owner', 'Scale Owner' from public.gyms`);
  await q('packages', `insert into public.packages (gym_id, name, months, price, sort, kind, days, sessions, category)
    select g.id, p.name, p.months, p.price, p.sort, p.kind, p.days, p.sessions, p.cat from public.gyms g cross join (values
      ('1 month', 1, 600, 1, 'membership', null::int, null::int, 'Men'), ('3 months', 3, 1500, 2, 'membership', null, null, 'Men'),
      ('6 months', 6, 2700, 3, 'membership', null, null, 'Men'), ('12 visits', 1, 500, 4, 'membership', 30, 12, 'Women'),
      ('8 PT sessions', 1, 1200, 10, 'pt', 28, 8, 'PT')) p(name, months, price, sort, kind, days, sessions, cat)`);
  // members: 3,000 in the big gym, 200 elsewhere; 30% joined the app
  await q('member users (30%)', `insert into auth.users (id, email, raw_user_meta_data, encrypted_password)
    select gen_random_uuid(), 'p' || ph || '@m.refka.tech', jsonb_build_object('kind', 'member', 'phone', '+' || ph), $1
    from (select g.n, i, '2010' || lpad((g.n * 10000 + i)::text, 8, '0') as ph
          from (select id, row_number() over (order by slug <> 'scale-big', slug) - 1 as n from public.gyms) g
          cross join lateral generate_series(1, case when g.n = 0 then 3000 else 200 end) i) x
    where i % 10 < 3`, [C.hashPassword('123456')]);
  await q('profiles', `insert into public.profiles (user_id, phone, name, gender, birth_year, vis, lang)
    select id, '+' || substr(email, 2, 12), 'Member ' || substr(email, 6, 8), case when random() < 0.7 then 'm' else 'f' end,
           1980 + (random() * 25)::int, 'all', case when random() < 0.5 then 'ar' else 'en' end
    from auth.users where email like '%@m.refka.tech'`);
  await q('memberships', `insert into public.memberships (gym_id, phone, name, gender, birth_year, user_id, status, package_id, starts, ends,
                                       visits_left, notify_offers, created_at)
    select g.id, '+' || ph, 'Member ' || lpad((g.n * 10000 + i)::text, 8, '0'), case when i % 10 < 7 then 'm' else 'f' end, 1980 + i % 25,
           u.id, case when u.id is null then 'listed' else 'active' end,
           (select p.id from public.packages p where p.gym_id = g.id and p.kind = 'membership' order by p.sort limit 1 offset (i % 4)),
           e - 30, e, case when i % 4 = 3 then (i % 13) end, i % 5 = 0, now() - make_interval(days => 730 - (i % 700))
    from (select id, row_number() over (order by slug <> 'scale-big', slug) - 1 as n from public.gyms) g
    cross join lateral generate_series(1, case when g.n = 0 then 3000 else 200 end) i
    cross join lateral (select '2010' || lpad((g.n * 10000 + i)::text, 8, '0') as ph, current_date - 90 + (i * 7919 % 240) as e) z
    left join auth.users u on u.email = 'p' || z.ph || '@m.refka.tech'`);
  await q('check-ins 250k (big gym)', `insert into public.checkins (gym_id, membership_id, at, via)
    select m.gym_id, m.id, now() - make_interval(secs => (random() * 730 * 86400)::int), case when m.user_id is null then 'desk' else 'qr' end
    from (select id, gym_id, user_id, row_number() over () as rn from public.memberships where gym_id = (select id from public.gyms where slug = 'scale-big')) m
    cross join generate_series(1, 84) k where k <= 83 or m.rn <= 1000`);
  await q('check-ins 5k x 49 gyms', `insert into public.checkins (gym_id, membership_id, at, via)
    select m.gym_id, m.id, now() - make_interval(secs => (random() * 365 * 86400)::int), 'desk'
    from public.memberships m join public.gyms g on g.id = m.gym_id and g.slug <> 'scale-big' cross join generate_series(1, 25) k`);
  await q('last_checkin_at', `update public.memberships m set last_checkin_at = x.at from (select membership_id, max(at) at from public.checkins group by 1) x where x.membership_id = m.id`);
  await q('triggers on', `alter table public.checkins enable trigger rf_checkin_last`);
  await q('payments 30k (big gym)', `insert into public.payments (gym_id, membership_id, package_id, amount, method, status, created_at, decided_at)
    select m.gym_id, m.id, m.package_id, 600 + (k % 3) * 450, 'cash', 'ok', t, t
    from public.memberships m cross join generate_series(1, 10) k
    cross join lateral (select now() - make_interval(days => k * 70 + (abs(hashtext(m.id::text)) % 60)) as t) tt
    where m.gym_id = (select id from public.gyms where slug = 'scale-big')`);
  await q('payments (other gyms)', `insert into public.payments (gym_id, membership_id, package_id, amount, method, status, created_at, decided_at)
    select m.gym_id, m.id, m.package_id, 600, 'cash', 'ok', now() - make_interval(days => k * 60), now() - make_interval(days => k * 60)
    from public.memberships m join public.gyms g on g.id = m.gym_id and g.slug <> 'scale-big' cross join generate_series(1, 3) k`);
  await q('pending app payments', `insert into public.payments (gym_id, membership_id, package_id, amount, method, ref, status)
    select gym_id, id, package_id, 600, 'instapay', 'IP-' || member_no, 'pending' from public.memberships where user_id is not null and member_no % 50 = 0`);
  await q('money for payments', `insert into public.money (gym_id, dir, amount, method, category, membership_id, payment_id, at, created_at)
    select gym_id, 'in', amount, method, 'membership', membership_id, id, created_at, created_at from public.payments where status = 'ok'`);
  await q('expenses', `insert into public.money (gym_id, dir, amount, method, category, note, at, created_at)
    select g.id, 'out', 100 + k % 900, 'cash', 'other', 'expense', now() - make_interval(days => k % 730), now() - make_interval(days => k % 730)
    from public.gyms g cross join generate_series(1, 400) k`);
  await q('renewals 2,000 (big gym)', `insert into public.renewals (gym_id, membership_id, prev_ends, new_starts, new_ends, late_days, amount, at)
    select m.gym_id, m.id, d, d + l + 1, d + l + 31, l, 600, (d + l + 1)::timestamp
    from (select * from public.memberships where gym_id = (select id from public.gyms where slug = 'scale-big') order by member_no limit 1000) m
    cross join generate_series(1, 2) k
    cross join lateral (select current_date - 60 * k - (abs(hashtext(m.id::text)) % 30) as d, (abs(hashtext(m.id::text || k)) % 12) - 3 as l) z`);
  await q('staff (10 per big gym, 3 elsewhere)', `insert into public.staff (gym_id, name, phone, role_key, perms, needs_login, shift)
    select g.id, 'Staff ' || i, '+2011' || lpad((g.n * 100 + i)::text, 8, '0'), case when i = 1 then 'reception' else 'trainer' end,
           case when i = 1 then '{"desk": true}'::jsonb else '{"train": true}'::jsonb end, true,
           '[{"days":[0,1,2,3,4,6],"start":"09:00","end":"17:00"}]'::jsonb
    from (select id, row_number() over (order by slug <> 'scale-big', slug) - 1 as n from public.gyms) g
    cross join lateral generate_series(1, case when g.n = 0 then 10 else 3 end) i`);
  await q('attendance 300 days (big gym)', `insert into public.attendance (gym_id, staff_id, kind, at, via)
    select s.gym_id, s.id, k.kind, (current_date - d)::timestamp + case when k.kind = 'in' then interval '9 hours 5 minutes' else interval '16 hours 55 minutes' end - interval '2 hours', 'qr'
    from public.staff s join public.gyms g on g.id = s.gym_id and g.slug = 'scale-big'
    cross join generate_series(1, 300) d cross join (values ('in'), ('out')) k(kind)`);
  await q('installments (unpaid)', `insert into public.installments (gym_id, membership_id, amount, due_date)
    select gym_id, id, 300, current_date - 10 + member_no % 30 from public.memberships where member_no % 6 = 0`);
  await q('balance_due', `update public.memberships m set balance_due = x.s from (select membership_id, sum(amount) s from public.installments group by 1) x where x.membership_id = m.id`);
  await q('PT subscriptions', `insert into public.pt_subs (gym_id, membership_id, staff_id, package_id, sessions_total, sessions_left, starts, ends, price, paid, status)
    select m.gym_id, m.id, (select s.id from public.staff s where s.gym_id = m.gym_id and s.role_key = 'trainer' order by s.name limit 1 offset (m.member_no % 2)),
           (select p.id from public.packages p where p.gym_id = m.gym_id and p.kind = 'pt' limit 1), 8, 8 - m.member_no % 8,
           current_date - 10, current_date + 18, 1200, 1200, 'active'
    from public.memberships m where m.member_no % 15 = 0`);
  await q('old notices 20k (big gym)', `insert into public.notices (gym_id, membership_id, user_id, kind, cycle, title, body, lang, status, due_at, sent_at, read_at)
    select m.gym_id, m.id, m.user_id, (array['renew_soon','ends_today','after','winback','miss_you'])[1 + k % 5], 'old-' || k, 'Scale', 'Old notice', 'ar',
           'sent', now() - make_interval(days => k * 3), now() - make_interval(days => k * 3), case when k % 2 = 0 then now() end
    from public.memberships m cross join generate_series(1, 23) k
    where m.gym_id = (select id from public.gyms where slug = 'scale-big') and m.user_id is not null`);
  await q('push subscriptions (half)', `insert into public.push_subs (user_id, endpoint, p256dh, auth)
    select user_id, 'https://push.example.test/' || user_id, 'B' || repeat('x', 86), repeat('a', 22) from public.profiles where random() < 0.5`);
  await q('analyze', `analyze`);
  const n = (await pool.query(`select (select count(*) from memberships) m, (select count(*) from checkins) c, (select count(*) from payments) p,
    (select count(*) from renewals) r, (select count(*) from attendance) a, (select count(*) from notices) n`)).rows[0];
  console.log(`\n${DB}: ${n.m} memberships, ${n.c} check-ins, ${n.p} payments, ${n.r} renewals, ${n.a} attendance rows, ${n.n} notices`);
  console.log(`owners owner0..owner49@scale.test / scale12345 (owner0 = scale-big). ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await pool.end();
}
main().catch(e => { console.error(e); process.exit(1); });
