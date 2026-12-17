// The language servers plugins registered (`api.editor.registerLanguageServer`), including the ones that ship with Tinkr
// (src/builtins/languageServers.ts). The editor's LSP manager (src/editor/lsp/service.ts) reads this list.

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import type { ServerDef } from '../editor/lsp/manager'
import type { Disposable } from '../plugins/api'

export interface RegisteredServer extends ServerDef {
  /** The plugin that added it (for Settings). */
  plugin: string
}

export const useLanguageServers = defineStore('languageServers', () => {
  const servers = shallowRef<RegisteredServer[]>([])

  /** Adds a server; one with the same id replaces the older (a plugin that reloaded). */
  function add(server: RegisteredServer): Disposable {
    servers.value = [...servers.value.filter((s) => s.id !== server.id), server]
    return { dispose: () => void (servers.value = servers.value.filter((s) => s !== server)) }
  }

  return { servers, add }
})
