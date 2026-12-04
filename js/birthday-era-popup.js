// The one-time birthday popup and completion copy for dated Birthday Era
// Cards (birthday-eras.ts). Pure on purpose — screen-world.js owns the
// overlay, main.js owns the completion toast; both read their words here so
// a future member's birthday needs no new strings, only a new event entry.

const SEEN_KEY = 'rc_seen_birthday_era_popup:'

/** The birthday card worth inviting this agent to: dated, live today, and
 *  not yet completed. The backend only sends a dated card while its event
 *  window is open or once it has been claimed (then status 'keepsake'), so
 *  'dark' here already means "today, and still to do". */
export function birthdayPopupCard(state) {
  const cards = state?.agentCharge?.eraCards
  if (!Array.isArray(cards)) return null
  return cards.find((card) => card?.isSpecial && card.status === 'dark' && card.member) || null
}

export function birthdayPopupCopy(card) {
  if (card.roomGift) {
    return {
      title: `Happy Birthday, ${card.member}`,
      body: `Complete your Birthday Era Card for +10H ARMY Bomb charge. Every qualifying stream also helps restore the shared ${card.member} Birthday Room.`,
      note: `When the room reaches 100%, everyone who helped can open a ${card.member} Day Gift.`,
      action: 'Start Era Card',
    }
  }
  return {
    title: `Happy Birthday, ${card.member}`,
    body: `Complete the Birthday Era Card to unlock the ${card.member} Birthday Badge and earn +10H ARMY Bomb charge.`,
    action: 'Start Era Card',
  }
}

export function birthdayCompleteMessage(card) {
  if (card?.daily) return `${card.name} goal reached · +20 XP added. Use the card today for a full ARMY Bomb charge.`
  if (card?.roomGift) return 'Birthday Era Complete · +10H ARMY Bomb charge added.'
  const badge = card?.member ? `the ${card.member} Birthday Badge` : 'the birthday badge'
  return `Birthday Era Complete · You unlocked ${badge} and earned +10H charge.`
}

/** Jin Day + Love Is Blind Special Era (Dec 4-10 2026 KST): one shared
 *  popup in the site owner's words, shown once per agent. The Jin part only
 *  while the Jin Birthday card is live and not done yet; the Love Is Blind
 *  part while that daily card is sent. null when neither applies. */
export const SPECIAL_ERAS_POPUP_ID = 'jin-day-lib-special-2026'
export function specialErasPopup(state) {
  const cards = state?.agentCharge?.eraCards
  if (!Array.isArray(cards)) return null
  const jin = cards.find((card) => card?.id === 'jin-echo-happy-birthday-2026' && card.status === 'dark') || null
  const lib = cards.find((card) => card?.id === 'lib-special' && card.daily) || null
  if (!jin && !lib) return null
  const sections = []
  if (jin) sections.push({
    key: 'jin',
    title: 'Jin Birthday Era Card',
    body: 'Celebrate Jin with his music.',
    reward: '+10H ARMY Bomb charge',
    covers: [SPECIAL_ERA_COVERS.echo, SPECIAL_ERA_COVERS.happy],
  })
  if (lib) sections.push({
    key: 'lib',
    title: 'Love Is Blind — Special Era Card',
    body: 'Complete your daily goal for the next 7 days.',
    reward: '+20 XP · Full ARMY Bomb charge',
    covers: [SPECIAL_ERA_COVERS.prankstar],
  })
  return { jin, lib, heading: jin ? 'HAPPY JIN DAY! 🎂' : 'SPECIAL ERA ♡', sections, action: 'CHECK ERA CARDS' }
}

const escHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** One compact tinted row of the special-eras popup: covers, name, one
 *  line, and the reward as a chip. A missing cover just leaves its slot. */
export function specialEraSectionHtml(section) {
  const covers = section.covers.map((c) =>
    `<img src="${escHtml(c.src)}" alt="${escHtml(c.name)} cover" width="56" height="56" decoding="async" onerror="this.remove()">`).join('')
  return `<section class="sep-era is-${escHtml(section.key)}">
    <div class="sep-covers${section.covers.length > 1 ? ' is-pair' : ''}">${covers}</div>
    <div class="sep-copy"><b>${escHtml(section.title)}</b><span>${escHtml(section.body)}</span><em>${escHtml(section.reward)}</em></div>
  </section>`
}

// Official album artwork (Apple Music's artwork CDN, same images the stores
// show). Size is part of the path: 160px covers the 56px slot at 2-3x.
const mz = (path) => `https://is1-ssl.mzstatic.com/image/thumb/${path}/160x160bb.jpg`
export const SPECIAL_ERA_COVERS = {
  echo: { name: 'Echo', src: mz('Music221/v4/90/35/34/90353434-7681-fbf0-e425-8f0252f401d7/198704436611_Cover.jpg') },
  happy: { name: 'Happy', src: mz('Music221/v4/c5/21/a1/c521a133-2a4d-05da-205f-19093c53cd55/198704169175_Cover.jpg') },
  prankstar: { name: 'Prankstar', src: mz('Music211/v4/5b/7d/f8/5b7df8d8-091e-748c-f992-5994f9650738/FrontCoverImage_1.jpg') },
}

/** What the Jimin Day Gift holds, in display order. Before the claim it is
 *  a preview built from the room's gift config and the agent's own card;
 *  after it, exactly what the server recorded. */
export function birthdayGiftContents(gift, cardComplete, names = {}) {
  if (!gift) return []
  const badgeIds = gift.state === 'claimed'
    ? (gift.badgeIds || []).map((id) => String(id).split(':', 1)[0])
    : [gift.roomBadgeId, ...(cardComplete ? [gift.cardBadgeId] : [])]
  return [
    ...badgeIds.map((id) => ({ kind: 'badge', id, label: names[id] || id })),
    ...(gift.wings ? [{ kind: 'wings', label: `${gift.wings} Wing${gift.wings === 1 ? '' : 's'}` }] : []),
    ...(gift.chargeCells ? [{ kind: 'cells', label: `${gift.chargeCells} Charge Cell${gift.chargeCells === 1 ? '' : 's'}` }] : []),
  ]
}

/** Seen once per agent per event, the same localStorage-seen pattern
 *  exam-mode-announce.js and badge-reveal.js use. Storage failing reads as
 *  "seen" so a locked-down browser never gets the popup on every poll. */
export function birthdayPopupSeen(storage, agentNo, eventId) {
  try { return storage.getItem(`${SEEN_KEY}${agentNo}:${eventId}`) === '1' } catch (_) { return true }
}

export function markBirthdayPopupSeen(storage, agentNo, eventId) {
  try { storage.setItem(`${SEEN_KEY}${agentNo}:${eventId}`, '1') } catch (_) {}
}
