import assert from 'node:assert/strict'
import { BIRTHDAY_ERA_EVENTS, activeWeeklyBirthdayEras, isWeeklyBirthdayEraId, isBirthdayEventDate, birthdayTrackEntries } from './birthday-eras.ts'

assert.equal(activeWeeklyBirthdayEras('2026-09-01').length, 0,
  'the reusable weekly card must not compete with the one-day keepsake')
assert.deepEqual(activeWeeklyBirthdayEras('2026-09-07').map((era) => era.id), ['golden'],
  'GOLDEN should become a normal weekly Era Card the following Monday')
assert.deepEqual(activeWeeklyBirthdayEras('2026-10-19').map((era) => era.id), ['golden', 'muse'],
  'MUSE should become a normal weekly Era Card the Monday after Jimin’s birthday')
assert.equal(isWeeklyBirthdayEraId('golden', '2026-09-07'), true)
assert.equal(isWeeklyBirthdayEraId('muse', '2026-10-19'), true)
assert.equal(isWeeklyBirthdayEraId('jk-golden-birthday-2026', '2026-09-07'), false,
  'a permanent keepsake must never be spendable as a weekly card')

const eventIds = BIRTHDAY_ERA_EVENTS.map((event) => event.id)
const weeklyIds = BIRTHDAY_ERA_EVENTS.map((event) => event.weeklyEra.id)
assert.equal(new Set(eventIds).size, eventIds.length, 'birthday event ids must be unique')
assert.equal(new Set(weeklyIds).size, weeklyIds.length, 'weekly birthday Era ids must be unique')

const golden = BIRTHDAY_ERA_EVENTS[0]
assert.equal(golden.tracks.length, 13)
assert.equal(golden.weeklyEra.tracks.length, 13)
assert.ok(golden.tracks.includes('Euphoria'))
assert.ok(golden.tracks.includes('SWIM with Jung Kook (Acoustic Lofi Remix)'))
assert.equal(golden.tracks.filter((title) => title.startsWith('Seven')).length, 2,
  'both GOLDEN Seven versions remain separate album slots')

const muse = BIRTHDAY_ERA_EVENTS.find((event) => event.id === 'jimin-muse-birthday-2026')
assert.ok(muse, 'Jimin’s birthday event should be configured')
assert.equal(muse.date, '2026-10-13')
assert.deepEqual(muse.albums, ['MUSE'])
assert.equal(muse.badgeTemplateId, 'event_jimin_birthday_2026')
assert.equal(muse.tracks.length, 9)
assert.ok(muse.tracks.includes('Closer Than This'))
assert.ok(muse.tracks.includes('SWIM with Jimin (Slow Jam R&B Remix)'))
assert.ok(muse.tracks.includes('Serendipity (Full Length Edition)'))
assert.equal(muse.tracks.filter((title) => title === 'Closer Than This').length, 1,
  'Closer Than This is already on MUSE and must not become a duplicate slot')

const jin = BIRTHDAY_ERA_EVENTS.find((event) => event.id === 'jin-echo-happy-birthday-2026')
assert.ok(jin, 'Jin’s birthday event should be configured')
assert.equal(jin.badgeTemplateId, 'event_jin_birthday_2026')
assert.equal(jin.rewardHours, 10)
assert.equal(jin.roomGift, undefined, 'no shared room: the card pays badge + 10h like GOLDEN')
assert.equal(isBirthdayEventDate(jin, '2026-12-03'), false)
assert.equal(isBirthdayEventDate(jin, '2026-12-04'), true)
assert.equal(isBirthdayEventDate(jin, '2026-12-05'), true, 'extended through Dec 5 KST')
assert.equal(isBirthdayEventDate(jin, '2026-12-06'), false)
assert.equal(jin.tracks.length, 18)
// The keys the daily rollup actually wrote for these songs on Dec 2-3 2026.
const liveKeys = ['dont say you love me', 'nothing without your love', 'loser', 'rope it', 'with the clouds',
  'to me today', 'background', 'running wild', 'ill be there', 'another level', 'falling', 'i will come to you',
  'heart on the window', 'yours', 'moon', 'abyss', 'super tuna', 'the astronaut']
assert.deepEqual(birthdayTrackEntries(jin).map((entry) => entry.canonicalKey), liveKeys)
assert.ok(!birthdayTrackEntries(jin).some((entry) => entry.keys.includes('yours instrumental')))
assert.deepEqual(activeWeeklyBirthdayEras('2026-12-06').map((era) => era.id), ['golden', 'muse'])
assert.deepEqual(activeWeeklyBirthdayEras('2026-12-07').map((era) => era.id), ['golden', 'muse', 'jin'],
  'ECHO · HAPPY becomes a weekly Era Card from Monday Dec 7')
assert.equal(jin.weeklyEra.name, 'ECHO · HAPPY')
assert.equal(isWeeklyBirthdayEraId('jin-echo-happy-birthday-2026', '2026-12-07'), false)

console.log('birthday-eras: 37 tests passed')
