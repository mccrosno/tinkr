// Whether a plugin's view is available for the file in front, and whether it's showing.
// Like the Markdown preview (markdownPreview.ts): a file under review shows its text,
// since that's where the changes are.

import { useEditor, type Tab } from '../stores/editor'
import { useEditorExtras, type FileViewerEntry } from '../stores/editorExtras'
import { useReview } from '../stores/review'
import { samePath } from '../workspace/fs'

/** Is the file showing changes (Claude's, or against git)? */
export function showingChanges(tab: Tab) {
  return !!useReview().find(tab.path) || Object.keys(useEditor().compare).some((p) => samePath(p, tab.path))
}

export interface FileView {
  viewer: FileViewerEntry | null
  showing: boolean
  /** Why it can't be switched to, if it can't. */
  blocked: string
  /** There's text to switch to (not a binary or oversized file). */
  hasText: boolean
}

export function pluginFileView(): FileView {
  const tab = useEditor().active
  const viewer = tab && !tab.untitled ? useEditorExtras().viewerFor(tab.path) : null
  if (!tab || !viewer) return { viewer: null, showing: false, blocked: '', hasText: false }
  const reviewing = showingChanges(tab)
  return {
    viewer,
    showing: !reviewing && (!!tab.unsupported || !tab.asText),
    blocked: reviewing ? `Showing the changes: finish reviewing them to see ${viewer.title}` : '',
    hasText: !tab.unsupported,
  }
}

export function toggleFileView() {
  const { viewer, blocked, hasText } = pluginFileView()
  const tab = useEditor().active
  if (tab && viewer && !blocked && hasText) tab.asText = !tab.asText
}
