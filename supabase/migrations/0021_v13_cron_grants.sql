-- Refka v1.3, last word: pg_cron / pg_net jobs (only where those extensions exist, re-runnable) and who may execute
-- what (v1 + v1.1 + v1.2 + v1.3). The sender's functions are for the service role only.

-- ---------------------------------------------------------------- extensions and jobs (Supabase: Database, Extensions)
-- Without pg_cron and pg_net (plain Postgres, local tests) this block does nothing. Each job is unscheduled by name and
-- scheduled again, so running deploy.sql twice leaves exactly one of each.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname in ('refka-notify', 'refka-notify-maint');
    perform cron.schedule('refka-notify', '*/10 * * * *', 'select public.rf_cron_tick()');
    perform cron.schedule('refka-notify-maint', '30 1 * * *', 'select public.rf_notify_maint()');
  end if;
end $$;

-- ---------------------------------------------------------------- grants
do $$
declare
  f record;
  v_public text[] := array['gym_public', 'countries_list', 'push_config'];
  v_auth text[] := array[
    -- v1
    'owner_create_gym','owner_get_gym','owner_update_gym','owner_upsert_package','owner_delete_package',
    'owner_import_members','owner_go_live','owner_home','owner_members','owner_decide_payment',
    'owner_decide_guest','owner_decide_post','owner_resolve_report','owner_scan','owner_checkin',
    'me','member_join','update_profile','member_home','member_renew','people','request_send',
    'request_respond','request_cancel','requests_list','refkas_list','refka_end','chat_list','chat_send',
    'block_user','report','feed','post_create','post_respect','post_delete',
    -- v1.1
    'owner_update_member','owner_decide_pending','owner_money',
    'staff_list','staff_upsert','staff_remove','staff_reset_device','staff_me','gym_staff_public',
    'desk_snapshot','desk_sync','close_day','desk_reset_pin','staff_clock',
    'attendance_report','attendance_today','attendance_edit',
    'workout_save','workouts_list','exercise_bests',
    'trainer_link_request','trainer_link_invite','trainer_link_respond','trainer_clients',
    'delete_my_account',
    -- v1.2
    'owner_export_members','owner_report','desk_member','pt_attend_trainer','pt_report','trainer_my_stats',
    -- v1.3
    'owner_region_set','push_subscribe','push_unsubscribe','notices_list','notice_read','notice_opened',
    'me_notify_get','me_notify_set','me_set_lang','owner_notices_get','owner_notices_set','owner_notice_test',
    'owner_notices_report'];
  v_service text[] := array['rf_push_claim', 'rf_push_done', 'rf_push_init'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = any (v_public) then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.proname = any (v_auth) then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
    if f.proname = any (v_service) then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;

revoke all on all tables in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
