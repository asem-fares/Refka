-- Refka v1.1 member app functions: F1 pending claims, F7 social gating, QR v2 with the 6 digit code, onboarding,
-- private body data, gym staff page, staff tab, workouts, trainer links, account deletion.

-- ================================================================ me, join, profile

create or replace function public.me() returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; p profiles; v_priv member_private;
begin
  v_uid := rf_uid();
  select * into p from profiles where user_id = v_uid;
  select * into v_priv from member_private where user_id = v_uid;
  return jsonb_build_object(
    'profile', case when p.user_id is null then null else rf_profile_json(p) end,
    'memberships', (select coalesce(jsonb_agg(rf_membership_json(m) order by m.created_at), '[]'::jsonb)
                    from memberships m where m.user_id = v_uid),
    'is_owner', exists (select 1 from gyms g where g.owner_id = v_uid),
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('gym', rf_gym_brief(g), 'staff_id', s.id,
                'role_key', s.role_key, 'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'perms', s.perms)
                order by g.name), '[]'::jsonb)
              from rf_my_staff_rows() s join gyms g on g.id = s.gym_id),
    'private', case when v_priv.user_id is null then null else jsonb_build_object('height_cm', v_priv.height_cm,
                 'weight_kg', v_priv.weight_kg, 'injuries', v_priv.injuries, 'updated_at', v_priv.updated_at) end);
end $$;

-- F1: a listed phone no longer activates directly. The membership becomes 'pending' (linked to the user) until the
-- owner or desk staff confirm it is him. A user whose claim was rejected cannot claim that phone again.
create or replace function public.member_join(p_slug text, p_name text, p_gender text, p_birth_year int)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_uid uuid; v_phone text; g gyms; p profiles; m memberships;
  v_name text; v_gender text; v_year int;
begin
  v_uid := rf_uid();
  v_phone := my_phone();
  if v_phone is null then raise exception 'bad_input'; end if;       -- not a phone account
  if p_slug is null or char_length(p_slug) > 64 then raise exception 'not_found'; end if;
  select * into g from gyms where slug = lower(btrim(p_slug)) and status = 'live';
  if not found then raise exception 'not_found'; end if;

  select * into m from memberships where gym_id = g.id and phone = v_phone for update;
  if m.id is not null and m.user_id is not null and m.user_id <> v_uid then raise exception 'dup'; end if;
  if m.id is not null and m.user_id is null and m.rejected_user = v_uid then raise exception 'not_allowed'; end if;

  select * into p from profiles where user_id = v_uid;
  if not found then
    v_name := rf_line(p_name);
    if v_name is null or char_length(v_name) not between 2 and 60 then raise exception 'bad_input'; end if;
    if p_gender is null or p_gender not in ('m', 'f') then raise exception 'bad_input'; end if;
    v_year := extract(year from rf_today())::int;
    if p_birth_year is null or p_birth_year < v_year - 90 or p_birth_year > v_year - 13 then
      raise exception 'bad_input';
    end if;
    -- when the gym already knows this phone's gender, the gym's record wins over the typed one
    v_gender := coalesce(m.gender, p_gender);
    begin
      insert into profiles (user_id, phone, name, gender, birth_year, vis)
      values (v_uid, v_phone, v_name, v_gender, p_birth_year, case when v_gender = 'f' then 'gender' else 'all' end)
      returning * into p;
    exception when unique_violation then raise exception 'dup';
    end;
  end if;
  -- an existing profile keeps its name, gender and birth year: they cannot be changed by joining again

  if m.id is null then
    select * into m from memberships where gym_id = g.id and user_id = v_uid;
    if not found then
      if (select count(*) from memberships where gym_id = g.id and status = 'guest') >= 500 then
        raise exception 'limit';
      end if;
      insert into memberships (gym_id, phone, name, gender, user_id, status)
      values (g.id, v_phone, p.name, p.gender, v_uid, 'guest') returning * into m;
    end if;
  elsif m.user_id is null then
    update memberships set user_id = v_uid, status = 'pending', claimed_at = now()
    where id = m.id returning * into m;
  end if;
  perform rf_staff_link();

  return jsonb_build_object('membership', rf_membership_json(m), 'matched', m.status = 'active',
    'pending', m.status = 'pending');
end $$;

create or replace function public.update_profile(p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; p profiles; t text; v_old_vis text; v_times text[]; v_priv member_private; v_has_priv boolean := false;
  v_onb boolean := false; v_n numeric;
begin
  v_uid := rf_uid();
  select * into p from profiles where user_id = v_uid for update;
  if not found then raise exception 'not_found'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p_patch) x
             where x not in ('name', 'bio', 'goal', 'level', 'times', 'vis', 'avatar',
                             'days_per_week', 'focus', 'partner', 'partner_pref', 'years', 'onboarded',
                             'height_cm', 'weight_kg', 'injuries')) then
    raise exception 'bad_input';
  end if;
  v_old_vis := p.vis;
  select * into v_priv from member_private where user_id = v_uid for update;

  if p_patch ? 'name' then
    t := rf_line(p_patch ->> 'name');
    if jsonb_typeof(p_patch -> 'name') <> 'string' or t is null or char_length(t) not between 2 and 60 then
      raise exception 'bad_input';
    end if;
    p.name := t;
  end if;
  if p_patch ? 'bio' then
    if jsonb_typeof(p_patch -> 'bio') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := nullif(btrim(p_patch ->> 'bio'), '');
    if t is not null and char_length(t) > 300 then raise exception 'bad_input'; end if;
    p.bio := t;
  end if;
  if p_patch ? 'goal' then
    if jsonb_typeof(p_patch -> 'goal') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := rf_line(p_patch ->> 'goal');
    if t is not null and char_length(t) > 40 then raise exception 'bad_input'; end if;
    p.goal := t; v_onb := true;
  end if;
  if p_patch ? 'level' then
    if jsonb_typeof(p_patch -> 'level') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := rf_line(p_patch ->> 'level');
    if t is not null and char_length(t) > 40 then raise exception 'bad_input'; end if;
    p.level := t; v_onb := true;
  end if;
  if p_patch ? 'times' then
    if jsonb_typeof(p_patch -> 'times') = 'null' then
      p.times := '{}';
    elsif jsonb_typeof(p_patch -> 'times') = 'array' then
      if jsonb_array_length(p_patch -> 'times') > 12
         or exists (select 1 from jsonb_array_elements(p_patch -> 'times') e
                    where jsonb_typeof(e) <> 'string' or char_length(btrim(e #>> '{}')) not between 1 and 20) then
        raise exception 'bad_input';
      end if;
      select coalesce(array_agg(distinct btrim(e #>> '{}')), '{}') into v_times
      from jsonb_array_elements(p_patch -> 'times') e;
      p.times := v_times;
    else
      raise exception 'bad_input';
    end if;
  end if;
  if p_patch ? 'vis' then
    if jsonb_typeof(p_patch -> 'vis') <> 'string' or (p_patch ->> 'vis') not in ('all', 'gender', 'none') then
      raise exception 'bad_input';
    end if;
    p.vis := p_patch ->> 'vis';
  end if;
  if p_patch ? 'avatar' then
    if jsonb_typeof(p_patch -> 'avatar') = 'null' then
      p.avatar := null;
    elsif jsonb_typeof(p_patch -> 'avatar') = 'string' and rf_img_ok(p_patch ->> 'avatar', 56000) then
      p.avatar := p_patch ->> 'avatar';
    else
      raise exception 'bad_input';
    end if;
  end if;
  -- onboarding (public matching fields)
  if p_patch ? 'days_per_week' then
    if jsonb_typeof(p_patch -> 'days_per_week') = 'null' then p.days_per_week := null;
    elsif jsonb_typeof(p_patch -> 'days_per_week') = 'number' and (p_patch ->> 'days_per_week') ~ '^[1-7]$' then
      p.days_per_week := (p_patch ->> 'days_per_week')::int;
    else raise exception 'bad_input';
    end if;
    v_onb := true;
  end if;
  if p_patch ? 'focus' then p.focus := rf_token(p_patch -> 'focus', 20); v_onb := true; end if;
  if p_patch ? 'partner' then
    p.partner := rf_token(p_patch -> 'partner', 10);
    if p.partner is not null and p.partner not in ('yes', 'maybe', 'no') then raise exception 'bad_input'; end if;
    v_onb := true;
  end if;
  if p_patch ? 'partner_pref' then p.partner_pref := rf_token(p_patch -> 'partner_pref', 20); v_onb := true; end if;
  if p_patch ? 'years' then p.years := rf_token(p_patch -> 'years', 10); v_onb := true; end if;
  if p_patch ? 'onboarded' then
    if jsonb_typeof(p_patch -> 'onboarded') <> 'boolean' then raise exception 'bad_input'; end if;
    v_onb := (p_patch ->> 'onboarded')::boolean;
  end if;
  if v_onb and p.onboarded_at is null then p.onboarded_at := now(); end if;
  -- private body data: own table, never returned to anyone but the member
  if p_patch ? 'height_cm' then
    v_has_priv := true;
    if jsonb_typeof(p_patch -> 'height_cm') = 'null' then v_priv.height_cm := null;
    elsif jsonb_typeof(p_patch -> 'height_cm') = 'number' and (p_patch ->> 'height_cm') ~ '^[0-9]{2,3}$'
          and (p_patch ->> 'height_cm')::int between 50 and 260 then
      v_priv.height_cm := (p_patch ->> 'height_cm')::int;
    else raise exception 'bad_input';
    end if;
  end if;
  if p_patch ? 'weight_kg' then
    v_has_priv := true;
    if jsonb_typeof(p_patch -> 'weight_kg') = 'null' then v_priv.weight_kg := null;
    elsif jsonb_typeof(p_patch -> 'weight_kg') = 'number' then
      v_n := (p_patch ->> 'weight_kg')::numeric;
      if v_n not between 20 and 400 then raise exception 'bad_input'; end if;
      v_priv.weight_kg := round(v_n, 1);
    else raise exception 'bad_input';
    end if;
  end if;
  if p_patch ? 'injuries' then
    v_has_priv := true;
    if jsonb_typeof(p_patch -> 'injuries') not in ('string', 'null') then raise exception 'bad_input'; end if;
    t := nullif(btrim(p_patch ->> 'injuries'), '');
    if t is not null and char_length(t) > 500 then raise exception 'bad_input'; end if;
    v_priv.injuries := t;
  end if;

  update profiles set name = p.name, bio = p.bio, goal = p.goal, level = p.level, times = p.times,
    vis = p.vis, avatar = p.avatar, days_per_week = p.days_per_week, focus = p.focus, partner = p.partner,
    partner_pref = p.partner_pref, years = p.years, onboarded_at = p.onboarded_at
  where user_id = v_uid;
  if v_has_priv then
    insert into member_private (user_id, height_cm, weight_kg, injuries, updated_at)
    values (v_uid, v_priv.height_cm, v_priv.weight_kg, v_priv.injuries, now())
    on conflict (user_id) do update set height_cm = excluded.height_cm, weight_kg = excluded.weight_kg,
      injuries = excluded.injuries, updated_at = now()
    returning * into v_priv;
  end if;

  if v_old_vis = 'all' and p.vis <> 'all' then
    update posts set status = 'live' where by_user = v_uid and status = 'pending';
  end if;
  if v_old_vis <> p.vis then
    update requests r set status = 'cancelled', decided_at = now()
    where r.status = 'pending' and (r.from_user = v_uid or r.to_user = v_uid)
      and not rf_mutual(r.from_user, r.to_user, r.gym_id);
  end if;
  return rf_profile_json(p) || jsonb_build_object('private',
    case when v_priv.user_id is null then null else jsonb_build_object('height_cm', v_priv.height_cm,
      'weight_kg', v_priv.weight_kg, 'injuries', v_priv.injuries) end);
end $$;

-- ================================================================ member home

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

  if m.status = 'active' and (m.ends is null or m.ends >= rf_today()) then
    v_bucket := rf_bucket60();
    v_token := rf_qr2_token(g.qr_secret, m.id, v_bucket);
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
    'gym', rf_gym_brief(g) || jsonb_build_object('currency', g.currency, 'settings', g.settings, 'pay', g.pay,
             'status', g.status, 'packages', rf_packages_public(g.id)),
    'membership', jsonb_build_object('id', m.id, 'member_no', m.member_no, 'status', m.status,
             'pending', m.status = 'pending', 'package', rf_pkg_brief(m.package_id),
             'starts', m.starts, 'ends', m.ends,
             'days_left', case when m.ends is null then null else m.ends - rf_today() end),
    'qr', v_qr,
    'social', v_social,
    'social_reason', v_reason,
    'here_now', v_here,
    'week_checkins', (select count(*) from checkins c where c.membership_id = m.id and c.at > now() - interval '7 days'),
    'pending_payment', exists (select 1 from payments pay where pay.membership_id = m.id and pay.status = 'pending'),
    'trainer_links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'staff_id', s.id, 'name', s.name,
                        'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'avatar', s.avatar,
                        'status', l.status, 'initiated_by', l.initiated_by,
                        'to_answer', l.status = 'pending' and l.initiated_by = 'staff', 'since', l.decided_at)
                        order by l.created_at desc), '[]'::jsonb)
                      from trainer_links l join staff s on s.id = l.staff_id
                      where l.gym_id = g.id and l.user_id = v_uid and l.status <> 'ended'));
end $$;

-- ================================================================ people (v1.1 ranking)
-- score = 2 per shared time + 2 same goal + 1 same level + 1 same focus; people who said "not looking for a
-- partner" come last; a member who prefers the same gender only sees the same gender.
create or replace function public.people(p_gym text, p_q text default '') returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; me_m memberships; me_p profiles; v_q text; v_same boolean;
begin
  me_m := rf_member(p_gym);
  v_uid := me_m.user_id;
  select * into me_p from profiles where user_id = v_uid;
  v_q := lower(coalesce(rf_line(left(p_q, 60)), ''));
  v_same := coalesce(me_p.partner_pref, '') like 'same%';
  return (
    select coalesce(jsonb_agg(x.j order by x.nopart, x.score desc, x.name, x.user_id), '[]'::jsonb) from (
      select p.name, p.user_id, o.score, coalesce(p.partner = 'no', false) as nopart,
        jsonb_build_object('user_id', p.user_id, 'name', p.name, 'gender', m.gender,
          'goal', p.goal, 'level', p.level, 'times', to_jsonb(p.times), 'bio', p.bio, 'avatar', p.avatar,
          'focus', p.focus, 'days_per_week', p.days_per_week, 'partner', p.partner, 'years', p.years,
          'overlap', o.overlap, 'score', o.score,
          'relation', case
            when exists (select 1 from refkas r where r.gym_id = m.gym_id and r.ended_at is null
                         and r.a = least(v_uid, p.user_id) and r.b = greatest(v_uid, p.user_id)) then 'refka'
            when exists (select 1 from requests q where q.gym_id = m.gym_id and q.status = 'pending'
                         and q.from_user = v_uid and q.to_user = p.user_id) then 'out'
            when exists (select 1 from requests q where q.gym_id = m.gym_id and q.status = 'pending'
                         and q.from_user = p.user_id and q.to_user = v_uid) then 'in'
            else 'none' end) as j
      from memberships m
      join profiles p on p.user_id = m.user_id
      cross join lateral (
        select t.overlap,
               t.overlap * 2
               + case when p.goal is not null and lower(p.goal) = lower(coalesce(me_p.goal, '')) then 2 else 0 end
               + case when p.level is not null and lower(p.level) = lower(coalesce(me_p.level, '')) then 1 else 0 end
               + case when p.focus is not null and p.focus = coalesce(me_p.focus, '') then 1 else 0 end as score
        from (select count(*)::int as overlap from unnest(p.times) tt where tt = any (me_p.times)) t) o
      where m.gym_id = me_m.gym_id and m.status = 'active' and m.user_id <> v_uid
        and can_see(v_uid, m.user_id, m.gym_id)
        and (not v_same or m.gender = me_m.gender)
        and (v_q = '' or position(v_q in lower(p.name)) > 0)
      order by coalesce(p.partner = 'no', false), o.score desc, p.name, p.user_id
      limit 100
    ) x);
end $$;

-- ================================================================ staff, seen by members and by staff

-- members of the gym (or its staff and owner): staff with show_to_members, women staff respected like members:
-- a staff member of the other gender shows only when the gym allows cross gender and his/her vis is 'all'
create or replace function public.gym_staff_public(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms; m memberships; v_inside boolean; v_gender text; v_cross boolean;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  v_inside := rf_is_owner(g.id) or (rf_staff_of(g.id)).id is not null;
  if not v_inside then
    select * into m from memberships where gym_id = g.id and user_id = v_uid;
    if not found or not rf_active(m) then raise exception 'not_member'; end if;
    v_gender := coalesce(m.gender, (select p.gender from profiles p where p.user_id = v_uid));
  end if;
  v_cross := coalesce((g.settings ->> 'cross') = 'true', false);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'role_key', s.role_key,
            'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'avatar', s.avatar, 'gender', s.gender,
            'trains', coalesce((s.perms ->> 'train') = 'true', false) and s.needs_login)
            order by s.role_key, s.name), '[]'::jsonb)
          from staff s
          where s.gym_id = g.id and s.active and s.show_to_members
            and (v_inside or (s.vis <> 'none'
                 and (s.gender is null or s.gender = v_gender or (v_cross and s.vis = 'all')))));
end $$;

-- the caller's staff roles (links his login on first call); the owner's own gym is listed with every permission
create or replace function public.staff_me() returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid;
begin
  v_uid := rf_uid();
  perform rf_staff_link();
  return (select coalesce(jsonb_agg(x.j order by x.n), '[]'::jsonb) from (
    select g.name as n, jsonb_build_object('gym', rf_gym_brief(g), 'staff_id', null, 'role_key', 'owner',
      'role_label', 'Owner', 'role_label_ar', null, 'perms', rf_all_perms(), 'is_owner', true, 'shift', null,
      'in_now', false) as j
    from gyms g where g.owner_id = v_uid
    union all
    select g.name, jsonb_build_object('gym', rf_gym_brief(g), 'staff_id', s.id, 'role_key', s.role_key,
      'role_label', s.role_label, 'role_label_ar', s.role_label_ar, 'perms', s.perms, 'is_owner', false,
      'shift', s.shift, 'name', s.name,
      'in_now', coalesce((select a.kind = 'in' from attendance a where a.staff_id = s.id
                          and a.at > now() - interval '16 hours' order by a.at desc limit 1), false),
      'last', (select jsonb_build_object('kind', a.kind, 'at', a.at) from attendance a where a.staff_id = s.id
               order by a.at desc limit 1))
    from staff s join gyms g on g.id = s.gym_id
    where s.user_id = v_uid and s.active and s.needs_login) x);
end $$;

-- ================================================================ workouts

-- items: [{exercise, sets:[{kg, reps, done}]}], at most 40 exercises of at most 30 sets
create or replace function public.rf_items_clean(p jsonb) returns jsonb
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare e jsonb; st jsonb; v_out jsonb := '[]'::jsonb; v_sets jsonb; v_ex text; v_kg numeric; v_reps int;
begin
  if p is null or jsonb_typeof(p) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 40 then raise exception 'bad_input'; end if;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'object' then raise exception 'bad_input'; end if;
    v_ex := rf_line(e ->> 'exercise');
    if v_ex is null or char_length(v_ex) > 60 then raise exception 'bad_input'; end if;
    v_sets := '[]'::jsonb;
    if e ? 'sets' and jsonb_typeof(e -> 'sets') <> 'null' then
      if jsonb_typeof(e -> 'sets') <> 'array' or jsonb_array_length(e -> 'sets') > 30 then raise exception 'bad_input'; end if;
      for st in select * from jsonb_array_elements(e -> 'sets') loop
        if jsonb_typeof(st) <> 'object' then raise exception 'bad_input'; end if;
        v_kg := null; v_reps := null;
        if coalesce(jsonb_typeof(st -> 'kg'), 'null') not in ('number', 'null')
           or coalesce(jsonb_typeof(st -> 'reps'), 'null') not in ('number', 'null')
           or coalesce(jsonb_typeof(st -> 'done'), 'null') not in ('boolean', 'null') then
          raise exception 'bad_input';
        end if;
        if jsonb_typeof(st -> 'kg') = 'number' then
          v_kg := round((st ->> 'kg')::numeric, 2);
          if v_kg < 0 or v_kg > 1000 then raise exception 'bad_input'; end if;
        end if;
        if jsonb_typeof(st -> 'reps') = 'number' then
          if (st ->> 'reps') !~ '^[0-9]{1,4}$' or (st ->> 'reps')::int > 1000 then raise exception 'bad_input'; end if;
          v_reps := (st ->> 'reps')::int;
        end if;
        v_sets := v_sets || jsonb_build_object('kg', v_kg, 'reps', v_reps,
                                               'done', coalesce((st ->> 'done')::boolean, true));
      end loop;
    end if;
    v_out := v_out || jsonb_build_object('exercise', v_ex, 'sets', v_sets);
  end loop;
  return v_out;
end $$;

create or replace function public.rf_workout_json(w public.workouts) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', w.id, 'user_id', w.user_id, 'day', w.day, 'title', w.title, 'items', w.items,
    'note', w.note, 'by_staff_id', w.by_staff_id,
    'by', (select jsonb_build_object('staff_id', s.id, 'name', s.name) from public.staff s where s.id = w.by_staff_id),
    'mine', w.logged_by_user = auth.uid(), 'created_at', w.created_at, 'updated_at', w.updated_at)
$$;

-- who the caller may log for / read in this gym: himself (linked membership) or an actively linked client (trainer).
-- Returns the trainer's staff id when acting as trainer, null when acting for himself.
create or replace function public.rf_workout_access(g public.gyms, p_user uuid) returns uuid
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; s staff;
begin
  v_uid := rf_uid();
  if p_user is null or p_user = v_uid then
    if not exists (select 1 from memberships where gym_id = g.id and user_id = v_uid and status = 'active') then
      raise exception 'not_member';
    end if;
    return null;
  end if;
  s := rf_staff_of(g.id);
  if s.id is null or not rf_perm_ok(s.perms, 'train') then raise exception 'not_staff'; end if;
  if not exists (select 1 from trainer_links l where l.staff_id = s.id and l.user_id = p_user and l.status = 'active') then
    raise exception 'consent_needed';
  end if;
  return s.id;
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
    w.day := rf_today();
  end if;
  if p ? 'day' then
    v_day := rf_date(p ->> 'day');
    if v_day is null or v_day > rf_today() + 1 or v_day < rf_today() - 400 then raise exception 'bad_input'; end if;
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

create or replace function public.workouts_list(p_gym text, p_user uuid default null, p_before date default null)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_user uuid;
begin
  g := rf_gym(p_gym);
  v_user := coalesce(p_user, rf_uid());
  perform rf_workout_access(g, v_user);
  return (select coalesce(jsonb_agg(rf_workout_json(x) order by x.day desc, x.created_at desc), '[]'::jsonb) from (
    select * from workouts w where w.gym_id = g.id and w.user_id = v_user and (p_before is null or w.day < p_before)
    order by w.day desc, w.created_at desc limit 30) x);
end $$;

-- best done set per exercise: heaviest kg (then most reps at it), with an estimated 1RM (Epley)
create or replace function public.exercise_bests(p_gym text, p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_user uuid;
begin
  g := rf_gym(p_gym);
  v_user := coalesce(p_user, rf_uid());
  perform rf_workout_access(g, v_user);
  return (
    with sets as (
      select lower(i ->> 'exercise') as k, i ->> 'exercise' as ex, (st ->> 'kg')::numeric as kg,
             coalesce((st ->> 'reps')::int, 0) as reps, w.day, w.id as wid
      from workouts w
      cross join lateral jsonb_array_elements(w.items) i
      cross join lateral jsonb_array_elements(i -> 'sets') st
      where w.gym_id = g.id and w.user_id = v_user
        and jsonb_typeof(st -> 'kg') = 'number' and coalesce((st ->> 'done')::boolean, true)
        and coalesce((st ->> 'reps')::int, 0) > 0),
    best as (
      select distinct on (k) k, ex, kg, reps, day from sets order by k, kg desc, reps desc, day),
    cnt as (
      select k, count(distinct wid)::int as n from sets group by k)
    select coalesce(jsonb_agg(jsonb_build_object('exercise', b.ex, 'kg', b.kg, 'reps', b.reps, 'day', b.day,
             'est_1rm', round(b.kg * (1 + b.reps / 30.0), 1), 'sessions', c.n) order by b.k), '[]'::jsonb)
    from best b join cnt c on c.k = b.k);
end $$;

-- ================================================================ trainer links (consent both ways)

create or replace function public.rf_link_json(l public.trainer_links) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', l.id, 'staff_id', l.staff_id, 'user_id', l.user_id, 'status', l.status,
    'initiated_by', l.initiated_by, 'created_at', l.created_at, 'decided_at', l.decided_at, 'ended_at', l.ended_at)
$$;

-- member: "let this trainer log my workouts". Accepts an open invite of the same trainer.
create or replace function public.trainer_link_request(p_gym text, p_staff_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms; s staff; l trainer_links;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  if not exists (select 1 from memberships where gym_id = g.id and user_id = v_uid and status = 'active') then
    raise exception 'not_member';
  end if;
  select * into s from staff where id = p_staff_id and gym_id = g.id and active and needs_login
    and coalesce((perms ->> 'train') = 'true', false);
  if not found then raise exception 'not_found'; end if;
  if s.user_id = v_uid then raise exception 'bad_input'; end if;
  select * into l from trainer_links where staff_id = s.id and user_id = v_uid and status <> 'ended' for update;
  if found then
    if l.status = 'pending' and l.initiated_by = 'staff' then
      update trainer_links set status = 'active', decided_at = now() where id = l.id returning * into l;
      return rf_link_json(l);
    end if;
    raise exception 'dup';
  end if;
  if (select count(*) from trainer_links where user_id = v_uid and status = 'pending' and initiated_by = 'member') >= 10 then
    raise exception 'limit';
  end if;
  insert into trainer_links (gym_id, staff_id, user_id, status, initiated_by)
  values (g.id, s.id, v_uid, 'pending', 'member') returning * into l;
  return rf_link_json(l);
end $$;

-- trainer: invite a member (his user id, or his member number). Accepts an open request of the same member.
create or replace function public.trainer_link_invite(p_gym text, p_member_user text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; s staff; m memberships; l trainer_links; v_t text;
begin
  perform rf_uid();
  g := rf_gym(p_gym);
  perform rf_staff_link();
  s := rf_staff_of(g.id);
  if s.id is null then raise exception 'not_staff'; end if;
  if not rf_perm_ok(s.perms, 'train') then raise exception 'not_allowed'; end if;
  v_t := btrim(coalesce(p_member_user, ''));
  if v_t ~ '^#?[0-9]{1,7}$' then
    select * into m from memberships where gym_id = g.id and member_no = replace(v_t, '#', '')::int;
  elsif v_t ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    select * into m from memberships where gym_id = g.id and user_id = v_t::uuid;
  else
    raise exception 'bad_input';
  end if;
  if m.id is null or m.user_id is null or m.status <> 'active' then raise exception 'not_found'; end if;
  if m.user_id = s.user_id then raise exception 'bad_input'; end if;
  select * into l from trainer_links where staff_id = s.id and user_id = m.user_id and status <> 'ended' for update;
  if found then
    if l.status = 'pending' and l.initiated_by = 'member' then
      update trainer_links set status = 'active', decided_at = now() where id = l.id returning * into l;
      perform rf_audit(g.id, 'trainer_link', l.id::text, jsonb_build_object('status', 'active'));
      return rf_link_json(l);
    end if;
    raise exception 'dup';
  end if;
  if (select count(*) from trainer_links where staff_id = s.id and status = 'pending' and initiated_by = 'staff') >= 50 then
    raise exception 'limit';
  end if;
  insert into trainer_links (gym_id, staff_id, user_id, status, initiated_by)
  values (g.id, s.id, m.user_id, 'pending', 'staff') returning * into l;
  perform rf_audit(g.id, 'trainer_invite', l.id::text, jsonb_build_object('user', m.user_id));
  return rf_link_json(l);
end $$;

-- the other side accepts or declines a pending link; either side ends an active one (p_accept false); the side that
-- asked can withdraw (false) but never accept its own request (consent_needed)
create or replace function public.trainer_link_respond(p_id uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; l trainer_links; v_side text; s staff;
begin
  v_uid := rf_uid();
  if p_accept is null then raise exception 'bad_input'; end if;
  select * into l from trainer_links where id = p_id and status <> 'ended' for update;
  if not found then raise exception 'not_found'; end if;
  if l.user_id = v_uid then v_side := 'member';
  else
    s := rf_staff_of(l.gym_id);
    if s.id is not null and s.id = l.staff_id then v_side := 'staff'; end if;
  end if;
  if v_side is null then raise exception 'not_found'; end if;
  if not p_accept then
    update trainer_links set status = 'ended', ended_at = now(),
      decided_at = coalesce(decided_at, now()) where id = l.id returning * into l;
  elsif l.status = 'pending' then
    if l.initiated_by = v_side then raise exception 'consent_needed'; end if;
    update trainer_links set status = 'active', decided_at = now() where id = l.id returning * into l;
  end if;
  if v_side = 'staff' then perform rf_audit(l.gym_id, 'trainer_link', l.id::text, jsonb_build_object('status', l.status)); end if;
  return jsonb_build_object('ok', true, 'status', l.status, 'link', rf_link_json(l));
end $$;

-- trainer: his linked (active) and pending clients. Never phones, never private body data.
create or replace function public.trainer_clients(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; s staff;
begin
  perform rf_uid();
  g := rf_gym(p_gym);
  s := rf_staff_of(g.id);
  if s.id is null then raise exception 'not_staff'; end if;
  if not rf_perm_ok(s.perms, 'train') then raise exception 'not_allowed'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'status', l.status, 'initiated_by', l.initiated_by,
            'to_answer', l.status = 'pending' and l.initiated_by = 'member',
            'user_id', l.user_id, 'name', coalesce(p.name, m.name), 'avatar', p.avatar, 'member_no', m.member_no,
            'goal', p.goal, 'level', p.level,
            'since', l.decided_at, 'created_at', l.created_at,
            'last_workout', (select max(w.day) from workouts w where w.user_id = l.user_id and w.gym_id = g.id))
            order by l.status, coalesce(p.name, m.name)), '[]'::jsonb)
    from trainer_links l
    left join profiles p on p.user_id = l.user_id
    left join memberships m on m.gym_id = l.gym_id and m.user_id = l.user_id
    where l.staff_id = s.id and l.status <> 'ended');
end $$;

-- ================================================================ account deletion

-- removes everything personal of a user. Memberships go back to 'listed' (the gym keeps its record: name, phone,
-- package, dates, check-ins, payments); guest memberships (the gym never knew him) are deleted; staff rows are unlinked.
create or replace function public.rf_purge_user(p_user uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if p_user is null then return; end if;
  delete from memberships where user_id = p_user and status = 'guest';
  update memberships set status = 'listed', user_id = null, claimed_at = null
  where user_id = p_user;
  update memberships set rejected_user = null where rejected_user = p_user;
  update staff set user_id = null, device_id = null, new_device_id = null, new_device_at = null where user_id = p_user;
  delete from trainer_links where user_id = p_user;
  delete from workouts where user_id = p_user;
  update workouts set logged_by_user = null where logged_by_user = p_user;
  delete from messages where from_user = p_user;
  delete from refkas where a = p_user or b = p_user;
  delete from requests where from_user = p_user or to_user = p_user;
  delete from post_respects where user_id = p_user;
  delete from posts where by_user = p_user;
  delete from reports where by_user = p_user;
  update reports set about_user = null where about_user = p_user;
  delete from blocks where blocker = p_user or blocked = p_user;
  delete from member_private where user_id = p_user;
  delete from profiles where user_id = p_user;
end $$;

-- members: deletes his data and then his login. A gym owner must hand over or close the gym first (not_allowed).
create or replace function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_auth boolean := true;
begin
  v_uid := rf_uid();
  if exists (select 1 from gyms where owner_id = v_uid) then raise exception 'not_allowed'; end if;
  perform rf_purge_user(v_uid);
  begin
    delete from auth.users where id = v_uid;
  exception when insufficient_privilege then
    v_auth := false;                 -- the data is gone; the bare login stays until an admin removes it
  end;
  return jsonb_build_object('ok', true, 'login_deleted', v_auth);
end $$;

create or replace function public.rf_user_deleted_trg() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  perform rf_purge_user(old.id);
  return old;
end $$;

-- the dashboard delete (Authentication, Users) cleans up the same way, and no longer trips the memberships checks
drop trigger if exists rf_user_deleted on auth.users;
create trigger rf_user_deleted before delete on auth.users
  for each row execute function public.rf_user_deleted_trg();

-- ================================================================ renew (v1.1: a pending identity claim cannot pay yet)
create or replace function public.member_renew(p_gym text, p_package_id uuid, p_method text, p_ref text)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms; m memberships; pk packages; v_ref text; pay payments;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  select * into m from memberships where gym_id = g.id and user_id = v_uid for update;
  if not found then raise exception 'not_member'; end if;
  if m.status = 'pending' then raise exception 'pending_identity'; end if;
  if g.status <> 'live' then raise exception 'not_found'; end if;
  select * into pk from packages where id = p_package_id and gym_id = g.id and active and deleted_at is null;
  if not found then raise exception 'not_found'; end if;

  if p_method is null or p_method not in ('instapay', 'wallet', 'cash') then raise exception 'bad_input'; end if;
  if (p_method = 'cash' and not coalesce((g.pay ->> 'cash') = 'true', false))
     or (p_method in ('instapay', 'wallet') and coalesce(btrim(g.pay ->> p_method), '') = '') then
    raise exception 'bad_input';
  end if;
  v_ref := rf_line(p_ref);
  if v_ref is not null and char_length(v_ref) > 60 then raise exception 'bad_input'; end if;
  if p_method <> 'cash' and (v_ref is null or char_length(v_ref) < 4) then raise exception 'bad_input'; end if;

  if exists (select 1 from payments where membership_id = m.id and status = 'pending') then
    raise exception 'pending_exists';
  end if;
  begin
    insert into payments (gym_id, membership_id, package_id, amount, method, ref)
    values (g.id, m.id, pk.id, rf_pkg_price(pk), p_method, v_ref) returning * into pay;
  exception when unique_violation then raise exception 'pending_exists';
  end;
  return jsonb_build_object('payment', jsonb_build_object('id', pay.id, 'amount', pay.amount, 'method', pay.method,
    'ref', pay.ref, 'status', pay.status, 'created_at', pay.created_at, 'package', rf_pkg_brief(pay.package_id)));
end $$;
