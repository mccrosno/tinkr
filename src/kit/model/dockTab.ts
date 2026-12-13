// tk-dock-tab's headless part: one panel's tab in a card header, and the button that closes
// the panel. Choosing and dragging a tab belong to the dock (DockLayout.vue), which listens on
// the tab itself; this keeps only the attributes, and the close button's own press. It draws
// nothing; src/kit/skin/targets/dockTab.ts is Tinkr's skin for it. Contract `tk-dock-tab@1`.

import { onIconsChange } from '../icons'
import { makeBundle, sameAttrs, type Bundle, type IconRef } from './bundle'
import type { ModelContext, ModelInstance } from './context'
import { iconRef } from './items'

export interface DockTabVM {
  /**
   * Needs something focusable: role=tab, tabindex=0, aria-selected, data-tk-state "active" on the
   * front tab, data-tk-panel and the tab part. The dock listens for presses and keys on it.
   */
  readonly tab: Bundle
  /**
   * Needs a <button>: aria-label, title (the hint), tabindex=-1 and the close part; click closes.
   * A press on it neither picks nor drags the tab.
   */
  readonly close: Bundle
  readonly title: string
  /** An optional icon before the title. */
  readonly icon: IconRef | null
  readonly active: boolean
  readonly panel: string
}

/** The bundle keys. */
export const DOCK_TAB_KEY = 'tab'
export const DOCK_TAB_CLOSE = 'close'

export function dockTabModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<DockTabVM> {
  let props = initial
  let vm: DockTabVM

  const panel = () => String(props.panel ?? '')

  function build(prev: DockTabVM | undefined): DockTabVM {
    const title = props.title ? String(props.title) : panel()
    const active = props.active === true
    const tab = makeBundle(DOCK_TAB_KEY, {
      role: 'tab',
      tabindex: '0',
      'aria-selected': String(active),
      'data-tk-part': 'tab',
      'data-tk-panel': panel() || null,
      'data-tk-state': active ? 'active' : null,
    }, {}, { needs: 'focusable' })
    const close = makeBundle(DOCK_TAB_CLOSE, {
      tabindex: '-1',
      'aria-label': props.closeLabel ? String(props.closeLabel) : `Close ${title}`,
      title: props.closeHint ? String(props.closeHint) : 'Close panel',
      'data-tk-part': 'component.tk-dock-tab.close',
    }, {
      // The press isn't picking or dragging the tab: stop it here, before the tab's own listeners.
      pointerdown(e) {
        e.stopPropagation()
        e.preventDefault()
      },
      click(e) {
        e.stopPropagation()
        ctx.emit('close', panel())
      },
    }, { needs: 'button' })
    const icon = iconRef(props.icon)
    const keepTab = prev && sameAttrs(prev.tab, tab) ? prev.tab : tab
    const keepClose = prev && sameAttrs(prev.close, close) ? prev.close : close
    const keepIcon = prev?.icon && icon && prev.icon.d === icon.d && prev.icon.name === icon.name ? prev.icon : icon
    if (prev && prev.tab === keepTab && prev.close === keepClose && prev.icon === keepIcon && prev.title === title && prev.active === active && prev.panel === panel()) return prev
    return Object.freeze({ tab: keepTab, close: keepClose, title, icon: keepIcon, active, panel: panel() })
  }

  function refresh() {
    const next = build(vm)
    if (next === vm) return
    vm = next
    ctx.changed()
  }

  vm = build(undefined)

  const stopIcons = onIconsChange(refresh)
  ctx.signal.addEventListener('abort', stopIcons, { once: true })

  return {
    get vm() {
      return vm
    },
    update(next) {
      props = next
      refresh()
    },
  }
}
