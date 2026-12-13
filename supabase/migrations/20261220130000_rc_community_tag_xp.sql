-- Community tag milestone XP. Each star of each community tag pays once:
-- 1★ 3 XP, 2★ 5, 3★ 10, 4★ 20, 5★ 30 (68 XP for all five), for Badge Maker,
-- Playlist Maker, ARMY Connector, HT Guide and HT Ambassador. Additive and
-- re-runnable; nothing existing changes.
--
--   • Paid by a trigger on rc_community_tags that fires only when one of the
--     five counts changes (the summary itself only changes when a
--     contribution does), so nothing polls and no read is added.
--   • Each milestone is one rc_xp_ledger row with the unique dedup key
--     ctag:AGENT:TAG:STAR, so a milestone can never pay twice, even if the
--     stars drop and come back, and concurrent refreshes can't double it.
--   • New rewards are noted on rc_players.tag_reward_signal (the row the
--     game state already reads) as one combined announcement:
--     {"at": ts, "xp": total, "items": [{"t": tag, "s": star, "xp": n}]}.
--     The app clears it with ackTagRewards once shown.
--   • The admin account (AGENT000, hidden from tags) and retired agents get
--     none. Holding a tag never pays again; likes/views/reposts never count.
--   • One-time backfill at the end pays milestones already reached.
--
-- Thresholds must match STAR_THRESHOLDS in creator-tags-rules.js; the
-- community-tag-xp test checks that they do.

alter table public.rc_players add column if not exists tag_reward_signal jsonb;

create or replace function public.rc_ct_thresholds(p_tag text)
returns int[] language sql immutable as $$
  select case p_tag
    when 'badge' then array[1, 10, 50, 100, 250]
    when 'playlist' then array[1, 5, 10, 25, 50]
    when 'connector' then array[1, 5, 10, 25, 50]
    when 'guide' then array[1, 3, 7, 15, 30]
    when 'ambassador' then array[1, 5, 15, 30, 50]
  end
$$;

create or replace function public.rc_ct_award_xp(
  p_agent text, p_badge int, p_playlist int, p_connector int, p_guide int, p_ambassador int)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  xp_for constant int[] := array[3, 5, 10, 20, 30];
  tags constant text[] := array['badge', 'playlist', 'connector', 'guide', 'ambassador'];
  counts int[] := array[coalesce(p_badge, 0), coalesce(p_playlist, 0), coalesce(p_connector, 0), coalesce(p_guide, 0), coalesce(p_ambassador, 0)];
  th int[]; i int; s int; total int := 0; items jsonb := '[]'::jsonb; k text;
begin
  if p_agent is null or upper(p_agent) = 'AGENT000' then return 0; end if;
  if not exists (select 1 from rc_agents where agent_no = p_agent and retired_at is null) then return 0; end if;
  for i in 1..5 loop
    th := rc_ct_thresholds(tags[i]);
    for s in 1..5 loop
      exit when counts[i] < th[s];
      k := 'ctag:' || p_agent || ':' || tags[i] || ':' || s;
      insert into rc_xp_ledger (agent_no, amount, source, dedup_key, meta)
      values (p_agent, xp_for[s], 'community_tag', k, jsonb_build_object('tag', tags[i], 'stars', s, 'count', counts[i]))
      on conflict (dedup_key) do nothing;
      if found then
        total := total + xp_for[s];
        items := items || jsonb_build_object('t', tags[i], 's', s, 'xp', xp_for[s]);
      end if;
    end loop;
  end loop;
  if total > 0 then
    -- Merge into any announcement not yet shown, so several milestones
    -- (or a backfill) make one pop-up.
    update rc_players set tag_reward_signal = jsonb_build_object(
        'at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'xp', coalesce((tag_reward_signal->>'xp')::int, 0) + total,
        'items', coalesce(tag_reward_signal->'items', '[]'::jsonb) || items)
     where agent_no = p_agent;
  end if;
  return total;
end $$;

create or replace function public.rc_ct_trg_award_xp()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform rc_ct_award_xp(new.agent_no, new.badge_n, new.playlist_n, new.connector_q, new.guide_n, new.ambassador_n);
  return null;
exception when others then
  -- A reward hiccup must never block the contribution that changed the count.
  raise warning 'rc_ct_award_xp(%) failed: %', new.agent_no, sqlerrm;
  return null;
end $$;

-- The refresh rewrites every column each time, so the update trigger only
-- runs when a count really differs.
drop trigger if exists rc_ct_award_xp on public.rc_community_tags;
drop trigger if exists rc_ct_award_xp_new on public.rc_community_tags;
create trigger rc_ct_award_xp_new after insert on public.rc_community_tags
  for each row execute function public.rc_ct_trg_award_xp();
create trigger rc_ct_award_xp after update on public.rc_community_tags
  for each row when ((old.badge_n, old.playlist_n, old.connector_q, old.guide_n, old.ambassador_n)
    is distinct from (new.badge_n, new.playlist_n, new.connector_q, new.guide_n, new.ambassador_n))
  execute function public.rc_ct_trg_award_xp();

revoke all on function public.rc_ct_award_xp(text, int, int, int, int, int), public.rc_ct_trg_award_xp(),
  public.rc_ct_thresholds(text) from public, anon, authenticated;
grant execute on function public.rc_ct_award_xp(text, int, int, int, int, int), public.rc_ct_thresholds(text) to service_role;

-- One-time backfill: milestones already reached (re-running pays nothing new).
select public.rc_ct_award_xp(agent_no, badge_n, playlist_n, connector_q, guide_n, ambassador_n)
  from public.rc_community_tags;
