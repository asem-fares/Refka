-- Refka v1.3, part 2a: member notices schema. Consent per membership, renewals history, the notices queue / inbox,
-- push subscriptions, server-only settings. Re-runnable; deletes nothing. RLS on, no policies, no client grants.

-- ---------------------------------------------------------------- language and consent
alter table public.profiles add column if not exists lang text;
alter table public.memberships add column if not exists notify_reminders boolean not null default true;
alter table public.memberships add column if not exists notify_offers boolean not null default false;
-- last check-in, kept by a trigger on checkins (the notice engine and member lists read it without a lookup per row)
alter table public.memberships add column if not exists last_checkin_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.profiles'::regclass and conname = 'profiles_lang_check') then
    alter table public.profiles add constraint profiles_lang_check check (lang is null or lang in ('ar', 'en'));
  end if;
end $$;

create table if not exists public.consent_log (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  membership_id uuid references public.memberships(id) on delete set null,
  user_id       uuid,
  kind          text not null check (kind in ('reminders', 'offers')),
  value         boolean not null,
  source        text not null check (source in ('join', 'settings', 'desk', 'import')),
  at            timestamptz not null default now()
);
create index if not exists consent_log_membership_ix on public.consent_log(membership_id, at);
create index if not exists consent_log_gym_ix on public.consent_log(gym_id, at);

-- ---------------------------------------------------------------- renewals (one row per extension of a membership)
create table if not exists public.renewals (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade,
  prev_ends     date,
  new_starts    date not null,
  new_ends      date,
  late_days     int,
  amount        int not null default 0,
  payment_id    uuid unique references public.payments(id) on delete set null,
  at            timestamptz not null default now()
);
create index if not exists renewals_membership_ix on public.renewals(membership_id, at desc);
create index if not exists renewals_gym_ix on public.renewals(gym_id, at);

-- ---------------------------------------------------------------- notices: the queue and the member's inbox
create table if not exists public.notices (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  kind          text not null check (kind in ('renew_soon', 'ends_today', 'after', 'winback', 'last', 'renewed',
                                              'visits_low', 'freeze_end', 'installment', 'miss_you')),
  cycle         text not null,
  params        jsonb not null default '{}'::jsonb,
  title         text not null,
  body          text not null,
  lang          text not null check (lang in ('ar', 'en')),
  offer         boolean not null default false,
  url           text,
  status        text not null default 'queued' check (status in ('queued', 'sent', 'cancelled', 'failed')),
  due_at        timestamptz not null,
  sent_at       timestamptz,
  opened_at     timestamptz,
  read_at       timestamptz,
  channel       text not null default 'push',
  test          boolean not null default false,
  note          text,
  claimed_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (membership_id, kind, cycle)
);
create index if not exists notices_queued_ix on public.notices(due_at) where status = 'queued';
create index if not exists notices_inbox_ix on public.notices(user_id, gym_id, sent_at desc) where status in ('sent', 'failed');
create index if not exists notices_membership_due_ix on public.notices(membership_id, due_at);
create index if not exists notices_gym_due_ix on public.notices(gym_id, due_at);

-- ---------------------------------------------------------------- web push subscriptions
create table if not exists public.push_subs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fails      int not null default 0
);
create index if not exists push_subs_user_ix on public.push_subs(user_id);

-- ---------------------------------------------------------------- server-only values (VAPID keys, cron token, push URL)
create table if not exists public.rf_internal (
  key   text primary key check (key ~ '^[a-z_]{1,40}$'),
  value text not null
);
insert into public.rf_internal (key, value) values ('cron_token', encode(extensions.gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;

-- ---------------------------------------------------------------- lock the new tables down
do $$
declare t text;
begin
  foreach t in array array['rf_countries','consent_log','renewals','notices','push_subs','rf_internal']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- last check-in per membership
create or replace function public.rf_checkin_last_trg() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    update memberships set last_checkin_at = new.at
    where id = new.membership_id and (last_checkin_at is null or last_checkin_at < new.at);
  else
    update memberships set last_checkin_at = (select max(c.at) from checkins c where c.membership_id = old.membership_id)
    where id = old.membership_id and last_checkin_at is not distinct from old.at;
  end if;
  return null;
end $$;
drop trigger if exists rf_checkin_last on public.checkins;
create trigger rf_checkin_last after insert or delete on public.checkins for each row execute function public.rf_checkin_last_trg();

update public.memberships m set last_checkin_at = x.at
from (select membership_id, max(at) as at from public.checkins group by 1) x
where x.membership_id = m.id and m.last_checkin_at is distinct from x.at;
