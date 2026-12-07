-- Refka v1.3: Arabic notices speak to women in the feminine (Egyptian Arabic), chosen by the member's gender.
-- Same rf_notice_render and rf_notice_put as 0018, plus the feminine copy and the 'g' parameter.

create or replace function public.rf_notice_template_f(p_kind text) returns text
language sql immutable security definer set search_path = public, extensions, pg_temp as $$
  select case p_kind
      when 'renew_soon' then '{name}، اشتراكك ينتهي يوم {day}. جدّدي قبلها وكمّلي على نفس الحماس 💪'
      when 'ends_today' then 'اليوم آخر يوم في اشتراكك يا {name}. نشوفك في التمرين، والتجديد ياخد دقيقة عند الاستقبال.'
      when 'after' then 'وحشتينا يا {name}! مكانك في {gym} محفوظ، جدّدي وارجعي لتمرينك.'
      when 'winback' then '{name}، جسمك فاكر كل تمرين عملتيه. خطوة صغيرة وترجعي، وإحنا مستنيينك.'
      when 'last' then 'آخر تذكير مننا يا {name}. وقت ما تكوني جاهزة، باب {gym} مفتوح ليكي.'
      when 'renewed' then 'تم التجديد ✅ اشتراكك ساري لحد {date}. يلا بينا!'
      when 'visits_low' then 'فاضل ليكي {n} حصص في باقتك. جدّدي بدري عشان تضمني مكانك.'
      when 'freeze_end' then 'التجميد بيخلص بكرة، وأيام اشتراكك هترجع تتحسب. جاهزة؟'
      when 'installment' then 'تذكير بسيط: قسط {amount} مستحق النهارده. تقدري تدفعيه عند الاستقبال.'
      when 'miss_you' then '{name}، تمرينك الجاي ممكن يكون أحسن تمرين ليكي. نشوفك النهارده؟'
    end
$$;

create or replace function public.rf_notice_render(p_kind text, p_lang text, p jsonb) returns text
language plpgsql immutable security definer set search_path = public, extensions, pg_temp as $$
declare t text; v_n int;
begin
  -- Arabic speaks to a woman in the feminine (profiles.gender, passed as g)
  t := case when p_lang = 'ar' and coalesce(p ->> 'g', '') = 'f' then coalesce(rf_notice_template_f(p_kind), rf_notice_template(p_kind, p_lang))
            else rf_notice_template(p_kind, p_lang) end;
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
                            'gym', g.name, 'gym_ar', g.name_ar, 'currency', g.currency,
                            'g', coalesce((select p.gender from profiles p where p.user_id = m.user_id), m.gender))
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

revoke all on function public.rf_notice_template_f(text) from public, anon, authenticated;
