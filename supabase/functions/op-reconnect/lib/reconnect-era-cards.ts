// Era Explorers: a ReConnect quest shape where each teammate completes a
// number of DIFFERENT Era Cards while on the team (first used by RM Gurlie
// Gallery, Mono Ward). Goal config: { requiredAgents: 3, eraCards: { perMember: 3 } }.
//
// It reads only the existing completion records, rc_agent_lit_eras — no
// stream recount. Those rows are written when the agent's own app polls
// (agent-charge.ts computeWeeklyEraCards, the birthday claim RPCs and the
// Love Is Blind daily marker), so a card counts once that agent has opened
// HT after finishing it, exactly like Era Cards themselves.
//
// Rules (owner, 2026-12-05):
//  - every Era Card counts: weekly cards, birthday keepsakes, the weekly
//    member cards (GOLDEN, MUSE, Jin) and the Love Is Blind daily card;
//  - one card counts once per person, however many times it is completed
//    (weekly resets, daily resets);
//  - only completions at or after the moment that member joined the team
//    (and, for someone who left, before they left).
//
// Pure (no database), so the rules are tested directly.

import { ERA_CATALOG } from './era-timeline.ts'
import { BIRTHDAY_ERA_EVENTS } from './birthday-eras.ts'
import { LIB_SPECIAL_ERA_ID, LIB_SPECIAL_XP_MARKER } from './lib-special-era.ts'

export interface EraCardsQuestConfig { perMember: number }
export interface EraCardRow { era_id: string; lit_at: string | null }
export interface MemberEraCard { id: string; name: string; at: string }

export function eraCardsConfig(config: Record<string, any> | null | undefined): EraCardsQuestConfig | null {
  const perMember = Math.floor(Number(config?.eraCards?.perMember) || 0)
  return perMember > 0 ? { perMember } : null
}

/** The card a completion record stands for. The Love Is Blind daily card is
 *  complete when its +20 XP marker is written (reaching the goal); its claim
 *  row appears only on Use — both are the same card. */
export function eraCardId(eraId: string): string {
  return eraId === LIB_SPECIAL_XP_MARKER ? LIB_SPECIAL_ERA_ID : eraId
}

const NAMES = new Map<string, string>()
for (const era of ERA_CATALOG) NAMES.set(era.id, era.name)
for (const event of BIRTHDAY_ERA_EVENTS) {
  NAMES.set(event.id, /birthday/i.test(event.cardName) ? event.cardName : `${event.cardName} · ${event.member} Birthday`)
  if (event.weeklyEra) NAMES.set(event.weeklyEra.id, event.weeklyEra.name)
}
NAMES.set(LIB_SPECIAL_ERA_ID, 'Love Is Blind')

export function eraCardName(id: string): string {
  return NAMES.get(id) || id
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)

/** This member's distinct cards completed while on the team, earliest
 *  first. `joinedAt` is inclusive; `leftAt` (a member who left) inclusive. */
export function memberEraCards(
  rows: EraCardRow[] | null | undefined,
  joinedAt: string,
  leftAt: string | null = null,
): MemberEraCard[] {
  const from = ms(joinedAt)
  const until = leftAt ? ms(leftAt) : Infinity
  if (!Number.isFinite(from)) return []
  const first = new Map<string, number>()
  for (const r of rows || []) {
    const at = ms(r.lit_at)
    if (!Number.isFinite(at) || at < from || at > until) continue
    const id = eraCardId(String(r.era_id || ''))
    if (!id) continue
    const prev = first.get(id)
    if (prev === undefined || at < prev) first.set(id, at)
  }
  return [...first.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([id, at]) => ({ id, name: eraCardName(id), at: new Date(at).toISOString() }))
}

/** Team view: each joined member's count is capped at perMember; the quest
 *  is done only when every one of `requiredAgents` joined members has
 *  perMember cards (one member's extra cards never cover a teammate). */
export function eraCardsTeamProgress(
  members: { cards: MemberEraCard[] }[],
  perMember: number,
  requiredAgents: number,
): { progress: number; goal: number; done: boolean } {
  const goal = perMember * requiredAgents
  const counted = members.map((m) => Math.min(m.cards.length, perMember))
  const progress = Math.min(goal, counted.reduce((s, n) => s + n, 0))
  const done = members.length >= requiredAgents && counted.length > 0 && counted.every((n) => n >= perMember)
  return { progress, goal, done }
}
