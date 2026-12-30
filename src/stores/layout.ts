// Layout presets: the built-in "Agent" (chat-first, the default) and "Editor", plus any
// the user saves. Each preset remembers how it was last arranged, so rearranging
// "Agent" and switching away and back keeps the changes; "Reset layout" goes back to
// the preset's starting arrangement.
//
// Two things are on top of that. A chat can keep an arrangement of its own, which is laid
// out while it is on screen and put away when another chat is. And panels can float over
// the dock (layout/floats.ts), for one chat or for the whole window. Every show, hide and
// close comes through here, so the rest of the app needn't know where a panel is.
//
// Kept in layouts.json in the config folder (app/layoutFile.ts). localStorage is only
// the fallback for when plugins and settings on disk are off.

import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { ChatRecords, panelsInSaved, type ChatRef } from '../layout/chatRecords'
import { BUILT_IN_PANELS, BUILT_IN_PRESETS, type Axis, type BuiltInPresetId, type DockEdge, type DockHost, type PanelId, type SplitSide } from '../layout/dock'
import { DEFAULT_AREA, MIN_FLOAT, floatBox, newFloat, placeAt, readFloats, type Area, type Float, type FloatScope } from '../layout/floats'
import type { Box } from '../layout/geometry'
import type { Side } from '../layout/tree'
import { usePlugins } from './plugins'

export type { ChatRef, FloatScope }

/** Where a panel is: on a visible card, on a hidden one, or not in the layout. */
export type PanelState = 'open' | 'hidden' | 'closed'

/** A float that applies to the chat on screen. */
export type ActiveFloat = Float & { scope: FloatScope }

/** Why an arrangement was laid out: the user picked or reset a preset, or another chat is on screen. */
export type ApplyReason = 'preset' | 'chat'

export interface Preset {
  id: string
  name: string
  builtIn: boolean
  /** Added by a plugin (`api.layout.registerPreset`): can't be deleted from the menu. */
  fromPlugin?: string
}

/** Where `move` puts a panel: next to another one (or tabbed with it), or along an edge of the window. */
/** Where `move` puts a panel. `group` makes the two a group (or adds it to the group the other is in). */
export type MoveTarget = { beside: PanelId; side: Side | 'tab'; group?: boolean } | { edge: Side }

/** A preset the user saved: `base` is the arrangement at the time, for "Reset layout". */
interface CustomPreset {
  id: string
  name: string
  base: unknown
}

/** Where layouts are kept: layouts.json in the app, a Map-backed fake in tests. */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  /** Write anything still waiting (the window is closing). */
  flush?(): void
}

const KEY_ACTIVE = 'tinkr.layout.active'
const KEY_CUSTOM = 'tinkr.layout.custom'
const KEY_FLOATS = 'tinkr.layout.floats'
const keyState = (id: string) => `tinkr.layout.state.${id}`
/** Wait this long after the last change before saving (a drag fires many changes). */
const SAVE_DELAY_MS = 300
const CHAT = 'chat'

const isBuiltIn = (id: string): id is BuiltInPresetId => BUILT_IN_PRESETS.some((p) => p.id === id)
const sameChat = (a: ChatRef, b: ChatRef) => (a.sessionId || b.sessionId ? a.sessionId === b.sessionId : a.key === b.key)

function readJson<T>(store: KeyValueStore, key: string, fallback: T): T {
  try {
    const raw = store.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function defaultStore(): KeyValueStore {
  try {
    return localStorage
  } catch {
    const m = new Map<string, string>()
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
  }
}

export const useLayout = defineStore('layout', () => {
  let store: KeyValueStore = defaultStore()
  const host = shallowRef<DockHost | null>(null)
  const custom = ref<CustomPreset[]>(readJson<CustomPreset[]>(store, KEY_CUSTOM, []))
  /** The preset in use by every chat that has no layout of its own. */
  const sharedId = ref(store.getItem(KEY_ACTIVE) ?? 'agent')
  /** Which panels are on screen right now: visible and the active tab of their group. */
  const shown = reactive(Object.fromEntries(BUILT_IN_PANELS.map((id) => [id, false])) as Record<PanelId, boolean>)
  /** Which panels are in the layout in a visible group (maybe as a background tab). */
  const visible = reactive(Object.fromEntries(BUILT_IN_PANELS.map((id) => [id, false])) as Record<PanelId, boolean>)
  /** Which panels are in the layout at all, hidden or not, or floating. */
  const present = reactive<Record<PanelId, boolean>>({})
  /** No card of the dock is on screen (floating panels aside). */
  const nothingDocked = ref(false)
  /** True when the dock is laid out and nothing is on screen (the "Nothing open" message). */
  const empty = computed(() => !!host.value && nothingDocked.value)
  const appliedListeners = new Set<(reason: ApplyReason) => void>()
  let applying = false
  let saveTimer: ReturnType<typeof setTimeout> | undefined

  // --- What the chats keep ------------------------------------------------------
  let records = new ChatRecords(store)
  let windowFloats: Float[] = readFloats(readJson<unknown>(store, KEY_FLOATS, []))
  /** The chat on screen. */
  const chat = shallowRef<ChatRef>({ key: '', sessionId: null })
  /** Counts changes to the records and floats, which are plain objects. */
  const changes = ref(0)
  /** The chat whose own layout the dock is showing; null while it shows a preset's. */
  let loadedFor: ChatRef | null = null
  /** True while `forChat` arranges a chat that isn't on screen, on a dock that isn't either. */
  let ghosting = false
  /** The room floats have, as the page last measured it. */
  let windowArea: Area = DEFAULT_AREA
  let chatArea: Box | null = null

  const presets = computed<Preset[]>(() => [
    ...BUILT_IN_PRESETS.map((p) => ({ id: p.id, name: p.name, builtIn: true })),
    ...usePlugins().presets.map((p) => ({ id: p.id, name: p.name, builtIn: false, fromPlugin: p.plugin })),
    ...custom.value.map((p) => ({ id: p.id, name: p.name, builtIn: false })),
  ])
  const ownLayout = () => records.get(chat.value)?.layout
  /** The chat on screen keeps a layout of its own. */
  const hasOwnLayout = computed(() => (changes.value, !!ownLayout()))
  const activeId = computed(() => (changes.value, ownLayout()?.preset ?? sharedId.value))
  const active = computed(() => presets.value.find((p) => p.id === activeId.value) ?? presets.value[0])
  const knownPreset = (id: string) => (presets.value.some((p) => p.id === id) ? id : 'agent')

  /** The floats of the chat on screen and of the window, for panels that are registered. */
  const floats = computed<ActiveFloat[]>(() => {
    changes.value
    const own = records.get(chat.value)?.floats ?? []
    const panels = usePlugins().panels
    return [
      ...own.map((f) => ({ ...f, scope: 'chat' as const })),
      ...windowFloats.filter((f) => !own.some((o) => o.panel === f.panel)).map((f) => ({ ...f, scope: 'window' as const })),
    ].filter((f) => panels.has(f.panel))
  })
  const floatOf = (id: PanelId) => floats.value.find((f) => f.panel === id)

  /** Use another store: the layouts file at startup, a fake in tests. Call before `attach`. */
  function useStorage(s: KeyValueStore) {
    store = s
    custom.value = readJson<CustomPreset[]>(store, KEY_CUSTOM, [])
    sharedId.value = store.getItem(KEY_ACTIVE) ?? 'agent'
    records = new ChatRecords(store)
    windowFloats = readFloats(readJson<unknown>(store, KEY_FLOATS, []))
    changes.value++
  }

  function refreshShown() {
    // Arranging a chat that isn't on screen must not change what the page says is showing.
    if (ghosting) return
    const registry = usePlugins()
    const h = host.value
    const inLayout = new Set(h?.panelIds() ?? [])
    const floating = new Map(floats.value.map((f) => [f.panel, f]))
    const chatOnScreen = h?.isOnScreen(CHAT) ?? false
    // Ids seen before are included, so a panel that's gone doesn't stay marked as on screen.
    const ids = new Set<PanelId>([...BUILT_IN_PANELS, ...registry.panels.keys(), ...inLayout, ...floating.keys(), ...Object.keys(visible)])
    for (const id of ids) {
      const f = floating.get(id)
      const up = !!f && !f.hidden && (f.scope === 'window' || chatOnScreen)
      present[id] = !!f || inLayout.has(id)
      // A rolled up float is there, but its panel isn't showing.
      shown[id] = f ? up && !f.collapsed : (h?.isShown(id) ?? false)
      visible[id] = f ? up : (h?.isVisible(id) ?? false)
      // Panels hear about their own visibility (the plugin API's `ctx.visible`).
      registry.setPanelVisible(id, shown[id])
    }
    nothingDocked.value = !!h && ![...inLayout].some((id) => h.isVisible(id))
  }

  /** The floating panels aren't drawn on their cards. */
  function syncFloats() {
    host.value?.setAway(floats.value.map((f) => f.panel))
    refreshShown()
  }
  // Also when a floating panel's plugin is loaded or unloaded.
  watch(() => floats.value.map((f) => f.panel).join('\n'), syncFloats)

  function saveNow() {
    clearTimeout(saveTimer)
    saveTimer = undefined
    if (!host.value || applying || ghosting) return
    try {
      const state = host.value.snapshot()
      if (loadedFor) records.update(loadedFor, (r) => (r.layout = { preset: r.layout?.preset ?? sharedId.value, state }))
      else store.setItem(keyState(sharedId.value), JSON.stringify(state))
    } catch {
      /* not persisted */
    }
  }

  /** Write a save that's still waiting for its delay (when the window closes). Nothing pending, nothing written. */
  function flush() {
    if (saveTimer !== undefined) saveNow()
    store.flush?.()
  }

  function onDockChange() {
    if (applying) return
    refreshShown()
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveNow, SAVE_DELAY_MS)
  }

  /** The preset's starting arrangement. */
  function applyBase(id: string, h: DockHost = host.value!) {
    const c = custom.value.find((p) => p.id === id) ?? usePlugins().presets.find((p) => p.id === id)
    const base = c && ('base' in c ? c.base : c.layout)
    if (c && h.restore(base)) return h.setHomeRules('agent')
    h.build(isBuiltIn(id) ? id : 'agent')
  }

  /**
   * Lay out what the chat on screen should see: its own arrangement if it keeps one, else
   * the shared preset's remembered one. `fresh` goes back to the preset's base.
   */
  function apply(reason: ApplyReason, { fresh = false } = {}) {
    const h = host.value
    if (!h) return
    clearTimeout(saveTimer)
    saveTimer = undefined
    const own = ownLayout()
    applying = true
    try {
      const id = knownPreset(own?.preset ?? sharedId.value)
      const states = fresh ? [] : [...(own ? [own.state] : []), readJson<unknown>(store, keyState(id), null)]
      if (states.some((s) => !!s && h.restore(s))) h.setHomeRules(isBuiltIn(id) ? id : 'agent')
      else applyBase(id)
      loadedFor = own ? chat.value : null
      h.setAway(floats.value.map((f) => f.panel))
    } finally {
      applying = false
    }
    refreshShown()
    // The chat stays in view: switching chats is how the user got here.
    if (reason === 'chat' && !h.isVisible(CHAT) && usePlugins().panels.has(CHAT)) {
      h.show(CHAT, { activate: false })
      refreshShown()
    }
    saveNow()
    // A copy of a panel that nothing holds any more is nobody's: end it.
    if (reason === 'preset' && !loadedFor) {
      const registry = usePlugins()
      for (const panel of [...registry.panels.values()]) if (panel.base && !held(panel.id)) registry.removeInstance(panel.id)
    }
    // Let the app re-apply what the layout can't know: e.g. hide the editor if no file is open.
    for (const l of appliedListeners) l(reason)
    refreshShown()
  }

  /**
   * Is the panel in this arrangement, floating, or kept by a chat or another arrangement
   * that isn't on screen? False means closing it really did away with it.
   */
  function held(id: PanelId): boolean {
    changes.value
    if (present[id]) return true
    if (windowFloats.some((f) => f.panel === id)) return true
    // The shared arrangement, while a chat's own is on screen.
    if (loadedFor && panelsInSaved(readJson<unknown>(store, keyState(sharedId.value), null)).has(id)) return true
    const onScreen = loadedFor ? records.get(loadedFor)?.layout : undefined
    // The layout on screen is what `present` already says.
    return records.all().some((r) => !!r.floats?.some((f) => f.panel === id) || (r.layout !== onScreen && panelsInSaved(r.layout?.state).has(id)))
  }

  /** Connect the dock (once it exists) and lay out what the chat on screen should see. */
  function attach(h: DockHost) {
    host.value = h
    if (!presets.value.some((p) => p.id === sharedId.value)) sharedId.value = 'agent'
    h.onChange(onDockChange)
    // A plugin that's unloaded for good takes its panel out of the layout.
    usePlugins().onPanelRemoved((id) => {
      h.close(id)
      refreshShown()
    })
    apply('preset')
  }

  function switchTo(id: string) {
    if (!presets.value.some((p) => p.id === id) || id === activeId.value) return
    saveNow() // keep the current arrangement
    if (loadedFor) {
      // The chat takes the preset as it was last arranged, and the others are left alone.
      records.update(loadedFor, (r) => (r.layout = { preset: id, state: null }))
      changes.value++
    } else {
      sharedId.value = id
      store.setItem(KEY_ACTIVE, id)
    }
    apply('preset')
  }

  /** Back to the active preset's starting arrangement. */
  function reset() {
    apply('preset', { fresh: true })
  }

  function persistCustom() {
    store.setItem(KEY_CUSTOM, JSON.stringify(custom.value))
  }

  /** Save the current arrangement as a new preset, and switch to it. Returns its id. */
  function saveAs(name: string): string | null {
    const h = host.value
    const trimmed = name.trim()
    if (!h || !trimmed) return null
    saveNow()
    const id = `custom-${Date.now().toString(36)}`
    const base = h.snapshot()
    custom.value = [...custom.value, { id, name: trimmed, base }]
    persistCustom()
    store.setItem(keyState(id), JSON.stringify(base))
    if (loadedFor) {
      records.update(loadedFor, (r) => (r.layout = { preset: id, state: base }))
      changes.value++
    } else {
      sharedId.value = id
      store.setItem(KEY_ACTIVE, id)
    }
    h.setHomeRules('agent')
    return id
  }

  /** Delete a saved preset (built-ins and plugins' presets can't be). Deleting the active one switches to Agent. */
  function remove(id: string) {
    if (isBuiltIn(id) || !custom.value.some((p) => p.id === id)) return
    if (id === activeId.value) switchTo('agent')
    if (id === sharedId.value) {
      sharedId.value = 'agent'
      store.setItem(KEY_ACTIVE, 'agent')
    }
    custom.value = custom.value.filter((p) => p.id !== id)
    persistCustom()
    store.removeItem(keyState(id))
  }

  /** The current arrangement as JSON (for "copy layout as JSON" / plugin presets). */
  const snapshot = () => host.value?.snapshot() ?? null

  /** The preset for Ctrl+Alt+<n> (1-based, in menu order). */
  const presetForKey = (n: number) => presets.value[n - 1]?.id ?? null

  // --- Chats --------------------------------------------------------------------

  /** Another chat is on screen (or the one there got its session id). */
  function setChat(next: ChatRef) {
    const was = chat.value
    if (was.key === next.key && was.sessionId === next.sessionId) return
    // The same chat, now saved: nothing moves.
    if (was.key === next.key && !was.sessionId && next.sessionId) return chatStarted(next.key, next.sessionId)
    if (saveTimer !== undefined) saveNow() // into the arrangement being left
    chat.value = { ...next }
    changes.value++
    if (loadedFor || ownLayout()) apply('chat')
    else syncFloats()
  }

  const chatRestarting = (sessionId: string, key: string) => records.restarting(sessionId, key)

  /** A new chat got its session id: what it had waiting is saved under it. */
  function chatStarted(key: string, sessionId: string) {
    records.started(key, sessionId)
    if (chat.value.key === key && !chat.value.sessionId) chat.value = { key, sessionId }
    if (loadedFor?.key === key && !loadedFor.sessionId) loadedFor = { key, sessionId }
    changes.value++
  }

  /** A fork (or a rewind to the start) looks like the chat it came from. */
  function chatCopied(from: ChatRef, to: ChatRef) {
    if (saveTimer !== undefined) saveNow()
    records.copy(from, to)
    changes.value++
  }

  function chatForgotten(sessionId: string) {
    records.forget(sessionId)
    changes.value++
  }

  /**
   * Give a chat a layout of its own (starting as what is on screen), or have it use the
   * shared one again. `target` is the chat on screen unless said.
   */
  function setOwnLayout(on: boolean, target: ChatRef = chat.value) {
    if (on === !!records.get(target)?.layout) return
    if (!sameChat(target, chat.value)) {
      records.update(target, (r) => (r.layout = on ? { preset: sharedId.value, state: null } : undefined))
      changes.value++
      return
    }
    const h = host.value
    if (!h) return
    saveNow()
    records.update(target, (r) => (r.layout = on ? { preset: sharedId.value, state: h.snapshot() } : undefined))
    changes.value++
    if (on) loadedFor = chat.value
    else {
      loadedFor = null
      apply('chat')
    }
  }

  /** Is this the chat on screen? */
  const isOnScreen = (target: ChatRef) => sameChat(target, chat.value)

  /**
   * The other chats that keep something of their own: a layout, or panels floating in them. For
   * an agent to find a chat whose panels need fixing (`list_panels`); the chat on screen isn't one.
   */
  function recordedChats(): { ref: ChatRef; layout: boolean; panels: PanelId[]; floats: PanelId[] }[] {
    changes.value
    return records
      .entries()
      .filter(({ ref }) => !sameChat(ref, chat.value))
      .map(({ ref, record }) => ({ ref, layout: !!record.layout, panels: record.layout ? [...panelsInSaved(record.layout.state)] : [], floats: (record.floats ?? []).map((f) => f.panel) }))
  }

  /** The floats a chat keeps of its own (not the window's). */
  const chatFloats = (target: ChatRef): Float[] => records.get(target)?.floats ?? []

  /** Does the chat keep an arrangement of its own? */
  const hasLayoutOf = (target: ChatRef) => (changes.value, !!records.get(target)?.layout)

  /** The chat uses another preset, starting from how that was last arranged. Only for a chat with its own layout that isn't on screen. */
  function setChatPreset(target: ChatRef, id: string): boolean {
    if (isOnScreen(target) || !records.get(target)?.layout || !presets.value.some((p) => p.id === id)) return false
    records.update(target, (r) => (r.layout = { preset: id, state: null }))
    changes.value++
    return true
  }

  /**
   * Run `fn` against what `target` sees, which is the chat on screen's arrangement (live)
   * or, for a chat that isn't on screen, its own: laid out on a dock that isn't on screen,
   * so nothing the user is looking at moves. A change is saved to the chat's own layout
   * (a chat without one is only read: give it one first with `setOwnLayout`). The shared
   * layout and the window's floats are never changed this way.
   */
  function forChat<T>(target: ChatRef, fn: () => T): T {
    const live = host.value
    if (!live || isOnScreen(target)) return fn()
    const own = records.get(target)?.layout
    const ghost = live.spawn()
    const was = { host: live, chat: chat.value, loaded: loadedFor }
    ghosting = true
    host.value = ghost
    chat.value = target
    loadedFor = own ? target : null
    try {
      const id = knownPreset(own?.preset ?? sharedId.value)
      const states = [own?.state, readJson<unknown>(store, keyState(id), null)]
      if (states.some((s) => !!s && ghost.restore(s))) ghost.setHomeRules(isBuiltIn(id) ? id : 'agent')
      else applyBase(id, ghost)
      ghost.setAway(floats.value.map((f) => f.panel))
      const result = fn()
      // Whatever `fn` did to the arrangement is the chat's now.
      if (records.get(target)?.layout) records.update(target, (r) => (r.layout = { preset: r.layout!.preset, state: ghost.snapshot() }))
      return result
    } finally {
      ghosting = false
      host.value = was.host
      chat.value = was.chat
      loadedFor = was.loaded
      changes.value++
      refreshShown()
    }
  }

  /**
   * Run `fn` against the shared arrangement (what every chat without a layout of its own
   * shows) while the chat on screen keeps its own: laid out on a dock that isn't on screen,
   * then saved as the shared one, so the chat on screen doesn't move. A chat with no layout
   * of its own is showing the shared arrangement already, and `fn` just runs. `save: false`
   * only reads it.
   */
  function forShared<T>(fn: () => T, { save = true } = {}): T {
    const live = host.value
    if (!live || ghosting || !loadedFor) return fn()
    const ghost = live.spawn()
    const was = { host: live, loaded: loadedFor }
    ghosting = true
    host.value = ghost
    loadedFor = null
    const id = knownPreset(sharedId.value)
    try {
      const state = readJson<unknown>(store, keyState(id), null)
      if (state && ghost.restore(state)) ghost.setHomeRules(isBuiltIn(id) ? id : 'agent')
      else applyBase(id, ghost)
      ghost.setAway(windowFloats.map((f) => f.panel))
      const result = fn()
      if (save) store.setItem(keyState(id), JSON.stringify(ghost.snapshot()))
      return result
    } finally {
      ghosting = false
      host.value = was.host
      loadedFor = was.loaded
      changes.value++
      refreshShown()
    }
  }

  /**
   * Where a panel lives for the chat on screen: "shared" (in the layout every chat has, or
   * floating over every chat) or "chat" (only here: in this chat's own layout, or floating
   * in this chat). A panel that isn't open has no scope.
   */
  function scopeOf(id: PanelId): 'shared' | 'chat' | null {
    const f = floatOf(id)
    if (f) return f.scope === 'window' ? 'shared' : 'chat'
    if (!host.value?.panelIds().includes(id)) return null
    if (!loadedFor) return 'shared'
    return forShared(() => host.value!.panelIds().includes(id), { save: false }) ? 'shared' : 'chat'
  }

  /**
   * Make a panel this chat's own: other chats don't have it. A docked one goes into this chat's
   * layout (made now, as a copy of what is on screen, if it had none) and out of the shared one;
   * a floating one floats in this chat. False if there is no such panel, or it is the chat.
   */
  function keepInChat(id: PanelId): boolean {
    if (id === CHAT || !usePlugins().panels.has(id)) return false
    const f = floatOf(id)
    if (f) return f.scope === 'chat' || float(id, 'chat')
    if (!host.value?.panelIds().includes(id)) return false
    setOwnLayout(true)
    forShared(() => host.value!.close(id))
    refreshShown()
    return true
  }

  /**
   * Make a panel every chat's: a docked one is added to the shared layout (it stays where it
   * is here), a floating one floats over every chat. False if there is no such panel.
   */
  function shareWithEveryChat(id: PanelId): boolean {
    if (id === CHAT || !usePlugins().panels.has(id)) return false
    const f = floatOf(id)
    if (f) return f.scope === 'window' || float(id, 'window')
    if (!host.value?.panelIds().includes(id)) return false
    if (!loadedFor) return true // the shared layout is what is on screen
    forShared(() => host.value!.show(id, { activate: false }))
    refreshShown()
    return true
  }

  // --- Floating panels ----------------------------------------------------------

  /** The page says how big the window's area is, and where in it the chat's conversation is. */
  function setAreas(whole: Area, conversation: Box | null) {
    windowArea = whole
    if (conversation) chatArea = conversation
  }
  const areaOf = (scope: FloatScope): Area => (scope === 'window' ? windowArea : (chatArea ?? DEFAULT_AREA))
  /** Where a scope's area starts within the window's. */
  const originOf = (scope: FloatScope) => (scope === 'chat' && chatArea ? chatArea : { x: 0, y: 0 })

  const nextZ = () => Math.max(0, ...windowFloats.map((f) => f.z), ...records.all().flatMap((r) => r.floats?.map((f) => f.z) ?? [])) + 1

  function saveWindowFloats(next: Float[]) {
    windowFloats = next
    if (next.length) store.setItem(KEY_FLOATS, JSON.stringify(next))
    else store.removeItem(KEY_FLOATS)
  }

  /** Take a panel's float out of a chat's record and, with `alsoWindow`, off the window. */
  function removeFloat(id: PanelId, target: ChatRef, alsoWindow: boolean) {
    records.update(target, (r) => (r.floats = r.floats?.filter((f) => f.panel !== id)))
    if (alsoWindow && windowFloats.some((f) => f.panel === id)) saveWindowFloats(windowFloats.filter((f) => f.panel !== id))
  }

  /** Change the float that applies now. */
  function editFloat(id: PanelId, patch: Partial<Float>) {
    const f = floatOf(id)
    if (!f) return
    const edit = (list: Float[]) =>
      list.map((entry) => {
        if (entry.panel !== id) return entry
        const next = { ...entry, ...patch }
        if (!next.hidden) delete next.hidden
        if (!next.collapsed) delete next.collapsed
        return next
      })
    if (f.scope === 'window') saveWindowFloats(edit(windowFloats))
    else records.update(chat.value, (r) => (r.floats = edit(r.floats ?? [])))
    changes.value++
    refreshShown()
  }

  /**
   * Float a panel: over one chat (`options.chat`, by default the one on screen) or over
   * the whole window. A panel already floating moves, staying where it is on screen if it
   * can. The chat itself can't float. False if there's no such panel.
   */
  function float(id: PanelId, scope: FloatScope = 'chat', options: { chat?: ChatRef; width?: number; height?: number } = {}): boolean {
    if (id === CHAT || !usePlugins().panels.has(id)) return false
    const target = options.chat ?? chat.value
    const onScreen = sameChat(target, chat.value)
    const inChat = records.get(target)?.floats?.find((f) => f.panel === id)
    const existing = inChat ?? windowFloats.find((f) => f.panel === id)
    const was: FloatScope = inChat ? 'chat' : 'window'
    const size = {
      ...(options.width ? { width: Math.max(MIN_FLOAT.width, options.width) } : {}),
      ...(options.height ? { height: Math.max(MIN_FLOAT.height, options.height) } : {}),
    }
    const z = nextZ()
    let next: Float
    if (existing && was === scope) next = { ...existing, ...size, z }
    else if (existing) {
      const box = floatBox(existing, areaOf(was))
      const moved = { ...box, x: box.x + originOf(was).x - originOf(scope).x, y: box.y + originOf(was).y - originOf(scope).y }
      next = { ...existing, ...placeAt(moved, areaOf(scope), { width: existing.width, height: existing.height }), ...size, z }
    } else {
      const others = scope === 'window' ? windowFloats.length : (records.get(target)?.floats?.length ?? 0)
      next = newFloat(id, areaOf(scope), others, z, size)
    }
    delete next.hidden
    delete next.collapsed
    // Floating into a chat that isn't on screen leaves the window's float where it is.
    removeFloat(id, target, scope === 'window' || onScreen)
    if (scope === 'window') {
      removeFloat(id, chat.value, false)
      saveWindowFloats([...windowFloats, next])
    } else records.update(target, (r) => (r.floats = [...(r.floats ?? []), next]))
    changes.value++
    syncFloats()
    if (scope === 'chat' && onScreen) {
      host.value?.show(CHAT)
      refreshShown()
    }
    return true
  }

  /** Put a floating panel back in the dock: where it was, or where it would first open. */
  function dock(id: PanelId) {
    if (!floatOf(id)) return
    removeFloat(id, chat.value, true)
    changes.value++
    syncFloats()
    host.value?.show(id)
    refreshShown()
  }

  /**
   * Close a floating panel. A chat's own float just goes (the panel is where the shared
   * layout has it again); the window's, or one over a chat with its own layout, is closed.
   */
  function closeFloat(id: PanelId) {
    const f = floatOf(id)
    if (!f) return
    const own = !!loadedFor
    removeFloat(id, chat.value, true)
    changes.value++
    syncFloats()
    if ((f.scope === 'window' || own) && host.value?.panelIds().includes(id)) host.value.close(id)
    refreshShown()
    if (!held(id)) usePlugins().removeInstance(id)
  }

  function raise(id: PanelId) {
    const f = floatOf(id)
    if (f && floats.value.some((o) => o.panel !== id && o.z >= f.z)) editFloat(id, { z: nextZ() })
  }
  const toggleCollapsed = (id: PanelId) => editFloat(id, { collapsed: !floatOf(id)?.collapsed })

  /** The user dragged or resized a float to `box`, in its own area. */
  function placeFloat(id: PanelId, box: Box) {
    const f = floatOf(id)
    if (f) editFloat(id, placeAt(box, areaOf(f.scope), { width: box.width, height: f.collapsed ? f.height : box.height }))
  }

  // --- Panels -------------------------------------------------------------------

  function show(id: PanelId, options?: { activate?: boolean }) {
    const f = floatOf(id)
    if (!f) {
      host.value?.show(id, options)
      return refreshShown()
    }
    if (options?.activate === false) {
      if (f.hidden) editFloat(id, { hidden: false })
      return
    }
    editFloat(id, { hidden: false, collapsed: false })
    raise(id)
    // A chat's float is only seen with its chat.
    if (f.scope === 'chat') {
      host.value?.show(CHAT)
      refreshShown()
    }
  }
  function hide(id: PanelId) {
    if (floatOf(id)) return editFloat(id, { hidden: true })
    host.value?.hide(id)
    refreshShown()
  }
  /** Show it (as the active tab) unless it's already showing; then hide it. */
  function toggle(id: PanelId) {
    if (floatOf(id) ? shown[id] : host.value?.isShown(id)) hide(id)
    else show(id)
  }
  /** Put panels away without hiding others that share their card (see `DockHost.retract`). */
  function retract(...ids: PanelId[]) {
    for (const id of ids) if (floatOf(id) && visible[id]) hide(id)
    host.value?.retract(ids.filter((id) => !floatOf(id)))
    refreshShown()
  }
  /** Hide a panel that has nothing to show, or that its shortcut hid (see `DockHost.putAway`). */
  function putAway(id: PanelId) {
    if (floatOf(id)) {
      if (shown[id]) hide(id)
      return
    }
    host.value?.putAway(id)
    refreshShown()
  }
  function close(id: PanelId) {
    if (floatOf(id)) return closeFloat(id)
    host.value?.close(id)
    refreshShown()
    // A copy of a panel is only there while something holds it: closing it ends it.
    if (!held(id)) usePlugins().removeInstance(id)
    refreshShown()
  }
  function split(id: PanelId, side: SplitSide) {
    host.value?.split(id, side)
    refreshShown()
  }
  function toEdge(id: PanelId, edge: DockEdge) {
    host.value?.toEdge(id, edge)
    refreshShown()
  }
  function toggleKeepSize(id: PanelId) {
    host.value?.toggleKeepSize(id)
  }
  // Groups: cards that are moved, sized and hidden as one. Floating panels can't be in one.
  /** Group the card `id` is on with the card `other` is on (see `DockHost.groupWith`). */
  function groupWith(id: PanelId, other: PanelId, side?: Side): boolean {
    if (floatOf(id) || floatOf(other)) return false
    const grouped = host.value?.groupWith(id, other, side) ?? false
    refreshShown()
    return grouped
  }
  /** Take the card `id` is on out of its group (see `DockHost.leaveGroup`). */
  function leaveGroup(id: PanelId): boolean {
    const left = host.value?.leaveGroup(id) ?? false
    refreshShown()
    return left
  }
  /** The group whose name is being typed (asked for from a menu; the group's header shows the box). */
  const renamingGroup = ref<string | null>(null)
  function ungroup(groupId: string) {
    host.value?.ungroup(groupId)
  }
  function renameGroup(groupId: string, name: string) {
    host.value?.renameGroup(groupId, name)
  }
  function hideGroup(groupId: string) {
    host.value?.hideGroup(groupId)
    refreshShown()
  }
  /** Close every panel in a group; each remembers where it was. */
  function closeGroup(groupId: string) {
    for (const id of host.value?.view().groups.find((g) => g.id === groupId)?.panels ?? []) close(id)
  }
  function toggleKeepGroup(groupId: string) {
    host.value?.toggleKeepGroup(groupId)
  }
  const groupOfPanel = (id: PanelId) => host.value?.groupOfPanel(id) ?? null
  function toggleFullScreen(id: PanelId) {
    host.value?.toggleFullScreen(id)
    refreshShown()
  }
  /** The cards as they are now; null before the dock exists. */
  const view = () => host.value?.view() ?? null
  /** Resize a panel's card (see `DockHost.resizePanel`), or the panel itself if it floats. */
  function resize(id: PanelId, axis: Axis, length: number): number | null {
    const f = floatOf(id)
    if (!f) return host.value?.resizePanel(id, length, axis) ?? null
    editFloat(id, { [axis]: Math.max(MIN_FLOAT[axis], Math.round(length)) })
    return floatBox(floatOf(id)!, areaOf(f.scope))[axis]
  }
  /** Move a panel that's in the layout, as dragging its tab does. False if nothing changed. */
  function move(id: PanelId, target: MoveTarget): boolean {
    const h = host.value
    if (!h || ('beside' in target && floatOf(target.beside))) return false
    // A floating panel is docked first, then moved.
    const wasFloating = !!floatOf(id)
    if (wasFloating) dock(id)
    let moved: boolean
    if ('edge' in target) moved = h.drop({ panel: id }, { to: 'edge', side: target.edge })
    else {
      const card = h.view().cards.find((c) => c.tabs.includes(target.beside))
      if (!card) return wasFloating
      if (target.side === 'tab') moved = h.drop({ panel: id }, { to: 'tab', card: card.id })
      else moved = h.drop({ panel: id }, { to: target.group ? 'group' : 'beside', card: card.id, side: target.side })
    }
    refreshShown()
    return moved || wasFloating
  }
  /**
   * The panel the user means by "this one": `focused` (the panel the keyboard is in) if
   * it's on screen, else the front panel of the card last worked in.
   */
  function current(focused?: PanelId): PanelId | null {
    if (focused && visible[focused]) return focused
    return host.value?.activePanel() ?? null
  }
  function state(id: PanelId): PanelState {
    if (ghosting) {
      const f = floatOf(id)
      if (f) return f.hidden ? 'hidden' : 'open'
      return host.value!.isVisible(id) ? 'open' : host.value!.panelIds().includes(id) ? 'hidden' : 'closed'
    }
    return visible[id] ? 'open' : present[id] ? 'hidden' : 'closed'
  }

  /** Called after an arrangement is laid out (see `apply`). */
  function onApplied(listener: (reason: ApplyReason) => void) {
    appliedListeners.add(listener)
    return () => appliedListeners.delete(listener)
  }

  return {
    presets, active, activeId, shown, visible, empty,
    useStorage, attach, switchTo, reset, saveAs, remove, presetForKey, snapshot, show, hide, toggle, retract, putAway, close, split, toEdge, toggleKeepSize, groupWith, leaveGroup, renamingGroup, ungroup, renameGroup, hideGroup, closeGroup, toggleKeepGroup, groupOfPanel, toggleFullScreen, view, resize, move, current, state,
    chatRef: chat, floats, floatOf, float, dock, closeFloat, raise, toggleCollapsed, placeFloat, setAreas,
    hasOwnLayout, setOwnLayout, isOnScreen, chatFloats, hasLayoutOf, recordedChats, setChatPreset, forChat, forShared, scopeOf, keepInChat, shareWithEveryChat, setChat, chatStarted, chatRestarting, chatCopied, chatForgotten, held,
    onApplied, saveNow, flush,
  }
})
