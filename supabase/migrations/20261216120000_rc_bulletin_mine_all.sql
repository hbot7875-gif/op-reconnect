-- City Bulletin: on the All notices tab (the default view) the board leaves
-- the viewer's own posts out of the list, and 'mine' only matched one
-- category, so their own post showed nowhere. 'mine' now also answers for
-- 'all': their open post (newest first), else one resolved in the last 3 days.
-- Only that condition changes; the rest of the function is as in
-- 20261211120000_rc_city_bulletin.sql.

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
       where b.agent_no = p_viewer and (p_kind = 'all' or b.kind = p_kind)
         and (b.status = 'open' or (b.status = 'resolved' and b.resolved_at > now() - interval '3 days'))
       order by (b.status = 'open') desc, b.created_at desc limit 1));
$$;
