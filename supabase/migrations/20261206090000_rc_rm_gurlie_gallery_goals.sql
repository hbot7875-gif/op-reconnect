-- RM Gurlie Gallery (mono-rm-gurlie-gallery): its goals and the new
-- Era Explorers ReConnect Quest. Approved by the owner 2026-12-05.
--
-- Targets follow the ward (Samiksha Springs, Bangtan Seven Bridge):
--   tracks  more 50 · medium 40 · less 30 plays
--   albums  more 5  · medium 3  · less 2 passes
-- scaled per mode as usual (exam 1 · easy 1.3 · easy+ 2.5 · medium 3.5 · hard 6).
--
-- Songs and albums already used in Mono Ward are COPIED from the rows that
-- have been matching in production (label, aliases, track list, config), so
-- Hangul spellings come across byte for byte. New rows: Love Is Blind, IDOL,
-- White Christmas and the album 2 Cool 4 Skool.
--
-- IDOL: the plain song, "IDOL (feat. Nicki Minaj)" and both live spellings
-- ("IDOL (Live)" already reads as "idol"; "IDOL - Live" is an alias). The
-- Japanese version stays its own song ("idol japanese ver"), never counted.
--
-- White Christmas: config.artistOnly makes the goal count only plays whose
-- credited artist includes V (text.ts artistOnlyKey) — Bing Crosby's,
-- Michael Bublé's and other artists' own recordings share the title and
-- must not count. Needs the matching edge function (same release).
--
-- 2 Cool 4 Skool: the 7 tracks as streaming services list them ("I Like It"
-- plays as "Like"; "We Are Bulletproof, Pt. 2" is a different key from
-- "Pt.2", so it is an alias).
--
-- Era Explorers: 3 agents, each completes 3 different Era Cards after they
-- join (reconnect-era-cards.ts) — read from rc_agent_lit_eras, no recount.
--
-- Nobody has started this district (0 attempts), so no frozen goals change.

do $$
declare n int;
begin
  insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
  select v.new_id, g.kind, g.label, coalesce(g.artist, v.artist), g.aliases, g.tracks, v.target, true, v.sort_order,
         'mono-rm-gurlie-gallery', g.variant, coalesce(g.config, '{}'::jsonb)
  from (values
    ('rm-gurlie-swim',                 'samiksha-swim',                  50, 681, null),
    ('rm-gurlie-wild-flower',          'samiksha-wild-flower',           50, 683, null),
    ('rm-gurlie-haegeum',              'samiksha-haegeum',               50, 684, null),
    ('rm-gurlie-killin-it-girl',       'samiksha-killin-it-girl',        50, 685, null),
    ('rm-gurlie-winter-ahead',         'samiksha-winter-ahead',          40, 686, null),
    ('rm-gurlie-love-maze',            'minimin-love-maze',              40, 687, null),
    ('rm-gurlie-into-the-sun',         'namu-into-the-sun',              40, 688, null),
    ('rm-gurlie-neuron',               'namu-neuron',                    40, 689, null),
    ('rm-gurlie-winter-flower',        'taepier-winter-flower',          30, 692, null),
    ('rm-gurlie-album-arirang',        'samiksha-album-arirang',          5, 700, null),
    ('rm-gurlie-album-keep-swimming',  'samiksha-album-keep-swimming',    5, 701, null),
    ('rm-gurlie-album-indigo',         'samiksha-album-indigo',           3, 702, null),
    ('rm-gurlie-album-happy',          'samiksha-album-happy',            3, 703, null),
    ('rm-gurlie-album-hots',           'angel-album-hope-on-the-street',  3, 704, 'j-hope'),
    ('rm-gurlie-album-mots7-journey',  'namu-album-mots7-journey',        2, 705, null)
  ) as v(new_id, src_id, target, sort_order, artist)
  join rc_goals g on g.id = v.src_id
  on conflict (id) do nothing;
  -- Counted as present (not as inserted) so a re-run is a no-op, not an error.
  select count(*) into n from rc_goals where id like 'rm-gurlie-%' and district_id = 'mono-rm-gurlie-gallery';
  if n < 15 then raise exception 'expected the 15 copied goals, found %', n; end if;

  insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config) values
    ('rm-gurlie-love-is-blind', 'track', 'Love Is Blind', 'CODE KUNST',
     '["Love is Blind (Feat. Jung Kook of BTS)", "Love is Blind (feat. Jung Kook)"]'::jsonb,
     null, 50, true, 682, 'mono-rm-gurlie-gallery', null, '{}'::jsonb),
    ('rm-gurlie-idol', 'track', 'IDOL', 'BTS',
     '["IDOL (feat. Nicki Minaj)", "IDOL - Live", "IDOL (Live)"]'::jsonb,
     null, 30, true, 690, 'mono-rm-gurlie-gallery', null, '{}'::jsonb),
    ('rm-gurlie-white-christmas', 'track', 'White Christmas', 'V',
     '["White Christmas (with V of BTS)"]'::jsonb,
     null, 30, true, 691, 'mono-rm-gurlie-gallery', null,
     '{"artistOnly": ["V", "뷔", "Kim Taehyung"]}'::jsonb),
    ('rm-gurlie-album-2-cool-4-skool', 'album', '2 Cool 4 Skool', 'BTS', '[]'::jsonb,
     '[{"label": "Intro: 2 Cool 4 Skool", "aliases": ["Intro: 2 Cool 4 Skool (feat. DJ Friz)"]},
       {"label": "We Are Bulletproof Pt.2", "aliases": ["We Are Bulletproof, Pt. 2"]},
       {"label": "Skit: Circle Room Talk", "aliases": []},
       {"label": "No More Dream", "aliases": []},
       {"label": "Interlude", "aliases": []},
       {"label": "Like", "aliases": ["I Like It"]},
       {"label": "Outro: Circle Room Cypher", "aliases": []}]'::jsonb,
     2, true, 706, 'mono-rm-gurlie-gallery', null, '{}'::jsonb),
    ('rm-gurlie-reconnect-era-explorers', 'reconnect', 'Era Explorers', 'BTS', '[]'::jsonb, null, 1, true, 710,
     'mono-rm-gurlie-gallery', 'connect',
     '{"requiredAgents": 3, "eraCards": {"perMember": 3}}'::jsonb)
  on conflict (id) do nothing;

  select count(*) into n from rc_goals where district_id = 'mono-rm-gurlie-gallery' and active;
  if n <> 20 then raise exception 'expected 20 RM Gurlie Gallery goals, got %', n; end if;
end $$;
