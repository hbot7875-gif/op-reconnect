-- ReConnect Quest invitations (Dec 2026).
--
-- 1. A shared Quest link privately remembers the team it came from
--    (rc_share_snapshots.mission_id), so opening it can show that team's live
--    state and let an eligible agent join it after confirming. The public
--    projection (publicSnapshot) never includes it. Links made before this
--    have no team and keep working as before.
-- 2. "Save for next district": rc_saved_quest_invites remembers interest in a
--    district's quest (and the team it came from) for 14 days. It holds no
--    seat and the team never sees it.
-- 3. rc_players carries the small amount of invite state the normal game poll
--    already reads with the player row, so no extra query runs per load:
--    quest_invite (a link opened on another browser or device),
--    saved_invites_until / saved_invites_checked_at (whether there is anything
--    to re-check at all), saved_invite_alert (a ready bell entry).
-- 4. rc_quest_join: one transaction that joins a team from a link or an
--    invite, optionally starting the district in the same step. Nothing is
--    left half-done if it fails or the request is cut off.
-- 5. rc_reconnect_accept_invite refuses an agent who already completed this
--    district's ReConnect Quest on another team. Existing memberships,
--    completions and rewards are not touched.
--
-- Only additions: two nullable columns' worth of new state, one new table,
-- one new function, and one existing function gaining a check.

alter table public.rc_share_snapshots
  add column if not exists mission_id uuid references public.rc_reconnect_missions(id) on delete set null;
create index if not exists rc_share_snapshots_mission_idx
  on public.rc_share_snapshots (mission_id) where mission_id is not null;

create table if not exists public.rc_saved_quest_invites (
  agent_no    text not null,
  district_id text not null references public.rc_districts(id),
  share_id    text references public.rc_share_snapshots(id) on delete set null,
  mission_id  uuid references public.rc_reconnect_missions(id) on delete set null,
  saved_at    timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '14 days'),
  notified_mission_id uuid,
  notified_at timestamptz,
  primary key (agent_no, district_id)
);
create index if not exists rc_saved_quest_invites_expiry on public.rc_saved_quest_invites (expires_at);
alter table public.rc_saved_quest_invites enable row level security;
revoke all on public.rc_saved_quest_invites from anon, authenticated;
-- Explicit, not left to default privileges: the edge function reads and writes it.
grant select, insert, update, delete on public.rc_saved_quest_invites to service_role;
comment on table public.rc_saved_quest_invites is
  'Save for next district: interest in a district''s ReConnect Quest, 14 days, no seat held. Service role only.';

alter table public.rc_players add column if not exists quest_invite jsonb;
alter table public.rc_players add column if not exists saved_invites_until timestamptz;
alter table public.rc_players add column if not exists saved_invites_checked_at timestamptz;
alter table public.rc_players add column if not exists saved_invite_alert jsonb;

-- True when this agent has a joined seat on a COMPLETED mission for this
-- district, under any of its ReConnect goals: the quest is done for them.
create or replace function public.rc_completed_district_quest(p_agent text, p_district text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.rc_reconnect_participants p
    join public.rc_reconnect_missions m on m.id = p.mission_id
    where p.agent_no = p_agent and p.status = 'joined'
      and m.district_id = p_district and m.status = 'complete')
$$;
revoke all on function public.rc_completed_district_quest(text, text) from public, anon, authenticated;

-- Join a team. p_start is null to join with the agent's current active
-- attempt on this district, or {goals, baseline} to start the district in the
-- same transaction (an agent between districts). p_respect_invites keeps a
-- spot covered by someone else's live invite out of reach (link joins); an
-- invitee accepting passes false. p_local_seats / p_helper_seats carry a
-- mixed-district seat rule, null when the quest has none.
create or replace function public.rc_quest_join(
  p_agent text,
  p_mission uuid,
  p_start jsonb default null,
  p_respect_invites boolean default true,
  p_invited_by text default null,
  p_local_seats integer default null,
  p_helper_seats integer default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m public.rc_reconnect_missions%rowtype;
  v_mode text;
  v_pd public.rc_player_districts%rowtype;
  v_mine public.rc_reconnect_participants%rowtype;
  v_joined integer;
  v_reserved integer;
  v_local boolean;
  v_same_kind integer;
  v_earliest timestamptz;
  v_folded integer := 0;
  v_other record;
  v_started boolean := false;
begin
  -- One join at a time per agent: two links opened together can't land the
  -- same person on two teams.
  perform pg_advisory_xact_lock(hashtext('rc_quest_join:' || p_agent));

  select * into v_m from public.rc_reconnect_missions where id = p_mission for update;
  if not found then return jsonb_build_object('joined', false, 'error', 'mission_not_found'); end if;
  if v_m.status <> 'open' then return jsonb_build_object('joined', false, 'error', 'mission_' || v_m.status); end if;
  if v_m.expires_at <= now() then return jsonb_build_object('joined', false, 'error', 'mission_expired'); end if;

  select mode into v_mode from public.rc_players where agent_no = p_agent;
  if v_mode is null or v_mode not in ('exam','easy','steady','medium','hard') then
    return jsonb_build_object('joined', false, 'error', 'mode_unavailable');
  end if;

  if public.rc_completed_district_quest(p_agent, v_m.district_id) then
    return jsonb_build_object('joined', false, 'error', 'already_completed');
  end if;
  if exists (select 1 from public.rc_player_districts
             where agent_no = p_agent and district_id = v_m.district_id and status = 'restored') then
    return jsonb_build_object('joined', false, 'error', 'district_already_restored');
  end if;

  if p_start is null then
    select * into v_pd from public.rc_player_districts
      where agent_no = p_agent and district_id = v_m.district_id and status = 'active' for update;
    if not found then return jsonb_build_object('joined', false, 'error', 'not_eligible'); end if;
    if coalesce(v_pd.goals -> 'reconnect' ->> 'id', '') <> coalesce(v_m.goal_id, '') then
      return jsonb_build_object('joined', false, 'error', 'goal_mismatch');
    end if;
    if exists (select 1 from public.rc_quest_skips s where s.agent_no = p_agent and s.district_id = v_m.district_id
               and s.waives_requirement and s.created_at >= v_pd.activated_at) then
      return jsonb_build_object('joined', false, 'error', 'requirement_skipped');
    end if;
  else
    if exists (select 1 from public.rc_player_districts where agent_no = p_agent and status = 'active') then
      return jsonb_build_object('joined', false, 'error', 'district_already_active');
    end if;
    if coalesce(p_start -> 'goals' -> 'reconnect' ->> 'id', '') <> coalesce(v_m.goal_id, '') then
      return jsonb_build_object('joined', false, 'error', 'goal_mismatch');
    end if;
  end if;

  select * into v_mine from public.rc_reconnect_participants
    where mission_id = p_mission and agent_no = p_agent for update;
  if found and v_mine.status = 'joined' then
    return jsonb_build_object('joined', false, 'error', 'already_member');
  end if;

  -- Already genuinely on another open team for this quest (paired with at
  -- least one other joined member). A team they sit in alone is folded below.
  if exists (
    select 1 from public.rc_reconnect_participants p
    join public.rc_reconnect_missions m on m.id = p.mission_id
    where p.agent_no = p_agent and p.status = 'joined' and m.status = 'open'
      and m.district_id = v_m.district_id and m.goal_id is not distinct from v_m.goal_id and m.id <> p_mission
      and exists (select 1 from public.rc_reconnect_participants q
                  where q.mission_id = m.id and q.agent_no <> p_agent and q.status = 'joined')
  ) then
    return jsonb_build_object('joined', false, 'error', 'on_another_team');
  end if;

  select count(*) into v_joined from public.rc_reconnect_participants
    where mission_id = p_mission and status = 'joined';
  v_reserved := 0;
  if p_respect_invites then
    select count(*) into v_reserved from public.rc_reconnect_participants
      where mission_id = p_mission and status = 'invited' and agent_no <> p_agent
        and joined_at > now() - interval '24 hours';
  end if;
  if v_joined + v_reserved >= v_m.required_agents then
    return jsonb_build_object('joined', false, 'error', 'mission_full');
  end if;

  -- Mixed-district seats. Everyone joining through here restores the
  -- mission's own district (now, or from this step), so they take a local
  -- seat; recruits from other districts still join by invite and accept.
  if p_local_seats is not null then
    select count(*) into v_same_kind from public.rc_reconnect_participants p
      where p.mission_id = p_mission and p.status = 'joined'
        and exists (select 1 from public.rc_player_districts d where d.agent_no = p.agent_no
                    and d.district_id = v_m.district_id and d.status = 'active');
    if v_same_kind >= p_local_seats then
      return jsonb_build_object('joined', false, 'error', 'no_local_seat');
    end if;
  end if;

  if p_start is not null then
    insert into public.rc_player_districts (agent_no, district_id, status, goals, baseline)
      values (p_agent, v_m.district_id, 'active', p_start -> 'goals', coalesce(p_start -> 'baseline', '{}'::jsonb));
    v_started := true;
  end if;

  -- Fold away any team for this quest the agent sits in alone, keeping their
  -- earliest join time so streams counted while waiting come with them.
  for v_other in
    select m.id, p.joined_at from public.rc_reconnect_participants p
    join public.rc_reconnect_missions m on m.id = p.mission_id
    where p.agent_no = p_agent and p.status = 'joined' and m.status = 'open'
      and m.district_id = v_m.district_id and m.goal_id is not distinct from v_m.goal_id and m.id <> p_mission
    for update of m
  loop
    if v_earliest is null or v_other.joined_at < v_earliest then v_earliest := v_other.joined_at; end if;
    delete from public.rc_reconnect_missions where id = v_other.id;
    v_folded := v_folded + 1;
  end loop;

  insert into public.rc_reconnect_participants (mission_id, agent_no, status, invited_by, joined_at, joined_mode)
    values (p_mission, p_agent, 'joined', p_invited_by, coalesce(v_earliest, now()), v_mode)
  on conflict (mission_id, agent_no) do update
    set status = 'joined', joined_at = coalesce(v_earliest, now()), joined_mode = v_mode, left_at = null,
        invited_by = coalesce(public.rc_reconnect_participants.invited_by, excluded.invited_by);

  return jsonb_build_object('joined', true, 'started', v_started, 'folded', v_folded);
end;
$$;
revoke all on function public.rc_quest_join(text, uuid, jsonb, boolean, text, integer, integer) from public, anon, authenticated;
grant execute on function public.rc_quest_join(text, uuid, jsonb, boolean, text, integer, integer) to service_role;

-- Accepting an invite now refuses an agent who completed this district's
-- quest elsewhere. Otherwise identical to the version in
-- 20260924160000_rc_quest_exit_hardening.sql.
create or replace function public.rc_reconnect_accept_invite(
  p_mission_id uuid,
  p_agent_no text
) returns table(joined boolean, error text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_required integer; v_status text; v_joined_count integer; v_district text;
  v_invite_status text; v_mode text; v_updated integer;
begin
  select required_agents, status, district_id into v_required, v_status, v_district
    from public.rc_reconnect_missions where id = p_mission_id for update;
  if v_status is null then return query select false, 'mission_not_found'; return; end if;
  if v_status <> 'open' then return query select false, ('mission_' || v_status); return; end if;
  if public.rc_completed_district_quest(p_agent_no, v_district) then
    return query select false, 'already_completed'; return;
  end if;

  select status into v_invite_status from public.rc_reconnect_participants
    where mission_id = p_mission_id and agent_no = p_agent_no for update;
  if v_invite_status is distinct from 'invited' then
    return query select false, 'no_pending_invite'; return;
  end if;
  select mode into v_mode from public.rc_players where agent_no = p_agent_no;
  if v_mode not in ('exam','easy','steady','medium','hard') then
    return query select false, 'mode_unavailable'; return;
  end if;
  select count(*) into v_joined_count from public.rc_reconnect_participants
    where mission_id = p_mission_id and status = 'joined';
  if v_joined_count >= v_required then return query select false, 'mission_full'; return; end if;

  update public.rc_reconnect_participants
    set status = 'joined', joined_at = now(), joined_mode = v_mode
    where mission_id = p_mission_id and agent_no = p_agent_no and status = 'invited';
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then return query select false, 'no_pending_invite'; return; end if;
  return query select true, null::text;
end;
$$;
