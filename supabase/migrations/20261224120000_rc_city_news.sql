-- City News (lib/city-news-rules.js, lib/feed.ts).
--
-- 1. Two moments that are only written in SQL get their one City News row
--    from the same insert that already marks them, with the same key, so
--    neither can be announced twice:
--      * a Community Tag star (rc_ct_award_xp's ledger row, ctag:AGENT:TAG:STAR)
--      * War of Cards Champion Pro (rc_award_badge's
--        achievement_card_champion_pro:N badge row)
--    No XP, badge or reward changes: the triggers only add a feed row.
--    Flood guard: at most 6 of each per hour (normal is about 2-3 a day),
--    so a bulk backfill of ledger or badge rows cannot fill City News; the
--    stars and badges themselves are recorded as usual.
--
-- 2. Old ReConnect announcements. Until now every member logged their own
--    reconnect_completed row naming ONE other member (the first in the list,
--    whatever their status), so a team of 3 showed as two "A and B" lines.
--    New quests log one reconnect_team row with the team as it stood at
--    completion (feed.ts logQuestTeam). Old quests are merged into one row
--    ONLY where the team can be identified reliably:
--      * every old row maps to exactly one completed quest (same district,
--        the row's agent a joined member);
--      * at least the quest's required number of joined members (and 2), all of
--        them joined before it completed;
--      * every member verifiably stayed on: they still held (or restored)
--        the quest's district, or as a helper restored the district they
--        joined from after joining; and no recorded lapse on the quest's
--        district between joining and completion.
--    Anything else is left exactly as it was and is not announced: City News
--    reads only reconnect_team rows for quests, never the per-member rows.
--    Old rows are never deleted (Dear Diary and the admin diary read them);
--    merged ones only gain payload.mergedInto, which City News skips.

create or replace function public.rc_news_has_room(p_type text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select count(*) < 6 from rc_feed_events
  where event_type = p_type and created_at > now() - interval '1 hour'
$$;

create or replace function public.rc_news_ctag_star()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.rc_news_has_room('ctag_star') then return null; end if;
  insert into rc_feed_events (agent_no, event_type, payload, dedup_key)
  values (new.agent_no, 'ctag_star',
          jsonb_build_object('tag', new.meta->>'tag', 'stars', (new.meta->>'stars')::int),
          'feed:' || new.dedup_key)
  on conflict (dedup_key) do nothing;
  return null;
end $$;

drop trigger if exists rc_news_ctag_star on public.rc_xp_ledger;
create trigger rc_news_ctag_star after insert on public.rc_xp_ledger
  for each row when (new.source = 'community_tag')
  execute function public.rc_news_ctag_star();

create or replace function public.rc_news_war_champion()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_wins int;
begin
  v_wins := nullif(split_part(new.badge_id, ':', 2), '')::int;
  if v_wins is null or v_wins <= 0 then return null; end if;
  if not public.rc_news_has_room('war_champion') then return null; end if;
  insert into rc_feed_events (agent_no, event_type, payload, dedup_key)
  values (new.agent_no, 'war_champion', jsonb_build_object('wins', v_wins),
          'feed:war-champion:' || new.agent_no || ':' || v_wins)
  on conflict (dedup_key) do nothing;
  return null;
exception when invalid_text_representation then
  return null;
end $$;

drop trigger if exists rc_news_war_champion on public.rc_badges;
create trigger rc_news_war_champion after insert on public.rc_badges
  for each row when (new.badge_id like 'achievement\_card\_champion\_pro:%')
  execute function public.rc_news_war_champion();

revoke all on function public.rc_news_ctag_star(), public.rc_news_war_champion(), public.rc_news_has_room(text) from public, anon, authenticated;

-- ── 2. Merge old ReConnect rows where the team is certain ──────────────

drop table if exists _cn_legacy, _cn_row_mission, _cn_team;

create temp table _cn_legacy as
select e.id, e.agent_no, e.created_at,
       substring(e.dedup_key from '^feed:reconnect:[^:]+:(.+)$') as district_id
  from rc_feed_events e
 where e.event_type = 'reconnect_completed'
   and not (e.payload ? 'missionId') and not (e.payload ? 'mergedInto');

create temp table _cn_row_mission as
select l.id as row_id, min(m.id::text)::uuid as mission_id, min(l.created_at) as created_at
  from _cn_legacy l
  join rc_reconnect_participants p on p.agent_no = l.agent_no and p.status = 'joined'
  join rc_reconnect_missions m on m.id = p.mission_id and m.district_id = l.district_id
                              and m.status = 'complete' and m.completed_at is not null
 group by l.id
having count(distinct m.id) = 1;

create temp table _cn_team as
select m.id as mission_id, m.goal_id, m.completed_at,
       array_agg(p.agent_no order by p.joined_at, p.agent_no) as team
  from rc_reconnect_missions m
  join rc_reconnect_participants p on p.mission_id = m.id and p.status = 'joined'
 where m.id in (select mission_id from _cn_row_mission)
 group by m.id, m.goal_id, m.completed_at, m.required_agents, m.district_id
having count(*) >= m.required_agents
   and count(*) >= 2
   and bool_and(p.joined_at <= m.completed_at)
   and bool_and(
         ( exists (select 1 from rc_player_districts pd
                    where pd.agent_no = p.agent_no and pd.district_id = m.district_id
                      and pd.status in ('active', 'restored') and pd.activated_at <= m.completed_at)
        or exists (select 1 from rc_player_districts pd
                    where pd.agent_no = p.agent_no and pd.district_id <> m.district_id
                      and pd.status = 'restored' and pd.activated_at <= m.completed_at
                      and pd.completed_at >= p.joined_at) )
     and not exists (select 1 from rc_district_lapses x
                      where x.agent_no = p.agent_no and x.district_id = m.district_id
                        and x.lapsed_at between p.joined_at and m.completed_at));

insert into rc_feed_events (agent_no, event_type, payload, dedup_key, created_at)
select t.team[1], 'reconnect_team',
       jsonb_build_object('missionId', t.mission_id, 'goalId', t.goal_id, 'team', to_jsonb(t.team),
                          'quest', g.label, 'backfilled', true),
       'feed:reconnect-team:' || t.mission_id,
       (select min(r.created_at) from _cn_row_mission r where r.mission_id = t.mission_id)
  from _cn_team t
  left join rc_goals g on g.id = t.goal_id
on conflict (dedup_key) do nothing;

update rc_feed_events e
   set payload = e.payload || jsonb_build_object('mergedInto', r.mission_id)
  from _cn_row_mission r
 where e.id = r.row_id
   and r.mission_id in (select mission_id from _cn_team);

drop table _cn_legacy, _cn_row_mission, _cn_team;
