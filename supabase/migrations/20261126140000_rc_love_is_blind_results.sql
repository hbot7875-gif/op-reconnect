-- LOVE IS BLIND? — Phase 3: the approved result and the event archive.
--
-- Nothing is announced until the owner approves it in the admin panel.
-- Approval freezes a snapshot here (scores, rounds, play totals) plus one
-- recap row per agent, and those snapshots are what every agent sees from
-- then on, so the archive never changes when late plays or edits arrive.
-- A mistaken approval can be withdrawn (kept, marked withdrawn, audited).

create table if not exists public.rc_lib_results (
  id             bigint generated always as identity primary key,
  approved_at    timestamptz not null default now(),
  approved_by    text not null default 'admin',
  withdrawn_at   timestamptz,
  winner         text not null check (winner in ('love', 'people', 'tie')),
  scores         jsonb not null,   -- { total, streaming, debate } per team (capped 100 / 70 / 30)
  rounds         jsonb not null,   -- per round: participants, members, rates, winner, points
  streaming      jsonb not null,   -- team totals, combined plays, by song, last count time
  checks         jsonb not null default '{}'::jsonb  -- what the admin saw when approving
);
-- At most one live (not withdrawn) result.
create unique index if not exists rc_lib_results_one_live on public.rc_lib_results ((true)) where withdrawn_at is null;

create table if not exists public.rc_lib_recap (
  result_id     bigint not null references public.rc_lib_results (id) on delete cascade,
  agent_no      text not null references public.rc_agents (agent_no) on delete cascade,
  team          text check (team in ('love', 'people')),
  lib           integer not null default 0,
  rapline       integer not null default 0,
  rap_sets      integer not null default 0,  -- completed Rap Line sets (3 songs each)
  points        integer not null default 0,
  argued        smallint[] not null default '{}',
  invites       integer not null default 0,
  invite_points integer not null default 0,
  primary key (result_id, agent_no)
);

alter table public.rc_lib_results enable row level security;
alter table public.rc_lib_recap enable row level security;
revoke all on public.rc_lib_results, public.rc_lib_recap from public, anon, authenticated;
grant select, insert, update on public.rc_lib_results to service_role;
grant select, insert, delete on public.rc_lib_recap to service_role;
