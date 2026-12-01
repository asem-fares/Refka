-- Refka v1.3, part 1b: every function that used a fixed time zone or the Egyptian phone rule, re-defined to use the
-- gym's zone (gyms.timezone) and country (gyms.country). Bodies are otherwise those of 0006-0014. The desk op writer,
-- payment / guest decisions and member_join are re-defined in 0018 together with the notice hooks.

-- "active membership" of the visibility rule: linked, status active, not expired for more than 7 days
create or replace function public.rf_active(m public.memberships) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select m.id is not null and m.user_id is not null and m.status = 'active'
     and (m.ends is null or m.ends >= public.rf_today(m.gym_id) - 7)
$$;

-- ================================================================ F7: who may use social features
-- the gym's record has a gender AND the member is 18+ by the gym-confirmed birth year, else the self-declared one
create or replace function public.rf_social(m public.memberships) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select m.id is not null and m.user_id is not null and m.gender is not null
     and coalesce(m.birth_year, (select p.birth_year from public.profiles p where p.user_id = m.user_id)) is not null
     and extract(year from public.rf_today(m.gym_id))::int
         - coalesce(m.birth_year, (select p.birth_year from public.profiles p where p.user_id = m.user_id)) >= 18
$$;

create or replace function public.rf_membership_json(m public.memberships) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', m.id,
    'gym', (select public.rf_gym_brief(g) from public.gyms g where g.id = m.gym_id),
    'status', m.status, 'member_no', m.member_no,
    'package', public.rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends,
    'days_left', case when m.ends is null then null else m.ends - public.rf_today(m.gym_id) end)
$$;

-- what the check-in card shows
create or replace function public.rf_card_json(p_m uuid) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'card_code', m.card_code, 'name', m.name,
    'ends', m.ends, 'days_left', case when m.ends is null then null else m.ends - public.rf_today(m.gym_id) end,
    'state', public.rf_mstate(m, public.rf_today(m.gym_id)), 'visits_left', m.visits_left, 'guest_passes_left', m.guest_passes_left,
    'extras_left', m.extras_left, 'balance_due', m.balance_due, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until,
    'freeze_days_left', m.freeze_days_left, 'has_photo', m.photo is not null, 'package', public.rf_pkg_brief(m.package_id),
    'no_visits', coalesce((select c.no_visits from public.checkins c where c.membership_id = m.id order by c.at desc limit 1), false),
    'pt', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'staff_id', t.staff_id,
              'trainer', (select s.name from public.staff s where s.id = t.staff_id),
              'sessions_left', t.sessions_left, 'ends', t.ends)), '[]'::jsonb)
           from public.pt_subs t where t.membership_id = m.id and t.status = 'active'))
  from public.memberships m where m.id = p_m
$$;

-- price a member pays today: the offer price while the offer runs, the before_price once "until" has passed
create or replace function public.rf_pkg_price(p public.packages) returns int
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select case when p.before_price is not null and p.until is not null and p.until < public.rf_today(p.gym_id)
              then p.before_price else p.price end
$$;

create or replace function public.rf_pkg_public(p public.packages) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'months', p.months,
    'price', public.rf_pkg_price(p),
    'before_price', case when p.until is not null and p.until >= public.rf_today(p.gym_id) then p.before_price end,
    'until', case when p.before_price is not null and p.until >= public.rf_today(p.gym_id) then p.until end,
    'kind', p.kind, 'days', p.days, 'sessions', p.sessions, 'category', p.category, 'guest_passes', p.guest_passes,
    'extras', p.extras, 'freeze_days', p.freeze_days)
$$;

-- every filter except status, sort, limit, offset
drop function if exists public.rf_member_match(public.memberships, jsonb, date);
create or replace function public.rf_member_match(m public.memberships, f jsonb, p_day date, p_tz text) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select (f ->> 'package_id' is null or m.package_id = (f ->> 'package_id')::uuid)
     and (f ->> 'category' is null or exists (select 1 from public.packages p where p.id = m.package_id
                                              and lower(p.category) = lower(f ->> 'category')))
     and (f ->> 'gender' is null or m.gender = f ->> 'gender')
     and (f ->> 'expiring_days' is null or (m.ends between p_day and p_day + (f ->> 'expiring_days')::int))
     and (f ->> 'has_balance' is null or ((m.balance_due > 0) = ((f ->> 'has_balance')::boolean)))
     and (f ->> 'visited_today' is null or (exists (select 1 from public.checkins c where c.gym_id = m.gym_id
              and c.membership_id = m.id and c.at >= public.rf_tz_start(p_tz, p_day)))
              = ((f ->> 'visited_today')::boolean))
     and (f ->> 'joined_from' is null or public.rf_local_day(p_tz, m.created_at) >= (f ->> 'joined_from')::date)
     and (f ->> 'joined_to' is null or public.rf_local_day(p_tz, m.created_at) <= (f ->> 'joined_to')::date)
$$;

-- ================================================================ check-in writer (every path goes through here)
-- Raises frozen during a freeze. Writes nothing within 3 hours of another check-in (false). The first check-in of a
-- local day takes one visit when visits are counted; at 0 it is still written, flagged no_visits.
create or replace function public.rf_checkin_at(p_gym uuid, p_membership uuid, p_via text, p_at timestamptz,
  p_expired boolean, p_op uuid default null) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare m memberships; v_day date; v_same boolean; v_nov boolean := false; v_tz text;
begin
  select * into m from memberships where id = p_membership for update;
  v_tz := rf_tz(p_gym);
  v_day := rf_local_day(v_tz, p_at);
  if m.frozen_from is not null and v_day between m.frozen_from and m.frozen_until then raise exception 'frozen'; end if;
  if exists (select 1 from checkins where membership_id = p_membership
             and at > p_at - interval '3 hours' and at < p_at + interval '3 hours') then
    return false;
  end if;
  v_same := exists (select 1 from checkins where membership_id = p_membership
                    and at >= rf_tz_start(v_tz, v_day)
                    and at < rf_tz_start(v_tz, v_day + 1));
  if m.visits_left is not null and not v_same then
    if m.visits_left > 0 then
      update memberships set visits_left = visits_left - 1 where id = m.id;
    else
      v_nov := true;
    end if;
  end if;
  insert into checkins (gym_id, membership_id, at, via, expired, staff_id, by_user, op_id, no_visits)
  values (p_gym, p_membership, p_at, p_via, coalesce(p_expired, false), rf_staff_id(p_gym), auth.uid(), p_op, v_nov);
  return true;
end $$;

-- which membership of gym g shows the 6 digit code p_code in bucket p_bucket or the one before (current wins).
-- Only members who joined (only they have the app that shows a code). null if none; bad_input if two match.
create or replace function public.rf_code_member(g public.gyms, p_code text, p_bucket bigint) returns uuid
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare k1 text; k0 text; v_ids uuid[];
begin
  if p_code is null or p_code !~ '^[0-9]{6}$' then return null; end if;
  k1 := rf_day_key(g.qr_secret, rf_bucket_day(g.timezone, p_bucket * 60));
  k0 := rf_day_key(g.qr_secret, rf_bucket_day(g.timezone, (p_bucket - 1) * 60));
  select array_agg(m.id) into v_ids from memberships m
  where m.gym_id = g.id and m.user_id is not null and rf_qr2_code(rf_qr2_sig(k1, m.id, p_bucket)) = p_code;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    select array_agg(m.id) into v_ids from memberships m
    where m.gym_id = g.id and m.user_id is not null and rf_qr2_code(rf_qr2_sig(k0, m.id, p_bucket - 1)) = p_code;
  end if;
  if coalesce(array_length(v_ids, 1), 0) = 0 then return null; end if;
  if array_length(v_ids, 1) > 1 then raise exception 'bad_input'; end if;
  return v_ids[1];
end $$;

-- the desk input box: rf2/rf1 token, 6 digit rotating code, card code, member number, phone, name (exact)
create or replace function public.rf_desk_find(g public.gyms, p_q text, p_bucket bigint) returns uuid
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v text; v_parts text[]; v_id uuid; v_ids uuid[]; v_phone text;
begin
  v := btrim(coalesce(p_q, ''));
  if v = '' or char_length(v) > 120 then raise exception 'bad_input'; end if;
  v_parts := string_to_array(v, '.');
  if v_parts[1] in ('rf1', 'rf2') then
    if array_length(v_parts, 1) is distinct from 4
       or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_parts[3] !~ '^[0-9]{1,12}$' or v_parts[4] !~ '^[0-9a-f]{32}$'
       or v_parts[3]::bigint not in (p_bucket, p_bucket - 1) then
      raise exception 'bad_token';
    end if;
    v_id := v_parts[2]::uuid;
    if (v_parts[1] = 'rf1' and rf_qr_sig(g.qr_secret, v_id, v_parts[3]::bigint) <> v_parts[4])
       or (v_parts[1] = 'rf2' and rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(g.timezone, v_parts[3]::bigint * 60)), v_id,
                                             v_parts[3]::bigint) <> v_parts[4]) then
      raise exception 'bad_token';
    end if;
    if not exists (select 1 from memberships where id = v_id and gym_id = g.id) then raise exception 'bad_token'; end if;
    return v_id;
  end if;
  if v ~ '^[0-9]{6}$' then
    v_id := rf_code_member(g, v, p_bucket);
    if v_id is not null then return v_id; end if;
  end if;
  select id into v_id from memberships where gym_id = g.id and card_code is not null and lower(card_code) = lower(v);
  if v_id is not null then return v_id; end if;
  if v ~ '^#?[0-9]{1,7}$' then
    select id into v_id from memberships where gym_id = g.id and member_no = replace(v, '#', '')::int;
    if v_id is not null then return v_id; end if;
  end if;
  v_phone := rf_phone(v, g.country);
  if v_phone is not null then
    select id into v_id from memberships where gym_id = g.id and phone = v_phone;
    if v_id is not null then return v_id; end if;
  end if;
  select array_agg(id) into v_ids from memberships where gym_id = g.id and lower(name) = lower(rf_line(v));
  if coalesce(array_length(v_ids, 1), 0) = 1 then return v_ids[1]; end if;
  if coalesce(array_length(v_ids, 1), 0) > 1 then raise exception 'dup'; end if;
  raise exception 'not_found';
end $$;

-- per trainer over [p_from, p_to]: subs sold, sessions done, revenue (PT money in minus PT refunds in the range),
-- commission = sum over subs sold in the range of paid * pct / 100 (rounded down per sub)
create or replace function public.rf_pt_stats(p_gym uuid, p_staff uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  with r as (select public.rf_day_start(p_gym, p_from) a, public.rf_day_start(p_gym, p_to + 1) b)
  select jsonb_build_object('staff_id', s.id, 'name', s.name,
    'subs_sold', (select count(*) from public.pt_subs t, r where t.staff_id = s.id and t.created_at >= r.a and t.created_at < r.b),
    'sessions_done', (select count(*) from public.pt_sessions x, r where x.staff_id = s.id and x.at >= r.a and x.at < r.b),
    'revenue', (select coalesce(sum(case when mo.dir = 'in' then mo.amount else -mo.amount end), 0)
                from public.money mo join public.pt_subs t on t.id = mo.pt_sub_id, r
                where t.staff_id = s.id and mo.at >= r.a and mo.at < r.b),
    'commission', (select coalesce(sum(floor(t.paid * coalesce(t.commission_pct, 0) / 100.0)), 0)::int
                   from public.pt_subs t, r where t.staff_id = s.id and t.created_at >= r.a and t.created_at < r.b),
    'active_subs', (select count(*) from public.pt_subs t where t.staff_id = s.id and t.status = 'active' and t.ends >= public.rf_today(p_gym)),
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'member_no', m.member_no, 'name', m.name,
               'package', public.rf_pkg_brief(t.package_id), 'sessions_total', t.sessions_total, 'sessions_left', t.sessions_left,
               'starts', t.starts, 'ends', t.ends, 'paid', t.paid, 'commission_pct', t.commission_pct, 'status', t.status)
               order by t.created_at), '[]'::jsonb)
             from public.pt_subs t join public.memberships m on m.id = t.membership_id, r
             where t.staff_id = s.id and ((t.created_at >= r.a and t.created_at < r.b) or t.status = 'active')))
  from public.staff s where s.id = p_staff and s.gym_id = p_gym
$$;

-- per staff over [p_from, p_to] (gym-local dates): days worked, minutes, late arrivals (more than 10 minutes after the
-- shift start; the minutes count from the start), early leaves (more than 10 minutes before the shift end),
-- absences (shift days already over without any clock-in), open sessions (in without out), flags.
create or replace function public.attendance_report(p_gym text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; s staff; d date; v_out jsonb := '[]'::jsonb;
  v_first timestamptz; v_last timestamptz; v_min numeric; v_open int; v_ws timestamptz; v_we timestamptz;
  v_days int; v_total numeric; v_late jsonb; v_early jsonb; v_abs jsonb; v_opent int; v_a timestamptz; v_b timestamptz;
begin
  g := rf_gym_for(p_gym, 'attendance');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then raise exception 'bad_input'; end if;
  v_a := rf_tz_start(g.timezone, p_from);
  v_b := rf_tz_start(g.timezone, p_to + 1);
  for s in select * from staff x where x.gym_id = g.id
             and (x.active or exists (select 1 from attendance a where a.staff_id = x.id and a.at >= v_a and a.at < v_b))
           order by x.name, x.id loop
    v_days := 0; v_total := 0; v_late := '[]'; v_early := '[]'; v_abs := '[]'; v_opent := 0;
    for d in select generate_series(p_from, p_to, interval '1 day')::date loop
      select min(z.in_at), max(z.out_at), coalesce(sum(extract(epoch from z.out_at - z.in_at)) / 60, 0),
             count(*) filter (where z.out_at is null)
      into v_first, v_last, v_min, v_open
      from (
        select y.at as in_at, case when y.nk = 'out' then y.nat end as out_at
        from (select a.kind, a.at, lead(a.kind) over w as nk, lead(a.at) over w as nat
              from attendance a
              where a.staff_id = s.id and a.at >= v_a - interval '1 day' and a.at < v_b + interval '1 day'
              window w as (order by a.at, a.created_at)) y
        where y.kind = 'in' and rf_local_day(g.timezone, y.at) = d
      ) z;
      select w.w_start, w.w_end into v_ws, v_we from rf_shift_window(s.shift, d, g.timezone) w;
      if v_first is not null then
        v_days := v_days + 1;
        v_total := v_total + v_min;
        v_opent := v_opent + v_open;
        if v_ws is not null and v_first > v_ws + interval '10 minutes' then
          v_late := v_late || jsonb_build_object('day', d, 'minutes', floor(extract(epoch from v_first - v_ws) / 60)::int,
                                                 'at', v_first);
        end if;
        if v_we is not null and v_open = 0 and v_last is not null and v_last < v_we - interval '10 minutes' then
          v_early := v_early || jsonb_build_object('day', d, 'minutes', floor(extract(epoch from v_we - v_last) / 60)::int,
                                                   'at', v_last);
        end if;
      elsif v_ws is not null and v_we < now() then
        v_abs := v_abs || to_jsonb(d);
      end if;
    end loop;
    v_out := v_out || jsonb_build_object(
      'staff_id', s.id, 'name', s.name, 'role_key', s.role_key, 'role_label', s.role_label, 'active', s.active,
      'needs_login', s.needs_login, 'shift', s.shift,
      'days_worked', v_days, 'total_minutes', round(v_total)::int, 'total_hours', round(v_total / 60, 1),
      'late', v_late, 'late_count', jsonb_array_length(v_late),
      'late_minutes', (select coalesce(sum((e ->> 'minutes')::int), 0) from jsonb_array_elements(v_late) e),
      'early', v_early, 'early_count', jsonb_array_length(v_early),
      'absences', v_abs, 'absence_count', jsonb_array_length(v_abs), 'open_sessions', v_opent,
      'flags', (select coalesce(jsonb_object_agg(f, n), '{}'::jsonb) from (
                  select f, count(*) n from attendance a cross join unnest(a.flags) f
                  where a.staff_id = s.id and a.at >= v_a and a.at < v_b group by f) x),
      'flagged', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'at', a.at, 'via', a.via,
                    'flags', to_jsonb(a.flags), 'note', a.note) order by a.at), '[]'::jsonb)
                  from attendance a where a.staff_id = s.id and a.at >= v_a and a.at < v_b and a.flags <> '{}'),
      'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'at', a.at, 'via', a.via,
                    'flags', to_jsonb(a.flags)) order by a.at), '[]'::jsonb)
               from attendance a where a.staff_id = s.id and a.at >= v_a and a.at < v_b));
  end loop;
  return jsonb_build_object('from', p_from, 'to', p_to, 'grace_minutes', 10, 'staff', v_out);
end $$;

create or replace function public.attendance_today(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_gym_for(p_gym, 'attendance,desk,staff');
  return (select coalesce(jsonb_agg(x.j order by x.in_now desc, x.name), '[]'::jsonb) from (
    select s.name, coalesce(l.kind = 'in', false) as in_now,
      jsonb_build_object('staff_id', s.id, 'name', s.name, 'role_key', s.role_key, 'role_label', s.role_label,
        'role_label_ar', s.role_label_ar, 'needs_login', s.needs_login,
        'in_now', coalesce(l.kind = 'in', false),
        'since', case when l.kind = 'in' then l.at end,
        'last', case when l.id is null then null else
                  jsonb_build_object('kind', l.kind, 'at', l.at, 'via', l.via, 'flags', to_jsonb(l.flags)) end,
        'shift_today', (select jsonb_build_object('start', w.w_start, 'end', w.w_end) from rf_shift_window(s.shift, rf_today(g.id), g.timezone) w
                        where w.w_start is not null)) as j
    from staff s
    left join lateral (select a.* from attendance a where a.staff_id = s.id and a.at > now() - interval '16 hours'
                       order by a.at desc, a.created_at desc limit 1) l on true
    where s.gym_id = g.id and s.active) x);
end $$;

-- the member sheet at the desk (online): photo, PT, installments, history
create or replace function public.desk_member(p_gym text, p_membership_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships;
begin
  g := rf_gym_for(p_gym, 'desk');
  select * into m from memberships where id = p_membership_id and gym_id = g.id;
  if not found then raise exception 'not_found'; end if;
  return rf_member_row(m, rf_today(g.id)) || jsonb_build_object(
    'photo', m.photo,
    'pt_subs', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'staff_id', t.staff_id,
                  'trainer', (select s.name from staff s where s.id = t.staff_id), 'package', rf_pkg_brief(t.package_id),
                  'sessions_total', t.sessions_total, 'sessions_left', t.sessions_left, 'starts', t.starts, 'ends', t.ends,
                  'price', t.price, 'discount', t.discount, 'paid', t.paid, 'status', t.status) order by t.created_at desc), '[]'::jsonb)
                from pt_subs t where t.membership_id = m.id),
    'installments', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'amount', i.amount, 'paid_amount', i.paid_amount,
                  'left', i.amount - i.paid_amount, 'due_date', i.due_date, 'paid_at', i.paid_at, 'pt_sub_id', i.pt_sub_id,
                  'source', i.source) order by i.due_date), '[]'::jsonb)
                from installments i where i.membership_id = m.id and i.cancelled_at is null),
    'checkins', (select coalesce(jsonb_agg(jsonb_build_object('at', c.at, 'via', c.via, 'expired', c.expired,
                  'no_visits', c.no_visits) order by c.at desc), '[]'::jsonb)
                from (select * from checkins where membership_id = m.id order by at desc limit 30) c),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'amount', p.amount, 'discount', p.discount,
                  'method', p.method, 'status', p.status, 'package', rf_pkg_brief(p.package_id), 'at', p.created_at)
                  order by p.created_at desc), '[]'::jsonb)
                from (select * from payments where membership_id = m.id order by created_at desc limit 30) p),
    'guest_visits', (select coalesce(jsonb_agg(jsonb_build_object('name', v.name, 'at', v.at) order by v.at desc), '[]'::jsonb)
                from (select * from guest_visits where membership_id = m.id order by at desc limit 30) v));
end $$;

-- ================================================================ snapshot v1.2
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

-- ================================================================ member home v1.2 (own photo, counters, freeze, PT)
create or replace function public.member_home(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid; g gyms; m memberships; v_qr jsonb; v_bucket bigint; v_gender text; v_here int; v_token text;
  v_social boolean; v_reason text;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  select * into m from memberships where gym_id = g.id and user_id = v_uid;
  if not found then raise exception 'not_member'; end if;

  if m.status = 'active' and (m.ends is null or m.ends >= rf_today(g.id)) then
    v_bucket := rf_bucket60();
    v_token := rf_qr2_token(g.qr_secret, g.timezone, m.id, v_bucket);
    v_qr := jsonb_build_object(
      'token', v_token,
      'code', rf_qr2_code(split_part(v_token, '.', 4)),
      'exp', (v_bucket + 1) * 60,
      'exp_at', to_timestamp((v_bucket + 1) * 60),
      'ttl', greatest(1, ((v_bucket + 1) * 60 - floor(extract(epoch from clock_timestamp())))::int));
  end if;

  v_social := rf_active(m) and rf_social(m);
  if not v_social and rf_active(m) then v_reason := case when m.gender is null then 'gender' else 'age' end; end if;

  if rf_active(m) then
    select coalesce(m.gender, p.gender) into v_gender from profiles p where p.user_id = v_uid;
    select count(distinct c.membership_id) into v_here
    from checkins c join memberships x on x.id = c.membership_id
    where c.gym_id = g.id and c.at > now() - interval '2 hours'
      and ( x.user_id = v_uid
            or (x.user_id is not null and can_see(v_uid, x.user_id, g.id))
            or (x.user_id is null and x.gender is not distinct from v_gender) );
  else
    v_here := 0;
  end if;

  return jsonb_build_object(
    'gym', rf_gym_brief(g) || rf_gym_region(g) || jsonb_build_object('settings', g.settings - 'notices', 'pay', g.pay,
             'status', g.status, 'packages', rf_packages_public(g.id)),
    'membership', jsonb_build_object('id', m.id, 'member_no', m.member_no, 'status', m.status,
             'pending', m.status = 'pending', 'package', rf_pkg_brief(m.package_id),
             'starts', m.starts, 'ends', m.ends,
             'days_left', case when m.ends is null then null else m.ends - rf_today(g.id) end,
             'state', rf_mstate(m, rf_today(g.id)), 'card_code', m.card_code, 'photo', m.photo,
             'visits_left', m.visits_left, 'guest_passes_left', m.guest_passes_left, 'extras_left', m.extras_left,
             'balance_due', m.balance_due, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until,
             'freeze_days_left', m.freeze_days_left),
    'qr', v_qr,
    'social', v_social,
    'social_reason', v_reason,
    'here_now', v_here,
    'week_checkins', (select count(*) from checkins c where c.membership_id = m.id and c.at > now() - interval '7 days'),
    'pending_payment', exists (select 1 from payments pay where pay.membership_id = m.id and pay.status = 'pending'),
    'pt_subs', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'trainer', s.name, 'staff_id', s.id,
                  'sessions_total', t.sessions_total, 'sessions_left', t.sessions_left, 'starts', t.starts, 'ends', t.ends,
                  'status', t.status) order by t.created_at desc), '[]'::jsonb)
                from pt_subs t join staff s on s.id = t.staff_id
                where t.membership_id = m.id and t.status <> 'cancelled'),
    'trainer_links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'staff_id', s.id, 'name', s.name,
                        'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'avatar', s.avatar,
                        'status', l.status, 'initiated_by', l.initiated_by,
                        'to_answer', l.status = 'pending' and l.initiated_by = 'staff', 'since', l.decided_at)
                        order by l.created_at desc), '[]'::jsonb)
                      from trainer_links l join staff s on s.id = l.staff_id
                      where l.gym_id = g.id and l.user_id = v_uid and l.status <> 'ended'));
end $$;

create or replace function public.owner_checkin(p_membership_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; v_written boolean;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'desk');
  select * into m from memberships where id = p_membership_id and gym_id = g.id for update;
  if not found then raise exception 'not_found'; end if;
  if m.status in ('guest', 'pending') then raise exception 'not_member'; end if;
  if m.ends is not null and m.ends < rf_today(g.id) then raise exception 'expired'; end if;
  v_written := rf_checkin_at(g.id, m.id, 'desk', clock_timestamp(), false);
  if v_written then perform rf_audit(g.id, 'checkin', m.id::text, jsonb_build_object('via', 'desk')); end if;
  return jsonb_build_object('ok', true, 'already', not v_written);
end $$;

-- rows for a CSV / Excel download (perm members). Flat values only; sort/limit/offset are ignored (all rows).
create or replace function public.owner_export_members(p_gym text, p_filter jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; f jsonb; v_day date; v_rows jsonb;
begin
  g := rf_gym_for(p_gym, 'members');
  f := rf_filter_clean(p_filter);
  v_day := rf_today(g.id);
  select coalesce(jsonb_agg(jsonb_build_object('member_no', m.member_no, 'card_code', m.card_code, 'name', m.name,
           'phone', m.phone, 'gender', m.gender, 'package', p.name, 'category', p.category, 'starts', m.starts, 'ends', m.ends,
           'status', rf_mstate(m, v_day), 'joined', m.user_id is not null, 'visits_left', m.visits_left,
           'balance_due', m.balance_due,
           'last_checkin', m.last_checkin_at)
           order by m.member_no), '[]'::jsonb)
  into v_rows
  from memberships m left join packages p on p.id = m.package_id
  where m.gym_id = g.id and rf_member_match(m, f, v_day, g.timezone) and rf_mstate_in(m, f -> 'status', v_day);
  perform rf_audit(g.id, 'members_export', null, jsonb_build_object('rows', jsonb_array_length(v_rows), 'filter', f));
  return jsonb_build_object('columns', jsonb_build_array('member_no', 'card_code', 'name', 'phone', 'gender', 'package',
           'category', 'starts', 'ends', 'status', 'joined', 'visits_left', 'balance_due', 'last_checkin'),
           'rows', v_rows, 'count', jsonb_array_length(v_rows));
end $$;

create or replace function public.owner_home(p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_perms jsonb; v_needs jsonb; v_stats jsonb; v_money jsonb := null; v_month jsonb := null;
  v_prev jsonb := null; v_pay boolean; v_mem boolean; v_mod boolean; v_staff boolean; v_day date; v_start timestamptz; v_m0 timestamptz;
begin
  g := rf_gym_for(p_gym, 'any');
  v_perms := rf_perms(g.id);
  v_pay := rf_perm_ok(v_perms, 'desk,money');
  v_mem := rf_perm_ok(v_perms, 'desk,members');
  v_mod := rf_perm_ok(v_perms, 'members');
  v_staff := rf_perm_ok(v_perms, 'staff');
  v_day := rf_today(g.id);
  v_start := rf_tz_start(g.timezone, v_day);
  v_m0 := rf_tz_start(g.timezone, date_trunc('month', v_day::timestamp)::date);

  select coalesce(jsonb_agg(n.j order by n.at), '[]'::jsonb) into v_needs from (
    select x.at, x.j from (
      select pay.created_at as at, jsonb_build_object('k', 'pay', 'id', pay.id, 'at', pay.created_at, 'name', m.name,
               'phone', m.phone, 'membership_id', m.id, 'member_no', m.member_no, 'amount', pay.amount,
               'method', pay.method, 'ref', pay.ref,
               'package', rf_pkg_brief(pay.package_id), 'ends', m.ends, 'member_status', m.status) as j
      from payments pay join memberships m on m.id = pay.membership_id
      where v_pay and pay.gym_id = g.id and pay.status = 'pending'
      union all
      select m.created_at, jsonb_build_object('k', 'guest', 'id', m.id, 'at', m.created_at, 'name', m.name,
               'phone', m.phone, 'gender', m.gender, 'member_no', m.member_no)
      from memberships m where v_mem and m.gym_id = g.id and m.status = 'guest'
      union all
      select coalesce(m.claimed_at, m.created_at), jsonb_build_object('k', 'pending', 'id', m.id,
               'at', coalesce(m.claimed_at, m.created_at), 'name', m.name, 'phone', m.phone, 'gender', m.gender,
               'member_no', m.member_no,
               'claimed_name', (select p.name from profiles p where p.user_id = m.user_id),
               'claimed_gender', (select p.gender from profiles p where p.user_id = m.user_id))
      from memberships m where v_mem and m.gym_id = g.id and m.status = 'pending'
      union all
      select r.at, jsonb_build_object('k', 'report', 'id', r.id, 'at', r.at,
               'name', (select p.name from profiles p where p.user_id = r.by_user),
               'reason', r.reason,
               'about', case when r.about_user is null then null else
                   jsonb_build_object('user_id', r.about_user,
                     'name', (select p.name from profiles p where p.user_id = r.about_user)) end,
               'post', (select jsonb_build_object('id', po.id, 'body', po.body, 'img', po.img, 'status', po.status, 'at', po.at)
                        from posts po where po.id = r.about_post))
      from reports r where v_mod and r.gym_id = g.id and r.status = 'open'
      union all
      select po.at, jsonb_build_object('k', 'post', 'id', po.id, 'at', po.at, 'name', p.name,
               'body', po.body, 'img', po.img)
      from posts po join profiles p on p.user_id = po.by_user
      where v_mod and po.gym_id = g.id and po.status = 'pending' and p.vis = 'all'
      union all
      select s.new_device_at, jsonb_build_object('k', 'new_device', 'id', s.id, 'at', s.new_device_at, 'name', s.name,
               'role_label', s.role_label, 'role_key', s.role_key)
      from staff s where v_staff and s.gym_id = g.id and s.active and s.new_device_id is not null
      union all
      -- installments due today or late
      select rf_tz_start(g.timezone, i.due_date), jsonb_build_object('k', 'installment_due', 'id', i.id,
               'at', i.due_date, 'due_date', i.due_date, 'late_days', v_day - i.due_date,
               'amount', i.amount - i.paid_amount, 'membership_id', m.id, 'member_no', m.member_no, 'name', m.name,
               'phone', m.phone, 'pt_sub_id', i.pt_sub_id)
      from installments i join memberships m on m.id = i.membership_id
      where v_pay and i.gym_id = g.id and i.paid_at is null and i.cancelled_at is null and i.due_date <= v_day
    ) x order by x.at limit 300
  ) n;

  select jsonb_build_object(
    'members', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active', 'pending')),
    'total', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active', 'pending')),
    'active', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active')
               and rf_mstate(m, v_day) = 'active'),
    'expired', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active')
                and rf_mstate(m, v_day) = 'expired'),
    'frozen', (select count(*) from memberships m where m.gym_id = g.id and rf_mstate(m, v_day) = 'frozen'),
    'male', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active', 'pending') and m.gender = 'm'),
    'female', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active', 'pending') and m.gender = 'f'),
    'balance_due_total', (select coalesce(sum(m.balance_due), 0) from memberships m where m.gym_id = g.id),
    'pt_active', (select count(*) from pt_subs t where t.gym_id = g.id and t.status = 'active' and t.ends >= v_day),
    'active_now', (select count(distinct c.membership_id) from checkins c
                   where c.gym_id = g.id and c.at > now() - interval '2 hours'),
    'checkins_today', (select count(*) from checkins c where c.gym_id = g.id and c.at >= v_start),
    'expiring_7d', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active')
                    and m.ends between v_day and v_day + 7),
    'refkas', (select count(*) from refkas r where r.gym_id = g.id and r.ended_at is null),
    'trained_expired_today', (select count(*) from checkins c where c.gym_id = g.id and c.expired and c.at >= v_start),
    'guests_today', (select count(*) from guest_visits v where v.gym_id = g.id and v.at >= v_start),
    'staff_in', (select count(*) from staff s where s.gym_id = g.id and s.active
                 and (select a.kind from attendance a where a.staff_id = s.id and a.at > now() - interval '16 hours'
                      order by a.at desc limit 1) = 'in')
  ) into v_stats;

  -- check-ins per local hour today, and the same weekday last week up to this hour
  v_stats := v_stats || jsonb_build_object(
    'checkins_hourly', (select jsonb_agg(coalesce(c.n, 0) order by h.h) from generate_series(0, 23) h(h)
                        left join (select extract(hour from at at time zone g.timezone)::int hr, count(*)::int n
                                   from checkins where gym_id = g.id and at >= v_start group by 1) c on c.hr = h.h),
    'checkins_prev', (select count(*) from checkins where gym_id = g.id
                      and at >= v_start - interval '7 days' and at < now() - interval '7 days'));

  if rf_perm_ok(v_perms, 'money') then
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0))
    into v_prev from money
    where gym_id = g.id
      and at >= rf_tz_start(g.timezone, (date_trunc('month', v_day::timestamp) - interval '1 month')::date)
      and rf_local_day(g.timezone, at) <= least((date_trunc('month', v_day::timestamp) - interval '1 day')::date,
                                    (date_trunc('month', v_day::timestamp) - interval '1 month')::date
                                      + (extract(day from v_day)::int - 1));
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0),
                              'discounts', coalesce(sum(discount), 0))
    into v_money from money where gym_id = g.id and at >= v_start;
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0),
                              'discounts', coalesce(sum(discount), 0))
    into v_month from money
    where gym_id = g.id and at >= v_m0;
  end if;

  return jsonb_build_object('gym', rf_gym_json(g), 'needs', v_needs, 'stats', v_stats,
    'money_today', v_money, 'money_month', v_month, 'money_prev_month', v_prev, 'perms', v_perms,
    'is_owner', rf_is_owner(g.id));
end $$;

-- ================================================================ import from Smart Manager (v1.2)
-- rows: {phone, name, gender?, package_id? | package_name?, starts?, ends?, birth_year?, card_code?, visits_left?,
--        balance_due?, notes?}. Matched by phone, then by card_code (update), so re-importing the same file is safe.
-- p_create_packages: unknown package names become inactive placeholder packages (else row error unknown_package).
-- A row may have no phone when it has a card_code (listed only; it checks in by card and cannot join the app yet).
-- Row error codes: bad_row, bad_phone, bad_name, bad_gender, bad_package, unknown_package, bad_date, bad_year,
-- bad_card, card_taken, card_conflict, bad_visits, bad_balance, bad_notes.
create or replace function public.owner_import_members(p_rows jsonb, p_gym text default null, p_create_packages boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; r jsonb; i int := -1; v_create boolean;
  v_added int := 0; v_updated int := 0; v_errors jsonb := '[]'::jsonb; v_created jsonb := '[]'::jsonb;
  v_phone text; v_name text; v_gender text; v_pkg packages; v_pkg_id uuid; v_starts date; v_ends date; v_year int;
  v_card text; v_visits int; v_bal int; v_notes text; v_pname text;
  m memberships; mc memberships; v_code text; v_cur int; v_new boolean;
begin
  g := rf_gym_for(p_gym, 'members');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'limit'; end if;
  v_create := coalesce(p_create_packages, false);
  v_cur := extract(year from rf_today(g.id))::int;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_code := null; v_pkg_id := null; v_pkg := null; v_starts := null; v_ends := null; v_gender := null; v_year := null;
    v_card := null; v_visits := null; v_bal := null; v_notes := null; m := null; mc := null;
    if jsonb_typeof(r) <> 'object' then
      v_code := 'bad_row';
    else
      v_phone := rf_phone(r ->> 'phone', g.country);
      v_name := rf_line(r ->> 'name');
      if v_phone is null and (coalesce(btrim(r ->> 'phone'), '') <> '' or coalesce(btrim(r ->> 'card_code'), '') = '') then
        v_code := 'bad_phone';                      -- a bad phone, or neither phone nor card code
      elsif v_name is null or char_length(v_name) not between 2 and 60 then v_code := 'bad_name';
      end if;
      if v_code is null and coalesce(btrim(r ->> 'gender'), '') <> '' then
        v_gender := rf_gender(r ->> 'gender');
        if v_gender is null then v_code := 'bad_gender'; end if;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'package_id'), '') <> '' then
        begin
          select * into v_pkg from packages where id = (r ->> 'package_id')::uuid and gym_id = g.id and deleted_at is null;
          if found then v_pkg_id := v_pkg.id; else v_code := 'bad_package'; end if;
        exception when others then v_code := 'bad_package';
        end;
      elsif v_code is null and coalesce(btrim(r ->> 'package_name'), '') <> '' then
        v_pname := rf_line(r ->> 'package_name');
        if char_length(v_pname) > 60 then v_code := 'bad_package';
        else
          select * into v_pkg from packages where gym_id = g.id and deleted_at is null and lower(name) = lower(v_pname)
          order by active desc, sort, created_at limit 1;
          if found then v_pkg_id := v_pkg.id;
          elsif v_create then
            insert into packages (gym_id, name, months, price, active, category, sort)
            values (g.id, v_pname, 1, 1, false, 'imported', 999) returning * into v_pkg;
            v_pkg_id := v_pkg.id;
            v_created := v_created || to_jsonb(v_pname);
          else v_code := 'unknown_package';
          end if;
        end if;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'birth_year'), '') <> '' then
        begin
          v_year := (r ->> 'birth_year')::int;
          if v_year not between v_cur - 100 and v_cur - 3 then v_code := 'bad_year'; end if;
        exception when others then v_code := 'bad_year';
        end;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'card_code'), '') <> '' then
        v_card := btrim(r ->> 'card_code');
        if v_card !~ '^[A-Za-z0-9_-]{1,32}$' then v_code := 'bad_card'; end if;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'visits_left'), '') <> '' then
        if (r ->> 'visits_left') !~ '^\s*[0-9]{1,4}\s*$' then v_code := 'bad_visits'; else v_visits := btrim(r ->> 'visits_left')::int; end if;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'balance_due'), '') <> '' then
        if (r ->> 'balance_due') !~ '^\s*[0-9]{1,8}\s*$' then v_code := 'bad_balance'; else v_bal := btrim(r ->> 'balance_due')::int; end if;
      end if;
      if v_code is null and r ? 'notes' then
        v_notes := rf_line(r ->> 'notes');
        if v_notes is not null and char_length(v_notes) > 500 then v_code := 'bad_notes'; end if;
      end if;
      if v_code is null then
        begin
          v_starts := rf_date(r ->> 'starts');
          v_ends := rf_date(r ->> 'ends');
          if v_starts is not null and v_ends is not null and v_ends < v_starts then v_code := 'bad_date'; end if;
          if v_starts is not null and v_ends is null and v_pkg_id is not null then v_ends := rf_pkg_ends(v_pkg, v_starts); end if;
        exception when others then v_code := 'bad_date';
        end;
      end if;
      if v_code is null then
        if v_phone is not null then
          select * into m from memberships where gym_id = g.id and phone = v_phone for update;
        end if;
        if v_card is not null then
          select * into mc from memberships where gym_id = g.id and lower(card_code) = lower(v_card) for update;
          if m.id is not null and mc.id is not null and mc.id <> m.id then v_code := 'card_taken';
          elsif m.id is null and mc.id is not null then
            -- the card is known under another (or no) phone: the phone changed in the old system
            if mc.user_id is not null and v_phone is not null and v_phone is distinct from mc.phone then v_code := 'card_conflict';
            else m := mc; end if;
          end if;
        end if;
      end if;
    end if;

    if v_code is not null then
      v_errors := v_errors || jsonb_build_object('row', i, 'code', v_code);
      continue;
    end if;

    v_new := m.id is null;
    if not v_new then
      update memberships set
        phone = coalesce(v_phone, phone),
        name = v_name,
        gender = coalesce(v_gender, gender),
        birth_year = coalesce(v_year, birth_year),
        package_id = coalesce(v_pkg_id, package_id),
        starts = coalesce(v_starts, starts),
        ends = coalesce(v_ends, ends),
        card_code = coalesce(v_card, card_code),
        visits_left = case when v_visits is not null then v_visits else visits_left end,
        notes = case when r ? 'notes' then v_notes else notes end,
        status = case when status = 'guest' then 'active' else status end
      where id = m.id returning * into m;
      v_updated := v_updated + 1;
    else
      insert into memberships (gym_id, phone, name, gender, birth_year, package_id, starts, ends, status, card_code,
                               visits_left, guest_passes_left, freeze_days_left, extras_left, notes)
      values (g.id, v_phone, v_name, v_gender, v_year, v_pkg_id, v_starts, v_ends, 'listed', v_card,
              coalesce(v_visits, case when v_pkg.kind = 'membership' then v_pkg.sessions end),
              coalesce(v_pkg.guest_passes, 0), coalesce(v_pkg.freeze_days, 0), coalesce(v_pkg.extras, '{}'::jsonb), v_notes)
      returning * into m;
      v_added := v_added + 1;
    end if;
    if v_bal is not null then
      -- the old system's balance replaces what an earlier import said (sales made here are kept)
      update installments set cancelled_at = now()
      where membership_id = m.id and source = 'import' and paid_at is null and cancelled_at is null;
      if v_bal > 0 then
        insert into installments (gym_id, membership_id, amount, due_date, source, staff_id)
        values (g.id, m.id, v_bal, rf_today(g.id), 'import', rf_staff_id(g.id));
      end if;
      perform rf_balance_refresh(m.id);
    end if;
  end loop;

  perform rf_audit(g.id, 'members_import', null, jsonb_build_object('added', v_added, 'updated', v_updated,
                   'errors', jsonb_array_length(v_errors), 'created_packages', v_created));
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'errors', v_errors, 'created_packages', v_created);
end $$;

-- v1.2: p_filter (+). Without p_filter the result is the v1 array (all rows, by name); with it
-- {rows, total, counts} where counts ignore the status filter (all other filters and p_q apply).
create or replace function public.owner_members(p_q text default '', p_gym text default null, p_filter jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_q text; v_digits text; v_no int; f jsonb; v_day date; v_sort text; v_limit int; v_offset int;
  v_rows jsonb; v_total int; v_counts jsonb; v_st jsonb; v_match boolean; v_start timestamptz;
begin
  g := rf_gym_for(p_gym, 'members,desk');
  f := rf_filter_clean(p_filter);
  v_day := rf_today(g.id);
  v_start := rf_tz_start(g.timezone, v_day);
  v_q := lower(coalesce(rf_line(left(p_q, 80)), ''));
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  if v_q ~ '^#?[0-9]{1,7}$' then v_no := regexp_replace(v_q, '[^0-9]', '', 'g')::int; end if;
  if v_digits ~ '^0[0-9]' then v_digits := substr(v_digits, 2); end if;
  if p_filter is null then
    -- v1 form: every row, by name. One pass with the packages joined (no per-row function calls).
    return (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'member_no', m.member_no, 'card_code', m.card_code,
              'name', m.name, 'phone', m.phone, 'gender', m.gender, 'birth_year', m.birth_year, 'status', m.status,
              'state', case when m.status in ('pending', 'guest') then m.status
                            when m.frozen_from is not null and v_day between m.frozen_from and m.frozen_until then 'frozen'
                            when m.ends is not null and m.ends < v_day then 'expired' else 'active' end,
              'package', case when p.id is null then null else jsonb_build_object('id', p.id, 'name', p.name, 'name_ar', p.name_ar,
                            'months', p.months, 'kind', p.kind, 'days', p.days, 'sessions', p.sessions, 'category', p.category) end,
              'starts', m.starts, 'ends', m.ends, 'joined', m.user_id is not null, 'visits_left', m.visits_left,
              'guest_passes_left', m.guest_passes_left, 'extras_left', m.extras_left, 'balance_due', m.balance_due,
              'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until, 'freeze_days_left', m.freeze_days_left,
              'has_photo', m.photo is not null, 'notes', m.notes,
              'claimed_name', case when m.status = 'pending' then (select pr.name from profiles pr where pr.user_id = m.user_id) end,
              'last_checkin', m.last_checkin_at) order by m.name, m.id), '[]'::jsonb)
            from (select * from memberships x
                  where x.gym_id = g.id and (v_q = '' or rf_member_q(x, v_q, v_digits, v_no))
                  order by x.name, x.id limit 5000) m
            left join packages p on p.id = m.package_id);
  end if;
  v_sort := coalesce(f ->> 'sort', 'name');
  v_limit := coalesce((f ->> 'limit')::int, 300);
  v_offset := coalesce((f ->> 'offset')::int, 0);
  v_st := f -> 'status';
  -- the row filters run only when one is given; the derived state is computed once per row
  v_match := (f - 'status' - 'sort' - 'limit' - 'offset') <> '{}'::jsonb;
  with base as materialized (
    select m as mr, m.id, m.name, m.ends, m.member_no, m.status, m.gender, m.balance_due, m.last_checkin_at as last_at,
           case when m.status in ('pending', 'guest') then m.status
                when m.frozen_from is not null and v_day between m.frozen_from and m.frozen_until then 'frozen'
                when m.ends is not null and m.ends < v_day then 'expired' else 'active' end as st
    from memberships m
    where m.gym_id = g.id and (v_q = '' or rf_member_q(m, v_q, v_digits, v_no))
      and (not v_match or rf_member_match(m, f, v_day, g.timezone))
  ), hit as (
    select * from base b
    where v_st is null or v_st ? b.st or (v_st ? 'listed' and b.status = 'listed')
       or (v_st ? 'soon' and b.st = 'active' and b.ends between v_day and v_day + 7)
  )
  select (select count(*) from hit),
         (select coalesce(jsonb_agg(rf_member_row(x.mr, v_day) order by x.rn), '[]'::jsonb) from (
            select h.mr, row_number() over (order by
                     case when v_sort = 'ends' then h.ends end nulls last,
                     case when v_sort = 'last' then h.last_at end desc nulls last,
                     case when v_sort = 'member_no' then h.member_no end,
                     lower(h.name), h.id) as rn
            from hit h
            order by rn
            limit v_limit offset v_offset) x),
         (select jsonb_build_object('all', count(*),
            'active', count(*) filter (where b.st = 'active'),
            'expired', count(*) filter (where b.st = 'expired'),
            'frozen', count(*) filter (where b.st = 'frozen'),
            'soon', count(*) filter (where b.st = 'active' and b.ends between v_day and v_day + 7),
            'pending', count(*) filter (where b.status = 'pending'),
            'guest', count(*) filter (where b.status = 'guest'),
            'listed', count(*) filter (where b.status = 'listed'),
            'visited_today', count(*) filter (where b.last_at >= v_start),
            'has_balance', count(*) filter (where b.balance_due > 0),
            'male', count(*) filter (where b.gender = 'm'),
            'female', count(*) filter (where b.gender = 'f'),
            'balance_due', coalesce(sum(b.balance_due), 0)) from base b)
  into v_total, v_rows, v_counts;
  return jsonb_build_object('rows', v_rows, 'total', v_total, 'counts', v_counts, 'limit', v_limit, 'offset', v_offset);
end $$;

create or replace function public.owner_money(p_gym text, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_from date; v_to date; v_a timestamptz; v_b timestamptz;
begin
  g := rf_gym_for(p_gym, 'money');
  v_from := coalesce(p_from, date_trunc('month', rf_today(g.id)::timestamp)::date);
  v_to := coalesce(p_to, rf_today(g.id));
  if v_to < v_from or v_to - v_from > 400 then raise exception 'bad_input'; end if;
  v_a := rf_tz_start(g.timezone, v_from);
  v_b := rf_tz_start(g.timezone, v_to + 1);
  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    'totals', (select jsonb_build_object(
                 'in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                 'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                 'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0),
                 'cash_in', coalesce(sum(amount) filter (where dir = 'in' and method = 'cash'), 0),
                 'cash_out', coalesce(sum(amount) filter (where dir = 'out' and method = 'cash'), 0),
                 'discounts', coalesce(sum(discount), 0),
                 'refunds', coalesce(sum(amount) filter (where dir = 'out' and category = 'refund'), 0),
                 'count', count(*))
               from money where gym_id = g.id and at >= v_a and at < v_b),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'in', i, 'out', o, 'discounts', ds) order by d), '[]'::jsonb) from (
                 select rf_local_day(g.timezone, at) d, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
                        coalesce(sum(amount) filter (where dir = 'out'), 0) o, coalesce(sum(discount), 0) ds
                 from money where gym_id = g.id and at >= v_a and at < v_b group by 1) x),
    'by_method', (select coalesce(jsonb_object_agg(method, jsonb_build_object('in', i, 'out', o)), '{}'::jsonb) from (
                 select method, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
                        coalesce(sum(amount) filter (where dir = 'out'), 0) o
                 from money where gym_id = g.id and at >= v_a and at < v_b group by 1) x),
    'by_category', (select coalesce(jsonb_object_agg(c, jsonb_build_object('in', i, 'out', o)), '{}'::jsonb) from (
                 select coalesce(category, 'other') c, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
                        coalesce(sum(amount) filter (where dir = 'out'), 0) o
                 from money where gym_id = g.id and at >= v_a and at < v_b group by 1) x),
    'by_staff', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', sid,
                   'name', coalesce((select s.name from staff s where s.id = sid), 'owner'), 'in', i, 'out', o, 'count', n,
                   'discount', ds) order by i desc), '[]'::jsonb) from (
                 select staff_id sid, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
                        coalesce(sum(amount) filter (where dir = 'out'), 0) o, count(*) n, coalesce(sum(discount), 0) ds
                 from money where gym_id = g.id and at >= v_a and at < v_b group by 1) x),
    'discounts', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', sid,
                   'name', coalesce((select s.name from staff s where s.id = sid), 'owner'), 'discount', ds, 'count', n)
                   order by ds desc), '[]'::jsonb) from (
                 select staff_id sid, sum(discount)::int ds, count(*) n
                 from money where gym_id = g.id and at >= v_a and at < v_b and discount > 0 group by 1) x),
    'rows', (select coalesce(jsonb_agg(rf_money_json(x) || jsonb_build_object('discount', x.discount, 'pt_sub_id', x.pt_sub_id)
                 order by x.at desc, x.id), '[]'::jsonb) from (
                 select * from money where gym_id = g.id and at >= v_a and at < v_b order by at desc, id limit 200) x),
    'closes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'day', c.day, 'cash_in', c.cash_in,
                   'cash_out', c.cash_out, 'expected_cash', c.expected_cash, 'counted_cash', c.counted_cash,
                   'diff', c.counted_cash - c.expected_cash, 'note', c.note, 'at', c.at,
                   'by', coalesce((select s.name from staff s where s.id = c.staff_id), 'owner')) order by c.created_at desc), '[]'::jsonb)
               from day_closes c where c.gym_id = g.id and c.day between v_from and v_to));
end $$;

-- p_kind: subs, payments, installments, discounts, refunds, inactive, guests. gym-local dates inclusive, at most 400 days.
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
  v_day := rf_today(g.id);
  if p_kind <> 'inactive' then
    if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_input'; end if;
    v_a := rf_tz_start(g.timezone, p_from);
    v_b := rf_tz_start(g.timezone, p_to + 1);
  end if;

  if p_kind = 'subs' then
    -- one row per desk renew / new member / approved app request
    select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb),
           jsonb_build_object('count', count(*), 'new', count(*) filter (where x.k = 'new'),
             'renewal', count(*) filter (where x.k = 'renewal'), 'amount', coalesce(sum(x.amount), 0),
             'discount', coalesce(sum(x.discount), 0))
    into v_rows, v_tot from (
      with firsts as (
        select distinct on (o.membership_id) o.id from money o
        where o.gym_id = g.id and o.category = 'membership' and o.payment_id is not null and o.membership_id is not null
        order by o.membership_id, o.at, o.id)
      select mo.at, mo.amount, mo.discount,
             case when mo.id in (select id from firsts) then 'new' else 'renewal' end as k,
             jsonb_build_object('at', mo.at, 'membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'phone', m.phone,
               'package', (select p.name from payments pay join packages p on p.id = pay.package_id where pay.id = mo.payment_id),
               'amount', mo.amount, 'discount', mo.discount, 'method', mo.method,
               'kind', case when mo.id in (select id from firsts) then 'new' else 'renewal' end,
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
      select m.name, m.last_checkin_at as last_at, jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name,
               'phone', m.phone, 'package', (select p.name from packages p where p.id = m.package_id), 'ends', m.ends,
               'last_checkin', m.last_checkin_at, 'days_since', case when m.last_checkin_at is null then null
                 else v_day - rf_local_day(g.timezone, m.last_checkin_at) end) as j
      from memberships m
      where m.gym_id = g.id and m.status in ('listed', 'active') and rf_mstate(m, v_day) = 'active'
        and (m.last_checkin_at is null or m.last_checkin_at < rf_tz_start(g.timezone, v_day - 13))) x;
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

-- ================================================================ online scan: card codes too
create or replace function public.owner_scan(p_token text, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; m memberships; v_parts text[]; v_bucket bigint; v_now bigint; v_written boolean; v_tok text;
  v_gym uuid; v_mid uuid; v_uid uuid; v_card boolean := false;
begin
  v_uid := rf_uid();
  if p_token is null or char_length(p_token) > 120 then raise exception 'bad_input'; end if;
  v_tok := btrim(p_token);
  v_now := rf_bucket60();

  if v_tok !~ '^rf[12]\.' then
    g := rf_gym_for(p_gym, 'desk');
    if v_tok ~ '^[0-9]{6}$' then v_mid := rf_code_member(g, v_tok, v_now); end if;
    if v_mid is not null then
      select * into m from memberships where id = v_mid for update;
      v_bucket := case when rf_qr2_code(rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(g.timezone, v_now * 60)), m.id, v_now)) = v_tok
                       then v_now else v_now - 1 end;
    else
      -- a card from the old system (USB scanner): no rotation, so no replay window either
      select * into m from memberships where gym_id = g.id and card_code is not null and lower(card_code) = lower(v_tok) for update;
      if not found then raise exception 'bad_input'; end if;
      v_card := true;
    end if;
  else
    v_parts := string_to_array(v_tok, '.');
    if array_length(v_parts, 1) is distinct from 4
       or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_parts[3] !~ '^[0-9]{1,12}$'
       or v_parts[4] !~ '^[0-9a-f]{32}$' then
      if not exists (select 1 from gyms where owner_id = v_uid) and not exists (select 1 from rf_my_staff_rows()) then
        raise exception 'not_owner';
      end if;
      raise exception 'bad_input';
    end if;
    v_bucket := v_parts[3]::bigint;
    select gym_id into v_gym from memberships where id = v_parts[2]::uuid;
    if not exists (select 1 from gyms where owner_id = v_uid) and not exists (select 1 from rf_my_staff_rows()) then
      raise exception 'not_owner';
    end if;
    if v_gym is null or not rf_can(v_gym, 'desk') then raise exception 'bad_input'; end if;
    if p_gym is not null and btrim(p_gym) <> '' and (rf_gym(p_gym)).id <> v_gym then raise exception 'bad_input'; end if;
    select * into g from gyms where id = v_gym;
    select * into m from memberships where id = v_parts[2]::uuid and gym_id = g.id for update;
    if v_parts[1] = 'rf1' then
      if rf_qr_sig(g.qr_secret, m.id, v_bucket) <> v_parts[4] then raise exception 'bad_input'; end if;
    else
      if rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(g.timezone, v_bucket * 60)), m.id, v_bucket) <> v_parts[4] then
        raise exception 'bad_input';
      end if;
    end if;
    if v_bucket > v_now then raise exception 'bad_input'; end if;
    if v_bucket < v_now - 1 then raise exception 'expired'; end if;
  end if;

  if not v_card and m.qr_used_bucket is not null and v_bucket <= m.qr_used_bucket then
    if v_bucket = m.qr_used_bucket and m.qr_used_at > clock_timestamp() - interval '10 seconds' then
      return rf_card_json(m.id) || jsonb_build_object('ok', true, 'valid', true, 'name', m.name, 'ends', m.ends,
        'already', true, 'membership_id', m.id, 'member_no', m.member_no);
    end if;
    raise exception 'expired';
  end if;

  -- a card works for members who never joined the app; a QR only for joined, active members
  if m.status in ('pending', 'guest') or (not v_card and (m.status <> 'active' or m.user_id is null))
     or (m.ends is not null and m.ends < rf_today(g.id)) then
    return rf_card_json(m.id) || jsonb_build_object('ok', false, 'valid', false, 'name', m.name, 'ends', m.ends,
      'already', false, 'membership_id', m.id, 'member_no', m.member_no, 'status', m.status);
  end if;

  if not v_card then
    update memberships set qr_used_bucket = v_bucket, qr_used_at = clock_timestamp() where id = m.id;
  end if;
  v_written := rf_checkin_at(g.id, m.id, case when v_card then 'desk' else 'qr' end, clock_timestamp(), false);
  if v_written then perform rf_audit(g.id, 'checkin', m.id::text, jsonb_build_object('via', case when v_card then 'card' else 'qr' end)); end if;
  return rf_card_json(m.id) || jsonb_build_object('ok', true, 'valid', true, 'name', m.name, 'ends', m.ends,
    'already', not v_written, 'membership_id', m.id, 'member_no', m.member_no, 'via', case when v_card then 'card' else 'qr' end);
end $$;

-- v1.2: owner_update_member also sets phone (only while nobody joined with the row), card_code and notes
create or replace function public.owner_update_member(p_membership_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; t text; v_pkg packages; v_cur int;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'members');
  select * into m from memberships where id = p_membership_id and gym_id = g.id for update;
  if not found then raise exception 'not_found'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x
             where x not in ('name', 'gender', 'birth_year', 'package_id', 'starts', 'ends', 'phone', 'card_code', 'notes')) then
    raise exception 'bad_input';
  end if;
  v_cur := extract(year from rf_today(g.id))::int;
  if p ? 'name' then
    t := rf_line(p ->> 'name');
    if t is null or char_length(t) not between 2 and 60 then raise exception 'bad_input'; end if;
    m.name := t;
  end if;
  if p ? 'gender' then
    if jsonb_typeof(p -> 'gender') = 'null' then m.gender := null;
    else
      m.gender := rf_gender(p ->> 'gender');
      if m.gender is null then raise exception 'bad_input'; end if;
    end if;
  end if;
  if p ? 'birth_year' then
    if jsonb_typeof(p -> 'birth_year') = 'null' then m.birth_year := null;
    else
      m.birth_year := rf_int(p ->> 'birth_year');
      if m.birth_year not between v_cur - 100 and v_cur - 3 then raise exception 'bad_input'; end if;
    end if;
  end if;
  if p ? 'package_id' then
    if jsonb_typeof(p -> 'package_id') = 'null' then m.package_id := null;
    else
      select * into v_pkg from packages where id = rf_uuid(p ->> 'package_id') and gym_id = g.id and deleted_at is null;
      if not found then raise exception 'not_found'; end if;
      m.package_id := v_pkg.id;
    end if;
  end if;
  if p ? 'starts' then m.starts := rf_date(p ->> 'starts'); end if;
  if p ? 'ends' then m.ends := rf_date(p ->> 'ends'); end if;
  if p ? 'phone' then
    t := rf_phone(p ->> 'phone', g.country);
    if t is null and coalesce(btrim(p ->> 'phone'), '') <> '' then raise exception 'bad_input'; end if;
    if t is distinct from m.phone then
      if m.user_id is not null then raise exception 'not_allowed'; end if;     -- his login is tied to that phone
      if t is not null and exists (select 1 from memberships x where x.gym_id = g.id and x.phone = t and x.id <> m.id) then
        raise exception 'dup';
      end if;
      m.phone := t;
    end if;
  end if;
  if p ? 'card_code' then
    t := nullif(btrim(coalesce(p ->> 'card_code', '')), '');
    if t is not null and t !~ '^[A-Za-z0-9_-]{1,32}$' then raise exception 'bad_input'; end if;
    if t is not null and exists (select 1 from memberships x where x.gym_id = g.id and lower(x.card_code) = lower(t) and x.id <> m.id) then
      raise exception 'dup';
    end if;
    m.card_code := t;
  end if;
  if p ? 'notes' then
    t := rf_line(p ->> 'notes');
    if t is not null and char_length(t) > 500 then raise exception 'bad_input'; end if;
    m.notes := t;
  end if;
  if m.phone is null and m.card_code is null then raise exception 'bad_input'; end if;
  if m.starts is not null and m.ends is not null and m.ends < m.starts then raise exception 'bad_input'; end if;
  if m.ends is not null and (m.ends > rf_today(g.id) + 3660 or m.ends < rf_today(g.id) - 3660) then raise exception 'bad_input'; end if;
  update memberships set name = m.name, gender = m.gender, birth_year = m.birth_year, package_id = m.package_id,
    starts = m.starts, ends = m.ends, phone = m.phone, card_code = m.card_code, notes = m.notes
  where id = m.id;
  perform rf_audit(g.id, 'member_update', m.id::text, p);
  return jsonb_build_object('ok', true, 'id', m.id, 'member_no', m.member_no, 'name', m.name, 'gender', m.gender,
    'birth_year', m.birth_year, 'package', rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends, 'status', m.status,
    'phone', m.phone, 'card_code', m.card_code, 'notes', m.notes);
end $$;

create or replace function public.post_create(p_gym text, p_body text, p_img text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; m memberships; g gyms; v_mode text; v_body text; v_vis text; po posts;
begin
  m := rf_member(p_gym);
  v_uid := m.user_id;
  select * into g from gyms where id = m.gym_id;
  v_mode := coalesce(g.settings ->> 'posts', 'all');
  if v_mode = 'off' then raise exception 'posts_off'; end if;
  v_body := btrim(coalesce(p_body, ''), E' \t\r\n');
  if char_length(v_body) > 500 then raise exception 'bad_input'; end if;
  if p_img is not null and not rf_img_ok(p_img, 205000) then raise exception 'bad_input'; end if;
  if v_body = '' and p_img is null then raise exception 'bad_input'; end if;
  if (select count(*) from posts x where x.by_user = v_uid and x.at >= rf_day_start(m.gym_id, rf_today(m.gym_id))) >= 10 then
    raise exception 'limit';
  end if;
  select vis into v_vis from profiles where user_id = v_uid;
  -- approve mode: the owner reviews first, but only posts he is allowed to see (author vis = 'all').
  -- Posts of members with vis 'gender' or 'none' go live for the people who may see them; reports still reach him.
  insert into posts (gym_id, by_user, body, img, status, at)
  values (m.gym_id, v_uid, v_body, p_img,
          case when v_mode = 'approve' and v_vis = 'all' then 'pending' else 'live' end, clock_timestamp())
  returning * into po;
  return jsonb_build_object('post', rf_post_json(po, v_uid));
end $$;

-- the trainer marks a session of his own client from his phone: once per local day per subscription
create or replace function public.pt_attend_trainer(p_pt_sub_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare t pt_subs; s staff;
begin
  perform rf_uid();
  select * into t from pt_subs where id = p_pt_sub_id for update;
  if not found then raise exception 'not_found'; end if;
  perform rf_staff_link();
  s := rf_staff_of(t.gym_id);
  if s.id is null or s.id <> t.staff_id then raise exception 'not_found'; end if;
  if t.status = 'cancelled' then raise exception 'not_found'; end if;
  if t.ends < rf_today(t.gym_id) then raise exception 'expired'; end if;
  if t.sessions_left <= 0 or t.status = 'done' then raise exception 'no_sessions'; end if;
  if exists (select 1 from pt_sessions x where x.pt_sub_id = t.id and x.via = 'trainer' and x.at >= rf_day_start(t.gym_id, rf_today(t.gym_id))) then
    raise exception 'too_soon';
  end if;
  update pt_subs set sessions_left = sessions_left - 1,
    status = case when sessions_left - 1 = 0 then 'done' else status end
  where id = t.id returning * into t;
  insert into pt_sessions (gym_id, pt_sub_id, staff_id, by_user, via) values (t.gym_id, t.id, s.id, auth.uid(), 'trainer');
  perform rf_audit(t.gym_id, 'pt_attend', t.id::text, jsonb_build_object('via', 'trainer', 'left', t.sessions_left));
  return jsonb_build_object('ok', true, 'pt_sub_id', t.id, 'sessions_left', t.sessions_left, 'status', t.status);
end $$;

-- p_reason has a default only because Postgres wants defaults after p_user and p_post; it is required.
create or replace function public.report(p_gym text, p_user uuid default null, p_post uuid default null,
  p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; m memberships; v_reason text; po posts; v_about uuid;
begin
  m := rf_member(p_gym);
  v_uid := m.user_id;
  v_reason := btrim(coalesce(p_reason, ''), E' \t\r\n');
  if char_length(v_reason) not between 1 and 500 then raise exception 'bad_input'; end if;
  if p_user is null and p_post is null then raise exception 'bad_input'; end if;
  if p_user = v_uid then raise exception 'bad_input'; end if;

  if p_post is not null then
    select * into po from posts where id = p_post and gym_id = m.gym_id;
    -- only a post the reporter can actually see
    if not found or po.by_user = v_uid or po.status <> 'live' or not can_see(v_uid, po.by_user, m.gym_id) then
      raise exception 'not_found';
    end if;
    v_about := po.by_user;
  end if;
  if p_user is not null then
    -- a post report names its author; a different p_user would pin the post on someone else
    if p_post is not null and p_user <> v_about then raise exception 'bad_input'; end if;
    if not exists (select 1 from memberships x where x.gym_id = m.gym_id and x.user_id = p_user) then
      raise exception 'not_found';
    end if;
    v_about := p_user;
  end if;
  if (select count(*) from reports x where x.by_user = v_uid and x.at >= rf_day_start(m.gym_id, rf_today(m.gym_id))) >= 10 then
    raise exception 'limit';
  end if;
  insert into reports (gym_id, by_user, about_user, about_post, reason)
  values (m.gym_id, v_uid, v_about, p_post, v_reason);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.request_send(p_gym text, p_to uuid, p_kind text, p_slot text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; m memberships; v_slot text; r requests;
begin
  m := rf_member(p_gym);
  v_uid := m.user_id;
  if p_to is null or p_to = v_uid then raise exception 'bad_input'; end if;
  if p_kind is null or p_kind not in ('train', 'spot') then raise exception 'bad_input'; end if;
  v_slot := rf_line(p_slot);
  if v_slot is not null and char_length(v_slot) > 40 then raise exception 'bad_input'; end if;

  -- both must be able to see each other. A block answers "hidden" too, so nobody learns he was blocked.
  if not rf_mutual(v_uid, p_to, m.gym_id) then raise exception 'hidden'; end if;

  if exists (select 1 from refkas x where x.gym_id = m.gym_id and x.ended_at is null
             and x.a = least(v_uid, p_to) and x.b = greatest(v_uid, p_to)) then
    raise exception 'dup';
  end if;
  if exists (select 1 from requests q where q.gym_id = m.gym_id and q.status = 'pending'
             and ((q.from_user = v_uid and q.to_user = p_to) or (q.from_user = p_to and q.to_user = v_uid))) then
    raise exception 'dup';
  end if;
  -- no means no: after a decline the same person cannot be asked again for 14 days
  if exists (select 1 from requests q where q.gym_id = m.gym_id and q.status = 'declined'
             and q.from_user = v_uid and q.to_user = p_to and q.decided_at > now() - interval '14 days') then
    raise exception 'dup';
  end if;
  -- 5 a day over all gyms; cancelled ones count, so cancel and resend cannot be used to pester
  if (select count(*) from requests q where q.from_user = v_uid and q.created_at >= rf_day_start(m.gym_id, rf_today(m.gym_id))) >= 5 then
    raise exception 'limit';
  end if;

  begin
    insert into requests (gym_id, from_user, to_user, kind, slot)
    values (m.gym_id, v_uid, p_to, p_kind, v_slot) returning * into r;
  exception when unique_violation then raise exception 'dup';
  end;
  return jsonb_build_object('request', jsonb_build_object('id', r.id, 'kind', r.kind, 'slot', r.slot,
    'status', r.status, 'at', r.created_at, 'to', rf_person(r.to_user, true)));
end $$;

-- ================================================================ staff clock-in / out
-- Checks in order: token (current or previous 30 s bucket) -> bad_token; linked active staff of the gym -> not_staff;
-- inside gyms.geo radius with accuracy <= 150 m -> far_away; device (a different one is recorded with flag
-- new_device); one action per 2 minutes -> too_soon. Toggles in/out (an "in" older than 16 hours counts as closed).
create or replace function public.staff_clock(p_gym text, p_token text, p_lat double precision, p_lng double precision,
  p_accuracy double precision, p_device_id text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; s staff; v_parts text[]; v_bucket bigint; v_now bigint; v_dist double precision; v_radius int;
  v_flags text[] := '{}'; v_last attendance; v_kind text; a attendance; v_ws timestamptz; v_we timestamptz; v_late int;
  v_uid uuid;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  -- 1. token
  if p_token is null or char_length(p_token) > 80 then raise exception 'bad_token'; end if;
  v_parts := string_to_array(btrim(p_token), '.');
  if array_length(v_parts, 1) is distinct from 3 or v_parts[1] <> 'stf' or v_parts[2] !~ '^[0-9]{1,12}$'
     or v_parts[3] !~ '^[0-9a-f]{32}$' then
    raise exception 'bad_token';
  end if;
  v_bucket := v_parts[2]::bigint;
  v_now := floor(extract(epoch from clock_timestamp()) / 30)::bigint;
  if v_bucket > v_now or v_bucket < v_now - 1 then raise exception 'bad_token'; end if;
  if rf_staff_sig(g.qr_secret, g.timezone, v_bucket) <> v_parts[3] then raise exception 'bad_token'; end if;
  -- 2. staff
  perform rf_staff_link();
  select * into s from staff where gym_id = g.id and user_id = v_uid and active and needs_login for update;
  if not found then raise exception 'not_staff'; end if;
  -- 3. location
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or p_accuracy is null or p_accuracy < 0 then
    raise exception 'bad_input';
  end if;
  if g.geo is null or jsonb_typeof(g.geo -> 'lat') <> 'number' or jsonb_typeof(g.geo -> 'lng') <> 'number' then
    raise exception 'far_away';                         -- the gym has not set its location: nothing can be proven
  end if;
  if p_accuracy > 150 then raise exception 'far_away'; end if;
  v_radius := coalesce((g.geo ->> 'radius_m')::numeric::int, 120);
  v_dist := rf_distance_m(p_lat, p_lng, (g.geo ->> 'lat')::double precision, (g.geo ->> 'lng')::double precision);
  if v_dist > v_radius then raise exception 'far_away'; end if;
  -- 4. device
  if p_device_id is null or p_device_id !~ '^[A-Za-z0-9_-]{8,100}$' then raise exception 'bad_input'; end if;
  if s.device_id is null then
    update staff set device_id = p_device_id where id = s.id;
  elsif s.device_id <> p_device_id then
    v_flags := v_flags || 'new_device'::text;
    update staff set new_device_id = p_device_id, new_device_at = now() where id = s.id;
  end if;
  -- 5. throttle
  select * into v_last from attendance where staff_id = s.id order by at desc, created_at desc limit 1;
  if v_last.id is not null and v_last.at > clock_timestamp() - interval '2 minutes' then raise exception 'too_soon'; end if;
  -- 6. toggle
  v_kind := case when v_last.id is not null and v_last.kind = 'in' and v_last.at > clock_timestamp() - interval '16 hours'
                 then 'out' else 'in' end;
  insert into attendance (gym_id, staff_id, kind, at, via, lat, lng, accuracy, device_id, flags, by_user)
  values (g.id, s.id, v_kind, clock_timestamp(), 'qr', p_lat, p_lng, p_accuracy, p_device_id, v_flags, v_uid)
  returning * into a;
  if v_kind = 'in' then
    select w.w_start, w.w_end into v_ws, v_we from rf_shift_window(s.shift, rf_today(g.id), g.timezone) w;
    if v_ws is not null then v_late := greatest(0, floor(extract(epoch from a.at - v_ws) / 60)::int); end if;
  end if;
  perform rf_audit(g.id, 'staff_clock_' || v_kind, s.id::text, jsonb_build_object('flags', to_jsonb(v_flags),
                   'distance_m', round(v_dist::numeric)));
  return jsonb_build_object('kind', v_kind, 'at', a.at, 'late_minutes', v_late, 'flags', to_jsonb(v_flags),
    'name', s.name, 'distance_m', round(v_dist::numeric)::int);
end $$;

-- p: {id?, name, phone, role_key, role_label, role_label_ar, perms, shift, show_to_members, avatar, gender, vis,
--     active, needs_login}. Staff with the staff perm (not the owner) cannot change their own access, cannot grant a
-- flag they do not have themselves, and cannot edit someone who has a flag they lack.
create or replace function public.staff_upsert(p_gym text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; r staff; v_new boolean := true; v_owner boolean; v_me staff; v_my jsonb; v_id uuid; t text;
  v_phone text; v_old_phone text; v_perms jsonb; k text; v jsonb;
begin
  g := rf_gym_for(p_gym, 'staff');
  v_owner := rf_is_owner(g.id);
  v_me := rf_staff_of(g.id);
  v_my := rf_perms(g.id);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x where x not in ('id', 'name', 'phone', 'role_key', 'role_label',
             'role_label_ar', 'perms', 'shift', 'show_to_members', 'avatar', 'gender', 'vis', 'active', 'needs_login')) then
    raise exception 'bad_input';
  end if;

  v_id := rf_uuid(p ->> 'id');
  if v_id is null and p ? 'phone' and jsonb_typeof(p -> 'phone') = 'string' then
    -- adding someone who was removed earlier brings his row back (the phone is unique per gym)
    select id into v_id from staff where gym_id = g.id and phone = rf_phone(p ->> 'phone', g.country) and not active;
  end if;
  if v_id is not null then
    select * into r from staff where id = v_id and gym_id = g.id for update;
    if not found then raise exception 'not_found'; end if;
    v_new := false;
    if not v_owner then
      if r.id = v_me.id and (p ? 'perms' or p ? 'active' or p ? 'needs_login' or p ? 'phone') then
        raise exception 'not_allowed';
      end if;
      if not rf_perm_subset(r.perms, v_my) then raise exception 'not_allowed'; end if;
    end if;
    if not r.active and not (p ? 'active') then r.active := true; end if;
  else
    if (select count(*) from staff where gym_id = g.id) >= 200 then raise exception 'limit'; end if;
    r.role_key := coalesce(rf_token(p -> 'role_key', 30), 'custom');
    r.perms := rf_role_perms(r.role_key);
    r.needs_login := r.role_key <> 'cleaner';
    r.show_to_members := r.role_key not in ('cleaner');
    r.vis := 'all';
    r.active := true;
  end if;
  v_old_phone := r.phone;

  if p ? 'name' then r.name := rf_line(p ->> 'name'); end if;
  if r.name is null or char_length(r.name) not between 2 and 60 then raise exception 'bad_input'; end if;
  if p ? 'phone' then
    if jsonb_typeof(p -> 'phone') = 'null' or btrim(coalesce(p ->> 'phone', '')) = '' then r.phone := null;
    else
      v_phone := rf_phone(p ->> 'phone', g.country);
      if v_phone is null then raise exception 'bad_input'; end if;
      r.phone := v_phone;
    end if;
  end if;
  if p ? 'role_key' then
    r.role_key := rf_token(p -> 'role_key', 30);
    if r.role_key is null or r.role_key !~ '^[a-z0-9_-]{1,30}$' then raise exception 'bad_input'; end if;
  end if;
  if p ? 'role_label' then
    if jsonb_typeof(p -> 'role_label') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := rf_line(p ->> 'role_label');
    if t is not null and char_length(t) > 40 then raise exception 'bad_input'; end if;
    r.role_label := t;
  end if;
  if p ? 'role_label_ar' then
    if jsonb_typeof(p -> 'role_label_ar') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := rf_line(p ->> 'role_label_ar');
    if t is not null and char_length(t) > 40 then raise exception 'bad_input'; end if;
    r.role_label_ar := t;
  end if;
  if p ? 'perms' then
    if jsonb_typeof(p -> 'perms') <> 'object' then raise exception 'bad_input'; end if;
    v_perms := rf_role_perms('none');
    for k, v in select * from jsonb_each(p -> 'perms') loop
      if not (k = any (rf_perm_keys())) or jsonb_typeof(v) <> 'boolean' then raise exception 'bad_input'; end if;
      v_perms := v_perms || jsonb_build_object(k, v);
    end loop;
    r.perms := v_perms;
  end if;
  if p ? 'shift' then r.shift := rf_shift_clean(p -> 'shift'); end if;
  if p ? 'show_to_members' then
    if jsonb_typeof(p -> 'show_to_members') <> 'boolean' then raise exception 'bad_input'; end if;
    r.show_to_members := (p ->> 'show_to_members')::boolean;
  end if;
  if p ? 'avatar' then
    if jsonb_typeof(p -> 'avatar') = 'null' then r.avatar := null;
    elsif jsonb_typeof(p -> 'avatar') = 'string' and rf_img_ok(p ->> 'avatar', 56000) then r.avatar := p ->> 'avatar';
    else raise exception 'bad_input';
    end if;
  end if;
  if p ? 'gender' then
    if jsonb_typeof(p -> 'gender') = 'null' then r.gender := null;
    else
      r.gender := rf_gender(p ->> 'gender');
      if r.gender is null then raise exception 'bad_input'; end if;
    end if;
  end if;
  if p ? 'vis' then
    if jsonb_typeof(p -> 'vis') <> 'string' or (p ->> 'vis') not in ('all', 'gender', 'none') then raise exception 'bad_input'; end if;
    r.vis := p ->> 'vis';
  end if;
  if p ? 'active' then
    if jsonb_typeof(p -> 'active') <> 'boolean' then raise exception 'bad_input'; end if;
    r.active := (p ->> 'active')::boolean;
  end if;
  if p ? 'needs_login' then
    if jsonb_typeof(p -> 'needs_login') <> 'boolean' then raise exception 'bad_input'; end if;
    r.needs_login := (p ->> 'needs_login')::boolean;
  end if;
  if r.needs_login and r.phone is null then raise exception 'bad_input'; end if;
  if not r.needs_login then
    r.perms := rf_role_perms('none');            -- nobody can sign in as him, so he holds no permissions
  end if;
  if not v_owner and not rf_perm_subset(r.perms, v_my) then raise exception 'not_allowed'; end if;
  if v_new or r.phone is distinct from v_old_phone or not r.needs_login then
    -- a new phone is a new person: unlink the old login and his device
    r.user_id := null; r.device_id := null; r.new_device_id := null; r.new_device_at := null;
  end if;

  begin
    if v_new then
      insert into staff (gym_id, name, phone, role_key, role_label, role_label_ar, perms, shift, show_to_members,
                         avatar, gender, vis, active, needs_login)
      values (g.id, r.name, r.phone, r.role_key, r.role_label, r.role_label_ar, r.perms, r.shift, r.show_to_members,
              r.avatar, r.gender, r.vis, r.active, r.needs_login)
      returning * into r;
    else
      update staff set name = r.name, phone = r.phone, role_key = r.role_key, role_label = r.role_label,
        role_label_ar = r.role_label_ar, perms = r.perms, shift = r.shift, show_to_members = r.show_to_members,
        avatar = r.avatar, gender = r.gender, vis = r.vis, active = r.active, needs_login = r.needs_login,
        user_id = r.user_id, device_id = r.device_id, new_device_id = r.new_device_id, new_device_at = r.new_device_at
      where id = r.id returning * into r;
    end if;
  exception when unique_violation then raise exception 'dup';
  end;
  if not r.active then
    update trainer_links set status = 'ended', ended_at = now() where staff_id = r.id and status <> 'ended';
  end if;
  perform rf_audit(g.id, case when v_new then 'staff_add' else 'staff_update' end, r.id::text, p - 'avatar');
  return rf_staff_json(r);
end $$;

-- p: {id?, user_id? (a trainer logging for a linked client), day, title, items, note}
create or replace function public.workout_save(p_gym text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_uid uuid; v_user uuid; v_staff uuid; w workouts; v_id uuid; t text; v_day date;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x where x not in ('id', 'user_id', 'day', 'title', 'items', 'note')) then
    raise exception 'bad_input';
  end if;
  perform rf_staff_link();
  v_user := coalesce(rf_uuid(p ->> 'user_id'), v_uid);
  v_staff := rf_workout_access(g, v_user);
  v_id := rf_uuid(p ->> 'id');
  if v_id is not null then
    select * into w from workouts where id = v_id and gym_id = g.id and user_id = v_user for update;
    if not found then raise exception 'not_found'; end if;
    -- a trainer edits only what he logged himself; the member edits all of his own log
    if v_staff is not null and w.logged_by_user is distinct from v_uid then raise exception 'not_allowed'; end if;
  else
    if (select count(*) from workouts x where x.user_id = v_user and x.created_at > now() - interval '1 day') >= 20 then
      raise exception 'limit';
    end if;
    w.day := rf_today(g.id);
  end if;
  if p ? 'day' then
    v_day := rf_date(p ->> 'day');
    if v_day is null or v_day > rf_today(g.id) + 1 or v_day < rf_today(g.id) - 400 then raise exception 'bad_input'; end if;
    w.day := v_day;
  end if;
  if p ? 'title' then
    t := rf_line(p ->> 'title');
    if t is not null and char_length(t) > 60 then raise exception 'bad_input'; end if;
    w.title := t;
  end if;
  if p ? 'items' then w.items := rf_items_clean(p -> 'items'); end if;
  if p ? 'note' then
    t := nullif(btrim(coalesce(p ->> 'note', '')), '');
    if t is not null and char_length(t) > 500 then raise exception 'bad_input'; end if;
    w.note := t;
  end if;
  if v_id is null then
    insert into workouts (gym_id, user_id, logged_by_user, by_staff_id, day, title, items, note)
    values (g.id, v_user, v_uid, v_staff, w.day, w.title, coalesce(w.items, '[]'::jsonb), w.note) returning * into w;
  else
    update workouts set day = w.day, title = w.title, items = coalesce(w.items, '[]'::jsonb), note = w.note,
      updated_at = now()
    where id = w.id returning * into w;
  end if;
  if v_staff is not null then
    perform rf_audit(g.id, 'workout_log', w.id::text, jsonb_build_object('user', v_user));
  end if;
  return rf_workout_json(w);
end $$;

-- the caller's staff roles (links his login on first call); the owner's own gym is listed with every permission
create or replace function public.staff_me() returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid;
begin
  v_uid := rf_uid();
  perform rf_staff_link();
  return (select coalesce(jsonb_agg(x.j order by x.n), '[]'::jsonb) from (
    select g.name as n, jsonb_build_object('gym', rf_gym_brief(g) || rf_gym_region(g), 'staff_id', null, 'role_key', 'owner',
      'role_label', 'Owner', 'role_label_ar', null, 'perms', rf_all_perms(), 'is_owner', true, 'shift', null,
      'in_now', false) as j
    from gyms g where g.owner_id = v_uid
    union all
    select g.name, jsonb_build_object('gym', rf_gym_brief(g) || rf_gym_region(g), 'staff_id', s.id, 'role_key', s.role_key,
      'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'perms', s.perms, 'is_owner', false,
      'shift', s.shift, 'name', s.name,
      'in_now', coalesce((select a.kind = 'in' from attendance a where a.staff_id = s.id
                          and a.at > now() - interval '16 hours' order by a.at desc limit 1), false),
      'last', (select jsonb_build_object('kind', a.kind, 'at', a.at) from attendance a where a.staff_id = s.id
               order by a.at desc limit 1))
    from staff s join gyms g on g.id = s.gym_id
    where s.user_id = v_uid and s.active and s.needs_login) x);
end $$;

create or replace function public.gym_public(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  if p_slug is null or char_length(p_slug) > 64 then return null; end if;
  select * into g from gyms where slug = lower(btrim(p_slug)) and status = 'live';
  if not found then return null; end if;
  return jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'name_ar', g.name_ar, 'brand', g.brand,
    'status', g.status, 'packages', rf_packages_public(g.id)) || rf_gym_region(g);
end $$;

