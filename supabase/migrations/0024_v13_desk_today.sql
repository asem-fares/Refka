-- Refka v1.3: desk_snapshot also returns today's check-ins (every desk, the app, before this sign-in), so the
-- desk's today list and its count always agree. Same function as 0016 plus 'checkins_today' (max 1000 rows).

create or replace function public.desk_snapshot(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_last day_closes; v_today date; v_start timestamptz;
begin
  g := rf_gym_for(p_gym, 'desk');
  v_today := rf_today(g.id);
  v_start := rf_tz_start(g.timezone, v_today);
  select * into v_last from day_closes where gym_id = g.id order by created_at desc limit 1;
  return jsonb_build_object(
    'gym', rf_gym_json(g),
    'perms', rf_perms(g.id),
    'is_owner', rf_is_owner(g.id),
    'packages', (select coalesce(jsonb_agg(rf_pkg_public(p) || jsonb_build_object('active', p.active)
                   order by p.kind, p.sort, p.price, p.created_at), '[]'::jsonb)
                 from packages p where p.gym_id = g.id and p.deleted_at is null),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'member_no', m.member_no, 'card_code', m.card_code,
                   'name', m.name, 'phone', m.phone, 'gender', m.gender, 'package_id', m.package_id, 'starts', m.starts,
                   'ends', m.ends, 'status', m.status, 'joined', m.user_id is not null, 'app', m.user_id is not null, 'visits_left', m.visits_left,
                   'guest_passes_left', m.guest_passes_left, 'extras_left', m.extras_left, 'balance_due', m.balance_due,
                   'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until, 'freeze_days_left', m.freeze_days_left,
                   'has_photo', m.photo is not null) order by m.member_no), '[]'::jsonb)
                from memberships m where m.gym_id = g.id),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'role_key', s.role_key,
                 'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'needs_login', s.needs_login,
                 'gender', s.gender, 'trains', coalesce((s.perms ->> 'train') = 'true', false) and s.needs_login)
                 order by s.name), '[]'::jsonb)
              from staff s where s.gym_id = g.id and s.active),
    'pt_subs', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'membership_id', t.membership_id,
                   'staff_id', t.staff_id, 'package_id', t.package_id, 'sessions_left', t.sessions_left,
                   'sessions_total', t.sessions_total, 'ends', t.ends) order by t.created_at), '[]'::jsonb)
                from pt_subs t where t.gym_id = g.id and t.status = 'active'),
    'installments', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'membership_id', i.membership_id,
                   'pt_sub_id', i.pt_sub_id, 'left', i.amount - i.paid_amount, 'due_date', i.due_date) order by i.due_date), '[]'::jsonb)
                from installments i where i.gym_id = g.id and i.paid_at is null and i.cancelled_at is null),
    'day_keys', (select jsonb_agg(jsonb_build_object('day', d, 'key', rf_day_key(g.qr_secret, d)) order by d)
                 from unnest(array[v_today - 1, v_today, v_today + 1]) d),
    'totals_today', (select jsonb_build_object(
                       'in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                       'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                       'cash_in', coalesce(sum(amount) filter (where dir = 'in' and method = 'cash'), 0),
                       'cash_out', coalesce(sum(amount) filter (where dir = 'out' and method = 'cash'), 0),
                       'checkins', (select count(*) from checkins c where c.gym_id = g.id and c.at >= v_start),
                       'guests', (select count(*) from guest_visits v where v.gym_id = g.id and v.at >= v_start))
                     from money where gym_id = g.id and at >= v_start),
    'checkins_today', (select coalesce(jsonb_agg(jsonb_build_object('membership_id', c.membership_id, 'at', c.at,
                         'via', c.via, 'expired', c.expired, 'op_id', c.op_id) order by c.at desc), '[]'::jsonb)
                       from (select * from checkins c where c.gym_id = g.id and c.at >= v_start
                             order by c.at desc limit 1000) c),
    'money_today', (select coalesce(jsonb_agg(rf_money_json(x) || jsonb_build_object('discount', x.discount)
                      order by x.at desc), '[]'::jsonb) from (
                      select * from money where gym_id = g.id and at >= v_start order by at desc limit 300) x),
    'cash_since_close', (select jsonb_build_object(
                       'cash_in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                       'cash_out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                       'expected', coalesce(sum(case when dir = 'in' then amount else -amount end), 0))
                     from money where gym_id = g.id and method = 'cash'
                       and (v_last.id is null or created_at > v_last.to_created)),
    'last_close', case when v_last.id is null then null else jsonb_build_object('id', v_last.id, 'day', v_last.day,
                    'expected_cash', v_last.expected_cash, 'counted_cash', v_last.counted_cash,
                    'diff', v_last.counted_cash - v_last.expected_cash, 'at', v_last.at) end,
    'needs', (select coalesce(jsonb_agg(x.j order by x.at), '[]'::jsonb) from (
                select coalesce(m.claimed_at, m.created_at) as at, jsonb_build_object('k', 'pending', 'id', m.id,
                  'at', coalesce(m.claimed_at, m.created_at), 'name', m.name, 'member_no', m.member_no, 'phone', m.phone,
                  'claimed_name', (select p.name from profiles p where p.user_id = m.user_id)) as j
                from memberships m where m.gym_id = g.id and m.status = 'pending'
                union all
                select m.created_at, jsonb_build_object('k', 'guest', 'id', m.id, 'at', m.created_at, 'name', m.name,
                  'member_no', m.member_no, 'phone', m.phone, 'gender', m.gender)
                from memberships m where m.gym_id = g.id and m.status = 'guest'
                union all
                select pay.created_at, jsonb_build_object('k', 'pay', 'id', pay.id, 'at', pay.created_at, 'name', m.name,
                  'membership_id', m.id, 'member_no', m.member_no, 'amount', pay.amount, 'method', pay.method,
                  'ref', pay.ref, 'package', rf_pkg_brief(pay.package_id))
                from payments pay join memberships m on m.id = pay.membership_id
                where pay.gym_id = g.id and pay.status = 'pending'
                union all
                select rf_tz_start(g.timezone, i.due_date), jsonb_build_object('k', 'installment_due', 'id', i.id,
                  'at', i.due_date, 'due_date', i.due_date, 'late_days', v_today - i.due_date,
                  'amount', i.amount - i.paid_amount, 'membership_id', m.id, 'member_no', m.member_no, 'name', m.name)
                from installments i join memberships m on m.id = i.membership_id
                where i.gym_id = g.id and i.paid_at is null and i.cancelled_at is null and i.due_date <= v_today
                limit 400) x),
    'server_time', clock_timestamp());
end $$;
