// `api.components` for one plugin. What it registers goes through the plugin's own
// tracking (so unloading removes it); what it creates is disposed when it unloads.

import type { AttachHandle, ComponentDefinition, ComponentHandle, ComponentsApi, Disposable } from '../plugins/api'
import { h, svg } from './h'
import { kit, listComponents } from './index'
import { isVersion } from '../plugins/version'

interface Hooks {
  name: string
  builtIn: boolean
  /** The plugin's `register`: runs `make` and undoes it on unload (nothing after unload). */
  register(make: () => Disposable): Disposable
  /** The plugin's `listen`: a subscription that ends on unload. */
  listen(subscribe: () => () => void): Disposable
  isDisposed(): boolean
  warnLate(): void
}

function dead(id: string): ComponentHandle {
  const el = document.createElement('span')
  return { id, el, state: 'missing', update() {}, props: () => ({}), slot: () => document.createElement('div'), dispose() {} }
}

export function createComponentsApi(hooks: Hooks): { api: ComponentsApi; disposeLive(): void } {
  const live = new Set<{ dispose(): void }>()
  const checkVersion = (minVersion: unknown) => {
    if (minVersion !== undefined && (typeof minVersion !== 'string' || !isVersion(minVersion))) throw new Error(`minVersion should look like "1.0.0", not ${JSON.stringify(minVersion)}`)
  }

  const api: ComponentsApi = {
    register(def: ComponentDefinition) {
      return hooks.register(() => kit.register(hooks.name, hooks.builtIn, def))
    },
    create(id, props, options) {
      checkVersion(options?.minVersion)
      if (hooks.isDisposed()) {
        hooks.warnLate()
        return dead(id)
      }
      const handle = kit.create(id, props, hooks.name, options)
      const entry = { dispose: () => handle.dispose() }
      live.add(entry)
      return {
        id,
        el: handle.el,
        get state() {
          return handle.state
        },
        update: (patch) => handle.update(patch),
        props: () => handle.props(),
        slot: (name) => handle.slot(name),
        dispose() {
          live.delete(entry)
          handle.dispose()
        },
      }
    },
    attach(id, root, props, options) {
      checkVersion(options?.minVersion)
      if (hooks.isDisposed()) {
        hooks.warnLate()
        return { id, state: 'missing', update() {}, dispose() {} } as AttachHandle
      }
      const handle = kit.attach(id, root, props, hooks.name, options)
      const entry = { dispose: () => handle.dispose() }
      live.add(entry)
      return {
        id,
        get state() {
          return handle.state
        },
        update: (patch) => handle.update(patch),
        dispose() {
          live.delete(entry)
          handle.dispose()
        },
      }
    },
    has: (id, minVersion) => {
      checkVersion(minVersion)
      return kit.registry.has(id, minVersion)
    },
    list: () => listComponents(),
    onDidChange: (listener) =>
      hooks.listen(() => {
        const sub = kit.registry.onDidChange(() => {
          try {
            listener()
          } catch (e) {
            kit.log(hooks.name, 'error', `a components.onDidChange listener failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
          }
        })
        return () => sub.dispose()
      }),
    h: h as unknown as ComponentsApi['h'],
    svg,
  }
  return {
    api,
    disposeLive() {
      for (const entry of [...live]) entry.dispose()
      live.clear()
    },
  }
}
