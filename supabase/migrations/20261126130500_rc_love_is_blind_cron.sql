-- LOVE IS BLIND? streaming tally: every 5 minutes, from release until two
-- days after first-day tracking ends (late Musicat plays can take a day),
-- the Edge Function recounts the event plays (cronLibTally). Outside that
-- window the job returns at once without calling anything.
--
-- Same invoker shape and Vault token as rc_invoke_rapline_refresh
-- (20261027200500). Kept apart from the schema migration because
-- cron.schedule isn't idempotent.

drop table if exists pg_temp.lib_other_jobs;
create temp table lib_other_jobs as
  select jobname, schedule, command, active from cron.job where jobname <> 'rc-lib-tally';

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
  'Every 5 min during the LOVE IS BLIND? window (+48h): asks the Edge Function to recount event plays.';

revoke all on function public.rc_invoke_lib_tally() from public, anon, authenticated;
grant execute on function public.rc_invoke_lib_tally() to service_role;

do $$
begin
  perform cron.unschedule('rc-lib-tally');
exception when others then
  null;  -- not scheduled yet, which is the normal case
end $$;

select cron.schedule('rc-lib-tally', '*/5 * * * *', $$select rc_invoke_lib_tally()$$);

-- ── Post-conditions ───────────────────────────────────────────────────
do $$
declare n integer;
begin
  select count(*) into n from cron.job where jobname = 'rc-lib-tally' and active;
  if n <> 1 then
    raise exception 'expected exactly 1 active rc-lib-tally job, found %', n;
  end if;
  select count(*) into n from (
    (select jobname, schedule, command, active from cron.job where jobname <> 'rc-lib-tally'
     except all select * from lib_other_jobs)
    union all
    (select * from lib_other_jobs
     except all select jobname, schedule, command, active from cron.job where jobname <> 'rc-lib-tally')
  ) d;
  if n <> 0 then
    raise exception 'other cron jobs changed during this migration (% rows differ)', n;
  end if;
end $$;

drop table if exists pg_temp.lib_other_jobs;
