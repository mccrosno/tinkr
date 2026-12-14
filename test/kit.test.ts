import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ComponentDefinition } from '../src/plugins/api'
import { h, parseSpec, svg } from '../src/kit/h'
import { ComponentRegistry, definitionProblem, idFor } from '../src/kit/registry'
import { Kit } from '../src/kit/runtime'
import { checkProps, eventProp, schemaProblem } from '../src/kit/schema'
import { installDom, settle } from './dom'

describe('ids and definitions', () => {
  test('built-ins are tk-*, plugins <plugin>-<name>', () => {
    expect(idFor('chat', true, 'segmented')).toBe('tk-segmented')
    expect(idFor('atlas-sim', false, 'heat')).toBe('atlas-sim-heat')
  })
  test('a name or plugin that cannot make a tag name is refused', () => {
    expect(() => idFor('p', false, 'Bad')).toThrow()
    expect(() => idFor('p', false, 'a b')).toThrow()
    expect(() => idFor('MyPlugin', false, 'x')).toThrow(/lowercase/)
    expect(() => idFor('tk', false, 'x')).toThrow(/Tinkr/)
  })
  test('definitions are checked', () => {
    const ok: ComponentDefinition = { name: 'a', version: '1.0.0', create: () => ({ el: {} as HTMLElement }) }
    expect(definitionProblem(ok)).toBeNull()
    expect(definitionProblem({ ...ok, version: 'x' })).toMatch(/version/)
    expect(definitionProblem({ ...ok, create: undefined })).toMatch(/create/)
    expect(definitionProblem({ ...ok, attach: () => ({}) })).toMatch(/not both/)
    expect(definitionProblem({ ...ok, props: { x: { type: 'nope' as never } } })).toMatch(/type/)
    expect(definitionProblem({ ...ok, props: { x: { type: 'enum' } } })).toMatch(/values/)
    expect(definitionProblem({ ...ok, events: ['Bad'] })).toMatch(/event/)
    expect(definitionProblem({ name: 'b', version: '1.0.0', extends: 'tk-a' })).toBeNull()
  })
})

describe('props', () => {
  const schema = {
    label: { type: 'string' as const, required: true },
    size: { type: 'enum' as const, values: ['s', 'm'], default: 'm' },
    count: { type: 'number' as const, min: 0, max: 10, default: 1 },
    on: { type: 'boolean' as const, default: false },
    items: { type: 'array' as const },
  }
  test('defaults fill in and good values pass', () => {
    const r = checkProps(schema, { label: 'x', count: 5 })
    expect(r.errors).toEqual([])
    expect(r.props).toEqual({ label: 'x', size: 'm', count: 5, on: false })
  })
  test('required missing is an error; wrong types fall back with a warning', () => {
    expect(checkProps(schema, {}).errors[0]).toMatch(/label/)
    const r = checkProps(schema, { label: 'x', size: 'xl', count: 'many' })
    expect(r.props.size).toBe('m')
    expect(r.props.count).toBe(1)
    expect(r.warnings.length).toBe(2)
  })
  test('lossless coercion and clamping', () => {
    const r = checkProps(schema, { label: 3, count: '7', on: '' })
    expect(r.props).toMatchObject({ label: '3', count: 7, on: true })
    expect(checkProps(schema, { label: 'x', count: 99 }).props.count).toBe(10)
  })
  test('unknown props warn; event props are accepted', () => {
    const r = checkProps(schema, { label: 'x', nope: 1, onChange: () => {} }, ['onChange'])
    expect(r.warnings.some((w) => w.startsWith('nope'))).toBe(true)
    expect(typeof r.props.onChange).toBe('function')
  })
  test('schemas and event names', () => {
    expect(schemaProblem({ 'bad name': { type: 'string' } })).toMatch(/names/)
    expect(eventProp('change')).toBe('onChange')
    expect(eventProp('row-click')).toBe('onRowClick')
  })
})

describe('registry', () => {
  let registry: ComponentRegistry
  const make = (name: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition => ({ name, version: '1.2.0', create: () => ({ el: {} as HTMLElement }), ...extra })
  beforeEach(() => void (registry = new ComponentRegistry()))

  test('the first registration owns an id; a second throws, naming the owner', () => {
    registry.register('atlas-sim', false, make('heat'))
    expect(() => registry.register('atlas', false, make('sim-heat'))).toThrow(/atlas-sim/)
    expect(() => registry.register('atlas-sim', false, make('heat'))).toThrow(/this plugin/)
  })
  test('dispose removes only its own entry and announces it', () => {
    let changes = 0
    registry.onDidChange(() => changes++)
    const a = registry.register('p', false, make('a'))
    expect(registry.has('p-a')).toBe(true)
    a.dispose()
    a.dispose()
    expect(registry.has('p-a')).toBe(false)
    expect(changes).toBe(2)
    // A new registration under the same id isn't removed by the old handle.
    const b = registry.register('p', false, make('a'))
    a.dispose()
    expect(registry.has('p-a')).toBe(true)
    b.dispose()
  })
  test('versions', () => {
    registry.register('p', false, make('a'))
    expect(registry.has('p-a', '1.0.0')).toBe(true)
    expect(registry.has('p-a', '1.2.0')).toBe(true)
    expect(registry.has('p-a', '2.0.0')).toBe(false)
  })
  test('extends merges props, events and parts, and follows its base live', () => {
    registry.register('tk', true, make('base', { props: { a: { type: 'string' } }, events: ['change'], parts: { root: 'r' } }))
    registry.register('p', false, make('derived', { extends: 'tk-base', create: undefined, props: { b: { type: 'number' } }, events: ['pick'] }))
    const r = registry.resolve('p-derived')
    if ('problem' in r) throw new Error(r.problem)
    expect(Object.keys(r.props)).toEqual(['a', 'b'])
    expect(r.events).toEqual(['change', 'pick'])
    expect(r.eventProps).toEqual(['onChange', 'onPick'])
    const before = r.signature
    registry.get('tk-base')!
    const gone = registry.register('x', false, make('y'))
    gone.dispose()
    expect('problem' in registry.resolve('p-derived')).toBe(false)
    expect((registry.resolve('p-derived') as { signature: string }).signature).toBe(before)
  })
  test('a missing base and a circle are reported, not thrown', () => {
    registry.register('p', false, make('a', { extends: 'p-b', create: undefined }))
    expect((registry.resolve('p-a') as { problem: string }).problem).toMatch(/p-b/)
    registry.register('p', false, make('b', { extends: 'p-a', create: undefined }))
    expect((registry.resolve('p-a') as { problem: string }).problem).toMatch(/itself/)
  })
})

describe('h and svg', () => {
  let dom: ReturnType<typeof installDom>
  beforeAll(() => void (dom = installDom()))
  afterAll(() => dom.uninstall())

  test('parses specs', () => {
    expect(parseSpec('div.a.b#x')).toEqual({ tag: 'div', id: 'x', classes: ['a', 'b'] })
    expect(parseSpec('.only').tag).toBe('div')
    expect(() => parseSpec('di v')).toThrow()
  })
  test('text only ever goes in as text', () => {
    const el = h('div.card', { text: '<img src=x onerror=alert(1)>', title: 'T', 'data-x': 1 }, h('b', null, '<i>'), ['a', null, 2])
    expect(el.querySelector('img')).toBeNull()
    expect(el.className).toBe('card')
    expect(el.getAttribute('data-x')).toBe('1')
    expect(el.querySelector('b')!.textContent).toBe('<i>')
    expect(el.textContent).toContain('a2')
    expect(() => h('div', { innerHTML: '<b>' })).toThrow(/isn't allowed/)
    expect(() => h('div', { html: '<b>' })).toThrow()
  })
  test('events, style objects, booleans, svg', () => {
    let hit = 0
    const b = h('button', { onclick: () => hit++, 'aria-pressed': true, hidden: false, style: { '--x': '3px', color: 'red' } })
    b.click()
    expect(hit).toBe(1)
    expect(b.hasAttribute('aria-pressed')).toBe(true)
    expect(b.hasAttribute('hidden')).toBe(false)
    expect(b.style.getPropertyValue('--x')).toBe('3px')
    const s = svg('svg', { viewBox: '0 0 4 4' }, svg('path', { d: 'M0 0' }))
    expect(s.namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(s.firstElementChild!.getAttribute('d')).toBe('M0 0')
  })
})

describe('instances', () => {
  let dom: ReturnType<typeof installDom>
  let kit: Kit
  let logs: string[]
  const base = (name: string, extra: Partial<ComponentDefinition> = {}): ComponentDefinition => ({
    name,
    version: '1.0.0',
    props: { label: { type: 'string', default: 'x' } },
    events: ['change'],
    create(props, ctx) {
      const el = ctx.h('button.t', { text: String(props.label), onclick: () => ctx.emit('change', 7) })
      return {
        el,
        update(next) {
          el.textContent = String(next.label)
        },
      }
    },
    ...extra,
  })
  beforeAll(() => void (dom = installDom()))
  afterAll(() => dom.uninstall())
  beforeEach(() => {
    logs = []
    kit = new Kit({ log: (p, l, m) => void logs.push(`${p}:${l}:${m}`), explain: () => '' })
  })

  test('create builds an element with parts and a stable host; update changes it in place', () => {
    kit.register('tk', true, base('btn'))
    const handle = kit.create('tk-btn', { label: 'Hi' }, 'me')
    expect(handle.state).toBe('ready')
    const inner = handle.el.firstElementChild as HTMLElement
    expect(inner.textContent).toBe('Hi')
    expect(inner.getAttribute('data-tk-part')).toContain('component.tk-btn')
    expect(inner.classList.contains('tk-c')).toBe(true)
    handle.update({ label: 'Yo' })
    expect(handle.el.firstElementChild).toBe(inner)
    expect(inner.textContent).toBe('Yo')
    expect(handle.props().label).toBe('Yo')
  })
  test('an update that changes nothing does not call the component', () => {
    let updates = 0
    kit.register('tk', true, base('same', { create: (_p, ctx) => ({ el: ctx.h('i'), update: () => void updates++ }) }))
    const handle = kit.create('tk-same', { label: 'a' }, 'me')
    handle.update({ label: 'a' })
    expect(updates).toBe(0)
    handle.update({ label: 'b' })
    expect(updates).toBe(1)
  })
  test('events call the callback prop and fire a bubbling tk- event', () => {
    kit.register('tk', true, base('ev'))
    const seen: unknown[] = []
    const handle = kit.create('tk-ev', { onChange: (v: unknown) => seen.push(v) }, 'me')
    const parent = document.createElement('div')
    parent.append(handle.el)
    let heard: unknown
    parent.addEventListener('tk-change', (e) => (heard = (e as CustomEvent).detail))
    ;(handle.el.firstElementChild as HTMLElement).click()
    expect(seen).toEqual([7])
    expect(heard).toBe(7)
  })
  test('emitting an undeclared event is a bug and throws', () => {
    kit.register('tk', true, base('bad', { create: (_p, ctx) => (ctx.emit('nope'), { el: ctx.h('i') }) }))
    const handle = kit.create('tk-bad', {}, 'me')
    expect(handle.state).toBe('failed')
    expect(logs.join('\n')).toMatch(/doesn't declare the event "nope"/)
  })
  test('a missing component shows a placeholder, warns once, and fills in when it appears', () => {
    const handle = kit.create('me-gauge', { label: 'G' }, 'me')
    expect(handle.state).toBe('missing')
    expect(handle.el.querySelector('[data-tk-part="component.missing"]')!.textContent).toBe('me-gauge')
    kit.create('me-gauge', {}, 'me')
    expect(logs.filter((l) => l.includes('isn\'t available')).length).toBe(1)
    const el = handle.el
    kit.register('me', false, base('gauge'))
    expect(handle.state).toBe('ready')
    expect(handle.el).toBe(el)
    expect(el.querySelector('button')!.textContent).toBe('G')
  })
  test("a consumer's warning waits out startup, and only what is still missing is said after it", () => {
    kit.beginStartUp('tinkr')
    const early = kit.create('tk-late', {}, 'tinkr')
    const never = kit.create('tk-never', {}, 'tinkr')
    const other = kit.create('tk-other', {}, 'me') // another consumer isn't held back
    expect(early.state).toBe('missing')
    expect(logs.some((l) => l.includes('tk-late'))).toBe(false)
    expect(logs.some((l) => l.includes('tk-never'))).toBe(false)
    expect(logs.some((l) => l.includes('tk-other'))).toBe(true)
    kit.register('tk', true, base('late')) // the built-in plugin runs: the placeholder fills in
    expect(early.state).toBe('ready')
    kit.finishStartUp('tinkr')
    expect(logs.some((l) => l.includes('tk-late'))).toBe(false) // it arrived, so there is nothing to say
    expect(logs.filter((l) => l.includes('tk-never') && l.includes("isn't available")).length).toBe(1)
    kit.finishStartUp('tinkr') // a second call says nothing more
    expect(logs.filter((l) => l.includes('tk-never')).length).toBe(1)
    expect(never.state).toBe('missing')
    expect(other.state).toBe('missing')
  })
  test('unregistering returns consumers to the placeholder and re-registering brings them back', () => {
    const reg = kit.register('me', false, base('x1'))
    const handle = kit.create('me-x1', {}, 'other')
    expect(handle.state).toBe('ready')
    reg.dispose()
    expect(handle.state).toBe('missing')
    expect(handle.el.querySelector('button')).toBeNull()
    kit.register('me', false, base('x1', { version: '1.1.0' }))
    expect(handle.state).toBe('ready')
  })
  test('too old is a placeholder with the reason', () => {
    kit.register('tk', true, base('old'))
    const handle = kit.create('tk-old', {}, 'me', { minVersion: '2.0.0' })
    expect(handle.state).toBe('missing')
    expect(logs.join('\n')).toMatch(/2\.0\.0 or newer/)
  })
  test('a throwing create, bad required props and the wrong kind fail softly', () => {
    kit.register('tk', true, base('boom', { create: () => { throw new Error('kaput') } }))
    expect(kit.create('tk-boom', {}, 'me').state).toBe('failed')
    kit.register('tk', true, base('req', { props: { v: { type: 'string', required: true } } }))
    const req = kit.create('tk-req', {}, 'me')
    expect(req.state).toBe('failed')
    req.update({ v: 'now' })
    expect(req.state).toBe('ready')
    kit.register('tk', true, { name: 'behave', version: '1.0.0', attach: () => ({}) })
    expect(kit.create('tk-behave', {}, 'me').state).toBe('failed')
    expect(logs.join('\n')).toMatch(/kaput/)
  })
  test('dispose is idempotent, runs cleanups newest first and aborts the signal', () => {
    const order: string[] = []
    let signal!: AbortSignal
    kit.register('tk', true, base('d', { create: (_p, ctx) => {
      signal = ctx.signal
      ctx.onDispose(() => order.push('a'))
      ctx.onDispose(() => order.push('b'))
      return { el: ctx.h('i'), dispose: () => void order.push('inst') }
    } }))
    const handle = kit.create('tk-d', {}, 'me')
    handle.dispose()
    handle.dispose()
    expect(order).toEqual(['b', 'a', 'inst'])
    expect(signal.aborted).toBe(true)
    expect(kit.bindings.size).toBe(0)
  })
  test('layer parts are removed on dispose and the layer goes when empty', () => {
    kit.register('tk', true, base('pop', { create: (_p, ctx) => {
      const pop = ctx.h('div.pop', { text: 'list' })
      ctx.layer(pop)
      return { el: ctx.h('i') }
    } }))
    const handle = kit.create('tk-pop', {}, 'me')
    expect(document.querySelector('[data-tk-part="component.layer"] .pop')).not.toBeNull()
    handle.dispose()
    expect(document.querySelector('[data-tk-part="component.layer"]')).toBeNull()
  })
  test('css goes in a layer and leaves with the component', () => {
    const reg = kit.register('tk', true, base('styled', { css: '.t { color: red }' }))
    const style = document.querySelector('style[data-tk-component-css="tk-styled"]')!
    expect(style.textContent).toContain('@layer tinkr-components')
    reg.dispose()
    expect(document.querySelector('style[data-tk-component-css="tk-styled"]')).toBeNull()
  })
  test('use() builds a child that is disposed with its parent', () => {
    kit.register('tk', true, base('child'))
    let child: { state: string } | undefined
    kit.register('tk', true, base('parent', { create: (_p, ctx) => {
      const c = ctx.use('tk-child', { label: 'kid' })
      child = c
      return { el: ctx.h('div', null, c.el) }
    } }))
    const handle = kit.create('tk-parent', {}, 'me')
    expect(handle.el.querySelector('button')!.textContent).toBe('kid')
    handle.dispose()
    expect(kit.bindings.size).toBe(0)
    expect(child).toBeDefined()
  })
  test('extends: the derived component wraps its base, and a reloaded base is picked up', () => {
    const baseReg = kit.register('tk', true, base('b0'))
    kit.register('p', false, {
      name: 'wrap',
      version: '1.0.0',
      extends: 'tk-b0',
      create: (props, ctx) => {
        const inner = ctx.base!.create(props)
        inner.el.setAttribute('data-wrapped', 'yes')
        return inner
      },
    })
    const handle = kit.create('p-wrap', { label: 'W' }, 'me')
    expect(handle.state).toBe('ready')
    expect(handle.el.querySelector('[data-wrapped="yes"]')!.textContent).toBe('W')
    baseReg.dispose()
    expect(handle.state).toBe('missing')
    kit.register('tk', true, base('b0'))
    expect(handle.state).toBe('ready')
  })
  test('attach adds behaviour to an element and cleans up', () => {
    let disposed = false
    kit.register('tk', true, { name: 'beh', version: '1.0.0', props: { n: { type: 'number', default: 1 } }, attach: (root, props, ctx) => {
      root.setAttribute('data-n', String(props.n))
      ctx.onDispose(() => void (disposed = true))
      return { update: (next) => root.setAttribute('data-n', String(next.n)) }
    } })
    const root = document.createElement('div')
    const handle = kit.attach('tk-beh', root, { n: 2 }, 'me')
    expect(root.getAttribute('data-n')).toBe('2')
    handle.update({ n: 3 })
    expect(root.getAttribute('data-n')).toBe('3')
    handle.dispose()
    expect(disposed).toBe(true)
    expect(kit.attach('tk-nothing', root, {}, 'me').state).toBe('missing')
  })
  test('the custom element reads attributes, survives a move, and shows the placeholder after unregistering', async () => {
    const reg = kit.register('tk', true, base('tagged', { props: { label: { type: 'string', default: 'd' }, items: { type: 'array' } } }))
    const el = document.createElement('tk-tagged')
    el.setAttribute('label', 'From attr')
    document.body.append(el)
    expect(el.querySelector('button')!.textContent).toBe('From attr')
    el.setAttribute('label', 'Changed')
    expect(el.querySelector('button')!.textContent).toBe('Changed')
    // Moving it (a panel being docked) must not rebuild it.
    const button = el.querySelector('button')
    const other = document.createElement('div')
    document.body.append(other)
    other.append(el)
    await settle()
    expect(el.querySelector('button')).toBe(button)
    reg.dispose()
    expect(el.querySelector('[data-tk-part="component.missing"]')).not.toBeNull()
    el.remove()
    await settle()
    expect(kit.bindings.size).toBe(0)
  })
  test('a resize callback is shared and stops on dispose', async () => {
    const { FakeResizeObserver } = await import('./dom')
    const sizes: number[] = []
    let root!: HTMLElement
    kit.register('tk', true, base('rz', { create: (_p, ctx) => {
      root = ctx.h('div')
      ctx.observeSize(root, (w) => void sizes.push(w))
      return { el: root }
    } }))
    const handle = kit.create('tk-rz', {}, 'me')
    FakeResizeObserver.resize(root, 120, 40)
    handle.dispose()
    FakeResizeObserver.resize(root, 80, 40)
    expect(sizes).toEqual([120])
    expect(FakeResizeObserver.all.size).toBe(0)
  })
})

describe('rebuilds and frames', () => {
  let dom: ReturnType<typeof installDom>
  beforeAll(() => void (dom = installDom()))
  afterAll(() => dom.uninstall())

  const slotted: ComponentDefinition = {
    name: 'box',
    version: '1.0.0',
    create(_p, ctx) {
      const body = ctx.h('div.body')
      return { el: ctx.h('div', {}, body), slots: { body } }
    },
  } as ComponentDefinition

  test('slot content survives the provider being replaced', () => {
    const kit = new Kit({ log: () => {}, explain: () => '' })
    const first = kit.register('tk', true, slotted)
    const handle = kit.create('tk-box', {}, 'test')
    document.body.append(handle.el)
    const mine = document.createElement('span')
    handle.slot('body').append(mine)
    expect(mine.isConnected).toBe(true)
    first.dispose() // provider gone: the component is rebuilt as a placeholder
    expect(handle.state).toBe('missing')
    expect(handle.slot('body').contains(mine)).toBe(true)
    kit.register('tk', true, slotted) // and back
    expect(handle.state).toBe('ready')
    expect(handle.slot('body').contains(mine)).toBe(true)
    expect(mine.isConnected).toBe(true)
    handle.el.remove()
  })

  test('ctx.frame runs the same function once per frame', async () => {
    let runs = 0
    let ctxRef!: { frame(fn: () => void): () => void }
    const kit = new Kit({ log: () => {}, explain: () => '' })
    kit.register('tk', true, {
      name: 'tick',
      version: '1.0.0',
      create(_p, ctx) {
        ctxRef = ctx
        return { el: ctx.h('div') }
      },
    } as ComponentDefinition)
    kit.create('tk-tick', {}, 'test')
    const fn = () => void runs++
    ctxRef.frame(fn)
    ctxRef.frame(fn)
    await new Promise((r) => setTimeout(r, 50))
    expect(runs).toBe(1)
  })
})
