-- Friends: shortcuts + Help. A friend's row learns whether they have a
-- Backup Pass request still open to anyone ('bk'), so the row can offer
-- Help. Everything else in rc_friend_extra is exactly as in 20261214120000.
-- The request details come from friendBackupDetail on tap (one read), and
-- Help is the normal rc_backup_join (first come, block check, all rules).

create or replace function public.rc_friend_extra(p_me text, p_no text, p_offline boolean, p_share boolean, p_cells integer, p_show boolean, p_reminders boolean)
returns jsonb language sql stable security definer set search_path = public as $$
  with lv as (
    select exists (
      select 1 from public.rc_player_leaves l
       where l.agent_no = p_no and l.ends_at > now() and l.starts_at <= now()
         and (l.ended_at is null or l.ended_at > now())) as on_break
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'brk', case when lv.on_break then true end,
    'sd', case when not lv.on_break and not coalesce(p_offline, false) then (
        select (now() at time zone 'Asia/Seoul')::date - (to_timestamp(max(s.listened_at)) at time zone 'Asia/Seoul')::date
          from public.rc_scrobbles s where s.agent_no = p_no) end,
    'ch', case when coalesce(p_share, false) and not lv.on_break then (
        select jsonb_build_object('u', c.charged_until, 'af', c.auto_feed, 'cells', coalesce(p_cells, 0))
          from public.rc_agent_charge c where c.agent_no = p_no) end,
    'bp', (select jsonb_build_object('id', b.id, 'k', b.kind)
             from public.rc_bulletin_posts b
            where b.agent_no = p_no and b.status = 'open' and b.hidden_at is null and b.expires_at > now()
            order by b.created_at desc limit 1),
    'nr', case when p_reminders is false then true end,
    'rs', case when p_show is not false then (
        select jsonb_build_object('d', d.district_id, 'at', d.completed_at)
          from public.rc_player_districts d
         where d.agent_no = p_no and d.status = 'restored' and d.completed_at > now() - interval '48 hours'
         order by d.completed_at desc limit 1) end,
    'sent', (select jsonb_object_agg(kind, at) from (
        select kind, max(created_at) at from public.rc_friend_signals
         where from_no = p_me and to_no = p_no and kind <> 'thanks' and created_at > now() - interval '3 days'
         group by kind) s),
    'refs', (select jsonb_agg(kind || ':' || ref) from public.rc_friend_signals
              where from_no = p_me and to_no = p_no and kind in ('cheer', 'congrats') and created_at > now() - interval '14 days'),
    'rem', case when exists (select 1 from public.rc_friend_signals
                              where to_no = p_no and kind = 'charge' and created_at > now() - interval '12 hours') then true end,
    -- They have a Backup Pass request still open to anyone (the same
    -- requests the Helping Zone lists publicly; the edge function hides it
    -- while the viewer is already helping someone).
    'bk', case when exists (select 1 from public.rc_backup_requests b
                             where b.owner_agent_no = p_no and b.status = 'open' and b.expires_at > now()) then true end))
  from lv;
$$;

revoke all on function public.rc_friend_extra(text, text, boolean, boolean, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.rc_friend_extra(text, text, boolean, boolean, integer, boolean, boolean) to service_role;
