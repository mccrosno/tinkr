// What a block's renderer is given besides its element: its text, a way to draw Markdown
// and pictures safely, and somewhere to keep what the user changed.

import type { ReplyBlockContext } from '../../plugins/api'
import { useWorkspace } from '../../stores/workspace'
import { tauriFs } from '../../workspace/fs'
import { replyMarkdown } from '../markdown'
import { loadPicture } from './picture'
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
    picture(el, address, alt = '') {
      loadPicture(el, address, alt, { root: useWorkspace().root, read: tauriFs.readBytes }, onCleanup)
    },
  }
}
