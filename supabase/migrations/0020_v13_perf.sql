-- Refka v1.3, part 3: performance pass (measured with dev/seed-scale.js + dev/bench.js, results in supabase/PERF.md).
-- Indexes for every foreign key used in joins or cascades that had none, partial indexes for the hot filters, and
-- rewrites of the per-row lookups that dominated the slow calls. Re-runnable.

-- ---------------------------------------------------------------- foreign keys without an index
create index if not exists money_membership_ix on public.money(membership_id, at) where membership_id is not null;
create index if not exists money_staff_ix on public.money(staff_id) where staff_id is not null;
create index if not exists money_pt_sub_ix on public.money(pt_sub_id) where pt_sub_id is not null;
create index if not exists money_installment_ix on public.money(installment_id) where installment_id is not null;
create index if not exists payments_membership_ix on public.payments(membership_id, created_at);
create index if not exists payments_package_ix on public.payments(package_id);
create index if not exists payments_decided_by_ix on public.payments(decided_by) where decided_by is not null;
create index if not exists memberships_package_ix on public.memberships(package_id) where package_id is not null;
create index if not exists pt_subs_package_ix on public.pt_subs(package_id);
create index if not exists installments_pt_sub_ix on public.installments(pt_sub_id) where pt_sub_id is not null;
create index if not exists installments_paid_money_ix on public.installments(paid_money_id) where paid_money_id is not null;
create index if not exists guest_visits_membership_ix on public.guest_visits(membership_id, at);
create index if not exists gym_staff_user_ix on public.gym_staff(user_id);
create index if not exists post_respects_user_ix on public.post_respects(user_id);
create index if not exists reports_by_user_ix on public.reports(by_user, at);
create index if not exists reports_about_user_ix on public.reports(about_user) where about_user is not null;
create index if not exists reports_about_post_ix on public.reports(about_post) where about_post is not null;
create index if not exists workouts_gym_ix on public.workouts(gym_id);
create index if not exists workouts_by_staff_ix on public.workouts(by_staff_id) where by_staff_id is not null;
create index if not exists workouts_logged_by_ix on public.workouts(logged_by_user) where logged_by_user is not null;
create index if not exists trainer_links_gym_ix on public.trainer_links(gym_id);
create index if not exists day_closes_staff_ix on public.day_closes(staff_id) where staff_id is not null;
create index if not exists consent_log_user_ix on public.consent_log(user_id) where user_id is not null;

-- ---------------------------------------------------------------- hot filters
-- "last visit" sort / inactive report / miss_you read memberships.last_checkin_at (kept by a trigger since 0017)
create index if not exists memberships_gym_last_ix on public.memberships(gym_id, last_checkin_at);
-- the notice engine scans joined, active memberships only
create index if not exists memberships_app_active_ix on public.memberships(gym_id) where user_id is not null and status = 'active';

-- ---------------------------------------------------------------- rewrites
-- member row: last check-in from the membership instead of a max() over check-ins per row
create or replace function public.rf_member_row(m public.memberships, p_day date) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('id', m.id, 'member_no', m.member_no, 'card_code', m.card_code, 'name', m.name, 'phone', m.phone,
    'gender', m.gender, 'birth_year', m.birth_year, 'status', m.status, 'state', public.rf_mstate(m, p_day),
    'package', public.rf_pkg_brief(m.package_id), 'starts', m.starts, 'ends', m.ends, 'joined', m.user_id is not null,
    'visits_left', m.visits_left, 'guest_passes_left', m.guest_passes_left, 'extras_left', m.extras_left,
    'balance_due', m.balance_due, 'frozen_from', m.frozen_from, 'frozen_until', m.frozen_until,
    'freeze_days_left', m.freeze_days_left, 'has_photo', m.photo is not null, 'notes', m.notes,
    'claimed_name', case when m.status = 'pending' then (select p.name from public.profiles p where p.user_id = m.user_id) end,
    'last_checkin', m.last_checkin_at)
$$;

-- THE visibility rule (same result as 0006): the gym's day, zone and settings are read once, and the active / social
-- checks use the profiles already loaded instead of calling rf_active / rf_social (four extra lookups per pair).
create or replace function public.can_see(viewer uuid, target uuid, gym uuid, p_known boolean default false)
returns boolean
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  pv profiles; pt profiles; mv memberships; mt memberships;
  v_settings jsonb; v_tz text; v_day date; v_year int;
begin
  if viewer is null or target is null or gym is null then return false; end if;
  if viewer = target then return true; end if;
  if exists (select 1 from blocks b
             where (b.blocker = viewer and b.blocked = target) or (b.blocker = target and b.blocked = viewer)) then
    return false;
  end if;
  select * into pv from profiles where user_id = viewer;
  if not found then return false; end if;
  select * into pt from profiles where user_id = target;
  if not found then return false; end if;
  if pt.vis = 'none' and not coalesce(p_known, false) then return false; end if;
  select settings, timezone into v_settings, v_tz from gyms where id = gym;
  if not found then return false; end if;
  v_day := (now() at time zone v_tz)::date;
  v_year := extract(year from v_day)::int;
  select * into mv from memberships where gym_id = gym and user_id = viewer;
  if not found or mv.status <> 'active' or (mv.ends is not null and mv.ends < v_day - 7) or mv.gender is null
     or coalesce(mv.birth_year, pv.birth_year) is null or v_year - coalesce(mv.birth_year, pv.birth_year) < 18 then
    return false;
  end if;
  select * into mt from memberships where gym_id = gym and user_id = target;
  if not found or mt.status <> 'active' or (mt.ends is not null and mt.ends < v_day - 7) or mt.gender is null
     or coalesce(mt.birth_year, pt.birth_year) is null or v_year - coalesce(mt.birth_year, pt.birth_year) < 18 then
    return false;
  end if;
  if mv.gender = mt.gender then return true; end if;
  if not coalesce((v_settings ->> 'cross') = 'true', false) then return false; end if;
  if coalesce(p_known, false) then
    return pv.vis <> 'gender' and pt.vis <> 'gender';
  end if;
  return pv.vis = 'all' and pt.vis = 'all';
end $$;
