// Visual guides: the beginner walkthroughs shared by the Ambassador Promotion
// Kit, the HT Guide Kit and Get help. Pure data and helpers only: no DOM,
// no network, so every rule here is testable.
//
// The slides are static JPEGs in public/guides/, made from screenshots of a
// demo agent (no real player appears). Each exists once, as an Instagram post
// (1080×1350) and a story (1080×1920). A tutorial lists slide names, so two
// tutorials can share a slide without a second copy of the file. The agent's
// invite code is stamped onto the empty right half of every slide's footer
// band on this phone when they save or share; nothing is uploaded.

import { cleanRefCode } from '../supabase/functions/op-reconnect/lib/community-tags-rules.js'

export const GUIDE_FORMATS = {
  post: { label: 'Post', w: 1080, h: 1350, band: [1232, 1350] },
  story: { label: 'Story', w: 1080, h: 1920, band: [1592, 1710] },
}

export const GUIDES = [
  { id: 'play', short: 'How to Play ReConnect', title: 'How to play ReConnect', sub: 'Home Base, your missions and the 7-day deadline',
    slides: ['play-0', 'play-1', 'play-2', 'play-3', 'play-4', 'play-5', 'play-6', 'play-7', 'play-8'] },
  { id: 'partner', short: 'Find a Partner', title: 'Find a ReConnect partner', sub: 'Invite an ARMY or share your team invite link',
    slides: ['partner-0', 'play-5'] },
  { id: 'bomb', short: 'ARMY Bomb', title: 'What about the ARMY Bomb?', sub: 'Charge Cells, Era Cards and what happens if it stays dark',
    slides: ['bomb-0', 'bomb-1', 'bomb-2', 'bomb-3', 'bomb-4', 'bomb-5'] },
  // Checked against lib/backup-pass.ts + rc_backup_* (live rc_config
  // backup_pass, 2026-12-17): one Track or Album goal, target ×1.2 rounded up
  // once a helper joins, first agent to tap Help, 5 days, a pass that nobody
  // streamed for comes back, helping needs no pass.
  { id: 'backup', short: 'Backup Pass', title: 'How to use a Backup Pass', sub: 'Get help with one Track or Album goal, or help another ARMY',
    slides: ['backup-0', 'backup-1', 'backup-2', 'backup-3', 'backup-4', 'backup-5', 'backup-6', 'backup-7', 'backup-8'] },
  // How to Play guides (2026-12-18). Checked against side-missions.ts,
  // rc_config sweep_deduction, leveling.ts, leave.ts and the Helping Zone /
  // HT Guide code. The slides say "your mode" instead of the per-mode numbers
  // so a config change doesn't make them wrong.
  { id: 'sweep', short: 'Signal Sweep', title: 'Signal Sweep', sub: 'Four songs a day for XP and album covers',
    slides: ['sweep-0', 'sweep-1', 'sweep-2', 'sweep-3', 'sweep-4'] },
  { id: 'xp', short: 'XP and Levels', title: 'XP and Levels', sub: 'How you earn XP and what each Level gives',
    slides: ['xp-0', 'xp-1', 'xp-2', 'xp-3'] },
  { id: 'helping', short: 'Helping Zone & HT Guides', title: 'Helping Zone & HT Guides', sub: 'Get help with Home Base, or help a new ARMY',
    slides: ['helping-0', 'helping-1', 'helping-2', 'helping-3', 'helping-4', 'helping-5'] },
  { id: 'leave', short: 'Taking a Leave', title: 'Taking a leave', sub: 'Pause for exams or travel without losing progress',
    slides: ['leave-0', 'leave-1', 'leave-2', 'leave-3'] },
]

/** How to Play, in four shelves. `guide` opens a picture guide in the shared
 *  viewer; `topic` is a short rule card (js/agent-manual.js) for things that
 *  have no picture guide, so nothing is explained twice. */
export const LIBRARY = [
  { id: 'start', title: 'Start here', items: [{ guide: 'play' }, { guide: 'bomb' }, { guide: 'partner' }, { guide: 'backup' }] },
  { id: 'daily', title: 'Daily activities', items: [{ guide: 'sweep' }, { guide: 'xp' }, { topic: 'streaks' }, { topic: 'runarmy' }] },
  { id: 'explore', title: 'Explore HT', items: [{ guide: 'helping' }, { topic: 'pack' }, { topic: 'tags' }, { topic: 'friends' }, { topic: 'woc' }] },
  { id: 'rules', title: 'Important rules', items: [{ topic: 'deadlines' }, { topic: 'safety' }, { topic: 'skip' }, { guide: 'leave' }] },
]

/** One-image explainers for the Promotion Kit: the two summary flowcharts,
 *  the same files as the last slide of each tutorial. */
export const PROMO_SLIDES = [
  { slide: 'play-8', title: 'How to play ReConnect (one image)' },
  { slide: 'bomb-5', title: 'ARMY Bomb (one image)' },
  { slide: 'backup-8', title: 'Backup Pass (one image)' },
]

/** Short, copyable answers for the questions new agents ask most. Checked
 *  against the game: 7-day district attempt (handlers.ts), 20 album-goal
 *  streams per Charge Cell (charge-economy.ts), +2h per Cell and +10h per
 *  Era Card, 7 days dark → active district reset, 14 dark → restored districts reset
 *  (agent-charge.ts); separately 14 days without a personal Feed → file deleted
 *  (agent-charge.ts, rc_delete_inactive_agents_scheduled). `id` is what a
 *  Guide's chat message stores (qa-<id>): never rename one. */
export const BEGINNER_QA = [
  { id: 'ht', q: 'What is HopeTrackers?', a: 'HopeTrackers (HT) is a game made by ARMYs for ARMYs. In OP: ReConnect we restore all places on the map by streaming BTS. 💜' },
  { id: 'first', q: 'What do I do first?', a: 'Open Home Base: tap the centre of the map on the home page. Scroll down and you will see your Track, Album and ReConnect quests.' },
  { id: 'daily', q: 'Are the goals daily?', a: 'No! All the goals you see are for 7 days, not for a single day. You get 7 days for each place.' },
  { id: 'late', q: 'What if I don’t finish in 7 days?', a: 'The district resets and you need to start it again. If you finish everything in time, it’s restored and you move on to the next place on the map.' },
  { id: 'partner', q: 'How do I find a ReConnect partner?', a: 'In your ReConnect quest, tap Invite teammates or the open spot. Invite an ARMY from the list, or share the quest team invite link with a friend.' },
  { id: 'cells', q: 'How do I get Charge Cells?', a: 'Stream the albums in your Album goals, in whatever district you are in. Every 20 album goal streams gives you 1 Charge Cell.' },
  { id: 'charge', q: 'How do I charge the ARMY Bomb?', a: 'Tap the ARMY Bomb on the City map. Feed it a Charge Cell (+2 hours) or use a lit Era Card (+10 hours). You light an Era Card by streaming every track of that era in a week.' },
  { id: 'dark', q: 'What if my ARMY Bomb stays dark?', a: '7 days dark: your active district resets. 14 days dark: your restored districts reset (your XP stays). Separately, tap Feed the Bomb yourself at least once every 14 days, or your agent file is deleted. Auto Feed doesn’t count.' },
]

/** Where the agents who need help are, for Guides. */
export const FIND_HELP_STEPS = [
  'Turn on “I’m happy to help” in your HT Guide sheet.',
  'Open the Helping Zone on the City map: new agents’ questions and Home Base teams show there.',
  'On the City Bulletin, check Ask ARMY and Find teammates.',
]

export const guideById = (id) => GUIDES.find((g) => g.id === id) || null

/** The served path of one slide. */
export function guideSrc(slide, fmt = 'post') {
  const f = GUIDE_FORMATS[fmt] ? fmt : 'post'
  if (!/^[a-z]+-\d+$/.test(String(slide))) return null
  return `/guides/${slide}-${f}.jpg`
}

/** The invite code inside a referral link (https://hopetrackers.org/j/CODE). */
export function refCodeFromLink(link) {
  const m = /\/j\/([A-Za-z0-9]+)\/?$/.exec(String(link || ''))
  return m ? cleanRefCode(m[1]) : null
}

export const cleanGuideCode = (code) => cleanRefCode(code)

/** What goes on the right of the footer band: the code and its short link,
 *  or just the site when the agent's code isn't known on this phone. */
export function stampText(code) {
  const c = cleanGuideCode(code)
  return c
    ? { kicker: 'NEW TO HT? SIGN UP WITH MY CODE', main: c, link: `hopetrackers.org/j/${c}` }
    : { kicker: 'JOIN THE GAME', main: null, link: 'hopetrackers.org' }
}

/** The text that goes with a shared tutorial. */
export function guideCaption(title, code) {
  const c = cleanGuideCode(code)
  return c
    ? `${title} 💜 Play with us on HopeTrackers — new to HT? Sign up with my code ${c}: hopetrackers.org/j/${c}`
    : `${title} 💜 Play with us on HopeTrackers: hopetrackers.org`
}

/** File name for a saved slide: ht-how-to-play-reconnect-3-post.jpg */
export function guideFileName(title, index, fmt) {
  const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `ht-${slug}-${index + 1}-${GUIDE_FORMATS[fmt] ? fmt : 'post'}.jpg`
}
