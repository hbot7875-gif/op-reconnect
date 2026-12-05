-- Love Is Blind (CODE KUNST feat. Jung Kook) as a track goal in every
-- current district. Approved by the owner 2026-12-06.
--
-- "Current" = the districts with goals today: Home Base and the 15 Mono
-- districts. RM Gurlie Gallery already has it (rm-gurlie-love-is-blind),
-- and any district that already has a Love Is Blind goal is skipped, so
-- nothing is ever doubled. The Old Grid placeholder (never played) is left out.
--
-- Targets: Mono 50 (the ward's "more" tier), Home Base 20 (its tier), scaled
-- by the usual mode multipliers.
--
-- New attempts only (Option A): goals are frozen into rc_player_districts at
-- district start, so active attempts keep exactly the goals, progress, XP
-- and deadline they have. Nothing is recounted.
--
-- XP: plays credited only to CODE KUNST counted toward the goal but earned no
-- goal XP (CODE KUNST is not a BTS artist). track_artist_overrides trusts him
-- for THIS title only ("love is blind"), the same per-song rule IDOL uses for
-- Nicki Minaj; his other songs stay out.

do $$
declare n int;
begin
  insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
  select d.district_id || '-love-is-blind', 'track', 'Love Is Blind', 'CODE KUNST',
         '["Love is Blind (Feat. Jung Kook of BTS)", "Love is Blind (feat. Jung Kook)"]'::jsonb,
         null, d.target, true, d.last_track + 1, d.district_id, null, '{}'::jsonb
  from (
    select g.district_id,
           case when g.district_id = 'relay-zero-hq' then 20 else 50 end as target,
           max(g.sort_order) filter (where g.kind = 'track') as last_track
    from rc_goals g
    where g.active and g.kind = 'track'
      and (g.district_id = 'relay-zero-hq' or g.district_id like 'mono-%')
      and g.district_id <> 'mono-rm-gurlie-gallery'
    group by g.district_id
  ) d
  where not exists (
    select 1 from rc_goals x
    where x.district_id = d.district_id and x.kind = 'track' and x.active
      and lower(x.label) like 'love is blind%'
  )
  on conflict (id) do nothing;

  -- Every current district now has it ...
  select count(distinct g.district_id) into n from rc_goals g
  where g.active and g.kind = 'track' and (g.district_id = 'relay-zero-hq' or g.district_id like 'mono-%')
    and not exists (select 1 from rc_goals x where x.district_id = g.district_id and x.kind = 'track'
                    and x.active and lower(x.label) like 'love is blind%');
  if n <> 0 then raise exception '% current districts still lack Love Is Blind', n; end if;
  -- ... exactly once.
  select count(*) into n from (
    select district_id from rc_goals where kind = 'track' and active and lower(label) like 'love is blind%'
    group by district_id having count(*) > 1) dup;
  if n <> 0 then raise exception 'a district has Love Is Blind twice'; end if;

  update rc_config
     set value = value || '{"love is blind": ["code kunst"]}'::jsonb
   where key = 'track_artist_overrides' and not (value ? 'love is blind');
end $$;
