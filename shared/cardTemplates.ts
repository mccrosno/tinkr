// What the app and the sidecar both need to know about card templates: where they are
// kept, and the fingerprint the user's approval is tied to.

/** The folder in the config folder, and the two files of one template in it. */
export const CARDS_FOLDER = 'cards'
export const CARD_FILES = { manifest: 'card.json', html: 'card.html' } as const

/** Without the byte order mark some editors add: one reader strips it and another doesn't. */
const plain = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

/**
 * SHA-256 of both files, in hex. The user allows exactly this content, so it has to be hard
 * to make a different template with the same one.
 */
export async function templateFingerprint(manifest: string, html: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([plain(manifest), plain(html)]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
