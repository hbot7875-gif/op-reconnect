-- IS LOVE BLIND? — "Closer to You", the pre-release mission
-- (Dec 3 05:30 → 14:30 IST = 00:00 → 09:00 UTC, the start of Spotify's
-- streaming day). +1 team point per eligible Jung Kook stream, counted by
-- the same 5-minute tally (love-is-blind-closer.js, tallyCloser).
--
-- 1. rc_lib_tally gets the mission's per-agent count and points, kept apart
--    from the event-song columns (`points` stays Love Is Blind + Rap Line).
-- 2. rc_lib_team_hub returns them too (the Team Hub member list adds up to
--    the Scoreboard). Its result columns change, so it is dropped and made
--    again with the same body plus two columns, then re-granted.
-- 3. rc_invoke_lib_tally starts calling the count at the mission's start
--    instead of at release. Same schedule (rc-lib-tally, every 5 minutes),
--    same end (tracking end + 48 h), same Vault token; the cron job itself
--    is not touched.
--
-- Nothing else changes: no existing column, row, side or timer.

alter table public.rc_lib_tally
  add column if not exists closer        integer not null default 0,
  add column if not exists closer_points integer not null default 0;

drop function if exists public.rc_lib_team_hub(text);
create function public.rc_lib_team_hub(p_team text)
returns table (
  agent_no text, socials_public boolean, gda boolean, source_saved boolean, last_play bigint,
  lib integer, rapline integer, lib_counted integer, rap_counted integer, stream_points integer,
  invited integer, qualified integer, closer integer, closer_points integer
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
    coalesce(i.invited, 0)::int, coalesce(i.qualified, 0)::int,
    coalesce(t.closer, 0), coalesce(t.closer_points, 0)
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

revoke all on function public.rc_lib_team_hub(text) from public, anon, authenticated;
grant execute on function public.rc_lib_team_hub(text) to service_role;

-- 3. The cron invoker: from the earlier of release and the mission start.
create or replace function public.rc_invoke_lib_tally()
returns bigint
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  cron_token text;
  request_id bigint;
  cfg jsonb;
  v_start timestamptz;
  v_end timestamptz;
begin
  select value into cfg from rc_config where key = 'love_is_blind';
  begin v_start := (cfg->>'releaseAt')::timestamptz; exception when others then v_start := null; end;
  begin v_end := (cfg->>'trackingEndsAt')::timestamptz; exception when others then v_end := null; end;
  v_start := coalesce(v_start, timestamptz '2026-12-03 09:00:00+00');
  -- Closer to You starts counting at Dec 3 05:30 IST (00:00 UTC).
  v_start := least(v_start, timestamptz '2026-12-03 00:00:00+00');
  v_end := coalesce(v_end, timestamptz '2026-12-04 00:00:00+00') + interval '48 hours';
  if now() < v_start or now() > v_end or (cfg->>'resultApprovedAt') is not null then
    return null;
  end if;

  select decrypted_secret into cron_token
    from vault.decrypted_secrets
   where name = 'rc_stream_sync_token'
   order by created_at desc
   limit 1;
  if coalesce(cron_token, '') = '' then
    raise warning 'rc_stream_sync_token is missing from Vault; LOVE IS BLIND? tally skipped';
    return null;
  end if;
  select net.http_post(
    url := 'https://lcvmwlioqpyaprxicdfl.supabase.co/functions/v1/op-reconnect',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-region', 'ap-northeast-2'),
    body := jsonb_build_object('action', 'cronLibTally', 'cronToken', cron_token),
    timeout_milliseconds := 120000
  ) into request_id;
  return request_id;
end $$;

comment on function public.rc_invoke_lib_tally() is
  'Every 5 min from Closer to You (Dec 3 05:30 IST) through the LOVE IS BLIND? window (+48h): asks the Edge Function to recount event plays.';

revoke all on function public.rc_invoke_lib_tally() from public, anon, authenticated;
grant execute on function public.rc_invoke_lib_tally() to service_role;
