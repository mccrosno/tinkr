// The debug adapters plugins registered (`api.debug.registerAdapter`), including the ones that ship with Tinkr (src/builtins/debugAdapters.ts).

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import type { RegisteredAdapter } from '../debug/adapters'
import type { Disposable } from '../plugins/api'

export const useDebugAdapters = defineStore('debugAdapters', () => {
  const adapters = shallowRef<RegisteredAdapter[]>([])

  /** Adds an adapter; one with the same id replaces the older (a plugin that reloaded). */
  function add(adapter: RegisteredAdapter): Disposable {
    adapters.value = [...adapters.value.filter((a) => a.id !== adapter.id), adapter]
    return { dispose: () => void (adapters.value = adapters.value.filter((a) => a !== adapter)) }
  }

  return { adapters, add }
})
