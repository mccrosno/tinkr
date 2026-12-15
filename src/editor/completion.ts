// Suggestions while typing. Every file suggests the words already in it (so C#, SQL and
// plain text get suggestions too); languages that have their own words (HTML tags, CSS
// properties, JavaScript keywords) add them to the same list. The Settings switch
// "Suggest words while typing" turns the whole thing off.

import { autocompletion, completeAnyWord, type Completion } from '@codemirror/autocomplete'
import { EditorState, type Extension } from '@codemirror/state'

/** Words from the document, offered in every language. */
const words = EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }])

/** The grey note on the right of a suggestion: where it came from. */
export function sourceNote(completion: Pick<Completion, 'type' | 'detail'>): string {
  if (completion.detail) return completion.detail
  switch (completion.type) {
    case 'text':
      return 'in this file'
    case 'keyword':
      return 'keyword'
    case undefined:
      return ''
    default:
      return completion.type
  }
}

export function completion(on: boolean): Extension {
  if (!on) return []
  return [
    autocompletion({
      icons: true,
      addToOptions: [
        {
          position: 100,
          render(c) {
            const note = document.createElement('span')
            note.className = 'tk-completion-source'
            note.textContent = sourceNote(c)
            return note
          },
        },
      ],
    }),
    words,
  ]
}
