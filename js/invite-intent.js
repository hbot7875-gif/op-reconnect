// "Open the invite drawer when this district's quest shows": set by the
// Pack's Friends strip (Invite friends) just before it goes to the district,
// read once by screen-district.js when its invite list is ready.
let pending = null

export function wantInviteDrawer(districtId) {
  pending = districtId ? { districtId, at: Date.now() } : null
}

/** True once for this district, within a minute of being asked. */
export function takeInviteDrawer(districtId) {
  if (!pending || pending.districtId !== districtId || Date.now() - pending.at > 60000) return false
  pending = null
  return true
}
