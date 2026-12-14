// LOVE IS BLIND? — Command Panel section (admin.html, admin key only).
// Phase 1: who joined which side, invites (with reject / restore), GDA
// opt-ins, event settings and the audit log. Moderation, streaming checks
// and result approval arrive with Phases 2 and 3.
import { PLAYLIST_PLATFORMS, LIB_TEAMS, teamById } from '../supabase/functions/op-reconnect/lib/love-is-blind-rules.js'
import { agentRef } from './admin-v2-rules.js'

const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]))
const istInput = (iso) => (iso ? new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(0, 16) : '')
const fromIst = (v) => (v ? new Date(`${v}:00+05:30`).toISOString() : null)
const when = (iso) => {
  if (!iso) return '—'
  try { return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' IST' } catch { return iso }
}
const teamName = (id) => LIB_TEAMS.find((t) => t.id === id)?.label || '—'
const BUSY_CODE = 5 // sign-ups on one code worth a second look

export function mountLibAdmin(root, call) {
  let data = null
  let filter = ''

  async function load() {
    root.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading…</div>'
    const r = await call('adminLibOverview')
    if (!r?.success) { root.innerHTML = `<div class="adm-empty">Couldn’t load: ${esc(r?.error || 'error')}</div>`; return }
    data = r
    paint()
  }

  function paint() {
    const d = data
    const c = d.config
    const inv = d.invites
    const status = (s) => inv.filter((i) => i.status === s).length
    const members = d.members.filter((m) => !filter || `${m.codename} ${m.agentNo} ${m.choeaedol || ''}`.toLowerCase().includes(filter.toLowerCase()))
    root.innerHTML = `
      <div class="adm-cols">
        <section class="adm-card">
          <div class="adm-card-head"><h3>Teams</h3><span class="adm-badge is-active">${esc(d.phase)}</span></div>
          <div class="adm-kv">
            <div><span class="k">${LIB_TEAMS[0].mark} ${LIB_TEAMS[0].short}</span><span class="v">${d.counts.love}</span></div>
            <div><span class="k">${LIB_TEAMS[1].mark} ${LIB_TEAMS[1].short}</span><span class="v">${d.counts.people}</span></div>
            <div><span class="k">Opened the chooser, no side yet</span><span class="v">${d.counts.undecided}</span></div>
            <div><span class="k">GDA usernames (shown / total)</span><span class="v">${d.gdaPublic} / ${d.gdaTotal}</span></div>
          </div>
        </section>
        <section class="adm-card">
          <div class="adm-card-head"><h3>Invites</h3></div>
          <div class="adm-kv">
            <div><span class="k">Attributed</span><span class="v">${inv.length}</span></div>
            <div><span class="k">Waiting for plays</span><span class="v">${status('pending')}</span></div>
            <div><span class="k">Qualified</span><span class="v">${status('qualified')}</span></div>
            <div><span class="k">Rejected</span><span class="v">${status('rejected')}</span></div>
          </div>
          <p class="adm-note">Checked every 5 minutes from release: 5 valid event streams incl. 1 Love Is Blind. +1 team point each, no limit. "flagged" = held for review, not counted yet: same streams as the inviter or another invite from the link, the same email inbox (+tags / Gmail dots), an almost identical username, or a burst of sign-ups on one link. Clear it if it's a real friend (it then counts on the next 5-minute run), or reject it.</p>
        </section>
        <section class="adm-card">
          <div class="adm-card-head"><h3>Results</h3></div>
          <div data-results><div class="adm-empty"><span class="adm-spin"></span>Checking…</div></div>
        </section>
      </div>
      <div data-live></div>

      <section class="adm-card">
        <div class="adm-card-head"><h3>Event settings</h3></div>
        <p class="adm-note">Times are IST. Changes apply to every agent within a minute and are logged.</p>
        <div class="adm-grid2">
          <label class="adm-field"><span>Event on</span><span><input type="checkbox" data-k="enabled"${c.enabled ? ' checked' : ''}> Shown to agents (off = hidden everywhere)</span></label>
          <label class="adm-field"><span>City popup</span><span><input type="checkbox" data-k="popup"${c.popup ? ' checked' : ''}> Ask agents without a side once a day</span></label>
          <label class="adm-field"><span>Song release</span><input class="ob-input" type="datetime-local" data-k="releaseAt" value="${istInput(c.releaseAt)}"></label>
          <label class="adm-field"><span>Tracking ends</span><input class="ob-input" type="datetime-local" data-k="trackingEndsAt" value="${istInput(c.trackingEndsAt)}"></label>
        </div>
        ${c.rounds.map((r, i) => `
          <div class="adm-grid2">
            <label class="adm-field"><span>Round ${r.n} opens</span><input class="ob-input" type="datetime-local" data-round="${i}" data-rk="opensAt" value="${istInput(r.opensAt)}"></label>
            <label class="adm-field"><span>Minutes</span><input class="ob-input" type="number" min="3" max="60" data-round="${i}" data-rk="minutes" value="${r.minutes}"></label>
          </div>
          <label class="adm-field"><span>Round ${r.n} question</span><textarea class="ob-input" rows="2" data-round="${i}" data-rk="question">${esc(r.question)}</textarea></label>`).join('')}
        <div class="adm-grid2">
          <label class="adm-field"><span>Min. arguers to win a round</span><input class="ob-input" type="number" min="1" data-k="minParticipantsToWin" value="${c.minParticipantsToWin}"></label>
          <label class="adm-field"><span>Live debate room</span><span><input type="checkbox" data-k="debateEnabled"${c.debateEnabled ? ' checked' : ''}> On (rooms still open only at the round times)</span></label>
          <label class="adm-field"><span>Forbidden words</span><span><input type="checkbox" data-k="forbiddenWords"${c.forbiddenWords ? ' checked' : ''}> On (−1 debate point per use, max 3 per agent per round)</span></label>
          <label class="adm-field"><span>Venue stages (passes needed)</span><input class="ob-input" data-venue-stages value="${esc((c.venueStages || []).join(', '))}" placeholder="25, 100, 250, 500"><small>Lights on · Warming up · Filling up · Packed. Four numbers, going up.</small></label>
          <label class="adm-field"><span>Word picks open (minutes before each round)</span><input class="ob-input" type="number" min="5" max="120" data-k="wordPickMinutes" value="${c.wordPickMinutes}"></label>
        </div>
        <label class="adm-field"><span>Jungkook photos agents can pick for their pass (optional)</span>
          <textarea class="ob-input" rows="4" data-media="photos" placeholder="https://…/photo.jpg | credit">${esc((c.photos || []).map((p) => `${p.url}${p.credit ? ` | ${p.credit}` : ''}`).join('\n'))}</textarea>
          <small>One image link per line (https), up to 12. Only add photos HT may share. Agents can also upload their own; uploads stay on their phone.</small></label>
        ${PLAYLIST_PLATFORMS.map((pf) => `<label class="adm-field"><span>Playlist Corner · ${esc(pf.label)}</span>
          <textarea class="ob-input" rows="3" data-media="playlists-${pf.id}" placeholder="Playlist name | https://${pf.id === 'apple' ? 'music.apple.com' : 'open.spotify.com'}/…">${esc((c.playlists || []).filter((p) => p.platform === pf.id).map((p) => `${p.title} | ${p.url}`).join('\n'))}</textarea>
          <small>One per line: name | https link. Delete a line to remove it. None = “Coming soon”.</small></label>`).join('')}
        <div class="adm-field"><span>Colours</span><small>Black / ivory / grey with a lilac accent (from your references). Change these if an official cover or teaser sets a different look.</small></div>
        <div class="adm-grid2">${[['bg', 'Background'], ['surface', 'Cards'], ['ink', 'Text'], ['muted', 'Quiet text'], ['accent', 'Buttons / highlights'], ['love', `${LIB_TEAMS[0].mark} ${LIB_TEAMS[0].short} team`], ['people', '🙈 People Are Blind in Love team']].map(([k, label]) => `
          <label class="adm-field"><span>${label}</span><input class="ob-input" type="color" data-theme="${k}" value="${esc(c.theme[k])}" style="height:44px;padding:4px"></label>`).join('')}</div>
        <button class="btn btn-primary btn-block adm-mutate-btn" type="button" data-act="save">Save settings</button>
        <div class="adm-out" data-out="save"></div>
      </section>

      <section class="adm-card">
        <div class="adm-card-head"><h3>Playlist Corner playlists</h3></div>
        <p class="adm-note" style="margin-top:0">Yours (from the boxes above) and the ones playlist makers add from the venue (live straight away, no limit). <b>Pin in GCs</b> pins one to the top of both Team GCs (3 pins per side; unpin in Team chats). Remove takes a maker’s playlist down.</p>
        <div data-mpl><div class="adm-empty">Loading…</div></div>
      </section>

      <section class="adm-card">
        <div class="adm-card-head"><h3>Invites</h3></div>
        ${inv.length ? `<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>New agent</th><th>Invited by</th><th>Status</th><th style="width:118px"></th></tr></thead><tbody>${inv.map((i) => `
          <tr><td>${esc(i.inviteeName)}<br><small>${esc(i.invitee)} · ${esc(when(i.at))}</small></td>
            <td>${esc(i.inviterName)}<br><small>${esc(i.inviter)} · ${esc(i.code)}${i.inviterTotal >= BUSY_CODE ? ` · <b style="color:#e9bd6b">${i.inviterTotal} sign-ups</b>` : ''}</small></td>
            <td><span class="adm-badge ${i.status === 'qualified' ? 'is-done' : i.status === 'rejected' ? 'is-bad' : 'is-wait'}">${esc(i.status)}</span>${i.note ? `<br><small>${esc(i.note)}</small>` : ''}</td>
            <td>${i.status === 'rejected' ? `<button class="adm-chip" type="button" data-inv="${esc(i.invitee)}" data-a="restore">Restore</button>` : i.status === 'flagged' ? `<button class="adm-chip" type="button" data-inv="${esc(i.invitee)}" data-a="restore">Clear</button> <button class="adm-chip" type="button" data-inv="${esc(i.invitee)}" data-a="reject">Reject</button>` : `<button class="adm-chip" type="button" data-inv="${esc(i.invitee)}" data-a="reject">Reject</button>`}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="adm-empty">No invites yet.</div>'}
      </section>

      <section class="adm-card">
        <div class="adm-card-head"><h3>Agents on a side (${d.members.length})</h3></div>
        <input class="ob-input" type="search" placeholder="Search codename, agent number or CHOEAEDOL" data-act="filter" value="${esc(filter)}" style="margin-bottom:10px;width:100%">
        <div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Agent</th><th>Side</th><th>Chosen</th><th>CHOEAEDOL</th></tr></thead><tbody>${members.slice(0, 300).map((m) => `
          <tr><td>${agentRef(m.agentNo, m.codename, { id: false })}<br><small>${agentRef(m.agentNo, null)}</small></td><td>${esc(teamName(m.team))}</td><td>${esc(when(m.chosenAt))}<br><small>${m.attempts} tr${m.attempts === 1 ? 'y' : 'ies'}</small></td>
          <td>${m.choeaedol ? `${esc(m.choeaedol)}<br><small>${m.choeaedolPublic ? 'shown' : 'private'}</small>` : '—'}</td></tr>`).join('') || '<tr><td colspan="4">No one yet.</td></tr>'}</tbody></table></div>
      </section>

      <section class="adm-card">
        <div class="adm-card-head"><h3>Audit log</h3></div>
        <div class="adm-list">${d.audit.length ? d.audit.map((a) => `<div class="adm-row"><span>${esc(when(a.at))} · <b>${esc(a.action)}</b> · ${esc(a.actor)}</span><small>${esc(JSON.stringify(a.detail))}</small></div>`).join('') : '<div class="adm-empty">Nothing logged yet.</div>'}</div>
      </section>`
    wire()
  }

  function readPatch() {
    const patch = { rounds: data.config.rounds.map((r) => ({ ...r })) }
    for (const elx of root.querySelectorAll('[data-k]')) {
      if (elx.disabled) continue
      const k = elx.dataset.k
      let v = elx.value
      if (k === 'enabled' || k === 'popup' || k === 'debateEnabled' || k === 'forbiddenWords') v = elx.checked
      else if (k === 'releaseAt' || k === 'trackingEndsAt') v = fromIst(v)
      else v = Number(v)
      if (k.includes('.')) { const [a, b] = k.split('.'); patch[a][b] = v } else patch[k] = v
    }
    const media = (k) => root.querySelector(`[data-media="${k}"]`)
    patch.photos = media('photos').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l, i) => { const [url, credit] = l.split('|').map((x) => x.trim()); return { id: `p${i + 1}`, url, credit: credit || '' } })
    const vs = root.querySelector('[data-venue-stages]')
    if (vs) patch.venueStages = vs.value.split(/[^0-9]+/).filter(Boolean).map(Number)
    patch.playlists = PLAYLIST_PLATFORMS.flatMap((pf) => media(`playlists-${pf.id}`).value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.lastIndexOf('|'); return i < 0 ? { platform: pf.id, title: '', url: l } : { platform: pf.id, title: l.slice(0, i).trim(), url: l.slice(i + 1).trim() } }))
    patch.theme = { ...data.config.theme }
    for (const elx of root.querySelectorAll('[data-theme]')) patch.theme[elx.dataset.theme] = elx.value
    for (const elx of root.querySelectorAll('[data-round]')) {
      const r = patch.rounds[Number(elx.dataset.round)]
      const k = elx.dataset.rk
      r[k] = k === 'opensAt' ? fromIst(elx.value) : k === 'minutes' ? Number(elx.value) : elx.value
    }
    return patch
  }

  function wire() {
    paintMakerPlaylists()
    root.querySelector('[data-act="save"]').onclick = async (e) => {
      const out = root.querySelector('[data-out="save"]')
      if (!confirm('Save IS LOVE BLIND? settings for every agent?')) return
      e.target.disabled = true
      const r = await call('adminLibConfig', { patch: readPatch() })
      e.target.disabled = false
      out.textContent = r?.success ? 'Saved.' : `Not saved: ${r?.error || 'error'}`
      if (r?.success) loadAll()
    }
    const f = root.querySelector('[data-act="filter"]')
    f.oninput = () => { filter = f.value; const pos = f.selectionStart; paint(); const g = root.querySelector('[data-act="filter"]'); g.focus(); g.setSelectionRange(pos, pos) }
    for (const b of root.querySelectorAll('[data-inv]')) {
      b.onclick = async () => {
        const action = b.dataset.a
        const note = action === 'reject' ? prompt('Why reject this invite? (shown only here)', 'Looks like the same person / same streams') : ''
        if (action === 'reject' && note === null) return
        b.disabled = true
        const r = await call('adminLibInvite', { invitee: b.dataset.inv, op: action, note })
        if (!r?.success) { alert(`Couldn’t ${action}: ${r?.error || 'error'}`); b.disabled = false; return }
        loadAll()
      }
    }
  }

  // ── Phase 2: debate room + streaming check ──────────────────────────
  let liveRound = 1
  /** Maker playlists (admin list with agent numbers): remove any. */
  let pinnable = []
  async function paintMakerPlaylists() {
    const box = root.querySelector('[data-mpl]')
    if (!box) return
    const r = await call('adminLibPlaylists')
    if (!r?.success) { box.innerHTML = `<div class="adm-empty">Couldn’t load: ${esc(r?.error || 'error')}</div>`; return }
    const pf = (p) => (p.platform === 'apple' ? 'Apple Music' : 'Spotify')
    const ht = (data?.config?.playlists || []).map((p) => ({ ...p, who: `HT team · ${pf(p)}` }))
    const mk = (r.playlists || []).map((p) => ({ ...p, who: `${p.by} · ${p.agentNo} · ${pf(p)} · ${when(p.at)}` }))
    const list = [...mk, ...ht]
    pinnable = list
    box.innerHTML = list.length ? `<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Playlist</th><th style="width:170px"></th></tr></thead><tbody>${list.map((p, i) => `
      <tr><td><small>${esc(p.who)}</small><br><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a></td>
        <td><button class="adm-chip" type="button" data-mplpin="${i}">Pin in GCs</button>${p.id ? ` <button class="adm-chip" type="button" data-mplrm="${Number(p.id)}">Remove</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="adm-empty">No playlists yet.</div>'
    for (const b of box.querySelectorAll('[data-mplpin]')) b.onclick = async () => {
      const p = pinnable[Number(b.dataset.mplpin)]
      if (!p || !confirm(`Pin “${p.title}” to the top of both Team GCs?`)) return
      b.disabled = true
      const body = `${p.title} ${p.url}`.slice(0, 300)
      const out = []
      for (const t of LIB_TEAMS) {
        const x = await call('adminLibRoom', { pinTeam: t.id, pin: body })
        out.push(`${t.mark} ${x?.success ? 'pinned' : x?.error === 'pin_limit' ? 'full (3 pins) — unpin one in Team chats' : `failed (${x?.error || 'error'})`}`)
      }
      alert(out.join(' · '))
      b.disabled = false
      paintLive()
    }
    for (const b of box.querySelectorAll('[data-mplrm]')) b.onclick = async () => {
      if (!confirm('Remove this playlist from the Playlist Corner?')) return
      b.disabled = true
      const x = await call('adminLibRemovePlaylist', { id: Number(b.dataset.mplrm) })
      if (!x?.success) alert(`Couldn’t remove: ${x?.error || 'error'}`)
      paintMakerPlaylists()
    }
  }

  let teamRoom = 'love' // Team chats card: which side's private room

  /** Team chats: each side's private room, its pinned message, a pause
   *  separate from the debate's, and the same remove / restore / mute. */
  function teamChatHtml(tc) {
    if (!tc?.success) return `<section class="adm-card"><div class="adm-card-head"><h3>Team chats</h3></div><div class="adm-empty">Couldn’t load: ${esc(tc?.error || 'error')}</div></section>`
    const mark = teamRoom === 'love' ? '♡' : '🙈'
    const pins = tc.pins || (tc.pin ? [tc.pin] : [])
    const pinnedIds = new Set(pins.map((p) => p.messageId).filter(Boolean))
    const full = pins.length >= (tc.pinLimit || 3)
    return `<section class="adm-card">
        <div class="adm-card-head"><h3>Team chats</h3><span class="adm-badge ${tc.paused ? 'is-bad' : 'is-active'}">${tc.paused ? 'paused' : 'open'}</span></div>
        <div class="adm-chips">${LIB_TEAMS.map((t) => `<button class="adm-chip${t.id === teamRoom ? ' is-active' : ''}" type="button" data-troom="${t.id}">${esc(t.mark)} ${esc(t.short)}</button>`).join('')}
          <button class="adm-chip" type="button" data-tpause="${tc.paused ? 'resume' : 'pause'}">${tc.paused ? 'Resume team chats' : 'Pause team chats'}</button></div>
        ${pinsHtml(tc, mark)}
        <div class="adm-table-wrap" style="margin-top:10px"><table class="adm-table"><thead><tr><th>Message</th><th style="width:120px"></th></tr></thead><tbody>${(tc.messages || []).map((m) => `
          <tr><td><small>${agentRef(m.agentNo, m.codename)} · ${mark} · ${esc(when(m.at))}${m.reports ? ` · <b style="color:#ff8095">${m.reports} report${m.reports > 1 ? 's' : ''} (${esc(m.reasons.join(', '))})</b>` : ''}</small><br>${m.status !== 'visible' ? `<s>${esc(m.body)}</s> <span class="adm-badge is-bad">${esc(m.status)}</span>` : esc(m.body)}</td>
            <td>${m.status === 'visible' ? `${pinnedIds.has(m.id) ? '<span class="adm-badge is-active">pinned</span>' : `<button class="adm-chip" type="button" data-tpinmsg="${m.id}"${full ? ' disabled title="Unpin one first"' : ''}>Pin</button>`}
              <button class="adm-chip" type="button" data-tmod="remove" data-id="${m.id}">Remove</button>` : `<button class="adm-chip" type="button" data-tmod="restore" data-id="${m.id}">Restore</button>`}
              <button class="adm-chip" type="button" data-mute="${esc(m.agentNo)}">Mute</button></td></tr>`).join('') || '<tr><td colspan="2">No messages in this team chat yet.</td></tr>'}</tbody></table></div>
        <p class="adm-note">Mutes apply to the debate room and both team chats.</p>
      </section>`
  }
  /** The side's pins (newest first, shown on top of its Team GC): unpin
   *  each; add a typed one. A chat message is pinned from its row below. */
  function pinsHtml(tc, mark) {
    const pins = tc.pins || (tc.pin ? [tc.pin] : [])
    const limit = tc.pinLimit || 3
    const full = pins.length >= limit
    return `<div style="margin-top:10px"><p class="adm-note" style="margin:0 0 6px">Pinned in ${mark} (${pins.length}/${limit}, only this side sees them; Spotify and Apple Music links are tappable)</p>
        ${pins.length ? `<div class="adm-table-wrap"><table class="adm-table"><tbody>${pins.map((p) => `<tr><td><small>${p.by ? `Message by ${esc(p.by)}` : 'Announcement'} · ${esc(when(p.at))}</small><br>${esc(p.body)}</td>
          <td style="width:90px"><button class="adm-chip" type="button" data-tunpin="${esc(p.id || '')}">Unpin</button></td></tr>`).join('')}</tbody></table></div>` : ''}
        <label class="adm-field" style="margin-top:8px"><span>${full ? `Pin limit reached (${limit}). Unpin one to add another.` : 'Add an announcement or playlist link (max 300 characters)'}</span><textarea class="ob-input" rows="2" maxlength="300" data-tpin${full ? ' disabled' : ''}></textarea></label>
        <div class="adm-chips"><button class="adm-chip" type="button" data-tpinsave${full ? ' disabled' : ''}>Pin to top</button></div>
      </div>`
  }
  /** Forbidden words for the selected round: suggestions per side, the
   *  word each side can't say, and a veto before the round opens. */
  const neg = (n) => (n ? `−${n}` : '0')
  function wordsHtml(w) {
    if (!w) return ''
    if (!w.enabled) return '<p class="adm-note">Forbidden words are off.</p>'
    const list = (team) => (w.suggested[team] || []).map((x, i) => `<span class="adm-chip${i === 0 ? ' is-active' : ''}">${esc(x.word)} · ${x.votes}${w.locked ? '' : ` <button type="button" class="adm-chip" data-veto="${esc(x.word)}" data-team="${team}" aria-label="Veto ${esc(x.word)}">✕</button>`}</span>`).join(' ') || '<small>no suggestions yet</small>'
    return `<div class="adm-kv" style="margin-top:10px">
        <div><span class="k">♡ can’t say</span><span class="v">${esc(w.banned.love || '—')}</span></div>
        <div><span class="k">🙈 can’t say</span><span class="v">${esc(w.banned.people || '—')}</span></div>
      </div>
      <p class="adm-note">Picks ${esc(when(w.from))} → ${esc(when(w.until))}${w.locked ? ' · <b>locked</b> (round started)' : ' · veto allowed until the round starts'}</p>
      <p class="adm-note">Suggested by ♡ (bans for 🙈): ${list('love')}</p>
      <p class="adm-note">Suggested by 🙈 (bans for ♡): ${list('people')}</p>
      ${w.vetoes?.length ? `<p class="adm-note">Vetoed: ${w.vetoes.map((v) => `${esc(v.word)} (${v.team === 'love' ? '♡' : '🙈'})`).join(', ')}</p>` : ''}`
  }

  async function paintLive() {
    const box = root.querySelector('[data-live]')
    if (!box) return
    box.innerHTML = '<div class="adm-empty"><span class="adm-spin"></span>Loading debate and streaming…</div>'
    const [chat, st, tc] = await Promise.all([call('adminLibChat', { round: liveRound }), call('adminLibStreaming'), call('adminLibChat', { room: `team-${teamRoom}` })])
    const p = chat?.participation
    const sum = st?.summary
    const closed = (chat?.room?.closedRounds || []).includes(liveRound)
    box.innerHTML = `
      <section class="adm-card">
        <div class="adm-card-head"><h3>Debate room</h3><span class="adm-badge ${chat?.room?.paused ? 'is-bad' : 'is-active'}">${chat?.room?.paused ? 'paused' : esc(chat?.status || '—')}</span></div>
        <div class="adm-chips">${[1, 2, 3].map((n) => `<button class="adm-chip${n === liveRound ? ' is-active' : ''}" type="button" data-lr="${n}">Round ${n}</button>`).join('')}
          <button class="adm-chip" type="button" data-room="${chat?.room?.paused ? 'resume' : 'pause'}">${chat?.room?.paused ? 'Resume room' : 'Pause room'}</button>
          <button class="adm-chip" type="button" data-room="${closed ? 'reopen' : 'close'}">${closed ? 'Reopen round' : 'Close round now'}</button></div>
        ${p ? `<div class="adm-kv"><div><span class="k">♡ arguing / members</span><span class="v">${p.participants.love} / ${p.members.love} (${Math.round(p.rates.love * 100)}%)</span></div><div><span class="k">🙈 arguing / members</span><span class="v">${p.participants.people} / ${p.members.people} (${Math.round(p.rates.people * 100)}%)</span></div>
          <div><span class="k">💦 Splash penalties (♡ – 🙈)</span><span class="v">${neg(chat?.penalties?.love)} – ${neg(chat?.penalties?.people)}</span></div></div>` : ''}
        ${wordsHtml(chat?.words)}
        <div class="adm-table-wrap" style="margin-top:10px"><table class="adm-table"><thead><tr><th>Message</th><th style="width:120px"></th></tr></thead><tbody>${(chat?.messages || []).map((m) => `
          <tr><td><small>${agentRef(m.agentNo, m.codename)} · ${m.team === 'love' ? '♡' : '🙈'} · ${esc(when(m.at))}${m.qualifies ? ' · argument' : ''}${m.splash ? ` · <b>💦 splash${m.penalty ? ' −1' : ' (limit hit)'}</b>` : ''}${m.reports ? ` · <b style="color:#ff8095">${m.reports} report${m.reports > 1 ? 's' : ''} (${esc(m.reasons.join(', '))})</b>` : ''}</small><br>${m.status !== 'visible' ? `<s>${esc(m.body)}</s> <span class="adm-badge is-bad">${esc(m.status)}</span>` : esc(m.body)}</td>
            <td>${m.status === 'visible' ? `<button class="adm-chip" type="button" data-mod="remove" data-id="${m.id}">Remove</button>` : `<button class="adm-chip" type="button" data-mod="restore" data-id="${m.id}">Restore</button>`}
              <button class="adm-chip" type="button" data-mute="${esc(m.agentNo)}">Mute</button></td></tr>`).join('') || '<tr><td colspan="2">No messages in this round.</td></tr>'}</tbody></table></div>
        ${(chat?.muted || []).length ? `<p class="adm-note">Muted: ${chat.muted.map((x) => `${esc(x.agentNo)} until ${esc(when(x.until))} <button class="adm-chip" type="button" data-unmute="${esc(x.agentNo)}">Unmute</button>`).join(' ')}</p>` : ''}
      </section>
      ${teamChatHtml(tc)}
      <section class="adm-card">
        <div class="adm-card-head"><h3>Streaming check</h3><button class="adm-chip" type="button" data-act="tally">Count now</button></div>
        <div class="adm-kv">
          <div><span class="k">Last count</span><span class="v">${esc(when(st?.lastOkAt))}</span></div>
          <div><span class="k">Newest play seen</span><span class="v">${esc(when(st?.latestPlayAt))}</span></div>
          <div><span class="k">♡ streaming points (LIB streams × 3 + Rap Line sets)</span><span class="v">${sum?.teams ? `${sum.teams.love.points} (${sum.teams.love.lib} × 3 + ${sum.teams.love.sets ?? 0} sets · ${sum.teams.love.rapline} Rap Line streams)` : '—'}</span></div>
          <div><span class="k">🙈 streaming points (LIB streams × 3 + Rap Line sets)</span><span class="v">${sum?.teams ? `${sum.teams.people.points} (${sum.teams.people.lib} × 3 + ${sum.teams.people.sets ?? 0} sets · ${sum.teams.people.rapline} Rap Line streams)` : '—'}</span></div>
          <div><span class="k">Rows read / matched songs</span><span class="v">${sum?.stats ? `${sum.stats.rowsRead} / ${sum.stats.matched}` : '—'}</span></div>
          <div><span class="k">Copies removed / too-close removed</span><span class="v">${sum?.stats ? `${sum.stats.copiesRemoved} / ${sum.stats.tooCloseRemoved}` : '—'}</span></div>
        </div>
        ${st?.error ? `<p class="adm-note" style="color:#ff8095">Last error: ${esc(st.error)}</p>` : ''}
        ${(st?.top || []).length ? `<div class="adm-table-wrap" style="margin-top:10px"><table class="adm-table"><thead><tr><th>Agent</th><th>LIB</th><th>Rap streams</th><th>Sets</th><th>Pts</th></tr></thead><tbody>${st.top.map((t) => `<tr><td>${esc(t.codename)}<br><small>${esc(t.agentNo)} · ${t.team === 'love' ? '♡' : t.team === 'people' ? '🙈' : 'no side'}</small></td><td>${t.lib}</td><td>${t.rapline}</td><td>${t.sets ?? 0}</td><td>${t.points}</td></tr>`).join('')}</tbody></table></div>` : '<p class="adm-note">No event plays counted yet. Counting runs every 5 minutes from release.</p>'}
      </section>`
    for (const b of box.querySelectorAll('[data-lr]')) b.onclick = () => { liveRound = Number(b.dataset.lr); paintLive() }
    for (const b of box.querySelectorAll('[data-veto]')) b.onclick = async () => {
      const [team, word] = [b.dataset.team, b.dataset.veto]
      if (!confirm(`Rule out “${word}” (suggested by ${team === 'love' ? '♡' : '🙈'}) for Round ${liveRound}? Their next most-picked word takes its place.`)) return
      b.disabled = true
      const res = await call('adminLibVetoWord', { round: liveRound, team, word })
      if (!res?.success) alert(res?.error === 'round_started' ? 'The round has started: its words are locked.' : `Couldn’t veto: ${res?.error || 'error'}`)
      paintLive()
    }
    for (const b of box.querySelectorAll('[data-room]')) b.onclick = async () => {
      const a = b.dataset.room
      const params = a === 'pause' ? { paused: true } : a === 'resume' ? { paused: false } : a === 'close' ? { closeRound: liveRound } : { reopenRound: liveRound }
      if ((a === 'pause' || a === 'close') && !confirm(a === 'pause' ? 'Pause the debate room for everyone?' : `Close Round ${liveRound} now? Messages stay readable.`)) return
      await call('adminLibRoom', params)
      paintLive()
    }
    for (const b of box.querySelectorAll('[data-mod]')) b.onclick = async () => { b.disabled = true; await call('adminLibModerate', { messageId: Number(b.dataset.id), op: b.dataset.mod }); paintLive() }
    // Team chats
    for (const b of box.querySelectorAll('[data-troom]')) b.onclick = () => { teamRoom = b.dataset.troom; paintLive() }
    for (const b of box.querySelectorAll('[data-tmod]')) b.onclick = async () => { b.disabled = true; await call('adminLibModerate', { room: 'team', messageId: Number(b.dataset.id), op: b.dataset.tmod }); paintLive() }
    const tp = box.querySelector('[data-tpause]')
    if (tp) tp.onclick = async () => {
      const pause = tp.dataset.tpause === 'pause'
      if (pause && !confirm('Pause both team chats? The debate room is not affected.')) return
      await call('adminLibRoom', { teamPaused: pause })
      paintLive()
    }
    const PIN_ERRORS = { pin_limit: 'This side already has the most pins. Unpin one first.', already_pinned: 'That message is already pinned.', not_found: 'That message isn’t visible in this team chat.' }
    const pinCall = async (b, params) => {
      b.disabled = true
      const r = await call('adminLibRoom', { pinTeam: teamRoom, ...params })
      if (!r?.success) alert(`Couldn’t update the pins: ${PIN_ERRORS[r?.error] || r?.error || 'error'}`)
      paintLive()
    }
    const pinSave = box.querySelector('[data-tpinsave]')
    if (pinSave) pinSave.onclick = () => {
      const body = box.querySelector('[data-tpin]').value.trim()
      if (body) pinCall(pinSave, { pin: body })
    }
    for (const b of box.querySelectorAll('[data-tunpin]')) b.onclick = () => pinCall(b, { unpin: b.dataset.tunpin })
    for (const b of box.querySelectorAll('[data-tpinmsg]')) b.onclick = () => pinCall(b, { pinMessage: Number(b.dataset.tpinmsg) })
    for (const b of box.querySelectorAll('[data-mute]')) b.onclick = async () => {
      const m = prompt(`Mute ${b.dataset.mute} for how long? 15, 60, 1440 (minutes) or "event"`, '60')
      if (m === null) return
      const r = await call('adminLibMute', { agentNo: b.dataset.mute, minutes: m.trim() })
      if (!r?.success) alert(`Couldn’t mute: ${r?.error || 'error'}`)
      paintLive()
    }
    for (const b of box.querySelectorAll('[data-unmute]')) b.onclick = async () => { await call('adminLibMute', { agentNo: b.dataset.unmute, minutes: '0' }); paintLive() }
    const t = box.querySelector('[data-act="tally"]')
    if (t) t.onclick = async () => { t.disabled = true; t.textContent = 'Counting…'; const r = await call('adminLibRunTally'); if (!r?.success) alert(`Count failed: ${r?.message || r?.error || 'error'}`); paintLive() }
  }

  // ── Phase 3: results ───────────────────────────────────────────────
  async function paintResults() {
    const box = root.querySelector('[data-results]')
    if (!box) return
    const r = await call('adminLibResults')
    if (!r?.success) { box.innerHTML = `<div class="adm-empty">Couldn’t load: ${esc(r?.error || 'error')}</div>`; return }
    const p = r.preview
    const t = p.scores.total
    const win = p.winner === 'tie' ? 'Tie' : `${teamById(p.winner).mark} ${teamById(p.winner).short}`
    box.innerHTML = `
      ${r.approved ? `<p class="adm-note"><b>Announced</b> ${esc(when(r.approved.approved_at))}: ${esc(r.approved.winner === 'tie' ? 'Tie' : teamById(r.approved.winner).short)} · ${r.approved.scores.total.love} – ${r.approved.scores.total.people}. Everyone now sees this frozen result.</p>` : ''}
      <div class="adm-list">${r.checks.map((c) => `<div class="adm-row"><span>${c.ok ? '✅' : c.block ? '⛔' : '⚠️'} ${esc(c.label)}</span>${c.detail ? `<small>${esc(c.detail)}</small>` : ''}</div>`).join('')}</div>
      <div class="adm-kv" style="margin:12px 0">
        <div><span class="k">${r.approved ? 'Live preview (not shown)' : 'Would announce'}</span><span class="v">${esc(win)}</span></div>
        <div><span class="k">Team score (♡ – 🙈)</span><span class="v">${t.love} – ${t.people}</span></div>
        <div><span class="k">Streaming points</span><span class="v">${p.scores.streaming.love} – ${p.scores.streaming.people}</span></div>
        <div><span class="k">Debate points (after splash)</span><span class="v">${p.scores.debate.love} – ${p.scores.debate.people}</span></div>
        <div><span class="k">Invite points (+1 a qualified invite)</span><span class="v">${p.scores.invites?.love ?? 0} – ${p.scores.invites?.people ?? 0}</span></div>
        <div><span class="k">CHOEAEDOL points (+1 per agent with a username)</span><span class="v">${p.scores.gda?.love ?? 0} – ${p.scores.gda?.people ?? 0}</span></div>
      </div>
      <p class="adm-note">${p.rounds.map((x) => `Round ${x.n}: ${x.status}${x.points ? ` · ${x.points.love} – ${x.points.people}${x.winner === 'tie' ? ' (tie)' : ''} (${x.participants.love}/${x.members.love} vs ${x.participants.people}/${x.members.people})` : ''}${x.penalties && (x.penalties.love || x.penalties.people) ? ` · 💦 ${neg(x.penalties.love)} / ${neg(x.penalties.people)}` : ''}`).join('<br>')}
        <br><b>Debate = ${p.scores.earned ? `${p.scores.earned.love} – ${p.scores.earned.people}` : '—'} from rounds − splash ${p.scores.penalties ? `${p.scores.penalties.love} – ${p.scores.penalties.people}` : '0 – 0'} = ${p.scores.debate.love} – ${p.scores.debate.people}</b> (never below 0). Team score = streaming + debate + invites.</p>
      ${r.approved
        ? '<button class="btn btn-ghost btn-block adm-mutate-btn" type="button" data-act="withdraw">Withdraw the announcement</button>'
        : `<button class="btn btn-primary btn-block adm-mutate-btn" type="button" data-act="approve"${r.ready ? '' : ' disabled'}>Approve &amp; announce the winner</button>
           <p class="adm-note">${r.ready ? 'Approving runs one last count, freezes the result for everyone and stops counting. ⚠️ items are warnings you can accept.' : 'Not ready yet: every ⛔ item must pass first.'}</p>`}
      <div class="adm-out" data-out="results"></div>`
    const out = box.querySelector('[data-out="results"]')
    const ap = box.querySelector('[data-act="approve"]')
    if (ap) ap.onclick = async () => {
      const typed = prompt(`Announce: ${win} (${t.love} – ${t.people}).\nType APPROVE to announce it to every agent.`)
      if (typed !== 'APPROVE') return
      ap.disabled = true
      const res = await call('adminLibApprove', { confirm: 'APPROVE' })
      out.textContent = res?.success ? 'Announced.' : `Not announced: ${res?.error || 'error'}`
      loadAll()
    }
    const wd = box.querySelector('[data-act="withdraw"]')
    if (wd) wd.onclick = async () => {
      const typed = prompt('Withdraw the announced result? Agents go back to “results being finalized”. Type WITHDRAW.')
      if (typed !== 'WITHDRAW') return
      const res = await call('adminLibWithdraw', { confirm: 'WITHDRAW' })
      out.textContent = res?.success ? 'Withdrawn.' : `Not withdrawn: ${res?.error || 'error'}`
      loadAll()
    }
  }

  async function loadAll() { await load(); paintLive(); paintResults() }
  loadAll()
  return { reload: loadAll }
}
