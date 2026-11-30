-- Refka v1.2 owner reports (owner_report) and grants for every RPC (v1 + v1.1 + v1.2). Last word on access.

-- p_kind: subs, payments, installments, discounts, refunds, inactive, guests. Cairo dates inclusive, at most 400 days.
-- Perm money; 'inactive' and 'guests' also members or attendance.
create or replace function public.owner_report(p_gym text, p_kind text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_a timestamptz; v_b timestamptz; v_rows jsonb; v_tot jsonb; v_day date;
begin
  if p_kind is null or p_kind not in ('subs', 'payments', 'installments', 'discounts', 'refunds', 'inactive', 'guests') then
    -- the caller's rights are checked first so a stranger learns nothing; then the kind
    g := rf_gym_for(p_gym, 'money,members,attendance');
    raise exception 'bad_input';
  end if;
  g := rf_gym_for(p_gym, case when p_kind in ('inactive', 'guests') then 'money,members,attendance' else 'money' end);
  v_day := rf_today();
  if p_kind <> 'inactive' then
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_input'; end if;
    v_a := p_from::timestamp at time zone 'Africa/Cairo';
    v_b := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
  end if;

  if p_kind = 'subs' then
    -- one row per desk renew / new member / approved app request
    select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb),
           jsonb_build_object('count', count(*), 'new', count(*) filter (where x.k = 'new'),
             'renewal', count(*) filter (where x.k = 'renewal'), 'amount', coalesce(sum(x.amount), 0),
             'discount', coalesce(sum(x.discount), 0))
    into v_rows, v_tot from (
      select mo.at, mo.amount, mo.discount,
             case when not exists (select 1 from money o where o.membership_id = mo.membership_id and o.category = 'membership'
                                   and o.payment_id is not null and (o.at, o.id) < (mo.at, mo.id)) then 'new' else 'renewal' end as k,
             jsonb_build_object('at', mo.at, 'membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'phone', m.phone,
               'package', (select p.name from payments pay join packages p on p.id = pay.package_id where pay.id = mo.payment_id),
               'amount', mo.amount, 'discount', mo.discount, 'method', mo.method,
               'kind', case when not exists (select 1 from money o where o.membership_id = mo.membership_id and o.category = 'membership'
                                   and o.payment_id is not null and (o.at, o.id) < (mo.at, mo.id)) then 'new' else 'renewal' end,
               'by', coalesce((select s.name from staff s where s.id = mo.staff_id), 'owner')) as j
      from money mo join memberships m on m.id = mo.membership_id
      where mo.gym_id = g.id and mo.dir = 'in' and mo.category = 'membership' and mo.payment_id is not null
        and mo.at >= v_a and mo.at < v_b) x;

  elsif p_kind = 'payments' then
    select coalesce(jsonb_agg(jsonb_build_object('at', mo.at, 'name', m.name, 'member_no', m.member_no, 'category', mo.category,
             'method', mo.method, 'amount', mo.amount, 'discount', mo.discount,
             'by', coalesce((select s.name from staff s where s.id = mo.staff_id), 'owner')) order by mo.at desc), '[]'::jsonb),
           jsonb_build_object('count', count(*), 'amount', coalesce(sum(mo.amount), 0))
    into v_rows, v_tot
    from money mo left join memberships m on m.id = mo.membership_id
    where mo.gym_id = g.id and mo.dir = 'in' and mo.at >= v_a and mo.at < v_b;

  elsif p_kind = 'installments' then
    -- installments due in the range, plus any paid in the range
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'due_date', i.due_date, 'amount', i.amount,
             'paid_amount', i.paid_amount, 'left', i.amount - i.paid_amount, 'paid_at', i.paid_at,
             'name', m.name, 'phone', m.phone, 'member_no', m.member_no, 'membership_id', m.id, 'pt_sub_id', i.pt_sub_id,
             'state', case when i.paid_at is not null then 'paid' when i.due_date < v_day then 'late' else 'due' end)
             order by i.due_date, i.created_at), '[]'::jsonb),
           jsonb_build_object(
             'due', coalesce(sum(i.amount - i.paid_amount) filter (where i.paid_at is null and i.due_date >= v_day), 0),
             'late', coalesce(sum(i.amount - i.paid_amount) filter (where i.paid_at is null and i.due_date < v_day), 0),
             'collected', (select coalesce(sum(mo.amount), 0) from money mo where mo.gym_id = g.id and mo.category = 'installment'
                           and mo.at >= v_a and mo.at < v_b))
    into v_rows, v_tot
    from installments i join memberships m on m.id = i.membership_id
    where i.gym_id = g.id and i.cancelled_at is null
      and ((i.due_date between p_from and p_to) or (i.paid_at >= v_a and i.paid_at < v_b));

  elsif p_kind = 'discounts' then
    select coalesce(jsonb_agg(jsonb_build_object('at', mo.at, 'name', m.name, 'member_no', m.member_no, 'amount', mo.discount,
             'paid', mo.amount, 'category', mo.category,
             'package', coalesce((select p.name from payments pay join packages p on p.id = pay.package_id where pay.id = mo.payment_id),
                                 (select p.name from pt_subs t join packages p on p.id = t.package_id where t.id = mo.pt_sub_id)),
             'by', coalesce((select s.name from staff s where s.id = mo.staff_id), 'owner'), 'staff_id', mo.staff_id)
             order by mo.at desc), '[]'::jsonb),
           jsonb_build_object('amount', coalesce(sum(mo.discount), 0), 'count', count(*), 'by_staff', (
             select coalesce(jsonb_agg(jsonb_build_object('staff_id', sid,
                      'name', coalesce((select s.name from staff s where s.id = sid), 'owner'), 'amount', a, 'count', n)
                      order by a desc), '[]'::jsonb)
             from (select staff_id sid, sum(discount)::int a, count(*) n from money
                   where gym_id = g.id and discount > 0 and at >= v_a and at < v_b group by 1) y))
    into v_rows, v_tot
    from money mo left join memberships m on m.id = mo.membership_id
    where mo.gym_id = g.id and mo.discount > 0 and mo.at >= v_a and mo.at < v_b;

  elsif p_kind = 'refunds' then
    select coalesce(jsonb_agg(jsonb_build_object('at', mo.at, 'name', m.name, 'member_no', m.member_no, 'amount', mo.amount,
             'method', mo.method, 'reason', mo.note, 'pt_sub_id', mo.pt_sub_id,
             'by', coalesce((select s.name from staff s where s.id = mo.staff_id), 'owner')) order by mo.at desc), '[]'::jsonb),
           jsonb_build_object('amount', coalesce(sum(mo.amount), 0), 'count', count(*))
    into v_rows, v_tot
    from money mo left join memberships m on m.id = mo.membership_id
    where mo.gym_id = g.id and mo.dir = 'out' and mo.category = 'refund' and mo.at >= v_a and mo.at < v_b;

  elsif p_kind = 'inactive' then
    -- active (not expired, not frozen) members whose last check-in is 14+ days ago, or who never came
    select coalesce(jsonb_agg(x.j order by x.last_at nulls first, x.name), '[]'::jsonb), jsonb_build_object('count', count(*))
    into v_rows, v_tot from (
      select m.name, l.last_at, jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name,
               'phone', m.phone, 'package', (select p.name from packages p where p.id = m.package_id), 'ends', m.ends,
               'last_checkin', l.last_at, 'days_since', case when l.last_at is null then null else v_day - rf_cairo_day(l.last_at) end) as j
      from memberships m
      cross join lateral (select max(c.at) last_at from checkins c where c.gym_id = m.gym_id and c.membership_id = m.id) l
      where m.gym_id = g.id and m.status in ('listed', 'active') and rf_mstate(m, v_day) = 'active'
        and (l.last_at is null or rf_cairo_day(l.last_at) <= v_day - 14)) x;
    return jsonb_build_object('kind', p_kind, 'from', null, 'to', null, 'rows', v_rows, 'totals', v_tot);

  else -- guests
    select coalesce(jsonb_agg(jsonb_build_object('at', v.at, 'guest_name', v.name, 'guest_phone', v.phone,
             'member_name', m.name, 'member_no', m.member_no) order by v.at desc), '[]'::jsonb),
           jsonb_build_object('count', count(*))
    into v_rows, v_tot
    from guest_visits v join memberships m on m.id = v.membership_id
    where v.gym_id = g.id and v.at >= v_a and v.at < v_b;
  end if;
  return jsonb_build_object('kind', p_kind, 'from', p_from, 'to', p_to, 'rows', v_rows, 'totals', v_tot);
end $$;

do $$
declare
  f record;
  v_public text[] := array['gym_public'];
  v_auth text[] := array[
    -- v1
    'owner_create_gym','owner_get_gym','owner_update_gym','owner_upsert_package','owner_delete_package',
    'owner_import_members','owner_go_live','owner_home','owner_members','owner_decide_payment',
    'owner_decide_guest','owner_decide_post','owner_resolve_report','owner_scan','owner_checkin',
    'me','member_join','update_profile','member_home','member_renew','people','request_send',
    'request_respond','request_cancel','requests_list','refkas_list','refka_end','chat_list','chat_send',
    'block_user','report','feed','post_create','post_respect','post_delete',
    -- v1.1
    'owner_update_member','owner_decide_pending','owner_money',
    'staff_list','staff_upsert','staff_remove','staff_reset_device','staff_me','gym_staff_public',
    'desk_snapshot','desk_sync','close_day','desk_reset_pin','staff_clock',
    'attendance_report','attendance_today','attendance_edit',
    'workout_save','workouts_list','exercise_bests',
    'trainer_link_request','trainer_link_invite','trainer_link_respond','trainer_clients',
    'delete_my_account',
    -- v1.2
    'owner_export_members','owner_report','desk_member','pt_attend_trainer','pt_report','trainer_my_stats'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = any (v_public) then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.proname = any (v_auth) then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

revoke all on all tables in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
