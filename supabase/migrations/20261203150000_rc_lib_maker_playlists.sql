-- IS LOVE BLIND? Playlist Corner: playlists added by ARMY playlist makers.
--
-- Any playlist maker (rc_config.playlist_makers, or a badge maker, the same
-- rule as the Playlist Maker page) can add up to two Spotify or Apple Music
-- playlists; they go live straight away, credited to the maker's codename.
-- The maker can take their own down and the admin can remove any. Written
-- and read only by the edge function (service role). Additive.

create table if not exists public.rc_lib_maker_playlists (
  id          bigint generated always as identity primary key,
  agent_no    text not null references public.rc_agents (agent_no) on delete cascade,
  platform    text not null check (platform in ('spotify', 'apple')),
  title       text not null check (char_length(title) between 1 and 60),
  url         text not null check (char_length(url) between 12 and 300),
  created_at  timestamptz not null default now()
);
create index if not exists rc_lib_maker_playlists_agent_idx on public.rc_lib_maker_playlists (agent_no);
create unique index if not exists rc_lib_maker_playlists_url_idx on public.rc_lib_maker_playlists (url);

alter table public.rc_lib_maker_playlists enable row level security;
revoke all on table public.rc_lib_maker_playlists from public, anon, authenticated;
grant select, insert, delete on table public.rc_lib_maker_playlists to service_role;
