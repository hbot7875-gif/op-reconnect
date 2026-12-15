-- A Guide gifts a Backup Pass inside an active HT Guide chat.
--
-- The pass is one rc_player_items row: gifting moves that row to the new
-- agent, so it can't exist twice or be lost. Opening, joining, refunds and
-- Guide credit are the existing functions, untouched: once moved, the pass
-- is the new agent's like any other (a refund goes back to them).
-- Gifting writes no XP, no credit and no assist.
--
-- Limits live in unique indexes as well as in the checks: one gift per Guide
-- per KST day, one gifted pass per new agent. Additive: the edge function
-- that is live before this one keeps working.

create table if not exists public.rc_backup_pass_gifts (
  id         bigint generated always as identity primary key,
  help_id    bigint references public.rc_guide_help (id) on delete set null,
  guide      text not null references public.rc_players (agent_no) on delete cascade,
  newcomer   text not null references public.rc_players (agent_no) on delete cascade,
  item_id    uuid not null,
  sent_on    date not null,
  created_at timestamptz not null default now(),
  constraint rc_backup_pass_gifts_not_self check (guide <> newcomer)
);
create unique index if not exists rc_backup_pass_gifts_one_each on public.rc_backup_pass_gifts (newcomer);
create unique index if not exists rc_backup_pass_gifts_one_a_day on public.rc_backup_pass_gifts (guide, sent_on);
alter table public.rc_backup_pass_gifts enable row level security;
revoke all on public.rc_backup_pass_gifts from public, anon, authenticated;
grant select on public.rc_backup_pass_gifts to service_role;

-- Two more things a chat can hold: a gifted pass, and a nudge to open one.
alter table public.rc_guide_help_messages drop constraint if exists rc_guide_help_messages_kit_check;
alter table public.rc_guide_help_messages add constraint rc_guide_help_messages_kit_check
  check (kit is null or kit ~ '^(guide|qa)-[a-z0-9]{1,20}$' or kit in ('pass-gift', 'pass-tip'));

-- The bell: as before, plus 'g' when the news is a gifted pass.
create or replace function public.rc_guide_signal_refresh(p_agent text)
returns void language sql security definer set search_path = public as $$
  update public.rc_players p set guide_signal = nullif(jsonb_strip_nulls(jsonb_build_object(
    'h', (select jsonb_build_object('i', h.id, 's', h.status, 'c', g.codename, 'k', g.card_key, 't', h.topic, 'e', h.expires_at, 'a', h.created_at, 'x', h.restored_at is not null)
            from public.rc_guide_help h left join public.rc_players g on g.agent_no = h.guide
           where h.newcomer = p_agent and h.closed_at is null and h.expires_at > now()),
    'm', (select jsonb_agg(jsonb_build_object('i', u.id, 'r', u.r, 'c', o.codename, 'n', u.n, 'f', u.f, 'g', nullif(u.g, false), 'at', greatest(u.last, u.accepted_at), 'e', u.expires_at) order by u.id desc)
            from (select h.id, h.expires_at, h.accepted_at,
                         (select max(m.created_at) from public.rc_guide_help_messages m where m.help_id = h.id) as last,
                         case when h.guide = p_agent then 'g' else 'n' end r,
                         case when h.guide = p_agent then h.newcomer else h.guide end other,
                         (case when h.guide = p_agent then h.g_read_at else h.n_read_at end) is null f,
                         (select count(*) from public.rc_guide_help_messages m
                           where m.help_id = h.id and m.sender <> (case when h.guide = p_agent then 'g' else 'n' end)
                             and m.created_at > coalesce(case when h.guide = p_agent then h.g_read_at else h.n_read_at end, '-infinity')) n,
                         -- A gifted Backup Pass they haven't seen yet (only the new agent is ever gifted one).
                         (h.newcomer = p_agent and exists (select 1 from public.rc_guide_help_messages m
                           where m.help_id = h.id and m.kit = 'pass-gift' and m.created_at > coalesce(h.n_read_at, '-infinity'))) g
                    from public.rc_guide_help h
                   where (h.guide = p_agent or h.newcomer = p_agent) and h.status = 'active' and h.expires_at > now()) u
            join public.rc_players o on o.agent_no = u.other
           where u.n > 0 or u.f))), '{}'::jsonb)
   where p.agent_no = p_agent;
$$;

-- Why this Guide can't gift this agent a pass now (null = they can). The
-- same answer for the button and for the gift itself. 'gifted_today' comes
-- last: it is the only one the Guide is shown as "tomorrow".
create or replace function public.rc_guide_pass_check(p_guide text, p_newcomer text)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from public.rc_agents a join public.rc_players p on p.agent_no = a.agent_no
                      where a.agent_no = p_guide and a.agent_no <> 'AGENT000' and a.retired_at is null and p.guide_optin is true
                        and a.created_at <= now() - interval '30 days')
      or (select count(*) from public.rc_player_districts where agent_no = p_guide and status = 'restored') < 5 then 'not_guide'
    when not public.rc_guide_help_ok(p_newcomer) or public.rc_guide_help_blocked(p_guide, p_newcomer)
      or public.rc_guide_lookalike(p_guide, p_newcomer) then 'not_available'
    when exists (select 1 from public.rc_backup_pass_gifts where newcomer = p_newcomer) then 'gift_used'
    when exists (select 1 from public.rc_backup_requests where owner_agent_no = p_newcomer and status in ('open', 'joined')) then 'pass_open'
    when exists (select 1 from public.rc_player_items where agent_no = p_newcomer and item_id = 'backup-pass' and used_at is null) then 'has_pass'
    when not exists (select 1 from public.rc_player_districts d where d.agent_no = p_newcomer and d.district_id = 'relay-zero-hq' and d.status = 'active'
                      and d.activated_at + make_interval(days => coalesce((select (value #>> '{}')::int from public.rc_config where key = 'restoration_days'), 7) + case when d.deadline_extended then 3 else 0 end, hours => greatest(0, coalesce(d.deadline_extension_hours, 0))) > now()) then 'time_up'
    when not exists (select 1 from public.rc_player_items where agent_no = p_guide and item_id = 'backup-pass' and used_at is null) then 'no_pass'
    when exists (select 1 from public.rc_backup_pass_gifts where guide = p_guide and sent_on = (now() at time zone 'Asia/Seoul')::date) then 'gifted_today'
  end;
$$;

-- A reminder already sent in this chat today (KST).
create or replace function public.rc_guide_pass_tipped(p_help bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.rc_guide_help_messages where help_id = p_help and kit = 'pass-tip'
                   and created_at >= date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul');
$$;

-- What one side of a live chat sees about the pass (null = nothing).
--   new agent: ready {item} · open · joined
--   Guide:     gift {mine, later?} · tip · help {requestId, goal}
create or replace function public.rc_guide_pass_state(h public.rc_guide_help, p_role text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b public.rc_backup_requests; item uuid; why text;
begin
  if h.status <> 'active' then return null; end if;
  select * into b from public.rc_backup_requests where owner_agent_no = h.newcomer and status in ('open', 'joined') limit 1;
  if b.id is null then
    select id into item from public.rc_player_items where agent_no = h.newcomer and item_id = 'backup-pass' and used_at is null limit 1;
  elsif b.expires_at <= now() then return null;
  end if;
  if p_role = 'n' then
    return case when b.id is not null then jsonb_build_object('s', b.status) when item is not null then jsonb_build_object('s', 'ready', 'item', item) end;
  end if;
  if b.id is not null then
    if b.status <> 'open' then return null; end if;
    return jsonb_build_object('s', 'help', 'requestId', b.id, 'goal', (
      select g ->> 'label' from public.rc_player_districts d,
             jsonb_array_elements(coalesce(d.goals -> case b.goal_kind when 'track' then 'trackGoals' else 'albumGoals' end, '[]'::jsonb)) g
       where d.agent_no = b.owner_agent_no and d.district_id = b.district_id and g ->> 'id' = b.goal_ref limit 1));
  end if;
  if h.restored_at is not null then return null; end if;
  if item is not null then
    return case when not public.rc_guide_pass_tipped(h.id) then jsonb_build_object('s', 'tip') end;
  end if;
  why := public.rc_guide_pass_check(h.guide, h.newcomer);
  if why is not null and why <> 'gifted_today' then return null; end if;
  return jsonb_build_object('s', 'gift', 'later', why is not null,
    'mine', (select count(*) from public.rc_player_items where agent_no = h.guide and item_id = 'backup-pass' and used_at is null));
end $$;

-- 'gift': move one pass. 'tip': suggest opening the one they have. Only the
-- Guide of this active chat; the help locks make two taps, two tabs or a
-- closing chat wait for each other.
create or replace function public.rc_guide_help_pass(p_me text, p_id bigint, p_op text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.rc_guide_help; why text; v_item uuid; v_id bigint;
begin
  select * into h from public.rc_guide_help where id = p_id and guide = p_me;
  if h.id is null or p_op not in ('gift', 'tip') then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public.rc_guide_help_lock(h.newcomer, h.guide);
  select * into h from public.rc_guide_help where id = p_id and guide = p_me for update;
  if h.id is null or public.rc_guide_help_blocked(h.newcomer, h.guide) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if h.status <> 'active' or h.accepted_at is null or h.closed_at is not null or h.expires_at <= now() or h.restored_at is not null then
    return jsonb_build_object('ok', false, 'error', 'closed');
  end if;
  if p_op = 'tip' then
    if not public.rc_guide_help_ok(h.newcomer) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
    if exists (select 1 from public.rc_backup_requests where owner_agent_no = h.newcomer and status in ('open', 'joined')) then return jsonb_build_object('ok', false, 'error', 'pass_open'); end if;
    if not exists (select 1 from public.rc_player_items where agent_no = h.newcomer and item_id = 'backup-pass' and used_at is null) then return jsonb_build_object('ok', false, 'error', 'pass_gone'); end if;
    if public.rc_guide_pass_tipped(p_id) then return jsonb_build_object('ok', false, 'error', 'tipped_today'); end if;
  else
    why := public.rc_guide_pass_check(h.guide, h.newcomer);
    if why is not null then return jsonb_build_object('ok', false, 'error', why); end if;
    update public.rc_player_items set agent_no = h.newcomer, obtained_at = now()
     where id = (select id from public.rc_player_items where agent_no = h.guide and item_id = 'backup-pass' and used_at is null
                  order by obtained_at limit 1 for update skip locked)
    returning id into v_item;
    if v_item is null then return jsonb_build_object('ok', false, 'error', 'no_pass'); end if;
    insert into public.rc_backup_pass_gifts (help_id, guide, newcomer, item_id, sent_on)
    values (p_id, h.guide, h.newcomer, v_item, (now() at time zone 'Asia/Seoul')::date);
  end if;
  insert into public.rc_guide_help_messages (help_id, sender, kit) values (p_id, 'g', 'pass-' || p_op) returning id into v_id;
  update public.rc_guide_help set expires_at = now() + interval '3 days' where id = p_id;
  perform public.rc_guide_signal_refresh(h.newcomer);
  return jsonb_build_object('ok', true, 'id', v_id, 'item', v_item);
end $$;

-- The chat read: as before, plus the pass (see the comment inside).
drop function if exists public.rc_guide_help_chat(text, bigint, bigint);
create or replace function public.rc_guide_help_chat(p_me text, p_id bigint, p_after bigint default 0, p_pass boolean default false, p_known text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.rc_guide_help; r text; o text; seen timestamptz; msgs jsonb; live boolean; st text; pr text; full_pass boolean;
begin
  select * into h from public.rc_guide_help where id = p_id and p_me in (newcomer, guide);
  if h.id is null or h.accepted_at is null or public.rc_guide_help_blocked(h.newcomer, h.guide) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  live := h.closed_at is null and h.expires_at > now();
  if coalesce(h.closed_at, case when not live then h.expires_at end) < now() - interval '14 days' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  st := case when live then h.status when h.closed_at is not null then h.status when h.restored_at is not null then 'resolved' else 'expired' end;
  r := case when h.guide = p_me then 'g' else 'n' end;
  o := case when r = 'g' then h.newcomer else h.guide end;
  seen := case when r = 'g' then h.g_read_at else h.n_read_at end;
  select coalesce(jsonb_agg(jsonb_build_object('i', m.id, 's', m.sender, 'b', m.body, 'k', m.kit, 'at', m.created_at) order by m.id), '[]') into msgs
    from (select * from public.rc_guide_help_messages where help_id = p_id and id > p_after order by id desc limit 50) m;
  if live and (seen is null or exists (select 1 from public.rc_guide_help_messages where help_id = p_id and sender <> r and created_at > seen)) then
    if r = 'g' then update public.rc_guide_help set g_read_at = now() where id = p_id;
    else update public.rc_guide_help set n_read_at = now() where id = p_id; end if;
    perform public.rc_guide_signal_refresh(p_me);
  end if;
  -- Backup Pass: a refresh costs one lookup in the small "open or joined"
  -- index. The rest is worked out only when the chat is opened, when that
  -- request changed, or when a gift or a reminder just arrived.
  if live then
    select b.id || ':' || b.status into pr from public.rc_backup_requests b
     where b.owner_agent_no = h.newcomer and b.status in ('open', 'joined') and b.expires_at > now() limit 1;
    pr := coalesce(pr, '-');
    full_pass := p_pass and (p_known is distinct from pr or msgs @> '[{"k":"pass-gift"}]' or msgs @> '[{"k":"pass-tip"}]');
  end if;
  return jsonb_build_object('ok', true, 'id', p_id, 'role', r, 'live', live, 'status', st, 'expiresAt', h.expires_at, 'restored', h.restored_at is not null,
    'closedAt', case when not live then coalesce(h.closed_at, h.expires_at) end, 'topic', h.topic, 'note', h.note, 'reported', h.report_ticket is not null,
    'other', (select jsonb_build_object('codename', codename, 'cardKey', card_key) from public.rc_players where agent_no = o), 'messages', msgs)
    || case when live then jsonb_build_object('pr', pr) else '{}'::jsonb end
    || case when full_pass then jsonb_build_object('pass', public.rc_guide_pass_state(h, r)) else '{}'::jsonb end;
end $$;

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like 'rc\_guide\_help%' or p.proname like 'rc\_guide\_pass%' or p.proname = 'rc_guide_signal_refresh') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
