-- Community Tags, Phase 3: HT Ambassador. Additive and re-runnable. Phase 1
-- and Phase 2 behaviour is unchanged: the summary refresh keeps every count
-- it had and adds ambassador_n.
--
--   rc_ambassador_accounts  fan accounts an agent claims; 'verified' once
--                           proven (X: a post with the code, via oEmbed;
--                           Instagram: the code in the bio, checked by an
--                           admin). One verified owner per account in HT.
--   rc_ambassador_posts     one row per submitted post; post_key ('ig:CODE'
--                           or 'x:ID') is unique across HT, ever.
--   rc_ambassador_reports   one report per agent per post.
--
-- Submissions go through rc_ambassador_submit, which takes a per-agent lock
-- so the 3-a-day / 10-a-week limits and the trust decision can't race.

alter table public.rc_community_tags add column if not exists ambassador_n integer not null default 0;
alter table public.rc_players add column if not exists ambassador_review_all boolean not null default false;

create table if not exists public.rc_ambassador_accounts (
  id           bigserial primary key,
  agent_no     text not null references public.rc_agents (agent_no) on delete cascade,
  platform     text not null check (platform in ('ig', 'x')),
  handle       text not null check (handle ~ '^[a-z0-9._]{1,30}$'),
  code         text not null check (code ~ '^HT-[A-HJ-NP-Z2-9]{6}$'),
  status       text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  verified_by  text,
  verified_at  timestamptz,
  created_at   timestamptz not null default now(),
  unique (agent_no, platform, handle)
);
create unique index if not exists rc_ambassador_accounts_owner_idx
  on public.rc_ambassador_accounts (platform, handle) where status = 'verified';

create table if not exists public.rc_ambassador_posts (
  id             uuid primary key default gen_random_uuid(),
  agent_no       text not null references public.rc_agents (agent_no) on delete cascade,
  platform       text not null check (platform in ('ig', 'x')),
  post_key       text not null unique check (post_key ~ '^(ig:[A-Za-z0-9_-]{5,40}|x:[0-9]{1,20})$'),
  url            text not null check (url ~ '^https://(www\.instagram\.com/p/|x\.com/i/status/)'),
  caption        text check (caption is null or char_length(caption) <= 100),
  account_id     bigint references public.rc_ambassador_accounts (id) on delete set null,
  author_handle  text,
  owner_checked  boolean not null default false,
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'removed')),
  auto           boolean not null default false,
  reject_reason  text,
  report_count   integer not null default 0,
  hidden_at      timestamptz,
  created_at     timestamptz not null default now(),
  published_at   timestamptz,
  reviewed_at    timestamptz,
  reviewed_by    text
);
create index if not exists rc_ambassador_posts_hub_idx on public.rc_ambassador_posts (published_at desc, id)
  where status = 'approved' and hidden_at is null;
create index if not exists rc_ambassador_posts_agent_idx on public.rc_ambassador_posts (agent_no, created_at desc);
create index if not exists rc_ambassador_posts_queue_idx on public.rc_ambassador_posts (created_at)
  where status = 'pending' or hidden_at is not null;

create table if not exists public.rc_ambassador_reports (
  post_id      uuid not null references public.rc_ambassador_posts (id) on delete cascade,
  reporter     text not null references public.rc_agents (agent_no) on delete cascade,
  reason       text not null check (reason in ('not_ht', 'spam', 'not_theirs')),
  counted      boolean not null default true,
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  primary key (post_id, reporter)
);
create index if not exists rc_ambassador_reports_reporter_idx on public.rc_ambassador_reports (reporter, created_at desc);

alter table public.rc_ambassador_accounts enable row level security;
alter table public.rc_ambassador_posts enable row level security;
alter table public.rc_ambassador_reports enable row level security;
revoke all on public.rc_ambassador_accounts, public.rc_ambassador_posts, public.rc_ambassador_reports from public, anon, authenticated;
grant select, insert, update, delete on public.rc_ambassador_accounts, public.rc_ambassador_posts, public.rc_ambassador_reports to service_role;
grant usage, select on sequence public.rc_ambassador_accounts_id_seq to service_role;

-- Submit one post. p_owner_ok: the server proved the post's author is one of
-- the agent's verified accounts (X oEmbed). p_mentions: the post text names
-- HT. Auto-approval needs both, 3+ approved posts, fewer than 3 rejections
-- in 30 days and no admin "always review".
create or replace function public.rc_ambassador_submit(
  p_agent text, p_platform text, p_key text, p_url text, p_caption text,
  p_account bigint, p_author text, p_owner_ok boolean, p_mentions boolean)
returns jsonb language plpgsql set search_path = public as $$
declare d int; w int; appr int; rej int; review_all boolean; auto boolean; new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('rc_amb:' || p_agent));
  if exists (select 1 from public.rc_ambassador_posts where post_key = p_key) then
    return jsonb_build_object('ok', false, 'error', 'duplicate');
  end if;
  select count(*) filter (where created_at > now() - interval '1 day'),
         count(*) filter (where created_at > now() - interval '7 days'),
         count(*) filter (where status = 'approved'),
         count(*) filter (where status = 'rejected' and reviewed_at > now() - interval '30 days')
    into d, w, appr, rej
    from public.rc_ambassador_posts where agent_no = p_agent;
  if d >= 3 then return jsonb_build_object('ok', false, 'error', 'day_limit'); end if;
  if w >= 10 then return jsonb_build_object('ok', false, 'error', 'week_limit'); end if;
  if p_account is not null and not exists (select 1 from public.rc_ambassador_accounts where id = p_account and agent_no = p_agent) then
    p_account := null;
  end if;
  select coalesce(ambassador_review_all, false) into review_all from public.rc_players where agent_no = p_agent;
  auto := coalesce(p_owner_ok, false) and coalesce(p_mentions, false) and appr >= 3 and rej < 3 and not coalesce(review_all, false);
  insert into public.rc_ambassador_posts (agent_no, platform, post_key, url, caption, account_id, author_handle, owner_checked,
    status, auto, published_at, reviewed_at, reviewed_by)
  values (p_agent, p_platform, p_key, p_url, nullif(p_caption, ''), p_account, p_author, coalesce(p_owner_ok, false),
    case when auto then 'approved' else 'pending' end, auto,
    case when auto then now() end, case when auto then now() end, case when auto then 'auto' end)
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'status', case when auto then 'approved' else 'pending' end, 'auto', auto);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'duplicate');
end $$;

-- Report a post. Reports between agents who block each other, and a
-- reporter's 11th+ report of the day, are kept but don't count. 2 counted
-- reports hide the post until an admin decides.
create or replace function public.rc_ambassador_report(p_agent text, p_post uuid, p_reason text)
returns jsonb language plpgsql set search_path = public as $$
declare author text; today int; counts boolean; n int;
begin
  select agent_no into author from public.rc_ambassador_posts where id = p_post and status = 'approved';
  if author is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if author = p_agent then return jsonb_build_object('ok', false, 'error', 'own_post'); end if;
  select count(*) into today from public.rc_ambassador_reports where reporter = p_agent and created_at > now() - interval '1 day';
  if today >= 20 then return jsonb_build_object('ok', false, 'error', 'report_limit'); end if;
  counts := today < 10 and not exists (select 1 from public.rc_social_blocks s
    where (s.agent_no = p_agent and s.blocked_no = author) or (s.agent_no = author and s.blocked_no = p_agent));
  insert into public.rc_ambassador_reports (post_id, reporter, reason, counted) values (p_post, p_agent, p_reason, counts)
  on conflict (post_id, reporter) do nothing;
  select count(*) into n from public.rc_ambassador_reports where post_id = p_post and counted and resolved_at is null;
  update public.rc_ambassador_posts set report_count = n,
    hidden_at = case when n >= 2 and hidden_at is null then now() else hidden_at end
   where id = p_post;
  return jsonb_build_object('ok', true);
end $$;

-- The summary refresh: Phase 1 and 2 counts as before, plus approved posts
-- that are visible.
create or replace function public.rc_community_tags_refresh(p_agent text)
returns void language plpgsql set search_path = public as $$
declare b int; p int; cq int; cp int; cf int; g int; a int;
begin
  if p_agent is null then return; end if;
  select count(*) into b from public.rc_badge_art x join public.rc_badge_catalog c on c.id = x.template_id
   where x.uploaded_by = p_agent and x.active and c.active;
  select count(distinct k) into p from (
    select public.rc_playlist_key(playlist_id, null) k from public.generated_playlists
     where agent_no = p_agent and source = 'shared' and status = 'active'
    union all
    select public.rc_playlist_key(platform, url) from public.rc_lib_maker_playlists where agent_no = p_agent
  ) x where k is not null;
  select count(*) filter (where f.status = 'qualified'), count(*) filter (where f.status = 'pending'), count(*) filter (where f.status = 'flagged')
    into cq, cp, cf
    from public.rc_referrals f join public.rc_agents ag on ag.agent_no = f.invitee and ag.retired_at is null
   where f.inviter = p_agent;
  select count(*) into g from public.rc_guide_assists ga join public.rc_agents ag on ag.agent_no = ga.newcomer and ag.retired_at is null
   where ga.guide = p_agent and ga.removed_at is null;
  select count(*) into a from public.rc_ambassador_posts where agent_no = p_agent and status = 'approved' and hidden_at is null;
  if b + p + cq + cp + cf + g + a = 0 then
    delete from public.rc_community_tags where agent_no = p_agent;
  elsif exists (select 1 from public.rc_agents where agent_no = p_agent) then
    insert into public.rc_community_tags (agent_no, badge_n, playlist_n, connector_q, connector_p, connector_f, guide_n, ambassador_n, updated_at)
    values (p_agent, b, p, cq, cp, cf, g, a, now())
    on conflict (agent_no) do update set badge_n = excluded.badge_n, playlist_n = excluded.playlist_n,
      connector_q = excluded.connector_q, connector_p = excluded.connector_p, connector_f = excluded.connector_f,
      guide_n = excluded.guide_n, ambassador_n = excluded.ambassador_n, updated_at = now();
  end if;
end $$;

drop trigger if exists rc_ct_ambassador_posts on public.rc_ambassador_posts;
create trigger rc_ct_ambassador_posts after insert or delete or update of status, hidden_at, agent_no on public.rc_ambassador_posts
  for each row execute function public.rc_ct_trg_agent_cols('agent_no');

revoke all on function public.rc_ambassador_submit(text, text, text, text, text, bigint, text, boolean, boolean),
  public.rc_ambassador_report(text, uuid, text) from public, anon, authenticated;
grant execute on function public.rc_ambassador_submit(text, text, text, text, text, bigint, text, boolean, boolean),
  public.rc_ambassador_report(text, uuid, text) to service_role;
