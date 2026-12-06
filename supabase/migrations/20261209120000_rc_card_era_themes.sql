-- BTS era themes for the Agent Card.
--
-- 29 cosmetic card themes ('era-<album>'), one opening every 3 restored
-- districts. Which ones an agent may pick is checked by the Edge Function
-- on save (agent-card-rules.js, from the same restored count Restorer uses).
-- This only widens the list of values card_skin may hold. No new table, no
-- new column, no data change: every current card keeps its style.

do $$
declare c record;
begin
  -- The original check was declared inline on the column (20261207120000),
  -- so its name is generated: drop whichever check mentions card_skin.
  for c in
    select conname from pg_constraint
    where conrelid = 'public.rc_players'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%card_skin%'
  loop
    execute format('alter table public.rc_players drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.rc_players add constraint rc_players_card_skin_check check (card_skin in (
  'holo', 'bora', 'city', 'diary', 'gold', 'restored',
  'era-arirang', 'era-echo', 'era-happy', 'era-muse', 'era-rpwp', 'era-hots', 'era-golden',
  'era-layover', 'era-dday', 'era-face', 'era-indigo', 'era-jitb', 'era-proof', 'era-be',
  'era-d2', 'era-mots7', 'era-persona', 'era-mono', 'era-answer', 'era-tear', 'era-hopeworld',
  'era-her', 'era-ynwa', 'era-wings', 'era-agustd', 'era-yf', 'era-hyyh2', 'era-hyyh1', 'era-dw'
));
