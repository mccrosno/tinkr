// Plugins' actions for a menu about one thing (a commit, a branch, the page in the
// browser, a file, a message): `api.actions.register` with that menu's slot. `isVisible`
// and `run` are given the thing.

import type { MenuItem } from '../components/ContextMenu.vue'
import { usePlugins, type ActionEntry } from '../stores/plugins'
import type { ActionSlot, ActionTarget } from './api'

export function slotItems(slot: ActionSlot, target: ActionTarget): MenuItem[] {
  const plugins = usePlugins()
  // A plugin's broken check must not break the menu.
  const check = (fn: () => unknown) => {
    try {
      return !!fn()
    } catch {
      return false
    }
  }
  const enabled = (a: ActionEntry) => check(() => (a.def.isEnabled ? a.def.isEnabled() : true))
  return plugins
    .actionsIn(slot)
    // A copy of the target each time, so one plugin can't change what the next one sees.
    .filter((a) => check(() => (a.def.isVisible ? a.def.isVisible({ ...target }) : true)))
    .map((a, i) => ({
      label: a.def.title,
      title: a.def.tooltip,
      action: a.key,
      separator: i === 0,
      disabled: !enabled(a),
      run: () =>
        void Promise.resolve()
          .then(() => a.def.run(undefined, { ...target }))
          .catch((e) => plugins.addLog(a.plugin, 'error', `action "${a.key}" failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)),
    }))
}

/**
 * For a place with no menu of its own: plugins' items alone (no divider on top). Empty
 * means there's no menu to show, and the right-click is left to the webview.
 */
export function pluginOnlyItems(slot: ActionSlot, target: ActionTarget): MenuItem[] {
  return slotItems(slot, target).map((item, i) => (i ? item : { ...item, separator: false }))
}
