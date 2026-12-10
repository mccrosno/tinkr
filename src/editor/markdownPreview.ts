// Whether the file in front can be previewed as Markdown, and whether it is. A file under
// review (or compared with a branch) shows its text, since that's where the changes are.

import { isMarkdownName, useEditor } from '../stores/editor'
import { useReview } from '../stores/review'
import { samePath } from '../workspace/fs'

export function markdownPreview() {
  const editor = useEditor()
  const tab = editor.active
  if (!tab || tab.unsupported || !isMarkdownName(tab.name)) return { available: false, showing: false, blocked: '' }
  const reviewing = !!useReview().find(tab.path) || Object.keys(editor.compare).some((p) => samePath(p, tab.path))
  return { available: true, showing: !reviewing && !!tab.preview, blocked: reviewing ? 'Showing the changes: finish reviewing them to preview' : '' }
}

export function toggleMarkdownPreview() {
  const { available, blocked } = markdownPreview()
  const tab = useEditor().active
  if (tab && available && !blocked) tab.preview = !tab.preview
}
