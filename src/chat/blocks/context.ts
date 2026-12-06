// What a block's renderer is given besides its element: its text, a way to draw Markdown
// and pictures safely, and somewhere to keep what the user changed.

import type { ReplyBlockContext } from '../../plugins/api'
import { useChat } from '../../stores/chat'
import { imageItem, useViewer } from '../../stores/viewer'
import { useWorkspace } from '../../stores/workspace'
import { tauriFs } from '../../workspace/fs'
import { watch } from 'vue'
import { replyMarkdown } from '../markdown'
import { isLastReply } from './next'
import { loadPicture } from './picture'
import { shownPicture } from './shown'
import { blockState } from './state'

export function blockContext(name: string, title: string, source: string, onCleanup: (cleanup: () => void) => void): ReplyBlockContext {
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
      const can = () => !chat.busy && !chat.blocker && !chat.draftAttachments.length && !chat.draftRefs.length && isLastReply(chat.messages, source)
      onCleanup(watch(can, onChange, { immediate: true, flush: 'post' }))
    },
    picture(el, address, alt = '') {
      const files = {
        root: useWorkspace().root,
        read: tauriFs.readBytes,
        shown: (wanted: string) => shownPicture(useChat().messages, wanted),
        // The viewer takes data: and blob: pictures only, which is all that isn't from the web.
        enlarge: /^https?:/i.test(address) ? undefined : (src: string, title: string) => useViewer().open(imageItem({ src, title: title || 'Picture' }, 'tinkr')),
      }
      loadPicture(el, address, alt, files, onCleanup)
    },
  }
}
