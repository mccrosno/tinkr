// The host contract: every call the page can make to Electron's main process, and everything the
// main process can push back. Both sides import this file, the way both sides of the sidecar's
// stdio protocol import shared/protocol.ts.
//
// Until 3.2.0 the page called Tauri's JavaScript API and electron/preload.cjs pretended to be
// Tauri (it faked `window.__TAURI_INTERNALS__`). This file replaces that: one name, one argument
// type and one result type for each thing the page can ask for. Nothing here is Tauri's.
//
// Rules for this file:
// - No imports from src/ or electron/. Types the page already had (a box, a key chord, a
//   program request) are defined here, and src/ imports them from here.
// - A failed command rejects with a plain string: the text the page shows ("forbidden path: ...").
//   The page does `String(e)` on it in many places, so it must not become an Error, whose
//   String() would add "Error: " in front.
// - Bytes are `Uint8Array`. A command that takes a function in Tauri (a Channel) takes a `stream`
//   id here, and the main process pushes that stream's messages (see `HostStreams`).
// - Changing the shape of a command or event: update both sides in the same change, and add the
//   command to HOST_COMMAND_NAMES (a type check fails until the list and the table agree).

// ---------------------------------------------------------------------------
// Shapes shared with the page
// ---------------------------------------------------------------------------

/** A rectangle in pixels. The page also calls this a `Rect` (plugins' API) and a `Box` (the Browser panel). */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** A key press for the Browser panel: a Windows virtual-key code plus modifiers. */
export interface Chord {
  key: number
  ctrl: boolean
  shift: boolean
  alt: boolean
}

/** What a chat's page reports, pushed as `browser.event` (with the chat it is about). */
export type BrowserEvent = BrowserEventBody & { chat?: string }
type BrowserEventBody =
  | { type: 'url'; url: string }
  | { type: 'title'; title: string }
  | { type: 'loading'; loading: boolean }
  | { type: 'history'; canBack: boolean; canForward: boolean }
  | { type: 'focus'; focused: boolean }
  | ({ type: 'key' } & Chord)
  | { type: 'download'; url: string }
  | { type: 'external'; url: string }
  | { type: 'devtools'; method: string; params: string }
  | { type: 'crashed' }
  | { type: 'frame'; data: string }

export type BrowserAction = 'back' | 'forward' | 'reload' | 'stop' | 'focus' | 'unfocus' | 'devtools' | 'clear'

/** What the window shows behind it. "clear" is nothing. Only Windows 11 has the others. */
export type Backdrop = 'clear' | 'blur' | 'acrylic' | 'mica'

/** `{ lastProject, recentProjects }` of config.json; folders that no longer exist are already left out. */
export interface AppConfig {
  lastProject: string | null
  recentProjects: string[]
}

/** What a file or folder is, for the page's own questions about a path it may not have opened. */
export interface PathInfo {
  isDirectory: boolean
  isFile: boolean
  size: number
}

export interface DirEntry {
  name: string
  isDirectory: boolean
  isFile: boolean
  isSymlink: boolean
}

export interface FileStat {
  isFile: boolean
  isDirectory: boolean
  isSymlink: boolean
  size: number
  /** Milliseconds since 1970, or null if the system doesn't say. */
  mtime: number | null
}

/** A program a plugin (or Tinkr) runs to completion. `cwd` null = the home folder. */
export interface ProgramRequest {
  program: string
  args: string[]
  cwd: string | null
  /** Text for the program's input, or null. */
  input: string | null
  timeoutMs: number
  /** Variables added to the program's environment (Tinkr's own use; not part of the plugin API). */
  env?: Record<string, string>
}

export interface ProgramResult {
  /** The exit code; null if the system ended it without one. */
  code: number | null
  stdout: string
  stderr: string
  /** True if an output was over 10 MB and got cut off. */
  truncated: boolean
}

/** A program started in the background. `timeoutMs` null = no limit (capped at 24 hours). */
export interface SpawnRequest extends Omit<ProgramRequest, 'timeoutMs'> {
  timeoutMs: number | null
  /** Keep the program's input open so `program.write` can send to it (since 3.4.0). Without it the input is closed (or is `input`). */
  stdin?: 'open'
  /** Run `node` with the Node that ships inside Tinkr (Electron's) instead of one on the PATH. `program` must be "node" (since 3.4.0). */
  bundledNode?: boolean
}

/** How a spawned program ended. */
export interface SpawnExit {
  code: number | null
  signal: string | null
  cancelled: boolean
  timedOut: boolean
}

export interface Spawned {
  id: number
  pid: number | null
}

export interface PtySpawned {
  id: number
  pid: number | null
  /** Short shell name for the tab title, e.g. "pwsh" or "zsh". */
  shellName: string
}

/** Changes in a watched folder, in `notify`'s shape. The page reads `paths` and ignores the rest. */
export interface FsWatchEvent {
  type: Record<string, unknown>
  paths: string[]
  attrs: Record<string, unknown>
}

/** What a held pointer reports. `dx` and `dy` are CSS pixels; `time` is Windows' event clock. */
export type PointerEvent = { type: 'push'; dx: number; dy: number; time: number } | { type: 'released'; reason: string }

export type DialogKind = 'info' | 'warning' | 'error'

/** Buttons for `dialog.message`: a preset name, or custom labels (the last one is the cancel). */
export type DialogButtons =
  | 'Ok'
  | 'OkCancel'
  | 'YesNo'
  | 'YesNoCancel'
  | { OkCustom: string }
  | { OkCancelCustom: [string, string] }
  | { YesNoCancelCustom: [string, string, string] }

export interface FileFilter {
  name: string
  extensions: string[]
}

// ---------------------------------------------------------------------------
// Streams: what the main process pushes for one call, in order
// ---------------------------------------------------------------------------

/**
 * A stream is a number the page picks and passes as `stream` to the command that starts it.
 * The main process then pushes that stream's messages, in order (Electron's IPC keeps the order,
 * so unlike Tauri's Channel nothing is numbered or put back). Each stream below is one command's
 * output. The page picks ids from `FIRST_STREAM_ID` up, so they never meet the old shim's ids.
 */
export type StreamId = number

/** Where the page's stream ids start. The old Tauri shim's callback ids are small numbers; these never collide with them. */
export const FIRST_STREAM_ID = 1_000_000

export interface HostStreams {
  /** `fs.watch`: one message for the changes of a short while. */
  'fs.watch': FsWatchEvent
  /** `pty.spawn`: raw output bytes, then once `{ exitCode }` after the last of them. */
  pty: Uint8Array | { exitCode: number }
  /**
   * `program.spawn`: batches of output, then once the exit. A batch is repeated runs of
   * `[stream (1 = stdout, 2 = stderr), length (4 bytes, little-endian), bytes]`.
   */
  program: Uint8Array | SpawnExit
  /** `pointer.hold`. */
  pointer: PointerEvent
}

// ---------------------------------------------------------------------------
// Events: pushed by the main process without being asked
// ---------------------------------------------------------------------------

export interface HostEvents {
  /** One line of the sidecar's stdout: a protocol message (shared/protocol.ts), not parsed here. */
  'sidecar.line': string
  /** One line of the sidecar's stderr. */
  'sidecar.log': string
  /** The sidecar's process id, when it exits. The page ignores the exit of one it already replaced. */
  'sidecar.exit': number
  'browser.event': BrowserEvent
  /**
   * The window was asked to close, after the page called `window.setCloseGuard(true)`. The window stays
   * open until the page calls `window.destroy` (or `window.setCloseGuard(false)` and closes again).
   */
  'window.closeRequested': void
  /** The window changed size or was maximized or restored. */
  'window.resized': void
}

// ---------------------------------------------------------------------------
// Commands: the page asks, the main process answers
// ---------------------------------------------------------------------------

export interface HostCommands {
  // The agent sidecar (electron/src/sidecar.cjs). The main process never parses the lines.
  'sidecar.send': { args: { line: string }; result: void }
  'sidecar.pid': { args: void; result: number | null }
  'sidecar.restart': { args: void; result: number | null }

  // Config and which folders the page may use (electron/src/config.cjs, scope.cjs).
  'config.get': { args: void; result: AppConfig }
  /** Opens a folder: the page may use it from now on, and it is remembered as the last project. */
  'project.open': { args: { path: string }; result: string }
  'project.close': { args: void; result: void }
  /** `~/.config/tinkr/plugins`. */
  'app.pluginsDir': { args: void; result: string }
  /** The folder holding the language servers that ship with Tinkr (typescript-language-server, typescript, vscode-langservers-extracted), or null if this copy has none. Since 3.4.0. */
  'app.lspDir': { args: void; result: string | null }

  // Reaching outside the folders the page has opened, one checked way at a time.
  /** The page may use this one file until Tinkr closes (a file the user picked or dropped). */
  'fs.allowFile': { args: { path: string }; result: void }
  /** The page may use this folder until Tinkr closes. `create` makes it first. */
  'fs.allowFolder': { args: { path: string; create?: boolean }; result: void }
  /** Null if there is nothing at the path. Works on any path, but says nothing about what is in it. */
  'fs.pathInfo': { args: { path: string }; result: PathInfo | null }
  'fs.folderExists': { args: { path: string }; result: boolean }
  /** Hand a chat project's document (a PDF, say) to the system's program for it. Documents only. */
  'document.open': { args: { path: string; folder?: string }; result: void }
  /** A data file (CSV, TSV, JSON, JSON Lines up to 20 MB) in a folder the page has opened. */
  'data.readFile': { args: { folder: string; file: string }; result: Uint8Array }
  /** Make an empty zip at a full path that has nothing at it yet, and let the page write it. */
  'export.newZip': { args: { path: string }; result: void }

  // Files, behind the scope: every path must be in a folder the page has opened (electron/src/fsHost.cjs).
  'fs.exists': { args: { path: string }; result: boolean }
  'fs.readDir': { args: { path: string }; result: DirEntry[] }
  'fs.readFile': { args: { path: string }; result: Uint8Array }
  'fs.readText': { args: { path: string }; result: string }
  'fs.stat': { args: { path: string }; result: FileStat }
  'fs.mkdir': { args: { path: string; recursive?: boolean }; result: void }
  'fs.remove': { args: { path: string; recursive?: boolean }; result: void }
  'fs.rename': { args: { from: string; to: string }; result: void }
  /** `createNew`: fail if anything is already there, instead of replacing it. */
  'fs.writeFile': { args: { path: string; data: Uint8Array | string; createNew?: boolean }; result: void }
  /** Returns the id to give `fs.unwatch`. Messages are the `fs.watch` stream. `skip`: folders (a name, or `a/b`) whose contents aren't watched. */
  'fs.watch': { args: { paths: string[]; recursive: boolean; stream: StreamId; skip?: string[] }; result: number }
  'fs.unwatch': { args: { id: number }; result: void }

  // Programs for plugins (electron/src/programs.cjs, programJobs.cjs).
  'program.run': { args: ProgramRequest; result: ProgramResult }
  /** Messages are the `program` stream. */
  'program.spawn': { args: SpawnRequest & { stream: StreamId }; result: Spawned }
  /** Stops it and everything it started; resolves once they have ended. */
  'program.cancel': { args: { id: number }; result: void }
  /** Sends bytes (or UTF-8 text) to the input of a program started with `stdin: 'open'`. Resolves once they are written; rejects if the program stopped reading. */
  'program.write': { args: { id: number; data: Uint8Array | string }; result: void }
  /** Ends the input of a program started with `stdin: 'open'`. */
  'program.closeStdin': { args: { id: number }; result: void }

  // Terminals (electron/src/pty.cjs). Messages are the `pty` stream.
  'pty.spawn': {
    args: { cwd: string; cols: number; rows: number; startup: { scripts: string[]; env: Record<string, string> }; stream: StreamId }
    result: PtySpawned
  }
  'pty.write': { args: { id: number; data: string }; result: void }
  'pty.resize': { args: { id: number; cols: number; rows: number }; result: void }
  'pty.kill': { args: { id: number }; result: void }

  // The Browser panel's native view (electron/src/browser.cjs). What it reports is the `browser.event` event.
  'browser.supported': { args: void; result: boolean }
  'browser.open': { args: { url: string; chat?: string }; result: void }
  'browser.close': { args: { chat?: string } | void; result: void }
  'browser.navigate': { args: { url: string; chat?: string }; result: void }
  'browser.action': { args: { action: BrowserAction; chat?: string }; result: void }
  'browser.keys': { args: { chords: Chord[] }; result: void }
  'browser.consoleCapture': { args: { enabled: boolean; chat?: string }; result: void }
  /** The page pushes its frames as JPEG `frame` events while this is on (recordings). */
  'browser.screencast': { args: { on: boolean; chat?: string }; result: void }
  /** The page's address, title and text, as JSON. */
  'browser.text': { args: { chat?: string } | void; result: string }
  /** A PNG of the page. The view has to be showing. */
  'browser.snapshot': { args: { chat?: string } | void; result: Uint8Array }
  /** One of the DevTools commands the view allows. Windows only. */
  'browser.devtools': { args: { method: string; params: object; chat?: string }; result: unknown }

  // Holding and moving the mouse pointer (electron/src/pointer.cjs). Windows only; messages are the `pointer` stream.
  'pointer.supported': { args: void; result: boolean }
  'pointer.hold': { args: { area: Box; scale: number; stream: StreamId }; result: number }
  'pointer.area': { args: { id: number; area: Box; scale: number }; result: void }
  'pointer.alive': { args: { id: number }; result: void }
  'pointer.release': { args: { id: number }; result: void }
  'pointer.move': { args: { x: number; y: number; scale: number; hold: number | null }; result: void }

  // Map tiles (electron/src/mapTiles.cjs): fetched and cached by the main process, so the page never talks to the tile server.
  'map.tile': { args: { address: string; z: number; x: number; y: number }; result: Uint8Array }

  // The window.
  /** A PNG of what the page shows (not what the system draws behind it). */
  'window.capturePng': { args: void; result: Uint8Array }
  /**
   * A PNG of a rectangle of the page (CSS pixels from its top-left corner, `scale` = device pixels per CSS pixel), painted even
   * where it lies outside the visible window. Used for a panel placed off screen for its picture.
   */
  'window.captureRect': { args: { x: number; y: number; width: number; height: number; scale: number }; result: Uint8Array }
  /** The same picture as raw frame bytes for recordings (electron/src/images.cjs `rawFrame`). */
  'window.captureFrame': { args: void; result: Uint8Array }
  /** RGBA pixels of a 16-pixel and a 32-pixel icon (each side's length is the pixel count times 4). */
  'window.setIcon': { args: { small: number[]; big: number[] }; result: void }
  'window.minimize': { args: void; result: void }
  'window.toggleMaximize': { args: void; result: void }
  /** Asks the window to close; with the guard on, the page gets `window.closeRequested` instead. */
  'window.close': { args: void; result: void }
  /** Closes the window at once, past the guard. */
  'window.destroy': { args: void; result: void }
  'window.isMaximized': { args: void; result: boolean }
  'window.setBackdrop': { args: { backdrop: Backdrop }; result: void }
  /** Which way the system's own effects tint; null follows the system. */
  'window.setTheme': { args: { theme: 'dark' | 'light' | null }; result: void }
  /** On: closing the window sends `window.closeRequested` and waits for `window.destroy`. */
  'window.setCloseGuard': { args: { enabled: boolean }; result: void }

  // The system's dialogs and programs (electron/src/dialogs.cjs).
  /** Answers with the label of the button pressed. */
  'dialog.message': { args: { message: string; title?: string; kind?: DialogKind; buttons?: DialogButtons }; result: string }
  /** Two buttons; true if the second (the "OK") was pressed. */
  'dialog.ask': { args: { message: string; title?: string; kind?: DialogKind; okLabel?: string; cancelLabel?: string }; result: boolean }
  /** Null if cancelled. A file the user picks can be read and written from then on. */
  'dialog.open': { args: { directory?: boolean; multiple?: boolean; title?: string; defaultPath?: string; filters?: FileFilter[] }; result: string | string[] | null }
  'dialog.save': { args: { title?: string; defaultPath?: string; filters?: FileFilter[] }; result: string | null }
  /** Only http, https and mailto addresses. */
  'shell.openUrl': { args: { url: string }; result: void }
  'shell.reveal': { args: { paths: string[] }; result: void }
  'path.home': { args: void; result: string }
  'path.downloads': { args: void; result: string }
}

// ---------------------------------------------------------------------------
// Derived types, and the list that keeps this file honest
// ---------------------------------------------------------------------------

export type HostName = keyof HostCommands
export type HostArgs<K extends HostName> = HostCommands[K]['args']
export type HostResult<K extends HostName> = HostCommands[K]['result']

/** One command as the page calls it, flat by full name. A command with no arguments takes none. */
export type HostCaller = {
  [K in HostName]: HostArgs<K> extends void ? () => Promise<HostResult<K>> : (args: HostArgs<K>) => Promise<HostResult<K>>
}

type AreaOf<K extends string> = K extends `${infer Area}.${string}` ? Area : never

/** What the page calls: `host.fs.readText({ path })`. The same functions as `HostCaller`, grouped by the part of the name before the dot. */
export type HostApi = {
  [Area in AreaOf<HostName>]: { [K in HostName as K extends `${Area}.${infer Name}` ? Name : never]: HostCaller[K] }
}

/** What a command answers with, over the wire: its result, or the plain-string reason it failed. */
export type HostReply = { v: unknown } | { e: string }

/**
 * What electron/preload.cjs puts on `window.tinkrHost`, and all the page gets from the main process.
 * src/host/client.ts turns it into `HostApi`. The main process is only reached through `invoke`.
 */
export interface HostBridge {
  invoke(name: string, args: unknown): Promise<HostReply>
  /** Listen for a pushed event; returns the function that stops listening. */
  onEvent(name: string, listener: (payload: unknown) => void): () => void
  /** Listen for the messages of one stream; returns the function that stops listening. */
  onStream(id: StreamId, listener: (message: unknown) => void): () => void
}

/** What the main process provides: one function per command. Throw a string to reject with it. */
export type HostHandlers = {
  [K in HostName]: (args: HostArgs<K>) => HostResult<K> | Promise<HostResult<K>>
}

/** Every command's name, at run time (a type can't be listed by a test or looped over by the bridge). */
export const HOST_COMMAND_NAMES = [
  'sidecar.send', 'sidecar.pid', 'sidecar.restart',
  'config.get', 'project.open', 'project.close', 'app.pluginsDir', 'app.lspDir',
  'fs.allowFile', 'fs.allowFolder', 'fs.pathInfo', 'fs.folderExists', 'document.open', 'data.readFile', 'export.newZip',
  'fs.exists', 'fs.readDir', 'fs.readFile', 'fs.readText', 'fs.stat', 'fs.mkdir', 'fs.remove', 'fs.rename', 'fs.writeFile', 'fs.watch', 'fs.unwatch',
  'program.run', 'program.spawn', 'program.cancel', 'program.write', 'program.closeStdin',
  'pty.spawn', 'pty.write', 'pty.resize', 'pty.kill',
  'browser.supported', 'browser.open', 'browser.close', 'browser.navigate', 'browser.action', 'browser.keys',
  'browser.consoleCapture', 'browser.screencast', 'browser.text', 'browser.snapshot', 'browser.devtools',
  'pointer.supported', 'pointer.hold', 'pointer.area', 'pointer.alive', 'pointer.release', 'pointer.move',
  'map.tile',
  'window.capturePng', 'window.captureRect', 'window.captureFrame', 'window.setIcon', 'window.minimize', 'window.toggleMaximize', 'window.close', 'window.destroy',
  'window.isMaximized', 'window.setBackdrop', 'window.setTheme', 'window.setCloseGuard',
  'dialog.message', 'dialog.ask', 'dialog.open', 'dialog.save', 'shell.openUrl', 'shell.reveal', 'path.home', 'path.downloads',
] as const

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/**
 * A compile-time check, not something to use: it is `true` only while HOST_COMMAND_NAMES and the
 * `HostCommands` table list exactly the same names. Add a command to one and not the other and
 * `vue-tsc` stops here.
 */
export const namesMatchTable: Same<(typeof HOST_COMMAND_NAMES)[number], HostName> = true
