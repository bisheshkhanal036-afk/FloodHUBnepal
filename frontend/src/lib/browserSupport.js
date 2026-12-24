// What the version without a server needs from the browser, checked before any work starts.
export const BROWSER_TOO_OLD =
  'This browser is too old to make maps on this site. Update it, or use a current version of Chrome, Edge, Firefox or Safari.'

/** Maps are compressed with CompressionStream: Chrome and Edge 80, Firefox 113, Safari 16.4. */
export const canWriteMaps = () => typeof CompressionStream === 'function'
