-- Red Zone recount: an index on play time for rc_scrobbles.
--
-- refreshDefuse (bomb.ts) re-reads every play in the event window, ordered by
-- (listened_at, agent_no, track_name), in pages of 1,000. With no index on
-- listened_at, each page walked idx_rc_scrobbles_agent across all ~2.9M
-- plays: one late page of the Nov 29-30 Swim Red Zone took ~28 s, and
-- overlapping recounts in its last hour saturated the database (website stuck
-- loading, logins failing). With this index the same page takes ~0.3 s and a
-- whole recount ~0.55 s. Read path only: no data, counting rule or game rule
-- changes.
--
-- Created live on 2026-11-30 with CREATE INDEX CONCURRENTLY (writes were not
-- blocked) and recorded as applied; IF NOT EXISTS keeps this a no-op there.
create index if not exists rc_scrobbles_listened_at_idx
  on public.rc_scrobbles (listened_at, agent_no, track_name);
