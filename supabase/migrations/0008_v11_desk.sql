-- Refka v1.1 reception desk (offline first), staff clock-in, PIN reset.

-- ================================================================ snapshot for offline use
create or replace function public.desk_snapshot(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_last day_closes; v_today date;
begin
  g := rf_gym_for(p_gym, 'desk');
  v_today := rf_today();
  select * into v_last from day_closes where gym_id = g.id order by created_at desc limit 1;
  return jsonb_build_object(
    'gym', rf_gym_json(g),
    'perms', rf_perms(g.id),
    'is_owner', rf_is_owner(g.id),
    'packages', (select coalesce(jsonb_agg(rf_pkg_public(p) || jsonb_build_object('active', p.active)
                   order by p.sort, p.price, p.created_at), '[]'::jsonb)
                 from packages p where p.gym_id = g.id and p.deleted_at is null),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'member_no', m.member_no, 'name', m.name,
                   'phone', m.phone, 'gender', m.gender, 'package_id', m.package_id, 'starts', m.starts, 'ends', m.ends,
                   'status', m.status, 'joined', m.user_id is not null) order by m.member_no), '[]'::jsonb)
                from memberships m where m.gym_id = g.id),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'role_key', s.role_key,
                 'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'needs_login', s.needs_login,
                 'gender', s.gender) order by s.name), '[]'::jsonb)
              from staff s where s.gym_id = g.id and s.active),
    'day_keys', (select jsonb_agg(jsonb_build_object('day', d, 'key', rf_day_key(g.qr_secret, d)) order by d)
                 from unnest(array[v_today - 1, v_today, v_today + 1]) d),
    'totals_today', (select jsonb_build_object(
                       'in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                       'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                       'cash_in', coalesce(sum(amount) filter (where dir = 'in' and method = 'cash'), 0),
                       'cash_out', coalesce(sum(amount) filter (where dir = 'out' and method = 'cash'), 0),
                       'checkins', (select count(*) from checkins c where c.gym_id = g.id and c.at >= rf_day_start()))
                     from money where gym_id = g.id and at >= rf_day_start()),
    'money_today', (select coalesce(jsonb_agg(rf_money_json(x) order by x.at desc), '[]'::jsonb) from (
                      select * from money where gym_id = g.id and at >= rf_day_start() order by at desc limit 300) x),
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
                limit 300) x),
    'server_time', clock_timestamp());
end $$;

-- ================================================================ one desk op
-- Raises a short code on refusal. p_op fields may sit at the top level or under "data".
create or replace function public.rf_desk_apply(g public.gyms, p_op jsonb, p_op_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v jsonb; v_body jsonb; v_kind text; v_at timestamptz; v_day date; m memberships; pk packages; s staff;
  v_mid uuid; v_code text; v_parts text[]; v_bucket bigint; v_written boolean; v_exp boolean;
  v_amount int; v_method text; v_ref text; v_cat text; v_note text; v_from date; v_ends date; v_starts date;
  pay payments; v_money uuid; v_phone text; v_name text; v_gender text; v_year int; v_cur int;
  v_last day_closes; v_in int; v_out int; v_counted int; c day_closes;
begin
  -- the op kind is always the top level "kind"; the fields may sit at the top level or in data / payload
  v_body := coalesce(case when jsonb_typeof(p_op -> 'data') = 'object' then p_op -> 'data' end,
                     case when jsonb_typeof(p_op -> 'payload') = 'object' then p_op -> 'payload' end, '{}'::jsonb);
  v := p_op || (v_body - 'kind');
  v_kind := p_op ->> 'kind';
  v_at := rf_at(v ->> 'at');
  v_day := rf_cairo_day(v_at);

  if v_kind = 'checkin' then
    if v ? 'membership_id' and jsonb_typeof(v -> 'membership_id') = 'string' then
      select * into m from memberships where id = rf_uuid(v ->> 'membership_id') and gym_id = g.id for update;
      if not found then raise exception 'not_found'; end if;
    else
      v_code := btrim(coalesce(v ->> 'code', v ->> 'token', ''));
      v_bucket := rf_bucket60(v_at);
      if v_code ~ '^[0-9]{6}$' then
        v_mid := rf_code_member(g, v_code, v_bucket);
        if v_mid is null then raise exception 'bad_token'; end if;
      else
        v_parts := string_to_array(v_code, '.');
        if array_length(v_parts, 1) is distinct from 4 or v_parts[1] not in ('rf1', 'rf2')
           or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           or v_parts[3] !~ '^[0-9]{1,12}$' or v_parts[4] !~ '^[0-9a-f]{32}$' then
          raise exception 'bad_token';
        end if;
        v_mid := v_parts[2]::uuid;
        if v_parts[3]::bigint not in (v_bucket, v_bucket - 1) then raise exception 'bad_token'; end if;
        if v_parts[1] = 'rf1' then
          if rf_qr_sig(g.qr_secret, v_mid, v_parts[3]::bigint) <> v_parts[4] then raise exception 'bad_token'; end if;
        elsif rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(v_parts[3]::bigint * 60)), v_mid, v_parts[3]::bigint) <> v_parts[4] then
          raise exception 'bad_token';
        end if;
      end if;
      select * into m from memberships where id = v_mid and gym_id = g.id for update;
      if not found then raise exception 'bad_token'; end if;
    end if;
    if m.status = 'pending' then raise exception 'pending_identity'; end if;
    if m.status = 'guest' then raise exception 'not_member'; end if;
    v_exp := m.ends is not null and m.ends < v_day;
    v_written := rf_checkin_at(g.id, m.id, case when v ->> 'via' = 'qr' then 'qr' else 'desk' end, v_at, v_exp, p_op_id);
    return jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'ends', m.ends,
      'days_left', case when m.ends is null then null else m.ends - v_day end,
      'expired', v_exp, 'already', not v_written, 'at', v_at);

  elsif v_kind = 'renew' then
    select * into m from memberships where id = rf_uuid(v ->> 'membership_id') and gym_id = g.id for update;
    if not found then raise exception 'not_found'; end if;
    if m.status = 'pending' then raise exception 'pending_identity'; end if;
    select * into pk from packages where id = rf_uuid(v ->> 'package_id') and gym_id = g.id and deleted_at is null;
    if not found then raise exception 'not_found'; end if;
    v_amount := rf_amount(v -> 'amount');
    v_method := rf_method(v ->> 'method');
    v_ref := rf_line(v ->> 'ref');
    if v_ref is not null and char_length(v_ref) > 60 then raise exception 'bad_input'; end if;
    v_starts := rf_date(v ->> 'starts');
    if v_starts is not null and (v_starts < v_day - 31 or v_starts > v_day + 31) then raise exception 'bad_input'; end if;
    v_from := rf_renew_from(m.ends, v_day, v_starts);
    v_ends := (v_from + make_interval(months => pk.months))::date;
    update memberships set package_id = pk.id,
      starts = case when m.starts is null or m.ends is null or m.ends < v_from then v_from else m.starts end,
      ends = v_ends,
      status = case when m.status = 'guest' then 'active' else m.status end
    where id = m.id;
    insert into payments (gym_id, membership_id, package_id, amount, method, ref, status, created_at, decided_by,
                          decided_at, staff_id, op_id)
    values (g.id, m.id, pk.id, v_amount, v_method, v_ref, 'ok', v_at, auth.uid(), now(), rf_staff_id(g.id), p_op_id)
    returning * into pay;
    v_money := rf_money_add(g.id, 'in', v_amount, v_method, 'membership', v_ref, m.id, pay.id, p_op_id, v_at);
    return jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'package_id', pk.id,
      'from', v_from, 'ends', v_ends, 'payment_id', pay.id, 'money_id', v_money, 'amount', v_amount);

  elsif v_kind = 'new_member' then
    v_name := rf_line(v ->> 'name');
    if v_name is null or char_length(v_name) not between 2 and 60 then raise exception 'bad_input'; end if;
    v_phone := rf_phone(v ->> 'phone');
    if v_phone is null then raise exception 'bad_input'; end if;
    v_gender := rf_gender(v ->> 'gender');
    if v_gender is null then raise exception 'bad_input'; end if;
    v_cur := extract(year from v_day)::int;
    if coalesce(btrim(v ->> 'birth_year'), '') <> '' then
      v_year := rf_int(v ->> 'birth_year');
      if v_year not between v_cur - 100 and v_cur - 3 then raise exception 'bad_input'; end if;
    end if;
    select * into pk from packages where id = rf_uuid(v ->> 'package_id') and gym_id = g.id and deleted_at is null;
    if not found then raise exception 'not_found'; end if;
    v_amount := rf_amount(v -> 'amount');
    v_method := rf_method(v ->> 'method');
    if exists (select 1 from memberships where gym_id = g.id and phone = v_phone) then raise exception 'dup'; end if;
    v_ends := (v_day + make_interval(months => pk.months))::date;
    begin
      insert into memberships (gym_id, phone, name, gender, birth_year, package_id, starts, ends, status)
      values (g.id, v_phone, v_name, v_gender, v_year, pk.id, v_day, v_ends, 'listed') returning * into m;
    exception when unique_violation then raise exception 'dup';
    end;
    insert into payments (gym_id, membership_id, package_id, amount, method, status, created_at, decided_by, decided_at,
                          staff_id, op_id)
    values (g.id, m.id, pk.id, v_amount, v_method, 'ok', v_at, auth.uid(), now(), rf_staff_id(g.id), p_op_id)
    returning * into pay;
    v_money := rf_money_add(g.id, 'in', v_amount, v_method, 'membership', 'new member', m.id, pay.id, p_op_id, v_at);
    return jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'phone', m.phone,
      'ends', v_ends, 'payment_id', pay.id, 'money_id', v_money);

  elsif v_kind in ('cash_in', 'cash_out') then
    if v_kind = 'cash_out' and not rf_can(g.id, 'expenses') then raise exception 'not_allowed'; end if;
    v_amount := rf_amount(v -> 'amount');
    v_method := rf_method(v ->> 'method');
    v_cat := lower(coalesce(rf_line(v ->> 'category'), 'other'));
    if char_length(v_cat) > 40 then raise exception 'bad_input'; end if;
    v_note := rf_line(v ->> 'note');
    if v_note is not null and char_length(v_note) > 200 then raise exception 'bad_input'; end if;
    v_money := rf_money_add(g.id, case when v_kind = 'cash_in' then 'in' else 'out' end, v_amount, v_method, v_cat,
                            v_note, null, null, p_op_id, v_at);
    return jsonb_build_object('money_id', v_money, 'dir', case when v_kind = 'cash_in' then 'in' else 'out' end,
      'amount', v_amount, 'method', v_method, 'category', v_cat, 'at', v_at);

  elsif v_kind = 'staff_mark' then
    select * into s from staff where id = rf_uuid(v ->> 'staff_id') and gym_id = g.id and active;
    if not found then raise exception 'not_found'; end if;
    -- anti-abuse: the desk can only mark staff who have no login of their own (cleaners)
    if s.needs_login then raise exception 'not_allowed'; end if;
    -- in or out: data.kind (nested form), or "mark" / "dir" at any level
    v_kind := coalesce(v_body ->> 'kind', v ->> 'mark', v ->> 'dir');
    if v_kind is null or v_kind not in ('in', 'out') then raise exception 'bad_input'; end if;
    insert into attendance (gym_id, staff_id, kind, at, via, flags, by_user, op_id)
    values (g.id, s.id, v_kind, v_at, 'desk', array['desk_marked'], auth.uid(), p_op_id);
    return jsonb_build_object('staff_id', s.id, 'name', s.name, 'kind', v_kind, 'at', v_at);

  elsif v_kind = 'close_day' then
    if jsonb_typeof(v -> 'counted_cash') not in ('number', 'string') then raise exception 'bad_input'; end if;
    begin
      v_counted := (v ->> 'counted_cash')::numeric::int;
    exception when others then raise exception 'bad_input';
    end;
    if v_counted is null or v_counted < 0 or v_counted > 100000000 then raise exception 'bad_input'; end if;
    v_note := rf_line(v ->> 'note');
    if v_note is not null and char_length(v_note) > 200 then raise exception 'bad_input'; end if;
    perform 1 from gyms where id = g.id for update;           -- one close at a time per gym
    select * into v_last from day_closes where gym_id = g.id order by created_at desc limit 1;
    select coalesce(sum(amount) filter (where dir = 'in'), 0), coalesce(sum(amount) filter (where dir = 'out'), 0)
    into v_in, v_out
    from money where gym_id = g.id and method = 'cash'
      and (v_last.id is null or created_at > v_last.to_created) and created_at <= clock_timestamp();
    insert into day_closes (gym_id, day, from_created, to_created, cash_in, cash_out, expected_cash, counted_cash, note,
                            staff_id, by_user, op_id, at)
    values (g.id, v_day, v_last.to_created, clock_timestamp(), v_in, v_out, v_in - v_out, v_counted, v_note,
            rf_staff_id(g.id), auth.uid(), p_op_id, v_at)
    returning * into c;
    return jsonb_build_object('close_id', c.id, 'day', c.day, 'cash_in', v_in, 'cash_out', v_out,
      'expected_cash', c.expected_cash, 'counted_cash', c.counted_cash, 'diff', c.counted_cash - c.expected_cash);

  else
    raise exception 'bad_input';
  end if;
end $$;

-- ================================================================ sync
-- p_ops: [{op_id, kind, at, ...}] in the order they happened, at most 200. Each op is applied once: a resent op_id
-- returns the stored answer ("replayed": true). Refusals with a short code are stored too, so they are stable.
create or replace function public.desk_sync(p_gym text, p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; op jsonb; v_id uuid; d desk_ops; v_res jsonb; v_out jsonb := '[]'::jsonb; v_code text; v_kind text;
begin
  g := rf_gym_for(p_gym, 'desk');
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' then raise exception 'bad_input'; end if;
  if jsonb_array_length(p_ops) > 200 then raise exception 'limit'; end if;
  for op in select * from jsonb_array_elements(p_ops) loop
    v_id := null;
    begin
      v_id := (op ->> 'op_id')::uuid;
    exception when others then v_id := null;
    end;
    if jsonb_typeof(op) <> 'object' or v_id is null then
      v_out := v_out || jsonb_build_object('op_id', case when jsonb_typeof(op) = 'object' then op -> 'op_id' end,
                                           'ok', false, 'code', 'bad_input');
      continue;
    end if;
    v_kind := left(coalesce(op ->> 'kind', '?'), 20);
    select * into d from desk_ops where op_id = v_id;
    if found then
      if d.gym_id <> g.id then
        v_out := v_out || jsonb_build_object('op_id', v_id, 'ok', false, 'code', 'dup');
      else
        v_out := v_out || jsonb_build_object('op_id', v_id, 'ok', d.ok, 'code', d.code, 'result', d.result, 'replayed', true);
      end if;
      continue;
    end if;
    begin
      insert into desk_ops (op_id, gym_id, kind, at, by_user, ok) values (v_id, g.id, v_kind, rf_at(op ->> 'at'), auth.uid(), true);
      v_res := rf_desk_apply(g, op, v_id);
      update desk_ops set result = v_res where op_id = v_id;
      perform rf_audit(g.id, 'desk_' || v_kind, v_id::text, v_res);
      v_out := v_out || jsonb_build_object('op_id', v_id, 'ok', true, 'result', v_res);
    exception
      when unique_violation then
        -- the same op arrived through a parallel sync: answer with what that one stored
        select * into d from desk_ops where op_id = v_id;
        if found and d.gym_id = g.id then
          v_out := v_out || jsonb_build_object('op_id', v_id, 'ok', d.ok, 'code', d.code, 'result', d.result, 'replayed', true);
        else
          v_out := v_out || jsonb_build_object('op_id', v_id, 'ok', false, 'code', 'dup');
        end if;
      when others then
        v_code := case when sqlerrm ~ '^[a-z_]+$' then sqlerrm else null end;
        if v_code is not null then
          insert into desk_ops (op_id, gym_id, kind, at, by_user, ok, code)
          values (v_id, g.id, v_kind, rf_at(op ->> 'at'), auth.uid(), false, v_code)
          on conflict (op_id) do nothing;
        end if;
        v_out := v_out || jsonb_build_object('op_id', v_id, 'ok', false, 'code', coalesce(v_code, 'bad_input'));
    end;
  end loop;
  return jsonb_build_object('results', v_out, 'server_time', clock_timestamp());
end $$;

-- the close_day op as a direct call (online)
create or replace function public.close_day(p_gym text, p_counted_cash int, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_res jsonb;
begin
  g := rf_gym_for(p_gym, 'desk');
  v_res := rf_desk_apply(g, jsonb_build_object('kind', 'close_day', 'counted_cash', p_counted_cash, 'note', p_note), null);
  perform rf_audit(g.id, 'desk_close_day', null, v_res);
  return v_res;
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
  if rf_staff_sig(g.qr_secret, v_bucket) <> v_parts[3] then raise exception 'bad_token'; end if;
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
    select w.w_start, w.w_end into v_ws, v_we from rf_shift_window(s.shift, rf_today()) w;
    if v_ws is not null then v_late := greatest(0, floor(extract(epoch from a.at - v_ws) / 60)::int); end if;
  end if;
  perform rf_audit(g.id, 'staff_clock_' || v_kind, s.id::text, jsonb_build_object('flags', to_jsonb(v_flags),
                   'distance_m', round(v_dist::numeric)));
  return jsonb_build_object('kind', v_kind, 'at', a.at, 'late_minutes', v_late, 'flags', to_jsonb(v_flags),
    'name', s.name, 'distance_m', round(v_dist::numeric)::int);
end $$;

-- ================================================================ PIN reset
-- members: perm desk; staff: perm staff. Sets a new random 6 digit PIN on the user's login and returns it once.
-- Refused (not_allowed) for owners, for non-phone accounts, and for people who hold a permission the caller lacks.
create or replace function public.desk_reset_pin(p_gym text, p_membership_id uuid default null, p_staff_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; s staff; v_user uuid; v_email text; v_pin text; v_my jsonb; v_name text; v_n int;
begin
  if (p_membership_id is null) = (p_staff_id is null) then raise exception 'bad_input'; end if;
  if p_membership_id is not null then
    g := rf_gym_for(p_gym, 'desk');
    select * into m from memberships where id = p_membership_id and gym_id = g.id;
    if not found then raise exception 'not_found'; end if;
    if m.user_id is null then raise exception 'not_found'; end if;   -- nobody signed up with this phone yet
    v_user := m.user_id; v_name := m.name;
  else
    g := rf_gym_for(p_gym, 'staff');
    select * into s from staff where id = p_staff_id and gym_id = g.id;
    if not found then raise exception 'not_found'; end if;
    if s.user_id is null then raise exception 'not_found'; end if;
    v_user := s.user_id; v_name := s.name;
  end if;
  if v_user = auth.uid() then raise exception 'not_allowed'; end if;
  if exists (select 1 from gyms where owner_id = v_user) then raise exception 'not_allowed'; end if;
  -- a reset must never hand over an account that can do more than the caller (in any gym)
  v_my := rf_perms(g.id);
  if not rf_is_owner(g.id) and exists (select 1 from staff x where x.user_id = v_user and x.active
                                        and (x.gym_id <> g.id or not rf_perm_subset(x.perms, v_my))) then
    raise exception 'not_allowed';
  end if;
  if rf_is_owner(g.id) and exists (select 1 from staff x where x.user_id = v_user and x.active and x.gym_id <> g.id) then
    raise exception 'not_allowed';
  end if;
  select email into v_email from auth.users where id = v_user;
  if v_email is null or lower(v_email) !~ '^p[0-9]{10,15}@m\.refka\.tech$' then raise exception 'not_allowed'; end if;
  v_n := ((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::int;
  v_pin := lpad(v_n::text, 6, '0');
  update auth.users set encrypted_password = crypt(v_pin, gen_salt('bf', 10)) where id = v_user;
  perform rf_audit(g.id, 'pin_reset', v_user::text,
                   jsonb_build_object('membership_id', p_membership_id, 'staff_id', p_staff_id, 'name', v_name));
  return jsonb_build_object('ok', true, 'pin', v_pin, 'name', v_name);
end $$;
