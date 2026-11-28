-- LOVE IS BLIND? — Phase 2: the live debate room and the streaming tally.
--
-- Event-only tables again. The tally only READS rc_scrobbles (never writes
-- it) and keeps its own per-agent totals; nothing touches goals, quests,
-- XP or play history. The room's Realtime topic only ever carries a bare
-- "something changed" ping; every client then fetches its own view from the
-- Edge Function (same doorbell pattern as RUN AMI).

-- Room state: one row. The topic is random and only handed to signed-in
-- agents, so outsiders can't even ring the doorbell.
create table if not exists public.rc_lib_room (
  id             smallint primary key default 1 check (id = 1),
  topic          text not null default md5(random()::text || clock_timestamp()::text),
  paused         boolean not null default false,
  closed_rounds  smallint[] not null default '{}',
  updated_at     timestamptz not null default now()
);
insert into public.rc_lib_room (id) values (1) on conflict (id) do nothing;

alter table public.rc_lib_members add column if not exists chat_muted_until timestamptz;
-- The pass photo, when chosen from the admin-approved list (an id in the
-- event config). Personal uploads never reach the server.
alter table public.rc_lib_members add column if not exists photo_id text check (photo_id ~ '^[A-Za-z0-9_-]{1,24}$');
alter table public.rc_lib_members add column if not exists photo_on_card boolean not null default true;

create table if not exists public.rc_lib_messages (
  id          bigint generated always as identity primary key,
  round       smallint not null check (round between 1 and 3),
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  team        text not null check (team in ('love', 'people')),
  body        text not null check (char_length(body) between 1 and 200),
  reply_to    bigint references public.rc_lib_messages (id) on delete set null,
  -- Counts toward the side's participation for this round (one per agent
  -- is all that matters; see lib/love-is-blind-rules.js).
  qualifies   boolean not null default false,
  arg_key     text,
  status      text not null default 'visible' check (status in ('visible', 'auto_hidden', 'removed')),
  created_at  timestamptz not null default now()
);
create index if not exists rc_lib_messages_round_idx on public.rc_lib_messages (round, id);
create index if not exists rc_lib_messages_agent_idx on public.rc_lib_messages (agent_no, created_at desc);
create index if not exists rc_lib_messages_key_idx on public.rc_lib_messages (round, arg_key) where qualifies;

create table if not exists public.rc_lib_reports (
  message_id   bigint not null references public.rc_lib_messages (id) on delete cascade,
  reporter     text not null references public.rc_agents (agent_no) on delete cascade,
  reason       text not null check (reason in ('harassment', 'hate', 'sexual', 'personal_info', 'spam', 'other')),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  primary key (message_id, reporter)
);

-- Per-agent event plays, recomputed from rc_scrobbles on every sync (so a
-- play can never be counted twice, and a late play lands on the next run).
create table if not exists public.rc_lib_tally (
  agent_no      text primary key references public.rc_agents (agent_no) on delete cascade,
  team          text check (team in ('love', 'people')),
  lib           integer not null default 0,
  rapline       integer not null default 0,
  by_track      jsonb not null default '{}'::jsonb,
  lib_counted   integer not null default 0,
  rap_counted   integer not null default 0,
  points        integer not null default 0,
  updated_at    timestamptz not null default now()
);

create table if not exists public.rc_lib_sync (
  id              smallint primary key default 1 check (id = 1),
  last_run_at     timestamptz,
  last_ok_at      timestamptz,
  latest_play_at  timestamptz,
  summary         jsonb not null default '{}'::jsonb,
  error           text
);
insert into public.rc_lib_sync (id) values (1) on conflict (id) do nothing;

-- ── Doorbell ──────────────────────────────────────────────────────────
create or replace function public.rc_lib_ping()
returns void language plpgsql security definer set search_path = public as $$
declare v_topic text;
begin
  select topic into v_topic from rc_lib_room where id = 1;
  if v_topic is null then return; end if;
  begin
    perform realtime.send(jsonb_build_object('k', 'c'), 'p', 'lib:' || v_topic, false);
  exception when others then null;  -- a nudge; polling covers a missed one
  end;
end $$;

-- ── Send: side, open room, mute, slow mode, repeats — atomically ──────
-- The Edge Function has already checked the text (battle-text-filter.js)
-- and passes the round's window from the event config.
create or replace function public.rc_lib_chat_send(
  p_agent_no text, p_round smallint, p_body text, p_reply_to bigint,
  p_qualifies boolean, p_arg_key text, p_opens timestamptz, p_closes timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m rc_lib_members;
  r rc_lib_room;
  last_at timestamptz;
  last_body text;
  minute_count int;
  oldest timestamptz;
  q boolean := coalesce(p_qualifies, false);
  new_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('rc_lib_chat:' || p_agent_no));
  select * into m from rc_lib_members where agent_no = p_agent_no;
  if m.team is null then return jsonb_build_object('ok', false, 'error', 'team_required'); end if;
  if m.chat_muted_until is not null and m.chat_muted_until > now() then
    return jsonb_build_object('ok', false, 'error', 'muted', 'until', m.chat_muted_until);
  end if;
  select * into r from rc_lib_room where id = 1;
  if r.paused then return jsonb_build_object('ok', false, 'error', 'room_paused'); end if;
  if p_round = any (r.closed_rounds) or now() < p_opens or now() >= p_closes then
    return jsonb_build_object('ok', false, 'error', 'room_closed');
  end if;
  if p_reply_to is not null and not exists (
    select 1 from rc_lib_messages where id = p_reply_to and round = p_round and status = 'visible') then
    p_reply_to := null;
  end if;
  select created_at, body into last_at, last_body from rc_lib_messages
   where agent_no = p_agent_no order by created_at desc limit 1;
  if last_at is not null and last_at > now() - interval '4 seconds' then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'wait', greatest(1, ceil(extract(epoch from (last_at + interval '4 seconds' - now())))));
  end if;
  select count(*), min(created_at) into minute_count, oldest from rc_lib_messages
   where agent_no = p_agent_no and created_at > now() - interval '60 seconds';
  if minute_count >= 8 then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'wait', greatest(1, ceil(extract(epoch from (oldest + interval '60 seconds' - now())))));
  end if;
  if last_at is not null and last_at > now() - interval '5 minutes' and lower(btrim(last_body)) = lower(btrim(p_body)) then
    return jsonb_build_object('ok', false, 'error', 'repeat');
  end if;
  -- A copy of an argument already made this round (by anyone) is fine to
  -- send, but it doesn't count as this agent's argument.
  -- Two identical arguments sent at the same instant: serialise on the
  -- argument itself so exactly one of them counts.
  if q then perform pg_advisory_xact_lock(hashtext('rc_lib_arg:' || p_round || ':' || coalesce(p_arg_key, ''))); end if;
  if q and exists (select 1 from rc_lib_messages
                    where round = p_round and qualifies and arg_key = p_arg_key and status <> 'removed') then
    q := false;
  end if;
  insert into rc_lib_messages (round, agent_no, team, body, reply_to, qualifies, arg_key)
  values (p_round, p_agent_no, m.team, p_body, p_reply_to, q, case when q then p_arg_key end)
  returning id into new_id;
  perform rc_lib_ping();
  return jsonb_build_object('ok', true, 'id', new_id, 'qualifies', q);
end $$;

-- ── Report: hidden for everyone once 3 agents report it ───────────────
create or replace function public.rc_lib_chat_report(p_agent_no text, p_message_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  msg rc_lib_messages;
  n int;
begin
  if not exists (select 1 from rc_lib_members where agent_no = p_agent_no and team is not null) then
    return jsonb_build_object('ok', false, 'error', 'team_required');
  end if;
  select * into msg from rc_lib_messages where id = p_message_id;
  if msg.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if msg.agent_no = p_agent_no then return jsonb_build_object('ok', false, 'error', 'own_message'); end if;
  insert into rc_lib_reports (message_id, reporter, reason) values (p_message_id, p_agent_no, p_reason)
  on conflict (message_id, reporter) do nothing;
  select count(*) into n from rc_lib_reports where message_id = p_message_id and resolved_at is null;
  if n >= 3 and msg.status = 'visible' then
    update rc_lib_messages set status = 'auto_hidden' where id = p_message_id;
    perform rc_lib_ping();
    return jsonb_build_object('ok', true, 'hidden', true);
  end if;
  return jsonb_build_object('ok', true, 'hidden', msg.status <> 'visible');
end $$;

alter table public.rc_lib_room enable row level security;
alter table public.rc_lib_messages enable row level security;
alter table public.rc_lib_reports enable row level security;
alter table public.rc_lib_tally enable row level security;
alter table public.rc_lib_sync enable row level security;
revoke all on public.rc_lib_room, public.rc_lib_messages, public.rc_lib_reports, public.rc_lib_tally, public.rc_lib_sync
  from public, anon, authenticated;
grant select, insert, update, delete on public.rc_lib_room, public.rc_lib_messages, public.rc_lib_reports,
  public.rc_lib_tally, public.rc_lib_sync to service_role;
revoke all on function public.rc_lib_ping() from public, anon, authenticated;
revoke all on function public.rc_lib_chat_send(text, smallint, text, bigint, boolean, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.rc_lib_chat_report(text, bigint, text) from public, anon, authenticated;
grant execute on function public.rc_lib_ping() to service_role;
grant execute on function public.rc_lib_chat_send(text, smallint, text, bigint, boolean, text, timestamptz, timestamptz) to service_role;
grant execute on function public.rc_lib_chat_report(text, bigint, text) to service_role;

-- ── Reactions: 😂 😭 💀 🔥 👀 🫡, one of each per agent per message ────
create table if not exists public.rc_lib_reactions (
  message_id  bigint not null references public.rc_lib_messages (id) on delete cascade,
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  emoji       text not null check (emoji in ('😂', '😭', '💀', '🔥', '👀', '🫡')),
  created_at  timestamptz not null default now(),
  primary key (message_id, agent_no, emoji)
);
create index if not exists rc_lib_reactions_agent_idx on public.rc_lib_reactions (agent_no, created_at desc);

-- Toggle. Only agents on a side, only on visible messages of an open round
-- (the Edge Function passes the round's window), 30 a minute.
create or replace function public.rc_lib_chat_react(p_agent_no text, p_message_id bigint, p_emoji text, p_opens timestamptz, p_closes timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  msg rc_lib_messages;
  recent int;
begin
  if not exists (select 1 from rc_lib_members where agent_no = p_agent_no and team is not null) then
    return jsonb_build_object('ok', false, 'error', 'team_required');
  end if;
  select * into msg from rc_lib_messages where id = p_message_id;
  if msg.id is null or msg.status <> 'visible' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if now() < p_opens or now() >= p_closes or exists (select 1 from rc_lib_room where id = 1 and (paused or msg.round = any (closed_rounds))) then
    return jsonb_build_object('ok', false, 'error', 'room_closed');
  end if;
  if exists (select 1 from rc_lib_reactions where message_id = p_message_id and agent_no = p_agent_no and emoji = p_emoji) then
    delete from rc_lib_reactions where message_id = p_message_id and agent_no = p_agent_no and emoji = p_emoji;
    perform rc_lib_ping();
    return jsonb_build_object('ok', true, 'on', false);
  end if;
  select count(*) into recent from rc_lib_reactions where agent_no = p_agent_no and created_at > now() - interval '60 seconds';
  if recent >= 30 then return jsonb_build_object('ok', false, 'error', 'slow_down', 'wait', 10); end if;
  insert into rc_lib_reactions (message_id, agent_no, emoji) values (p_message_id, p_agent_no, p_emoji);
  perform rc_lib_ping();
  return jsonb_build_object('ok', true, 'on', true);
end $$;

alter table public.rc_lib_reactions enable row level security;
revoke all on public.rc_lib_reactions from public, anon, authenticated;
grant select, insert, delete on public.rc_lib_reactions to service_role;
revoke all on function public.rc_lib_chat_react(text, bigint, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.rc_lib_chat_react(text, bigint, text, timestamptz, timestamptz) to service_role;
