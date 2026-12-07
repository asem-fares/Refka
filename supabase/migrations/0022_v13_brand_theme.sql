-- Refka v1.3: brand.theme ('auto' | 'gym' | 'refka') joins primary, accent and logo.
-- Refka is the skeleton, the gym is the skin: member screens wear the gym's colours only through the brand engine
-- (app/lib/brand.js); staff tools always run on the Refka palette. Same function as 0007 plus the theme key.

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
      elsif k = 'theme' then
        -- v1.3 brand engine: which colours run in the member app (lib/brand.js)
        if jsonb_typeof(v) = 'null' then v_brand := v_brand - k;
        elsif jsonb_typeof(v) = 'string' and (v #>> '{}') in ('auto', 'gym', 'refka') then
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

