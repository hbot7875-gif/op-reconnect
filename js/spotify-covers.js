// Spotify's own cover thumbnails (oEmbed thumbnail_url), 64px and 300px
// variants of the same image, keyed by Spotify track id. Shared by the Rap
// Line tracker and Signal Sweep. A cover that fails to load falls back to a
// lettered tile; nothing else depends on it.
export const COVERS = {
  '1AZjCZSGEjlxUufFQwSszF': 'fa60e8a8d5ca09efc6098175',
  '4bjN59DRXFRxBE1g5ne6B1': 'fa9247b68471b82d2125651e',
  '2GzwtXPlI0gZEOS6xFOZ2j': 'a4b6673a8dd10d67163dbfc1',
  '27xkOIER6uDLKALIelHylZ': '89228504f700641956e29f5d',
  '4g5eopb54XIaV2ciooY3St': 'ba4fa604f046ff824331f4f4',
  '2HRgqmZQC0MC7GeNuDIXHN': '741fd4807f442af3f7359316',
  '7tI8dRuH2Yc6RuoTjxo4dU': 'f02c451189a709b9a952aaec',
  '0SftJDguUa1F5SsQwwkLw4': '8e504c5aedaae49a73ed4963',
}

/** 64px thumbnail URL for a Spotify track id, or '' when we have none. */
export function coverThumb(spotifyId) {
  const hash = COVERS[spotifyId]
  return hash ? `https://i.scdn.co/image/ab67616d00004851${hash}` : ''
}
