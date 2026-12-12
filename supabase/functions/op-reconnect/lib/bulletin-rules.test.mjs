import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanText, textProblem, parsePlaylistLink, looksLikeHelp, askState, countState, shownPercent,
  BODY_MAX, REPLY_MAX, errorText, ASK_TOPICS, PLATFORMS,
} from './bulletin-rules.js'

// Song and album titles, solo work included, and everyday streaming talk.
// None of these may trip the filter.
const TITLES = [
  'No More Dream', 'We Are Bulletproof Pt.2', 'N.O', 'Boy In Luv', 'Just One Day', 'Danger', 'War of Hormone',
  'I NEED U', 'Dope', 'RUN', 'Save ME', 'FIRE', 'Epilogue : Young Forever', 'Blood Sweat & Tears', 'Spring Day',
  'Not Today', 'Lie', 'Stigma', 'Awake', 'DNA', 'MIC Drop', 'Go Go', 'Pied Piper', 'Best Of Me', 'FAKE LOVE',
  'Euphoria', 'Singularity', 'IDOL', 'Answer : Love Myself', 'Serendipity', 'Trivia 起 : Just Dance',
  'Trivia 承 : Love', 'Trivia 轉 : Seesaw', 'Boy With Luv (Feat. Halsey)', 'Make It Right', 'HOME', 'Jamais Vu',
  'Dionysus', 'ON', 'Black Swan', 'Filter', 'My Time', 'Louder than bombs', '00:00 (Zero O\'Clock)', 'Inner Child',
  'Friends', 'Moon', 'Respect', 'We are Bulletproof : the Eternal', 'Dynamite', 'Life Goes On', 'Fly To My Room',
  'Blue & Grey', 'Telepathy', 'Dis-ease', 'Stay', 'Butter', 'Permission to Dance', 'My Universe', 'Yet To Come',
  'Run BTS', 'For Youth', 'Take Two', 'Bad Decisions', 'Seven', 'Standing Next to You', '3D', 'Closer to You',
  'Who', 'Like Crazy', 'FACE', 'Set Me Free Pt.2', 'Haegeum', 'Daechwita', 'People Pt.2', 'Lilith', 'Moonlight',
  'The Astronaut', 'Super Tuna', 'Abyss', 'Wild Flower', 'Come back to me', 'Lost', 'Still Life', 'Smeraldo Garden Marching Band',
  'Rebirth (Intro)', 'Slow Dancing', 'Event Horizon', 'Polar Night', 'Interlude : Shadow', 'Outro : Ego',
  'Love Is Blind?', 'ARIRANG', 'Young Forever', 'Wings', 'You Never Walk Alone', 'Love Yourself: Tear',
  'Map of the Soul: 7', 'BE', 'Proof', 'Golden', 'D-DAY', 'FACE', 'Hope World', 'Jack In The Box', 'Indigo', 'Muse',
  'Layover', 'Right Place, Wrong Person', 'Happy', 'Persona', 'Shadow', 'Ego', 'Interlude: Wings', 'Whalien 52',
  'Ma City', 'Hip Hop Phile', 'Cypher Pt.4', 'Anpanman', 'So What', 'Airplane pt.2', 'Paradise', 'Magic Shop',
  'Love Maze', 'I\'m Fine', 'Mikrokosmos', 'Dimple', 'Pied Piper', 'Sea', 'Spine Breaker', 'Coffee', 'Converse High',
  'Butterfly', 'Tomorrow', 'House of Cards', 'Begin', 'Lie', 'First Love', 'Reflection', 'Mama', 'Awake',
  '21st Century Girl', '2! 3!', 'Am I Wrong', 'Interlude : Wings', 'Blue Side', 'Daydream', 'Chicken Noodle Soup',
  'Agust D', 'Give It To Me', 'Haegeum', 'Amygdala', 'SDL', 'Snooze', 'Dear my friend', 'Seoul', 'Wild Flower (with youjeen)',
  'Yun', 'Closer Than This', 'Like Crazy (English Version)', 'Dreamers', 'Hate You', 'Too Sad to Dance', 'Shot Glass of Tears',
  'GOLDEN', 'Standing Next to You (Usher Remix)', 'Please Don\'t Change', 'Who reached Bell Tower first?',
  'Did the full album count?', 'Is Spring Day still charting?', 'Kill This Love?', // last one is a different group, still fine
]
const STREAMING = [
  'Need a playlist for Butter, 20 songs, no filler', 'Looking for a 3 hour Golden era playlist',
  'Any 2013 2015 playlists? HYYH era please', 'We hit 1,000,000 streams on Spring Day!', 'Stream 100 times a day',
  'Mute on mobile, shuffle off, repeat on', 'Playlist with 50 tracks and no repeats', 'Streaming at 2x? no, 1x only',
  'Free account or premium, does it matter?', 'Charts reset at 12:00 KST', 'my daily goal is 120 plays',
  'Mix of OT7 and solo', 'Long playlist pls 6 hrs 30 mins', 'Help with district goals for D&W', 'Anyone up or not?',
  'Who reached 500 streams', 'Ward 4 team pls', 'The 7th song, the 8th song', 'I need 3 more ARMY for Moon Station',
  'spotify, apple music or youtube music?', 'Is Hot 100 updated weekly?', 'jump or not', 'Butterfly + Fake Love + Dope',
  'Best of me (Live)', 'Chart: 1M daily on 2024-06-13', 'Agent 7 is a song?', 'Done.me later', 'Go to my card',
]

test('BTS titles, albums and streaming talk all pass', () => {
  for (const s of [...TITLES, ...STREAMING]) {
    const t = cleanText(s)
    assert.equal(textProblem(t, 200), null, `blocked: ${s}`)
  }
})

test('links, contacts, handles, agent numbers and abuse are blocked', () => {
  const cases = {
    'join here https://example.com': 'no_links', 'www.myplaylist.org': 'no_links', 'dm me on t.me/bts': 'no_links',
    'discord.gg/army': 'no_links', 'bit.ly/abc': 'no_links', 'see army.io': 'no_links', 'go to x.co/abc': 'no_links',
    'open.spotify.com/playlist/abc': 'no_links', 'mail me army@gmail.com': 'no_contact',
    'call +91 98765 43210': 'no_contact', 'whatsapp 9876543210': 'no_contact', 'text 987-654-3210-1': 'no_contact',
    'add me @army_luv': 'no_handles', 'I am AGENT0042': 'no_agent_ids', 'agent #123 here': 'no_agent_ids',
    'you are a whore': 'not_allowed', 'f u c k off': 'not_allowed', 'fuuck': null, 'kill yourself': 'not_allowed',
    'b1tch': 'not_allowed', '씨발': 'not_allowed', 'nazi': 'not_allowed',
  }
  for (const [s, want] of Object.entries(cases)) assert.equal(textProblem(cleanText(s), 200), want, s)
  assert.equal(textProblem('a'.repeat(101), BODY_MAX.team), 'too_long')
  assert.equal(textProblem('가'.repeat(100), BODY_MAX.team), null, 'counts characters, not bytes')
  assert.equal(textProblem('x'.repeat(REPLY_MAX), REPLY_MAX), null)
})

test('cleanText removes invisible characters and folds space', () => {
  assert.equal(cleanText('  hi\u200b\u202e  there\n\nARMY '), 'hi there ARMY')
  assert.equal(cleanText(null), '')
  // a zero-width space can't hide a link
  assert.equal(textProblem(cleanText('https\u200b://x.com'), 200), 'no_links')
})

test('playlist links: four services, cleaned, everything else refused', () => {
  const ok = {
    'https://open.spotify.com/playlist/37i9dQZF1DX08mhnhv6g9b?si=abc123': ['https://open.spotify.com/playlist/37i9dQZF1DX08mhnhv6g9b', 'spotify'],
    'open.spotify.com/intl-de/playlist/37i9dQZF1DX08mhnhv6g9b': ['https://open.spotify.com/playlist/37i9dQZF1DX08mhnhv6g9b', 'spotify'],
    'https://music.apple.com/us/playlist/bts-essentials/pl.0b593f1142b84a50a2c1e7088b3fb683?l=en': ['https://music.apple.com/us/playlist/bts-essentials/pl.0b593f1142b84a50a2c1e7088b3fb683', 'apple'],
    'https://music.youtube.com/playlist?list=PLabcdefghij12345&si=x': ['https://music.youtube.com/playlist?list=PLabcdefghij12345', 'ytmusic'],
    'https://m.youtube.com/watch?v=abc&list=PLabcdefghij12345&index=2': ['https://www.youtube.com/playlist?list=PLabcdefghij12345', 'youtube'],
    'https://www.youtube.com/playlist?list=PLabcdefghij12345': ['https://www.youtube.com/playlist?list=PLabcdefghij12345', 'youtube'],
  }
  for (const [s, [url, platform]] of Object.entries(ok)) assert.deepEqual(parsePlaylistLink(s), { url, platform }, s)
  for (const s of [
    'https://open.spotify.com/album/37i9dQZF1DX08mhnhv6g9b', 'https://open.spotify.com/playlist/short',
    'https://spotify.link/abc', 'https://youtu.be/abc', 'https://evil.com/open.spotify.com/playlist/37i9dQZF1DX08mhnhv6g9b',
    'https://open.spotify.com.evil.com/playlist/37i9dQZF1DX08mhnhv6g9b', 'https://user:pw@open.spotify.com/playlist/37i9dQZF1DX08mhnhv6g9b',
    'javascript:alert(1)', 'https://www.youtube.com/watch?v=abc', 'https://music.youtube.com/playlist?list=<script>',
    'https://music.apple.com/us/album/x/123', '', 'two words',
  ]) assert.equal(parsePlaylistLink(s), null, s)
})

test('help hint catches account and bug questions only', () => {
  assert.ok(looksLikeHelp('my plays are not counting'))
  assert.ok(looksLikeHelp('I can\'t log in'))
  assert.ok(!looksLikeHelp('How do Era cards work?'))
  assert.ok(!looksLikeHelp('Best playlist for Butter'))
})

test('ask and count states follow the quest rules', () => {
  const base = { activeDistrictId: null, restored: new Set(['r']), finished: new Set(['f']), onLeave: false, onTeam: false, canStart: (d) => d !== 'closed' }
  assert.equal(askState(base, { districtId: 'd' }).state, 'ask')
  assert.equal(askState(base, { districtId: 'f' }).reason, 'You finished this quest')
  assert.equal(askState(base, { districtId: 'r' }).reason, 'You restored this one')
  assert.equal(askState(base, { districtId: 'closed' }).state, 'busy')
  assert.equal(askState({ ...base, onLeave: true }, { districtId: 'd' }).state, 'busy')
  const active = { ...base, activeDistrictId: 'd', activeDistrictName: 'Bell Tower' }
  assert.equal(askState(active, { districtId: 'd' }).state, 'ask')
  assert.equal(askState({ ...active, onTeam: true }, { districtId: 'd' }).state, 'busy')
  assert.equal(askState(active, { districtId: 'x' }).reason, 'Finish Bell Tower to join')
  assert.equal(countState(base, { districtId: 'r' }).state, 'done')
  assert.equal(countState(base, { districtId: 'd' }).state, 'count')
})

test('progress shows only for the same district when the card shows it', () => {
  assert.equal(shownPercent({ live: { d: 'a', p: 41.6 } }, 'a'), 42)
  assert.equal(shownPercent({ live: { d: 'a', p: 41 } }, 'b'), null)
  assert.equal(shownPercent({ live: { d: 'a', p: 41 }, showsDistrict: false }, 'a'), null)
})

test('labels and messages', () => {
  assert.equal(ASK_TOPICS.other, 'Other')
  assert.equal(PLATFORMS.any, 'Any platform')
  assert.match(errorText('not_active'), /Stay active to post/)
  assert.doesNotMatch(errorText('not_active'), /Stream a song/)
  assert.equal(errorText('nope'), 'Something went wrong. Try again.')
})
