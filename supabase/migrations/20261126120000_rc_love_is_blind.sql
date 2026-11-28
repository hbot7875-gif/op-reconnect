-- LOVE IS BLIND? (Dec 3, 2026) — Phase 1: team choice, event pass,
-- invites and the CHOEAEDOL Friend Exchange.
--
-- Event-only tables. Nothing here alters district goals, ReConnect quests,
-- XP, rc_players or rc_scrobbles. Config lives in rc_config key
-- 'love_is_blind' (written by the admin panel; defaults in
-- lib/love-is-blind-rules.js). Only the Edge Function (service role) reads
-- or writes these tables; anon / authenticated get nothing.

create table if not exists public.rc_lib_members (
  agent_no          text primary key references public.rc_agents (agent_no) on delete cascade,
  team              text check (team in ('love', 'people')),
  chosen_at         timestamptz,
  -- The current 7-second attempt (server clock). A pick after it (plus a
  -- short grace in the Edge Function) is refused; Start begins a new one.
  attempt_deadline  timestamptz,
  attempts          integer not null default 0 check (attempts >= 0),
  -- Opaque id other agents see (Friend Exchange checklist). Never the agent number.
  member_key        uuid not null default gen_random_uuid() unique,
  invite_code       text unique check (invite_code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  choeaedol         text check (char_length(choeaedol) between 1 and 24),
  choeaedol_public  boolean not null default false,
  choeaedol_at      timestamptz,
  created_at        timestamptz not null default now(),
  constraint rc_lib_members_team_time check ((team is null) = (chosen_at is null)),
  constraint rc_lib_members_public_needs_name check (not choeaedol_public or choeaedol is not null)
);
create index if not exists rc_lib_members_team_idx on public.rc_lib_members (team, chosen_at);
create index if not exists rc_lib_members_public_idx on public.rc_lib_members (choeaedol_at desc) where choeaedol_public;

-- A chosen team is final. The Edge Function only ever writes team where it
-- is still null; this makes it impossible from anywhere else too.
create or replace function public.rc_lib_team_lock()
returns trigger language plpgsql as $$
begin
  if old.team is not null and (new.team is distinct from old.team or new.chosen_at is distinct from old.chosen_at) then
    raise exception 'team_locked' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists rc_lib_team_lock on public.rc_lib_members;
create trigger rc_lib_team_lock before update on public.rc_lib_members
  for each row execute function public.rc_lib_team_lock();

-- One attribution per new agent, ever (primary key on the invitee).
create table if not exists public.rc_lib_invites (
  invitee        text primary key references public.rc_agents (agent_no) on delete cascade,
  inviter        text not null references public.rc_agents (agent_no) on delete cascade,
  code           text not null,
  attributed_at  timestamptz not null default now(),
  status         text not null default 'pending' check (status in ('pending', 'qualified', 'flagged', 'rejected')),
  qualified_at   timestamptz,
  points         integer not null default 0 check (points between 0 and 50),
  note           text,
  constraint rc_lib_invites_not_self check (invitee <> inviter),
  constraint rc_lib_invites_points_only_qualified check (points = 0 or status = 'qualified')
);
create index if not exists rc_lib_invites_inviter_idx on public.rc_lib_invites (inviter, attributed_at desc);

-- "I've added this agent" — the agent's own note, nothing more.
create table if not exists public.rc_lib_friend_marks (
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  target_key  uuid not null references public.rc_lib_members (member_key) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (agent_no, target_key)
);

-- Moderation, score, config and referral decisions.
create table if not exists public.rc_lib_audit (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  actor   text not null,
  action  text not null,
  detail  jsonb not null default '{}'::jsonb
);
create index if not exists rc_lib_audit_at_idx on public.rc_lib_audit (at desc);

alter table public.rc_lib_members enable row level security;
alter table public.rc_lib_invites enable row level security;
alter table public.rc_lib_friend_marks enable row level security;
alter table public.rc_lib_audit enable row level security;
revoke all on public.rc_lib_members, public.rc_lib_invites, public.rc_lib_friend_marks, public.rc_lib_audit
  from public, anon, authenticated;
revoke all on function public.rc_lib_team_lock() from public, anon, authenticated;
-- The Edge Function (service role) is the only reader and writer. Granted
-- explicitly rather than relying on the project's default privileges.
grant select, insert, update, delete on public.rc_lib_members, public.rc_lib_invites, public.rc_lib_friend_marks to service_role;
grant select, insert on public.rc_lib_audit to service_role;
