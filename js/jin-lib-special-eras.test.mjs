import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

import { BIRTHDAY_ERA_EVENTS } from '../supabase/functions/op-reconnect/lib/birthday-eras.ts'
import { normKeyFull } from '../supabase/functions/op-reconnect/lib/text.ts'
import { computeWeeklyEraCards, useLitEra } from '../supabase/functions/op-reconnect/lib/agent-charge.ts'
import { specialErasPopup, birthdayCompleteMessage, birthdayPopupCard } from './birthday-era-popup.js'

const jin = BIRTHDAY_ERA_EVENTS.find((event) => event.id === 'jin-echo-happy-birthday-2026')
const content = { config: { bts_artists: ['jin', 'bts', 'jung kook'], track_artist_overrides: {} } }

// Just enough Supabase for computeWeeklyEraCards; records every read and RPC.
function fakeDb(tables, rpcResult = () => true) {
  const reads = [], calls = []
  const db = {
    reads, calls,
    from(table) {
      const filters = []
      const builder = {
        select() { reads.push(table); return builder },
        eq(col, val) { filters.push((r) => r[col] === val); return builder },
        gte(col, val) { filters.push((r) => r[col] >= val); return builder },
        in(col, vals) { filters.push((r) => vals.includes(r[col])); return builder },
        rows() { return (tables[table] || []).filter((r) => filters.every((f) => f(r))) },
        maybeSingle() { return Promise.resolve({ data: builder.rows()[0] || null }) },
        then(resolve) { resolve({ data: builder.rows() }) },
        insert(row) {
          const rows = (tables[table] ||= [])
          const dup = table === 'rc_agent_lit_eras' && rows.some((r) => r.agent_no === row.agent_no && r.era_id === row.era_id && r.week_key === row.week_key)
          if (!dup) rows.push(row)
          return { select: () => ({ maybeSingle: () => Promise.resolve(dup ? { data: null, error: { code: '23505' } } : { data: row, error: null }) }) }
        },
        upsert(row, opts) {
          const rows = (tables[table] ||= [])
          if (!rows.some((r) => r[opts.onConflict] === row[opts.onConflict])) rows.push(row)
          return Promise.resolve({ data: null, error: null })
        },
      }
      return builder
    },
    rpc(name, args) { calls.push({ name, args }); return Promise.resolve({ data: rpcResult(name, args), error: null }) },
  }
  return db
}
const day = (date, libStreams, jinTracks = 0) => ({
  agent_no: 'A1', kst_date: date,
  track_counts: {
    'love is blind': { a: { 'code kunst jung kook': libStreams }, n: libStreams },
    ...Object.fromEntries(jin.tracks.slice(0, jinTracks).map((t) => [normKeyFull(t), { a: { jin: 1 }, n: 1 }])),
  },
})
const at = (iso, fn) => async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse(iso) })
  try { await fn() } finally { mock.timers.reset() }
}

test('Jin Day: card + Love Is Blind daily, claim rows read in ONE query', at('2026-12-04T09:00:00Z', async () => {
  const tables = { rc_daily_activity: [day('2026-12-04', 45, 18)], rc_agent_lit_eras: [], rc_xp_ledger: [] }
  const db = fakeDb(tables)
  const { eraCards, newlyLitEraIds } = await computeWeeklyEraCards(db, content, 'A1', 'hard')
  assert.equal(db.reads.filter((t) => t === 'rc_agent_lit_eras').length, 1, 'weekly + birthday + daily claim rows: one read')
  assert.deepEqual(eraCards.slice(0, 2).map((c) => c.id), ['jin-echo-happy-birthday-2026', 'lib-special'])
  const birthday = db.calls.find((c) => c.name === 'rc_claim_birthday_era')
  assert.equal(birthday.args.p_badge_template_id, 'event_jin_birthday_2026')
  assert.equal(birthday.args.p_reward_hours, 10)
  assert.equal(birthday.args.p_event_date_end, '2026-12-05')
  assert.equal(db.calls.some((c) => c.name === 'rc_claim_lib_special_day'), false,
    'reaching the goal pays no charge by itself: the agent must use the card')
  assert.deepEqual(tables.rc_xp_ledger.map((r) => [r.amount, r.dedup_key]), [[20, 'lib-special:A1:2026-12-04']],
    '+20 XP is credited automatically when the goal is reached')
  assert.deepEqual(newlyLitEraIds.filter((id) => id !== 'golden'), ['jin-echo-happy-birthday-2026', 'lib-special'])
  // Next polls the same day: no second XP write, no second toast.
  const again = await computeWeeklyEraCards(db, content, 'A1', 'exam')
  assert.equal(tables.rc_xp_ledger.length, 1)
  assert.equal(tables.rc_agent_lit_eras.filter((r) => r.era_id === 'lib-special-xp').length, 1)
  assert.equal(again.newlyLitEraIds.includes('lib-special'), false)
  assert.equal(again.eraCards.find((c) => c.id === 'lib-special').status, 'lit')
  const card = eraCards.find((c) => c.id === 'lib-special')
  assert.equal(card.status, 'lit', 'goal reached: ready to use today')
  assert.equal(card.daily, true)
  assert.equal(card.description, 'Special Era · daily reset at 00:00 KST.')
}))

test('Love Is Blind below the mode target: progress only, no claim', at('2026-12-04T09:00:00Z', async () => {
  const db = fakeDb({ rc_daily_activity: [day('2026-12-04', 30)], rc_agent_lit_eras: [] })
  const { eraCards } = await computeWeeklyEraCards(db, content, 'A1', 'medium')
  const card = eraCards.find((c) => c.id === 'lib-special')
  assert.deepEqual([card.done, card.total, card.remaining, card.status], [30, 35, 5, 'dark'])
  assert.equal(db.calls.some((c) => c.name === 'rc_claim_lib_special_day'), false)
  // Yesterday's streams never count toward today.
  const db2 = fakeDb({ rc_daily_activity: [day('2026-12-05', 2), day('2026-12-04', 40)], rc_agent_lit_eras: [] })
  mock.timers.setTime(Date.parse('2026-12-05T03:00:00Z'))
  const next = (await computeWeeklyEraCards(db2, content, 'A1', 'easy')).eraCards.find((c) => c.id === 'lib-special')
  assert.deepEqual([next.done, next.total], [2, 15])
}))

test('already rewarded today: switching mode cannot claim again', at('2026-12-04T09:00:00Z', async () => {
  const db = fakeDb({
    rc_daily_activity: [day('2026-12-04', 50)],
    rc_agent_lit_eras: [{ agent_no: 'A1', era_id: 'lib-special', week_key: 'day:2026-12-04', used_at: '2026-12-04T05:00:00Z' }],
  })
  for (const mode of ['hard', 'exam', 'easy']) {
    const card = (await computeWeeklyEraCards(db, content, 'A1', mode)).eraCards.find((c) => c.id === 'lib-special')
    assert.equal(card.status, 'used')
  }
  assert.equal(db.calls.some((c) => c.name === 'rc_claim_lib_special_day'), false)
}))

test('outside Dec 4-10 KST, and on the Era Card use path, there is no daily card', async () => {
  await at('2026-12-11T01:00:00Z', async () => {
    const db = fakeDb({ rc_daily_activity: [day('2026-12-11', 50)], rc_agent_lit_eras: [] })
    const { eraCards } = await computeWeeklyEraCards(db, content, 'A1', 'easy')
    assert.equal(eraCards.some((c) => c.id === 'lib-special'), false)
    assert.ok(eraCards.some((c) => c.id === 'jin'), 'ECHO · HAPPY is a weekly card by then')
    assert.equal(eraCards.some((c) => c.id === 'jin-echo-happy-birthday-2026'), false)
  })()
  await at('2026-12-04T09:00:00Z', async () => {
    const db = fakeDb({ rc_daily_activity: [day('2026-12-04', 50)], rc_agent_lit_eras: [] })
    const { eraCards } = await computeWeeklyEraCards(db, content, 'A1')
    assert.equal(eraCards.some((c) => c.id === 'lib-special'), false)
    assert.equal(db.calls.some((c) => c.name === 'rc_claim_lib_special_day'), false)
  })()
})

test('the combined popup uses the owner\'s words and replaces the generic birthday one', () => {
  const jinCard = { id: 'jin-echo-happy-birthday-2026', isSpecial: true, member: 'Jin', status: 'dark' }
  const libCard = { id: 'lib-special', isSpecial: true, daily: true, status: 'dark' }
  const both = specialErasPopup({ agentCharge: { eraCards: [jinCard, libCard] } })
  assert.equal(both.heading, 'HAPPY JIN DAY! 🎂')
  assert.deepEqual(both.sections.map((s) => [s.key, s.title, s.body, s.reward]), [
    ['jin', 'Jin Birthday Era Card', 'Celebrate Jin with his music.', '+10H ARMY Bomb charge'],
    ['lib', 'Love Is Blind — Special Era Card', 'Complete your daily goal for the next 7 days.', '+20 XP · Full ARMY Bomb charge'],
  ])
  assert.deepEqual(both.sections.map((s) => s.covers.map((c) => c.name)), [['Echo', 'Happy'], ['Prankstar']])
  assert.ok(!JSON.stringify(both).toLowerCase().includes('badge'), 'no badge mention in the popup')
  assert.equal(both.action, 'CHECK ERA CARDS')
  const libOnly = specialErasPopup({ agentCharge: { eraCards: [{ ...jinCard, status: 'keepsake' }, libCard] } })
  assert.deepEqual(libOnly.sections.map((s) => s.key), ['lib'])
  assert.equal(libOnly.heading, 'SPECIAL ERA ♡')
  assert.equal(specialErasPopup({ agentCharge: { eraCards: [] } }), null)
  assert.equal(birthdayPopupCard({ agentCharge: { eraCards: [libCard] } }), null, 'the daily card is not a birthday card')
  assert.equal(birthdayCompleteMessage({ daily: true, name: 'Love Is Blind' }), 'Love Is Blind goal reached · +20 XP added. Use the card today for a full ARMY Bomb charge.')
  assert.equal(birthdayCompleteMessage({ member: 'Jin' }), 'Birthday Era Complete · You unlocked the Jin Birthday Badge and earned +10H charge.')
})

test('Use pays once, only after the goal, only today', at('2026-12-04T09:00:00Z', async () => {
  const tables = {
    rc_players: [{ agent_no: 'A1', mode: 'easy' }],
    rc_daily_activity: [day('2026-12-04', 15)],
    rc_agent_charge: [{ agent_no: 'A1', charged_until: '2026-12-06T09:00:00Z' }],
  }
  let paid = false
  const db = fakeDb(tables, (name) => { if (name !== 'rc_claim_lib_special_day' || paid) return false; paid = true; return true })
  const first = await useLitEra(db, content, 'A1', 'lib-special')
  assert.equal(first.success, true)
  assert.equal(first.fullCharge, true)
  assert.deepEqual(db.calls.find((c) => c.name === 'rc_claim_lib_special_day').args,
    { p_agent_no: 'A1', p_kst_date: '2026-12-04', p_start: '2026-12-04', p_end: '2026-12-10', p_xp: 20, p_hours: 48 })
  const again = await useLitEra(db, content, 'A1', 'lib-special')
  assert.deepEqual(again, { success: false, error: 'era_card_not_ready' }, 'second Use the same day pays nothing')

  const short = fakeDb({ ...tables, rc_daily_activity: [day('2026-12-04', 14)] })
  assert.equal((await useLitEra(short, content, 'A1', 'lib-special')).error, 'era_card_not_ready')
  assert.equal(short.calls.length, 0, 'below the goal the claim function is never called')
  const yesterday = fakeDb({ ...tables, rc_daily_activity: [day('2026-12-03', 40)] })
  assert.equal((await useLitEra(yesterday, content, 'A1', 'lib-special')).error, 'era_card_not_ready',
    'a ready card from yesterday expired at 00:00 KST')
}))
