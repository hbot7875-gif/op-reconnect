// Pure: Instagram account decisions on the bell (verified / needs a fix),
// from state.player.ambassadorSignal. Seen marks are { accountId: at }.

const ms = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0 }

export function signalEntries(state) {
  const s = state?.player?.ambassadorSignal
  return (Array.isArray(s) ? s : []).filter((e) => e && e.i && (e.k === 'verified' || e.k === 'fix') && ms(e.at))
}

/** Entries newer than their seen mark, newest first. */
export function unseenSignals(entries, seen = {}) {
  return entries.filter((e) => ms(e.at) > ms(seen[e.i])).sort((a, b) => ms(b.at) - ms(a.at))
}

const PLAT = { ig: 'Instagram', x: 'X' }

/** The bio text agents add to verify an Instagram account, and keep after:
 *  other ARMYs can join HT with the referral code in it. */
export function igBioText(refCode) {
  return `Join HopeTrackers 💜\nUse my referral code: ${refCode}`
}

/** One notice line. Admin text is shown as written (escaped by the caller). */
export function signalText(e) {
  const acct = `${PLAT[e.p] || 'Instagram'} @${e.h || 'account'}`
  if (e.k === 'verified') return { title: `${acct} is verified ✓`, body: 'Keep the referral line in your bio, so other ARMYs who want to join HT can use your code.' }
  return {
    title: `${acct} isn’t verified yet`,
    body: e.m ? `From the HT team: “${e.m}”` : 'The HT team couldn’t find your referral line in the bio.',
    after: 'Update your bio, then tap Check again.',
  }
}
