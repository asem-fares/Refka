-- Refka v1.1 internal helpers (rf_*), the updated visibility rule (F7) and the member number trigger.
-- Same rules as 0002: security definer, search_path = public, extensions, pg_temp, short error codes.
-- Every rf_* function is closed to anon and authenticated (0010_v11_grants.sql).

-- ================================================================ permissions

create or replace function public.rf_all_perms() returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select '{"desk":true,"expenses":true,"money":true,"members":true,"staff":true,"attendance":true,"settings":true,"train":true}'::jsonb
$$;

create or replace function public.rf_perm_keys() returns text[]
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select array['desk','expenses','money','members','staff','attendance','settings','train']
$$;

-- template defaults (the owner may change every flag afterwards)
create or replace function public.rf_role_perms(p_role text) returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case p_role
    when 'manager' then '{"desk":true,"expenses":true,"money":true,"members":true,"staff":true,"attendance":true,"settings":false,"train":true}'::jsonb
    when 'hr' then '{"desk":false,"expenses":false,"money":false,"members":true,"staff":true,"attendance":true,"settings":false,"train":false}'::jsonb
    when 'reception' then '{"desk":true,"expenses":true,"money":false,"members":false,"staff":false,"attendance":false,"settings":false,"train":false}'::jsonb
    when 'trainer' then '{"desk":false,"expenses":false,"money":false,"members":false,"staff":false,"attendance":false,"settings":false,"train":true}'::jsonb
    else '{"desk":false,"expenses":false,"money":false,"members":false,"staff":false,"attendance":false,"settings":false,"train":false}'::jsonb
  end
$$;

-- p_perm: one key, a comma list (any of them), 'any' (at least one true flag) or 'owner' (never true for staff)
create or replace function public.rf_perm_ok(p_perms jsonb, p_perm text) returns boolean
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case
    when p_perms is null or jsonb_typeof(p_perms) <> 'object' then false
    when p_perm is null or p_perm = 'any' then exists (select 1 from jsonb_each(p_perms) e where e.value = 'true'::jsonb)
    when p_perm = 'owner' then false
    else exists (select 1 from unnest(string_to_array(p_perm, ',')) k where (p_perms -> btrim(k)) = 'true'::jsonb)
  end
$$;

-- the caller's active staff row in a gym: linked by user id, or (not linked yet) matched by his login phone
create or replace function public.rf_staff_of(p_gym uuid) returns public.staff
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_phone text; s staff;
begin
  v_uid := auth.uid();
  if v_uid is null or p_gym is null then return null; end if;
  select * into s from staff where gym_id = p_gym and active and needs_login and user_id = v_uid;
  if found then return s; end if;
  v_phone := my_phone();
  if v_phone is null then return null; end if;
  select * into s from staff where gym_id = p_gym and active and needs_login and user_id is null and phone = v_phone;
  if found then return s; end if;
  return null;
end $$;

-- every active staff row of the caller (linked or phone matched), any gym
create or replace function public.rf_my_staff_rows() returns setof public.staff
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_phone text;
begin
  v_uid := auth.uid();
  if v_uid is null then return; end if;
  v_phone := my_phone();
  return query
    select s.* from staff s
    where s.active and s.needs_login
      and (s.user_id = v_uid or (s.user_id is null and v_phone is not null and s.phone = v_phone));
end $$;

-- links unlinked staff rows whose phone is the caller's login phone (volatile: called by write RPCs only)
create or replace function public.rf_staff_link() returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_phone text;
begin
  v_uid := auth.uid();
  if v_uid is null then return; end if;
  v_phone := my_phone();
  if v_phone is null then return; end if;
  update staff s set user_id = v_uid
  where s.user_id is null and s.active and s.needs_login and s.phone = v_phone
    and not exists (select 1 from staff x where x.gym_id = s.gym_id and x.user_id = v_uid);
end $$;

-- the caller's permissions in a gym: all flags for the owner, the staff row's flags, or null
create or replace function public.rf_perms(p_gym uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; s staff;
begin
  v_uid := auth.uid();
  if v_uid is null or p_gym is null then return null; end if;
  if exists (select 1 from gyms where id = p_gym and owner_id = v_uid) then return rf_all_perms(); end if;
  s := rf_staff_of(p_gym);
  if s.id is null then return null; end if;
  return s.perms;
end $$;

create or replace function public.rf_is_owner(p_gym uuid) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select auth.uid() is not null and exists (select 1 from public.gyms where id = p_gym and owner_id = auth.uid())
$$;

create or replace function public.rf_can(p_gym uuid, p_perm text) returns boolean
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
begin
  if p_gym is null then return false; end if;
  if rf_is_owner(p_gym) then return true; end if;
  return rf_perm_ok(rf_perms(p_gym), p_perm);
end $$;

-- the gym p_gym (id or slug) if the caller is its owner or an active staff with p_perm, else an error.
-- p_gym null: the caller's own gym, or the one gym where he is staff with p_perm.
-- Errors: not_owner (caller is neither an owner nor staff anywhere), not_allowed, bad_input (several gyms), not_found.
create or replace function public.rf_gym_for(p_gym text, p_perm text) returns public.gyms
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms; v_ids uuid[];
begin
  v_uid := rf_uid();
  if p_gym is null or btrim(p_gym) = '' then
    select * into g from gyms where owner_id = v_uid;
    if found then return g; end if;
    select array_agg(distinct s.gym_id) into v_ids from rf_my_staff_rows() s where rf_perm_ok(s.perms, p_perm);
    if coalesce(array_length(v_ids, 1), 0) = 1 then
      select * into g from gyms where id = v_ids[1];
      return g;
    end if;
    if coalesce(array_length(v_ids, 1), 0) > 1 then raise exception 'bad_input'; end if;
    if exists (select 1 from rf_my_staff_rows()) then raise exception 'not_allowed'; end if;
    raise exception 'not_owner';
  end if;
  g := rf_gym(p_gym);
  if g.owner_id = v_uid then return g; end if;
  if rf_perm_ok(rf_perms(g.id), p_perm) then return g; end if;
  raise exception 'not_allowed';
end $$;

-- for functions that find the gym from a row (payment, package, membership ...): the row's gym if the caller may
-- act there, else not_found (so other gyms' ids look unknown), or not_owner for someone who is neither owner nor staff
create or replace function public.rf_row_gym(p_gym uuid, p_perm text) returns public.gyms
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms;
begin
  v_uid := rf_uid();
  if p_gym is not null and rf_can(p_gym, p_perm) then
    select * into g from gyms where id = p_gym;
    return g;
  end if;
  if exists (select 1 from gyms where owner_id = v_uid) or exists (select 1 from rf_my_staff_rows()) then
    raise exception 'not_found';
  end if;
  raise exception 'not_owner';
end $$;

-- the caller's staff id in a gym (null for the owner)
create or replace function public.rf_staff_id(p_gym uuid) returns uuid
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare s staff;
begin
  if rf_is_owner(p_gym) then return null; end if;
  s := rf_staff_of(p_gym);
  return s.id;
end $$;

create or replace function public.rf_audit(p_gym uuid, p_action text, p_target text, p_detail jsonb default null)
returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  insert into audit_log (gym_id, actor_user, actor_staff_id, action, target, detail)
  values (p_gym, auth.uid(), rf_staff_id(p_gym), p_action, p_target, p_detail);
end $$;

-- ================================================================ time, money, input helpers

-- a client timestamp (desk offline ops): parsed, never in the future, never older than 7 days
create or replace function public.rf_at(p text) returns timestamptz
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v timestamptz;
begin
  if p is null or btrim(p) = '' or char_length(p) > 40 then return clock_timestamp(); end if;
  begin
    v := p::timestamptz;
  exception when others then return clock_timestamp();
  end;
  if v is null or v > clock_timestamp() then return clock_timestamp(); end if;
  if v < clock_timestamp() - interval '7 days' then return clock_timestamp() - interval '7 days'; end if;
  return v;
end $$;

create or replace function public.rf_cairo_day(p timestamptz) returns date
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select (p at time zone 'Africa/Cairo')::date
$$;

-- whole amount of money: integer 1 .. 10,000,000 (strings and numbers accepted), else bad_input
create or replace function public.rf_amount(p jsonb) returns int
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare v numeric;
begin
  if p is null or jsonb_typeof(p) not in ('number', 'string') then raise exception 'bad_input'; end if;
  begin
    v := (p #>> '{}')::numeric;
  exception when others then raise exception 'bad_input';
  end;
  if v is null or v <> trunc(v) or v <= 0 or v > 10000000 then raise exception 'bad_input'; end if;
  return v::int;
end $$;

create or replace function public.rf_method(p text) returns text
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
begin
  if p is null then return 'cash'; end if;
  if p not in ('cash', 'instapay', 'wallet', 'card') then raise exception 'bad_input'; end if;
  return p;
end $$;

-- short enum-like token for onboarding answers: lower case letters, digits, _ - +, at most p_max chars
create or replace function public.rf_token(p jsonb, p_max int) returns text
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare t text;
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  if jsonb_typeof(p) <> 'string' then raise exception 'bad_input'; end if;
  t := lower(btrim(p #>> '{}'));
  if t = '' then return null; end if;
  if char_length(t) > p_max or t !~ '^[a-z0-9_+-]+$' then raise exception 'bad_input'; end if;
  return t;
end $$;

create or replace function public.rf_money_add(p_gym uuid, p_dir text, p_amount int, p_method text, p_category text,
  p_note text, p_membership uuid, p_payment uuid, p_op uuid, p_at timestamptz) returns uuid
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid;
begin
  insert into money (gym_id, dir, amount, method, category, note, membership_id, staff_id, by_user, payment_id, op_id, at)
  values (p_gym, p_dir, p_amount, p_method, p_category, p_note, p_membership, rf_staff_id(p_gym), auth.uid(),
          p_payment, p_op, coalesce(p_at, clock_timestamp()))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.rf_money_json(x public.money) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', x.id, 'dir', x.dir, 'amount', x.amount, 'method', x.method, 'category', x.category,
    'note', x.note, 'membership_id', x.membership_id,
    'member', (select jsonb_build_object('name', m.name, 'member_no', m.member_no) from public.memberships m where m.id = x.membership_id),
    'staff_id', x.staff_id,
    'by', coalesce((select s.name from public.staff s where s.id = x.staff_id), case when x.staff_id is null then 'owner' end),
    'payment_id', x.payment_id, 'at', x.at, 'created_at', x.created_at)
$$;

-- new end date of a renewal: from max(day, current end, requested start) by the package months
create or replace function public.rf_renew_from(p_ends date, p_day date, p_starts date) returns date
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case when p_starts is null then greatest(p_day, coalesce(p_ends, p_day))
              else greatest(p_starts, coalesce(p_ends, p_starts)) end
$$;

-- ================================================================ QR v2 and staff codes (day keys)
-- day_key = hex(HMAC-SHA256(key = qr_secret as text, msg = 'day:' || YYYY-MM-DD))   (Cairo date)
-- member: sig = first 16 bytes hex of HMAC-SHA256(key = raw day key bytes, msg = membership_id || ':' || bucket60)
--         token = rf2.<membership_id>.<bucket60>.<sig>; code = (first 4 bytes of sig as uint32) mod 1,000,000, 6 digits
-- staff:  sig = first 16 bytes hex of HMAC-SHA256(key = raw day key bytes, msg = 'stf:' || bucket30)
--         token = stf.<bucket30>.<sig>
-- The day of a bucket is the Cairo date of its first second.

create or replace function public.rf_day_key(p_secret text, p_day date) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select encode(hmac(convert_to('day:' || to_char(p_day, 'YYYY-MM-DD'), 'UTF8'), convert_to(p_secret, 'UTF8'), 'sha256'), 'hex')
$$;

create or replace function public.rf_bucket_day(p_seconds bigint) returns date
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select (to_timestamp(p_seconds) at time zone 'Africa/Cairo')::date
$$;

create or replace function public.rf_qr2_sig(p_day_key text, p_membership uuid, p_bucket bigint) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select substr(encode(hmac(convert_to(p_membership::text || ':' || p_bucket::text, 'UTF8'), decode(p_day_key, 'hex'), 'sha256'), 'hex'), 1, 32)
$$;

create or replace function public.rf_qr2_code(p_sig text) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select lpad(((('x' || substr(p_sig, 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0')
$$;

create or replace function public.rf_qr2_token(p_secret text, p_membership uuid, p_bucket bigint) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select 'rf2.' || p_membership::text || '.' || p_bucket::text || '.'
         || public.rf_qr2_sig(public.rf_day_key(p_secret, public.rf_bucket_day(p_bucket * 60)), p_membership, p_bucket)
$$;

create or replace function public.rf_staff_sig(p_secret text, p_bucket bigint) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select substr(encode(hmac(convert_to('stf:' || p_bucket::text, 'UTF8'),
                            decode(public.rf_day_key(p_secret, public.rf_bucket_day(p_bucket * 30)), 'hex'), 'sha256'), 'hex'), 1, 32)
$$;

create or replace function public.rf_bucket60(p timestamptz default null) returns bigint
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select floor(extract(epoch from coalesce(p, clock_timestamp())) / 60)::bigint
$$;

-- which membership of gym g shows the 6 digit code p_code in bucket p_bucket or the one before (current wins).
-- Only members who joined (only they have the app that shows a code). null if none; bad_input if two match.
create or replace function public.rf_code_member(g public.gyms, p_code text, p_bucket bigint) returns uuid
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare k1 text; k0 text; v_ids uuid[];
begin
  if p_code is null or p_code !~ '^[0-9]{6}$' then return null; end if;
  k1 := rf_day_key(g.qr_secret, rf_bucket_day(p_bucket * 60));
  k0 := rf_day_key(g.qr_secret, rf_bucket_day((p_bucket - 1) * 60));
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

-- ================================================================ geofence
create or replace function public.rf_distance_m(p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision) returns double precision
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select 2 * 6371000 * asin(least(1, sqrt(
           power(sin(radians(p_lat2 - p_lat1) / 2), 2)
         + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2))))
$$;

-- ================================================================ shifts
-- shift: {"days":[0..6], "start":"HH:MM", "end":"HH:MM"} or a list of those. Minutes since midnight;
-- end <= start means the shift ends the next day; "24:00" = midnight at the end of the day.
create or replace function public.rf_hhmm(p text) returns int
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
begin
  if p is null or p !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$' then raise exception 'bad_input'; end if;
  return split_part(p, ':', 1)::int * 60 + split_part(p, ':', 2)::int;
end $$;

-- validated shift in the list form, or null
create or replace function public.rf_shift_clean(p jsonb) returns jsonb
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare v_list jsonb; b jsonb; v_out jsonb := '[]'::jsonb; v_days jsonb;
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  if jsonb_typeof(p) = 'object' then v_list := jsonb_build_array(p);
  elsif jsonb_typeof(p) = 'array' then v_list := p;
  else raise exception 'bad_input';
  end if;
  if jsonb_array_length(v_list) = 0 then return null; end if;
  if jsonb_array_length(v_list) > 14 then raise exception 'bad_input'; end if;
  for b in select * from jsonb_array_elements(v_list) loop
    if jsonb_typeof(b) <> 'object' or jsonb_typeof(b -> 'days') <> 'array'
       or jsonb_typeof(b -> 'start') <> 'string' or jsonb_typeof(b -> 'end') <> 'string' then
      raise exception 'bad_input';
    end if;
    if exists (select 1 from jsonb_object_keys(b) k where k not in ('days', 'start', 'end')) then raise exception 'bad_input'; end if;
    if exists (select 1 from jsonb_array_elements(b -> 'days') d
               where jsonb_typeof(d) <> 'number' or (d #>> '{}') !~ '^[0-6]$') then
      raise exception 'bad_input';
    end if;
    perform rf_hhmm(b ->> 'start');
    perform rf_hhmm(b ->> 'end');
    if b ->> 'start' = '24:00' or b ->> 'start' = b ->> 'end' then raise exception 'bad_input'; end if;
    select coalesce(jsonb_agg(distinct (d #>> '{}')::int), '[]'::jsonb) into v_days from jsonb_array_elements(b -> 'days') d;
    v_out := v_out || jsonb_build_object('days', v_days, 'start', b ->> 'start', 'end', b ->> 'end');
  end loop;
  return v_out;
end $$;

-- the shift window of one Cairo day: earliest start and latest end of the blocks that cover that weekday
create or replace function public.rf_shift_window(p_shift jsonb, p_day date, out w_start timestamptz, out w_end timestamptz)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare b jsonb; v_dow int; s int; e int;
begin
  w_start := null; w_end := null;
  if p_shift is null or jsonb_typeof(p_shift) <> 'array' then return; end if;
  v_dow := extract(dow from p_day)::int;
  for b in select * from jsonb_array_elements(p_shift) loop
    if exists (select 1 from jsonb_array_elements(b -> 'days') d where (d #>> '{}')::int = v_dow) then
      s := rf_hhmm(b ->> 'start');
      e := rf_hhmm(b ->> 'end');
      if e <= s then e := e + 1440; end if;
      if w_start is null or ((p_day::timestamp + make_interval(mins => s)) at time zone 'Africa/Cairo') < w_start then
        w_start := (p_day::timestamp + make_interval(mins => s)) at time zone 'Africa/Cairo';
      end if;
      if w_end is null or ((p_day::timestamp + make_interval(mins => e)) at time zone 'Africa/Cairo') > w_end then
        w_end := (p_day::timestamp + make_interval(mins => e)) at time zone 'Africa/Cairo';
      end if;
    end if;
  end loop;
end $$;

-- ================================================================ F7: who may use social features
-- the gym's record has a gender AND the member is 18+ by the gym-confirmed birth year, else the self-declared one
create or replace function public.rf_social(m public.memberships) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select m.id is not null and m.user_id is not null and m.gender is not null
     and coalesce(m.birth_year, (select p.birth_year from public.profiles p where p.user_id = m.user_id)) is not null
     and extract(year from public.rf_today())::int
         - coalesce(m.birth_year, (select p.birth_year from public.profiles p where p.user_id = m.user_id)) >= 18
$$;

-- the caller's active membership in a gym for social features: not_member, or not_allowed when social is off for him
create or replace function public.rf_member(p_gym text) returns public.memberships
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms; m memberships;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  select * into m from memberships where gym_id = g.id and user_id = v_uid;
  if not found or not rf_active(m) then raise exception 'not_member'; end if;
  if not rf_social(m) then raise exception 'not_allowed'; end if;
  return m;
end $$;

-- THE visibility rule, v1.1: as v1, but both sides must pass rf_social (gym gender recorded, adult); the v1 rule
-- "minors see minors" is gone because minors have no social features at all.
create or replace function public.can_see(viewer uuid, target uuid, gym uuid, p_known boolean default false)
returns boolean
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  pv profiles; pt profiles; mv memberships; mt memberships;
  v_settings jsonb; gv text; gt text;
begin
  if viewer is null or target is null or gym is null then return false; end if;
  if viewer = target then return true; end if;
  if exists (select 1 from blocks b
             where (b.blocker = viewer and b.blocked = target) or (b.blocker = target and b.blocked = viewer)) then
    return false;
  end if;
  select * into pv from profiles where user_id = viewer;
  if not found then return false; end if;
  select * into pt from profiles where user_id = target;
  if not found then return false; end if;
  if pt.vis = 'none' and not coalesce(p_known, false) then return false; end if;
  select * into mv from memberships where gym_id = gym and user_id = viewer;
  if not found or not rf_active(mv) or not rf_social(mv) then return false; end if;
  select * into mt from memberships where gym_id = gym and user_id = target;
  if not found or not rf_active(mt) or not rf_social(mt) then return false; end if;
  gv := mv.gender;
  gt := mt.gender;
  if gv = gt then return true; end if;
  select settings into v_settings from gyms where id = gym;
  if not coalesce((v_settings ->> 'cross') = 'true', false) then return false; end if;
  if coalesce(p_known, false) then
    return pv.vis <> 'gender' and pt.vis <> 'gender';
  end if;
  return pv.vis = 'all' and pt.vis = 'all';
end $$;

-- ================================================================ json builders (v1.1 additions)

create or replace function public.rf_membership_json(m public.memberships) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', m.id,
    'gym', (select public.rf_gym_brief(g) from public.gyms g where g.id = m.gym_id),
    'status', m.status, 'member_no', m.member_no,
    'package', public.rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends,
    'days_left', case when m.ends is null then null else m.ends - public.rf_today() end)
$$;

create or replace function public.rf_profile_json(p public.profiles) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('user_id', p.user_id, 'phone', p.phone, 'name', p.name, 'gender', p.gender,
    'birth_year', p.birth_year, 'bio', p.bio, 'goal', p.goal, 'level', p.level, 'times', to_jsonb(p.times),
    'vis', p.vis, 'avatar', p.avatar, 'created_at', p.created_at,
    'days_per_week', p.days_per_week, 'focus', p.focus, 'partner', p.partner, 'partner_pref', p.partner_pref,
    'years', p.years, 'onboarded', p.onboarded_at is not null)
$$;

create or replace function public.rf_gym_json(g public.gyms) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'name_ar', g.name_ar,
    'country', g.country, 'currency', g.currency, 'brand', g.brand, 'settings', g.settings, 'pay', g.pay,
    'status', g.status, 'created_at', g.created_at, 'geo', g.geo)
$$;

-- ================================================================ member numbers
create or replace function public.rf_member_no_trg() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if new.member_no is null then
    -- the gym row is locked by this statement, so two inserts can never get the same number
    update gyms set member_seq = member_seq + 1 where id = new.gym_id returning member_seq into new.member_no;
  end if;
  return new;
end $$;

drop trigger if exists rf_member_no on public.memberships;
create trigger rf_member_no before insert on public.memberships
  for each row execute function public.rf_member_no_trg();
