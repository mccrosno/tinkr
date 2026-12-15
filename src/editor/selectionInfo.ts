// What the status bar says about the selection, as in VS Code: nothing for a plain cursor,
// "12 selected" for a selection, "3 cursors" for several cursors, "3 selections (40 selected)".
// Pure: it only looks at the ranges.

export function selectionText(ranges: readonly { from: number; to: number }[]): string {
  const count = ranges.length
  const chars = ranges.reduce((sum, r) => sum + (r.to - r.from), 0)
  if (count > 1) return chars ? `${count} selections (${chars} selected)` : `${count} cursors`
  return chars ? `${chars} selected` : ''
}
