// LOVE IS BLIND? — the event's server logic, Phase 1 (team choice, pass,
// invites, CHOEAEDOL Friend Exchange, admin overview/config).
//
// Plain JS over a small `store` (love-is-blind.ts is the Supabase adapter;
// the tests pass an in-memory one), so every rule can be tested in Node.
//
// Privacy, in one place:
//   * agentNo is only ever the session-verified caller (index.ts).
//   * Player responses never carry another agent's number: other agents are
//     codename + avatar + an opaque member_key.
//   * A CHOEAEDOL username is shown to other agents only while its owner has
//     "Show to HT agents" switched on.
//   * Admin responses (admin key only) carry agent numbers for moderation.

import {
  libConfig, LIB_DEFAULTS, LIB_TEAMS, teamById, CHOICE_SECONDS, choiceInTime, teamPickOpen,
  eventPhase, libArchived, countdownOf, roundsAt, newInviteCode, cleanInviteCode, invitePoints,
  checkChoeaedolName, checkRefCode, normSearch, SEARCH_MIN, SEARCH_LIMIT, CHOICE_GRACE_MS } from './love-is-blind-rules.js'
import { createLibLive } from './love-is-blind-live.js'
import { createLibResults } from './love-is-blind-results.js'
import { createLibParty } from './love-is-blind-party.js'
import { createLibBattle } from './love-is-blind-battle.js'
import { createLibTeam } from './love-is-blind-team.js'
import { createLibPlaylists } from './love-is-blind-playlists.js'

const fail = (error, extra = {}) => ({ success: false, error, ...extra })
const agentOf = (p) => String(p?.agentNo || '').trim().toUpperCase()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_ATTEMPTS = 60
// How long the event view may reuse its same-for-everyone pieces.
const SHARED_MS = 15_000

export function createLibService(store, clock = () => Date.now()) {
  const config = async () => libConfig(await store.config())
  const live = createLibLive(store, clock)
  const results = createLibResults(store, clock, live)
  const battle = createLibBattle(store, clock, config)
  const party = createLibParty(store, clock)
  const team = createLibTeam(store, clock, config)
  const makers = createLibPlaylists(store, clock, config)
  // A feed problem never blocks the moment itself.
  const quietly = async (fn) => { try { await fn() } catch (e) { console.error('lib party:', e?.message || e) } }

  /** The config a player may see (no admin-only fields). */
  function publicConfig(cfg, now) {
    const r = roundsAt(cfg, now)
    return {
      title: cfg.title,
      eventDate: cfg.eventDate,
      releaseAt: cfg.releaseAt,
      trackingEndsAt: cfg.trackingEndsAt,
      // Questions stay hidden until the round opens.
      rounds: r.list.map((x) => ({ n: x.n, opensAt: x.opensAt, closesAt: x.closesAt, minutes: x.minutes, status: x.status, question: x.status === 'upcoming' ? null : x.question })),
      nextRound: r.next ? r.next.n : null,
      debateEnabled: cfg.debateEnabled,
      forbiddenWords: cfg.forbiddenWords,
      wordPickMinutes: cfg.wordPickMinutes,
      weights: cfg.weights,
      invite: { pointsEach: cfg.invite.pointsEach, minPlays: cfg.invite.minPlays, minLibPlays: cfg.invite.minLibPlays },
      ambition: cfg.ambition,
      theme: cfg.theme,
      photos: cfg.photos,
      playlists: cfg.playlists,
      clip: cfg.clip,
      teams: LIB_TEAMS,
    }
  }

  async function inviteSummary(agentNo, cfg) {
    const rows = await store.invitesBy(agentNo)
    const names = await store.profiles(rows.map((r) => r.invitee))
    const qualified = rows.filter((r) => r.status === 'qualified').length
    // +1 team point for every qualified invite, no maximum.
    return {
      invited: rows.filter((r) => r.status !== 'rejected').length,
      qualified,
      points: invitePoints(qualified, cfg),
      history: rows.slice(0, 20).map((r) => ({
        codename: names.get(r.invitee)?.name || 'New agent',
        // A flagged invite is still "checking" to the inviter.
        status: r.status === 'flagged' ? 'pending' : r.status,
        at: r.attributed_at,
      })),
    }
  }

  /** Everything the event page and the City need, in one read. */
  async function getEvent(params) {
    const agentNo = agentOf(params)
    const now = clock()
    const cfg = await config()
    if (!cfg.enabled) return { success: true, enabled: false, serverNow: new Date(now).toISOString() }
    let me = await store.member(agentNo)
    // A window opened and left to run out (popup closed mid-count): HT
    // assigns the side on the next read, as ARIRANG did. Never before the
    // late-tap grace, and never for an agent who didn't open a window.
    if (me && !me.team && me.attempt_deadline && now > Date.parse(me.attempt_deadline) + CHOICE_GRACE_MS && teamPickOpen(cfg, now)) {
      const a = await autoAssign({ agentNo }, { graceMs: CHOICE_GRACE_MS })
      if (a.success) me = await store.member(agentNo)
    }
    // Everything below only reads, and no read needs another's answer, so
    // they all go at once. The side sizes and the venue feed are the same for
    // every agent: a few seconds' shared copy (store.shared, where the store
    // has one). Debate rounds, banned words, penalties, streaming counts,
    // scores, the Team GC badge and the agent's own progress stay live.
    const shared = store.shared || ((_k, _ms, load) => load())
    const phase = eventPhase(cfg, now)
    const [counts, profiles, mpl, invites, liveView, result, partyView, teamChat] = await Promise.all([
      shared('lib_team_counts', SHARED_MS, () => store.countTeams()),
      store.profiles([agentNo]),
      makers.forAgent(agentNo),
      me?.team ? inviteSummary(agentNo, cfg) : null,
      live.liveSummary(cfg, now, agentNo, me?.team || null),
      phase === 'final' ? results.publicResult(agentNo) : null,
      shared(`lib_party:${phase}`, SHARED_MS, () => party.summary(cfg, now, { limit: 4, scan: 40 })).catch(() => null),
      me?.team ? team.teamChatSummary(cfg, now, me, agentNo).catch(() => null) : null,
    ])
    const profile = profiles.get(agentNo) || { name: 'AGENT', avatar: null }
    return {
      success: true,
      enabled: true,
      serverNow: new Date(now).toISOString(),
      phase,
      // Result approved: a read-only record (no chats, picks or check-ins).
      archived: libArchived(cfg),
      countdown: countdownOf(cfg, now),
      pickOpen: teamPickOpen(cfg, now),
      popup: cfg.popup,
      config: { ...publicConfig(cfg, now), makerPlaylists: mpl },
      // Side sizes only after you've picked (the pick is meant to be blind).
      teams: me?.team ? { love: counts.love || 0, people: counts.people || 0 } : null,
      me: {
        codename: profile.name,
        avatar: profile.avatar,
        agentNo,
        team: me?.team || null,
        chosenAt: me?.chosen_at || null,
        assignedBy: me?.team ? me.team_assigned_by || 'agent' : null,
        inviteCode: me?.team ? me?.invite_code || null : null,
        choeaedol: me?.choeaedol || null,
        choeaedolPublic: !!me?.choeaedol_public,
        // Approved pass photo (only ids still in the list count).
        photoId: cfg.photos.some((p) => p.id === me?.photo_id) ? me.photo_id : null,
        photoOnCard: me?.photo_on_card !== false,
      },
      invites,
      ...liveView,
      // Frozen, owner-approved result (Phase 3); null until then.
      result,
      // The venue: stage + the newest few feed lines (the City card and the
      // venue pick the most recent real activity from them; same one read).
      party: partyView,
      // Team Hub chat badge: own side's topic and unread count (null without a side).
      teamChat,
    }
  }

  /** The venue's full feed (the pre-party sheet). */
  async function getParty() {
    const cfg = await config()
    if (!cfg.enabled) return fail('event_off')
    return { success: true, ...(await party.summary(cfg, clock())) }
  }

  // ── Team choice ────────────────────────────────────────────────────

  /** The 7-second window opens when the popup does — and only once (the
   *  ARIRANG model): a refresh, another tab or another device count down to
   *  the same moment. A window that has run out with no pick is assigned the
   *  smaller side. Already on a side: that side. */
  async function startChoice(params) {
    const agentNo = agentOf(params)
    const now = clock()
    const cfg = await config()
    let me = await store.member(agentNo)
    if (me?.team) return { success: true, team: me.team, assignedBy: me.team_assigned_by || 'agent', secondsLeft: 0 }
    if (!teamPickOpen(cfg, now)) return fail('pick_closed')
    if (!me) me = await store.insertMember(agentNo)
    if (me.attempt_deadline) {
      const left = Date.parse(me.attempt_deadline) - now
      if (left > 0) return { success: true, team: null, secondsLeft: left / 1000, deadline: me.attempt_deadline, serverNow: new Date(now).toISOString() }
      return autoAssign({ agentNo })
    }
    if ((me?.attempts || 0) >= MAX_ATTEMPTS) return fail('too_many_attempts')
    const deadline = new Date(now + CHOICE_SECONDS * 1000).toISOString()
    const row = await store.updateMember(agentNo, { attempt_deadline: deadline, attempts: (me?.attempts || 0) + 1 }, { teamNull: true })
    if (!row) {
      const again = await store.member(agentNo)
      return again?.team ? { success: true, team: again.team, secondsLeft: 0 } : fail('server_error')
    }
    return { success: true, team: null, secondsLeft: CHOICE_SECONDS, deadline, serverNow: new Date(now).toISOString() }
  }

  /** The window ran out with no pick: HT assigns the side with fewer
   *  members (tie: coin flip), atomically in SQL. Refused before the
   *  deadline (and for an agent who never opened a window). */
  async function autoAssign(params, { graceMs = 0 } = {}) {
    const agentNo = agentOf(params)
    const cfg = await config()
    const me = await store.member(agentNo)
    if (me?.team) return { success: true, team: me.team, assignedBy: me.team_assigned_by || 'agent', already: true }
    if (!teamPickOpen(cfg, clock())) return fail('pick_closed')
    const r = await store.autoAssign(agentNo, graceMs)
    if (!r?.ok) return fail(r?.error || 'server_error', r?.waitMs ? { waitMs: Number(r.waitMs) } : {})
    if (!r.already) {
      await ensureInviteCode(agentNo)
      await quietly(() => party.logPass(agentNo, cfg))
    }
    return { success: true, team: r.team, assignedBy: r.assignedBy, ...(r.already ? { already: true } : {}) }
  }

  /** Lock in a side, only inside the attempt the agent started. */
  async function chooseTeam(params) {
    const agentNo = agentOf(params)
    const team = teamById(String(params?.team || ''))
    if (!team) return fail('team_invalid')
    const now = clock()
    const cfg = await config()
    const me = await store.member(agentNo)
    if (me?.team) return { success: true, team: me.team, already: true }
    if (!teamPickOpen(cfg, now)) return fail('pick_closed')
    if (!me || !choiceInTime(me.attempt_deadline, now)) return fail('time_up')
    const chosenAt = new Date(now).toISOString()
    const row = await store.updateMember(agentNo, { team: team.id, chosen_at: chosenAt, attempt_deadline: null, team_assigned_by: 'agent' }, { teamNull: true })
    if (!row) {
      const again = await store.member(agentNo)
      return again?.team ? { success: true, team: again.team, already: true } : fail('server_error')
    }
    await ensureInviteCode(agentNo)
    await quietly(() => party.logPass(agentNo, cfg))
    await store.audit(agentNo, 'team_chosen', { team: team.id, attempts: me.attempts })
    return { success: true, team: team.id, chosenAt }
  }

  async function ensureInviteCode(agentNo) {
    const me = await store.member(agentNo)
    if (me?.invite_code) return me.invite_code
    for (let i = 0; i < 6; i++) {
      const code = newInviteCode()
      if (await store.setInviteCode(agentNo, code)) return code
    }
    return null
  }

  // ── Invites ────────────────────────────────────────────────────────

  /** Called once by registerAgent, right after a new account is created
   *  from an invite link. Never fails the sign-up; returns why it didn't
   *  attribute, for the audit. */
  async function attributeInvite(inviteeAgentNo, rawCode) {
    const code = cleanInviteCode(rawCode)
    if (!code) return { attributed: false, reason: 'no_code' }
    const now = clock()
    const cfg = await config()
    if (!cfg.enabled || now >= Date.parse(cfg.trackingEndsAt)) return { attributed: false, reason: 'closed' }
    const inviter = await store.memberByCode(code)
    if (!inviter?.team) return { attributed: false, reason: 'unknown_code' }
    if (inviter.agent_no === inviteeAgentNo) return { attributed: false, reason: 'self' }
    const ok = await store.insertInvite({ invitee: inviteeAgentNo, inviter: inviter.agent_no, code })
    await store.audit('system', ok ? 'invite_attributed' : 'invite_duplicate', { invitee: inviteeAgentNo, inviter: inviter.agent_no, code })
    return { attributed: ok, reason: ok ? null : 'already_attributed' }
  }

  // ── CHOEAEDOL ──────────────────────────────────────────────────────

  async function setChoeaedol(params) {
    const agentNo = agentOf(params)
    if (!await store.throttle(`lib-gda:${agentNo}`, 20, 600)) return fail('slow_down')
    const now = new Date(clock()).toISOString()
    let me = await store.member(agentNo)
    if (!me) me = await store.insertMember(agentNo)
    if (params?.remove) {
      await store.updateMember(agentNo, { choeaedol: null, choeaedol_public: false, choeaedol_at: now })
      return { success: true, choeaedol: null, choeaedolPublic: false }
    }
    const checked = checkChoeaedolName(params?.username)
    if (!checked.ok) return fail('username_invalid', { reason: checked.reason })
    const isPublic = params?.public === true
    // First ever save: +1 CHOEAEDOL point for the agent's team (counted
    // per team wherever the score is built). Never cleared or repeated.
    await store.updateMember(agentNo, { choeaedol: checked.value, choeaedol_public: isPublic, choeaedol_at: now, ...(me.choeaedol_first_at ? {} : { choeaedol_first_at: now }) })
    // GDA Ready: +1 permanent HT XP, the first time ever (public or
    // private). The ledger's dedup key makes every later save a no-op.
    const xp = await store.awardGdaXp(agentNo)
    if (xp) {
      await store.feedEvent?.(agentNo, 'gda_ready', `gda-ready:${agentNo}`)
      await quietly(() => party.logGda(agentNo))
    }
    return { success: true, choeaedol: checked.value, choeaedolPublic: isPublic, xpAwarded: xp ? 1 : 0 }
  }

  /** CHOEAEDOL referral code: optional, independent of the username, and
   *  private unless the agent switches sharing on. Shared for convenience
   *  only — HT never checks codes or awards CHOEAEDOL hearts, and this has
   *  nothing to do with HT event invites or team points. */
  async function setRefCode(params) {
    const agentNo = agentOf(params)
    if (!await store.throttle(`lib-gda:${agentNo}`, 20, 600)) return fail('slow_down')
    const now = new Date(clock()).toISOString()
    if (!await store.member(agentNo)) await store.insertMember(agentNo)
    if (params?.remove) {
      await store.updateMember(agentNo, { choeaedol_ref: null, choeaedol_ref_public: false, choeaedol_ref_at: now })
      return { success: true, refCode: null, refPublic: false }
    }
    const checked = checkRefCode(params?.code)
    if (!checked.ok) return fail('ref_invalid', { reason: checked.reason })
    const isPublic = params?.public === true
    await store.updateMember(agentNo, { choeaedol_ref: checked.value, choeaedol_ref_public: isPublic, choeaedol_ref_at: now })
    return { success: true, refCode: checked.value, refPublic: isPublic }
  }

  /** Your own CHOEAEDOL username (and referral code), for the standalone GDA
   *  screen. No event config or dates involved: open before, during and after. */
  async function gdaMe(params) {
    const me = await store.member(agentOf(params))
    return { success: true, choeaedol: me?.choeaedol || null, choeaedolPublic: !!me?.choeaedol_public, refCode: me?.choeaedol_ref || null, refPublic: !!me?.choeaedol_ref_public }
  }

  /** The Friend Exchange: opted-in agents only, at most SEARCH_LIMIT per
   *  page, throttled so the list can't be pulled down in bulk. */
  async function friendSearch(params) {
    const agentNo = agentOf(params)
    if (!await store.throttle(`lib-friends:${agentNo}`, 40, 60)) return fail('slow_down')
    const q = normSearch(params?.q)
    if (q && [...q].length < SEARCH_MIN) return fail('query_short')
    const page = Math.max(0, Math.min(20, Number.isInteger(Number(params?.page)) ? Number(params.page) : 0))
    // Only what each agent chose to share: the username if its switch is
    // on, the referral code if ITS switch is on. Nothing else leaves here.
    const rows = (await store.publicDirectory()).filter((r) => r.agent_no !== agentNo)
      .map((r) => ({
        ...r,
        choeaedol: r.choeaedol_public && r.choeaedol ? r.choeaedol : null,
        ref: r.choeaedol_ref_public && r.choeaedol_ref ? r.choeaedol_ref : null,
      }))
      .filter((r) => r.choeaedol || r.ref)
    const profiles = await store.profiles(rows.map((r) => r.agent_no))
    const marks = await store.marks(agentNo)
    const latest = (r) => String([r.choeaedol ? r.choeaedol_at : null, r.ref ? r.choeaedol_ref_at : null].filter(Boolean).sort().pop() || '')
    const all = rows.map((r) => ({ row: r, name: profiles.get(r.agent_no)?.name || 'Agent', avatar: profiles.get(r.agent_no)?.avatar || null }))
      .filter((x) => !q || (x.row.choeaedol && normSearch(x.row.choeaedol).includes(q)) || normSearch(x.name).includes(q))
      .sort((a, b) => latest(b.row).localeCompare(latest(a.row)))
    const slice = all.slice(page * SEARCH_LIMIT, (page + 1) * SEARCH_LIMIT)
    return {
      success: true,
      total: all.length,
      page,
      more: all.length > (page + 1) * SEARCH_LIMIT,
      added: marks.size,
      items: slice.map((x) => ({
        memberKey: x.row.member_key, codename: x.name, avatar: x.avatar, choeaedol: x.row.choeaedol,
        refCode: x.row.ref, team: x.row.team || null, added: !!x.row.choeaedol && marks.has(x.row.member_key),
      })),
    }
  }

  /** Save (or clear) the approved pass photo, so it follows the agent to
   *  every device. Only ids from the admin's list are accepted. */
  async function setPhoto(params) {
    const agentNo = agentOf(params)
    const cfg = await config()
    const id = params?.photoId == null ? null : String(params.photoId)
    if (id !== null && !cfg.photos.some((p) => p.id === id)) return fail('photo_unknown')
    if (!await store.throttle(`lib-photo:${agentNo}`, 30, 600)) return fail('slow_down')
    if (!await store.member(agentNo)) await store.insertMember(agentNo)
    await store.updateMember(agentNo, { photo_id: id, photo_on_card: params?.onCard !== false })
    return { success: true, photoId: id, photoOnCard: params?.onCard !== false }
  }

  async function friendMark(params) {
    const agentNo = agentOf(params)
    const key = String(params?.memberKey || '')
    if (!UUID.test(key)) return fail('bad_request')
    if (!await store.throttle(`lib-mark:${agentNo}`, 120, 600)) return fail('slow_down')
    const target = await store.memberByKey(key)
    if (!target?.choeaedol_public || target.agent_no === agentNo) return fail('not_found')
    const on = params?.on !== false
    await store.setMark(agentNo, key, on)
    return { success: true, added: on }
  }

  // ── Admin (admin key) ──────────────────────────────────────────────

  async function adminOverview() {
    const now = clock()
    const cfg = await config()
    const [members, invites, audit] = await Promise.all([store.adminMembers(), store.adminInvites(), store.auditLog(60)])
    const ids = [...new Set([...members.map((m) => m.agent_no), ...invites.flatMap((i) => [i.invitee, i.inviter])])]
    const names = await store.profiles(ids)
    const name = (a) => names.get(a)?.name || 'Agent'
    const counts = { love: 0, people: 0, undecided: 0 }
    for (const m of members) counts[m.team || 'undecided'] += 1
    const byInviter = new Map()
    for (const i of invites) byInviter.set(i.inviter, (byInviter.get(i.inviter) || 0) + 1)
    return {
      success: true,
      serverNow: new Date(now).toISOString(),
      phase: eventPhase(cfg, now),
      config: cfg,
      counts,
      gdaPublic: members.filter((m) => m.choeaedol_public).length,
      gdaTotal: members.filter((m) => m.choeaedol).length,
      members: members.filter((m) => m.team).map((m) => ({
        agentNo: m.agent_no, codename: name(m.agent_no), team: m.team, chosenAt: m.chosen_at,
        attempts: m.attempts, choeaedol: m.choeaedol, choeaedolPublic: !!m.choeaedol_public,
      })),
      invites: invites.map((i) => ({
        invitee: i.invitee, inviteeName: name(i.invitee), inviter: i.inviter, inviterName: name(i.inviter),
        code: i.code, status: i.status, at: i.attributed_at, points: i.points, note: i.note || null,
        // Lots of sign-ups on one code is worth a look (not proof of anything).
        inviterTotal: byInviter.get(i.inviter) || 0,
      })),
      audit,
    }
  }

  const ADMIN_KEYS = ['enabled', 'popup', 'debateEnabled', 'releaseAt', 'trackingEndsAt', 'rounds', 'minParticipantsToWin', 'forbiddenWords', 'wordPickMinutes', 'invite', 'theme', 'photos', 'playlists', 'venueStages', 'clip']

  /** Merge a patch into the saved config. Only known keys; the result is
   *  run through libConfig so nothing malformed is ever stored. */
  async function adminSetConfig(params) {
    const patch = params?.patch && typeof params.patch === 'object' ? params.patch : null
    if (!patch) return fail('bad_request')
    const saved = (await store.config()) || {}
    const next = { ...saved }
    for (const k of ADMIN_KEYS) if (k in patch) next[k] = patch[k]
    const clean = libConfig(next)
    const value = {}
    for (const k of ADMIN_KEYS) value[k] = clean[k]
    if (saved.resultApprovedAt) value.resultApprovedAt = saved.resultApprovedAt
    if (saved.archivedAt) value.archivedAt = saved.archivedAt
    await store.saveConfig(value)
    if (value.playlists?.length) await quietly(() => party.logPlaylists())
    await store.audit('admin', 'config_changed', { keys: Object.keys(patch).filter((k) => ADMIN_KEYS.includes(k)) })
    return { success: true, config: libConfig(value) }
  }

  /** Reject or restore one invite (suspicious referral review). */
  async function adminInvite(params) {
    const invitee = String(params?.invitee || '').trim().toUpperCase()
    const action = String(params?.op || '') // `op`, not `action`: params.action is the route name
    if (!invitee || !['reject', 'restore'].includes(action)) return fail('bad_request')
    const note = String(params?.note || '').slice(0, 200) || null
    const row = await store.updateInvite(invitee, action === 'reject' ? { status: 'rejected', points: 0, qualified_at: null, note } : { status: 'pending', note: `cleared by admin${note ? `: ${note}` : ''}` })
    if (!row) return fail('not_found')
    await store.audit('admin', `invite_${action}`, { invitee, note })
    return { success: true }
  }

  // ── Team rooms in the admin chat panel ─────────────────────────────
  // The debate's admin calls, plus two more rooms: room 'team-love' /
  // 'team-people' lists a side's team chat; moderate { room: 'team' } acts
  // on a team message; the room call also pins a side's admin message
  // (pinTeam + pin) and pauses / resumes the team rooms (teamPaused).
  const teamRoomOf = (room) => ({ 'team-love': 'love', 'team-people': 'people' })[String(room || '')] || null

  async function adminChat(params) {
    const t = teamRoomOf(params?.room)
    return t ? team.adminTeamChat(t) : live.adminChat(params)
  }

  async function adminModerate(params) {
    if (params?.room !== 'team') return live.adminModerate(params)
    const id = Number(params?.messageId)
    const action = String(params?.op || '') // `op`, not `action`: params.action is the route name
    if (!Number.isSafeInteger(id) || id <= 0 || !['remove', 'restore'].includes(action)) return fail('bad_request')
    return team.adminTeamModerate(id, action)
  }

  async function adminRoom(params) {
    const teamKeys = typeof params?.teamPaused === 'boolean' || params?.pinTeam !== undefined
    const debateKeys = typeof params?.paused === 'boolean' || params?.closeRound != null || params?.reopenRound != null
    let out = { success: true }
    if (teamKeys) {
      const room = await store.room()
      const r = await team.adminTeamRoom(params, room)
      if (r.error) return fail(r.error)
      await store.updateRoom(r.patch)
      for (const t of r.pinTeam ? [r.pinTeam] : 'team_paused' in r.patch ? ['love', 'people'] : []) await store.teamPing(t)
      await store.audit('admin', 'team_room_changed', { teamPaused: r.patch.team_paused, pinTeam: r.pinTeam || null, pinned: r.pinTeam ? (r.patch.team_pins?.[r.pinTeam]?.length ?? 0) : undefined, pinMessage: params?.pinMessage ?? undefined, unpin: params?.unpin ?? undefined })
      out = { success: true, teamPaused: r.patch.team_paused ?? !!room?.team_paused, pins: r.patch.team_pins ?? room?.team_pins ?? {} }
    }
    if (debateKeys || !teamKeys) {
      const d = await live.adminRoom(params)
      out = { ...d, ...(teamKeys ? { teamPaused: out.teamPaused, pins: out.pins } : {}) }
    }
    return out
  }

  /** The socials switch, then a fresh team list for that side. */
  async function setSocials(params) {
    const r = await battle.setSocials(params)
    if (r.success) {
      const m = await store.member(agentOf(params))
      if (m?.team) await store.invalidateTeamHub?.(m.team)
    }
    return r
  }

  return {
    getEvent, getParty, startChoice, autoAssign, chooseTeam, attributeInvite, setChoeaedol, setRefCode, gdaMe, setPhoto, friendSearch, friendMark, adminOverview, adminSetConfig, adminInvite, ensureInviteCode, ...live, ...results, ...battle,
    teamHub: team.teamHub, inviteDetails: team.inviteDetails, teamUnreadCount: team.teamUnreadCount, teamChatFeed: team.teamChatFeed, teamChatSend: team.teamChatSend, teamChatReact: team.teamChatReact, teamChatReport: team.teamChatReport,
    adminChat, adminModerate, adminRoom, setSocials,
    addMakerPlaylist: makers.add, removeMakerPlaylist: makers.remove, lookupMakerPlaylist: makers.lookup, adminMakerPlaylists: makers.adminList, adminRemoveMakerPlaylist: makers.adminRemove,
  }
}

export { LIB_DEFAULTS }
