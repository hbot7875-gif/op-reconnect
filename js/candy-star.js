// Candy Star Generator — playlist builder.
//
// UI structure came from the old site's app.js (lines 18661-19347), 2026-08-02.
// Its DATA layer did not: that version leaned on app.js globals and called
// generateAlpaca/previewAlpaca/getAlpacaOptions on arirang-btsbackend — a
// different Supabase project with a different accounts table, where this
// game's agent numbers don't exist at all.
//
// The shims below re-point those globals at Op: Reconnect's own modules.
// getAlpacaOptions/generateAlpaca/previewAlpaca now have a real, matching
// implementation on THIS project's own backend (supabase/functions/op-reconnect,
// lib/candy-star.ts) — same action names, same param/response shapes — so
// they're routed through the normal api.js call() like everything else.
// api.js already attaches this agent's own sessionToken automatically (it's
// not in api.js's PUBLIC_ACTIONS set), which is what makes these agent-scoped
// on the new backend instead of the old site's role-based gate.
//
// One real limitation remains, and it's data, not wiring: `bts_song_catalog`
// and `spotify_filler_library` start EMPTY on this project (see migration
// 030's own comment) until an admin runs the catalog-refresh/filler-import
// admin actions from candy-star-admin.html. Until then getAlpacaOptions
// returns an empty catalog and generateAlpaca fails with an honest
// "Need ~N unique non-BTS fillers…" / "No playable BTS catalog songs…"
// error — surfaced through candySetStatus like any other real error, not a
// bug in this file.

import { esc, toast } from './state.js'
import { enhanceSelect } from './rc-select.js'
import { getAgentNo } from './session.js'
import { call as apiCall } from './api.js'
import { normKeyFull, resolveGoalSong } from './song-key-rules.js'
import { csIcon } from './candy-icons.js'

// ── compatibility shims for the globals this section grew up with ──
const $ = (id) => document.getElementById(id)
const sanitize = esc
const showToast = toast
// Old-site role gate for the playlist-maker tool. Op: Reconnect has no roles —
// every agent gets the same tools — so this is simply true here.
const isPLMaker = () => true
const STATE = { get agentNo() { return getAgentNo() } }

const Api = {
  // _opts (dedupe/cache/timeout) was the old site's own fetch-wrapper config;
  // api.js's call() is a plain fetch with no such knobs, so it's accepted
  // here for call-site compatibility and simply ignored.
  async call(action, params, _opts) {
    return apiCall(action, { ...(params || {}), agentNo: STATE.agentNo })
  },
}

// ==================== CANDY STAR GENERATOR (agent-facing alpaca maker) ====================
window._candyStar = window._candyStar || { songByLabel: {}, albums: [], remaining: null, cap: 3 };

// Ported straight from the old site (see file header) with its goal names
// hardcoded — "Wild Flower", "Killin' It Girl" — none of which are even in
// THIS game's current Home Base goal set (Haegeum, DNA, Permission to
// Dance, Swim, Normal, Come Over, plus the Arirang/Keep Swimming/Echo/Indigo
// album goals). Read live instead, off the same activeDistrict main.js
// stashes on window.__rcState for every screen that needs the current run
// of goals without threading state through every function (screen-district's
// mountScene callbacks do the same).
function candyCurrentGoalNames() {
  const d = window.__rcState?.activeDistrict;
  if (!d) return [];
  const tracks = (d.trackGoals || []).map(g => g.label).filter(Boolean);
  const albums = (d.albums || []).map(a => a.label).filter(Boolean);
  return [...tracks, ...albums];
}

/* ==================== DISTRICT PLAYLIST GUIDE ====================
   Browse ANY district's goal targets from Candy, not just the one you're
   currently restoring — collapsed by default (<div hidden>, aria-expanded
   false) so it never competes with the actual generator for attention;
   opening it is an opt-in "let me plan ahead" action. */

function candyGuideShortMode(label, fallback) {
  return String(label || fallback || '').split(/\s+[—–]\s+/)[0].trim();
}

/** The live event's scoring songs (server: candy-event-goals.js), one tap
 *  each into Custom. Only while the event's streaming window is open; a
 *  song not in the catalog yet shows as "Soon" until the admin adds it. */
function candyEventGoalsMarkup() {
  const ev = window._candyStar?.eventGoals;
  if (!ev?.goals?.length) return '';
  const rows = ev.goals.map((g) => {
    const ok = !!g.catalogKey;
    return `<div class="cs-guide-goal-row">
      <span class="cs-guide-goal-icon" aria-hidden="true">${csIcon('music')}</span>
      <span class="cs-guide-goal-copy"><b>${sanitize(g.label)}</b><small>${sanitize(g.artist)} · ${sanitize(g.note)}</small></span>
      <button type="button" class="cs-guide-use${ok ? '' : ' is-unavailable'}" data-key="${sanitize(g.catalogKey || '')}" onclick="candyGuideUseTrack(this)"${ok
        ? ` aria-label="Add ${sanitize(g.label)} to Custom" title="Add to Custom"`
        : ' disabled title="Coming to Candy Star as soon as it’s added to the catalog"'}>${ok ? csIcon('plus') : 'Soon'}</button>
    </div>`;
  }).join('');
  return `
    <section class="cs-goal-guide cs-event-goals" aria-label="${sanitize(ev.title)} event goals">
      <div class="cs-guide-group-title"><span>${sanitize(ev.title)} · event goals</span><small>tap + to add</small></div>
      ${rows}
      <div class="cs-guide-tip">${csIcon('info')}<span>Love Is Blind: every stream scores. Rap Line: one stream of each of the three songs completes a set.</span></div>
    </section>`;
}

function candyGoalGuideMarkup() {
  const cs = window._candyStar || {};
  const guides = cs.districtGuides || [];
  if (!guides.length) return '';
  const selected = guides.find(d => d.id === cs.guideDistrictId) || guides[0];
  const modes = cs.guideModes || [];
  return `
    <section class="cs-goal-guide" aria-labelledby="cs-goal-guide-title">
      <button type="button" class="cs-goal-guide-toggle" id="cs-goal-guide-title" aria-expanded="false" aria-controls="cs-goal-guide-panel" onclick="candyToggleGoalGuide()">
        <span class="cs-goal-guide-symbol" aria-hidden="true">${csIcon('map')}</span>
        <span class="cs-goal-guide-toggle-copy">
          <b>District playlist guide</b>
          <small>See what each district needs before you build.</small>
        </span>
        <span class="cs-goal-guide-open"><span class="cs-sr">View goals</span>${csIcon('chevronDown')}</span>
      </button>
      <div class="cs-goal-guide-panel" id="cs-goal-guide-panel" hidden>
        <div class="cs-goal-guide-controls">
          <div class="cs-guide-field">
            <span>District</span>
            <select id="cs-guide-district" onchange="candySelectGuideDistrict(this.value)">
              ${guides.map(d => `<option value="${sanitize(d.id)}"${d.id === selected.id ? ' selected' : ''}${d.isCurrent ? ' data-current="true"' : ''}>${sanitize(d.name)}</option>`).join('')}
            </select>
          </div>
          <div class="cs-guide-field">
            <span>Goal size</span>
            <select id="cs-guide-mode" onchange="candySelectGuideMode(this.value)">
              ${modes.map(mode => `<option value="${sanitize(mode.id)}"${mode.id === cs.guideMode ? ' selected' : ''}>${sanitize(candyGuideShortMode(mode.label, mode.id))}</option>`).join('')}
            </select>
          </div>
        </div>
        <div id="cs-goal-guide-content"></div>
      </div>
    </section>`;
}

function candyReconnectGuideText(goal) {
  const agents = goal.requiredAgents ? `${goal.requiredAgents} agents` : 'Team mission';
  if (goal.eraCards) {
    const n = goal.eraCards.perMember;
    return `${agents} · complete ${n} different Era Card${n === 1 ? '' : 's'} each`;
  }
  if (goal.sharedTrack) {
    const target = goal.sharedTrack.target ? ` · ${goal.sharedTrack.target} streams together` : '';
    // A second step after the shared song: War of Cards games or ciphers.
    const games = goal.warOfCards?.gamesEach;
    const then = games
      ? ` · then ${games} War of Cards game${games === 1 ? '' : 's'} each`
      : goal.ciphers
        ? ` · then crack ${goal.ciphers} cipher${goal.ciphers === 1 ? '' : 's'} together`
        : '';
    return `${agents} · ${goal.sharedTrack.label}${target}${then}`;
  }
  if (goal.checklist) {
    return `${agents} · each person streams all ${goal.checklist.tracks?.length || 0} tracks solo`;
  }
  if (goal.sharedTracks) {
    const st = goal.sharedTracks;
    if (st.clues) return `${agents} · ${st.total} hidden songs · ${st.target} plays per song as a team`;
    return st.hidden
      ? `${agents} · ${st.total} ${st.noun || 'songs'}${st.clue ? ` ${st.clue}` : ''} (names hidden) · ${st.target} streams each together`
      : `${agents} · ${st.tracks.map((t) => t.label).join(', ')} · ${st.target} streams each together`;
  }
  if (goal.variant === 'connect' || goal.variant === 'invite') {
    return `${agents} · each person streams their own district goal`;
  }
  return 'Puzzle mission · no special playlist target';
}

function candyGoalGuideRow(kind, goal) {
  const target = goal.targets?.[window._candyStar?.guideMode] ?? Object.values(goal.targets || {})[0] ?? '—';
  const isTrack = kind === 'track';
  const canUse = isTrack ? !!goal.catalogKey : !!goal.catalogAlbumId;
  const detail = isTrack
    ? (goal.artist || 'BTS')
    : `${goal.trackCount || 0} tracks · each track ${target}×`;
  const targetUnit = isTrack ? 'streams' : 'rounds';
  const dataAttr = isTrack
    ? `data-key="${sanitize(goal.catalogKey || '')}"`
    : `data-album-id="${sanitize(goal.catalogAlbumId || '')}"`;
  const handler = isTrack ? 'candyGuideUseTrack(this)' : 'candyGuideUseAlbum(this)';
  // One list row per goal: what it is, the target, and a trailing add control
  // (the same candyGuideUse* handlers the old full-width "Use" button ran).
  return `<div class="cs-guide-goal-row">
    <span class="cs-guide-goal-icon" aria-hidden="true">${isTrack ? csIcon('music') : csIcon('disc')}</span>
    <span class="cs-guide-goal-copy"><b>${sanitize(goal.label)}</b><small>${sanitize(detail)}</small></span>
    <span class="cs-guide-goal-target"><b>${sanitize(target)}</b><small>${targetUnit}</small></span>
    <button type="button" class="cs-guide-use${canUse ? '' : ' is-unavailable'}" ${dataAttr} onclick="${handler}"${canUse
      ? ` aria-label="Add ${sanitize(goal.label)} to Custom" title="Add to Custom"`
      : ' disabled title="Not available in the Candy Star catalog yet"'}>${canUse ? csIcon('plus') : 'N/A'}</button>
  </div>`;
}

function candyRenderGoalGuide() {
  const cs = window._candyStar || {};
  const mount = $('cs-goal-guide-content');
  if (!mount) return;
  const district = (cs.districtGuides || []).find(d => d.id === cs.guideDistrictId) || cs.districtGuides?.[0];
  if (!district) { mount.innerHTML = '<div class="cs-guide-empty">No district goals are configured yet.</div>'; return; }
  cs.guideDistrictId = district.id;
  const trackRows = (district.tracks || []).map(goal => candyGoalGuideRow('track', goal)).join('');
  const albumRows = (district.albums || []).map(goal => candyGoalGuideRow('album', goal)).join('');
  const reconnectRows = (district.reconnect || []).map(goal => `<div class="cs-guide-reconnect-row">
    <span class="cs-guide-goal-icon" aria-hidden="true">${csIcon('users')}</span>
    <span class="cs-guide-goal-copy"><b>${sanitize(goal.label)}</b><small>${sanitize(candyReconnectGuideText(goal))}</small></span>
  </div>`).join('');
  const counts = [
    `${(district.tracks || []).length} song${district.tracks?.length === 1 ? '' : 's'}`,
    `${(district.albums || []).length} album${district.albums?.length === 1 ? '' : 's'}`,
    `${(district.reconnect || []).length} ReConnect`,
  ].join(' · ');
  mount.innerHTML = `
    <div class="cs-guide-district-head">
      <div>
        <span class="cs-guide-ward">${sanitize(district.wardName || 'District')}</span>
        <h3>${sanitize(district.name)}</h3>
        <p>${counts}</p>
      </div>
      ${district.isCurrent ? '<span class="cs-guide-current"><i></i>Your current district</span>' : ''}
    </div>
    <div class="cs-guide-explainer">Whole-district targets. An album round is one play of every track on it.</div>
    ${trackRows ? `<div class="cs-guide-group"><div class="cs-guide-group-title"><span>Songs</span><small>${district.tracks.length}</small></div>${trackRows}</div>` : ''}
    ${albumRows ? `<div class="cs-guide-group"><div class="cs-guide-group-title"><span>Albums</span><small>${district.albums.length}</small></div>${albumRows}</div>` : ''}
    ${reconnectRows ? `<div class="cs-guide-group"><div class="cs-guide-group-title"><span>ReConnect</span><small>${district.reconnect.length > 1 ? 'one is assigned at activation' : 'team goal'}</small></div>${reconnectRows}</div>` : ''}
    <div class="cs-guide-tip">${csIcon('info')}<span>Use 1–2 focus songs with 1–2 albums. For a big district, make several focused playlists rather than one that holds every goal.</span></div>`;
}

/** The guide's two pickers open as ReConnect sheets instead of the phone's
 *  own chooser. The <select>s keep their inline onchange= handlers and keep
 *  holding the value — see js/rc-select.js. Called after every render of the
 *  Candy Star panel, because that render replaces this markup wholesale. */
function candyEnhanceGuideSelects() {
  enhanceSelect($('cs-guide-district'), {
    title: 'DISTRICT',
    hint: 'See what any district needs before you build.',
    // Ten-ish districts read fine as one scroll, and a search field over
    // them would be UI for its own sake.
    search: false,
  });
  enhanceSelect($('cs-guide-mode'), { title: 'GOAL SIZE', search: false });
}

export function candyToggleGoalGuide() {
  const panel = $('cs-goal-guide-panel');
  const button = $('cs-goal-guide-title');
  if (!panel || !button) return;
  const opening = panel.hidden;
  panel.hidden = !opening;
  button.setAttribute('aria-expanded', opening ? 'true' : 'false');
  button.classList.toggle('is-open', opening);
  if (opening) candyRenderGoalGuide();
}

export function candySelectGuideDistrict(id) {
  if (!window._candyStar) return;
  window._candyStar.guideDistrictId = id;
  candyRenderGoalGuide();
}

export function candySelectGuideMode(mode) {
  if (!window._candyStar) return;
  window._candyStar.guideMode = mode;
  candyRenderGoalGuide();
}

function candyGuideOpenBuilder(anchor) {
  candySwitchTab('custom');
  requestAnimationFrame(() => {
    (anchor || document.querySelector('#cs-panel-custom .archive-card'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

export function candyGuideUseTrack(button) {
  const key = button?.dataset?.key;
  const cs = window._candyStar || {};
  const label = cs.keyToLabel?.[key];
  if (!key || !label) { showToast('This song is not available in the playlist maker yet.'); return; }
  const rows = [...document.querySelectorAll('#cs-focus-rows .cs-focus-row')];
  const existing = rows.find(row => row.querySelector('.cs-focus-sel')?.dataset?.resolvedKey === key);
  if (existing) {
    candyGuideOpenBuilder(existing);
    showToast('That song is already in your setup.');
    return;
  }
  let row = rows.find(item => !item.querySelector('.cs-focus-sel')?.value?.trim());
  if (!row && rows.length < CS_MAX_FOCUS_ROWS) {
    candyAddFocusRow();
    row = document.querySelector('#cs-focus-rows .cs-focus-row:last-child');
  }
  if (!row) { showToast('This setup already has 2 focus songs — remove one first.'); return; }
  const input = row.querySelector('.cs-focus-sel');
  input.value = label;
  input.dataset.resolvedKey = key;
  input.classList.remove('cs-invalid');
  candyAddRecent(key, label);
  candyUpdateEstimate();
  candyGuideOpenBuilder(row);
  showToast('Goal song added — choose how many repeats this playlist needs.');
}

export function candyGuideUseAlbum(button) {
  const albumId = button?.dataset?.albumId;
  const checkbox = [...document.querySelectorAll('.cs-album-check')].find(input => input.dataset.albumId === albumId);
  if (!checkbox) { showToast('This album is not available in the playlist maker yet.'); return; }
  if (!checkbox.checked) {
    checkbox.checked = true;
    candyAlbumCheckChanged(checkbox);
  }
  if (!checkbox.checked) return;
  checkbox.closest('details')?.setAttribute('open', '');
  candyGuideOpenBuilder(checkbox.closest('.cs-album-card'));
  showToast('Album added to your setup.');
}

/**
 * Resolves a song field to a catalog key. Accepts either the input ELEMENT
 * (preferred — checks dataset.resolvedKey first, set the moment a dropdown
 * pick is made, so no re-parsing of displayed text is needed) or a raw string
 * (for validation paths that only have the text). String fallback tries:
 * 1. Exact label match, 2. case-insensitive label match, 3. case-insensitive
 * EXACT song-name match, only when unambiguous (exactly one catalog entry has
 * that name) — so typing "Swim" resolves to the base "SWIM — BTS" without
 * needing the full "Name — Artist" label, while a name shared by multiple
 * entries (e.g. remixes) still needs an explicit pick.
 */
function candyResolveSongKey(typedOrEl) {
  let typed, el = null;
  if (typedOrEl && typeof typedOrEl === 'object') { el = typedOrEl; typed = (el.value || '').trim(); }
  else { typed = (typedOrEl || '').trim(); }
  if (el?.dataset?.resolvedKey) return el.dataset.resolvedKey;
  const cs = window._candyStar || {};
  if (!typed) return null;
  if (cs.songByLabel && cs.songByLabel[typed]) return cs.songByLabel[typed];
  const lower = typed.toLowerCase();
  if (cs.songByLabelLower && cs.songByLabelLower[lower]) return cs.songByLabelLower[lower];
  if (cs.songByNameLower && cs.songByNameLower[lower]) return cs.songByNameLower[lower];
  return null;
}
function candyLabelFor(s) { return `${s.name} — ${(s.artists || []).join(', ')}`; }

/** Ranked search over the full catalog — prefix matches first, then substring,
 * then artist matches, tie-broken toward shorter/simpler titles (so a base
 * track like "SWIM" outranks "SWIM with j-hope (Afrobeat Remix)" for "swim"). */
function candySearchSongs(query, limit = 8) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const list = window._candyStar?.songList || [];
  const scored = [];
  for (const s of list) {
    const nameLower = s.name.toLowerCase();
    const artistLower = (s.artists || []).join(' ').toLowerCase();
    let score;
    if (nameLower === q) score = 100;
    else if (nameLower.startsWith(q)) score = 80;
    else if (nameLower.includes(q)) score = 50;
    else if (artistLower.startsWith(q)) score = 30;
    else if (artistLower.includes(q)) score = 15;
    else continue;
    score -= nameLower.length * 0.05;
    scored.push({ s, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(x => x.s);
}

// Per-agent "recently picked" songs, so repeat visits need less typing.
function candyRecentKey() { return `candystar_recent_${STATE.agentNo || 'anon'}`; }
function candyGetRecent() {
  try { return JSON.parse(localStorage.getItem(candyRecentKey()) || '[]'); } catch (_) { return []; }
}
function candyAddRecent(key, label) {
  try {
    const recent = candyGetRecent().filter(r => r.key !== key);
    recent.unshift({ key, label });
    localStorage.setItem(candyRecentKey(), JSON.stringify(recent.slice(0, 6)));
  } catch (_) { /* localStorage unavailable — recent picks just won't persist */ }
}

function candyDropdownRowHTML(name, artists, key, label) {
  return `<button type="button" class="cs-dd-item" data-key="${sanitize(key)}" data-label="${sanitize(label)}">
    <span class="cs-dd-name">${sanitize(name)}</span>
    <span class="cs-dd-artist">${sanitize(artists)}</span>
  </button>`;
}
function candyWireDropdownClicks(dropdown, input) {
  dropdown.querySelectorAll('.cs-dd-item').forEach((btn, i) => {
    // mousedown (not click) fires before the input's blur, so a pick always registers.
    btn.onmousedown = (e) => { e.preventDefault(); candySelectSong(input, btn.dataset.key, btn.dataset.label); };
    btn.dataset.idx = i;
  });
  dropdown._activeIdx = -1;
}
export function candySongInput(input) {
  input.dataset.resolvedKey = '';
  input.classList.remove('cs-invalid');
  const dropdown = input.parentElement.querySelector('.cs-song-dropdown');
  if (!dropdown) return;
  const q = input.value.trim();
  if (!q) { candySongFocus(input); candyUpdateEstimate(); return; }
  const results = candySearchSongs(q, 8);
  dropdown.innerHTML = results.length
    ? results.map(s => candyDropdownRowHTML(s.name, (s.artists || []).join(', '), s.key, candyLabelFor(s))).join('')
    : `<div class="cs-dd-empty">No matching songs</div>`;
  dropdown.classList.add('is-open');
  candyWireDropdownClicks(dropdown, input);
  candyUpdateEstimate();
}
// Empty-field focus: show recent picks + this week's goal tracks, so most
// users can click straight through without typing at all.
export function candySongFocus(input) {
  if (input.value.trim()) { candySongInput(input); return; }
  const dropdown = input.parentElement.querySelector('.cs-song-dropdown');
  if (!dropdown) return;
  const recent = candyGetRecent();
  const frequent = window._candyStar?.frequentSongs || [];
  let html = '';
  if (recent.length) {
    html += `<div class="cs-dd-section">Recent</div>` + recent.map(r => {
      const [name, ...rest] = r.label.split(' — ');
      return candyDropdownRowHTML(name, rest.join(' — '), r.key, r.label);
    }).join('');
  }
  if (frequent.length) {
    html += `<div class="cs-dd-section">This week's goals</div>` +
      frequent.map(s => candyDropdownRowHTML(s.name, (s.artists || []).join(', '), s.key, candyLabelFor(s))).join('');
  }
  dropdown.innerHTML = html;
  dropdown.classList.toggle('is-open', !!html);
  candyWireDropdownClicks(dropdown, input);
}
function candySelectSong(input, key, label) {
  input.value = label;
  input.classList.remove('cs-invalid');
  input.dataset.resolvedKey = key;
  candyAddRecent(key, label);
  const dropdown = input.parentElement.querySelector('.cs-song-dropdown');
  if (dropdown) { dropdown.classList.remove('is-open'); dropdown.innerHTML = ''; }
  candyUpdateEstimate();
  input.closest('.cs-focus-row')?.querySelector('.cs-focus-mult')?.focus();
}
function candyCloseDropdown(input) {
  const dropdown = input?.parentElement?.querySelector('.cs-song-dropdown');
  if (dropdown) dropdown.classList.remove('is-open');
}
export function candyRowBlur(e) {
  const input = e.target;
  // Delay so a dropdown mousedown-select still lands before we hide it.
  setTimeout(() => { candyCloseDropdown(input); candyValidateRow(input); }, 120);
}

function candyFocusRow(mult) {
  return `<div class="cs-focus-row">
    <div class="cs-song-search">
      <span class="cs-search-i">${csIcon('search')}</span>
      <input class="cs-focus-sel" type="text" placeholder="Search songs…" autocomplete="off" aria-label="Song"
        oninput="candySongInput(this)" onfocus="candySongFocus(this)" onblur="candyRowBlur(event)" onkeydown="candyRowKeydown(event)">
      <div class="cs-song-dropdown" role="listbox"></div>
    </div>
    <span class="cs-mult-wrap"><span class="cs-mult-x">×</span><input class="cs-focus-mult" type="number" min="1" value="${mult}" title="Times to stream" aria-label="Times to stream" oninput="candyUpdateEstimate()" onblur="candyValidateRow(this)" onkeydown="candyRowKeydown(event)"></span>
    <button type="button" class="cs-row-remove" title="Remove song" aria-label="Remove song" onclick="candyRemoveRow(this)">${csIcon('x')}</button>
  </div>`;
}
// Song field: arrow keys move the dropdown highlight, Enter picks the
// highlighted (or first) result, Escape closes it. Enter with no dropdown
// open — or from the Times field — jumps to the next row, adding one if needed.
export function candyRowKeydown(e) {
  if (e.target.classList.contains('cs-focus-sel')) {
    const dropdown = e.target.parentElement.querySelector('.cs-song-dropdown');
    const items = dropdown?.classList.contains('is-open') ? [...dropdown.querySelectorAll('.cs-dd-item')] : [];
    if (items.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        let idx = dropdown._activeIdx ?? -1;
        idx = e.key === 'ArrowDown' ? Math.min(idx + 1, items.length - 1) : Math.max(idx - 1, 0);
        dropdown._activeIdx = idx;
        items.forEach((it, i) => it.classList.toggle('is-active', i === idx));
        items[idx]?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const idx = dropdown._activeIdx ?? -1;
        const target = items[idx] || items[0];
        candySelectSong(e.target, target.dataset.key, target.dataset.label);
        return;
      }
      if (e.key === 'Escape') { dropdown.classList.remove('is-open'); return; }
    }
  }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const row = e.target.closest('.cs-focus-row');
  const next = row?.nextElementSibling;
  if (next) next.querySelector('.cs-focus-sel')?.focus();
  else candyAddFocusRow();
}
// Custom builder is locked to the same combo the backend enforces
// (generateAlpaca/previewAlpaca in candy-star.ts) — 2 songs max, 2 albums
// max, never both maxed at once. Capping the inputs here means a player
// finds out from a disabled button, not from a rejection after they've
// already filled the whole thing in.
const CS_MAX_FOCUS_ROWS = 2;
const CS_MAX_ALBUMS = 2;
const CS_HEAVY_FOCUS_PLAYS = 15;
const CS_HEAVY_FOCUS_ERROR = `A ${CS_HEAVY_FOCUS_PLAYS}× focus song needs its own playlist — remove the other focus song. You can still add albums.`;

function candyHasHeavyFocusConflict(focus) {
  const valid = Array.isArray(focus) ? focus.filter(entry => entry?.key && Number(entry.multiplier) > 0) : [];
  return new Set(valid.map(entry => entry.key)).size > 1 &&
    valid.some(entry => Number(entry.multiplier) >= CS_HEAVY_FOCUS_PLAYS);
}

export function candyAddFocusRow() {
  const wrap = $('cs-focus-rows');
  const hasHeavy = [...(wrap?.querySelectorAll('.cs-focus-mult') || [])]
    .some(input => (parseInt(input.value) || 0) >= CS_HEAVY_FOCUS_PLAYS);
  if (hasHeavy) { showToast(`${CS_HEAVY_FOCUS_PLAYS}× needs to be your only focus song.`); return; }
  if (!wrap || wrap.children.length >= CS_MAX_FOCUS_ROWS) return;
  wrap.insertAdjacentHTML('beforeend', candyFocusRow(4));
  wrap.lastElementChild?.querySelector('.cs-focus-sel')?.focus();
  candySyncRowControls();
}
export function candyRemoveRow(btn) {
  btn.closest('.cs-focus-row')?.remove();
  candySyncRowControls();
  candyUpdateEstimate();
}
/** Shows/hides "+ Add another song" depending on whether the cap is reached. */
function candySyncRowControls() {
  const wrap = $('cs-focus-rows');
  const addBtn = document.querySelector('.cs-add-row');
  const hasHeavy = [...(wrap?.querySelectorAll('.cs-focus-mult') || [])]
    .some(input => (parseInt(input.value) || 0) >= CS_HEAVY_FOCUS_PLAYS);
  if (wrap && addBtn) addBtn.style.display = wrap.children.length >= CS_MAX_FOCUS_ROWS || hasHeavy ? 'none' : '';
}
export function candyValidateRow(el) {
  const row = el.closest('.cs-focus-row');
  if (!row) return;
  const selEl = row.querySelector('.cs-focus-sel');
  const multEl = row.querySelector('.cs-focus-mult');
  const typed = selEl.value.trim();
  const key = candyResolveSongKey(selEl);
  selEl.classList.toggle('cs-invalid', !!typed && !key);
  selEl.dataset.resolvedKey = key || '';
  // Resolved via a partial/case-insensitive match (not the exact label) — fill
  // in the canonical "Name — Artist" text so it's visible what actually matched.
  const canonicalLabel = key && window._candyStar.keyToLabel ? window._candyStar.keyToLabel[key] : null;
  if (canonicalLabel && canonicalLabel !== typed) selEl.value = canonicalLabel;
  const mult = parseInt(multEl.value) || 0;
  multEl.classList.toggle('cs-invalid', !!typed && mult <= 0);
}
// Desktop sidebar and mobile "Track details" panel show identical live data —
// these keep both copies (id and id-mobile) in sync from one call site.
function candySetText(id, value) {
  const a = $(id);
  if (a) a.textContent = value;
  const b = $(`${id}-mobile`);
  if (b) b.textContent = value;
}
function candySetHTML(id, html) {
  const a = $(id);
  if (a) a.innerHTML = html;
  const b = $(`${id}-mobile`);
  if (b) b.innerHTML = html;
}
export function candyToggleMobileDetails() {
  const body = $('cs-mobile-details-body');
  const btn = document.querySelector('.cs-mobile-details-toggle');
  if (!body || !btn) return;
  const open = body.classList.toggle('is-open');
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.classList.toggle('is-open', open);
}
export function candyUpdateEstimate() {
  const out = $('cs-estimate-val');
  if (!out) return;
  let focusTotal = 0;
  document.querySelectorAll('#cs-focus-rows .cs-focus-row').forEach(row => {
    const selEl = row.querySelector('.cs-focus-sel');
    const mult = parseInt(row.querySelector('.cs-focus-mult')?.value) || 0;
    if (selEl?.value?.trim() && candyResolveSongKey(selEl) && mult > 0) focusTotal += mult;
  });
  const checkedAlbums = document.querySelectorAll('.cs-album-check:checked');
  let albumTotal = 0;
  checkedAlbums.forEach(chk => {
    try { albumTotal += (JSON.parse(chk.value) || []).length; } catch (_) {}
  });
  const total = focusTotal + albumTotal;
  out.textContent = total > 0 ? `~${total}+ tracks` : '0 tracks';

  // Desktop sticky summary + mobile collapsible "Track details" — same numbers,
  // richer breakdown. "core" excludes filler/spacer tracks the backend weaves in,
  // which aren't knowable client-side (no per-song duration data here, and filler
  // count depends on the actual randomized build) — the note under the number
  // says so honestly, until the live preview resolves and swaps in real counts.
  candySetText('cs-stat-core', total);
  candySetText('cs-stat-focus', focusTotal);
  candySetText('cs-stat-album', albumTotal);

  const albumCountEl = $('cs-album-selected-count');
  if (albumCountEl) {
    albumCountEl.classList.toggle('is-visible', checkedAlbums.length > 0);
    albumCountEl.textContent = checkedAlbums.length ? `${checkedAlbums.length} selected` : '';
  }

  candySyncRowControls();
  candyQueuePreview();
}

let candyPreviewTimer = null;
let candyPreviewToken = 0;

/** Debounced — waits for typing/clicking to settle before hitting the backend. */
function candyQueuePreview() {
  const listEl = $('cs-preview-list');
  if (!listEl) return;
  clearTimeout(candyPreviewTimer);
  candyPreviewTimer = setTimeout(candyRunPreview, 700);
}

/**
 * Reads the Custom tab's focus rows + album checkboxes into the shape every
 * build path needs. `unmatched` holds typed text that resolved to no catalog
 * song — generate surfaces it as an error, the live preview just skips it.
 */
function candyCollectCustom({ flagInvalid = false } = {}) {
  const focus = [];
  const seen = new Set();
  const unmatched = [];
  document.querySelectorAll('#cs-focus-rows .cs-focus-row').forEach(row => {
    const selEl = row.querySelector('.cs-focus-sel');
    const multEl = row.querySelector('.cs-focus-mult');
    const typed = selEl?.value?.trim();
    const mult = parseInt(multEl?.value) || 0;
    if (!typed || mult <= 0) return;
    const key = candyResolveSongKey(selEl);
    if (!key) { unmatched.push(typed); if (flagInvalid) selEl?.classList.add('cs-invalid'); return; }
    if (!seen.has(key)) { seen.add(key); focus.push({ key, multiplier: mult }); }
  });
  const album = [];
  const albumIds = [];
  document.querySelectorAll('.cs-album-check:checked').forEach(chk => {
    try { (JSON.parse(chk.value) || []).forEach(k => { if (!album.includes(k)) album.push(k); }); } catch (_) {}
    const id = chk.dataset.albumId;
    if (id && !albumIds.includes(id)) albumIds.push(id);
  });
  return { focus, album, albumIds, unmatched };
}

async function candyRunPreview() {
  const listEl = $('cs-preview-list');
  if (!listEl) return;

  const { focus, album, albumIds } = candyCollectCustom();

  if (!focus.length) {
    candySetHTML('cs-preview-list', `<div class="cs-preview-empty">Add a song to see the track order.</div>`);
    candySetText('cs-stat-filler', '—');
    candySetText('cs-stat-duration', '—');
    return;
  }

  const seq = ++candyPreviewToken;
  candySetHTML('cs-preview-list', `<div class="cs-preview-loading"><span class="cs-spinner"></span> Building preview…</div>`);

  const res = await Api.call('previewAlpaca', { action: 'previewAlpaca', agentNo: STATE.agentNo, mode: 'custom', focus, album, albumIds }, { dedupe: false, cache: false, timeout: 20000 });
  if (seq !== candyPreviewToken) return; // a newer request already superseded this one

  if (!res || !res.success) {
    // A rule rejection (banned album, wrong song/album combo) is something
    // the agent can act on right now — show it in place of the generic
    // fallback so they don't have to hit Generate just to find out why.
    const msg = res?.error && /^(Pick one of|A 15× focus song|.+ can't be used for generated playlists)/.test(res.error)
      ? res.error
      : 'Preview unavailable right now — generate to see the real order.';
    candySetHTML('cs-preview-list', `<div class="cs-preview-empty">${sanitize(msg)}</div>`);
    candySetText('cs-stat-filler', '—');
    candySetText('cs-stat-duration', '—');
    return;
  }

  const rows = res.preview.map(t => {
    const icon = t.isFocus ? csIcon('star') : (t.isBTS ? candyIcon('disc', 12) : candyIcon('sparkles', 12));
    return `<div class="cs-preview-row${t.isFocus ? ' is-focus' : ''}"><span class="cs-preview-icon">${icon}</span><span class="cs-preview-name">${sanitize(t.name)}</span></div>`;
  }).join('');
  const more = res.moreCount > 0 ? `<div class="cs-preview-more">+${res.moreCount} more</div>` : '';
  candySetHTML('cs-preview-list', rows + more);

  // Real numbers from the actual build, replacing the rough client-side estimate.
  candySetText('cs-stat-core', res.totalTracks);
  candySetText('cs-stat-filler', Math.max(0, res.totalTracks - (res.totalFocusPlays || 0) - (res.albumTrackCount || 0)));
  const mins = Math.round((res.totalDurationMs || 0) / 60000);
  candySetText('cs-stat-duration', mins > 0 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : '—');
  candySetText('cs-summary-note', res.partial
    ? 'A few songs are still resolving — the real generate step will pick them up.'
    : 'Exact counts from a live preview build.');
}
// Inline Lucide-style icons (no CDN/dependency) for the decorative UI chrome —
// the page chrome itself uses csIcon() from candy-icons.js, alpaca mark included.
function candyIcon(name, size = 14) {
  const paths = {
    wand: `<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72Z"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>`,
    music: `<path d="M9 18V5l12-2v13"/><path d="m9 9 12-2"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>`,
    disc: `<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/>`,
    sparkles: `<path d="m12 3-1.9 5.8a2 2 0 0 1-1.287 1.288L3 12l5.8 1.9a2 2 0 0 1 1.288 1.287L12 21l1.9-5.8a2 2 0 0 1 1.287-1.288L21 12l-5.8-1.9a2 2 0 0 1-1.288-1.287Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>`,
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px; flex-shrink:0;" aria-hidden="true">${paths[name] || ''}</svg>`;
}
function candyAlbumHue(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return hash % 360;
}
/** Enforces the CS_MAX_ALBUMS cap on the checkbox itself — checking a 3rd
 *  box reverts immediately instead of building an over-the-cap combo that
 *  only gets caught once the preview/generate round-trips to the backend. */
export function candyAlbumCheckChanged(el) {
  const checkedCount = document.querySelectorAll('.cs-album-check:checked').length;
  if (el.checked && checkedCount > CS_MAX_ALBUMS) {
    el.checked = false;
    showToast(`Only ${CS_MAX_ALBUMS} albums max per playlist — uncheck one first.`);
    return;
  }
  candyUpdateEstimate();
}
export function candySwitchTab(tab) {
  document.querySelectorAll('.cs-tab[data-tab]').forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.cs-panel').forEach(p => {
    p.classList.toggle('is-active', p.id === `cs-panel-${tab}`);
  });
}
function candySetStatus(kind, html) {
  const el = $('cs-status');
  if (!el) return;
  el.className = `cs-status-card is-visible cs-status-${kind}`;
  el.innerHTML = html;
}

// Quick mode picks: play counts mirror the Custom tab's prefilled rows, so the
// first pick is the one on heavy repeat and the others ride behind it.
const CANDY_QUICK_MULTS = [10, 5, 4];

/** 3 songs on their own, or 2 alongside the Arirang album. */
function candyQuickCap() { return window._candyStar?.quickAlbum ? 2 : 3; }

export function candyQuickToggle(btn) {
  const cs = window._candyStar;
  if (!cs) return;
  const key = btn.dataset.key;
  const at = cs.quickPicks.indexOf(key);
  if (at >= 0) cs.quickPicks.splice(at, 1);
  else if (cs.quickPicks.length < candyQuickCap()) cs.quickPicks.push(key);
  candyQuickRefresh();
}

export function candyQuickAlbumToggle() {
  const cs = window._candyStar;
  if (!cs) return;
  cs.quickAlbum = !!$('cs-quick-album')?.checked;
  // Switching the album on tightens the cap — the newest pick gives way, and
  // the count line below says where things stand.
  while (cs.quickPicks.length > candyQuickCap()) cs.quickPicks.pop();
  candyQuickRefresh();
}

function candyQuickRefresh() {
  const cs = window._candyStar;
  if (!cs || !(cs.goalSongs || []).length) return;
  const cap = candyQuickCap();
  const picked = cs.quickPicks.length;

  document.querySelectorAll('.cs-goal-pick').forEach(b => {
    const on = cs.quickPicks.includes(b.dataset.key);
    b.classList.toggle('is-picked', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    // At the cap the unpicked chips stop responding rather than silently
    // swapping something out from under the user.
    b.disabled = !on && picked >= cap;
  });

  const count = $('cs-quick-count');
  if (count) {
    // A compact counter; the album row above already shows whether it is on.
    count.textContent = `${picked} of ${cap}`;
    count.classList.toggle('is-full', picked >= cap);
  }
  const btn = $('cs-quick-btn');
  if (btn) btn.disabled = !picked;
}

// Loads one Vault playlist's setup into the Custom tab — same idea as the
// old site's "remix" (see js/playlist-vault-sheet.js's header comment), just
// taking the playlist object directly instead of looking it up from a
// Vault-tab list that no longer lives in this screen. Applied either right
// away (renderCandyStar picks up window.__pendingCandyRemix on load, the
// hand-off the Vault sheet uses since it can open from other screens too)
// or, in principle, straight from within this screen if something here ever
// calls it directly.
export function candyApplyRemix(item) {
  const focus = Array.isArray(item?.config?.focus) ? item.config.focus.slice(0, CS_MAX_FOCUS_ROWS) : [];
  if (!item || !focus.length) return;
  const rows = $('cs-focus-rows');
  if (!rows) return;
  rows.innerHTML = focus.map(entry => candyFocusRow(Number(entry.multiplier) || 1)).join('');
  const display = Array.isArray(item.config?.display?.focus) ? item.config.display.focus : [];
  rows.querySelectorAll('.cs-focus-row').forEach((row, index) => {
    const entry = focus[index];
    const key = entry.key || entry.isrc;
    const named = display.find(value => value.key === key);
    const input = row.querySelector('.cs-focus-sel');
    if (input) {
      input.dataset.resolvedKey = key;
      input.value = named?.name
        ? `${named.name} — ${(named.artists || ['BTS']).join(', ')}`
        : (window._candyStar?.keyToLabel?.[key] || '');
    }
  });

  const albumIds = new Set(Array.isArray(item.config?.albumIds) ? item.config.albumIds : []);
  const albumKeys = new Set(Array.isArray(item.config?.album) ? item.config.album : []);
  let selected = 0;
  document.querySelectorAll('.cs-album-check').forEach(box => {
    let checked = albumIds.has(box.dataset.albumId);
    if (!checked && !albumIds.size && albumKeys.size) {
      try {
        const keys = JSON.parse(box.value || '[]');
        checked = keys.length > 0 && keys.every(key => albumKeys.has(key));
      } catch (_) { checked = false; }
    }
    box.checked = checked && selected++ < CS_MAX_ALBUMS;
  });
  if (selected) document.querySelector('details.cs-albums')?.setAttribute('open', '');
  const name = $('cs-name');
  if (name) name.value = `${item.name} remix`;
  candySyncRowControls();
  candyUpdateEstimate();
  candySwitchTab('custom');
  document.querySelector('.cs-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if ((item.config.focus || []).length > CS_MAX_FOCUS_ROWS) showToast('Loaded the first two focus songs.');
  else showToast('Setup loaded — adjust anything, then generate.');
}

export async function renderCandyStar() {
  const container = $('candystarContent');
  if (!container) return;
  container.innerHTML = `<div class="cs-wrap cs-skeleton" aria-busy="true" aria-label="Loading the candy machine">
    <div class="cs-skel-bar"></div>
    <div class="cs-skel-bar is-tall"></div>
    <div class="cs-skel-bar"></div>
  </div>`;

  const opt = await Api.call('getAlpacaOptions', { agentNo: STATE.agentNo }, { dedupe: false, cache: false });
  if (!opt || !opt.success) {
    container.innerHTML = `<div class="archive-card" style="color:var(--red-core); text-align:center; padding:30px;">Couldn't load the generator${opt?.error ? ` — ${sanitize(opt.error)}` : ''}.</div>`;
    return;
  }

  window._candyStar = {
    songByLabel: {}, songByLabelLower: {}, songByNameLower: {}, keyToLabel: {},
    songList: opt.songs || [], albums: opt.albums || [], frequentSongs: [],
    districtGuides: opt.districtGuides || [], guideModes: opt.modes || [],
    eventGoals: opt.eventGoals || null,
  };
  // Names shared by 2+ catalog entries (e.g. a base track + its remixes) stay
  // ambiguous on purpose — songByNameLower only gets a key when exactly one
  // entry has that exact name, so typing just the bare name is safe.
  const nameGroups = {};
  const songByKey = {};
  (opt.songs || []).forEach(s => {
    const label = `${s.name} — ${(s.artists || []).join(', ')}`;
    window._candyStar.songByLabel[label] = s.key;
    window._candyStar.songByLabelLower[label.toLowerCase()] = s.key;
    window._candyStar.keyToLabel[s.key] = label;
    songByKey[s.key] = s;
    const nameLower = s.name.toLowerCase();
    (nameGroups[nameLower] = nameGroups[nameLower] || []).push(s.key);
  });
  // A second index, keyed the way the rest of the game matches songs. The
  // exact-name one below stays as it is because the Custom tab types into
  // it and must keep refusing ambiguous names; this one exists so a
  // district GOAL can always find its song even when the catalog spells it
  // with a version suffix, a featured credit or a curly apostrophe.
  window._candyStar.songsByNormKey = {};
  (opt.songs || []).forEach(s => {
    const k = normKeyFull(s.name);
    if (!k) return;
    (window._candyStar.songsByNormKey[k] = window._candyStar.songsByNormKey[k] || []).push(s);
  });
  Object.entries(nameGroups).forEach(([nameLower, keys]) => {
    if (keys.length === 1) window._candyStar.songByNameLower[nameLower] = keys[0];
  });
  // This week's actual goal names, resolved against the live catalog —
  // a name the catalog doesn't have yet (see file header: bts_song_catalog
  // starts empty until an admin runs the refresh) just gets skipped rather
  // than showing a broken pick.
  const currentGoalNames = candyCurrentGoalNames();
  // Measured 2026-10-07 across every active district: of 106 goal slots only
  // 54 matched the catalog by exact name. Resolving through normKeyFull
  // recovers 26 more -- "Killin' It Girl" against the catalog's "Killin' It
  // Girl (Solo Version)", "they don't know 'bout us" against its curly-quoted
  // twin, and so on. Each of those used to vanish from Quick without a word,
  // so a district showed fewer goal songs than it actually has.
  const byExactLower = {};
  (opt.songs || []).forEach(s => { byExactLower[String(s.name || '').toLowerCase()] = s; });
  const goalSongs = currentGoalNames
    .map(name => resolveGoalSong(name, byExactLower, window._candyStar.songsByNormKey))
    .filter(Boolean);
  window._candyStar.frequentSongs = goalSongs;
  window._candyStar.goalSongs = goalSongs;
  window._candyStar.quickPicks = [];
  window._candyStar.quickAlbum = false;
  window._candyStar.arirangAlbum = (opt.albums || []).find(a => /arirang/i.test(a.name)) || null;
  window._candyStar.guideMode = (opt.modes || []).some(mode => mode.id === window.__rcState?.player?.mode)
    ? window.__rcState.player.mode
    : (opt.modes?.[0]?.id || 'easy');
  window._candyStar.guideDistrictId = (opt.districtGuides || []).find(d => d.isCurrent)?.id || opt.districtGuides?.[0]?.id || null;

  // Picking beats listing: all six goals in one playlist dilutes every one of
  // them, so Quick offers the same songs as choices with a hard cap.
  const goalChips = goalSongs.length
    ? goalSongs.map(s => `<button type="button" class="cs-goal-chip cs-goal-pick" data-key="${sanitize(s.key)}" aria-pressed="false" onclick="candyQuickToggle(this)" title="${sanitize((s.artists || []).join(', '))}">${sanitize(s.name)}</button>`).join('')
    : currentGoalNames.length
      // The goal names exist, they just aren't in the (possibly still-empty)
      // catalog yet — show them anyway so "current goals" isn't a lie, just
      // not clickable since there's no catalog key to build a playlist entry from.
      ? currentGoalNames.map(g => `<span class="cs-goal-chip">${sanitize(g)}</span>`).join('')
      : `<span class="cs-goal-chip is-empty">No active goals right now</span>`;

  container.innerHTML = `
  <div class="cs-wrap">
    <div class="cs-tabs-row">
      <div class="cs-tabs" role="tablist" aria-label="Builder">
        <button type="button" class="cs-tab is-active" data-tab="quick" role="tab" aria-selected="true" onclick="candySwitchTab('quick')">Quick</button>
        <button type="button" class="cs-tab" data-tab="custom" role="tab" aria-selected="false" onclick="candySwitchTab('custom')">Custom</button>
      </div>
      <button type="button" class="cs-my-playlists" id="cs-my-playlists">${csIcon('library')}<span>My playlists</span></button>
    </div>

    ${candyEventGoalsMarkup()}
    ${candyGoalGuideMarkup()}

    <!-- QUICK -->
    <div class="cs-panel is-active" id="cs-panel-quick" role="tabpanel">
      <div class="archive-card cs-quick-card">
        <div class="cs-card-head">
          <span class="cs-hero-icon" aria-hidden="true">
            <!-- The page's one bit of magic: a faint orbit and its moon around the alpaca. Decorative only. -->
            <svg class="cs-orbit" viewBox="0 0 80 80" focusable="false"><ellipse cx="40" cy="40" rx="37" ry="13" transform="rotate(-24 40 40)"/><circle class="cs-orbit-dot" cx="7" cy="53" r="2.4"/></svg>
            ${csIcon('alpaca')}<span class="cs-hero-spark">${csIcon('stars')}</span>
          </span>
          <span class="cs-card-head-copy">
            <b>One tap, one alpaca</b>
            <small>${goalSongs.length
              ? 'Pick the goal songs to keep on repeat. Fewer means each one hits harder.'
              : "An alpaca built around this week's goals, woven with other songs."}</small>
          </span>
        </div>
        ${goalSongs.length ? `<div class="cs-section-label"><span>Goal songs</span><span class="cs-quick-count" id="cs-quick-count"></span></div>` : ''}
        <div class="cs-quick-chips">${goalChips}</div>
        ${goalSongs.length && window._candyStar.arirangAlbum ? `
        <label class="cs-quick-album">
          <input type="checkbox" id="cs-quick-album" onchange="candyQuickAlbumToggle()">
          <span class="cs-quick-album-box">${csIcon('check')}</span>
          <span class="cs-quick-album-art" aria-hidden="true">${csIcon('disc')}</span>
          <span class="cs-quick-album-copy"><b>Weave in ${sanitize(window._candyStar.arirangAlbum.name)}</b>
            <span class="cs-quick-album-hint">${window._candyStar.arirangAlbum.count} tracks · then up to 2 songs</span>
          </span>
        </label>` : ''}
        <button type="button" class="btn-red" id="cs-quick-btn" onclick="candyGenerate('quick')">${csIcon('alpaca')}Make me an alpaca</button>
        <div class="cs-cost-note">${csIcon('feather')}1 Wing · up to 5 alpacas a day</div>
      </div>
    </div>

    <!-- CUSTOM -->
    <div class="cs-panel" id="cs-panel-custom" role="tabpanel">
      <div class="cs-builder-grid">
        <div class="cs-builder-main">
          <div class="archive-card cs-form">
            <section class="cs-form-section">
              <div class="cs-form-head">
                <b>Focus songs</b>
                <small>Up to 2 songs, each with how many times it repeats. With albums: 2 songs + 1 album, or 1 song + up to 2.</small>
              </div>
              <div class="cs-col-headers"><span>Song</span><span>Plays</span><span></span></div>
              <div id="cs-focus-rows">${candyFocusRow(10)}${candyFocusRow(5)}</div>
              <button type="button" class="cs-add-row" onclick="candyAddFocusRow()">${csIcon('plus')}Add song</button>
            </section>

            ${(opt.albums || []).length ? `
            <details class="cs-form-section cs-albums">
              <summary class="cs-albums-summary">
                <span class="cs-form-head">
                  <b>Albums <span class="cs-optional">optional</span></b>
                  <small>${opt.albums.length} available · up to ${CS_MAX_ALBUMS}</small>
                </span>
                <span class="cs-album-actions"><span class="cs-album-selected-count" id="cs-album-selected-count"></span></span>
                <span class="cs-albums-chevron" aria-hidden="true">${csIcon('chevronDown')}</span>
              </summary>
              <div id="cs-album-checks" class="cs-album-grid">
                ${opt.albums.map((a, i) => `<label class="cs-album-card" title="${sanitize(a.name)}">
                  <input type="checkbox" class="cs-album-check" id="cs-album-${i}" data-album-id="${sanitize(a.id)}" value="${sanitize(JSON.stringify(a.trackKeys))}" onchange="candyAlbumCheckChanged(this)">
                  <span class="cs-album-card-art">${csIcon('disc')}</span>
                  <span class="cs-album-meta">
                    <span class="cs-album-name">${sanitize(a.name)}</span>
                    <span class="cs-album-count">${a.count} tracks</span>
                  </span>
                  <span class="cs-album-card-check">${csIcon('check')}</span>
                </label>`).join('')}
              </div>
            </details>` : ''}

            <!-- Mobile-only — desktop gets this same live data in the sticky sidebar. -->
            <div class="cs-mobile-details">
              <button type="button" class="cs-mobile-details-toggle" onclick="candyToggleMobileDetails()" aria-expanded="false" aria-controls="cs-mobile-details-body">
                <span class="cs-form-head"><b>Track details</b><small>Counts, runtime and track order</small></span>
                <span class="cs-mobile-details-arrow">${csIcon('chevronDown')}</span>
              </button>
              <div class="cs-mobile-details-body" id="cs-mobile-details-body">
                <div class="cs-summary-lines">
                  <div class="cs-summary-line"><span>Focus songs</span><span id="cs-stat-focus-mobile">0</span></div>
                  <div class="cs-summary-line"><span>Album tracks</span><span id="cs-stat-album-mobile">0</span></div>
                  <div class="cs-summary-line"><span>Filler tracks</span><span id="cs-stat-filler-mobile">—</span></div>
                  <div class="cs-summary-line"><span>Runtime</span><span id="cs-stat-duration-mobile">—</span></div>
                </div>
                <div class="cs-summary-note" id="cs-summary-note-mobile">Plus filler tracks woven in automatically to keep it feeling natural.</div>
                <div class="cs-summary-preview-title" style="margin-top:12px; margin-bottom:8px;">Track order</div>
                <div class="cs-preview-list" id="cs-preview-list-mobile">
                  <div class="cs-preview-empty">Add a song to see the track order.</div>
                </div>
              </div>
            </div>

            <section class="cs-form-section cs-name-section">
              <label class="cs-field-label" for="cs-name">Playlist name <span class="cs-optional">optional</span></label>
              <input id="cs-name" class="input-field" placeholder="Leave blank for a random name">
            </section>
          </div>
        </div>

        <!-- Desktop-only sticky summary — replaces the mobile bottom bar so
             Generate is always visible without scrolling the whole form. -->
        <aside class="cs-builder-summary">
          <div class="cs-summary-card">
            <div class="cs-summary-title">Your playlist</div>
            <div class="cs-summary-big"><span id="cs-stat-core">0</span> songs</div>
            <div class="cs-summary-lines">
              <div class="cs-summary-line"><span>Focus songs</span><span id="cs-stat-focus">0</span></div>
              <div class="cs-summary-line"><span>Album tracks</span><span id="cs-stat-album">0</span></div>
              <div class="cs-summary-line"><span>Filler tracks</span><span id="cs-stat-filler">—</span></div>
              <div class="cs-summary-line"><span>Runtime</span><span id="cs-stat-duration">—</span></div>
            </div>
            <div class="cs-summary-note" id="cs-summary-note">Plus filler tracks woven in automatically to keep it feeling natural.</div>

            <div class="cs-summary-preview">
              <div class="cs-summary-preview-head">
                <span class="cs-summary-preview-title">Track order</span>
              </div>
              <div class="cs-preview-list" id="cs-preview-list">
                <div class="cs-preview-empty">Add a song to see the track order.</div>
              </div>
            </div>

            <button type="button" class="btn-red" onclick="candyGenerate('custom')">${csIcon('music')}Generate in Spotify</button>
            <div class="cs-cost-note">${csIcon('feather')}1 Wing · up to 5 alpacas a day</div>
          </div>
        </aside>
      </div>

      <div class="cs-actionbar">
        <div class="cs-actionbar-total">
          <span>Estimated</span>
          <span id="cs-estimate-val">0 tracks</span>
          <span class="cs-actionbar-cost">${csIcon('feather')}1 Wing</span>
        </div>
        <button type="button" class="btn-red" onclick="candyGenerate('custom')">${csIcon('music')}Generate in Spotify</button>
      </div>
    </div>

    <div id="cs-status" class="cs-status-card"></div>
  </div>`;

  candySyncRowControls();
  candyEnhanceGuideSelects();
  candyQuickRefresh();
  candyUpdateEstimate();

  const myPlaylists = $('cs-my-playlists');
  if (myPlaylists) myPlaylists.onclick = async () => {
    const { openPlaylistVault } = await import('./playlist-vault-sheet.js');
    openPlaylistVault();
  };

  // Hand-off from the Vault sheet's "Use setup" (see playlist-vault-sheet.js)
  // — it can't apply this itself since it may have been opened from a screen
  // that never mounts Candy's own builder DOM at all.
  if (window.__pendingCandyRemix) {
    const pending = window.__pendingCandyRemix;
    window.__pendingCandyRemix = null;
    candyApplyRemix(pending);
  }
}

export async function candyGenerate(mode) {
  const payload = { action: 'generateAlpaca', agentNo: STATE.agentNo, mode };

  // Quick is a pre-filled Custom: the picked goal songs are the focus tracks,
  // so it goes down the same path with default play counts. Only when the goal
  // songs couldn't be resolved does it fall back to letting the backend choose.
  if (mode === 'quick' && (window._candyStar?.goalSongs || []).length) {
    const cs = window._candyStar;
    if (!cs.quickPicks.length) {
      candySetStatus('error', `${csIcon('alert')}<span>Pick at least one song first.</span>`);
      return;
    }
    payload.mode = 'custom';
    payload.focus = cs.quickPicks.map((key, i) => ({ key, multiplier: CANDY_QUICK_MULTS[i] || 4 }));
    payload.album = cs.quickAlbum && cs.arirangAlbum ? cs.arirangAlbum.trackKeys : [];
    payload.name = '';
  }

  if (mode === 'custom') {
    const { focus, album, albumIds, unmatched } = candyCollectCustom({ flagInvalid: true });
    if (unmatched.length) {
      candySetStatus('error', `${csIcon('alert')}<span>Couldn't match <b>${sanitize(unmatched.slice(0, 3).join(', '))}</b> to a song — start typing and pick from the dropdown that appears, or check the spelling.</span>`);
      return;
    }
    if (!focus.length) {
      candySetStatus('error', `${csIcon('alert')}<span>Add at least one song with a count.</span>`);
      return;
    }
    if (candyHasHeavyFocusConflict(focus)) {
      candySetStatus('error', `${csIcon('alert')}<span>${sanitize(CS_HEAVY_FOCUS_ERROR)}</span>`);
      return;
    }
    payload.focus = focus;
    payload.album = album;
    payload.albumIds = albumIds;
    payload.name = $('cs-name')?.value?.trim() || '';
  }

  candySetStatus('loading', `<span class="cs-spinner"></span><span>Building your alpaca…<span class="cs-status-sub">This can take about 20 seconds.</span></span>`);
  const res = await Api.call('generateAlpaca', payload, { dedupe: false, cache: false, timeout: 180000 });

  if (res && res.success) {
    candySetStatus('success', `${csIcon('checkCircle')}<span><b>${sanitize(res.name)}</b> is ready — <a class="cs-status-open" href="${sanitize(res.url)}" target="_blank" rel="noopener noreferrer">Open in Spotify${csIcon('external')}</a>
      <span class="cs-status-sub">${res.trackCount} tracks${res.savedToVault === false ? ' · Vault save is retrying later' : ' · saved to the Community Vault'}</span></span>`);
    showToast('Alpaca created 🦙', 'success');
  } else {
    // The backend's real message is a rule-by-rule breakdown meant for
    // debugging a stuck generation, not something a player needs to parse —
    // this failure mode is a known, safely-retryable one (no Wing spent,
    // the playlist that failed validation is already deleted), so just say
    // that plainly instead.
    const simple = /^Spotify copy (failed live validation|could not be verified)/.test(res?.error || '')
      ? "The generated playlist doesn't follow all playlist guidelines — please try again. No Wing was spent."
      : (res?.error || 'Generation failed.');
    candySetStatus('error', `${csIcon('alert')}<span>${sanitize(simple)}</span>`);
  }
}
