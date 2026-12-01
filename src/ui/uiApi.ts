// `api.ui` and `api.app` for one plugin, on top of the window's `UiHost`. host.ts adds
// the permission check and removes everything when the plugin is unloaded.

import { watch } from 'vue'
import type { AppApi, Disposable, Modification, Overlay, UiApi } from '../plugins/api'
import { useChat } from '../stores/chat'
import { useUiSlots } from '../stores/uiSlots'
import { uiHost, type Callbacks } from './overlays'

/** What host.ts lends: tracking for unloading, and the plugin's callback wrappers. */
export interface PluginScope extends Callbacks {
  plugin: string
  /** Run `make` and remember its result for unloading; after unloading, give `late` instead. */
  track<T extends Disposable>(make: () => T, late: T): T
}

const nothing: Disposable = { dispose: () => {} }
const noModification: Modification = { set: () => {}, dispose: () => {} }

/** What `overlay()` gives a plugin that's already been unloaded: an overlay that's nowhere. */
function noOverlay(): Overlay {
  return {
    el: document.createElement('div'),
    width: 0,
    height: 0,
    visible: false,
    rect: () => null,
    rects: () => [],
    textRects: () => [],
    pointer: () => null,
    canvas: () => document.createElement('canvas').getContext('2d')!,
    onDidChange: () => nothing,
    onFrame: () => nothing,
    grab: () => null,
    dispose: () => {},
  }
}

export function createUiApi(scope: PluginScope): UiApi {
  return {
    findAll: (target) => uiHost().findAll(target),
    watch: (target, fn) => scope.track(() => uiHost().watch(target, fn, scope), nothing),
    overlay(options = {}) {
      let made: Overlay | undefined
      scope.track(() => (made = uiHost().overlay(scope.plugin, options, scope)), nothing)
      return made ?? noOverlay()
    },
    modify: (target, styles) => scope.track(() => uiHost().modify(scope.plugin, target, styles, scope), noModification),
    mount: (slot, mount) =>
      scope.track(
        () =>
          useUiSlots().add(scope.plugin, slot, (el) => {
            let cleanup: unknown
            scope.guard('a ui.mount function', () => {
              cleanup = mount(el)
            })()
            return () => {
              if (typeof cleanup === 'function') scope.guard('a ui.mount cleanup', cleanup as () => void)()
              el.replaceChildren()
            }
          }),
        nothing,
      ),
  }
}

const motionQuery = () => matchMedia('(prefers-reduced-motion: reduce)')

export function createAppApi(scope: PluginScope): AppApi {
  const listen = (subscribe: () => () => void) => scope.track(() => ({ dispose: subscribe() }), nothing)
  const activity = () => {
    const chat = useChat()
    const tool = chat.activityTool
    return { kind: chat.activityKind, ...(tool === undefined ? {} : { tool }) }
  }
  return {
    activity,
    onDidChangeActivity(listener) {
      const tell = scope.guard('an app.onDidChangeActivity listener', listener)
      const chat = useChat()
      // A string, so a new message of the same kind isn't a change.
      return listen(() => watch(() => `${chat.activityKind} ${chat.activityTool ?? ''}`, () => tell(activity())))
    },
    onDidFinishTurn(listener) {
      const tell = scope.guard('an app.onDidFinishTurn listener', listener)
      return listen(() =>
        useChat().onAgentEvent((e) => {
          if (e.type === 'turnFinished') tell({ outcome: e.outcome })
        }),
      )
    },
    reducedMotion: () => motionQuery().matches,
    onDidChangeReducedMotion(listener) {
      const tell = scope.guard('an app.onDidChangeReducedMotion listener', listener)
      return listen(() => {
        const query = motionQuery()
        const changed = () => tell(query.matches)
        query.addEventListener('change', changed)
        return () => query.removeEventListener('change', changed)
      })
    },
  }
}
