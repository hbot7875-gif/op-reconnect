import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PACK_ICON_PATHS, packIcon } from './pack-icons.js'

// Agent Pack polish: City's visual system carried into the Pack. These pin the
// icon family, the one row/slot recipe, and that nothing about what a tap does
// or what a count says changed.

const read = (f) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const pack = read('js/screen-resources.js')
const keepsake = read('js/arirang-recelebrate.js')
const css = read('css/reconnect.css')
const blockStart = css.indexOf('AGENT PACK POLISH')
const block = css.slice(blockStart, css.indexOf('\n}\n', css.indexOf('Narrow phones', blockStart)))
const markup = pack.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')

test('Pack icons are one outline family drawn in currentColor', () => {
  for (const [key, svg] of Object.entries(PACK_ICON_PATHS)) {
    assert.doesNotMatch(svg, /fill="|stroke="|style=|#[0-9a-f]{3,6}/i, `${key} carries its own colour`)
  }
  assert.match(packIcon('tickets'), /^<svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">/)
  assert.match(block, /stroke: currentColor; stroke-width: 1\.8/)
})

test('the Pack page renders no emoji of its own', () => {
  // The page itself; the detail sheets behind a tap are not part of this pass.
  const page = markup.slice(markup.indexOf('function agentIdCard'), markup.indexOf('function avatarAdjustSheet'))
    + markup.slice(markup.indexOf('function compartments'))
  assert.doesNotMatch(page.replace("'✎'", ''), /\p{Extended_Pictographic}/u)
  const card = keepsake.slice(keepsake.indexOf('export function recelebrateKeepsake'), keepsake.indexOf('function getSessionHandle'))
  assert.doesNotMatch(card, /♡|›|TEAMS\[pass\.team\]\.icon/)
})

test('the page title is not repeated on the bag', () => {
  assert.match(pack, /<h1 class="pack-title">/)
  assert.doesNotMatch(markup, /'AGENT PACK'|>AGENT PACK</)
})

test('one recipe: every slot and pocket row uses the same icon tile', () => {
  assert.match(pack, /<span class="slot-icon">\$\{packIcon\(def\.key\)\}<\/span>/)
  for (const key of ['backupPass', 'helpAgent', 'tickets']) assert.match(pack, new RegExp(`<span class="ps-icon">\\$\\{packIcon\\('${key}'\\)\\}</span>`))
  assert.doesNotMatch(pack, /slot-buckle|SLOT_ACCENTS/)
  assert.match(block, /\.res-screen \.pocket-items \{ grid-template-columns: 1fr;/)
})

test('purple for progress, gold for ready, no crimson in the Pack outside the event keepsake', () => {
  assert.match(block, /\.res-screen \.slot-fill-bar \{ background: var\(--v-violet\)/)
  assert.match(block, /\.res-screen \.ps-qty\.is-ready \{ color: var\(--v-gold\)/)
  // The keepsake's red is its event identity, scoped to that one card.
  const rest = block.replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
    .filter((l) => !l.includes('.arc-keepsake') && !/^\s+background: #1f1018/.test(l)).join('\n')
  assert.doesNotMatch(rest, /--v-red|--v-tint-red|#c8343f|rgba\(200,52,63/)
  assert.doesNotMatch(block, /gradient\(/)
})

test('counts, gates and actions are unchanged', () => {
  assert.match(pack, /if \(backup\) backupSlot\.onclick = \(\) => openBackupPassFlow\(backup\)\n\s*else backupSlot\.disabled = true/)
  assert.match(pack, /helpSlot\.onclick = \(\) => openBackupHelpFlow\(\)/)
  // One ticket opens its details; several open a list of every ticket, used
  // ones included, each opening its own details.
  assert.match(pack, /ticketSlot\.onclick = \(\) => showOverlay\(tickets\.length === 1 \? itemSheet\(tickets\[0\]\) : ticketListSheet\(tickets\)\)/)
  assert.match(pack, /row\.onclick = \(\) => showOverlay\(itemSheet\(t\)\)/)
  assert.match(pack, /\$\{unusedTickets\.length \? `\$\{unusedTickets\.length\} ready` : tickets\.length \? 'All used' : 'None yet'\}/)
  assert.match(pack, /const value = p\[def\.key\] \|\| 0/)
  // Recovered Objects: the Pack gallery and the placed list replace the
  // All / In Pack / Placed / Used tabs; every row and tile opens itemSheet.
  assert.doesNotMatch(pack, /FILTERS|activeFilter|filter-tabs/)
  assert.match(pack, /const open = \(item\) => showOverlay\(itemSheet\(item\)\)/)
  assert.match(pack, /collectibleTile\(item, ctx, \{ onPick: open, count, showPlace: false \}\)/)
  assert.match(pack, /row\.onclick = \(\) => onOpen\(item\)/)
  assert.match(keepsake, /card\.onclick = \(\) => showOverlay\(passSheet\(readCache\(\), false\)\)/)
})

// The dossier became the Agent Card (js/agent-card.js): same dashed header
// and mono ID, but only YOUR card shows your Agent ID; anyone else's card
// shows its short public card number.
const agentCard = read('js/agent-card.js')
test('the Agent Card keeps the dashed header and a mono ID, and only yours shows the Agent ID', () => {
  assert.match(pack, /wrap\.appendChild\(packAgentCard\(state, \{ onAdjust: adjustOwnPhoto \}\)\)/)
  assert.match(agentCard, /<span class="ac-brand">Agent Card<\/span>/)
  assert.match(agentCard, /card\.self \? `<em>Agent ID<\/em> \$\{esc\(getAgentNo\(\) \|\| ''\)\}` : esc\(card\.serial \|\| ''\)/)
  assert.match(css, /\.ac-serial \{ font-family: var\(--mono\)/)
  assert.match(css, /\.ac-head \{[^}]*border-bottom: 1px dashed/)
})

test('the favourite badge reads "Favourite Badge"; its real name shows on tap', () => {
  assert.match(agentCard, /<figcaption>Favourite Badge<\/figcaption>/, 'one label on every card (Pack and other agents)')
  assert.doesNotMatch(agentCard, /<figcaption>\$\{esc\(fav\.name/, 'the badge name is no longer the caption')
  assert.match(agentCard, /data-fav-name="\$\{esc\(fav\.name/, 'the name stays on the badge for the tap')
  assert.match(agentCard, /function settle\(root\) \{[\s\S]{0,80}wireFavBadge\(root\)/, 'wired wherever a card is painted')
  assert.match(agentCard, /f\.dataset\.favName : 'Favourite Badge'/, 'a second tap shows the label again')
})

test('Recovered Objects: two columns on every phone width', () => {
  assert.match(block, /:is\(\.res-screen, \.kept\) \.collection-shelf \{ grid-template-columns: repeat\(2, minmax\(0,1fr\)\)/)
  assert.doesNotMatch(block, /collection-shelf \{ grid-template-columns: repeat\(3/)
})

test('the event keepsake stays special without glow or gradient', () => {
  const rules = block.split('\n').filter((l) => l.includes('.arc-keepsake')).join('\n')
  const card = block.slice(block.indexOf('.res-screen .arc-keepsake {'), block.indexOf('.res-screen .arc-keepsake-eyebrow'))
  assert.match(card, /background: #1f1018; border: 1px solid rgba\(200,52,63,\.45\)/, 'red-tinted surface, crimson edge')
  assert.match(card, /::before \{[^}]*background: #c8343f/, 'crimson side accent')
  assert.match(block, /\.res-screen \.arc-keepsake-eyebrow \{[^}]*color: #f39cc8/, 'pink event eyebrow')
  assert.doesNotMatch(card, /var\(--v-surface|var\(--v-violet/, 'not the normal purple Pack surface')
  for (const css of [rules, card]) assert.doesNotMatch(css, /gradient\(|box-shadow|text-shadow|filter:/)
})

test('resource detail sheets are left for a later pass', () => {
  for (const icon of ['⚡', '🪽', '🧊', '⏳']) assert.ok(pack.includes(`icon: '${icon}'`), `${icon} detail-sheet icon should be untouched`)
  assert.match(pack, /<div style="font-size:38px; text-align:center; margin:10px 0;">\$\{def\.icon\}<\/div>/)
})

test('the card title line is the level name and level only; rank is its own stat', () => {
  assert.match(agentCard, /<div class="ac-title">\$\{card\.title \? `\$\{esc\(card\.title\)\} · ` : ''\}Level \$\{stat\(card\.level\)\}<\/div>/)
  assert.match(agentCard, /title: p\.level\?\.name \|\| ''/, 'your own card titles with the level name, like the HUD')
  assert.doesNotMatch(agentCard.replace(/\/\/[^\n]*/g, ''), /rank\?\.title|padStart/)
  assert.match(agentCard, /<dt>Rank<\/dt><dd>\$\{card\.rank == null \? '—' : `#\$\{esc\(card\.rank\)\}`\}/)
})

test('Pack ReConnect reuses the HUD button as a compact action row', () => {
  const fn = pack.slice(pack.indexOf('function packReconnectRow'), pack.indexOf('function ticketListSheet'))
  // the exact element renderHud() built and wired: same visibility, label, badge and tap
  assert.match(fn, /document\.getElementById\('hudReconnectStatus'\)/)
  assert.match(fn, /if \(!button\) return null/)
  assert.match(fn, /button\.removeAttribute\('id'\)/)
  assert.doesNotMatch(fn, /onclick|addEventListener|textContent = statusText/)
  assert.match(fn, /icon\.innerHTML = packIcon\('users'\)/)
  // directly under the title, above the dossier
  const render = pack.slice(pack.indexOf('export function renderResources'))
  assert.ok(render.indexOf("'pack-head'") < render.indexOf('packReconnectRow()') && render.indexOf('packReconnectRow()') < render.indexOf('packAgentCard(state'))
  const row = block.slice(block.indexOf('.res-screen .pack-reconnect-notice,'), block.indexOf('.res-screen .pack-reconnect-notice:hover'))
  assert.match(row, /\.pack-reconnect-notice\.is-urgent \{/, 'urgent keeps the quiet surface')
  assert.match(row, /padding: 7px 10px; display: grid;\s+grid-template-columns: 28px minmax\(0,1fr\) auto auto/)
  assert.match(row, /background: rgba\(29,26,49,\.72\)/)
  assert.doesNotMatch(row, /red|crimson|229,56,79|200,52,63/)
})
