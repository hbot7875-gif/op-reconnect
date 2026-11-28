-- LOVE IS BLIND? — forbidden words (RUN BTS style).
--
-- Before each round every agent on a side may suggest ONE word the other
-- side can't say that round (they can change it up to 3 times). The side's
-- word is its most-suggested one; the Edge Function picks it and reveals
-- both when the round opens (rules: lib/love-is-blind-rules.js).
-- Saying the word: the message is kept, marked splash, and costs the
-- speaker's team 1 debate point — at most 3 per agent per round, enforced
-- here under the agent's chat lock. Event-only tables; nothing touches
-- goals, quests, XP or plays.

alter table public.rc_lib_messages add column if not exists splash boolean not null default false;
alter table public.rc_lib_messages add column if not exists penalty boolean not null default false;
create index if not exists rc_lib_messages_penalty_idx on public.rc_lib_messages (round, agent_no) where penalty;

create table if not exists public.rc_lib_word_picks (
  round       smallint not null check (round between 1 and 3),
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  team        text not null check (team in ('love', 'people')),
  word        text not null check (char_length(word) between 3 and 15 and word = lower(word) and word !~ '\s'),
  changes     smallint not null default 0 check (changes between 0 and 3),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (round, agent_no)
);
create index if not exists rc_lib_word_picks_tally_idx on public.rc_lib_word_picks (round, team, word);

-- Admin veto (before the round opens only — the Edge Function checks the
-- time): the word drops out and the side's next most-suggested word wins.
create table if not exists public.rc_lib_word_vetoes (
  round      smallint not null check (round between 1 and 3),
  team       text not null check (team in ('love', 'people')),
  word       text not null,
  vetoed_at  timestamptz not null default now(),
  primary key (round, team, word)
);

-- Suggest / change. p_from .. p_until is the round's suggestion window
-- (from the event config). One row per agent per round; 3 changes max.
create or replace function public.rc_lib_word_pick(
  p_agent_no text, p_round smallint, p_word text, p_from timestamptz, p_until timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m rc_lib_members;
  cur rc_lib_word_picks;
begin
  perform pg_advisory_xact_lock(hashtext('rc_lib_word:' || p_agent_no));
  select * into m from rc_lib_members where agent_no = p_agent_no;
  if m.team is null then return jsonb_build_object('ok', false, 'error', 'team_required'); end if;
  if now() < p_from or now() >= p_until then return jsonb_build_object('ok', false, 'error', 'picks_closed'); end if;
  if exists (select 1 from rc_lib_word_vetoes where round = p_round and team = m.team and word = p_word) then
    return jsonb_build_object('ok', false, 'error', 'word_vetoed');
  end if;
  select * into cur from rc_lib_word_picks where round = p_round and agent_no = p_agent_no;
  if cur.agent_no is null then
    insert into rc_lib_word_picks (round, agent_no, team, word) values (p_round, p_agent_no, m.team, p_word);
    return jsonb_build_object('ok', true, 'word', p_word, 'changesLeft', 3);
  end if;
  if cur.word = p_word then
    return jsonb_build_object('ok', true, 'word', p_word, 'changesLeft', 3 - cur.changes);
  end if;
  if cur.changes >= 3 then return jsonb_build_object('ok', false, 'error', 'no_changes_left', 'word', cur.word); end if;
  update rc_lib_word_picks set word = p_word, changes = changes + 1, updated_at = now()
   where round = p_round and agent_no = p_agent_no;
  return jsonb_build_object('ok', true, 'word', p_word, 'changesLeft', 3 - cur.changes - 1);
end $$;

-- Suggestions grouped per side (vetoed words left out). first_at = when the
-- word's current backers first settled on it (the tie-break).
create or replace function public.rc_lib_word_tally(p_round smallint)
returns table (team text, word text, votes int, first_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.team, p.word, count(*)::int, min(p.updated_at)
    from rc_lib_word_picks p
   where p.round = p_round
     and not exists (select 1 from rc_lib_word_vetoes v where v.round = p.round and v.team = p.team and v.word = p.word)
   group by p.team, p.word
$$;

-- Send, now with the splash flag from the Edge Function (it has matched the
-- text against the word revealed for the sender's side). Same checks as
-- before; the penalty is decided here, under the agent's lock, so a burst
-- of sends can never cost more than 3 per agent per round.
drop function if exists public.rc_lib_chat_send(text, smallint, text, bigint, boolean, text, timestamptz, timestamptz);
create or replace function public.rc_lib_chat_send(
  p_agent_no text, p_round smallint, p_body text, p_reply_to bigint,
  p_qualifies boolean, p_arg_key text, p_opens timestamptz, p_closes timestamptz,
  p_splash boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m rc_lib_members;
  r rc_lib_room;
  last_at timestamptz;
  last_body text;
  minute_count int;
  oldest timestamptz;
  q boolean := coalesce(p_qualifies, false);
  sp boolean := coalesce(p_splash, false);
  pen boolean := false;
  used int := 0;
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
  if q then perform pg_advisory_xact_lock(hashtext('rc_lib_arg:' || p_round || ':' || coalesce(p_arg_key, ''))); end if;
  if q and exists (select 1 from rc_lib_messages
                    where round = p_round and qualifies and arg_key = p_arg_key and status <> 'removed') then
    q := false;
  end if;
  if sp then
    select count(*) into used from rc_lib_messages
     where round = p_round and agent_no = p_agent_no and penalty and status <> 'removed';
    pen := used < 3;
    if pen then used := used + 1; end if;
  end if;
  insert into rc_lib_messages (round, agent_no, team, body, reply_to, qualifies, arg_key, splash, penalty)
  values (p_round, p_agent_no, m.team, p_body, p_reply_to, q, case when q then p_arg_key end, sp, pen)
  returning id into new_id;
  perform rc_lib_ping();
  return jsonb_build_object('ok', true, 'id', new_id, 'qualifies', q, 'splash', sp, 'penalty', pen, 'penalties', used);
end $$;

alter table public.rc_lib_word_picks enable row level security;
alter table public.rc_lib_word_vetoes enable row level security;
revoke all on public.rc_lib_word_picks, public.rc_lib_word_vetoes from public, anon, authenticated;
grant select, insert, update, delete on public.rc_lib_word_picks, public.rc_lib_word_vetoes to service_role;
revoke all on function public.rc_lib_word_pick(text, smallint, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.rc_lib_word_tally(smallint) from public, anon, authenticated;
revoke all on function public.rc_lib_chat_send(text, smallint, text, bigint, boolean, text, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.rc_lib_word_pick(text, smallint, text, timestamptz, timestamptz) to service_role;
grant execute on function public.rc_lib_word_tally(smallint) to service_role;
grant execute on function public.rc_lib_chat_send(text, smallint, text, bigint, boolean, text, timestamptz, timestamptz, boolean) to service_role;
