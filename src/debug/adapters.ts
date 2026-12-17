// Debug adapters, as the debugger sees them: what a plugin registered (`api.debug.registerAdapter`) made safe to call. Plain data and
// functions; the list lives in `stores/debugAdapters.ts`.

import type { DapTransport } from './dap'

/** A running adapter: a way to open a connection to it (js-debug wants one per session) and a way to end it. */
export interface AdapterConnector {
  /** The first call is the main session's connection; later ones are for sessions the adapter asks for (`startDebugging`). */
  connect(): Promise<DapTransport>
  /** Ends the adapter and everything it started. */
  stop(): Promise<void>
  /** False when the adapter can't open a second connection (a stdio adapter): a request for a child session is refused. */
  readonly multiple: boolean
}

export interface DebugFile {
  path: string
  /** The open folder, or null. */
  root: string | null
}

export interface RegisteredAdapter {
  /** `plugin:id` */
  id: string
  plugin: string
  name: string
  /** Lower case, no dot. The files it can debug, and where breakpoints can be set. */
  extensions: string[]
  /** What to ask the adapter to do with the configuration: `launch` unless it only attaches. */
  request: 'launch' | 'attach'
  /** Whether this computer has what the adapter needs; a button for a file it can't debug is greyed with the reason. Resolves with null when fine. */
  problem?(): Promise<string | null>
  start(context: { root: string | null }): Promise<AdapterConnector>
  /** The body of `launch`, for debugging this file; null when this adapter can't (a file that is not a program). */
  launch(file: DebugFile): Promise<Record<string, unknown> | null>
}

export const fileEnding = (path: string) => {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** The adapter for a file: the one registered last wins (a plugin can take over a language), among those that list its ending. */
export function adapterFor(adapters: readonly RegisteredAdapter[], path: string): RegisteredAdapter | null {
  const ending = fileEnding(path)
  return ending ? (adapters.findLast((a) => a.extensions.includes(ending)) ?? null) : null
}

/** Every file ending any adapter handles (where the margin takes clicks for breakpoints). */
export const debuggableEndings = (adapters: readonly RegisteredAdapter[]) => [...new Set(adapters.flatMap((a) => a.extensions))]
