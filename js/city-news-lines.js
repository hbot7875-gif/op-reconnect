// City News wording (pure: no DOM, so Node tests can run it).
//
// Each announcement kind has a few phrasings; the item's id picks one, so a
// line reads the same on every repaint but neighbouring lines vary.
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

function pick(id, list) {
  let h = 0
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return list[h % list.length]
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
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
 * The sentence for one announcement, as HTML.
 * nameHtml(person, atStart) → a name (escaped/linked) or "An agent"/"an agent".
 * esc(text) escapes plain text.
 */
export function newsLine(item, nameHtml, esc) {
  const who = nameHtml(item.actor, true)
  const q = item.quest ? `“${esc(item.quest)}”` : null
  switch (item.kind) {
    case 'team': {
      const names = teamNames(item.team, nameHtml)
      return pick(item.id, [
        `${names} finished ${q || 'a ReConnect Quest'}`,
        `${names} completed ${q || 'a ReConnect Quest'} as a team`,
        `Team complete: ${names} wrapped up ${q || 'a ReConnect Quest'}`,
      ])
    }
    case 'homebase': {
      const g = item.guides || []
      if (g.length) {
        const extra = (item.guideCount || g.length) - 1
        const gName = nameHtml(g[0], false)
        const guides = extra > 0 ? `Guides ${gName} &amp; ${extra} other${extra > 1 ? 's' : ''}` : `Guide ${gName}`
        return pick(item.id, [
          `${who} restored Home Base with help from ${guides}`,
          `${guides} helped ${nameHtml(item.actor, false)} bring Home Base back online`,
        ])
      }
      return pick(item.id, [
        `${who} restored Home Base &mdash; welcome to the city`,
        `${who} brought their Home Base back online`,
        `${who} just restored Home Base`,
      ])
    }
    case 'district': {
      if (item.milestone) {
        return pick(item.id, [
          `${who} restored their ${ordinal(item.milestone)} district`,
          `${who} has now restored ${item.milestone} districts`,
        ])
      }
      if (item.ward && item.wardTotal) {
        return pick(item.id, [
          `${who} restored a district in ${esc(item.ward)} (${item.wardDone}/${item.wardTotal})`,
          `${who} moved ${esc(item.ward)} closer &mdash; ${item.wardDone}/${item.wardTotal} restored`,
        ])
      }
      return `${who} restored a district`
    }
    case 'ward': {
      const next = item.nextWard ? esc(item.nextWard) : null
      return pick(item.id, [
        `${who} restored all of ${esc(item.ward)}${next ? ` and unlocked ${next}` : ''}`,
        `${who} completed ${esc(item.ward)}${next ? ` &mdash; ${next} is now open to them` : ''}`,
      ])
    }
    case 'level':
      return pick(item.id, [`${who} reached Level ${item.level}`, `${who} levelled up to ${item.level}`])
    case 'sweep':
      return pick(item.id, [`${who} cleared this week’s Signal Sweep`, `${who} completed the weekly Signal Sweep`])
    case 'streak':
      return pick(item.id, [`${who} has streamed ${item.days} days in a row`, `${who} hit a ${item.days}-day streak`])
    case 'item':
      return item.rarity
        ? pick(item.id, [`${who} found ${article(item.rarity)} ${esc(item.rarity)} item`, `${who} picked up ${article(item.rarity)} ${esc(item.rarity)} find`])
        : `${who} found an item`
    case 'ticket':
      return `${who} claimed a Magic Shop ticket`
    case 'backup': {
      const owner = nameHtml(item.owner, false)
      return pick(item.id, [
        `${who}’s Backup Pass carried ${owner} over the line`,
        `${who} helped ${owner} finish a goal with a Backup Pass`,
      ])
    }
    case 'tag': {
      const label = TAG_LABEL[item.tag] || 'Community Tag holder'
      return pick(item.id, [
        `${who} is now ${article(label)} ${item.stars}&#9733; ${label}`,
        `${who} reached ${item.stars}&#9733; as ${article(label)} ${label}`,
      ])
    }
    case 'war':
      return pick(item.id, [
        `${who} earned Champion Pro in War of Cards (${item.wins} wins)`,
        `${item.wins} War of Cards wins &mdash; ${nameHtml(item.actor, false)} is a Champion Pro`,
      ])
    case 'redzone': {
      const n = item.agents > 0 ? `${item.agents} agent${item.agents === 1 ? '' : 's'}` : null
      const what = item.title ? esc(item.title) : 'the Red Zone'
      return n
        ? pick(item.id, [`The city cleared ${what} &mdash; ${n} streamed together`, `${n} cleared ${what} together`])
        : `The city cleared ${what}`
    }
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
