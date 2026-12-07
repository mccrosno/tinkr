// What a block's renderer is given besides its element: its text, a way to draw Markdown
// and pictures safely, and somewhere to keep what the user changed.

import { pictureSites } from '../../app/pictureSites'
import { useChat } from '../../stores/chat'
import { imageItem, useViewer, webImageItem } from '../../stores/viewer'
import { useWorkspace } from '../../stores/workspace'
import { openInEditor, openOutsideFile } from '../../app/openFile'
import { replyLink } from '../links'
import type { DiffContext } from './diff'
import { tauriFs } from '../../workspace/fs'
import { watch } from 'vue'
import { replyMarkdown } from '../markdown'
import { isLastReply, onlyWaiting } from './next'
import type { BuiltInContext } from './nextCard'
import { loadPicture } from './picture'
import { isAllowedSite } from './sites'
import { shownPicture } from './shown'
import { blockState } from './state'

export function blockContext(name: string, title: string, source: string, onCleanup: (cleanup: () => void) => void): BuiltInContext & DiffContext {
  return {
    source,
    title,
    state: blockState(name, source),
    markdown(el, text) {
      // Safe as HTML: this renderer escapes any in the text.
      el.innerHTML = replyMarkdown.render(text)
    },
    reply: (text) => useChat().send(text),
    canReply(onChange) {
      const chat = useChat()
      const free = () => !chat.busy || onlyWaiting(chat.messages, chat.backgroundTasks)
      const can = () => free() && !chat.blocker && !chat.draftAttachments.length && !chat.draftRefs.length && isLastReply(chat.messages, source)
      onCleanup(watch(can, onChange, { immediate: true, flush: 'post' }))
    },
    openFile(path, line) {
      // As for a file link in a reply: one outside the open folder is asked about first.
      const link = replyLink(line ? `${path}:${line}` : path, useWorkspace().root)
      if (link.kind === 'file') void openInEditor(link.path, link.line)
      else if (link.kind === 'outside') void openOutsideFile(link.path, link.line)
    },
    onSendKey(press) {
      const chat = useChat()
      const listen = (e: KeyboardEvent) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.isComposing) return
        // Anything typed is what Ctrl+Enter is for, and elsewhere (editor, terminal) it isn't ours.
        const target = e.target as Element
        if (chat.draft.trim() || (target !== document.body && !target.closest('[data-tk-part~="chat"]'))) return
        if (!press()) return
        e.preventDefault()
        e.stopPropagation()
      }
      // Capture, so the empty message box doesn't take the key first.
      window.addEventListener('keydown', listen, true)
      onCleanup(() => window.removeEventListener('keydown', listen, true))
    },
    picture(el, address, alt = '') {
      const files = {
        root: useWorkspace().root,
        read: tauriFs.readBytes,
        shown: (wanted: string) => shownPicture(useChat().messages, wanted),
        allowed: (host: string) => isAllowedSite(host, pictureSites.get()),
        remember: (host: string) => pictureSites.allow(host),
        // A web picture is only drawn after the user pressed to load it (or allowed its site), so zooming it loads nothing new.
        enlarge: (src: string, title: string) =>
          useViewer().open(/^https?:/i.test(src) ? webImageItem({ src, title: title || 'Picture' }, 'tinkr') : imageItem({ src, title: title || 'Picture' }, 'tinkr')),
      }
      loadPicture(el, address, alt, files, onCleanup)
    },
  }
}
