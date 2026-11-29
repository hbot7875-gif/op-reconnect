# IS LOVE BLIND? — release checklist and rollback

Nothing here runs without the owner's explicit "go". Pushing any branch
deploys production (Cloudflare Workers Builds), so the push is the last step.

**Audit 2026-11-28, updated 2026-11-29 for the release** (branch
`feat/love-is-blind`, committed locally, not pushed, on master `7b78486`). Status key: **PASS** = checked against the code and local tests;
**PENDING** = can only be done on production / at deploy time / on the day;
**BLOCKED** = needs an owner decision before release; **N/A** = doesn't apply.

Final local results (Nov 29, release commit): unit suite 1,790 pass / 0 fail
(148 skipped are the PGlite-gated SQL suites, run separately); PGlite SQL
22 / 22; `vite build` clean. Phone flows (Nov 28–29, on the real service over
an in-memory store): Streaming Battle 44 / 44 at 375 and 320 px, venue 55 / 55,
Walkway feed 39 / 39, Debate Room 41 / 41 at 375 and 320 px, two-phone room
48 / 48 (polling only), winner reveal 16 / 16. The last venue design changes
(score zone, Playlist Corner by platform, pre-event lighting, "Why these
songs?" in the rules) were checked visually at 375 and 320 px.

## 0. Before anything

- [ ] **PENDING** — Owner has said "go" for this release (in chat, for this release).
- [ ] **PENDING** — Note the live Edge Function version (`supabase functions list --project-ref lcvmwlioqpyaprxicdfl`) — this is the rollback target. Done at deploy time.
- [ ] **PENDING** — Note master's current commit (`git rev-parse origin/master`; `7b78486` on Nov 28) — static rollback target.
- [x] **PASS** — Branch is on the latest master (0 commits behind on Nov 29); `npm test` green; PGlite SQL suite green; `vite build` clean. **Re-check on release morning:** `git fetch` — if master moved, rebase and rerun `npm test` + `vite build`.
- [x] **PASS** — Preview files (`_*.html`, `_merch_*`, `_preview_assets/`, `love-is-blind-previews/`) are NOT committed; only event code, migrations, tests and this doc are.
- [ ] **BLOCKED** — **Virtual badges exist and are awarded.** `INVITE_BADGES = true` in `love-is-blind-rules.js`, so the invitation advertises them (pass, Pack, public page, share messages), but no badge is built or awarded. Owner decides: provide the badges, or set `INVITE_BADGES = false` before release (removes them from every invitation). After-Party Gifts is already hidden (`GIFTS_READY = false`).

## 1. Database migrations (in this order)

| # | File | What it adds | Status |
|---|------|--------------|--------|
| 1 | `20261126120000_rc_love_is_blind.sql` | sides, invites, GDA marks, audit (team lock trigger) | PASS locally (PGlite) · PENDING production |
| 2 | `20261126130000_rc_love_is_blind_live.sql` | debate room, messages, reports, reactions, tally, sync, Realtime doorbell `rc_lib_ping` | PASS locally · PENDING production |
| 3 | `20261126140000_rc_love_is_blind_results.sql` | frozen results + per-agent recap | PASS locally · PENDING production |
| 4 | `20261126150000_rc_love_is_blind_words.sql` | forbidden words, splash penalties, new chat send | PASS locally · PENDING production |
| 5 | `20261126160000_rc_love_is_blind_assign.sql` | auto-assign the smaller side when the 7 s run out (one lock for all), `team_assigned_by`; GDA Ready +1 XP once per agent (`rc_xp_ledger`, key `gda-ready:<agent>`) | PASS locally · PENDING production |
| 6 | `20261126170000_rc_love_is_blind_party.sql` | the venue's party feed (`rc_lib_feed`: pass / GDA / invite / playlists / stage moments, once each, no team names) | PASS locally · PENDING production |
| 7 | `20261126180000_rc_love_is_blind_socials.sql` | `rc_lib_members.socials_public` (default **false**): the opt-in that lets an agent's Instagram / X username show on the Streaming Battle team lists | PASS locally · PENDING production |
| 7b | `20261129120000_rc_love_is_blind_referral.sql` | ARMY Connect: optional CHOEAEDOL referral code (`choeaedol_ref`, `choeaedol_ref_public` default **false**, `choeaedol_ref_at`) — independent of the username, never linked to HT invites; plus `choeaedol_first_at` (first username save = +1 CHOEAEDOL team point, backfilled for existing usernames) | PASS locally (PGlite) · PENDING production |
| 8 | `20261126130500_rc_love_is_blind_cron.sql` | 5-minute counting job (`rc-lib-tally`) — **last**, after the function is deployed | PASS locally (job-count guard) · PENDING production |

- **PASS** — All tables are event-only (`rc_lib_*`), RLS on, nothing for anon/authenticated, explicit service_role grants.
- **PASS** — Nothing writes `rc_scrobbles`, goals or quests. The only XP written is the one-time **+1 GDA Ready** (`source = 'gda_ready'`); no existing agent has a CHOEAEDOL username in production yet, so there is nothing to backfill and nobody can be paid twice.
- **PENDING** — After each: confirm with a `select` that the tables/functions exist. After the cron migration: `select jobname, schedule from cron.job` — the other jobs must be unchanged (the migration checks this itself).
- **PENDING** — Vault: the cron invoker reads `rc_stream_sync_token` from Vault (same as the Rap Line refresh); confirm it is present before step 8. If missing, the job logs a warning and skips — nothing breaks, nothing counts.

## Pre-event release configuration (owner's spec, Nov 27)

The first release ships with these settings. Everything locked opens by
itself on the server clock — no second deploy needed on Dec 3.

| Feature | State at release | How it's enforced | Status |
|---|---|---|---|
| 7-second side popup (team selection) | On, once a day, only for agents with no side, until Round 3 closes. Tap = saved and locked; no tap = HT assigns the smaller side; either way the Event Pass opens | `popup: true`; server stamps the window once (`startChoice`), `rc_lib_auto_assign` | PASS locally · PENDING production |
| Event Pass, countdown, share cards, Invite ARMYs | Open | always on while `enabled` | PASS locally |
| Invitations | +1 team point per qualified invite (5 valid streams incl. 1 Love Is Blind), to the inviter's team, no limit; suspicious ones flagged for admin review, never auto-rejected | `inviteUpdates` + `referralSignals` on every 5-minute count | PASS locally · PENDING production |
| GDA / CHOEAEDOL | Own City map icon (GDA Friends) → Friend Exchange; also the event's GDA tab | `?screen=gda` | PASS locally |
| Username, friend search, heart guide | Open, and stays open after Dec 3 | same | PASS locally |
| Debate schedule | Shown; questions hidden until each round opens | server sends `question: null` for upcoming rounds | PASS locally |
| Forbidden-word suggestions | "Opens 5:00 PM IST" card; opens 1 h before each round | `forbiddenWords: true`, `wordPickMinutes: 60` | PASS locally |
| Streaming Battle | Locked with a countdown until Dec 3 2:30 PM IST | `releaseAt`; counting job skips before it | PASS locally |
| Live chat (Debate Room) | Opens at 6:00 / 8:30 / 10:30 PM IST **only if** the debate room is ticked on; otherwise "Coming soon" | `debateEnabled: false` at release — owner ticks it on Dec 3 | PASS locally · Realtime PENDING |
| Playlist Corner | Spotify Playlists + Apple Music Playlists; each shows "Coming soon" until links are added | `playlists: []` (each link has a `platform`) | PASS locally · PENDING (owner adds links) |
| "Why these songs? ♡" | Once, in the Battle tab's How it works (not on the invitation or the popup) | static text | PASS locally |
| Venue lighting | Before Dec 3: some string bulbs + ticket/entrance glow, more with more passes. From 2:30 PM IST: full party lighting | `mood` from the server clock | PASS locally |
| Final results | Locked until tracking ends and the owner approves | Approve needs typed `APPROVE`; refused while the window or a round is open; no automatic announcement | PASS locally |

Release config to save (everything else stays default):
`{ "enabled": true, "popup": true, "debateEnabled": false, "forbiddenWords": true, "wordPickMinutes": 60 }`

## 2. Config (rc_config `love_is_blind`)

Set from the admin panel after the function is live:
- [ ] **PASS (defaults) · PENDING (save)** — Release / tracking window and round times as approved. Code defaults match the Dec 3 schedule: release Dec 3 14:30 IST, tracking ends Dec 4 05:30 IST, rounds 18:00 / 20:30 / 22:30 IST, 12 min each.
- [ ] **PASS (default) · PENDING (Dec 3)** — **Live debate room OFF** until the day (`debateEnabled` defaults to false); owner ticks it on Dec 3.
- [ ] **PENDING** — Forbidden words ON, picks open 60 min before each round (save the release config above).
- [ ] **PENDING** — Photos only from approved links. (The Watch / teaser card was removed on Nov 28: no teaser to show.)
- [ ] **PENDING** — Playlist links in admin → Playlist Corner · Spotify Playlists / · Apple Music Playlists (one "name | https link" per line, up to 6 each). Until then each platform says "Coming soon" — not a blocker.

## 3. Deploy order

1. Migrations 1–7 and 7b (referral code), one at a time, `select` check after each. 7b must be in before the function deploy (the function reads its columns).
2. `supabase functions deploy op-reconnect --use-api --project-ref lcvmwlioqpyaprxicdfl` (from the release worktree, with `supabase/.temp` copied in).
3. Admin: save the release config above.
4. Migration 8 (cron) — after the Vault token check.
5. `git push origin feat/love-is-blind:master` (the release commits are already made locally) → watch the Workers build check-run to green (`gh api repos/hbot7875-gif/op-reconnect/commits/<sha>/check-runs`; an instant no-log failure has cleared on one retry before).
6. Smoke tests (section 4).

Release before Dec 3 14:30 IST so the pass, popup and invitations run before the song is out.

## 4. Live smoke tests (on production, owner's own account only, no passwords typed by Claude)

All **PENDING** (production only). The local equivalent of each passed.

- [ ] `getLibPublic` answers; public `/love-is-blind` page loads; no result shown.
- [ ] City card + popup show once; choosing a side works and locks and opens the pass; letting the clock run out assigns a side and opens the pass.
- [ ] Invite link (`?lib=CODE`) attributes at sign-up (test with a fresh test agent only if the owner provides one). After the first count: a qualified invite shows +1 on the Invite tab and in the Streaming Battle score breakdown; admin Invites lists any flagged ones with Clear / Reject.
- [ ] GDA: add username (private by default) → "GDA Ready · +1 XP" once; editing shows "Saved"; search works.
- [ ] Streaming Battle (`?screen=libbattle`, from the venue): locked with a countdown before release; afterwards the main board shows only the two team scores; "Score breakdown" shows streaming / debate / invite points and the team score; your row shows streams, streaming pts, qualified, rank; Rankings (All / ♡ / 🙈, your own row); Team members shows usernames only after the switch is on.
- [ ] Debate Room (`?screen=libdebate`): two phones, one per side — messages, replies, reactions and a SPLASH arrive on both.
- [ ] Venue screen (`?screen=libvenue`): pass count + stage line match admin; each space opens its preview and its button lands on the right place. After-Party Gifts stays hidden. Before 2:30 PM: soft pre-event lighting, no "Live" key. Playlist Corner opens straight to Spotify / Apple Music (or "Coming soon").
- [ ] Battle tab → How it works shows "Why these songs? ♡" once.
- [ ] Admin: overview, settings save, invites, Debate room panel, Streaming check "Count now", Results shows "not ready".
- [ ] **Realtime doorbell**: two phones in a room see each other's messages within a second or two. Only polling was tested locally (every 20 s with the socket up, every 4 s with it down), so a broken doorbell would mean up to ~20 s delay. Check on the day before Round 1 (6:00 PM IST), with the room ticked on.
- [ ] Cron: `rc_lib_sync.last_run_at` moves every 5 minutes during the window; nothing runs before release.
- [ ] Streaming ingestion (production data): after the first count after 2:30 PM IST, the admin Streaming check shows rows read / matched and sensible top agents.
- [ ] No per-agent stream limit and direct scoring: team score = streaming points (Love Is Blind +3 per stream; Rap Line Side Quest +1 per completed set of Haegeum + Wild Flower + Killin’ It Girl, per agent, extras carry forward) + debate points (+10 win / +5 tie per round − SPLASH, never below 0) + invite points (+1 per qualified invite, no cap) + CHOEAEDOL points (+1 per agent on the team who has ever added a CHOEAEDOL username); no 70 / 30 / 100 anywhere. Old `caps` / `invite.cap` / `pointsEach` values in a saved config are ignored.

## 5. On the day / after

- Forbidden-word picks open an hour before each round; veto any bad word in admin before the bell (locked after).
- Flagged invites: review in admin → Invites. Clear = counts on the next 5-minute run; Reject = never counts. Review before approving the result.
- Winner: only via admin **Approve & announce** (typed `APPROVE`), after the late-stream window (owner planned Dec 5). Nothing is announced automatically.
- Keep the event **enabled** after Dec 3 so the archived result stays on the event page.

## 6. Rollback

| Problem | Action | Data |
|---|---|---|
| Anything visible is wrong | Admin: switch the event off (`enabled` = false) — kill switch, instant | kept |
| Debate room misbehaving | Admin: Pause room / Close round now, or untick Live debate room | kept |
| Forbidden words misbehaving | Admin: untick Forbidden words (no new splashes; penalties already given still count — remove the message to undo one) | kept |
| Referral flags wrong | Admin: Clear the flagged invites (they count on the next run) | kept |
| Counting wrong / overloading | `select cron.unschedule('rc-lib-tally');` | tally kept, recomputed on next run |
| Function broken | Redeploy the noted previous function version | kept |
| Static site broken | `git revert` the release commit(s) and push (deploys) | — |
| Wrong result announced | Admin: Withdraw (typed `WITHDRAW`); result kept for the audit | kept |

The event tables are additive; they are never dropped in a rollback.
