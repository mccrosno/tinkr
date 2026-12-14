// The window's one component kit, and how it learns about plugins (for Console lines and
// for explaining why a component is missing).

import { usePlugins } from '../stores/plugins'
import type { ComponentInfo } from '../plugins/api'
import { useNotifications } from '../stores/notifications'
import { declaredComponents } from './declared'
import { Kit } from './runtime'
import { skinRegistry } from './skin/registry'
import './skin/targets'

const STATE_WORDS: Record<string, string> = {
  disabled: 'is turned off',
  error: 'failed to load',
  blocked: "can't start (a plugin it needs isn't running)",
  paused: 'is paused by safe mode',
  'awaiting-approval': 'is waiting for your approval',
  loading: 'is still loading',
  active: 'is running but hasn\'t registered it',
}

/** The plugins that say, in plugin.json, that they provide `id`. */
function declaring(id: string) {
  return usePlugins().plugins.filter((p) => declaredComponents(p.manifest).ids.includes(id))
}

export const kit = new Kit({
  log(plugin, level, message) {
    try {
      usePlugins().addLog(plugin, level, message)
    } catch {
      // Pinia isn't up yet (very early): the browser console line from warnOnce is enough.
    }
  },
  explain(id) {
    const providers = declaring(id)
    if (!providers.length) return 'no plugin provides it'
    return providers.map((p) => `plugin "${p.name}" ${STATE_WORDS[p.state] ?? p.state}`).join('; ')
  },
})

// Tinkr's own controls ask for `tk-*` components while the window draws, before the built-in plugin that registers
// them has run (bootPlugins, which ends the hold). They fill in on their own, so no warning until then.
kit.beginStartUp('tinkr')

// Skins write to the Console under whoever offers them, and tell the user when one is dropped.
skinRegistry.env = {
  log(provider, level, message) {
    try {
      usePlugins().addLog(provider, level, message)
    } catch {
      console.warn(`[${provider}] ${message}`)
    }
  },
  notify(text) {
    try {
      useNotifications().show({ level: 'warn', text })
    } catch {
      // Pinia isn't up yet: the Console line says it.
    }
  },
}

// A target's skin changed (a theme, the user, a fallback): draw its instances again.
skinRegistry.onDidChange((targets) => {
  for (const binding of [...kit.bindings]) if (targets.has(binding.id)) binding.mount()
})

/**
 * Everything the library knows: registered components, plus those plugins declare in
 * `contributes.components` that aren't loaded (marked `off`, so tools can say what to turn on).
 */
export function listComponents(): ComponentInfo[] {
  const loaded = kit.registry.infos()
  const have = new Set(loaded.map((c) => c.id))
  const off: ComponentInfo[] = []
  for (const p of usePlugins().plugins) {
    // Checked: plugin.json is written by hand, and a bad list mustn't break the panel or the tool.
    for (const id of declaredComponents(p.manifest).ids) {
      if (have.has(id)) continue
      have.add(id)
      off.push({
        id,
        version: '',
        provider: p.name,
        status: 'off',
        kind: 'element',
        docs: `Provided by plugin "${p.name}", which ${STATE_WORDS[p.state] ?? p.state}.`,
        display: 'contents',
        props: {},
        events: [],
        parts: {},
        tokens: {},
        example: null,
        extends: null,
      })
    }
  }
  return [...loaded, ...off].sort((a, b) => (a.provider === 'tk' ? 0 : 1) - (b.provider === 'tk' ? 0 : 1) || a.id.localeCompare(b.id))
}
