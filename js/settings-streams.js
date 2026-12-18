// Uplink settings — where your counted streams come from.
//
// This is the screen the game could not function without and did not have.
// Sign-up says ListenBrainz is optional, "link it now or later" — but there
// was no later: nothing in the client ever called setStreamSource,
// generateScrobblePin or getWebhookPin, so anyone who skipped that one field
// was left on the empty direct-scrobble source with no way to reach a PIN.
// Zero counted streams, zero XP, a tutorial district that never completes,
// and no explanation. Everything here already existed server-side; it just
// had no door.
//
// The uplink check at the bottom is the other half: it's not enough to let
// someone pick a source, they have to be able to SEE it working.

import { call, API_URL } from './api.js'
import { el, esc, toast, hideOverlay, showOverlay } from './state.js'
import { getAgentNo } from './session.js'
import { streamFlag } from './signal-log-ui.js'
import { goMoon } from './router.js'

const SOURCES = [
  {
    key: 'lb',
    name: 'ListenBrainz',
    sub: 'Recommended · works everywhere',
    body: 'The open scrobbling service. Point your player at it once and every stream reaches the network on its own.',
    field: { prop: 'lbUsername', param: 'lbUsername', label: 'ListenBrainz username', placeholder: 'your-lb-username' },
  },
  {
    key: 'direct',
    name: 'Scrobbler app',
    sub: 'Web Scrobbler · Pano Scrobbler',
    body: 'Send plays straight here from a scrobbler extension or app, using your own PIN. No third-party account needed.',
    needsPin: true,
  },
  {
    key: 'statsfm',
    name: 'stats.fm',
    sub: 'Spotify listeners',
    body: 'If you already track Spotify with stats.fm, the game reads your recent plays from your public profile.',
    field: { prop: 'statsfmUsername', param: 'statsfmUsername', label: 'stats.fm username', placeholder: 'your-statsfm-username' },
  },
  {
    key: 'musicat',
    name: 'musicat.fm',
    sub: 'Spotify + Apple Music listeners',
    body: 'Reads the Spotify or Apple Music listening history connected to your musicat.fm profile. Enter your musicat username (or the ID from your profile URL) — either works.',
    field: { prop: 'musicatPublicId', param: 'musicatPublicId', label: 'musicat username or ID', placeholder: 'your musicat username' },
  },
]

export const sourceName = (key) => SOURCES.find((s) => s.key === key)?.name || 'Not set up'

/** True when the account has nothing that can actually produce a stream.
 *  Drives the warning banner — silence is the worst possible feedback here. */
export function uplinkBroken(account) {
  if (!account) return false
  const src = account.streamSource || 'lb'
  if (src === 'lb') return !account.lbUsername
  if (src === 'statsfm') return !account.statsfmUsername
  if (src === 'musicat') return !account.musicatPublicId
  if (src === 'direct') return !account.hasPin
  return true
}

/* ── Source picker ────────────────────────────────────────────────────── */

export function streamSourceSheet(account, onSaved, onPin) {
  const sheet = el('div', 'sheet set-sheet')
  sheet.append(
    el('div', 'eyebrow', 'STREAM SOURCE'),
    el('h3', '', 'Where do your streams come from?'),
    el('p', 'muted', 'Pick one. This is how the network sees what you played — without it, nothing you stream counts.'),
  )

  let selected = account.streamSource || 'lb'
  const inputs = {}
  const grid = el('div', 'mode-grid')

  const selectSource = (key, opt) => {
    selected = key
    for (const node of grid.children) node.classList.remove('sel')
    opt.classList.add('sel')
  }

  for (const s of SOURCES) {
    const opt = el('button', 'mode-opt src-opt' + (selected === s.key ? ' sel' : ''), `
      <div class="t">${esc(s.name)}</div>
      <div class="s">${esc(s.sub)}</div>
      <div class="src-body">${esc(s.body)}</div>
    `)

    if (s.field) {
      const input = el('input', 'ob-input src-input')
      input.placeholder = s.field.placeholder
      input.value = account[s.field.prop] || ''
      input.autocomplete = 'off'
      // Typing into a source field is an explicit choice of that source.
      // Previously the stopped click left ListenBrainz selected, so filling
      // Musicat and pressing Save incorrectly asked for an LB username.
      input.onclick = (e) => {
        e.stopPropagation()
        selectSource(s.key, opt)
      }
      input.onfocus = () => selectSource(s.key, opt)
      inputs[s.key] = input
      opt.appendChild(input)
    }
    opt.onclick = () => selectSource(s.key, opt)
    grid.appendChild(opt)
    // Beside the option, not inside it: Firefox ignores taps on a button
    // nested in another button.
    if (s.needsPin) grid.appendChild(pinSetup(account, { onUse: () => selectSource(s.key, opt), onSave: () => save.click(), onPin }))
  }
  sheet.appendChild(grid)

  const save = el('button', 'btn btn-primary', 'Save')
  save.onclick = async () => {
    save.disabled = true
    save.textContent = 'SAVING…'
    const payload = { agentNo: getAgentNo(), preference: selected }
    const source = SOURCES.find((s) => s.key === selected)
    if (source?.field && inputs[selected]) {
      payload[source.field.param] = inputs[selected].value.trim()
    }
    const res = await call('setStreamSource', payload)
    save.disabled = false
    save.textContent = 'Save'
    if (!res.success) { toast(sourceError(res.error)); return }
    hideOverlay()
    toast(`Stream source set to ${sourceName(selected)}`)
    onSaved?.()
  }
  sheet.appendChild(save)

  const close = el('button', 'btn btn-ghost', 'Cancel')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

function sourceError(code) {
  return {
    lb_username_required: 'Add your ListenBrainz username first.',
    statsfm_username_required: 'Add your stats.fm username first.',
    musicat_id_required: 'Add your musicat public ID first.',
    musicat_user_not_found: "Couldn't find that musicat.fm user — check the spelling.",
    musicat_unreachable: "Couldn't reach musicat.fm — try again in a moment.",
    lb_user_not_found: "Couldn't find that ListenBrainz user — check the spelling.",
    lb_unreachable: "Couldn't reach ListenBrainz — try again in a moment.",
    statsfm_user_not_found: "Couldn't find that stats.fm user — check the spelling.",
    statsfm_unreachable: "Couldn't reach stats.fm — try again in a moment.",
    pin_required: 'Tap “Create my PIN” under Scrobbler app first.',
    invalid_preference: 'Pick one of the listed sources.',
  }[code] || code || "Couldn't save that"
}

/* ── PIN setup, inside the source picker ──────────────────────────────── */

/** The agent's PIN: the one on file, or a new one only when there is none.
 *  Asks the server rather than trusting account.hasPin, because generating
 *  replaces the old PIN and would cut off a scrobbler already using it. */
export async function existingOrNewPin(api = call) {
  const agentNo = getAgentNo()
  const found = await api('getWebhookPin', { agentNo })
  if (found.success || found.error !== 'no_pin') return found
  const made = await api('generateScrobblePin', { agentNo })
  return made.success ? { ...made, created: true } : made
}

function pinSetup(account, { onUse, onSave, onPin }) {
  const wrap = el('div', 'pin-setup')
  const label = account.hasPin ? 'Show my PIN' : 'Create my PIN'
  const btn = el('button', 'btn btn-ghost', label)
  btn.type = 'button'
  btn.onclick = async () => {
    onUse()
    btn.disabled = true
    btn.textContent = 'ONE MOMENT…'
    const res = await existingOrNewPin().catch(() => ({ success: false }))
    if (!res.success) {
      btn.disabled = false
      btn.textContent = label
      toast("Couldn't get your PIN. Try again.")
      return
    }
    account.hasPin = true
    const done = el('button', 'btn btn-primary', 'Save and finish')
    done.type = 'button'
    done.onclick = () => { onUse(); onSave() }
    wrap.replaceChildren(...pinSteps(res.pin), done)
    if (res.created) onPin?.()
  }
  wrap.appendChild(btn)
  // The full PIN sheet (a new PIN, setup help, phone tips) lives here now,
  // not as its own Settings row.
  const manage = el('button', 'pin-manage', 'Manage PIN: new PIN and setup help')
  manage.type = 'button'
  manage.onclick = () => showOverlay(pinSheet(account, onPin))
  wrap.appendChild(manage)
  return wrap
}

function pinSteps(pin) {
  const apps = [
    ['Pano Scrobbler', 'Android app', [
      ['In Pano Scrobbler, open Settings and add an account: “ListenBrainz-like instance” (or “Custom ListenBrainz”).'],
      ['Paste this as the API URL.', copyRow('API URL', API_URL)],
      ['Paste your PIN as the token.'],
      ['Come back here and tap Save and finish.'],
    ]],
    ['Web Scrobbler', 'Browser extension', [
      ['In the Web Scrobbler extension, open Settings, then Accounts.'],
      ['Turn on Webhook and paste this link. Your PIN is already in it.', copyRow('Webhook URL', `${API_URL}?pin=${encodeURIComponent(pin)}`)],
      ['Come back here and tap Save and finish.'],
    ]],
  ]
  const tabs = el('div', 'pin-apps')
  const list = el('ol', 'pin-steps')
  const pick = (i) => {
    ;[...tabs.children].forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)))
    list.replaceChildren(...apps[i][2].map(([text, row]) => {
      const li = el('li', '', esc(text))
      if (row) li.appendChild(row)
      return li
    }))
  }
  apps.forEach(([name, sub], i) => {
    const b = el('button', '', `<b>${esc(name)}</b><small>${esc(sub)}</small>`)
    b.type = 'button'
    b.onclick = () => pick(i)
    tabs.appendChild(b)
  })
  pick(/Android/i.test(navigator.userAgent) ? 0 : 1)
  return [
    copyRow('Your PIN', pin),
    el('p', 'pin-hint', 'Keep it private. You can see it again any time in Settings → Stream source.'),
    el('p', 'pin-q', 'Which app do you use?'),
    tabs, list,
  ]
}

/* ── Scrobbler PIN ────────────────────────────────────────────────────── */

export function pinSheet(account, onChanged) {
  const sheet = el('div', 'sheet set-sheet')
  sheet.append(
    el('div', 'eyebrow', 'SCROBBLER PIN'),
    el('h3', '', 'Your private connection key'),
    el('p', 'muted', 'Paste these into Web Scrobbler or Pano Scrobbler and your plays arrive here directly. Treat the PIN like a password — anyone who has it can log streams as you.'),
  )

  const box = el('div', 'pin-box')
  sheet.appendChild(box)

  const paint = (pin) => {
    box.innerHTML = ''
    if (!pin) {
      box.appendChild(el('div', 'muted', account.hasPin
        ? 'A PIN exists on this account. Reveal it to set up a new device.'
        : 'No PIN yet. Generate one to use a scrobbler app.'))
      return
    }
    box.append(
      copyRow('Webhook URL', `${API_URL}?pin=${encodeURIComponent(pin)}`),
      copyRow('ListenBrainz-style URL', API_URL),
      copyRow('API token', pin),
    )
    box.appendChild(el('div', 'dim', 'Web Scrobbler: use the Webhook URL. Pano Scrobbler: use the ListenBrainz-style URL plus the API token.'))
  }
  paint(null)

  const howTo = el('button', 'btn btn-ghost', "How do I set this up?")
  howTo.onclick = () => showOverlay(webScrobblerGuideSheet())
  sheet.appendChild(howTo)

  const onPhone = el('a', 'btn btn-ghost', 'On your phone? Use Firefox →')
  onPhone.href = 'scrobbler-mobile.html'
  sheet.appendChild(onPhone)

  const reveal = el('button', 'btn btn-ghost', account.hasPin ? 'Reveal my PIN' : 'No PIN yet')
  reveal.disabled = !account.hasPin
  reveal.onclick = async () => {
    reveal.disabled = true
    reveal.textContent = 'CHECKING…'
    const res = await call('getWebhookPin', { agentNo: getAgentNo() })
    reveal.textContent = 'Reveal my PIN'
    reveal.disabled = false
    if (!res.success) { toast(res.error === 'no_pin' ? 'No PIN yet — generate one.' : res.error); return }
    paint(res.pin)
    reveal.hidden = true
  }

  const gen = el('button', 'btn btn-primary', account.hasPin ? 'Generate a new PIN' : 'Generate my PIN')
  gen.onclick = async () => {
    // Regenerating invalidates the old one, so say so before doing it rather
    // than after someone's scrobbler quietly stops working.
    if (account.hasPin && !confirm('A new PIN replaces the old one. Any device still using the old PIN stops sending streams. Continue?')) return
    gen.disabled = true
    gen.textContent = 'GENERATING…'
    const res = await call('generateScrobblePin', { agentNo: getAgentNo() })
    gen.disabled = false
    gen.textContent = 'Generate a new PIN'
    if (!res.success) { toast(res.error || "Couldn't generate a PIN"); return }
    account.hasPin = true
    reveal.hidden = true
    paint(res.pin)
    toast('New PIN ready')
    onChanged?.()
  }

  sheet.append(reveal, gen)
  const close = el('button', 'btn btn-ghost', 'Done')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

/** Web Scrobbler is a browser extension, not a service with its own
 *  account — the PIN sheet gives the URL to paste in, but never walked
 *  through where that paste actually goes. Same numbered-step look as the
 *  Agent Manual's quick-start (.am-step), so a setup walkthrough reads the
 *  same way the core-loop one already does. */
function webScrobblerGuideSheet() {
  const sheet = el('div', 'sheet set-sheet')
  sheet.append(
    el('div', 'eyebrow', '🧩 WEB SCROBBLER SETUP'),
    el('h3', '', 'Connect the extension'),
    el('p', 'muted', 'Generate your PIN first (previous screen) — you\'ll need the Webhook URL it gives you.'),
  )

  const steps = [
    ['1', 'Install the extension', 'Get Web Scrobbler from the Chrome Web Store or Firefox Add-ons for whichever browser you actually stream from.'],
    ['2', 'Open its settings', 'Click the Web Scrobbler icon in your browser toolbar, then the gear icon to open its Options page.'],
    ['3', 'Go to Accounts', 'In Options, open the "Accounts" tab — it lists every service Web Scrobbler can send plays to.'],
    ['4', 'Turn on Webhook', 'Find "Webhook" in that list and enable it. A field appears asking for a webhook URL.'],
    ['5', 'Paste your Webhook URL', 'Paste the Webhook URL from your PIN screen here (not the ListenBrainz-style URL — that one\'s for Pano Scrobbler instead) and save.'],
    ['6', 'Just play music', 'Web Scrobbler already recognizes Spotify Web Player, YouTube Music, and most other web players — no per-site setup needed. Streams start arriving automatically.'],
  ]
  const list = el('section', 'am-section am-quick')
  for (const [number, title, body] of steps) {
    list.appendChild(el('div', 'am-step', `
      <span class="am-step-number">${number}</span>
      <span><b>${esc(title)}</b><small>${esc(body)}</small></span>
    `))
  }
  sheet.appendChild(list)

  sheet.appendChild(el('p', 'muted', 'Not seeing streams come through? Use "Stream check" on the Settings screen — it shows exactly what the network just heard from you.'))

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)
  return sheet
}

function copyRow(label, value) {
  const row = el('div', 'copy-row')
  row.innerHTML = `<span class="cr-label">${esc(label)}</span><code class="cr-val">${esc(value)}</code>`
  const btn = el('button', 'cr-btn', 'Copy')
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(value)
      btn.textContent = 'Copied'
      setTimeout(() => { btn.textContent = 'Copy' }, 1600)
    } catch {
      toast('Copy failed — long-press to select it')
    }
  }
  row.appendChild(btn)
  return row
}

/* ── Uplink check (BOTZ, in game) ─────────────────────────────────────── */

/** getSignalLog has been built, routed and unreachable — nothing in the
 *  client ever called it. It belongs exactly here: the honest answer to "is
 *  my uplink actually working?" is the list of what the network just heard. */
export function signalLogSheet() {
  const sheet = el('div', 'sheet set-sheet')
  sheet.append(
    el('div', 'eyebrow', 'STREAM CHECK'),
    el('h3', '', 'What the network is hearing'),
  )
  const body = el('div', 'sig-body', '<p class="muted">Listening…</p>')
  sheet.appendChild(body)

  const close = el('button', 'btn btn-ghost', 'Close')
  close.onclick = hideOverlay
  sheet.appendChild(close)

  call('getSignalLog', { agentNo: getAgentNo() }).then((res) => {
    body.innerHTML = ''
    if (!res.success) {
      body.appendChild(el('p', 'muted', esc(res.error || "Couldn't reach your stream source")))
      return
    }
    const t = res.totals || {}
    body.appendChild(el('div', 'sig-totals', `
      <span><b>${t.counted24h ?? 0}</b> counted</span>
      <span><b>${t.streams24h ?? 0}</b> heard · last 24h</span>
    `))

    if (!res.streams?.length) {
      body.appendChild(el('p', 'muted', 'Nothing has come through in the last 24 hours. If you\'ve been streaming, your stream source is probably wrong — check it above.'))
      return
    }
    if (res.nowPlaying) {
      body.appendChild(el('div', 'sig-now', `
        <span class="sig-dot"></span>
        <span class="sig-now-t">${esc(res.nowPlaying.track)}</span>
        <span class="sig-now-a">${esc(res.nowPlaying.artist || '')}</span>
      `))
    }
    const list = el('div', 'sig-list')
    for (const s of res.streams.slice(0, 25)) {
      // One classification, used for both the row state and the label. This
      // used to read `s.counted`, which getSignalLog does not send — so
      // every row went to the "skip" branch and printed "not BTS", directly
      // contradicting the counted total rendered above it. See
      // signal-log-ui.js.
      const flag = streamFlag(s)
      list.appendChild(el('div', 'sig-row' + (flag.counted ? '' : ' skip'), `
        <span class="sig-track">${esc(s.track)}</span>
        <span class="sig-artist">${esc(s.artist || '—')}</span>
        <span class="sig-flag">${esc(flag.label)}</span>
      `))
    }
    body.appendChild(list)
  })

  return sheet
}

export function openStreamSource(account, onSaved, onPin) { showOverlay(streamSourceSheet(account, onSaved, onPin)) }
export function openPin(account, onChanged) { showOverlay(pinSheet(account, onChanged)) }
export function openSignalLog() { showOverlay(signalLogSheet()) }
/** Moon Station is a screen now, not a sheet. Kept as a named export so the
 *  Settings row keeps its one-line call site; it navigates instead of
 *  stacking a modal over whatever is already open. */
export function openMoonStation() { goMoon() }
