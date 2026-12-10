// Fitting a dashboard's sections into rows with no empty cells (section 8 of
// docs/card-templates.md), with no DOM. Figures make a strip of their own where the charts
// pair up without them, stack beside a chart that would be alone, and a card left alone in a
// row takes all of it.

export type CardSize = 'small' | 'medium' | 'wide'

export interface PackedCell {
  /** The sections in this cell, by number, top to bottom. */
  sections: number[]
  span: number
}

/** Figures that stack beside a chart before they are about as tall as it. */
const STACK = 3

/** Columns a dashboard of at most `most` gets at `width` pixels. */
export const columnsAt = (width: number, most: number) => (!width ? most : width <= 460 ? 1 : width <= 720 ? Math.min(2, most) : most)

interface Unit {
  sections: number[]
  span: number
  /** One or more figures in a row of writing order, which can share a cell. */
  small: boolean
}

function units(cards: { size: CardSize; span?: number }[], columns: number): Unit[] {
  const out: Unit[] = []
  cards.forEach(({ size, span }, i) => {
    const small = size === 'small' && !span
    const last = out.at(-1)
    if (small && last?.small && last.sections.length < STACK) last.sections.push(i)
    else out.push({ sections: [i], span: Math.min(columns, span ?? (size === 'wide' ? columns : 1)), small })
  })
  return out
}

/** Give a row's spare columns to its cells, the last ones first. */
function filled(row: PackedCell[], columns: number): PackedCell[] {
  let spare = columns - row.reduce((sum, c) => sum + c.span, 0)
  for (let i = row.length - 1; spare > 0; i = (i + row.length - 1) % row.length, spare--) row[i]!.span++
  return row
}

/**
 * Rows of cells that each add up to `columns`. The written order is kept, except that a card
 * is brought forward to fill a row that would otherwise be short, unless `fixed`.
 */
export function packSections(cards: { size: CardSize; span?: number }[], columns: number, fixed = false): PackedCell[][] {
  if (columns <= 1) return cards.map((_, i) => [{ sections: [i], span: 1 }])
  const queue = units(cards, columns)
  const rows: PackedCell[][] = []
  while (queue.length) {
    // Charts that fill their rows by themselves leave figures to stand in a strip.
    const paired = queue.filter((u) => !u.small && u.span < columns).reduce((sum, u) => sum + u.span, 0) % columns === 0
    const row = [queue.shift()!]
    let used = row[0]!.span
    while (used < columns && queue.length) {
      const at = queue.findIndex((u, i) => u.span <= columns - used && (i === 0 || !fixed) && (!paired || u.small === row[0]!.small))
      if (at < 0) break
      const [next] = queue.splice(at, 1)
      row.push(next!)
      used += next!.span
    }
    // With nothing but figures, they stand side by side rather than in a stack.
    if (row.every((u) => u.small)) {
      const each = row.flatMap((u) => u.sections)
      for (let i = 0; i < each.length; i += columns) rows.push(filled(each.slice(i, i + columns).map((s) => ({ sections: [s], span: 1 })), columns))
    } else rows.push(filled(row.map((u) => ({ sections: u.sections, span: u.span })), columns))
  }
  return rows
}

/**
 * How much taller to draw what can grow in each cell of a row, given each cell's natural
 * height: enough to meet the tallest.
 */
export function growth(natural: number[], grows: boolean[]): number[] {
  const tallest = Math.max(0, ...natural)
  return natural.map((height, i) => (grows[i] ? Math.min(600, Math.round(tallest - height)) : 0))
}
