-- Refka v1.3, part 2b: the notice engine. Settings with defaults, texts, the scheduler rf_notify_tick() (queue + cancel,
-- caps, send window, adaptive "after"), renewals logging (+ backfill from payments), the sender's SQL side
-- (rf_push_claim / rf_push_done / rf_push_init, service role only), cron entry points, and the write paths that
-- extend or freeze a membership re-defined with their hooks (and the gym's zone / country).

-- ================================================================ clock (engine only)
-- rf.now lets tests move the engine's clock; nothing a client calls can set it.
create or replace function public.rf_now() returns timestamptz
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(nullif(current_setting('rf.now', true), '')::timestamptz, now())
$$;

-- ================================================================ settings
create or replace function public.rf_notice_defaults() returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select '{"on": true,
    "renew_soon": {"on": true, "days": 3},
    "ends_today": {"on": true},
    "after":      {"on": true, "days": 3, "adaptive": true},
    "winback":    {"on": true, "days": 10, "offer": ""},
    "last":       {"on": true, "days": 30, "offer": ""},
    "renewed":    {"on": true},
    "visits_low": {"on": true, "left": 2},
    "freeze_end": {"on": true},
    "installment":{"on": true},
    "miss_you":   {"on": true, "days": 8},
    "send_from": 10, "send_to": 21}'::jsonb
$$;

-- gyms.settings -> the notices object with every default filled in (one level deep per kind)
create or replace function public.rf_notice_cfg(p_settings jsonb) returns jsonb
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(jsonb_object_agg(d.key,
           case when jsonb_typeof(d.value) = 'object'
                then d.value || case when jsonb_typeof(s -> d.key) = 'object' then s -> d.key else '{}'::jsonb end
                else coalesce(s -> d.key, d.value) end), '{}'::jsonb)
  from jsonb_each(public.rf_notice_defaults()) d,
       (select case when jsonb_typeof(p_settings -> 'notices') = 'object' then p_settings -> 'notices' else '{}'::jsonb end as s) x
$$;

create or replace function public.rf_notice_kinds() returns text[]
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select array['renew_soon','ends_today','after','winback','last','renewed','visits_low','freeze_end','installment','miss_you']
$$;

-- position in a member's cycle: when two reminders collide, the lower one wins
create or replace function public.rf_notice_rank(p_kind text) returns int
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select coalesce(array_position(array['renewed','installment','freeze_end','visits_low','renew_soon','ends_today','after',
                                       'winback','last','miss_you'], p_kind), 99)
$$;

-- ================================================================ texts (final copy, CONTRACT-v1.3 2.3)
create or replace function public.rf_notice_template(p_kind text, p_lang text) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case when p_lang = 'ar' then
    case p_kind
      when 'renew_soon' then '{name}، اشتراكك ينتهي يوم {day}. جدّد قبلها وكمّل على نفس الحماس 💪'
      when 'ends_today' then 'اليوم آخر يوم في اشتراكك يا {name}. نشوفك في التمرين، والتجديد ياخد دقيقة عند الاستقبال.'
      when 'after' then 'وحشتنا يا {name}! مكانك في {gym} محفوظ، جدّد وارجع لتمرينك.'
      when 'winback' then '{name}، جسمك فاكر كل تمرين عملته. خطوة صغيرة وترجع، وإحنا مستنيينك.'
      when 'last' then 'آخر تذكير مننا يا {name}. وقت ما تكون جاهز، باب {gym} مفتوح لك.'
      when 'renewed' then 'تم التجديد ✅ اشتراكك ساري لحد {date}. يلا بينا!'
      when 'visits_low' then 'فاضل لك {n} حصص في باقتك. جدّد بدري عشان تضمن مكانك.'
      when 'freeze_end' then 'التجميد بيخلص بكرة، وأيام اشتراكك هترجع تتحسب. جاهز؟'
      when 'installment' then 'تذكير بسيط: قسط {amount} مستحق النهارده. تقدر تدفعه عند الاستقبال.'
      when 'miss_you' then '{name}، تمرينك الجاي ممكن يكون أحسن تمرين ليك. نشوفك النهارده؟'
    end
  else
    case p_kind
      when 'renew_soon' then '{name}, your membership ends on {day}. Renew early and keep the momentum going 💪'
      when 'ends_today' then 'Today is the last day of your membership, {name}. See you at training, renewing takes a minute at the front desk.'
      when 'after' then 'We miss you, {name}! Your spot at {gym} is waiting. Renew and get back to it.'
      when 'winback' then '{name}, your body remembers every session. One small step and you''re back. We''re waiting for you.'
      when 'last' then 'Last reminder from us, {name}. Whenever you''re ready, {gym}''s door is open.'
      when 'renewed' then 'Renewed ✅ Your membership runs until {date}. Let''s go!'
      when 'visits_low' then '{n} sessions left in your package. Renew early to keep your spot.'
      when 'freeze_end' then 'Your freeze ends tomorrow and your days start counting again. Ready?'
      when 'installment' then 'Friendly reminder: an installment of {amount} is due today. You can pay at the front desk.'
      when 'miss_you' then '{name}, your next workout could be your best one. See you today?'
    end
  end
$$;

create or replace function public.rf_weekday(p_lang text, p_day date) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case when p_lang = 'ar'
    then (array['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'])[extract(dow from p_day)::int + 1]
    else (array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'])[extract(dow from p_day)::int + 1] end
$$;

create or replace function public.rf_short_date(p_lang text, p_day date) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select extract(day from p_day)::int || ' ' ||
    case when p_lang = 'ar'
      then (array['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[extract(month from p_day)::int]
      else (array['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'])[extract(month from p_day)::int] end
    || ' ' || extract(year from p_day)::int
$$;

-- 1500 EGP -> "1,500 EGP"
create or replace function public.rf_money_text(p_amount numeric, p_currency text) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select to_char(round(coalesce(p_amount, 0)), 'FM999,999,999,990') || ' ' || coalesce(p_currency, '')
$$;

-- body of a notice. p: {name, gym, gym_ar, day, date, n, amount, currency, offer}
create or replace function public.rf_notice_render(p_kind text, p_lang text, p jsonb) returns text
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare t text; v_n int;
begin
  t := rf_notice_template(p_kind, p_lang);
  if t is null then return null; end if;
  if p_lang = 'ar' and p_kind = 'visits_low' then
    v_n := coalesce((p ->> 'n')::int, 0);
    t := replace(t, '{n} حصص', case when v_n = 1 then 'حصة واحدة' when v_n = 2 then 'حصتين' else v_n::text || ' حصص' end);
  elsif p_kind = 'visits_low' and coalesce(p ->> 'n', '') = '1' then
    t := replace(t, '{n} sessions', '1 session');
  end if;
  t := replace(t, '{name}', coalesce(p ->> 'name', ''));
  t := replace(t, '{gym}', coalesce(case when p_lang = 'ar' then coalesce(nullif(p ->> 'gym_ar', ''), p ->> 'gym') else p ->> 'gym' end, ''));
  if coalesce(p ->> 'day', '') <> '' then t := replace(t, '{day}', rf_weekday(p_lang, (p ->> 'day')::date)); end if;
  if coalesce(p ->> 'date', '') <> '' then t := replace(t, '{date}', rf_short_date(p_lang, (p ->> 'date')::date)); end if;
  t := replace(t, '{n}', coalesce(p ->> 'n', ''));
  t := replace(t, '{amount}', rf_money_text((p ->> 'amount')::numeric, p ->> 'currency'));
  if p_kind in ('winback', 'last') and coalesce(p ->> 'offer', '') <> '' then
    t := t || E'\n🎁 ' || (p ->> 'offer');
  end if;
  return t;
end $$;

-- push title: the gym name in the member's language
create or replace function public.rf_notice_title(g public.gyms, p_lang text) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case when p_lang = 'ar' and coalesce(g.name_ar, '') <> '' then g.name_ar else g.name end
$$;

-- a local moment moved into the send window [p_from, p_to) hours: before it -> same day p_from, after it -> next day p_from
create or replace function public.rf_notice_due(p_tz text, p_local timestamp, p_from int, p_to int) returns timestamptz
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select (case
            when p_local < date_trunc('day', p_local) + make_interval(hours => p_from)
              then date_trunc('day', p_local) + make_interval(hours => p_from)
            when p_local >= date_trunc('day', p_local) + make_interval(hours => p_to)
              then date_trunc('day', p_local) + interval '1 day' + make_interval(hours => p_from)
            else p_local end) at time zone p_tz
$$;

-- ================================================================ queue one notice (renders it)
create or replace function public.rf_notice_put(m public.memberships, g public.gyms, p_kind text, p_cycle text,
  p_params jsonb, p_due timestamptz, p_offer boolean, p_test boolean, p_status text default 'queued', p_note text default null)
returns uuid
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_id uuid := gen_random_uuid(); v_lang text; v_p jsonb; v_body text;
begin
  if m.user_id is null then return null; end if;
  select coalesce(p.lang, rf_gym_lang(g)) into v_lang from (select 1) one left join profiles p on p.user_id = m.user_id;
  v_lang := coalesce(v_lang, 'en');
  v_p := jsonb_build_object('name', split_part(btrim(coalesce(nullif(m.name, ''),
                              (select p.name from profiles p where p.user_id = m.user_id), '')), ' ', 1),
                            'gym', g.name, 'gym_ar', g.name_ar, 'currency', g.currency)
         || coalesce(p_params, '{}'::jsonb);
  if not coalesce(p_offer, false) then v_p := v_p - 'offer'; end if;
  v_body := rf_notice_render(p_kind, v_lang, v_p);
  insert into notices (id, gym_id, membership_id, user_id, kind, cycle, params, title, body, lang, offer, url, status,
                       due_at, test, note, sent_at)
  values (v_id, g.id, m.id, m.user_id, p_kind, p_cycle, v_p, rf_notice_title(g, v_lang), v_body, v_lang,
          coalesce(p_offer, false) and coalesce(v_p ->> 'offer', '') <> '',
          '/app/?g=' || g.slug || '#n=' || v_id, p_status, p_due, coalesce(p_test, false), p_note,
          case when p_status in ('sent', 'failed') then p_due end)
  on conflict (membership_id, kind, cycle) do nothing;
  if not found then return null; end if;
  return v_id;
end $$;

-- cancel a member's queued notices of some kinds (null = every kind but receipts), test notices untouched
create or replace function public.rf_notice_cancel(p_membership uuid, p_kinds text[], p_note text) returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_n int;
begin
  update notices set status = 'cancelled', note = p_note, claimed_at = null
  where membership_id = p_membership and status = 'queued' and not test
    and ((p_kinds is null and kind <> 'renewed') or kind = any (p_kinds));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- wake the sender now (renewal receipts, owner tests) when pg_net and the push URL exist; otherwise cron sends it
create or replace function public.rf_push_kick() returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_url text; v_tok text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  select value into v_url from rf_internal where key = 'push_url';
  select value into v_tok from rf_internal where key = 'cron_token';
  if coalesce(v_url, '') = '' or v_tok is null then return; end if;
  perform net.http_post(url := v_url, body := '{}'::jsonb,
                        headers := jsonb_build_object('Content-Type', 'application/json', 'x-rf-token', v_tok),
                        timeout_milliseconds := 55000);
exception when others then
  return;                                     -- never let a push wake-up break the caller's transaction
end $$;

-- ================================================================ renewals
-- every path that extends a membership calls this in its own transaction: history row, old cycle's reminders
-- cancelled, the "renewed" receipt queued (cap exempt, also when reminders are off)
create or replace function public.rf_renewal_record(p_membership uuid, p_prev_ends date, p_new_starts date, p_new_ends date,
  p_amount int, p_payment uuid, p_at timestamptz) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare m memberships; g gyms; c jsonb;
begin
  if p_prev_ends is null or p_new_ends is null or p_new_ends <= p_prev_ends then return; end if;
  select * into m from memberships where id = p_membership;
  if not found then return; end if;
  select * into g from gyms where id = m.gym_id;
  insert into renewals (gym_id, membership_id, prev_ends, new_starts, new_ends, late_days, amount, payment_id, at)
  values (m.gym_id, m.id, p_prev_ends, p_new_starts, p_new_ends, p_new_starts - p_prev_ends - 1, coalesce(p_amount, 0),
          p_payment, coalesce(p_at, clock_timestamp()))
  on conflict (payment_id) do nothing;
  perform rf_notice_cancel(m.id, array['renew_soon','ends_today','after','winback','last','visits_low'], 'renewed');
  c := rf_notice_cfg(g.settings);
  if m.user_id is not null and g.status = 'live' and coalesce((c ->> 'on')::boolean, true)
     and coalesce((c -> 'renewed' ->> 'on')::boolean, true) then
    if rf_notice_put(m, g, 'renewed', p_new_ends::text, jsonb_build_object('date', p_new_ends), rf_now(), false, false) is not null then
      perform rf_push_kick();
    end if;
  end if;
end $$;

-- ================================================================ the scheduler (pg_cron, every 10 minutes)
-- Queues what is due in the next 15 minutes, cancels what no longer applies. Idempotent (unique membership/kind/cycle).
create or replace function public.rf_notify_tick() returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_now timestamptz := rf_now(); v_cancelled int := 0; v_queued int := 0; v_capped int := 0;
  r record; v_m memberships; v_g gyms; v_due timestamptz; v_prev timestamptz; v_cnt int; v_status text; v_note text;
  v_seq text[] := array['renew_soon','ends_today','after','winback','last'];
begin
  -- 1. cancel queued notices that no longer apply
  with x as (
    select n.id,
      case
        when n.due_at < v_now - interval '24 hours' then 'late'
        when m.id is null or m.user_id is distinct from n.user_id then 'gone'
        when n.test then null
        when m.status <> 'active' then 'gone'
        when g.status <> 'live' or not coalesce((cc.c ->> 'on')::boolean, true)
             or not coalesce((cc.c -> n.kind ->> 'on')::boolean, true) then 'setting'
        when n.kind <> 'renewed' and not m.notify_reminders then 'consent'
        when n.offer and not m.notify_offers then 'consent'
        when n.kind = any (v_seq || array['miss_you','visits_low']) and m.frozen_from is not null
             and (v_now at time zone g.timezone)::date between m.frozen_from and m.frozen_until then 'frozen'
        when n.kind = any (v_seq) and n.cycle is distinct from m.ends::text then 'renewed'
        when n.kind = 'visits_low' and (n.cycle is distinct from coalesce(m.ends::text, 'open') or m.visits_left is null
             or m.visits_left > (cc.c -> 'visits_low' ->> 'left')::int) then 'renewed'
        when n.kind = 'freeze_end' and m.frozen_until::text is distinct from n.cycle then 'unfrozen'
        when n.kind = 'installment' and not exists (select 1 from installments i where i.membership_id = m.id
             and i.due_date::text = n.cycle and i.paid_at is null and i.cancelled_at is null) then 'paid'
        when n.kind = 'miss_you' and m.last_checkin_at is not null
             and rf_local_day(g.timezone, m.last_checkin_at)::text > n.cycle then 'visited'
      end as reason
    from notices n
    left join memberships m on m.id = n.membership_id
    left join gyms g on g.id = n.gym_id
    cross join lateral (select rf_notice_cfg(g.settings) as c) cc
    where n.status = 'queued'
  )
  update notices n set status = 'cancelled', note = x.reason, claimed_at = null
  from x where x.id = n.id and x.reason is not null;
  get diagnostics v_cancelled = row_count;

  -- 2. candidates due in (now - 24 h, now + 15 min], newest rules first per member
  for r in
    with gc as materialized (
      select g.id as gid, g.timezone as tz, rf_notice_cfg(g.settings) as c, (v_now at time zone g.timezone)::date as today
      from gyms g where g.status = 'live'
    ), gon as (
      select gc.*, (c ->> 'send_from')::int as wf, (c ->> 'send_to')::int as wt from gc where coalesce((c ->> 'on')::boolean, true)
    ), mm as materialized (
      select m.id as mid, m.ends, m.frozen_from, m.frozen_until, m.visits_left, m.last_checkin_at, m.notify_offers,
             (m.frozen_from is not null and gon.today between m.frozen_from and m.frozen_until) as frozen, gon.*
      from memberships m join gon on gon.gid = m.gym_id
      where m.user_id is not null and m.status = 'active' and m.notify_reminders
    ), cand as (
      -- renewal sequence (not while frozen)
      select mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, k.kind, mm.ends::text as cycle,
             (mm.ends + k.dd)::timestamp + make_interval(hours => k.hh) as lts,
             (mm.ends + k.xd)::timestamp at time zone mm.tz as expires,
             case when k.kind = 'renew_soon' then jsonb_build_object('day', mm.ends) else '{}'::jsonb end as params,
             k.kind in ('winback', 'last') and mm.notify_offers and coalesce(mm.c -> k.kind ->> 'offer', '') <> '' as offer
      from mm cross join lateral (values
          ('renew_soon', -(mm.c -> 'renew_soon' ->> 'days')::int, 18, 0),
          ('winback', (mm.c -> 'winback' ->> 'days')::int, 18, (mm.c -> 'winback' ->> 'days')::int + 3),
          ('last', (mm.c -> 'last' ->> 'days')::int, 18, (mm.c -> 'last' ->> 'days')::int + 7)) k(kind, dd, hh, xd)
      where mm.ends is not null and mm.ends between mm.today - 62 and mm.today + 8 and not mm.frozen
        and coalesce((mm.c -> k.kind ->> 'on')::boolean, true)
        and mm.ends + k.dd between mm.today - 2 and mm.today + 1
      union all
      -- ends_today and the adaptive "after" (look at the member's renewal history)
      select mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, k.kind, mm.ends::text,
             (mm.ends + k.dd)::timestamp + make_interval(hours => k.hh),
             (mm.ends + k.xd)::timestamp at time zone mm.tz, '{}'::jsonb, false
      from mm
      cross join lateral (
        select count(*) as n, count(*) filter (where late_days >= 1) as nlate,
               percentile_cont(0.5) within group (order by late_days) as med
        from (select late_days from renewals rw where rw.membership_id = mm.mid and rw.late_days is not null
              order by rw.at desc limit 6) z) a
      cross join lateral (select case when coalesce((mm.c -> 'after' ->> 'adaptive')::boolean, true) and a.nlate >= 2
                                      then least(10, greatest((mm.c -> 'after' ->> 'days')::int, ceil(a.med)::int + 1))
                                      else (mm.c -> 'after' ->> 'days')::int end as d) ad
      cross join lateral (values
          ('ends_today', 0, 11, 1, not (a.n >= 2 and a.med <= 0)),
          ('after', ad.d, 18, ad.d + 3, true)) k(kind, dd, hh, xd, ok)
      where mm.ends is not null and mm.ends between mm.today - 12 and mm.today + 1 and not mm.frozen
        and k.ok and coalesce((mm.c -> k.kind ->> 'on')::boolean, true)
        and mm.ends + k.dd between mm.today - 2 and mm.today + 1
      union all
      -- visits running low (session packages): the next send window
      select mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, 'visits_low', coalesce(mm.ends::text, 'open'),
             (v_now at time zone mm.tz), v_now + interval '3 days', jsonb_build_object('n', mm.visits_left), false
      from mm
      where mm.visits_left between 1 and (mm.c -> 'visits_low' ->> 'left')::int and not mm.frozen
        and (mm.ends is null or mm.ends >= mm.today) and coalesce((mm.c -> 'visits_low' ->> 'on')::boolean, true)
      union all
      -- the day before a freeze ends (fires during the freeze)
      select mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, 'freeze_end', mm.frozen_until::text,
             (mm.frozen_until - 1)::timestamp + interval '18 hours', (mm.frozen_until + 1)::timestamp at time zone mm.tz,
             '{}'::jsonb, false
      from mm
      where mm.frozen_until is not null and mm.frozen_until > mm.frozen_from
        and mm.frozen_until - 1 between mm.today - 2 and mm.today + 1 and coalesce((mm.c -> 'freeze_end' ->> 'on')::boolean, true)
      union all
      -- installments due today, while unpaid
      select mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, 'installment', i.due_date::text,
             i.due_date::timestamp + interval '11 hours', (i.due_date + 3)::timestamp at time zone mm.tz,
             jsonb_build_object('amount', sum(i.amount - i.paid_amount)), false
      from mm join installments i on i.membership_id = mm.mid
      where i.paid_at is null and i.cancelled_at is null and i.due_date between mm.today - 2 and mm.today + 1
        and coalesce((mm.c -> 'installment' ->> 'on')::boolean, true)
      group by mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, i.due_date
      union all
      -- missed: no check-in for `days`, came at least 3 times before, not in the 7 days before ends, once per 21 days
      select mm.mid, mm.gid, mm.tz, mm.wf, mm.wt, 'miss_you', l.day::text,
             (l.day + (mm.c -> 'miss_you' ->> 'days')::int)::timestamp + interval '18 hours',
             (l.day + (mm.c -> 'miss_you' ->> 'days')::int + 3)::timestamp at time zone mm.tz, '{}'::jsonb, false
      from mm cross join lateral (select (mm.last_checkin_at at time zone mm.tz)::date as day) l
      where mm.last_checkin_at is not null and not mm.frozen and (mm.ends is null or mm.ends >= mm.today)
        and coalesce((mm.c -> 'miss_you' ->> 'on')::boolean, true)
        and l.day + (mm.c -> 'miss_you' ->> 'days')::int between mm.today - 2 and mm.today + 1
        and not (mm.ends is not null and mm.ends - (l.day + (mm.c -> 'miss_you' ->> 'days')::int) between 0 and 7)
        and (select count(*) from (select 1 from checkins ck where ck.membership_id = mm.mid limit 3) z) >= 3
        and not exists (select 1 from notices x where x.membership_id = mm.mid and x.kind = 'miss_you' and not x.test
                        and x.status in ('queued', 'sent') and x.due_at > v_now - interval '21 days')
    )
    select cand.*, rf_notice_due(cand.tz, cand.lts, cand.wf, cand.wt) as due
    from cand
    where rf_notice_due(cand.tz, cand.lts, cand.wf, cand.wt) > v_now - interval '24 hours'
      and rf_notice_due(cand.tz, cand.lts, cand.wf, cand.wt) <= v_now + interval '15 minutes'
      and not exists (select 1 from notices n where n.membership_id = cand.mid and n.kind = cand.kind and n.cycle = cand.cycle)
    order by cand.mid, rf_notice_rank(cand.kind), due
  loop
    v_due := r.due; v_status := 'queued'; v_note := null;
    -- cap 1: one reminder per member per 48 h (the one queued first, earlier in the cycle, keeps its moment)
    select max(n.due_at) into v_prev from notices n
    where n.membership_id = r.mid and not n.test and n.kind <> 'renewed' and n.status in ('queued', 'sent')
      and n.due_at > v_due - interval '48 hours' and n.due_at < v_due + interval '48 hours';
    if v_prev is not null then
      v_due := rf_notice_due(r.tz, (v_prev + interval '48 hours') at time zone r.tz, r.wf, r.wt);
      v_note := 'moved';
    end if;
    -- cap 2: at most 3 reminders in any rolling 7 days (every 7-day window that would contain this one)
    select coalesce(max((select count(*) from notices n2
                         where n2.membership_id = r.mid and not n2.test and n2.kind <> 'renewed'
                           and n2.status in ('queued', 'sent') and n2.due_at >= s.st and n2.due_at < s.st + interval '7 days')), 0)
    into v_cnt
    from (select v_due as st
          union all
          select n.due_at from notices n
          where n.membership_id = r.mid and not n.test and n.kind <> 'renewed' and n.status in ('queued', 'sent')
            and n.due_at > v_due - interval '7 days' and n.due_at <= v_due) s;
    if v_cnt >= 3 or v_due >= r.expires then
      v_status := 'cancelled'; v_note := 'cap';
    end if;
    select * into v_m from memberships where id = r.mid;
    select * into v_g from gyms where id = r.gid;
    if rf_notice_put(v_m, v_g, r.kind, r.cycle,
                     r.params || case when r.offer then jsonb_build_object('offer', rf_notice_cfg(v_g.settings) -> r.kind ->> 'offer')
                                      else '{}'::jsonb end,
                     v_due, r.offer, false, v_status, v_note) is not null then
      if v_status = 'queued' then v_queued := v_queued + 1; else v_capped := v_capped + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('at', v_now, 'queued', v_queued, 'capped', v_capped, 'cancelled', v_cancelled);
end $$;

-- ================================================================ the sender's SQL side (Edge Function push-send, service role)
-- token check: null when no cron token exists yet (first run), else true/false
create or replace function public.rf_push_token_ok(p_token text) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select case when not exists (select 1 from public.rf_internal where key = 'cron_token') then null
              else exists (select 1 from public.rf_internal where key = 'cron_token' and value = p_token
                           and coalesce(p_token, '') <> '') end
$$;

-- first run: store the VAPID keys (and a cron token when none exists). Keys already stored are never replaced.
create or replace function public.rf_push_init(p_token text, p_vapid_public text, p_vapid_private text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_ok boolean;
begin
  v_ok := rf_push_token_ok(p_token);
  if v_ok is false then raise exception 'not_allowed'; end if;
  if v_ok is null then
    if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{32,128}$' then raise exception 'bad_input'; end if;
    insert into rf_internal (key, value) values ('cron_token', p_token) on conflict (key) do nothing;
  end if;
  -- a key pair is stored only as a pair: a public key without its private key (e.g. written by a test) is replaced
  if coalesce(p_vapid_public, '') ~ '^[A-Za-z0-9_-]{40,200}$' and coalesce(p_vapid_private, '') ~ '^[A-Za-z0-9_-]{20,200}$'
     and not exists (select 1 from rf_internal where key = 'vapid_private') then
    insert into rf_internal (key, value) values ('vapid_public', p_vapid_public)
    on conflict (key) do update set value = excluded.value;
    insert into rf_internal (key, value) values ('vapid_private', p_vapid_private);
  end if;
  return jsonb_build_object('ok', true, 'vapid_public', (select value from rf_internal where key = 'vapid_public'));
end $$;

-- claim up to p_limit due notices (locked for 2 minutes), with the member's subscriptions and the VAPID keys
create or replace function public.rf_push_claim(p_token text, p_limit int default 200) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_ok boolean; v_now timestamptz := rf_now(); v_ids uuid[];
begin
  v_ok := rf_push_token_ok(p_token);
  if v_ok is null then return jsonb_build_object('init', true); end if;
  if not v_ok then raise exception 'not_allowed'; end if;
  if not exists (select 1 from rf_internal where key = 'vapid_private') then
    return jsonb_build_object('init', true);
  end if;
  select array_agg(id) into v_ids from (
    select n.id from notices n
    where n.status = 'queued' and n.channel = 'push' and n.due_at <= v_now and n.due_at > v_now - interval '24 hours'
      and (n.claimed_at is null or n.claimed_at < v_now - interval '2 minutes')
    order by n.due_at
    limit least(greatest(coalesce(p_limit, 200), 1), 500)
    for update skip locked) x;
  update notices set claimed_at = v_now where id = any (v_ids);
  return jsonb_build_object(
    'vapid_public', (select value from rf_internal where key = 'vapid_public'),
    'vapid_private', (select value from rf_internal where key = 'vapid_private'),
    'subject', 'mailto:hello@refka.tech',
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body,
                'url', n.url, 'lang', n.lang,
                'icon', case when (g.brand ->> 'logo') ~ '^https://' then g.brand ->> 'logo' end,
                'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh,
                           'auth', s.auth) order by s.created_at), '[]'::jsonb)
                         from push_subs s where s.user_id = n.user_id)) order by n.due_at), '[]'::jsonb)
              from notices n join gyms g on g.id = n.gym_id where n.id = any (v_ids)));
end $$;

-- results: [{id, status: sent|failed, ok: [sub ids], gone: [sub ids], failed: [sub ids]}]
create or replace function public.rf_push_done(p_token text, p_results jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r jsonb; v_n int := 0; v_now timestamptz := rf_now();
begin
  if rf_push_token_ok(p_token) is not true then raise exception 'not_allowed'; end if;
  if p_results is null or jsonb_typeof(p_results) <> 'array' then raise exception 'bad_input'; end if;
  for r in select * from jsonb_array_elements(p_results) loop
    update notices set status = case when r ->> 'status' = 'failed' then 'failed' else 'sent' end,
      sent_at = v_now, claimed_at = null
    where id = rf_uuid(r ->> 'id') and status = 'queued';
    v_n := v_n + 1;
    update push_subs set last_ok_at = v_now, fails = 0
    where id in (select rf_uuid(x) from jsonb_array_elements_text(coalesce(r -> 'ok', '[]'::jsonb)) x);
    delete from push_subs
    where id in (select rf_uuid(x) from jsonb_array_elements_text(coalesce(r -> 'gone', '[]'::jsonb)) x);
    update push_subs set fails = fails + 1
    where id in (select rf_uuid(x) from jsonb_array_elements_text(coalesce(r -> 'failed', '[]'::jsonb)) x);
  end loop;
  delete from push_subs where fails >= 5;
  return jsonb_build_object('ok', true, 'done', v_n);
end $$;

-- ================================================================ cron entry points
create or replace function public.rf_cron_tick() returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v jsonb;
begin
  v := rf_notify_tick();
  perform rf_push_kick();
  return v;
end $$;

-- nightly: old notices and desk ops out, dead subscriptions out, statistics fresh. consent_log is kept forever.
create or replace function public.rf_notify_maint() returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v_n int; v_o int; v_s int;
begin
  delete from notices where created_at < now() - interval '180 days';
  get diagnostics v_n = row_count;
  delete from desk_ops where created_at < now() - interval '180 days';
  get diagnostics v_o = row_count;
  delete from push_subs where fails >= 5;
  get diagnostics v_s = row_count;
  analyze public.notices;
  analyze public.memberships;
  analyze public.checkins;
  analyze public.money;
  analyze public.renewals;
  return jsonb_build_object('notices', v_n, 'desk_ops', v_o, 'push_subs', v_s);
end $$;

-- ================================================================ renewals backfill from payment history
-- Chains a member's approved package payments: the first starts on its local day, each next one starts at
-- max(its day, previous end). Payments without a package are skipped. Idempotent through renewals.payment_id.
do $$
declare r record; v_mid uuid; v_ends date; v_from date; v_day date;
begin
  v_mid := null;
  for r in
    select p.id, p.membership_id, p.amount, p.created_at, g.timezone, pk as pkrow
    from payments p join packages pk on pk.id = p.package_id join gyms g on g.id = p.gym_id
    where p.status = 'ok' and pk.kind = 'membership'
      and p.membership_id in (select membership_id from payments where status = 'ok' group by 1 having count(*) > 1)
    order by p.membership_id, p.created_at, p.id
  loop
    if v_mid is distinct from r.membership_id then v_mid := r.membership_id; v_ends := null; end if;
    v_day := (r.created_at at time zone r.timezone)::date;
    v_from := case when v_ends is null then v_day else greatest(v_day, v_ends) end;
    if v_ends is not null then
      insert into renewals (gym_id, membership_id, prev_ends, new_starts, new_ends, late_days, amount, payment_id, at)
      select m.gym_id, m.id, v_ends, v_from, public.rf_pkg_ends(r.pkrow, v_from), v_from - v_ends - 1, r.amount, r.id, r.created_at
      from memberships m where m.id = r.membership_id
      on conflict (payment_id) do nothing;
    end if;
    v_ends := public.rf_pkg_ends(r.pkrow, v_from);
  end loop;
end $$;

-- ================================================================ write paths with notice hooks (and the gym's zone / country)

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
  v_refundable int; v_cancel boolean; v_pct int; v_key text; v_n int; v_prev date;
begin
  v_body := coalesce(case when jsonb_typeof(p_op -> 'data') = 'object' then p_op -> 'data' end,
                     case when jsonb_typeof(p_op -> 'payload') = 'object' then p_op -> 'payload' end, '{}'::jsonb);
  v := p_op || (v_body - 'kind');
  v_kind := p_op ->> 'kind';
  v_at := rf_at(v ->> 'at');
  v_day := rf_local_day(g.timezone, v_at);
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
    v_prev := m.ends;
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
    perform rf_renewal_record(m.id, v_prev, v_from, v_ends, v_net, pay.id, v_at);
    return jsonb_build_object('membership_id', m.id, 'member_no', m.member_no, 'name', m.name, 'package_id', pk.id,
      'from', v_from, 'ends', v_ends, 'payment_id', pay.id, 'money_id', v_money, 'amount', v_paid, 'price', v_price,
      'discount', v_disc, 'rest', v_rest, 'installment_id', v_inst,
      'balance_due', (select balance_due from memberships where id = m.id),
      'visits_left', (select visits_left from memberships where id = m.id));

  elsif v_kind = 'new_member' then
    v_name := rf_line(v ->> 'name');
    if v_name is null or char_length(v_name) not between 2 and 60 then raise exception 'bad_input'; end if;
    v_phone := rf_phone(v ->> 'phone', g.country);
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
    if v_from <= v_day then
      perform rf_notice_cancel(m.id, array['renew_soon','ends_today','after','winback','last','miss_you','visits_low'], 'frozen');
    end if;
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
      v_phone := rf_phone(v ->> 'guest_phone', g.country);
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
      v_phone := rf_phone(v ->> 'phone', g.country);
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
    v_phone := rf_phone(v ->> 'phone', g.country);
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
    v_from := greatest(rf_today(g.id), coalesce(m.ends, rf_today(g.id)));
    v_ends := rf_pkg_ends(pk, v_from);
    perform rf_pkg_apply(m.id, pk, m.ends is not null and m.ends >= rf_today(g.id));
    update memberships set
      package_id = pk.id,
      starts = case when m.starts is null or m.ends is null or m.ends < rf_today(g.id) then rf_today(g.id) else m.starts end,
      ends = v_ends,
      status = case when m.user_id is not null then 'active' else m.status end
    where id = m.id;
    v_money := rf_money_v2(g.id, 'in', pay.amount, pay.method, 'membership', pay.ref, m.id, pay.id, null, clock_timestamp(),
                           0, null, null);
    perform rf_renewal_record(m.id, m.ends, v_from, v_ends, pay.amount, pay.id, clock_timestamp());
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
declare g gyms; m memberships; pk packages; v_ends date; v_day date;
begin
  g := rf_row_gym((select gym_id from memberships where id = p_membership_id), 'desk,members');
  v_day := rf_today(g.id);
  if p_ok is null then raise exception 'bad_input'; end if;
  select * into m from memberships where id = p_membership_id and gym_id = g.id and status in ('guest', 'pending') for update;
  if not found then raise exception 'not_found'; end if;

  if p_package_id is not null then
    select * into pk from packages where id = p_package_id and gym_id = g.id and deleted_at is null;
    if not found then raise exception 'not_found'; end if;
  end if;
  if p_ends is not null and (p_ends < v_day or p_ends > v_day + 3660) then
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
                                    then rf_pkg_ends(pk, greatest(v_day, coalesce(m.ends, v_day)))
                                    else m.ends end);
    if pk.id is not null then perform rf_pkg_apply(m.id, pk, m.ends is not null and m.ends >= v_day); end if;
    update memberships set status = 'active', rejected_user = null,
      gender = coalesce(m.gender, (select p.gender from profiles p where p.user_id = m.user_id)),
      package_id = coalesce(pk.id, m.package_id),
      starts = case when pk.id is not null and (m.ends is null or m.ends < v_day) then v_day else m.starts end,
      ends = v_ends
    where id = m.id;
    if pk.id is not null then
      perform rf_renewal_record(m.id, m.ends, greatest(v_day, coalesce(m.ends, v_day)), v_ends, 0, null, clock_timestamp());
    end if;
    perform rf_audit(g.id, 'claim_ok', m.id::text, jsonb_build_object('user', m.user_id));
    return jsonb_build_object('ok', true, 'ends', v_ends, 'status', 'active');
  end if;

  if not p_ok then
    delete from memberships where id = m.id;
    perform rf_audit(g.id, 'guest_reject', m.id::text, jsonb_build_object('user', m.user_id, 'name', m.name));
    return jsonb_build_object('ok', true);
  end if;

  v_ends := coalesce(p_ends, case when pk.id is not null then rf_pkg_ends(pk, v_day) end);
  if pk.id is not null then perform rf_pkg_apply(m.id, pk, false); end if;
  update memberships set status = 'active', package_id = pk.id, starts = v_day, ends = v_ends
  where id = m.id;
  perform rf_audit(g.id, 'guest_ok', m.id::text, jsonb_build_object('user', m.user_id));
  return jsonb_build_object('ok', true, 'ends', v_ends, 'status', 'active');
end $$;

-- F1: a listed phone no longer activates directly. The membership becomes 'pending' (linked to the user) until the
-- owner or desk staff confirm it is him. A user whose claim was rejected cannot claim that phone again.
-- v1.3: p_notify_reminders / p_notify_offers (null = default: reminders on, offers off), logged with source join
drop function if exists public.member_join(text, text, text, int);
create or replace function public.member_join(p_slug text, p_name text, p_gender text, p_birth_year int,
  p_notify_reminders boolean default null, p_notify_offers boolean default null)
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
    v_year := extract(year from rf_today(g.id))::int;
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
  update memberships set notify_reminders = coalesce(p_notify_reminders, true), notify_offers = coalesce(p_notify_offers, false)
  where id = m.id returning * into m;
  insert into consent_log (gym_id, membership_id, user_id, kind, value, source)
  values (g.id, m.id, v_uid, 'reminders', m.notify_reminders, 'join'), (g.id, m.id, v_uid, 'offers', m.notify_offers, 'join');

  return jsonb_build_object('membership', rf_membership_json(m), 'matched', m.status = 'active',
    'pending', m.status = 'pending');
end $$;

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
  delete from notices where user_id = p_user;
  delete from push_subs where user_id = p_user;
  delete from profiles where user_id = p_user;
end $$;

