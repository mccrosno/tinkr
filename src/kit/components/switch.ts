// tk-switch: an on/off toggle. It is its own `<button role="switch">`, never a checkbox:
// Tinkr styles checkboxes globally, and a plugin that restyled one for a toggle had to fight
// that with `!important`. A button also gives Space and Enter for free (they click it).
//
// The label, when there is one, sits beside the button inside the root and names it through
// aria-labelledby. One click listener on the root toggles for the button and the label
// alike, as a <label> would. Class names start `tk-switch-` (never plain `tk-switch`, which
// is Tinkr's global checkbox switch and would style the root).

import type { ComponentDefinition } from '../../plugins/api'

let seq = 0

export const switchControl: ComponentDefinition = {
  name: 'switch',
  version: '1.0.0',
  docs: 'An on/off toggle with an optional label beside it; clicking the label toggles it too.',
  props: {
    checked: { type: 'boolean', default: false, description: 'On (true) or off.' },
    label: { type: 'string', description: 'Text beside the switch, which is also its name for screen readers.' },
    hideLabel: { type: 'boolean', default: false, description: 'Keep the label for screen readers only.' },
    labelPosition: { type: 'enum', values: ['after', 'before'], default: 'after', description: 'Which side of the switch the label is on.' },
    disabled: { type: 'boolean', default: false },
  },
  events: ['change'],
  parts: {
    root: 'The switch and its label (data-tk-state="on" or "off")',
    track: 'The switch itself, a button with role="switch"',
    thumb: 'The knob that moves',
    label: 'The text beside it',
  },
  tokens: {
    '--tk-switch-on': 'Track colour when on',
    '--tk-switch-off': 'Track colour when off',
    '--tk-switch-thumb': 'Knob colour when off',
    '--tk-switch-thumb-on': 'Knob colour when on',
    '--tk-switch-gap': 'Space between the switch and its label',
  },
  example: { checked: true, label: 'Show hidden files' },
  // Sizes follow `.tk-switch` in base.css, so it looks like Tinkr's own switches.
  css: `
.tk-switch-root { display: inline-flex; align-items: center; gap: var(--tk-switch-gap, 8px); max-width: 100%; min-width: 0; vertical-align: middle; color: var(--tk-text); font-size: calc(13px * var(--tk-text-scale)); cursor: pointer; user-select: none; -webkit-user-select: none; }
.tk-switch-root[data-disabled] { cursor: default; }
.tk-switch-root[data-disabled] .tk-switch-label { opacity: 0.5; }
.tk-switch-track { position: relative; flex: none; width: 34px; height: 20px; margin: 0; padding: 0; border: 1px solid var(--tk-border); border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-switch-off, var(--tk-surface-2)); cursor: inherit; transition: background-color calc(0.12s * var(--tk-motion)), border-color calc(0.12s * var(--tk-motion)); }
.tk-switch-track[aria-checked='false']:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.tk-switch-track[aria-checked='true'] { border-color: var(--tk-switch-on, var(--tk-accent)); background: var(--tk-switch-on, var(--tk-accent)); }
.tk-switch-track:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 2px; }
.tk-switch-track:disabled { opacity: 0.5; }
.tk-switch-thumb { position: absolute; top: 3px; left: 3px; width: 12px; height: 12px; border-radius: min(50%, var(--tk-radius-control)); background: var(--tk-switch-thumb, var(--tk-text-muted)); pointer-events: none; transition: translate calc(0.12s * var(--tk-motion)), background-color calc(0.12s * var(--tk-motion)); }
.tk-switch-track[aria-checked='true'] .tk-switch-thumb { translate: 14px 0; background: var(--tk-switch-thumb-on, var(--tk-on-accent)); }
.tk-switch-label { min-width: 0; overflow-wrap: break-word; }
.tk-switch-root[data-label-hidden] .tk-switch-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`,
  create(props, ctx) {
    let on = props.checked === true
    const labelId = `tk-switch-label-${++seq}`
    const thumb = ctx.h('span.tk-switch-thumb', { 'aria-hidden': 'true', 'data-tk-part': 'component.tk-switch.thumb' })
    const track = ctx.h('button.tk-switch-track', { type: 'button', role: 'switch', 'data-tk-part': 'component.tk-switch.track' }, thumb) as HTMLButtonElement
    const label = ctx.h('span.tk-switch-label', { id: labelId, 'data-tk-part': 'component.tk-switch.label' })
    const root = ctx.h('span.tk-switch-root', { 'data-tk-part': 'component.tk-switch.root' }, track)

    /** The label's text, whether it shows, and which side it is on. */
    function head() {
      const text = typeof props.label === 'string' ? props.label : ''
      if (label.textContent !== text) label.textContent = text
      if (!text) {
        label.remove()
        track.removeAttribute('aria-labelledby')
        return
      }
      track.setAttribute('aria-labelledby', labelId)
      root.toggleAttribute('data-label-hidden', props.hideLabel === true)
      if (props.labelPosition === 'before') {
        if (root.firstChild !== label) root.prepend(label)
      } else if (root.lastChild !== label) root.append(label)
    }

    function paint() {
      const state = on ? 'on' : 'off'
      track.setAttribute('aria-checked', String(on))
      root.setAttribute('data-tk-state', state)
      track.disabled = props.disabled === true
      root.toggleAttribute('data-disabled', props.disabled === true)
    }

    // The button's own clicks (and Space/Enter, which click it) and clicks on the label
    // all arrive here. A disabled button fires no click, but its label would: hence the check.
    root.addEventListener('click', (e) => {
      if (props.disabled === true) return
      on = !on
      paint()
      // A <label> moves focus to its control; this does the same for a click on the text.
      if (!track.contains(e.target as Node)) track.focus()
      ctx.emit('change', on)
    }, { signal: ctx.signal })

    head()
    paint()

    return {
      el: root,
      update(next, prev) {
        props = next
        // Only a new `checked` moves the switch: another prop changing (the label, say)
        // must not undo a toggle the consumer hasn't echoed back yet.
        if (next.checked !== prev.checked) on = next.checked === true
        head()
        paint()
      },
    }
  },
}
