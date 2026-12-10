// Where the message box is and how much is in it, for `api.ui.composer`. The box reports
// here (components/ComposerInput.vue); nothing is read from it until a plugin asks or
// listens. What is typed never comes through.

import type { ComposerState } from '../plugins/api'
import { useChat } from '../stores/chat'

/** The part of the message box this needs. */
export interface ComposerBox {
  state(): ComposerState
}

/** `nextFrame` runs `fn` before the next paint and returns what cancels that. */
export function createComposerHub(nextFrame: (fn: () => void) => () => void, empty: () => ComposerState) {
  const boxes: ComposerBox[] = []
  const listeners = new Set<(state: ComposerState) => void>()
  let cancel: (() => void) | null = null
  let last = ''

  /** The focused box, else the newest; without one, `empty`. */
  function state(): ComposerState {
    const states = boxes.map((b) => b.state())
    return states.find((s) => s.focused) ?? states.at(-1) ?? empty()
  }

  function changed() {
    if (!listeners.size || cancel) return
    cancel = nextFrame(() => {
      cancel = null
      const now = state()
      const text = JSON.stringify(now)
      if (text === last) return
      last = text
      for (const listener of listeners) listener(now)
    })
  }

  return {
    state,
    changed,
    attach(box: ComposerBox) {
      boxes.push(box)
      changed()
      return () => {
        const at = boxes.indexOf(box)
        if (at >= 0) boxes.splice(at, 1)
        changed()
      }
    },
    subscribe(listener: (state: ComposerState) => void) {
      if (!listeners.size) last = JSON.stringify(state())
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size) return
        cancel?.()
        cancel = null
      }
    },
  }
}

/** The window's own. */
export const composerHub = createComposerHub(
  (fn) => {
    const frame = requestAnimationFrame(fn)
    return () => cancelAnimationFrame(frame)
  },
  // The chat is closed: the text waiting to be sent is still there.
  () => ({ focused: false, length: useChat().draft.length, caret: null }),
)
