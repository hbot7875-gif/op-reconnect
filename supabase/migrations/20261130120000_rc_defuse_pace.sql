-- Red Zone pace: the exact recount (refreshDefuse) also saves how much the
-- shared bar moved per 15 minutes of listen time, so the City screen can show
-- current vs required pace. Display only: nothing reads it to count, pay XP
-- or settle an event.
alter table public.rc_defuse_events add column if not exists pace jsonb;
