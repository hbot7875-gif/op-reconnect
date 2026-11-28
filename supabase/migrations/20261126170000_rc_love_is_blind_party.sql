-- IS LOVE BLIND? — the party feed: what has happened at the venue.
--
-- One row per real moment, written by the Edge Function when it happens:
--   pass       an agent got their Event Pass (picked or assigned a side)
--   gda        an agent joined the GDA Friend Exchange (first username)
--   invite     an agent's invite qualified (a friend joined and streamed)
--   playlists  the admin added the first event playlist
--   stage      the venue reached a stage (pass-count milestones)
-- dedup_key makes each moment happen once (pass:AGENT, gda:AGENT, …).
-- No team is stored: the feed never hints at side sizes. Names and
-- CHOEAEDOL usernames are looked up when the feed is read, and a username
-- shows only while its owner has it set to public. Event-only table;
-- nothing here touches goals, quests, XP or plays.

create table if not exists public.rc_lib_feed (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  kind       text not null check (kind in ('pass', 'gda', 'invite', 'playlists', 'stage')),
  agent_no   text references public.rc_agents (agent_no) on delete cascade,
  payload    jsonb not null default '{}'::jsonb,
  dedup_key  text not null unique
);
create index if not exists rc_lib_feed_at_idx on public.rc_lib_feed (at desc);

alter table public.rc_lib_feed enable row level security;
revoke all on public.rc_lib_feed from public, anon, authenticated;
grant select, insert on public.rc_lib_feed to service_role;
