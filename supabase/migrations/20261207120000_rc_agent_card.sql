-- Agent Card (Phase 1 of Agent Card · Friends · City Bulletin).
--
-- The Pack's Agent dossier becomes the Agent Card, and any agent's card
-- opens from Ranks, City News and quest lobbies. Everything lives on
-- rc_players, so every query that already reads a codename can read the
-- card key in the same row, and the game poll (which selects the whole
-- player row) gets the agent's own card with no extra query.
--
-- card_key is the ONLY identifier another agent ever receives. The agent
-- number is the secret half of an agent's sign-in and never leaves the
-- server in any card response.

alter table public.rc_players
  add column if not exists card_key uuid not null default gen_random_uuid(),
  -- Optional one-liner, checked server-side (agent-card-rules.js) before it
  -- gets here; the length rule is repeated so nothing else can bypass it.
  add column if not exists card_bio text
    check (card_bio is null or char_length(card_bio) between 1 and 80),
  -- A Badge Collection badge the agent earned (verified on save).
  add column if not exists card_fav_badge text
    check (card_fav_badge is null or char_length(card_fav_badge) between 1 and 120),
  add column if not exists card_skin text not null default 'holo'
    check (card_skin in ('holo', 'bora', 'city', 'diary', 'gold', 'restored')),
  -- "Show what I'm restoring" (on by default, per the approved proposal).
  add column if not exists card_show_district boolean not null default true,
  -- Moderation: a bio hidden by reports or an admin, and a posting lock.
  add column if not exists card_bio_hidden_at timestamptz,
  add column if not exists card_bio_locked_until timestamptz,
  -- Streak + district % as last computed by the agent's OWN game poll,
  -- written only when they change ({ s, d, p, at }). Other agents' cards
  -- read this instead of recomputing anyone's streak or district progress.
  add column if not exists card_live jsonb;

create unique index if not exists rc_players_card_key_idx on public.rc_players (card_key);

-- Blocking: hides each agent's card from the other and refuses quest
-- invites both ways. The blocked agent is never told.
create table if not exists public.rc_social_blocks (
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  blocked_no  text not null references public.rc_agents (agent_no) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (agent_no, blocked_no),
  constraint rc_social_blocks_not_self check (agent_no <> blocked_no)
);
create index if not exists rc_social_blocks_blocked_idx on public.rc_social_blocks (blocked_no);

-- Reports on an Agent Card (bio, codename, photo, harassment, other). One
-- open report per reporter, per agent, per reason, so repeating a report
-- never adds to a count. Three DIFFERENT agents with open reports about the
-- CURRENT bio (reason 'bio', bio_snapshot = the bio) hide it until an admin
-- decides (agent-card.ts); other reasons never hide anything by themselves.
create table if not exists public.rc_card_reports (
  id            bigint generated always as identity primary key,
  target_no     text not null references public.rc_agents (agent_no) on delete cascade,
  reporter      text not null references public.rc_agents (agent_no) on delete cascade,
  reason        text not null check (reason in ('bio', 'name', 'photo', 'harassment', 'other')),
  note          text check (note is null or char_length(note) <= 200),
  bio_snapshot  text,
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz,
  resolved_by   text,
  resolution    text check (resolution is null or resolution in ('dismissed', 'handled', 'bio_cleared', 'bio_restored', 'bio_locked', 'codename_changed', 'photo_reset')),
  constraint rc_card_reports_not_self check (target_no <> reporter)
);
create unique index if not exists rc_card_reports_open_once
  on public.rc_card_reports (target_no, reason, reporter) where resolved_at is null;
create index if not exists rc_card_reports_open_idx
  on public.rc_card_reports (created_at desc) where resolved_at is null;
create index if not exists rc_card_reports_reporter_idx on public.rc_card_reports (reporter, created_at desc);

-- Moderation log for cards now, Bulletin notices later.
create table if not exists public.rc_social_audit (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      text not null,
  action     text not null,
  target_no  text,
  detail     jsonb not null default '{}'::jsonb
);
create index if not exists rc_social_audit_at_idx on public.rc_social_audit (at desc);

alter table public.rc_social_blocks enable row level security;
alter table public.rc_card_reports enable row level security;
alter table public.rc_social_audit enable row level security;
revoke all on public.rc_social_blocks, public.rc_card_reports, public.rc_social_audit from public, anon, authenticated;
grant select, insert, update, delete on public.rc_social_blocks, public.rc_card_reports to service_role;
grant select, insert on public.rc_social_audit to service_role;

-- The identity view gains card_key (appended, so `create or replace` keeps
-- every existing column in place). The cached identity table is rebuilt
-- under a new key (social_identity_v2), so no cache from before this
-- migration is ever read for card keys.
create or replace view public.rc_player_identity
with (security_invoker = true) as
with opts as (
  select agent_no, x, rank, origin, contested from public.rc_agent_x_options
), best as (
  select distinct on (agent_no) agent_no, x
    from opts
   where origin in ('profile', 'signup') and not contested
   order by agent_no, rank, x
), base as (
  select p.agent_no, p.codename, p.card_key, a.social_show,
    case when a.retired_at is null
          and coalesce(a.handle_source, 'instagram') = 'instagram'
          and length(a.handle) between 1 and 30
          and ltrim(a.handle, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._') = ''
         then a.handle end as ig_ok,
    coalesce(ch.x, b.x) as x_ok
  from public.rc_players p
  join public.rc_agents a on a.agent_no = p.agent_no
  left join opts ch on ch.agent_no = p.agent_no and ch.x = a.social_x and not ch.contested
  left join best b on b.agent_no = p.agent_no
)
select agent_no, codename,
  case when ig_ok is not null
        and (coalesce(social_show, 'instagram') in ('instagram', 'both') or x_ok is null)
       then ig_ok end as ig,
  case when x_ok is not null
        and (social_show in ('x', 'both') or ig_ok is null)
       then x_ok end as x,
  card_key
from base;

revoke all on public.rc_player_identity from public, anon, authenticated;
grant select on public.rc_player_identity to service_role;
