// A part of the window drawn by a skin (docs/design/skins-3.1.0.md §1.5): give it the target
// and the view-model, and fill its ports with Teleports from the default slot:
//
//   <SkinnedView target="view:titlebar" :vm="vm" v-slot="{ ports }">
//     <Teleport :to="ports.run"><RunMenu /></Teleport>
//   </SkinnedView>
//
// The ports exist before the slot renders (plain `div.tk-port`, display: contents), and the
// skin places them; they move only when the skin is drawn again, never on a patch, so what
// Vue keeps in them stays put. A render function, not an SFC, so tests mount it directly.

import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue'
import { createBinder } from '../kit/model/bundle'
import { hostSkin, type SkinHost } from '../kit/skin/host'
import { skinRegistry } from '../kit/skin/registry'
import '../kit/skin/targets'

export default defineComponent({
  name: 'SkinnedView',
  props: {
    target: { type: String, required: true },
    vm: { type: Object as PropType<object>, required: true },
    /** This instance's own skin request (rule 4). */
    skin: { type: String, default: null },
  },
  /** The skin was drawn (or drawn again after a change of skin): what the owner finds in it is new. */
  emits: ['drawn'],
  setup(props, { slots, expose, emit }) {
    const contract = skinRegistry.target(props.target)?.contract
    const ports: Record<string, HTMLElement> = {}
    for (const name of [...(contract?.ports ?? []), ...(contract?.optionalPorts ?? [])]) {
      const port = document.createElement('div')
      port.className = 'tk-port'
      port.setAttribute('data-tk-port', name)
      ports[name] = port
    }
    const box = ref<HTMLElement>()
    let host: SkinHost | null = null
    let abort: AbortController | null = null

    function draw() {
      abort?.abort()
      abort = new AbortController()
      const binder = createBinder()
      host = hostSkin({ registry: skinRegistry, target: props.target, vm: () => props.vm, binder, at: box.value, instance: props.skin, ports, signal: abort.signal, scoped: true })
      box.value!.replaceChildren(host.el)
      emit('drawn', host)
    }

    onMounted(draw)
    watch(() => props.vm, () => host?.patch())
    const stop = skinRegistry.onDidChange((targets) => targets.has(props.target) && box.value && draw())
    onBeforeUnmount(() => {
      stop()
      abort?.abort()
    })
    expose({ host: () => host })

    return () => [h('div', { ref: box, class: 'tk-skinned-view', 'data-tk-view': props.target, style: 'display: contents' }), slots.default?.({ ports })]
  },
})
