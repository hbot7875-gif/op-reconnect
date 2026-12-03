-- IS LOVE BLIND? Team GCs: five quick reactions and @mentions.
--
-- Reactions: the Team GCs offer 👍 😂 💜 😭 🥀. The earlier set stays allowed
-- so any reaction already given stays valid (the debate room has its own
-- table and set, untouched).
--
-- Mentions: one row per mentioned teammate per message, keyed by the
-- member's stable member_key (a codename or username change never breaks
-- one). agent_no is kept for the bell's "you were mentioned" read, which is
-- indexed per agent; pos/len mark where "@Codename" sits in the stored body
-- so the current codename can be shown in its place. Written by the edge
-- function (service role) after the message itself is stored. Additive.

alter table public.rc_lib_team_reactions drop constraint if exists rc_lib_team_reactions_emoji_check;
alter table public.rc_lib_team_reactions add constraint rc_lib_team_reactions_emoji_check
  check (emoji in ('👍', '😂', '💜', '😭', '🥀', '💀', '🔥', '👀', '🫡'));

create table if not exists public.rc_lib_team_mentions (
  message_id  bigint not null references public.rc_lib_team_messages (id) on delete cascade,
  member_key  uuid not null,
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  team        text not null check (team in ('love', 'people')),
  pos         integer not null check (pos >= 0),
  len         integer not null check (len > 0 and len <= 64),
  created_at  timestamptz not null default now(),
  primary key (message_id, member_key)
);
create index if not exists rc_lib_team_mentions_agent_idx on public.rc_lib_team_mentions (agent_no, message_id desc);

alter table public.rc_lib_team_mentions enable row level security;
revoke all on table public.rc_lib_team_mentions from public, anon, authenticated;
grant select, insert, delete on table public.rc_lib_team_mentions to service_role;
