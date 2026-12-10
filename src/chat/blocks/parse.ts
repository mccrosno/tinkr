// The text inside Tinkr's built-in reply blocks. Each format is line-based and short, since
// Claude writes it by hand in a reply. Pure functions: a mistake throws an error that the
// block shows above its source.

/** The lines that say something, trimmed. */
const lines = (source: string) => source.split('\n').map((l) => l.trim()).filter(Boolean)

/** "a | b | c" as cells. */
const cells = (line: string) => line.split('|').map((c) => c.trim())

function some<T>(items: T[], what: string): T[] {
  if (!items.length) throw new Error(`There are no ${what}.`)
  return items
}

export interface Stat {
  label: string
  value: string
  /** 0 to 100, for a meter under the value. */
  meter?: number
  /** A short change, such as "+8 this week". */
  note?: string
}

/** One stat per line: `label | value | meter | note`. */
export function parseStats(source: string): Stat[] {
  return some(lines(source), 'stats').map((line) => {
    const [label = '', value = '', meter = '', note = ''] = cells(line)
    if (!value) throw new Error(`"${line}" needs a label and a value, separated by |.`)
    const percent = Number.parseFloat(meter)
    return {
      label,
      value,
      ...(Number.isFinite(percent) ? { meter: Math.min(100, Math.max(0, percent)) } : {}),
      ...(note ? { note } : {}),
    }
  })
}

export interface Chart {
  /** A chart type's name (chartTypes.ts), built in or a plugin's. */
  type: string
  labels: string[]
  /** `null` is a gap: no value for that label (`-` in the typed format). */
  series: { name: string; values: (number | null)[] }[]
  /** The typed format's other lines, such as `unit:`, when it has any. */
  options?: Record<string, string[]>
}

/** The chart colors there are (`--tk-chart-1` and on); more series than this can't be told apart. */
export const MAX_SERIES = 8

/** The typed values that mean "nothing here". */
const GAP = /^(-|null)$/i
const isNumbers = (rest: string, count: number) => {
  const values = rest.split(',').map((s) => s.trim())
  return values.length === count && values.every((v) => GAP.test(v) || (v !== '' && Number.isFinite(Number(v))))
}

/**
 * `type: line`, `x: a, b, c`, then one `name: 1, 2, 3` line per series. `options` are the
 * names of other lines it takes, such as `unit`; a line that has a number for every label
 * is a series even if it is called that.
 */
export function parseChart(source: string, options: string[] = []): Chart {
  let type = 'line'
  let labels: string[] = []
  const series: Chart['series'] = []
  const own: Record<string, string[]> = {}
  const all = lines(source)
  const x = all.findLast((line) => /^x\s*:/.test(line))
  const count = x ? x.slice(x.indexOf(':') + 1).split(',').length : 0
  for (const line of all) {
    // The last colon: a series may be named "Phase 2: errors".
    const at = line.lastIndexOf(':')
    const option = /^([a-z]+)\s*:\s*(.*)$/i.exec(line)
    if (option && options.includes(option[1]!.toLowerCase()) && !isNumbers(line.slice(at + 1), count)) {
      ;(own[option[1]!.toLowerCase()] ??= []).push(option[2]!)
      continue
    }
    if (at < 1) throw new Error(`"${line}" isn't "name: values".`)
    const name = line.slice(0, at).trim()
    const rest = line.slice(at + 1).trim()
    if (name === 'type') {
      type = rest.toLowerCase()
    } else if (name === 'x') {
      labels = rest.split(',').map((s) => s.trim())
    } else {
      const values = rest.split(',').map((s) => (GAP.test(s.trim()) ? null : s.trim() ? Number(s) : Number.NaN))
      if (values.some((v) => v !== null && !Number.isFinite(v))) throw new Error(`"${name}" has a value that isn't a number (write 1200, not 1,200).`)
      series.push({ name, values })
    }
  }
  some(labels, 'x labels')
  some(series, 'series')
  const uneven = series.find((s) => s.values.length !== labels.length)
  if (uneven) throw new Error(`"${uneven.name}" has ${uneven.values.length} values for ${labels.length} labels.`)
  // A heatmap's series are rows of cells, which aren't told apart by color.
  if (series.length > MAX_SERIES && type !== 'heatmap') throw new Error(`A chart takes at most ${MAX_SERIES} series.`)
  if (type === 'donut') {
    if (series.length > 1) throw new Error('A donut takes one series.')
    if (labels.length > MAX_SERIES) throw new Error(`A donut takes at most ${MAX_SERIES} slices.`)
    if (series[0]!.values.some((v) => (v ?? 0) < 0) || !series[0]!.values.some((v) => (v ?? 0) > 0)) throw new Error('A donut needs values of zero or more, not all zero.')
  }
  return { type, labels, series, ...(Object.keys(own).length ? { options: own } : {}) }
}

export interface Check {
  done: boolean
  text: string
}

/** `[x] done` and `[ ] not done`, with or without a leading dash. */
export function parseChecklist(source: string): Check[] {
  return some(lines(source), 'items').map((line) => {
    const m = /^(?:[-*]\s+)?\[([ xX]?)\]\s*(.+)$/.exec(line)
    if (!m) throw new Error(`"${line}" isn't "[ ] something" or "[x] something".`)
    return { done: m[1]!.toLowerCase() === 'x', text: m[2]! }
  })
}

export interface NextOption {
  /** Shown on the row, and exactly what is sent. */
  text: string
  /** Helps the user choose. Never sent. */
  note: string
}

export const MAX_NEXT_OPTIONS = 4
export const MAX_NEXT_EXTRAS = 3
export const MAX_NEXT_TEXT = 300
export const MAX_NEXT_NOTE = 200

/** A choice written with quotes around it (even with one missing) loses them. */
const unquote = (s: string) => s.replace(/^["“]+/, '').replace(/["”]+$/, '').trim()

export interface NextBlock {
  summary: string
  /** True when several choices can be ticked together. */
  several: boolean
  options: NextOption[]
  /** Optional additions, sent only if ticked. */
  extras: NextOption[]
}

/**
 * Lines starting with `>` are a summary above the choices. `+ text` is an optional extra,
 * `[ ] text` a choice that can be combined with others, and any other line a choice of
 * which one is picked. Either may end `| note`.
 */
export function parseNextBlock(source: string): NextBlock {
  const all = lines(source)
  const summary = all.filter((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, '')).join('\n').trim()
  const option = (line: string): NextOption => {
    const [first, ...rest] = cells(line)
    const text = unquote(first ?? '')
    if (!text) throw new Error(`"${line}" has no text to send.`)
    return { text: text.slice(0, MAX_NEXT_TEXT), note: unquote(rest.join(' | ')).slice(0, MAX_NEXT_NOTE) }
  }
  const rows = all.filter((l) => !l.startsWith('>'))
  const box = /^\[[ x]?\]\s*/i
  const extras = rows.filter((l) => l.startsWith('+ ')).map((l) => option(l.slice(2)))
  const choices = rows.filter((l) => !l.startsWith('+ '))
  const several = choices.some((l) => box.test(l))
  const options = some(choices, 'choices').map((l) => option(l.replace(box, '')))
  if (options.length > MAX_NEXT_OPTIONS) throw new Error(`A next block takes at most ${MAX_NEXT_OPTIONS} choices.`)
  if (extras.length > MAX_NEXT_EXTRAS) throw new Error(`A next block takes at most ${MAX_NEXT_EXTRAS} extras.`)
  return { summary, several, options, extras }
}

export interface Step {
  name: string
  when: string
  text: string
}

/** One step per line: `name | when | what happens`, or `name | what happens`. */
export function parseSteps(source: string): Step[] {
  return some(lines(source), 'steps').map((line) => {
    const [name = '', ...rest] = cells(line)
    return rest.length > 1 ? { name, when: rest[0]!, text: rest.slice(1).join(' | ') } : { name, when: '', text: rest[0] ?? '' }
  })
}

export interface MediaRow {
  /** The picture's address as written, or null for a row of text alone. */
  picture: string | null
  alt: string
  /** The rest of the row, as Markdown. */
  text: string
}

/** Rows split by `---` lines; a row's first line may be a picture, `![alt](address)`. */
export function parseMedia(source: string): MediaRow[] {
  const rows = source.split(/^\s*---\s*$/m).map((r) => r.trim()).filter(Boolean)
  return some(rows, 'rows').map((row) => {
    const [first = '', ...rest] = row.split('\n')
    // The address may be in <> or hold spaces and one level of brackets ("shot (1).png").
    const m = /^!\[([^\]]*)\]\((?:<([^>]+)>|((?:[^()]|\([^()]*\))+))\)\s*$/.exec(first.trim())
    if (!m) return { picture: null, alt: '', text: row }
    return { picture: (m[2] ?? m[3]!).trim(), alt: m[1]!, text: rest.join('\n').trim() }
  })
}
