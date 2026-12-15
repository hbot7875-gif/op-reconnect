-- HT Guide help: one Guide helping one new agent with Home Base, and the
-- private chat that opens once help is accepted. Additive only. Guide
-- credits, XP and stars are not touched: nothing here writes rc_guide_assists.
--
-- A case is LIVE while status is open / offered / active / outside AND
-- expires_at is in the future. Every write first closes what has run out for
-- both agents, and every read treats an expired row as closed, so a stale
-- assignment is released the moment anyone looks, not at the daily cleanup.
--   open      the new agent asked; no Guide yet
--   offered   a Guide offered; waiting for the agent
--   active    accepted: the chat is open
--   outside   the Guide says they're helping on Instagram / X (24 h, once more)

create table if not exists public.rc_guide_help (
  id          bigint generated always as identity primary key,
  newcomer    text not null references public.rc_players (agent_no) on delete cascade,
  guide       text references public.rc_players (agent_no) on delete cascade,
  origin      text not null check (origin in ('offer', 'request', 'outside')),
  topic       text check (topic in ('connect', 'game', 'goals', 'partner', 'bomb', 'other')),
  note        text check (note is null or char_length(note) between 1 and 140),
  status      text not null check (status in ('open', 'offered', 'active', 'outside', 'resolved', 'ended', 'declined', 'expired')),
  created_at  timestamptz not null default now(),
  accepted_at timestamptz,
  expires_at  timestamptz not null,
  restored_at timestamptz,
  closed_at   timestamptz,
  extended    boolean not null default false,
  g_read_at   timestamptz,
  n_read_at   timestamptz,
  report_ticket uuid,
  constraint rc_guide_help_not_self check (guide is null or guide <> newcomer),
  constraint rc_guide_help_guide check ((status = 'open') <= (guide is null)),
  constraint rc_guide_help_closed check ((status in ('open', 'offered', 'active', 'outside')) = (closed_at is null))
);
-- The rule that two Guides can never hold the same agent.
create unique index if not exists rc_guide_help_one_live on public.rc_guide_help (newcomer) where closed_at is null;
create index if not exists rc_guide_help_guide_idx on public.rc_guide_help (guide, created_at desc);
create index if not exists rc_guide_help_newcomer_idx on public.rc_guide_help (newcomer, created_at desc);

create table if not exists public.rc_guide_help_messages (
  id         bigint generated always as identity primary key,
  help_id    bigint not null references public.rc_guide_help (id) on delete cascade,
  sender     text not null check (sender in ('g', 'n')),
  body       text check (body is null or char_length(body) between 1 and 300),
  kit        text check (kit is null or kit ~ '^(guide|qa)-[a-z0-9]{1,20}$'),
  created_at timestamptz not null default now(),
  constraint rc_guide_help_messages_one check ((body is null) <> (kit is null))
);
create index if not exists rc_guide_help_messages_idx on public.rc_guide_help_messages (help_id, id);

alter table public.rc_guide_help enable row level security;
alter table public.rc_guide_help_messages enable row level security;
revoke all on public.rc_guide_help, public.rc_guide_help_messages from public, anon, authenticated;
grant select, update on public.rc_guide_help to service_role;
grant select on public.rc_guide_help_messages to service_role;

-- What the bell and Home Base show, on the row the normal poll already reads.
--   h  the agent's own live case { i, s, c, k, t, e, x }
--   m  chats with something new { i, r, c, n, f, at, e }
alter table public.rc_players add column if not exists guide_signal jsonb;

create or replace function public.rc_guide_signal_refresh(p_agent text)
returns void language sql security definer set search_path = public as $$
  update public.rc_players p set guide_signal = nullif(jsonb_strip_nulls(jsonb_build_object(
    'h', (select jsonb_build_object('i', h.id, 's', h.status, 'c', g.codename, 'k', g.card_key, 't', h.topic, 'e', h.expires_at, 'a', h.created_at, 'x', h.restored_at is not null)
            from public.rc_guide_help h left join public.rc_players g on g.agent_no = h.guide
           where h.newcomer = p_agent and h.closed_at is null and h.expires_at > now()),
    'm', (select jsonb_agg(jsonb_build_object('i', u.id, 'r', u.r, 'c', o.codename, 'n', u.n, 'f', u.f, 'at', greatest(u.last, u.accepted_at), 'e', u.expires_at) order by u.id desc)
            from (select h.id, h.expires_at, h.accepted_at,
                         (select max(m.created_at) from public.rc_guide_help_messages m where m.help_id = h.id) as last,
                         case when h.guide = p_agent then 'g' else 'n' end r,
                         case when h.guide = p_agent then h.newcomer else h.guide end other,
                         (case when h.guide = p_agent then h.g_read_at else h.n_read_at end) is null f,
                         (select count(*) from public.rc_guide_help_messages m
                           where m.help_id = h.id and m.sender <> (case when h.guide = p_agent then 'g' else 'n' end)
                             and m.created_at > coalesce(case when h.guide = p_agent then h.g_read_at else h.n_read_at end, '-infinity')) n
                    from public.rc_guide_help h
                   where (h.guide = p_agent or h.newcomer = p_agent) and h.status = 'active' and h.expires_at > now()) u
            join public.rc_players o on o.agent_no = u.other
           where u.n > 0 or u.f))), '{}'::jsonb)
   where p.agent_no = p_agent;
$$;

-- Locks: the pair lock blocks and friend actions use, then each agent, in
-- agent order. The new agent's lock is what serialises competing Guides.
create or replace function public.rc_guide_help_lock(p_a text, p_b text default null)
returns void language plpgsql security definer set search_path = public as $$
declare x text;
begin
  if p_b is not null then
    perform pg_advisory_xact_lock(hashtextextended(least(p_a, p_b) || '|' || greatest(p_a, p_b), 0));
  end if;
  for x in select v from unnest(array[p_a, p_b]) v where v is not null order by v loop
    perform pg_advisory_xact_lock(hashtextextended('guide-help:' || x, 0));
  end loop;
end $$;

-- Close whatever has run out for these agents.
create or replace function public.rc_guide_help_expire(p_agents text[])
returns void language sql security definer set search_path = public as $$
  update public.rc_guide_help set status = case when restored_at is not null then 'resolved' else 'expired' end, closed_at = expires_at
   where closed_at is null and expires_at <= now() and (newcomer = any (p_agents) or guide = any (p_agents));
$$;

create or replace function public.rc_guide_help_blocked(p_a text, p_b text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.rc_social_blocks where (agent_no = p_a and blocked_no = p_b) or (agent_no = p_b and blocked_no = p_a));
$$;

-- Can this agent be helped with Home Base now?
create or replace function public.rc_guide_help_ok(p_newcomer text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_newcomer <> 'AGENT000'
     and exists (select 1 from public.rc_agents where agent_no = p_newcomer and retired_at is null)
     and not exists (select 1 from public.rc_player_districts where agent_no = p_newcomer and district_id = 'relay-zero-hq' and status = 'restored');
$$;

-- A Guide starts helping. p_outside: on Instagram / X. Otherwise: take the
-- agent's open request (chat opens at once) or send one offer. The edge
-- function has checked the Guide rule and Happy to help on this request.
create or replace function public.rc_guide_help_start(p_guide text, p_newcomer text, p_hours numeric, p_outside boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cur public.rc_guide_help; v_id bigint;
begin
  if p_guide = p_newcomer then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public.rc_guide_help_lock(p_guide, p_newcomer);
  perform public.rc_guide_help_expire(array[p_guide, p_newcomer]);
  if not public.rc_guide_help_ok(p_newcomer) or public.rc_guide_help_blocked(p_guide, p_newcomer)
     or exists (select 1 from public.rc_player_leaves l where l.agent_no = p_newcomer and l.starts_at <= now() and l.ends_at > now()
                  and (l.ended_at is null or l.ended_at > now())) then
    return jsonb_build_object('ok', false, 'error', 'not_available');
  end if;
  select * into cur from public.rc_guide_help where newcomer = p_newcomer and closed_at is null for update;
  if cur.id is not null and cur.guide is not null and not (cur.guide = p_guide and cur.status = 'outside' and not p_outside) then
    return jsonb_build_object('ok', false, 'error', case when cur.guide = p_guide then 'already_yours' else 'taken' end);
  end if;
  if cur.id is not null and cur.status = 'open' and p_outside then return jsonb_build_object('ok', false, 'error', 'asked_here'); end if;
  if (select count(*) from public.rc_guide_help where guide = p_guide and closed_at is null and id is distinct from cur.id) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many');
  end if;
  if cur.status = 'open' then
    update public.rc_guide_help set status = 'active', guide = p_guide, accepted_at = now(), g_read_at = now(), expires_at = now() + interval '3 days'
     where id = cur.id;
    v_id := cur.id;
  else
    if exists (select 1 from public.rc_guide_help where newcomer = p_newcomer and guide = p_guide and status = 'declined' and closed_at > now() - interval '14 days')
       or (select count(*) from public.rc_guide_help where newcomer = p_newcomer and status = 'declined' and closed_at > now() - interval '7 days') >= 2
       or (select count(*) from public.rc_guide_help where newcomer = p_newcomer and origin = 'offer' and accepted_at is null and created_at > now() - interval '7 days') >= 3 then
      return jsonb_build_object('ok', false, 'error', 'not_now');
    end if;
    if exists (select 1 from public.rc_guide_help where newcomer = p_newcomer and guide = p_guide and accepted_at is null
                  and origin = (case when p_outside then 'outside' else 'offer' end) and created_at > now() - interval '3 days') then
      return jsonb_build_object('ok', false, 'error', 'recently');
    end if;
    if (select count(*) from public.rc_guide_help where guide = p_guide and origin <> 'request' and created_at > now() - interval '1 day') >= 10 then
      return jsonb_build_object('ok', false, 'error', 'too_many_today');
    end if;
    if cur.id is not null then update public.rc_guide_help set status = 'ended', closed_at = now() where id = cur.id; end if;
    insert into public.rc_guide_help (newcomer, guide, origin, status, expires_at)
    values (p_newcomer, p_guide, case when p_outside then 'outside' else 'offer' end, case when p_outside then 'outside' else 'offered' end,
            now() + case when p_outside then interval '24 hours' else make_interval(mins => (least(greatest(p_hours, 1), 48) * 60)::int) end)
    returning id into v_id;
  end if;
  perform public.rc_guide_signal_refresh(p_newcomer);
  perform public.rc_guide_signal_refresh(p_guide);
  return jsonb_build_object('ok', true, 'id', v_id, 'status', (select status from public.rc_guide_help where id = v_id));
end $$;

-- The new agent asks. One open request at a time; an "outside" note never
-- stands in the way of asking here.
create or replace function public.rc_guide_help_request(p_me text, p_topic text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cur public.rc_guide_help; v_id bigint;
begin
  perform public.rc_guide_help_lock(p_me);
  perform public.rc_guide_help_expire(array[p_me]);
  if not public.rc_guide_help_ok(p_me) then return jsonb_build_object('ok', false, 'error', 'not_available'); end if;
  select * into cur from public.rc_guide_help where newcomer = p_me and closed_at is null for update;
  if cur.status in ('open', 'offered', 'active') then return jsonb_build_object('ok', false, 'error', 'already_' || cur.status, 'id', cur.id); end if;
  if (select count(*) from public.rc_guide_help where newcomer = p_me and origin = 'request' and created_at > now() - interval '1 day') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'too_many_today');
  end if;
  if cur.id is not null then update public.rc_guide_help set status = 'ended', closed_at = now() where id = cur.id; end if;
  insert into public.rc_guide_help (newcomer, origin, topic, note, status, expires_at)
  values (p_me, 'request', p_topic, p_note, 'open', now() + interval '7 days') returning id into v_id;
  perform public.rc_guide_signal_refresh(p_me);
  if cur.guide is not null then perform public.rc_guide_signal_refresh(cur.guide); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Everything else that changes a case. p_op:
--   accept / decline   the new agent, on an offer (decline also on 'outside')
--   cancel             the new agent, on their own open request
--   release            the Guide, on an offer, 'outside' note or chat
--   resolve / end      either side, on a chat
--   extend             the Guide, on an 'outside' note: 24 h more, once
create or replace function public.rc_guide_help_act(p_me text, p_id bigint, p_op text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.rc_guide_help; g boolean; v_new text;
begin
  select * into h from public.rc_guide_help where id = p_id and p_me in (newcomer, guide);
  if h.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public.rc_guide_help_lock(h.newcomer, h.guide);
  perform public.rc_guide_help_expire(array_remove(array[h.newcomer, h.guide], null));
  select * into h from public.rc_guide_help where id = p_id and p_me in (newcomer, guide) for update;
  if h.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if h.closed_at is not null then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  g := h.guide = p_me;
  if g is not true and p_op = 'accept' and h.status = 'offered' then
    if public.rc_guide_help_blocked(h.newcomer, h.guide) or not exists (select 1 from public.rc_agents where agent_no = h.guide and retired_at is null) then
      return jsonb_build_object('ok', false, 'error', 'not_available');
    end if;
    -- The Guide switched Happy to help off since offering: the offer is over.
    if not exists (select 1 from public.rc_players where agent_no = h.guide and guide_optin is true) then
      update public.rc_guide_help set status = 'ended', closed_at = now() where id = p_id;
      perform public.rc_guide_signal_refresh(h.newcomer);
      perform public.rc_guide_signal_refresh(h.guide);
      return jsonb_build_object('ok', false, 'error', 'not_available');
    end if;
    update public.rc_guide_help set status = 'active', accepted_at = now(), n_read_at = now(), expires_at = now() + interval '3 days' where id = p_id;
  elsif g and p_op = 'extend' and h.status = 'outside' and not h.extended then
    update public.rc_guide_help set extended = true, expires_at = h.expires_at + interval '24 hours' where id = p_id;
  else
    v_new := case
      when g is not true and p_op = 'decline' and h.status in ('offered', 'outside') then 'declined'
      when g is not true and p_op = 'cancel' and h.status = 'open' then 'ended'
      when g and p_op = 'release' and h.status in ('offered', 'outside', 'active') then 'ended'
      when p_op = 'resolve' and h.status = 'active' then 'resolved'
      when p_op = 'end' and h.status = 'active' then 'ended' end;
    if v_new is null then return jsonb_build_object('ok', false, 'error', 'bad_state'); end if;
    update public.rc_guide_help set status = v_new, closed_at = now() where id = p_id;
  end if;
  perform public.rc_guide_signal_refresh(h.newcomer);
  if h.guide is not null then perform public.rc_guide_signal_refresh(h.guide); end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'status', (select status from public.rc_guide_help where id = p_id));
end $$;

-- Read a chat: the last 50 messages, or only those after p_after. Marks the
-- caller's side read only when something was unread (so a quiet refresh
-- writes nothing). Only the two agents in it, never after a block, and for
-- 14 days after it closed. The other side's read time is never returned.
create or replace function public.rc_guide_help_chat(p_me text, p_id bigint, p_after bigint default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.rc_guide_help; r text; o text; seen timestamptz; msgs jsonb; live boolean; st text;
begin
  select * into h from public.rc_guide_help where id = p_id and p_me in (newcomer, guide);
  if h.id is null or h.accepted_at is null or public.rc_guide_help_blocked(h.newcomer, h.guide) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  live := h.closed_at is null and h.expires_at > now();
  if coalesce(h.closed_at, case when not live then h.expires_at end) < now() - interval '14 days' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  st := case when live then h.status when h.closed_at is not null then h.status when h.restored_at is not null then 'resolved' else 'expired' end;
  r := case when h.guide = p_me then 'g' else 'n' end;
  o := case when r = 'g' then h.newcomer else h.guide end;
  seen := case when r = 'g' then h.g_read_at else h.n_read_at end;
  select coalesce(jsonb_agg(jsonb_build_object('i', m.id, 's', m.sender, 'b', m.body, 'k', m.kit, 'at', m.created_at) order by m.id), '[]') into msgs
    from (select * from public.rc_guide_help_messages where help_id = p_id and id > p_after order by id desc limit 50) m;
  if live and (seen is null or exists (select 1 from public.rc_guide_help_messages where help_id = p_id and sender <> r and created_at > seen)) then
    if r = 'g' then update public.rc_guide_help set g_read_at = now() where id = p_id;
    else update public.rc_guide_help set n_read_at = now() where id = p_id; end if;
    perform public.rc_guide_signal_refresh(p_me);
  end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'role', r, 'live', live, 'status', st, 'expiresAt', h.expires_at, 'restored', h.restored_at is not null,
    'closedAt', case when not live then coalesce(h.closed_at, h.expires_at) end, 'topic', h.topic, 'note', h.note, 'reported', h.report_ticket is not null,
    'other', (select jsonb_build_object('codename', codename, 'cardKey', card_key) from public.rc_players where agent_no = o), 'messages', msgs);
end $$;

create or replace function public.rc_guide_help_send(p_me text, p_id bigint, p_body text, p_kit text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.rc_guide_help; r text; o text; v_id bigint; n10 int; nday int;
begin
  select * into h from public.rc_guide_help where id = p_id and p_me in (newcomer, guide) for update;
  if h.id is null or public.rc_guide_help_blocked(h.newcomer, h.guide) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if h.status <> 'active' or h.expires_at <= now() then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  r := case when h.guide = p_me then 'g' else 'n' end;
  o := case when r = 'g' then h.newcomer else h.guide end;
  if not exists (select 1 from public.rc_agents where agent_no = o and retired_at is null) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  if p_kit is not null and r <> 'g' then return jsonb_build_object('ok', false, 'error', 'bad_request'); end if;
  select count(*) filter (where created_at > now() - interval '10 minutes'), count(*) into n10, nday
    from public.rc_guide_help_messages where help_id = p_id and sender = r and created_at > now() - interval '1 day';
  if n10 >= 10 or nday >= 60 then return jsonb_build_object('ok', false, 'error', 'slow_down'); end if;
  insert into public.rc_guide_help_messages (help_id, sender, body, kit) values (p_id, r, p_body, p_kit) returning id into v_id;
  -- Activity keeps the case going; after Home Base is restored the end is fixed.
  update public.rc_guide_help set expires_at = case when restored_at is null then now() + interval '3 days' else expires_at end where id = p_id;
  perform public.rc_guide_signal_refresh(o);
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- A block ends whatever is between the two, at once (the pair lock is the
-- one rc_friends_on_block takes; blocking already holds or waits for it).
create or replace function public.rc_guide_help_on_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(least(new.agent_no, new.blocked_no) || '|' || greatest(new.agent_no, new.blocked_no), 0));
  update public.rc_guide_help set status = 'ended', closed_at = now()
   where closed_at is null and ((guide = new.agent_no and newcomer = new.blocked_no) or (guide = new.blocked_no and newcomer = new.agent_no));
  if found then
    perform public.rc_guide_signal_refresh(new.agent_no);
    perform public.rc_guide_signal_refresh(new.blocked_no);
  end if;
  return new;
end $$;
drop trigger if exists rc_guide_help_on_block on public.rc_social_blocks;
create trigger rc_guide_help_on_block after insert on public.rc_social_blocks for each row execute function public.rc_guide_help_on_block();

-- Home Base restored: a chat stays open 48 hours more to say goodbye or
-- finish a question; anything not accepted yet just closes. Never blocks
-- the restore itself. Separate from the credit trigger, which is unchanged.
create or replace function public.rc_guide_help_on_restore() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_guide text;
begin
  begin
    select guide into v_guide from public.rc_guide_help where newcomer = new.agent_no and closed_at is null;
    if found then
      update public.rc_guide_help set
          restored_at = now(),
          expires_at = case when status = 'active' and expires_at > now() then now() + interval '48 hours' else expires_at end,
          closed_at = case when status = 'active' and expires_at > now() then null else now() end,
          status = case when status = 'active' and expires_at > now() then 'active' else 'ended' end
       where newcomer = new.agent_no and closed_at is null;
      perform public.rc_guide_signal_refresh(new.agent_no);
      if v_guide is not null then perform public.rc_guide_signal_refresh(v_guide); end if;
    end if;
  exception when others then raise warning 'guide help restore: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists rc_guide_help_on_restore on public.rc_player_districts;
create trigger rc_guide_help_on_restore after insert or update of status on public.rc_player_districts
  for each row when (new.district_id = 'relay-zero-hq' and new.status = 'restored') execute function public.rc_guide_help_on_restore();

-- Housekeeping only (nothing waits for it): close what ran out, end cases of
-- retired agents, delete closed ones after 14 days. A reported chat stays
-- until its Help Desk ticket is resolved.
create or replace function public.rc_guide_help_cleanup()
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.rc_guide_help set status = case when restored_at is not null then 'resolved' else 'expired' end, closed_at = expires_at
   where closed_at is null and expires_at <= now();
  update public.rc_guide_help h set status = 'ended', closed_at = now()
   where h.closed_at is null and exists (select 1 from public.rc_agents a where a.agent_no in (h.newcomer, h.guide) and a.retired_at is not null);
  delete from public.rc_guide_help h where h.closed_at < now() - interval '14 days'
     and not exists (select 1 from public.rc_help_requests t where t.id = h.report_ticket and t.status = 'open');
end $$;

-- The existing daily Friends cleanup (same name, same time) now does both.
select cron.schedule('rc-friend-signals-cleanup', '17 4 * * *',
  $$delete from public.rc_friend_signals where created_at < now() - interval '30 days'; select public.rc_guide_help_cleanup()$$);

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'rc\_guide\_help%' or p.proname = 'rc_guide_signal_refresh') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
