-- Pparapio Plaza (mono-pparapio-plaza, Mono Ward): its goals and the
-- "A Purple Winter 🎄" ReConnect Quest. Requested by the owner 2026-12-17.
--
-- Targets follow the ward:
--   tracks  more 50 · moderate 40 · less 30 plays
--   albums  more 5  · medium 3    · less 2 passes
-- scaled per mode as usual. Songs and albums already used in Mono Ward are
-- COPIED from the rows matching in production (label, aliases, track list),
-- so Hangul spellings come across byte for byte. New rows: Heart on the
-- Window and Christmas Tree.
--
-- A Purple Winter: 3 agents, 10 hidden songs shown as emoji clues. A
-- teammate's right guess reveals a song for the team (unlimited guesses);
-- every teammate's plays since joining add up per song; a song is done when
-- it is guessed AND has 7 plays (70 in all). 7 in every mode. Clue tracks:
-- reconnect-shared-tracks.js. White Christmas counts V's version only.
--
-- Nobody has started this district (0 attempts), so no frozen goals change.

do $$
declare
  n int;
  wc_key text := 'white christmas@@v|' || normalize('뷔', NFKD) || '|kim taehyung';
  bomnal text := normalize('봄날', NFKD);
begin
  insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
  select v.new_id, g.kind, g.label, g.artist, g.aliases, g.tracks, v.target, true, v.sort_order,
         'mono-pparapio-plaza', g.variant, '{}'::jsonb
  from (values
    ('pparapio-swim',                 'rm-gurlie-swim',                       50, 721),
    ('pparapio-love-is-blind',        'rm-gurlie-love-is-blind',              50, 722),
    ('pparapio-haegeum',              'rm-gurlie-haegeum',                    50, 723),
    ('pparapio-wild-flower',          'rm-gurlie-wild-flower',                50, 724),
    ('pparapio-killin-it-girl',       'rm-gurlie-killin-it-girl',             50, 725),
    ('pparapio-winter-ahead',         'urmi-winter-ahead',                    40, 726),
    ('pparapio-running-wild',         'angel-running-wild',                   40, 727),
    ('pparapio-body-to-body',         'taepier-body-to-body',                 40, 728),
    ('pparapio-normal',               'angel-normal',                         40, 729),
    ('pparapio-blood-sweat-tears',    'zeal-blood-sweat-tears',               30, 732),
    ('pparapio-dna',                  'angel-dna',                            30, 733),
    ('pparapio-album-arirang',        'rm-gurlie-album-arirang',               5, 740),
    ('pparapio-album-keep-swimming',  'rm-gurlie-album-keep-swimming',         5, 741),
    ('pparapio-album-happy',          'rm-gurlie-album-happy',                 3, 742),
    ('pparapio-album-d-day',          'samiksha-album-d-day',                  3, 743),
    ('pparapio-album-indigo',         'rm-gurlie-album-indigo',                3, 744),
    ('pparapio-album-ly-answer',      'dazzledew-album-love-yourself-answer',  3, 745),
    ('pparapio-album-wings',          'namu-album-wings',                      2, 746),
    ('pparapio-album-mots7-journey',  'rm-gurlie-album-mots7-journey',         2, 747)
  ) as v(new_id, src_id, target, sort_order)
  join rc_goals g on g.id = v.src_id
  on conflict (id) do nothing;
  -- Counted as present (not as inserted) so a re-run is a no-op, not an error.
  select count(*) into n from rc_goals where id like 'pparapio-%' and district_id = 'mono-pparapio-plaza';
  if n < 19 then raise exception 'expected the 19 copied goals, found %', n; end if;

  insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config) values
    ('pparapio-heart-on-the-window', 'track', 'Heart on the Window', 'Jin',
     '["Heart on the Window (with WENDY)"]'::jsonb, null, 30, true, 730, 'mono-pparapio-plaza', null, '{}'::jsonb),
    ('pparapio-christmas-tree', 'track', 'Christmas Tree', 'V',
     '[]'::jsonb, null, 30, true, 731, 'mono-pparapio-plaza', null, '{}'::jsonb)
  on conflict (id) do nothing;

  insert into rc_goals (id, kind, label, artist, aliases, tracks, target, active, sort_order, district_id, variant, config)
  values ('pparapio-reconnect-purple-winter', 'reconnect', 'A Purple Winter 🎄', 'BTS', '[]'::jsonb, null, 1, true, 750,
    'mono-pparapio-plaza', 'connect',
    jsonb_build_object('requiredAgents', 3, 'sharedTracks', jsonb_build_object(
      'target', 7, 'hidden', true, 'noun', 'songs',
      'copy', jsonb_build_object(
        'intro', 'Discover 10 BTS and solo tracks for the winter and holiday season!',
        'steps', jsonb_build_array(
          'Form a team of 3 agents.',
          'Solve the emoji clues together to reveal the hidden songs.',
          'Reach 7 plays of each song as a team.'),
        'note', 'Your plays and your teammates'' plays count together. You don''t need 7 plays each!',
        'outro', 'Solve all 10 clues and complete all the song goals to finish your ReConnect Quest. 💜'),
      'tracks', jsonb_build_array(
        jsonb_build_object('label', 'Christmas Tree', 'keys', jsonb_build_array('christmas tree'),
          'guess', jsonb_build_object('emoji', '🎄', 'hint', 'Artist: V', 'answerKeys', jsonb_build_array('christmas tree'))),
        jsonb_build_object('label', 'Christmas Love', 'keys', jsonb_build_array('christmas love'),
          'guess', jsonb_build_object('emoji', '🎅💜', 'hint', 'Artist: Jimin', 'answerKeys', jsonb_build_array('christmas love'))),
        jsonb_build_object('label', 'Snow Flower', 'keys', jsonb_build_array('snow flower'),
          'guess', jsonb_build_object('emoji', '❄️🌸', 'hint', 'Artist: V ft. Peakboy', 'answerKeys', jsonb_build_array('snow flower'))),
        jsonb_build_object('label', 'Winter Flower', 'keys', jsonb_build_array('winter flower'),
          'guess', jsonb_build_object('emoji', '🧣🌷', 'hint', 'Artist: Younha ft. RM', 'answerKeys', jsonb_build_array('winter flower'))),
        jsonb_build_object('label', 'White Christmas', 'keys', jsonb_build_array(wc_key),
          'guess', jsonb_build_object('emoji', '🤍🎄', 'hint', 'Artist: V & Bing Crosby', 'answerKeys', jsonb_build_array('white christmas'))),
        jsonb_build_object('label', 'Winter Ahead', 'keys', jsonb_build_array('winter ahead'),
          'guess', jsonb_build_object('emoji', '❄️➡️', 'hint', 'Artist: V & Park Hyo Shin', 'answerKeys', jsonb_build_array('winter ahead'))),
        jsonb_build_object('label', 'Crystal Snow', 'keys', jsonb_build_array('crystal snow'),
          'guess', jsonb_build_object('emoji', '💎❄️', 'hint', 'Artist: BTS', 'answerKeys', jsonb_build_array('crystal snow'))),
        jsonb_build_object('label', 'Winter Bear', 'keys', jsonb_build_array('winter bear'),
          'guess', jsonb_build_object('emoji', '❄️🐻', 'hint', 'Artist: V', 'answerKeys', jsonb_build_array('winter bear'))),
        jsonb_build_object('label', 'Spring Day', 'keys', jsonb_build_array('spring day', bomnal),
          'guess', jsonb_build_object('emoji', '🌸☀️', 'hint', 'Artist: BTS', 'answerKeys', jsonb_build_array('spring day', bomnal))),
        jsonb_build_object('label', 'Running Wild (Original or Holiday Remix)', 'keys', jsonb_build_array('running wild', 'running wild holiday remix'),
          'guess', jsonb_build_object('emoji', '🏃🎄', 'hint', 'Artist: Jin', 'answerKeys', jsonb_build_array('running wild', 'running wild holiday remix')))
      ))))
  on conflict (id) do nothing;

  select count(*) into n from rc_goals where district_id = 'mono-pparapio-plaza' and active;
  if n <> 22 then raise exception 'expected 22 Pparapio Plaza goals, got %', n; end if;
end $$;
