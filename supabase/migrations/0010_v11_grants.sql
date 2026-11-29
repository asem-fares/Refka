-- Who may call what, v1.1 (replaces the lists of 0004; same rules). Runs after every function exists.
--   rf_* helpers, can_see, my_phone, trigger functions : nobody from outside
--   any other function in public                       : nobody (closed until it is added to a list here)
--   gym_public                                         : anon + authenticated
--   every other RPC                                    : authenticated only (nothing new for anon)

do $$
declare
  f record;
  v_public text[] := array['gym_public'];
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
    'delete_my_account'];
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
  end loop;
end $$;

revoke all on all tables in schema public from public, anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
