-- Refka v1.1 schema: staff, desk (offline ops, money, day closes), staff attendance, workouts, trainer links,
-- member numbers, onboarding fields, private body data, audit log.
-- Applies on top of 0001-0004 (live database) and on a fresh database. Re-runnable: every change is guarded
-- (add column if not exists, constraints replaced only when they still have the old definition, backfills only
-- touch rows that are still empty). Nothing here deletes or rewrites existing rows except the member_no backfill.

-- ---------------------------------------------------------------- gyms
alter table public.gyms add column if not exists geo jsonb;                       -- {lat, lng, radius_m}
alter table public.gyms add column if not exists member_seq int not null default 0;  -- last member_no handed out

-- ---------------------------------------------------------------- memberships
alter table public.memberships add column if not exists member_no int;
alter table public.memberships add column if not exists birth_year int;            -- gym-confirmed birth year
alter table public.memberships add column if not exists claimed_at timestamptz;    -- F1: when a user claimed a listed phone
alter table public.memberships add column if not exists rejected_user uuid;        -- F1: the user whose claim was rejected

do $$
declare c record;
begin
  -- status gains 'pending' (F1). The v1 constraint is replaced only while it still lacks 'pending'.
  for c in select conname from pg_constraint
           where conrelid = 'public.memberships'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%''guest''%' and pg_get_constraintdef(oid) not like '%''pending''%'
  loop
    execute format('alter table public.memberships drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.memberships'::regclass
                 and conname = 'memberships_status_check') then
    alter table public.memberships add constraint memberships_status_check
      check (status in ('listed', 'active', 'guest', 'pending'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.memberships'::regclass
                 and conname = 'memberships_birth_year_check') then
    alter table public.memberships add constraint memberships_birth_year_check
      check (birth_year is null or birth_year between 1900 and 2100);
  end if;

  -- payments.method gains 'card' (desk)
  for c in select conname from pg_constraint
           where conrelid = 'public.payments'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%''instapay''%' and pg_get_constraintdef(oid) not like '%''card''%'
  loop
    execute format('alter table public.payments drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'public.payments'::regclass
                 and conname = 'payments_method_check') then
    alter table public.payments add constraint payments_method_check
      check (method in ('instapay', 'wallet', 'cash', 'card'));
  end if;
end $$;

-- member numbers: backfill rows that have none, in join order, after the gym's highest number
update public.memberships m set member_no = x.n
from (
  select m1.id,
         coalesce((select max(m2.member_no) from public.memberships m2 where m2.gym_id = m1.gym_id), 0)
           + row_number() over (partition by m1.gym_id order by m1.created_at, m1.id) as n
  from public.memberships m1 where m1.member_no is null
) x
where m.id = x.id;
update public.gyms g set member_seq = coalesce((select max(m.member_no) from public.memberships m where m.gym_id = g.id), 0)
where g.member_seq < coalesce((select max(m.member_no) from public.memberships m where m.gym_id = g.id), 0);
alter table public.memberships alter column member_no set not null;
create unique index if not exists memberships_gym_no_uq on public.memberships(gym_id, member_no);

-- ---------------------------------------------------------------- checkins
alter table public.checkins add column if not exists expired boolean not null default false;  -- trained while expired
alter table public.checkins add column if not exists staff_id uuid;
alter table public.checkins add column if not exists by_user uuid;
alter table public.checkins add column if not exists op_id uuid;

-- ---------------------------------------------------------------- payments (who recorded a desk payment)
alter table public.payments add column if not exists staff_id uuid;
alter table public.payments add column if not exists op_id uuid;

-- ---------------------------------------------------------------- profiles: public matching fields (onboarding)
alter table public.profiles add column if not exists days_per_week int;
alter table public.profiles add column if not exists focus text;
alter table public.profiles add column if not exists partner text;
alter table public.profiles add column if not exists partner_pref text;
alter table public.profiles add column if not exists years text;
alter table public.profiles add column if not exists onboarded_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.profiles'::regclass and conname = 'profiles_v11_check') then
    alter table public.profiles add constraint profiles_v11_check check (
      (days_per_week is null or days_per_week between 1 and 7)
      and (focus is null or char_length(focus) <= 20)
      and (partner is null or partner in ('yes', 'maybe', 'no'))
      and (partner_pref is null or char_length(partner_pref) <= 20)
      and (years is null or char_length(years) <= 10));
  end if;
end $$;

-- ---------------------------------------------------------------- private body data: only the member reads it
create table if not exists public.member_private (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  height_cm  int check (height_cm is null or height_cm between 50 and 260),
  weight_kg  numeric(5,1) check (weight_kg is null or weight_kg between 20 and 400),
  injuries   text check (injuries is null or char_length(injuries) <= 500),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- staff (replaces the unused gym_staff)
create table if not exists public.staff (
  id              uuid primary key default gen_random_uuid(),
  gym_id          uuid not null references public.gyms(id) on delete cascade,
  name            text not null check (char_length(name) between 2 and 60),
  phone           text check (phone is null or phone ~ '^\+[0-9]{10,15}$'),
  role_key        text not null default 'custom' check (role_key ~ '^[a-z0-9_-]{1,30}$'),
  role_label      text check (role_label is null or char_length(role_label) <= 40),
  role_label_ar   text check (role_label_ar is null or char_length(role_label_ar) <= 40),
  perms           jsonb not null default '{}'::jsonb,
  shift           jsonb,
  show_to_members boolean not null default true,
  avatar          text check (avatar is null or char_length(avatar) <= 56000),
  gender          text check (gender in ('m', 'f')),
  vis             text not null default 'all' check (vis in ('all', 'gender', 'none')),
  user_id         uuid references auth.users(id) on delete set null,
  device_id       text check (device_id is null or char_length(device_id) <= 100),
  new_device_id   text check (new_device_id is null or char_length(new_device_id) <= 100),
  new_device_at   timestamptz,
  active          boolean not null default true,
  needs_login     boolean not null default true,
  created_at      timestamptz not null default now(),
  check (not needs_login or phone is not null)
);
create unique index if not exists staff_gym_phone_uq on public.staff(gym_id, phone) where phone is not null;
create unique index if not exists staff_gym_user_uq on public.staff(gym_id, user_id) where user_id is not null;
create index if not exists staff_user_ix on public.staff(user_id) where user_id is not null;
create index if not exists staff_phone_ix on public.staff(phone) where phone is not null;

-- ---------------------------------------------------------------- staff attendance
create table if not exists public.attendance (
  id         uuid primary key default gen_random_uuid(),
  gym_id     uuid not null references public.gyms(id) on delete cascade,
  staff_id   uuid not null references public.staff(id) on delete cascade,
  kind       text not null check (kind in ('in', 'out')),
  at         timestamptz not null default now(),
  via        text not null check (via in ('qr', 'desk', 'owner_edit')),
  lat        double precision,
  lng        double precision,
  accuracy   double precision,
  device_id  text check (device_id is null or char_length(device_id) <= 100),
  flags      text[] not null default '{}',
  note       text check (note is null or char_length(note) <= 200),
  by_user    uuid,
  op_id      uuid,
  edited_by  uuid,
  edited_at  timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists attendance_staff_ix on public.attendance(staff_id, at);
create index if not exists attendance_gym_ix on public.attendance(gym_id, at);

-- ---------------------------------------------------------------- money ledger
create table if not exists public.money (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  dir           text not null check (dir in ('in', 'out')),
  amount        int not null check (amount > 0 and amount <= 10000000),
  method        text not null default 'cash' check (method in ('cash', 'instapay', 'wallet', 'card')),
  category      text check (category is null or char_length(category) <= 40),
  note          text check (note is null or char_length(note) <= 200),
  membership_id uuid references public.memberships(id) on delete set null,
  staff_id      uuid references public.staff(id) on delete set null,   -- who recorded it (null = the owner)
  by_user       uuid,
  payment_id    uuid references public.payments(id) on delete set null,
  op_id         uuid,
  at            timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index if not exists money_gym_at_ix on public.money(gym_id, at);
create index if not exists money_gym_created_ix on public.money(gym_id, created_at);
create unique index if not exists money_payment_uq on public.money(payment_id) where payment_id is not null;

create table if not exists public.day_closes (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  day           date not null,
  from_created  timestamptz,                 -- money rows recorded after this ...
  to_created    timestamptz not null,        -- ... and up to this are in the close
  cash_in       int not null default 0,
  cash_out      int not null default 0,
  expected_cash int not null,
  counted_cash  int not null check (counted_cash >= 0),
  note          text check (note is null or char_length(note) <= 200),
  staff_id      uuid references public.staff(id) on delete set null,
  by_user       uuid,
  op_id         uuid,
  at            timestamptz not null default now(),
  created_at    timestamptz not null default now()
);
create index if not exists day_closes_gym_ix on public.day_closes(gym_id, created_at);

-- ---------------------------------------------------------------- desk ops (idempotency of offline actions)
create table if not exists public.desk_ops (
  op_id      uuid primary key,
  gym_id     uuid not null references public.gyms(id) on delete cascade,
  kind       text not null check (char_length(kind) <= 20),
  at         timestamptz,
  by_user    uuid,
  ok         boolean not null,
  code       text,
  result     jsonb,
  created_at timestamptz not null default now()
);
create index if not exists desk_ops_gym_ix on public.desk_ops(gym_id, created_at);

-- ---------------------------------------------------------------- audit log
create table if not exists public.audit_log (
  id             uuid primary key default gen_random_uuid(),
  gym_id         uuid references public.gyms(id) on delete cascade,
  actor_user     uuid,
  actor_staff_id uuid,
  action         text not null,
  target         text,
  detail         jsonb,
  at             timestamptz not null default now()
);
create index if not exists audit_log_gym_ix on public.audit_log(gym_id, at desc);

-- ---------------------------------------------------------------- workouts and trainer links
create table if not exists public.workouts (
  id             uuid primary key default gen_random_uuid(),
  gym_id         uuid not null references public.gyms(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  logged_by_user uuid references auth.users(id) on delete set null,
  by_staff_id    uuid references public.staff(id) on delete set null,
  day            date not null,
  title          text check (title is null or char_length(title) <= 60),
  items          jsonb not null default '[]'::jsonb,
  note           text check (note is null or char_length(note) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists workouts_user_ix on public.workouts(user_id, gym_id, day desc, created_at desc);

create table if not exists public.trainer_links (
  id           uuid primary key default gen_random_uuid(),
  gym_id       uuid not null references public.gyms(id) on delete cascade,
  staff_id     uuid not null references public.staff(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'active', 'ended')),
  initiated_by text not null check (initiated_by in ('member', 'staff')),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  ended_at     timestamptz
);
create unique index if not exists trainer_links_open_uq on public.trainer_links(staff_id, user_id) where status <> 'ended';
create index if not exists trainer_links_user_ix on public.trainer_links(user_id, status);

-- ---------------------------------------------------------------- lock the new tables down
do $$
declare t text;
begin
  foreach t in array array['member_private','staff','attendance','money','day_closes','desk_ops','audit_log',
                           'workouts','trainer_links']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;
