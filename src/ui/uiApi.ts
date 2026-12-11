// `api.ui` and `api.app` for one plugin, on top of the window's `UiHost`. host.ts adds
// the permission check and removes everything when the plugin is unloaded.

import { watch } from 'vue'
import type { AppApi, Disposable, Modification, Overlay, PointerHold, Rect, Tour, UiApi, Viewer } from '../plugins/api'
import { checkMode, checkSwatches, checkSwatchGroup } from '../app/colorExtras'
import { useChat } from '../stores/chat'
import { useColorExtras } from '../stores/colorExtras'
import { useTour, type RunningTour } from '../stores/tour'
import { usePlugins } from '../stores/plugins'
import { checkTourSteps } from '../tour/check'
import { useUiSlots } from '../stores/uiSlots'
import { imageItem, useViewer, type ShownViewer } from '../stores/viewer'
import { onToolRun } from '../plugins/agentChats'
import { detached } from '../plugins/detached'
import { composerHub } from './composerState'
import { uiHost, type Callbacks } from './overlays'

/** What host.ts lends: tracking for unloading, and the plugin's callback wrappers. */
export interface PluginScope extends Callbacks {
  plugin: string
  /** Run `make` and remember its result for unloading; after unloading, give `late` instead. */
  track<T extends Disposable>(make: () => T, late: T): T
  /** `overlay.confinePointer`: the permission check and the hold are the host's. */
  confinePointer(origin: () => { x: number; y: number } | null, rect: Rect): PointerHold | null
}

const nothing: Disposable = { dispose: () => {} }
const noModification: Modification = { set: () => {}, dispose: () => {} }
/** What `showViewer` gives a plugin that has already been unloaded. */
const noViewer: Viewer = { close: () => {}, onDidClose: () => nothing, dispose: () => {} }

/** What `showTour` gives a plugin that has already been unloaded. */
const noTour: Tour = { end: () => {}, onDidEnd: () => nothing, dispose: () => {} }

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
    confinePointer: () => null,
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
      if (!made) return noOverlay()
      const overlay = made
      // Where the overlay is in the window, while it's on screen.
      const origin = () => {
        if (!overlay.el.isConnected || !overlay.visible) return null
        const { x, y } = overlay.el.getBoundingClientRect()
        return { x, y }
      }
      overlay.confinePointer = (rect) => scope.confinePointer(origin, rect)
      return overlay
    },
    modify: (target, styles) => scope.track(() => uiHost().modify(scope.plugin, target, styles, scope), noModification),
    showViewer(options) {
      if (!options || typeof options.mount !== 'function') throw new Error('showViewer needs { mount(el) }.')
      const viewer = useViewer()
      const closeListeners = new Set<() => void>()
      let shown: ShownViewer | null = null
      const handle: Viewer = {
        close: () => void (shown && viewer.current === shown && viewer.close()),
        onDidClose(listener) {
          const tell = scope.guard('a viewer onDidClose listener', listener)
          closeListeners.add(tell)
          return { dispose: () => void closeListeners.delete(tell) }
        },
        dispose: () => handle.close(),
      }
      return scope.track(() => {
        shown = viewer.open({
          title: typeof options.title === 'string' && options.title ? options.title : 'Viewer',
          ...(typeof options.note === 'string' && options.note ? { note: options.note } : {}),
          owner: scope.plugin,
          size: options.size === 'fit' ? 'fit' : 'fill',
          mount(el) {
            let tidy: unknown
            scope.guard('a viewer mount function', () => {
              tidy = options.mount(el, handle)
            })()
            return typeof tidy === 'function' ? scope.guard('a viewer cleanup', tidy as () => void) : undefined
          },
          onClose: () => closeListeners.forEach((tell) => tell()),
        })
        return handle
      }, noViewer)
    },
    composer: () => composerHub.state(),
    onDidChangeComposer(listener) {
      const tell = scope.guard('a ui.onDidChangeComposer listener', listener)
      return scope.track(() => ({ dispose: composerHub.subscribe(tell) }), nothing)
    },
    showTour(options) {
      const steps = checkTourSteps(options?.steps, (what, fn) => scope.guard(what, fn))
      const store = useTour()
      const endListeners = new Set<() => void>()
      let mine: RunningTour | null = null
      const handle: Tour = {
        end: () => void (mine && store.running === mine && store.end()),
        onDidEnd(listener) {
          const tell = scope.guard('a tour onDidEnd listener', listener)
          endListeners.add(tell)
          return { dispose: () => void endListeners.delete(tell) }
        },
        dispose: () => handle.end(),
      }
      return scope.track(() => {
        mine = {
          steps,
          source: usePlugins().record(scope.plugin)?.manifest?.displayName ?? scope.plugin,
          onEnd: () => endListeners.forEach((tell) => tell()),
        }
        store.start(mine)
        return handle
      }, noTour)
    },
    showImage(image) {
      const item = imageItem(image, scope.plugin) // throws for a source that isn't allowed
      const viewer = useViewer()
      return scope.track(() => {
        const shown = viewer.open(item)
        const handle: Viewer = {
          close: () => void (viewer.current === shown && viewer.close()),
          onDidClose: () => nothing,
          dispose: () => handle.close(),
        }
        return handle
      }, noViewer)
    },
    registerColorSwatches(group) {
      const checked = checkSwatchGroup(group) // throws for what isn't a color
      let made: ReturnType<ReturnType<typeof useColorExtras>['addSwatches']> | undefined
      scope.track(() => (made = useColorExtras().addSwatches({ ...checked, plugin: scope.plugin })), nothing)
      return {
        set: (colors) => made?.set(checkSwatches(colors)),
        dispose: () => made?.dispose(),
      }
    },
    registerColorMode(mode) {
      checkMode(mode)
      return scope.track(
        () =>
          useColorExtras().addMode({
            key: `${scope.plugin}.${mode.id}`,
            plugin: scope.plugin,
            title: mode.title,
            mount(el, picker) {
              let cleanup: unknown
              scope.guard('a color mode', () => {
                cleanup = mode.mount(el, {
                  ...picker,
                  onDidChange: (listener) => picker.onDidChange(scope.guard('a color mode listener', listener)),
                })
              })()
              return () => {
                if (typeof cleanup === 'function') scope.guard('a color mode cleanup', cleanup as () => void)()
                el.replaceChildren()
              }
            },
          }),
        nothing,
      )
    },
    mount: (slot, mount) =>
      scope.track(
        () =>
          useUiSlots().add(scope.plugin, slot, (el, context) => {
            let cleanup: unknown
            scope.guard('a ui.mount function', () => {
              cleanup = mount(el, context)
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
  const listen = (subscribe: () => () => void) => scope.track(() => ({ dispose: detached(subscribe) }), nothing)
  const activity = () => {
    const chat = useChat()
    const tool = chat.activityTool
    const { id: chatId, agent } = chat.currentChat()
    return { kind: chat.activityKind, ...(tool === undefined ? {} : { tool }), chatId, agent }
  }
  /** Which chat and turn an event is about. */
  const about = (turnId: string) => ({ ...useChat().turnChat(turnId), turnId })
  return {
    activity,
    chat: () => useChat().currentChat(),
    onDidChangeChat(listener) {
      const tell = scope.guard('an app.onDidChangeChat listener', listener)
      const chat = useChat()
      // A string, so only a real change is told.
      return listen(() => watch(() => JSON.stringify(chat.currentChat()), () => tell(chat.currentChat())))
    },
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
          if (e.type !== 'turnFinished') return
          const from = about(e.turnId)
          // A new chat's session id arrives with the event.
          tell({ ...from, sessionId: e.sessionId ?? from.sessionId ?? null, outcome: e.outcome, onScreen: useChat().isTurnOnScreen(e.turnId) })
        }),
      )
    },
    onDidNeedAttention(listener) {
      const tell = scope.guard('an app.onDidNeedAttention listener', listener)
      return listen(() =>
        useChat().onAgentEvent((e) => {
          if (e.type !== 'permissionRequest') return
          // Only the kind: what's being asked is part of the conversation.
          const kind = e.questions ? 'question' : e.plan ? 'plan' : 'permission'
          tell({ ...about(e.turnId), kind, onScreen: useChat().isTurnOnScreen(e.turnId) })
        }),
      )
    },
    onDidRunTool(listener) {
      const tell = scope.guard('an app.onDidRunTool listener', listener)
      // The name only: the line saying what it was given is `agent.onDidRunTool`.
      return listen(() => onToolRun(({ summary: _, ...run }) => tell(run)))
    },
    onDidSendMessage(listener) {
      const tell = scope.guard('an app.onDidSendMessage listener', listener)
      return listen(() => useChat().onSent(tell))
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
