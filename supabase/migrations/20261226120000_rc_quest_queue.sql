-- ReConnect Quest: Queued to Join (Dec 2026).
--
-- An agent restoring another district asks to join a team (City Bulletin
-- team post) and agrees up front to join automatically. The team leader
-- approves them. When that agent RESTORES their current district (never on a
-- lapse), their own game refresh starts the team's district and takes a seat
-- in one transaction (rc_quest_join, unchanged).
--
-- A queue never holds a seat: it is checked again at join time, against the
-- live team. It belongs to the quest's team (mission), not the post, so a
-- post closing after 3 days does not end it. Server-side only (no RLS
-- policies; service role).

-- Consent given when asking (or later, for interests from before this).
alter table public.rc_bulletin_interest add column if not exists auto_join_ok_at timestamptz;

-- The asker's live queue, for their own card and bell, on the row the game
-- refresh already reads (no extra query). Notes: the bell entries for joins
-- and ends, newest last, at most 5.
alter table public.rc_players add column if not exists quest_queue jsonb;
alter table public.rc_players add column if not exists quest_queue_notes jsonb;

create table if not exists public.rc_quest_queue (
  mission_id   uuid not null references public.rc_reconnect_missions (id) on delete cascade,
  agent_no     text not null references public.rc_players (agent_no) on delete cascade,
  district_id  text not null,
  goal_id      text,
  post_id      uuid references public.rc_bulletin_posts (id) on delete set null,
  approved_by  text not null,
  approved_at  timestamptz not null default now(),
  -- The asker's consent to join automatically. Null: approved, waiting for
  -- their OK (an interest from before consent was asked).
  ok_at        timestamptz,
  status       text not null default 'queued' check (status in ('queued', 'joined', 'withdrawn', 'cancelled', 'ended')),
  ended_reason text,
  ended_at     timestamptz,
  primary key (mission_id, agent_no)
);
-- One live queue per agent: they can only ever join one team this way.
create unique index if not exists rc_quest_queue_one_live on public.rc_quest_queue (agent_no) where status = 'queued';
create index if not exists rc_quest_queue_mission_idx on public.rc_quest_queue (mission_id, approved_at) where status = 'queued';
alter table public.rc_quest_queue enable row level security;
revoke all on public.rc_quest_queue from anon, authenticated;
grant select, insert, update, delete on public.rc_quest_queue to service_role;

-- Append one bell note to an agent's row (keeps the newest 5). Atomic, so two
-- joins landing at once can't overwrite each other's note.
create or replace function public.rc_quest_queue_note(p_agent text, p_note jsonb)
returns void language sql security definer set search_path = public, pg_temp as $$
  update public.rc_players
     set quest_queue_notes = (
       select coalesce(jsonb_agg(n order by ord), '[]'::jsonb) from (
         select n, ord from jsonb_array_elements(coalesce(quest_queue_notes, '[]'::jsonb) || jsonb_build_array(p_note))
           with ordinality as t(n, ord)
         order by ord desc limit 5
       ) last5)
   where agent_no = p_agent;
$$;
revoke all on function public.rc_quest_queue_note(text, jsonb) from public, anon, authenticated;
grant execute on function public.rc_quest_queue_note(text, jsonb) to service_role;

-- The automatic join: the queue row is re-read and locked, then the same
-- join every invite uses (seats, quest open/expired, finished quest, other
-- team, duplicate membership, district start) runs in this transaction.
-- Pending invites keep their seats; queued agents never hold one. The join
-- time is now: plays from before joining never count, even if the agent sat
-- alone on an older team for this quest.
create or replace function public.rc_quest_queue_join(
  p_agent text,
  p_mission uuid,
  p_start jsonb,
  p_local_seats integer default null,
  p_helper_seats integer default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_q public.rc_quest_queue%rowtype;
  v_r jsonb;
begin
  select * into v_q from public.rc_quest_queue where mission_id = p_mission and agent_no = p_agent for update;
  if not found then return jsonb_build_object('joined', false, 'error', 'not_queued'); end if;
  if v_q.status <> 'queued' then return jsonb_build_object('joined', false, 'error', 'not_queued'); end if;
  if v_q.ok_at is null then return jsonb_build_object('joined', false, 'error', 'needs_ok'); end if;

  v_r := public.rc_quest_join(p_agent, p_mission, p_start, true, v_q.approved_by, p_local_seats, p_helper_seats);
  if coalesce((v_r ->> 'joined')::boolean, false) then
    update public.rc_reconnect_participants set joined_at = now()
      where mission_id = p_mission and agent_no = p_agent and status = 'joined';
    update public.rc_quest_queue set status = 'joined', ended_at = now()
      where mission_id = p_mission and agent_no = p_agent;
  end if;
  return v_r;
end;
$$;
revoke all on function public.rc_quest_queue_join(text, uuid, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.rc_quest_queue_join(text, uuid, jsonb, integer, integer) to service_role;
