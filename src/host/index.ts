// The host as the rest of the page uses it: `import { host } from '@/host'`-style, then `await host.fs.readText({ path })`.
// Built on the bridge electron/preload.cjs puts on `window.tinkrHost`; see shared/host.ts for every command, event and stream.

import type { HostBridge } from '../../shared/host'
import { createHost } from './client'

declare global {
  interface Window {
    /** Put there by electron/preload.cjs. Missing in a plain browser (the perf harness) and in tests. */
    tinkrHost?: HostBridge
  }
}

/** Where there is no main process to ask: every command fails with a message that says so, instead of the page failing to load. */
const absent: HostBridge = {
  invoke: async () => ({ e: 'Tinkr is not running in its window, so there is no host to ask.' }),
  onEvent: () => () => {},
  onStream: () => () => {},
}

const { api, on, openStream } = createHost((typeof window !== 'undefined' && window.tinkrHost) || absent)

export const host = api
export const onHostEvent = on
export { openStream }
export type { Host, HostStream } from './client'
