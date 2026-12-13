// A small, inert picture of one skin drawing its target's example view-model, for Appearance's
// "Skins" (docs/design/skins-3.1.0.md §7.1 step 6, §9). It draws with a registry of its own,
// holding only that target and that skin, so a preview never changes the window, counts no
// failure, and isn't turned off by Appearance being an escape hatch. A skin that fails its
// checks shows Tinkr's look, and `data-tk-skin-fallback` says which check.
// A render function, not an SFC, so tests mount it directly.

import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createBinder } from '../kit/model/bundle'
import { hostSkin, type SkinHost } from '../kit/skin/host'
import { DEFAULT_SKIN, SkinRegistry, skinRegistry } from '../kit/skin/registry'
import '../kit/skin/targets'

export default defineComponent({
  name: 'SkinPreview',
  props: {
    target: { type: String, required: true },
    /** The skin to show ("default" for Tinkr's). */
    skin: { type: String, required: true },
  },
  emits: ['problem'],
  setup(props, { emit, expose }) {
    const box = ref<HTMLElement>()
    let abort: AbortController | null = null
    let host: SkinHost | null = null

    function draw() {
      abort?.abort()
      abort = new AbortController()
      const target = skinRegistry.target(props.target)
      if (!target || !box.value) return
      const own = new SkinRegistry({ log: () => {}, notify: () => {} })
      own.addTarget(target)
      const def = props.skin === DEFAULT_SKIN ? null : skinRegistry.skin(props.target, props.skin)
      if (def) own.register(def)
      const c = target.contract
      const ports: Record<string, HTMLElement> = {}
      for (const name of [...(c.ports ?? []), ...(c.optionalPorts ?? [])]) {
        const port = document.createElement('div')
        port.className = 'tk-port'
        port.setAttribute('data-tk-port', name)
        ports[name] = port
      }
      try {
        host = hostSkin({ registry: own, target: props.target, vm: () => c.example, binder: createBinder(), ports, instance: def?.id ?? null, signal: abort.signal, scoped: true, offPage: true, frame: () => () => {} })
        box.value.replaceChildren(host.el)
        emit('problem', host.fallback?.message ?? null)
      } catch (e) {
        box.value.replaceChildren()
        emit('problem', e instanceof Error ? e.message : String(e))
      }
    }

    onMounted(draw)
    watch(() => [props.target, props.skin], draw)
    // The skin was offered again (a theme reloaded, a plugin changed it).
    const stop = skinRegistry.onDidChange((targets) => targets.has(props.target) && draw())
    onBeforeUnmount(() => {
      stop()
      abort?.abort()
    })
    expose({ host: () => host })
    // `inert`: a preview shows, it doesn't do anything.
    return () => h('div', { ref: box, class: 'tk-skin-preview', inert: true, 'data-testid': 'skin-preview', 'data-tk-view': props.target })
  },
})
