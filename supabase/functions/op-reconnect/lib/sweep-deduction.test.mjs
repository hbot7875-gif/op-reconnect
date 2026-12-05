// Which days the fleet sync asks the database to settle, the config, and
// what Signal Sweep shows. Pure functions; the SQL side is in
// sweep-deduction-sql.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  sweepDayComplete, sweepDaysToSettle, sweepDeductionConfig, sweepDeductionView, buildSideMissions,
  settleSweepDays, SWEEP_DEDUCTION_DEFAULTS,
} from './side-missions.ts'
import { normKeyFull } from './text.ts'

const ALLOW = ['bts', 'rm', 'agust d', 'j-hope']
const full = () => ({
  'wild flower': { n: 1 }, haegeum: { n: 2 }, 'killin it girl': { n: 1 }, swim: { n: 1, a: { bts: 1 } },
})
const cfg = { startDate: '2026-12-07', amounts: { ...SWEEP_DEDUCTION_DEFAULTS.amounts } }
const row = (kst_date, track_counts = {}, extra = {}) => ({ kst_date, track_counts, finalized: true, sweep_settled: false, updated_at: `${kst_date}T20:00:00Z`, ...extra })

test('a day is complete only with all four tracks; Chase Atlantic "Swim" does not count', () => {
  assert.equal(sweepDayComplete(full(), ALLOW, {}), true)
  const noSwim = { ...full(), swim: { n: 3, a: { 'chase atlantic': 3 } } }
  assert.equal(sweepDayComplete(noSwim, ALLOW, {}), false)
  const korean = { ...full(), 'wild flower': undefined, [normKeyFull('야생화')]: { n: 1 } } // stored key form
  assert.equal(sweepDayComplete(korean, ALLOW, {}), true, 'Korean title counts as Wild Flower')
  assert.equal(sweepDayComplete({}, ALLOW, {}), false, 'a day with no streams is missed')
})

test('settles only closed, unsettled, missed days from the start date, 48 hours after they end', () => {
  const today = '2026-12-12'
  const rows = [
    row('2026-12-06'),                              // before start: never
    row('2026-12-07'),                              // first eligible day
    row('2026-12-08', full()),                      // complete: nothing to do
    row('2026-12-09', { haegeum: { n: 4 } }),       // 1 of 4: missed (D = today-3: 48 h after it ended)
    row('2026-12-10'),                              // only 24 h after it ended: waits
    row('2026-12-11'), row('2026-12-12'),
  ]
  assert.deepEqual(sweepDaysToSettle(rows, today, cfg, ALLOW, {}).map((d) => d.date), ['2026-12-07', '2026-12-09'])
  const waiting = [row('2026-12-07', {}, { finalized: false }), row('2026-12-09', {}, { sweep_settled: true }), row('2026-12-08', {}, { updated_at: null })]
  assert.deepEqual(sweepDaysToSettle(waiting, today, cfg, ALLOW, {}), [], 'open, already settled, or never stamped: skipped')
  // Lookback: a day reopened for too long is left alone, never charged.
  const late = [row('2026-12-07')]
  assert.deepEqual(sweepDaysToSettle(late, '2026-12-17', cfg, ALLOW, {}).map((d) => d.date), [])
  assert.deepEqual(sweepDaysToSettle(late, '2026-12-16', cfg, ALLOW, {}).map((d) => d.date), ['2026-12-07'])
  // The caller's view of the row travels with it (the SQL refuses a changed row).
  assert.equal(sweepDaysToSettle([row('2026-12-07')], today, cfg, ALLOW, {})[0].updatedAt, '2026-12-07T20:00:00Z')
})

test('config: defaults, rc_config overrides, bad values ignored', () => {
  assert.deepEqual(sweepDeductionConfig({}), { startDate: '2026-12-07', amounts: { exam: 1, easy: 1, steady: 3, medium: 5, hard: 6 } })
  const o = sweepDeductionConfig({ sweep_deduction: { startDate: '2027-01-01', amounts: { hard: 8, easy: -2, medium: 'x' } } })
  assert.equal(o.startDate, '2027-01-01')
  assert.deepEqual(o.amounts, { exam: 1, easy: 1, steady: 3, medium: 5, hard: 8 })
  assert.equal(sweepDeductionConfig({ sweep_deduction: { startDate: 'tomorrow' } }).startDate, '2026-12-07')
})

test('Signal Sweep view: deduction for today\'s mode, live from the start date', () => {
  assert.deepEqual(sweepDeductionView(cfg, 'medium', '2026-12-06'),
    { mode: 'medium', cells: 5, amounts: cfg.amounts, startDate: '2026-12-07', live: false })
  assert.equal(sweepDeductionView(cfg, 'medium', '2026-12-07').live, true)
  assert.equal(sweepDeductionView(cfg, 'steady', '2026-12-07').cells, 3)
  assert.equal(sweepDeductionView(cfg, null, '2026-12-07').mode, 'easy')
  const view = buildSideMissions([{ kst_date: '2026-12-07', track_counts: full() }], '2026-12-07', ALLOW, {}, sweepDeductionView(cfg, 'hard', '2026-12-07'))
  assert.equal(view.todayDone, true)
  assert.equal(view.deduction.cells, 6)
  assert.equal(view.xpOnComplete, 10, 'XP unchanged')
  assert.equal(view.weeklyXpOnComplete, 30, 'weekly XP unchanged')
})

test('fleet sync settles each missed day with one RPC and reports errors without throwing', async () => {
  const calls = []
  const supabase = { rpc: async (name, args) => {
    calls.push([name, args])
    if (args.p_kst_date === '2026-12-09') return { data: null, error: { message: 'boom' } }
    return { data: [{ outcome: 'missed', taken: 5, balance: 10 }], error: null }
  } }
  const rows = [row('2026-12-07'), row('2026-12-08', full()), row('2026-12-09')]
  const out = await settleSweepDays(supabase, {}, 'A1', rows, '2026-12-12', ALLOW, {})
  assert.deepEqual(out, [
    { date: '2026-12-07', outcome: 'missed', taken: 5 },
    { date: '2026-12-09', outcome: 'error:boom', taken: 0 },
  ])
  assert.equal(calls.length, 2, 'complete day costs no call')
  assert.equal(calls[0][0], 'rc_settle_sweep_day')
  assert.deepEqual(calls[0][1], { p_agent_no: 'A1', p_kst_date: '2026-12-07', p_seen_updated_at: '2026-12-07T20:00:00Z',
    p_start: '2026-12-07', p_amounts: cfg.amounts })
  assert.deepEqual(await settleSweepDays(supabase, {}, 'A1', rows, '2026-12-06', ALLOW, {}), [], 'nothing before the start')
})
