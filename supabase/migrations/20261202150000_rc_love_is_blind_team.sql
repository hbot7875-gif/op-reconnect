-- IS LOVE BLIND? — Team Hub: one private group chat per side, plus a
-- read-only summary of each side's members for the hub.
--
-- Additive only: new tables, new columns with defaults, new functions.
-- Nothing here changes teams, points, the tally, timers or accounts.
--
-- Team isolation lives HERE, not in the request: every function takes the
-- side from the caller's own rc_lib_members row. A message, a reply, a
-- reaction or a report can only ever touch a message of the caller's own
-- side; anything else answers not_found, exactly like a message that does
-- not exist. The edge function never accepts a team parameter for chat.
--
-- Same protections as the debate room (20261126130000): the edge function
-- runs the shared text filter first; here: slow mode 4 s, 8 a minute, no
-- repeats within 5 minutes, the event mute (chat_muted_until, shared with
-- the debate room), 3 reports from teammates hide a message.

-- Unread: the newest team message the member has seen (server side, so it
-- follows them across devices).
alter table public.rc_lib_members add column if not exists team_read_id bigint not null default 0;

-- Team rooms' admin state, on the existing room row: a pause separate from
-- the debate's, one pinned admin message per side, and one random Realtime
-- topic per side (handed only to that side's members).
alter table public.rc_lib_room add column if not exists team_paused boolean not null default false;
alter table public.rc_lib_room add column if not exists team_pins jsonb not null default '{}'::jsonb;
alter table public.rc_lib_room add column if not exists team_topics jsonb;
update public.rc_lib_room
   set team_topics = jsonb_build_object(
         'love', md5(random()::text || clock_timestamp()::text || 'love'),
         'people', md5(random()::text || clock_timestamp()::text || 'people'))
 where id = 1 and team_topics is null;

create table if not exists public.rc_lib_team_messages (
  id          bigint generated always as identity primary key,
  team        text not null check (team in ('love', 'people')),
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  body        text not null check (char_length(body) between 1 and 200),
  reply_to    bigint references public.rc_lib_team_messages (id) on delete set null,
  status      text not null default 'visible' check (status in ('visible', 'auto_hidden', 'removed')),
  created_at  timestamptz not null default now()
);
create index if not exists rc_lib_team_messages_team_idx on public.rc_lib_team_messages (team, id);
create index if not exists rc_lib_team_messages_agent_idx on public.rc_lib_team_messages (agent_no, created_at desc);

create table if not exists public.rc_lib_team_reports (
  message_id   bigint not null references public.rc_lib_team_messages (id) on delete cascade,
  reporter     text not null references public.rc_agents (agent_no) on delete cascade,
  reason       text not null check (reason in ('harassment', 'hate', 'sexual', 'personal_info', 'spam', 'other')),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  primary key (message_id, reporter)
);

create table if not exists public.rc_lib_team_reactions (
  message_id  bigint not null references public.rc_lib_team_messages (id) on delete cascade,
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  emoji       text not null check (emoji in ('😂', '😭', '💀', '🔥', '👀', '🫡')),
  created_at  timestamptz not null default now(),
  primary key (message_id, agent_no, emoji)
);
create index if not exists rc_lib_team_reactions_agent_idx on public.rc_lib_team_reactions (agent_no, created_at desc);

-- ── Doorbell: rings only the given side's topic ───────────────────────
create or replace function public.rc_lib_team_ping(p_team text)
returns void language plpgsql security definer set search_path = public as $$
declare v_topic text;
begin
  select team_topics ->> p_team into v_topic from rc_lib_room where id = 1;
  if v_topic is null then return; end if;
  begin
    perform realtime.send(jsonb_build_object('k', 'c'), 'p', 'lib:' || v_topic, false);
  exception when others then null;  -- a nudge; polling covers a missed one
  end;
end $$;

-- ── Send ──────────────────────────────────────────────────────────────
-- p_closes: when the team rooms turn read-only (the event's tracking end,
-- passed from the event config like the debate's round window).
create or replace function public.rc_lib_team_send(p_agent_no text, p_body text, p_reply_to bigint, p_closes timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m rc_lib_members;
  r rc_lib_room;
  last_at timestamptz;
  last_body text;
  minute_count int;
  oldest timestamptz;
  new_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('rc_lib_team_chat:' || p_agent_no));
  select * into m from rc_lib_members where agent_no = p_agent_no;
  if m.team is null then return jsonb_build_object('ok', false, 'error', 'team_required'); end if;
  if m.chat_muted_until is not null and m.chat_muted_until > now() then
    return jsonb_build_object('ok', false, 'error', 'muted', 'until', m.chat_muted_until);
  end if;
  select * into r from rc_lib_room where id = 1;
  if r.team_paused then return jsonb_build_object('ok', false, 'error', 'room_paused'); end if;
  if p_closes is null or now() >= p_closes then return jsonb_build_object('ok', false, 'error', 'room_closed'); end if;
  -- A reply only ever points at a visible message of the sender's own side.
  if p_reply_to is not null and not exists (
    select 1 from rc_lib_team_messages where id = p_reply_to and team = m.team and status = 'visible') then
    p_reply_to := null;
  end if;
  select created_at, body into last_at, last_body from rc_lib_team_messages
   where agent_no = p_agent_no order by created_at desc limit 1;
  if last_at is not null and last_at > now() - interval '4 seconds' then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'wait', greatest(1, ceil(extract(epoch from (last_at + interval '4 seconds' - now())))));
  end if;
  select count(*), min(created_at) into minute_count, oldest from rc_lib_team_messages
   where agent_no = p_agent_no and created_at > now() - interval '60 seconds';
  if minute_count >= 8 then
    return jsonb_build_object('ok', false, 'error', 'slow_down',
      'wait', greatest(1, ceil(extract(epoch from (oldest + interval '60 seconds' - now())))));
  end if;
  if last_at is not null and last_at > now() - interval '5 minutes' and lower(btrim(last_body)) = lower(btrim(p_body)) then
    return jsonb_build_object('ok', false, 'error', 'repeat');
  end if;
  insert into rc_lib_team_messages (team, agent_no, body, reply_to)
  values (m.team, p_agent_no, p_body, p_reply_to)
  returning id into new_id;
  -- Your own message is read.
  update rc_lib_members set team_read_id = greatest(team_read_id, new_id) where agent_no = p_agent_no;
  perform rc_lib_team_ping(m.team);
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;

-- ── React: toggle; own side's visible messages only; 30 a minute ───────
create or replace function public.rc_lib_team_react(p_agent_no text, p_message_id bigint, p_emoji text, p_closes timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_team text;
  msg rc_lib_team_messages;
  recent int;
begin
  select team into v_team from rc_lib_members where agent_no = p_agent_no;
  if v_team is null then return jsonb_build_object('ok', false, 'error', 'team_required'); end if;
  select * into msg from rc_lib_team_messages where id = p_message_id;
  if msg.id is null or msg.team <> v_team or msg.status <> 'visible' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_closes is null or now() >= p_closes or exists (select 1 from rc_lib_room where id = 1 and team_paused) then
    return jsonb_build_object('ok', false, 'error', 'room_closed');
  end if;
  if exists (select 1 from rc_lib_team_reactions where message_id = p_message_id and agent_no = p_agent_no and emoji = p_emoji) then
    delete from rc_lib_team_reactions where message_id = p_message_id and agent_no = p_agent_no and emoji = p_emoji;
    perform rc_lib_team_ping(v_team);
    return jsonb_build_object('ok', true, 'on', false);
  end if;
  select count(*) into recent from rc_lib_team_reactions where agent_no = p_agent_no and created_at > now() - interval '60 seconds';
  if recent >= 30 then return jsonb_build_object('ok', false, 'error', 'slow_down', 'wait', 10); end if;
  insert into rc_lib_team_reactions (message_id, agent_no, emoji) values (p_message_id, p_agent_no, p_emoji);
  perform rc_lib_team_ping(v_team);
  return jsonb_build_object('ok', true, 'on', true);
end $$;

-- ── Report: own side only; 3 teammates' reports hide it ────────────────
create or replace function public.rc_lib_team_report(p_agent_no text, p_message_id bigint, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_team text;
  msg rc_lib_team_messages;
  n int;
begin
  select team into v_team from rc_lib_members where agent_no = p_agent_no;
  if v_team is null then return jsonb_build_object('ok', false, 'error', 'team_required'); end if;
  select * into msg from rc_lib_team_messages where id = p_message_id;
  if msg.id is null or msg.team <> v_team then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if msg.agent_no = p_agent_no then return jsonb_build_object('ok', false, 'error', 'own_message'); end if;
  insert into rc_lib_team_reports (message_id, reporter, reason) values (p_message_id, p_agent_no, p_reason)
  on conflict (message_id, reporter) do nothing;
  select count(*) into n from rc_lib_team_reports where message_id = p_message_id and resolved_at is null;
  if n >= 3 and msg.status = 'visible' then
    update rc_lib_team_messages set status = 'auto_hidden' where id = p_message_id;
    perform rc_lib_team_ping(v_team);
    return jsonb_build_object('ok', true, 'hidden', true);
  end if;
  return jsonb_build_object('ok', true, 'hidden', msg.status <> 'visible');
end $$;

-- ── Read marker: never past the newest message of the member's side ───
create or replace function public.rc_lib_team_read(p_agent_no text, p_id bigint)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_team text; v_max bigint; v_read bigint;
begin
  select team into v_team from rc_lib_members where agent_no = p_agent_no;
  if v_team is null then return 0; end if;
  select coalesce(max(id), 0) into v_max from rc_lib_team_messages where team = v_team;
  update rc_lib_members set team_read_id = greatest(team_read_id, least(coalesce(p_id, 0), v_max))
   where agent_no = p_agent_no returning team_read_id into v_read;
  return v_read;
end $$;

-- ── The hub's member summary: one side, one query ─────────────────────
-- Everything a teammate row needs, from data the event already keeps:
-- the tally (counted streams and points), invites, the CHOEAEDOL first-save
-- flag, whether a streaming source is saved, and the newest recorded play
-- (any song; the hub only ever shows it coarsely). Source names, usernames
-- and PINs never leave this function: only booleans and a timestamp.
-- "Saved" follows resolvedAgentStreamSource (lib/streams.ts): ListenBrainz
-- when it's the selected feed and named; stats.fm / Musicat when linked;
-- otherwise the direct feed, which needs a webhook PIN.
create or replace function public.rc_lib_team_hub(p_team text)
returns table (
  agent_no text, socials_public boolean, gda boolean, source_saved boolean, last_play bigint,
  lib integer, rapline integer, lib_counted integer, rap_counted integer, stream_points integer,
  invited integer, qualified integer
)
language sql stable security definer set search_path = public as $$
  select m.agent_no, m.socials_public, m.choeaedol_first_at is not null,
    case
      when coalesce(a.stream_source_preference, 'lb') not in ('direct', 'statsfm', 'musicat')
           and coalesce(btrim(a.lb_username), '') <> '' then true
      when coalesce(btrim(a.statsfm_username), '') <> '' or coalesce(btrim(a.musicat_public_id), '') <> '' then true
      else a.scrobble_pin is not null
    end,
    (select s.listened_at::bigint from rc_scrobbles s where s.agent_no = m.agent_no order by s.listened_at desc limit 1),
    coalesce(t.lib, 0), coalesce(t.rapline, 0), coalesce(t.lib_counted, 0), coalesce(t.rap_counted, 0), coalesce(t.points, 0),
    coalesce(i.invited, 0)::int, coalesce(i.qualified, 0)::int
  from rc_lib_members m
  join rc_agents a on a.agent_no = m.agent_no
  -- Same rule as the scoreboard total: a tally row counts for the side it
  -- was counted under (a pass taken after the last count joins on the next).
  left join rc_lib_tally t on t.agent_no = m.agent_no and t.team = m.team
  left join (
    select inviter, count(*) filter (where status <> 'rejected') as invited, count(*) filter (where status = 'qualified') as qualified
      from rc_lib_invites group by inviter
  ) i on i.inviter = m.agent_no
  where m.team = p_team and p_team in ('love', 'people');
$$;

alter table public.rc_lib_team_messages enable row level security;
alter table public.rc_lib_team_reports enable row level security;
alter table public.rc_lib_team_reactions enable row level security;
revoke all on public.rc_lib_team_messages, public.rc_lib_team_reports, public.rc_lib_team_reactions from public, anon, authenticated;
grant select, insert, update, delete on public.rc_lib_team_messages, public.rc_lib_team_reports, public.rc_lib_team_reactions to service_role;

revoke all on function public.rc_lib_team_ping(text) from public, anon, authenticated;
revoke all on function public.rc_lib_team_send(text, text, bigint, timestamptz) from public, anon, authenticated;
revoke all on function public.rc_lib_team_react(text, bigint, text, timestamptz) from public, anon, authenticated;
revoke all on function public.rc_lib_team_report(text, bigint, text) from public, anon, authenticated;
revoke all on function public.rc_lib_team_read(text, bigint) from public, anon, authenticated;
revoke all on function public.rc_lib_team_hub(text) from public, anon, authenticated;
grant execute on function public.rc_lib_team_ping(text) to service_role;
grant execute on function public.rc_lib_team_send(text, text, bigint, timestamptz) to service_role;
grant execute on function public.rc_lib_team_react(text, bigint, text, timestamptz) to service_role;
grant execute on function public.rc_lib_team_report(text, bigint, text) to service_role;
grant execute on function public.rc_lib_team_read(text, bigint) to service_role;
grant execute on function public.rc_lib_team_hub(text) to service_role;
