// Asking and running a plugin's button, wherever it is drawn (ActionSlot.vue, and the
// message box's "…" menu when the buttons don't fit).
import { usePlugins, type ActionEntry } from '../stores/plugins'

/** A plugin's broken `isVisible` etc. must not break the bar: treat a throw as the default. */
export function checkAction(a: ActionEntry, fn: 'isActive' | 'isEnabled' | 'isVisible', fallback: boolean): boolean {
  try {
    return a.def[fn] ? !!a.def[fn]!() : fallback
  } catch {
    return fallback
  }
}

export async function runAction(a: ActionEntry) {
  try {
    await a.def.run()
  } catch (e) {
    usePlugins().addLog(a.plugin, 'error', `action "${a.key}" failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
  }
}
