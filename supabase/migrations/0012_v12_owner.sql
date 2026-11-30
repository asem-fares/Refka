-- Refka v1.2 owner side: new permission flags (discount, refund), packages v2, durations in days, package counters on
-- memberships, import from Smart Manager (card codes, package names, balances, 5,000 rows), export, member filters,
-- dashboard counters, discounts and refunds in the money report.

drop function if exists public.owner_import_members(jsonb, text);
drop function if exists public.owner_members(text, text);

-- ================================================================ permissions (two new flags)

create or replace function public.rf_all_perms() returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select '{"desk":true,"expenses":true,"money":true,"members":true,"staff":true,"attendance":true,"settings":true,"train":true,"discount":true,"refund":true}'::jsonb
$$;

create or replace function public.rf_perm_keys() returns text[]
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select array['desk','expenses','money','members','staff','attendance','settings','train','discount','refund']
$$;

create or replace function public.rf_role_perms(p_role text) returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case p_role
    when 'manager' then '{"desk":true,"expenses":true,"money":true,"members":true,"staff":true,"attendance":true,"settings":false,"train":true,"discount":true,"refund":true}'::jsonb
    when 'hr' then '{"desk":false,"expenses":false,"money":false,"members":true,"staff":true,"attendance":true,"settings":false,"train":false,"discount":false,"refund":false}'::jsonb
    when 'reception' then '{"desk":true,"expenses":true,"money":false,"members":false,"staff":false,"attendance":false,"settings":false,"train":false,"discount":false,"refund":false}'::jsonb
    when 'trainer' then '{"desk":false,"expenses":false,"money":false,"members":false,"staff":false,"attendance":false,"settings":false,"train":true,"discount":false,"refund":false}'::jsonb
    else '{"desk":false,"expenses":false,"money":false,"members":false,"staff":false,"attendance":false,"settings":false,"train":false,"discount":false,"refund":false}'::jsonb
  end
$$;

-- ================================================================ packages v2

create or replace function public.rf_pkg_json(p public.packages) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'months', p.months, 'price', p.price,
    'before_price', p.before_price, 'until', p.until, 'active', p.active, 'sort', p.sort,
    'kind', p.kind, 'days', p.days, 'sessions', p.sessions, 'category', p.category, 'guest_passes', p.guest_passes,
    'extras', p.extras, 'freeze_days', p.freeze_days)
$$;

create or replace function public.rf_pkg_public(p public.packages) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'months', p.months,
    'price', public.rf_pkg_price(p),
    'before_price', case when p.until is not null and p.until >= public.rf_today() then p.before_price end,
    'until', case when p.before_price is not null and p.until >= public.rf_today() then p.until end,
    'kind', p.kind, 'days', p.days, 'sessions', p.sessions, 'category', p.category, 'guest_passes', p.guest_passes,
    'extras', p.extras, 'freeze_days', p.freeze_days)
$$;

create or replace function public.rf_pkg_brief(p_id uuid) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select (select jsonb_build_object('id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'months', p.months,
                                    'kind', p.kind, 'days', p.days, 'sessions', p.sessions, 'category', p.category)
          from public.packages p where p.id = p_id)
$$;

-- members renew in the app only to membership packages (PT and single items are sold at the desk)
create or replace function public.rf_packages_public(p_gym uuid) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_agg(public.rf_pkg_public(p) order by p.sort, p.price, p.created_at), '[]'::jsonb)
  from public.packages p where p.gym_id = p_gym and p.active and p.deleted_at is null and p.kind = 'membership'
$$;

-- end of a period that starts on p_from: days when set, else months
create or replace function public.rf_pkg_ends(pk public.packages, p_from date) returns date
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case when pk.days is not null then p_from + pk.days else (p_from + make_interval(months => pk.months))::date end
$$;

create or replace function public.rf_extras_clean(p jsonb) returns jsonb
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare k text; v jsonb; v_out jsonb := '{}'::jsonb; t text;
begin
  if p is null or jsonb_typeof(p) = 'null' then return '{}'::jsonb; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if (select count(*) from jsonb_object_keys(p)) > 20 then raise exception 'bad_input'; end if;
  for k, v in select * from jsonb_each(p) loop
    t := lower(rf_line(k));
    if t is null or char_length(t) > 30 or jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[0-9]{1,4}$' then
      raise exception 'bad_input';
    end if;
    if (v #>> '{}')::int > 0 then v_out := v_out || jsonb_build_object(t, (v #>> '{}')::int); end if;
  end loop;
  return v_out;
end $$;

create or replace function public.rf_extras_add(a jsonb, b jsonb) returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (
    select k, sum(n)::int n from (
      select key k, value::text::int n from jsonb_each(coalesce(a, '{}'::jsonb))
      union all select key, value::text::int from jsonb_each(coalesce(b, '{}'::jsonb))) x
    group by k having sum(n) > 0) y
$$;

-- a new period of package pk on membership p_m: visits, guest passes, extras and freeze days come from the package.
-- p_running (the old period had not ended yet): what is left is kept and the package's counts are added.
create or replace function public.rf_pkg_apply(p_m uuid, pk public.packages, p_running boolean) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  update memberships set
    visits_left = case when pk.sessions is null then null
                       when p_running and visits_left is not null then visits_left + pk.sessions
                       else pk.sessions end,
    guest_passes_left = case when p_running then guest_passes_left else 0 end + pk.guest_passes,
    freeze_days_left = case when p_running then freeze_days_left else 0 end + pk.freeze_days,
    extras_left = case when p_running then rf_extras_add(extras_left, pk.extras) else pk.extras end
  where id = p_m;
end $$;

-- balance_due is always what the open installments still owe
create or replace function public.rf_balance_refresh(p_m uuid) returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v int;
begin
  select coalesce(sum(amount - paid_amount), 0) into v from installments
  where membership_id = p_m and paid_at is null and cancelled_at is null;
  update memberships set balance_due = v where id = p_m;
  return v;
end $$;

create or replace function public.rf_money_v2(p_gym uuid, p_dir text, p_amount int, p_method text, p_category text,
  p_note text, p_membership uuid, p_payment uuid, p_op uuid, p_at timestamptz, p_discount int, p_pt_sub uuid,
  p_installment uuid) returns uuid
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid;
begin
  insert into money (gym_id, dir, amount, method, category, note, membership_id, staff_id, by_user, payment_id, op_id, at,
                     discount, pt_sub_id, installment_id)
  values (p_gym, p_dir, p_amount, p_method, p_category, p_note, p_membership, rf_staff_id(p_gym), auth.uid(), p_payment, p_op,
          coalesce(p_at, clock_timestamp()), coalesce(p_discount, 0), p_pt_sub, p_installment)
  returning id into v_id;
  return v_id;
end $$;

-- price, discount and what is paid now for a desk sale of package pk. Discount above 0 needs the discount flag.
-- amount 1 .. price - discount; the rest is owed (an installment). p_exact: the amount must be the whole net price.
create or replace function public.rf_sale_math(p_gym uuid, pk public.packages, v jsonb, p_exact boolean,
  out price int, out discount int, out net int, out paid int, out rest int)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
begin
  price := rf_pkg_price(pk);
  discount := 0;
  if v ? 'discount' and jsonb_typeof(v -> 'discount') <> 'null' then
    if jsonb_typeof(v -> 'discount') not in ('number', 'string') or (v ->> 'discount') !~ '^[0-9]{1,8}$' then
      raise exception 'bad_input';
    end if;
    discount := (v ->> 'discount')::int;
  end if;
  if discount > 0 and not rf_can(p_gym, 'discount') then raise exception 'not_allowed'; end if;
  if discount >= price then raise exception 'bad_input'; end if;
  net := price - discount;
  paid := rf_amount(v -> 'amount');
  if paid > net then raise exception 'bad_input'; end if;
  if p_exact and paid <> net then raise exception 'bad_input'; end if;
  rest := net - paid;
end $$;

create or replace function public.rf_due_date(v jsonb, p_day date) returns date
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare d date;
begin
  d := rf_date(v ->> 'due_date');
  if d is null then return p_day + 7; end if;
  if d < p_day or d > p_day + 366 then raise exception 'bad_input'; end if;
  return d;
end $$;

-- the derived state of a membership: pending, guest, frozen, expired or active
create or replace function public.rf_mstate(m public.memberships, p_day date) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case when m.status in ('pending', 'guest') then m.status
              when m.frozen_from is not null and p_day between m.frozen_from and m.frozen_until then 'frozen'
              when m.ends is not null and m.ends < p_day then 'expired'
              else 'active' end
$$;

create or replace function public.owner_upsert_package(p jsonb, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  g gyms; r packages; v_new boolean := true; v_id uuid; t text;
begin
  g := rf_gym_for(p_gym, 'settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x
             where x not in ('id', 'name', 'name_ar', 'months', 'price', 'before_price', 'until', 'active', 'sort',
                             'kind', 'days', 'sessions', 'category', 'guest_passes', 'extras', 'freeze_days')) then
    raise exception 'bad_input';
  end if;

  v_id := rf_uuid(p ->> 'id');
  if v_id is not null then
    select * into r from packages where id = v_id and gym_id = g.id and deleted_at is null for update;
    if not found then raise exception 'not_found'; end if;
    v_new := false;
  else
    if (select count(*) from packages where gym_id = g.id and deleted_at is null) >= 200 then
      raise exception 'limit';
    end if;
    r.active := true; r.sort := 0; r.kind := 'membership'; r.guest_passes := 0; r.extras := '{}'; r.freeze_days := 0;
  end if;

  if p ? 'name' then r.name := rf_line(p ->> 'name'); end if;
  if p ? 'name_ar' then r.name_ar := rf_line(p ->> 'name_ar'); end if;
  if p ? 'kind' then
    r.kind := p ->> 'kind';
    if r.kind is null or r.kind not in ('membership', 'pt', 'single') then raise exception 'bad_input'; end if;
  end if;
  if p ? 'months' then r.months := rf_int(p ->> 'months'); end if;
  if p ? 'days' then
    r.days := rf_int(p ->> 'days');
    if r.days is not null and r.days not between 1 and 1500 then raise exception 'bad_input'; end if;
    if r.days is not null and not (p ? 'months') then r.months := greatest(1, least(36, round(r.days / 30.0)::int)); end if;
  end if;
  if p ? 'sessions' then
    r.sessions := rf_int(p ->> 'sessions');
    if r.sessions is not null and r.sessions not between 1 and 1000 then raise exception 'bad_input'; end if;
  end if;
  if p ? 'category' then
    t := rf_line(p ->> 'category');
    if t is not null and char_length(t) > 40 then raise exception 'bad_input'; end if;
    r.category := t;
  end if;
  if p ? 'guest_passes' then
    r.guest_passes := coalesce(rf_int(p ->> 'guest_passes'), 0);
    if r.guest_passes not between 0 and 100 then raise exception 'bad_input'; end if;
  end if;
  if p ? 'freeze_days' then
    r.freeze_days := coalesce(rf_int(p ->> 'freeze_days'), 0);
    if r.freeze_days not between 0 and 365 then raise exception 'bad_input'; end if;
  end if;
  if p ? 'extras' then r.extras := rf_extras_clean(p -> 'extras'); end if;
  if p ? 'price' then r.price := rf_int(p ->> 'price'); end if;
  if p ? 'before_price' then r.before_price := rf_int(p ->> 'before_price'); end if;
  if p ? 'until' then r.until := rf_date(p ->> 'until'); end if;
  if p ? 'active' then
    if jsonb_typeof(p -> 'active') <> 'boolean' then raise exception 'bad_input'; end if;
    r.active := (p ->> 'active')::boolean;
  end if;
  if p ? 'sort' and jsonb_typeof(p -> 'sort') <> 'null' then r.sort := rf_int(p ->> 'sort'); end if;

  if r.kind = 'single' then
    -- pay-once item: no duration, no visits
    r.months := 1; r.days := null; r.sessions := null; r.guest_passes := 0; r.freeze_days := 0; r.extras := '{}';
  end if;
  if r.kind = 'pt' and r.sessions is null then raise exception 'bad_input'; end if;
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
    insert into packages (gym_id, name, name_ar, months, price, before_price, until, active, sort, kind, days, sessions,
                          category, guest_passes, extras, freeze_days)
    values (g.id, r.name, r.name_ar, r.months, r.price, r.before_price, r.until, r.active, r.sort, r.kind, r.days, r.sessions,
            r.category, r.guest_passes, r.extras, r.freeze_days)
    returning * into r;
  else
    update packages set name = r.name, name_ar = r.name_ar, months = r.months, price = r.price,
      before_price = r.before_price, until = r.until, active = r.active, sort = r.sort, kind = r.kind, days = r.days,
      sessions = r.sessions, category = r.category, guest_passes = r.guest_passes, extras = r.extras,
      freeze_days = r.freeze_days
    where id = r.id returning * into r;
  end if;
  if g.status = 'live' then perform rf_check_live(g.id); end if;
  perform rf_audit(g.id, 'package_upsert', r.id::text, rf_pkg_json(r));
  return rf_pkg_json(r);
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
  v_cur := extract(year from rf_today())::int;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_code := null; v_pkg_id := null; v_pkg := null; v_starts := null; v_ends := null; v_gender := null; v_year := null;
    v_card := null; v_visits := null; v_bal := null; v_notes := null; m := null; mc := null;
    if jsonb_typeof(r) <> 'object' then
      v_code := 'bad_row';
    else
      v_phone := rf_phone(r ->> 'phone');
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
        values (g.id, m.id, v_bal, rf_today(), 'import', rf_staff_id(g.id));
      end if;
      perform rf_balance_refresh(m.id);
    end if;
  end loop;

  perform rf_audit(g.id, 'members_import', null, jsonb_build_object('added', v_added, 'updated', v_updated,
                   'errors', jsonb_array_length(v_errors), 'created_packages', v_created));
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'errors', v_errors, 'created_packages', v_created);
end $$;

-- ================================================================ member filters, list and export

-- p_filter keys: status ('active'|'expired'|'frozen'|'pending'|'guest'|'listed'|'soon', or a list of them), package_id,
-- category, gender, expiring_days (ends within N days, not expired), has_balance, visited_today, joined_from, joined_to
-- (Cairo dates), sort ('name'|'ends'|'last'|'member_no'), limit (default 300, max 2000), offset
create or replace function public.rf_filter_clean(p jsonb) returns jsonb
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare v_st jsonb;
begin
  if p is null or jsonb_typeof(p) = 'null' then return '{}'::jsonb; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) k where k not in ('status', 'package_id', 'category', 'gender',
             'expiring_days', 'has_balance', 'visited_today', 'joined_from', 'joined_to', 'sort', 'limit', 'offset')) then
    raise exception 'bad_input';
  end if;
  v_st := case coalesce(jsonb_typeof(p -> 'status'), 'null') when 'string' then jsonb_build_array(p -> 'status')
               when 'array' then p -> 'status' when 'null' then null else '"bad"'::jsonb end;
  if v_st is not null and (jsonb_typeof(v_st) <> 'array' or exists (select 1 from jsonb_array_elements(v_st) s
        where jsonb_typeof(s) <> 'string' or s #>> '{}' not in ('active', 'expired', 'frozen', 'pending', 'guest', 'listed', 'soon'))) then
    raise exception 'bad_input';
  end if;
  if p ? 'package_id' then perform rf_uuid(p ->> 'package_id'); end if;
  if p ? 'category' and jsonb_typeof(p -> 'category') not in ('string', 'null') then raise exception 'bad_input'; end if;
  if p ? 'gender' and coalesce(p ->> 'gender', 'm') not in ('m', 'f') then raise exception 'bad_input'; end if;
  if p ? 'expiring_days' and jsonb_typeof(p -> 'expiring_days') <> 'null'
     and ((p ->> 'expiring_days') !~ '^[0-9]{1,3}$') then raise exception 'bad_input'; end if;
  if p ? 'has_balance' and jsonb_typeof(p -> 'has_balance') not in ('boolean', 'null') then raise exception 'bad_input'; end if;
  if p ? 'visited_today' and jsonb_typeof(p -> 'visited_today') not in ('boolean', 'null') then raise exception 'bad_input'; end if;
  if p ? 'sort' and coalesce(p ->> 'sort', 'name') not in ('name', 'ends', 'last', 'member_no') then raise exception 'bad_input'; end if;
  if p ? 'limit' and jsonb_typeof(p -> 'limit') <> 'null' and ((p ->> 'limit') !~ '^[0-9]{1,4}$' or (p ->> 'limit')::int not between 1 and 2000) then
    raise exception 'bad_input';
  end if;
  if p ? 'offset' and jsonb_typeof(p -> 'offset') <> 'null' and (p ->> 'offset') !~ '^[0-9]{1,6}$' then raise exception 'bad_input'; end if;
  perform rf_date(p ->> 'joined_from');
  perform rf_date(p ->> 'joined_to');
  return jsonb_strip_nulls((p - 'status') || jsonb_build_object('status', v_st));
end $$;

-- 'soon' = active and ending within 7 days
create or replace function public.rf_mstate_in(m public.memberships, p_states jsonb, p_day date) returns boolean
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select p_states is null
      or p_states ? public.rf_mstate(m, p_day)
      or (p_states ? 'listed' and m.status = 'listed')
      or (p_states ? 'soon' and public.rf_mstate(m, p_day) = 'active' and m.ends between p_day and p_day + 7)
$$;

-- every filter except status, sort, limit, offset
create or replace function public.rf_member_match(m public.memberships, f jsonb, p_day date) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select (f ->> 'package_id' is null or m.package_id = (f ->> 'package_id')::uuid)
     and (f ->> 'category' is null or exists (select 1 from public.packages p where p.id = m.package_id
                                              and lower(p.category) = lower(f ->> 'category')))
     and (f ->> 'gender' is null or m.gender = f ->> 'gender')
     and (f ->> 'expiring_days' is null or (m.ends between p_day and p_day + (f ->> 'expiring_days')::int))
     and (f ->> 'has_balance' is null or ((m.balance_due > 0) = ((f ->> 'has_balance')::boolean)))
     and (f ->> 'visited_today' is null or (exists (select 1 from public.checkins c where c.gym_id = m.gym_id
              and c.membership_id = m.id and c.at >= (p_day::timestamp at time zone 'Africa/Cairo')))
              = ((f ->> 'visited_today')::boolean))
     and (f ->> 'joined_from' is null or public.rf_cairo_day(m.created_at) >= (f ->> 'joined_from')::date)
     and (f ->> 'joined_to' is null or public.rf_cairo_day(m.created_at) <= (f ->> 'joined_to')::date)
$$;

create or replace function public.rf_member_row(m public.memberships, p_day date) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', m.id, 'member_no', m.member_no, 'card_code', m.card_code, 'name', m.name, 'phone', m.phone,
    'gender', m.gender, 'birth_year', m.birth_year, 'status', m.status, 'state', public.rf_mstate(m, p_day),
    'package', public.rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends, 'joined', m.user_id is not null,
    'visits_left', m.visits_left, 'guest_passes_left', m.guest_passes_left, 'extras_left', m.extras_left,
    'balance_due', m.balance_due, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until,
    'freeze_days_left', m.freeze_days_left, 'has_photo', m.photo is not null, 'notes', m.notes,
    'claimed_name', case when m.status = 'pending' then (select p.name from public.profiles p where p.user_id = m.user_id) end,
    'last_checkin', (select max(c.at) from public.checkins c where c.gym_id = m.gym_id and c.membership_id = m.id))
$$;

-- the text search of owner_members: name part, phone digits, member number, card code
create or replace function public.rf_member_q(m public.memberships, p_q text, p_digits text, p_no int) returns boolean
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select p_q = '' or position(p_q in lower(m.name)) > 0
      or (p_digits <> '' and m.phone is not null and position(p_digits in m.phone) > 0)
      or (p_no is not null and m.member_no = p_no)
      or (m.card_code is not null and lower(m.card_code) = p_q)
$$;

-- v1.2: p_filter (+). Without p_filter the result is the v1 array (all rows, by name); with it
-- {rows, total, counts} where counts ignore the status filter (all other filters and p_q apply).
create or replace function public.owner_members(p_q text default '', p_gym text default null, p_filter jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_q text; v_digits text; v_no int; f jsonb; v_day date; v_sort text; v_limit int; v_offset int;
  v_rows jsonb; v_total int; v_counts jsonb;
begin
  g := rf_gym_for(p_gym, 'members,desk');
  f := rf_filter_clean(p_filter);
  v_day := rf_today();
  v_q := lower(coalesce(rf_line(left(p_q, 80)), ''));
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  if v_q ~ '^#?[0-9]{1,7}$' then v_no := regexp_replace(v_q, '[^0-9]', '', 'g')::int; end if;
  if v_digits ~ '^0[0-9]' then v_digits := substr(v_digits, 2); end if;
  if p_filter is null then
    return (select coalesce(jsonb_agg(x.j order by x.name, x.id), '[]'::jsonb) from (
      select m.name, m.id, rf_member_row(m, v_day) as j from memberships m
      where m.gym_id = g.id and rf_member_q(m, v_q, v_digits, v_no)
      order by m.name, m.id limit 5000) x);
  end if;
  v_sort := coalesce(f ->> 'sort', 'name');
  v_limit := coalesce((f ->> 'limit')::int, 300);
  v_offset := coalesce((f ->> 'offset')::int, 0);
  with base as (
    select m as mr, m.id, m.name, m.ends, m.member_no, m.status, m.gender, m.balance_due,
           (select max(c.at) from checkins c where c.gym_id = m.gym_id and c.membership_id = m.id) as last_at
    from memberships m
    where m.gym_id = g.id and rf_member_q(m, v_q, v_digits, v_no) and rf_member_match(m, f, v_day)
  ), hit as (
    select * from base b where rf_mstate_in(b.mr, f -> 'status', v_day)
  )
  select (select count(*) from hit),
         (select coalesce(jsonb_agg(x.j order by x.rn), '[]'::jsonb) from (
            select row_number() over (order by
                     case when v_sort = 'ends' then h.ends end nulls last,
                     case when v_sort = 'last' then h.last_at end desc nulls last,
                     case when v_sort = 'member_no' then h.member_no end,
                     lower(h.name), h.id) as rn,
                   rf_member_row(h.mr, v_day) as j
            from hit h
            order by case when v_sort = 'ends' then h.ends end nulls last,
                     case when v_sort = 'last' then h.last_at end desc nulls last,
                     case when v_sort = 'member_no' then h.member_no end,
                     lower(h.name), h.id
            limit v_limit offset v_offset) x),
         (select jsonb_build_object('all', count(*),
            'active', count(*) filter (where rf_mstate(b.mr, v_day) = 'active'),
            'expired', count(*) filter (where rf_mstate(b.mr, v_day) = 'expired'),
            'frozen', count(*) filter (where rf_mstate(b.mr, v_day) = 'frozen'),
            'soon', count(*) filter (where rf_mstate(b.mr, v_day) = 'active' and b.ends between v_day and v_day + 7),
            'pending', count(*) filter (where b.status = 'pending'),
            'guest', count(*) filter (where b.status = 'guest'),
            'listed', count(*) filter (where b.status = 'listed'),
            'visited_today', count(*) filter (where b.last_at >= (v_day::timestamp at time zone 'Africa/Cairo')),
            'has_balance', count(*) filter (where b.balance_due > 0),
            'male', count(*) filter (where b.gender = 'm'),
            'female', count(*) filter (where b.gender = 'f'),
            'balance_due', coalesce(sum(b.balance_due), 0)) from base b)
  into v_total, v_rows, v_counts;
  return jsonb_build_object('rows', v_rows, 'total', v_total, 'counts', v_counts, 'limit', v_limit, 'offset', v_offset);
end $$;

-- rows for a CSV / Excel download (perm members). Flat values only; sort/limit/offset are ignored (all rows).
create or replace function public.owner_export_members(p_gym text, p_filter jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; f jsonb; v_day date; v_rows jsonb;
begin
  g := rf_gym_for(p_gym, 'members');
  f := rf_filter_clean(p_filter);
  v_day := rf_today();
  select coalesce(jsonb_agg(jsonb_build_object('member_no', m.member_no, 'card_code', m.card_code, 'name', m.name,
           'phone', m.phone, 'gender', m.gender, 'package', p.name, 'category', p.category, 'starts', m.starts, 'ends', m.ends,
           'status', rf_mstate(m, v_day), 'joined', m.user_id is not null, 'visits_left', m.visits_left,
           'balance_due', m.balance_due,
           'last_checkin', (select max(c.at) from checkins c where c.gym_id = m.gym_id and c.membership_id = m.id))
           order by m.member_no), '[]'::jsonb)
  into v_rows
  from memberships m left join packages p on p.id = m.package_id
  where m.gym_id = g.id and rf_member_match(m, f, v_day) and rf_mstate_in(m, f -> 'status', v_day);
  perform rf_audit(g.id, 'members_export', null, jsonb_build_object('rows', jsonb_array_length(v_rows), 'filter', f));
  return jsonb_build_object('columns', jsonb_build_array('member_no', 'card_code', 'name', 'phone', 'gender', 'package',
           'category', 'starts', 'ends', 'status', 'joined', 'visits_left', 'balance_due', 'last_checkin'),
           'rows', v_rows, 'count', jsonb_array_length(v_rows));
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
  if p ? 'phone' then
    t := rf_phone(p ->> 'phone');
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
  if m.ends is not null and (m.ends > rf_today() + 3660 or m.ends < rf_today() - 3660) then raise exception 'bad_input'; end if;
  update memberships set name = m.name, gender = m.gender, birth_year = m.birth_year, package_id = m.package_id,
    starts = m.starts, ends = m.ends, phone = m.phone, card_code = m.card_code, notes = m.notes
  where id = m.id;
  perform rf_audit(g.id, 'member_update', m.id::text, p);
  return jsonb_build_object('ok', true, 'id', m.id, 'member_no', m.member_no, 'name', m.name, 'gender', m.gender,
    'birth_year', m.birth_year, 'package', rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends, 'status', m.status,
    'phone', m.phone, 'card_code', m.card_code, 'notes', m.notes);
end $$;

-- ================================================================ home (v1.2 counters)

create or replace function public.owner_home(p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_perms jsonb; v_needs jsonb; v_stats jsonb; v_money jsonb := null; v_month jsonb := null;
  v_prev jsonb := null; v_pay boolean; v_mem boolean; v_mod boolean; v_staff boolean; v_day date;
begin
  g := rf_gym_for(p_gym, 'any');
  v_perms := rf_perms(g.id);
  v_pay := rf_perm_ok(v_perms, 'desk,money');
  v_mem := rf_perm_ok(v_perms, 'desk,members');
  v_mod := rf_perm_ok(v_perms, 'members');
  v_staff := rf_perm_ok(v_perms, 'staff');
  v_day := rf_today();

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
      select (i.due_date::timestamp at time zone 'Africa/Cairo'), jsonb_build_object('k', 'installment_due', 'id', i.id,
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
    'checkins_today', (select count(*) from checkins c where c.gym_id = g.id and c.at >= rf_day_start()),
    'expiring_7d', (select count(*) from memberships m where m.gym_id = g.id and m.status in ('listed', 'active')
                    and m.ends between v_day and v_day + 7),
    'refkas', (select count(*) from refkas r where r.gym_id = g.id and r.ended_at is null),
    'trained_expired_today', (select count(*) from checkins c where c.gym_id = g.id and c.expired and c.at >= rf_day_start()),
    'guests_today', (select count(*) from guest_visits v where v.gym_id = g.id and v.at >= rf_day_start()),
    'staff_in', (select count(*) from staff s where s.gym_id = g.id and s.active
                 and (select a.kind from attendance a where a.staff_id = s.id and a.at > now() - interval '16 hours'
                      order by a.at desc limit 1) = 'in')
  ) into v_stats;

  -- check-ins per Cairo hour today, and the same weekday last week up to this hour
  v_stats := v_stats || jsonb_build_object(
    'checkins_hourly', (select jsonb_agg(coalesce(c.n, 0) order by h.h) from generate_series(0, 23) h(h)
                        left join (select extract(hour from at at time zone 'Africa/Cairo')::int hr, count(*)::int n
                                   from checkins where gym_id = g.id and at >= rf_day_start() group by 1) c on c.hr = h.h),
    'checkins_prev', (select count(*) from checkins where gym_id = g.id
                      and at >= rf_day_start() - interval '7 days' and at < now() - interval '7 days'));

  if rf_perm_ok(v_perms, 'money') then
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0))
    into v_prev from money
    where gym_id = g.id
      and at >= ((date_trunc('month', v_day::timestamp) - interval '1 month') at time zone 'Africa/Cairo')
      and rf_cairo_day(at) <= least((date_trunc('month', v_day::timestamp) - interval '1 day')::date,
                                    (date_trunc('month', v_day::timestamp) - interval '1 month')::date
                                      + (extract(day from v_day)::int - 1));
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0),
                              'discounts', coalesce(sum(discount), 0))
    into v_money from money where gym_id = g.id and at >= rf_day_start();
    select jsonb_build_object('in', coalesce(sum(amount) filter (where dir = 'in'), 0),
                              'out', coalesce(sum(amount) filter (where dir = 'out'), 0),
                              'net', coalesce(sum(case when dir = 'in' then amount else -amount end), 0),
                              'discounts', coalesce(sum(discount), 0))
    into v_month from money
    where gym_id = g.id and at >= (date_trunc('month', v_day::timestamp) at time zone 'Africa/Cairo');
  end if;

  return jsonb_build_object('gym', rf_gym_json(g), 'needs', v_needs, 'stats', v_stats,
    'money_today', v_money, 'money_month', v_month, 'money_prev_month', v_prev, 'perms', v_perms,
    'is_owner', rf_is_owner(g.id));
end $$;

-- ================================================================ money report (v1.2: discounts and refunds)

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
                 'discounts', coalesce(sum(discount), 0),
                 'refunds', coalesce(sum(amount) filter (where dir = 'out' and category = 'refund'), 0),
                 'count', count(*))
               from money where gym_id = g.id and at >= v_a and at < v_b),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'in', i, 'out', o, 'discounts', ds) order by d), '[]'::jsonb) from (
                 select rf_cairo_day(at) d, coalesce(sum(amount) filter (where dir = 'in'), 0) i,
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

-- ================================================================ decisions use durations in days and package counters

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
    v_ends := rf_pkg_ends(pk, v_from);
    perform rf_pkg_apply(m.id, pk, m.ends is not null and m.ends >= rf_today());
    update memberships set
      package_id = pk.id,
      starts = case when m.starts is null or m.ends is null or m.ends < rf_today() then rf_today() else m.starts end,
      ends = v_ends,
      status = case when m.user_id is not null then 'active' else m.status end
    where id = m.id;
    v_money := rf_money_v2(g.id, 'in', pay.amount, pay.method, 'membership', pay.ref, m.id, pay.id, null, clock_timestamp(),
                           0, null, null);
  end if;

  update payments set status = case when p_ok then 'ok' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), staff_id = rf_staff_id(g.id)
  where id = pay.id;
  perform rf_audit(g.id, case when p_ok then 'payment_ok' else 'payment_reject' end, pay.id::text,
                   jsonb_build_object('amount', pay.amount, 'method', pay.method, 'membership_id', pay.membership_id));
  return jsonb_build_object('ok', true, 'ends', v_ends, 'money_id', v_money);
end $$;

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
                                    then rf_pkg_ends(pk, greatest(rf_today(), coalesce(m.ends, rf_today())))
                                    else m.ends end);
    if pk.id is not null then perform rf_pkg_apply(m.id, pk, m.ends is not null and m.ends >= rf_today()); end if;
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
    delete from memberships where id = m.id;
    perform rf_audit(g.id, 'guest_reject', m.id::text, jsonb_build_object('user', m.user_id, 'name', m.name));
    return jsonb_build_object('ok', true);
  end if;

  v_ends := coalesce(p_ends, case when pk.id is not null then rf_pkg_ends(pk, rf_today()) end);
  if pk.id is not null then perform rf_pkg_apply(m.id, pk, false); end if;
  update memberships set status = 'active', package_id = pk.id, starts = rf_today(), ends = v_ends
  where id = m.id;
  perform rf_audit(g.id, 'guest_ok', m.id::text, jsonb_build_object('user', m.user_id));
  return jsonb_build_object('ok', true, 'ends', v_ends, 'status', 'active');
end $$;

-- members renew in the app only to membership packages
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
  select * into pk from packages where id = p_package_id and gym_id = g.id and active and deleted_at is null
    and kind = 'membership';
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
