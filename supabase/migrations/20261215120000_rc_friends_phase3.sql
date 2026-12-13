-- Friends Phase 3: War of Cards invites and Backup Pass "Ask a friend".
--
-- Both ride on Friend Signals (20261214120000): a row in rc_friend_signals,
-- delivered on the friend's own poll through friend_signal.sig. Nothing
-- here creates a reservation or a second request lifecycle:
--   • woc     an invite to the sender's open War of Cards room (ref = room id,
--             ctx.code = room code). Shown at most 30 minutes, and only while
--             the room is still waiting with a free seat and no round has
--             started since the invite (room/seat triggers below drop it at
--             once). Joining is the normal join by code, every normal check.
--   • backup  a personal note about the sender's normal public Backup Pass
--             request (ref = request id). Shown only while that request is
--             still open (nobody joined, not expired). Accept is the normal
--             rc_backup_join; the first helper to join wins, as always.
-- Limits, under the same pair lock as other friend actions:
--   friends only; never to a friend on leave; 20 signals a day per sender
--   (shared with Phase 2); woc once per 10 minutes per friend; backup up to
--   3 friends per request, each friend once per request, and the same friend
--   not asked about the same goal again within 7 days.
--
-- Also closes the block gap in rc_backup_join: an agent blocked either way
-- can no longer join the other's request (the open list filters the same
-- pairs in backup-pass.ts).

alter table public.rc_friend_signals drop constraint if exists rc_friend_signals_kind_check;
alter table public.rc_friend_signals add constraint rc_friend_signals_kind_check
  check (kind in ('charge', 'checkin', 'cheer', 'congrats', 'thanks', 'woc', 'backup'));
alter table public.rc_friend_signals drop constraint if exists rc_friend_signals_ref;
alter table public.rc_friend_signals add constraint rc_friend_signals_ref
  check ((kind in ('cheer', 'congrats', 'woc', 'backup')) = (ref is not null));
drop index if exists public.rc_friend_signals_once_idx;
create unique index if not exists rc_friend_signals_once_idx on public.rc_friend_signals (from_no, to_no, kind, ref) where kind in ('cheer', 'congrats', 'backup');
drop index if exists public.rc_friend_signals_ref_idx;
create index if not exists rc_friend_signals_ref_idx on public.rc_friend_signals (ref) where kind in ('woc', 'backup');

-- Thanks only answers Phase 2 signals (an invite is answered by joining).
create or replace function public.rc_friend_thanks(p_me text, p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record; senders text[]; n int := 0;
begin
  select coalesce(array_agg(distinct s.from_no order by s.from_no), '{}') into senders
    from public.rc_friend_signals s
   where s.id = any (p_ids[1:12]) and s.to_no = p_me and s.kind in ('charge', 'checkin', 'cheer', 'congrats');
  perform 1 from public.rc_players where agent_no = any (senders || p_me) order by agent_no for no key update;
  for r in
    select s.id, s.from_no from public.rc_friend_signals s
     where s.id = any (p_ids[1:12]) and s.to_no = p_me and s.kind in ('charge', 'checkin', 'cheer', 'congrats')
       and exists (select 1 from public.rc_friends f where f.agent_no = p_me and f.friend_no = s.from_no)
  loop
    insert into public.rc_friend_signals (from_no, to_no, kind, reply_to) values (p_me, r.from_no, 'thanks', r.id)
      on conflict (reply_to) where kind = 'thanks' do nothing;
    if found then n := n + 1; end if;
  end loop;
  perform public.rc_friend_signal_refresh(x) from unnest(senders || p_me) x;
  return jsonb_build_object('ok', true, 'sent', n);
end $$;

-- The bell, as in 20261214120000, plus: War of Cards invites for 30
-- minutes, and Backup Pass asks only while the request is still open.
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
                   -- (CASE so only woc refs, always room ids, are cast to uuid.)
                   and case when s.kind = 'woc' then s.created_at > now() - interval '30 minutes'
                          and exists (select 1 from public.rc_run_ami_rooms r where r.id = s.ref::uuid and r.status = 'waiting'
                                        -- no round started since the invite (the room's own match links, by key)
                                        and not exists (select 1 from public.rc_run_ami_matches m
                                                         where m.id in (r.current_match_id, r.last_match_id) and m.started_at > s.created_at))
                          and (select count(*) from public.rc_run_ami_seats st where st.room_id = s.ref::uuid and st.left_at is null) < 4
                          and not exists (select 1 from public.rc_run_ami_seats st where st.room_id = s.ref::uuid and st.left_at is null and st.agent_no = p_agent)
                        else true end
                   and (s.kind <> 'backup' or exists (select 1 from public.rc_backup_requests b
                          where b.id::text = s.ref and b.status = 'open' and b.expires_at > now()))
                 order by s.created_at desc limit 12) s
          join public.rc_players f on f.agent_no = s.from_no), '[]'))
   where p.agent_no = p_agent;
$$;

-- Send a War of Cards invite or a Backup Pass ask. The edge function has
-- already checked the room (open, the sender seated, a free seat, the friend
-- allowed in) or built the ask from the sender's own open request; this
-- re-checks the request and enforces friendship, leave and every limit.
create or replace function public.rc_friend_invite(p_me text, p_other text, p_kind text, p_ref text, p_ctx jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a text := least(p_me, p_other); b text := greatest(p_me, p_other);
  req public.rc_backup_requests;
begin
  if p_me = p_other or p_kind not in ('woc', 'backup') or p_ref is null then
    return jsonb_build_object('ok', false, 'error', 'bad_signal');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(a || '|' || b, 0));
  if not exists (select 1 from public.rc_friends where agent_no = p_me and friend_no = p_other) then
    return jsonb_build_object('ok', false, 'error', 'not_friends');
  end if;
  perform 1 from public.rc_players where agent_no = p_other for no key update;
  if exists (select 1 from public.rc_player_leaves l where l.agent_no = p_other and l.ends_at > now() and l.starts_at <= now()
               and (l.ended_at is null or l.ended_at > now())) then
    return jsonb_build_object('ok', false, 'error', 'not_available');
  end if;
  if (select count(*) from public.rc_friend_signals where from_no = p_me and kind <> 'thanks' and created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'too_many_today');
  end if;
  if p_kind = 'woc' then
    if exists (select 1 from public.rc_friend_signals where from_no = p_me and to_no = p_other and kind = 'woc' and created_at > now() - interval '10 minutes') then
      return jsonb_build_object('ok', false, 'error', 'sent_recently');
    end if;
  else
    -- The sender's own request, still open to anyone.
    select * into req from public.rc_backup_requests where id::text = p_ref for share;
    if not found or req.owner_agent_no <> p_me then return jsonb_build_object('ok', false, 'error', 'no_open_request'); end if;
    if req.status <> 'open' or req.expires_at <= now() then return jsonb_build_object('ok', false, 'error', 'request_taken'); end if;
    if exists (select 1 from public.rc_backup_requests where helper_agent_no = p_other and status = 'joined') then
      return jsonb_build_object('ok', false, 'error', 'friend_busy');
    end if;
    if exists (select 1 from public.rc_friend_signals where from_no = p_me and to_no = p_other and kind = 'backup' and ref = p_ref) then
      return jsonb_build_object('ok', false, 'error', 'sent_recently');
    end if;
    if (select count(*) from public.rc_friend_signals where from_no = p_me and kind = 'backup' and ref = p_ref) >= 3 then
      return jsonb_build_object('ok', false, 'error', 'ask_limit');
    end if;
    if exists (select 1 from public.rc_friend_signals s join public.rc_backup_requests o on o.id::text = s.ref
                where s.from_no = p_me and s.to_no = p_other and s.kind = 'backup' and s.created_at > now() - interval '7 days'
                  and o.district_id = req.district_id and o.goal_ref = req.goal_ref) then
      return jsonb_build_object('ok', false, 'error', 'asked_this_goal');
    end if;
  end if;
  insert into public.rc_friend_signals (from_no, to_no, kind, ref, ctx) values (p_me, p_other, p_kind, p_ref, p_ctx);
  perform public.rc_friend_signal_refresh(p_other);
  return jsonb_build_object('ok', true);
end $$;

-- Friends with what the invite pickers need (edge function only; agent
-- numbers never leave it). For the sender's open Backup Pass request
-- (p_request, may be null): asked = already asked about it, goal = asked
-- about this same goal in the last 7 days, busy = helping someone now.
create or replace function public.rc_friend_invite_list(p_me text, p_request text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with req as (select * from public.rc_backup_requests where id::text = p_request and owner_agent_no = p_me)
  select coalesce(jsonb_agg(jsonb_build_object(
      'no', p.agent_no, 'cardKey', p.card_key, 'codename', p.codename, 'badgeId', p.equipped_badge_id, 'crop', p.avatar_crop,
      'brk', exists (select 1 from public.rc_player_leaves l where l.agent_no = p.agent_no and l.ends_at > now() and l.starts_at <= now()
                       and (l.ended_at is null or l.ended_at > now())),
      'busy', exists (select 1 from public.rc_backup_requests h where h.helper_agent_no = p.agent_no and h.status = 'joined'),
      'asked', exists (select 1 from public.rc_friend_signals s where s.from_no = p_me and s.to_no = p.agent_no and s.kind = 'backup' and s.ref = p_request),
      'goal', exists (select 1 from public.rc_friend_signals s join public.rc_backup_requests o on o.id::text = s.ref, req
                       where s.from_no = p_me and s.to_no = p.agent_no and s.kind = 'backup' and s.created_at > now() - interval '7 days'
                         and s.ref <> p_request and o.district_id = req.district_id and o.goal_ref = req.goal_ref),
      'woc', (select max(s.created_at) from public.rc_friend_signals s where s.from_no = p_me and s.to_no = p.agent_no and s.kind = 'woc'
                and s.created_at > now() - interval '10 minutes'))
      order by p.last_seen_at desc nulls last, p.agent_no), '[]')
    from public.rc_friends f join public.rc_players p on p.agent_no = f.friend_no
   where f.agent_no = p_me;
$$;

-- When a request stops being open (someone joined, it closed or expired),
-- the friends who were asked lose the card on their next poll.
create or replace function public.rc_backup_asks_refresh() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'open' and new.status is distinct from 'open' then
    perform public.rc_friend_signal_refresh(s.to_no)
       from (select distinct to_no from public.rc_friend_signals where kind = 'backup' and ref = new.id::text order by to_no) s;
  end if;
  return new;
end $$;
drop trigger if exists rc_backup_asks_refresh on public.rc_backup_requests;
create trigger rc_backup_asks_refresh after update of status on public.rc_backup_requests
  for each row execute function public.rc_backup_asks_refresh();

-- A War of Cards room that fills, starts, closes or goes away: the friends
-- invited in the last 30 minutes lose the card on their next poll.
create or replace function public.rc_woc_invites_refresh(p_room text) returns void
language sql security definer set search_path = public as $$
  select public.rc_friend_signal_refresh(x.to_no)
    from (select distinct to_no from public.rc_friend_signals
           where kind = 'woc' and ref = p_room and created_at > now() - interval '30 minutes' order by to_no) x;
$$;
create or replace function public.rc_woc_room_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then perform public.rc_woc_invites_refresh(old.id::text); return old; end if;
  if tg_table_name = 'rc_run_ami_rooms' then
    if new.status is distinct from old.status then perform public.rc_woc_invites_refresh(new.id::text); end if;
  else
    perform public.rc_woc_invites_refresh(new.room_id::text);
  end if;
  return new;
end $$;
drop trigger if exists rc_woc_room_changed on public.rc_run_ami_rooms;
create trigger rc_woc_room_changed after update of status or delete on public.rc_run_ami_rooms
  for each row execute function public.rc_woc_room_changed();
drop trigger if exists rc_woc_seat_changed on public.rc_run_ami_seats;
create trigger rc_woc_seat_changed after insert or update of left_at on public.rc_run_ami_seats
  for each row execute function public.rc_woc_room_changed();

-- rc_backup_join exactly as live, plus the block check.
create or replace function public.rc_backup_join(p_request_id uuid, p_helper text)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_row rc_backup_requests%rowtype;
begin
  select * into v_row from rc_backup_requests where id = p_request_id for update;
  if not found then return jsonb_build_object('success', false, 'error', 'not_found'); end if;
  if v_row.status != 'open' then return jsonb_build_object('success', false, 'error', 'not_open'); end if;
  if v_row.owner_agent_no = p_helper then return jsonb_build_object('success', false, 'error', 'cannot_help_self'); end if;
  if v_row.expires_at <= now() then return jsonb_build_object('success', false, 'error', 'expired'); end if;

  -- Blocked either way: the request isn't there for them (same answer as
  -- a request that doesn't exist, so a block isn't revealed).
  if exists (select 1 from rc_social_blocks
              where (agent_no = v_row.owner_agent_no and blocked_no = p_helper) or (agent_no = p_helper and blocked_no = v_row.owner_agent_no)) then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  if exists (select 1 from rc_backup_requests where helper_agent_no = p_helper and status = 'joined') then
    return jsonb_build_object('success', false, 'error', 'already_helping_elsewhere');
  end if;

  -- Same owner+helper pair may never redo the exact same goal — but only
  -- once something real happened (a completed or banked-with-credit prior
  -- attempt). A prior pairing that refunded with zero contribution never
  -- meaningfully "used" the goal, so it doesn't block a retry.
  if exists (
    select 1 from rc_backup_requests
     where owner_agent_no = v_row.owner_agent_no and helper_agent_no = p_helper and goal_ref = v_row.goal_ref
       and (status = 'complete' or banked_credit > 0)
  ) then
    return jsonb_build_object('success', false, 'error', 'already_paired_this_goal');
  end if;

  update rc_backup_requests set status = 'joined', helper_agent_no = p_helper, joined_at = now()
    where id = p_request_id;
  return jsonb_build_object('success', true);
end;
$function$;

revoke all on function public.rc_friend_invite(text, text, text, text, jsonb), public.rc_friend_invite_list(text, text),
  public.rc_backup_asks_refresh(), public.rc_woc_invites_refresh(text), public.rc_woc_room_changed(), public.rc_backup_join(uuid, text), public.rc_friend_thanks(text, bigint[]),
  public.rc_friend_signal_refresh(text, jsonb) from public, anon, authenticated;
grant execute on function public.rc_friend_invite(text, text, text, text, jsonb), public.rc_friend_invite_list(text, text),
  public.rc_backup_join(uuid, text), public.rc_friend_thanks(text, bigint[]), public.rc_friend_signal_refresh(text, jsonb) to service_role;
