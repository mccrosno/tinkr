// Plugins' marks on lines (`api.editor.decorate`): checking what they gave, putting the
// marks of one file together line by line, and the CodeMirror extension that draws them.

import { RangeSet, StateField, type ChangeDesc, type EditorState, type Extension, type Range, type Text } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, ViewPlugin, gutter, type DecorationSet } from '@codemirror/view'
import type { LineDecoration } from '../plugins/api'

/** The most one handle may hold: each is an object per line on screen. */
export const MAX_DECORATIONS = 5000
/** The most lines marked in all, counting each once per decoration over it: ranges overlapping would otherwise freeze the window. */
export const MAX_MARKED_LINES = 50_000

const lineNumber = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1

/** A copy of what a plugin gave, with only what's usable. Throws for anything else. */
export function checkDecorations(list: unknown): LineDecoration[] {
  if (!Array.isArray(list)) throw new Error('editor.decorate takes a list of { line, toLine?, className?, gutter?, gutterClassName?, onGutterClick?, title? }')
  if (list.length > MAX_DECORATIONS) throw new Error(`editor.decorate: at most ${MAX_DECORATIONS} decorations`)
  return list.map((d: unknown) => {
    const { line, toLine, className, gutter, gutterClassName, onGutterClick, title } = (d ?? {}) as Record<string, unknown>
    if (!lineNumber(line)) throw new Error('editor.decorate: each decoration needs a "line", 1 or more')
    if (toLine !== undefined && (!lineNumber(toLine) || toLine < line)) throw new Error('editor.decorate: "toLine" must be a line at or after "line"')
    for (const [name, value] of Object.entries({ className, gutter, gutterClassName, title })) {
      if (value !== undefined && typeof value !== 'string') throw new Error(`editor.decorate: "${name}" must be text`)
    }
    if (onGutterClick !== undefined && (typeof onGutterClick !== 'function' || !gutter)) {
      throw new Error('editor.decorate: "onGutterClick" is a function, on a decoration with a "gutter" to click')
    }
    return {
      line,
      ...(onGutterClick ? { onGutterClick: onGutterClick as LineDecoration['onGutterClick'] } : {}),
      ...(toLine === undefined ? {} : { toLine }),
      ...(className ? { className: className as string } : {}),
      // One or two characters, counted as the user sees them (not halves of an emoji).
      ...(gutter ? { gutter: Array.from(gutter as string).slice(0, 2).join('') } : {}),
      ...(gutterClassName ? { gutterClassName: gutterClassName as string } : {}),
      ...(title ? { title: title as string } : {}),
    }
  })
}

export interface LineMark {
  className: string
  gutter: string
  gutterClassName: string
  onGutterClick?: LineDecoration['onGutterClick']
  title: string
}

/** What each marked line of a document `lineCount` lines long gets, by line number, in order. */
export function lineMarks(list: readonly LineDecoration[], lineCount: number): Map<number, LineMark> {
  const marks = new Map<number, LineMark>()
  let left = MAX_MARKED_LINES
  for (const d of list) {
    const to = Math.min(d.toLine ?? d.line, lineCount)
    for (let line = d.line; line <= to && left > 0; line++, left--) {
      const mark = marks.get(line) ?? { className: '', gutter: '', gutterClassName: '', title: '' }
      if (d.className) mark.className = mark.className ? `${mark.className} ${d.className}` : d.className
      // The margin has room for one mark: the first wins, and every title is kept.
      if (d.gutter && !mark.gutter && line === d.line) {
        mark.gutter = d.gutter
        mark.gutterClassName = d.gutterClassName ?? ''
        if (d.onGutterClick) mark.onGutterClick = d.onGutterClick
      }
      if (d.title) mark.title = mark.title ? `${mark.title}\n${d.title}` : d.title
      marks.set(line, mark)
    }
  }
  return new Map([...marks].sort((a, b) => a[0] - b[0]))
}

class PluginMark extends GutterMarker {
  constructor(
    readonly text: string,
    readonly title: string,
    readonly classes: string,
    readonly click?: LineDecoration['onGutterClick'],
  ) {
    super()
  }
  eq(other: PluginMark) {
    return other.text === this.text && other.title === this.title && other.classes === this.classes && !other.click === !this.click
  }
  toDOM() {
    const el = document.createElement('span')
    el.className = this.classes ? `tk-line-mark ${this.classes}` : 'tk-line-mark'
    el.dataset.tkPart = 'editor.mark'
    if (this.click) el.dataset.tkState = 'clickable'
    el.textContent = this.text
    if (this.title) el.title = this.title
    return el
  }
}

/** Where line `line` of `before` is after an edit: marks go with their line's text. */
export function lineAfterEdit(before: Text, after: Text, changes: ChangeDesc, line: number): number {
  if (line > before.lines) return line
  // 1: text put in at the very start of the line (Enter there) pushes the mark along with it.
  return after.lineAt(changes.mapPos(before.line(line).from, 1)).number
}

/**
 * The same for a file read again from disk, where all there is to go by is the two texts:
 * lines above and below what changed keep their place in it, lines inside it their number.
 */
export function lineAfterReload(before: Text, after: Text): (line: number) => number {
  const old = before.toString().split('\n')
  const now = after.toString().split('\n')
  const most = Math.min(old.length, now.length)
  let head = 0
  while (head < most && old[head] === now[head]) head++
  let tail = 0
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++
  return (line) => {
    if (line <= head || line > old.length) return line
    if (line > old.length - tail) return line + now.length - old.length
    return Math.min(line, now.length)
  }
}

/** A plugin's claim on the margin itself (`api.editor.registerMargin`). */
export interface MarginClaim {
  /** Shown faintly in an empty spot under the pointer. */
  hint: string
  onClick(at: { path: string; line: number }): void
}

/** Names the margin column for themes: CodeMirror makes the element, so it's tagged afterwards. */
const nameMargin = (clickable: boolean) =>
  ViewPlugin.define((view) => {
    const tag = () =>
      view.requestMeasure({
        key: 'tk-plugin-margin',
        read: () => view.dom.querySelector<HTMLElement>('.tk-plugin-gutter'),
        write: (el) => {
          if (!el) return
          el.dataset.tkPart = 'editor.margin'
          if (clickable) el.dataset.tkState = 'clickable'
          else delete el.dataset.tkState
        },
      })
    tag()
    return { update: tag }
  })

const look = EditorView.baseTheme({
  // The color is the margin's, so a rule on a mark itself (a plugin's class, a theme) wins.
  '.tk-plugin-gutter': { minWidth: '18px', textAlign: 'center', color: 'var(--tk-accent)' },
  '.tk-line-mark[data-tk-state~="clickable"]': { cursor: 'pointer' },
  '.tk-plugin-gutter[data-tk-state~="clickable"]': { cursor: 'pointer' },
  // `--tk-margin-hint` is only set when a plugin gave a hint; without it nothing is drawn.
  '.tk-plugin-gutter .cm-gutterElement:empty:hover::after': { content: 'var(--tk-margin-hint)', opacity: '0.4' },
})

function build(state: EditorState, list: readonly LineDecoration[]) {
  const lines: Range<Decoration>[] = []
  const margin: Range<GutterMarker>[] = []
  for (const [number, mark] of lineMarks(list, state.doc.lines)) {
    const { from } = state.doc.line(number)
    if (mark.className || mark.title) {
      lines.push(Decoration.line({ ...(mark.className ? { class: mark.className } : {}), ...(mark.title ? { attributes: { title: mark.title } } : {}) }).range(from))
    }
    if (mark.gutter) margin.push(new PluginMark(mark.gutter, mark.title, mark.gutterClassName, mark.onGutterClick).range(from))
  }
  return { lines: Decoration.set(lines), margin: RangeSet.of(margin) }
}

/** The click handler of the mark on the line starting at `from`, if it has one. */
export function markClickAt(margin: RangeSet<GutterMarker>, from: number) {
  let click: LineDecoration['onGutterClick']
  margin.between(from, from, (at, _to, mark) => {
    if (at === from && mark instanceof PluginMark) click = mark.click
  })
  return click
}

/**
 * The marks as an extension. They move with the text as it's edited; a new extension
 * (the plugin set them again, or their lines moved) goes by line numbers afresh.
 * `claims` are the plugins that want clicks on the margin where there's no mark to click.
 */
export function pluginMarks(list: readonly LineDecoration[], path = '', claims: readonly MarginClaim[] = []): Extension {
  if (!list.length && !claims.length) return []
  const field = StateField.define<{ lines: DecorationSet; margin: RangeSet<GutterMarker> }>({
    create: (state) => build(state, list),
    update: (value, tr) => (tr.docChanged ? { lines: value.lines.map(tr.changes), margin: value.margin.map(tr.changes) } : value),
    provide: (f) => EditorView.decorations.from(f, (value) => value.lines),
  })
  const hint = claims.find((c) => c.hint)?.hint
  // The margin only takes room if something is in it, or may be put there.
  const margin =
    claims.length || list.some((d) => d.gutter)
      ? [
          gutter({
            class: 'tk-plugin-gutter',
            markers: (view) => view.state.field(field).margin,
            // So every line has a spot to hover and click.
            renderEmptyElements: claims.length > 0,
            domEventHandlers: {
              // The whole cell on that line counts: the symbol alone is a small target.
              mousedown(view, block, event) {
                const mouse = event as MouseEvent
                // Below the last line CodeMirror still names the last line.
                if (mouse.button !== 0 || mouse.clientY - view.documentTop > block.bottom) return false
                const own = markClickAt(view.state.field(field).margin, block.from)
                if (!own && !claims.length) return false
                event.preventDefault()
                const at = { path, line: view.state.doc.lineAt(block.from).number }
                // A mark that takes clicks keeps them; anywhere else is for whoever claimed the margin.
                if (own) own({ ...at })
                else for (const claim of claims) claim.onClick({ ...at })
                return true
              },
            },
          }),
          nameMargin(claims.length > 0),
          hint ? EditorView.editorAttributes.of({ style: `--tk-margin-hint: ${JSON.stringify(hint)}` }) : [],
        ]
      : []
  return [field, margin, look]
}
