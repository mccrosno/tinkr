// The typed side of the host contract (shared/host.ts): turns the raw bridge the preload puts on `window.tinkrHost` into
// `host.fs.readText({ path })`, listeners for the events the main process pushes, and streams. It takes the bridge as an
// argument, so tests can hand it a fake; src/host/index.ts is the one that uses the real window.

import { FIRST_STREAM_ID, HOST_COMMAND_NAMES, type HostApi, type HostBridge, type HostEvents, type HostStreams, type StreamId } from '../../shared/host'

export interface HostStream {
  /** Pass this as `stream` to the command that starts the stream. */
  id: StreamId
  /** Stop listening. Call it when the thing the stream belongs to has ended. */
  close(): void
}

export interface Host {
  /** Every command, grouped by the part of its name before the dot. A failure rejects with the plain-string reason. */
  api: HostApi
  /** Listen for an event the main process pushes; returns the function that stops listening. */
  on<K extends keyof HostEvents>(event: K, listener: (payload: HostEvents[K]) => void): () => void
  /**
   * Listen for the messages of a stream, before starting the command that produces them (messages can arrive as soon as it starts).
   * `kind` only says what the messages are, for the types; it isn't sent.
   */
  openStream<K extends keyof HostStreams>(kind: K, listener: (message: HostStreams[K]) => void): HostStream
}

export function createHost(bridge: HostBridge): Host {
  const groups: Record<string, Record<string, (args?: unknown) => Promise<unknown>>> = {}
  for (const name of HOST_COMMAND_NAMES) {
    const [area, command] = name.split('.') as [string, string]
    ;(groups[area] ??= {})[command] = async (args?: unknown) => {
      const reply = await bridge.invoke(name, args ?? null)
      // The main process answers in an envelope so Electron doesn't log every ordinary failure; the page expects a rejection with the text.
      if ('e' in reply) throw reply.e
      return reply.v
    }
  }

  let nextStream = FIRST_STREAM_ID
  return {
    api: groups as unknown as HostApi,
    on: (event, listener) => bridge.onEvent(event, (payload) => listener(payload as never)),
    openStream(_kind, listener) {
      const id = nextStream++
      const stop = bridge.onStream(id, (message) => listener(message as never))
      return { id, close: stop }
    },
  }
}
