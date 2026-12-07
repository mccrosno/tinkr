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
  type: 'line' | 'bar' | 'donut'
  labels: string[]
  series: { name: string; values: number[] }[]
}

/** The chart colors there are (`--tk-chart-1` and on); more series than this can't be told apart. */
export const MAX_SERIES = 8

/** `type: line`, `x: a, b, c`, then one `name: 1, 2, 3` line per series. */
export function parseChart(source: string): Chart {
  let type: Chart['type'] = 'line'
  let labels: string[] = []
  const series: Chart['series'] = []
  for (const line of lines(source)) {
    // The last colon: a series may be named "Phase 2: errors".
    const at = line.lastIndexOf(':')
    if (at < 1) throw new Error(`"${line}" isn't "name: values".`)
    const name = line.slice(0, at).trim()
    const rest = line.slice(at + 1).trim()
    if (name === 'type') {
      if (rest !== 'line' && rest !== 'bar' && rest !== 'donut') throw new Error(`"${rest}" isn't a chart type: use line, bar or donut.`)
      type = rest
    } else if (name === 'x') {
      labels = rest.split(',').map((s) => s.trim())
    } else {
      const values = rest.split(',').map((s) => (s.trim() ? Number(s) : Number.NaN))
      if (values.some((v) => !Number.isFinite(v))) throw new Error(`"${name}" has a value that isn't a number (write 1200, not 1,200).`)
      series.push({ name, values })
    }
  }
  some(labels, 'x labels')
  some(series, 'series')
  const uneven = series.find((s) => s.values.length !== labels.length)
  if (uneven) throw new Error(`"${uneven.name}" has ${uneven.values.length} values for ${labels.length} labels.`)
  if (series.length > MAX_SERIES) throw new Error(`A chart takes at most ${MAX_SERIES} series.`)
  if (type === 'donut') {
    if (series.length > 1) throw new Error('A donut takes one series.')
    if (labels.length > MAX_SERIES) throw new Error(`A donut takes at most ${MAX_SERIES} slices.`)
    if (series[0]!.values.some((v) => v < 0) || !series[0]!.values.some((v) => v > 0)) throw new Error('A donut needs values of zero or more, not all zero.')
  }
  return { type, labels, series }
}

export interface Flow {
  /** Boxes row by row, top to bottom. */
  rows: string[][]
  links: { from: string; to: string }[]
}

/** One `a -> b` per line (`a -> b -> c` chains), laid out in rows below what points at them. */
export function parseFlow(source: string): Flow {
  const names = new Set<string>()
  const links: Flow['links'] = []
  for (const line of some(lines(source), 'boxes')) {
    const chain = line.split('->').map((s) => s.trim())
    if (chain.some((n) => !n)) throw new Error(`"${line}" has an arrow with nothing on one side.`)
    chain.forEach((name, i) => {
      names.add(name)
      const from = chain[i - 1]
      if (from !== undefined && from !== name && !links.some((l) => l.from === from && l.to === name)) links.push({ from, to: name })
    })
  }
  if (names.size > 40) throw new Error('A flow takes at most 40 boxes.')

  // A link back to a box that leads here would put the rows in a circle: it's drawn, but
  // doesn't count when placing the boxes.
  const forward = new Map<string, string[]>([...names].map((n) => [n, []]))
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    from === to || forward.get(from)!.some((next) => !seen.has(next) && !!seen.add(next) && reaches(next, to, seen))
  for (const { from, to } of links) if (!reaches(to, from)) forward.get(from)!.push(to)

  const row = new Map<string, number>([...names].map((n) => [n, 0]))
  const place = (name: string) => {
    for (const next of forward.get(name)!) {
      if (row.get(next)! > row.get(name)!) continue
      row.set(next, row.get(name)! + 1)
      place(next)
    }
  }
  for (const name of names) place(name)
  const rows: string[][] = []
  for (const name of names) (rows[row.get(name)!] ??= []).push(name)
  return { rows: rows.filter(Boolean), links }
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

export interface Slider {
  id: string
  label: string
  min: number
  max: number
  start: number
  step: number
}

export interface Output {
  label: string
  formula: string
  unit: string
}

export interface Calc {
  sliders: Slider[]
  outputs: Output[]
}

const NUMBER = '(-?\\d+(?:\\.\\d+)?)'
const SLIDER = new RegExp(`^slider\\s+([A-Za-z_]\\w*)\\s+"([^"]*)"\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}(?:\\s+step\\s+${NUMBER})?$`)
const OUTPUT = /^out\s+"([^"]*)"\s*=\s*(.+?)(?:\s+"([^"]*)")?$/

/**
 * `slider id "label" min max start [step n]` and `out "label" = formula ["unit"]`.
 * Formulas use the slider ids (see calc.ts).
 */
export function parseCalc(source: string): Calc {
  const calc: Calc = { sliders: [], outputs: [] }
  for (const line of lines(source)) {
    const s = SLIDER.exec(line)
    if (s) {
      const [min, max, start] = [Number(s[3]), Number(s[4]), Number(s[5])]
      if (!(max > min)) throw new Error(`"${line}": the maximum must be above the minimum.`)
      const whole = [min, max, start].every(Number.isInteger)
      calc.sliders.push({ id: s[1]!, label: s[2]!, min, max, start: Math.min(max, Math.max(min, start)), step: s[6] ? Number(s[6]) : whole ? 1 : (max - min) / 100 })
      continue
    }
    const o = OUTPUT.exec(line)
    if (!o) throw new Error(`"${line}" isn't a slider or an out line.`)
    calc.outputs.push({ label: o[1]!, formula: o[2]!, unit: o[3] ?? '' })
  }
  some(calc.sliders, 'sliders')
  some(calc.outputs, 'out lines')
  return calc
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
