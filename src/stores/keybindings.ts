// Which key does what. Every command has a default binding (or none) from whoever
// registered it; the user's own choices are kept in settings.json under "keybindings",
// as { "<command id>": "Ctrl+Shift+N" } or null for "no shortcut". Only differences
// from the defaults are stored, so a default that changes later still reaches the user.

import { defineStore } from 'pinia'
import { computed } from 'vue'
import { formatKeybinding, keybindingOf, normalizeKeybinding, type KeyEvent } from '../app/keys'
import { usePlugins } from './plugins'
import { useSettings } from './settings'

const KEY = 'keybindings'

/**
 * Shortcuts that only work while the editor has the keyboard. They aren't commands
 * (they act on the editor's selection); EditorPane.vue runs them.
 */
export const EDITOR_SHORTCUTS = [
  { id: 'editor.save', title: 'Editor: save the file', keybinding: 'ctrl+s' },
  { id: 'editor.askClaude', title: 'Editor: ask Claude about the selection', keybinding: 'ctrl+l' },
  { id: 'editor.requestChanges', title: 'Editor: request changes to the selection', keybinding: 'ctrl+shift+l' },
] as const

export type EditorShortcutId = (typeof EDITOR_SHORTCUTS)[number]['id']

export interface Shortcut {
  id: string
  title: string
  /** The plugin that registered it ("core" and other built-ins included). */
  plugin: string
  /** "editor" = only while the editor has the keyboard. */
  where: 'app' | 'editor'
  defaultBinding: string | null
  /** What's in effect, normalized ("ctrl+shift+p"); null = no shortcut. */
  binding: string | null
  /** The user chose it (it differs from the default). */
  custom: boolean
}

export const useKeybindings = defineStore('keybindings', () => {
  const plugins = usePlugins()
  const settings = useSettings()

  /** The user's choices, normalized. settings.json can be edited by hand, so check it. */
  const overrides = computed(() => {
    const saved = settings.appValue<unknown>(KEY, {})
    const out = new Map<string, string | null>()
    if (!saved || typeof saved !== 'object') return out
    for (const [id, binding] of Object.entries(saved)) {
      if (binding === null) out.set(id, null)
      else if (typeof binding === 'string' && binding.trim()) out.set(id, normalizeKeybinding(binding))
    }
    return out
  })

  /** Everything that can have a shortcut. Hidden commands without a default need arguments, so they're left out. */
  const shortcuts = computed<Shortcut[]>(() => {
    const make = (id: string, title: string, plugin: string, where: Shortcut['where'], def: string | null): Shortcut => {
      const custom = overrides.value.has(id)
      return { id, title, plugin, where, defaultBinding: def, binding: custom ? overrides.value.get(id)! : def, custom }
    }
    return [
      ...[...plugins.commands.values()]
        .filter((c) => !c.hidden || c.keybinding)
        .map((c) => make(c.id, c.title, c.plugin, 'app', c.keybinding ?? null)),
      ...EDITOR_SHORTCUTS.map((s) => make(s.id, s.title, 'editor', 'editor', s.keybinding)),
    ]
  })
  const byId = computed(() => new Map(shortcuts.value.map((s) => [s.id, s])))

  /** The shortcut as shown to the user ("Ctrl+N"), or "" if there is none. */
  function label(id: string) {
    const binding = byId.value.get(id)?.binding
    return binding ? formatKeybinding(binding) : ''
  }

  /** A tooltip with the shortcut after it, if there is one: "New chat (Ctrl+N)". */
  function hint(text: string, id: string) {
    const key = label(id)
    return key ? `${text} (${key})` : text
  }

  /** What a key press runs. If two share a binding, the one the user picked wins. */
  function match(e: KeyEvent, where: Shortcut['where']) {
    const pressed = keybindingOf(e)
    const found = shortcuts.value.filter((s) => s.where === where && s.binding === pressed)
    return found.find((s) => s.custom) ?? found[0] ?? null
  }

  /** The command bound to a key event, if any. */
  function commandForKey(e: KeyEvent) {
    const s = match(e, 'app')
    return s ? (plugins.commands.get(s.id) ?? null) : null
  }

  const editorShortcutForKey = (e: KeyEvent) => (match(e, 'editor')?.id ?? null) as EditorShortcutId | null

  /** Everything else using a binding (to warn before taking it, and to show clashes). */
  function usersOf(binding: string, except: string) {
    const normal = normalizeKeybinding(binding)
    return shortcuts.value.filter((s) => s.id !== except && s.binding === normal)
  }

  /** Give `id` a binding (null = none). Whatever else had that binding loses it. */
  function assign(id: string, binding: string | null) {
    const normal = binding === null ? null : normalizeKeybinding(binding)
    // Read before writing: `usersOf` looks at the current choices.
    const losers = normal === null ? [] : usersOf(normal, id)
    // Start from what's saved, so choices for plugins that are off are kept.
    const saved: Record<string, string | null> = {}
    for (const [key, value] of overrides.value) saved[key] = value === null ? null : formatKeybinding(value)
    const put = (target: string, value: string | null) => {
      if (value === (byId.value.get(target)?.defaultBinding ?? null)) delete saved[target]
      else saved[target] = value === null ? null : formatKeybinding(value)
    }
    for (const other of losers) put(other.id, null)
    put(id, normal)
    settings.setAppValue(KEY, Object.keys(saved).length ? saved : undefined)
  }

  /** Back to the default binding, taking it back from whatever has it now. */
  function reset(id: string) {
    assign(id, byId.value.get(id)?.defaultBinding ?? null)
  }

  function resetAll() {
    settings.setAppValue(KEY, undefined)
  }

  const changed = computed(() => overrides.value.size > 0)

  return { shortcuts, changed, label, hint, commandForKey, editorShortcutForKey, usersOf, assign, reset, resetAll }
})
