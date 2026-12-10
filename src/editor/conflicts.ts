// Buttons above each conflict git left in a file: keep one side, both, or ask Claude.

import { StateField, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { conflictBlocks, type ConflictBlock } from '../git/parse'

export interface ConflictActions {
  /** What the two halves are, for the buttons. */
  sides(): { first: string; second: string }
  ask(): void
}

class Choices extends WidgetType {
  constructor(private block: ConflictBlock, private names: { first: string; second: string }, private actions: ConflictActions) {
    super()
  }

  eq(other: Choices) {
    return this.block.from === other.block.from && this.block.to === other.block.to && this.block.first === other.block.first && this.block.second === other.block.second && this.names.first === other.names.first
  }

  toDOM(view: EditorView) {
    const row = document.createElement('div')
    row.className = 'cm-tk-conflict'
    const button = (text: string, run: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'tk-button'
      b.textContent = text
      b.addEventListener('click', run)
      row.append(b)
    }
    const { from, to, first, second } = this.block
    // An ordinary edit: it can be undone, and nothing is saved until the user saves.
    const keep = (insert: string) => view.dispatch({ changes: { from, to, insert }, userEvent: 'input' })
    button(`Keep ${this.names.first}`, () => keep(first))
    button(`Keep ${this.names.second}`, () => keep(second))
    button('Keep both', () => keep(first + second))
    button('Ask Claude', this.actions.ask)
    return row
  }
}

export function conflictChoices(actions: ConflictActions): Extension {
  const find = (state: EditorState): DecorationSet => {
    const names = actions.sides()
    return Decoration.set(
      conflictBlocks(state.doc.toString()).map((block) => Decoration.widget({ widget: new Choices(block, names, actions), block: true, side: -1 }).range(block.from)),
    )
  }
  const field = StateField.define<DecorationSet>({
    create: find,
    update: (value, tr) => (tr.docChanged ? find(tr.state) : value),
    provide: (f) => EditorView.decorations.from(f),
  })
  return [
    field,
    EditorView.baseTheme({ '.cm-tk-conflict': { display: 'flex', flexWrap: 'wrap', gap: '5px', padding: '4px 6px' }, '.cm-tk-conflict .tk-button': { fontSize: 'calc(12px * var(--tk-text-scale))', minHeight: '22px', padding: '0 10px' } }),
  ]
}
