-- Friends Phase 1: more about each friend, same one query.
--
-- The Friends list (rc_friends_page / rc_friends_by_keys, migration
-- 20261208120000) now also carries, per friend:
--   mode     their streaming mode (already public on their Agent Card)
--   x.brk    on leave right now ("On a break": no dates, no reason)
--   x.sd     Korean calendar days since their latest play (0 = today)
--   x.ch     ARMY Bomb charge, only when they chose to share it
--   x.bp     their newest open City Bulletin post (id + board)
--   pd       activation + extension of the district they show, for the
--            "ends in 8h" line (the edge function works out the deadline
--            with the same districtDeadline() the game uses)
--
-- Privacy is decided here, so a hidden value never leaves the database:
--   • Appear Offline, or being on leave, hides streaming activity;
--   • charge is sent only when the friend turned on "Share my ARMY Bomb
--     charge with friends" (card_share_charge, off by default) and is not on
--     leave; the edge function turns it into low / dark and drops the rest;
--   • the deadline only comes with a district the friend shows
--     (card_show_district), as the district itself always has.
--
-- Cost: per friend on the page (30 at most), one leave lookup
-- (rc_player_leaves_agent_idx), one newest-play lookup
-- (idx_rc_scrobbles_agent: agent_no, listened_at desc), one charge row
-- (primary key, only when shared) and one Bulletin lookup
-- (rc_bulletin_agent_idx). Nothing is added to the game poll.

alter table public.rc_players add column if not exists card_share_charge boolean not null default false;

-- The Phase 1 extras for one friend, already filtered for privacy.
create or replace function public.rc_friend_extra(p_no text, p_offline boolean, p_share boolean, p_cells integer)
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
            order by b.created_at desc limit 1)))
  from lv;
$$;

-- Same pages as before (order, limits, district privacy unchanged), plus
-- mode, pd and x.
create or replace function public.rc_friends_page(p_me text, p_offset int default 0, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = public as $$
  with fr as (
    select p.agent_no, p.codename, p.card_key, p.equipped_badge_id, p.avatar_crop, p.card_live, p.card_show_district, p.last_seen_at,
           p.mode, p.appear_offline, p.card_share_charge, p.charge_cells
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
      'x', public.rc_friend_extra(fr.agent_no, fr.appear_offline, fr.card_share_charge, fr.charge_cells))
      order by fr.last_seen_at desc nulls last, fr.agent_no), '[]')
    from fr left join public.rc_player_districts d on d.agent_no = fr.agent_no and d.status = 'active';
$$;

create or replace function public.rc_friends_by_keys(p_me text, p_keys uuid[])
returns jsonb language sql stable security definer set search_path = public as $$
  with k as (select key, ord from unnest(p_keys[1:50]) with ordinality as u(key, ord)),
  fr as (
    select k.ord, p.agent_no, p.codename, p.card_key, p.equipped_badge_id, p.avatar_crop, p.card_live, p.card_show_district,
           p.mode, p.appear_offline, p.card_share_charge, p.charge_cells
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
      'x', public.rc_friend_extra(fr.agent_no, fr.appear_offline, fr.card_share_charge, fr.charge_cells))
      order by fr.ord), '[]')
    from fr left join public.rc_player_districts d on d.agent_no = fr.agent_no and d.status = 'active';
$$;

revoke all on function public.rc_friend_extra(text, boolean, boolean, integer) from public, anon, authenticated;
grant execute on function public.rc_friend_extra(text, boolean, boolean, integer) to service_role;
-- CREATE OR REPLACE keeps the page functions' grants; re-asserted anyway.
revoke all on function public.rc_friends_page(text, int, int), public.rc_friends_by_keys(text, uuid[]) from public, anon, authenticated;
grant execute on function public.rc_friends_page(text, int, int), public.rc_friends_by_keys(text, uuid[]) to service_role;
