-- Refka v1.4: the owner's setup, rebuilt.
--  brand: surface ('auto' | 'dark' | 'light'), hero (the brand card's own colour) and look (which ready look was picked)
--         join primary, accent, logo and theme, so a black-and-gold gym gets a real black edition.
--  settings: audience ('mixed' | 'women' | 'men'), hours and women_hours (blocks like a staff shift) and shifts
--         (up to 6 named shifts, picked for staff with one tap).
-- Same owner_update_gym as 0022 plus those keys.

-- the gym's named shifts: [{ "name": "Morning", "name_ar": "صباحي", "start": "08:00", "end": "16:00" }] (end may pass midnight)
create or replace function public.rf_shift_templates(p jsonb) returns jsonb
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare b jsonb; v_out jsonb := '[]'::jsonb; n text; na text;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 6 then raise exception 'bad_input'; end if;
  for b in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(b) <> 'object'
       or exists (select 1 from jsonb_object_keys(b) k where k not in ('name', 'name_ar', 'start', 'end'))
       or jsonb_typeof(b -> 'start') <> 'string' or jsonb_typeof(b -> 'end') <> 'string'
       or coalesce(jsonb_typeof(b -> 'name'), 'string') <> 'string' or coalesce(jsonb_typeof(b -> 'name_ar'), 'string') <> 'string' then
      raise exception 'bad_input';
    end if;
    n := rf_line(b ->> 'name'); na := rf_line(b ->> 'name_ar');
    if coalesce(n, na) is null or char_length(coalesce(n, '')) > 30 or char_length(coalesce(na, '')) > 30 then raise exception 'bad_input'; end if;
    perform rf_hhmm(b ->> 'start');
    perform rf_hhmm(b ->> 'end');
    if b ->> 'start' = '24:00' or b ->> 'start' = b ->> 'end' then raise exception 'bad_input'; end if;
    v_out := v_out || jsonb_strip_nulls(jsonb_build_object('name', n, 'name_ar', na, 'start', b ->> 'start', 'end', b ->> 'end'));
  end loop;
  return v_out;
end $$;
revoke all on function public.rf_shift_templates(jsonb) from public, anon, authenticated;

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
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' then   -- v1.4: no 8-digit (the apps ignore alpha)
          v_brand := v_brand || jsonb_build_object(k, v #>> '{}');
        else raise exception 'bad_input';
        end if;
      elsif k = 'theme' then
        -- v1.3 brand engine: which colours run in the member app (lib/brand.js)
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') in ('auto', 'gym', 'refka') then
          v_brand := v_brand || jsonb_build_object(k, v #>> '{}');
        else raise exception 'bad_input';
        end if;
      elsif k = 'surface' then
        -- v1.4: the member app's page: 'auto' follows the phone, 'dark' / 'light' are the gym's choice (a black edition)
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') in ('auto', 'dark', 'light') then
          v_brand := v_brand || jsonb_build_object(k, v #>> '{}');
        else raise exception 'bad_input';
        end if;
      elsif k = 'hero' then
        -- v1.4: the colour of the big brand card, when it is not the primary (black card, gold buttons)
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' then
          v_brand := v_brand || jsonb_build_object(k, v #>> '{}');
        else raise exception 'bad_input';
        end if;
      elsif k = 'look' then
        -- v1.4: which ready look the owner picked (owner console remembers it); never read by the member app
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') in ('logo', 'noir', 'refka', 'tonal', 'steel', 'custom') then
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
      elsif k = 'audience' and jsonb_typeof(v) = 'string' and (v #>> '{}') in ('mixed', 'women', 'men') then
        -- v1.4: who trains here (mixed, women only, men only)
        v_settings := v_settings || jsonb_build_object(k, v);
      elsif k in ('hours', 'women_hours') then
        -- v1.4: when the gym is open, and the women-only hours of a mixed gym; same blocks as a staff shift
        if jsonb_typeof(v) = 'null' then v_settings := v_settings - k;
        else v_settings := v_settings || jsonb_build_object(k, coalesce(rf_shift_clean(v), '[]'::jsonb));
        end if;
      elsif k = 'shifts' then
        -- v1.4: the gym's named shifts (Morning 08:00-16:00 ...), picked for staff with one tap
        if jsonb_typeof(v) = 'null' then v_settings := v_settings - k;
        else v_settings := v_settings || jsonb_build_object(k, rf_shift_templates(v));
        end if;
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

-- the member app shows the gym's hours and women-only hours (0016 gym_public plus info)
create or replace function public.gym_public(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  if p_slug is null or char_length(p_slug) > 64 then return null; end if;
  select * into g from gyms where slug = lower(btrim(p_slug)) and status = 'live';
  if not found then return null; end if;
  return jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'name_ar', g.name_ar, 'brand', g.brand,
    'status', g.status, 'packages', rf_packages_public(g.id),
    -- v1.4: what members may know about the gym's day (never the staff shifts)
    'info', jsonb_strip_nulls(jsonb_build_object('audience', g.settings -> 'audience', 'hours', g.settings -> 'hours', 'women_hours', g.settings -> 'women_hours')))
    || rf_gym_region(g);
end $$;
