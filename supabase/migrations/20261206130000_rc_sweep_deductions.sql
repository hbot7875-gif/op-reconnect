-- Signal Sweep missed-day Charge Cell deduction.
--
-- A KST day on which any of the four Signal Sweep tracks has no play costs
-- Charge Cells by that day's mode. The edge function's hourly fleet sync
-- (sync-all.ts -> side-missions.ts settleSweepDays) decides which days are
-- missed, from the rollup rows it already holds; these functions are the
-- arbiter of everything else:
--   * exactly once per agent per KST day (primary key + sweep_settled flag),
--   * never before 48 hours after the day ended (D+3 00:00 KST),
--   * never before the configured start date (nothing retroactive),
--   * only a closed day, and only the version of it the caller counted
--     (updated_at must match, so a day reopened by late plays waits),
--   * the mode stored on that day's row (locked when the day is first
--     written), not the agent's current mode,
--   * the join day and any day overlapping leave are exempt,
--   * never below zero.
-- A recount that later completes a settled day refunds it once.

alter table public.rc_daily_activity
  add column if not exists sweep_settled boolean not null default false;

alter table public.rc_players
  add column if not exists sweep_cells_deducted integer not null default 0;

create table if not exists public.rc_sweep_deductions (
  agent_no    text not null references public.rc_players(agent_no) on delete cascade,
  kst_date    date not null,
  outcome     text not null check (outcome in ('missed', 'join_day', 'leave')),
  mode        text,
  due         integer not null default 0 check (due >= 0),
  taken       integer not null default 0 check (taken >= 0),
  balance_after integer,
  created_at  timestamptz not null default now(),
  refunded_at timestamptz,
  refunded    integer not null default 0 check (refunded >= 0),
  primary key (agent_no, kst_date)
);

alter table public.rc_sweep_deductions enable row level security;
revoke all on table public.rc_sweep_deductions from anon, authenticated;

create or replace function public.rc_settle_sweep_day(
  p_agent_no text,
  p_kst_date date,
  p_seen_updated_at timestamptz,
  p_start date,
  p_amounts jsonb
) returns table (outcome text, taken integer, balance integer)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_today    date := (now() at time zone 'Asia/Seoul')::date;
  v_cells    integer;
  v_joined   timestamptz;
  v_pmode    text;
  v_final    boolean;
  v_settled  boolean;
  v_updated  timestamptz;
  v_dmode    text;
  v_mode     text;
  v_outcome  text;
  v_due      integer := 0;
  v_taken    integer := 0;
  v_rows     integer;
  v_day_from timestamptz := (p_kst_date::timestamp at time zone 'Asia/Seoul');
  v_day_to   timestamptz := ((p_kst_date + 1)::timestamp at time zone 'Asia/Seoul');
begin
  if p_start is null or p_kst_date < p_start then
    return query select 'before_start'::text, 0, null::integer; return;
  end if;
  -- 48 hours after the day ends, whatever the caller thinks.
  if p_kst_date > v_today - 3 then
    return query select 'too_early'::text, 0, null::integer; return;
  end if;

  -- Wallet first, then the day: the same order everywhere in this function.
  select coalesce(charge_cells, 0), joined_at, mode into v_cells, v_joined, v_pmode
    from rc_players where agent_no = p_agent_no for update;
  if not found then
    return query select 'no_player'::text, 0, null::integer; return;
  end if;

  select finalized, sweep_settled, updated_at, mode into v_final, v_settled, v_updated, v_dmode
    from rc_daily_activity where agent_no = p_agent_no and kst_date = p_kst_date for update;
  if not found then
    return query select 'no_row'::text, 0, v_cells; return;
  end if;
  if v_settled then
    return query select 'already_settled'::text, 0, v_cells; return;
  end if;
  if not v_final then
    return query select 'open'::text, 0, v_cells; return;
  end if;
  if p_seen_updated_at is distinct from v_updated then
    return query select 'stale'::text, 0, v_cells; return;
  end if;

  v_mode := coalesce(nullif(v_dmode, ''), nullif(v_pmode, ''), 'easy');

  if v_joined is not null and (v_joined at time zone 'Asia/Seoul')::date >= p_kst_date then
    v_outcome := 'join_day';
  elsif exists (
    select 1 from rc_player_leaves l
     where l.agent_no = p_agent_no
       and l.starts_at < v_day_to
       and coalesce(l.ended_at, l.ends_at, 'infinity'::timestamptz) > v_day_from
  ) then
    v_outcome := 'leave';
  else
    v_outcome := 'missed';
    v_due := greatest(0, coalesce((p_amounts ->> v_mode)::integer, 1));
    v_taken := least(v_due, greatest(v_cells, 0));
  end if;

  insert into rc_sweep_deductions (agent_no, kst_date, outcome, mode, due, taken, balance_after)
  values (p_agent_no, p_kst_date, v_outcome, v_mode, v_due, v_taken, v_cells - v_taken)
  on conflict (agent_no, kst_date) do nothing;
  get diagnostics v_rows = row_count;

  update rc_daily_activity set sweep_settled = true
   where agent_no = p_agent_no and kst_date = p_kst_date;

  if v_rows = 0 then
    return query select 'already_settled'::text, 0, v_cells; return;
  end if;

  if v_taken > 0 then
    update rc_players
       set charge_cells = charge_cells - v_taken,
           sweep_cells_deducted = sweep_cells_deducted + v_taken
     where agent_no = p_agent_no
    returning charge_cells into v_cells;
  end if;

  return query select v_outcome, v_taken, v_cells;
end;
$$;

-- Late plays completed a day that was settled as missed: give the cells
-- back, once. Returns the cells returned (0 when there is nothing to undo).
create or replace function public.rc_refund_sweep_day(
  p_agent_no text,
  p_kst_date date
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_taken   integer;
  v_outcome text;
  v_done    timestamptz;
begin
  perform 1 from rc_players where agent_no = p_agent_no for update;
  select d.taken, d.outcome, d.refunded_at into v_taken, v_outcome, v_done
    from rc_sweep_deductions d
   where d.agent_no = p_agent_no and d.kst_date = p_kst_date for update;
  if not found or v_outcome <> 'missed' or v_done is not null then
    return 0;
  end if;

  update rc_sweep_deductions
     set refunded_at = now(), refunded = v_taken
   where agent_no = p_agent_no and kst_date = p_kst_date;

  if v_taken > 0 then
    update rc_players
       set charge_cells = charge_cells + v_taken,
           sweep_cells_deducted = greatest(0, sweep_cells_deducted - v_taken)
     where agent_no = p_agent_no;
  end if;
  return v_taken;
end;
$$;

revoke all on function public.rc_settle_sweep_day(text, date, timestamptz, date, jsonb) from public;
revoke all on function public.rc_refund_sweep_day(text, date) from public;
grant execute on function public.rc_settle_sweep_day(text, date, timestamptz, date, jsonb) to service_role;
grant execute on function public.rc_refund_sweep_day(text, date) to service_role;
