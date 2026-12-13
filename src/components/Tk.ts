// <Tk>: any kit component in a Vue view, so Tinkr's own views use the same controls as
// plugins and cards (and later the same skins). docs/design/skins-3.1.0.md §6.1.
//
//   <Tk name="segmented" v-model="appearance.controlLabels" :options="CHOICES" label="Controls show" />
//   <Tk name="section" title="Recent runs" collapsible><template #body>…</template></Tk>
//
// - Attributes are the component's props (kebab-case or camelCase), typed from
//   src/kit/tk.generated.ts. `v-model` binds the prop and event the definition names (`vmodel`).
// - `class`, `style`, `data-*` and the parent's scoped-style attribute go on the component's
//   root element, so a parent's layout rules (margin, flex) and data-testid keep working.
//   Rules aimed inside a control belong in its CSS or its parts, not in the parent's.
// - Named slots are teleported into the component's slots (`handle.slot(name)`).
// - `name` is read once: give a <Tk> whose name changes a `:key`.
//
// Written as a render function, not an SFC, so the tests can mount it without a compiler.

import { Teleport, defineComponent, getCurrentInstance, h, normalizeClass, normalizeStyle, onBeforeUnmount, onBeforeUpdate, onMounted, ref, type SetupContext } from 'vue'
import type { ComponentHandle } from '../plugins/api'
import { kit } from '../kit'
import type { Kit } from '../kit/runtime'
import type { TkModels, TkName, TkProps } from '../kit/tk.generated'

/** The v-model a component takes, if it has one. */
type Model<N extends TkName> = N extends keyof TkModels ? { modelValue?: TkModels[N]; 'onUpdate:modelValue'?: (value: TkModels[N]) => void } : object

export type TkAttrs<N extends TkName> = { name: N; class?: unknown; style?: unknown } & Model<N> & TkProps[N]

/** Which prop and event v-model uses on component `id` (value/change when it doesn't say). */
export function vmodelOf(k: Pick<Kit, 'registry'>, id: string): { prop: string; event: string } {
  const r = k.registry.resolve(id)
  if ('chain' in r) for (const e of r.chain) if (e.def.vmodel) return e.def.vmodel
  return { prop: 'value', event: 'change' }
}

const camel = (s: string) => s.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())
/** `change` → `onChange`, as the kit names event props. */
const eventProp = (event: string) => `on${camel(`-${event}`)}`

export interface Split {
  /** The component's props. */
  props: Record<string, unknown>
  /** What goes on the root element. */
  root: { class: string; style: Record<string, string>; data: Record<string, string> }
}

/**
 * Vue's attributes → the component's props, and what goes on its root element. With a
 * v-model (`onUpdate:modelValue`), the event's prop is `modelHandler`: one function for the
 * life of the <Tk>, which reads the caller's handlers when it runs, so it never changes.
 */
export function splitAttrs(attrs: Record<string, unknown>, vmodel: { prop: string; event: string }, modelHandler: (detail: unknown) => void): Split {
  const props: Record<string, unknown> = {}
  const root: Split['root'] = { class: normalizeClass(attrs.class), style: {}, data: {} }
  const style = normalizeStyle(attrs.style)
  if (typeof style === 'string') {
    for (const decl of style.split(';')) {
      const at = decl.indexOf(':')
      if (at > 0) root.style[decl.slice(0, at).trim()] = decl.slice(at + 1).trim()
    }
  } else if (style) {
    for (const [k, v] of Object.entries(style)) if (v !== undefined && v !== null && v !== '') root.style[k.startsWith('--') ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] = String(v)
  }
  const modelBound = 'onUpdate:modelValue' in attrs
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class' || key === 'style' || key === 'onUpdate:modelValue') continue
    if (key.startsWith('data-')) {
      if (value !== undefined && value !== null && value !== false) root.data[key] = value === true ? '' : String(value)
      continue
    }
    // A template's `model-value` arrives as written; v-model's as `modelValue`.
    const name = key.startsWith('on') ? key : camel(key)
    if (name === 'modelValue') props[vmodel.prop] = value
    else props[name] = value
  }
  if (modelBound) props[eventProp(vmodel.event)] = modelHandler
  return { props, root }
}

/** Props that differ, by identity: the kit is told only what changed. A prop that went away becomes undefined (its default). */
export function changedProps(prev: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {}
  let any = false
  for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (prev[key] === next[key]) continue
    patch[key] = next[key]
    any = true
  }
  return any ? patch : null
}

const Tk = defineComponent(
  <N extends TkName>(_props: TkAttrs<N>, ctx: SetupContext) => {
    const self = getCurrentInstance()!
    const name = String((self.props as { name: string }).name)
    const id = `tk-${name}`
    // The scoped-style attribute of the view that wrote <Tk>, so its rules reach the root.
    const scope = self.vnode.scopeId
    // v-model: the caller's own handler for the event runs first, then the model is updated.
    // Read from the attributes when it runs, so it is one function for the life of the <Tk>.
    const modelHandler = (detail: unknown) => {
      const own = ctx.attrs[eventProp(vmodelOf(kit, id).event)]
      if (typeof own === 'function') own(detail)
      const update = ctx.attrs['onUpdate:modelValue']
      if (typeof update === 'function') update(detail)
      else if (Array.isArray(update)) for (const f of update) if (typeof f === 'function') f(detail)
    }

    let split = splitAttrs(ctx.attrs, vmodelOf(kit, id), modelHandler)
    const handle: ComponentHandle = kit.create(id, split.props, 'tinkr')
    const box = ref<HTMLElement | null>(null)

    // What we put on the root, so a change takes off what is no longer asked for.
    let put: { root: Element | null; classes: string[]; style: string[]; data: string[] } = { root: null, classes: [], style: [], data: [] }
    function decorate() {
      const root = handle.el.firstElementChild as HTMLElement | null
      if (put.root && put.root !== root) put = { root: null, classes: [], style: [], data: [] }
      if (!root) return
      const classes = split.root.class.split(/\s+/).filter(Boolean)
      for (const c of put.classes) if (!classes.includes(c)) root.classList.remove(c)
      for (const c of classes) root.classList.add(c)
      for (const p of put.style) if (!(p in split.root.style)) root.style.removeProperty(p)
      for (const [p, v] of Object.entries(split.root.style)) root.style.setProperty(p, v)
      for (const d of put.data) if (!(d in split.root.data)) root.removeAttribute(d)
      for (const [d, v] of Object.entries(split.root.data)) root.setAttribute(d, v)
      if (scope) root.setAttribute(scope, '')
      put = { root, classes, style: Object.keys(split.root.style), data: Object.keys(split.root.data) }
    }

    // The component may draw a new root later (it appears, or is registered again).
    const watcher = typeof MutationObserver === 'undefined' ? null : new MutationObserver(decorate)
    onMounted(() => {
      box.value!.append(handle.el)
      decorate()
      watcher?.observe(handle.el, { childList: true })
    })
    onBeforeUpdate(() => {
      const next = splitAttrs(ctx.attrs, vmodelOf(kit, id), modelHandler)
      const patch = changedProps(split.props, next.props)
      split = next
      if (patch) handle.update(patch)
      decorate()
    })
    onBeforeUnmount(() => {
      watcher?.disconnect()
      handle.dispose()
      handle.el.remove()
    })

    return () => [
      h('span', { ref: box, class: 'tk-vue', style: 'display: contents' }),
      ...Object.keys(ctx.slots)
        .filter((slot) => slot !== 'default')
        .map((slot) => h(Teleport, { to: handle.slot(slot) }, ctx.slots[slot]!())),
    ]
  },
  { name: 'Tk', props: ['name'], inheritAttrs: false },
)

export default Tk
