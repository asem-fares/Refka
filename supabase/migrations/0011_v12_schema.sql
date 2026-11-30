-- Refka v1.2 schema: Smart Manager parity (packages v2, card codes, visits / passes / extras / balance per membership,
-- freeze, installments, discounts and refunds, PT subscriptions and sessions, guest visits, member photo).
-- Applies on top of 0001-0010 (with data) and on a fresh database; re-runnable; deletes nothing.

-- ---------------------------------------------------------------- packages v2
alter table public.packages add column if not exists kind text not null default 'membership';
alter table public.packages add column if not exists days int;
alter table public.packages add column if not exists sessions int;
alter table public.packages add column if not exists category text;
alter table public.packages add column if not exists guest_passes int not null default 0;
alter table public.packages add column if not exists extras jsonb not null default '{}'::jsonb;
alter table public.packages add column if not exists freeze_days int not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.packages'::regclass and conname = 'packages_v12_check') then
    alter table public.packages add constraint packages_v12_check check (
      kind in ('membership', 'pt', 'single')
      and (days is null or days between 1 and 1500)
      and (sessions is null or sessions between 1 and 1000)
      and (category is null or char_length(category) <= 40)
      and guest_passes between 0 and 100
      and freeze_days between 0 and 365
      and jsonb_typeof(extras) = 'object');
  end if;
end $$;

-- ---------------------------------------------------------------- memberships: card code and counters
alter table public.memberships add column if not exists card_code text;
alter table public.memberships add column if not exists visits_left int;
alter table public.memberships add column if not exists guest_passes_left int not null default 0;
alter table public.memberships add column if not exists extras_left jsonb not null default '{}'::jsonb;
alter table public.memberships add column if not exists balance_due int not null default 0;
alter table public.memberships add column if not exists frozen_from date;
alter table public.memberships add column if not exists frozen_until date;
alter table public.memberships add column if not exists freeze_days_left int not null default 0;
alter table public.memberships add column if not exists photo text;
alter table public.memberships add column if not exists notes text;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.memberships'::regclass and conname = 'memberships_v12_check') then
    alter table public.memberships add constraint memberships_v12_check check (
      (card_code is null or card_code ~ '^[A-Za-z0-9_-]{1,32}$')
      and (visits_left is null or visits_left >= 0)
      and guest_passes_left >= 0
      and balance_due >= 0
      and freeze_days_left >= 0
      and (frozen_from is null) = (frozen_until is null)
      and (frozen_until is null or frozen_until >= frozen_from)
      and (photo is null or char_length(photo) <= 60000)
      and (notes is null or char_length(notes) <= 500)
      and jsonb_typeof(extras_left) = 'object');
  end if;
end $$;
create unique index if not exists memberships_gym_card_uq on public.memberships(gym_id, lower(card_code)) where card_code is not null;

alter table public.checkins add column if not exists no_visits boolean not null default false;   -- checked in with 0 visits left

-- ---------------------------------------------------------------- PT subscriptions and sessions
create table if not exists public.pt_subs (
  id             uuid primary key default gen_random_uuid(),
  gym_id         uuid not null references public.gyms(id) on delete cascade,
  membership_id  uuid not null references public.memberships(id) on delete cascade,
  staff_id       uuid not null references public.staff(id) on delete restrict,
  package_id     uuid references public.packages(id) on delete set null,
  sessions_total int not null check (sessions_total between 1 and 1000),
  sessions_left  int not null check (sessions_left >= 0),
  starts         date not null,
  ends           date not null,
  price          int not null check (price >= 0),
  discount       int not null default 0 check (discount >= 0),
  paid           int not null default 0,
  commission_pct int check (commission_pct is null or commission_pct between 0 and 100),
  status         text not null default 'active' check (status in ('active', 'done', 'cancelled')),
  sold_by_staff  uuid,
  op_id          uuid,
  created_at     timestamptz not null default now()
);
create index if not exists pt_subs_gym_ix on public.pt_subs(gym_id, created_at);
create index if not exists pt_subs_staff_ix on public.pt_subs(staff_id, status);
create index if not exists pt_subs_membership_ix on public.pt_subs(membership_id);

create table if not exists public.pt_sessions (
  id        uuid primary key default gen_random_uuid(),
  gym_id    uuid not null references public.gyms(id) on delete cascade,
  pt_sub_id uuid not null references public.pt_subs(id) on delete cascade,
  staff_id  uuid,
  at        timestamptz not null default now(),
  by_user   uuid,
  via       text not null check (via in ('desk', 'trainer')),
  op_id     uuid
);
create index if not exists pt_sessions_sub_ix on public.pt_sessions(pt_sub_id, at);
create index if not exists pt_sessions_gym_ix on public.pt_sessions(gym_id, at);

-- ---------------------------------------------------------------- installments (what is still owed)
create table if not exists public.installments (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade,
  pt_sub_id     uuid references public.pt_subs(id) on delete cascade,
  amount        int not null check (amount > 0),
  paid_amount   int not null default 0 check (paid_amount >= 0),
  due_date      date not null,
  paid_at       timestamptz,
  paid_money_id uuid references public.money(id) on delete set null,
  cancelled_at  timestamptz,
  source        text not null default 'sale' check (source in ('sale', 'import')),
  staff_id      uuid,
  op_id         uuid,
  created_at    timestamptz not null default now(),
  check (paid_amount <= amount)
);
create index if not exists installments_gym_ix on public.installments(gym_id, due_date) where paid_at is null and cancelled_at is null;
create index if not exists installments_membership_ix on public.installments(membership_id);

-- ---------------------------------------------------------------- guest visits (a member brings a guest)
create table if not exists public.guest_visits (
  id            uuid primary key default gen_random_uuid(),
  gym_id        uuid not null references public.gyms(id) on delete cascade,
  membership_id uuid not null references public.memberships(id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 60),
  phone         text check (phone is null or phone ~ '^\+[0-9]{10,15}$'),
  at            timestamptz not null default now(),
  staff_id      uuid,
  op_id         uuid
);
create index if not exists guest_visits_gym_ix on public.guest_visits(gym_id, at);

-- ---------------------------------------------------------------- money and payments: discounts, PT link
alter table public.money add column if not exists discount int not null default 0;
alter table public.money add column if not exists pt_sub_id uuid;
alter table public.money add column if not exists installment_id uuid;
alter table public.payments add column if not exists discount int not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.money'::regclass and conname = 'money_discount_check') then
    alter table public.money add constraint money_discount_check check (discount >= 0);
  end if;
end $$;

-- ---------------------------------------------------------------- lock the new tables down
do $$
declare t text;
begin
  foreach t in array array['pt_subs','pt_sessions','installments','guest_visits']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- phone optional for listed rows with a card code
-- (Smart Manager rows often carry only a name and a card code). They check in by card at the desk and cannot join
-- the app until a phone is set.
alter table public.memberships alter column phone drop not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.memberships'::regclass and conname = 'memberships_phone_or_card') then
    alter table public.memberships add constraint memberships_phone_or_card
      check (phone is not null or (status = 'listed' and card_code is not null));
  end if;
end $$;

-- ---------------------------------------------------------------- indexes for 5,000+ members per gym
create index if not exists memberships_gym_ends_ix on public.memberships(gym_id, ends);
create index if not exists memberships_gym_name_ix on public.memberships(gym_id, lower(name));
create index if not exists memberships_gym_pkg_ix on public.memberships(gym_id, package_id);
create index if not exists memberships_gym_created_ix on public.memberships(gym_id, created_at);
create index if not exists memberships_gym_balance_ix on public.memberships(gym_id) where balance_due > 0;
create index if not exists checkins_gym_membership_at_ix on public.checkins(gym_id, membership_id, at desc);
