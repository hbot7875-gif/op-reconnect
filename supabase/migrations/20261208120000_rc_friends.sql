-- Friends (Phase 2 of Agent Card · Friends · City Bulletin).
--
-- Mutual friendships between agents, made from the Agent Card. Everything
-- that changes friendship state is one SQL function, so the rules (blocks,
-- limits, cooldowns, mutual acceptance) hold however a request arrives and
-- two agents tapping at the same moment can't create a half-friendship.
--
-- The bell needs no new query: each agent's own counts ride on their player
-- row (friend_signal), which the game poll already selects with select('*').
-- Only the agent's own row is ever read for it; other agents' rows are
-- written only by these functions.
--
-- Agent numbers stay on the server. Clients name the other agent by card key.

-- ── Friendships: two rows per pair (one per side) ─────────────────────
-- "My friends" is then a primary-key range scan (agent_no = me), with no OR
-- or second index. Both rows are written and deleted together, only inside
-- the functions below.
create table if not exists public.rc_friends (
  agent_no   text not null references public.rc_players (agent_no) on delete cascade,
  friend_no  text not null references public.rc_players (agent_no) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (agent_no, friend_no),
  constraint rc_friends_not_self check (agent_no <> friend_no)
);

-- ── Requests: one row per direction, kept after a decline/cancel ────────
-- status pending | declined | cancelled. The row stays so a declined or
-- cancelled request can't be re-sent for 7 days (anti-spam). A decline is
-- silent: the sender keeps seeing it as Pending for those 7 days, then it
-- drops out of their Sent list and they may ask again. Accepting deletes the
-- row (the friendship replaces it).
create table if not exists public.rc_friend_requests (
  from_no    text not null references public.rc_players (agent_no) on delete cascade,
  to_no      text not null references public.rc_players (agent_no) on delete cascade,
  status     text not null default 'pending' check (status in ('pending', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (from_no, to_no),
  constraint rc_friend_requests_not_self check (from_no <> to_no)
);
-- Received (pending) list and count, newest first.
create index if not exists rc_friend_requests_to_idx on public.rc_friend_requests (to_no, created_at desc) where status = 'pending';
-- Daily send limit: requests this agent sent in the last 24 h (any status).
create index if not exists rc_friend_requests_sent_idx on public.rc_friend_requests (from_no, created_at desc);

-- ── The bell counter on the player row ─────────────────────────────────
-- { f: friends, r: pending received, rAt: newest received, s: shown as sent
--   (pending + silently declined in the last 7 days),
--   acc: [{ k: card_key, c: codename, at }] up to 5 accepts in 7 days }.
-- The app compares rAt / acc[].at with what it last showed (stored on the
-- device, like ARMY Connect), so there is no "mark seen" write.
alter table public.rc_players add column if not exists friend_signal jsonb;

alter table public.rc_friends enable row level security;
alter table public.rc_friend_requests enable row level security;
revoke all on public.rc_friends, public.rc_friend_requests from public, anon, authenticated;
grant select on public.rc_friends, public.rc_friend_requests to service_role;

-- Recount one agent's signal from the tables (never drifts, a few index reads).
create or replace function public.rc_friend_signal_refresh(p_agent text, p_accept jsonb default null)
returns void language sql security definer set search_path = public as $$
  update public.rc_players p set friend_signal = jsonb_build_object(
      'f',   (select count(*) from public.rc_friends where agent_no = p_agent),
      'r',   (select count(*) from public.rc_friend_requests where to_no = p_agent and status = 'pending'),
      'rAt', (select max(created_at) from public.rc_friend_requests where to_no = p_agent and status = 'pending'),
      's',   (select count(*) from public.rc_friend_requests where from_no = p_agent
                and (status = 'pending' or (status = 'declined' and updated_at > now() - interval '7 days'))),
      'acc', coalesce((
        select jsonb_agg(e order by e->>'at' desc) from (
          select e from jsonb_array_elements(case when p_accept is null then coalesce(p.friend_signal->'acc', '[]') else coalesce(p.friend_signal->'acc', '[]') || jsonb_build_array(p_accept) end) e
           where (e->>'at')::timestamptz > now() - interval '7 days'
           order by e->>'at' desc limit 5) x), '[]'))
   where p.agent_no = p_agent;
$$;

-- Both agents' counts after a change between them. Their player rows are
-- locked first (always in agent-number order, so two changes can't wait on
-- each other), and only then recounted: the recount's fresh snapshot then
-- includes any other change to either agent that committed while we waited,
-- so concurrent changes on different pairs never leave a stale count.
-- NO KEY UPDATE does not conflict with the key-share locks rc_friends' own
-- foreign keys take.
create or replace function public.rc_friend_signal_pair(p_a text, p_b text, p_accept_for text default null, p_accept jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.rc_players where agent_no in (p_a, p_b) order by agent_no for no key update;
  perform public.rc_friend_signal_refresh(p_a, case when p_accept_for = p_a then p_accept end);
  perform public.rc_friend_signal_refresh(p_b, case when p_accept_for = p_b then p_accept end);
end $$;

-- One entry point for every friendship change. p_action:
--   request | accept | decline | cancel | remove
-- Returns { ok, state, error } where state is the caller's new relation:
--   none | sent | received | friends.
-- Limits: 300 friends, 50 pending sent, 20 requests per 24 h, 7-day resend
-- cooldown after a decline or cancel. A request to someone who already
-- requested you accepts theirs (mutual by definition).
create or replace function public.rc_friend_action(p_me text, p_other text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a text := least(p_me, p_other); b text := greatest(p_me, p_other);
  mine public.rc_friend_requests; theirs public.rc_friend_requests;
  me_key uuid; me_name text; other_key uuid; other_name text;
begin
  if p_me = p_other then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  -- Serialise the pair (both directions take the same lock) for the whole call.
  perform pg_advisory_xact_lock(hashtextextended(a || '|' || b, 0));
  if exists (select 1 from public.rc_social_blocks where (agent_no = p_me and blocked_no = p_other) or (agent_no = p_other and blocked_no = p_me)) then
    return jsonb_build_object('ok', false, 'error', 'not_available');
  end if;
  select * into mine from public.rc_friend_requests where from_no = p_me and to_no = p_other;
  select * into theirs from public.rc_friend_requests where from_no = p_other and to_no = p_me;

  if p_action = 'request' then
    if exists (select 1 from public.rc_friends where agent_no = p_me and friend_no = p_other) then
      return jsonb_build_object('ok', true, 'state', 'friends');
    end if;
    if theirs.status = 'pending' then p_action := 'accept';  -- they asked first: that's mutual
    else
      if mine.status = 'pending' then return jsonb_build_object('ok', true, 'state', 'sent'); end if;
      if mine.status = 'declined' and mine.updated_at > now() - interval '7 days' then
        return jsonb_build_object('ok', true, 'state', 'sent');  -- silent decline: still looks sent, sends nothing
      end if;
      if mine.status = 'cancelled' and mine.updated_at > now() - interval '7 days' then
        return jsonb_build_object('ok', false, 'state', 'none', 'error', 'resend_later');
      end if;
      if (select count(*) from public.rc_friends where agent_no = p_me) >= 300 then return jsonb_build_object('ok', false, 'error', 'too_many_friends'); end if;
      if (select count(*) from public.rc_friends where agent_no = p_other) >= 300 then return jsonb_build_object('ok', false, 'error', 'their_list_full'); end if;
      if (select count(*) from public.rc_friend_requests where from_no = p_me and status = 'pending') >= 50 then return jsonb_build_object('ok', false, 'error', 'too_many_pending'); end if;
      if (select count(*) from public.rc_friend_requests where from_no = p_me and created_at > now() - interval '1 day') >= 20 then return jsonb_build_object('ok', false, 'error', 'too_many_today'); end if;
      insert into public.rc_friend_requests (from_no, to_no) values (p_me, p_other)
        on conflict (from_no, to_no) do update set status = 'pending', created_at = now(), updated_at = now();
      perform public.rc_friend_signal_pair(p_me, p_other);
      return jsonb_build_object('ok', true, 'state', 'sent');
    end if;
  end if;

  if p_action = 'accept' then
    if coalesce(theirs.status, '') <> 'pending' then return jsonb_build_object('ok', false, 'error', 'no_request'); end if;
    if (select count(*) from public.rc_friends where agent_no = p_me) >= 300 then return jsonb_build_object('ok', false, 'error', 'too_many_friends'); end if;
    if (select count(*) from public.rc_friends where agent_no = p_other) >= 300 then return jsonb_build_object('ok', false, 'error', 'their_list_full'); end if;
    insert into public.rc_friends (agent_no, friend_no) values (p_me, p_other), (p_other, p_me) on conflict do nothing;
    delete from public.rc_friend_requests where (from_no = p_me and to_no = p_other) or (from_no = p_other and to_no = p_me);
    select card_key, codename into me_key, me_name from public.rc_players where agent_no = p_me;
    perform public.rc_friend_signal_pair(p_me, p_other, p_other, jsonb_build_object('k', me_key, 'c', me_name, 'at', now()));
    return jsonb_build_object('ok', true, 'state', 'friends');
  elsif p_action = 'decline' then
    update public.rc_friend_requests set status = 'declined', updated_at = now() where from_no = p_other and to_no = p_me and status = 'pending';
  elsif p_action = 'cancel' then
    update public.rc_friend_requests set status = 'cancelled', updated_at = now() where from_no = p_me and to_no = p_other and status = 'pending';
  elsif p_action = 'remove' then
    delete from public.rc_friends where (agent_no = p_me and friend_no = p_other) or (agent_no = p_other and friend_no = p_me);
  else
    return jsonb_build_object('ok', false, 'error', 'bad_action');
  end if;
  perform public.rc_friend_signal_pair(p_me, p_other);
  return jsonb_build_object('ok', true, 'state', 'none');
end $$;

-- A block ends the friendship and every request between the two, both ways,
-- however the block is made. Future requests are refused by rc_friend_action.
create or replace function public.rc_friends_on_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- The same pair lock rc_friend_action takes, so a block and a request (or
  -- accept) landing at once never leave a request or friendship behind.
  perform pg_advisory_xact_lock(hashtextextended(least(new.agent_no, new.blocked_no) || '|' || greatest(new.agent_no, new.blocked_no), 0));
  delete from public.rc_friends where (agent_no = new.agent_no and friend_no = new.blocked_no) or (agent_no = new.blocked_no and friend_no = new.agent_no);
  delete from public.rc_friend_requests where (from_no = new.agent_no and to_no = new.blocked_no) or (from_no = new.blocked_no and to_no = new.agent_no);
  perform public.rc_friend_signal_pair(new.agent_no, new.blocked_no);
  return new;
end $$;
drop trigger if exists rc_friends_on_block on public.rc_social_blocks;
create trigger rc_friends_on_block after insert on public.rc_social_blocks for each row execute function public.rc_friends_on_block();

-- Friends, one page at a time: most recently active first (last_seen_at,
-- then agent number so pages never overlap or skip). Codename, card key,
-- photo badge + framing, the district only when the friend shows it, and
-- their card snapshot. 'no' is used by the edge function to resolve badge
-- art in one batched read and is stripped before anything is sent.
create or replace function public.rc_friends_page(p_me text, p_offset int default 0, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = public as $$
  with fr as (
    select p.agent_no, p.codename, p.card_key, p.equipped_badge_id, p.avatar_crop, p.card_live, p.card_show_district, p.last_seen_at
      from public.rc_friends f join public.rc_players p on p.agent_no = f.friend_no
     where f.agent_no = p_me
     order by p.last_seen_at desc nulls last, p.agent_no
     offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 50)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'no', fr.agent_no, 'cardKey', fr.card_key, 'codename', fr.codename, 'badgeId', fr.equipped_badge_id, 'crop', fr.avatar_crop,
      'districtId', case when fr.card_show_district is not false then d.district_id end,
      'hidden', fr.card_show_district is false,
      'live', case when fr.card_show_district is not false then fr.card_live end)
      order by fr.last_seen_at desc nulls last, fr.agent_no), '[]')
    from fr left join public.rc_player_districts d on d.agent_no = fr.agent_no and d.status = 'active';
$$;

-- Later batches by card key, in the order the section was opened with
-- (rc_friends_view's 'order'): friends who open the app meanwhile don't
-- move, so nobody is skipped or repeated. Only the caller's own friends
-- come back, at most 50 at a time.
create or replace function public.rc_friends_by_keys(p_me text, p_keys uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  with k as (select key, ord from unnest(p_keys[1:50]) with ordinality as u(key, ord)),
  fr as (
    select k.ord, p.agent_no, p.codename, p.card_key, p.equipped_badge_id, p.avatar_crop, p.card_live, p.card_show_district
      from k join public.rc_players p on p.card_key = k.key
      join public.rc_friends f on f.agent_no = p_me and f.friend_no = p.agent_no
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'no', fr.agent_no, 'cardKey', fr.card_key, 'codename', fr.codename, 'badgeId', fr.equipped_badge_id, 'crop', fr.avatar_crop,
      'districtId', case when fr.card_show_district is not false then d.district_id end,
      'hidden', fr.card_show_district is false,
      'live', case when fr.card_show_district is not false then fr.card_live end)
      order by fr.ord), '[]')
    from fr left join public.rc_player_districts d on d.agent_no = fr.agent_no and d.status = 'active';
$$;

-- The Friends section's first load in one round trip: the first page of
-- friends, every pending request to me, what I sent (pending, plus silent
-- declines for 7 days, shown as Pending), and the true counts.
create or replace function public.rc_friends_view(p_me text, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'friends', public.rc_friends_page(p_me, 0, p_limit),
    'total', (select count(*) from public.rc_friends where agent_no = p_me),
    -- Everyone after the first page, in today's order, as card keys (at most
    -- 300 friends): later batches load by these keys (rc_friends_by_keys).
    'order', coalesce((select jsonb_agg(o.card_key order by o.rn) from (
        select p.card_key, row_number() over (order by p.last_seen_at desc nulls last, p.agent_no) rn
          from public.rc_friends f join public.rc_players p on p.agent_no = f.friend_no where f.agent_no = p_me) o
        where o.rn > p_limit), '[]'),
    'received', coalesce((select jsonb_agg(jsonb_build_object('no', p.agent_no, 'cardKey', p.card_key, 'codename', p.codename, 'badgeId', p.equipped_badge_id, 'crop', p.avatar_crop, 'at', r.created_at) order by r.created_at desc)
        from (select * from public.rc_friend_requests where to_no = p_me and status = 'pending' order by created_at desc limit 100) r
        join public.rc_players p on p.agent_no = r.from_no), '[]'),
    'sent', coalesce((select jsonb_agg(jsonb_build_object('no', p.agent_no, 'cardKey', p.card_key, 'codename', p.codename, 'badgeId', p.equipped_badge_id, 'crop', p.avatar_crop, 'at', r.created_at) order by r.created_at desc)
        from public.rc_friend_requests r join public.rc_players p on p.agent_no = r.to_no
       where r.from_no = p_me and (r.status = 'pending' or (r.status = 'declined' and r.updated_at > now() - interval '7 days'))), '[]'));
$$;

-- The friend state between two agents, as one agent sees it (Agent Card).
create or replace function public.rc_friend_state(p_me text, p_other text)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.rc_friends where agent_no = p_me and friend_no = p_other) then 'friends'
    when exists (select 1 from public.rc_friend_requests where from_no = p_other and to_no = p_me and status = 'pending') then 'received'
    when exists (select 1 from public.rc_friend_requests where from_no = p_me and to_no = p_other
                  and (status = 'pending' or (status = 'declined' and updated_at > now() - interval '7 days'))) then 'sent'
    else 'none' end;
$$;

revoke all on function public.rc_friend_action(text, text, text), public.rc_friends_view(text, int), public.rc_friends_page(text, int, int),
  public.rc_friend_state(text, text), public.rc_friend_signal_refresh(text, jsonb), public.rc_friend_signal_pair(text, text, text, jsonb),
  public.rc_friends_by_keys(text, uuid[]), public.rc_friends_on_block() from public, anon, authenticated;
grant execute on function public.rc_friend_action(text, text, text), public.rc_friends_view(text, int), public.rc_friends_page(text, int, int),
  public.rc_friend_state(text, text), public.rc_friend_signal_refresh(text, jsonb), public.rc_friend_signal_pair(text, text, text, jsonb),
  public.rc_friends_by_keys(text, uuid[]) to service_role;
