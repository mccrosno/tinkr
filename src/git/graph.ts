// The lines of the history graph. Each branch keeps a column of its own down to the commit
// it started from, where it curves in; a merge curves out to the column of what was merged.

export interface GraphRow {
  /** The column of the commit's dot. */
  lane: number
  /** Columns with a line above the dot that stays straight through the row. */
  through: number[]
  /** A line comes into the dot from straight above. */
  above: boolean
  /** Columns whose branch started here: their lines curve into the dot. */
  joins: number[]
  /** Columns the dot's parents are in: its own is straight down, others curve out. */
  parents: number[]
  /** Columns with a line leaving the bottom of the row. */
  below: number[]
}

/** `commits` newest first, children before their parents. */
export function graphRows(commits: readonly { id: string; parents: readonly string[] }[]): GraphRow[] {
  /** For each column, the commit its line is heading to. */
  const lanes: (string | null)[] = []
  const free = () => {
    const i = lanes.indexOf(null)
    return i < 0 ? lanes.length : i
  }
  return commits.map(({ id, parents }) => {
    const into = lanes.flatMap((to, i) => (to === id ? [i] : []))
    const lane = into[0] ?? free()
    const through = lanes.flatMap((to, i) => (to && to !== id ? [i] : []))
    for (const i of into) lanes[i] = null
    lanes[lane] = parents[0] ?? null
    const out = parents.length ? [lane] : []
    for (const parent of parents.slice(1)) {
      let i = lanes.indexOf(parent)
      if (i < 0) {
        i = free()
        lanes[i] = parent
      }
      out.push(i)
    }
    while (lanes.length && !lanes[lanes.length - 1]) lanes.pop()
    return { lane, through, above: into.includes(lane), joins: into.slice(1), parents: out, below: lanes.flatMap((to, i) => (to ? [i] : [])) }
  })
}
