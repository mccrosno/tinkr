// Picture files: which ones the viewer opens, as what, and what a marked-up copy is called.
// No DOM here (test/markup.test.ts).

/** A picture is held as text in memory while it's shown, so there's an end to how big. */
export const MAX_PICTURE_BYTES = 50 * 1024 * 1024

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

const extensionOf = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1]!.toLowerCase() ?? ''

/** Is this a picture file the viewer shows? SVG isn't: it's text, and is edited as text. */
export const isPicturePath = (path: string) => Object.hasOwn(TYPES, extensionOf(path))

/** A picture file's bytes as a `data:` address, the only kind the viewer takes besides `blob:`. */
export function pictureDataUrl(path: string, bytes: Uint8Array): string {
  // In pieces: a whole picture as arguments to one call would overflow the stack.
  const pieces: string[] = []
  for (let i = 0; i < bytes.length; i += 0x8000) pieces.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)))
  return `data:${TYPES[extensionOf(path)] ?? 'image/png'};base64,${btoa(pieces.join(''))}`
}

/** A picture's name without what a file name can't hold, its extension or an earlier "-markup". */
function stem(name: string) {
  const clean = name
    .replace(/\.(png|jpe?g|gif|webp|svg)$/i, '')
    .replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/-(markup|mask)$/i, '')
    .replace(/^[. ]+|[. ]+$/g, '')
  return clean || 'picture'
}

export const markupName = (name: string) => `${stem(name)}-markup.png`
export const maskName = (name: string) => `${stem(name)}-mask.png`
