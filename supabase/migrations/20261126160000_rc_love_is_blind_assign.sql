-- IS LOVE BLIND? — automatic side assignment + the CHOEAEDOL XP reward.
--
-- 1. Side assignment (same model as ARIRANG RE:CELEBRATE's side pick). The
--    7-second window is stamped once by the server when the popup opens;
--    when it has run out with no pick, HT assigns the side with FEWER
--    members (a coin flip on a tie). One advisory lock for the whole event
--    serializes every assignment, so agents timing out at the same moment
--    take turns counting and can't all land on the same side. An agent who
--    never started a window is never assigned. A chosen side stays locked
--    (rc_lib_team_lock trigger, migration 20261126120000).
-- 2. GDA Ready: +1 permanent HT XP the first time an agent saves a CHOEAEDOL
--    username, written to rc_xp_ledger with a once-per-agent dedup_key
--    ('gda-ready:<agent>'), so edits, remove/re-add, refreshes, other
--    devices or simultaneous requests can never pay twice. Separate from the
--    event's streaming and debate scores.

alter table public.rc_lib_members add column if not exists team_assigned_by text
  check (team_assigned_by in ('agent', 'ht'));

-- Assign the smaller side to an agent whose window has run out.
-- p_grace: how long after the deadline a late tap may still arrive (the
-- popup's own timeout passes 0; a later state read passes the tap grace).
create or replace function public.rc_lib_auto_assign(p_agent_no text, p_grace_ms integer default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m rc_lib_members;
  n_love int;
  n_people int;
  v_pick text;
begin
  perform pg_advisory_xact_lock(hashtext('rc_lib_team'));
  select * into m from rc_lib_members where agent_no = p_agent_no for update;
  if m.agent_no is null then return jsonb_build_object('ok', false, 'error', 'not_started'); end if;
  if m.team is not null then
    return jsonb_build_object('ok', true, 'team', m.team, 'assignedBy', coalesce(m.team_assigned_by, 'agent'), 'already', true);
  end if;
  if m.attempt_deadline is null then return jsonb_build_object('ok', false, 'error', 'not_started'); end if;
  if now() < m.attempt_deadline + make_interval(secs => greatest(coalesce(p_grace_ms, 0), 0) / 1000.0) then
    return jsonb_build_object('ok', false, 'error', 'not_yet',
      'waitMs', ceil(extract(epoch from (m.attempt_deadline + make_interval(secs => greatest(coalesce(p_grace_ms, 0), 0) / 1000.0) - now())) * 1000));
  end if;
  select count(*) filter (where team = 'love'), count(*) filter (where team = 'people')
    into n_love, n_people from rc_lib_members where team is not null;
  v_pick := case when n_love < n_people then 'love'
                 when n_people < n_love then 'people'
                 when random() < 0.5 then 'love' else 'people' end;
  update rc_lib_members
     set team = v_pick, chosen_at = now(), team_assigned_by = 'ht', attempt_deadline = null
   where agent_no = p_agent_no and team is null;
  insert into rc_lib_audit (actor, action, detail)
  values (p_agent_no, 'team_assigned', jsonb_build_object('team', v_pick, 'love', n_love, 'people', n_people));
  return jsonb_build_object('ok', true, 'team', v_pick, 'assignedBy', 'ht');
end $$;

-- +1 XP, once ever per agent. true = paid now; false = already paid.
create or replace function public.rc_lib_gda_xp(p_agent_no text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  insert into rc_xp_ledger (agent_no, amount, source, dedup_key, meta)
  values (p_agent_no, 1, 'gda_ready', 'gda-ready:' || p_agent_no, jsonb_build_object('via', 'choeaedol_username'))
  on conflict (dedup_key) do nothing;
  return found;
end $$;

revoke all on function public.rc_lib_auto_assign(text, integer) from public, anon, authenticated;
revoke all on function public.rc_lib_gda_xp(text) from public, anon, authenticated;
grant execute on function public.rc_lib_auto_assign(text, integer) to service_role;
grant execute on function public.rc_lib_gda_xp(text) to service_role;
