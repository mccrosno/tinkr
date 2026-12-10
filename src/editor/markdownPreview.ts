// Whether the file in front can be previewed as Markdown, and whether it is. A file under
// review (or compared with a branch) shows its text, since that's where the changes are.
// A plugin's view for Markdown files (fileView.ts) takes the preview's place.

import { isMarkdownName, useEditor } from '../stores/editor'
import { useEditorExtras } from '../stores/editorExtras'
import { showingChanges } from './fileView'

export function markdownPreview() {
  const editor = useEditor()
  const tab = editor.active
  if (!tab || tab.unsupported || !isMarkdownName(tab.name) || (!tab.untitled && useEditorExtras().viewerFor(tab.path))) {
    return { available: false, showing: false, blocked: '' }
  }
  const reviewing = showingChanges(tab)
  return { available: true, showing: !reviewing && !!tab.preview, blocked: reviewing ? 'Showing the changes: finish reviewing them to preview' : '' }
}

export function toggleMarkdownPreview() {
  const { available, blocked } = markdownPreview()
  const tab = useEditor().active
  if (tab && available && !blocked) tab.preview = !tab.preview
}
