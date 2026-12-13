import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { ComponentDefinition } from '../src/plugins/api'
import { barFraction, barValueText, describeRange, inlineBar, rangeBar, rangeGeometry } from '../src/kit/components/bars'
import { delta, formatDelta } from '../src/kit/components/delta'
import { DISPLAY_COMPONENTS } from '../src/kit/components/display'
import { formatNumber, isPathData, toneRules } from '../src/kit/components/displayShared'
import { emptyState } from '../src/kit/components/emptyState'
import { hover, normalizeHover, placeHover } from '../src/kit/components/hover'
import { iconLabel, plainHelp } from '../src/kit/components/iconLabel'
import { kpi, kpiValueText } from '../src/kit/components/kpi'
import { statusPill } from '../src/kit/components/statusPill'
import { FakeResizeObserver, installDom, settle } from './dom'
import { TRAP, checkContract, newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const layer = () => document.querySelector<HTMLElement>('[data-tk-part="component.layer"]')
const card = () => document.querySelector<HTMLElement>('.tk-hover-box')
const shown = () => !!card() && !card()!.hidden

/** Every element component, with the kit that made it (tk-delta is registered for tk-kpi). */
function make(def: ComponentDefinition, props: Record<string, unknown>) {
  const { kit, logs } = newKit()
  kit.register('tk', true, def)
  if (def !== delta) kit.register('tk', true, delta)
  const handle = kit.create(`tk-${def.name}`, props, 'me')
  const root = handle.el.firstElementChild as HTMLElement
  return { kit, logs, handle, root }
}

describe('the display group', () => {
  test('every element component meets the component contract', () => {
    for (const def of DISPLAY_COMPONENTS) if (def.create) checkContract(def)
  })
  test('ids are unique, and each has docs, a root part, tokens and an example', () => {
    const names = DISPLAY_COMPONENTS.map((d) => d.name)
    expect(new Set(names).size).toBe(names.length)
    for (const def of DISPLAY_COMPONENTS) {
      expect(def.version).toBe('1.0.0')
      expect(def.docs!.length).toBeGreaterThan(20)
      expect(Object.keys(def.tokens ?? {}).length).toBeGreaterThan(0)
      expect(def.example).toBeTruthy()
      // The example is data: nothing in it is code.
      expect(JSON.parse(JSON.stringify(def.example))).toEqual(def.example!)
      if (def.create) expect(def.parts!.root).toBeTruthy()
    }
  })
  test('every part on the page is declared, and every declared piece of an element component is drawn', () => {
    for (const def of DISPLAY_COMPONENTS) {
      if (!def.create) continue
      const { root, handle } = make(def, { ...def.example })
      const used = new Set<string>()
      for (const el of [root, ...root.querySelectorAll('[data-tk-part]')]) {
        for (const p of el.getAttribute('data-tk-part')!.split(/\s+/)) {
          const piece = p.startsWith(`component.tk-${def.name}.`) ? p.slice(`component.tk-${def.name}.`.length) : null
          if (piece) used.add(piece)
        }
      }
      for (const piece of used) expect(Object.keys(def.parts!)).toContain(piece)
      handle.dispose()
    }
  })
  test('CSS: every selector starts with the component\'s own class, and colours are tokens only', () => {
    for (const def of DISPLAY_COMPONENTS) {
      const css = def.css!
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|!important/)
      for (const match of css.matchAll(/([^{}]+)\{/g)) {
        const selector = match[1]!.trim()
        if (selector.startsWith('@') || /^(from|to|\d+%)$/.test(selector)) continue
        for (const one of selector.split(',')) expect(one.trim().startsWith(`.tk-${def.name}`)).toBe(true)
      }
    }
  })
  test('shared pieces: tone rules, numbers, icon path data', () => {
    expect(toneRules('tk-x', ['ok', 'nope'])).toBe(".tk-x[data-tone='ok'] { --tkc-tone: var(--tk-ok); }\n.tk-x[data-tone='nope'] { --tkc-tone: var(--tk-text-muted); }")
    expect(formatNumber(12840)).toBe('12,840')
    expect(formatNumber(3.14159)).toBe('3.14')
    expect(formatNumber(0.012345)).toBe('0.0123')
    expect(formatNumber(Number.NaN)).toBe('–')
    expect(isPathData('M4 6h16M4 12h16')).toBe(true)
    expect(isPathData('m1.5-2e3 l1,2z')).toBe(true)
    expect(isPathData('icon.svg')).toBe(false)
    expect(isPathData('M0 0" onload="x')).toBe(false)
    expect(isPathData(TRAP)).toBe(false)
  })
})

describe('tk-hover placement', () => {
  const win = { width: 800, height: 600 }
  const at = (x: number, y: number) => ({ x, y })
  test('right of and below the pointer when there is room', () => {
    expect(placeHover(at(100, 100), { width: 50, height: 30 }, win)).toEqual({ left: 112, top: 112 })
  })
  test('flips left at the right edge and above at the bottom', () => {
    expect(placeHover(at(780, 590), { width: 50, height: 30 }, win)).toEqual({ left: 718, top: 548 })
  })
  test('with room on neither side it stays inside the window', () => {
    expect(placeHover(at(400, 100), { width: 700, height: 30 }, win).left).toBe(94)
    expect(placeHover(at(400, 300), { width: 900, height: 900 }, win)).toEqual({ left: 6, top: 6 })
  })
  test('under a focused element, lined up with its start; flipped to its end or above it', () => {
    expect(placeHover({ left: 50, top: 100, width: 80, height: 20 }, { width: 100, height: 40 }, win)).toEqual({ left: 50, top: 126 })
    expect(placeHover({ left: 760, top: 580, width: 30, height: 10 }, { width: 100, height: 40 }, win)).toEqual({ left: 690, top: 534 })
    // A box with no size is still a box, not the pointer.
    expect(placeHover({ left: 0, top: 0, width: 0, height: 0 }, { width: 10, height: 10 }, win)).toEqual({ left: 6, top: 6 })
  })
  test('rounds to whole pixels', () => {
    expect(placeHover(at(10.4, 10.6), { width: 10, height: 10 }, win)).toEqual({ left: 22, top: 23 })
  })
})

describe('tk-hover content', () => {
  test('text, numbers and nothing', () => {
    expect(normalizeHover('Hi')!.view).toEqual({ title: '', body: 'Hi', rows: [], more: 0, footer: '' })
    expect(normalizeHover(42)!.view.body).toBe('42')
    for (const none of [null, undefined, '', '  ', {}, { rows: [] }, [], Number.NaN, true]) expect(normalizeHover(none)).toBeNull()
  })
  test('rows are checked and capped, with a count of the rest', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ label: `r${i}`, value: i, color: i === 0 ? ' var(--tk-chart-1) ' : undefined }))
    const got = normalizeHover({ title: 'T', rows: [null, 'x', ...rows], footer: 'F' })!.view
    expect(got.rows.length).toBe(12)
    expect(got.rows[0]).toEqual({ label: 'r0', value: '0', color: 'var(--tk-chart-1)' })
    expect(got.rows[1]).toEqual({ label: 'r1', value: '1' })
    // The two bad entries were skipped on the way, so 8 of the 20 rows are left.
    expect(got.more).toBe(8)
    expect(got.footer).toBe('F')
  })
  test('the key names the content: given, or made from it', () => {
    expect(normalizeHover({ title: 'a', key: 'k1' })!.key).toBe(normalizeHover({ title: 'b', key: 'k1' })!.key)
    expect(normalizeHover({ title: 'a' })!.key).not.toBe(normalizeHover({ title: 'b' })!.key)
    expect(normalizeHover({ title: 'a' })!.key).toBe(normalizeHover({ title: 'a' })!.key)
  })
})

describe('tk-hover behaviour', () => {
  /** A root with targets, attached; `resolve` defaults to a card naming the target. */
  function setup(props: Record<string, unknown> = {}) {
    const { kit, logs } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    root.innerHTML = '<button data-tk-hover="a"><span>A</span></button><button data-tk-hover="b">B</button><p>plain</p>'
    document.body.append(root)
    const [a, b] = [...root.querySelectorAll('button')] as HTMLElement[]
    const plain = root.querySelector('p')!
    const calls: string[] = []
    const resolve = (t: HTMLElement) => {
      calls.push(t.dataset.tkHover!)
      return { title: `Title ${t.dataset.tkHover}`, rows: [{ label: 'Value', value: '3', color: 'var(--tk-chart-1)' }], footer: 'foot' }
    }
    const handle = kit.attach('tk-hover', root, { resolve, delay: 0, ...props }, 'me')
    const over = (el: Element, x = 100, y = 100, pointerType = 'mouse') => el.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true, clientX: x, clientY: y, pointerType }))
    const out = (el: Element, to: Element | null) => el.dispatchEvent(new window.PointerEvent('pointerout', { bubbles: true, relatedTarget: to, pointerType: 'mouse' }))
    const done = () => {
      handle.dispose()
      root.remove()
    }
    return { kit, logs, root, a, b, plain, calls, handle, over, out, done }
  }

  test('meets the contract as a behaviour: attaches, updates, disposes and leaves nothing', () => {
    const { kit, logs, handle, root, a, over, done } = setup()
    expect(handle.state).toBe('ready')
    handle.update({ definitelyNotAProp: 1 })
    handle.update({})
    expect(handle.state).toBe('ready')
    over(a)
    expect(shown()).toBe(true)
    done()
    handle.dispose()
    expect(kit.bindings.size).toBe(0)
    expect(layer()).toBeNull()
    expect(a.hasAttribute('aria-describedby')).toBe(false)
    expect(root.hasAttribute('data-tk-state')).toBe(false)
    expect(FakeResizeObserver.all.size).toBe(0)
    expect(logs.filter((l) => l.includes(':error:'))).toEqual([])
  })
  test('needs a resolve function', () => {
    const { kit } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    expect(kit.attach('tk-hover', root, {}, 'me').state).toBe('failed')
    expect(kit.attach('tk-hover', root, { resolve: 'nope' }, 'me').state).toBe('failed')
  })
  test('nothing is made, and nothing listens on the window, until a target is hovered', () => {
    const added: { type: string; signal?: AbortSignal }[] = []
    const real = window.addEventListener.bind(window)
    window.addEventListener = ((type: string, fn: EventListener, options?: AddEventListenerOptions) => {
      added.push({ type, signal: options?.signal })
      real(type, fn, options)
    }) as typeof window.addEventListener
    try {
      const { a, plain, over, out, done } = setup()
      expect(layer()).toBeNull()
      over(plain)
      expect(layer()).toBeNull()
      expect(added).toEqual([])
      over(a)
      expect(added.map((x) => x.type).sort()).toEqual(['blur', 'keydown', 'scroll'])
      out(a, plain)
      // Leaving the target stops them.
      expect(added.every((x) => x.signal!.aborted)).toBe(true)
      done()
    } finally {
      window.addEventListener = real as typeof window.addEventListener
    }
  })
  test('hovering shows a tooltip card in the popup layer, described by and following the pointer', async () => {
    const { a, over, done, root } = setup()
    over(a, 100, 100)
    const c = card()!
    expect(layer()!.contains(c)).toBe(true)
    expect(c.getAttribute('role')).toBe('tooltip')
    expect(c.style.pointerEvents).toBe('none')
    expect(c.querySelector('.tk-hover-title')!.textContent).toBe('Title a')
    expect(c.querySelector('.tk-hover-label')!.textContent).toBe('Value')
    expect(c.querySelector('.tk-hover-value')!.textContent).toBe('3')
    expect(c.querySelector('.tk-hover-footer')!.textContent).toBe('foot')
    expect(c.querySelector<HTMLElement>('.tk-hover-swatch')!.style.backgroundColor).toBe('var(--tk-chart-1)')
    expect(a.getAttribute('aria-describedby')).toBe(c.id)
    // happy-dom lays nothing out: the card measures 0x0, so it sits 12px past the pointer.
    expect(c.style.transform).toBe('translate(112px, 112px)')
    a.dispatchEvent(new window.PointerEvent('pointermove', { bubbles: true, clientX: 300, clientY: 200 }))
    a.dispatchEvent(new window.PointerEvent('pointermove', { bubbles: true, clientX: 310, clientY: 210 }))
    // Moves only queue a frame; the transform is written in it, from the last position.
    expect(c.style.transform).toBe('translate(112px, 112px)')
    await settle()
    expect(c.style.transform).toBe('translate(322px, 222px)')
    expect(root.querySelector('.tk-hover-box')).toBeNull()
    done()
  })
  test('moving inside a target keeps the card; leaving hides it and takes the description away', () => {
    const { a, plain, over, out, done } = setup()
    a.setAttribute('aria-describedby', 'mine')
    over(a)
    const span = a.querySelector('span')!
    out(a, span)
    over(span)
    expect(shown()).toBe(true)
    expect(a.getAttribute('aria-describedby')).toBe(`mine ${card()!.id}`)
    out(span, plain)
    expect(shown()).toBe(false)
    expect(a.getAttribute('aria-describedby')).toBe('mine')
    done()
  })
  test('waits `delay` before the first card, and shows the next one at once while warm', async () => {
    const { a, b, plain, over, out, done } = setup({ delay: 40 })
    over(a)
    expect(shown()).toBe(false)
    await wait(70)
    expect(shown()).toBe(true)
    out(a, b)
    over(b)
    expect(shown()).toBe(true)
    expect(card()!.querySelector('.tk-hover-title')!.textContent).toBe('Title b')
    // Leaving before the delay is up shows nothing.
    out(b, plain)
    await wait(450)
    over(a)
    out(a, plain)
    await wait(70)
    expect(shown()).toBe(false)
    done()
  })
  test('the same key is not drawn again; new content is', () => {
    const { kit } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    root.innerHTML = '<i data-tk-hover="1"></i><i data-tk-hover="2"></i><i data-tk-hover="3"></i>'
    document.body.append(root)
    const [one, two, three] = [...root.querySelectorAll('i')]
    const resolve = (t: HTMLElement) => (t.dataset.tkHover === '3' ? { title: 'other' } : { title: `same ${t.dataset.tkHover}`, key: 'k' })
    const handle = kit.attach('tk-hover', root, { resolve, delay: 0 }, 'me')
    one!.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    const first = card()!.firstElementChild
    two!.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(card()!.firstElementChild).toBe(first)
    expect(first!.textContent).toBe('same 1')
    three!.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(card()!.firstElementChild).not.toBe(first)
    expect(card()!.textContent).toBe('other')
    handle.dispose()
    root.remove()
  })
  test('Escape and scrolling hide it until the target is left', () => {
    const { a, plain, over, out, done } = setup()
    over(a)
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }))
    expect(shown()).toBe(false)
    over(a.querySelector('span')!)
    expect(shown()).toBe(false)
    out(a, plain)
    over(a)
    expect(shown()).toBe(true)
    window.dispatchEvent(new window.Event('scroll'))
    expect(shown()).toBe(false)
    done()
  })
  test('keyboard focus shows the card under the element, and moving focus away hides it', () => {
    const { a, b, done } = setup()
    a.focus()
    expect(shown()).toBe(true)
    expect(a.getAttribute('aria-describedby')).toBe(card()!.id)
    // happy-dom gives the element a zero box at 0,0: the card goes 6px under it.
    expect(card()!.style.transform).toBe('translate(6px, 6px)')
    b.focus()
    expect(card()!.querySelector('.tk-hover-title')!.textContent).toBe('Title b')
    expect(a.hasAttribute('aria-describedby')).toBe(false)
    b.blur()
    expect(shown()).toBe(false)
    done()
  })
  test('touch, plain elements and targets that resolve to nothing show no card', () => {
    const { kit } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    root.innerHTML = '<b data-tk-hover="x"></b>'
    document.body.append(root)
    const handle = kit.attach('tk-hover', root, { resolve: () => null, delay: 0 }, 'me')
    root.firstElementChild!.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(card()).toBeNull()
    handle.dispose()
    const t = setup()
    t.over(t.a, 1, 1, 'touch')
    expect(card()).toBeNull()
    t.over(t.plain)
    expect(card()).toBeNull()
    t.done()
    root.remove()
  })
  test('a resolve that throws is logged once and shows nothing', () => {
    const { kit, logs } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    root.innerHTML = '<b data-tk-hover></b><i data-tk-hover></i>'
    document.body.append(root)
    const handle = kit.attach('tk-hover', root, { resolve: () => { throw new Error('boom') }, delay: 0 }, 'me')
    for (const el of [root.children[0]!, root.children[1]!]) el.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(logs.filter((l) => l.includes('boom')).length).toBe(1)
    expect(card()).toBeNull()
    handle.dispose()
    root.remove()
  })
  test('works for SVG marks and a custom selector; a bad selector falls back with a warning', () => {
    const { kit, logs } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    dot.setAttribute('class', 'pt')
    svg.append(dot)
    root.append(svg)
    document.body.append(root)
    const handle = kit.attach('tk-hover', root, { resolve: () => 'point', selector: '.pt', delay: 0 }, 'me')
    dot.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(card()!.textContent).toBe('point')
    handle.update({ selector: '[[nope' })
    expect(shown()).toBe(false)
    expect(logs.some((l) => l.includes(':warn:') && l.includes('[[nope'))).toBe(true)
    handle.dispose()
    root.remove()
  })
  test('text from resolve is text, never markup', () => {
    const { kit } = newKit()
    kit.register('tk', true, hover)
    const root = document.createElement('div')
    root.innerHTML = '<b data-tk-hover></b>'
    document.body.append(root)
    const handle = kit.attach('tk-hover', root, { resolve: () => ({ title: TRAP, body: TRAP, rows: [{ label: TRAP, value: TRAP, color: TRAP }], footer: TRAP }), delay: 0 }, 'me')
    root.firstElementChild!.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(card()!.querySelector('img, script')).toBeNull()
    expect(card()!.querySelector('.tk-hover-title')!.textContent).toBe(TRAP)
    expect((globalThis as { __trap?: number }).__trap).toBeUndefined()
    handle.dispose()
    root.remove()
  })
})

describe('tk-delta', () => {
  test('formats a change with its sign, unit, colour and spoken label', () => {
    expect(formatDelta(3.24, { format: 'percent' })).toEqual({ direction: 'up', tone: 'ok', glyph: '▲', text: '+3.2%', label: 'up 3.2 percent' })
    expect(formatDelta(-1.5, { format: 'points', precision: 2 })).toEqual({ direction: 'down', tone: 'danger', glyph: '▼', text: '−1.50 pts', label: 'down 1.50 points' })
    expect(formatDelta(1234.5, { precision: 0, prefix: '$', suffix: ' saved' })).toMatchObject({ text: '+$1,235 saved', label: 'up $1,235 saved' })
  })
  test('which direction is good decides the tone', () => {
    expect(formatDelta(2, { good: 'down' }).tone).toBe('danger')
    expect(formatDelta(-2, { good: 'down' }).tone).toBe('ok')
    expect(formatDelta(-2, { good: 'none' }).tone).toBe('neutral')
  })
  test('nothing, and changes that round to nothing or are under the epsilon, are neutral', () => {
    expect(formatDelta(null)).toEqual({ direction: 'none', tone: 'neutral', glyph: '', text: '–', label: 'no value' })
    expect(formatDelta(Number.NaN).direction).toBe('none')
    expect(formatDelta(0.04, { format: 'percent' })).toEqual({ direction: 'flat', tone: 'neutral', glyph: '–', text: '0%', label: 'no change' })
    expect(formatDelta(0, {})).toMatchObject({ direction: 'flat', text: '0' })
    expect(formatDelta(-0.4, { zeroEpsilon: 0.5 }).direction).toBe('flat')
    expect(formatDelta(0.6, { zeroEpsilon: 0.5 }).direction).toBe('up')
  })
  test('precision is kept to 0 to 4 decimals', () => {
    expect(formatDelta(1.23456789, { precision: 9 }).text).toBe('+1.2346')
    expect(formatDelta(1.6, { precision: -3 }).text).toBe('+2')
  })
  test('the badge is an image named by its label; updates change the same nodes', () => {
    const { root, handle } = make(delta, { value: 3.2, format: 'percent' })
    expect(root.getAttribute('role')).toBe('img')
    expect(root.getAttribute('aria-label')).toBe('up 3.2 percent')
    expect(root.getAttribute('data-tone')).toBe('ok')
    const text = root.querySelector('.tk-delta-text')!
    handle.update({ value: -1, good: 'down' })
    expect(root.querySelector('.tk-delta-text')).toBe(text)
    expect(text.textContent).toBe('−1.0%')
    expect(root.getAttribute('data-tone')).toBe('ok')
    expect(root.getAttribute('data-direction')).toBe('down')
    handle.update({ value: null })
    expect(root.querySelector('.tk-delta-glyph')!.textContent).toBe('')
    handle.dispose()
  })
  test('prefix and suffix are text', () => {
    const { root, handle } = make(delta, { value: 1, prefix: TRAP, suffix: TRAP })
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.textContent).toContain(TRAP)
    handle.dispose()
  })
})

describe('tk-status-pill', () => {
  test('tone, size and dot are attributes; updates keep the nodes', () => {
    const { root, handle } = make(statusPill, { label: 'Running', tone: 'running' })
    expect(root.getAttribute('data-tone')).toBe('running')
    expect(root.getAttribute('data-size')).toBe('m')
    expect(root.getAttribute('data-dot')).toBe('true')
    expect(root.hasAttribute('role')).toBe(false)
    const label = root.querySelector('.tk-status-pill-label')!
    handle.update({ label: 'Failed', tone: 'danger', dot: false, size: 's', live: true })
    expect(root.querySelector('.tk-status-pill-label')).toBe(label)
    expect(label.textContent).toBe('Failed')
    expect(root.getAttribute('data-tone')).toBe('danger')
    expect(root.getAttribute('data-dot')).toBe('false')
    expect(root.getAttribute('data-size')).toBe('s')
    expect(root.getAttribute('role')).toBe('status')
    handle.update({ live: false })
    expect(root.hasAttribute('role')).toBe(false)
    handle.dispose()
  })
  test('the running pulse follows the motion setting and stops for reduced motion', () => {
    const css = statusPill.css!
    expect(css).toMatch(/\[data-tone='running'\] \.tk-status-pill-dot \{ animation: [^;]*var\(--tk-motion-loop\)/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.tk-status-pill-dot \{ animation: none; \} \}/)
  })
  test('an unknown tone falls back to neutral; the label is text', () => {
    const { root, handle, logs } = make(statusPill, { label: TRAP, tone: 'purple' })
    expect(root.getAttribute('data-tone')).toBe('neutral')
    expect(logs.some((l) => l.includes('tone should be one of'))).toBe(true)
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.textContent).toBe(TRAP)
    handle.dispose()
  })
})

describe('tk-kpi', () => {
  test('values: numbers formatted, text as given, nothing as a dash', () => {
    expect(kpiValueText(12840)).toBe('12,840')
    expect(kpiValueText('n/a')).toBe('n/a')
    expect(kpiValueText(undefined)).toBe('–')
    expect(kpiValueText('  ')).toBe('–')
  })
  test('a tk-delta is made only once a delta is given, then updated in place and hidden when it goes', () => {
    const { root, handle } = make(kpi, { label: 'Requests', value: 5 })
    const box = root.querySelector<HTMLElement>('.tk-kpi-delta')!
    expect(box.querySelector('[data-tk-component="tk-delta"]')).toBeNull()
    expect(box.hidden).toBe(true)
    handle.update({ delta: 3.2 })
    const badge = box.querySelector('.tk-delta')!
    expect(badge.getAttribute('aria-label')).toBe('up 3.2 percent')
    expect(box.hidden).toBe(false)
    handle.update({ delta: -2, deltaGood: 'down', deltaFormat: 'number' })
    expect(box.querySelector('.tk-delta')).toBe(badge)
    expect(badge.getAttribute('aria-label')).toBe('down 2.0')
    expect(badge.getAttribute('data-tone')).toBe('ok')
    handle.update({ delta: null })
    expect(box.hidden).toBe(true)
    handle.dispose()
  })
  test('unit and note show only when given; tone and align are attributes; nodes are kept', () => {
    const { root, handle } = make(kpi, { label: 'Latency', value: 12.5 })
    const value = root.querySelector('.tk-kpi-value')!
    expect(value.textContent).toBe('12.5')
    expect(root.querySelector<HTMLElement>('.tk-kpi-unit')!.hidden).toBe(true)
    expect(root.querySelector<HTMLElement>('.tk-kpi-note')!.hidden).toBe(true)
    handle.update({ value: 'slow', unit: 'ms', note: 'p95', tone: 'warn', align: 'center' })
    expect(root.querySelector('.tk-kpi-value')).toBe(value)
    expect(value.textContent).toBe('slow')
    expect(root.querySelector('.tk-kpi-unit')!.textContent).toBe('ms')
    expect(root.querySelector<HTMLElement>('.tk-kpi-note')!.hidden).toBe(false)
    expect(root.getAttribute('data-tone')).toBe('warn')
    expect(root.getAttribute('data-align')).toBe('center')
    handle.update({ value: null })
    expect(root.hasAttribute('data-empty')).toBe(true)
    handle.dispose()
  })
  test('the value is large, in the text scale, with tabular figures', () => {
    expect(kpi.css!).toContain('calc(22px * var(--tk-text-scale))')
    expect(kpi.css!).toMatch(/\.tk-kpi-value \{[^}]*tabular-nums/)
  })
  test('text is text', () => {
    const { root, handle } = make(kpi, { label: TRAP, value: TRAP, unit: TRAP, note: TRAP })
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.querySelector('.tk-kpi-value')!.textContent).toBe(TRAP)
    handle.dispose()
  })
})

describe('tk-empty-state', () => {
  test('the action button fires "action" (callback and DOM event)', () => {
    const seen: unknown[] = []
    const { root, handle } = make(emptyState, { title: 'None', action: 'Add one', onAction: () => seen.push('cb') })
    handle.el.addEventListener('tk-action', () => seen.push('event'))
    root.querySelector<HTMLButtonElement>('.tk-empty-state-action')!.click()
    expect(seen).toEqual(['cb', 'event'])
    expect(root.getAttribute('role')).toBe('status')
    handle.dispose()
  })
  test('pieces without content are hidden; an icon that is not path data is not drawn', () => {
    const { root, handle } = make(emptyState, { title: 'Nothing', icon: 'url(https://example.com/x.svg)' })
    expect(root.querySelector<HTMLElement>('.tk-empty-state-action')!.hidden).toBe(true)
    expect(root.querySelector<HTMLElement>('.tk-empty-state-text')!.hidden).toBe(true)
    const icon = root.querySelector('svg')!
    expect(icon.hasAttribute('hidden')).toBe(true)
    handle.update({ icon: 'M4 6h16' })
    expect(root.querySelector('svg')).toBe(icon)
    expect(icon.hasAttribute('hidden')).toBe(false)
    expect(icon.querySelector('path')!.getAttribute('d')).toBe('M4 6h16')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    handle.dispose()
  })
  test('text is text', () => {
    const { root, handle } = make(emptyState, { title: TRAP, text: TRAP, action: TRAP, icon: TRAP })
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.querySelector('.tk-empty-state-title')!.textContent).toBe(TRAP)
    handle.dispose()
  })
})

describe('tk-icon-label', () => {
  test('Markdown help is read as plain words', () => {
    expect(plainHelp('**Bold** and `code`, see [the guide](https://x.y)\n- one\n# Head')).toBe('Bold and code, see the guide one Head')
  })
  test('the help is the icon\'s title (Tinkr\'s tooltip shows it), focusable, read as its label', () => {
    const { root, handle } = make(iconLabel, { label: 'Retries', help: 'How many times.' })
    const help = root.querySelector<HTMLElement>('.tk-icon-label-help')!
    expect(help.getAttribute('title')).toBe('How many times.')
    expect(help.getAttribute('tabindex')).toBe('0')
    expect(help.getAttribute('role')).toBe('img')
    expect(help.getAttribute('aria-label')).toBe('How many times.')
    expect(help.hasAttribute('data-tk-tip')).toBe(false)
    handle.update({ help: '**Bold** help', helpFormat: 'markdown' })
    expect(root.querySelector('.tk-icon-label-help')).toBe(help)
    expect(help.getAttribute('data-tk-tip')).toBe('markdown')
    expect(help.getAttribute('aria-label')).toBe('Help for Retries')
    expect(help.getAttribute('aria-description')).toBe('Bold help')
    handle.update({ help: '' })
    expect(help.hidden).toBe(true)
    expect(help.hasAttribute('title')).toBe(false)
    expect(help.hasAttribute('tabindex')).toBe(false)
    handle.dispose()
  })
  test('with `for` it is a real <label for>; without, a span; the text and marks move across', () => {
    const { root, handle } = make(iconLabel, { label: 'Name', required: true })
    expect(root.querySelector('label')).toBeNull()
    const req = root.querySelector<HTMLElement>('.tk-icon-label-req')!
    expect(req.hidden).toBe(false)
    expect(root.querySelector('.tk-icon-label-sr')!.textContent).toBe(' (required)')
    handle.update({ for: 'name-input' })
    const label = root.querySelector('label')!
    expect(label.getAttribute('for')).toBe('name-input')
    expect(label.textContent).toBe('Name* (required)')
    expect(label.contains(req)).toBe(true)
    // The help icon stays outside the label, so pressing it doesn't focus the control.
    expect(label.nextElementSibling!.classList.contains('tk-icon-label-help')).toBe(true)
    handle.update({ for: 'other' })
    expect(root.querySelector('label')).toBe(label)
    handle.update({ for: '', required: false })
    expect(root.querySelector('label')).toBeNull()
    expect(root.querySelector('.tk-icon-label-text')!.textContent).toBe('Name* (required)')
    expect(req.hidden).toBe(true)
    handle.dispose()
  })
  test('text is text', () => {
    const { root, handle } = make(iconLabel, { label: TRAP, help: TRAP, helpFormat: 'markdown' })
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.querySelector('.tk-icon-label-text')!.textContent).toContain(TRAP)
    handle.dispose()
  })
})

describe('tk-inline-bar', () => {
  test('the fraction is kept inside 0..1, and an empty range is 0', () => {
    expect(barFraction(0.5, 0, 1)).toBe(0.5)
    expect(barFraction(15, 10, 20)).toBe(0.5)
    expect(barFraction(-3, 0, 1)).toBe(0)
    expect(barFraction(9, 0, 1)).toBe(1)
    expect(barFraction(1, 5, 5)).toBe(0)
    expect(barFraction(Number.NaN, 0, 1)).toBe(0)
    expect(barValueText(0.426, 0, 1, 'percent')).toBe('43%')
    expect(barValueText(1234, 0, 2000, 'number')).toBe('1,234')
  })
  test('a meter whose fill is a CSS variable; updates change the variable, not the nodes', () => {
    const { root, handle } = make(inlineBar, { value: 0.25, label: 'Disk' })
    const fill = root.querySelector<HTMLElement>('.tk-inline-bar-fill')!
    expect(fill.style.getPropertyValue('--v')).toBe('0.25')
    expect(root.getAttribute('role')).toBe('meter')
    expect(root.getAttribute('aria-valuenow')).toBe('0.25')
    expect(root.getAttribute('aria-valuemin')).toBe('0')
    expect(root.getAttribute('aria-valuemax')).toBe('1')
    expect(root.getAttribute('aria-label')).toBe('Disk')
    expect(root.querySelector<HTMLElement>('.tk-inline-bar-value')!.hidden).toBe(true)
    handle.update({ value: 30, max: 40, min: 0, showValue: true, format: 'percent', tone: 'warn', height: 'l' })
    expect(root.querySelector('.tk-inline-bar-fill')).toBe(fill)
    expect(fill.style.getPropertyValue('--v')).toBe('0.75')
    expect(root.querySelector('.tk-inline-bar-value')!.textContent).toBe('75%')
    expect(root.getAttribute('aria-valuetext')).toBe('75%')
    expect(root.getAttribute('data-tone')).toBe('warn')
    expect(root.getAttribute('data-height')).toBe('l')
    handle.update({ value: 99 })
    expect(root.getAttribute('aria-valuenow')).toBe('40')
    expect(fill.style.getPropertyValue('--v')).toBe('1')
    handle.dispose()
  })
  test('the label is text', () => {
    const { root, handle } = make(inlineBar, { value: 1, label: TRAP })
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.querySelector('.tk-inline-bar-label')!.textContent).toBe(TRAP)
    handle.dispose()
  })
})

describe('tk-range-bar', () => {
  test('geometry: start, width and point as fractions; a reversed range is swapped and clamped', () => {
    expect(rangeGeometry(12, 30, 18, 0, 40)).toEqual({ start: 0.3, width: 0.45, point: 0.45 })
    expect(rangeGeometry(30, 12, null, 0, 40)).toEqual({ start: 0.3, width: 0.45, point: null })
    expect(rangeGeometry(-10, 50, 99, 0, 40)).toEqual({ start: 0, width: 1, point: 1 })
  })
  test('it is described in numbers', () => {
    expect(describeRange({ low: 30, high: 12, point: 18, min: 0, max: 40, label: 'Latency' })).toBe('Latency: 12 to 30, marked at 18 (scale 0 to 40)')
    expect(describeRange({ low: 0.2, high: 0.5, min: 0, max: 1 })).toBe('0.2 to 0.5 (scale 0 to 1)')
  })
  test('CSS variables place the range and the point; no point hides the tick', () => {
    const { root, handle } = make(rangeBar, { low: 12, high: 30, point: 18, min: 0, max: 40, label: '12–30 ms' })
    const fill = root.querySelector<HTMLElement>('.tk-range-bar-fill')!
    const mark = root.querySelector<HTMLElement>('.tk-range-bar-mark')!
    expect(fill.style.getPropertyValue('--a')).toBe('0.3')
    expect(fill.style.getPropertyValue('--w')).toBe('0.45')
    expect(mark.style.getPropertyValue('--p')).toBe('0.45')
    expect(mark.hidden).toBe(false)
    expect(root.getAttribute('role')).toBe('img')
    expect(root.getAttribute('aria-label')).toBe('12–30 ms: 12 to 30, marked at 18 (scale 0 to 40)')
    handle.update({ point: null, tone: 'ok' })
    expect(root.querySelector('.tk-range-bar-mark')).toBe(mark)
    expect(mark.hidden).toBe(true)
    expect(root.getAttribute('data-tone')).toBe('ok')
    handle.dispose()
  })
  test('the label is text', () => {
    const { root, handle } = make(rangeBar, { low: 0, high: 1, label: TRAP })
    expect(root.querySelector('img, script')).toBeNull()
    expect(root.querySelector('.tk-range-bar-label')!.textContent).toBe(TRAP)
    handle.dispose()
  })
})
