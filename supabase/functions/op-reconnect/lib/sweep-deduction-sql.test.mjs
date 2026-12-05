// rc_settle_sweep_day / rc_refund_sweep_day against a real Postgres (PGlite).
// Skips without PGLITE_MODULE, like the other *-sql tests.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const modulePath = process.env.PGLITE_MODULE
const sql = readFileSync(new URL('../../../migrations/20261206130000_rc_sweep_deductions.sql', import.meta.url), 'utf8')
const AMOUNTS = JSON.stringify({ exam: 1, easy: 1, steady: 3, medium: 5, hard: 6 })

test('Signal Sweep deduction: exactly once, by the day\'s mode, never negative, exemptions, late-play refund', { skip: !modulePath }, async () => {
  const { PGlite } = await import(pathToFileURL(modulePath).href)
  const db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table rc_players (agent_no text primary key, mode text, joined_at timestamptz, charge_cells int default 0);
    create table rc_daily_activity (agent_no text, kst_date date, mode text, track_counts jsonb default '{}',
      finalized boolean default false, updated_at timestamptz default now(), primary key (agent_no, kst_date));
    create table rc_player_leaves (id bigserial primary key, agent_no text, starts_at timestamptz, ends_at timestamptz, ended_at timestamptz);
  `)
  await db.exec(sql)
  const today = (await db.query(`select ((now() at time zone 'Asia/Seoul')::date)::text d`)).rows[0].d
  const day = async (n) => (await db.query(`select ($1::date + $2::int)::text d`, [today, n])).rows[0].d
  const D = await day(-5)       // settleable
  const D2 = await day(-4)
  const EARLY = await day(-2)   // inside the 48-hour wait
  const START = await day(-30)
  const old = `'${await day(-60)}'::date`

  await db.exec(`
    insert into rc_players values
      ('RICH', 'exam', ${old}, 100),   -- day row says hard: hard applies
      ('POOR', 'hard', ${old}, 0),     -- zero balance
      ('FEW',  'hard', ${old}, 3),     -- fewer cells than the deduction
      ('NEW',  'easy', (('${D}'::date + time '10:00') at time zone 'Asia/Seoul'), 50), -- joined on D
      ('AWAY', 'medium', ${old}, 50),  -- on leave over D
      ('BACK', 'medium', ${old}, 50),  -- leave ended before D
      ('OPEN', 'easy', ${old}, 50),    -- day reopened by late plays
      ('LATE', 'steady', ${old}, 50);  -- refunded later
  `)
  for (const a of ['RICH', 'POOR', 'FEW', 'NEW', 'AWAY', 'BACK', 'LATE']) {
    await db.query(`insert into rc_daily_activity (agent_no, kst_date, mode, finalized) values ($1, $2, $3, true)`,
      [a, D, a === 'RICH' ? 'hard' : null])
  }
  await db.query(`insert into rc_daily_activity (agent_no, kst_date, finalized) values ('OPEN', $1, false)`, [D])
  await db.query(`insert into rc_daily_activity (agent_no, kst_date, mode, finalized) values ('RICH', $1, 'exam', true), ('RICH', $2, 'hard', true)`, [D2, EARLY])
  await db.query(`insert into rc_player_leaves (agent_no, starts_at, ends_at) values ('AWAY', now() - interval '8 days', now() - interval '1 day')`)
  await db.query(`insert into rc_player_leaves (agent_no, starts_at, ends_at, ended_at) values ('BACK', now() - interval '20 days', now() + interval '2 days', now() - interval '15 days')`)

  const seen = async (a, d) => (await db.query(`select updated_at from rc_daily_activity where agent_no = $1 and kst_date = $2`, [a, d])).rows[0]?.updated_at
  const settle = async (a, d = D, start = START, seenAt) =>
    (await db.query(`select * from rc_settle_sweep_day($1, $2::date, $3::timestamptz, $4::date, $5::jsonb)`,
      [a, d, seenAt === undefined ? await seen(a, d) : seenAt, start, AMOUNTS])).rows[0]
  const cells = async (a) => (await db.query(`select charge_cells c from rc_players where agent_no = $1`, [a])).rows[0].c
  const refund = async (a, d = D) => (await db.query(`select rc_refund_sweep_day($1, $2::date) n`, [a, d])).rows[0].n

  // Historical mode: the day's row (hard), not the agent's current mode (exam).
  assert.deepEqual(await settle('RICH'), { outcome: 'missed', taken: 6, balance: 94 })
  assert.deepEqual(await settle('RICH'), { outcome: 'already_settled', taken: 0, balance: 94 }, 'second call: no second deduction')
  assert.deepEqual(await settle('RICH', D2), { outcome: 'missed', taken: 1, balance: 93 }, 'a School/Exam day costs 1')
  assert.equal((await settle('RICH', EARLY)).outcome, 'too_early', 'not before 48 hours after the day ends')
  assert.equal(await cells('RICH'), 93)

  // Never negative.
  assert.deepEqual(await settle('POOR'), { outcome: 'missed', taken: 0, balance: 0 })
  assert.deepEqual(await settle('FEW'), { outcome: 'missed', taken: 3, balance: 0 })

  // Exemptions.
  assert.equal((await settle('NEW')).outcome, 'join_day')
  assert.equal(await cells('NEW'), 50)
  assert.equal((await settle('AWAY')).outcome, 'leave')
  assert.equal(await cells('AWAY'), 50)
  assert.deepEqual(await settle('BACK'), { outcome: 'missed', taken: 5, balance: 45 }, 'a leave ended early does not cover later days')

  // Waiting for late plays: open day, and a day that changed after it was counted.
  assert.equal((await settle('OPEN')).outcome, 'open')
  assert.equal((await settle('LATE', D, START, '2000-01-01T00:00:00Z')).outcome, 'stale')
  assert.equal(await cells('LATE'), 50)
  assert.equal((await settle('LATE')).outcome, 'missed')
  assert.equal(await cells('LATE'), 47)

  // Nothing retroactive.
  assert.equal((await settle('OPEN', D, await day(-3))).outcome, 'before_start')

  // Late plays complete a settled day: refunded once.
  assert.equal(await refund('LATE'), 3)
  assert.equal(await refund('LATE'), 0, 'refund is once')
  assert.equal(await cells('LATE'), 50)
  assert.equal(await refund('NEW'), 0, 'nothing to refund on an exempt day')
  assert.equal(await refund('OPEN'), 0, 'nothing to refund on an unsettled day')
  assert.equal(await refund('POOR'), 0, 'nothing was taken')
  assert.equal(await cells('POOR'), 0)

  const deducted = Object.fromEntries((await db.query(`select agent_no, sweep_cells_deducted n from rc_players`)).rows.map((r) => [r.agent_no, r.n]))
  assert.deepEqual(deducted, { RICH: 7, POOR: 0, FEW: 3, NEW: 0, AWAY: 0, BACK: 5, OPEN: 0, LATE: 0 })
  const log = (await db.query(`select count(*)::int n from rc_sweep_deductions`)).rows[0].n
  assert.equal(log, 8, 'one log row per settled agent-day (RICH twice, OPEN none)')
  const flags = (await db.query(`select count(*)::int n from rc_daily_activity where sweep_settled`)).rows[0].n
  assert.equal(flags, 8)
  const neg = (await db.query(`select count(*)::int n from rc_players where charge_cells < 0`)).rows[0].n
  assert.equal(neg, 0)
})
