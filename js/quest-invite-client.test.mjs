// Quest invitations, client side: the invite survives sign-up and a switch
// of browser, every state has plain copy, the public page is filled safely,
// and the drawer never goes dead.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inviteFromSearch, withoutInvite, rememberInvite, storedInvite, forgetInvite, inviteToOpen, inAppBrowser, chromeIntent } from './quest-invite-link.js'
import { liveLine, stateCopy, inviteErrorText } from './quest-invite-copy.js'
import { questInvitePage, questInviteMeta } from '../worker/index.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const ID = 'r56zvu6RwZyz5SNjjwvUWw'
const ID2 = 'AAAAAAAAAAAAAAAAAAAAAA'
function store() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
}

test('the invite id is read only when it is a real share id', () => {
  assert.equal(inviteFromSearch(`?invite=${ID}`), ID)
  assert.equal(inviteFromSearch(`?mode=signin&invite=${ID}`), ID)
  assert.equal(inviteFromSearch('?invite=../../x'), null)
  assert.equal(inviteFromSearch('?invite=<script>'), null)
  assert.equal(inviteFromSearch(''), null)
})

test('the address keeps other parameters when the invite is cleared', () => {
  assert.equal(withoutInvite(`https://hopetrackers.org/game?invite=${ID}&mode=signin#x`), '/game?mode=signin#x')
  assert.equal(withoutInvite(`https://hopetrackers.org/game?invite=${ID}`), '/game')
  assert.equal(withoutInvite('https://hopetrackers.org/game'), null)
})

test('Instagram → sign-up → Chrome: the address carries the invite across browsers', () => {
  // Instagram's browser: the page stores it locally, but that storage stays in Instagram.
  const instagram = store()
  rememberInvite(ID, instagram)
  // "Open in Chrome" carries only the address. Chrome has empty storage.
  const chrome = { local: store(), session: store() }
  assert.equal(inviteToOpen({ search: `?invite=${ID}`, local: chrome.local, session: chrome.session, accountInvite: null }), ID)
})

test('another phone: the account copy opens it after sign-in', () => {
  const phone = { local: store(), session: store() }
  assert.equal(inviteToOpen({ search: '', ...phone, accountInvite: ID }), ID)
})

test('same browser after onboarding: local storage keeps it for 7 days, then drops it', () => {
  const local = store()
  const t0 = Date.parse('2026-12-02T00:00:00Z')
  rememberInvite(ID, local, t0)
  assert.equal(storedInvite(local, t0 + 6 * 86400000), ID)
  assert.equal(storedInvite(local, t0 + 8 * 86400000), null)
  forgetInvite(local)
  assert.equal(storedInvite(local, t0), null)
})

test('each invite opens once per tab, and the address wins over older copies', () => {
  const local = store(), session = store()
  rememberInvite(ID2, local)
  assert.equal(inviteToOpen({ search: `?invite=${ID}`, local, session, accountInvite: ID2 }), ID)
  assert.equal(inviteToOpen({ search: `?invite=${ID}`, local, session, accountInvite: null }), null, 'not reopened on every refresh')
  assert.equal(inviteToOpen({ search: '', local, session, accountInvite: null }), ID2)
})

test('in-app browsers are recognised; Chrome intent keeps path and query', () => {
  assert.equal(inAppBrowser('Mozilla/5.0 (iPhone) Instagram 300.0'), 'Instagram')
  assert.equal(inAppBrowser('Mozilla/5.0 (Linux; Android 14) TwitterAndroid'), 'X')
  assert.equal(inAppBrowser('Mozilla/5.0 Chrome/120 Safari/537.36'), null)
  assert.equal(chromeIntent(`https://hopetrackers.org/share/quest/${ID}?a=1`),
    `intent://hopetrackers.org/share/quest/${ID}?a=1#Intent;scheme=https;package=com.android.chrome;end`)
})

test('live line: streams vs codes vs complete vs full vs ended', () => {
  const base = { progress: 203, target: 300, countingType: 'pooled', status: 'open', openSpots: 2 }
  assert.equal(liveLine(base), '203 / 300 streams · 2 spots open')
  assert.equal(liveLine({ ...base, openSpots: 1 }), '203 / 300 streams · 1 spot open')
  assert.equal(liveLine({ ...base, openSpots: 0, joined: 3, capacity: 3 }), '203 / 300 streams · Team full')
  assert.equal(liveLine({ ...base, openSpots: 0, joined: 2, capacity: 4 }), '203 / 300 streams · Every spot has an invite')
  assert.equal(liveLine({ ...base, progress: 300, streamsDone: true, codes: { total: 3, solved: 2 } }), 'Streams done · 1 code left')
  assert.equal(liveLine({ ...base, progress: 300, status: 'complete' }), '300 / 300 streams · Quest complete')
  assert.equal(liveLine({ ...base, status: 'expired' }), '203 / 300 streams · Ended')
})

test('every resolve state has a title, and none of the copy uses emoji or hype', () => {
  const states = ['can_join', 'can_start', 'member', 'invited', 'other_team', 'completed_self', 'restored', 'skipped', 'busy', 'on_leave', 'locked', 'no_team', 'team_complete', 'team_full', 'team_ended', 'version_mismatch', 'not_found']
  for (const state of states) {
    const c = stateCopy({ state, district: { name: 'Map of Seven Crossing' }, live: { target: 300, joined: 3, capacity: 3, codes: { total: 3 } }, busy: { name: 'Tae Pier' }, requirement: { wardName: 'Mono Ward', done: 21, total: 25 }, completedAt: '2026-11-20T10:00:00Z' })
    assert.ok(c.title, state)
    assert.doesNotMatch(JSON.stringify(c), /[\u{1F300}-\u{1FAFF}]|😭|!/u, state)
  }
  assert.equal(stateCopy({ state: 'completed_self', completedAt: '2026-11-20T10:00:00Z' }).title, 'You finished this quest on 20 Nov')
  assert.equal(stateCopy({ state: 'locked', requirement: { wardName: 'Mono Ward', done: 21, total: 25 } }).sub, '21 of 25 Mono Ward districts restored')
  assert.equal(stateCopy({ state: 'busy', firstDistrict: true, busy: { name: 'Home Base' }, district: { name: 'Tae Pier' } }).title, 'Finish Home Base first')
  // Starting names the 7-day clock before anything happens.
  assert.match(stateCopy({ state: 'can_start', district: { name: 'Tae Pier' }, live: {} }).points[0][1], /7-day clock/)
  assert.equal(inviteErrorText('already_completed'), "You've already finished this district's quest.")
  assert.equal(inviteErrorText('something_new'), "Couldn't do that. Try again.")
})

test('worker: the invite page is filled with live numbers and nothing can break out of it', () => {
  const template = read('../quest-invite.html')
  const invite = {
    quest: { title: 'D-DAY: 300 Together', districtName: 'Map of Seven Crossing</title><script>x</script>', districtId: 'd1', wardId: 'mono', progress: 120, target: 300, availableSeats: 2 },
    live: { status: 'open', progress: 205, target: 300, openSpots: 1, joined: 2, capacity: 3, countingType: 'pooled' },
  }
  const html = questInvitePage(template, invite, ID)
  assert.ok(html)
  assert.doesNotMatch(html, /<script>x<\/script>/)
  assert.doesNotMatch(html, /<!--QI_HEAD-->|<!--QI_DATA-->/)
  assert.match(html, new RegExp(`og:url" content="https://hopetrackers.org/share/quest/${ID}"`))
  // Live, not the numbers it was shared with.
  const meta = questInviteMeta(invite)
  assert.match(meta.description, /205\/300/)
  assert.match(meta.description, /1 spot open/)
  assert.doesNotMatch(meta.description, /120/)
  // The data block can't close its script element.
  const data = html.slice(html.indexOf('id="qi-data">'), html.indexOf('</script>', html.indexOf('id="qi-data">')))
  assert.doesNotMatch(data.slice('id="qi-data">'.length), /</)
})

test('worker: an ended team says so in the preview; old links without a team still render', () => {
  const ended = questInviteMeta({ quest: { title: 'D-DAY', districtName: 'Tae Pier', progress: 1, target: 3, availableSeats: 1 }, live: { status: 'expired', progress: 10, target: 300, openSpots: 2 } })
  assert.match(ended.description, /Invite ended/)
  const old = questInviteMeta({ quest: { title: 'D-DAY', districtName: 'Tae Pier', progress: 203, target: 300, availableSeats: 2 }, live: null })
  assert.ok(old.title && old.description)
  assert.equal(questInvitePage('<html>no markers</html>', { quest: {}, live: null }, ID), null, 'falls back to the old landing when the template is missing')
})

test('wiring: open spots and the main button always open the drawer; no captions left', () => {
  const sd = read('./screen-district.js')
  assert.match(sd, /findBtn\.onclick = openPicker/)
  assert.doesNotMatch(sd, /findBtn\.disabled = true/)
  const share = read('./quest-share.js')
  assert.doesNotMatch(share, /captionSuggestions/)
  assert.match(share, /questShareText\(source\.quest\)/)
  const lobby = read('./reconnect-lobby.js')
  assert.match(lobby, /data-seat-invite="\$\{i\}"[^`]*<b>Invite<\/b>/)
})

test('wiring: the public page never joins; joining happens only after Join team in the game', () => {
  const page = read('./quest-invite-page.js')
  assert.doesNotMatch(page, /joinQuestByInvite/)
  const sheet = read('./quest-invite-sheet.js')
  assert.match(sheet, /go\.onclick = async \(\) => \{[\s\S]*call\('joinQuestByInvite'/)
  // Other teams are opened through their own link, never joined from the list.
  assert.doesNotMatch(sheet.slice(sheet.indexOf('res.alternatives?.length')), /joinQuestByInvite/)
})
