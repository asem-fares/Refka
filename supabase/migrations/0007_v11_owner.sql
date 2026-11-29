-- Refka v1.1 owner console functions. The v1 owner RPCs now accept permitted staff (rf_gym_for / rf_row_gym).
-- Functions that had no gym argument gain an optional trailing p_gym (id or slug; null = the caller's own gym, or
-- the one gym where he is staff). Those are dropped and re-created, so each name exists exactly once.
-- New: owner_update_member, owner_decide_pending, staff_*, owner_money, attendance_*.

drop function if exists public.owner_get_gym();
drop function if exists public.owner_update_gym(jsonb);
drop function if exists public.owner_upsert_package(jsonb);
drop function if exists public.owner_import_members(jsonb);
drop function if exists public.owner_go_live();
drop function if exists public.owner_home();
drop function if exists public.owner_members(text);
drop function if exists public.owner_scan(text);

-- ================================================================ helpers used here

create or replace function public.rf_perm_subset(p_a jsonb, p_b jsonb) returns boolean
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  -- every flag that is true in p_a is also true in p_b. "train" is ignored: it only lets a trainer log workouts for
  -- clients who linked him, so HR may hand it out without holding it
  select not exists (select 1 from jsonb_each(coalesce(p_a, '{}'::jsonb)) e
                     where e.key <> 'train' and e.value = 'true'::jsonb
                       and coalesce(p_b -> e.key, 'false'::jsonb) <> 'true'::jsonb)
$$;

create or replace function public.rf_staff_json(s public.staff) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'role_key', s.role_key,
    'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'perms', s.perms, 'shift', s.shift,
    'show_to_members', s.show_to_members, 'avatar', s.avatar, 'gender', s.gender, 'vis', s.vis,
    'linked', s.user_id is not null, 'has_device', s.device_id is not null, 'new_device', s.new_device_id is not null,
    'new_device_at', s.new_device_at, 'active', s.active, 'needs_login', s.needs_login, 'created_at', s.created_at)
$$;

-- writes a check-in unless one exists within 3 hours of p_at. true = written
create or replace function public.rf_checkin_at(p_gym uuid, p_membership uuid, p_via text, p_at timestamptz,
  p_expired boolean, p_op uuid default null) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if exists (select 1 from checkins where membership_id = p_membership
             and at > p_at - interval '3 hours' and at < p_at + interval '3 hours') then
    return false;
  end if;
  insert into checkins (gym_id, membership_id, at, via, expired, staff_id, by_user, op_id)
  values (p_gym, p_membership, p_at, p_via, coalesce(p_expired, false), rf_staff_id(p_gym), auth.uid(), p_op);
  return true;
end $$;

-- ================================================================ gym

create or replace function public.owner_create_gym(p_name text, p_name_ar text, p_slug text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_name text; v_name_ar text; v_slug text; g gyms;
begin
  v_uid := rf_uid();
  -- F17: member (phone) accounts cannot create gyms, so nobody can set up a look-alike gym from a member login
  if lower(coalesce(auth.jwt() ->> 'email', '')) like '%@m.refka.tech'
     or exists (select 1 from profiles where user_id = v_uid) then
    raise exception 'not_allowed';
  end if;
  v_name := rf_line(p_name);
  v_name_ar := rf_line(p_name_ar);
  if v_name is null or char_length(v_name) not between 2 and 60 then raise exception 'bad_input'; end if;
  if v_name_ar is not null and char_length(v_name_ar) > 60 then raise exception 'bad_input'; end if;
  v_slug := lower(btrim(coalesce(p_slug, '')));
  if v_slug !~ '^[a-z0-9]([a-z0-9-]{1,28})[a-z0-9]$' or v_slug ~ '--' or rf_reserved_slug(v_slug) then
    raise exception 'slug_bad';
  end if;
  if exists (select 1 from gyms where owner_id = v_uid) then raise exception 'dup'; end if;
  if exists (select 1 from gyms where slug = v_slug) then raise exception 'slug_taken'; end if;
  begin
    insert into gyms (slug, name, name_ar, owner_id) values (v_slug, v_name, v_name_ar, v_uid) returning * into g;
  exception when unique_violation then
    if exists (select 1 from gyms where owner_id = v_uid) then raise exception 'dup'; end if;
    raise exception 'slug_taken';
  end;
  insert into gym_staff (gym_id, user_id, role, name)
  values (g.id, v_uid, 'owner', rf_line(auth.jwt() -> 'user_metadata' ->> 'name'));
  perform rf_audit(g.id, 'gym_create', g.slug, null);
  return rf_gym_json(g);
end $$;

create or replace function public.owner_get_gym(p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms;
begin
  v_uid := rf_uid();
  if p_gym is null or btrim(p_gym) = '' then
    select * into g from gyms where owner_id = v_uid;
    if not found then
      if not exists (select 1 from rf_my_staff_rows()) then return null; end if;
      g := rf_gym_for(null, 'any');
    end if;
  else
    g := rf_gym_for(p_gym, 'any');
  end if;
  return jsonb_build_object(
    'gym', rf_gym_json(g),
    'packages', (select coalesce(jsonb_agg(rf_pkg_json(p) order by p.sort, p.price, p.created_at), '[]'::jsonb)
                 from packages p where p.gym_id = g.id and p.deleted_at is null),
    'counts', (select jsonb_build_object(
                 'members', count(*) filter (where m.status in ('listed', 'active', 'pending')),
                 'active',  count(*) filter (where m.status = 'active'),
                 'listed',  count(*) filter (where m.status = 'listed'),
                 'guests',  count(*) filter (where m.status = 'guest'),
                 'pending', count(*) filter (where m.status = 'pending'))
               from memberships m where m.gym_id = g.id),
    'perms', rf_perms(g.id),
    'is_owner', g.owner_id = v_uid);
end $$;

create or replace function public.owner_update_gym(p_patch jsonb, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; k text; v jsonb; t text;
  v_brand jsonb; v_settings jsonb; v_pay jsonb; v_geo jsonb; v_lat double precision; v_lng double precision; v_r int;
begin
  g := rf_gym_for(p_gym, 'settings');
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p_patch) x
             where x not in ('name', 'name_ar', 'brand', 'settings', 'pay', 'geo')) then
    raise exception 'bad_input';
  end if;

  if p_patch ? 'name' then
    t := rf_line(p_patch ->> 'name');
    if jsonb_typeof(p_patch -> 'name') <> 'string' or t is null or char_length(t) not between 2 and 60 then
      raise exception 'bad_input';
    end if;
    g.name := t;
  end if;

  if p_patch ? 'name_ar' then
    if jsonb_typeof(p_patch -> 'name_ar') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := rf_line(p_patch ->> 'name_ar');
    if t is not null and char_length(t) > 60 then raise exception 'bad_input'; end if;
    g.name_ar := t;
  end if;

  if p_patch ? 'brand' then
    if jsonb_typeof(p_patch -> 'brand') <> 'object' then raise exception 'bad_input'; end if;
    v_brand := g.brand;
    for k, v in select * from jsonb_each(p_patch -> 'brand') loop
      if k in ('primary', 'accent') then
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$' then
          v_brand := v_brand || jsonb_build_object(k, v #>> '{}');
        else raise exception 'bad_input';
        end if;
      elsif k = 'logo' then
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (
                rf_img_ok(v #>> '{}', 205000)
                or ((v #>> '{}') ~ '^https://[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$' and char_length(v #>> '{}') <= 300)) then
          v_brand := v_brand || jsonb_build_object(k, v #>> '{}');
        else raise exception 'bad_input';
        end if;
      else
        raise exception 'bad_input';
      end if;
    end loop;
    g.brand := v_brand;
  end if;

  if p_patch ? 'settings' then
    if jsonb_typeof(p_patch -> 'settings') <> 'object' then raise exception 'bad_input'; end if;
    v_settings := g.settings;
    for k, v in select * from jsonb_each(p_patch -> 'settings') loop
      if k = 'cross' and jsonb_typeof(v) = 'boolean' then
        v_settings := v_settings || jsonb_build_object(k, v);
      elsif k = 'posts' and jsonb_typeof(v) = 'string' and (v #>> '{}') in ('all', 'approve', 'off') then
        v_settings := v_settings || jsonb_build_object(k, v);
      else
        raise exception 'bad_input';
      end if;
    end loop;
    g.settings := v_settings;
  end if;

  if p_patch ? 'pay' then
    if jsonb_typeof(p_patch -> 'pay') <> 'object' then raise exception 'bad_input'; end if;
    v_pay := g.pay;
    for k, v in select * from jsonb_each(p_patch -> 'pay') loop
      if k = 'cash' and jsonb_typeof(v) = 'boolean' then
        v_pay := v_pay || jsonb_build_object(k, v);
      elsif k in ('instapay', 'wallet') then
        t := case when jsonb_typeof(v) = 'string' then rf_line(v #>> '{}') end;
        if jsonb_typeof(v) not in ('string', 'null') then raise exception 'bad_input'; end if;
        if t is null then v_pay := v_pay - k;
        elsif (k = 'instapay' and char_length(t) <= 100) or (k = 'wallet' and char_length(t) <= 30) then
          v_pay := v_pay || jsonb_build_object(k, t);
        else raise exception 'bad_input';
        end if;
      else
        raise exception 'bad_input';
      end if;
    end loop;
    g.pay := v_pay;
  end if;

  if p_patch ? 'geo' then
    v_geo := p_patch -> 'geo';
    if jsonb_typeof(v_geo) = 'null' then
      g.geo := null;
    elsif jsonb_typeof(v_geo) = 'object'
          and not exists (select 1 from jsonb_object_keys(v_geo) x where x not in ('lat', 'lng', 'radius_m'))
          and jsonb_typeof(v_geo -> 'lat') = 'number' and jsonb_typeof(v_geo -> 'lng') = 'number'
          and coalesce(jsonb_typeof(v_geo -> 'radius_m'), 'null') in ('number', 'null') then
      v_lat := (v_geo ->> 'lat')::double precision;
      v_lng := (v_geo ->> 'lng')::double precision;
      v_r := coalesce(round((v_geo ->> 'radius_m')::numeric)::int, 120);
      if v_lat not between -90 and 90 or v_lng not between -180 and 180 or v_r not between 20 and 2000 then
        raise exception 'bad_input';
      end if;
      g.geo := jsonb_build_object('lat', v_lat, 'lng', v_lng, 'radius_m', v_r);
    else
      raise exception 'bad_input';
    end if;
  end if;

  update gyms set name = g.name, name_ar = g.name_ar, brand = g.brand, settings = g.settings, pay = g.pay, geo = g.geo
  where id = g.id;
  if g.status = 'live' then perform rf_check_live(g.id); end if;
  perform rf_audit(g.id, 'gym_update', g.slug, p_patch - 'brand');
  return rf_gym_json(g);
end $$;

create or replace function public.owner_upsert_package(p jsonb, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; r packages; v_new boolean := true; v_id uuid;
begin
  g := rf_gym_for(p_gym, 'settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x
             where x not in ('id', 'name', 'name_ar', 'months', 'price', 'before_price', 'until', 'active', 'sort')) then
    raise exception 'bad_input';
  end if;

  v_id := rf_uuid(p ->> 'id');
  if v_id is not null then
    select * into r from packages where id = v_id and gym_id = g.id and deleted_at is null for update;
    if not found then raise exception 'not_found'; end if;
    v_new := false;
  else
    if (select count(*) from packages where gym_id = g.id and deleted_at is null) >= 20 then
      raise exception 'limit';
    end if;
    r.active := true;
    r.sort := 0;
  end if;

  if p ? 'name' then r.name := rf_line(p ->> 'name'); end if;
  if p ? 'name_ar' then r.name_ar := rf_line(p ->> 'name_ar'); end if;
  if p ? 'months' then r.months := rf_int(p ->> 'months'); end if;
  if p ? 'price' then r.price := rf_int(p ->> 'price'); end if;
  if p ? 'before_price' then r.before_price := rf_int(p ->> 'before_price'); end if;
  if p ? 'until' then r.until := rf_date(p ->> 'until'); end if;
  if p ? 'active' then
    if jsonb_typeof(p -> 'active') <> 'boolean' then raise exception 'bad_input'; end if;
    r.active := (p ->> 'active')::boolean;
  end if;
  if p ? 'sort' and jsonb_typeof(p -> 'sort') <> 'null' then r.sort := rf_int(p ->> 'sort'); end if;

  if r.name is null or char_length(r.name) > 60 then raise exception 'bad_input'; end if;
  if r.name_ar is not null and char_length(r.name_ar) > 60 then raise exception 'bad_input'; end if;
  if r.months is null or r.months not between 1 and 36 then raise exception 'bad_input'; end if;
  if r.price is null or r.price <= 0 or r.price > 10000000 then raise exception 'bad_input'; end if;
  if r.sort is null or r.sort not between -100000 and 100000 then raise exception 'bad_input'; end if;
  if r.before_price is not null then
    if r.until is null then raise exception 'before_needs_until'; end if;
    if r.before_price <= r.price or r.before_price > 10000000 then raise exception 'bad_input'; end if;
  end if;

  if v_new then
    insert into packages (gym_id, name, name_ar, months, price, before_price, until, active, sort)
    values (g.id, r.name, r.name_ar, r.months, r.price, r.before_price, r.until, r.active, r.sort)
    returning * into r;
  else
    update packages set name = r.name, name_ar = r.name_ar, months = r.months, price = r.price,
      before_price = r.before_price, until = r.until, active = r.active, sort = r.sort
    where id = r.id returning * into r;
  end if;
  if g.status = 'live' then perform rf_check_live(g.id); end if;
  perform rf_audit(g.id, 'package_upsert', r.id::text, rf_pkg_json(r));
  return rf_pkg_json(r);
end $$;

create or replace function public.owner_delete_package(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_row_gym((select gym_id from packages where id = p_id), 'settings');
  update packages set deleted_at = now(), active = false
  where id = p_id and gym_id = g.id and deleted_at is null;
  if not found then raise exception 'not_found'; end if;
  if g.status = 'live' then perform rf_check_live(g.id); end if;
  perform rf_audit(g.id, 'package_delete', p_id::text, null);
  return jsonb_build_object('ok', true);
end $$;

-- errors[].row is the 0 based index in p_rows; codes: bad_row, bad_phone, bad_name, bad_gender, bad_package, bad_date,
-- bad_year. v1.1: optional birth_year (the gym-confirmed birth year).
create or replace function public.owner_import_members(p_rows jsonb, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; r jsonb; i int := -1;
  v_added int := 0; v_updated int := 0; v_errors jsonb := '[]'::jsonb;
  v_phone text; v_name text; v_gender text; v_pkg packages; v_pkg_id uuid; v_starts date; v_ends date; v_year int;
  m memberships; v_code text; v_cur int;
begin
  g := rf_gym_for(p_gym, 'members');
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'bad_input'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'limit'; end if;
  v_cur := extract(year from rf_today())::int;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_code := null; v_pkg_id := null; v_starts := null; v_ends := null; v_gender := null; v_year := null;
    if jsonb_typeof(r) <> 'object' then
      v_code := 'bad_row';
    else
      v_phone := rf_phone(r ->> 'phone');
      v_name := rf_line(r ->> 'name');
      if v_phone is null then v_code := 'bad_phone';
      elsif v_name is null or char_length(v_name) not between 2 and 60 then v_code := 'bad_name';
      end if;
      if v_code is null and coalesce(btrim(r ->> 'gender'), '') <> '' then
        v_gender := rf_gender(r ->> 'gender');
        if v_gender is null then v_code := 'bad_gender'; end if;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'package_id'), '') <> '' then
        begin
          select * into v_pkg from packages
          where id = (r ->> 'package_id')::uuid and gym_id = g.id and deleted_at is null;
          if found then v_pkg_id := v_pkg.id; else v_code := 'bad_package'; end if;
        exception when others then v_code := 'bad_package';
        end;
      end if;
      if v_code is null and coalesce(btrim(r ->> 'birth_year'), '') <> '' then
        begin
          v_year := (r ->> 'birth_year')::int;
          if v_year not between v_cur - 100 and v_cur - 3 then v_code := 'bad_year'; end if;
        exception when others then v_code := 'bad_year';
        end;
      end if;
      if v_code is null then
        begin
          v_starts := rf_date(r ->> 'starts');
          v_ends := rf_date(r ->> 'ends');
          if v_starts is not null and v_ends is not null and v_ends < v_starts then v_code := 'bad_date'; end if;
          if v_starts is not null and v_ends is null and v_pkg_id is not null then
            v_ends := (v_starts + make_interval(months => v_pkg.months))::date;
          end if;
        exception when others then v_code := 'bad_date';
        end;
      end if;
    end if;

    if v_code is not null then
      v_errors := v_errors || jsonb_build_object('row', i, 'code', v_code);
      continue;
    end if;

    select * into m from memberships where gym_id = g.id and phone = v_phone for update;
    if found then
      update memberships set
        name = v_name,
        gender = coalesce(v_gender, gender),
        birth_year = coalesce(v_year, birth_year),
        package_id = coalesce(v_pkg_id, package_id),
        starts = coalesce(v_starts, starts),
        ends = coalesce(v_ends, ends),
        status = case when status = 'guest' then 'active' else status end
      where id = m.id;
      v_updated := v_updated + 1;
    else
      insert into memberships (gym_id, phone, name, gender, birth_year, package_id, starts, ends, status)
      values (g.id, v_phone, v_name, v_gender, v_year, v_pkg_id, v_starts, v_ends, 'listed');
      v_added := v_added + 1;
    end if;
  end loop;

  perform rf_audit(g.id, 'members_import', null, jsonb_build_object('added', v_added, 'updated', v_updated));
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'errors', v_errors);
end $$;

create or replace function public.owner_go_live(p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_gym_for(p_gym, 'settings');
  perform rf_check_live(g.id);
  update gyms set status = 'live' where id = g.id returning * into g;
  perform rf_audit(g.id, 'gym_live', g.slug, null);
  return rf_gym_json(g);
end $$;

-- ================================================================ home

create or replace function public.owner_home(p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_perms jsonb; v_needs jsonb; v_stats jsonb; v_money jsonb := null; v_month jsonb := null;
  v_pay boolean; v_mem boolean; v_mod boolean; v_staff boolean;
begin
  g := rf_gym_for(p_gym, 'any');
  v_perms := rf_perms(g.id);
  v_pay := rf_perm_ok(v_perms, 'desk,money');
  v_mem := rf_perm_ok(v_perms, 'desk,members');
  v_mod := rf_perm_ok(v_perms, 'members');
  v_staff := rf_perm_ok(v_perms, 'staff');

  select coalesce(jsonb_agg(n.j order by n.at), '[]'::jsonb) into v_needs from (
    select x.at, x.j from (
      -- payments waiting for a decision
      select pay.created_at as at, jsonb_build_object('k', 'pay', 'id', pay.id, 'at', pay.created_at, 'name', m.name,
               'phone', m.phone, 'membership_id', m.id, 'member_no', m.member_no, 'amount', pay.amount,
               'method', pay.method, 'ref', pay.ref,
               'package', rf_pkg_brief(pay.package_id), 'ends', m.ends, 'member_status', m.status) as j
      from payments pay join memberships m on m.id = pay.membership_id
      where v_pay and pay.gym_id = g.id and pay.status = 'pending'
      union all
      -- people who joined but are not on the list
      select m.created_at, jsonb_build_object('k', 'guest', 'id', m.id, 'at', m.created_at, 'name', m.name,
               'phone', m.phone, 'gender', m.gender, 'member_no', m.member_no)
      from memberships m where v_mem and m.gym_id = g.id and m.status = 'guest'
      union all
      -- F1: someone signed in with a listed phone and claims to be that member
      select coalesce(m.claimed_at, m.created_at), jsonb_build_object('k', 'pending', 'id', m.id,
               'at', coalesce(m.claimed_at, m.created_at), 'name', m.name, 'phone', m.phone, 'gender', m.gender,
               'member_no', m.member_no,
               'claimed_name', (select p.name from profiles p where p.user_id = m.user_id),
               'claimed_gender', (select p.gender from profiles p where p.user_id = m.user_id))
      from memberships m where v_mem and m.gym_id = g.id and m.status = 'pending'
      union all
      -- reports always reach the owner with the post attached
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
      -- posts waiting for approval; the owner sees a post only if its author has vis = 'all'
      select po.at, jsonb_build_object('k', 'post', 'id', po.id, 'at', po.at, 'name', p.name,
               'body', po.body, 'img', po.img)
      from posts po join profiles p on p.user_id = po.by_user
      where v_mod and po.gym_id = g.id and po.status = 'pending' and p.vis = 'all'
      union all
      -- a staff member clocked in from a phone that is not his registered one
      select s.new_device_at, jsonb_build_object('k', 'new_device', 'id', s.id, 'at', s.new_device_at, 'name', s.name,
               'role_label', s.role_label, 'role_key', s.role_key)
      from staff s where v_staff and s.gym_id = g.id and s.active and s.new_device_id is not null
    ) x order by x.at limit 200
  ) n;

  select jsonb_build_object(
    'members', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active', 'pending')),
    'active_now', (select count(distinct c.membership_id) from checkins c
                   where c.gym_id = g.id and c.at > now() - interval '2 hours'),
    'checkins_today', (select count(*) from checkins c where c.gym_id = g.id and c.at >= rf_day_start()),
    'expiring_7d', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active')
                    and m.ends between rf_today() and rf_today() + 7),
    'refkas', (select count(*) from refkas r where r.gym_id = g.id and r.ended_at is null),
    'trained_expired_today', (select count(*) from checkins c where c.gym_id = g.id and c.expired and c.at >= rf_day_start()),
    'staff_in', (select count(*) from staff s where s.gym_id = g.id and s.active
                 and (select a.kind from attendance a where a.staff_id = s.id and a.at > now() - interval '16 hours'
                      order by a.at desc limit 1) = 'in')
  ) into v_stats;

  if rf_perm_ok(v_perms, 'money') then
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0))
    into v_money from money where gym_id = g.id and at >= rf_day_start();
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0))
    into v_month from money
    where gym_id = g.id and at >= (date_trunc('month', rf_today()::timestamp) at time zone 'Africa/Cairo');
  end if;

  return jsonb_build_object('gym', rf_gym_json(g), 'needs', v_needs, 'stats', v_stats,
    'money_today', v_money, 'money_month', v_month, 'perms', v_perms, 'is_owner', rf_is_owner(g.id));
end $$;

-- ================================================================ members

create or replace function public.owner_members(p_q text default '', p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_q text; v_digits text; v_no int;
begin
  g := rf_gym_for(p_gym, 'members,desk');
  v_q := lower(coalesce(rf_line(left(p_q, 80)), ''));
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  if v_q ~ '^#?[0-9]{1,7}$' then v_no := regexp_replace(v_q, '[^0-9]', '', 'g')::int; end if;   -- member number
  if v_digits ~ '^0[0-9]' then v_digits := substr(v_digits, 2); end if;   -- 010.. also finds +2010..
  return (
    select coalesce(jsonb_agg(x.j order by x.name, x.id), '[]'::jsonb) from (
      select m.name, m.id, jsonb_build_object('id', m.id, 'member_no', m.member_no, 'name', m.name, 'phone', m.phone,
               'gender', m.gender, 'birth_year', m.birth_year,
               'status', m.status, 'package', rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends,
               'joined', m.user_id is not null,
               'claimed_name', case when m.status = 'pending' then (select p.name from profiles p where p.user_id = m.user_id) end,
               'last_checkin', (select max(c.at) from checkins c where c.membership_id = m.id)) as j
      from memberships m
      where m.gym_id = g.id
        and (v_q = '' or position(v_q in lower(m.name)) > 0
             or (v_digits <> '' and position(v_digits in m.phone) > 0)
             or (v_no is not null and m.member_no = v_no))
      order by m.name, m.id
      limit 2000
    ) x);
end $$;

-- edit one member's gym record (perm members): name, gender, birth_year, package_id, starts, ends
create or replace function public.owner_update_member(p_membership_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; t text; v_pkg packages; v_cur int;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'members');
  select * into m from memberships where id = p_membership_id and gym_id = g.id for update;
  if not found then raise exception 'not_found'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x
             where x not in ('name', 'gender', 'birth_year', 'package_id', 'starts', 'ends')) then
    raise exception 'bad_input';
  end if;
  v_cur := extract(year from rf_today())::int;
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
  if m.starts is not null and m.ends is not null and m.ends < m.starts then raise exception 'bad_input'; end if;
  if m.ends is not null and (m.ends > rf_today() + 3660 or m.ends < rf_today() - 3660) then raise exception 'bad_input'; end if;
  update memberships set name = m.name, gender = m.gender, birth_year = m.birth_year, package_id = m.package_id,
    starts = m.starts, ends = m.ends
  where id = m.id;
  perform rf_audit(g.id, 'member_update', m.id::text, p);
  return jsonb_build_object('ok', true, 'id', m.id, 'member_no', m.member_no, 'name', m.name, 'gender', m.gender,
    'birth_year', m.birth_year, 'package', rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends, 'status', m.status);
end $$;

create or replace function public.owner_decide_payment(p_id uuid, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; pay payments; m memberships; pk packages; v_from date; v_ends date; v_money uuid;
begin
  g := rf_row_gym((select gym_id from payments where id = p_id), 'desk,money');
  if p_ok is null then raise exception 'bad_input'; end if;
  select * into pay from payments where id = p_id and gym_id = g.id and status = 'pending' for update;
  if not found then raise exception 'not_found'; end if;

  if p_ok then
    select * into m from memberships where id = pay.membership_id and gym_id = g.id for update;
    if not found then raise exception 'not_found'; end if;
    if m.status = 'pending' then raise exception 'pending_identity'; end if;
    select * into pk from packages where id = pay.package_id and gym_id = g.id;
    if not found then raise exception 'not_found'; end if;
    v_from := greatest(rf_today(), coalesce(m.ends, rf_today()));
    v_ends := (v_from + make_interval(months => pk.months))::date;
    update memberships set
      package_id = pk.id,
      starts = case when m.starts is null or m.ends is null or m.ends < rf_today() then rf_today() else m.starts end,
      ends = v_ends,
      status = case when m.user_id is not null then 'active' else m.status end
    where id = m.id;
    v_money := rf_money_add(g.id, 'in', pay.amount, pay.method, 'membership', pay.ref, m.id, pay.id, null, clock_timestamp());
  end if;

  update payments set status = case when p_ok then 'ok' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), staff_id = rf_staff_id(g.id)
  where id = pay.id;
  perform rf_audit(g.id, case when p_ok then 'payment_ok' else 'payment_reject' end, pay.id::text,
                   jsonb_build_object('amount', pay.amount, 'method', pay.method, 'membership_id', pay.membership_id));
  return jsonb_build_object('ok', true, 'ends', v_ends, 'money_id', v_money);
end $$;

-- guests (not on the list) and, since v1.1, pending identity claims (F1). For a pending claim:
-- ok = the claim is confirmed (active, keeps the listed package and dates unless p_package_id / p_ends are given),
-- not ok = back to listed, the user is unlinked and may not claim this phone again.
create or replace function public.owner_decide_guest(p_membership_id uuid, p_ok boolean,
  p_package_id uuid default null, p_ends date default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; pk packages; v_ends date;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'desk,members');
  if p_ok is null then raise exception 'bad_input'; end if;
  select * into m from memberships where id = p_membership_id and gym_id = g.id and status in ('guest', 'pending') for update;
  if not found then raise exception 'not_found'; end if;

  if p_package_id is not null then
    select * into pk from packages where id = p_package_id and gym_id = g.id and deleted_at is null;
    if not found then raise exception 'not_found'; end if;
  end if;
  if p_ends is not null and (p_ends < rf_today() or p_ends > rf_today() + 3660) then
    raise exception 'bad_input';
  end if;

  if m.status = 'pending' then
    if not p_ok then
      update memberships set status = 'listed', user_id = null, claimed_at = null, rejected_user = m.user_id
      where id = m.id;
      perform rf_audit(g.id, 'claim_reject', m.id::text, jsonb_build_object('user', m.user_id));
      return jsonb_build_object('ok', true, 'status', 'listed');
    end if;
    v_ends := coalesce(p_ends, case when pk.id is not null
                                    then (greatest(rf_today(), coalesce(m.ends, rf_today())) + make_interval(months => pk.months))::date
                                    else m.ends end);
    update memberships set status = 'active', rejected_user = null,
      gender = coalesce(m.gender, (select p.gender from profiles p where p.user_id = m.user_id)),
      package_id = coalesce(pk.id, m.package_id),
      starts = case when pk.id is not null and (m.ends is null or m.ends < rf_today()) then rf_today() else m.starts end,
      ends = v_ends
    where id = m.id;
    perform rf_audit(g.id, 'claim_ok', m.id::text, jsonb_build_object('user', m.user_id));
    return jsonb_build_object('ok', true, 'ends', v_ends, 'status', 'active');
  end if;

  if not p_ok then
    delete from memberships where id = m.id;      -- cascades to his pending payment, if any
    perform rf_audit(g.id, 'guest_reject', m.id::text, jsonb_build_object('user', m.user_id, 'name', m.name));
    return jsonb_build_object('ok', true);
  end if;

  v_ends := coalesce(p_ends, case when pk.id is not null
                                  then (rf_today() + make_interval(months => pk.months))::date end);
  update memberships set status = 'active', package_id = pk.id, starts = rf_today(), ends = v_ends
  where id = m.id;
  perform rf_audit(g.id, 'guest_ok', m.id::text, jsonb_build_object('user', m.user_id));
  return jsonb_build_object('ok', true, 'ends', v_ends, 'status', 'active');
end $$;

-- F1 approve / reject an identity claim (same as owner_decide_guest on a pending membership)
create or replace function public.owner_decide_pending(p_membership_id uuid, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'desk,members');
  if not exists (select 1 from memberships where id = p_membership_id and gym_id = g.id and status = 'pending') then
    raise exception 'not_found';
  end if;
  return owner_decide_guest(p_membership_id, p_ok, null, null);
end $$;

create or replace function public.owner_decide_post(p_id uuid, p_action text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_row_gym((select gym_id from posts where id = p_id), 'members');
  if p_action is null or p_action not in ('approve', 'hide') then raise exception 'bad_input'; end if;
  update posts set status = case when p_action = 'approve' then 'live' else 'hidden' end
  where id = p_id and gym_id = g.id;
  if not found then raise exception 'not_found'; end if;
  perform rf_audit(g.id, 'post_' || p_action, p_id::text, null);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.owner_resolve_report(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_row_gym((select gym_id from reports where id = p_id), 'members');
  update reports set status = 'done' where id = p_id and gym_id = g.id;
  if not found then raise exception 'not_found'; end if;
  perform rf_audit(g.id, 'report_done', p_id::text, null);
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ scan and desk check-in (online)
-- p_token: rf1 (v1), rf2 (v1.1) token, or the 6 digit code (then the gym is p_gym or the caller's own).
-- Errors: bad_input (garbage, wrong gym, bad signature, unknown code), expired (old or reused token).
create or replace function public.owner_scan(p_token text, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; m memberships; v_parts text[]; v_bucket bigint; v_now bigint; v_written boolean; v_tok text;
  v_gym uuid; v_mid uuid; v_uid uuid;
begin
  v_uid := rf_uid();
  if p_token is null or char_length(p_token) > 120 then raise exception 'bad_input'; end if;
  v_tok := btrim(p_token);
  v_now := rf_bucket60();

  if v_tok ~ '^[0-9]{6}$' then
    g := rf_gym_for(p_gym, 'desk');
    v_mid := rf_code_member(g, v_tok, v_now);
    if v_mid is null then raise exception 'bad_input'; end if;
    select * into m from memberships where id = v_mid for update;
    v_bucket := case when rf_qr2_code(rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(v_now * 60)), m.id, v_now)) = v_tok
                     then v_now else v_now - 1 end;
  else
    v_parts := string_to_array(v_tok, '.');
    if array_length(v_parts, 1) is distinct from 4 or v_parts[1] not in ('rf1', 'rf2')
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
    if v_gym is null or not rf_can(v_gym, 'desk') then raise exception 'bad_input'; end if;  -- another gym's member
    if p_gym is not null and btrim(p_gym) <> '' and (rf_gym(p_gym)).id <> v_gym then raise exception 'bad_input'; end if;
    select * into g from gyms where id = v_gym;
    select * into m from memberships where id = v_parts[2]::uuid and gym_id = g.id for update;
    if v_parts[1] = 'rf1' then
      if rf_qr_sig(g.qr_secret, m.id, v_bucket) <> v_parts[4] then raise exception 'bad_input'; end if;
    else
      if rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(v_bucket * 60)), m.id, v_bucket) <> v_parts[4] then
        raise exception 'bad_input';
      end if;
    end if;
    if v_bucket > v_now then raise exception 'bad_input'; end if;
    if v_bucket < v_now - 1 then raise exception 'expired'; end if;   -- current and previous bucket only
  end if;

  if m.qr_used_bucket is not null and v_bucket <= m.qr_used_bucket then
    -- the camera often fires twice: the very same token within 10 s is answered again, anything else is a replay
    if v_bucket = m.qr_used_bucket and m.qr_used_at > clock_timestamp() - interval '10 seconds' then
      return jsonb_build_object('ok', true, 'valid', true, 'name', m.name, 'ends', m.ends, 'already', true,
        'membership_id', m.id, 'member_no', m.member_no);
    end if;
    raise exception 'expired';
  end if;

  if m.status <> 'active' or m.user_id is null or (m.ends is not null and m.ends < rf_today()) then
    return jsonb_build_object('ok', false, 'valid', false, 'name', m.name, 'ends', m.ends, 'already', false,
      'membership_id', m.id, 'member_no', m.member_no, 'status', m.status);
  end if;

  update memberships set qr_used_bucket = v_bucket, qr_used_at = clock_timestamp() where id = m.id;
  v_written := rf_checkin_at(g.id, m.id, 'qr', clock_timestamp(), false);
  if v_written then perform rf_audit(g.id, 'checkin', m.id::text, jsonb_build_object('via', 'qr')); end if;
  return jsonb_build_object('ok', true, 'valid', true, 'name', m.name, 'ends', m.ends, 'already', not v_written,
    'membership_id', m.id, 'member_no', m.member_no);
end $$;

create or replace function public.owner_checkin(p_membership_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; v_written boolean;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'desk');
  select * into m from memberships where id = p_membership_id and gym_id = g.id for update;
  if not found then raise exception 'not_found'; end if;
  if m.status in ('guest', 'pending') then raise exception 'not_member'; end if;
  if m.ends is not null and m.ends < rf_today() then raise exception 'expired'; end if;
  v_written := rf_checkin_at(g.id, m.id, 'desk', clock_timestamp(), false);
  if v_written then perform rf_audit(g.id, 'checkin', m.id::text, jsonb_build_object('via', 'desk')); end if;
  return jsonb_build_object('ok', true, 'already', not v_written);
end $$;

-- ================================================================ staff

create or replace function public.staff_list(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_gym_for(p_gym, 'staff');
  return (select coalesce(jsonb_agg(rf_staff_json(s) order by s.active desc, s.name, s.id), '[]'::jsonb)
          from staff s where s.gym_id = g.id);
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
    select id into v_id from staff where gym_id = g.id and phone = rf_phone(p ->> 'phone') and not active;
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
      v_phone := rf_phone(p ->> 'phone');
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

create or replace function public.staff_remove(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; r staff; v_me staff;
begin
  g := rf_row_gym((select gym_id from staff where id = p_id), 'staff');
  select * into r from staff where id = p_id and gym_id = g.id for update;
  if not found then raise exception 'not_found'; end if;
  if not rf_is_owner(g.id) then
    v_me := rf_staff_of(g.id);
    if r.id = v_me.id or not rf_perm_subset(r.perms, rf_perms(g.id)) then raise exception 'not_allowed'; end if;
  end if;
  update staff set active = false where id = r.id;
  update trainer_links set status = 'ended', ended_at = now() where staff_id = r.id and status <> 'ended';
  perform rf_audit(g.id, 'staff_remove', r.id::text, jsonb_build_object('name', r.name));
  return jsonb_build_object('ok', true);
end $$;

-- "this is his new phone": the device he last clocked in from becomes his device; with none waiting the binding is
-- cleared and the next clock-in binds the phone used then
create or replace function public.staff_reset_device(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; r staff; v_me staff;
begin
  g := rf_row_gym((select gym_id from staff where id = p_id), 'staff');
  select * into r from staff where id = p_id and gym_id = g.id for update;
  if not found then raise exception 'not_found'; end if;
  if not rf_is_owner(g.id) then
    v_me := rf_staff_of(g.id);
    if r.id = v_me.id or not rf_perm_subset(r.perms, rf_perms(g.id)) then raise exception 'not_allowed'; end if;
  end if;
  update staff set device_id = r.new_device_id, new_device_id = null, new_device_at = null where id = r.id;
  perform rf_audit(g.id, 'staff_device', r.id::text,
                   jsonb_build_object('approved', r.new_device_id is not null));
  return jsonb_build_object('ok', true, 'device', case when r.new_device_id is not null then 'approved' else 'cleared' end);
end $$;

-- ================================================================ money

create or replace function public.owner_money(p_gym text, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_from date; v_to date; v_a timestamptz; v_b timestamptz;
begin
  g := rf_gym_for(p_gym, 'money');
  v_from := coalesce(p_from, date_trunc('month', rf_today()::timestamp)::date);
  v_to := coalesce(p_to, rf_today());
  if v_to < v_from or v_to - v_from > 400 then raise exception 'bad_input'; end if;
  v_a := v_from::timestamp at time zone 'Africa/Cairo';
  v_b := (v_to + 1)::timestamp at time zone 'Africa/Cairo';
  return jsonb_build_object(
    'from', v_from, 'to', v_to,
    'totals', (select jsonb_build_object(
                 'in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                 'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                 'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0),
                 'cash_in', coalesce(sum(amount) filter (where dir = 'in' and method = 'cash'), 0),
                 'cash_out', coalesce(sum(amount) filter (where dir = 'out' and method = 'cash'), 0),
                 'count', count(*))
               from money where gym_id = g.id and at >= v_a and at < v_b),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'in', i, 'out', o) order by d), '[]'::jsonb) from (
                 select rf_cairo_day(at) d, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
                        coalesce(sum(amount) filter (where dir = 'out'), 0) o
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
                   'name', coalesce((select s.name from staff s where s.id = sid), 'owner'), 'in', i, 'out', o, 'count', n)
                   order by i desc), '[]'::jsonb) from (
                 select staff_id sid, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
                        coalesce(sum(amount) filter (where dir = 'out'), 0) o, count(*) n
                 from money where gym_id = g.id and at >= v_a and at < v_b group by 1) x),
    'rows', (select coalesce(jsonb_agg(rf_money_json(x) order by x.at desc, x.id), '[]'::jsonb) from (
                 select * from money where gym_id = g.id and at >= v_a and at < v_b order by at desc, id limit 200) x),
    'closes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'day', c.day, 'cash_in', c.cash_in,
                   'cash_out', c.cash_out, 'expected_cash', c.expected_cash, 'counted_cash', c.counted_cash,
                   'diff', c.counted_cash - c.expected_cash, 'note', c.note, 'at', c.at,
                   'by', coalesce((select s.name from staff s where s.id = c.staff_id), 'owner')) order by c.created_at desc), '[]'::jsonb)
               from day_closes c where c.gym_id = g.id and c.day between v_from and v_to));
end $$;

-- ================================================================ attendance

-- per staff over [p_from, p_to] (Cairo dates): days worked, minutes, late arrivals (more than 10 minutes after the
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
  v_a := p_from::timestamp at time zone 'Africa/Cairo';
  v_b := (p_to + 1)::timestamp at time zone 'Africa/Cairo';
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
        where y.kind = 'in' and rf_cairo_day(y.at) = d
      ) z;
      select w.w_start, w.w_end into v_ws, v_we from rf_shift_window(s.shift, d) w;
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
        'shift_today', (select jsonb_build_object('start', w.w_start, 'end', w.w_end) from rf_shift_window(s.shift, rf_today()) w
                        where w.w_start is not null)) as j
    from staff s
    left join lateral (select a.* from attendance a where a.staff_id = s.id and a.at > now() - interval '16 hours'
                       order by a.at desc, a.created_at desc limit 1) l on true
    where s.gym_id = g.id and s.active) x);
end $$;

-- p: {id, at?, kind?, note?, delete?} corrects a row (flag "edited"); {staff_id, kind, at, note?} adds a row.
-- Owner or staff with the staff perm, never on his own attendance.
create or replace function public.attendance_edit(p_gym text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; a attendance; s staff; v_me staff; v_at timestamptz; v_kind text; v_note text; v_id uuid;
begin
  g := rf_gym_for(p_gym, 'staff');
  v_me := rf_staff_of(g.id);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x where x not in ('id', 'staff_id', 'kind', 'at', 'note', 'delete')) then
    raise exception 'bad_input';
  end if;
  if p ? 'at' then
    begin
      v_at := (p ->> 'at')::timestamptz;
    exception when others then raise exception 'bad_input';
    end;
    if v_at is null or v_at > now() + interval '5 minutes' or v_at < now() - interval '400 days' then raise exception 'bad_input'; end if;
  end if;
  if p ? 'kind' then
    v_kind := p ->> 'kind';
    if v_kind is null or v_kind not in ('in', 'out') then raise exception 'bad_input'; end if;
  end if;
  if p ? 'note' then
    v_note := rf_line(p ->> 'note');
    if v_note is not null and char_length(v_note) > 200 then raise exception 'bad_input'; end if;
  end if;

  v_id := rf_uuid(p ->> 'id');
  if v_id is not null then
    select * into a from attendance where id = v_id and gym_id = g.id for update;
    if not found then raise exception 'not_found'; end if;
    if v_me.id is not null and a.staff_id = v_me.id then raise exception 'not_allowed'; end if;
    if coalesce(p ->> 'delete', 'false') = 'true' then
      delete from attendance where id = a.id;
      perform rf_audit(g.id, 'attendance_delete', a.id::text, jsonb_build_object('staff_id', a.staff_id, 'kind', a.kind, 'at', a.at));
      return jsonb_build_object('ok', true, 'deleted', true);
    end if;
    update attendance set at = coalesce(v_at, at), kind = coalesce(v_kind, kind),
      note = case when p ? 'note' then v_note else note end,
      flags = case when 'edited' = any (flags) then flags else flags || array['edited'] end,
      edited_by = auth.uid(), edited_at = now()
    where id = a.id returning * into a;
    perform rf_audit(g.id, 'attendance_edit', a.id::text, p);
  else
    select * into s from staff where id = rf_uuid(p ->> 'staff_id') and gym_id = g.id;
    if not found then raise exception 'not_found'; end if;
    if v_me.id is not null and s.id = v_me.id then raise exception 'not_allowed'; end if;
    if v_at is null or v_kind is null then raise exception 'bad_input'; end if;
    insert into attendance (gym_id, staff_id, kind, at, via, flags, note, by_user, edited_by, edited_at)
    values (g.id, s.id, v_kind, v_at, 'owner_edit', array['edited'], v_note, auth.uid(), auth.uid(), now())
    returning * into a;
    perform rf_audit(g.id, 'attendance_add', a.id::text, p);
  end if;
  return jsonb_build_object('ok', true, 'id', a.id, 'staff_id', a.staff_id, 'kind', a.kind, 'at', a.at, 'via', a.via,
    'flags', to_jsonb(a.flags), 'note', a.note);
end $$;
