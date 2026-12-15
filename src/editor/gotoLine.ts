// Go to line (Ctrl+G): a bar at the top of the editor, drawn like the find bar. Type a line,
// or line:column, and the editor goes there while you type. Enter keeps the place, Esc goes
// back to where you were. CodeMirror's own Go to line is a plain dialog; this replaces it.

import { EditorSelection, StateEffect, StateField, type Text } from '@codemirror/state'
import { EditorView, keymap, showPanel, type Panel } from '@codemirror/view'
import { UI_ICONS } from '../builtins/icons'
import { element, iconOf } from './panelDom'

export interface GotoPlace {
  line: number
  column: number
}

export interface GotoResult {
  /** Where the text goes to; null when it names no place. */
  place: GotoPlace | null
  /** What the bar says under the text: where it goes, or what to type. */
  hint: string
}

/**
 * What a typed "go to" means in a document whose cursor is at `from`:
 * "42" is line 42, "42:8" line 42 column 8, ":8" column 8 of this line, "+5" and "-5" lines
 * down and up from here. A line past the end is the last line, a column past the end the end.
 */
export function parseGoto(text: string, doc: Text, from: GotoPlace): GotoResult {
  const lines = doc.lines
  const typed = text.trim()
  const ask = { place: null, hint: `Type a line from 1 to ${lines}, or line:column` } satisfies GotoResult
  if (!typed) return ask
  const relative = /^([+-])(\d+)$/.exec(typed)
  const absolute = /^(\d+)?(?::(\d+)?)?$/.exec(typed)
  let line: number
  let column = 1
  if (relative) line = from.line + (relative[1] === '+' ? 1 : -1) * Number(relative[2])
  else if (absolute && (absolute[1] || absolute[2])) {
    line = absolute[1] ? Number(absolute[1]) : from.line
    if (absolute[2]) column = Number(absolute[2])
  } else return { place: null, hint: 'Not a line number. Try 42, 42:8 or +5' }

  const clamped = Math.min(Math.max(line, 1), lines)
  const length = doc.line(clamped).length
  const col = Math.min(Math.max(column, 1), length + 1)
  const note = clamped !== line ? (clamped === lines ? ' (the last line)' : ' (the first line)') : ''
  return { place: { line: clamped, column: col }, hint: `Line ${clamped} of ${lines}${note} · column ${col}` }
}

/** The document position of a line and column (1-based), as CodeMirror counts it. */
export const positionOf = (doc: Text, place: GotoPlace) => doc.line(place.line).from + place.column - 1

const toggle = StateEffect.define<boolean>()
const open = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((on, e) => (e.is(toggle) ? e.value : on), value),
  provide: (field) => showPanel.from(field, (on) => (on ? createPanel : null)),
})

function createPanel(view: EditorView): Panel {
  const startedAt = view.state.selection
  const here = (): GotoPlace => {
    const head = view.state.selection.main.head
    const line = view.state.doc.lineAt(head)
    return { line: line.number, column: head - line.from + 1 }
  }
  let origin = here()

  const field = element('input', '', { type: 'text', placeholder: `Line (1–${view.state.doc.lines})`, 'aria-label': 'Go to line', spellcheck: 'false', 'data-testid': 'goto-input' })
  const hint = element('span', 'tk-goto-hint', { role: 'status', 'data-testid': 'goto-hint' })
  const close = element('button', 'tk-icon-button', { type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', 'data-testid': 'goto-close' }, iconOf(UI_ICONS.close))
  const dom = element('div', 'tk-find tk-goto', { 'data-testid': 'goto-panel', 'data-tk-part': 'editor.goto' }, element('div', 'tk-find-box', {}, field), hint, element('span', 'tk-goto-fill'), close)

  /** Move to what is typed, without taking the focus from the box. */
  function preview() {
    const result = parseGoto(field.value, view.state.doc, origin)
    hint.textContent = result.hint
    hint.classList.toggle('bad', !result.place && !!field.value.trim())
    field.closest('.tk-find-box')?.classList.toggle('bad', !result.place && !!field.value.trim())
    if (!result.place) return
    const pos = positionOf(view.state.doc, result.place)
    view.dispatch({ selection: EditorSelection.cursor(pos), effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
  }

  function finish(keep: boolean) {
    if (!keep) {
      const doc = view.state.doc.length
      const ranges = startedAt.ranges.every((r) => r.to <= doc)
      view.dispatch({ selection: ranges ? startedAt : EditorSelection.cursor(0), effects: [toggle.of(false), EditorView.scrollIntoView(startedAt.main.head, { y: 'center' })] })
    } else view.dispatch({ effects: toggle.of(false) })
    view.focus()
  }

  field.addEventListener('input', preview)
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      finish(true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      finish(false)
    } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyG') {
      e.preventDefault()
      field.select()
    }
  })
  close.addEventListener('click', () => finish(false))
  hint.textContent = parseGoto('', view.state.doc, origin).hint

  return {
    dom,
    top: true,
    mount() {
      origin = here()
      field.focus()
      field.select()
    },
  }
}

/** Open the bar, or, if it is open, select what is typed in it. */
export function openGoto(view: EditorView): boolean {
  const input = view.dom.querySelector<HTMLInputElement>('[data-testid=goto-input]')
  if (input) {
    input.focus()
    input.select()
  } else view.dispatch({ effects: toggle.of(true) })
  return true
}

/** Ctrl+G, and CodeMirror's own Ctrl+Alt+G, open the bar (F3 and Enter in the find bar still go to the next match). */
export const gotoLine = [
  open,
  keymap.of([{ key: 'Mod-g', mac: 'Mod-g', scope: 'editor search-panel', run: openGoto, preventDefault: true }, { key: 'Mod-Alt-g', run: openGoto, preventDefault: true }]),
]
