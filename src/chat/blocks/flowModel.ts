// The `flow` block's format, with no DOM. Where everything goes is flowLayout.ts.
//
// A line with `->` is a chain of boxes, and `A ->|yes| B` labels an arrow. A line on its own
// is a box, unless it is one of these (and names boxes that are there):
//
//   direction: right
//   start: Name        end: Name        decision: Name
//   group: Title | Name | Name
//
// A line with an arrow is never read as one of those, so any box name still works.

export const FLOW_LIMITS = { boxes: 40, groups: 8, label: 40 }

export type FlowShape = 'box' | 'start' | 'end' | 'decision'

export interface FlowLink {
  from: string
  to: string
  label?: string
  /** Set when the layout folded the way back into this line: it points both ways. */
  both?: boolean
}

export interface FlowGroup {
  title: string
  members: string[]
}

export interface Flow {
  /** Boxes rank by rank: each below (or right of) what points at it. */
  rows: string[][]
  links: FlowLink[]
  direction: 'down' | 'right'
  /** Only the boxes that aren't plain. */
  shapes: Map<string, FlowShape>
  groups: FlowGroup[]
  /** Boxes a style line gave an icon, which takes some of the room for the name. */
  icons?: Set<string>
}

const SETTING = /^(direction|start|end|decision|group):\s+(.+)$/
/** `|label|` right against the arrow, so a box such as "|x|" after "-> " stays a box. */
const LABEL = /^\|([^|]*)\|\s*(\S.*)$/

export function parseFlow(source: string): Flow {
  const lines = source.split('\n').map((l) => l.trim()).filter(Boolean)
  if (!lines.length) throw new Error('There are no boxes.')

  const chain = (line: string) =>
    line.split('->').map((part, i) => {
      const m = i ? LABEL.exec(part) : null
      const name = (m ? m[2]! : part).trim()
      if (!name) throw new Error(`"${line}" has an arrow with nothing on one side.`)
      return { name, label: m?.[1]!.trim().slice(0, FLOW_LIMITS.label) || undefined }
    })

  // The boxes there are without the setting lines, to tell a setting from a box.
  const known = new Set(lines.flatMap((line) => (line.includes('->') ? chain(line).map((c) => c.name) : SETTING.test(line) ? [] : [line])))

  const names = new Set<string>()
  const links: FlowLink[] = []
  const shapes = new Map<string, FlowShape>()
  const groups: FlowGroup[] = []
  let direction: Flow['direction'] = 'down'

  const setting = (line: string) => {
    const m = line.includes('->') ? null : SETTING.exec(line)
    if (!m) return false
    const [, key, value] = m as unknown as [string, string, string]
    if (key === 'direction') {
      if (value !== 'right' && value !== 'down') return false
      direction = value
    } else if (key === 'group') {
      const [title = '', ...members] = value.split('|').map((s) => s.trim())
      const wanted = members.filter(Boolean)
      if (!wanted.some((n) => known.has(n))) return false
      const missing = wanted.find((n) => !known.has(n))
      if (missing) throw new Error(`The group "${title}" names "${missing}", which isn't a box.`)
      const twice = wanted.find((n) => groups.some((g) => g.members.includes(n)))
      if (twice) throw new Error(`"${twice}" is in two groups.`)
      groups.push({ title, members: [...new Set(wanted)] })
    } else {
      if (!known.has(value)) return false
      shapes.set(value, key as FlowShape)
    }
    return true
  }

  for (const line of lines) {
    if (setting(line)) continue
    if (!line.includes('->')) {
      names.add(line)
      continue
    }
    const boxes = chain(line)
    boxes.forEach(({ name, label }, i) => {
      names.add(name)
      const from = boxes[i - 1]?.name
      if (from === undefined || from === name) return
      const link = links.find((l) => l.from === from && l.to === name)
      if (!link) links.push({ from, to: name, ...(label ? { label } : {}) })
      else if (label) link.label ??= label
    })
  }
  if (!names.size) throw new Error('There are no boxes.')
  if (names.size > FLOW_LIMITS.boxes) throw new Error(`A flow takes at most ${FLOW_LIMITS.boxes} boxes.`)
  if (groups.length > FLOW_LIMITS.groups) throw new Error(`A flow takes at most ${FLOW_LIMITS.groups} groups.`)

  return rankFlow(names, links, direction, shapes, groups)
}

/** Boxes and arrows already told apart, put into rows. Also used by `tk.diagram.layout`. */
export function rankFlow(names: Set<string>, links: FlowLink[], direction: Flow['direction'], shapes: Flow['shapes'], groups: FlowGroup[]): Flow {
  // A link back to a box that leads here would put the rows in a circle: it's drawn, but
  // doesn't count when placing the boxes.
  const forward = new Map<string, string[]>([...names].map((n) => [n, []]))
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    from === to || forward.get(from)!.some((next) => !seen.has(next) && !!seen.add(next) && reaches(next, to, seen))
  for (const { from, to } of links) if (!reaches(to, from)) forward.get(from)!.push(to)

  // The longest way down decides the row. There are no circles left, so this settles.
  const row = new Map<string, number>([...names].map((n) => [n, 0]))
  for (let moved = true; moved; ) {
    moved = false
    for (const [from, next] of forward) {
      for (const to of next) {
        if (row.get(to)! > row.get(from)!) continue
        row.set(to, row.get(from)! + 1)
        moved = true
      }
    }
  }
  const rows: string[][] = []
  for (const name of names) (rows[row.get(name)!] ??= []).push(name)
  return { rows: rows.filter(Boolean), links, direction, shapes, groups }
}
