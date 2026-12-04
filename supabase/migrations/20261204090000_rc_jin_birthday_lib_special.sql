-- Jin Birthday Era (Dec 4-5 2026 KST) + Love Is Blind Special Era (daily,
-- Dec 4-10 2026 KST).
--
-- 1. The Jin Birthday Badge template. Artwork is uploaded in Badge Makers;
--    the badge itself is awarded by the existing rc_claim_birthday_era when
--    an agent completes the Jin Birthday Era Card (birthday-eras.ts).
--
-- 2. rc_claim_lib_special_day: the daily Love Is Blind reward. The Edge
--    Function decides whether today's goal is met (its own count of today's
--    Love Is Blind streams against the agent's mode target); this function
--    is the guard that makes paying it safe:
--      * only for today's KST date, and only inside the event window;
--      * one claim row per agent per KST day in rc_agent_lit_eras
--        (era 'lib-special', week_key 'day:YYYY-MM-DD'). The primary key is
--        the guard, so two polls, two devices or a mode switch after
--        claiming can never pay a second time that day;
--      * +XP through rc_xp_ledger with its own per-day dedup_key as a second
--        guard;
--      * a full charge: charged_until = at least now() + p_hours, never
--        lower than what the agent already has (same rule as a Red Zone win).

insert into rc_badge_catalog (id, section, rarity, name, unlock_hint, sort_order, active)
values (
  'event_jin_birthday_2026', 'event', 'rare', 'Jin Birthday Badge',
  'Complete the Jin Birthday Era Card on Jin Day 2026 (December 4-5 KST).', 147, true
)
on conflict (id) do update set
  section = excluded.section,
  name = excluded.name,
  rarity = excluded.rarity,
  unlock_hint = excluded.unlock_hint,
  sort_order = excluded.sort_order,
  active = excluded.active;

create or replace function public.rc_claim_lib_special_day(
  p_agent_no text,
  p_kst_date date,
  p_start date,
  p_end date,
  p_xp integer default 20,
  p_hours integer default 48
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows integer := 0;
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_xp integer := greatest(0, least(coalesce(p_xp, 20), 50));
  v_hours integer := greatest(1, least(coalesce(p_hours, 48), 48));
begin
  if coalesce(trim(p_agent_no), '') = '' or p_kst_date is null then return false; end if;
  if p_kst_date <> v_today or v_today not between p_start and p_end then return false; end if;
  if not exists (select 1 from rc_players where agent_no = p_agent_no) then return false; end if;

  insert into rc_agent_lit_eras (agent_no, era_id, week_key, lit_at, used_at)
  values (p_agent_no, 'lib-special', 'day:' || v_today::text, now(), now())
  on conflict (agent_no, era_id, week_key) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return false; end if;

  if v_xp > 0 then
    insert into rc_xp_ledger (agent_no, amount, source, dedup_key, meta)
    values (p_agent_no, v_xp, 'lib_special_era', 'lib-special:' || p_agent_no || ':' || v_today::text,
            jsonb_build_object('kstDate', v_today))
    on conflict (dedup_key) do nothing;
  end if;

  insert into rc_agent_charge as ac (
    agent_no, charged_until, auto_feed, blackout_started_at,
    soft_reset_at, full_reset_at, last_fed_at, updated_at
  ) values (
    p_agent_no, now() + make_interval(hours => v_hours), false,
    null, null, null, now(), now()
  )
  on conflict (agent_no) do update set
    charged_until = greatest(coalesce(ac.charged_until, now()), now() + make_interval(hours => v_hours)),
    blackout_started_at = null,
    soft_reset_at = null,
    full_reset_at = null,
    last_fed_at = greatest(coalesce(ac.last_fed_at, '-infinity'::timestamptz), now()),
    updated_at = now();

  insert into rc_feed_events (agent_no, event_type, payload, dedup_key)
  values (
    p_agent_no, 'era_lit',
    jsonb_build_object('eraName', 'Love Is Blind', 'special', true),
    'feed:lib-special:' || p_agent_no || ':' || v_today::text
  )
  on conflict (dedup_key) do nothing;

  return true;
end;
$$;

revoke all on function public.rc_claim_lib_special_day(text, date, date, date, integer, integer)
  from public, anon, authenticated;
grant execute on function public.rc_claim_lib_special_day(text, date, date, date, integer, integer)
  to service_role;
