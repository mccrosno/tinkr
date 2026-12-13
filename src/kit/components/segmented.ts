// tk-segmented: one choice from a few, as a row of buttons. The reference component: it
// uses only the public contract (`ComponentDefinition`), so a plugin could have written it.
//
// How to read it as a pattern:
//  - one delegated listener per event type on the root, never one per option;
//  - state is in attributes (aria-checked, data-tk-state), so CSS and themes follow it;
//  - `update` touches only what changed, and rebuilds the buttons only when `options` did;
//  - the radiogroup keyboard model: one tab stop, arrows move and select.

import type { ComponentDefinition } from '../../plugins/api'

interface Option {
  value: string
  label: string
  title?: string
  disabled?: boolean
}

/** Strings or { value, label } objects → options. Bad entries are dropped. */
export function normalizeOptions(raw: unknown): Option[] {
  if (!Array.isArray(raw)) return []
  const out: Option[] = []
  for (const item of raw) {
    if (typeof item === 'string' || typeof item === 'number') out.push({ value: String(item), label: String(item) })
    else if (item && typeof item === 'object' && 'value' in item) {
      const o = item as Record<string, unknown>
      out.push({ value: String(o.value), label: String(o.label ?? o.value), title: typeof o.title === 'string' ? o.title : undefined, disabled: o.disabled === true })
    }
  }
  return out
}

const sameOptions = (a: Option[], b: Option[]) => a.length === b.length && a.every((o, i) => o.value === b[i]!.value && o.label === b[i]!.label && o.title === b[i]!.title && o.disabled === b[i]!.disabled)

export const segmented: ComponentDefinition = {
  name: 'segmented',
  version: '1.0.0',
  docs: 'One choice from a few options, as a row of buttons.',
  props: {
    options: { type: 'array', required: true, description: 'Strings, or { value, label, title?, disabled? }.' },
    value: { type: 'string', description: 'The chosen option\'s value.' },
    size: { type: 'enum', values: ['s', 'm'], default: 'm', description: 'Button size.' },
    disabled: { type: 'boolean', default: false },
    label: { type: 'string', description: 'What the control is for, read by screen readers.' },
  },
  events: ['change'],
  parts: { root: 'The control', option: 'One button (data-tk-state="selected" on the chosen one)' },
  tokens: { '--tk-seg-gap': 'Space between buttons', '--tk-seg-bg': 'Background of the track', '--tk-seg-selected-bg': 'Background of the chosen button', '--tk-seg-selected-text': 'Text of the chosen button' },
  example: { options: [{ value: 'a', label: 'Overview' }, { value: 'b', label: 'Details' }, { value: 'c', label: 'Raw' }], value: 'a', label: 'View' },
  css: `
.tk-seg { display: inline-flex; flex-wrap: wrap; max-width: 100%; gap: var(--tk-seg-gap, 2px); padding: 2px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-seg-bg, var(--tk-surface-2)); vertical-align: middle; }
.tk-seg-opt { flex: 0 1 auto; min-width: 0; min-height: calc(var(--tk-control-height) - 10px); padding: 0 11px; overflow: hidden; border: 0; border-radius: max(0px, calc(var(--tk-radius-control) - 2px)); background: transparent; color: var(--tk-text-muted); font: inherit; font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; cursor: pointer; transition: background-color calc(0.1s * var(--tk-motion)), color calc(0.1s * var(--tk-motion)); }
.tk-seg[data-size='s'] .tk-seg-opt { min-height: 20px; padding: 0 8px; font-size: calc(11px * var(--tk-text-scale)); }
.tk-seg-opt:hover:not(:disabled):not([aria-checked='true']) { color: var(--tk-text); background: color-mix(in srgb, var(--tk-text) 8%, transparent); }
.tk-seg-opt[aria-checked='true'] { background: var(--tk-seg-selected-bg, var(--tk-accent)); color: var(--tk-seg-selected-text, var(--tk-on-accent)); }
.tk-seg-opt:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
.tk-seg-opt:disabled, .tk-seg[aria-disabled='true'] .tk-seg-opt { opacity: 0.5; cursor: default; }
`,
  create(props, ctx) {
    let options = normalizeOptions(props.options)
    let value = props.value as string | undefined
    const root = ctx.h('div.tk-seg', { role: 'radiogroup', 'data-tk-part': 'component.tk-segmented.root' })
    const buttons = new Map<string, HTMLButtonElement>()

    function build() {
      buttons.clear()
      const kids = options.map((o) => {
        const b = ctx.h('button.tk-seg-opt', { type: 'button', role: 'radio', text: o.label, title: o.title, 'data-value': o.value, 'data-tk-part': 'component.tk-segmented.option' }) as HTMLButtonElement
        buttons.set(o.value, b)
        return b
      })
      root.replaceChildren(...kids)
    }

    function paint() {
      // One tab stop: the chosen button, or the first enabled one when nothing is chosen.
      const stop = options.find((o) => o.value === value && !o.disabled) ?? options.find((o) => !o.disabled)
      for (const o of options) {
        const b = buttons.get(o.value)!
        const on = o.value === value
        b.setAttribute('aria-checked', String(on))
        b.setAttribute('data-tk-state', on ? 'selected' : 'idle')
        b.tabIndex = stop === o ? 0 : -1
        b.disabled = !!o.disabled || props.disabled === true
      }
      root.setAttribute('aria-disabled', String(props.disabled === true))
    }

    function head() {
      root.setAttribute('data-size', String(props.size))
      if (props.label) root.setAttribute('aria-label', String(props.label))
      else root.removeAttribute('aria-label')
    }

    function choose(next: string) {
      if (next === value) return
      value = next
      paint()
      ctx.emit('change', next)
    }

    // One listener for every button: the target says which was pressed.
    root.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('.tk-seg-opt')
      if (b && !b.disabled && root.contains(b)) choose(b.dataset.value!)
    }, { signal: ctx.signal })
    root.addEventListener('keydown', (e: Event) => {
      const key = (e as KeyboardEvent).key
      const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
      const enabled = options.filter((o) => !o.disabled)
      if (!enabled.length) return
      let next: Option | undefined
      if (key in keys) {
        const at = enabled.findIndex((o) => o.value === (document.activeElement as HTMLElement | null)?.dataset?.value)
        next = enabled[(at + keys[key]! + enabled.length) % enabled.length]
      } else if (key === 'Home') next = enabled[0]
      else if (key === 'End') next = enabled[enabled.length - 1]
      if (!next) return
      e.preventDefault()
      choose(next.value)
      buttons.get(next.value)?.focus()
    }, { signal: ctx.signal })

    build()
    head()
    paint()

    return {
      el: root,
      update(next) {
        props = next
        value = next.value as string | undefined
        const fresh = normalizeOptions(next.options)
        if (!sameOptions(fresh, options)) {
          options = fresh
          build()
        }
        head()
        paint()
      },
    }
  },
}
