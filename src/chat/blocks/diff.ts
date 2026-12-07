// Reading a ```diff block: a unified diff, or just lines starting with + and -.

import type { ReplyBlockContext } from '../../plugins/api'

/** What Tinkr's own diff block gets besides the plugin API. */
export interface DiffContext extends ReplyBlockContext {
  /** Open a file named in the reply, at a line if one is given. */
  openFile?(path: string, line: number | null): void
}

export interface DiffRow {
  type: 'hunk' | 'same' | 'add' | 'del'
  text: string
  oldNo?: number
  newNo?: number
  /** The line to open in the file as it is after the change; unset if the diff gives no numbers. */
  line?: number
  /** Set on a changed line that has a counterpart: its text in pieces, to mark what differs. */
  parts?: { text: string; changed: boolean }[]
}

export interface DiffFile {
  /** Empty when the diff doesn't say which file. */
  name: string
  added: number
  removed: number
  rows: DiffRow[]
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/

export function parseDiff(source: string): DiffFile[] {
  const lines = source.replace(/\r/g, '').replace(/\n$/, '').split('\n')
  const files: DiffFile[] = []
  let file: DiffFile | undefined
  let oldNo: number | undefined
  let newNo: number | undefined
  // How many lines the current hunk still has on each side. While either is above zero, a
  // line starting "---" or "+++" is a changed line, not the header of the next file.
  let oldLeft = 0
  let newLeft = 0
  const start = (name: string) => {
    file = { name, added: 0, removed: 0, rows: [] }
    files.push(file)
    oldNo = newNo = undefined
    oldLeft = newLeft = 0
    return file
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const git = line.match(/^diff --git a\/.* b\/(.*)$/)
    if (git) {
      start(git[1]!)
      continue
    }
    const hunk = line.match(HUNK)
    if (hunk) {
      const current = file ?? start('')
      oldNo = Number(hunk[1])
      newNo = Number(hunk[3])
      oldLeft = Number(hunk[2] ?? 1)
      newLeft = Number(hunk[4] ?? 1)
      current.rows.push({ type: 'hunk', text: hunk[5] ? `Line ${newNo}, in ${hunk[5]}` : `Line ${newNo}` })
      continue
    }
    if (oldLeft <= 0 && newLeft <= 0) {
      if (/^(index [0-9a-f]|new file mode|deleted file mode|old mode|new mode|similarity index|rename (from|to) )/.test(line)) continue
      if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
        const path = (s: string) => s.slice(4).split('\t')[0]!.replace(/^[ab]\//, '')
        const before = path(line)
        const after = path(lines[i + 1]!)
        const name = after === '/dev/null' ? before : after
        // A "diff --git" line has already started this file; a plain diff hasn't.
        if (file && !file.rows.length) file.name = name
        else start(name)
        i++
        continue
      }
    }
    if (line.startsWith('\\')) continue // "\ No newline at end of file"
    const current = file ?? start('')
    const type = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'same'
    const row: DiffRow = { type, text: type !== 'same' || line.startsWith(' ') ? line.slice(1) : line }
    if (type === 'add') current.added++
    if (type === 'del') current.removed++
    // A removed line is no longer there: open where it was, which is the next new line.
    row.line = newNo
    if (type !== 'add') {
      if (oldNo !== undefined) row.oldNo = oldNo++
      oldLeft--
    }
    if (type !== 'del') {
      if (newNo !== undefined) row.newNo = newNo++
      newLeft--
    }
    current.rows.push(row)
  }
  for (const f of files) markWords(f.rows)
  return files
}

/** Pair each run of removed lines with the added lines right after it, and mark each pair. */
function markWords(rows: DiffRow[]) {
  for (let i = 0; i < rows.length; ) {
    const removed: DiffRow[] = []
    const added: DiffRow[] = []
    while (rows[i]?.type === 'del') removed.push(rows[i++]!)
    while (rows[i]?.type === 'add') added.push(rows[i++]!)
    if (!removed.length && !added.length) i++
    for (let k = 0; k < Math.min(removed.length, added.length); k++) compare(removed[k]!, added[k]!)
  }
}

/** Mark the words that differ, by the longest common subsequence of the two lines' words. */
function compare(before: DiffRow, after: DiffRow) {
  const a: string[] = before.text.match(/\w+|\s+|[^\w\s]/g) ?? []
  const b: string[] = after.text.match(/\w+|\s+|[^\w\s]/g) ?? []
  // The table below is a × b: leave very long (minified) lines unmarked.
  if (a.length * b.length > 250_000) return
  const longest = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      longest[i]![j] = a[i] === b[j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!)
    }
  }
  const left = a.map((text) => ({ text, changed: true }))
  const right = b.map((text) => ({ text, changed: true }))
  let common = 0
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      if (a[i]!.trim()) common += a[i]!.length
      left[i++]!.changed = false
      right[j++]!.changed = false
    } else if (longest[i + 1]![j]! >= longest[i]![j + 1]!) i++
    else j++
  }
  // Lines with little in common were rewritten: marking nearly all of both only adds noise.
  if (common < 0.3 * Math.min(before.text.trim().length, after.text.trim().length)) return
  before.parts = join(left)
  after.parts = join(right)
}

function join(parts: { text: string; changed: boolean }[]) {
  const joined: typeof parts = []
  for (const part of parts) {
    const last = joined.at(-1)
    if (last?.changed === part.changed) last.text += part.text
    else joined.push({ ...part })
  }
  return joined
}
