import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { installDom } from './dom'
import { mountVue } from './vueDom'

// The kit is imported once the page exists. Views are mounted with test/vueDom.ts, whose
// renderer uses the page as it is now (Vue's own keeps the `document` it first saw).
let dom: ReturnType<typeof installDom>
let vue: typeof import('vue')
let Tk: typeof import('../src/components/Tk').default
let splitAttrs: typeof import('../src/components/Tk').splitAttrs
let changedProps: typeof import('../src/components/Tk').changedProps
let kit: typeof import('../src/kit').kit
const off: (() => void)[] = []

beforeAll(async () => {
  dom = installDom()
  vue = await import('vue')
  const { createPinia, setActivePinia } = await import('pinia')
  // The kit asks the plugins store why a component is missing.
  setActivePinia(createPinia())
  ;({ default: Tk, splitAttrs, changedProps } = await import('../src/components/Tk'))
  ;({ kit } = await import('../src/kit'))
  const { segmented } = await import('../src/kit/components/segmented')
  const { section } = await import('../src/kit/components/section')
  for (const def of [segmented, section]) {
    if (kit.registry.has(`tk-${def.name}`)) continue
    const registered = kit.registry.register('tk', true, def)
    off.push(() => registered.dispose())
  }
})
afterAll(() => {
  for (const f of off) f()
  dom.uninstall()
})

const h = (...args: Parameters<typeof import('vue').h>) => vue.h(...args)
const ref = <T>(value: T) => vue.ref(value) as import('vue').Ref<T>
const nextTick = () => vue.nextTick()

function mount(render: () => import('vue').VNode, scopeId?: string) {
  return mountVue(vue.defineComponent({ __scopeId: scopeId, render }))
}

describe('<Tk>: attributes', () => {
  test('kebab-case becomes camelCase; class, style and data-* go to the root; v-model maps to the vmodel prop', () => {
    const handler = () => {}
    const split = splitAttrs({ 'icon-position': 'end', class: ['a', { b: true }], style: { marginLeft: '4px' }, 'data-testid': 't', modelValue: 'x', 'onUpdate:modelValue': () => {}, onChange: () => {} }, { prop: 'value', event: 'change' }, handler)
    expect(split.props).toEqual({ iconPosition: 'end', value: 'x', onChange: handler })
    expect(split.root).toEqual({ class: 'a b', style: { 'margin-left': '4px' }, data: { 'data-testid': 't' } })
  })
  test('without v-model the caller\'s handler is passed as it is', () => {
    const own = () => {}
    expect(splitAttrs({ onChange: own }, { prop: 'value', event: 'change' }, () => {}).props.onChange).toBe(own)
  })
  test('only changed props are sent; a removed one becomes undefined', () => {
    expect(changedProps({ a: 1, b: 2 }, { a: 1, b: 2 })).toBeNull()
    expect(changedProps({ a: 1, b: 2 }, { a: 1, c: 3 })).toEqual({ b: undefined, c: 3 })
  })
})

describe('<Tk> in a view', () => {
  test('props reach the component, and a change updates it in place', async () => {
    const value = ref('a')
    const options = ref(['a', 'b'])
    const view = mount(() => h(Tk, { name: 'segmented', options: options.value, value: value.value, label: 'Pick' }))
    const root = view.el.querySelector('.tk-seg')!
    expect(root.getAttribute('aria-label')).toBe('Pick')
    const first = root.querySelector('button')
    expect(first!.getAttribute('aria-checked')).toBe('true')
    value.value = 'b'
    await nextTick()
    expect(root.querySelectorAll('button')[1]!.getAttribute('aria-checked')).toBe('true')
    // The same buttons: updated, not rebuilt.
    expect(root.querySelector('button')).toBe(first)
    view.unmount()
  })
  test('v-model: a choice updates the model, and the caller\'s own handler still runs', async () => {
    const value = ref('a')
    const seen: string[] = []
    const view = mount(() =>
      h(Tk, {
        name: 'segmented',
        options: ['a', 'b'],
        modelValue: value.value,
        'onUpdate:modelValue': (v: string) => (value.value = v),
        onChange: (v: string) => seen.push(v),
      }),
    )
    ;(view.el.querySelectorAll('.tk-seg button')[1] as HTMLButtonElement).click()
    expect(value.value).toBe('b')
    expect(seen).toEqual(['b'])
    await nextTick()
    expect(view.el.querySelectorAll('.tk-seg button')[1]!.getAttribute('aria-checked')).toBe('true')
    view.unmount()
  })
  test('named slots are teleported into the component\'s slots', async () => {
    const view = mount(() => h(Tk, { name: 'section', title: 'Runs' }, { body: () => [h('p', { class: 'mine' }, 'Inside')] }))
    await nextTick()
    const body = view.el.querySelector('.mine')
    expect(body?.textContent).toBe('Inside')
    // Inside the section, not beside it.
    expect(body!.closest('[data-tk-component="tk-section"]')).not.toBeNull()
    view.unmount()
  })
  test('class, style, data-* and the parent\'s scoped-style attribute are on the root', async () => {
    const wide = ref(true)
    const view = mount(() => h(Tk, { name: 'segmented', options: ['a'], class: { wide: wide.value, fixed: true }, style: { marginTop: '3px' }, 'data-testid': 'pick' }), 'data-v-abc123')
    const root = view.el.querySelector('.tk-seg') as HTMLElement
    expect(root.classList.contains('wide')).toBe(true)
    expect(root.classList.contains('fixed')).toBe(true)
    expect(root.style.marginTop).toBe('3px')
    expect(root.getAttribute('data-testid')).toBe('pick')
    expect(root.hasAttribute('data-v-abc123')).toBe(true)
    wide.value = false
    await nextTick()
    expect(root.classList.contains('wide')).toBe(false)
    // The component's own classes stay.
    expect(root.classList.contains('tk-seg')).toBe(true)
    view.unmount()
  })
  test('unmounting disposes the component and leaves nothing behind', () => {
    const before = kit.bindings.size
    const view = mount(() => h(Tk, { name: 'segmented', options: ['a'] }))
    expect(kit.bindings.size).toBe(before + 1)
    view.unmount()
    expect(kit.bindings.size).toBe(before)
    expect(document.querySelector('.tk-seg')).toBeNull()
  })
})
