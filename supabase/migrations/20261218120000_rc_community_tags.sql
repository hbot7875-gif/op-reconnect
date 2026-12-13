-- Community Tags, Phase 1: one tag summary for every agent (Creator Tags +
-- ARMY Connector), referral codes, and referrals that count when the new
-- agent restores Home Base. Additive and re-runnable.
--
--   rc_players.ref_code      the agent's personal referral code (7 chars,
--                            made on first use by the Edge Function)
--   rc_players.card_tags     up to 4 tags the agent chose to show (null =
--                            the highest stars); Rankings shows the first 2
--   rc_referrals             one row per new agent, ever (invitee is the PK)
--   rc_community_tags        per-agent counts behind every tag, kept current
--                            by triggers on the rows that change them, so
--                            the card and Rankings read one small table
--
-- Qualification (owner, Dec 13): the invitee restores Home Base
-- (relay-zero-hq). Nothing else. The fake-account checks of the LOVE IS
-- BLIND? referrals (love-is-blind-tally.js referralSignals) run then, here
-- in SQL; any reason flags the referral for admin review instead.
-- LOVE IS BLIND? referrals are carried forward with their history and any
-- admin decision (rejected stays rejected, flagged stays flagged, a cleared
-- one is not re-flagged); rc_lib_invites itself is not touched.

alter table public.rc_players
  add column if not exists ref_code text,
  add column if not exists card_tags text[];
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'rc_players_ref_code_format') then
    alter table public.rc_players add constraint rc_players_ref_code_format
      check (ref_code is null or ref_code ~ '^[A-HJ-NP-Z2-9]{7}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rc_players_card_tags_valid') then
    alter table public.rc_players add constraint rc_players_card_tags_valid
      check (card_tags is null or (cardinality(card_tags) <= 4
        and card_tags <@ array['badge','playlist','connector','ambassador','guide','partner']::text[]));
  end if;
end $$;
create unique index if not exists rc_players_ref_code_key on public.rc_players (ref_code) where ref_code is not null;

-- Card styles: the two ARMY Connector themes join the allowed list (the
-- same list as agent-card-rules.js SKINS + ERAS).
alter table public.rc_players drop constraint if exists rc_players_card_skin_check;
alter table public.rc_players add constraint rc_players_card_skin_check check (card_skin in (
  'holo', 'bora', 'city', 'diary', 'gold', 'restored', 'connection-purple',
  'connection-gold', 'era-arirang', 'era-echo', 'era-happy', 'era-muse', 'era-rpwp', 'era-hots',
  'era-golden', 'era-layover', 'era-dday', 'era-face', 'era-indigo', 'era-jitb', 'era-proof',
  'era-be', 'era-d2', 'era-mots7', 'era-persona', 'era-mono', 'era-answer', 'era-tear',
  'era-hopeworld', 'era-her', 'era-ynwa', 'era-wings', 'era-agustd', 'era-yf', 'era-hyyh2',
  'era-hyyh1', 'era-dw'
));

create table if not exists public.rc_referrals (
  invitee        text primary key references public.rc_agents (agent_no) on delete cascade,
  inviter        text not null references public.rc_agents (agent_no) on delete cascade,
  code           text not null,
  source         text not null default 'agent' check (source in ('agent', 'lib')),
  attributed_at  timestamptz not null default now(),
  status         text not null default 'pending' check (status in ('pending', 'qualified', 'flagged', 'rejected')),
  qualified_at   timestamptz,
  note           text,
  reviewed_by    text,
  reviewed_at    timestamptz,
  constraint rc_referrals_not_self check (invitee <> inviter)
);
create index if not exists rc_referrals_inviter_idx on public.rc_referrals (inviter, attributed_at desc);
create index if not exists rc_referrals_flagged_idx on public.rc_referrals (attributed_at desc) where status = 'flagged';
create index if not exists rc_badge_art_uploader_idx on public.rc_badge_art (uploaded_by) where uploaded_by is not null;

create table if not exists public.rc_community_tags (
  agent_no     text primary key references public.rc_agents (agent_no) on delete cascade,
  badge_n      integer not null default 0,
  playlist_n   integer not null default 0,
  connector_q  integer not null default 0,
  connector_p  integer not null default 0,
  connector_f  integer not null default 0,
  updated_at   timestamptz not null default now()
);

alter table public.rc_referrals enable row level security;
alter table public.rc_community_tags enable row level security;
revoke all on public.rc_referrals, public.rc_community_tags from public, anon, authenticated;
grant select, insert, update, delete on public.rc_referrals, public.rc_community_tags to service_role;

-- ── Helpers (mirror creator-tags-rules.js / love-is-blind-tally.js) ──────

-- playlistKey(): one key per playlist across the Vault and LIB Corner.
create or replace function public.rc_playlist_key(p_platform_or_id text, p_url text)
returns text language sql immutable set search_path = public as $$
  select case
    when coalesce(p_url, '') = '' then
      case when coalesce(trim(p_platform_or_id), '') ~ '^[A-Za-z0-9]{10,}$' then 'spotify:' || trim(p_platform_or_id) end
    when trim(p_url) ~* 'open\.spotify\.com/(intl-[a-z]{2}/)?playlist/[A-Za-z0-9]{10,}' then
      'spotify:' || substring(trim(p_url) from '(?i)open\.spotify\.com/(?:intl-[a-z]{2}/)?playlist/([A-Za-z0-9]{10,})')
    when trim(p_url) ~* '^spotify:playlist:[A-Za-z0-9]{10,}' then
      'spotify:' || substring(trim(p_url) from '(?i)^spotify:playlist:([A-Za-z0-9]{10,})')
    when p_url ~ '/pl\.[A-Za-z0-9-]+' then
      'apple:' || lower(substring(p_url from '/(pl\.[A-Za-z0-9-]+)'))
    else nullif('link:' || lower(regexp_replace(regexp_replace(trim(p_url), '[?#].*$', ''), '/+$', '')), 'link:')
  end
$$;

-- inboxOf(): lowercase, "+tag" dropped, Gmail dots dropped.
create or replace function public.rc_inbox(p_email text)
returns text language sql immutable set search_path = public as $$
  with e as (select lower(trim(coalesce(p_email, ''))) v),
  p as (select split_part(split_part(v, '@', 1), '+', 1) l,
               case when split_part(v, '@', 2) = 'googlemail.com' then 'gmail.com' else split_part(v, '@', 2) end d
          from e where position('@' in v) > 1)
  select case when l = '' then null when d = 'gmail.com' then replace(l, '.', '') || '@' || d else l || '@' || d end from p
$$;

-- handleStem(): letters only, trailing digits/separators dropped, 4+ chars.
create or replace function public.rc_handle_stem(p_handle text)
returns text language sql immutable set search_path = public as $$
  select case when length(s) >= 4 then s end
    from (select regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p_handle, '')), '^@', ''), '[0-9._-]+$', ''), '[^a-z0-9]', '', 'g') s) x
$$;

-- Share of the invitee's recent plays that the other agent played too, same
-- song within 5 s (sameListens). Last 300 plays of the invitee.
create or replace function public.rc_same_listens(p_a text, p_b text)
returns numeric language sql stable set search_path = public as $$
  with mine as (
    select lower(track_name) t, listened_at from public.rc_scrobbles where agent_no = p_a order by listened_at desc limit 300
  )
  select case when count(*) = 0 then 0 else
    (count(*) filter (where exists (select 1 from public.rc_scrobbles s
       where s.agent_no = p_b and s.listened_at between mine.listened_at - 5 and mine.listened_at + 5
         and lower(s.track_name) = mine.t)))::numeric / count(*) end
  from mine
$$;

-- Why a referral looks like the inviter (or one person behind several
-- referrals). Plain reasons for the admin; empty when nothing fires.
create or replace function public.rc_referral_flags(p_invitee text)
returns text[] language plpgsql stable set search_path = public as $$
declare
  r record; me record; inv record; why text[] := '{}'; n int;
begin
  select * into r from public.rc_referrals where invitee = p_invitee;
  if not found then return why; end if;
  select agent_no, email, handle, x_handle, lb_username, statsfm_username, musicat_public_id into me from public.rc_agents where agent_no = r.invitee;
  select agent_no, email, handle, x_handle, lb_username, statsfm_username, musicat_public_id into inv from public.rc_agents where agent_no = r.inviter;
  if public.rc_inbox(me.email) is not null and public.rc_inbox(me.email) = public.rc_inbox(inv.email) then
    why := array_append(why, 'Same email inbox as the inviter'::text); end if;
  if exists (select 1 from public.rc_referrals o join public.rc_agents a on a.agent_no = o.invitee
              where o.inviter = r.inviter and o.invitee <> r.invitee and o.status <> 'rejected'
                and public.rc_inbox(a.email) = public.rc_inbox(me.email) and public.rc_inbox(me.email) is not null) then
    why := array_append(why, 'Same email inbox as another referral from this link'::text); end if;
  if exists (select 1 from unnest(array[public.rc_handle_stem(me.handle), public.rc_handle_stem(me.x_handle)]) m(s)
              where m.s is not null and m.s in (public.rc_handle_stem(inv.handle), public.rc_handle_stem(inv.x_handle))) then
    why := array_append(why, 'Username almost the same as the inviter’s'::text); end if;
  if (nullif(lower(me.lb_username), '') = lower(inv.lb_username))
     or (nullif(lower(me.statsfm_username), '') = lower(inv.statsfm_username))
     or (nullif(me.musicat_public_id, '') = inv.musicat_public_id) then
    why := array_append(why, 'Same scrobble account as the inviter'::text); end if;
  select count(*) into n from public.rc_referrals o
   where o.inviter = r.inviter and o.status <> 'rejected' and abs(extract(epoch from o.attributed_at - r.attributed_at)) <= 600;
  if n >= 6 then why := array_append(why, (n || ' sign-ups on this link within 10 minutes')::text); end if;
  if public.rc_same_listens(r.invitee, r.inviter) >= 0.6 then
    why := array_append(why, 'Same songs at the same times as the inviter'::text); end if;
  if (select count(*) from (select 1 from public.rc_scrobbles where agent_no = r.invitee limit 5) x) >= 5
     and exists (select 1 from (select o.invitee from public.rc_referrals o
                  where o.inviter = r.inviter and o.invitee <> r.invitee and o.status <> 'rejected'
                  order by abs(extract(epoch from o.attributed_at - r.attributed_at)) limit 20) s
                 where public.rc_same_listens(r.invitee, s.invitee) >= 0.6) then
    why := array_append(why, 'Same songs at the same times as another referral from this link'::text); end if;
  return why;
end $$;

-- A pending referral whose invitee has restored Home Base becomes qualified,
-- or flagged when a check fires. A reviewed (cleared) referral is never
-- re-flagged; rejected / flagged / qualified rows are left as they are.
create or replace function public.rc_referral_evaluate(p_invitee text)
returns text language plpgsql set search_path = public as $$
declare r record; why text[];
begin
  select * into r from public.rc_referrals where invitee = p_invitee for update;
  if not found or r.status <> 'pending' then return r.status; end if;
  if not exists (select 1 from public.rc_player_districts
                  where agent_no = p_invitee and district_id = 'relay-zero-hq' and status = 'restored') then
    return 'pending';
  end if;
  why := case when r.reviewed_at is not null or coalesce(r.note, '') ~* '^cleared' then '{}'::text[] else public.rc_referral_flags(p_invitee) end;
  if cardinality(why) > 0 then
    update public.rc_referrals set status = 'flagged', note = array_to_string(why, ' · ') where invitee = p_invitee;
    return 'flagged';
  end if;
  update public.rc_referrals set status = 'qualified', qualified_at = now() where invitee = p_invitee;
  return 'qualified';
end $$;

-- One agent's tag counts (the same rules the Agent Card used to read live).
create or replace function public.rc_community_tags_refresh(p_agent text)
returns void language plpgsql set search_path = public as $$
declare b int; p int; cq int; cp int; cf int;
begin
  if p_agent is null then return; end if;
  select count(*) into b from public.rc_badge_art a join public.rc_badge_catalog c on c.id = a.template_id
   where a.uploaded_by = p_agent and a.active and c.active;
  select count(distinct k) into p from (
    select public.rc_playlist_key(playlist_id, null) k from public.generated_playlists
     where agent_no = p_agent and source = 'shared' and status = 'active'
    union all
    select public.rc_playlist_key(platform, url) from public.rc_lib_maker_playlists where agent_no = p_agent
  ) x where k is not null;
  select count(*) filter (where f.status = 'qualified'), count(*) filter (where f.status = 'pending'), count(*) filter (where f.status = 'flagged')
    into cq, cp, cf
    from public.rc_referrals f join public.rc_agents a on a.agent_no = f.invitee and a.retired_at is null
   where f.inviter = p_agent;
  if b + p + cq + cp + cf = 0 then
    delete from public.rc_community_tags where agent_no = p_agent;
  elsif exists (select 1 from public.rc_agents where agent_no = p_agent) then
    insert into public.rc_community_tags (agent_no, badge_n, playlist_n, connector_q, connector_p, connector_f, updated_at)
    values (p_agent, b, p, cq, cp, cf, now())
    on conflict (agent_no) do update set badge_n = excluded.badge_n, playlist_n = excluded.playlist_n,
      connector_q = excluded.connector_q, connector_p = excluded.connector_p, connector_f = excluded.connector_f, updated_at = now();
  end if;
end $$;

-- ── Triggers: counts follow the rows; a tag problem never blocks a write ──

create or replace function public.rc_ct_trg_agent_cols()
returns trigger language plpgsql security definer set search_path = public as $$
declare col text := tg_argv[0]; o text; n text;
begin
  begin
    if tg_op <> 'INSERT' then o := to_jsonb(old) ->> col; end if;
    if tg_op <> 'DELETE' then n := to_jsonb(new) ->> col; end if;
    if o is not null then perform public.rc_community_tags_refresh(o); end if;
    if n is not null and n is distinct from o then perform public.rc_community_tags_refresh(n); end if;
  exception when others then raise warning 'community tags refresh: %', sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists rc_ct_badge_art on public.rc_badge_art;
create trigger rc_ct_badge_art after insert or delete or update of active, uploaded_by, template_id on public.rc_badge_art
  for each row execute function public.rc_ct_trg_agent_cols('uploaded_by');

-- Only shared (Vault) playlists matter; generated personal ones are skipped.
drop trigger if exists rc_ct_vault_ins on public.generated_playlists;
create trigger rc_ct_vault_ins after insert on public.generated_playlists
  for each row when (new.source = 'shared') execute function public.rc_ct_trg_agent_cols('agent_no');
drop trigger if exists rc_ct_vault_upd on public.generated_playlists;
create trigger rc_ct_vault_upd after update of status, source, agent_no, playlist_id on public.generated_playlists
  for each row when (old.source = 'shared' or new.source = 'shared') execute function public.rc_ct_trg_agent_cols('agent_no');
drop trigger if exists rc_ct_vault_del on public.generated_playlists;
create trigger rc_ct_vault_del after delete on public.generated_playlists
  for each row when (old.source = 'shared') execute function public.rc_ct_trg_agent_cols('agent_no');

drop trigger if exists rc_ct_lib_playlists on public.rc_lib_maker_playlists;
create trigger rc_ct_lib_playlists after insert or delete or update on public.rc_lib_maker_playlists
  for each row execute function public.rc_ct_trg_agent_cols('agent_no');

drop trigger if exists rc_ct_referrals on public.rc_referrals;
create trigger rc_ct_referrals after insert or delete or update of status, inviter on public.rc_referrals
  for each row execute function public.rc_ct_trg_agent_cols('inviter');

-- A badge template switched on/off changes every uploader's count.
create or replace function public.rc_ct_trg_template()
returns trigger language plpgsql security definer set search_path = public as $$
declare a text;
begin
  begin
    for a in select distinct uploaded_by from public.rc_badge_art where template_id = new.id and uploaded_by is not null loop
      perform public.rc_community_tags_refresh(a);
    end loop;
  exception when others then raise warning 'community tags template refresh: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists rc_ct_template on public.rc_badge_catalog;
create trigger rc_ct_template after update of active on public.rc_badge_catalog
  for each row when (old.active is distinct from new.active) execute function public.rc_ct_trg_template();

-- Retiring (or restoring) an invitee changes their inviter's count.
create or replace function public.rc_ct_trg_retired()
returns trigger language plpgsql security definer set search_path = public as $$
declare i text;
begin
  begin
    select inviter into i from public.rc_referrals where invitee = new.agent_no;
    if i is not null then perform public.rc_community_tags_refresh(i); end if;
  exception when others then raise warning 'community tags retired refresh: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists rc_ct_retired on public.rc_agents;
create trigger rc_ct_retired after update of retired_at on public.rc_agents
  for each row when (old.retired_at is distinct from new.retired_at) execute function public.rc_ct_trg_retired();

-- Home Base restored: the invitee's pending referral is evaluated at once.
create or replace function public.rc_ct_trg_home_base()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    if exists (select 1 from public.rc_referrals where invitee = new.agent_no and status = 'pending') then
      perform public.rc_referral_evaluate(new.agent_no);
    end if;
  exception when others then raise warning 'referral evaluate: %', sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists rc_ct_home_base on public.rc_player_districts;
create trigger rc_ct_home_base after insert or update of status on public.rc_player_districts
  for each row when (new.status = 'restored' and new.district_id = 'relay-zero-hq') execute function public.rc_ct_trg_home_base();

revoke all on function public.rc_playlist_key(text, text), public.rc_inbox(text), public.rc_handle_stem(text),
  public.rc_same_listens(text, text), public.rc_referral_flags(text), public.rc_referral_evaluate(text),
  public.rc_community_tags_refresh(text) from public, anon, authenticated;
grant execute on function public.rc_playlist_key(text, text), public.rc_inbox(text), public.rc_handle_stem(text),
  public.rc_same_listens(text, text), public.rc_referral_flags(text), public.rc_referral_evaluate(text),
  public.rc_community_tags_refresh(text) to service_role;
revoke all on function public.rc_ct_trg_agent_cols(), public.rc_ct_trg_template(), public.rc_ct_trg_retired(), public.rc_ct_trg_home_base() from public, anon, authenticated;

-- ── Carry LOVE IS BLIND? referrals forward (history + decisions kept) ────

insert into public.rc_referrals (invitee, inviter, code, source, attributed_at, status, note, reviewed_by, reviewed_at)
select i.invitee, i.inviter, i.code, 'lib', i.attributed_at,
       case when i.status = 'rejected' then 'rejected'
            when i.status = 'flagged' and coalesce(i.note, '') !~* '^cleared' then 'flagged'
            else 'pending' end,
       i.note,
       case when coalesce(i.note, '') ~* '^cleared' or i.status = 'rejected' then 'lib' end,
       case when coalesce(i.note, '') ~* '^cleared' or i.status = 'rejected' then i.attributed_at end
  from public.rc_lib_invites i
 where i.invitee <> i.inviter
   and exists (select 1 from public.rc_agents a where a.agent_no = i.invitee)
   and exists (select 1 from public.rc_agents a where a.agent_no = i.inviter)
on conflict (invitee) do nothing;

-- Under the Home Base rule: any carried pending referral whose invitee has
-- already restored Home Base is evaluated now.
do $$
declare v text;
begin
  for v in select f.invitee from public.rc_referrals f
            where f.status = 'pending' and exists (select 1 from public.rc_player_districts d
              where d.agent_no = f.invitee and d.district_id = 'relay-zero-hq' and d.status = 'restored') loop
    perform public.rc_referral_evaluate(v);
  end loop;
end $$;

-- Backfill the summary for everyone with anything to count.
do $$
declare v text;
begin
  for v in select uploaded_by from public.rc_badge_art where uploaded_by is not null
           union select agent_no from public.generated_playlists where source = 'shared' and agent_no is not null
           union select agent_no from public.rc_lib_maker_playlists where agent_no is not null
           union select inviter from public.rc_referrals loop
    perform public.rc_community_tags_refresh(v);
  end loop;
end $$;
