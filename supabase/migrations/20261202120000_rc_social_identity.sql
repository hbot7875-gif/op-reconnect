-- Social identity: every agent shows one Instagram or X username they
-- registered with HopeTrackers under their codename, to signed-in agents
-- only. Never in public responses (the edge function only reads this view at
-- signed-in call sites; anon/authenticated get nothing here).
--
-- Rules (rc_player_identity):
--   * Instagram = rc_agents.handle when the account was made with Instagram.
--   * X options  = the profile X username, the X username an X-only account
--     was made with, and the agent's own non-retired voting X accounts.
--   * An X username is shown by at most one agent. A profile / sign-up X
--     beats other agents' voting registrations of it; two claims of equal
--     strength are shown for neither. Invalid spellings are never shown.
--   * Voting X accounts are never the default; only an explicit choice
--     (rc_agents.social_x) shows one.
--   * Retired agents keep their codename here but show no username.
--   * At least one username shows whenever the agent has any valid one:
--     an invalid or missing choice falls back to the other network.
--
-- Nothing is visible until rc_config.social_identity.noticeAt is set and
-- seven days have passed (enforced in lib/social-identity.ts). This
-- migration leaves noticeAt null, so applying it changes nothing for players.
--
-- Cached payloads that carry usernames (the resolved identity table, which
-- every surface reads, plus Rankings and district presence) store the
-- rc_cache 'social_rev' they were built under; the triggers below bump it on every change that can alter what an
-- agent shows, and a payload built under an older revision is never served.

-- On rc_agents, not rc_players: sign-up creates only the rc_agents row, and
-- getGameState already reads rc_agents (getAgent), so the notice flag costs
-- no extra query. social_show null = default (Instagram if they have it).
-- social_notice_at null = the agent has not confirmed the notice yet.
alter table public.rc_agents
  add column if not exists social_show text,
  add column if not exists social_x text,
  add column if not exists social_notice_at timestamptz;

do $$ begin
  alter table public.rc_agents add constraint rc_agents_social_show_check
    check (social_show is null or social_show in ('instagram', 'x', 'both'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.rc_agents add constraint rc_agents_social_x_check
    check (social_x is null or social_x ~ '^[a-z0-9_]{1,15}$');
exception when duplicate_object then null; end $$;

-- The options view reads one agent's non-retired voting accounts.
-- (rc_agent_x_handles_agent_idx leads with campaign_id, so it can't serve this.)
create index if not exists rc_agent_x_handles_live_agent_idx
  on public.rc_agent_x_handles (agent_no, x_handle) where retired_at is null;

insert into public.rc_config (key, value)
values ('social_identity', '{"noticeAt": null}'::jsonb)
on conflict (key) do nothing;

-- Every X username an active agent could show, with where it came from.
-- origin: 'profile' (rc_agents.x_handle), 'signup' (X-only account name),
-- 'voting' (rc_agent_x_handles). contested = also claimed by another agent.
create or replace view public.rc_agent_x_options
with (security_invoker = true) as
with claims as (
  select a.agent_no, a.x_handle as x, 'profile'::text as origin
    from public.rc_agents a
   where a.retired_at is null and a.x_handle is not null
  union all
  select a.agent_no, lower(a.handle), 'signup'
    from public.rc_agents a
   where a.retired_at is null and a.handle_source = 'x' and a.handle is not null
  union all
  select h.agent_no, h.x_handle, 'voting'
    from public.rc_agent_x_handles h
    join public.rc_agents a on a.agent_no = h.agent_no and a.retired_at is null
   where h.retired_at is null
), owners as (
  select x,
         count(distinct agent_no) as n_any,
         count(distinct agent_no) filter (where origin <> 'voting') as n_strong
    from claims group by x
), mine as (
  select c.agent_no, c.x,
         min(case c.origin when 'profile' then 1 when 'signup' then 2 else 3 end) as rank,
         bool_or(c.origin <> 'voting') as strong
    from claims c
   -- Same test as ^[a-z0-9_]{1,15}$ without a regex per row (measured:
   -- the regex was the most expensive step of this view).
   where length(c.x) between 1 and 15
     and ltrim(c.x, 'abcdefghijklmnopqrstuvwxyz0123456789_') = ''
   group by c.agent_no, c.x
)
-- contested: shown for nobody in this position. A profile / sign-up claim
-- (one per X, declared by the owner) beats other agents' voting
-- registrations, so registering someone else's X for voting cannot hide or
-- take it; two claims of equal strength cancel out for both.
select m.agent_no, m.x, m.rank,
       (case m.rank when 1 then 'profile' when 2 then 'signup' else 'voting' end)::text as origin,
       case when m.strong then o.n_strong > 1 else o.n_any > 1 end as contested
  from mine m join owners o on o.x = m.x;

-- What each player shows. ig / x are null when not shown. Every player row
-- is returned (codenames stay resolvable); retired agents show no username
-- (rc_agent_x_options already excludes them, and ig_ok checks it).
-- The options are computed ONCE per query and joined (opts is referenced
-- twice, so Postgres materialises it). Correlated per-row subqueries here
-- re-ran the whole options aggregate for every player: measured 37-55 ms
-- on production data, against ~1 ms for this shape.
create or replace view public.rc_player_identity
with (security_invoker = true) as
with opts as (
  select agent_no, x, rank, origin, contested from public.rc_agent_x_options
), best as (
  -- The default X: profile, then sign-up; never voting, never contested.
  select distinct on (agent_no) agent_no, x
    from opts
   where origin in ('profile', 'signup') and not contested
   order by agent_no, rank, x
), base as (
  select p.agent_no, p.codename, a.social_show,
    case when a.retired_at is null
          and coalesce(a.handle_source, 'instagram') = 'instagram'
          -- ^[A-Za-z0-9._]{1,30}$, without a regex per row
          and length(a.handle) between 1 and 30
          and ltrim(a.handle, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._') = ''
         then a.handle end as ig_ok,
    -- The explicit choice when it is still one of their own, valid,
    -- uncontested accounts (voting ones included); else the default.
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
       then x_ok end as x
from base;

revoke all on public.rc_agent_x_options from public, anon, authenticated;
revoke all on public.rc_player_identity from public, anon, authenticated;
grant select on public.rc_agent_x_options to service_role;
grant select on public.rc_player_identity to service_role;

-- Revision bump for cached payloads.
create or replace function public.rc_social_rev_bump()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  insert into rc_cache (key, value, updated_at)
  values ('social_rev', jsonb_build_object('rev', 1), now())
  on conflict (key) do update
    set value = jsonb_build_object('rev', coalesce((rc_cache.value->>'rev')::bigint, 0) + 1),
        updated_at = now();
  return null;
end $$;
revoke all on function public.rc_social_rev_bump() from public, anon, authenticated;

drop trigger if exists rc_players_social_rev on public.rc_players;
create trigger rc_players_social_rev
  after insert or update of codename or delete on public.rc_players
  for each statement execute function public.rc_social_rev_bump();

drop trigger if exists rc_agents_social_rev on public.rc_agents;
create trigger rc_agents_social_rev
  after update of handle, handle_source, x_handle, retired_at, social_show, social_x or delete on public.rc_agents
  for each statement execute function public.rc_social_rev_bump();

drop trigger if exists rc_agent_x_handles_social_rev on public.rc_agent_x_handles;
create trigger rc_agent_x_handles_social_rev
  after insert or update or delete on public.rc_agent_x_handles
  for each statement execute function public.rc_social_rev_bump();
