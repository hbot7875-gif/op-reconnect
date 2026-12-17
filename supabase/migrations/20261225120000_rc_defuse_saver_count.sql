-- Red Zone: the final number of distinct agents with at least 7 valid
-- streams on the event, written once when the event resolves (defused or
-- failed) from the same count that settles it. Kept on the event so City
-- News stays right even if rc_defuse_contrib rows are later changed or
-- removed (inactive-agent cleanup deletes them). Null for events resolved
-- before this column existed: their counts are not backfilled.
alter table public.rc_defuse_events add column if not exists saver_count integer
  check (saver_count is null or saver_count >= 0);

comment on column public.rc_defuse_events.saver_count is
  'Distinct agents with >= 7 valid streams, recorded once at resolution. Null = resolved before 2026-12-17 (not backfilled).';
