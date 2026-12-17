// City News wording (pure: no DOM, so Node tests can run it).
//
// Each announcement kind has one fixed sentence (same event, same words).
// Names arrive privacy-checked from the server (feed.ts): a person with no
// name is anonymous and is written "an agent", never linked.

const TAG_LABEL = {
  badge: 'Badge Maker', playlist: 'Playlist Maker', connector: 'ARMY Connector',
  guide: 'HT Guide', ambassador: 'HT Ambassador',
}

export const KIND_ICON = {
  team: 'team', homebase: 'home', district: 'pin', ward: 'ward', level: 'level', sweep: 'sweep',
  streak: 'flame', item: 'gift', ticket: 'ticket', backup: 'shield', tag: 'star', war: 'cards', redzone: 'zone',
}

const article = (word) => (/^(HT|ARMY|[AEIOU])/i.test(word) ? 'an' : 'a')

/** "A, B and C" for up to three; "A, B & 4 others" beyond. Anonymous
 *  members read "an agent"; a team nobody may be named in is "A team of N". */
export function teamNames(team, nameHtml) {
  const people = team || []
  if (!people.some((p) => p?.name)) return `A team of ${people.length}`
  const shown = people.length <= 3 ? people : people.slice(0, 2)
  const names = shown.map((p, i) => nameHtml(p, i === 0))
  if (people.length > 3) return `${names.join(', ')} &amp; ${people.length - 2} others`
  return names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names[2]}`
}

/**
 * The sentence for one announcement, as HTML. One fixed sentence per kind,
 * in plain English that reads and translates easily (no idioms).
 * nameHtml(person, atStart) → a name (escaped/linked) or "An agent"/"an agent".
 * esc(text) escapes plain text.
 */
export function newsLine(item, nameHtml, esc) {
  const who = nameHtml(item.actor, true)
  switch (item.kind) {
    case 'team':
      return `${teamNames(item.team, nameHtml)} completed ${item.quest ? esc(item.quest) : 'a ReConnect quest'}.`
    case 'homebase': {
      const g = item.guides || []
      if (!g.length) return `${who} restored Home Base.`
      const extra = (item.guideCount || g.length) - 1
      const guides = `${nameHtml(g[0], false)}${extra > 0 ? ` and ${extra} other${extra > 1 ? 's' : ''}` : ''}`
      return `${who} restored Home Base with help from ${guides}.`
    }
    case 'district':
      if (item.milestone) return `${who} restored ${item.milestone} districts.`
      if (item.ward) return `${who} restored a district in ${esc(item.ward)}.`
      return `${who} restored a district.`
    case 'ward':
      return item.nextWard
        ? `${who} restored ${esc(item.ward)} and unlocked ${esc(item.nextWard)}.`
        : `${who} restored ${esc(item.ward)}.`
    case 'level':
      return `${who} reached Level ${item.level}.`
    case 'sweep':
      return `${who} completed this week’s Signal Sweep.`
    case 'streak':
      return `${who} reached a ${item.days}-day streak.`
    case 'item':
      return item.rarity ? `${who} found ${article(item.rarity)} ${esc(item.rarity)} item.` : `${who} found an item.`
    case 'ticket':
      return `${who} claimed a Magic Shop ticket.`
    case 'backup':
      return `${who} helped ${nameHtml(item.owner, false)} complete a goal using a Backup Pass.`
    case 'tag': {
      const label = TAG_LABEL[item.tag] || 'Community Tag holder'
      const ht = /^HT /.test(label) ? label : `HT ${label}`
      return `${who} earned ${item.stars}&#9733; as an ${ht}.`
    }
    case 'war':
      return `${who} earned the Champion Pro badge.`
    case 'redzone':
      return item.agents > 0
        ? `${item.agents} ARMY${item.agents === 1 ? '' : 's'} saved the city from the Red Zone!`
        : 'ARMY saved the city from the Red Zone!'
    default:
      return null
  }
}

/** "now", "4m", "2h", "3d", then a date. */
export function shortAgo(iso, now = Date.now()) {
  const ms = now - Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const m = Math.max(0, Math.floor(ms / 60000))
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Today / Yesterday / Earlier, by the viewer's own calendar day. */
export function dayGroup(iso, now = new Date()) {
  const d = new Date(iso)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (d.getTime() >= start) return 'Today'
  if (d.getTime() >= start - 86400000) return 'Yesterday'
  return 'Earlier'
}
