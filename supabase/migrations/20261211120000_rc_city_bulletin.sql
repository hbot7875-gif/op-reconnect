-- City Bulletin (Phase 3 of Agent Card · Friends · City Bulletin).
--
-- The ARMY notice board in East City, four categories:
--   team      Find teammates   (an open ReConnect team with a free seat)
--   plan      Plan ahead       (the district an agent wants to start next)
--   playlist  Playlist requests (others reply with a playlist link)
--   ask       Ask ARMY          (others reply with an answer)
--
-- Rules that matter for safety live here, in one place, so they hold however
-- a request arrives:
--   * one open post per agent per category, one open teammates post per team
--     (unique partial indexes), 4 new posts a day;
--   * every change is one transaction under a per-agent advisory lock, and
--     anything that changes a post's counts also locks that post's row, so
--     concurrent replies, asks and reports can't overshoot a cap or a count;
--   * reading is read-only: rc_bulletin_live / rc_bulletin_page /
--     rc_bulletin_thread are STABLE and filter stale posts (team full, quest
--     ended, poster gone quiet, district restored, expired) at read time. The
--     hourly rc_bulletin_cleanup job closes them for real and refreshes the
--     bell counts.
--
-- Agent numbers stay on the server. Read functions return 'no' only so the
-- edge function can resolve badge art in one batched read; it is stripped
-- before anything is sent.

-- ── Posts ───────────────────────────────────────────────────────────────
create table if not exists public.rc_bulletin_posts (
  id               uuid primary key default gen_random_uuid(),
  agent_no         text not null references public.rc_players (agent_no) on delete cascade,
  kind             text not null check (kind in ('team', 'plan', 'playlist', 'ask')),
  district_id      text,
  mission_id       uuid references public.rc_reconnect_missions (id) on delete set null,
  topic            text,
  body             text check (body is null or char_length(body) <= 200),
  status           text not null default 'open' check (status in ('open', 'resolved', 'closed', 'removed')),
  close_reason     text,
  helpful_reply_id bigint,
  interest_count   int not null default 0,
  reply_count      int not null default 0,
  report_count     int not null default 0,
  -- Monotonic count of things the poster is told about (first asks to join,
  -- replies by others). The app compares it with what it last showed on this
  -- device, so "seen" needs no write.
  event_seq        int not null default 0,
  last_event_at    timestamptz,
  hidden_at        timestamptz,          -- hidden by reports, until an admin decides
  restored_at      timestamptz,          -- admin restored it: earlier reports no longer count
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  resolved_at      timestamptz,
  closed_at        timestamptz,
  -- Plan delivery (see rc_bulletin_plan_claim): one run at a time.
  deliver_lease_until timestamptz,
  delivered_at     timestamptz,
  constraint rc_bulletin_posts_topic check (
    (kind = 'ask' and topic in ('basics', 'missions', 'streaming', 'mechanics', 'other'))
    or (kind = 'playlist' and topic in ('spotify', 'apple', 'ytmusic', 'any'))
    or (kind in ('team', 'plan') and topic is null)),
  constraint rc_bulletin_posts_district check (kind not in ('team', 'plan') or district_id is not null)
);
create unique index if not exists rc_bulletin_one_open_per_kind on public.rc_bulletin_posts (agent_no, kind) where status = 'open';
create unique index if not exists rc_bulletin_one_open_per_team on public.rc_bulletin_posts (mission_id) where kind = 'team' and status = 'open';
create index if not exists rc_bulletin_board_idx on public.rc_bulletin_posts (kind, created_at desc, id) where status in ('open', 'resolved');
create index if not exists rc_bulletin_agent_idx on public.rc_bulletin_posts (agent_no, created_at desc);
create index if not exists rc_bulletin_closed_idx on public.rc_bulletin_posts (closed_at) where status in ('closed', 'removed');

-- ── Ask to join / Count me in ─────────────────────────────────────────
-- One row per agent per post. Undo sets active = false (the row stays, so
-- ask → undo → ask can't be used to repeat a notification or dodge the daily
-- limit). outcome is set once by plan delivery and never picked again.
create table if not exists public.rc_bulletin_interest (
  post_id     uuid not null references public.rc_bulletin_posts (id) on delete cascade,
  agent_no    text not null references public.rc_players (agent_no) on delete cascade,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  outcome     text check (outcome in ('invited', 'saved', 'skipped')),
  outcome_detail text,
  outcome_at  timestamptz,
  primary key (post_id, agent_no)
);
create index if not exists rc_bulletin_interest_agent_idx on public.rc_bulletin_interest (agent_no, created_at desc);

-- ── Replies (Playlist requests, Ask ARMY). Flat: no parent reply. ──────
create table if not exists public.rc_bulletin_replies (
  id            bigint generated always as identity primary key,
  post_id       uuid not null references public.rc_bulletin_posts (id) on delete cascade,
  agent_no      text not null references public.rc_players (agent_no) on delete cascade,
  body          text check (body is null or char_length(body) <= 300),
  link_url      text check (link_url is null or char_length(link_url) <= 300),
  link_platform text check (link_platform is null or link_platform in ('spotify', 'apple', 'ytmusic', 'youtube')),
  link_name     text check (link_name is null or char_length(link_name) <= 60),
  status        text not null default 'visible' check (status in ('visible', 'removed')),
  removed_by    text check (removed_by is null or removed_by in ('author', 'poster', 'admin')),
  report_count  int not null default 0,
  hidden_at     timestamptz,
  restored_at   timestamptz,
  created_at    timestamptz not null default now(),
  constraint rc_bulletin_reply_content check (body is not null or link_url is not null)
);
create index if not exists rc_bulletin_replies_post_idx on public.rc_bulletin_replies (post_id, id);
create index if not exists rc_bulletin_replies_agent_idx on public.rc_bulletin_replies (agent_no, created_at desc);

-- ── Reports: one per agent per item ───────────────────────────────────
create table if not exists public.rc_bulletin_reports (
  item_type   text not null check (item_type in ('post', 'reply')),
  item_id     text not null,
  reporter    text not null references public.rc_players (agent_no) on delete cascade,
  reason      text not null check (reason in ('spam', 'unkind', 'wrong', 'personal', 'other')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolution  text,
  primary key (item_type, item_id, reporter)
);
create index if not exists rc_bulletin_reports_reporter_idx on public.rc_bulletin_reports (reporter, created_at desc);
create index if not exists rc_bulletin_reports_open_idx on public.rc_bulletin_reports (created_at desc) where resolved_at is null;

-- ── On the player row ─────────────────────────────────────────────────
-- bulletin_signal: [{ i: post id, k: kind, n: shown count, e: event_seq,
--   at: last event, d: district id }] for the agent's open posts that have
-- had something happen. Written only by rc_bulletin_signal_refresh; read for
-- free by the game poll (select('*')).
alter table public.rc_players add column if not exists bulletin_signal jsonb;
alter table public.rc_players add column if not exists bulletin_paused_until timestamptz;

alter table public.rc_bulletin_posts enable row level security;
alter table public.rc_bulletin_interest enable row level security;
alter table public.rc_bulletin_replies enable row level security;
alter table public.rc_bulletin_reports enable row level security;
revoke all on public.rc_bulletin_posts, public.rc_bulletin_interest, public.rc_bulletin_replies, public.rc_bulletin_reports
  from public, anon, authenticated;
grant select, insert, update, delete on public.rc_bulletin_posts, public.rc_bulletin_interest, public.rc_bulletin_replies, public.rc_bulletin_reports to service_role;

-- ── Visibility: the one definition of "shown on the board" ────────────
-- Read-only. Filters everything stale at read time; nothing here writes.
-- p_viewer null = no viewer (cleanup / checks): block filters are skipped.
create or replace function public.rc_bulletin_live(p_viewer text)
returns table (
  id uuid, agent_no text, kind text, district_id text, mission_id uuid, topic text, body text, status text,
  interest_count int, reply_count int, helpful_reply_id bigint, created_at timestamptz, expires_at timestamptz,
  resolved_at timestamptz, seats_total int, seats_joined int, sort_rank int)
-- Plain SQL, no SECURITY DEFINER or SET clause, so Postgres can inline it and
-- push a caller's "where id = …" down into it (callers are all service-role).
-- The mission is looked up per post by its id (a join here let the planner
-- rescan every mission for every post: 5x slower across all kinds).
language sql stable as $$
  select b.id, b.agent_no, b.kind, b.district_id, b.mission_id, b.topic, b.body, b.status,
         b.interest_count, b.reply_count, b.helpful_reply_id, b.created_at, b.expires_at, b.resolved_at,
         (select mm.required_agents from public.rc_reconnect_missions mm where b.kind = 'team' and mm.id = b.mission_id), j.n, case when b.status = 'resolved' then 1 else 0 end
    from public.rc_bulletin_posts b
    join public.rc_players p on p.agent_no = b.agent_no
    left join lateral (
      select count(*)::int as n from public.rc_reconnect_participants rp
       where b.kind = 'team' and rp.mission_id = b.mission_id and rp.status = 'joined') j on true
   where b.status in ('open', 'resolved')
     and b.hidden_at is null
     and ((b.status = 'open' and b.expires_at > now()) or (b.status = 'resolved' and b.resolved_at > now() - interval '3 days'))
     and (p.bulletin_paused_until is null or p.bulletin_paused_until <= now())
     and (p_viewer is null or b.agent_no = p_viewer
          or (not exists (select 1 from public.rc_social_blocks s where s.agent_no = p_viewer and s.blocked_no = b.agent_no)
              and not exists (select 1 from public.rc_social_blocks s where s.agent_no = b.agent_no and s.blocked_no = p_viewer)))
     and (case b.kind
       when 'team' then
         p.last_seen_at > now() - interval '3 days'
         and exists (select 1 from public.rc_reconnect_missions mm
                      where mm.id = b.mission_id and mm.status = 'open' and mm.expires_at > now() and j.n < mm.required_agents)
         and exists (select 1 from public.rc_reconnect_participants me
                      where me.mission_id = b.mission_id and me.agent_no = b.agent_no and me.status = 'joined')
         and exists (select 1 from public.rc_player_districts d
                      where d.agent_no = b.agent_no and d.district_id = b.district_id and d.status = 'active')
       when 'plan' then
         p.last_seen_at > now() - interval '3 days'
         and not exists (select 1 from public.rc_player_districts d
                          where d.agent_no = b.agent_no and d.district_id = b.district_id and d.status = 'restored')
       else true end);
$$;

-- Why an agent's own open post isn't on the board any more (read-only).
create or replace function public.rc_bulletin_stale_reason(p_post uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when b.status <> 'open' then b.close_reason
    when b.hidden_at is not null then 'hidden'
    when b.expires_at <= now() then 'expired'
    when b.kind = 'team' and (m.id is null or m.status <> 'open' or m.expires_at <= now()) then 'quest_ended'
    when b.kind = 'team' and (select count(*) from public.rc_reconnect_participants rp where rp.mission_id = m.id and rp.status = 'joined') >= m.required_agents then 'team_full'
    when b.kind = 'team' and not exists (select 1 from public.rc_reconnect_participants me where me.mission_id = m.id and me.agent_no = b.agent_no and me.status = 'joined') then 'left_team'
    when b.kind = 'team' and not exists (select 1 from public.rc_player_districts d where d.agent_no = b.agent_no and d.district_id = b.district_id and d.status = 'active') then 'attempt_ended'
    when b.kind = 'plan' and exists (select 1 from public.rc_player_districts d where d.agent_no = b.agent_no and d.district_id = b.district_id and d.status = 'restored') then 'district_restored'
    when b.kind in ('team', 'plan') and p.last_seen_at <= now() - interval '3 days' then 'quiet'
    when p.bulletin_paused_until > now() then 'paused'
    else null end
    from public.rc_bulletin_posts b
    join public.rc_players p on p.agent_no = b.agent_no
    left join public.rc_reconnect_missions m on m.id = b.mission_id
   where b.id = p_post;
$$;

-- Card fields for one agent as other agents may see them.
create or replace function public.rc_bulletin_who(p_no text)
returns jsonb language sql stable as $$
  select jsonb_build_object('no', p.agent_no, 'cardKey', p.card_key, 'codename', p.codename,
           'badgeId', p.equipped_badge_id, 'crop', p.avatar_crop, 'team', p.agent_no = 'AGENT000')
    from public.rc_players p where p.agent_no = p_no;
$$;

-- ── One page of the board, read-only, one round trip ──────────────────
-- p_cursor: { r: sort rank, t: created_at, i: id } of the last post shown.
create or replace function public.rc_bulletin_page(p_viewer text, p_kind text, p_cursor jsonb default null, p_limit int default 20)
returns jsonb language sql stable security definer set search_path = public as $$
  -- The page reads only its own kind ('all' mixes every kind); the tab counts read all kinds once.
  with lim as (select least(greatest(coalesce(p_limit, 20), 1), 40) as n),
  page as (
    select l.* from public.rc_bulletin_live(p_viewer) l
     where (p_kind = 'all' or l.kind = p_kind) and l.agent_no <> p_viewer
       and (p_cursor is null
            or l.sort_rank > (p_cursor->>'r')::int
            or (l.sort_rank = (p_cursor->>'r')::int
                and (l.created_at, l.id) < ((p_cursor->>'t')::timestamptz, (p_cursor->>'i')::uuid)))
     order by l.sort_rank, l.created_at desc, l.id desc
     limit (select n + 1 from lim)
  ),
  rows as (
    select pg.*, row_number() over (order by pg.sort_rank, pg.created_at desc, pg.id desc) as rn from page pg
  )
  select jsonb_build_object(
    'posts', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', r.id, 'kind', r.kind, 'districtId', r.district_id, 'topic', r.topic, 'body', r.body, 'status', r.status,
          'interestCount', r.interest_count, 'replyCount', r.reply_count, 'createdAt', r.created_at, 'resolvedAt', r.resolved_at,
          'seatsTotal', r.seats_total, 'seatsJoined', r.seats_joined, 'missionId', r.mission_id, 'rank', r.sort_rank,
          'goalId', (select mm.goal_id from public.rc_reconnect_missions mm where mm.id = r.mission_id),
          'who', public.rc_bulletin_who(r.agent_no),
          'showsDistrict', p.card_show_district is not false,
          'live', case when p.card_show_district is not false then p.card_live end,
          'posterDistrictId', case when r.kind = 'plan' and p.card_show_district is not false then pd.district_id end,
          'friend', exists (select 1 from public.rc_friends f where f.agent_no = p_viewer and f.friend_no = r.agent_no),
          'interested', coalesce(i.active, false),
          'helpful', case when r.helpful_reply_id is not null then (
              select jsonb_build_object('body', hr.body, 'linkName', hr.link_name, 'codename', hp.codename)
                from public.rc_bulletin_replies hr join public.rc_players hp on hp.agent_no = hr.agent_no
               where hr.id = r.helpful_reply_id and hr.status = 'visible' and hr.hidden_at is null) end)
        order by r.rn)
        from rows r
        join public.rc_players p on p.agent_no = r.agent_no
        left join public.rc_player_districts pd on pd.agent_no = r.agent_no and pd.status = 'active'
        left join public.rc_bulletin_interest i on i.post_id = r.id and i.agent_no = p_viewer
       where r.rn <= (select n from lim)), '[]'),
    'more', (select count(*) from rows) > (select n from lim),
    'counts', coalesce((select jsonb_object_agg(c.kind, c.n) from (
        select l.kind, count(*) as n from public.rc_bulletin_live(p_viewer) l where l.agent_no <> p_viewer and l.status = 'open' group by l.kind) c), '{}'),
    'open', coalesce((select jsonb_agg(b.kind) from public.rc_bulletin_posts b where b.agent_no = p_viewer and b.status = 'open'), '[]'),
    'mine', (
      select jsonb_build_object(
          'id', b.id, 'kind', b.kind, 'districtId', b.district_id, 'topic', b.topic, 'body', b.body, 'status', b.status,
          'interestCount', b.interest_count, 'replyCount', b.reply_count, 'eventSeq', b.event_seq,
          'createdAt', b.created_at, 'expiresAt', b.expires_at, 'resolvedAt', b.resolved_at, 'missionId', b.mission_id,
          'stale', public.rc_bulletin_stale_reason(b.id),
          'repliedAt', b.last_event_at,
          'deliveryPending', b.kind = 'plan' and b.status = 'open' and b.mission_id is not null and b.delivered_at is null,
          'faces', coalesce((select jsonb_agg(public.rc_bulletin_who(x.agent_no)) from (
              select ii.agent_no from public.rc_bulletin_interest ii where ii.post_id = b.id and ii.active
               order by ii.created_at desc limit 3) x), '[]'))
        from public.rc_bulletin_posts b
       where b.agent_no = p_viewer and b.kind = p_kind
         and (b.status = 'open' or (b.status = 'resolved' and b.resolved_at > now() - interval '3 days'))
       order by (b.status = 'open') desc, b.created_at desc limit 1));
$$;

-- ── A post and its replies, read-only ─────────────────────────────────
create or replace function public.rc_bulletin_thread(p_viewer text, p_post uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  with post as (
    select b.* from public.rc_bulletin_posts b
     where b.id = p_post and b.kind in ('playlist', 'ask')
       and (exists (select 1 from public.rc_bulletin_live(p_viewer) l where l.id = b.id)
            or (b.agent_no = p_viewer and b.status in ('open', 'resolved')))
  )
  select case when not exists (select 1 from post) then null else jsonb_build_object(
    'post', (select jsonb_build_object('id', b.id, 'kind', b.kind, 'topic', b.topic, 'body', b.body, 'status', b.status,
        'districtId', b.district_id, 'createdAt', b.created_at, 'resolvedAt', b.resolved_at, 'expiresAt', b.expires_at,
        'helpfulReplyId', b.helpful_reply_id, 'replyCount', b.reply_count, 'eventSeq', b.event_seq,
        'mine', b.agent_no = p_viewer, 'who', public.rc_bulletin_who(b.agent_no),
        'everReplied', exists (select 1 from public.rc_bulletin_replies x where x.post_id = b.id))
        from post b),
    'replies', coalesce((select jsonb_agg(jsonb_build_object(
          'id', r.id, 'body', r.body, 'linkUrl', r.link_url, 'linkPlatform', r.link_platform, 'linkName', r.link_name,
          'createdAt', r.created_at, 'mine', r.agent_no = p_viewer, 'who', public.rc_bulletin_who(r.agent_no))
        order by r.id)
        from (select r.* from public.rc_bulletin_replies r
               where r.post_id = p_post and r.status = 'visible' and r.hidden_at is null
                 and not exists (select 1 from public.rc_social_blocks s where s.agent_no = p_viewer and s.blocked_no = r.agent_no)
                 and not exists (select 1 from public.rc_social_blocks s where s.agent_no = r.agent_no and s.blocked_no = p_viewer)
               order by r.id limit 40) r), '[]'),
    'myReplies', (select count(*) from public.rc_bulletin_replies r where r.post_id = p_post and r.agent_no = p_viewer)
  ) end;
$$;

-- ── Bell counts on the poster's row ───────────────────────────────────
create or replace function public.rc_bulletin_signal_refresh(p_agent text)
returns void language sql security definer set search_path = public as $$
  update public.rc_players p set bulletin_signal = (
    select jsonb_agg(jsonb_build_object(
        'i', b.id, 'k', b.kind, 'e', b.event_seq, 'at', b.last_event_at, 'd', b.district_id,
        'n', case when b.kind = 'team' then b.interest_count else (
               select count(*) from public.rc_bulletin_replies r
                where r.post_id = b.id and r.agent_no <> b.agent_no and r.status = 'visible' and r.hidden_at is null) end)
      order by b.last_event_at desc)
      from public.rc_bulletin_posts b
     where b.agent_no = p_agent and b.status = 'open' and b.kind in ('team', 'playlist', 'ask')
       and b.event_seq > 0 and b.hidden_at is null)
   where p.agent_no = p_agent;
$$;

-- Close an agent's open post of this kind if it is no longer shown, so the
-- one-open-post index never blocks a fresh post behind a stale one.
create or replace function public.rc_bulletin_close_if_stale(p_post uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare why text;
begin
  why := public.rc_bulletin_stale_reason(p_post);
  if why is null then return false; end if;
  update public.rc_bulletin_posts set status = 'closed', close_reason = why, closed_at = now(), deliver_lease_until = null
   where id = p_post and status = 'open';
  return true;
end $$;

-- ── Create a post ─────────────────────────────────────────────────────
-- The edge function has already checked what only it can (3-day activity,
-- an open team with a free seat, a startable district, the text filter).
create or replace function public.rc_bulletin_post(p_agent text, p_kind text, p_district text, p_mission uuid, p_topic text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  existing uuid; new_id uuid; ttl interval;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  if exists (select 1 from public.rc_players where agent_no = p_agent and bulletin_paused_until > now()) then
    return jsonb_build_object('ok', false, 'error', 'paused');
  end if;
  select id into existing from public.rc_bulletin_posts where agent_no = p_agent and kind = p_kind and status = 'open';
  if existing is not null and not public.rc_bulletin_close_if_stale(existing) then
    return jsonb_build_object('ok', false, 'error', 'already_posted');
  end if;
  if (select count(*) from public.rc_bulletin_posts where agent_no = p_agent and created_at > now() - interval '1 day') >= 4 then
    return jsonb_build_object('ok', false, 'error', 'too_many_today');
  end if;
  if p_kind = 'team' then
    -- Another teammate's open post for this team: stale ones give way.
    select id into existing from public.rc_bulletin_posts where mission_id = p_mission and kind = 'team' and status = 'open';
    if existing is not null and not public.rc_bulletin_close_if_stale(existing) then
      return jsonb_build_object('ok', false, 'error', 'team_already_posted');
    end if;
  end if;
  ttl := case p_kind when 'team' then interval '3 days' else interval '7 days' end;
  insert into public.rc_bulletin_posts (agent_no, kind, district_id, mission_id, topic, body, expires_at)
  values (p_agent, p_kind, p_district, case when p_kind = 'team' then p_mission end, p_topic, nullif(p_body, ''), now() + ttl)
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', case when p_kind = 'team' then 'team_already_posted' else 'already_posted' end);
end $$;

-- Change the message (team, plan: any time) or the question / request and
-- its topic (ask, playlist: until the first reply).
create or replace function public.rc_bulletin_edit(p_agent text, p_post uuid, p_topic text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.rc_bulletin_posts;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  select * into b from public.rc_bulletin_posts where id = p_post for update;
  if b.id is null or b.agent_no <> p_agent or b.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.kind in ('ask', 'playlist') then
    if exists (select 1 from public.rc_bulletin_replies where post_id = p_post) then
      return jsonb_build_object('ok', false, 'error', 'has_replies');
    end if;
    if p_body is null or p_body = '' then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
    update public.rc_bulletin_posts set body = p_body, topic = coalesce(p_topic, topic) where id = p_post;
  else
    update public.rc_bulletin_posts set body = nullif(p_body, '') where id = p_post;
  end if;
  return jsonb_build_object('ok', true);
exception when check_violation then
  return jsonb_build_object('ok', false, 'error', 'bad_topic');
end $$;

-- Remove your own post. Invites already sent stay (as with manual invites).
create or replace function public.rc_bulletin_remove(p_agent text, p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  update public.rc_bulletin_posts set status = 'removed', close_reason = 'removed', closed_at = now(), deliver_lease_until = null
   where id = p_post and agent_no = p_agent and status in ('open', 'resolved');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public.rc_bulletin_signal_refresh(p_agent);
  return jsonb_build_object('ok', true);
end $$;

-- ── Ask to join (team) / Count me in (plan), with undo ────────────────
-- The edge function has already checked that the agent could join that team
-- (team) or isn't done with that district (plan).
create or replace function public.rc_bulletin_interest_set(p_agent text, p_post uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.rc_bulletin_posts; cur public.rc_bulletin_interest; first_time boolean := false;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  select * into b from public.rc_bulletin_posts where id = p_post for update;
  if b.id is null or b.kind not in ('team', 'plan') then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.agent_no = p_agent then return jsonb_build_object('ok', false, 'error', 'own_post'); end if;
  select * into cur from public.rc_bulletin_interest where post_id = p_post and agent_no = p_agent;
  if not p_on then
    if cur.active then
      update public.rc_bulletin_interest set active = false, updated_at = now() where post_id = p_post and agent_no = p_agent;
      update public.rc_bulletin_posts set interest_count = greatest(0, interest_count - 1) where id = p_post;
      if b.kind = 'team' then perform public.rc_bulletin_signal_refresh(b.agent_no); end if;
    end if;
    return jsonb_build_object('ok', true, 'on', false);
  end if;
  if cur.active then return jsonb_build_object('ok', true, 'on', true); end if;
  if not exists (select 1 from public.rc_bulletin_live(p_agent) l where l.id = p_post and l.status = 'open') then
    return jsonb_build_object('ok', false, 'error', 'post_closed');
  end if;
  if b.kind = 'team' and cur.post_id is null
     and (select count(*) from public.rc_bulletin_interest i join public.rc_bulletin_posts pp on pp.id = i.post_id
           where i.agent_no = p_agent and pp.kind = 'team' and i.created_at > now() - interval '1 day') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_asks');
  end if;
  if b.kind = 'plan' and (select count(*) from public.rc_bulletin_interest i join public.rc_bulletin_posts pp on pp.id = i.post_id
           where i.agent_no = p_agent and i.active and pp.kind = 'plan' and pp.status = 'open') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'too_many_plans');
  end if;
  if cur.post_id is null then
    insert into public.rc_bulletin_interest (post_id, agent_no) values (p_post, p_agent);
    first_time := true;
  else
    update public.rc_bulletin_interest set active = true, updated_at = now() where post_id = p_post and agent_no = p_agent;
  end if;
  update public.rc_bulletin_posts set interest_count = interest_count + 1,
    event_seq = event_seq + case when first_time and b.kind = 'team' then 1 else 0 end,
    last_event_at = case when first_time and b.kind = 'team' then now() else last_event_at end
   where id = p_post;
  if b.kind = 'team' then perform public.rc_bulletin_signal_refresh(b.agent_no); end if;
  return jsonb_build_object('ok', true, 'on', true);
end $$;

-- ── Replies ───────────────────────────────────────────────────────────
-- Caps: 3 per agent per post (the poster: 10), 30 per post, 40 a day per
-- agent. All under the replier's lock and the post's row lock, so any number
-- of agents replying at once can't push a post or an agent past a cap.
create or replace function public.rc_bulletin_reply(p_agent text, p_post uuid, p_body text, p_link_url text, p_link_platform text, p_link_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.rc_bulletin_posts; new_id bigint; mine int;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  if exists (select 1 from public.rc_players where agent_no = p_agent and bulletin_paused_until > now()) then
    return jsonb_build_object('ok', false, 'error', 'paused');
  end if;
  select * into b from public.rc_bulletin_posts where id = p_post for update;
  if b.id is null or b.kind not in ('playlist', 'ask') then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'closed_for_replies'); end if;
  if not exists (select 1 from public.rc_bulletin_live(p_agent) l where l.id = p_post) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if b.kind = 'playlist' and b.agent_no <> p_agent and p_link_url is null then
    return jsonb_build_object('ok', false, 'error', 'link_required');
  end if;
  if b.kind = 'ask' and p_link_url is not null then return jsonb_build_object('ok', false, 'error', 'no_links'); end if;
  if (select count(*) from public.rc_bulletin_replies where post_id = p_post) >= 30 then
    return jsonb_build_object('ok', false, 'error', 'replies_full');
  end if;
  select count(*) into mine from public.rc_bulletin_replies where post_id = p_post and agent_no = p_agent;
  if mine >= (case when b.agent_no = p_agent then 10 else 3 end) then
    return jsonb_build_object('ok', false, 'error', 'reply_limit');
  end if;
  if (select count(*) from public.rc_bulletin_replies where agent_no = p_agent and created_at > now() - interval '1 day') >= 40 then
    return jsonb_build_object('ok', false, 'error', 'too_many_today');
  end if;
  insert into public.rc_bulletin_replies (post_id, agent_no, body, link_url, link_platform, link_name)
  values (p_post, p_agent, nullif(p_body, ''), p_link_url, p_link_platform, nullif(p_link_name, ''))
  returning id into new_id;
  update public.rc_bulletin_posts set reply_count = reply_count + 1,
    event_seq = event_seq + case when b.agent_no <> p_agent then 1 else 0 end,
    last_event_at = case when b.agent_no <> p_agent then now() else last_event_at end
   where id = p_post;
  if b.agent_no <> p_agent then perform public.rc_bulletin_signal_refresh(b.agent_no); end if;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

-- The reply's author, or the post's owner, removes a reply.
create or replace function public.rc_bulletin_reply_remove(p_agent text, p_reply bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.rc_bulletin_replies; b public.rc_bulletin_posts;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  select * into r from public.rc_bulletin_replies where id = p_reply;
  if r.id is null or r.status <> 'visible' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into b from public.rc_bulletin_posts where id = r.post_id for update;
  if r.agent_no <> p_agent and b.agent_no <> p_agent then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update public.rc_bulletin_replies set status = 'removed', removed_by = case when r.agent_no = p_agent then 'author' else 'poster' end
   where id = p_reply and status = 'visible';
  update public.rc_bulletin_posts set reply_count = greatest(0, reply_count - 1),
    helpful_reply_id = case when helpful_reply_id = p_reply then null else helpful_reply_id end
   where id = b.id;
  perform public.rc_bulletin_signal_refresh(b.agent_no);
  return jsonb_build_object('ok', true);
end $$;

-- Mark resolved, optionally naming the reply that helped (someone else's).
create or replace function public.rc_bulletin_resolve(p_agent text, p_post uuid, p_helpful bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.rc_bulletin_posts;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  select * into b from public.rc_bulletin_posts where id = p_post for update;
  if b.id is null or b.agent_no <> p_agent or b.kind not in ('playlist', 'ask') then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status = 'resolved' then return jsonb_build_object('ok', true); end if;
  if b.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_helpful is not null and not exists (
      select 1 from public.rc_bulletin_replies r where r.id = p_helpful and r.post_id = p_post
         and r.agent_no <> p_agent and r.status = 'visible' and r.hidden_at is null) then
    return jsonb_build_object('ok', false, 'error', 'bad_reply');
  end if;
  update public.rc_bulletin_posts set status = 'resolved', resolved_at = now(), helpful_reply_id = p_helpful where id = p_post;
  perform public.rc_bulletin_signal_refresh(p_agent);
  return jsonb_build_object('ok', true);
end $$;

-- ── Reports ───────────────────────────────────────────────────────────
-- One per agent per item, 10 a day. An item is hidden once three different
-- agents whose accounts are at least 3 days old have an open report on it
-- (since any admin restore). The answer is the same whatever happens, so
-- the threshold can't be probed.
create or replace function public.rc_bulletin_report(p_agent text, p_type text, p_id text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  owner text; restored timestamptz; hidden timestamptz; post uuid; reply bigint; inserted int; n int;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || p_agent, 0));
  if p_type = 'post' then
    begin post := p_id::uuid; exception when others then return jsonb_build_object('ok', false, 'error', 'not_found'); end;
    select agent_no, restored_at, hidden_at into owner, restored, hidden from public.rc_bulletin_posts where id = post for update;
  elsif p_type = 'reply' then
    begin reply := p_id::bigint; exception when others then return jsonb_build_object('ok', false, 'error', 'not_found'); end;
    select agent_no, restored_at, hidden_at into owner, restored, hidden from public.rc_bulletin_replies where id = reply for update;
  else
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if owner is null or owner = p_agent then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if (select count(*) from public.rc_bulletin_reports where reporter = p_agent and created_at > now() - interval '1 day') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_reports');
  end if;
  insert into public.rc_bulletin_reports (item_type, item_id, reporter, reason) values (p_type, p_id, p_agent, p_reason)
  on conflict do nothing;
  get diagnostics inserted = row_count;
  if inserted = 0 then return jsonb_build_object('ok', true); end if;
  if p_type = 'post' then update public.rc_bulletin_posts set report_count = report_count + 1 where id = post;
  else update public.rc_bulletin_replies set report_count = report_count + 1 where id = reply; end if;
  if hidden is null then
    select count(*) into n from public.rc_bulletin_reports rr join public.rc_players rp on rp.agent_no = rr.reporter
     where rr.item_type = p_type and rr.item_id = p_id and rr.resolved_at is null
       and rr.created_at > coalesce(restored, '-infinity'::timestamptz)
       and rp.joined_at < now() - interval '3 days';
    if n >= 3 then
      if p_type = 'post' then
        update public.rc_bulletin_posts set hidden_at = now(), deliver_lease_until = null where id = post;
      else
        update public.rc_bulletin_replies set hidden_at = now() where id = reply;
        select post_id into post from public.rc_bulletin_replies where id = reply;
        update public.rc_bulletin_posts set reply_count = greatest(0, reply_count - 1) where id = post;
      end if;
      -- The bell belongs to the post's owner either way.
      perform public.rc_bulletin_signal_refresh((select agent_no from public.rc_bulletin_posts where id = post));
      insert into public.rc_social_audit (actor, action, target_no, detail)
      values ('system', 'bulletin_auto_hidden', owner, jsonb_build_object('type', p_type, 'id', p_id, 'reporters', n));
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Blocking ends interest between the two agents in each other's posts.
-- Both agents' Bulletin locks are taken first, in a fixed order (the same
-- lock Ask to join holds for its whole run), then the posts. So an ask in
-- flight when the block lands either finished first and is switched off
-- here, or starts after the block is saved and sees it.
create or replace function public.rc_bulletin_on_block() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid; owner text;
begin
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || least(new.agent_no, new.blocked_no), 0));
  perform pg_advisory_xact_lock(hashtextextended('blt:a:' || greatest(new.agent_no, new.blocked_no), 0));
  for pid, owner in
    select b.id, b.agent_no from public.rc_bulletin_posts b
     where b.status = 'open' and b.kind in ('team', 'plan') and b.agent_no in (new.agent_no, new.blocked_no)
     order by b.id for update
  loop
    update public.rc_bulletin_interest set active = false, updated_at = now()
     where post_id = pid and active and agent_no in (new.agent_no, new.blocked_no) and agent_no <> owner;
    if found then
      update public.rc_bulletin_posts set interest_count = (select count(*) from public.rc_bulletin_interest where post_id = pid and active) where id = pid;
      perform public.rc_bulletin_signal_refresh(owner);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists rc_bulletin_on_block on public.rc_social_blocks;
create trigger rc_bulletin_on_block after insert on public.rc_social_blocks for each row execute function public.rc_bulletin_on_block();

-- ── Plan delivery: retry-safe and one run at a time ───────────────────
-- Claim: the planner's open plan for this district gets the new team and a
-- 90-second lease. Returns the interested agents not processed yet (in the
-- order they counted in), or claimed = false when another run holds the
-- lease or there is nothing to deliver.
create or replace function public.rc_bulletin_plan_claim(p_agent text, p_district text, p_mission uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.rc_bulletin_posts;
begin
  select * into b from public.rc_bulletin_posts
   where agent_no = p_agent and kind = 'plan' and status = 'open' and district_id = p_district and hidden_at is null
   for update skip locked;
  if b.id is null then return jsonb_build_object('claimed', false); end if;
  if b.mission_id is not null and b.mission_id <> p_mission then return jsonb_build_object('claimed', false); end if;
  if b.deliver_lease_until > now() then return jsonb_build_object('claimed', false, 'busy', true); end if;
  update public.rc_bulletin_posts set mission_id = p_mission, deliver_lease_until = now() + interval '90 seconds' where id = b.id;
  return jsonb_build_object('claimed', true, 'postId', b.id, 'interests', coalesce((
    select jsonb_agg(jsonb_build_object('no', i.agent_no, 'cardKey', p.card_key) order by i.created_at, i.agent_no)
      from public.rc_bulletin_interest i join public.rc_players p on p.agent_no = i.agent_no
     where i.post_id = b.id and i.active and i.outcome is null), '[]'));
end $$;

-- Record one agent's outcome, once. false = the post is no longer open (stop)
-- or the row was already processed (skip).
create or replace function public.rc_bulletin_plan_mark(p_post uuid, p_target text, p_outcome text, p_detail text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.rc_bulletin_posts where id = p_post and status = 'open' and kind = 'plan') then return false; end if;
  update public.rc_bulletin_interest set outcome = p_outcome, outcome_detail = p_detail, outcome_at = now()
   where post_id = p_post and agent_no = p_target and outcome is null;
  return found;
end $$;

-- Finish: when everyone active has an outcome, the plan becomes a teammates
-- post if seats remain (and no other teammates post blocks it), otherwise it
-- closes. Unfinished (someone still unprocessed) just releases the lease so a
-- later run resumes.
create or replace function public.rc_bulletin_plan_finish(p_post uuid, p_seats_left int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.rc_bulletin_posts;
begin
  select * into b from public.rc_bulletin_posts where id = p_post for update;
  if b.id is null or b.status <> 'open' or b.kind <> 'plan' then return jsonb_build_object('ok', true, 'state', 'gone'); end if;
  if exists (select 1 from public.rc_bulletin_interest where post_id = p_post and active and outcome is null) then
    update public.rc_bulletin_posts set deliver_lease_until = null where id = p_post;
    return jsonb_build_object('ok', true, 'state', 'partial');
  end if;
  if coalesce(p_seats_left, 0) > 0
     and not exists (select 1 from public.rc_bulletin_posts where agent_no = b.agent_no and kind = 'team' and status = 'open')
     and not exists (select 1 from public.rc_bulletin_posts where mission_id = b.mission_id and kind = 'team' and status = 'open') then
    update public.rc_bulletin_posts set kind = 'team', delivered_at = now(), deliver_lease_until = null,
      expires_at = now() + interval '3 days' where id = p_post;
    return jsonb_build_object('ok', true, 'state', 'team');
  end if;
  update public.rc_bulletin_posts set status = 'closed', close_reason = 'team_opened', delivered_at = now(),
    deliver_lease_until = null, closed_at = now() where id = p_post;
  return jsonb_build_object('ok', true, 'state', 'closed');
exception when unique_violation then
  update public.rc_bulletin_posts set status = 'closed', close_reason = 'team_opened', delivered_at = now(),
    deliver_lease_until = null, closed_at = now() where id = p_post;
  return jsonb_build_object('ok', true, 'state', 'closed');
end $$;

-- ── Hourly cleanup: close what reads already hide, refresh bells, delete ─
create or replace function public.rc_bulletin_cleanup()
returns jsonb language plpgsql security definer set search_path = public as $$
declare closed int := 0; deleted int := 0; resolved_out int := 0; agents text[];
begin
  with stale as (
    select b.id, b.agent_no, public.rc_bulletin_stale_reason(b.id) as why
      from public.rc_bulletin_posts b where b.status = 'open'
  ), upd as (
    update public.rc_bulletin_posts b set status = 'closed', close_reason = s.why, closed_at = now(), deliver_lease_until = null
      from stale s
     where b.id = s.id and s.why is not null and s.why not in ('hidden', 'paused')
       -- An interrupted plan delivery is never closed under it.
       and not (b.kind = 'plan' and b.mission_id is not null and b.delivered_at is null)
    returning b.agent_no)
  select count(*), array_agg(distinct agent_no) into closed, agents from upd;
  with r as (
    update public.rc_bulletin_posts set status = 'closed', close_reason = 'resolved', closed_at = now()
     where status = 'resolved' and resolved_at <= now() - interval '3 days' returning 1)
  select count(*) into resolved_out from r;
  with d as (delete from public.rc_bulletin_posts where status in ('closed', 'removed') and closed_at < now() - interval '30 days' returning 1)
  select count(*) into deleted from d;
  delete from public.rc_bulletin_reports where created_at < now() - interval '60 days' and resolved_at is not null;
  if agents is not null then perform public.rc_bulletin_signal_refresh(a) from unnest(agents) a; end if;
  return jsonb_build_object('closed', closed, 'resolvedOut', resolved_out, 'deleted', deleted);
end $$;

revoke all on function public.rc_bulletin_live(text), public.rc_bulletin_stale_reason(uuid), public.rc_bulletin_who(text),
  public.rc_bulletin_page(text, text, jsonb, int), public.rc_bulletin_thread(text, uuid), public.rc_bulletin_signal_refresh(text),
  public.rc_bulletin_close_if_stale(uuid), public.rc_bulletin_post(text, text, text, uuid, text, text), public.rc_bulletin_edit(text, uuid, text, text),
  public.rc_bulletin_remove(text, uuid), public.rc_bulletin_interest_set(text, uuid, boolean),
  public.rc_bulletin_reply(text, uuid, text, text, text, text), public.rc_bulletin_reply_remove(text, bigint),
  public.rc_bulletin_resolve(text, uuid, bigint), public.rc_bulletin_report(text, text, text, text), public.rc_bulletin_on_block(),
  public.rc_bulletin_plan_claim(text, text, uuid), public.rc_bulletin_plan_mark(uuid, text, text, text), public.rc_bulletin_plan_finish(uuid, int),
  public.rc_bulletin_cleanup() from public, anon, authenticated;
grant execute on function public.rc_bulletin_live(text), public.rc_bulletin_stale_reason(uuid), public.rc_bulletin_who(text),
  public.rc_bulletin_page(text, text, jsonb, int), public.rc_bulletin_thread(text, uuid), public.rc_bulletin_signal_refresh(text),
  public.rc_bulletin_close_if_stale(uuid), public.rc_bulletin_post(text, text, text, uuid, text, text), public.rc_bulletin_edit(text, uuid, text, text),
  public.rc_bulletin_remove(text, uuid), public.rc_bulletin_interest_set(text, uuid, boolean),
  public.rc_bulletin_reply(text, uuid, text, text, text, text), public.rc_bulletin_reply_remove(text, bigint),
  public.rc_bulletin_resolve(text, uuid, bigint), public.rc_bulletin_report(text, text, text, text),
  public.rc_bulletin_plan_claim(text, text, uuid), public.rc_bulletin_plan_mark(uuid, text, text, text), public.rc_bulletin_plan_finish(uuid, int),
  public.rc_bulletin_cleanup() to service_role;

-- Hourly, at :17 (away from the other jobs' minutes). Only this job is
-- added; existing jobs are untouched.
select cron.unschedule('rc-bulletin-cleanup') where exists (select 1 from cron.job where jobname = 'rc-bulletin-cleanup');
select cron.schedule('rc-bulletin-cleanup', '17 * * * *', $$select public.rc_bulletin_cleanup()$$);
