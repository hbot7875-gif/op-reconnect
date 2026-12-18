// How to Play: a guide library, not a rulebook.
//
// Four shelves (LIBRARY in visual-guides-rules.js). A picture guide opens in
// the shared viewer (save, share, invite-code stamping all come with it).
// Things without a picture guide get one short rule card each, closed to a
// title and one line until tapped, so nothing is explained twice. No server
// calls, no pop-ups.
//
// Numbers here mirror the implementation: 7-day attempts and the 3-day
// Deadline Extension in the final 2 days (districts.ts), Bomb 7/14 dark days
// (agent-charge.ts), the separate 14-day personal-Feed clock
// (rc_inactive_agent_candidates), skip prices (rc_quest_skip), 24-hour invite
// expiry (reconnect-missions.ts). Run ARMY and the Album follow
// album-rules.js. Weekly Collection XP follows collectible-values.js and
// collectible-rewards.ts (10 qualifying plays, the Monday 00:00 KST week).

import { el, esc, showOverlay } from './state.js'
import { ALBUM_SIZE, ALBUM_GIFT_MIN_DAYS } from '../supabase/functions/op-reconnect/lib/album-rules.js'
import { COLLECTION_WEEKLY_CAP } from '../supabase/functions/op-reconnect/lib/collectible-values.js'
import { CARD_TAGS_MAX } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'
import { COLLECTION_XP_ROWS } from './collection-xp-ui.js'
import { GUIDES, LIBRARY, guideSrc } from './visual-guides-rules.js'
import { wireGuideList } from './visual-guides.js'

// The Important things to know card: closed to one line, three rules inside.
const MUST_KNOW = [
  ['⏳', '<b>7 days</b> for each district. Not finished? It resets.'],
  ['💡', '<b>ARMY Bomb</b> dark 7 days: your active district resets. Dark 14 days: your restored districts reset.'],
  ['⚠️', '<b>Feed the Bomb yourself</b> every 14 days, or your file is deleted. Auto Feed doesn’t count.'],
]

// Weekly Collection XP: the full rules. The announcement pop-up stays short
// and points here; the Pack's Collection XP sheet says the same in brief.
const COLLECTION_RULES = [
  ['🏙️', 'Where it counts', "Place collectibles in districts you've personally restored. Collectibles in your Pack don't earn XP until they're placed."],
  ['🔓', 'Unlock each week', 'Do one of these during the week: 10 qualifying goal-song plays, restore a district, or 10 qualifying ReConnect plays while helping another team.'],
  ['⚡', 'How much', `Each type earns its own weekly amount. Your collectibles can earn up to ${COLLECTION_WEEKLY_CAP} XP a week in total.`],
  ['1️⃣', 'Once each', "Each unique collectible earns once a week. Duplicate copies don't earn extra XP, and moving an item doesn't earn it again."],
  ['🔁', 'Weekly reset', 'Rewards reset every Sunday at 8:30 PM IST.'],
]

const RUN_ZONE = [
  ['🎮', 'Run ARMY', 'The games corner on the City map, bottom left.'],
  ['💿', 'Album', `${ALBUM_SIZE} BTS album covers to collect. Each day you finish Signal Sweep earns +10 XP and one new BTS album cover.`],
  ['🎁', 'Gifts', `Once a day you can share a copy of a cover with a friend who doesn't have it. You keep yours. Each agent can receive one gift a day. Gifting opens ${ALBUM_GIFT_MIN_DAYS} days after you join.`],
]

const TEAM_STEPS = [
  ['Need to move on?', 'After 24 hours, Skip Quest can remove the ReConnect requirement from this district attempt. You must still finish its Track and Album goals.'],
  ['Skipped is not completed', 'It will not count as a completed ReConnect Quest. Mission Bond is only earned by completing one. Streams you already added stay counted for your teammates.'],
]

/** Short rule cards, one per topic that has no picture guide. */
const TOPICS = {
  streaks: { icon: '🔥', title: 'Streaks', sub: 'Stream every day to build one', rows: [
    ['🔥', 'Build a streak', 'Stream on back-to-back days. Badges at 7, 30 and 100 days.'],
    ['🧊', 'Streak Freeze', 'Covers one missed day automatically. You get one every Level.'],
  ] },
  runarmy: { icon: '🎮', title: 'Run ARMY and the Album', sub: 'Album covers, gifts and games', rows: RUN_ZONE },
  pack: { icon: '🎒', title: 'Pack and Collectibles', sub: `Placed collectibles earn up to ${COLLECTION_WEEKLY_CAP} XP a week`, rows: [
    ['🎒', 'Your Pack', 'Charge Cells, Extension Charges, Streak Freezes, Backup Passes and the collectibles you find.'],
    ...COLLECTION_RULES,
  ], extra: 'collection' },
  tags: { icon: '🏷️', title: 'Community Tags', sub: 'Stars on your Agent Card for helping HT grow', rows: [
    ['🏷️', 'What they are', 'Tags like Badge Maker, Playlist Maker, ARMY Connector and HT Guide, earned by making things for HT or bringing in and helping ARMYs.'],
    ['⭐', 'Stars', 'Each tag gains stars as you do more. Each new star earns XP. Your Agent Card shows how close you are to the next one.'],
    ['🪪', 'Showing them', `Pick up to ${CARD_TAGS_MAX} tags for your Agent Card. The first 2 also show in Rankings.`],
  ] },
  friends: { icon: '💜', title: 'Friends and City Bulletin', sub: 'Your ARMY friends and the city notice board', rows: [
    ['💜', 'Friends', 'Add ARMYs from their Agent Card. See how they are doing, cheer them on, remind them to charge, and invite them to War of Cards or your Backup Pass.'],
    ['📌', 'City Bulletin', 'The notice board on the City map: find teammates, plan ahead, ask for playlists and ask ARMY anything.'],
  ] },
  woc: { icon: '🃏', title: 'War of Cards', sub: 'A card game for 2 to 4 agents', rows: [
    ['🃏', 'How to unlock it', `Collect all ${ALBUM_SIZE} album covers and War of Cards opens for you in Run ARMY. Some ReConnect quests open it for the team, too.`],
    ['🏆', 'Champions', 'Your first counted win each day earns Card Champion. Every 10 counted wins earns Champion Pro.'],
    ['⚡', 'Before you play', 'Your own ARMY Bomb must be charged.'],
  ] },
  deadlines: { icon: '⏳', title: 'District deadlines and extensions', sub: '7 days for each district', rows: [
    ['⏳', 'District deadline', 'If the 7-day timer runs out, that attempt resets and its goal progress is cleared. Start it again whenever you like; XP, Charges, merch and badges stay safe.'],
    ['🕐', 'Deadline Extension', 'Every Level gives 1 Extension Charge. In the final 2 days, spend one on the district board for 3 more days. Your open ReConnect quest there gets the same time. One per district attempt.'],
  ] },
  safety: { icon: '🛡️', title: 'ARMY Bomb and account safety', sub: 'Two separate 14-day rules', rows: [
    ['💡', 'Bomb dark 7 days', 'Your active district resets.'],
    ['🌑', 'Bomb dark 14 days', 'Your restored districts reset. Your XP stays. Streak Freezes can delay both.'],
    ['⚠️', 'Feed it yourself', 'Tap Feed the Bomb yourself at least once every 14 days. At 7 days you get a warning; at 14 your agent file is permanently deleted. Auto Feed doesn’t count, even if the Bomb stays lit.'],
  ] },
  skip: { icon: '↗', title: 'ReConnect Skip', sub: 'When you can leave a team quest', team: true, rows: [
    ['↗', 'Skip price', 'Exam: 75 XP + 2 Cells · Easy: 75 XP + 3 Cells · Easy+: 150 XP + 15 Cells · Medium: 150 XP + 25 Cells · Hard: 200 XP + 100 Cells. Your price uses the mode you had when you joined.'],
    ['⏳', 'When', 'Paid Skip opens 24 hours after you join and can be used once every 7 days.'],
    ['✓', 'Free exits', 'Cancel Join is free during the first 24 hours if you added no streams. Teammate Rescue is free after verified 48-hour inactivity. Expired Quests are free to exit. A system-stuck Quest is skipped for free.'],
  ], note: 'Spendable XP can buy Wings or Skip a ReConnect Quest. Spending it never lowers a Level, Rank, badge, or reward you already earned. Unanswered invites expire after 24 hours.' },
}

function detailSection(title, open = false, { icon = '', sub = '' } = {}) {
  const section = el('details', 'am-details')
  section.open = open
  section.appendChild(el('summary', '', `${icon ? `<em class="am-topic-icon" aria-hidden="true">${icon}</em>` : ''}<span>${title}${sub ? `<small>${sub}</small>` : ''}</span><i>▾</i>`))
  const body = el('div', 'am-details-body')
  section.appendChild(body)
  return { section, body }
}

function infoRow(icon, title, body) {
  return el('div', 'am-xp-row', `
    <span class="am-xp-icon">${icon}</span>
    <span><b>${title}</b><small>${body}</small></span>
  `)
}

function topicCard(id) {
  const t = TOPICS[id]
  const d = detailSection(t.title, false, { icon: t.icon })
  if (t.team) for (const [title, body] of TEAM_STEPS) d.body.appendChild(infoRow('·', title, body))
  for (const [icon, title, body] of t.rows) d.body.appendChild(infoRow(icon, title, body))
  if (t.extra === 'collection') {
    d.body.appendChild(el('ul', 'cx-values am-cx-values', COLLECTION_XP_ROWS.map(([n, xp]) => `<li><span>${n}</span><b>${xp} XP</b></li>`).join('')))
    d.body.appendChild(el('p', 'am-footnote', 'Rarity doesn’t change weekly XP — the collectible’s type does. Tickets and Backup Passes don’t earn Collection XP.'))
  }
  if (t.note) d.body.appendChild(el('p', 'am-footnote', t.note))
  return d.section
}

/** Pure: one category's guides as a two-column grid of covers. Only the
 *  open tab is built, so only its covers load (and lazily). */
function guideGridHtml(list) {
  const cards = list.map((g) => `<button type="button" class="am-card" data-guide="${esc(g.id)}">
      <img src="${esc(guideSrc(g.slides[0], 'post'))}" alt="" width="1080" height="1350" loading="lazy" decoding="async">
      <b>${esc(g.short || g.title)}</b><small>${g.slides.length} slides</small></button>`).join('')
  // A lone guide keeps its size; the space beside it says what it covers.
  const solo = list.length === 1 && list[0].sub
    ? `<div class="am-solo"><p>${esc(list[0].sub)}.</p><button type="button" class="am-solo-open" data-guide="${esc(list[0].id)}" tabindex="-1" aria-hidden="true">Open guide →</button></div>`
    : ''
  return `<div class="am-grid">${cards}${solo}</div>`
}

/** One tab's content, in the shelf's own order: guide cards, then (or
 *  before) compact rows for the topics that have no picture guide. */
function shelfPanel(shelf) {
  const box = el('div', 'am-shelf')
  let guides = []
  let rows = null
  const flushGuides = () => {
    if (!guides.length) return
    box.insertAdjacentHTML('beforeend', guideGridHtml(guides))
    guides = []
  }
  for (const item of shelf.items) {
    if (item.guide) {
      const g = GUIDES.find((x) => x.id === item.guide)
      if (g) { rows = null; guides.push(g) }
      continue
    }
    if (!TOPICS[item.topic]) continue
    flushGuides()
    if (!rows) { rows = el('div', 'am-rows'); box.appendChild(rows) }
    rows.appendChild(topicCard(item.topic))
  }
  flushGuides()
  wireGuideList(box, { back: () => showOverlay(agentManualSheet({ tab: shelf.id })) })
  return box
}

export function agentManualSheet({ tab = LIBRARY[0].id } = {}) {
  const sheet = el('div', 'sheet agent-manual')
  sheet.setAttribute('aria-label', 'How to Play')
  const content = el('div', 'am-scroll')
  content.appendChild(el('h3', 'am-title', 'How to Play'))
  content.appendChild(el('p', 'am-intro', 'Explore ReConnect at your own pace.'))

  const warn = el('details', 'am-warn')
  warn.innerHTML = `<summary><em aria-hidden="true">⚠️</em><span>Important things to know</span><i aria-hidden="true">▾</i></summary>
    <div class="am-warn-body">${MUST_KNOW.map(([icon, line]) => `<div class="am-must-row"><span aria-hidden="true">${icon}</span><span>${line}</span></div>`).join('')}</div>`
  content.appendChild(warn)

  const tabs = el('div', 'am-tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Guide categories')
  const panel = el('div', 'am-panel')
  panel.setAttribute('role', 'tabpanel')
  const buttons = LIBRARY.map((shelf) => {
    const b = el('button', 'am-tab', esc(shelf.title))
    b.type = 'button'
    b.id = `am-tab-${shelf.id}`
    b.setAttribute('role', 'tab')
    b.onclick = () => select(shelf.id)
    tabs.appendChild(b)
    return b
  })
  function select(id) {
    const shelf = LIBRARY.find((s) => s.id === id) || LIBRARY[0]
    buttons.forEach((b, i) => {
      const on = LIBRARY[i] === shelf
      b.setAttribute('aria-selected', on ? 'true' : 'false')
      b.tabIndex = on ? 0 : -1
    })
    // Keep the chosen tab in view, also when the sheet reopens on it after
    // the guide viewer: then the row has no size yet, so wait until it does.
    const chosen = buttons[LIBRARY.indexOf(shelf)]
    const reveal = () => { tabs.scrollLeft = Math.max(0, chosen.offsetLeft - tabs.offsetLeft - 16); edge() }
    if (tabs.clientWidth) reveal()
    else if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => { if (tabs.clientWidth) { ro.disconnect(); reveal() } })
      ro.observe(tabs)
    }
    panel.setAttribute('aria-labelledby', `am-tab-${shelf.id}`)
    panel.replaceChildren(shelfPanel(shelf))
  }
  // Arrow keys move between tabs, as a tab list should.
  tabs.onkeydown = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const i = buttons.indexOf(document.activeElement)
    if (i < 0) return
    const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length]
    next.focus()
    next.click()
    e.preventDefault()
  }
  // A soft fade and arrow on the right while more tabs are off screen.
  const tabsWrap = el('div', 'am-tabs-wrap')
  tabsWrap.appendChild(tabs)
  tabsWrap.appendChild(el('span', 'am-tabs-more', '›'))
  tabsWrap.lastChild.setAttribute('aria-hidden', 'true')
  const edge = () => {
    const last = buttons[buttons.length - 1]
    tabsWrap.classList.toggle('is-end', last.offsetLeft + last.offsetWidth <= tabs.scrollLeft + tabs.clientWidth - 8)
  }
  tabs.addEventListener('scroll', edge, { passive: true })
  content.appendChild(tabsWrap)
  content.appendChild(panel)
  select(tab)

  const help = el('button', 'am-help-link', 'Still stuck? <b>Get help</b>')
  help.type = 'button'
  help.onclick = () => import('./help.js').then((m) => m.openHelp())
  content.appendChild(help)

  sheet.appendChild(content)
  return sheet
}
