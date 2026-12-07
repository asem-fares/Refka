-- Refka v1.3 launch-day fixes: attendance shows Arabic role names; a member search with letters matches names only.

create or replace function public.rf_member_q(m public.memberships, p_q text, p_digits text, p_no int) returns boolean
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  -- a query with letters is a name: its digits never match phones ("ضيف 0" must not match every 010 number)
  select p_q = '' or position(p_q in lower(m.name)) > 0
      or (p_digits <> '' and p_q !~ '[^0-9 +#()-]' and m.phone is not null and position(p_digits in m.phone) > 0)
      or (p_no is not null and m.member_no = p_no)
      or (m.card_code is not null and lower(m.card_code) = p_q)
$$;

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
      'staff_id', s.id, 'name', s.name, 'role_key', s.role_key, 'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'active', s.active,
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
