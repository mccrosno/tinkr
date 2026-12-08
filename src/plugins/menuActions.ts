// Plugins' actions for a menu about one thing (a commit, a branch, the page in the
// browser): `api.actions.register` with that menu's slot. `run` is given the thing.

import type { MenuItem } from '../components/ContextMenu.vue'
import { usePlugins, type ActionEntry } from '../stores/plugins'
import type { ActionSlot, ActionTarget } from './api'

export function slotItems(slot: ActionSlot, target: ActionTarget): MenuItem[] {
  const plugins = usePlugins()
  // A plugin's broken check must not break the menu.
  const check = (a: ActionEntry, fn: 'isEnabled' | 'isVisible') => {
    try {
      return a.def[fn] ? !!a.def[fn]!() : true
    } catch {
      return false
    }
  }
  return plugins
    .actionsIn(slot)
    .filter((a) => check(a, 'isVisible'))
    .map((a, i) => ({
      label: a.def.title,
      title: a.def.tooltip,
      action: a.key,
      separator: i === 0,
      disabled: !check(a, 'isEnabled'),
      run: () =>
        void Promise.resolve()
          .then(() => a.def.run(undefined, target))
          .catch((e) => plugins.addLog(a.plugin, 'error', `action "${a.key}" failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)),
    }))
}
