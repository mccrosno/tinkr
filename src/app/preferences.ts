// Tinkr's own settings that the Settings panel changes, kept in settings.json. Each is a
// `Preference`: it knows its key, its default, and which saved values make sense (the
// file can be edited by hand, so a bad value falls back instead of breaking something).
// Choosing the default removes the key, so the file only holds what the user changed.
//
// Settings that a store owns live with that store: the default chat mode, model and
// effort (stores/chat.ts), the theme (stores/appearance.ts) and the keyboard
// shortcuts (stores/keybindings.ts).

import type { HandOffSize } from '../chat/handOff'
import { AGENT_IDS, type AgentId } from '@shared/agents'
import type { ReplyStyle } from '../../shared/protocol'
import type { SubagentModel } from '../../shared/subagentModel'
import type { SearchEngine } from '../browser/address'
import type { Crossing } from '../chat/blocks/flowLayout'
import { DEFAULT_LANGUAGES, LANGUAGES } from '../editor/languages'
import { useSettings } from '../stores/settings'
import { VOICE_MODELS, VOICE_MODEL_INFO, type VoiceModel } from '../voice/models'
import { relativeTo } from '../workspace/fs'
import { IGNORED } from '../workspace/tree'
import { SCHEDULE_MODES, SCHEDULE_MODE_LABELS, parseTime, type ScheduleMode } from './schedule'

export interface Preference<T> {
  readonly key: string
  readonly fallback: T
  get(): T
  set(value: T): void
  reset(): void
  isDefault(): boolean
}

export interface Option<T> {
  value: T
  label: string
}

/** `read` turns a saved value into a usable one, or undefined if it can't be used. */
function preference<T>(key: string, fallback: T, read: (saved: unknown) => T | undefined): Preference<T> {
  const get = () => read(useSettings().appValue<unknown>(key, fallback)) ?? fallback
  const reset = () => useSettings().setAppValue(key, undefined)
  return {
    key,
    fallback,
    get,
    reset,
    set(value) {
      const usable = read(value) ?? fallback
      if (usable === fallback) reset()
      else useSettings().setAppValue(key, usable)
    },
    isDefault: () => get() === fallback,
  }
}

const oneOf = <T>(key: string, options: Option<T>[], fallback: T) =>
  preference<T>(key, fallback, (v) => options.find((o) => o.value === v)?.value)

const flag = (key: string, fallback: boolean) => preference<boolean>(key, fallback, (v) => (typeof v === 'boolean' ? v : undefined))

/** The agents something is switched off for; none by default, so a new agent starts with it on. */
function agentList(key: string): Preference<AgentId[]> {
  const read = (v: unknown) => (Array.isArray(v) ? AGENT_IDS.filter((id) => v.includes(id)) : undefined)
  const base = preference<AgentId[]>(key, [], read)
  return {
    ...base,
    set: (value) => {
      const usable = read(value) ?? []
      if (usable.length) useSettings().setAppValue(key, usable)
      else base.reset()
    },
    isDefault: () => !base.get().length,
  }
}

/** The editor languages that are switched on; the defaults are the ones the catalog marks on. */
function languageList(key: string): Preference<string[]> {
  const read = (v: unknown) => (Array.isArray(v) ? LANGUAGES.map((l) => l.id).filter((id) => v.includes(id)) : undefined)
  const base = preference<string[]>(key, DEFAULT_LANGUAGES, read)
  const same = (a: string[]) => a.length === DEFAULT_LANGUAGES.length && a.every((id, i) => id === DEFAULT_LANGUAGES[i])
  return {
    ...base,
    set: (value) => {
      const usable = read(value) ?? DEFAULT_LANGUAGES
      if (same(usable)) base.reset()
      else useSettings().setAppValue(key, usable)
    },
    isDefault: () => same(base.get()),
  }
}

/** A line of text; one that doesn't pass `valid` falls back. */
const text = (key: string, fallback: string, valid: (v: string) => boolean = () => true) =>
  preference<string>(key, fallback, (v) => (typeof v === 'string' && v.length <= 500 && valid(v) ? v : undefined))

export interface NumberPreference extends Preference<number> {
  readonly min: number
  readonly max: number
  readonly step: number
}

/** A number kept between `min` and `max`. */
function numberBetween(key: string, fallback: number, min: number, max: number, step = 1): NumberPreference {
  const read = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined)
  return { ...preference<number>(key, fallback, read), min, max, step }
}

/** The smallest context size Claude Code accepts for autocompacting, in tokens. */
export const MIN_AUTO_COMPACT_WINDOW = 100_000
export const MAX_AUTO_COMPACT_WINDOW = 2_000_000

/**
 * The size, in tokens, at which Claude compacts a chat by itself. 0 = Claude Code's own
 * choice (it follows the model, so 1M models compact at 1M). Anything from 1 to 99,999 is
 * raised to the smallest size Claude Code takes.
 */
function autoCompactWindow(key: string): NumberPreference {
  const read = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? (v <= 0 ? 0 : Math.min(MAX_AUTO_COMPACT_WINDOW, Math.max(MIN_AUTO_COMPACT_WINDOW, Math.round(v)))) : undefined
  return { ...preference<number>(key, 0, read), min: 0, max: MAX_AUTO_COMPACT_WINDOW, step: 50_000 }
}

/** When a file Claude changed is opened in the editor. */
export type OpenOnChange = 'always' | 'notPlugins' | 'never'

export const OPEN_ON_CHANGE: Option<OpenOnChange>[] = [
  { value: 'always', label: 'Always' },
  { value: 'notPlugins', label: 'Not for plugin files' },
  { value: 'never', label: 'Never' },
]

/** Which of Claude's file changes are kept without waiting for review (chat store, `acceptsWithoutReview`). */
export type AcceptChanges = 'never' | 'auto' | 'always'

export const ACCEPT_CHANGES: Option<AcceptChanges>[] = [
  { value: 'never', label: 'Never: I review every change' },
  { value: 'auto', label: 'In Auto and Bypass modes' },
  { value: 'always', label: 'Always' },
]

export const INDENT_SIZES: Option<number>[] = [
  { value: 2, label: '2 spaces' },
  { value: 4, label: '4 spaces' },
  { value: 8, label: '8 spaces' },
]

/** Ligatures (`=>` drawn as one arrow) in the editor: what the font and theme say, or always, or never. */
export type Ligatures = 'theme' | 'on' | 'off'
export const LIGATURES: Option<Ligatures>[] = [
  { value: 'theme', label: 'As the theme says' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
]

export type MinimapText = 'colored' | 'plain'
export const MINIMAP_TEXTS: Option<MinimapText>[] = [
  { value: 'colored', label: 'Colored code' },
  { value: 'plain', label: 'Plain blocks' },
]

/** Where a file you open goes: into the side you are in, or into a new side beside it. */
export type OpenIn = 'same' | 'beside'
export const OPEN_IN: Option<OpenIn>[] = [
  { value: 'same', label: 'Same side' },
  { value: 'beside', label: 'Beside' },
]

/** Which key sends a chat message; the other starts a new line. */
export type SendKey = 'enter' | 'ctrlEnter'

export type StartCardLayout = 'tabs' | 'compact'
export const START_CARD_LAYOUTS: Option<StartCardLayout>[] = [
  { value: 'tabs', label: 'Tabs' },
  { value: 'compact', label: 'Compact' },
]

export const SUBAGENT_MODEL_OPTIONS: Option<SubagentModel>[] = [
  { value: 'auto', label: 'Auto (by what is at stake)' },
  { value: 'chat', label: 'Same as the chat' },
  { value: 'haiku', label: 'Haiku' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'opus', label: 'Opus' },
]

/** The speech models dictation can use, as the setting offers them. */
export const VOICE_MODEL_OPTIONS: Option<VoiceModel>[] = VOICE_MODELS.map((value) => ({ value, label: `${VOICE_MODEL_INFO[value].label}: ${VOICE_MODEL_INFO[value].note}` }))

/** How a cursor behaves: the block at the end of a reply, or the message box's line. */
export type CursorStyle = 'blink' | 'pulse' | 'smooth' | 'steady' | 'off'
export const CURSOR_STYLES: Option<CursorStyle>[] = [
  { value: 'blink', label: 'Blink' },
  { value: 'pulse', label: 'Pulse' },
  { value: 'smooth', label: 'Smooth' },
  { value: 'steady', label: 'Steady' },
  { value: 'off', label: 'Off' },
]

/** How replies are laid out (told to every agent in its instructions: sidecar/src/replyBlocks.ts). */
export const REPLY_STYLE_OPTIONS: Option<ReplyStyle>[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'visual', label: 'Visual' },
]

export const HANDOFF_SIZE_OPTIONS: Option<HandOffSize>[] = [
  { value: 'off', label: 'Off' },
  { value: '100000', label: 'At 100k tokens' },
  { value: '150000', label: 'At 150k tokens' },
  { value: '200000', label: 'At 200k tokens' },
  { value: '300000', label: 'At 300k tokens' },
]

/** How a flow chart's line is drawn where it crosses another (drawn by chat/blocks/flowLayout.ts). */
export const FLOW_CROSSINGS: Option<Crossing>[] = [
  { value: 'break', label: 'Break with ticks' },
  { value: 'hop', label: 'Round hop' },
  { value: 'square', label: 'Square hop' },
  { value: 'plain', label: 'Plain crossing' },
]

export const SEND_KEYS: Option<SendKey>[] = [
  { value: 'enter', label: 'Enter' },
  { value: 'ctrlEnter', label: 'Ctrl+Enter' },
]

/** Where a web link in the chat or the terminal opens. */
export type LinkTarget = 'tinkr' | 'system'

export const LINK_TARGETS: Option<LinkTarget>[] = [
  { value: 'tinkr', label: 'In the Browser panel' },
  { value: 'system', label: 'In the system browser' },
]

export const SEARCH_ENGINES: Option<SearchEngine>[] = [
  { value: 'duckduckgo', label: 'DuckDuckGo' },
  { value: 'google', label: 'Google' },
  { value: 'bing', label: 'Bing' },
]

export type ScheduleDays = 'weekdays' | 'daily'
export const SCHEDULE_DAYS: Option<ScheduleDays>[] = [
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'daily', label: 'Every day' },
]

export const NEW_SCHEDULE_MODES: Option<ScheduleMode>[] = SCHEDULE_MODES.map((m) => ({ value: m, label: SCHEDULE_MODE_LABELS[m] }))

/** How a Markdown file opens in the editor. */
export type MarkdownView = 'text' | 'preview'
export const MARKDOWN_VIEWS: { value: MarkdownView; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'preview', label: 'Preview' },
]

/** How a file Claude changed is shown for review: one column with the old lines above the new ones, or two. */
export type ReviewLayout = 'inline' | 'side'
export const REVIEW_LAYOUTS: { value: ReviewLayout; label: string }[] = [
  { value: 'inline', label: 'Inline' },
  { value: 'side', label: 'Side by side' },
]

export const prefs = {
  chatsAllFolders: flag('chat.allFolders', false),
  chatsGroupByDay: flag('chats.groupByDay', true),
  chatsTwoLineTitles: flag('chats.twoLineTitles', true),
  chatsShowAgent: flag('chats.showAgent', true),
  chatsShowTime: flag('chats.showTime', true),
  filesShowHidden: flag('files.showHidden', false),
  filesHidden: text('files.hidden', [...IGNORED].join(', ')),
  filesIndent: numberBetween('files.indent', 14, 6, 32),
  gitHistoryLimit: numberBetween('git.historyLimit', 50, 10, 500, 10),
  gitHistoryOpen: flag('git.historyOpen', false),
  gitCommitAll: flag('git.commitAll', true),
  gitPullRequest: flag('git.pullRequest', true),
  gitPrune: flag('git.fetchPrune', true),
  searchMatchCase: flag('search.matchCase', false),
  searchWholeWord: flag('search.wholeWord', false),
  searchRegex: flag('search.regex', false),
  searchIgnored: flag('search.ignored', false),
  searchPreserveCase: flag('search.preserveCase', false),
  searchInclude: text('search.include', ''),
  searchExclude: text('search.exclude', ''),
  searchAsYouType: flag('search.asYouType', true),
  searchLimit: numberBetween('search.limit', 500, 50, 5000, 50),
  captureEnlarge: flag('capture.enlarge', true),
  consoleLines: numberBetween('console.maxLines', 500, 100, 5000, 100),
  consoleErrorsOnly: flag('console.errorsOnly', false),
  consoleTimestamps: flag('console.timestamps', true),
  consoleErrorDot: flag('console.errorDot', true),
  /** Dev mode: the Console also shows errors thrown by Tinkr's own interface (app/devMode.ts). */
  devMode: flag('app.devMode', false),
  tasksDot: flag('tasks.runningDot', true),
  tasksHistory: numberBetween('tasks.history', 30, 5, 200, 5),
  tasksWidePercent: numberBetween('tasks.widePercent', 55, 30, 80, 5),
  scheduledMaxRunning: numberBetween('scheduled.maxRunning', 3, 1, 8),
  scheduledTime: text('scheduled.time', '8:00', (v) => !!parseTime(v)),
  scheduledDays: oneOf<ScheduleDays>('scheduled.days', SCHEDULE_DAYS, 'weekdays'),
  scheduledMode: oneOf<ScheduleMode>('scheduled.mode', NEW_SCHEDULE_MODES, 'default'),
  openLinks: oneOf<LinkTarget>('browser.openLinks', LINK_TARGETS, 'tinkr'),
  browserSearch: oneOf<SearchEngine>('browser.searchEngine', SEARCH_ENGINES, 'duckduckgo'),
  reopenFolder: flag('app.reopenLastFolder', true),
  /** Ask GitHub at startup whether a newer Tinkr has been released (app/updates.ts). */
  checkForUpdates: flag('app.checkForUpdates', true),
  /** After an update, offer a tour of what's new (tour/releases.ts). */
  showWhatsNew: flag('app.showWhatsNew', true),
  chatFontSize: numberBetween('chat.fontSize', 14, 11, 24),
  /** The widest the messages and the message box get, in pixels (a wide chat panel keeps its margins otherwise). */
  chatWidth: numberBetween('chat.contentWidth', 780, 480, 2400, 20),
  /** Compact: short text. Balanced: cards where they help. Visual: structure and pictures beside each item. */
  replyStyle: oneOf<ReplyStyle>('chat.replyStyle', REPLY_STYLE_OPTIONS, 'balanced'),
  /** Chats that grow past this hand themselves off (chat/handOff.ts). */
  handOffAt: oneOf<HandOffSize>('chat.handOffAt', HANDOFF_SIZE_OPTIONS, '300000'),
  /** Where one line in a flow chart crosses another: it breaks with a tick each side, hops, or just crosses. */
  flowCrossing: oneOf<Crossing>('chat.flowCrossing', FLOW_CROSSINGS, 'break'),
  replyCursor: oneOf<CursorStyle>('chat.replyCursor', CURSOR_STYLES, 'blink'),
  composerCursor: oneOf<CursorStyle>('chat.composerCursor', CURSOR_STYLES, 'blink'),
  sendKey: oneOf<SendKey>('chat.sendKey', SEND_KEYS, 'enter'),
  /** The speech model dictation uses (voice/models.ts). Changing it takes effect the next time dictation starts. */
  voiceModel: oneOf<VoiceModel>('chat.voiceModel', VOICE_MODEL_OPTIONS, 'moonshine-base'),
  voiceLongestPhrase: numberBetween('chat.voiceLongestPhrase', 12, 5, 60),
  showCost: flag('chat.showCost', true),
  /** How many levels of chats may be nested under a chat. */
  chatDepth: numberBetween('chat.maxDepth', 2, 1, 5),
  /** How many of a project's own chats the Chats list shows before "Show more" (0 shows all of them). */
  projectChats: numberBetween('chat.projectChats', 5, 0, 100),
  subagentModel: oneOf<SubagentModel>('chat.subagentModel', SUBAGENT_MODEL_OPTIONS, 'auto'),
  /** How the card for starting chats is laid out. */
  startCard: oneOf<StartCardLayout>('chat.startCard', START_CARD_LAYOUTS, 'tabs'),
  /** Show Claude's questions one at a time, not all on one card (QuestionCard.vue). */
  pagedQuestions: flag('chat.pagedQuestions', true),
  /** Say what Claude is doing step by step: the file it's reading, its thinking, sub-agents, and tool calls grouped. */
  progressDetail: flag('chat.progressDetail', true),
  autoPluginEdits: flag('chat.autoPluginEdits', false),
  /** Tokens at which Claude compacts a chat by itself, for every model and chat; 0 = Claude Code's own size. */
  autoCompactWindow: autoCompactWindow('chat.autoCompactWindow'),
  /** Agents that don't get Tinkr's shared memory, or past-chat search. */
  memoryOffFor: agentList('memory.offFor'),
  chatSearchOffFor: agentList('chatSearch.offFor'),
  /** Agents save shared memories without being asked to. */
  memoryAutoSave: flag('memory.autoSave', true),
  openOnChange: oneOf<OpenOnChange>('editor.openOnChange', OPEN_ON_CHANGE, 'always'),
  /** Keep Claude's file changes without the "Accept all" step. The files are already written; this only skips the review list. */
  acceptChanges: oneOf<AcceptChanges>('review.acceptChanges', ACCEPT_CHANGES, 'auto'),
  editorFontSize: numberBetween('editor.fontSize', 13.5, 8, 32, 0.5),
  /** A font family for the editor, such as `Fira Code, monospace`; empty leaves it to the theme (`--tk-editor-font`). */
  editorFont: text('editor.fontFamily', '', (v) => /^[^{};<>\\]*$/.test(v)),
  ligatures: oneOf<Ligatures>('editor.ligatures', LIGATURES, 'theme'),
  indentSize: oneOf<number>('editor.indentSize', INDENT_SIZES, 2),
  wordWrap: flag('editor.wordWrap', false),
  /** Color brackets by how deeply they are nested. */
  bracketColors: flag('editor.bracketColors', true),
  /** The languages the editor colors and completes; the others show as plain text. */
  languages: languageList('editor.languages'),
  /** A small overview of the whole file on the right edge. */
  minimap: flag('editor.minimap', true),
  /** Colored code or plain blocks in the minimap. */
  minimapText: oneOf<MinimapText>('editor.minimapText', MINIMAP_TEXTS, 'colored'),
  /** Suggest words from the file (and the language's own words) while typing. */
  autocomplete: flag('editor.autocomplete', true),
  /** Code intelligence from language servers: suggestions, hover text, errors and go to definition. Servers are programs that read the project's files. */
  languageServers: flag('editor.languageServers', true),
  /** Underline the errors and warnings language servers report. */
  diagnostics: flag('editor.diagnostics', true),
  semanticHighlighting: flag('editor.semanticHighlighting', true),
  offerServers: flag('editor.offerServers', true),
  dismissedServerOffers: preference<string[]>('editor.dismissedServerOffers', [], (v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined)),
  /** Where files open when the editor is split. */
  openIn: oneOf<OpenIn>('editor.openIn', OPEN_IN, 'same'),
  /** Dim the side of a split editor that you are not typing in. */
  dimSide: flag('editor.dimSide', true),
  markdownView: oneOf<MarkdownView>('editor.markdownView', MARKDOWN_VIEWS, 'text'),
  reviewLayout: oneOf<ReviewLayout>('editor.reviewLayout', REVIEW_LAYOUTS, 'inline'),
  terminalFontSize: numberBetween('terminal.fontSize', 13, 8, 32, 0.5),
  terminalScrollback: numberBetween('terminal.scrollback', 5000, 100, 100_000, 100),
  cursorBlink: flag('terminal.cursorBlink', true),
  /** Tinkr's event sounds and plugins' sounds: whether any play, and how loud, in percent. */
  soundEnabled: flag('sound.enabled', true),
  soundVolume: numberBetween('sound.volume', 70, 0, 100, 5),
  /** No event sound while Tinkr is in front and what it's about is on screen. */
  soundOnlyWhenAway: flag('sound.onlyWhenAway', false),
  /** Desktop notifications for the same events as the sounds: whether any are sent, and only while Tinkr isn't the window in front. */
  notifyEnabled: flag('notify.enabled', true),
  notifyOnlyWhenAway: flag('notify.onlyWhenAway', true),
  /** Keep plugins on disk off (plugins/safeMode.ts). */
  safeMode: flag('plugins.safeMode', false),
}

/**
 * One sound event's switch and chosen sound ("default" = whatever it plays by itself).
 * Apart from `prefs`, since plugins add events. See stores/sounds.ts.
 */
export function soundEventPrefs(id: string, defaultOn: boolean) {
  return {
    enabled: flag(`sound.events.${id}.enabled`, defaultOn),
    sound: preference<string>(`sound.events.${id}.sound`, 'default', (v) => (typeof v === 'string' && v ? v : undefined)),
  }
}

/** One event's desktop notification switch. Apart from `prefs`, since there is one per event. */
export const notifyEventPref = (id: string) => flag(`notify.events.${id}`, true)

/** Should the editor open `path`, which Claude just changed? */
export function opensOnChange(path: string, pluginsDir: string | null) {
  const choice = prefs.openOnChange.get()
  if (choice !== 'notPlugins') return choice === 'always'
  // `relativeTo` gives the path back unchanged when it isn't inside the folder.
  return !pluginsDir || relativeTo(pluginsDir, path) === path
}
