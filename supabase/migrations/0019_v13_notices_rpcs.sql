-- Refka v1.3, part 2c: notice RPCs for members (inbox, consent, push subscriptions, language) and owners
-- (settings with preview, test send, report).

-- ================================================================ member
create or replace function public.push_config() returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('vapid_public', (select value from public.rf_internal where key = 'vapid_public'))
$$;

-- p: {endpoint, p256dh, auth, ua}. The same endpoint signed in by another user moves to the caller (one device).
create or replace function public.push_subscribe(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_ep text; v_key text; v_auth text; v_ua text;
begin
  v_uid := rf_uid();
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x where x not in ('endpoint', 'p256dh', 'auth', 'ua')) then raise exception 'bad_input'; end if;
  v_ep := btrim(coalesce(p ->> 'endpoint', ''));
  v_key := btrim(coalesce(p ->> 'p256dh', ''));
  v_auth := btrim(coalesce(p ->> 'auth', ''));
  v_ua := left(rf_line(p ->> 'ua'), 300);
  if v_ep !~ '^https://[^\s]+$' or char_length(v_ep) > 1000 then raise exception 'bad_input'; end if;
  if v_key !~ '^[A-Za-z0-9_-]{40,200}={0,2}$' or v_auth !~ '^[A-Za-z0-9_-]{8,60}={0,2}$' then raise exception 'bad_input'; end if;
  insert into push_subs (user_id, endpoint, p256dh, auth, ua)
  values (v_uid, v_ep, v_key, v_auth, v_ua)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    ua = excluded.ua, fails = 0;
  delete from push_subs where user_id = v_uid and id not in (
    select id from push_subs where user_id = v_uid order by created_at desc, id limit 10);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid;
begin
  v_uid := rf_uid();
  delete from push_subs where user_id = v_uid and endpoint = btrim(coalesce(p_endpoint, ''));
  return jsonb_build_object('ok', true);
end $$;

-- the caller's inbox in a gym: 30 per page, newest first, plus the unread count
create or replace function public.notices_list(p_gym text, p_before timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  return jsonb_build_object(
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body,
                'url', n.url, 'offer', n.offer, 'sent_at', n.sent_at, 'read_at', n.read_at, 'opened_at', n.opened_at)
                order by n.sent_at desc, n.id), '[]'::jsonb)
              from (select * from notices x
                    where x.user_id = v_uid and x.gym_id = g.id and x.status in ('sent', 'failed')
                      and (p_before is null or x.sent_at < p_before)
                    order by x.sent_at desc, x.id limit 30) n),
    'unread', (select count(*) from notices x where x.user_id = v_uid and x.gym_id = g.id
                 and x.status in ('sent', 'failed') and x.read_at is null));
end $$;

create or replace function public.rf_notice_mark(p_id uuid, p_opened boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; v_gym uuid;
begin
  v_uid := rf_uid();
  update notices set read_at = coalesce(read_at, now()),
    opened_at = case when p_opened then coalesce(opened_at, now()) else opened_at end
  where id = p_id and user_id = v_uid and status in ('sent', 'failed')
  returning gym_id into v_gym;
  if v_gym is null then raise exception 'not_found'; end if;
  return jsonb_build_object('ok', true, 'unread', (select count(*) from notices x where x.user_id = v_uid and x.gym_id = v_gym
                                                   and x.status in ('sent', 'failed') and x.read_at is null));
end $$;

create or replace function public.notice_read(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  return rf_notice_mark(p_id, false);
end $$;

-- a tapped push: opened and read
create or replace function public.notice_opened(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  return rf_notice_mark(p_id, true);
end $$;

create or replace function public.rf_my_membership(p_gym text) returns public.memberships
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid; g gyms; m memberships;
begin
  v_uid := rf_uid();
  g := rf_gym(p_gym);
  select * into m from memberships where gym_id = g.id and user_id = v_uid;
  if not found then raise exception 'not_member'; end if;
  return m;
end $$;

create or replace function public.me_notify_get(p_gym text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare m memberships;
begin
  m := rf_my_membership(p_gym);
  return jsonb_build_object('reminders', m.notify_reminders, 'offers', m.notify_offers,
    'push', exists (select 1 from push_subs s where s.user_id = m.user_id));
end $$;

-- p: {reminders?, offers?, source?}. Every change is logged; turning reminders off cancels what is queued, turning
-- offers off removes the offer line from queued notices.
create or replace function public.me_notify_set(p_gym text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare m memberships; v_src text; v_r boolean; v_o boolean;
begin
  m := rf_my_membership(p_gym);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  if exists (select 1 from jsonb_object_keys(p) x where x not in ('reminders', 'offers', 'source')) then raise exception 'bad_input'; end if;
  if (p ? 'reminders' and jsonb_typeof(p -> 'reminders') <> 'boolean') or (p ? 'offers' and jsonb_typeof(p -> 'offers') <> 'boolean') then
    raise exception 'bad_input';
  end if;
  v_src := coalesce(p ->> 'source', 'settings');
  if v_src not in ('settings', 'join') then raise exception 'bad_input'; end if;
  v_r := coalesce((p ->> 'reminders')::boolean, m.notify_reminders);
  v_o := coalesce((p ->> 'offers')::boolean, m.notify_offers);
  select * into m from memberships where id = m.id for update;
  if v_r is distinct from m.notify_reminders or v_src = 'join' and p ? 'reminders' then
    insert into consent_log (gym_id, membership_id, user_id, kind, value, source) values (m.gym_id, m.id, m.user_id, 'reminders', v_r, v_src);
  end if;
  if v_o is distinct from m.notify_offers or v_src = 'join' and p ? 'offers' then
    insert into consent_log (gym_id, membership_id, user_id, kind, value, source) values (m.gym_id, m.id, m.user_id, 'offers', v_o, v_src);
  end if;
  update memberships set notify_reminders = v_r, notify_offers = v_o where id = m.id;
  if not v_r then perform rf_notice_cancel(m.id, null, 'consent'); end if;
  if not v_o then
    update notices set offer = false, params = params - 'offer', body = rf_notice_render(kind, lang, params - 'offer')
    where membership_id = m.id and status = 'queued' and offer;
  end if;
  return jsonb_build_object('reminders', v_r, 'offers', v_o, 'push', exists (select 1 from push_subs s where s.user_id = m.user_id));
end $$;

create or replace function public.me_set_lang(p_lang text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_uid uuid;
begin
  v_uid := rf_uid();
  if p_lang is null or p_lang not in ('ar', 'en') then raise exception 'bad_input'; end if;
  update profiles set lang = p_lang where user_id = v_uid and lang is distinct from p_lang;
  return jsonb_build_object('ok', true);
end $$;

-- ================================================================ owner
-- what the owner sees for each kind, rendered with a sample member in both languages
create or replace function public.rf_notice_preview(g public.gyms, c jsonb) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_object_agg(k, jsonb_build_object(
           'ar', jsonb_build_object('title', public.rf_notice_title(g, 'ar'),
                   'body', public.rf_notice_render(k, 'ar', x.p || jsonb_build_object('name', 'أحمد'))),
           'en', jsonb_build_object('title', public.rf_notice_title(g, 'en'),
                   'body', public.rf_notice_render(k, 'en', x.p || jsonb_build_object('name', 'Ahmed')))))
  from unnest(public.rf_notice_kinds()) k,
       lateral (select jsonb_build_object('gym', g.name, 'gym_ar', g.name_ar, 'currency', g.currency,
                  'day', public.rf_today(g.id) + coalesce((c -> 'renew_soon' ->> 'days')::int, 3), 'date', public.rf_today(g.id) + 30, 'n', 2, 'amount', 500,
                  'offer', case when k in ('winback', 'last') then c -> k ->> 'offer' end) as p) x
$$;

create or replace function public.rf_notices_out(g public.gyms) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('settings', public.rf_notice_cfg(g.settings),
    'preview', public.rf_notice_preview(g, public.rf_notice_cfg(g.settings)),
    'kinds', to_jsonb(public.rf_notice_kinds()), 'offer_max', 120)
$$;

-- readable with perm settings, members or money (the page shows the report too); changing needs settings
create or replace function public.owner_notices_get(p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms;
begin
  g := rf_gym_for(p_gym, 'settings,members,money');
  return rf_notices_out(g);
end $$;

-- offer text: one line, no links, no < >, at most 120 chars (else bad_input)
create or replace function public.rf_offer_clean(p jsonb) returns text
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare t text;
begin
  if p is null or jsonb_typeof(p) = 'null' then return ''; end if;
  if jsonb_typeof(p) <> 'string' then raise exception 'bad_input'; end if;
  t := regexp_replace(p #>> '{}', '(https?://|www\.)[^\s]*', '', 'gi');
  t := translate(t, '<>', '');
  t := btrim(regexp_replace(t, '\s+', ' ', 'g'));
  if char_length(t) > 120 then raise exception 'bad_input'; end if;
  return t;
end $$;

-- p: partial settings, merged per kind. Turning things off cancels what is queued.
create or replace function public.owner_notices_set(p jsonb, p_gym text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; c jsonb; k text; v jsonb; k2 text; v2 jsonb; o jsonb; v_lo int; v_hi int;
begin
  g := rf_gym_for(p_gym, 'settings');
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'bad_input'; end if;
  c := rf_notice_cfg(g.settings);
  for k, v in select * from jsonb_each(p) loop
    if k = 'on' then
      if jsonb_typeof(v) <> 'boolean' then raise exception 'bad_input'; end if;
      c := c || jsonb_build_object('on', v);
    elsif k in ('send_from', 'send_to') then
      if jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^[0-9]{1,2}$' then raise exception 'bad_input'; end if;
      c := c || jsonb_build_object(k, (v #>> '{}')::int);
    elsif k = any (rf_notice_kinds()) then
      if jsonb_typeof(v) <> 'object' then raise exception 'bad_input'; end if;
      o := c -> k;
      for k2, v2 in select * from jsonb_each(v) loop
        if k2 = 'on' or (k2 = 'adaptive' and k = 'after') then
          if jsonb_typeof(v2) <> 'boolean' then raise exception 'bad_input'; end if;
          o := o || jsonb_build_object(k2, v2);
        elsif (k2 = 'days' and k in ('renew_soon', 'after', 'winback', 'last', 'miss_you')) or (k2 = 'left' and k = 'visits_low') then
          if jsonb_typeof(v2) <> 'number' or (v2 #>> '{}') !~ '^[0-9]{1,2}$' then raise exception 'bad_input'; end if;
          select lo, hi into v_lo, v_hi from (values ('renew_soon', 1, 7), ('after', 1, 10), ('winback', 7, 21), ('last', 21, 60),
            ('miss_you', 5, 21), ('visits_low', 1, 5)) r(kk, lo, hi) where kk = k;
          if (v2 #>> '{}')::int not between v_lo and v_hi then raise exception 'bad_input'; end if;
          o := o || jsonb_build_object(k2, (v2 #>> '{}')::int);
        elsif k2 = 'offer' and k in ('winback', 'last') then
          o := o || jsonb_build_object('offer', rf_offer_clean(v2));
        else
          raise exception 'bad_input';
        end if;
      end loop;
      c := c || jsonb_build_object(k, o);
    else
      raise exception 'bad_input';
    end if;
  end loop;
  if (c ->> 'send_from')::int not between 0 and 23 or (c ->> 'send_to')::int not between 1 and 24
     or (c ->> 'send_from')::int >= (c ->> 'send_to')::int then
    raise exception 'bad_input';
  end if;
  update gyms set settings = settings || jsonb_build_object('notices', c) where id = g.id returning * into g;
  update notices n set status = 'cancelled', note = 'setting', claimed_at = null
  where n.gym_id = g.id and n.status = 'queued' and not n.test
    and (not (c ->> 'on')::boolean or not coalesce((c -> n.kind ->> 'on')::boolean, true));
  perform rf_audit(g.id, 'notices_set', null, p);
  return rf_notices_out(g);
end $$;

-- one notice now, marked test (never counted in caps or reports); at most 5 per user per hour
create or replace function public.owner_notice_test(p_membership uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; m memberships; c jsonb; v_id uuid; v_p jsonb; v_day date; n notices; v_offer boolean;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership), 'settings');
  select * into m from memberships where id = p_membership and gym_id = g.id;
  if not found then raise exception 'not_found'; end if;
  if p_kind is null or not (p_kind = any (rf_notice_kinds())) then raise exception 'bad_input'; end if;
  if m.user_id is null then raise exception 'no_app'; end if;
  if (select count(*) from audit_log a where a.actor_user = auth.uid() and a.action = 'notice_test'
      and a.at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited';
  end if;
  c := rf_notice_cfg(g.settings);
  v_day := rf_today(g.id);
  v_offer := p_kind in ('winback', 'last') and m.notify_offers and coalesce(c -> p_kind ->> 'offer', '') <> '';
  v_p := jsonb_build_object('day', coalesce(m.ends, v_day + 3), 'date', coalesce(m.ends, v_day + 30),
           'n', coalesce(nullif(m.visits_left, 0), 2),
           'amount', coalesce((select sum(i.amount - i.paid_amount) from installments i where i.membership_id = m.id
                               and i.paid_at is null and i.cancelled_at is null), 500))
         || case when v_offer then jsonb_build_object('offer', c -> p_kind ->> 'offer') else '{}'::jsonb end;
  v_id := rf_notice_put(m, g, p_kind, 'test:' || gen_random_uuid()::text, v_p, rf_now(), v_offer, true);
  perform rf_audit(g.id, 'notice_test', m.id::text, jsonb_build_object('kind', p_kind, 'notice', v_id));
  perform rf_push_kick();
  select * into n from notices where id = v_id;
  return jsonb_build_object('ok', true, 'id', n.id, 'title', n.title, 'body', n.body);
end $$;

-- per kind: queued, sent, opened, renewals within 7 days of the notice (attributed to the latest notice before them)
-- and their amount; plus the app reach of current members. Gym-local dates inclusive, at most 400 days.
create or replace function public.owner_notices_report(p_from date, p_to date, p_gym text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare g gyms; v_a timestamptz; v_b timestamptz; v_day date; v_kinds jsonb; v_tot jsonb; v_reach jsonb;
begin
  g := rf_gym_for(p_gym, 'members,money');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_input'; end if;
  v_a := rf_tz_start(g.timezone, p_from);
  v_b := rf_tz_start(g.timezone, p_to + 1);
  v_day := rf_today(g.id);
  with n as (
    select * from notices x where x.gym_id = g.id and not x.test and x.due_at >= v_a and x.due_at < v_b
  ), att as (
    select a.kind, count(*) as renewed, coalesce(sum(a.amount), 0) as revenue
    from (select r.amount, x.kind, x.due_at
          from renewals r
          cross join lateral (select y.kind, y.due_at from notices y
                              where y.membership_id = r.membership_id and not y.test and y.kind <> 'renewed'
                                and y.status in ('sent', 'failed') and y.sent_at <= r.at and y.sent_at > r.at - interval '7 days'
                              order by y.sent_at desc limit 1) x
          where r.gym_id = g.id and r.at >= v_a and r.at < v_b + interval '7 days') a
    where a.due_at >= v_a and a.due_at < v_b
    group by a.kind
  ), per as (
    select k.kind,
           (select count(*) from n where n.kind = k.kind and n.status = 'queued') as queued,
           (select count(*) from n where n.kind = k.kind and n.status in ('sent', 'failed')) as sent,
           (select count(*) from n where n.kind = k.kind and n.opened_at is not null) as opened,
           coalesce((select att.renewed from att where att.kind = k.kind), 0) as renewed,
           coalesce((select att.revenue from att where att.kind = k.kind), 0) as revenue
    from unnest(rf_notice_kinds()) with ordinality k(kind, i)
  )
  select jsonb_agg(jsonb_build_object('kind', kind, 'queued', queued, 'sent', sent, 'opened', opened, 'renewed', renewed,
           'revenue', revenue)),
         jsonb_build_object('queued', sum(queued), 'sent', sum(sent), 'opened', sum(opened), 'renewed', sum(renewed),
           'revenue', sum(revenue))
  into v_kinds, v_tot from per;
  select jsonb_build_object(
           'push', count(*) filter (where m.user_id is not null and exists (select 1 from push_subs s where s.user_id = m.user_id)),
           'inbox', count(*) filter (where m.user_id is not null and not exists (select 1 from push_subs s where s.user_id = m.user_id)),
           'none', count(*) filter (where m.user_id is null))
  into v_reach
  from memberships m
  where m.gym_id = g.id and m.status in ('listed', 'active') and (m.ends is null or m.ends >= v_day);
  return jsonb_build_object('from', p_from, 'to', p_to, 'kinds', v_kinds, 'totals', v_tot, 'reach', v_reach);
end $$;
