// The parts of the editor that follow Settings: its shortcuts (stores/keybindings.ts)
// and the font size, indentation and line wrapping (app/preferences.ts).

import { Prec, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { indentUnit } from '@codemirror/language'
import { prefs } from '../app/preferences'
import { bracketColors } from './bracketColors'
import { completion } from './completion'
import { minimap } from './minimap'
import { useKeybindings, type EditorShortcutId } from '../stores/keybindings'

/**
 * Run the editor's shortcuts, whatever keys they're on now (read at each key press).
 * Highest precedence, so a binding wins over CodeMirror's own use of the key. A handler
 * that returns true also stops the app's shortcuts from seeing it.
 */
export function editorShortcuts(actions: Record<EditorShortcutId, () => void>): Extension {
  return Prec.highest(
    EditorView.domEventHandlers({
      keydown(e) {
        const id = useKeybindings().editorShortcutForKey(e)
        if (!id) return false
        e.preventDefault()
        actions[id]()
        return true
      },
    }),
  )
}

/** The extensions for the current preferences. Reconfigure a compartment with this when they change. */
export function editorPreferences(fits = true): Extension {
  return [
    minimap({ on: prefs.minimap.get(), fits, text: prefs.minimapText.get() }),
    indentUnit.of(' '.repeat(prefs.indentSize.get())),
    prefs.wordWrap.get() ? EditorView.lineWrapping : [],
    prefs.bracketColors.get() ? bracketColors : [],
    completion(prefs.autocomplete.get()),
    EditorView.theme({ '&': { fontSize: `${prefs.editorFontSize.get()}px` } }),
  ]
}
