-- HT Ambassador: Instagram account review messages and agent notices.
--
-- • The admin can turn an Instagram account down with a short message
--   saying what to add or fix in the bio (review_note). The agent fixes it
--   and asks again (requested_at moves; status back to 'pending').
-- • The agent hears about it on the notification bell from the player row
--   the game state already reads (rc_players.ambassador_signal): one entry
--   per account, newest decision only, at most 5. No polling, no new reads.
--
-- Additive only: new nullable columns, requested_at filled from created_at.
-- Existing verified and pending accounts are otherwise left as they are.

alter table public.rc_ambassador_accounts
  add column if not exists review_note  text check (review_note is null or char_length(review_note) <= 300),
  add column if not exists reviewed_at  timestamptz,
  add column if not exists requested_at timestamptz;
update public.rc_ambassador_accounts set requested_at = created_at where requested_at is null;
alter table public.rc_ambassador_accounts alter column requested_at set default now();

create index if not exists rc_ambassador_accounts_queue_idx
  on public.rc_ambassador_accounts (requested_at desc) where status = 'pending' and platform = 'ig';

alter table public.rc_players add column if not exists ambassador_signal jsonb;

-- Replace this account's entry (or drop it when p_entry is null), keep the
-- newest 5. Entries: { i account id, k 'verified' | 'fix', p, h, m, at }.
create or replace function public.rc_ambassador_signal(p_agent text, p_account bigint, p_entry jsonb)
returns void language sql security definer set search_path = public as $$
  update rc_players set ambassador_signal = nullif((
    select coalesce(jsonb_agg(e order by ord), '[]'::jsonb) from (
      select e, ord from (
        select e, ord from jsonb_array_elements(coalesce(ambassador_signal, '[]'::jsonb)) with ordinality as t(e, ord)
         where e->>'i' is distinct from p_account::text
        union all
        select p_entry, 1000000 where p_entry is not null
      ) x order by ord desc limit 5
    ) y), '[]'::jsonb)
   where agent_no = p_agent;
$$;
revoke all on function public.rc_ambassador_signal(text, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.rc_ambassador_signal(text, bigint, jsonb) to service_role;
