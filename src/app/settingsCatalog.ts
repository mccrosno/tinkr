// Every setting of Tinkr's own that Claude can see and change (its list_settings and
// change_setting tools), by key: what each accepts, and how to read, set and reset it.
// The Settings and Appearance panels change the same values through the same stores.
// A new setting needs an entry here (a test checks the ones in preferences.ts).
//
// Left out on purpose: which plugins are approved and what they may do, and each chat's
// own mode. Those answers are the user's to give.

import { LANGUAGES } from '../editor/languages'
import { SAFE_MODE_KEYS, setSafeMode } from '../plugins/safeMode'
import { useAppearance } from '../stores/appearance'
import { skinRegistry } from '../kit/skin/registry'
import { AGENT_IDS } from '@shared/agents'
import type { AgentId } from '../agent/types'
import { CHAT_MODES, KEY_DEFAULT_AGENT, KEY_DEFAULT_MODE, useChat } from '../stores/chat'
import { useKeybindings } from '../stores/keybindings'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import { useSettings } from '../stores/settings'
import { DEFAULT_SOUND, useSounds } from '../stores/sounds'
import { MAX_TRANSLUCENCY } from '../theme/transparency'
import { PANEL_ROWS } from './panelSettings'
import { bindingProblem, formatKeybinding, normalizeKeybinding } from './keys'
import { ACCEPT_CHANGES, LIGATURES, MARKDOWN_VIEWS, MINIMAP_TEXTS, OPEN_IN, REVIEW_LAYOUTS, INDENT_SIZES, LINK_TARGETS, OPEN_ON_CHANGE, CURSOR_STYLES, FLOW_CROSSINGS, HANDOFF_SIZE_OPTIONS, REPLY_STYLE_OPTIONS, SEARCH_ENGINES, SEND_KEYS, VOICE_MODEL_OPTIONS, START_CARD_LAYOUTS, SUBAGENT_MODEL_OPTIONS, notifyEventPref, prefs, type NumberPreference, type Preference } from './preferences'
import { BUILT_IN_EVENTS } from '../sound/catalog'

export type Accepts =
  | { kind: 'boolean' }
  | { kind: 'number'; min: number; max: number }
  | { kind: 'choice'; options: readonly (string | number)[] }
  /** A list holding any of `options`. */
  | { kind: 'list'; options: readonly string[] }
  /** A keyboard shortcut such as "Ctrl+Alt+K", or "none". */
  | { kind: 'shortcut' }
  | { kind: 'text' }

export interface CatalogSetting {
  key: string
  label: string
  accepts: Accepts
  /** The value in effect; null = it has none of its own (it follows the theme, say). */
  value(): unknown
  /** Someone chose it: it isn't the default. */
  changed(): boolean
  /** Set a value that fits `accepts`. Throws, saying why, if it still can't be done. */
  set(value: unknown): void
  /** Back to the default. */
  reset(): void
}

const quoted = (options: readonly (string | number)[]) => options.map((o) => JSON.stringify(o)).join(', ')

export function describeAccepts(accepts: Accepts) {
  switch (accepts.kind) {
    case 'boolean':
      return 'true or false'
    case 'number':
      return `a number from ${accepts.min} to ${accepts.max}`
    case 'choice':
      return `one of ${quoted(accepts.options)}`
    case 'list':
      return `a list of any of ${quoted(accepts.options)}`
    case 'shortcut':
      return 'a shortcut such as "Ctrl+Alt+K", or "none"'
    case 'text':
      return 'a line of text'
  }
}

/** Why `value` can't be used, or null if it can. */
export function problemWith(accepts: Accepts, value: unknown): string | null {
  const fits = (() => {
    switch (accepts.kind) {
      case 'boolean':
        return typeof value === 'boolean'
      case 'number':
        return typeof value === 'number' && value >= accepts.min && value <= accepts.max
      case 'choice':
        return accepts.options.includes(value as string | number)
      case 'list':
        return Array.isArray(value) && value.every((v) => accepts.options.includes(v))
      case 'shortcut':
      case 'text':
        return typeof value === 'string'
    }
  })()
  return fits ? null : `it takes ${describeAccepts(accepts)}, not ${JSON.stringify(value)}`
}

/** Is anything saved under this key? */
const saved = (key: string) => useSettings().appValue<unknown>(key, undefined) !== undefined
const forget = (key: string) => useSettings().setAppValue(key, undefined)

/** A setting that preferences.ts already describes. */
function preference<T>(pref: Preference<T>, label: string, accepts: Accepts): CatalogSetting {
  return {
    key: pref.key,
    label,
    accepts,
    value: () => pref.get(),
    changed: () => !pref.isDefault(),
    set: (v) => pref.set(v as T),
    reset: () => pref.reset(),
  }
}

const flag = (pref: Preference<boolean>, label: string) => preference(pref, label, { kind: 'boolean' })
const number = (pref: NumberPreference, label: string) => preference(pref, label, { kind: 'number', min: pref.min, max: pref.max })
const choice = <T extends string | number>(pref: Preference<T>, label: string, options: { value: T }[]) =>
  preference(pref, label, { kind: 'choice', options: options.map((o) => o.value) })

const AMOUNT: Accepts = { kind: 'number', min: 0, max: MAX_TRANSLUCENCY }

/** Everything with a fixed key. Built afresh each time: the choices (themes, models) change. */
function fixedSettings(): CatalogSetting[] {
  const appearance = useAppearance()
  const chat = useChat()
  const rail = useRail()
  const plugins = usePlugins()
  return [
    {
      key: 'appearance.theme',
      label: 'Theme',
      accepts: { kind: 'choice', options: appearance.looks.map((t) => t.id) },
      value: () => appearance.selectedId,
      changed: () => saved('appearance.theme'),
      set: (v) => appearance.select(v as string),
      reset: () => appearance.select('system'),
    },
    {
      key: 'appearance.reduceEffects',
      label: 'Reduce effects, which turns blur off (null = not decided yet)',
      accepts: { kind: 'boolean' },
      value: () => appearance.reduceEffects,
      changed: () => saved('appearance.reduceEffects'),
      set: (v) => appearance.setReduceEffects(v as boolean),
      reset: () => forget('appearance.reduceEffects'),
    },
    {
      key: 'appearance.controlLabels',
      label: 'What tabs, toggles and card buttons with an icon show: icons, both (icon and name), or text',
      accepts: { kind: 'choice', options: ['icons', 'both', 'text'] },
      value: () => appearance.controlLabels,
      changed: () => saved('appearance.controlLabels'),
      set: (v) => appearance.setControlLabels(v as never),
      reset: () => forget('appearance.controlLabels'),
    },
    {
      key: 'appearance.groupStyle',
      label: 'How a group of panels is drawn: frame (a title strip with its name) or compact (only a border, leaving the panels the most room)',
      accepts: { kind: 'choice', options: ['frame', 'compact'] },
      value: () => appearance.groupStyle,
      changed: () => saved('appearance.groupStyle'),
      set: (v) => appearance.setGroupStyle(v as never),
      reset: () => forget('appearance.groupStyle'),
    },
    {
      key: 'appearance.backdrop',
      label: 'Show the desktop behind the window (null follows the theme)',
      accepts: { kind: 'choice', options: ['off', ...appearance.supported] },
      value: () => appearance.choices.backdrop ?? null,
      changed: () => appearance.choices.backdrop !== undefined,
      set: (v) => appearance.setBackdrop(v as never),
      reset: () => appearance.setBackdrop(undefined),
    },
    {
      key: 'appearance.translucency',
      label: 'How see-through all panels are (null follows the theme)',
      accepts: AMOUNT,
      value: () => appearance.choices.panels ?? null,
      changed: () => appearance.choices.panels !== undefined,
      set: (v) => appearance.setPanels(v as number),
      reset: () => appearance.setPanels(undefined),
    },
    {
      key: 'appearance.frameTranslucency',
      label: "How see-through the window's color behind the panels is (null follows the theme)",
      accepts: AMOUNT,
      value: () => appearance.choices.frame ?? null,
      changed: () => appearance.choices.frame !== undefined,
      set: (v) => appearance.setFrame(v as number),
      reset: () => appearance.setFrame(undefined),
    },
    flag(prefs.reopenFolder, 'Reopen the last folder at startup'),
    flag(prefs.checkForUpdates, 'Check GitHub at startup and every hour for a newer Tinkr, and say so (it installs nothing)'),
    flag(prefs.showWhatsNew, "After an update, show what's new"),
    {
      key: 'rail.collapsed',
      label: 'Hide the side bar',
      accepts: { kind: 'boolean' },
      value: () => rail.collapsed,
      changed: () => rail.collapsed,
      set: (v) => {
        if (rail.collapsed !== v) rail.toggleCollapsed()
      },
      reset: () => {
        if (rail.collapsed) rail.toggleCollapsed()
      },
    },
    {
      key: 'rail.pins',
      label: 'Panels pinned to the side bar, top to bottom',
      accepts: { kind: 'list', options: [...new Set([...plugins.panels.keys(), ...rail.pins])] },
      value: () => rail.pins,
      changed: () => saved('rail.pins'),
      set: (v) => useSettings().setAppValue('rail.pins', [...new Set(v as string[])]),
      reset: () => forget('rail.pins'),
    },
    {
      key: prefs.safeMode.key,
      label: `Safe mode: every plugin on disk off (also ${SAFE_MODE_KEYS})`,
      accepts: { kind: 'boolean' },
      // It can be on without being saved, after a crash loop.
      value: () => !!plugins.safeMode,
      changed: () => !!plugins.safeMode,
      set: (v) => setSafeMode(v as boolean),
      reset: () => setSafeMode(false),
    },
    {
      key: KEY_DEFAULT_MODE,
      label: 'The mode new chats start in',
      accepts: { kind: 'choice', options: CHAT_MODES.map((m) => m.value) },
      value: () => chat.defaultMode,
      changed: () => saved(KEY_DEFAULT_MODE),
      set: (v) => useSettings().setAppValue(KEY_DEFAULT_MODE, v),
      reset: () => forget(KEY_DEFAULT_MODE),
    },
    {
      key: KEY_DEFAULT_AGENT,
      label: 'The agent new chats start with',
      accepts: { kind: 'choice', options: [...AGENT_IDS] },
      value: () => chat.defaultAgent,
      changed: () => chat.defaultAgent !== 'claude',
      set: (v) => chat.setDefaultAgent(v as AgentId),
      reset: () => chat.setDefaultAgent('claude'),
    },
    preference(prefs.memoryOffFor, "Agents that don't get Tinkr's shared memory", { kind: 'list', options: AGENT_IDS }),
    preference(prefs.chatSearchOffFor, "Agents that can't search past chats", { kind: 'list', options: AGENT_IDS }),
    flag(prefs.memoryAutoSave, 'Agents save shared memories without being asked'),
    {
      key: 'chat.model',
      label: 'The model new chats start with',
      accepts: { kind: 'choice', options: [...new Set(['default', ...chat.models.map((m) => m.value)])] },
      value: () => chat.defaultModel,
      changed: () => chat.defaultModel !== 'default',
      set: (v) => chat.setDefaultModel(v as string),
      reset: () => chat.setDefaultModel('default'),
    },
    {
      key: 'chat.effort',
      label: "How much Claude thinks in new chats (null is the model's default)",
      accepts: { kind: 'choice', options: ['low', 'medium', 'high', 'xhigh', 'max'] },
      value: () => chat.defaultEffort,
      changed: () => chat.defaultEffort !== null,
      set: (v) => chat.setDefaultEffort(v as never),
      reset: () => chat.setDefaultEffort(null),
    },
    choice(prefs.openLinks, 'Where web links in the chat and terminal open', LINK_TARGETS),
    choice(prefs.browserSearch, "The Browser panel's search engine", SEARCH_ENGINES),
    choice(prefs.sendKey, 'Key that sends a message', SEND_KEYS),
    number(prefs.voiceLongestPhrase, 'Longest stretch of speech, in seconds, that dictation reads as one phrase before settling it and starting the next'),
    choice(prefs.voiceModel, 'The speech model dictation uses (a download of the model the first time it is used)', VOICE_MODEL_OPTIONS),
    choice(prefs.replyStyle, 'How agents lay out replies: compact (short text), balanced (cards where they help) or visual (structure, and a picture beside each item)', REPLY_STYLE_OPTIONS),
    choice(prefs.handOffAt, 'Hand a long Claude chat off to a new one by itself, once it holds this many tokens', HANDOFF_SIZE_OPTIONS),
    choice(prefs.flowCrossing, 'How a flow chart draws one line crossing another: break with ticks, round hop, square hop or plain crossing', FLOW_CROSSINGS),
    choice(prefs.replyCursor, 'The block cursor at the end of a reply being written', CURSOR_STYLES),
    choice(prefs.composerCursor, 'The cursor in the message box', CURSOR_STYLES),
    choice(prefs.subagentModel, "Model for Claude's sub-agents", SUBAGENT_MODEL_OPTIONS),
    choice(prefs.startCard, 'Layout of the card for starting chats (compact hides the instructions until asked)', START_CARD_LAYOUTS),
    number(prefs.chatFontSize, 'Chat text size'),
    number(prefs.chatWidth, 'Widest the chat messages and message box get, in pixels'),
    flag(prefs.showCost, 'Show cost estimates'),
    flag(prefs.pagedQuestions, "Show Claude's questions one at a time"),
    flag(prefs.progressDetail, "Show what Claude is doing step by step (the file or command in progress, its thinking, sub-agents, tool calls grouped)"),
    flag(prefs.autoPluginEdits, 'Let auto mode edit plugins without asking'),
    number(prefs.projectChats, "How many of a project's chats the Chats list shows before a Show more button (0 shows them all)"),
    number(prefs.chatDepth, 'How many levels of chats can be nested under a chat (1 to 5)'),
    number(prefs.autoCompactWindow, "Tokens at which Claude compacts a chat by itself, for every model and chat (0 is Claude Code's own size; at least 100000 otherwise)"),
    choice(prefs.openOnChange, 'Open the editor when Claude changes a file', OPEN_ON_CHANGE),
    choice(prefs.acceptChanges, "Keep Claude's file changes without the Accept all step (they are already on disk; this only skips the review list)", ACCEPT_CHANGES),
    number(prefs.editorFontSize, 'Editor font size'),
    preference(prefs.editorFont, 'Editor font family, such as Fira Code, monospace (empty leaves it to the theme)', { kind: 'text' }),
    choice(prefs.ligatures, 'Editor ligatures (=> drawn as one arrow): as the theme says, on, or off', LIGATURES),
    choice(prefs.indentSize, 'Editor indent', INDENT_SIZES),
    flag(prefs.wordWrap, 'Wrap long lines in the editor'),
    flag(prefs.bracketColors, 'Color brackets by how deeply they are nested'),
    preference(prefs.languages, 'Editor languages that are colored and completed (the others show as plain text)', { kind: 'list', options: LANGUAGES.map((l) => l.id) }),
    flag(prefs.minimap, 'Show a minimap: a small overview of the whole file on the right edge of the editor'),
    choice(prefs.minimapText, 'How the minimap draws text: colored code or plain blocks (faster in very large files)', MINIMAP_TEXTS),
    flag(prefs.autocomplete, 'Suggest words from the file, and the language\'s own words, while typing'),
    flag(prefs.languageServers, 'Run language servers (programs that read the project) for suggestions, hover text, errors and go to definition in the editor'),
    flag(prefs.diagnostics, 'Underline the errors and warnings that language servers report in the editor'),
    flag(prefs.offerServers, 'Offer to install a language server (C#, Python, Rust, Go) when you open a file of a language that has none'),
    preference(prefs.dismissedServerOffers, 'Languages whose language server offer was dismissed with the "Don not ask" button', { kind: 'list', options: ['csharp', 'python', 'rust', 'go'] }),
    flag(prefs.semanticHighlighting, "Color names by what a language server knows they are (standard-library globals, classes, functions) on top of the grammar's colors"),
    choice(prefs.openIn, 'Where a file opens in a split editor: in the side you are in, or in a new side beside it', OPEN_IN),
    flag(prefs.dimSide, 'Dim the side of a split editor that you are not in'),
    choice(prefs.markdownView, 'How Markdown files open in the editor: as text or as a preview', MARKDOWN_VIEWS),
    choice(prefs.reviewLayout, "How a file Claude changed is shown for review: inline (old lines above the new) or side by side", REVIEW_LAYOUTS),
    number(prefs.terminalFontSize, 'Terminal font size'),
    number(prefs.terminalScrollback, 'Terminal scrollback lines'),
    flag(prefs.cursorBlink, 'Blinking terminal cursor'),
    flag(prefs.soundEnabled, "Play sounds, Tinkr's and plugins'"),
    number(prefs.soundVolume, 'How loud sounds are, in percent'),
    flag(prefs.soundOnlyWhenAway, "No event sound while Tinkr is in front and what it's about is on screen"),
    ...panelPageSettings(),
    ...soundEventSettings(),
    flag(prefs.notifyEnabled, 'Desktop notifications when Claude finishes, hits an error or needs you'),
    flag(prefs.notifyOnlyWhenAway, "No desktop notification while Tinkr is the window in front (on Linux, while it is showing at all)"),
    ...Object.entries(BUILT_IN_EVENTS).map(([id, e]) => flag(notifyEventPref(id), `Desktop notification: "${e.title}"`)),
  ]
}

/** The settings the panels' pages are made of (panelSettings.ts). */
function panelPageSettings(): CatalogSetting[] {
  return Object.entries(PANEL_ROWS).flatMap(([page, rows]) =>
    rows.map((row) => {
      const label = `${page}: ${row.label}`
      switch (row.type) {
        case 'flag': {
          const { set } = row
          return set ? { ...flag(row.pref, label), set: (v: unknown) => set(v as boolean), reset: () => set(row.pref.fallback) } : flag(row.pref, label)
        }
        case 'number':
          return number(row.pref, label)
        case 'choice':
          return choice(row.pref, label, row.options)
        case 'text':
          return preference(row.pref, label, { kind: 'text' })
      }
    }),
  )
}

/** Each sound event's switch and chosen sound, plugins' events included. */
function soundEventSettings(): CatalogSetting[] {
  const sounds = useSounds()
  return sounds.events.flatMap((e) => {
    const { enabled, sound } = sounds.prefsFor(e.id)
    const name = e.from ? `"${e.title}" (${e.from})` : `"${e.title}"`
    // A choice whose plugin is off is still listed, since it's what is saved.
    const options = [...new Set([DEFAULT_SOUND, ...sounds.sounds.map((s) => s.id), sound.get()])]
    return [flag(enabled, `Play a sound: ${name}`), preference(sound, `The sound for ${name}`, { kind: 'choice', options })]
  })
}

/** One panel's own see-through amount. */
function panelAmount(panel: string): CatalogSetting {
  const appearance = useAppearance()
  return {
    key: `${PANEL_PREFIX}${panel}`,
    label: `How see-through the "${panel}" panel is`,
    accepts: AMOUNT,
    value: () => appearance.choices.panel[panel] ?? null,
    changed: () => appearance.choices.panel[panel] !== undefined,
    set: (v) => appearance.setPanel(panel, v as number),
    reset: () => appearance.setPanel(panel, undefined),
  }
}

/**
 * The skin a target is drawn with: an ordinary setting, so Claude's change_setting follows
 * the chat's permission mode (docs/design/skins-3.1.0.md D7). null follows the theme.
 */
function skinChoice(target: string): CatalogSetting {
  const appearance = useAppearance()
  const offered = () => skinRegistry.allSkins().filter((d) => d.target === target).map((d) => d.id)
  return {
    key: `${SKIN_PREFIX}${target}`,
    label: `Which skin draws ${target} ("default" is Tinkr's look; null follows the theme)`,
    accepts: { kind: 'choice', options: ['default', ...offered()] },
    value: () => appearance.skinChoices[target] ?? null,
    changed: () => appearance.skinChoices[target] !== undefined,
    set: (v) => {
      if (v !== 'default' && !offered().includes(v as string)) throw new Error(`no skin "${String(v)}" is offered for ${target}`)
      appearance.setSkin(target, v as string)
    },
    reset: () => appearance.setSkin(target, undefined),
  }
}

/** Targets worth listing: those with a skin besides Tinkr's, or a choice already made. */
function skinTargets(): string[] {
  const chosen = Object.keys(useAppearance().skinChoices)
  return [...new Set([...skinRegistry.allSkins().map((d) => d.target), ...chosen])].sort()
}

/** Names a key can end in, besides a single character and F1 to F24. */
const NAMED_KEYS = /^(enter|escape|tab|space|plus|backspace|delete|insert|home|end|pageup|pagedown|arrow(up|down|left|right)|f([1-9]|1[0-9]|2[0-4]))$/

/** A command's (or the editor's) keyboard shortcut. */
function shortcut(id: string, title: string): CatalogSetting {
  const keys = useKeybindings()
  const now = () => keys.shortcuts.find((s) => s.id === id)
  /** The Settings panel asks before taking a binding from something else; here it's refused. */
  function mustBeFree(binding: string) {
    const others = keys.usersOf(binding, id)
    if (!others.length) return
    const names = others.map((o) => `"${o.title}" (${SHORTCUT_PREFIX}${o.id})`).join(' and ')
    throw new Error(`${formatKeybinding(binding)} is used by ${names}. Tell the user, and if they want it moved, set that one to "none" first.`)
  }
  return {
    key: `${SHORTCUT_PREFIX}${id}`,
    label: title,
    accepts: { kind: 'shortcut' },
    value: () => {
      const binding = now()?.binding
      return binding ? formatKeybinding(binding) : 'none'
    },
    changed: () => !!now()?.custom,
    set(value) {
      const text = value as string
      if (text.toLowerCase() === 'none') return keys.assign(id, null)
      const why = bindingProblem(text)
      if (why) throw new Error(why)
      const binding = normalizeKeybinding(text)
      if (!NAMED_KEYS.test(binding.split('+').pop()!) && binding.split('+').pop()!.length !== 1) throw new Error(`"${text}" doesn't end in a key Tinkr knows`)
      if (binding === normalizeKeybinding(SAFE_MODE_KEYS)) throw new Error(`${SAFE_MODE_KEYS} is kept for safe mode`)
      mustBeFree(binding)
      keys.assign(id, binding)
    },
    reset() {
      const original = now()?.defaultBinding
      if (original) mustBeFree(original)
      keys.reset(id)
    },
  }
}

export const PANEL_PREFIX = 'appearance.panelTranslucency.'
export const SHORTCUT_PREFIX = 'keybindings.'
export const SKIN_PREFIX = 'appearance.skins.'

/** Every setting to list: single panels only where an amount was chosen. */
export function catalogSettings(): CatalogSetting[] {
  return [
    ...fixedSettings(),
    ...Object.keys(useAppearance().choices.panel).map(panelAmount),
    ...skinTargets().map(skinChoice),
    ...useKeybindings().shortcuts.map((s) => shortcut(s.id, s.title)),
  ]
}

/** The setting with exactly this key, or null. */
export function findSetting(key: string): CatalogSetting | null {
  if (key.startsWith(PANEL_PREFIX)) {
    const panel = key.slice(PANEL_PREFIX.length)
    // A panel whose plugin is off can still have its amount reset.
    const known = usePlugins().panels.has(panel) || Object.hasOwn(useAppearance().choices.panel, panel)
    return known ? panelAmount(panel) : null
  }
  if (key.startsWith(SKIN_PREFIX)) {
    const target = key.slice(SKIN_PREFIX.length)
    const known = !!skinRegistry.target(target) || /^card:(\*|[a-z][a-z0-9-]*)$/.test(target) || Object.hasOwn(useAppearance().skinChoices, target)
    return known ? skinChoice(target) : null
  }
  return catalogSettings().find((s) => s.key === key) ?? null
}
