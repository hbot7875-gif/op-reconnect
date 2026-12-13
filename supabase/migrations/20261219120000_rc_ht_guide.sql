-- Community Tags, Phase 2: HT Guide. Additive and re-runnable; Phase 1
-- (20261218120000) behaviour is unchanged — this only adds the Guide count
-- to the same summary row and a Guide step to the same Home Base trigger.
--
-- An assist (owner, Dec 13):
--   • meaningful help with Home Base (relay-zero-hq):
--       backup     a Backup Pass for their Home Base finished or banked by the Guide
--       reconnect  the Guide streamed in a Home Base ReConnect team the agent was in
--       bulletin   the agent marked the Guide's reply as the Helpful answer
--   • followed by the agent restoring Home Base within 14 days;
--   • any agent still on Home Base can be helped — no account-age limit;
--   • one assist per agent per Guide, ever (primary key);
--   • no self, look-alike accounts (same inbox / username / scrobble
--     account, as in the referral checks) or pairs who block each other;
--   • the Guide has 5+ restored districts and a 30-day-old account when the
--     assist is confirmed. History (backfill below) is judged against
--     today, so past help by agents who are Guides now counts.
-- Optional: rc_players.guide_optin ("happy to help") only adds the new-agent
-- questions list to that Guide's Helping Zone; earning needs no sign-up.
-- No polling: assists are written by the Home Base trigger, once.

alter table public.rc_players add column if not exists guide_optin boolean not null default false;
alter table public.rc_community_tags add column if not exists guide_n integer not null default 0;

create table if not exists public.rc_guide_assists (
  guide        text not null references public.rc_agents (agent_no) on delete cascade,
  newcomer     text not null references public.rc_agents (agent_no) on delete cascade,
  kind         text not null check (kind in ('backup', 'reconnect', 'bulletin')),
  helped_at    timestamptz not null,
  credited_at  timestamptz not null default now(),
  backfilled   boolean not null default false,
  removed_at   timestamptz,
  removed_by   text,
  primary key (guide, newcomer),
  constraint rc_guide_assists_not_self check (guide <> newcomer)
);
create index if not exists rc_guide_assists_newcomer_idx on public.rc_guide_assists (newcomer);
alter table public.rc_guide_assists enable row level security;
revoke all on public.rc_guide_assists from public, anon, authenticated;
grant select, insert, update, delete on public.rc_guide_assists to service_role;

-- Look-alike pair (the referral checks' identity signals).
create or replace function public.rc_guide_lookalike(p_a text, p_b text)
returns boolean language sql stable set search_path = public as $$
  select coalesce((
    select (public.rc_inbox(a.email) is not null and public.rc_inbox(a.email) = public.rc_inbox(b.email))
        or exists (select 1 from unnest(array[public.rc_handle_stem(a.handle), public.rc_handle_stem(a.x_handle)]) m(s)
                    where m.s is not null and m.s in (public.rc_handle_stem(b.handle), public.rc_handle_stem(b.x_handle)))
        or coalesce(nullif(lower(a.lb_username), '') = lower(b.lb_username), false)
        or coalesce(nullif(lower(a.statsfm_username), '') = lower(b.statsfm_username), false)
        or coalesce(nullif(a.musicat_public_id, '') = b.musicat_public_id, false)
      from public.rc_agents a, public.rc_agents b where a.agent_no = p_a and b.agent_no = p_b), false)
$$;

-- Every helper with meaningful Home Base help for p_newcomer in the 14 days
-- up to p_at (the restore), earliest help per helper.
create or replace function public.rc_guide_evidence(p_newcomer text, p_at timestamptz)
returns table (helper text, kind text, helped_at timestamptz)
language sql stable set search_path = public as $$
  select distinct on (e.helper) e.helper, e.kind, e.t from (
    select b.helper_agent_no helper, 'backup'::text kind, coalesce(b.completed_at, b.closed_at, b.joined_at) t
      from public.rc_backup_requests b
     where b.owner_agent_no = p_newcomer and b.district_id = 'relay-zero-hq'
       and b.status in ('complete', 'banked') and b.helper_agent_no is not null
    union all
    select p.agent_no, 'reconnect', p.streamed_at
      from public.rc_reconnect_participants q
      join public.rc_reconnect_missions m on m.id = q.mission_id and m.district_id = 'relay-zero-hq'
      join public.rc_reconnect_participants p on p.mission_id = m.id and p.agent_no <> q.agent_no and p.streamed_at is not null
     where q.agent_no = p_newcomer and q.status in ('joined', 'left')
    union all
    select r.agent_no, 'bulletin', coalesce(bp.resolved_at, r.created_at)
      from public.rc_bulletin_posts bp
      join public.rc_bulletin_replies r on r.id = bp.helpful_reply_id and r.status = 'visible' and r.hidden_at is null
     where bp.agent_no = p_newcomer
  ) e
  where e.helper is not null and e.helper <> p_newcomer and e.t is not null
    and e.t <= p_at and e.t >= p_at - interval '14 days'
  order by e.helper, e.t
$$;

-- Confirm assists for one Home Base restore. p_judge_at: when the Guide's
-- eligibility is judged (the restore; now() for the history backfill).
create or replace function public.rc_guide_credit(p_newcomer text, p_at timestamptz, p_judge_at timestamptz default null)
returns integer language plpgsql set search_path = public as $$
declare v record; n int := 0; judge timestamptz := coalesce(p_judge_at, p_at);
begin
  if p_newcomer is null or p_at is null or p_newcomer = 'AGENT000' then return 0; end if;
  for v in select * from public.rc_guide_evidence(p_newcomer, p_at) loop
    if v.helper = 'AGENT000' then continue; end if;
    if not exists (select 1 from public.rc_agents g where g.agent_no = v.helper and g.retired_at is null
                    and g.created_at <= judge - interval '30 days') then continue; end if;
    if (select count(*) from public.rc_player_districts d
         where d.agent_no = v.helper and d.status = 'restored' and coalesce(d.completed_at, judge) <= judge) < 5 then continue; end if;
    if exists (select 1 from public.rc_social_blocks s
                where (s.agent_no = v.helper and s.blocked_no = p_newcomer) or (s.agent_no = p_newcomer and s.blocked_no = v.helper)) then continue; end if;
    if public.rc_guide_lookalike(v.helper, p_newcomer) then continue; end if;
    insert into public.rc_guide_assists (guide, newcomer, kind, helped_at, credited_at, backfilled)
    values (v.helper, p_newcomer, v.kind, v.helped_at, coalesce(p_judge_at, now()), p_judge_at is not null)
    on conflict (guide, newcomer) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- The Phase 1 refresh, plus guide_n (assists not removed by an admin).
create or replace function public.rc_community_tags_refresh(p_agent text)
returns void language plpgsql set search_path = public as $$
declare b int; p int; cq int; cp int; cf int; g int;
begin
  if p_agent is null then return; end if;
  select count(*) into b from public.rc_badge_art a join public.rc_badge_catalog c on c.id = a.template_id
   where a.uploaded_by = p_agent and a.active and c.active;
  select count(distinct k) into p from (
    select public.rc_playlist_key(playlist_id, null) k from public.generated_playlists
     where agent_no = p_agent and source = 'shared' and status = 'active'
    union all
    select public.rc_playlist_key(platform, url) from public.rc_lib_maker_playlists where agent_no = p_agent
  ) x where k is not null;
  select count(*) filter (where f.status = 'qualified'), count(*) filter (where f.status = 'pending'), count(*) filter (where f.status = 'flagged')
    into cq, cp, cf
    from public.rc_referrals f join public.rc_agents a on a.agent_no = f.invitee and a.retired_at is null
   where f.inviter = p_agent;
  select count(*) into g from public.rc_guide_assists ga join public.rc_agents a on a.agent_no = ga.newcomer and a.retired_at is null
   where ga.guide = p_agent and ga.removed_at is null;
  if b + p + cq + cp + cf + g = 0 then
    delete from public.rc_community_tags where agent_no = p_agent;
  elsif exists (select 1 from public.rc_agents where agent_no = p_agent) then
    insert into public.rc_community_tags (agent_no, badge_n, playlist_n, connector_q, connector_p, connector_f, guide_n, updated_at)
    values (p_agent, b, p, cq, cp, cf, g, now())
    on conflict (agent_no) do update set badge_n = excluded.badge_n, playlist_n = excluded.playlist_n,
      connector_q = excluded.connector_q, connector_p = excluded.connector_p, connector_f = excluded.connector_f,
      guide_n = excluded.guide_n, updated_at = now();
  end if;
end $$;

drop trigger if exists rc_ct_guide_assists on public.rc_guide_assists;
create trigger rc_ct_guide_assists after insert or delete or update of removed_at on public.rc_guide_assists
  for each row execute function public.rc_ct_trg_agent_cols('guide');

-- Retiring a newcomer also changes their Guides' counts (Phase 1 handled
-- the inviter; this adds the Guides).
create or replace function public.rc_ct_trg_retired()
returns trigger language plpgsql security definer set search_path = public as $$
declare i text;
begin
  begin
    select inviter into i from public.rc_referrals where invitee = new.agent_no;
    if i is not null then perform public.rc_community_tags_refresh(i); end if;
    for i in select guide from public.rc_guide_assists where newcomer = new.agent_no loop
      perform public.rc_community_tags_refresh(i);
    end loop;
  exception when others then raise warning 'community tags retired refresh: %', sqlerrm;
  end;
  return null;
end $$;

-- Home Base restored: the Phase 1 referral step, unchanged, then the Guide
-- step. Each in its own guard so one can never block the other or the write.
create or replace function public.rc_ct_trg_home_base()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if exists (select 1 from public.rc_referrals where invitee = new.agent_no and status = 'pending') then
      perform public.rc_referral_evaluate(new.agent_no);
    end if;
  exception when others then raise warning 'referral evaluate: %', sqlerrm;
  end;
  begin
    perform public.rc_guide_credit(new.agent_no, coalesce(new.completed_at, now()));
  exception when others then raise warning 'guide credit: %', sqlerrm;
  end;
  return null;
end $$;

revoke all on function public.rc_guide_lookalike(text, text), public.rc_guide_evidence(text, timestamptz),
  public.rc_guide_credit(text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.rc_guide_lookalike(text, text), public.rc_guide_evidence(text, timestamptz),
  public.rc_guide_credit(text, timestamptz, timestamptz) to service_role;

-- History: every Home Base restore so far, Guides judged as of today.
do $$
declare v record;
begin
  for v in select agent_no, completed_at from public.rc_player_districts
            where district_id = 'relay-zero-hq' and status = 'restored' and completed_at is not null loop
    perform public.rc_guide_credit(v.agent_no, v.completed_at, now());
  end loop;
end $$;
