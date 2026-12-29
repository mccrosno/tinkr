// Draws `api.chat.render`: the chat's own MessageBody as a small app of its own, sharing
// Tinkr's stores, in a part of its own inside the plugin's element.

import { createApp, h } from 'vue'
import MessageBody from '../components/MessageBody.vue'
import { vueErrorHandler } from '../app/devMode'
import { CARD_SURFACE } from '../chat/cardSurface'
import { pinia } from '../pinia'
import type { ReplyMounter } from '../plugins/replyRender'

export const mountReply: ReplyMounter = (el, view) => {
  const root = document.createElement('div')
  root.dataset.tkPart = 'chat.render'
  root.className = 'tk-reply-render'
  el.append(root)
  const app = createApp({ render: () => h(MessageBody, { text: view.text(), streaming: view.streaming() }) })
  app.config.errorHandler = vueErrorHandler
  app.use(pinia)
  app.provide(CARD_SURFACE, view.surface)
  app.mount(root)
  return () => {
    app.unmount()
    root.remove()
  }
}
