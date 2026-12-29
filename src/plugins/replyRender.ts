// `api.chat.render`: a reply drawn in a plugin's element. The drawing itself is the chat's
// MessageBody, mounted by src/builtins/replyMount.ts, which is set here so this file (and
// the plugin host that uses it) needs no components.

import { shallowRef } from 'vue'
import type { CardSurface } from '../chat/cardSurface'
import type { ReplyEvent, ReplyRender, ReplyRenderOptions } from './api'

/** What the mounted component reads; each member is reactive. */
export interface ReplyView {
  text(): string
  streaming(): boolean
  surface: CardSurface
}

/** Draws into `el` and returns how to take it away. */
export type ReplyMounter = (el: HTMLElement, view: ReplyView) => () => void

let mounter: ReplyMounter | null = null
export const setReplyMounter = (mount: ReplyMounter | null) => void (mounter = mount)

export const RENDER_LIMITS = { text: 500_000, key: 200 }

/** One reply per element: drawing into it again takes the earlier one away. */
const drawn = new WeakMap<HTMLElement, () => void>()

export function renderReply(
  owner: { plugin: string; files: boolean; failed: (error: unknown) => void },
  el: HTMLElement,
  markdown: string,
  options: ReplyRenderOptions = {},
): ReplyRender {
  const checked = (text: string) => {
    if (typeof text !== 'string') throw new Error('api.chat.render: the markdown must be a string')
    if (text.length > RENDER_LIMITS.text) throw new Error(`api.chat.render: at most ${RENDER_LIMITS.text} characters`)
    return text
  }
  if (!el || typeof el.appendChild !== 'function') throw new Error('api.chat.render takes an element to draw into')
  if (!mounter) throw new Error("api.chat.render isn't ready yet")
  const text = shallowRef(checked(markdown))
  const streaming = shallowRef(!!options.streaming)
  const onEvent = shallowRef(options.onEvent)
  const key = shallowRef(String(options.key ?? '').slice(0, RENDER_LIMITS.key))
  drawn.get(el)?.()

  const surface: CardSurface = {
    plugin: owner.plugin,
    stateKey: () => `plugin:${owner.plugin}:${key.value}`,
    root: el,
    files: owner.files,
    listens: () => !!onEvent.value,
    async send(event: ReplyEvent) {
      const listener = onEvent.value
      if (!listener) return false
      try {
        // A copy, so the plugin can't change what the card holds.
        return (await listener(JSON.parse(JSON.stringify(event)) as ReplyEvent)) !== false
      } catch (e) {
        owner.failed(e)
        return false
      }
    },
  }

  let unmount: (() => void) | null = mounter(el, { text: () => text.value, streaming: () => streaming.value, surface })
  const dispose = () => {
    unmount?.()
    unmount = null
    if (drawn.get(el) === dispose) drawn.delete(el)
  }
  drawn.set(el, dispose)
  return {
    update(next, change = {}) {
      if (!unmount) return
      text.value = checked(next)
      if (change.streaming !== undefined) streaming.value = !!change.streaming
      if (change.key !== undefined) key.value = String(change.key).slice(0, RENDER_LIMITS.key)
    },
    dispose,
  }
}
