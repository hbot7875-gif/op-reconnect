-- IS LOVE BLIND? — "Show my Instagram / X on the party list" (opt-in).
--
-- The Streaming Battle screen lists each side's members by codename. An
-- agent's Instagram or X username (already on rc_agents from sign-up) shows
-- next to their codename ONLY when they switch this on. Off by default, so
-- no existing member's username becomes visible. Read and written only by
-- the Edge Function (service_role); rc_lib_members keeps RLS on with no
-- anon/authenticated policies.
alter table public.rc_lib_members
  add column if not exists socials_public boolean not null default false;

comment on column public.rc_lib_members.socials_public is
  'Agent opted in to show their Instagram / X username on the event''s team lists. Default false.';
