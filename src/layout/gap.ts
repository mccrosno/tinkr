// The gap between panel cards. A theme sets it with the `gap` token (--tk-gap). The CSS
// around the dock uses the variable; the dock itself needs it as a number.

export const DEFAULT_GAP = 8
const MAX_GAP = 24

/** A `--tk-gap` value ("8px", or "8") as pixels, kept in range; null if it isn't one. */
export function readGap(value: string): number | null {
  const px = /^\s*(\d*\.?\d+)(px)?\s*$/.exec(value)
  return px ? Math.min(MAX_GAP, Number(px[1])) : null
}
