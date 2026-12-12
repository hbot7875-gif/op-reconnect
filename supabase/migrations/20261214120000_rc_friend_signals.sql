-- Friends Phase 2: Friend Signals.
--
-- One-tap, preset signals between friends: charge reminder, check in,
-- cheer, restored congratulations, and a 💜 Thanks back. No free text.
--
-- Delivery needs no new request: the newest signals to an agent (7 days,
-- at most 12, from current friends only) ride on their own player row's
-- friend_signal ('sig'), which the game poll already reads. The app keeps
-- its own "seen" mark on the device, as it does for friend requests.
--
-- Every rule is enforced here, once, under the pair lock friend actions and
-- blocks already use:
--   • friends only (a block or removal ends the friendship, so it also
--     stops signals both ways and hides old ones);
--   • charge reminder and check in only when the friend has Friend
--     reminders on (rc_players.friend_reminders, default on);
--   • charge reminder, check in and cheer never while the friend is on leave;
--   • cooldowns: charge once per 24 h per friend and one charge reminder per
--     12 h for the friend from anyone; check in once per 3 days per friend;
--     cheer once per district attempt; congrats once per restored district;
--     20 signals a day per sender; one Thanks per received signal.
-- The edge function decides whether a signal fits the friend's state right
-- now (the same rules that show the button) and passes the attempt key.

alter table public.rc_players add column if not exists friend_reminders boolean not null default true;

create table if not exists public.rc_friend_signals (
  id         bigint generated always as identity primary key,
  from_no    text not null references public.rc_players (agent_no) on delete cascade,
  to_no      text not null references public.rc_players (agent_no) on delete cascade,
  kind       text not null check (kind in ('charge', 'checkin', 'cheer', 'congrats', 'thanks')),
  ref        text,      -- cheer: district|attempt day; congrats: district|restore day
  ctx        jsonb,     -- what the card shows: { d district name, p %, h hours left }
  reply_to   bigint references public.rc_friend_signals (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint rc_friend_signals_not_self check (from_no <> to_no),
  constraint rc_friend_signals_ref check ((kind in ('cheer', 'congrats')) = (ref is not null)),
  constraint rc_friend_signals_reply check ((kind = 'thanks') = (reply_to is not null))
);
create index if not exists rc_friend_signals_to_idx on public.rc_friend_signals (to_no, created_at desc);
create index if not exists rc_friend_signals_from_idx on public.rc_friend_signals (from_no, created_at desc);
create unique index if not exists rc_friend_signals_once_idx on public.rc_friend_signals (from_no, to_no, kind, ref) where kind in ('cheer', 'congrats');
create unique index if not exists rc_friend_signals_thanks_idx on public.rc_friend_signals (reply_to) where kind = 'thanks';

alter table public.rc_friend_signals enable row level security;
revoke all on public.rc_friend_signals from public, anon, authenticated;
grant select on public.rc_friend_signals to service_role;

-- The bell counter, now with the newest signals ('sig'). Everything else is
-- exactly as before (migration 20261208120000). 't' = already thanked.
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
           order by e->>'at' desc limit 5) x), '[]'),
      'sig', coalesce((
        select jsonb_agg(jsonb_build_object('i', s.id, 'k', s.kind, 'c', f.codename, 'ck', f.card_key, 'at', s.created_at, 'x', s.ctx,
                 't', exists (select 1 from public.rc_friend_signals t where t.kind = 'thanks' and t.reply_to = s.id))
                 order by s.created_at desc)
          from (select * from public.rc_friend_signals s
                 where s.to_no = p_agent and s.created_at > now() - interval '7 days'
                   and exists (select 1 from public.rc_friends fr where fr.agent_no = p_agent and fr.friend_no = s.from_no)
                 order by s.created_at desc limit 12) s
          join public.rc_players f on f.agent_no = s.from_no), '[]'))
   where p.agent_no = p_agent;
$$;

-- Send one signal (not Thanks). p_ref: the attempt key for cheer/congrats.
-- Returns { ok, error }.
create or replace function public.rc_friend_signal_send(p_me text, p_other text, p_kind text, p_ref text default null, p_ctx jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a text := least(p_me, p_other); b text := greatest(p_me, p_other);
  them public.rc_players;
  on_break boolean;
begin
  if p_me = p_other or p_kind not in ('charge', 'checkin', 'cheer', 'congrats') then
    return jsonb_build_object('ok', false, 'error', 'bad_signal');
  end if;
  if (p_kind in ('cheer', 'congrats')) <> (p_ref is not null) then return jsonb_build_object('ok', false, 'error', 'bad_signal'); end if;
  -- The pair lock friend actions and blocks take: a block landing now waits.
  perform pg_advisory_xact_lock(hashtextextended(a || '|' || b, 0));
  if not exists (select 1 from public.rc_friends where agent_no = p_me and friend_no = p_other) then
    return jsonb_build_object('ok', false, 'error', 'not_friends');
  end if;
  -- Lock the friend's row before counting, so a signal from someone else
  -- that commits meanwhile is seen (one charge reminder per 12 h) and the
  -- bell recount below includes it.
  select * into them from public.rc_players where agent_no = p_other for no key update;
  on_break := exists (select 1 from public.rc_player_leaves l where l.agent_no = p_other and l.ends_at > now() and l.starts_at <= now()
                        and (l.ended_at is null or l.ended_at > now()));
  if p_kind in ('charge', 'checkin') and them.friend_reminders is false then return jsonb_build_object('ok', false, 'error', 'not_available'); end if;
  if p_kind in ('charge', 'checkin', 'cheer') and on_break then return jsonb_build_object('ok', false, 'error', 'not_available'); end if;
  if (select count(*) from public.rc_friend_signals where from_no = p_me and kind <> 'thanks' and created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'too_many_today');
  end if;
  if p_kind = 'charge' then
    if exists (select 1 from public.rc_friend_signals where from_no = p_me and to_no = p_other and kind = 'charge' and created_at > now() - interval '24 hours') then
      return jsonb_build_object('ok', false, 'error', 'sent_recently');
    end if;
    if exists (select 1 from public.rc_friend_signals where to_no = p_other and kind = 'charge' and created_at > now() - interval '12 hours') then
      return jsonb_build_object('ok', false, 'error', 'reminded_recently');
    end if;
  elsif p_kind = 'checkin' then
    if exists (select 1 from public.rc_friend_signals where from_no = p_me and to_no = p_other and kind = 'checkin' and created_at > now() - interval '3 days') then
      return jsonb_build_object('ok', false, 'error', 'sent_recently');
    end if;
  elsif exists (select 1 from public.rc_friend_signals where from_no = p_me and to_no = p_other and kind = p_kind and ref = p_ref) then
    return jsonb_build_object('ok', false, 'error', 'sent_recently');
  end if;
  insert into public.rc_friend_signals (from_no, to_no, kind, ref, ctx) values (p_me, p_other, p_kind, p_ref, p_ctx);
  perform public.rc_friend_signal_refresh(p_other);
  return jsonb_build_object('ok', true);
end $$;

-- 💜 Thanks for signals the caller received (at most 12 at once). Each
-- signal can be thanked once, only while its sender is still a friend.
-- Returns { ok, sent }.
create or replace function public.rc_friend_thanks(p_me text, p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; senders text[]; n int := 0;
begin
  select coalesce(array_agg(distinct s.from_no order by s.from_no), '{}') into senders
    from public.rc_friend_signals s
   where s.id = any (p_ids[1:12]) and s.to_no = p_me and s.kind <> 'thanks';
  -- Rows in agent order (the order rc_friend_signal_pair uses), then insert.
  perform 1 from public.rc_players where agent_no = any (senders || p_me) order by agent_no for no key update;
  for r in
    select s.id, s.from_no from public.rc_friend_signals s
     where s.id = any (p_ids[1:12]) and s.to_no = p_me and s.kind <> 'thanks'
       and exists (select 1 from public.rc_friends f where f.agent_no = p_me and f.friend_no = s.from_no)
  loop
    insert into public.rc_friend_signals (from_no, to_no, kind, reply_to) values (p_me, r.from_no, 'thanks', r.id)
      on conflict (reply_to) where kind = 'thanks' do nothing;
    if found then n := n + 1; end if;
  end loop;
  perform public.rc_friend_signal_refresh(x) from unnest(senders || p_me) x;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- Phase 1 extras plus what the Friends row needs to offer a signal:
--   nr   the friend turned Friend reminders off (no Charge / Check in)
--   rs   a district they restored in the last 48 h (shown districts only)
--   sent kinds I sent this friend in the last 3 days, newest time each
--   refs cheer/congrats attempt keys I already sent them
--   rem  someone reminded them to charge in the last 12 h
create or replace function public.rc_friend_extra(p_me text, p_no text, p_offline boolean, p_share boolean, p_cells integer, p_show boolean, p_reminders boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  with lv as (
    select exists (
      select 1 from public.rc_player_leaves l
       where l.agent_no = p_no and l.ends_at > now() and l.starts_at <= now()
         and (l.ended_at is null or l.ended_at > now())) as on_break
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'brk', case when lv.on_break then true end,
    'sd', case when not lv.on_break and not coalesce(p_offline, false) then (
        select (now() at time zone 'Asia/Seoul')::date - (to_timestamp(max(s.listened_at)) at time zone 'Asia/Seoul')::date
          from public.rc_scrobbles s where s.agent_no = p_no) end,
    'ch', case when coalesce(p_share, false) and not lv.on_break then (
        select jsonb_build_object('u', c.charged_until, 'af', c.auto_feed, 'cells', coalesce(p_cells, 0))
          from public.rc_agent_charge c where c.agent_no = p_no) end,
    'bp', (select jsonb_build_object('id', b.id, 'k', b.kind)
             from public.rc_bulletin_posts b
            where b.agent_no = p_no and b.status = 'open' and b.hidden_at is null and b.expires_at > now()
            order by b.created_at desc limit 1),
    'nr', case when p_reminders is false then true end,
    'rs', case when p_show is not false then (
        select jsonb_build_object('d', d.district_id, 'at', d.completed_at)
          from public.rc_player_districts d
         where d.agent_no = p_no and d.status = 'restored' and d.completed_at > now() - interval '48 hours'
         order by d.completed_at desc limit 1) end,
    'sent', (select jsonb_object_agg(kind, at) from (
        select kind, max(created_at) at from public.rc_friend_signals
         where from_no = p_me and to_no = p_no and kind <> 'thanks' and created_at > now() - interval '3 days'
         group by kind) s),
    'refs', (select jsonb_agg(kind || ':' || ref) from public.rc_friend_signals
              where from_no = p_me and to_no = p_no and kind in ('cheer', 'congrats') and created_at > now() - interval '14 days'),
    'rem', case when exists (select 1 from public.rc_friend_signals
                              where to_no = p_no and kind = 'charge' and created_at > now() - interval '12 hours') then true end))
  from lv;
$$;

create or replace function public.rc_friends_page(p_me text, p_offset int default 0, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = public as $$
  with fr as (
    select p.agent_no, p.codename, p.card_key, p.equipped_badge_id, p.avatar_crop, p.card_live, p.card_show_district, p.last_seen_at,
           p.mode, p.appear_offline, p.card_share_charge, p.charge_cells, p.friend_reminders
      from public.rc_friends f join public.rc_players p on p.agent_no = f.friend_no
     where f.agent_no = p_me
     order by p.last_seen_at desc nulls last, p.agent_no
     offset greatest(p_offset, 0) limit least(greatest(p_limit, 1), 50)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'no', fr.agent_no, 'cardKey', fr.card_key, 'codename', fr.codename, 'badgeId', fr.equipped_badge_id, 'crop', fr.avatar_crop,
      'districtId', case when fr.card_show_district is not false then d.district_id end,
      'hidden', fr.card_show_district is false,
      'live', case when fr.card_show_district is not false then fr.card_live end,
      'mode', fr.mode,
      'pd', case when fr.card_show_district is not false and d.district_id is not null
                 then jsonb_build_object('a', d.activated_at, 'e', d.deadline_extended, 'h', d.deadline_extension_hours) end,
      'x', public.rc_friend_extra(p_me, fr.agent_no, fr.appear_offline, fr.card_share_charge, fr.charge_cells, fr.card_show_district is not false, fr.friend_reminders))
      order by fr.last_seen_at desc nulls last, fr.agent_no), '[]')
    from fr left join public.rc_player_districts d on d.agent_no = fr.agent_no and d.status = 'active';
$$;

create or replace function public.rc_friends_by_keys(p_me text, p_keys uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  with k as (select key, ord from unnest(p_keys[1:50]) with ordinality as u(key, ord)),
  fr as (
    select k.ord, p.agent_no, p.codename, p.card_key, p.equipped_badge_id, p.avatar_crop, p.card_live, p.card_show_district,
           p.mode, p.appear_offline, p.card_share_charge, p.charge_cells, p.friend_reminders
      from k join public.rc_players p on p.card_key = k.key
      join public.rc_friends f on f.agent_no = p_me and f.friend_no = p.agent_no
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'no', fr.agent_no, 'cardKey', fr.card_key, 'codename', fr.codename, 'badgeId', fr.equipped_badge_id, 'crop', fr.avatar_crop,
      'districtId', case when fr.card_show_district is not false then d.district_id end,
      'hidden', fr.card_show_district is false,
      'live', case when fr.card_show_district is not false then fr.card_live end,
      'mode', fr.mode,
      'pd', case when fr.card_show_district is not false and d.district_id is not null
                 then jsonb_build_object('a', d.activated_at, 'e', d.deadline_extended, 'h', d.deadline_extension_hours) end,
      'x', public.rc_friend_extra(p_me, fr.agent_no, fr.appear_offline, fr.card_share_charge, fr.charge_cells, fr.card_show_district is not false, fr.friend_reminders))
      order by fr.ord), '[]')
    from fr left join public.rc_player_districts d on d.agent_no = fr.agent_no and d.status = 'active';
$$;

-- The Phase 1 signature is no longer used by anything.
drop function if exists public.rc_friend_extra(text, boolean, boolean, integer);

-- Old signals go after 30 days (the bell only ever shows 7).
select cron.schedule('rc-friend-signals-cleanup', '17 4 * * *',
  $$delete from public.rc_friend_signals where created_at < now() - interval '30 days'$$);

revoke all on function public.rc_friend_signal_send(text, text, text, text, jsonb), public.rc_friend_thanks(text, bigint[]),
  public.rc_friend_extra(text, text, boolean, boolean, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.rc_friend_signal_send(text, text, text, text, jsonb), public.rc_friend_thanks(text, bigint[]),
  public.rc_friend_extra(text, text, boolean, boolean, integer, boolean, boolean) to service_role;
revoke all on function public.rc_friends_page(text, int, int), public.rc_friends_by_keys(text, uuid[]), public.rc_friend_signal_refresh(text, jsonb) from public, anon, authenticated;
grant execute on function public.rc_friends_page(text, int, int), public.rc_friends_by_keys(text, uuid[]), public.rc_friend_signal_refresh(text, jsonb) to service_role;
