// tk-diff: changes to text, as the reply diff card shows them: a heading per file with its
// counts, line numbers, the words that changed marked, and unchanged lines folded down to
// the context asked for. Given a unified diff, or two texts (compared here, see diffModel.ts).
// Side by side only when asked and the component is wider than SIDE_BY_SIDE_MIN.

import type { ComponentDefinition } from '../../../plugins/api'
import { parseDiff, type DiffRow } from '../../../chat/blocks/diff'
import { DIFF_MAX_LINES, capFiles, foldUnchanged, pairRows, unifiedDiff, type ShownFile, type ShownRow } from './diffModel'

/** Narrower than this, side by side would squeeze both halves: one column is used. */
export const SIDE_BY_SIDE_MIN = 640

const part = (piece: string) => `component.tk-diff.${piece}`

/** The rows to draw, from the props: a diff as given, or one made from `before` and `after`. */
export function diffFiles(props: Record<string, unknown>): ShownFile[] {
  const context = Math.max(0, Number(props.context) || 0)
  let source = String(props.diff ?? '')
  if (!source.trim() && (typeof props.before === 'string' || typeof props.after === 'string')) {
    source = unifiedDiff(String(props.before ?? ''), String(props.after ?? ''), String(props.name ?? ''), context)
  }
  if (!source.trim()) return []
  return parseDiff(source).map((file) => ({ ...file, name: file.name || String(props.name ?? ''), rows: foldUnchanged(file.rows, context) }))
}

export const diff: ComponentDefinition = {
  name: 'diff',
  version: '1.0.0',
  display: 'block',
  docs: 'Changes to text, as the reply diff card shows them: a unified diff, or two texts compared. Changed words are marked and unchanged lines folded; side by side when wide enough.',
  props: {
    diff: { type: 'string', default: '', description: 'A unified diff (git diff), or lines starting with + and -.' },
    before: { type: 'string', description: 'Instead of `diff`: the text before…' },
    after: { type: 'string', description: '…and after. They are compared line by line.' },
    name: { type: 'string', default: '', description: 'The file\'s name, for `before`/`after` (or a diff that names none).' },
    context: { type: 'number', default: 3, min: 0, max: 100, description: 'Unchanged lines kept around each change; longer runs fold into one row.' },
    wrap: { type: 'boolean', default: true, description: 'Wrap long lines; false scrolls sideways.' },
    sideBySide: { type: 'boolean', default: false, description: `Old and new in two columns, when wider than ${SIDE_BY_SIDE_MIN}px.` },
    openable: { type: 'boolean', default: false, description: 'File names can be pressed: fires `open` with { file, line }.' },
    empty: { type: 'string', default: 'No changes.', description: 'Shown when there is nothing to show.' },
  },
  events: ['open'],
  parts: { root: 'The diff', file: 'One file\'s heading', line: 'One line (data-kind: add, del, same)', hunk: 'Where a part starts, or folded lines', note: 'Says lines were left out' },
  tokens: {
    '--tk-diff-added-bg': 'Added lines (a theme token)',
    '--tk-diff-removed-bg': 'Removed lines (a theme token)',
    '--tk-diff-added-strong': 'Words added (a theme token)',
    '--tk-diff-removed-strong': 'Words removed (a theme token)',
    '--tk-diff-max-height': 'Height past which it scrolls (none by default)',
  },
  example: {
    before: 'function greet(name) {\n  console.log("Hello " + name)\n}\n\ngreet("world")',
    after: 'function greet(name, punctuation = "!") {\n  console.log(`Hello ${name}${punctuation}`)\n}\n\ngreet("world")\ngreet("Tinkr", "?")',
    name: 'greet.js',
  },
  css: `
.tk-diff { min-width: 0; max-height: var(--tk-diff-max-height, none); overflow: auto; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: var(--tk-text); font: calc(12px * var(--tk-text-scale))/1.55 var(--tk-font-mono); }
.tk-diff [hidden] { display: none; }
.tk-diff-file { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; padding: 4px 10px; border-bottom: 1px solid var(--tk-border); background: var(--tk-surface-2); }
.tk-diff-name { flex: 1 1 auto; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; font-weight: 600; text-align: left; overflow-wrap: anywhere; }
button.tk-diff-name { cursor: pointer; }
button.tk-diff-name:hover { text-decoration: underline; }
button.tk-diff-name:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; border-radius: var(--tk-radius-sm); }
.tk-diff-plus { color: var(--tk-ok); font-weight: 600; }
.tk-diff-minus { color: var(--tk-danger); font-weight: 600; }
.tk-diff-hunk { padding: 2px 10px; border-bottom: 1px dashed var(--tk-border); color: var(--tk-text-muted); }
.tk-diff-hunk[data-kind='gap'] { border-top: 1px dashed var(--tk-border); background: color-mix(in srgb, var(--tk-text) 3%, transparent); font-style: italic; }
.tk-diff-body { min-width: 0; }
.tk-diff[data-wrap='false'] .tk-diff-body { width: max-content; min-width: 100%; }
.tk-diff-line { display: grid; grid-template-columns: var(--tkc-no) var(--tkc-no) 1ch minmax(0, 1fr); column-gap: 8px; padding: 0 8px; }
.tk-diff-no, .tk-diff-sign { color: var(--tk-text-muted); text-align: right; user-select: none; font-variant-numeric: tabular-nums; }
.tk-diff-text { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
.tk-diff[data-wrap='false'] .tk-diff-text { white-space: pre; overflow-wrap: normal; }
.tk-diff [data-kind='add'] { background: var(--tk-diff-added-bg, color-mix(in srgb, var(--tk-ok) 14%, transparent)); }
.tk-diff [data-kind='del'] { background: var(--tk-diff-removed-bg, color-mix(in srgb, var(--tk-danger) 14%, transparent)); }
.tk-diff mark { border-radius: min(2px, var(--tk-radius-sm)); color: inherit; }
.tk-diff [data-kind='add'] mark { background: var(--tk-diff-added-strong, color-mix(in srgb, var(--tk-ok) 32%, transparent)); }
.tk-diff [data-kind='del'] mark { background: var(--tk-diff-removed-strong, color-mix(in srgb, var(--tk-danger) 32%, transparent)); }
.tk-diff-pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); border-left: 0; }
.tk-diff-half { display: grid; grid-template-columns: var(--tkc-no) minmax(0, 1fr); column-gap: 8px; min-width: 0; padding: 0 8px; }
.tk-diff-half + .tk-diff-half { border-left: 1px solid var(--tk-border); }
.tk-diff-half[data-kind='none'] { background: color-mix(in srgb, var(--tk-text) 4%, transparent); }
.tk-diff-note, .tk-diff-empty { padding: 6px 10px; color: var(--tk-text-muted); font-family: var(--tk-font); font-style: italic; }
`,
  create(props, ctx) {
    const h = ctx.h
    const body = h('div.tk-diff-files')
    const note = h('div.tk-diff-note', { 'data-tk-part': part('note'), hidden: true })
    const root = h('div.tk-diff', { 'data-tk-part': part('root') }, body, note)
    let files: ShownFile[] = []
    let left = 0
    let seen: unknown[] = []
    let split = false
    let width = 0
    let watching = false

    const mark = (row: DiffRow) => (row.parts ? row.parts.map((p) => (p.changed ? h('mark', { text: p.text }) : p.text)) : [row.text])

    function lineRow(row: DiffRow) {
      const sign = row.type === 'add' ? '+' : row.type === 'del' ? '−' : ''
      return h(
        'div.tk-diff-line',
        { 'data-kind': row.type, 'data-tk-part': part('line') },
        h('span.tk-diff-no', { text: row.oldNo ?? '' }),
        h('span.tk-diff-no', { text: row.newNo ?? '' }),
        h('span.tk-diff-sign', { 'aria-hidden': 'true', text: sign }),
        h('span.tk-diff-text', {}, ...mark(row)),
      )
    }

    function half(row: DiffRow | null, side: 'old' | 'new') {
      if (!row) return h('div.tk-diff-half', { 'data-kind': 'none' })
      const no = side === 'old' ? row.oldNo : row.newNo
      return h('div.tk-diff-half', { 'data-kind': row.type }, h('span.tk-diff-no', { text: no ?? '' }), h('span.tk-diff-text', {}, ...mark(row)))
    }

    function fullRow(row: ShownRow) {
      return h('div.tk-diff-hunk', { 'data-kind': row.type, 'data-tk-part': part('hunk'), text: row.text })
    }

    function fileHead(file: ShownFile) {
      const line = file.rows.find((r) => r.type !== 'gap' && r.type !== 'hunk' && (r as DiffRow).line) as DiffRow | undefined
      const name = props.openable === true
        ? h('button.tk-diff-name', { type: 'button', 'data-file': file.name, 'data-line': line?.line ?? '', title: `Open ${file.name}`, text: file.name })
        : h('span.tk-diff-name', { text: file.name })
      return h('div.tk-diff-file', { 'data-tk-part': part('file') }, name, h('span.tk-diff-plus', { text: `+${file.added}`, 'aria-label': `${file.added} added` }), h('span.tk-diff-minus', { text: `−${file.removed}`, 'aria-label': `${file.removed} removed` }))
    }

    /** Draw the files: one pass into a fragment. */
    function draw() {
      const fragment = document.createDocumentFragment()
      let widest = 1
      for (const file of files) {
        for (const r of file.rows) if (r.type !== 'gap' && r.type !== 'hunk') widest = Math.max(widest, r.oldNo ?? 0, r.newNo ?? 0)
      }
      root.style.setProperty('--tkc-no', `${Math.max(2, String(widest).length)}ch`)
      for (const file of files) {
        const section = h('div.tk-diff-section')
        if (file.name) section.append(fileHead(file))
        const rows = h('div.tk-diff-body')
        if (split) {
          for (const pair of pairRows(file.rows)) {
            if (pair.kind === 'full') rows.append(fullRow(pair.row))
            else rows.append(h('div.tk-diff-pair', { 'data-tk-part': part('line') }, half(pair.left, 'old'), half(pair.right, 'new')))
          }
        } else {
          for (const row of file.rows) rows.append(row.type === 'gap' || row.type === 'hunk' ? fullRow(row) : lineRow(row))
        }
        section.append(rows)
        fragment.append(section)
      }
      if (!files.length) fragment.append(h('div.tk-diff-empty', { text: String(props.empty ?? '') }))
      body.replaceChildren(fragment)
      note.hidden = !left
      note.textContent = left ? `${left.toLocaleString('en-US')} more lines aren’t shown (at most ${DIFF_MAX_LINES.toLocaleString('en-US')}).` : ''
    }

    /** Read the props into rows again, only when what they say changed. */
    function load() {
      const now = [props.diff, props.before, props.after, props.name, props.context]
      if (now.every((v, i) => Object.is(v, seen[i]))) return false
      seen = now
      const capped = capFiles(diffFiles(props))
      files = capped.files
      left = capped.left
      return true
    }

    function layout() {
      const wanted = props.sideBySide === true && width > SIDE_BY_SIDE_MIN
      if (wanted === split) return false
      split = wanted
      root.toggleAttribute('data-split', split)
      return true
    }

    function watchWidth() {
      // Only measured once side by side is asked for; then for the component's life.
      if (watching || props.sideBySide !== true) return
      watching = true
      ctx.observeSize(root, (w) => {
        width = w
        if (layout()) draw()
      })
    }

    root.addEventListener('click', (e) => {
      const button = (e.target as Element).closest<HTMLElement>('button.tk-diff-name')
      if (!button || !root.contains(button)) return
      const line = Number(button.dataset.line)
      ctx.emit('open', { file: button.dataset.file ?? '', line: Number.isFinite(line) && line > 0 ? line : null })
    }, { signal: ctx.signal })

    root.setAttribute('data-wrap', String(props.wrap !== false))
    load()
    layout()
    draw()
    watchWidth()
    return {
      el: root,
      update(next, prev) {
        props = next
        root.setAttribute('data-wrap', String(next.wrap !== false))
        let again = load()
        if (layout()) again = true
        if (next.openable !== prev.openable || next.empty !== prev.empty) again = true
        if (again) draw()
        watchWidth()
      },
    }
  },
}
