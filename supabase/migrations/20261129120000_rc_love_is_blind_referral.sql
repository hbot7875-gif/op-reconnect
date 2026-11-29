-- ARMY Connect: an optional CHOEAEDOL referral code, shared separately,
-- and when each agent FIRST saved a CHOEAEDOL username (the +1 team point
-- in IS LOVE BLIND?: once per agent, kept if the username is later removed).
--
-- Independent of the CHOEAEDOL username (its own value, its own switch,
-- its own timestamp). Private by default: nobody's code is ever listed
-- unless they switch "Share my referral code with ARMYs" on. The referral
-- code never touches HT event invites (rc_lib_invites) or any points.
-- Additive and re-runnable.

alter table public.rc_lib_members
  add column if not exists choeaedol_ref text,
  add column if not exists choeaedol_ref_public boolean not null default false,
  add column if not exists choeaedol_ref_at timestamptz,
  add column if not exists choeaedol_first_at timestamptz;

-- Anyone who already has a username counts from when they saved it.
update public.rc_lib_members set choeaedol_first_at = coalesce(choeaedol_at, now())
  where choeaedol is not null and choeaedol_first_at is null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'rc_lib_members_ref_format') then
    alter table public.rc_lib_members add constraint rc_lib_members_ref_format
      check (choeaedol_ref is null or (char_length(choeaedol_ref) between 3 and 32 and choeaedol_ref ~ '^[A-Za-z0-9_-]+$'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rc_lib_members_ref_public_needs_code') then
    alter table public.rc_lib_members add constraint rc_lib_members_ref_public_needs_code
      check (not choeaedol_ref_public or choeaedol_ref is not null);
  end if;
end $$;

create index if not exists rc_lib_members_ref_public_idx
  on public.rc_lib_members (choeaedol_ref_at desc) where choeaedol_ref_public;
