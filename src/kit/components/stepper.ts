// tk-number-stepper: a number field with − and + buttons and optional quick picks.
//
// The field is a plain text input (inputmode="decimal") with role="spinbutton", so the
// browser never rewrites what is typed the way <input type="number"> does. What is typed is
// read only when it is committed (Enter, leaving the field, a step), never per keystroke:
// then it is parsed, rounded to `precision`, kept within min/max, or put back if it isn't a
// number. `change` fires only when the committed number is different.
//
// The − and + buttons are out of the tab order (the arrow keys do the same from the field),
// and pressing them doesn't take focus from it, so half-typed text is stepped from.

import type { ComponentDefinition } from '../../plugins/api'

/** Decimals kept at most; more than this is noise in a double. */
export const MAX_DECIMALS = 10

/** How many decimals `n` is written with (0.25 → 2, 1e-7 → 7). */
export function decimalsOf(n: number): number {
  if (!Number.isFinite(n)) return 0
  const text = String(Math.abs(n))
  const exp = /e([+-]\d+)$/i.exec(text)
  const mantissa = exp ? text.slice(0, exp.index) : text
  const fraction = mantissa.split('.')[1]?.length ?? 0
  const decimals = exp ? fraction - Number(exp[1]) : fraction
  return Math.max(0, Math.min(MAX_DECIMALS, decimals))
}

/**
 * What the user typed → a number, or null. Accepts a typographic minus, spaces, a
 * trailing unit ("12 px" when the unit is "px"), thousands commas ("1,000") and a
 * decimal comma ("1,5").
 */
export function parseNumber(text: string, unit = ''): number | null {
  let t = text.trim().replace(/−/g, '-')
  const u = unit.trim().toLowerCase()
  if (u && t.toLowerCase().endsWith(u)) t = t.slice(0, t.length - u.length)
  t = t.replace(/\s+/g, '')
  if (/^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(t)) t = t.replace(/,/g, '')
  else if (!t.includes('.') && /^[+-]?\d*,\d+$/.test(t)) t = t.replace(',', '.')
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

export interface StepRules {
  min?: number
  max?: number
  step: number
  precision: number
}

/** Rounded to `decimals` (without a -0), using the same rounding as display. */
export function roundTo(n: number, decimals: number): number {
  const out = Number(n.toFixed(Math.max(0, Math.min(MAX_DECIMALS, decimals))))
  return out === 0 ? 0 : out
}

/** Rounded, then kept within min and max (which win over the rounding). */
export function settle(n: number, rules: StepRules): number {
  let out = roundTo(n, rules.precision)
  if (rules.min !== undefined && out < rules.min) out = rules.min
  if (rules.max !== undefined && out > rules.max) out = rules.max
  return out
}

/**
 * One press of − or + (`times` is 10 with Shift). With no value yet the first press only
 * fills one in: 0, or the nearest limit when 0 is outside them.
 */
export function stepFrom(current: number | undefined, direction: 1 | -1, times: number, rules: StepRules): number {
  if (current === undefined) return settle(0, rules)
  return settle(current + direction * rules.step * times, rules)
}

/** The text a number shows as: fixed decimals, nothing for no value. */
export function formatNumber(n: number | undefined, decimals: number): string {
  if (n === undefined || !Number.isFinite(n)) return ''
  return roundTo(n, decimals).toFixed(Math.max(0, Math.min(MAX_DECIMALS, decimals)))
}

/** The rules the props describe: a step above 0, and precision from the step unless given. */
export function rulesOf(props: Record<string, unknown>): StepRules {
  const step = typeof props.step === 'number' && props.step > 0 ? props.step : 1
  const precision = typeof props.precision === 'number' ? Math.max(0, Math.min(MAX_DECIMALS, Math.round(props.precision))) : decimalsOf(step)
  const min = typeof props.min === 'number' ? props.min : undefined
  const max = typeof props.max === 'number' ? props.max : undefined
  return { min, max, step, precision }
}

/** Quick picks: finite numbers only, at most 24. */
export function normalizeQuick(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const out: number[] = []
  for (const v of raw) {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
    if (typeof n === 'number' && Number.isFinite(n)) out.push(n)
    if (out.length >= 24) break
  }
  return out
}

const sameNumbers = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i])
const numberOrUndefined = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export const numberStepper: ComponentDefinition = {
  name: 'number-stepper',
  version: '1.0.0',
  docs: 'A number field with − and + buttons, arrow keys (Shift for ten steps) and optional quick picks. What is typed is checked when it is committed.',
  props: {
    value: { type: 'number', description: 'The number; leave out for an empty field.' },
    min: { type: 'number' },
    max: { type: 'number' },
    step: { type: 'number', default: 1, description: 'How much − and + change it.' },
    precision: { type: 'number', description: 'Decimals kept; by default as many as `step` has.' },
    unit: { type: 'string', description: 'Shown after the field ("px", "runs").' },
    quick: { type: 'array', description: 'Numbers shown as small buttons that set the value.' },
    placeholder: { type: 'string' },
    label: { type: 'string', description: 'What the number is, read by screen readers.' },
    disabled: { type: 'boolean', default: false },
  },
  events: ['change', 'input'],
  vmodel: { prop: 'value', event: 'change' },
  parts: {
    root: 'The control',
    input: 'The text field (role="spinbutton")',
    decrement: 'The − button',
    increment: 'The + button',
    unit: 'The unit after the field',
    quick: 'The row of quick picks',
    pick: 'One quick pick (aria-current="true" on the one equal to the value)',
  },
  tokens: {
    '--tk-stepper-gap': 'Space between the field, buttons and quick picks',
    '--tk-stepper-basis': 'Width the field and its buttons start from before wrapping the quick picks below',
    '--tk-stepper-current': 'Colour marking the quick pick equal to the value',
  },
  example: { value: 200, min: 1, max: 5000, step: 10, unit: 'runs', quick: [20, 100, 200, 500], label: 'Runs' },
  css: `
.tk-stepper { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-stepper-gap, 4px 8px); min-width: 0; color: var(--tk-text); font-size: calc(13px * var(--tk-text-scale)); font-variant-numeric: tabular-nums; }
.tk-stepper-row { display: flex; flex: 1 1 var(--tk-stepper-basis, 150px); align-items: center; gap: 4px; min-width: 0; }
.tk-stepper-input { flex: 1 1 56px; width: 100%; min-width: 0; min-height: var(--tk-control-height); margin: 0; padding: 3px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface); color: inherit; font: inherit; text-align: end; }
.tk-stepper-input::placeholder { color: var(--tk-text-muted); opacity: 1; }
.tk-stepper-input:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.tk-stepper-input:focus { border-color: var(--tk-accent); }
.tk-stepper-input:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
.tk-stepper-input:disabled { opacity: 0.5; cursor: default; }
.tk-stepper-unit { flex: 0 1 auto; min-width: 0; overflow: hidden; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
.tk-stepper-btn { display: inline-grid; flex: none; place-items: center; width: var(--tk-control-height); height: var(--tk-control-height); margin: 0; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface-2); color: inherit; transition: border-color calc(0.1s * var(--tk-motion)); }
.tk-stepper-btn:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.tk-stepper-btn > svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
.tk-stepper-quick { display: flex; flex: 0 1 auto; flex-wrap: wrap; gap: 4px; min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-stepper-pick { min-height: calc(var(--tk-control-height) - 8px); margin: 0; padding: 0 9px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: transparent; color: inherit; font: inherit; transition: border-color calc(0.1s * var(--tk-motion)), background-color calc(0.1s * var(--tk-motion)); }
.tk-stepper-pick:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.tk-stepper-pick[aria-current='true'] { border-color: var(--tk-stepper-current, var(--tk-accent)); background: color-mix(in srgb, var(--tk-stepper-current, var(--tk-accent)) 16%, transparent); }
.tk-stepper-btn:focus-visible, .tk-stepper-pick:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
`,
  create(props, ctx) {
    let rules = rulesOf(props)
    let committed = numberOrUndefined(props.value)
    let quick = normalizeQuick(props.quick)
    /** The text was typed since the last commit (so it is read on the next one). */
    let editing = false

    const icon = (d: string) => ctx.svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, ctx.svg('path', { d }))
    const input = ctx.h('input.tk-stepper-input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', role: 'spinbutton', 'data-tk-part': 'component.tk-number-stepper.input' }) as HTMLInputElement
    const unit = ctx.h('span.tk-stepper-unit', { 'aria-hidden': 'true', 'data-tk-part': 'component.tk-number-stepper.unit' })
    const dec = ctx.h('button.tk-stepper-btn', { type: 'button', tabindex: '-1', 'aria-label': 'Decrease', 'data-act': 'dec', 'data-tk-part': 'component.tk-number-stepper.decrement' }, icon('M3.5 8h9')) as HTMLButtonElement
    const inc = ctx.h('button.tk-stepper-btn', { type: 'button', tabindex: '-1', 'aria-label': 'Increase', 'data-act': 'inc', 'data-tk-part': 'component.tk-number-stepper.increment' }, icon('M3.5 8h9M8 3.5v9')) as HTMLButtonElement
    const row = ctx.h('span.tk-stepper-row', null, input, unit, dec, inc)
    const picks = ctx.h('span.tk-stepper-quick', { role: 'group', 'aria-label': 'Quick picks', 'data-tk-part': 'component.tk-number-stepper.quick' })
    const root = ctx.h('div.tk-stepper', { 'data-tk-part': 'component.tk-number-stepper.root' }, row)

    function buildQuick() {
      const kids = quick.map((n) => ctx.h('button.tk-stepper-pick', { type: 'button', text: String(n), 'data-act': 'pick', 'data-value': String(n), 'data-tk-part': 'component.tk-number-stepper.pick' }))
      picks.replaceChildren(...kids)
      if (quick.length) root.append(picks)
      else picks.remove()
    }

    /** Show the committed number in the field (unless it already says that). */
    function show() {
      const text = formatNumber(committed, rules.precision)
      if (input.value !== text) input.value = text
    }

    function paint() {
      const disabled = props.disabled === true
      const words = typeof props.unit === 'string' ? props.unit : ''
      if (unit.textContent !== words) unit.textContent = words
      unit.hidden = !words
      input.disabled = disabled
      const placeholder = typeof props.placeholder === 'string' ? props.placeholder : ''
      if (input.placeholder !== placeholder) input.placeholder = placeholder
      setOrDrop('aria-label', typeof props.label === 'string' && props.label ? props.label : undefined)
      setOrDrop('aria-valuenow', committed)
      setOrDrop('aria-valuemin', rules.min)
      setOrDrop('aria-valuemax', rules.max)
      setOrDrop('aria-valuetext', committed !== undefined && words ? `${formatNumber(committed, rules.precision)} ${words}` : undefined)
      dec.disabled = disabled || (committed !== undefined && rules.min !== undefined && committed <= rules.min)
      inc.disabled = disabled || (committed !== undefined && rules.max !== undefined && committed >= rules.max)
      for (const b of picks.querySelectorAll<HTMLButtonElement>('.tk-stepper-pick')) {
        b.disabled = disabled
        if (Number(b.dataset.value) === committed) b.setAttribute('aria-current', 'true')
        else b.removeAttribute('aria-current')
      }
    }

    function setOrDrop(name: string, value: string | number | undefined) {
      if (value === undefined) input.removeAttribute(name)
      else input.setAttribute(name, String(value))
    }

    /** Make `n` the value. Everything is updated before `change`, which may update us back. */
    function commitNumber(n: number) {
      editing = false
      const changed = n !== committed
      committed = n
      show()
      paint()
      if (changed) ctx.emit('change', n)
    }

    /** Read the field: a number is kept (rounded and within limits), anything else put back. */
    function commitText() {
      if (!editing) return
      const n = parseNumber(input.value, typeof props.unit === 'string' ? props.unit : '')
      if (n === null) {
        editing = false
        show()
        return
      }
      commitNumber(settle(n, rules))
    }

    /** The number to step from: what is typed, if it is a number, else the value. */
    function base(): number | undefined {
      if (!editing) return committed
      const n = parseNumber(input.value, typeof props.unit === 'string' ? props.unit : '')
      return n === null ? committed : n
    }

    function step(direction: 1 | -1, times: number) {
      if (props.disabled === true) return
      commitNumber(stepFrom(base(), direction, times, rules))
    }

    root.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button[data-act]')
      if (!b || b.disabled || !root.contains(b) || props.disabled === true) return
      const act = b.dataset.act
      const times = (e as MouseEvent).shiftKey ? 10 : 1
      if (act === 'dec') step(-1, times)
      else if (act === 'inc') step(1, times)
      else if (act === 'pick') commitNumber(settle(Number(b.dataset.value), rules))
    }, { signal: ctx.signal })

    // Pressing − or + keeps focus (and half-typed text) in the field.
    root.addEventListener('mousedown', (e) => {
      if ((e.target as Element).closest('.tk-stepper-btn')) e.preventDefault()
    }, { signal: ctx.signal })

    root.addEventListener('input', (e) => {
      if (e.target !== input) return
      editing = true
      ctx.emit('input', input.value)
    }, { signal: ctx.signal })

    root.addEventListener('keydown', (e) => {
      if (e.target !== input) return
      const k = e as KeyboardEvent
      const keys: Record<string, [1 | -1, number]> = { ArrowUp: [1, 1], ArrowDown: [-1, 1], PageUp: [1, 10], PageDown: [-1, 10] }
      const move = keys[k.key]
      if (move) {
        e.preventDefault()
        step(move[0], k.shiftKey ? move[1] * 10 : move[1])
      } else if (k.key === 'Enter') {
        e.preventDefault()
        commitText()
      } else if (k.key === 'Escape' && editing) {
        // Put back what was there; only then is Escape ours (otherwise a dialog may want it).
        e.preventDefault()
        e.stopPropagation()
        editing = false
        show()
      }
    }, { signal: ctx.signal })

    root.addEventListener('focusout', (e) => {
      if (e.target === input) commitText()
    }, { signal: ctx.signal })

    buildQuick()
    show()
    paint()

    return {
      el: root,
      update(next, prev) {
        props = next
        rules = rulesOf(next)
        const fresh = normalizeQuick(next.quick)
        if (!sameNumbers(fresh, quick)) {
          quick = fresh
          buildQuick()
        }
        if (next.value !== prev.value) {
          // The consumer's number wins over anything half-typed.
          committed = numberOrUndefined(next.value)
          editing = false
          show()
        } else if (!editing) show() // the precision may have changed
        paint()
      },
    }
  },
}
