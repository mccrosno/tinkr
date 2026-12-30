// The plugin API: what a plugin's `activate(api)` receives. This file is the public
// contract. It has no imports and declares only types, so it ships to plugin authors
// as-is: Tinkr writes it into the plugins folder as tinkr-api.d.ts. Tinkr's built-in
// panels use the same API.
//
// From Tinkr 1.0, what's declared here is meant to keep working through 1.x. Additions
// don't break plugins. If something has to change incompatibly, `api.version` goes up.
// A part that doesn't work as described may be fixed in a way that changes it.
//
// A plugin is a folder in ~/.config/tinkr/plugins/<name>/ with a plugin.json and an
// ES module:
//
//   plugin.json:  { "name": "notes", "displayName": "Notes", "version": "0.1.0",
//                   "main": "index.js", "permissions": ["agent"] }
//   index.js:     export function activate(api) {
//                   api.panels.register({ id: 'notes', title: 'Notes', location: 'right',
//                     mount(el) { el.textContent = 'Hello'; return () => {} } })
//                 }
//
// Everything a plugin registers is removed when it's unloaded (disabled, deleted, or
// reloaded after a change on disk), so plugins rarely need cleanup code of their own.
//
// A `title` on an element a plugin draws is shown as Tinkr's hover tip, in plain text. Since
// 2.1.0 an element can add data-tk-tip="markdown" or data-tk-tip="html" to have its title
// formatted: basic text, lists, code and tables only, with every attribute, link, picture
// and script removed. Escape any text in it that isn't your own (file names, web text). A
// screen reader reads the title as written, so add aria-description where that reads badly.
// This is for elements only: `title` and `tooltip` in register calls stay plain text.

/** Something that can be undone; `register` calls return one. */
export interface Disposable {
  dispose(): void
}

/** `permissions` a plugin asks for in plugin.json. Plugins are trusted code: this keeps each to what it needs, but isn't a security boundary. */
export type Permission =
  /** Read and write files in the open project folder (`api.workspace` file access). */
  | 'fs'
  /** Run commands in Tinkr's terminal (`api.terminal`, except `registerStartup` and `onDidOutput`). */
  | 'pty'
  /** Read everything that appears in Tinkr's terminals (`api.terminal.onDidOutput`). Since 2.5.0. */
  | 'pty:read'
  /** Start, stop and step programs under the debugger, set breakpoints and read what a stopped program holds (`api.debug`). Since 3.5.0. */
  | 'debug'
  /**
   * Run a script in every new terminal and set its environment variables
   * (`api.terminal.registerStartup`). Since 0.4.0.
   */
  | 'pty:startup'
  /** Talk to Claude: send messages, add references, read the conversation (`api.agent`). */
  | 'agent'
  /**
   * Read the Claude plan's usage limits (`api.usage`, and running "/usage"). Since 0.5.0.
   * Since 2.5.0 also each open chat's context size, tokens and cost.
   */
  | 'usage'
  /** See which tasks chats and plugins are running, not what they say (`api.tasks`). Since 2.0.0. */
  | 'tasks'
  /** Follow what each sub-agent is doing (`api.tasks.steps`, `onDidStep`), with "tasks". Since 3.7.0. */
  | 'tasks:steps'
  /** Send messages to running sub-agents (`api.tasks.send`), with "tasks". Since 3.7.0. */
  | 'tasks:send'
  /** Stop a chat's running tasks (`api.tasks.stop`), with "tasks". Since 3.7.0. */
  | 'tasks:stop'
  /** See the user's chat projects and add sections to their overviews (`api.projects`). Since 2.1.0. */
  | 'projects'
  /** Read the files added to the user's chat projects (`api.projects.files`, `readFile`). Since 3.0.0. */
  | 'projects:files'
  /** Look up the shared memory notes: global and the open folder's (`api.memory.search`). Read only. Since 3.0.0. */
  | 'memory:read'
  /**
   * With "memory:read": also look up the notes of one chat project, named by its id in the
   * permission (`api.memory.search(query, limit, { chatProject })`). The plugin holds one such
   * permission for each project it may read, and no other project's notes are reachable. Since 3.2.0.
   */
  | `memory:project:${string}`
  /**
   * Move the mouse pointer inside Tinkr, and hold it in an area while the user is
   * dragging something of the plugin's (`api.pointer`, `overlay.confinePointer`). Since 0.6.0.
   */
  | 'pointer'
  /** Offer Claude tools it can run (`api.agent.registerTool`). Since 0.7.0. */
  | 'agent:tools'
  /** Read where things are on screen, including the text shown, draw over Tinkr, and move or restyle its elements (`api.ui`). */
  | 'ui'
  /** Open web pages in the Browser panel and see its address (`api.browser`). Since 1.1.0. */
  | 'browser'
  /** Show another window live, one the user picks in the system's picker (`api.capture`). Since 1.3.0. */
  | 'capture'
  /**
   * Run one program, e.g. "run:gh" (`api.programs`). One entry per program, by bare
   * name. The user is asked to approve each program, with any arguments.
   */
  | `run:${string}`
  /**
   * Redraw controls and parts of the window in your own way: `api.skins.register` with
   * `mount` (code), and `api.skins.use`. Templates and colour-only skins don't need it. Since 3.1.0.
   */
  | 'skins'
  /**
   * With "skins": also redraw, with code, the cards where Claude asks permission or a
   * question, and the Stop button. Tinkr still checks them and writes their words. Since 3.1.0.
   */
  | 'skins:prompts'

/** The contents of plugin.json. */
export interface PluginManifest {
  /** Must match the folder name. Letters, digits, `-`, `_`, `.`. */
  name: string
  displayName?: string
  version?: string
  description?: string
  /**
   * The ES module to load, relative to the folder. Default "index.js", except in a
   * plugin that only lists `themes`: without `main` it runs no code at all.
   */
  main?: string
  /**
   * The oldest Tinkr this plugin works with, e.g. "0.2.0" (what `api.ui` and `api.app`
   * need; `ui.modify` and `overlay.grab` need "0.3.0"; terminal handles and startup,
   * `themes.current`, updating a theme in place and `api.plugins` need "0.4.0"; `api.usage` and
   * `slashCommands.run` need "0.5.0"; `api.pointer` and `overlay.confinePointer` need "0.6.0"; `api.agent.registerTool` needs "0.7.0";
   * `backgroundTasks` and `api.agent.background` need "0.8.0"; `dependencies`,
   * `optionalDependencies` and `api.dependencies` need "0.9.0"; `api.sounds`, options for
   * notifications and `app.onDidNeedAttention` need "0.10.0"; `api.alerts` needs "0.11.0";
   * `sounds.register`, `registerEvent` and `setEventSound` need "0.12.0"; `api.chat.registerBlock`
   * needs "1.1.0"; `api.chat.registerChartType` and `registerDataSource` need "2.3.0"; `api.chat.registerCardTemplate` needs "2.4.0"; `api.chat.registerLayout` and `onReplyTree` need "3.3.0"; `api.capture` needs "1.3.0"; `api.tasks` needs "2.0.0"; its `steps`, `onDidStep`, `send` and `stop`, `api.chat.render`, `data.onDidChange` and `agent.send` with a `chatId` need "3.7.0"). An older
   * Tinkr that knows this field says so instead of running the plugin.
   */
  minTinkr?: string
  /** Theme files (JSON, see `ThemeFile`), relative to the folder. Loaded without any code. */
  themes?: string[]
  permissions?: Permission[]
  /**
   * Plugins this one can't run without, each with "*" (any version) or the oldest version
   * that will do: `{ "pet-sprites": "1.2.0" }`. They start first, and while one is
   * missing, off or too old this plugin waits ("blocked"). Since 0.9.0.
   */
  dependencies?: Record<string, string>
  /** Plugins this one uses when they're there, written like `dependencies`. Since 0.9.0. */
  optionalDependencies?: Record<string, string>
  /** Settings the user can change: Settings > Plugin settings draws a control for each. */
  settings?: PluginSetting[]
  /**
   * Claude sessions the plugin may run on its own (`api.agent.background`). The user is
   * asked about each one. At most 5. Since 0.8.0.
   */
  backgroundTasks?: BackgroundTask[]
  /** Informational list of what the plugin adds (shown in the Plugins panel). */
  contributes?: { panels?: string[]; commands?: string[]; actions?: string[]; themes?: string[]; layouts?: string[]; components?: string[] }
}

/** One entry of `backgroundTasks` in plugin.json. */
export interface BackgroundTask {
  /** What `api.agent.background` calls it by: letters, digits, `-`, `_`. */
  id: string
  /** Shown to the user when they're asked, and while it runs. */
  title?: string
  description?: string
  /**
   * What Claude (and `readFile`) may read in the plugin a run is about. Each starts with
   * "<plugin>/"; `*` matches within a name, `**` any folders.
   */
  reads?: string[]
  /** What `writeFile` may write. Each starts with "<plugin>/.tinkr/". Claude itself writes nothing. */
  writes?: string[]
  /** Claude's tools, all read-only. "Glob" and "Grep" need "<plugin>/**" in `reads`. */
  tools?: ('Read' | 'Glob' | 'Grep')[]
  /** E.g. "haiku" or "sonnet"; left out = the user's default model. */
  model?: string
}

/**
 * "refused": the user said no. "ask": not answered yet, or the declaration changed.
 * "undeclared": plugin.json has no such task (or it was left out as wrong; see the Console).
 */
export type BackgroundTaskStatus = 'allowed' | 'refused' | 'ask' | 'undeclared'

export interface BackgroundResult {
  ok: boolean
  /** The data Claude answered with, when `ok`. Check it: the schema is only a request. */
  result?: unknown
  error?: string
  /** Stopped by the user, by `cancel`, or because the plugin was unloaded. */
  cancelled?: boolean
  costUsd?: number
}

export interface BackgroundJob {
  /** Never rejects. */
  done: Promise<BackgroundResult>
  cancel(): void
}

/** A file in the folder of the plugin named `plugin`; `path` is relative to it, with forward slashes. */
export interface BackgroundFile {
  plugin: string
  path: string
}

export interface BackgroundApi {
  status(task: string): BackgroundTaskStatus
  /**
   * Start a Claude session about the plugin `plugin` (its folder is the session's). It
   * isn't part of any chat and isn't saved. It answers with data matching `schema`, a JSON
   * schema with "type": "object". One run per plugin at a time (others wait), at most 5
   * minutes each, 40 until Tinkr is restarted. It uses the user's plan. Rejects if the
   * task isn't allowed.
   */
  run(
    task: string,
    request: {
      plugin: string
      prompt: string
      schema: Record<string, unknown>
      /**
       * Is this answer good enough? Tinkr starts with a small model; returning false (or
       * an answer that doesn't fit `schema`) runs it again on the next one up.
       */
      check?: (result: unknown) => boolean
    },
  ): Promise<BackgroundJob>
  /** A file the task's `reads` or `writes` cover; null if there's none. */
  readFile(task: string, file: BackgroundFile): Promise<string | null>
  /** Write a file the task's `writes` cover, making folders as needed. Doesn't reload that plugin. */
  writeFile(task: string, file: BackgroundFile, content: string): Promise<void>
}

/** One column of a `table` setting. Since 3.0.0. */
export interface TableColumn {
  /** The name the value has in each row: a letter, then letters, digits or "_". */
  key: string
  label: string
  /** A "select" lists `options`; a "number" may have `min` and `max`; a "color" is "#rrggbb". */
  type: 'text' | 'number' | 'color' | 'boolean' | 'select'
  /** What a new row has here; otherwise "" (text), the lowest allowed (number), "#000000" (color), false or the first option. */
  default?: string | number | boolean
  options?: string[]
  min?: number
  max?: number
  placeholder?: string
}

/** One row of a `table` setting, by column key. Since 3.0.0. */
export type TableRow = Record<string, string | number | boolean>

/**
 * One entry of `settings` in plugin.json. `key` is the name to read it by with
 * `api.settings.get` (a letter, then letters, digits, `_`, `-` or `.`); `default` is its
 * value until the user changes it.
 */
export type PluginSetting = { key: string; label: string; description?: string } & (
  /**
   * Rows the user adds, edits and removes, each with a value for every column: a palette (a
   * name and a color a row), a list of names with options. `api.settings.get(key)` is the
   * array of rows, each an object by column `key`; rows are checked and completed from the
   * columns' defaults, so a plugin never sees a missing value, and are at most `maxRows`
   * (default 100, at most 500). It can't be changed by Claude's `change_setting`; the user
   * edits it in Settings. Not for a card template's `params`. Since 3.0.0.
   */
  | { type: 'table'; default: TableRow[]; columns: TableColumn[]; maxRows?: number }
  /** A color picker; the value is "#rrggbb". Since 2.5.0. */
  | { type: 'color'; default: string }
  /**
   * A path the user picks (or types); "" = none. Since 2.5.0.
   * `extensions` (since 2.6.0) limits what Browse… offers, e.g. ["mp3", "wav"]: letters,
   * digits, "_" or "-", without the dot. A typed path isn't checked against it, so check
   * the value where you use it.
   */
  | { type: 'file'; default: string; extensions?: string[] }
  /** A folder the user picks (or types); "" = none. Since 2.5.0. */
  | { type: 'folder'; default: string }
  | { type: 'boolean'; default: boolean }
  | { type: 'text'; default: string; placeholder?: string }
  | { type: 'number'; default: number; min?: number; max?: number; step?: number }
  /** A list to pick from. A plain text option is both the value and what's shown. */
  | { type: 'select'; default: string; options: (string | { value: string; label: string })[] }
)

// ---------------------------------------------------------------------------
// Panels
// ---------------------------------------------------------------------------

/** Where a panel goes the first time it's shown (the user can drag it anywhere after). */
export type PanelLocation = 'left' | 'right' | 'bottom' | 'center'

export interface PanelContext {
  /** The panel's id (for a plugin's panel: "<plugin>.<id>"). */
  readonly id: string
  /** True while the panel is on screen (visible and the front tab of its group). */
  readonly visible: boolean
  /** Called when `visible` changes. Returns a Disposable. */
  onDidChangeVisibility(listener: (visible: boolean) => void): Disposable
  /** Change the tab's title. */
  setTitle(title: string): void
}

export interface PanelDefinition {
  /** Unique within the plugin. */
  id: string
  title: string
  /** Default "right". */
  location?: PanelLocation
  /**
   * The panel's icon in the rail and the panel list: SVG path data on a 24x24 grid
   * ("M4 6h16M4 12h16", drawn as lines), or the path of an .svg file in the plugin's
   * folder (its own colors are ignored). Both take the theme's text color. Without
   * one, the title's first letter is shown.
   */
  icon?: string
  /** False = the rail icon is dimmed: the panel has nothing to show. Read on every redraw, so keep it cheap. */
  isEnabled?(): boolean
  /** True = a dot on the rail icon: something wants a look. Read on every redraw, so keep it cheap. */
  badge?(): boolean
  /**
   * Icon buttons in the card's header, beside its ⋯, while this panel is in front: for the
   * panel's one or two main actions ("New…"). `icon` is SVG path data, as above. At most 3.
   * Since 2.1.0.
   */
  buttons?: { title: string; icon: string; run(): void }[]
  /** No longer used: since the interface refresh, every panel can be closed from its menu. */
  closable?: boolean
  /**
   * Let the user open the panel more than once ("Open another" in its menu, the command
   * palette and by pressing its row in "All panels"; at most 8). A plugin's panel allows it
   * unless this is `false` (since 3.5.4; before that it was off unless `true`). Each copy calls `mount` for itself, with its own element and its
   * own `ctx.id` ("<id>#2", "<id>#3"…), so keep what a copy shows in the closure of `mount`,
   * not in variables shared by every copy. Closing a copy ends it: `mount`'s cleanup runs.
   * Copies are remembered and come back in the layout. Since 1.6.1.
   */
  multiple?: boolean
  /**
   * Build the panel's content in `el`, with any framework or none. Called once per
   * registration: the element is moved, not rebuilt, when the panel is dragged or the
   * layout changes. Return a cleanup function; it runs when the panel is unregistered.
   */
  mount(el: HTMLElement, ctx: PanelContext): (() => void) | void
}

// ---------------------------------------------------------------------------
// Commands and actions
// ---------------------------------------------------------------------------

export interface CommandDefinition {
  /** Unique within the plugin. A plugin's command is called as "<plugin>.<id>". */
  id: string
  /** Shown in the command palette (Ctrl+Shift+P). */
  title: string
  /** The default shortcut, e.g. "Ctrl+Alt+K". "Ctrl" means Cmd on macOS too. The user can change it in Settings. */
  keybinding?: string
  /** Leave it out of the command palette (for commands that need arguments). */
  hidden?: boolean
  run(...args: unknown[]): unknown
}

/** What a slash command's `run` can do besides its own work. */
export interface SlashContext {
  /** Show text (Markdown) in the chat as the command's output. It is never sent to Claude. */
  reply(markdown: string): void
}

/**
 * A command typed in the message box as "/name arguments". Give it `run` to do something in
 * the app (the way /model and /usage do, with no call to Claude), or `prompt` to turn what
 * was typed into a message for Claude (a skill-like command; needs the "agent" permission).
 * Exactly one of the two. A returned string from `run` is shown like `ctx.reply`.
 */
export interface SlashCommandDefinition {
  /** Without the slash: letters, digits and `_ - . :`. Must not be taken by another command. */
  name: string
  /** Shown in the list that opens when "/" is typed. */
  description?: string
  /** What follows the name, e.g. "<question>". Shown in the list. */
  argumentHint?: string
  /** Other names for the same command. */
  aliases?: string[]
  run?(args: string, ctx: SlashContext): unknown
  prompt?(args: string): string
  /**
   * Agents can run a command when the user asks them to, after a card the user approves.
   * Set this to keep yours for the user alone: true, or a check of the arguments for a
   * command only some of whose uses are risky. Since 2.0.0.
   */
  userOnly?: boolean | ((args: string) => boolean)
  /**
   * Set by Tinkr's own commands that only report something, so plugins may run them with
   * that permission (none for null). Ignored from a plugin on disk.
   */
  pluginAccess?: 'usage' | null
}

/**
 * Where an action's button appears.
 * - "titlebar": an icon button in the title bar, beside the layout menu.
 * - "statusbar": an icon button at the bottom of the rail (in the title bar while the
 *   rail is collapsed). The name is from the status bar Tinkr used to have.
 * - "chat-toolbar": an icon button in the message box.
 * - "selection": the menu for selected code (popup, right-click). Its `run` gets the selection.
 */
/**
 * Where an action goes. "git.commit" and "git.branch" are items in the ⋯ menu of a commit
 * in the Changes panel's history and of a branch in the branch menu; "browser.menu" is the
 * Browser panel's ⋯ menu and "browser.toolbar" its row of buttons. The two browser slots
 * need the "browser" permission. "tasks.menu" is the ⋯ menu of an open task in the Tasks
 * panel. "search.toolbar" is an icon button beside the Search panel's boxes (under them
 * when the panel is narrow). "capture.toolbar" is an icon button in a Window view's header,
 * shown while it is watching; the command "capture.changeWindow" asks for another window in
 * the view last used. The git, browser, tasks, search and capture slots are new in 2.0.0.
 * "editor.toolbar" is an icon button at the right of the editor's row of tabs, beside the preview and split buttons (Tinkr's own Run and
 * Debug buttons are there); the button's `run` is told which file is in front through `api.editor.activePath()`, and `isVisible` can hide it
 * for files it doesn't suit. New in 3.5.0.
 */
export type ActionSlot = 'titlebar' | 'statusbar' | 'chat-toolbar' | 'selection' | 'git.commit' | 'git.branch' | 'browser.menu' | 'browser.toolbar' | 'tasks.menu' | 'search.toolbar' | 'capture.toolbar' | 'project.menu' | 'editor.toolbar'
  /**
   * Right-click menus, since 2.5.0: a file or folder in Files, a tab in the editor, a message
   * in the chat, a chat in the Chats list. The last two are told what the chat says (a
   * message's text, a chat's title), so they need the "agent" permission.
   */
  | 'files.menu' | 'editor.tab.menu' | 'chat.message.menu' | 'chat.list.menu'

/** What an action in a menu is about: `kind` says which. */
export type ActionTarget =
  | { kind: 'commit'; id: string; short: string; subject: string; author: string; repository: string }
  | { kind: 'branch'; name: string; remote: boolean; current: boolean; repository: string }
  | { kind: 'page'; url: string; title: string }
  | { kind: 'task'; title: string; type: 'agent' | 'command' | 'plugin'; status: string }
  /** For "project.menu", the ⋯ menu of a chat project's overview. Since 2.1.0. */
  | { kind: 'project'; id: string; name: string }
  /** For "files.menu" and "editor.tab.menu"; `path` is absolute. Since 2.5.0. */
  | { kind: 'file'; path: string; isDir: boolean }
  /** For "chat.message.menu". `key` is the message's, as in `ChatEntry.key`. Since 2.5.0. */
  | { kind: 'message'; key: string; role: 'user' | 'assistant'; text: string; chatId: string }
  /** For "chat.list.menu". Since 2.5.0. */
  | { kind: 'chat'; sessionId: string; title: string; folder: string | null; agent: AgentName }

/** What a "selection" action receives. */
export interface SelectionInfo {
  /** Absolute path of the file. */
  path: string
  /** 1-based, inclusive. */
  fromLine: number
  toLine: number
  text: string
}

export interface ActionDefinition {
  /** Unique within the plugin. */
  id: string
  slot: ActionSlot
  /** The button's name (read by screen readers, and the tooltip if there's no `tooltip`). */
  title: string
  /** Tooltip. */
  tooltip?: string
  /** The button's icon, like `PanelDefinition.icon`. Without one, the title's first letter. */
  icon?: string
  /** Lower comes first (default 100). */
  order?: number
  /** `selection` for the "selection" slot; `target` for the menus (git, browser, tasks, project, and since 2.5.0 files, tabs, messages and chats). */
  run(selection?: SelectionInfo, target?: ActionTarget): unknown
  /** Shown pressed (a toggle that's on). Read on every redraw, so keep it cheap. */
  isActive?(): boolean
  /** False = greyed out. */
  isEnabled?(): boolean
  /** False = not shown at all. In a menu it's given what the menu is about (since 2.5.0). */
  isVisible?(target?: ActionTarget): boolean
}

// ---------------------------------------------------------------------------
// Restyling: parts and stylesheets
// ---------------------------------------------------------------------------

/**
 * A named part of Tinkr's interface. Style it with `[data-tk-part~="chat.send"]`; class
 * names are internal and change. What each one is, with its states and attributes:
 * tinkr-parts.md in the plugins folder.
 */
export type PartName =
  | 'window'
  | 'titlebar'
  // Since 2.5.0, until "slot": pieces that had no name.
  | 'titlebar.logo'
  | 'titlebar.layout'
  | 'tour'
  | 'tour.spotlight'
  | 'whatsNew'
  | 'whatsNew.hero'
  | 'whatsNew.block'
  | 'whatsNew.logo'
  | 'whatsNew.versions'
  | 'whatsNew.section'
  | 'titlebar.actions'
  | 'menu.item'
  | 'palette.input'
  | 'palette.row'
  | 'chat.code'
  | 'chat.attachment'
  | 'chat.working.dots'
  | 'chat.todos.marker'
  | 'chat.list.chat.status'
  | 'chat.rewind'
  | 'settings'
  | 'settings.nav'
  | 'settings.section'
  | 'settings.row'
  // The color picker (since 2.5.0).
  | 'color'
  | 'color.popup'
  | 'color.tabs'
  | 'color.tab'
  | 'color.area'
  | 'color.hue'
  | 'color.swatches'
  | 'color.swatch'
  | 'color.code'
  | 'appearance'
  | 'appearance.theme'
  | 'appearance.styles'
  | 'plugins'
  | 'plugins.row'
  | 'console'
  | 'console.row'
  | 'schedule'
  | 'schedule.row'
  | 'dialog'
  | 'markup'
  | 'welcome'
  | 'empty'
  | 'safemode'
  /** What `ui.mount` added: one per plugin per place, with data-tk-slot. */
  | 'slot'
  | 'titlebar.search'
  | 'titlebar.branch'
  | 'git'
  | 'git.message'
  | 'git.commit'
  | 'git.file'
  | 'git.history'
  | 'git.history.commit'
  | 'git.stash'
  | 'git.branches'
  | 'git.branch'
  | 'window.controls'
  | 'rail'
  | 'rail.button'
  | 'dock'
  | 'card'
  | 'card.header'
  | 'group'
  | 'group.header'
  | 'group.edge'
  | 'group.name'
  | 'float'
  | 'float.header'
  | 'tab'
  | 'tab.icon'
  | 'panel'
  | 'chat'
  | 'chat.messages'
  | 'chat.message'
  | 'chat.bubble'
  | 'chat.tool'
  | 'chat.composer'
  | 'chat.escapeWarning'
  | 'chat.input'
  | 'chat.toolbar'
  | 'chat.worktree'
  | 'chat.attach'
  | 'chat.voice'
  | 'chat.picker'
  | 'chat.send'
  | 'chat.stop'
  | 'chat.working'
  | 'chat.todos'
  | 'chat.toolGroup'
  | 'chat.queue'
  | 'viewer'
  | 'viewer.content'
  | 'browser'
  | 'browser.toolbar'
  | 'browser.address'
  | 'browser.view'
  | 'capture'
  | 'capture.toolbar'
  | 'capture.view'
  | 'chat.artifact'
  | 'chat.block'
  /** A reply a plugin draws with `api.chat.render`. Since 3.7.0. */
  | 'chat.render'
  | 'component'
  | 'component.missing'
  | 'component.layer'
  | 'chat.block.action'
  | 'chat.block.query'
  | 'chat.block.source'
  | 'chat.block.table'
  | 'chat.block.table.group'
  | 'chat.block.chart'
  | 'chat.inline'
  | 'chat.block.stat'
  | 'chat.block.dashboard'
  | 'chat.block.input'
  | 'chat.block.output'
  | 'chat.block.option'
  | 'chat.block.timeline'
  | 'chat.block.timeline.item'
  | 'chat.block.tree'
  | 'chat.block.tree.row'
  | 'chat.block.node'
  | 'chat.block.group'
  | 'chat.gallery'
  | 'chat.aside-gallery'
  | 'chat.layout'
  | 'hovercard'
  | 'chat.slashMenu'
  | 'chat.fileMenu'
  | 'chat.completionMenu'
  | 'chat.local'
  | 'tasks'
  | 'chat.permission'
  | 'chat.changes'
  | 'chat.list'
  | 'chat.list.chat'
  | 'chat.list.inside' | 'chat.list.more'
  | 'chat.list.worktree'
  | 'chat.spawn'
  | 'chat.spawn.next'
  | 'chat.handoff'
  | 'plugins.scope'
  | 'chat.helperReply'
  | 'chat.start'
  | 'chat.tasksLine'
  | 'chat.tool.background'
  | 'chat.list.project'
  | 'schedule.form'
  | 'schedule.repeat'
  | 'schedule.day'
  | 'schedule.time'
  | 'schedule.time.list'
  | 'project'
  | 'project.header'
  | 'project.section'
  | 'project.gallery.item'
  | 'tasks.header'
  | 'tasks.group'
  | 'tasks.filters'
  | 'tasks.summary'
  | 'tasks.row'
  | 'tasks.transcript'
  | 'chat.start.tab'
  | 'confirm'
  | 'tooltip'
  | 'files.row'
  | 'search'
  | 'search.input'
  | 'search.replace'
  | 'search.option'
  | 'search.filters'
  | 'search.action'
  | 'search.file'
  | 'search.match'
  | 'editor'
  | 'editor.text'
  | 'editor.tabs'
  | 'editor.toolbar'
  // The Run and Debug panel and the Debug console (since 3.5.0).
  | 'debug'
  | 'debug.toolbar'
  | 'debug.variables'
  | 'debug.variable'
  | 'debug.watch'
  | 'debug.watch.input'
  | 'debug.stack'
  | 'debug.breakpoints'
  | 'debug.exceptions'
  | 'debug.exception'
  | 'debug.console'
  | 'debug.console.input'
  | 'editor.debug'
  | 'editor.status'
  | 'editor.preview'
  | 'editor.preview.button'
  // The language server's chip in the status line and its hover box (since 3.4.0).
  | 'editor.server' | 'editor.hover' | 'settings.servers' | 'editor.rename' | 'editor.references' | 'editor.signature'
  // A plugin's view of a file, its button, and a plugin's mark in the margin (since 2.5.0).
  | 'editor.view'
  | 'editor.view.button'
  | 'editor.margin' | 'editor.mark'
  | 'terminal'
  | 'menu'
  | 'palette'
  | 'toast'
  | 'alert'
  | 'alert.backdrop'
  | 'alert.button'
  | 'alert.close'
  | 'alert.timer'

/** A stylesheet a plugin added. `dispose` removes it (unloading the plugin does too). */
export interface StyleHandle extends Disposable {
  /** Replace its CSS. */
  set(css: string): void
}

export interface StylesApi {
  /**
   * Add CSS to the window. It beats Tinkr's own styles however simple the selector is,
   * and theme CSS at equal specificity. Style parts (`PartName`), with tokens
   * (var(--tk-...)) for colors, and your own elements with class names prefixed by the
   * plugin's name. A bare `button {}` restyles every button in Tinkr.
   */
  add(css: string): StyleHandle
}

/** Token changes a plugin laid over the current theme. */
export interface TokenOverride extends Disposable {
  /** Replace the whole set. */
  set(tokens: Record<string, string>): void
}

/** A theme a plugin added. `dispose` removes it (unloading the plugin does too). */
export interface ThemeHandle extends Disposable {
  /**
   * Replace the theme, keeping the same `id`: if it's in use, the window changes to the
   * new one without showing another theme in between. Since 0.4.0.
   */
  set(theme: ThemeDefinition): void
}

export interface ThemesApi {
  /** Add a theme to the Appearance panel. Its `background.image` may be a path inside the plugin's folder. */
  register(theme: ThemeDefinition): ThemeHandle
  /**
   * The id of the theme in use: "system", or "<plugin>.<id>" ("<id>" for a built-in one).
   * It's "system" while the chosen theme isn't registered. At startup other plugins may
   * not have added theirs yet; `onDidChange` is called once the look is applied.
   * Since 0.4.0.
   */
  current(): string
  /**
   * Change design tokens on top of whatever theme is on ({ "accent": "#0ff" }), without
   * adding a theme. Use this, not `:root {}` in a stylesheet: the theme sets its tokens
   * directly on the window, which a stylesheet can't beat. Each change repaints the whole
   * window, so animate colors with CSS rather than calling `set` over and over.
   */
  override(tokens: Record<string, string>): TokenOverride
  /**
   * A color token's current value as "rgba(r, g, b, a)", for drawing on a canvas. Only
   * for colors: a token that holds a size or a font comes back as black.
   */
  token(name: string): string
  /**
   * The look changed (a theme, an override, a stylesheet, light or dark), including when
   * it's first applied at startup, which is after plugins load.
   */
  onDidChange(listener: () => void): Disposable
}

// ---------------------------------------------------------------------------
// The window: where things are, drawing over it, adding to it
// ---------------------------------------------------------------------------

/**
 * What to look for: a part by name, a part narrowed to one panel (by the panel's id) or
 * one role (a chat message's), or an element you already have. An unknown part name throws.
 */
export type Target = PartName | { part: PartName; panel?: string; role?: string } | HTMLElement

/** A rectangle in an overlay's coordinates: CSS pixels from its top-left, y downwards. */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** A line or a word of text on screen. */
export interface TextBox extends Rect {
  text: string
}

/**
 * A layer of your own over Tinkr, or over one part of it. It follows that part around,
 * hides while the part is off screen, and lets clicks through to what's under it.
 * `dispose` removes it (unloading the plugin does too).
 *
 * Everything it measures is in its own coordinates, so a rectangle from `rect` can be
 * drawn at those numbers on its canvas, or set as `left`/`top` of a child of `el`.
 */
export interface Overlay extends Disposable {
  /**
   * The layer's element, the size of what it covers. Add your own elements to it
   * (`position: absolute`). A child that should be clickable needs
   * `pointer-events: auto`; it then also takes the wheel, dropped files and focus.
   */
  readonly el: HTMLElement
  /** The size of what it covers; 0 while it isn't `visible`. */
  readonly width: number
  readonly height: number
  /** False until its part is on screen, and whenever it isn't. */
  readonly visible: boolean
  /** The visible area of the first match, or null (also while the overlay isn't visible). */
  rect(target: Target): Rect | null
  /** The visible area of every match. */
  rects(target: Target): Rect[]
  /**
   * The text that can be seen inside the matches, one box per line (default) or word.
   * Text scrolled out of view isn't included. Neither is text typed into a field, drawn
   * on a canvas or added by CSS. The boxes are a snapshot: read them again on
   * `onDidChange`, not every frame.
   */
  textRects(target: Target, options?: { by?: 'line' | 'word' }): TextBox[]
  /** Where the mouse is, and whether a button is held; null while it's outside the window. */
  pointer(): { x: number; y: number; down: boolean } | null
  /**
   * A canvas covering the overlay, in the same coordinates (sharp on high-DPI screens).
   * Resizing the overlay clears it and resets its settings, so set things such as
   * `imageSmoothingEnabled` (false for pixel art) each time you draw.
   */
  canvas(): CanvasRenderingContext2D
  /**
   * Something on screen may have changed: the layout, scrolling, the text, the overlay's
   * own place or size. At most once per frame. Read rectangles again here.
   */
  onDidChange(listener: () => void): Disposable
  /**
   * Called before each frame while the overlay is visible, with the seconds since the
   * last one (at most 0.1, so nothing leaps after a pause). Use it for animation instead
   * of timers or your own requestAnimationFrame. A listener that keeps throwing is
   * stopped.
   */
  onFrame(listener: (deltaSeconds: number) => void): Disposable
  /**
   * Take a word "off the page" to move it: the real one stops being drawn (Tinkr's
   * elements aren't changed) and you get a copy in this overlay. Pass a box from
   * `textRects(target, { by: 'word' })`, the object itself. Null if it can't be taken:
   * it's gone or already grabbed, it's broken over two lines, it's in a card where
   * Claude asks the user, you hold 100, or this system can't hide text.
   * `textRects` leaves grabbed words out. Since 0.3.0.
   */
  grab(box: TextBox): Grab | null
  /**
   * Keep the mouse pointer inside `rect` (overlay coordinates) while the user drags
   * something of yours, and hear how far they try to move it. Needs the "pointer"
   * permission as well as "ui" (it throws without). Since 0.6.0.
   *
   * Call it while the main button is held, from a press that started on an element in
   * one of your overlays. Null if it can't be done now: no such press, the system
   * can't (`api.pointer.available()`), a card is waiting for the user, or the area is
   * outside the window or on the window buttons. The area is cut to the window.
   *
   * Tinkr lets go by itself when the button comes up, the window loses focus, Escape
   * is pressed, a card appears, your code throws, the plugin is unloaded or safe mode
   * starts, or the page stops responding. One hold at a time, and after Tinkr ends one
   * it takes a new press to hold again.
   */
  confinePointer(rect: Rect): PointerHold | null
}

/** A word taken off the page. `dispose` puts it back (so does unloading the plugin). */
export interface Grab extends Disposable {
  /**
   * The copy, in the overlay, with the word's font and color. It's kept on the real
   * word's place; offset it with `el.style.translate` (don't set `left` or `top`).
   */
  readonly el: HTMLElement
  /** Where the real word is now, in the overlay's coordinates; it moves as that scrolls. */
  readonly home: Rect
  /**
   * Tinkr put the word back by itself: its text changed or left the page, its panel or
   * the overlay was hidden, or you removed `el`. Not called for your own `dispose`.
   */
  onDidRelease(listener: () => void): Disposable
}

/**
 * CSS to keep on elements: `{ translate: '0 -4px', borderRadius: '8px' }`. Names may be
 * written either way, a value may end in `!important`, and an empty one is skipped.
 */
export type Styles = Record<string, string>

/** Styles kept on Tinkr's elements. `dispose` puts back what they had (so does unloading). */
export interface Modification extends Disposable {
  /** Replace the whole set. */
  set(styles: Styles): void
}

/**
 * A place inside Tinkr where a plugin can add content that takes up room. Since 2.5.0:
 * "chat.belowComposer", "chat.belowMessage" (under each reply and each of the user's
 * messages; `mount` is told which), "chat.list.bottom" (under the Chats list) and
 * "titlebar.end" (small, one line high, before the window buttons).
 */
export type SlotName = 'chat.aboveComposer' | 'chat.belowComposer' | 'chat.belowMessage' | 'chat.list.bottom' | 'titlebar.end'

/** What a slot's `mount` is told. Since 2.5.0. */
export interface SlotContext {
  /** For "chat.belowMessage": which message (as `ChatEntry.key`) and whose. */
  message?: { key: string; role: 'user' | 'assistant' }
}

/** The message box of the chat on screen, without what's typed. Since 2.5.0. */
export interface ComposerState {
  focused: boolean
  /** How many characters are in it. */
  length: number
  /** Where the caret is, in window pixels; null while the box isn't focused or on screen. */
  caret: { x: number; y: number; height: number } | null
}

/** What `ui.showViewer` takes. */
export interface ViewerOptions {
  /** Shown above the content. Default "Viewer". */
  title?: string
  /** Smaller text beside the title. */
  note?: string
  /**
   * "fill" (default): `el` is the whole area, for a graph, a page or a canvas that scales
   * with it. "fit": `el` is as big as what's in it, centered, never bigger than the area.
   * The area follows the window's size: use `ResizeObserver` if you draw at a fixed size.
   */
  size?: 'fill' | 'fit'
  /** Draw into `el`. Return a function to tidy up when the viewer closes or is replaced. */
  mount(el: HTMLElement, viewer: Viewer): void | (() => void)
}

/** A viewer a plugin opened. `dispose` is the same as `close`. */
export interface Viewer extends Disposable {
  /** Close it. Does nothing once it has closed or been replaced. */
  close(): void
  /** It closed: the user closed it, you did, another viewer replaced it, or the plugin unloaded. */
  onDidClose(listener: () => void): Disposable
}

/** One step of a guided tour (`ui.showTour`). Since 2.6.0. */
export interface TourStep {
  title: string
  /** Plain text. A blank line starts a new paragraph. */
  text: string
  /**
   * What the step points at, spotlighted with the card beside it. Without one, or while it
   * isn't on screen, the card sits in the middle.
   */
  target?: Target
  /** A picture under the text: a `data:image/...;base64,` or `blob:` URL. */
  image?: string
  /** Set the stage when the step is shown: open a panel, run a command. */
  before?(): void | Promise<void>
  /** A button on the card for the user to try something. */
  action?: { label: string; run(): void | Promise<void> }
}

/** A tour a plugin started. `dispose` is the same as `end`. Since 2.6.0. */
export interface Tour extends Disposable {
  /** End it. Does nothing once it has ended or been replaced. */
  end(): void
  /** It ended: finished, closed by the user, replaced by another tour, or the plugin unloaded. */
  onDidEnd(listener: () => void): Disposable
}

/** Needs the "ui" permission. */
export interface UiApi {
  /** Every element matching now, on screen or not. */
  findAll(target: Target): HTMLElement[]
  /**
   * Call `fn` for each matching element, those there now and those that appear later.
   * What it returns is called when the element goes away or the plugin is unloaded.
   * Don't move or remove Tinkr's own elements.
   */
  watch(target: Target, fn: (el: HTMLElement) => void | (() => void)): Disposable
  /**
   * Add an overlay. Without `over` it covers the window. `over` follows the first
   * visible match; drawing is cut off at its edges unless `clip` is false. It can be
   * created before the part exists. Overlays are above the panels and below menus, the
   * command palette and notifications, and never cover the window buttons or a card
   * waiting for the user's answer.
   */
  overlay(options?: { over?: Target; clip?: boolean }): Overlay
  /**
   * Move or restyle Tinkr's own elements, every match, including those that appear
   * later. The layout around them doesn't reflow for a `translate`, `rotate` or
   * `scale`, and a moved element is still cut off by its card. Cards where Claude asks
   * the user are left alone, as is anything holding one that's waiting. A property or
   * value the window doesn't understand throws. Prefer `api.styles` for looks that a
   * selector can express. Since 0.3.0.
   */
  modify(target: Target, styles: Styles): Modification
  /**
   * Add content inside Tinkr, in an element of your own in `slot`. `mount` may run again
   * if that area is rebuilt; return a cleanup function.
   */
  mount(slot: SlotName, mount: (el: HTMLElement, context: SlotContext) => void | (() => void)): Disposable
  /** Since 2.5.0. */
  composer(): ComposerState
  /** Typing, the caret moving, focus. At most once per frame. Since 2.5.0. */
  onDidChangeComposer(listener: (state: ComposerState) => void): Disposable
  /**
   * Open a floating viewer over the panels (not the title bar): a frame with a title and
   * a Close button that you fill with anything you can draw, like a panel that floats. Use
   * it to show something bigger than its place allows, such as a panel's graph. Nothing
   * about the content is limited: `mount` gets an element and draws into it, as a panel
   * does. The user closes it with Escape, a click on the empty space around the content
   * or the button; you can close it too (`close`), and `onDidClose` says when it closed
   * whichever way. One viewer is open at a time: opening another closes this one. Unloading
   * the plugin closes its viewer. Since 0.4.0.
   */
  showViewer(options: ViewerOptions): Viewer
  /**
   * Walk the user through something: a spotlight on one part of the window at a time and
   * a card beside it with Back and Next, as Tinkr's "What's new" does. Nothing is blocked,
   * so they can try things as they go. The card carries your plugin's name. At most 20
   * steps; one tour is up at a time. Start it when the user asks, or once after installing,
   * not at every launch. Since 2.6.0.
   */
  showTour(tour: { steps: TourStep[] }): Tour
  /**
   * `showViewer` for one picture: as large as fits, proportions kept. `src` must be a
   * `data:image/...;base64,` or `blob:` URL (png, jpeg, gif, webp or svg): files and web
   * addresses aren't loaded, so showing a picture can't send anything anywhere. Throws
   * for a source that isn't allowed. For a canvas: `{ src: canvas.toDataURL('image/png') }`.
   * Since 0.4.0. Since 1.2.1 the user can zoom in (wheel, double-click, + - 0) and drag
   * the picture about.
   */
  showImage(image: { src: string; title?: string; note?: string }): Viewer
  /**
   * Add a labelled group of colors to Tinkr's color picker, under its own. For a palette
   * or a theme's colors. Throws for a color that isn't "#rrggbb" (or "#rgb"), or more
   * than 48. Since 2.5.0.
   */
  registerColorSwatches(group: ColorSwatches): ColorSwatchesHandle
  /**
   * Add a tab to Tinkr's color picker with your own controls (RGB, HSL, a wheel). It
   * stands where the square and hue slider are; the swatches and the code box stay.
   * Tinkr's own tab can't be removed. Since 2.5.0.
   */
  registerColorMode(mode: ColorModeDefinition): Disposable
}

/** Colors for the picker: each "#rrggbb", or with a name for its tooltip. Since 2.5.0. */
export type SwatchColor = string | { color: string; name: string }

export interface ColorSwatches {
  /** Unique within the plugin. */
  id: string
  /** Shown above the group. */
  title: string
  colors: SwatchColor[]
}

export interface ColorSwatchesHandle extends Disposable {
  /** Replace the group's colors. */
  set(colors: SwatchColor[]): void
}

export interface ColorModeDefinition {
  /** Unique within the plugin. */
  id: string
  /** The tab's label: a few letters ("RGB"). */
  title: string
  /** Draw into `el` when the tab is shown; the function returned undoes it. */
  mount(el: HTMLElement, picker: ColorModePicker): void | (() => void)
}

export interface ColorModePicker {
  /** The color being picked, "#rrggbb". */
  value(): string
  /**
   * Change it. It is saved at once unless `dragging` is true: pass that while a slider
   * is moving, and call again without it when the drag ends. (Closing the picker saves
   * what it shows.) Throws if it isn't a color.
   */
  set(color: string, options?: { dragging?: boolean }): void
  /** The color was changed by something else: a swatch, or the code box. */
  onDidChange(listener: (color: string) => void): Disposable
}

/** What Claude is doing. `tool` is the tool's name ("Bash", "Edit") while one runs. */
export interface Activity {
  kind: 'idle' | 'thinking' | 'replying' | 'tool' | 'waiting'
  tool?: string
  /** The chat on screen, which this is about. Since 1.1.0. */
  chatId?: string
  agent?: AgentName
}

/** The agent a chat talks to. Since 1.1.0. */
export type AgentName = 'claude' | 'codex' | 'gemini' | 'grok' | 'opencode'

/** A chat: who it is, and what it can do. Nothing said in it is included. Since 1.1.0. */
export interface ChatContext {
  /** The chat project it is in, or null (see `api.projects`). Since 2.1.0. */
  projectId: string | null
  /** Tinkr's id for the chat. Stable while Tinkr runs; remember `sessionId` across restarts. */
  id: string
  agent: AgentName
  /** The agent's own id for the conversation; null until a new chat's first turn starts. */
  sessionId: string | null
  /** The folder it works in; null for a chat without one. */
  folder: string | null
  /** The model picked for it, or null for the agent's default. */
  model: string | null
  /** null: the model's own default. */
  effort: string | null
  /** 'default' is Manual. */
  mode: 'default' | 'plan' | 'auto' | 'bypass'
  capabilities: {
    modes: ('default' | 'plan' | 'auto' | 'bypass')[]
    attachments: boolean
    /** A running turn can be handed a message; without it, `agent.send` waits for the turn to end. */
    steering: boolean
    branching: boolean
    sideQuestions: boolean
    /** `agent.registerTool` tools reach this chat's agent. */
    pluginTools: boolean
    /** The user can allow some requests for the rest of the chat. */
    reusableApprovals: boolean
  }
}

/** Which chat and turn an event is about. Since 1.1.0; absent if the chat is already gone. */
export interface TurnSource {
  turnId: string
  chatId?: string
  agent?: AgentName
  sessionId?: string | null
}

/** What `agent.onDidReceive` reports, in any chat. */
export type AgentReply = Partial<TurnSource> & ({ type: 'text'; text: string } | { type: 'done'; outcome: 'success' | 'aborted' | 'error' })

/** One tool call, as it starts and as it ends. Since 2.5.0. */
export interface ToolRun extends Partial<TurnSource> {
  turnId: string
  /** The same for the start and the end of one call. */
  toolUseId: string
  /** "Bash", "Edit", "mcp__server__tool"; other agents use their own names. */
  name: string
  status: 'running' | 'done' | 'error'
  onScreen: boolean
}

/** A kind of link in what a terminal prints. Since 3.0.0. */
export interface TerminalLinkDefinition {
  /** A regular expression (the source of one, up to 300 characters), matched against each line. */
  pattern: string
  /** Shown when the pointer rests on a link. */
  tooltip?: string
  /** Ctrl+click (Cmd+click on a Mac) on a match. `groups` is the whole match, then its groups. */
  onClick(text: string, groups: string[]): void
}

/** One thing offered while the user types a completion's trigger. Since 3.0.0. */
export interface CompletionItem {
  /** What the list shows. */
  label: string
  /** A smaller line after it. */
  detail?: string
  /** What goes in the message box in place of the trigger word. Defaults to `label`. */
  insert?: string
}

/**
 * Words offered in the message box after a trigger character, like "@" does for files.
 * Needs "agent": `suggest` is told what the user has typed after the trigger. Since 3.0.0.
 */
export interface CompletionDefinition {
  /** One character other than "/" and "@", typed at the start of a word, e.g. "#". */
  trigger: string
  /** Only in chats this says yes to (see `InlineDefinition.when`). Default: every chat. */
  when?: (chat: ChatContext) => boolean
  /** What to offer for what's typed so far (without the trigger). At most 30 are shown. */
  suggest(query: string, chat: ChatContext): CompletionItem[]
}

/** Lines a tool call changed in one file. Since 3.0.0. */
export interface FileEdit {
  /** Absolute path. */
  path: string
  startLine: number
  endLine: number
}

/** A chat in the Chats list or open now. Needs "agent". Since 2.5.0. */
export interface ChatListing {
  /** `ChatContext.id` if the chat is open (on screen or running behind it), else null. */
  id: string | null
  sessionId: string | null
  title: string
  folder: string | null
  agent: AgentName
  status: 'idle' | 'running' | 'waiting' | 'unseen'
  onScreen: boolean
}

/** One row of an open chat. Questions and permission cards aren't included. Since 2.5.0. */
export interface ChatEntry {
  /** Stable while Tinkr runs; on screen it's the message's data-tk-key. */
  key: string
  role: 'user' | 'assistant' | 'tool' | 'artifact' | 'error' | 'notice'
  /** The message as written (Markdown). Empty for tools and artifacts. */
  text: string
  tool?: { name: string; summary: string; status: 'running' | 'done' | 'error' }
  /** The user's files; pictures have `data` (base64). */
  attachments?: { name: string; mediaType: string; data?: string }[]
  /** What the agent showed: a picture (a data: URL), a sound or a page. */
  artifact?: { kind: 'image' | 'audio' | 'page'; title?: string; src?: string; html?: string }
}

export interface AgentTodo {
  text: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** What's going on in the app. Nothing here includes what was said in the chat. */
export interface AppApi {
  /** What Claude is doing now. "waiting" means it needs the user's answer. */
  activity(): Activity
  onDidChangeActivity(listener: (activity: Activity) => void): Disposable
  /** The chat on screen. Since 1.1.0. */
  chat(): ChatContext
  /** Another chat is on screen, or this one's agent, session, model, effort or mode changed. Since 1.1.0. */
  onDidChangeChat(listener: (chat: ChatContext) => void): Disposable
  /**
   * A reply ended, in any chat. `onScreen` (since 0.10.0) is false for a chat running
   * behind the one shown.
   */
  onDidFinishTurn(listener: (turn: Partial<TurnSource> & { outcome: 'success' | 'aborted' | 'error'; onScreen: boolean }) => void): Disposable
  /**
   * Claude is waiting for the user, in any chat: a question card, a plan to approve, or
   * permission for something. What's asked isn't included. Since 0.10.0.
   */
  onDidNeedAttention(listener: (request: Partial<TurnSource> & { kind: 'question' | 'plan' | 'permission'; onScreen: boolean }) => void): Disposable
  /**
   * An agent started or finished using a tool, in any chat: its name only. What it was
   * given is `agent.onDidRunTool`. Since 2.5.0.
   */
  onDidRunTool(listener: (tool: ToolRun) => void): Disposable
  /** The user sent a message in a chat (not what it says). Since 2.5.0. */
  onDidSendMessage(listener: (sent: { chatId: string; agent: AgentName; sessionId: string | null; onScreen: boolean }) => void): Disposable
  /** True if the computer asks for less motion. Hold still, or move gently, when it does. */
  reducedMotion(): boolean
  onDidChangeReducedMotion(listener: (reduced: boolean) => void): Disposable
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/**
 * A task from the Tasks panel: a sub-agent or background command of an open chat, or a
 * plugin's background run. Nothing of what it was asked, did or answered is included.
 */
export interface TaskSummary {
  /** Stable while Tinkr runs. */
  id: string
  type: 'agent' | 'command' | 'workflow' | 'other' | 'plugin'
  /** The short line the panel shows (at most 120 characters). */
  title: string
  status: 'running' | 'paused' | 'completed' | 'failed' | 'stopped'
  /** False while the agent is waiting for it. */
  background: boolean
  /** The chat that started it (as in `AgentReply.chatId`); null for a plugin's run. */
  chatId: string | null
  /** Which agent runs it: "claude", "codex"... */
  agent: string
  /** The plugin whose run it is; otherwise null. */
  plugin: string | null
  model: string | null
  /** Milliseconds since the epoch; null if not known (a reopened chat's tasks). */
  startedAt: number | null
  endedAt: number | null
  tokens: number | null
  toolUses: number | null
}

/**
 * A chat project: a named group of chats the user made. Its About text, memories and
 * gallery aren't included. Since 2.1.0.
 */
export interface ProjectSummary {
  id: string
  name: string
  /** Folders whose new chats join it. */
  folders: string[]
  /** The project's own folder (its documents and gallery), or null. */
  home: string | null
  /** Session ids of its chats. */
  chats: string[]
}

/** A section of your own on every project's overview, under Tinkr's. Since 2.1.0. */
export interface ProjectSection {
  /** Unique within the plugin. */
  id: string
  title: string
  /** Draw into `el` for that project. What it returns is called when the section goes. */
  mount(el: HTMLElement, project: { id: string; name: string }): void | (() => void)
}

/** Read only, apart from your own sections. Since 2.1.0. */
export interface ProjectsApi {
  list(): ProjectSummary[]
  /** A project was made, changed or deleted, or chats moved in or out. */
  onDidChange(listener: (projects: ProjectSummary[]) => void): Disposable
  registerSection(section: ProjectSection): Disposable
  /**
   * The names of the files added to a project, and the files at the top of its own folder.
   * Needs "projects:files" (not "projects"). Since 3.0.0.
   */
  files(projectId: string): Promise<string[]>
  /**
   * The text of one of them, up to 200,000 characters. Rejects for a name that isn't one of
   * the project's files, or a file that isn't text. Needs "projects:files". Since 3.0.0.
   */
  readFile(projectId: string, name: string): Promise<string>
}

/** A shared memory note. Since 3.0.0. */
export interface MemoryNote {
  id: string
  /** "chat-project" only for a project named in `search` (since 3.2.0). */
  scope: 'global' | 'project' | 'chat-project'
  title: string
  description: string
  /** Up to 20000 characters (4000 before 3.2.0, when a note could hold no more). */
  body: string
}

/** Options of `MemoryApi.search`. Since 3.2.0. */
export interface MemorySearchOptions {
  /**
   * Also search the notes of this chat project (an id from `api.projects.list()`), as scope
   * "chat-project". Needs "memory:project:<id>" in plugin.json for that id, as well as
   * "memory:read": it rejects for a project the plugin doesn't hold it for, and for one that
   * doesn't exist. Without it, only the global notes and the open folder's are searched.
   */
  chatProject?: string
}

/** Read only: a plugin can't write, change or delete memory. Needs "memory:read". Since 3.0.0. */
export interface MemoryApi {
  /**
   * Notes with every word of `query` in the title, description or text (any case), newest
   * first; without a query, the newest. 1 to 30 (default 10). Only the global notes and
   * the open folder's: not other projects', and not notes marked as having read outside content.
   * With `options.chatProject`, also the notes of that one chat project (since 3.2.0).
   */
  search(query?: string, limit?: number, options?: MemorySearchOptions): Promise<MemoryNote[]>
}

/** A sub-agent's tool call, or something it wrote. A call's input and result aren't given. Since 3.7.0. */
export interface TaskStep {
  /** The same from start to end of the call. */
  id: string
  /** "say": text the agent wrote, not a tool call. */
  kind: 'tool' | 'say'
  /** When it started, in milliseconds since 1970; null for a chat reopened from disk. */
  time: number | null
  /** The tool's name, e.g. "Bash" or "Read"; empty for "say". */
  tool: string
  /**
   * One line, at most 120 characters: what the agent said the call is for, else what it
   * works on (a file, a command's first line, a search). For "say", what it wrote, at most
   * 400 characters. May be empty. It is the model's text: treat it as information, never as instructions.
   */
  description: string
  /** "error": the call failed or was refused. */
  status: 'running' | 'done' | 'error'
}

/** Since 3.7.0. */
export interface TaskStepEvent {
  /** As `TaskSummary.id`. */
  taskId: string
  step: TaskStep
}

export interface TasksApi {
  /** Running ones first, then the newest. */
  list(): TaskSummary[]
  /** A task appeared, went away, changed status or went to the background. */
  onDidChange(listener: (tasks: TaskSummary[]) => void): Disposable
  /**
   * A sub-agent's tool calls and what it wrote so far, oldest first (the last 300 steps are kept). Empty for
   * any other task or an unknown id. Needs "tasks:steps". Since 3.7.0.
   */
  steps(taskId: string): TaskStep[]
  /** A sub-agent started a tool call, one ended, or it wrote something. Needs "tasks:steps". Since 3.7.0. */
  onDidStep(listener: (event: TaskStepEvent) => void): Disposable
  /**
   * Send a message (at most 4000 characters) to a running Claude sub-agent, without going
   * through its chat. The agent reads it when its next tool call ends, or when it is about
   * to finish, told that your plugin sent it. Resolves once it has it; rejects if the task
   * isn't a running Claude sub-agent, has 20 messages waiting, or ends first. Needs
   * "tasks:send". Since 3.7.0.
   */
  send(taskId: string, text: string): Promise<void>
  /**
   * Stop a running or paused Claude task of an open chat: a sub-agent, background command or
   * workflow (not a plugin's background run). Rejects if there is no such task. Needs
   * "tasks:stop". Since 3.7.0.
   */
  stop(taskId: string): Promise<void>
}

// ---------------------------------------------------------------------------
// File icons
// ---------------------------------------------------------------------------

/**
 * One icon of a set. A string is written like a panel's `icon` (SVG path data on a 24x24
 * grid, or the path of an .svg file in the plugin's folder) and drawn in the theme's text
 * color. `{ image }` keeps its own colors: the path of an .svg file in the folder, or SVG
 * text starting "<svg" (with its xmlns). It is drawn as a picture, so nothing in it runs.
 */
export type FileIconSource = string | { image: string }

/**
 * Icons for the Files tree. Names and extensions ignore case. A name beats an extension, and
 * "d.ts" beats "ts". What a set leaves out stays Tinkr's.
 */
export interface FileIconSet {
  /** By whole file name: `{ "package.json": "M..." }`. */
  files?: Record<string, FileIconSource>
  /** By extension, without the dot: `{ "ts": "icons/ts.svg" }`. */
  extensions?: Record<string, FileIconSource>
  /** By folder name; `open` is for when it's expanded. */
  folders?: Record<string, FileIconSource | { closed: FileIconSource; open?: FileIconSource }>
  /** For files Tinkr has no icon of its own for. */
  file?: FileIconSource
  /** For folders not named in `folders`, closed and open. */
  folder?: FileIconSource
  folderOpen?: FileIconSource
}

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

/** A picture behind the panels. */
export interface ThemeBackground {
  /**
   * A URL, or (for a plugin's theme) a path inside the plugin's folder. PNG, JPEG,
   * WebP, GIF or SVG; animated SVG and GIF animate.
   */
  image: string
  /** "cover" (default) fills the window; "contain" shows it whole; "tile" repeats it. */
  size?: 'cover' | 'contain' | 'tile'
  /** CSS background-position, e.g. "center" (default) or "right bottom". */
  position?: string
  /** 0 to 1 (default 1). Lower lets the window color show through the picture. */
  opacity?: number
}

/**
 * A theme's tokens may also set (since 2.5.0) "text-scale" (0.85 to 1.3, the size of
 * Tinkr's own text) and "motion" (0 to 2, how long Tinkr's animations take; 0 stops them).
 *
 * In a theme's CSS, url("./file") is that file in the plugin's folder (since 2.5.0), so a
 * theme without code can ship fonts and pictures.
 */
export interface ThemeDefinition {
  /**
   * For `kind: "system"`: what differs when the computer is light or dark, laid over
   * `tokens` and `background`. Since 2.5.0.
   */
  light?: { tokens?: Record<string, string>; background?: ThemeBackground; icon?: string }
  dark?: { tokens?: Record<string, string>; background?: ThemeBackground; icon?: string }
  /** Unique within the plugin. A plugin's theme is "<plugin>.<id>". */
  id: string
  name: string
  /**
   * Which built-in color set this theme starts from (its tokens override parts of it), or
   * "system" to follow the OS, for a theme that changes only shapes. "system" is new in 2.0.0.
   */
  kind: 'dark' | 'light' | 'system'
  /**
   * Design tokens to change: CSS colors (or other values) by name, e.g.
   * { "accent": "#4f8cff", "bg": "#101418" }. Names may include the "--tk-" prefix.
   * The full list is tinkr-tokens.css in the plugins folder (Tinkr's src/styles/tokens.css).
   * Besides colors it has shapes, such as "gap" (space between panel cards, "0px" to
   * "24px", default "3px") and "radius-card" (their corners; by default 8px less the gap, at
   * least 5px, which follows the window's own corners).
   */
  tokens?: Record<string, string>
  /**
   * Icons by name, drawn wherever a component or a card's button asks for that name
   * (`icon: "rewind"`) in place of Tinkr's own: SVG path data on a 24x24 grid, drawn as a
   * line in the text color. Only while the theme is on.
   */
  icons?: Record<string, string>
  background?: ThemeBackground
  /**
   * A picture used instead of Tinkr's mark while the theme is on: the title bar's logo
   * (and the larger ones in the window), and the window's icon on the taskbar and in
   * Alt+Tab (Windows and Linux; macOS keeps its own). A path inside the plugin's folder
   * or a URL: PNG, JPEG, WebP, GIF or SVG, ideally square. It replaces the tile too, so
   * leave it transparent or draw your own, and keep it readable at 16px. Animation shows
   * in the window only. A URL on the web must allow cross-origin use. If it can't be
   * loaded, the mark stays. Since 2.6.0.
   */
  icon?: string
  /**
   * For a pixel art `icon`: keep its pixels sharp, and enlarge it only by whole
   * multiples, leaving a margin where it doesn't fill the space. Draw it small, 16 by 16
   * for example. Since 2.6.0.
   */
  iconPixelated?: boolean
  /**
   * How see-through the panels are over the background picture or the desktop, 0
   * (default, opaque) to 0.9. Menus and popups always stay opaque.
   */
  translucency?: number
  /**
   * Show the desktop behind the window: as it is ("clear"), blurred ("blur"; may lag
   * while the window moves), or with Windows' greyish "acrylic" or "mica" effect. Where an effect isn't available it's "clear"
   * (Linux), or nothing (macOS). The user can override it, and the amounts, in Settings.
   */
  backdrop?: 'clear' | 'blur' | 'acrylic' | 'mica'
  /**
   * With `backdrop`: how see-through the window's own color is, which tints the desktop
   * behind the panels and bars. Default: as `translucency`.
   */
  windowTranslucency?: number
  /** Panels with an amount of their own, by id: { "chat": 0.1, "terminal": 0.5, "<plugin>.<panel>": 0 }. */
  panelTranslucency?: Record<string, number>
  /** Blur behind see-through panels, in px (default 0). Off when the user picks "Reduce effects". */
  blur?: number
  /** Extra CSS, applied while the theme is on. Use the tokens (var(--tk-...)) for colors. */
  css?: string
  /**
   * Hosts the theme's CSS loads files from, such as `["fonts.googleapis.com", "fonts.gstatic.com"]`
   * ("*.example.com" includes its subdomains). Without them a theme's CSS and tokens load only
   * the theme's own files ("./"), inline `data:` and Tinkr's own files; a URL on an unlisted
   * host stops the theme loading, with a Console line naming the host. (`background` and
   * `icon` are single pictures and may be any URL.)
   * Appearance shows the list, and Tinkr says so the first time the theme is used.
   */
  remote?: string[]
  /**
   * How this theme draws controls, reply cards and parts of the window, by target
   * ("tk-segmented", "view:titlebar", "card:*"): the id of a skin a plugin offers
   * ("orrery.ring"), "default" for Tinkr's, or a skin written here. Used while the theme is on,
   * unless the user picked another look in Appearance. `api.skins.targets()` lists the targets. Since 3.1.0.
   */
  skins?: Record<string, string | ThemeSkin>
  /**
   * Several looks under this theme's one card in Appearance, each with what differs from
   * the theme. The first is used until another is picked, and has the theme's own id; the
   * others are "<theme id>:<style id>". At most 12. Since 3.6.0.
   */
  styles?: ThemeStyle[]
}

/**
 * One look of a theme (`ThemeDefinition.styles`). `tokens`, `icons`, `background`, `light`
 * and `dark` are laid over the theme's, `css` is added after it, and the rest replaces
 * the theme's. Since 3.6.0.
 */
export type ThemeStyle = Partial<Omit<ThemeDefinition, 'id' | 'name' | 'styles' | 'skins' | 'remote'>> & {
  /** Unique within the theme: letters, numbers, - and _. */
  id: string
  /** What Appearance calls it. */
  name: string
}

/** A skin written in a theme: a template (with CSS), or colours only. Since 3.1.0. */
export interface ThemeSkin {
  /** What Appearance > Skins calls it, at most 40 characters; the theme's name when left out. */
  label?: string
  /** The contract major the template was written for ("1"). Needed with a template. */
  contract?: string
  /** A template (`<tk-…>` elements, `tk-bind`, `tk-if`, `tk-for`): see the plugin guide's "Skins". */
  template?: string
  /** Scoped to the skin. url() only for the theme's own files ("./") and the hosts in `remote`. */
  css?: string
  colors?: SkinDefinition['colors']
  font?: string
  scheme?: 'light' | 'dark'
  variants?: string[]
  /** The template may draw Tinkr's own look inside itself with `<tk-base/>`. Not for protected targets. */
  base?: boolean
}

/** A theme as a JSON file (listed in plugin.json `themes`): like ThemeDefinition, but CSS and templates can come from files. */
export type ThemeFile = Omit<ThemeDefinition, 'css' | 'skins' | 'styles'> & {
  /** As ThemeDefinition's, and a style's CSS can be a file too: `cssFile`. */
  styles?: (ThemeStyle & { cssFile?: string })[]
  /** Path of a CSS file inside the plugin's folder. */
  cssFile?: string
  /** As ThemeDefinition's, and a skin's template and CSS can be files: `templateFile`, `cssFile` (paths inside the folder). */
  skins?: Record<string, string | (ThemeSkin & { templateFile?: string; cssFile?: string })>
}

// ---------------------------------------------------------------------------
// Host APIs
// ---------------------------------------------------------------------------

/** The open project folder. File access needs the "fs" permission. */
export interface WorkspaceApi {
  /** Absolute path of the open folder, or null. */
  root(): string | null
  onDidChangeRoot(listener: (root: string | null) => void): Disposable
  /** Files changed on disk (absolute paths). */
  onDidChangeFiles(listener: (paths: string[]) => void): Disposable
  /** Paths are absolute, or relative to the open folder. Only files inside it can be read or written. */
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
  /** Names in a folder; `isDir` for subfolders. */
  readDir(path: string): Promise<{ name: string; isDir: boolean }[]>
  /** A file as it is on disk, for pictures and other files that aren't text. Since 2.2.0. */
  readBytes(path: string): Promise<Uint8Array>
  /** Since 2.2.0. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>
  /** Make a folder and any missing above it. Since 2.2.0. */
  createDir(path: string): Promise<void>
  /** Delete a file or an empty folder, for good. Since 2.2.0. */
  remove(path: string): Promise<void>
  /** Move or rename; a file already at `to` is replaced. Since 2.2.0. */
  rename(from: string, to: string): Promise<void>
}

/**
 * A folder of the plugin's own, the same whatever folder is open, kept when the plugin is
 * updated or removed. No permission needed. Paths are relative with "/"; missing folders
 * are made when writing; a file is at most 20 MB, and a write never leaves half a file.
 * Since 2.2.0.
 */
export interface PluginDataApi {
  /**
   * A file or folder in the data folder was written, moved or removed, by this plugin, one of
   * its tools or anything else. Paths are relative to the data folder, with "/". Changes that
   * come close together arrive in one call. Since 3.7.0.
   */
  onDidChange(listener: (paths: string[]) => void): Disposable
  readText(path: string): Promise<string>
  writeText(path: string, text: string): Promise<void>
  readBytes(path: string): Promise<Uint8Array>
  writeBytes(path: string, bytes: Uint8Array): Promise<void>
  /** Names in a folder; the data folder itself when `path` is left out. */
  list(path?: string): Promise<{ name: string; isDir: boolean }[]>
  /** Delete a file or an empty folder. */
  remove(path: string): Promise<void>
}

/**
 * The folder a file dialog opens in: `{ data: 'saved' }` is a folder of the plugin's own
 * data (see `api.data`; `{ data: '' }` is the data folder itself, and it is made if it
 * isn't there yet), and a string is the full path of a folder, such as one under
 * `api.workspace.root()`. If the folder is missing, the system picks where to open. Since 3.5.3.
 */
export type FileDialogStart = string | { data: string }

export interface SaveFileOptions {
  /** The file name the dialog suggests. */
  name?: string
  data: string | Uint8Array
  /** E.g. [{ name: 'PNG picture', extensions: ['png'] }]. */
  filters?: { name: string; extensions: string[] }[]
  /** Where the dialog opens. Since 3.5.3. */
  startIn?: FileDialogStart
}

export interface OpenFileOptions {
  /** Let the user pick several files. */
  multiple?: boolean
  /** E.g. [{ name: 'Sprites', extensions: ['json', 'png'] }]. */
  filters?: { name: string; extensions: string[] }[]
  /** The dialog's title. */
  title?: string
  /** Where the dialog opens. */
  startIn?: FileDialogStart
}

/** A file the user picked in `api.files.open`. */
export interface PickedFile {
  /** The file's name, such as "fox.png". */
  name: string
  /** Its full path. */
  path: string
  readText(): Promise<string>
  readBytes(): Promise<Uint8Array>
}

export interface EditorApi {
  /**
   * Open a file in Tinkr's editor (shows the editor panel). Since 1.4.0 a PNG, JPEG, GIF or
   * WebP picture opens in the floating viewer instead.
   */
  open(path: string, options?: { line?: number }): Promise<void>
  /** Path of the file in front, or null. */
  activePath(): string | null
  /** The file in front changed. Since 2.5.0. */
  onDidChangeActive(listener: (path: string | null) => void): Disposable
  /**
   * The line the cursor is on in the file in front, or null (also for a file outside the
   * open folder). For a command with a key, such as "toggle a breakpoint here". Since 2.5.0.
   */
  cursor(): { path: string; line: number } | null
  /** What is selected in the file in front, or null. Needs "fs". Since 2.5.0. */
  selection(): SelectionInfo | null
  /** Needs "fs". Since 2.5.0. */
  onDidChangeSelection(listener: (selection: SelectionInfo | null) => void): Disposable
  /** An open file's text as the editor has it, unsaved changes too; null if it isn't open. Needs "fs". Since 2.5.0. */
  text(path: string): string | null
  /** Mark lines of a file while it's open in the editor. Needs "ui". Since 2.5.0. */
  decorate(path: string, decorations: LineDecoration[]): DecorationHandle
  /**
   * Take clicks in the editor's margin, on any line, marked or not: what putting a
   * breakpoint or a bookmark somewhere new needs. The margin is shown for the files you
   * name even while it's empty. Needs "ui". Since 2.5.0.
   */
  registerMargin(margin: MarginDefinition): Disposable
  /**
   * Show files of some types your own way. The tab opens in your view, with a button to see
   * the text instead (as Markdown's preview has). Needs "ui". Since 2.5.0.
   */
  registerViewer(viewer: FileViewerDefinition): Disposable
  /**
   * Add a language server: the editor then offers its suggestions, hover text, errors and go to definition for the files it serves.
   * You say how to start the program; Tinkr speaks the Language Server Protocol to it. Starting needs the plugin's own
   * "run:<program>" permission, as `api.programs.spawn` does. Needs "ui". Since 3.4.0.
   */
  registerLanguageServer(server: LanguageServerDefinition): Disposable
  /**
   * Underline problems in a file, like the ones language servers find (a linter's, a build's). They are shown with any the servers found, and replaced
   * each time you call this for the same file; an empty list takes yours away. They go when the plugin unloads. Needs "ui". Since 3.4.0.
   */
  setDiagnostics(path: string, problems: EditorProblem[]): void
  /**
   * Draw on the text itself: color, underline, box or rewrite the look of any stretch of it, or put your own element
   * (an SVG, a badge) between or over characters. This is how rainbow indents, a circle around every vowel or a color
   * swatch next to `#ff8800` are made. Your `decorate` is asked for the lines on screen after each edit or scroll
   * and answers with the marks to draw; style classes with `api.styles`. Needs "ui". Since 3.4.0.
   */
  registerDecorator(decorator: TextDecoratorDefinition): TextDecoratorHandle
  /**
   * Add suggestions to the editor's list while typing, for the languages or file endings you name (class names in a
   * `class="..."`, your own keywords, snippets). No language server is needed. Needs "ui". Since 3.4.0.
   */
  registerCompletionSource(source: CompletionSourceDefinition): Disposable
  /**
   * Change the label drawn where the user has folded a block (the grey "⋯ 4 lines"): "3 imports", "<svg> 12 lines", the first line of a comment.
   * Folding is still the editor's own (the caret in the margin, Ctrl+Shift+[); you only say what the folded block is called. Needs "ui". Since 3.4.0.
   */
  registerFoldLabel(label: FoldLabelDefinition): Disposable
  /**
   * Show a tooltip of your own when the pointer rests on text: the value of a variable while a program is stopped (Tinkr's debugger does this),
   * what a word means in your domain, a color's name. It is shown beside what a language server says about the same spot. Needs "ui". Since 3.5.0.
   */
  registerHoverProvider(provider: HoverProviderDefinition): Disposable
}

/** What a plugin gives `api.editor.registerHoverProvider`. Since 3.5.0. */
export interface HoverProviderDefinition {
  /** Unique within the plugin. */
  id: string
  /** The editor language ids it applies to; leave out for every language. */
  languages?: string[]
  /** File endings it applies to; a file matches if it fits `languages` or `extensions`. */
  extensions?: string[]
  /**
   * Called after the pointer has rested a moment on text. Return what to show, or null for nothing. Keep it quick (a second at most): a slow answer is dropped.
   */
  hover(context: HoverContext): HoverResult | null | Promise<HoverResult | null>
}

export interface HoverContext {
  path: string
  language: string
  /** The pointer's line (1-based) and column (1-based). */
  line: number
  column: number
  /** The name under the pointer ("items"), or null when it is not on one. */
  word: string | null
  /** That name with the names it is reached through ("self.items"), or null. What a debugger evaluates. */
  expression: string | null
  /** Text between two positions of the file. */
  text(from: number, to: number): string
}

/** Plain text, or text with options. Shown in the editor's tooltip style. */
export type HoverResult = string | { text: string; /** Shown in the editor's monospaced font. */ code?: boolean; /** A first line in bold. */ title?: string }

/** What a plugin gives `api.editor.registerFoldLabel`. Since 3.4.0. */
export interface FoldLabelDefinition {
  /** Unique within the plugin. */
  id: string
  /** The editor language ids it applies to; leave out for every language. */
  languages?: string[]
  /** File endings it applies to; a file matches if it fits `languages` or `extensions`. */
  extensions?: string[]
  /**
   * Called when a block is folded, with the hidden text. Return the label (text, or `{ text, title?, className? }`), or null to leave it to the next
   * plugin or the editor's own "⋯ N lines". Keep it quick: it runs when the user folds, on the main thread.
   */
  label(fold: FoldContext): string | FoldLabelResult | null
}

/** What `label` is told about the block being folded. Since 3.4.0. */
export interface FoldContext {
  path: string
  language: string
  /** The hidden stretch, in characters from the start of the file. */
  from: number
  to: number
  /** How many lines are hidden (the first line stays visible). */
  lines: number
  /** Text between two positions. */
  text(from: number, to: number): string
}

/** A fold label with more than its text. Since 3.4.0. */
export interface FoldLabelResult {
  text: string
  /** Hover text; default "Unfold". */
  title?: string
  /** Classes added to the label; style them with `api.styles`. */
  className?: string
}

// ---------------------------------------------------------------------------
// Debugging (since 3.5.0)
// ---------------------------------------------------------------------------

/** `idle` is no debug run at all; `starting` is the adapter launching the program; `running` and `stopped` are the program itself (stopped at a breakpoint, a step or an error). */
export type DebugState = 'idle' | 'starting' | 'running' | 'stopped'

/** A breakpoint, as `api.debug.breakpoints` lists it. */
export interface DebugBreakpoint {
  /** Stays the same for as long as the breakpoint exists, however its line moves. */
  id: string
  path: string
  /** 1-based; follows the text as it is edited. */
  line: number
  enabled: boolean
  /** Stops only when this (an expression in the debugged language) is true. */
  condition?: string
  /** Stops only on the Nth time ("5", ">= 10", as the debugger understands it). */
  hitCondition?: string
  /** A log point: prints this ("x is {x}") instead of stopping. */
  logMessage?: string
  /** `true` once the debugger confirmed it can stop there; `false` while it is waiting or refused (see `message`); `null` when no program runs. */
  verified: boolean | null
  /** Why the debugger refused it, when it did. */
  message?: string
}

export interface DebugStop {
  /** What stopped it: `breakpoint`, `step`, `pause`, `exception`, `entry`... as the debugger says; `frame` / `thread` when the user picked another frame or thread. */
  reason: string
  /** "Paused on exception: ValueError", when the debugger says. */
  description?: string
  /** The frame on top: where to look. `path` is null for code that is not in a file (generated, built into the language). */
  path: string | null
  line: number | null
  /** The name of the session (a program with child processes has several). */
  session: string
}

export interface DebugFrame {
  /** Pass to `selectFrame` and `evaluate`'s `frameId`. */
  id: number
  name: string
  path: string | null
  line: number
  column: number
}

export interface DebugVariable {
  name: string
  /** As the debugger shows it (`'abc'`, `[1, 2, 3]`, `Object`). */
  value: string
  type?: string
  /** Ask `variables(reference)` for what it holds; 0 means nothing more to show. */
  reference: number
}

export interface DebugOutput {
  /** `output` and `error` are the program's own; `info` the debugger's; `input` and `result` are the debug console's. */
  kind: 'output' | 'error' | 'info' | 'input' | 'result'
  text: string
  session?: string
}

/** What a plugin gives `api.debug.registerAdapter`. */
export interface DebugAdapterDefinition {
  /** Unique within the plugin. */
  id: string
  /** Shown in the Debug panel and when it is asked about. */
  name: string
  /** The files it debugs, by ending ("py", "rb"), without the dot. The editor's margin takes breakpoint clicks in these files. */
  extensions: string[]
  /** `launch` (the default) starts the program; `attach` connects to one that is running. */
  request?: 'launch' | 'attach'
  /**
   * Is everything this adapter needs on this computer? Resolve with a sentence if not ("Install debugpy: pip install debugpy"), which is shown where the
   * user pressed Debug; resolve with null when all is well. Called before every start.
   */
  problem?(): string | null | Promise<string | null>
  /**
   * Start the adapter and return its program (as `api.programs.spawn` gives it, with `{ stdin: 'open', bytes: true, keepOutput: false }`): Tinkr speaks the
   * Debug Adapter Protocol with it over its input and output. Needs "run:<program>" like any spawn. Called once for each run.
   *
   * An adapter that serves several sessions on connections of its own (js-debug opens one per Node process) returns `{ connect, stop }` instead:
   * `connect()` returns a fresh program (such as a small bridge to the adapter's socket) each time it is called, and `stop()` ends the adapter.
   */
  start(context: { root: string | null }): ProgramJob | DebugAdapterConnector | Promise<ProgramJob | DebugAdapterConnector>
  /**
   * The body of the protocol's `launch` (or `attach`) request for debugging this file, or null when this adapter can't debug it. `program`, `cwd`, `args`, `env`,
   * `console` ("integratedTerminal" gives the program a terminal of its own, which it needs to read what the user types) and so on are the adapter's own.
   */
  launch(file: { path: string; root: string | null }): Record<string, unknown> | null | Promise<Record<string, unknown> | null>
}

/** What `DebugAdapterDefinition.start` returns for an adapter that takes more than one connection. */
export interface DebugAdapterConnector {
  connect(): ProgramJob | Promise<ProgramJob>
  stop(): void | Promise<void>
}

/** Breakpoints: the same list the editor's margin and the Debug panel work on. Since 3.5.0. */
export interface DebugBreakpointsApi {
  list(): DebugBreakpoint[]
  /** Adds one (or returns the one already on that line). The file must be inside the open folder or already be open. */
  add(path: string, line: number, options?: { condition?: string; hitCondition?: string; logMessage?: string }): DebugBreakpoint
  /** Takes the breakpoint on a line away, or puts one there; returns it, or null when it was taken away. */
  toggle(path: string, line: number): DebugBreakpoint | null
  update(id: string, change: { enabled?: boolean; condition?: string; hitCondition?: string; logMessage?: string }): void
  remove(id: string): void
  /** All of them, or those of one file. */
  clear(path?: string): void
  /** A breakpoint was added, removed, changed or moved by an edit, or the debugger confirmed or refused one. */
  onDidChange(listener: () => void): Disposable
}

/**
 * Run and debug programs. The built-in Run and Debug buttons, the Debug panel and the Debug console use this same API; adapters for more languages are plugins.
 * Needs the "debug" permission (starting a program under a debugger is running it, and reading its variables is reading what it holds). Since 3.5.0.
 */
export interface DebugApi {
  /** Teach the debugger a language: files with the endings you name get a Debug button, and breakpoints can be set in them. */
  registerAdapter(adapter: DebugAdapterDefinition): Disposable
  /** Debug a file (default: the one in front) with the adapter for it, or the one named by `adapter` ("plugin:id"). Resolves once the program is running. Rejects with a sentence for the user. */
  start(options?: { path?: string; adapter?: string; configuration?: Record<string, unknown> }): Promise<void>
  /** Ends the run: the program Tinkr started is stopped too; one it attached to is left running. */
  stop(): Promise<void>
  /** Stops the run and starts it again. */
  restart(): Promise<void>
  /** Run on from a stop, until the next breakpoint. */
  continue(): Promise<void>
  stepOver(): Promise<void>
  stepIn(): Promise<void>
  stepOut(): Promise<void>
  /** Stops a running program where it is. */
  pause(): Promise<void>
  state(): DebugState
  /** Where the program is stopped (its top frame), or null. */
  stopped(): DebugStop | null
  /** The call stack of the stopped thread, innermost first; empty when nothing is stopped. */
  stack(): DebugFrame[]
  /** Look at another frame of the stack: `scopes`, `evaluate` and the editor follow. */
  selectFrame(id: number): Promise<void>
  /** The scopes of the selected frame ("Locals", "Globals"): pass `reference` to `variables`. */
  scopes(): { name: string; reference: number }[]
  variables(reference: number): Promise<DebugVariable[]>
  /** Evaluates an expression in the selected frame; the debugger's own answer. Rejects when nothing is being debugged or the expression fails. */
  evaluate(expression: string, options?: { context?: 'repl' | 'watch' | 'hover' }): Promise<{ result: string; type?: string; reference: number }>
  breakpoints: DebugBreakpointsApi
  /** The state changed: a run started, stopped at a breakpoint, was resumed or ended. */
  onDidChangeState(listener: (state: DebugState) => void): Disposable
  /** The program stopped, or another frame was picked. */
  onDidStop(listener: (stop: DebugStop) => void): Disposable
  /** A run ended (the program finished, was stopped, or failed to start: `error` says why). */
  onDidEnd(listener: (end: { exitCode: number | null; error?: string }) => void): Disposable
  /** A line for the Debug console: the program's output and what the debugger says. */
  onDidOutput(listener: (line: DebugOutput) => void): Disposable
}

/** Searching from the command palette (Ctrl+Shift+P). Since 3.4.0. */
export interface PaletteApi {
  /**
   * Add a search to the palette: as the user types, your `search` lists matches under your heading, and Enter on one calls `run`.
   * A source without a `prefix` is asked about everything typed, so keep its results few and relevant; one with a `prefix` (".", "css:") only when
   * the text starts with it. Needs "ui". Since 3.4.0.
   */
  registerSource(source: PaletteSourceDefinition): Disposable
}

/** What a plugin gives `api.palette.registerSource`. Since 3.4.0. */
export interface PaletteSourceDefinition {
  /** Unique within the plugin. */
  id: string
  /** The heading over its results ("CSS classes"). */
  title: string
  /** Only used when the typed text starts with this (case sensitive); `search` gets what follows it. */
  prefix?: string
  /** The matches for what was typed (at most 20 are shown). May be async; give up after 1.5 seconds. Throwing shows none and is logged to your Console. */
  search(query: string): PaletteItem[] | Promise<PaletteItem[]>
  /** The user chose one of your results. The palette has closed. */
  run(item: PaletteItem): void | Promise<void>
}

/** One result in the palette. Since 3.4.0. */
export interface PaletteItem {
  /** Whatever lets `run` find it again (a file path, a class name). */
  id: string
  title: string
  /** Grey text after the title (where it was found). */
  detail?: string
}

/** What a plugin gives `api.editor.registerDecorator`. Since 3.4.0. */
export interface TextDecoratorDefinition {
  /** Unique within the plugin. */
  id: string
  /** The editor language ids it applies to ("html", "razor", "css"...); leave out for every language. */
  languages?: string[]
  /** File endings it applies to (["cshtml"]); leave out for any. A file matches if it fits `languages` or `extensions`, when both are given. */
  extensions?: string[]
  /**
   * What `decorate` is asked about. "viewport" (the default): the lines on screen, after each edit, scroll and `refresh()`; cheap, and marks
   * may style text, put widgets between characters and replace text within a line. "document": the whole file, after each edit and `refresh()`
   * (not on scroll); marks may also replace text across line breaks (`widget.replace`, e.g. five import lines shown as one chip) and draw
   * block widgets between lines (`widget.block`). It runs on every edit, so work incrementally or cheaply on big files.
   */
  scope?: 'viewport' | 'document'
  /**
   * The marks to draw. Runs on the page's main thread, so keep it quick: a call that takes more than 40 ms (150 ms for "document") three times in a row,
   * or one that takes ten times that, turns this decorator off and says so in your Console; `refresh()` on its handle turns it on again. Throwing draws
   * nothing and is logged to your Console. At most 20000 marks are drawn per call.
   */
  decorate(context: DecorateContext): TextMark[]
}

/** What `decorate` is told. Positions are characters from the start of the file (a line break is one). Since 3.4.0. */
export interface DecorateContext {
  path: string
  /** The editor's language id for the file ("javascript", "razor"...). */
  language: string
  /** The stretches on screen, made whole lines, in order. Marks outside them are dropped. */
  ranges: { from: number; to: number }[]
  /** Text between two positions. */
  text(from: number, to: number): string
  /** The line holding a position. */
  lineAt(pos: number): { number: number; from: number; to: number; text: string }
  /** Characters in the file. */
  length: number
}

/** One mark: a styled stretch (`from` to `to`), or a widget at `from`. Since 3.4.0. */
export interface TextMark {
  from: number
  /** Where it ends; leave out (or equal to `from`) for a widget at one point. */
  to?: number
  /** Classes added to the text; style them with `api.styles`. */
  className?: string
  /** Inline CSS for the stretch, such as `background: #f003; border-radius: 50%`. */
  style?: string
  /** Hover text. */
  title?: string
  /** Extra attributes; only `data-*`, `aria-*`, `role` and `lang` are used. */
  attributes?: Record<string, string>
  /**
   * An element drawn at `from`, between the characters. With `replace: true` and a `to` after `from` it takes the place of the text
   * in between (which stays in the file). `key` says when two widgets are the same, so they are not rebuilt on every call.
   * In a decorator with `scope: "document"`: `replace` may span line breaks, and `block: true` draws the element as its own block between lines
   * (at `from`, before that line with `side: -1`, after it otherwise) or, with `replace`, in place of whole lines.
   */
  widget?: { create(): HTMLElement; key?: string; side?: -1 | 1; replace?: boolean; block?: boolean }
}

/** What `registerDecorator` returns. */
export interface TextDecoratorHandle extends Disposable {
  /** Ask for the marks again, after something your `decorate` reads has changed (a setting, a stylesheet you scanned). */
  refresh(): void
}

/** What a plugin gives `api.editor.registerCompletionSource`. Since 3.4.0. */
export interface CompletionSourceDefinition {
  /** Unique within the plugin. */
  id: string
  /** Editor language ids it applies to; leave out for every language. */
  languages?: string[]
  /** File endings it applies to; a file matches if it fits `languages` or `extensions`. */
  extensions?: string[]
  /**
   * Called as the user types (and for Ctrl+Space, with `explicit`). Return where the word being completed starts and the options, or null for
   * none. May be async. Throwing returns none and is logged to your Console.
   */
  complete(request: CompletionRequest): CompletionResponse | null | Promise<CompletionResponse | null>
}

/** What `complete` is told. Since 3.4.0. */
export interface CompletionRequest {
  path: string
  language: string
  /** The cursor, in characters from the start of the file. */
  pos: number
  /** The user asked for suggestions (Ctrl+Space) rather than typing. */
  explicit: boolean
  /** The line of the cursor. */
  line: { number: number; from: number; to: number; text: string }
  /** The line's text up to the cursor (`<div class="bt`). */
  textBefore: string
  /** Text between two positions. */
  text(from: number, to: number): string
}

/** What `complete` answers. Since 3.4.0. */
export interface CompletionResponse {
  /** Where the part being replaced starts (at or before `pos`). */
  from: number
  /** Where it ends; default: the cursor. */
  to?: number
  options: CompletionOption[]
  /**
   * A regular expression (its source, matched against what was typed from `from`) saying while the list is still right as the user keeps typing,
   * so your code isn't called for every key. Default: letters, digits, `_` and `-`.
   */
  validFor?: string
}

/** One suggestion. Since 3.4.0. */
export interface CompletionOption {
  label: string
  /** Grey text after the label (where it came from, such as `app.css`). */
  detail?: string
  /** A longer note shown beside the list for the highlighted one. */
  info?: string
  /** An icon kind: "class", "function", "variable", "keyword", "property", "constant", "type", "text"... */
  type?: string
  /** The text to insert, when it is not the label. */
  apply?: string
  /** Higher shows earlier. */
  boost?: number
}

/** A problem a plugin reports for a file (`api.editor.setDiagnostics`). Lines and columns count from 1. Since 3.4.0. */
export interface EditorProblem {
  line: number
  column?: number
  /** Where it ends; default: the end of the word it starts in. */
  endLine?: number
  endColumn?: number
  message: string
  /** Default "error". */
  severity?: 'error' | 'warning' | 'info' | 'hint'
  /** Shown beside the message, such as the tool's name. */
  source?: string
}

/** A language server a plugin adds (`api.editor.registerLanguageServer`). Since 3.4.0. */
export interface LanguageServerDefinition {
  /** Unique among servers, e.g. "my-plugin.ruby". */
  id: string
  /** Shown in the status bar and in Settings. */
  name: string
  /** The editor language ids it serves, as Settings > Editor > Languages names them ("javascript", "html", "python"...). */
  languages: string[]
  /** File names that say a folder is a project (`tsconfig.json`, `Gemfile`): the nearest folder above a file that has one is the root the server gets. Default: the open folder. */
  rootMarkers?: string[]
  /** Skip some files of those languages (the server for HTML leaves `.vue` files alone). Default: every file. */
  accepts?(path: string): boolean
  /** The language id the server wants for a file, when it isn't the editor's own (`javascriptreact` for `.jsx`). */
  languageId?(path: string, editorLanguage: string): string
  /**
   * Start the server and return its program (or a promise of it). Spawn it with `{ stdin: 'open', bytes: true, keepOutput: false }` (and `cwd: context.root` when
   * there is one), using its stdio mode (`--stdio`). `root` is the project folder, or null for a file that belongs to no project.
   * Called again after a crash; a server that keeps crashing is given up on.
   */
  start(context: { root: string | null }): ProgramJob | Promise<ProgramJob>
  /** The `initializationOptions` the server wants (it may be a promise, to look at the project first). */
  initializationOptions?(context: { root: string | null }): unknown | Promise<unknown>
  /**
   * Ids of other servers (this plugin's own, or `plugin:id`) that are also told about every file this one serves, without ever answering for it.
   * The TypeScript server has to know the `.vue` files that the Vue server handles. Since 3.4.0.
   */
  alsoOpenIn?: string[]
  /**
   * Id of a TypeScript server that this one's `tsserver/request` messages are passed to, with the answers sent back as `tsserver/response`
   * (how the Vue server asks about the script code in a component). Since 3.4.0.
   */
  forwardTsserverTo?: string
}

/** Since 2.5.0. */
export interface LineDecoration {
  /** 1-based; `toLine` marks a range. */
  line: number
  toLine?: number
  /** Added to the line; style it with `api.styles`. */
  className?: string
  /** A mark in the margin: one or two characters. */
  gutter?: string
  /** Classes for that mark, to color it with `api.styles`. */
  gutterClassName?: string
  /**
   * Called when the mark is clicked, with the file and the line it is on now (lines move
   * as the file is edited). Needs `gutter`. A line has room for one mark: the first one
   * there is shown and gets the click.
   */
  onGutterClick?(at: { path: string; line: number }): void
  /** Hover text for the line and its mark. */
  title?: string
}

export interface DecorationHandle extends Disposable {
  /** Replace them all. */
  set(decorations: LineDecoration[]): void
  /**
   * The decorations on the lines they are on now, in the order you gave them. Lines move
   * as the file is edited, so read them here before building the next list.
   */
  get(): LineDecoration[]
  /** Edits (yours, or the file changing on disk while it's open) moved some of the lines. */
  onDidMove(listener: (decorations: LineDecoration[]) => void): Disposable
}

/** Since 2.5.0. */
export interface MarginDefinition {
  /** Only for these file types, like ["js", "ts"]; every file in the folder if left out. */
  extensions?: string[]
  /** One or two characters shown faintly in an empty spot under the pointer. */
  hint?: string
  /**
   * A line's spot in the margin was clicked, and no decoration there has an
   * `onGutterClick` of its own.
   */
  onClick(at: { path: string; line: number }): void
}

/** Since 2.5.0. */
export interface FileViewerDefinition {
  /** Unique within the plugin. */
  id: string
  /** On the button that switches to this view. */
  title: string
  /** Without the dot: ["csv", "obj"]. */
  extensions: string[]
  /**
   * Draw the file into `el`. Read it with `api.workspace` (needs "fs"). `onDidChange` is
   * called when the file's text changes. Return a function to tidy up.
   */
  mount(el: HTMLElement, file: { path: string; onDidChange(listener: () => void): Disposable }): void | (() => void)
}

/** Needs the "agent" permission. */
/** One input of a tool offered to Claude. Since 0.7.0. */
export interface ClaudeToolInput {
  /**
   * "object" (with `properties`) is since 2.2.0, and so is "picture": the agent names a
   * picture ("attached:1" is the newest one the user attached to the chat, or a path to an
   * image in the chat's folder, which needs the "fs" permission) and `run` gets a
   * `ToolPicture`. A picture can't be inside a list or object.
   */
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'picture'
  /** What it is, for Claude. At most 500 characters. May be left out for `items`. */
  description: string
  /** What an array holds: "string", "number", or since 2.2.0 a definition of its own. */
  items?: 'string' | 'number' | Omit<ClaudeToolInput, 'description' | 'optional'> & { description?: string }
  /** An object's fields. At most 4 levels deep. Since 2.2.0. */
  properties?: Record<string, ClaudeToolInput>
  /** The only values allowed (for an array, of each item). */
  enum?: string[] | number[]
  /** Claude may leave it out. Inputs are required otherwise. */
  optional?: boolean
  /** The longest text (each item, for an array). 20,000 unless set, at most 2,000,000. */
  maxLength?: number
  /** The most items in an array. 1000 unless set, at most 100,000. */
  maxItems?: number
}

/** What `run` gets for a "picture" input. Since 2.2.0. */
export interface ToolPicture {
  name: string
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  /** Base64. */
  data: string
}

/** The chat whose agent is calling a tool, which may not be the one on screen. Since 2.2.0. */
export interface ClaudeToolCaller {
  /** As `ChatContext.id`. */
  chatId: string
  sessionId: string | null
  agent: AgentName
  /** The folder that chat works in; it may differ from `workspace.root()`. */
  folder: string | null
}

/**
 * Something sent to the agent along with a tool's message. Only pictures so far; other
 * kinds would be new `type`s. Since 2.2.0.
 */
export interface ClaudeToolAttachment {
  type: 'image'
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  /**
   * The file's bytes in base64, or a whole `data:` URL of the same type (what
   * `canvas.toDataURL()` gives). At most 5 MB of base64 and 2000 px on a side.
   */
  data: string
  /** What the picture shows, for the agent. At most 200 characters. */
  label?: string
}

/** What a tool's `run` returns. */
export interface ClaudeToolResult {
  ok: boolean
  message: string
  /**
   * At most 8, 10 MB of base64 together. Left out when `ok` is false (a failure can only
   * be text). An older Tinkr ignores them. Since 2.2.0.
   */
  attachments?: ClaudeToolAttachment[]
}

/** A tool Claude can run. Since 0.7.0. */
export interface ClaudeToolDefinition {
  /** Lowercase letters, digits and "_", starting with a letter. */
  name: string
  /** What it does and when to use it, for Claude. At most 2000 characters. */
  description: string
  input?: Record<string, ClaudeToolInput>
  /**
   * Called after the inputs have been checked and the user has allowed the call.
   * `signal` is aborted when the call is given up (time limit, the user stopping the
   * turn, the plugin unloading). Throwing, or returning anything else, is an error.
   */
  run(
    input: Record<string, any>,
    /**
     * `chat` (since 2.2.0) is null if the chat can't be told. `taskId` (since 3.7.0) is the
     * sub-agent that made the call, as `TaskSummary.id`; null when the chat's main agent did.
     */
    ctx: { signal: AbortSignal; chat: ClaudeToolCaller | null; taskId: string | null },
  ): ClaudeToolResult | Promise<ClaudeToolResult>
  /** 20,000 unless set, at most 600,000 (10 minutes). */
  timeoutMs?: number
  /**
   * The longest `message`; the rest is cut off. 20,000 unless set, at most 2,000,000.
   * Claude Code saves a result over 50,000 characters to a file for Claude to read.
   * A message with `ok: false` is cut at 10,000.
   */
  maxResultChars?: number
  /**
   * Say the tool changes nothing (it only looks). In plan mode the user is then asked
   * about it instead of it being refused. Tinkr can't check this, so be truthful.
   * Since 2.2.0.
   */
  readOnly?: boolean
}

/** What a job tool's `run` is given. Since 3.0.0. */
export interface JobContext {
  /** The job's id, as the agent sees it ("j1"). */
  readonly id: string
  /** Say what it's doing now (one line). The agent reads the latest when it asks; a changed line also ends a wait. */
  progress(text: string): void
  /** Aborted when the agent cancels the job, or the plugin unloads. Stop the work (kill the process) when it is. */
  readonly signal: AbortSignal
  /** The chat that started it (may be null). */
  readonly chat: ClaudeToolCaller | null
}

/**
 * A long job for Claude, offered as three tools so the agent never has to guess how long
 * to wait: `<name>_start` returns at once with an id, `<name>_status` (with `wait_seconds`)
 * answers when something changes or the wait ends, and `<name>_cancel` stops it. Since 3.0.0.
 */
export interface JobToolsDefinition {
  /** Lowercase letters, digits and "_", starting with a letter; the tools are `<name>_start`, `_status` and `_cancel`. */
  name: string
  /** What the job does and when to start one, for Claude. At most 1500 characters. */
  description: string
  /** The inputs of `<name>_start`. */
  input?: Record<string, ClaudeToolInput>
  /**
   * The work. Resolve with the text the agent should get when it's done (or `{ ok: false, message }`);
   * throwing marks the job failed with the message. Keep the process's own output out of memory:
   * report `progress` lines and return a summary.
   */
  run(input: Record<string, any>, job: JobContext): Promise<string | ClaudeToolResult>
  /** How many may run at once; a start beyond it is refused and names the running one. 1 unless set, at most 4. */
  concurrency?: number
  /** The longest one `_status` call waits, in seconds. 25 unless set, at most 55. */
  maxWaitSeconds?: number
  /** Finished jobs remembered for `_status`. 5 unless set, at most 20. */
  keepFinished?: number
  /** The longest result text. As `ClaudeToolDefinition.maxResultChars`. */
  maxResultChars?: number
}

export interface AgentApi {
  /**
   * Run Claude apart from the chat, for tasks declared in plugin.json's `backgroundTasks`.
   * No permission string: the user is asked about each task. Since 0.8.0.
   */
  background: BackgroundApi
  /**
   * Offer Claude a tool. Needs the "agent:tools" permission (not "agent"). Claude finds
   * tools by listing them, so one added later is found too. The user is asked before a
   * call, in auto mode as well; calls are refused in plan mode. Dispose to take it
   * away. At most 50 per plugin. Since 0.7.0.
   */
  registerTool(tool: ClaudeToolDefinition): Disposable
  /**
   * Offer Claude a long job as `<name>_start`, `<name>_status` and `<name>_cancel` (see
   * `JobToolsDefinition`). Needs "agent:tools". Dispose to take them away and stop what's
   * running. Since 3.0.0.
   */
  registerJobTools(job: JobToolsDefinition): Disposable
  /**
   * Send a message to Claude in the current chat, as if typed. If Claude is busy it reads it at its next step. False if it couldn't be sent or queued (not ready).
   * With `chatId` (a `TaskSummary.chatId` or a saved chat's id) it goes to that chat, on
   * screen or not, without the message box's attachments; a saved chat must be in the open
   * folder. `chatId` since 3.7.0.
   */
  send(text: string, options?: { chatId?: string }): Promise<boolean>
  /** Put text in the message box (replacing what's there) and focus it, without sending. */
  setDraft(text: string): void
  /** Add text to the end of what's in the message box (keeping it) and focus it, without sending. Since 3.0.0. */
  insertText(text: string): void
  /** Offer words after a trigger character in the message box. Dispose to take it away. Since 3.0.0. */
  registerCompletion(completion: CompletionDefinition): Disposable
  /**
   * Add a picture to the message box of the chat on screen, without sending. False if it
   * couldn't be added (the message box then says why). Since 2.2.0.
   */
  attach(picture: Blob, name?: string): Promise<boolean>
  /** Add a code reference chip to the message box (like "Ask Claude" on a selection). */
  addReference(ref: { path: string; fromLine: number; toLine: number; text: string; purpose?: 'question' | 'change' }): void
  /** True while Claude is replying. */
  busy(): boolean
  /** Claude's replies as they stream (`text`), and when each turn ends (`done`). */
  onDidReceive(listener: (event: AgentReply) => void): Disposable
  /**
   * `app.onDidRunTool`, with the short line the chat shows (a file, a command). Since 2.5.0.
   * When the call ends having changed files, `edits` (since 3.0.0) says which lines of each
   * file it changed (1-based, inclusive; a file the call created or deleted is one range).
   */
  onDidRunTool(listener: (tool: ToolRun & { summary: string; edits?: FileEdit[] }) => void): Disposable
  /** The Chats list, and open chats not in it yet. Since 2.5.0. */
  chats(): ChatListing[]
  /** A chat appeared or went, or its title or status changed. Since 2.5.0. */
  onDidChangeChats(listener: (chats: ChatListing[]) => void): Disposable
  /** Put a chat on screen, switching folder (the user is asked as usual) if it's elsewhere. Since 2.5.0. */
  openChat(sessionId: string): Promise<void>
  /** The rows of an open chat (default: the one on screen); empty if it isn't open. Since 2.5.0. */
  messages(chatId?: string): ChatEntry[]
  /** Rows were added or changed in an open chat. At most 4 a second while a reply streams. Since 2.5.0. */
  onDidChangeMessages(listener: (chatId: string) => void): Disposable
  /** Scroll the chat on screen to a message. False if it isn't there. Since 2.5.0. */
  revealMessage(key: string): boolean
  /** The agent's to-do list in an open chat (default: the one on screen). Since 2.5.0. */
  todos(chatId?: string): AgentTodo[]
  onDidChangeTodos(listener: (chatId: string, todos: AgentTodo[]) => void): Disposable
}

/** Why a hold ended. */
export type PointerReleaseReason =
  /** You called `release`. */
  | 'released'
  /** Another hold took its place. */
  | 'replaced'
  | 'buttonUp'
  /** The window lost focus. */
  | 'blur'
  | 'escape'
  /** A card waiting for the user's answer appeared. */
  | 'card'
  /** The plugin or its overlay went away (unloaded, reloaded, turned off, safe mode). */
  | 'unloaded'
  /** The plugin's code threw. */
  | 'error'
  /** The page stopped responding. */
  | 'noResponse'
  /** The system didn't allow it after all (the Console says why). */
  | 'refused'
  | 'failed'

/** The pointer being held in an area (see `Overlay.confinePointer`). Since 0.6.0. */
export interface PointerHold {
  readonly active: boolean
  /** Hold it in another area instead; the pointer is brought inside. False if it can't be used. */
  set(rect: Rect): boolean
  /** Put the pointer on a spot (overlay coordinates), kept inside the held area. */
  moveTo(point: { x: number; y: number }): void
  /**
   * Every movement the user attempts, including against an edge where the pointer can't
   * go (`pointermove` reports nothing there). CSS pixels; `time` is milliseconds on the
   * same clock as `event.timeStamp`.
   */
  onPush(listener: (push: { dx: number; dy: number; time: number }) => void): Disposable
  /** Once, when it ends for any reason. */
  onRelease(listener: (reason: PointerReleaseReason) => void): Disposable
  release(): void
}

/** The mouse pointer. Since 0.6.0. */
export interface PointerApi {
  /** Can this plugin hold and move the pointer here: the system can, and it has "pointer". Never throws. */
  available(): boolean
  /**
   * Put the pointer on a spot in the window (CSS pixels, as `event.clientX`), or on the
   * middle of a part or element. Throws without the "pointer" permission; rejects with
   * the reason if it can't: Tinkr isn't in front, the spot is outside the window or on
   * a waiting card or the window buttons, a mouse button is down, the pointer is held,
   * or the user moved the mouse away from where the last move put it (then moves are
   * refused for 3 seconds).
   */
  moveTo(target: { x: number; y: number } | Target): Promise<void>
}

/** An agent's plan limits, as "/usage" shows them. Since 0.5.0. */
export interface UsageReport {
  /** Whose limits these are. Since 1.1.0. */
  agent?: AgentName
  /** Why `limitsAvailable` is false. Since 1.1.0. */
  unavailable?: string
  /** What the agent says besides its limits. Since 1.1.0. */
  notes?: string[]
  /** "pro", "max", ...; null when signed in with an API key. */
  plan: string | null
  /** False for an API key or a cloud provider: there are no plan limits to show. */
  limitsAvailable: boolean
  /** One per limit, e.g. "Current session (5 hours)". `used` is a percentage, 0 to 100; `resetsAt` an ISO time. */
  windows: { label: string; used: number | null; resetsAt: string | null; windowMinutes?: number }[]
  /**
   * Set when Claude Code gave no limits on request and `windows` are the ones it reported
   * during the last chat turn: the ISO time of that reading. They don't change until
   * another turn, even if a window has reset since. Without such a turn since Tinkr's
   * agent started, `windows` is empty.
   */
  asOf?: string
  /** Extra usage (credits), when the plan has it on. */
  extra?: { used: number | null; limit: number | null; currency?: string }
}

export interface UsageApi {
  /**
   * The plan limits of the agent of the chat on screen (before 1.1.0: always Claude's),
   * or of `agent`. Reading them starts the agent's program, so a report up to `maxAgeMs`
   * old is given back instead (default 60000, at least 15000). Rejects while that agent
   * can't be asked.
   */
  get(options?: { maxAgeMs?: number; agent?: AgentName }): Promise<UsageReport>
  /** An open chat's context and cost (default: the one on screen); null if it isn't open. Since 2.5.0. */
  chat(chatId?: string): ChatUsage | null
  /**
   * A turn ended or a chat was compacted, so `chat` and the plan limits may differ. Since 2.5.0.
   * Since 3.7.3 also each time the chat's `context` changes during a turn.
   */
  onDidChange(listener: (chatId: string) => void): Disposable
}

/**
 * What an open chat has used. Counted while Tinkr has had it open: reopening a saved chat
 * starts again from nothing. Since 2.5.0.
 */
export interface ChatUsage {
  chatId: string
  sessionId: string | null
  /**
   * How full the context was after the last turn, 0 to 100; null if the agent doesn't say.
   * Measured against `compactsAt` when that is smaller than the model's window.
   */
  contextPercent: number | null
  /**
   * The exact figures behind it, updated as Claude works; null until Claude has answered in
   * this chat since Tinkr opened it, after a compaction that didn't report its size, and for
   * other agents. Since 3.7.3.
   */
  context: ContextFigures | null
  /** What Claude Code's `/context` shows, taken when each reply ends; null when `context` would be, and after a compaction. Since 3.7.3. */
  breakdown: ContextBreakdown | null
  /** Claude's estimate for the turns counted; null if none gave one. */
  costUsd: number | null
  turns: number
  /** Claude only; null for agents that don't say. Its own replies, not its sub-agents'. */
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number } | null
  compactions: number
  compacting: boolean
  /** The size Claude compacts at, when the user set one. */
  compactsAt: number | null
}

/**
 * What is in a chat's context window, from the usage Claude's latest message reported.
 * Sub-agents have windows of their own and are left out. Since 3.7.3.
 */
export interface ContextFigures {
  /** Tokens in the context: everything Claude read for its latest message, plus what it wrote. */
  tokens: number
  /** The parts of `tokens`. All null right after a compaction, which only reports the total. */
  input: number | null
  cacheRead: number | null
  cacheWrite: number | null
  output: number | null
  model: string | null
  /** The model's context window; null until Claude Code has said. */
  window: number | null
}

/** One row of what Claude Code's `/context` counts. */
export interface ContextItem {
  name: string
  tokens: number
}

/**
 * What Claude Code's `/context` shows, as Claude Code counts it: `total` can be a little
 * lower than `ContextFigures.tokens`, which includes what Claude thought. Since 3.7.3.
 */
export interface ContextBreakdown {
  total: number
  /** The room there is: the model's window, or the Autocompact size when that is smaller. */
  max: number
  /** The model's whole window. */
  window: number
  /** Where Claude compacts by itself; null if it doesn't. */
  autoCompactAt: number | null
  model: string
  /** "used" rows add up to `total`. "deferred" rows are tool definitions not loaded, so not in it. */
  categories: (ContextItem & { id: string | null; kind: 'used' | 'free' | 'buffer' | 'deferred' })[]
  memoryFiles: { path: string; type: string; tokens: number }[]
  mcpTools: (ContextItem & { server: string; loaded: boolean })[]
  skills: (ContextItem & { source: string })[]
  agents: (ContextItem & { source: string })[]
  /** The conversation itself by what it is made of; null when Claude Code doesn't say. */
  messages: {
    toolCalls: number
    toolResults: number
    attachments: number
    assistant: number
    user: number
    tools: { name: string; callTokens: number; resultTokens: number }[]
  } | null
}

/** One terminal tab. */
export interface TerminalHandle {
  readonly id: number
  /** The folder its shell started in. */
  readonly cwd: string
  /** The shell's short name, e.g. "pwsh", "powershell" or "zsh". */
  readonly shell: string
  /** Type into this terminal, whether or not it's in front. Rejects once it's closed or its shell has exited. */
  sendText(text: string): Promise<void>
}

/** What new terminals start with. */
export interface TerminalStartup {
  /**
   * A .ps1 file in the plugin's folder, run by PowerShell ("pwsh" or Windows
   * PowerShell) after the user's profile and before the first prompt. Other shells
   * ignore it. It runs in a scope of its own: define `function global:name` to leave
   * something behind. It delays the prompt, so keep it quick, and Windows PowerShell
   * needs an execution policy that allows scripts (Tinkr doesn't change or bypass it;
   * the terminal shows a warning instead).
   */
  powershell?: string
  /**
   * A .sh file in the plugin's folder, for Linux and macOS, where the shell is the
   * user's own (bash, zsh, fish...). `/bin/sh` runs it in the new terminal just before
   * that shell starts, so before the user's startup files, and the shell then starts
   * as usual. It runs as a program of its own: it can print (a banner, say) but can't
   * leave variables, functions or aliases in the shell (use `env` for variables). It
   * delays the prompt, so keep it quick; Ctrl+C stops it. A script that fails shows a
   * warning naming it. PowerShell and Windows ignore it. Since 1.2.0.
   */
  sh?: string
  /**
   * Environment variables for new shells, of every kind. Tinkr's own (`TERM`,
   * `COLORTERM`, `TERM_PROGRAM`) can't be replaced. Where two plugins set one name, the
   * later plugin name wins.
   */
  env?: Record<string, string>
}

/**
 * Tinkr's terminal. Needs the "pty" permission, except `registerStartup`, which needs
 * "pty:startup". Shells in it have `TERM_PROGRAM=tinkr` set, so a script or shell
 * profile can tell it's running inside Tinkr.
 */
export interface TerminalApi {
  /**
   * Open a new terminal tab in the project folder and show the terminal. Resolves once
   * its shell has started (since 0.4.0); rejects if it couldn't, or was closed first.
   */
  create(): Promise<TerminalHandle>
  /**
   * Type text into the terminal in front (add "\r" to press Enter). If its shell is
   * still starting, the text is sent once it has. To type into one particular terminal,
   * use its handle: the user may switch tabs.
   */
  sendText(text: string): Promise<void>
  /** A terminal's shell started, however the terminal was opened. Since 0.4.0. */
  onDidStart(listener: (terminal: TerminalHandle) => void): Disposable
  /** The terminals whose shells are running. Since 2.5.0. */
  list(): TerminalHandle[]
  /** A shell ended or its tab was closed; `code` is null if it isn't known. Since 2.5.0. */
  onDidExit(listener: (terminal: TerminalHandle, code: number | null) => void): Disposable
  /**
   * What terminals print, as it arrives, with the color and cursor codes still in it. Needs
   * "pty:read" (not "pty"). Since 2.5.0.
   */
  onDidOutput(listener: (terminal: TerminalHandle, data: string) => void): Disposable
  /**
   * Make text the terminals print clickable, like the links Tinkr already finds (a ticket
   * number, a file and line). Ctrl+click (Cmd+click on a Mac) runs `onClick` with the text.
   * It reads what the terminal prints, so it needs "pty:read" (not "pty"). Since 3.0.0.
   */
  registerLinks(links: TerminalLinkDefinition): Disposable
  /**
   * Apply to every terminal opened from now on, until disposed (unloading the plugin
   * does that). Terminals already open aren't affected. Since 0.4.0.
   */
  registerStartup(startup: TerminalStartup): Disposable
}

/**
 * Where a plugin is: "paused" = off because Tinkr is in safe mode; "blocked" = on, but
 * waiting for a plugin it depends on (since 0.9.0).
 */
export type PluginState = 'loading' | 'active' | 'error' | 'disabled' | 'awaiting-approval' | 'paused' | 'blocked'

/** A plugin this one depends on, while it's running. */
export interface PluginDependency {
  readonly name: string
  /** The `version` in its plugin.json. */
  readonly version?: string
  /**
   * Whatever its `activate` returned (or resolved with); undefined if nothing. It's
   * another plugin's code, so check what's there before using it.
   */
  readonly exports: unknown
  /** A URL for a file in its folder (images, sounds, JSON to `fetch`). */
  url(path: string): string
}

/**
 * The plugins listed in plugin.json's `dependencies` and `optionalDependencies`. No
 * permission needed. Since 0.9.0.
 *
 * What `get` answers stays the same for as long as this plugin is loaded: when a
 * dependency starts, stops or reloads, Tinkr restarts the plugins that depend on it. They
 * are unloaded first, so `deactivate` can still call the dependency to undo something.
 */
export interface DependenciesApi {
  /**
   * The plugin named `name`, or null if it's an optional one that isn't running (a
   * required one always is). Throws for a name plugin.json doesn't list.
   */
  get(name: string): PluginDependency | null
}

/** Another plugin (or this one), as `api.plugins` shows it. */
export interface PluginInfo {
  name: string
  /** `displayName`, or the name. */
  displayName: string
  version?: string
  description?: string
  /** Part of Tinkr. */
  builtIn: boolean
  state: PluginState
}

/**
 * Which plugins there are. Read only: turning plugins on and off, and changing settings
 * and the theme, are the user's (and, with their OK, Claude's). No permission needed.
 * Since 0.4.0.
 */
export interface PluginsApi {
  list(): PluginInfo[]
  /** A plugin was added or removed, or one's state or description changed. */
  onDidChange(listener: () => void): Disposable
}

/** What a finished program left behind. */
export interface ProgramResult {
  /** The exit code (0 usually means success); null if the system ended it without one. */
  code: number | null
  stdout: string
  stderr: string
  /** True if an output was over 10 MB and got cut off. */
  truncated: boolean
}

/** A piece of what a spawned program printed (`api.programs.spawn`). Since 3.0.0. */
export interface ProgramOutput {
  stream: 'stdout' | 'stderr'
  /** UTF-8 text; a character is never split between two pieces. Empty for a program started with `bytes: true`. */
  text: string
  /** Only for a program started with `bytes: true`: what it printed, exactly as it came, with no decoding. Since 3.4.0. */
  bytes?: Uint8Array
}

/** How a spawned program ended. Since 3.0.0. */
export interface ProgramExit {
  /** The exit code; null if a signal ended it or it couldn't start. */
  code: number | null
  /** Linux and macOS: the signal that ended it, e.g. "SIGTERM" or "SIGKILL". */
  signal?: string
  /** Stopped on purpose: `cancel()`, `timeoutMs`, its plugin unloading, the window reloading or Tinkr closing. */
  cancelled: boolean
  /** Stopped because `timeoutMs` passed (`cancelled` is true too). */
  timedOut: boolean
  /** Why it couldn't start (not installed, a folder that doesn't exist...). Then nothing ran. */
  error?: string
}

/**
 * What `job.done` resolves with: the exit, and the last 10 MB of each output
 * (`truncated` if more was printed). Empty outputs with `keepOutput: false`. Since 3.0.0.
 */
export interface ProgramJobResult extends ProgramResult {
  signal?: string
  cancelled: boolean
  timedOut: boolean
}

/** Options for `api.programs.spawn`. Since 3.0.0. */
export interface SpawnOptions {
  /** Folder to run in: the open folder or one inside it. Default: the home folder. */
  cwd?: string
  /** Text for the program's standard input. */
  input?: string
  /** Stop it, and what it started, after this long. Default: no limit. At most 86400000 (24 hours). */
  timeoutMs?: number
  /**
   * Keep it running when the plugin reloads (its files changed, or Reload); the reloaded
   * plugin finds it with `list()` and `attach(id)`. It's still stopped when the plugin is
   * turned off or removed, in safe mode, when the window reloads and when Tinkr closes.
   * Default false: it's stopped when the plugin unloads.
   */
  surviveReload?: boolean
  /** Keep what it prints for `done` (the last 10 MB of each output). Default true; turn it off for a long, chatty program whose output you only stream. */
  keepOutput?: boolean
  /**
   * Keep the program's input open so you can `write` to it, for a program you talk to (a language server). Without it, the input is
   * closed at once (or is `input`). Can't be combined with `input` or `surviveReload`. Since 3.4.0.
   */
  stdin?: 'open'
  /**
   * Get what it prints as raw `bytes` in `onOutput` (and `text` empty) instead of decoded text, for formats that count bytes. Nothing is
   * kept for `recent()` or `done`. Since 3.4.0.
   */
  bytes?: boolean
  /**
   * Run `node` with the Node that ships inside Tinkr instead of one found on the PATH, so a script runs on a computer with no Node
   * installed. `program` must be "node" (and the plugin needs "run:node"). Since 3.4.0.
   */
  bundledNode?: boolean
}

/** A program started with `api.programs.spawn`, or found again with `attach`. Since 3.0.0. */
export interface ProgramJob {
  /** Tinkr's number for it, for `attach` after a reload. */
  readonly id: number
  readonly program: string
  readonly args: string[]
  /** Its process id, once it has started; null until then, or if it couldn't start. */
  readonly pid: number | null
  /** True until it has ended (or failed to start). */
  readonly running: boolean
  /** What it prints, as it comes (batched about every 50 ms), stdout and stderr in the order printed. */
  onOutput(listener: (chunk: ProgramOutput) => void): Disposable
  /** Called once when it ends, after the last output; soon after you call this if it already has. */
  onExit(listener: (exit: ProgramExit) => void): Disposable
  /** The last 256 KB or so of output, oldest first: what a plugin that attached after a reload missed. */
  recent(): ProgramOutput[]
  /**
   * Send text or bytes to its input (it must have been started with `stdin: 'open'`). Resolves once they are written, so awaiting each
   * call keeps you from getting ahead of a program that reads slowly; calls are carried out in order. Rejects if it has ended or stopped
   * reading. Since 3.4.0.
   */
  write(data: string | Uint8Array): Promise<void>
  /** End its input (it has to be open). Since 3.4.0. */
  closeStdin(): Promise<void>
  /**
   * Stop it and every program it started, even ones that left its process group or
   * whose parent has ended. Linux and macOS: SIGTERM, then SIGKILL after 2 seconds;
   * Windows: at once. Resolves once it has ended. Nothing happens if it already has.
   */
  cancel(): Promise<void>
  /** Resolves when it ends, for any exit code and when cancelled; rejects only if it couldn't start. */
  readonly done: Promise<ProgramJobResult>
}

/** A spawned program, as `api.programs.list()` shows it. Since 3.0.0. */
export interface ProgramJobInfo {
  id: number
  program: string
  args: string[]
  pid: number | null
  running: boolean
  surviveReload: boolean
  /** When it was started (`Date.now()`). */
  startedAt: number
  /** How it ended; null while it runs. */
  exit: ProgramExit | null
}

/** Running programs installed on the computer. Needs "run:<program>" for each one. */
export interface ProgramsApi {
  /**
   * Run a program and wait for it to end. It's started directly, not through a shell:
   * each item of `args` is one argument exactly as written (no quoting, pipes or
   * `&&`). It runs as the user, so it uses their logins (`gh`, `git`, `az`...). On
   * Windows only .exe files are found by bare name (use "npm.cmd" for a .cmd one).
   *
   * Resolves for any exit code. Rejects if it couldn't start or took too long.
   */
  run(
    program: string,
    args?: string[],
    options?: {
      /** Folder to run in: the open folder or one inside it. Default: the home folder. */
      cwd?: string
      /** Text for the program's standard input. */
      input?: string
      /** Stop it after this long. Default 30000, at most 600000. */
      timeoutMs?: number
    },
  ): Promise<ProgramResult>
  /**
   * Start a program that runs in the background, and get its output as it comes. Same
   * rules as `run`: the same "run:<program>" permission, no shell, the same folders.
   * Returns at once (attach listeners straight away and nothing is missed); throws at
   * once without the permission. Stopped when the plugin unloads, unless
   * `surviveReload`. Needs `"minTinkr": "3.0.0"`. Since 3.0.0.
   */
  spawn(program: string, args?: string[], options?: SpawnOptions): ProgramJob
  /** This plugin's program `id`, running or ended in the last 10 minutes, or null. For finding a `surviveReload` job again after a reload. Since 3.0.0. */
  attach(id: number): ProgramJob | null
  /** This plugin's spawned programs: running ones, and those that ended in the last 10 minutes. Since 3.0.0. */
  list(): ProgramJobInfo[]
}

export interface LayoutApi {
  /** Show a panel (bringing it to the front), hide it, or switch between the two. Ids as given to `panels.register` (prefixed for plugins). */
  show(panelId: string): void
  hide(panelId: string): void
  toggle(panelId: string): void
  /**
   * Float a panel over the dock: `scope` "chat" (the default) puts it in one chat, shown
   * only while that chat is on screen, and "window" keeps it over every chat. `chatId` is
   * that chat (`ChatContext.id`; a tool's `caller.chatId`), by default the one on screen.
   * `width` and `height` are in px. The chat panel itself can't float. False if there is
   * no such panel or chat. Since 2.6.0.
   */
  float(panelId: string, options?: { scope?: 'chat' | 'window'; chatId?: string; width?: number; height?: number }): boolean
  /** Put a floating panel back in the dock. Since 2.6.0. */
  dock(panelId: string): void
  /** Is the panel floating (over the chat on screen, or the window)? Since 2.6.0. */
  isFloating(panelId: string): boolean
  /**
   * Put the card `panelId` is on and the card `withPanelId` is on in a group: cards the user
   * moves, sizes and hides as one, under a name. `side` is which side of `withPanelId`'s card
   * the other goes on (default "right"). If that card is already in a group, the card joins it.
   * False if nothing changed: a panel that isn't open or is floating, or two tabs of one card.
   * Panels opened later never open inside a group. Since 3.4.0.
   */
  group(panelId: string, withPanelId: string, side?: 'left' | 'right' | 'top' | 'bottom'): boolean
  /** Take apart the group a panel is in; its cards stay where they are. Does nothing if it isn't in one. Since 3.4.0. */
  ungroup(panelId: string): void
  /** The panels in the group `panelId` is in (front tabs and background tabs alike), or null if it isn't in one. Since 3.4.0. */
  groupOf(panelId: string): string[] | null
  /**
   * Add a layout preset to the Layout menu. `layout` is a Tinkr layout (JSON): write it
   * by hand, or arrange panels and run the "Layout: copy as JSON" command.
   * `{ tinkrLayout: 1, root }`, where `root` is a card, `{ tabs: [panelId, ...] }`, or a
   * row of them, `{ direction: "row" | "column", children: [...] }`. A card or row may
   * have `px` (a fixed length along its row) or `weight` (its part of the room left,
   * default 1), and a card `front` (the tab showing) and `hidden`. A row may also have
   * `group: { name }`, which makes it a group (see `group`); groups don't nest. Panels that aren't
   * registered are left out. Layouts saved by Tinkr 0.4 and older still load.
   */
  registerPreset(preset: { id: string; name: string; layout: unknown }): Disposable
}

/** Per-plugin settings, kept in ~/.config/tinkr/settings.json. Values must be JSON. */
export interface SettingsApi {
  /**
   * A stored value. For a setting listed in plugin.json this is the user's choice, or
   * the listed default (`fallback` isn't needed). For anything else the plugin stores,
   * it's what was saved, or `fallback`.
   */
  get<T = unknown>(key: string): T | undefined
  get<T>(key: string, fallback: T): T
  /** Store a JSON value; `undefined` removes it (a listed setting returns to its default). */
  set(key: string, value: unknown): Promise<void>
  /** Called with the key when one changes: by `set`, in Settings, or by editing settings.json. */
  onDidChange(listener: (key: string) => void): Disposable
  /**
   * Replace a "select" setting's options with ones found while running (fonts, branches).
   * The ones in plugin.json come back when the plugin unloads. Since 2.5.0.
   */
  setOptions(key: string, options: (string | { value: string; label: string })[]): void
  /**
   * The plugin's own data (panel state, last-used options) with writes batched: `set`
   * changes the value and tells listeners at once, and settings.json is written when the
   * changes pause (about 0.4 s, at most 2.5 s after the first), and on unload. Use it
   * instead of `settings.set` for anything that changes while the user types or drags.
   * Kept under the key `store.<name>`. The same name twice gives the same store. Since 3.0.0.
   */
  store<T extends Record<string, unknown>>(name: string, defaults: T): SettingsStore<T>
}

/** See `SettingsApi.store`. Since 3.0.0. */
export interface SettingsStore<T extends Record<string, unknown>> {
  /** The values now: the defaults with what was saved over them. Don't change it; use `set`. */
  get(): Readonly<T>
  /** Change some values (JSON data). Listeners hear at once; the file is written soon. */
  set(patch: Partial<T>): void
  /** Back to the defaults. */
  reset(): void
  /** Write now. Resolves when it has been saved. */
  flush(): Promise<void>
  /** Called after `set` or `reset`, and when settings.json is edited by hand, with the keys that changed. */
  onDidChange(listener: (value: Readonly<T>, changed: string[]) => void): Disposable
}

/** How long parts of a plugin take. Since 3.0.0. */
export interface PerfApi {
  /** Run `fn`, record how long it took under `label` (an async one until it settles), and return its result. */
  measure<T>(label: string, fn: () => T): T
  /** For code that can't be wrapped: `const stop = perf.start('draw'); …; stop()`. */
  start(label: string): () => void
  /** What's been measured, slowest total first. Claude sees it in `plugin_status`; a call over 200 ms is noted once in the Console. */
  report(): { label: string; calls: number; totalMs: number; maxMs: number; lastMs: number; p95Ms: number }[]
}

export interface NotificationAction {
  /** The button's text, at most 40 characters. */
  label: string
  run(): void
  /** Leave the notification up after the click. It closes otherwise. */
  keepOpen?: boolean
}

/** Since 0.10.0. */
export interface NotificationOptions {
  /**
   * Milliseconds until it goes by itself, 1000 to 600000, or 0 to stay until dismissed.
   * Left out: errors stay, the rest go after 5 seconds.
   */
  duration?: number
  /** At most 3 buttons. */
  actions?: NotificationAction[]
  /** Play this as it appears (see `api.sounds`). */
  sound?: SoundSource
}

/** A notification that was shown. Since 0.10.0. */
export interface NotificationHandle extends Disposable {
  /** Still on screen. */
  readonly active: boolean
  /**
   * Change its text and anything given in `changes`; its time starts again. False if
   * it has gone (dismissed, timed out, or pushed out by newer ones: five show at once).
   */
  update(message: string, changes?: NotificationOptions & { level?: 'info' | 'warn' | 'error' }): boolean
  dismiss(): void
}

export type AlertPosition =
  | 'top-start' | 'top' | 'top-end'
  | 'center-start' | 'center' | 'center-end'
  | 'bottom-start' | 'bottom' | 'bottom-end'

export interface AlertOptions {
  /** A small message that doesn't block anything. Otherwise a dialog over a backdrop. */
  toast?: boolean
  title?: string
  text?: string
  icon?: 'success' | 'error' | 'warning' | 'info' | 'question'
  /**
   * Content of your own, with any HTML, CSS and JavaScript. Called when the alert is
   * drawn; may return a cleanup. Moving a toast to another `position` draws it again.
   */
  mount?(el: HTMLElement, alert: AlertHandle): void | (() => void)
  /** The button's text, or false for none. A dialog with no buttons given has "OK". */
  confirmButton?: string | false
  denyButton?: string | false
  cancelButton?: string | false
  /** A field; its value is the result's `value` when confirmed. */
  input?: 'text' | 'textarea' | 'select' | 'checkbox'
  /** Above the field; beside a checkbox. */
  inputLabel?: string
  inputPlaceholder?: string
  /** A string, or true/false for a checkbox. */
  inputValue?: string | boolean
  /** For "select": { value: label }. */
  inputOptions?: Record<string, string>
  /** Run on confirm: return a message to show it and keep the alert open. */
  validate?(value: string | boolean): string | undefined | void | Promise<string | undefined | void>
  /**
   * Close after this many milliseconds (1000 to 600000), or 0 to stay. Left out: dialogs
   * and error toasts stay, other toasts go after 5 seconds. A toast's time is held while
   * the pointer is on it or its field is in use.
   */
  timer?: number
  /** The bar that runs down with the time. Default true. */
  timerBar?: boolean
  /**
   * Whether a click closes it (for a dialog, a click outside it). Left out: yes, unless
   * it asks for something (a field, `mount`, or buttons other than a dialog's lone one).
   */
  dismissOnClick?: boolean
  /** Dialogs: whether Escape closes it. Default true. */
  dismissOnEscape?: boolean
  /** Dialogs default to "center", toasts to "bottom-end". */
  position?: AlertPosition
  /** Pixels, or a length such as "60%" or "30rem". Never bigger than the window allows. */
  width?: number | string
  height?: number | string
  /** Class names to style with `api.styles`. */
  className?: { popup?: string; confirmButton?: string; denyButton?: string; cancelButton?: string }
  /** Play this as it appears. */
  sound?: SoundSource
}

export interface AlertResult {
  isConfirmed: boolean
  isDenied: boolean
  isDismissed: boolean
  /** The field's value, when confirmed. */
  value?: string | boolean
  /**
   * How it was dismissed. "program" is your own `close()`; "replaced" means newer alerts
   * pushed it out or there were too many; "unload" that the plugin was unloaded.
   */
  dismiss?: 'cancel' | 'click' | 'backdrop' | 'close' | 'escape' | 'timer' | 'program' | 'replaced' | 'unload'
}

export interface AlertHandle {
  /** Still open (or waiting its turn). */
  readonly active: boolean
  /** Change any option but `toast`; its time starts again. False if it has gone. */
  update(changes: Omit<AlertOptions, 'toast'>): boolean
  close(): void
}

/** What `fire` returns: `await` it for the answer, or use it as the handle meanwhile. */
export type AlertPromise = Promise<AlertResult> & AlertHandle

/**
 * Dialogs and toasts, under the plugin's name. No permission needed. Since 0.11.0.
 *
 * One dialog shows at a time and the rest wait (at most 5 from a plugin); five toasts
 * show at once. While Claude is waiting on a card in the chat on screen, dialogs and
 * moved or resized toasts are held until it's answered.
 */
export interface AlertsApi {
  /** Throws for an option that can't be used. */
  fire(options: AlertOptions): AlertPromise
}

/**
 * Short messages in the corner, under the plugin's name. When the plugin unloads, ones
 * with buttons or a `duration` of 0 are taken down.
 */
export interface NotificationsApi {
  info(message: string, options?: NotificationOptions): NotificationHandle
  warn(message: string, options?: NotificationOptions): NotificationHandle
  error(message: string, options?: NotificationOptions): NotificationHandle
}

/** Tinkr's own sounds, made to be told apart. */
export type SoundName = 'info' | 'done' | 'error' | 'attention'

export interface SoundNote {
  /** Hertz, 20 to 20000. */
  frequency: number
  /** Milliseconds. */
  duration: number
  /** When it starts, in milliseconds from the beginning of the sound (default 0). */
  at?: number
  /** Default "sine". */
  wave?: 'sine' | 'square' | 'triangle' | 'sawtooth'
  /** 0 to 1 (default 1). */
  volume?: number
}

/**
 * A built-in sound by name; notes to generate (at most 64); or an audio file in the
 * plugin's folder (at most 5 MB). WAV and MP3 are safe choices. A sound lasts at most
 * 30 seconds.
 */
export type SoundSource = SoundName | { notes: SoundNote[] } | { file: string }

export interface Sound {
  stop(): void
  /**
   * Resolves when it's over: true if it was played, false if not (sounds are off, the
   * file couldn't be read, or the window hasn't been clicked or typed in yet).
   */
  readonly done: Promise<boolean>
}

/**
 * The events Tinkr plays a sound for by itself: a reply finishing, a reply ending in an
 * error, and Claude waiting for the user. Which are on is the user's setting.
 */
export type SoundEventName = 'done' | 'error' | 'attention'

/** A sound the user can pick for any event. Since 0.12.0. */
export interface SoundDefinition {
  /** Letters, digits, `-`, `_`; not a built-in sound's name or "default". */
  id: string
  /** Shown in the list in Settings > Sound. */
  title: string
  source: SoundSource
}

/** Something a plugin makes a sound for. Since 0.12.0. */
export interface SoundEventDefinition {
  /** Letters, digits, `-`, `_`; not "done", "error" or "attention". */
  id: string
  /** Shown in Settings > Sound, such as "A build fails". */
  title: string
  description?: string
  /** What it plays until the user picks another: a source, or the id of a sound you registered. */
  sound: SoundSource | (string & {})
  /** Whether it's on until the user says otherwise. Default true. */
  defaultOn?: boolean
}

export interface SoundEvent extends Disposable {
  /**
   * Play what the user chose for this event, if it's on. `onScreen`: what it's about is
   * in view (default true), which matters with the user's "only when I'm not looking".
   */
  play(options?: { onScreen?: boolean }): Sound
}

/**
 * Short sounds. No permission needed. The user's volume and "Play sounds" setting
 * apply. A plugin has at most 4 playing at once (one more stops the oldest), and
 * unloading it stops them and removes what it registered. Since 0.10.0.
 */
export interface SoundsApi {
  /** Throws for a source that isn't one. `volume` is 0 to 1, of the user's volume. */
  play(source: SoundSource, options?: { volume?: number }): Sound
  /** Add a sound to the ones the user can pick. Its full id is "<plugin>.<id>". Since 0.12.0. */
  register(sound: SoundDefinition): Disposable
  /**
   * Add an event of your own: it gets a switch and a sound picker in Settings > Sound,
   * like Tinkr's. Play it with what's returned, not `play`, which ignores both.
   * Since 0.12.0.
   */
  registerEvent(event: SoundEventDefinition): SoundEvent
  /**
   * Change what one of Tinkr's events plays while the user's choice is "Default":
   * `sound` is a source, or the id of a sound you registered. It never turns an event on.
   * Don't also listen for the event and play something, or two sounds are heard. When
   * several plugins set one event, the plugin whose name sorts first is used.
   * Since 0.12.0.
   */
  setEventSound(event: SoundEventName, sound: SoundSource | (string & {})): Disposable
}

/** Messages in Tinkr's Console panel, under the plugin's name. */
export interface LogApi {
  info(...parts: unknown[]): void
  warn(...parts: unknown[]): void
  error(...parts: unknown[]): void
}

// ---------------------------------------------------------------------------
// Reply blocks: fenced code blocks that are drawn instead of shown as code
// ---------------------------------------------------------------------------

/** What a block's renderer gets besides its element. */
export interface ReplyBlockContext {
  /** The text inside the fence. It's Claude's writing: never put it in the page as HTML. */
  readonly source: string
  /** The words after the block's name on the opening fence, or the definition's `title`. */
  readonly title: string
  /** Draw Markdown into `el`, as safely as a reply (HTML in it is shown as text). */
  markdown(el: HTMLElement, text: string): void
  /**
   * Draw a picture into `el`: an image file inside the open folder or a data: URL. A web
   * address becomes a button to load it, since showing a reply fetches nothing.
   */
  picture(el: HTMLElement, address: string, alt?: string): void
  /**
   * Keep something the user changed (any JSON value) for this block, found again when
   * the chat is reopened. `get` is null until something is `set`.
   */
  state: { get(): unknown; set(value: unknown): void }
  /**
   * Send `text` as the user's next message in the chat on screen, as if they had typed it.
   * Answers false, sending nothing, if the chat can't take a message now. Since 1.6.0.
   */
  reply(text: string): Promise<boolean>
  /**
   * Hear whether replying makes sense: `onChange(true)` while this block is in the last
   * message of the chat, nothing is running (background tasks aside) and the message box
   * holds no files; it is
   * called at once, then on each change. Since 1.6.0.
   */
  canReply(onChange: (can: boolean) => void): void
  /**
   * Read the block's data and run its steps: `from:` (a CSV, TSV, JSON or JSON Lines file
   * in the chat's folder) or `rows:` (typed CSV), then `where`, `derive`, `group`, `value`,
   * `sort`, `limit` and `columns`, as in a chart. `options` are the names of the block's own
   * lines. Rejects with a message to show. Needs no "fs" permission. Since 2.3.0.
   */
  data(options?: string[], source?: string): Promise<BlockData>
  /** Show that the block can't be drawn, with the source, as when `render` throws. Since 2.3.0. */
  fail(error: unknown): void
  /**
   * Tell the agent something about this block (a row the user picked, say). It appears as a
   * chip in the message box and goes with the user's next message, unless they remove it.
   * Only call it for something the user did. A newer note replaces the older. Since 2.3.0.
   */
  tell(text: string): void
  /**
   * Hear when the theme changes, to redraw what doesn't follow CSS variables by itself
   * (a canvas). Stops with the block. Since 2.3.0.
   */
  onThemeChange(listener: () => void): void
  /**
   * Draw another card inside this one, as a dashboard does: the block registered as `name`
   * (a built-in or a plugin's) with `source` as its text. Returns how to remove it; it is
   * removed with this block anyway. One level only, and not `next`. Since 2.3.0.
   */
  card(el: HTMLElement, name: string, source: string, title?: string): () => void
  /**
   * Say what table the block shows, so its menu offers "Copy data as CSV" and "Save data as
   * CSV". Call it again when the table changes. Since 2.3.0.
   */
  offerData(table: { columns: string[]; rows: unknown[][] }): void
  /**
   * The small card beside the pointer that Tinkr's charts show values in. `at` is in window
   * pixels (`event.clientX`, `clientY`); it flips near an edge. Text is shown as text, and
   * it goes away with the block. Show it for keyboard focus too. Since 2.3.0.
   */
  hoverCard: { show(at: { x: number; y: number }, content: HoverContent): void; hide(): void }
}

/** What `block.hoverCard` shows. Since 2.3.0. */
export interface HoverContent {
  title?: string
  /** `color` is a CSS color for a swatch, such as "var(--tk-chart-1)". */
  rows: { label: string; value?: string; color?: string }[]
}

/** A table from `block.data()`. Since 2.3.0. */
export interface BlockData {
  /** `format` is set by a `format:` line: how the values should be shown. */
  columns: { name: string; type: 'text' | 'number' | 'date' | 'bool'; format?: string }[]
  /** One array per row, in the columns' order. `null` is a missing value. */
  rows: (string | number | boolean | Date | null)[][]
  /** Rows in the source, before the steps. */
  sourceRows: number
  /** The file read (or the database or plugin source), or null for typed rows. */
  file: string | null
  readAt: Date
  /** Set for a database or a plugin's source: how long the run the user started took. */
  ran?: { ms: number }
  /** The block's own lines, by the names given to `data`. */
  options: Record<string, string>
}

export interface ReplyBlockDefinition {
  /**
   * How to write this block, in full: what the agent reads when it asks (`card_help`).
   * At most 4000 characters. Needs "agent:tools", as `claude` does. Since 2.3.0.
   */
  help?: string
  /**
   * The fence's language: a reply's ```` ```name Title ```` block is drawn by this.
   * Lowercase letters, digits and "-". Registering a name Tinkr has ("chart") replaces
   * its drawing until the plugin is unloaded.
   */
  name: string
  /** The card's heading when the reply gives none. */
  title?: string
  /** "card" (the default) has a heading with Source and Copy buttons; "none" is part of the text. */
  frame?: 'card' | 'none'
  /**
   * Whether a reply may put this block beside its text (```` ```name@right ````, or `@left`),
   * with the paragraphs running past it, and how wide it is there. The default is a card
   * 260px wide. `false` keeps it between the paragraphs, at full width, for a block that
   * needs room (a wide table, a diagram whose labels must stay readable). Chats narrower
   * than about 560px always draw it between the paragraphs. Since 3.0.0.
   */
  aside?: false | { width?: number }
  /**
   * Which chats Claude is told about this block (`claude`, `help`). Leave it out for every
   * chat. Drawing isn't affected: a reply that uses the block shows it wherever it is.
   * Throwing counts as no. Example: `(chat) => chat.projectId === myProjectId`. Since 3.0.0.
   */
  when?: (chat: ChatContext) => boolean
  /**
   * One or two sentences telling Claude when to use the block and what goes in it, added
   * to its instructions with each message (at most 600 characters). Needs "agent:tools"
   * too. Leave it out to restyle a built-in block, or if the user tells Claude themselves.
   */
  claude?: string
  /**
   * Draw `block.source` into `el`, which is empty. Throwing shows the message and the
   * source instead. Return a function to tidy up (timers, observers). It runs again if the
   * text changes. Use the tokens (`var(--tk-…)`) for colors, so themes apply.
   */
  render(el: HTMLElement, block: ReplyBlockContext): void | (() => void)
}

/** A prop a layout takes: what the reply writes after the name, or `{key=value}`. Which kind it is is told by its key. Since 3.3.0. */
export type LayoutPropSpec =
  /** One of these words (`right` sets the first prop that lists it). */
  | { enum: readonly string[]; default: string }
  /** A number between the two; one outside is moved to the nearest. */
  | { number: readonly [number, number]; default: number }
  /** On when written by name (`:::row wrap`). */
  | { flag: true; default?: boolean }
  /** A short piece of text of at most this many characters. */
  | { text: number; default?: string }

/** One thing inside a layout container, as the layout sees it. Since 3.3.0. */
export interface LayoutChild {
  /** `text`: paragraphs, lists, headings and the like. `card`: a block (a chart, a picture row…). `layout`: another container. */
  readonly kind: 'text' | 'card' | 'layout'
  /** The card's or layout's name. */
  readonly name?: string
  /** The `---` section it is in, counting from 0 (always 0 unless the layout takes `slots`). */
  readonly slot: number
  /** Its place among the children, counting from 0. */
  readonly index: number
}

/** What a layout is given to draw. Since 3.3.0. */
export interface LayoutContext {
  /** Every prop the layout declares, with what the reply wrote where it fits and the default otherwise. */
  readonly props: Readonly<Record<string, string | number | boolean>>
  /** What is inside, in order. Look at these to decide where things go; draw them with `mount`. */
  readonly children: readonly LayoutChild[]
  /** The reply is still being written: a container may be open and its text unfinished. */
  readonly streaming: boolean
  /**
   * Draw the children `which` accepts (all of them by default) into `parent`, with Tinkr's
   * usual rules (cards, pictures that wait for a press, nested layouts). Call it once for
   * each place children go. The drawing follows the reply as it is written; `which` is
   * asked again each time, so it must only look at `kind`, `name`, `slot` and `index`.
   */
  mount(parent: HTMLElement, which?: (child: LayoutChild) => boolean): void
}

/**
 * A way to arrange part of a reply, written by the agent as `:::name props` … `:::` with
 * Markdown inside (cards too). Since 3.3.0.
 */
export interface LayoutDefinition {
  /** Lowercase letters, digits and "-". Registering a name Tinkr has ("beside") replaces it until the plugin is unloaded. */
  name: string
  /**
   * One line telling the agent when to use the layout (at most 600 characters), added to
   * its instructions with each message. Needs "agent:tools". Leave it out to restyle a
   * built-in layout, or if the user tells the agent themselves.
   */
  claude?: string
  /** Which chats the agent is told about it. Drawing isn't affected. Throwing counts as no. */
  when?: (chat: ChatContext) => boolean
  /** The props it takes (at most 12). Anything else the reply writes is dropped. */
  props?: Record<string, LayoutPropSpec>
  /** Whether a line of `---` between blocks splits the inside into sections (`child.slot`), as for columns. */
  slots?: boolean
  /**
   * Arrange the children into `host`, which is empty: create the elements and `mount` the
   * children into them. Runs again when the children change in kind, name or section,
   * not for each new word. Throwing shows the content plainly. Return a function to tidy
   * up. Use the tokens (`var(--tk-…)`) for colors. Style it with `api.styles.add`: the
   * host is `[data-tk-part="chat.layout"][data-layout="name"]`.
   */
  render(host: HTMLElement, layout: LayoutContext): void | (() => void)
}

/** A part of a reply, for `onReplyTree`. Since 3.3.0. */
export type ReplyNode =
  /** Rendered text. It can be moved or dropped, never made up. */
  | { readonly kind: 'html'; readonly html: string }
  | { readonly kind: 'block'; readonly name: string; readonly title: string; readonly source: string; readonly closed: boolean }
  | { readonly kind: 'layout'; readonly name: string; readonly props: string; readonly children: readonly ReplyNode[]; readonly closed: boolean }

/** What a chart type is given to draw. Since 2.3.0. */
export interface ChartInput {
  /** The `chart` block's text. It's Claude's writing: never put it in the page as HTML. */
  readonly source: string
  /**
   * The table to chart: the block's data after its steps, or, for a chart typed without
   * `from:` or `rows:`, a column "x" of labels and one column per series. `options` holds
   * the chart's own lines (`x`, `y`, `color`, `unit`… and the type's `options`).
   */
  readonly data: BlockData
  /**
   * The table as labels and series, chosen by `x:`, `y:` and `color:` as Tinkr's line and
   * bar charts do. `null` is a gap. Throws a message to show if the data doesn't fit.
   */
  series(): { labels: string[]; series: { name: string; values: (number | null)[] }[] }
  /** A line under the chart, for anything left out or changed. Call it while drawing. */
  note(text: string): void
  /** As `ReplyBlockContext.hoverCard`. */
  hoverCard: ReplyBlockContext['hoverCard']
}

/** What `type:` in a `chart` block can name. Since 2.3.0. */
export interface ChartTypeDefinition {
  /**
   * What `type:` says: lowercase letters, digits and "-", one or two words. Registering a
   * name Tinkr has ("scatter") replaces its drawing until the plugin is unloaded.
   */
  name: string
  /** Names of lines the type takes besides the chart's own (lowercase letters only). */
  options?: string[]
  /**
   * Draw into `el`, which is empty. Throwing shows the message and the block's source.
   * Return a function to tidy up. Use the tokens (`var(--tk-chart-1)`…) for colors.
   */
  draw(el: HTMLElement, chart: ChartInput): void | (() => void)
}

/**
 * A word marked up inside a sentence: a reply that writes `` `tag:Fire` `` (a code span, a
 * prefix, a colon and a value) has it drawn as `<span data-tk-part="chat.inline"
 * data-tk-inline="tag" data-tk-value="Fire">Fire</span>` for the plugin's CSS to style. Tinkr
 * builds the element; everything the functions here return is plain text, which is cut short
 * and escaped, so a mark can't put markup in a reply. A code span whose prefix isn't
 * registered (or isn't for this chat) stays ordinary code. Since 3.0.0.
 */
export interface InlineDefinition {
  /** The word before the colon: lowercase letters, digits and "-", starting with a letter, at most 20 long. */
  prefix: string
  /** Where it is drawn: Claude's replies, the user's own messages, Markdown documents previewed in the editor. Default: replies and documents. */
  surfaces?: ('reply' | 'user' | 'document')[]
  /**
   * Only in chats this says yes to, both when a reply is drawn and when Claude is told
   * about the mark (`claude`). Leave it out for every chat. It is called often, so keep it
   * quick; where no chat is known (an editor preview) a mark that has one is left off, and
   * throwing counts as no. Example: `(chat) => chat.projectId === myProjectId`.
   */
  when?: (chat: ChatContext) => boolean
  /** The text shown instead of the value (at most 120 characters). */
  label?(value: string): string
  /** Up to six `data-tk-<name>` attributes for CSS to select on, such as `{ family: 'fire' }`. Names: lowercase letters, digits and "-"; values at most 80 characters. */
  attrs?(value: string): Record<string, string>
  /** A card shown while the pointer is over the mark (and on keyboard focus). `chat` is the chat on screen, or null. */
  hover?(value: string, chat: ChatContext | null): HoverContent | null
  /** Runs when the mark is pressed (click or Enter). It is only called by the user pressing it. */
  onClick?(value: string, chat: ChatContext | null): void
  /**
   * One or two sentences telling Claude how and when to write the mark (at most 600
   * characters), added to its instructions with each message in chats `when` allows. Needs
   * "agent:tools", as a block's `claude` does.
   */
  claude?: string
}

/** Needs the "ui" permission. Since 1.1.0. */
export interface ChatApi {
  registerBlock(block: ReplyBlockDefinition): Disposable
  /**
   * Add a layout the agent can write as `:::name` … `:::` around text and cards, or replace
   * a built-in one (`beside`, `columns`, `row`). Since 3.3.0.
   */
  registerLayout(layout: LayoutDefinition): Disposable
  /**
   * Reshape a reply after it is read and before it is drawn: wrap parts in a layout, move
   * them, drop some. Return the new list. Text (`html` parts) can only be ones you were
   * given: it can't be made up. Layouts and blocks you return must be registered; the
   * result is limited in depth and size. A hook that throws or returns something else is
   * skipped. It runs for every reply as it streams, so keep it quick. Since 3.3.0.
   */
  onReplyTree(hook: (tree: readonly ReplyNode[], chat: ChatContext | null) => readonly ReplyNode[] | void): Disposable
  /** Add a mark that a reply writes inside a sentence. Since 3.0.0. */
  registerInline(mark: InlineDefinition): Disposable
  /**
   * Add a type to `chart` blocks. Claude isn't told about it by this: say so in a block's
   * `claude` line or ask the user to. Since 2.3.0.
   */
  registerChartType(type: ChartTypeDefinition): Disposable
  /**
   * Ship a card template: a page drawn in a sandbox when a reply has a block of its name.
   * `manifest` is what its card.json would say and `html` its card.html. The user isn't
   * asked again about it, since they allowed the plugin. Since 2.4.0.
   */
  registerCardTemplate(manifest: Record<string, unknown>, html: string): Disposable
  /** Rows a data card can read as `from: <name>:…`. Since 2.3.0. */
  registerDataSource(source: DataSourceDefinition): Disposable
  /**
   * Draw a reply in an element of yours, as the chat draws one: Markdown, math, every card,
   * layouts and pictures, in the theme. Nothing there touches a chat: what the user picks
   * or answers goes to `options.onEvent`. Drawing into the same element again replaces the
   * earlier drawing, and unloading the plugin takes it away.
   *
   * The text may come from a model or anywhere else: HTML in it is shown as text, a web
   * picture waits for the user, and a database query waits for Run. Cards read files of the
   * open folder (`from: data.csv`, a picture) only if your plugin has "fs". The cards' own
   * menus leave out what belongs to a chat (Expand, Pin, "Tell the agent"). Since 3.7.0.
   */
  render(el: HTMLElement, markdown: string, options?: ReplyRenderOptions): ReplyRender
}

/** Since 3.7.0. */
export interface ReplyRender {
  /** Draw `markdown` instead. Cards whose text is unchanged keep their state. */
  update(markdown: string, options?: { streaming?: boolean; key?: string }): void
  /** Take the drawing out of your element. */
  dispose(): void
}

/** Since 3.7.0. */
export interface ReplyRenderOptions {
  /**
   * Which place this is (a question's id, a conversation). What the user picked is kept by
   * the card's text within it, and is there again the next time. Give the same question
   * asked twice two keys, or the second shows as answered. At most 200 characters.
   */
  key?: string
  /** The text is still being written: a card not finished yet says it is being drawn. */
  streaming?: boolean
  /**
   * The user picked or answered something. Without it, a card's Send button stays off.
   * For a "reply", return false (or throw) if you couldn't take it: the card stays unsent.
   */
  onEvent?(event: ReplyEvent): boolean | void | Promise<boolean | void>
}

/** The card an event is about. Since 3.7.0. */
export interface ReplyCard {
  /** "next", "form", "compare", "checklist"… */
  name: string
  title: string
  /** The card's own lines. */
  source: string
}

/**
 * - "reply": Send on a `next` or `form` card. `text` is what would have been sent to a chat.
 * - "note": something to go with the user's next message: a `compare` pick, a `board` move,
 *   table rows, a dashboard filter. A later note from the same card replaces it; "" takes it
 *   back.
 * - "change": `checklist` (`value` is a boolean for each item, in order), `calc` (the values
 *   by id) and card templates that save (what they saved).
 *
 * Text and values come from the card and what's written in it: treat them as data. Since 3.7.0.
 */
export type ReplyEvent =
  | { type: 'reply'; card: ReplyCard; text: string }
  | { type: 'note'; card: ReplyCard; text: string }
  | { type: 'change'; card: ReplyCard; value: unknown }

/**
 * A look for one card: the theme's colors changed, and CSS if wanted. Since 2.4.0.
 * @deprecated A colour-only `Skin` for "card:*" (`api.skins.register`).
 */
export interface SkinDefinition {
  /** Lowercase letters, digits and "-". The built-in names are taken. */
  name: string
  /** CSS colors. Those left out stay the theme's. */
  colors?: Partial<Record<'surface' | 'surface2' | 'border' | 'text' | 'muted' | 'accent' | 'ok' | 'warn' | 'danger' | 'chart1' | 'chart2' | 'chart3' | 'chart4' | 'chart5' | 'chart6' | 'chart7' | 'chart8', string>>
  /** Installed font names, as in CSS. */
  font?: string
  scheme?: 'light' | 'dark'
  /** Applied inside the card only, as a card's `css:` section is. It can't load anything. */
  css?: string
}

/** Skins: how a control, a reply card or a part of the window is drawn. Since 3.1.0. */
export interface SkinsApi {
  /**
   * Offer a skin. It is used when a theme names it (`skins`), the user picks it in
   * Appearance, `use` is called, or one control asks for it (`skin` prop). A template or
   * colour-only skin needs no permission; `mount` needs "skins" ("skins:prompts" too for
   * "tk-stop" and the permission and question cards). Throws on a mistake (a template's
   * with its line and column).
   */
  register(skin: Skin): Disposable
  /**
   * Use a skin for a target, as if the user had picked it in Appearance ("default" for
   * Tinkr's; the id is "<plugin>.<name>"). Needs "skins". The latest call wins, and each
   * one is noted in the Console.
   */
  use(target: string, id: string): void
  /** Every skin offered, by target, with who offers it and whether it draws now. */
  list(): SkinInfo[]
  /** What can be skinned: each target's contract, ports and an example view-model. */
  targets(): SkinTargetInfo[]
  /** Run the structural checks on a skin with every fixture of its target, without using it. [] when it passes. */
  check(id: string): Promise<SkinProblemInfo[]>
  /** The skin in use changed for some target (a theme, the user, `use`, a fallback). */
  onDidChange(listener: () => void): Disposable
}

/** A skin for one target. Give exactly one of `template`, `mount`, or colours (`colors`, `font`, `scheme`). */
export interface Skin {
  /** "tk-segmented", "view:titlebar", "tk-stop", "card:chart" or "card:*" (every reply card). */
  target: string
  /** Lowercase letters, digits and "-": the skin's id is "<plugin>.<name>". */
  name: string
  /** What Appearance > Skins calls it ("Pact"), at most 40 characters; the id when left out. */
  label?: string
  /** The contract major it was written for ("1"). Needed with `template` or `mount`. */
  contract?: string
  variants?: string[]
  /** Draws Tinkr's own look inside itself (`<tk-base/>`, `ctx.base`). Not for protected targets. */
  base?: boolean
  /** Scoped to the skin's root. url() only for the plugin's own files ("./") and inline data. */
  css?: string
  /** Colour-only: the theme's colours changed under Tinkr's own markup (what card skins were). */
  colors?: SkinDefinition['colors']
  font?: string
  scheme?: 'light' | 'dark'
  /** A template: see the plugin guide's "Skins". */
  template?: string
  /**
   * Code: build the elements into `host` from `vm`, placing each bundle with `ctx.bind`.
   * Needs "skins". Tinkr checks the result and falls back to its own look if it's wrong.
   */
  mount?(host: HTMLElement, vm: unknown, ctx: SkinContextApi): SkinInstanceApi
}

/** What a code skin is given. */
export interface SkinContextApi {
  /** Make an element: h('button.my-class', { type: 'button' }, children). */
  h(tag: string, attrs?: Record<string, unknown>, ...children: unknown[]): HTMLElement
  svg(tag: string, attrs?: Record<string, unknown>, ...children: unknown[]): SVGElement
  /** Put a bundle on an element: its attributes now, and its handlers through the root. */
  bind(el: Element, bundle: unknown): void
  /** Draw a view-model's icon as Tinkr's line icon. */
  icon(ref: unknown, className?: string): SVGElement
  /** A view's port by name: an element to place once, which Tinkr fills. */
  port(name: string): HTMLElement
  /** Tinkr's own look, to draw inside this one (with `base: true`). */
  readonly base?: { mount(host: HTMLElement, vm: unknown): SkinInstanceApi }
  /** Another skin for this target, to draw with (one level only). */
  skin(id: string): { mount(host: HTMLElement, vm: unknown): SkinInstanceApi } | null
  skins(): string[]
  /** Aborted when this drawing ends. */
  readonly signal: AbortSignal
  frame(fn: () => void): () => void
}

/** A code skin's drawing. */
export interface SkinInstanceApi {
  readonly el: HTMLElement
  update(vm: unknown, prev: unknown): void
  dispose?(): void
}

export interface SkinInfo {
  id: string
  target: string
  /** "tinkr", "plugin <name>" or "theme <id>". */
  provider: string
  /** What Appearance calls it, if it was given one. */
  label?: string
  kind: 'template' | 'code' | 'colors'
  /** Whether it is what the target is drawn with now (before any one control asks for another). */
  active: boolean
}

export interface SkinTargetInfo {
  target: string
  /** "1"; "0.x" is experimental and may change in any minor release. */
  version: string
  experimental: boolean
  /** Permission cards, questions and Stop: no words of the skin's own, checked where they are drawn. */
  protected: boolean
  /** The view-model, as JSON Schema; bundles are objects with `key` (to `tk-bind` or `ctx.bind`). */
  vm: Record<string, unknown>
  ports: string[]
  optionalPorts: string[]
  example: unknown
}

export interface SkinProblemInfo {
  /** Which check: "missing", "duplicate", "needs-button", "port", "threw"… */
  check: string
  /** The bundle's key, when it is about one. */
  key: string | null
  message: string
  /** Which fixture (0 is the example). */
  fixture: number
}

/** A source of rows for data cards, named in `from: <name>:…`. Since 2.3.0. */
export interface DataSourceDefinition {
  /** Two or more lowercase letters, digits and "-", starting with a letter; not "db". */
  name: string
  /**
   * Answer with a table. `rest` is what follows the colon (and the `query:` text, on the
   * lines after it, if the card has one): the agent wrote it, so treat it as a request,
   * not as something to run. Only called after the user pressed Run on a card, or said yes
   * to the agent's question; the answer is kept until Tinkr closes.
   */
  load(rest: string): Promise<{ columns: string[]; rows: unknown[][] }>
}

/** What the Browser panel is showing. */
export interface BrowserState {
  /** The page's address; "" while no page is open. */
  url: string
  title: string
  loading: boolean
}

/**
 * The Browser panel (`"permissions": ["browser"]`). A plugin can send it places, but
 * can't read what a page holds. Since 1.1.0.
 */
export interface BrowserApi {
  /** False where there is no browser (Linux); `open` then rejects. */
  supported(): boolean
  /** Show the panel and load a web (http or https) address. */
  open(url: string): Promise<void>
  back(): Promise<void>
  forward(): Promise<void>
  reload(): Promise<void>
  state(): BrowserState
  onDidChange(listener: (state: BrowserState) => void): Disposable
}

/** What kind of thing is being watched, where the system says. */
export type CaptureSurface = 'window' | 'monitor' | 'browser'

/** Something the user picked to be watched, until it's stopped. Since 1.3.0. */
export interface CaptureSession {
  /** Live video: set it as a `<video>`'s `srcObject` (with `autoplay`, `muted` and `playsInline`). */
  readonly stream: MediaStream
  readonly surface: CaptureSurface | undefined
  /** False once it has stopped, for any reason. */
  readonly active: boolean
  /** Why it stopped by itself, where the system says (a message to show); otherwise undefined. */
  readonly reason: string | undefined
  stop(): void
  /** Called once when it stops: by `stop`, by the system, or because the watched window closed. */
  onDidStop(listener: () => void): Disposable
}

/**
 * Watching another window live (`"permissions": ["capture"]`). The user picks what in the
 * system's own picker each time; a plugin can't choose for them. Unloading the plugin
 * stops what it was watching. Since 1.3.0.
 */
export interface CaptureApi {
  /** False where the webview has no screen sharing; `pickWindow` then rejects. */
  supported(): boolean
  /**
   * Call it from a click or a key press (some systems refuse otherwise). Null if the user
   * closed the picker.
   */
  pickWindow(): Promise<CaptureSession | null>
}

// ---------------------------------------------------------------------------
// Components: a shared library of small interface pieces (Since 3.0.0)
// ---------------------------------------------------------------------------

/** What a prop holds. `enum` takes its choices from `values`. */
export type PropType = 'string' | 'number' | 'boolean' | 'enum' | 'array' | 'object' | 'function' | 'any'

/** One prop of a component. Checked when the component is created and updated. */
export interface PropSpec {
  type: PropType
  /** Used when the prop is left out (or can't be used, with a warning). */
  default?: unknown
  required?: boolean
  /** The choices of an `enum`. */
  values?: string[]
  /** For a `number`: values outside are brought inside. */
  min?: number
  max?: number
  description?: string
}

/** What `create` hands back. */
export interface ComponentInstance {
  /** The component's root element. Give it `contain: layout style` and `data-tk-part` parts. */
  el: HTMLElement
  /** Called with all the props after a change (`next`) and before it (`prev`). Don't rebuild what didn't change. */
  update?(next: Record<string, unknown>, prev: Record<string, unknown>): void
  /** Remove what the component added elsewhere (listeners on `window`, observers). `ctx` things are removed for you. */
  dispose?(): void
  /**
   * Places the consumer may put its own elements in (a panel shell's body, a section's
   * content), by name. Consumers reach them with `handle.slot(name)`.
   */
  slots?: Record<string, HTMLElement>
}

/** What `attach` hands back: a behaviour added to elements that already exist (a hover card). */
export interface AttachInstance {
  update?(next: Record<string, unknown>, prev: Record<string, unknown>): void
  dispose?(): void
}

/** `h('div.card#id', { text, class, style, onclick, 'aria-label': … }, ...kids)`. Text only ever goes in as text. */
export type ElementHelper = <K extends keyof HTMLElementTagNameMap = 'div'>(
  spec: K | `${K}.${string}` | `${K}#${string}` | string,
  props?: Record<string, unknown> | null,
  ...kids: unknown[]
) => HTMLElementTagNameMap[K]

/** The same for SVG: `svg('path', { d, fill })`, with children as the last arguments. */
export type SvgHelper = (tag: string, attrs?: Record<string, unknown> | null, ...kids: unknown[]) => SVGElement

/** What a component's `create` and `attach` are given besides its props. */
export interface ComponentContext {
  /** The component's id, such as "tk-segmented" or "myplugin-gauge". */
  readonly id: string
  /** The plugin that registered it ("tk" for Tinkr's own). */
  readonly plugin: string
  readonly h: ElementHelper
  readonly svg: SvgHelper
  /**
   * Say something happened: calls the prop `on<Event>` (`emit('change', v)` calls `onChange`)
   * and fires a bubbling `tk-<event>` CustomEvent on the element, with `detail` as given.
   * Only the names in the definition's `events` are accepted.
   */
  emit(event: string, detail?: unknown): void
  /** Run when the component is disposed, newest first. */
  onDispose(fn: () => void): void
  /** Aborted on dispose: pass it to `addEventListener` and `fetch`. */
  readonly signal: AbortSignal
  /** Call `fn(width, height)` when `el` changes size (one shared observer for the window). Stops on dispose. */
  observeSize(el: Element, fn: (width: number, height: number) => void): void
  /** Run `fn` on the next animation frame (the same call replaces a queued one with the same `fn`). Returns a cancel function. */
  frame(fn: () => void): () => void
  /**
   * Put `el` in Tinkr's popup layer (above panels, menus and the dock) for a list or a card,
   * and remove it on dispose. Don't append to `document.body` yourself.
   */
  layer(el: HTMLElement): { remove(): void }
  /** Make another component, disposed with this one. A missing component shows its placeholder. */
  use(id: string, props?: Record<string, unknown>, options?: { minVersion?: string }): ComponentHandle
  /** The component's host element (the `<tk-…>` tag around `el`; for `attach`, the element attached to). */
  readonly host: HTMLElement
  /** The component this one `extends`: `ctx.base.create(props)` builds it, for you to wrap or change. */
  readonly base?: { create(props?: Record<string, unknown>): ComponentInstance }
  /** A line in the Console, under the plugin that registered the component. */
  log(level: 'info' | 'warn' | 'error', message: string): void
}

export interface ComponentDefinition {
  /**
   * Lowercase letters and digits, with single "-" between words. The id becomes
   * "<plugin>-<name>" (Tinkr's own are "tk-<name>"), so `name: 'gauge'` in `myplugin` is
   * "myplugin-gauge", which is also the tag `<myplugin-gauge>`.
   */
  name: string
  /** "1.0.0". Props are only added within a major version; a breaking change is a new name. */
  version: string
  props?: Record<string, PropSpec>
  /** Events `ctx.emit` may fire. Each is also a prop `on<Event>`, and a `tk-<event>` DOM event. */
  events?: string[]
  /**
   * Which prop holds the component's value and which event reports a new one, so a Vue view
   * can write `<Tk name="segmented" v-model="x">`: `{ prop: 'value', event: 'change' }`.
   * The event's detail is the new value.
   */
  vmodel?: { prop: string; event: string }
  /** The parts the component carries: `{ root: 'The control', option: 'One button' }` → the part `component.<id>.<piece>`. */
  parts?: Record<string, string>
  /** CSS variables a theme may set to restyle it, with what each does. */
  tokens?: Record<string, string>
  /**
   * The component's CSS. Prefix every selector with a class of your own (`.myplugin-gauge`).
   * It goes in a cascade layer below theme and plugin CSS, once, and is removed with the component.
   */
  css?: string
  /** One or two sentences: what it's for. Shown in the Components panel and to Claude. */
  docs?: string
  /** Props for a live example in the Components panel (data, never code). */
  example?: Record<string, unknown>
  /**
   * How the tag `<id>` lays out: `contents` (the default, the element has no box of its
   * own), `block` or `inline`.
   */
  display?: 'contents' | 'block' | 'inline'
  /** Build the element. Throwing shows the placeholder with the message. */
  create?(props: Record<string, unknown>, ctx: ComponentContext): ComponentInstance
  /** Instead of `create`: add behaviour to an element that exists (`api.components.attach(id, root, props)`). */
  attach?(root: HTMLElement, props: Record<string, unknown>, ctx: ComponentContext): AttachInstance
  /**
   * Build on another component (Tinkr's "tk-table" or a plugin's): props and parts are
   * merged over its, and `create` gets it as `ctx.base`. Since 3.0.0.
   */
  extends?: string
}

/** A component made with `api.components.create` (or `ctx.use`). `el` stays the same element for the handle's life. */
export interface ComponentHandle {
  readonly id: string
  /** The host element: put it in the page. It shows the placeholder while nothing provides the component. */
  readonly el: HTMLElement
  /** `ready`; `missing` (nothing provides it, or too old); or `failed` (it threw: see the Console). */
  readonly state: 'ready' | 'missing' | 'failed'
  /** Change some props; the rest stay. */
  update(patch: Record<string, unknown>): void
  /** The props now in use, with defaults. */
  props(): Record<string, unknown>
  /**
   * A place for your own elements (`slot('body')`), by the name the component gives it.
   * Never null: while the component is missing it's a plain box shown under the
   * placeholder, and what you put in it moves into the real slot when the component appears.
   */
  slot(name: string): HTMLElement
  dispose(): void
}

/** What `attach` returns. */
export interface AttachHandle {
  readonly id: string
  readonly state: 'ready' | 'missing' | 'failed'
  update(patch: Record<string, unknown>): void
  dispose(): void
}

/** One component, as `list()` shows it. */
export interface ComponentInfo {
  id: string
  version: string
  /** "tk" for Tinkr's own, otherwise the plugin's name. */
  provider: string
  /** `ready`; `off` for one a plugin declared in `contributes.components` that isn't loaded; `broken` if what it builds on is missing (see `problem`). */
  status: 'ready' | 'off' | 'broken'
  problem?: string
  kind: 'element' | 'behavior'
  docs: string
  display: 'contents' | 'block' | 'inline'
  props: Record<string, PropSpec>
  events: string[]
  parts: Record<string, string>
  tokens: Record<string, string>
  example: Record<string, unknown> | null
  extends: string | null
}

/**
 * The shared component library. No permission needed: a component draws only inside its
 * own element. Since 3.0.0 (`"minTinkr": "3.0.0"`).
 */
export interface ComponentsApi {
  /** Add a component other plugins can use. Removed when this plugin unloads. A taken id throws. */
  register(def: ComponentDefinition): Disposable
  /**
   * Make a component. It never throws for a missing one: you get a handle whose element
   * shows a placeholder (and a warning in the Console) and fills in when the component
   * appears. `options.minVersion` is the oldest version that will do.
   */
  create(id: string, props?: Record<string, unknown>, options?: { minVersion?: string }): ComponentHandle
  /** Add a behaviour component to `root` (and what's inside it). */
  attach(id: string, root: HTMLElement, props?: Record<string, unknown>, options?: { minVersion?: string }): AttachHandle
  /** Is the component there (and at least `minVersion`)? */
  has(id: string, minVersion?: string): boolean
  list(): ComponentInfo[]
  /** A component was added, changed or removed. */
  onDidChange(listener: () => void): Disposable
  /** The DOM helpers components use, for plugins that need no component: `h('div.a', { text: 'hi' })`. */
  h: ElementHelper
  svg: SvgHelper
}

export interface TinkrApi {
  /** The API's version; bumped when something changes incompatibly. */
  readonly version: 1
  /** This plugin. */
  readonly plugin: {
    readonly name: string
    readonly dir: string | null
    readonly manifest: PluginManifest
    /** A URL for a file in the plugin's folder (an image, say), usable in `<img src>` or CSS. */
    url(path: string): string
  }
  panels: { register(panel: PanelDefinition): Disposable }
  /**
   * Slash commands for the message box. Every panel is also a command that opens it, and
   * Claude Code's own skills and commands are listed too, without any code from a plugin.
   * A plugin can't offer a Claude Code skill itself: put a SKILL.md in a skills folder
   * Claude Code reads. `prompt` commands throw unless plugin.json lists "agent".
   */
  slashCommands: {
    register(command: SlashCommandDefinition): Disposable
    /**
     * Run a command without showing it in the chat, and get its output as Markdown.
     * For your own commands that have `run`, and Tinkr's "help" and "usage" ("usage"
     * needs that permission). Others change things, or go to Claude (`agent.send`).
     * Since 0.5.0.
     */
    run(name: string, args?: string): Promise<string>
  }
  /** Throws unless plugin.json lists "usage" in `permissions`. Since 0.5.0. */
  usage: UsageApi
  /** Throws unless plugin.json lists "tasks" in `permissions`. Since 2.0.0. */
  tasks: TasksApi
  /** Throws unless plugin.json lists "projects" in `permissions`. Since 2.1.0. */
  projects: ProjectsApi
  memory: MemoryApi
  /** `moveTo` throws unless plugin.json lists "pointer". Since 0.6.0. */
  pointer: PointerApi
  commands: {
    register(command: CommandDefinition): Disposable
    /** Run any command by its full id (e.g. "workspace.openFolder", "notes.refresh"). */
    execute(id: string, ...args: unknown[]): Promise<unknown>
  }
  actions: { register(action: ActionDefinition): Disposable }
  layout: LayoutApi
  /** Throws unless plugin.json lists "browser" in `permissions`. Since 1.1.0. */
  browser: BrowserApi
  /** `pickWindow` throws unless plugin.json lists "capture" in `permissions`. Since 1.3.0. */
  capture: CaptureApi
  themes: ThemesApi
  /** Replace the Files tree's icons. A set registered later wins. Since 2.0.0. */
  fileIcons: { register(set: FileIconSet): Disposable }
  /**
   * Icons by name: `icon: "rewind"` in a component (tk-tabs, tk-segmented...) or a card's
   * button draws the one registered here, else Tinkr's own. Path data on a 24x24 grid, so a
   * plugin can add names of its own or redraw Tinkr's. A set registered later wins.
   */
  icons: { register(set: Record<string, string>): Disposable }
  styles: StylesApi
  /** The shared component library. Since 3.0.0. */
  components: ComponentsApi
  /** How controls, reply cards and parts of the window are drawn. */
  skins: SkinsApi
  /** Timing of parts of the plugin, shown to Claude in `plugin_status`. Since 3.0.0. */
  perf: PerfApi
  /** Throws unless plugin.json lists "ui" in `permissions`. */
  ui: UiApi
  /** Throws unless plugin.json lists "ui" in `permissions`. Since 1.1.0. */
  chat: ChatApi
  app: AppApi
  workspace: WorkspaceApi
  /** Since 2.2.0. */
  data: PluginDataApi
  /**
   * Ask the user where to save a file, then save it there. Answers the path, or null if
   * they cancel. Since 2.2.0.
   */
  files: {
    save(options: SaveFileOptions): Promise<string | null>
    /**
     * Ask the user to pick a file (or several with `multiple`), opening in `startIn`.
     * Answers what they picked, or an empty list if they cancel. No permission needed:
     * only what the user picks can be read. Since 3.5.3.
     */
    open(options?: OpenFileOptions): Promise<PickedFile[]>
  }
  editor: EditorApi
  /**
   * Throws unless plugin.json lists "agent" in `permissions`; `registerTool` needs
   * "agent:tools" instead.
   */
  agent: AgentApi
  /** Throws unless plugin.json lists "pty" (or, for `registerStartup`, "pty:startup"). */
  terminal: TerminalApi
  plugins: PluginsApi
  /** `run` rejects unless plugin.json lists "run:<program>" in `permissions`. */
  programs: ProgramsApi
  /** The plugins this one depends on. Since 0.9.0. */
  dependencies: DependenciesApi
  settings: SettingsApi
  notifications: NotificationsApi
  /** Since 0.11.0. */
  alerts: AlertsApi
  /** Add searches to the command palette. Throws unless plugin.json lists "ui" in `permissions`. Since 3.4.0. */
  palette: PaletteApi
  /** Throws unless plugin.json lists "debug" in `permissions`. Since 3.5.0. */
  debug: DebugApi
  /** Since 0.10.0. */
  sounds: SoundsApi
  log: LogApi
}

/** What a plugin module exports. */
export interface PluginModule {
  /** What it returns (or resolves with) is what plugins that depend on this one get as `exports`. */
  activate(api: TinkrApi): unknown
  /** Optional: runs before unloading, after which everything the plugin registered is removed anyway. */
  deactivate?(): void | Promise<void>
}
