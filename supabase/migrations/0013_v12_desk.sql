-- Refka v1.2 desk: check-in rules (freeze, visits), card codes and the scanner input, new desk ops (freeze, unfreeze,
-- pay_installment, refund, pt_sell, pt_attend, guest_visit, sell_single, set_photo, set_card, use_extra), discounts and
-- installments on sales, snapshot additions, the member card, PT for trainers. Existing op kinds keep their fields.

-- ================================================================ check-in writer (every path goes through here)
-- Raises frozen during a freeze. Writes nothing within 3 hours of another check-in (false). The first check-in of a
-- Cairo day takes one visit when visits are counted; at 0 it is still written, flagged no_visits.
create or replace function public.rf_checkin_at(p_gym uuid, p_membership uuid, p_via text, p_at timestamptz,
  p_expired boolean, p_op uuid default null) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare m memberships; v_day date; v_same boolean; v_nov boolean := false;
begin
  select * into m from memberships where id = p_membership for update;
  v_day := rf_cairo_day(p_at);
  if m.frozen_from is not null and v_day between m.frozen_from and m.frozen_until then raise exception 'frozen'; end if;
  if exists (select 1 from checkins where membership_id = p_membership
             and at > p_at - interval '3 hours' and at < p_at + interval '3 hours') then
    return false;
  end if;
  v_same := exists (select 1 from checkins where membership_id = p_membership
                    and at >= (v_day::timestamp at time zone 'Africa/Cairo')
                    and at < ((v_day + 1)::timestamp at time zone 'Africa/Cairo'));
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

-- what the check-in card shows
create or replace function public.rf_card_json(p_m uuid) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'card_code', m.card_code, 'name', m.name,
    'ends', m.ends, 'days_left', case when m.ends is null then null else m.ends - public.rf_today() end,
    'state', public.rf_mstate(m, public.rf_today()), 'visits_left', m.visits_left, 'guest_passes_left', m.guest_passes_left,
    'extras_left', m.extras_left, 'balance_due', m.balance_due, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until,
    'freeze_days_left', m.freeze_days_left, 'has_photo', m.photo is not null, 'package', public.rf_pkg_brief(m.package_id),
    'no_visits', coalesce((select c.no_visits from public.checkins c where c.membership_id = m.id order by c.at desc limit 1), false),
    'pt', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'staff_id', t.staff_id,
              'trainer', (select s.name from public.staff s where s.id = t.staff_id),
              'sessions_left', t.sessions_left, 'ends', t.ends)), '[]'::jsonb)
           from public.pt_subs t where t.membership_id = m.id and t.status = 'active'))
  from public.memberships m where m.id = p_m
$$;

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
       or (v_parts[1] = 'rf2' and rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(v_parts[3]::bigint * 60)), v_id,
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
  v_phone := rf_phone(v);
  if v_phone is not null then
    select id into v_id from memberships where gym_id = g.id and phone = v_phone;
    if v_id is not null then return v_id; end if;
  end if;
  select array_agg(id) into v_ids from memberships where gym_id = g.id and lower(name) = lower(rf_line(v));
  if coalesce(array_length(v_ids, 1), 0) = 1 then return v_ids[1]; end if;
  if coalesce(array_length(v_ids, 1), 0) > 1 then raise exception 'dup'; end if;
  raise exception 'not_found';
end $$;

create or replace function public.rf_installment_add(p_gym uuid, p_m uuid, p_pt uuid, p_amount int, p_due date, p_op uuid)
returns uuid
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid;
begin
  insert into installments (gym_id, membership_id, pt_sub_id, amount, due_date, source, staff_id, op_id)
  values (p_gym, p_m, p_pt, p_amount, p_due, 'sale', rf_staff_id(p_gym), p_op) returning id into v_id;
  perform rf_balance_refresh(p_m);
  return v_id;
end $$;

-- ================================================================ one desk op (v1.2)
create or replace function public.rf_desk_apply(g public.gyms, p_op jsonb, p_op_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v jsonb; v_body jsonb; v_kind text; v_at timestamptz; v_day date; m memberships; pk packages; s staff; t pt_subs;
  inst installments; v_mid uuid; v_code text; v_bucket bigint; v_written boolean; v_exp boolean;
  v_amount int; v_method text; v_ref text; v_cat text; v_note text; v_from date; v_ends date; v_starts date;
  pay payments; v_money uuid; v_phone text; v_name text; v_gender text; v_year int; v_cur int;
  v_last day_closes; v_in int; v_out int; v_counted int; c day_closes; v_days int; v_unused int; v_inst uuid;
  v_price int; v_disc int; v_net int; v_paid int; v_rest int; v_running boolean; v_link uuid; v_card text;
  v_refundable int; v_cancel boolean; v_pct int; v_key text; v_n int;
begin
  v_body := coalesce(case when jsonb_typeof(p_op -> 'data') = 'object' then p_op -> 'data' end,
                     case when jsonb_typeof(p_op -> 'payload') = 'object' then p_op -> 'payload' end, '{}'::jsonb);
  v := p_op || (v_body - 'kind');
  v_kind := p_op ->> 'kind';
  v_at := rf_at(v ->> 'at');
  v_day := rf_cairo_day(v_at);
  if v ? 'membership_id' and v_kind not in ('checkin') then
    select * into m from memberships where id = rf_uuid(v ->> 'membership_id') and gym_id = g.id for update;
  end if;

  if v_kind = 'checkin' then
    if v ? 'membership_id' and jsonb_typeof(v -> 'membership_id') = 'string' then
      v_mid := rf_uuid(v ->> 'membership_id');
      if not exists (select 1 from memberships where id = v_mid and gym_id = g.id) then raise exception 'not_found'; end if;
    elsif v ? 'q' then
      v_mid := rf_desk_find(g, v ->> 'q', rf_bucket60(v_at));
    else
      v_code := btrim(coalesce(v ->> 'code', v ->> 'token', ''));
      if v_code ~ '^[0-9]{6}$' then
        v_mid := rf_code_member(g, v_code, rf_bucket60(v_at));
        if v_mid is null then raise exception 'bad_token'; end if;
      elsif v_code like 'rf_.%' then
        v_mid := rf_desk_find(g, v_code, rf_bucket60(v_at));
      else
        raise exception 'bad_token';
      end if;
    end if;
    select * into m from memberships where id = v_mid and gym_id = g.id for update;
    if m.status = 'pending' then raise exception 'pending_identity'; end if;
    if m.status = 'guest' then raise exception 'not_member'; end if;
    v_exp := m.ends is not null and m.ends < v_day;
    v_written := rf_checkin_at(g.id, m.id, case when v ->> 'via' = 'qr' then 'qr' else 'desk' end, v_at, v_exp, p_op_id);
    return rf_card_json(m.id) || jsonb_build_object('days_left', case when m.ends is null then null else m.ends - v_day end,
      'expired', v_exp, 'already', not v_written, 'at', v_at,
      'no_visits', v_written and coalesce((select ck.no_visits from checkins ck where ck.membership_id = m.id and ck.op_id = p_op_id limit 1), false));
  end if;

  -- every other kind that names a membership needs it in this gym
  if v ? 'membership_id' and m.id is null then raise exception 'not_found'; end if;

  if v_kind = 'renew' then
    if m.id is null then raise exception 'not_found'; end if;
    if m.status = 'pending' then raise exception 'pending_identity'; end if;
    select * into pk from packages where id = rf_uuid(v ->> 'package_id') and gym_id = g.id and deleted_at is null;
    if not found then raise exception 'not_found'; end if;
    if pk.kind <> 'membership' then raise exception 'bad_input'; end if;
    select x.price, x.discount, x.net, x.paid, x.rest into v_price, v_disc, v_net, v_paid, v_rest
    from rf_sale_math(g.id, pk, v, false) x;
    v_method := rf_method(v ->> 'method');
    v_ref := rf_line(v ->> 'ref');
    if v_ref is not null and char_length(v_ref) > 60 then raise exception 'bad_input'; end if;
    v_starts := rf_date(v ->> 'starts');
    if v_starts is not null and (v_starts < v_day - 31 or v_starts > v_day + 31) then raise exception 'bad_input'; end if;
    v_from := rf_renew_from(m.ends, v_day, v_starts);
    v_ends := rf_pkg_ends(pk, v_from);
    v_running := m.ends is not null and m.ends >= v_day;
    perform rf_pkg_apply(m.id, pk, v_running);
    update memberships set package_id = pk.id,
      starts = case when m.starts is null or m.ends is null or m.ends < v_from then v_from else m.starts end,
      ends = v_ends,
      status = case when m.status = 'guest' then 'active' else m.status end
    where id = m.id;
    insert into payments (gym_id, membership_id, package_id, amount, method, ref, status, created_at, decided_by,
                          decided_at, staff_id, op_id, discount)
    values (g.id, m.id, pk.id, v_paid, v_method, v_ref, 'ok', v_at, auth.uid(), now(), rf_staff_id(g.id), p_op_id, v_disc)
    returning * into pay;
    v_money := rf_money_v2(g.id, 'in', v_paid, v_method, 'membership', v_ref, m.id, pay.id, p_op_id, v_at, v_disc, null, null);
    if v_rest > 0 then v_inst := rf_installment_add(g.id, m.id, null, v_rest, rf_due_date(v, v_day), p_op_id); end if;
    return jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'package_id', pk.id,
      'from', v_from, 'ends', v_ends, 'payment_id', pay.id, 'money_id', v_money, 'amount', v_paid, 'price', v_price,
      'discount', v_disc, 'rest', v_rest, 'installment_id', v_inst,
      'balance_due', (select balance_due from memberships where id = m.id),
      'visits_left', (select visits_left from memberships where id = m.id));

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
    v_card := nullif(btrim(coalesce(v ->> 'card_code', '')), '');
    if v_card is not null and v_card !~ '^[A-Za-z0-9_-]{1,32}$' then raise exception 'bad_input'; end if;
    if v ? 'photo' and jsonb_typeof(v -> 'photo') = 'string' and not rf_img_ok(v ->> 'photo', 60000) then raise exception 'bad_input'; end if;
    select * into pk from packages where id = rf_uuid(v ->> 'package_id') and gym_id = g.id and deleted_at is null;
    if not found then raise exception 'not_found'; end if;
    if pk.kind <> 'membership' then raise exception 'bad_input'; end if;
    select x.price, x.discount, x.net, x.paid, x.rest into v_price, v_disc, v_net, v_paid, v_rest
    from rf_sale_math(g.id, pk, v, false) x;
    v_method := rf_method(v ->> 'method');
    if exists (select 1 from memberships where gym_id = g.id and phone = v_phone) then raise exception 'dup'; end if;
    if v_card is not null and exists (select 1 from memberships where gym_id = g.id and lower(card_code) = lower(v_card)) then
      raise exception 'dup';
    end if;
    v_ends := rf_pkg_ends(pk, v_day);
    begin
      insert into memberships (gym_id, phone, name, gender, birth_year, package_id, starts, ends, status, card_code, photo)
      values (g.id, v_phone, v_name, v_gender, v_year, pk.id, v_day, v_ends, 'listed', v_card,
              case when jsonb_typeof(v -> 'photo') = 'string' then v ->> 'photo' end) returning * into m;
    exception when unique_violation then raise exception 'dup';
    end;
    perform rf_pkg_apply(m.id, pk, false);
    insert into payments (gym_id, membership_id, package_id, amount, method, status, created_at, decided_by, decided_at,
                          staff_id, op_id, discount)
    values (g.id, m.id, pk.id, v_paid, v_method, 'ok', v_at, auth.uid(), now(), rf_staff_id(g.id), p_op_id, v_disc)
    returning * into pay;
    v_money := rf_money_v2(g.id, 'in', v_paid, v_method, 'membership', 'new member', m.id, pay.id, p_op_id, v_at, v_disc, null, null);
    if v_rest > 0 then v_inst := rf_installment_add(g.id, m.id, null, v_rest, rf_due_date(v, v_day), p_op_id); end if;
    return jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'phone', m.phone,
      'card_code', m.card_code, 'ends', v_ends, 'payment_id', pay.id, 'money_id', v_money, 'amount', v_paid,
      'discount', v_disc, 'rest', v_rest, 'installment_id', v_inst);

  elsif v_kind in ('cash_in', 'cash_out') then
    if v_kind = 'cash_out' and not rf_can(g.id, 'expenses') then raise exception 'not_allowed'; end if;
    v_amount := rf_amount(v -> 'amount');
    v_method := rf_method(v ->> 'method');
    v_cat := lower(coalesce(rf_line(v ->> 'category'), 'other'));
    if char_length(v_cat) > 40 or v_cat = 'refund' then raise exception 'bad_input'; end if;
    v_note := rf_line(v ->> 'note');
    if v_note is not null and char_length(v_note) > 200 then raise exception 'bad_input'; end if;
    v_money := rf_money_add(g.id, case when v_kind = 'cash_in' then 'in' else 'out' end, v_amount, v_method, v_cat,
                            v_note, null, null, p_op_id, v_at);
    return jsonb_build_object('money_id', v_money, 'dir', case when v_kind = 'cash_in' then 'in' else 'out' end,
      'amount', v_amount, 'method', v_method, 'category', v_cat, 'at', v_at);

  elsif v_kind = 'staff_mark' then
    select * into s from staff where id = rf_uuid(v ->> 'staff_id') and gym_id = g.id and active;
    if not found then raise exception 'not_found'; end if;
    if s.needs_login then raise exception 'not_allowed'; end if;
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
    perform 1 from gyms where id = g.id for update;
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

  -- ---------------------------------------------------------------- v1.2 kinds
  elsif v_kind = 'freeze' then
    if m.id is null then raise exception 'not_found'; end if;
    if m.status in ('pending', 'guest') then raise exception 'not_member'; end if;
    if jsonb_typeof(v -> 'days') <> 'number' or (v ->> 'days') !~ '^[0-9]{1,3}$' then raise exception 'bad_input'; end if;
    v_days := (v ->> 'days')::int;
    if v_days not between 1 and 365 then raise exception 'bad_input'; end if;
    v_from := coalesce(rf_date(v ->> 'from'), v_day);
    if v_from < v_day - 7 or v_from > v_day + 60 then raise exception 'bad_input'; end if;
    if m.ends is null or m.ends < v_from then raise exception 'expired'; end if;
    if m.frozen_until is not null and m.frozen_until >= v_day then raise exception 'dup'; end if;
    v_note := rf_line(v ->> 'note');
    if v_note is not null and char_length(v_note) > 200 then raise exception 'bad_input'; end if;
    if v_days > m.freeze_days_left then
      -- beyond the package's allowance only with the members permission and a written reason
      if not rf_can(g.id, 'members') or v_note is null then raise exception 'not_allowed'; end if;
    end if;
    update memberships set frozen_from = v_from, frozen_until = v_from + v_days - 1, ends = ends + v_days,
      freeze_days_left = greatest(0, freeze_days_left - v_days)
    where id = m.id returning * into m;
    return jsonb_build_object('membership_id', m.id, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until,
      'ends', m.ends, 'freeze_days_left', m.freeze_days_left, 'over_allowance', v_note is not null and v_days > m.freeze_days_left + v_days);

  elsif v_kind = 'unfreeze' then
    if m.id is null then raise exception 'not_found'; end if;
    if m.frozen_until is null or m.frozen_until < v_day then raise exception 'bad_input'; end if;
    v_unused := m.frozen_until - greatest(v_day, m.frozen_from) + 1;
    update memberships set ends = ends - v_unused, freeze_days_left = freeze_days_left + v_unused,
      frozen_from = case when v_day <= m.frozen_from then null else frozen_from end,
      frozen_until = case when v_day <= m.frozen_from then null else v_day - 1 end
    where id = m.id returning * into m;
    return jsonb_build_object('membership_id', m.id, 'returned_days', v_unused, 'ends', m.ends,
      'freeze_days_left', m.freeze_days_left, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until);

  elsif v_kind = 'pay_installment' then
    select * into inst from installments where id = rf_uuid(v ->> 'installment_id') and gym_id = g.id for update;
    if not found or inst.cancelled_at is not null then raise exception 'not_found'; end if;
    if inst.paid_at is not null then raise exception 'dup'; end if;
    v_amount := case when v ? 'amount' and jsonb_typeof(v -> 'amount') <> 'null' then rf_amount(v -> 'amount')
                     else inst.amount - inst.paid_amount end;
    if v_amount > inst.amount - inst.paid_amount then raise exception 'bad_input'; end if;
    v_method := rf_method(v ->> 'method');
    v_money := rf_money_v2(g.id, 'in', v_amount, v_method, 'installment', null, inst.membership_id, null, p_op_id, v_at, 0,
                           inst.pt_sub_id, inst.id);
    update installments set paid_amount = paid_amount + v_amount,
      paid_at = case when paid_amount + v_amount = amount then v_at end,
      paid_money_id = case when paid_amount + v_amount = amount then v_money else paid_money_id end
    where id = inst.id returning * into inst;
    if inst.pt_sub_id is not null then update pt_subs set paid = paid + v_amount where id = inst.pt_sub_id; end if;
    return jsonb_build_object('installment_id', inst.id, 'paid', v_amount, 'left', inst.amount - inst.paid_amount,
      'done', inst.paid_at is not null, 'money_id', v_money, 'balance_due', rf_balance_refresh(inst.membership_id));

  elsif v_kind = 'refund' then
    if not rf_can(g.id, 'money,refund') then raise exception 'not_allowed'; end if;
    v_amount := rf_amount(v -> 'amount');
    v_method := rf_method(v ->> 'method');
    v_note := rf_line(v ->> 'reason');
    if v_note is null or char_length(v_note) not between 2 and 200 then raise exception 'bad_input'; end if;
    v_cancel := coalesce((v ->> 'cancel') = 'true', false);
    if v ? 'pt_sub_id' then
      select * into t from pt_subs where id = rf_uuid(v ->> 'pt_sub_id') and gym_id = g.id for update;
      if not found then raise exception 'not_found'; end if;
      select coalesce(sum(case when dir = 'in' then amount else -amount end), 0) into v_refundable
      from money where pt_sub_id = t.id;
      if v_amount > v_refundable then raise exception 'bad_input'; end if;
      v_money := rf_money_v2(g.id, 'out', v_amount, v_method, 'refund', v_note, t.membership_id, null, p_op_id, v_at, 0, t.id, null);
      update pt_subs set paid = paid - v_amount, status = case when v_cancel then 'cancelled' else status end where id = t.id;
      if v_cancel then
        update installments set cancelled_at = now() where pt_sub_id = t.id and paid_at is null and cancelled_at is null;
        perform rf_balance_refresh(t.membership_id);
      end if;
      return jsonb_build_object('money_id', v_money, 'amount', v_amount, 'pt_sub_id', t.id, 'cancelled', v_cancel,
        'refundable_left', v_refundable - v_amount);
    end if;
    if m.id is null then raise exception 'not_found'; end if;
    select coalesce(sum(case when dir = 'in' then amount else -amount end), 0) into v_refundable
    from money where membership_id = m.id and pt_sub_id is null and (category in ('membership', 'installment', 'refund'));
    if v_amount > v_refundable then raise exception 'bad_input'; end if;
    v_money := rf_money_v2(g.id, 'out', v_amount, v_method, 'refund', v_note, m.id, null, p_op_id, v_at, 0, null, null);
    if v_cancel then
      update memberships set ends = least(coalesce(ends, v_day), v_day), visits_left = case when visits_left is null then null else 0 end,
        frozen_from = null, frozen_until = null
      where id = m.id;
      update installments set cancelled_at = now()
      where membership_id = m.id and pt_sub_id is null and paid_at is null and cancelled_at is null;
      perform rf_balance_refresh(m.id);
    end if;
    return jsonb_build_object('money_id', v_money, 'amount', v_amount, 'membership_id', m.id, 'cancelled', v_cancel,
      'ends', (select ends from memberships where id = m.id), 'refundable_left', v_refundable - v_amount);

  elsif v_kind = 'pt_sell' then
    if m.id is null then raise exception 'not_found'; end if;
    if m.status in ('pending', 'guest') then raise exception 'not_member'; end if;
    select * into s from staff where id = rf_uuid(v ->> 'staff_id') and gym_id = g.id and active and needs_login
      and coalesce((perms ->> 'train') = 'true', false);
    if not found then raise exception 'not_found'; end if;
    select * into pk from packages where id = rf_uuid(v ->> 'package_id') and gym_id = g.id and deleted_at is null and kind = 'pt';
    if not found then raise exception 'not_found'; end if;
    if v ? 'commission_pct' and jsonb_typeof(v -> 'commission_pct') <> 'null' then
      if jsonb_typeof(v -> 'commission_pct') <> 'number' or (v ->> 'commission_pct') !~ '^[0-9]{1,3}$'
         or (v ->> 'commission_pct')::int > 100 then raise exception 'bad_input'; end if;
      v_pct := (v ->> 'commission_pct')::int;
    end if;
    select x.price, x.discount, x.net, x.paid, x.rest into v_price, v_disc, v_net, v_paid, v_rest
    from rf_sale_math(g.id, pk, v, false) x;
    v_method := rf_method(v ->> 'method');
    insert into pt_subs (gym_id, membership_id, staff_id, package_id, sessions_total, sessions_left, starts, ends, price,
                         discount, paid, commission_pct, sold_by_staff, op_id)
    values (g.id, m.id, s.id, pk.id, pk.sessions, pk.sessions, v_day, rf_pkg_ends(pk, v_day), v_price, v_disc, v_paid, v_pct,
            rf_staff_id(g.id), p_op_id)
    returning * into t;
    v_money := rf_money_v2(g.id, 'in', v_paid, v_method, 'pt', pk.name, m.id, null, p_op_id, v_at, v_disc, t.id, null);
    if v_rest > 0 then v_inst := rf_installment_add(g.id, m.id, t.id, v_rest, rf_due_date(v, v_day), p_op_id); end if;
    -- the member still decides in the app whether the trainer may see his workout log
    if m.user_id is not null and m.user_id is distinct from s.user_id
       and not exists (select 1 from trainer_links l where l.staff_id = s.id and l.user_id = m.user_id and l.status <> 'ended') then
      insert into trainer_links (gym_id, staff_id, user_id, status, initiated_by)
      values (g.id, s.id, m.user_id, 'pending', 'staff') returning id into v_link;
    end if;
    return jsonb_build_object('pt_sub_id', t.id, 'membership_id', m.id, 'staff_id', s.id, 'trainer', s.name,
      'sessions_left', t.sessions_left, 'ends', t.ends, 'price', v_price, 'discount', v_disc, 'amount', v_paid,
      'rest', v_rest, 'installment_id', v_inst, 'money_id', v_money, 'link_id', v_link);

  elsif v_kind = 'pt_attend' then
    select * into t from pt_subs where id = rf_uuid(v ->> 'pt_sub_id') and gym_id = g.id for update;
    if not found or t.status = 'cancelled' then raise exception 'not_found'; end if;
    if t.ends < v_day then raise exception 'expired'; end if;
    if t.sessions_left <= 0 or t.status = 'done' then raise exception 'no_sessions'; end if;
    update pt_subs set sessions_left = sessions_left - 1,
      status = case when sessions_left - 1 = 0 then 'done' else status end
    where id = t.id returning * into t;
    insert into pt_sessions (gym_id, pt_sub_id, staff_id, at, by_user, via, op_id)
    values (g.id, t.id, t.staff_id, v_at, auth.uid(), 'desk', p_op_id);
    return jsonb_build_object('pt_sub_id', t.id, 'sessions_left', t.sessions_left, 'status', t.status, 'at', v_at);

  elsif v_kind = 'guest_visit' then
    if m.id is null then raise exception 'not_found'; end if;
    if m.status in ('pending', 'guest') then raise exception 'not_member'; end if;
    if m.ends is not null and m.ends < v_day then raise exception 'expired'; end if;
    if m.frozen_from is not null and v_day between m.frozen_from and m.frozen_until then raise exception 'frozen'; end if;
    v_name := rf_line(v ->> 'guest_name');
    if v_name is null or char_length(v_name) not between 2 and 60 then raise exception 'bad_input'; end if;
    if coalesce(btrim(v ->> 'guest_phone'), '') <> '' then
      v_phone := rf_phone(v ->> 'guest_phone');
      if v_phone is null then raise exception 'bad_input'; end if;
    end if;
    if m.guest_passes_left <= 0 then raise exception 'no_passes'; end if;
    update memberships set guest_passes_left = guest_passes_left - 1 where id = m.id returning * into m;
    insert into guest_visits (gym_id, membership_id, name, phone, at, staff_id, op_id)
    values (g.id, m.id, v_name, v_phone, v_at, rf_staff_id(g.id), p_op_id);
    return jsonb_build_object('membership_id', m.id, 'guest_name', v_name, 'guest_passes_left', m.guest_passes_left, 'at', v_at);

  elsif v_kind = 'sell_single' then
    select * into pk from packages where id = rf_uuid(v ->> 'package_id') and gym_id = g.id and deleted_at is null and kind = 'single';
    if not found then raise exception 'not_found'; end if;
    select x.price, x.discount, x.net, x.paid, x.rest into v_price, v_disc, v_net, v_paid, v_rest
    from rf_sale_math(g.id, pk, v, true) x;
    v_method := rf_method(v ->> 'method');
    v_name := rf_line(v ->> 'name');
    if v_name is not null and char_length(v_name) > 60 then raise exception 'bad_input'; end if;
    if coalesce(btrim(v ->> 'phone'), '') <> '' then
      v_phone := rf_phone(v ->> 'phone');
      if v_phone is null then raise exception 'bad_input'; end if;
    end if;
    v_note := left(concat_ws(' ', pk.name, v_name, v_phone), 200);
    v_money := rf_money_v2(g.id, 'in', v_paid, v_method, 'single', v_note, m.id, null, p_op_id, v_at, v_disc, null, null);
    return jsonb_build_object('money_id', v_money, 'package_id', pk.id, 'amount', v_paid, 'discount', v_disc, 'at', v_at);

  elsif v_kind = 'set_photo' then
    if m.id is null then raise exception 'not_found'; end if;
    if jsonb_typeof(v -> 'photo') = 'null' then
      update memberships set photo = null where id = m.id;
    elsif jsonb_typeof(v -> 'photo') = 'string' and rf_img_ok(v ->> 'photo', 60000) then
      update memberships set photo = v ->> 'photo' where id = m.id;
    else
      raise exception 'bad_input';
    end if;
    return jsonb_build_object('membership_id', m.id, 'has_photo', jsonb_typeof(v -> 'photo') = 'string');

  elsif v_kind = 'set_card' then
    if m.id is null then raise exception 'not_found'; end if;
    v_card := nullif(btrim(coalesce(v ->> 'card_code', '')), '');
    if v_card is not null and v_card !~ '^[A-Za-z0-9_-]{1,32}$' then raise exception 'bad_input'; end if;
    if v_card is not null and exists (select 1 from memberships where gym_id = g.id and lower(card_code) = lower(v_card)
                                      and id <> m.id) then
      raise exception 'dup';
    end if;
    update memberships set card_code = v_card where id = m.id;
    return jsonb_build_object('membership_id', m.id, 'card_code', v_card);

  elsif v_kind = 'set_phone' then
    -- a card-only member (imported without phone) gets his phone; never changes the phone of a joined member
    if m.id is null then raise exception 'not_found'; end if;
    v_phone := rf_phone(v ->> 'phone');
    if v_phone is null then raise exception 'bad_input'; end if;
    if m.user_id is not null and v_phone is distinct from m.phone then raise exception 'not_allowed'; end if;
    if exists (select 1 from memberships where gym_id = g.id and phone = v_phone and id <> m.id) then raise exception 'dup'; end if;
    update memberships set phone = v_phone where id = m.id;
    return jsonb_build_object('membership_id', m.id, 'phone', v_phone);

  elsif v_kind = 'use_extra' then
    if m.id is null then raise exception 'not_found'; end if;
    v_key := lower(rf_line(v ->> 'key'));
    if v_key is null then raise exception 'bad_input'; end if;
    v_n := coalesce((m.extras_left ->> v_key)::int, 0);
    if v_n <= 0 then raise exception 'no_extras'; end if;
    update memberships set extras_left = case when v_n - 1 = 0 then extras_left - v_key
                                              else extras_left || jsonb_build_object(v_key, v_n - 1) end
    where id = m.id returning * into m;
    return jsonb_build_object('membership_id', m.id, 'key', v_key, 'left', v_n - 1, 'extras_left', m.extras_left);

  else
    raise exception 'bad_input';
  end if;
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
      v_bucket := case when rf_qr2_code(rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(v_now * 60)), m.id, v_now)) = v_tok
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
      if rf_qr2_sig(rf_day_key(g.qr_secret, rf_bucket_day(v_bucket * 60)), m.id, v_bucket) <> v_parts[4] then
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
     or (m.ends is not null and m.ends < rf_today()) then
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

-- ================================================================ snapshot v1.2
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
                   order by p.kind, p.sort, p.price, p.created_at), '[]'::jsonb)
                 from packages p where p.gym_id = g.id and p.deleted_at is null),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'member_no', m.member_no, 'card_code', m.card_code,
                   'name', m.name, 'phone', m.phone, 'gender', m.gender, 'package_id', m.package_id, 'starts', m.starts,
                   'ends', m.ends, 'status', m.status, 'joined', m.user_id is not null, 'visits_left', m.visits_left,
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
                       'checkins', (select count(*) from checkins c where c.gym_id = g.id and c.at >= rf_day_start()),
                       'guests', (select count(*) from guest_visits v where v.gym_id = g.id and v.at >= rf_day_start()))
                     from money where gym_id = g.id and at >= rf_day_start()),
    'money_today', (select coalesce(jsonb_agg(rf_money_json(x) || jsonb_build_object('discount', x.discount)
                      order by x.at desc), '[]'::jsonb) from (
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
                union all
                select (i.due_date::timestamp at time zone 'Africa/Cairo'), jsonb_build_object('k', 'installment_due', 'id', i.id,
                  'at', i.due_date, 'due_date', i.due_date, 'late_days', v_today - i.due_date,
                  'amount', i.amount - i.paid_amount, 'membership_id', m.id, 'member_no', m.member_no, 'name', m.name)
                from installments i join memberships m on m.id = i.membership_id
                where i.gym_id = g.id and i.paid_at is null and i.cancelled_at is null and i.due_date <= v_today
                limit 400) x),
    'server_time', clock_timestamp());
end $$;

-- the member sheet at the desk (online): photo, PT, installments, history
create or replace function public.desk_member(p_gym text, p_membership_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships;
begin
  g := rf_gym_for(p_gym, 'desk');
  select * into m from memberships where id = p_membership_id and gym_id = g.id;
  if not found then raise exception 'not_found'; end if;
  return rf_member_row(m, rf_today()) || jsonb_build_object(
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

-- ================================================================ PT for trainers and reports

-- the trainer marks a session of his own client from his phone: once per Cairo day per subscription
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
  if t.ends < rf_today() then raise exception 'expired'; end if;
  if t.sessions_left <= 0 or t.status = 'done' then raise exception 'no_sessions'; end if;
  if exists (select 1 from pt_sessions x where x.pt_sub_id = t.id and x.via = 'trainer' and x.at >= rf_day_start()) then
    raise exception 'too_soon';
  end if;
  update pt_subs set sessions_left = sessions_left - 1,
    status = case when sessions_left - 1 = 0 then 'done' else status end
  where id = t.id returning * into t;
  insert into pt_sessions (gym_id, pt_sub_id, staff_id, by_user, via) values (t.gym_id, t.id, s.id, auth.uid(), 'trainer');
  perform rf_audit(t.gym_id, 'pt_attend', t.id::text, jsonb_build_object('via', 'trainer', 'left', t.sessions_left));
  return jsonb_build_object('ok', true, 'pt_sub_id', t.id, 'sessions_left', t.sessions_left, 'status', t.status);
end $$;

-- per trainer over [p_from, p_to]: subs sold, sessions done, revenue (PT money in minus PT refunds in the range),
-- commission = sum over subs sold in the range of paid * pct / 100 (rounded down per sub)
create or replace function public.rf_pt_stats(p_gym uuid, p_staff uuid, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  with r as (select (p_from::timestamp at time zone 'Africa/Cairo') a, ((p_to + 1)::timestamp at time zone 'Africa/Cairo') b)
  select jsonb_build_object('staff_id', s.id, 'name', s.name,
    'subs_sold', (select count(*) from public.pt_subs t, r where t.staff_id = s.id and t.created_at >= r.a and t.created_at < r.b),
    'sessions_done', (select count(*) from public.pt_sessions x, r where x.staff_id = s.id and x.at >= r.a and x.at < r.b),
    'revenue', (select coalesce(sum(case when mo.dir = 'in' then mo.amount else -mo.amount end), 0)
                from public.money mo join public.pt_subs t on t.id = mo.pt_sub_id, r
                where t.staff_id = s.id and mo.at >= r.a and mo.at < r.b),
    'commission', (select coalesce(sum(floor(t.paid * coalesce(t.commission_pct, 0) / 100.0)), 0)::int
                   from public.pt_subs t, r where t.staff_id = s.id and t.created_at >= r.a and t.created_at < r.b),
    'active_subs', (select count(*) from public.pt_subs t where t.staff_id = s.id and t.status = 'active' and t.ends >= public.rf_today()),
    'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'member_no', m.member_no, 'name', m.name,
               'package', public.rf_pkg_brief(t.package_id), 'sessions_total', t.sessions_total, 'sessions_left', t.sessions_left,
               'starts', t.starts, 'ends', t.ends, 'paid', t.paid, 'commission_pct', t.commission_pct, 'status', t.status)
               order by t.created_at), '[]'::jsonb)
             from public.pt_subs t join public.memberships m on m.id = t.membership_id, r
             where t.staff_id = s.id and ((t.created_at >= r.a and t.created_at < r.b) or t.status = 'active')))
  from public.staff s where s.id = p_staff and s.gym_id = p_gym
$$;

create or replace function public.pt_report(p_gym text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_gym_for(p_gym, 'money,staff');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_input'; end if;
  return jsonb_build_object('from', p_from, 'to', p_to, 'trainers', (
    select coalesce(jsonb_agg(rf_pt_stats(g.id, s.id, p_from, p_to) order by s.name), '[]'::jsonb)
    from staff s where s.gym_id = g.id
      and (coalesce((s.perms ->> 'train') = 'true', false) or exists (select 1 from pt_subs t where t.staff_id = s.id))));
end $$;

create or replace function public.trainer_my_stats(p_gym text, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; s staff;
begin
  perform rf_uid();
  g := rf_gym(p_gym);
  s := rf_staff_of(g.id);
  if s.id is null then raise exception 'not_staff'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_input'; end if;
  return rf_pt_stats(g.id, s.id, p_from, p_to) || jsonb_build_object('from', p_from, 'to', p_to);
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
             'days_left', case when m.ends is null then null else m.ends - rf_today() end,
             'state', rf_mstate(m, rf_today()), 'card_code', m.card_code, 'photo', m.photo,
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
