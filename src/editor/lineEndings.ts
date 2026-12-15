// Line endings. The editor always holds text with "\n" between lines, whatever the file
// uses (CodeMirror joins lines that way). These helpers remember what the file had, and
// put it back on save, so opening and saving a CRLF file never turns it into an LF one.

export type Eol = 'lf' | 'crlf' | 'cr'

export const EOL_TEXT: Record<Eol, string> = { lf: '\n', crlf: '\r\n', cr: '\r' }
export const EOL_LABEL: Record<Eol, string> = { lf: 'LF', crlf: 'CRLF', cr: 'CR' }

/** How many line breaks of each kind a file has. */
export type EolCounts = Record<Eol, number>

export interface Endings {
  /** The kind most lines end with (LF for a file with no line break). */
  eol: Eol
  /** Set when more than one kind is in the file. */
  mixed: EolCounts | null
}

/** Count the line breaks of each kind in raw file text. */
export function countEndings(raw: string): EolCounts {
  const counts: EolCounts = { lf: 0, crlf: 0, cr: 0 }
  for (const m of raw.matchAll(/\r\n|\n|\r/g)) counts[m[0] === '\r\n' ? 'crlf' : m[0] === '\n' ? 'lf' : 'cr']++
  return counts
}

/** What a file uses, and whether it is mixed. A tie goes to LF. */
export function detectEndings(raw: string): Endings {
  const counts = countEndings(raw)
  const kinds = (Object.keys(counts) as Eol[]).filter((k) => counts[k] > 0)
  const eol = kinds.reduce<Eol>((best, k) => (counts[k] > counts[best] ? k : best), 'lf')
  return { eol, mixed: kinds.length > 1 ? counts : null }
}

/** The text with every line break as "\n": what the editor shows and compares. */
export const normalizeEol = (raw: string) => (raw.includes('\r') ? raw.replace(/\r\n?/g, '\n') : raw)

/** Every line break of already-normalized text as `eol`. */
export const withEol = (text: string, eol: Eol) => (eol === 'lf' ? text : text.replace(/\n/g, EOL_TEXT[eol]))

/** The break after each line of raw text ("" after the last). */
function breaks(raw: string): string[] {
  const out = [...raw.matchAll(/\r\n|\n|\r/g)].map((m) => m[0])
  out.push('')
  return out
}

/**
 * Normalized `text` written out for a file that was mixed: lines the edit didn't touch
 * (above and below it) keep the break they had in `original`, lines inside the edit get
 * `fallback`. So saving a mixed file doesn't quietly make it uniform.
 */
export function restoreEndings(text: string, original: string, fallback: Eol): string {
  const old = normalizeEol(original).split('\n')
  const now = text.split('\n')
  const had = breaks(original)
  const most = Math.min(old.length, now.length)
  let head = 0
  while (head < most && old[head] === now[head]) head++
  let tail = 0
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  let out = ''
  for (let i = 0; i < now.length; i++) {
    out += now[i]
    if (i === now.length - 1) break
    const fromOld = i < head ? i : i >= now.length - tail ? old.length - (now.length - i) : -1
    // The old last line had no break after it, so a line that now has one gets the fallback.
    out += (fromOld >= 0 && had[fromOld]) || EOL_TEXT[fallback]
  }
  return out
}

/** "CRLF (212 lines) and LF (3 lines)": what a mixed file has, most first. */
export function describeMixed(counts: EolCounts): string {
  const parts = (Object.keys(counts) as Eol[])
    .filter((k) => counts[k] > 0)
    .sort((a, b) => counts[b] - counts[a])
    .map((k) => `${EOL_LABEL[k]} (${counts[k]} ${counts[k] === 1 ? 'line' : 'lines'})`)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

/** Where a tab's text came from and went to, so a save can put its line breaks back. */
export interface DiskEndings extends Endings {
  /** The raw text last read or written, kept only for a mixed file. */
  raw: string | null
}

/** Endings of raw text as read from disk (or written to it). */
export function diskEndings(raw: string): DiskEndings {
  const found = detectEndings(raw)
  return { ...found, raw: found.mixed ? raw : null }
}

/** The text to write for a tab: its normalized text, with the endings it should have. */
export function encode(text: string, now: Endings, disk: DiskEndings | undefined): string {
  // Mixed and left that way: the lines nobody touched keep what they had.
  if (now.mixed && disk?.raw != null) return restoreEndings(text, disk.raw, now.eol)
  return withEol(text, now.eol)
}

/** Whether the endings chosen differ from what is on disk (converting is an edit to save). */
export const endingsChanged = (now: Endings, disk: DiskEndings | undefined) => !!disk && (now.eol !== disk.eol || !!now.mixed !== !!disk.mixed)
