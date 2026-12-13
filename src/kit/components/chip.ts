// tk-chip: a small pill for a tag, a status word or a filter. Plain by default; a toggle
// button when `pressed` is true or false (aria-pressed); a plain button with `clickable`;
// and with `removable` an × button that fires `remove` (so does Delete or Backspace on it).
//
// The colours sit on the root, a <span>, and the buttons inside inherit them. Tinkr's base
// CSS gives every button `color: inherit` from a layer that comes after components', so a
// colour set on the button itself would lose; inheriting from the root never fights it.
// Class names start `tk-chip-` (plain `tk-chip` is Tinkr's global chip class).

import type { ComponentDefinition } from '../../plugins/api'

export const CHIP_TONES = ['neutral', 'accent', 'ok', 'warn', 'danger']

export const chip: ComponentDefinition = {
  name: 'chip',
  version: '1.0.0',
  docs: 'A small pill for a tag, a status or a filter: plain, a toggle (pressed), clickable, or removable with an × button.',
  props: {
    label: { type: 'string', default: '', description: 'The text.' },
    tone: { type: 'enum', values: CHIP_TONES, default: 'neutral', description: 'Its colour.' },
    pressed: { type: 'boolean', description: 'Leave out for a plain chip; true or false makes it a toggle button (aria-pressed) that flips when pressed.' },
    clickable: { type: 'boolean', default: false, description: 'A button that fires click without being a toggle.' },
    removable: { type: 'boolean', default: false, description: 'Show an × button that fires remove.' },
    disabled: { type: 'boolean', default: false },
    title: { type: 'string', description: 'A tooltip.' },
  },
  events: ['click', 'remove'],
  parts: {
    root: 'The pill (data-tone, data-tk-state="pressed" or "idle")',
    body: 'Its label area: a button when it is a toggle or clickable, otherwise a span',
    label: 'The text',
    remove: 'The × button',
  },
  tokens: {
    '--tk-chip-bg': 'Background of a neutral chip',
    '--tk-chip-text': 'Text colour of a neutral chip',
    '--tk-chip-radius': 'Corner radius',
  },
  example: { label: 'Release 2.7', tone: 'accent', removable: true },
  css: `
.tk-chip-root { --tk-chip-tone: var(--tk-text-muted); display: inline-flex; align-items: center; max-width: 100%; min-width: 0; vertical-align: middle; border: 1px solid transparent; border-radius: var(--tk-chip-radius, var(--tk-radius-control)); background: var(--tk-chip-bg, var(--tk-surface-2)); color: var(--tk-chip-text, var(--tk-text-muted)); font-size: calc(12px * var(--tk-text-scale)); line-height: 1.5; white-space: nowrap; transition: background-color calc(0.1s * var(--tk-motion)), border-color calc(0.1s * var(--tk-motion)), color calc(0.1s * var(--tk-motion)); }
.tk-chip-root[data-tone='accent'] { --tk-chip-tone: var(--tk-accent); }
.tk-chip-root[data-tone='ok'] { --tk-chip-tone: var(--tk-ok); }
.tk-chip-root[data-tone='warn'] { --tk-chip-tone: var(--tk-warn); }
.tk-chip-root[data-tone='danger'] { --tk-chip-tone: var(--tk-danger); }
.tk-chip-root:not([data-tone='neutral']) { background: color-mix(in srgb, var(--tk-chip-tone) 15%, transparent); color: color-mix(in srgb, var(--tk-chip-tone) 75%, var(--tk-text)); }
.tk-chip-root[data-interactive]:not([data-disabled]):hover { color: var(--tk-text); }
.tk-chip-root[data-tk-state='pressed'] { border-color: color-mix(in srgb, var(--tk-chip-tone) 45%, var(--tk-border)); color: var(--tk-text); }
.tk-chip-root[data-tk-state='pressed']:not([data-tone='neutral']) { background: color-mix(in srgb, var(--tk-chip-tone) 26%, transparent); }
.tk-chip-body { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; min-height: calc(var(--tk-control-height) - 10px); margin: 0; padding: 0 10px; border: 0; border-radius: inherit; background: none; color: inherit; font: inherit; line-height: inherit; text-align: start; }
.tk-chip-root[data-removable] .tk-chip-body { padding-right: 3px; }
span.tk-chip-body { cursor: inherit; }
.tk-chip-root[data-disabled] > span.tk-chip-body { opacity: 0.5; }
.tk-chip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-chip-x { display: inline-flex; flex: none; align-self: stretch; align-items: center; justify-content: center; margin: 0; padding: 0 8px 0 4px; border: 0; border-radius: inherit; background: none; color: inherit; }
.tk-chip-x > svg { width: 0.75em; height: 0.75em; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; transition: color calc(0.1s * var(--tk-motion)); }
.tk-chip-x:hover:not(:disabled) > svg { color: var(--tk-danger); }
.tk-chip-body:focus-visible, .tk-chip-x:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
`,
  create(props, ctx) {
    let pressed: boolean | null = typeof props.pressed === 'boolean' ? props.pressed : null
    const label = ctx.h('span.tk-chip-label', { 'data-tk-part': 'component.tk-chip.label' })
    const root = ctx.h('span.tk-chip-root', { 'data-tk-part': 'component.tk-chip.root' })
    let body: HTMLElement | null = null
    let x: HTMLButtonElement | null = null

    const interactive = () => pressed !== null || props.clickable === true
    const text = () => String(props.label ?? '')

    /** The label area is a button only when pressing it does something; swapped only when that changes. */
    function buildBody() {
      const asButton = interactive()
      if (body && (body.tagName === 'BUTTON') === asButton) return
      const next = asButton ? ctx.h('button.tk-chip-body', { type: 'button' }) : ctx.h('span.tk-chip-body')
      next.setAttribute('data-tk-part', 'component.tk-chip.body')
      next.append(label)
      if (body) body.replaceWith(next)
      else root.prepend(next)
      body = next
    }

    function buildRemove() {
      const want = props.removable === true
      if (want && !x) {
        const icon = ctx.svg('svg', { viewBox: '0 0 10 10', 'aria-hidden': 'true' }, ctx.svg('path', { d: 'M2 2l6 6M8 2l-6 6' }))
        x = ctx.h('button.tk-chip-x', { type: 'button', 'data-tk-part': 'component.tk-chip.remove' }, icon) as HTMLButtonElement
        root.append(x)
      } else if (!want && x) {
        x.remove()
        x = null
      }
    }

    function paint() {
      const disabled = props.disabled === true
      const words = text()
      if (label.textContent !== words) label.textContent = words
      root.setAttribute('data-tone', String(props.tone))
      root.setAttribute('data-tk-state', pressed === true ? 'pressed' : 'idle')
      root.toggleAttribute('data-interactive', interactive())
      root.toggleAttribute('data-removable', x !== null)
      root.toggleAttribute('data-disabled', disabled)
      if (props.title) root.setAttribute('title', String(props.title))
      else root.removeAttribute('title')
      if (body?.tagName === 'BUTTON') {
        const button = body as HTMLButtonElement
        if (pressed === null) button.removeAttribute('aria-pressed')
        else button.setAttribute('aria-pressed', String(pressed))
        button.disabled = disabled
      }
      if (x) {
        x.disabled = disabled
        x.setAttribute('aria-label', words ? `Remove ${words}` : 'Remove')
      }
    }

    root.addEventListener('click', (e) => {
      if (props.disabled === true) return
      const target = e.target as Node
      if (x && x.contains(target)) {
        ctx.emit('remove', text())
        return
      }
      if (!body || body.tagName !== 'BUTTON' || !body.contains(target)) return
      if (pressed === null) {
        ctx.emit('click', null)
        return
      }
      pressed = !pressed
      paint()
      ctx.emit('click', pressed)
    }, { signal: ctx.signal })

    // Delete or Backspace on a removable chip removes it, as in most tag fields.
    root.addEventListener('keydown', (e) => {
      const key = (e as KeyboardEvent).key
      if (!x || props.disabled === true || (key !== 'Delete' && key !== 'Backspace')) return
      e.preventDefault()
      ctx.emit('remove', text())
    }, { signal: ctx.signal })

    buildBody()
    buildRemove()
    paint()

    return {
      el: root,
      update(next, prev) {
        props = next
        // Only a new `pressed` moves the toggle, so other changes keep an un-echoed press.
        if (next.pressed !== prev.pressed) pressed = typeof next.pressed === 'boolean' ? next.pressed : null
        buildBody()
        buildRemove()
        paint()
      },
    }
  },
}
