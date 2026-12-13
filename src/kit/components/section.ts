// tk-section: a titled block of a panel, optionally collapsible. The consumer's content goes
// in the `body` slot and its buttons in `actions`, at the right of the title.
//
// Collapsing hides the body with the `hidden` attribute: nothing is measured or animated
// in height, and what the consumer put in the body stays in the page (its state, scroll
// positions and listeners survive). Opening may fade the body in, which costs nothing when
// `--tk-motion` is 0.

import type { ComponentDefinition } from '../../plugins/api'

/** A count prop → its text, or null for none. Numbers and non-empty text are shown. */
export function countText(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  if (typeof raw === 'string' && raw !== '') return raw
  return null
}

// Ids for aria-controls and aria-labelledby, unique in the page.
let seq = 0

export const section: ComponentDefinition = {
  name: 'section',
  version: '1.0.0',
  docs: 'A titled block with an optional count, subtitle and buttons, that can collapse. Put your content in `slot("body")` and buttons in `slot("actions")`; collapsing hides the body without removing it.',
  props: {
    title: { type: 'string', description: 'The heading.' },
    subtitle: { type: 'string', description: 'A line under the heading.' },
    count: { type: 'any', description: 'A number or short text in a badge beside the heading.' },
    collapsible: { type: 'boolean', default: false, description: 'The heading becomes a button that shows and hides the body.' },
    open: { type: 'boolean', default: true, description: 'Whether a collapsible section is open. Changing it doesn\'t fire toggle.' },
    density: { type: 'enum', values: ['normal', 'compact'], default: 'normal', description: 'Compact uses smaller text and spacing.' },
    level: { type: 'number', default: 3, min: 1, max: 6, description: 'The heading level screen readers announce (1 to 6).' },
  },
  events: ['toggle'],
  parts: {
    root: 'The section (data-open, data-collapsible, data-density)',
    head: 'The row with the heading and the actions',
    heading: 'The heading: title and count, inside the toggle when collapsible',
    toggle: 'The button that opens and closes a collapsible section (aria-expanded)',
    title: 'The title text',
    count: 'The count badge',
    subtitle: 'The line under the title',
    actions: 'Where the actions slot\'s buttons go',
    body: 'The content (hidden while closed)',
  },
  tokens: {
    '--tk-section-gap': 'Space between the head and the body',
    '--tk-section-title-size': 'Size of the title text',
    '--tk-section-count-bg': 'Background of the count badge',
  },
  example: { title: 'Recent runs', subtitle: 'The last 24 hours', count: 4, collapsible: true, open: true },
  // The toggle button takes its font and colour from the heading: Tinkr's base CSS gives
  // buttons `font: inherit; color: inherit` in a layer above this one. Child combinators
  // keep a section's rules off sections nested in its body.
  css: `
.tk-section { display: flex; flex-direction: column; gap: var(--tk-section-gap, 4px); min-width: 0; }
.tk-section-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; padding-top: 6px; }
.tk-section[data-bare] > .tk-section-head:has(> .tk-section-actions:empty) { display: none; }
.tk-section-main { display: flex; flex: 1 1 10em; flex-direction: column; gap: 1px; min-width: 0; }
.tk-section-heading { display: flex; align-items: center; gap: 6px; min-width: 0; margin: 0; color: var(--tk-text); font-size: var(--tk-section-title-size, calc(13px * var(--tk-text-scale))); font-weight: 600; line-height: 1.35; }
.tk-section-heading[hidden] { display: none; }
.tk-section-toggle { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: calc(100% + 4px); margin: 0 0 0 -4px; padding: 2px 6px 2px 4px; border: 0; border-radius: var(--tk-radius-sm); background: transparent; text-align: start; transition: background-color calc(0.1s * var(--tk-motion)); }
.tk-section-toggle:hover { background: color-mix(in srgb, var(--tk-text) 7%, transparent); }
.tk-section-toggle:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); }
.tk-section-chevron { flex: none; width: 10px; height: 10px; fill: none; stroke: var(--tk-text-muted); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; transition: transform calc(0.12s * var(--tk-motion)); }
.tk-section-toggle[aria-expanded='true'] > .tk-section-chevron { transform: rotate(90deg); }
.tk-section-title { min-width: 0; overflow-wrap: anywhere; }
.tk-section-count { flex: none; padding: 0 6px; border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-section-count-bg, color-mix(in srgb, var(--tk-text) 10%, transparent)); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; font-variant-numeric: tabular-nums; line-height: 16px; }
.tk-section-count[hidden], .tk-section-subtitle[hidden] { display: none; }
.tk-section-subtitle { min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); line-height: 1.35; overflow-wrap: anywhere; }
.tk-section[data-collapsible='true'] > .tk-section-head > .tk-section-main > .tk-section-subtitle { padding-left: 16px; }
.tk-section-actions { display: flex; flex: 0 1 auto; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; margin-left: auto; }
.tk-section-actions:empty { display: none; }
.tk-section-body { min-width: 0; padding-bottom: 8px; }
.tk-section-body[hidden] { display: none; }
.tk-section[data-faded] > .tk-section-body:not([hidden]) { animation: tk-section-fade calc(0.14s * var(--tk-motion)) ease-out; }
@keyframes tk-section-fade { from { opacity: 0; } }
.tk-section[data-density='compact'] { gap: var(--tk-section-gap, 2px); }
.tk-section[data-density='compact'] > .tk-section-head { padding-top: 3px; gap: 2px 6px; }
.tk-section[data-density='compact'] > .tk-section-head > .tk-section-main > .tk-section-heading { font-size: var(--tk-section-title-size, calc(12px * var(--tk-text-scale))); }
.tk-section[data-density='compact'] > .tk-section-head > .tk-section-main > .tk-section-subtitle { font-size: calc(11px * var(--tk-text-scale)); }
.tk-section[data-density='compact'] > .tk-section-body { padding-bottom: 4px; }
`,
  create(props, ctx) {
    const n = ++seq
    const titleId = `tk-section-${n}-title`
    const bodyId = `tk-section-${n}-body`
    let open = props.open !== false

    const title = ctx.h('span.tk-section-title', { id: titleId, 'data-tk-part': 'component.tk-section.title' })
    const count = ctx.h('span.tk-section-count', { 'data-tk-part': 'component.tk-section.count' })
    const chevron = ctx.svg('svg', { class: 'tk-section-chevron', viewBox: '0 0 10 10', 'aria-hidden': 'true', focusable: 'false' }, ctx.svg('path', { d: 'M3.5 2 7 5 3.5 8' }))
    const toggle = ctx.h('button.tk-section-toggle', { type: 'button', 'aria-controls': bodyId, 'data-tk-part': 'component.tk-section.toggle' }) as HTMLButtonElement
    const heading = ctx.h('div.tk-section-heading', { role: 'heading', 'data-tk-part': 'component.tk-section.heading' })
    const subtitle = ctx.h('div.tk-section-subtitle', { 'data-tk-part': 'component.tk-section.subtitle' })
    const actions = ctx.h('div.tk-section-actions', { 'data-tk-part': 'component.tk-section.actions' })
    const head = ctx.h('div.tk-section-head', { 'data-tk-part': 'component.tk-section.head' }, ctx.h('div.tk-section-main', null, heading, subtitle), actions)
    const body = ctx.h('div.tk-section-body', { id: bodyId, 'data-tk-part': 'component.tk-section.body' })
    const root = ctx.h('div.tk-section', { role: 'group', 'data-tk-part': 'component.tk-section.root' }, head, body)

    /** Title, count and subtitle text; the heading's shape (a button or not) follows `collapsible`. */
    function drawHead() {
      const text = typeof props.title === 'string' ? props.title : ''
      if (title.textContent !== text) title.textContent = text
      const c = countText(props.count)
      count.hidden = c === null
      if (c !== null && count.textContent !== c) count.textContent = c
      const sub = typeof props.subtitle === 'string' ? props.subtitle : ''
      subtitle.hidden = !sub
      if (subtitle.textContent !== sub) subtitle.textContent = sub
      heading.setAttribute('aria-level', String(Math.round(Number(props.level) || 3)))

      const collapsible = props.collapsible === true
      // The same title and count elements move between the heading and the button.
      const holder = collapsible ? toggle : heading
      if (title.parentElement !== holder) {
        if (collapsible) {
          toggle.replaceChildren(chevron, title, count)
          heading.replaceChildren(toggle)
        } else heading.replaceChildren(title, count)
      }
      // A toggle with no title still needs a name.
      if (collapsible && !text) toggle.setAttribute('aria-label', 'Show or hide')
      else toggle.removeAttribute('aria-label')
      heading.hidden = !text && c === null && !collapsible
      if (text) root.setAttribute('aria-labelledby', titleId)
      else root.removeAttribute('aria-labelledby')
      root.toggleAttribute('data-bare', heading.hidden && !sub)
      root.setAttribute('data-collapsible', String(collapsible))
      root.setAttribute('data-density', String(props.density))
    }

    /** Show or hide the body. A section that can't collapse is always open. */
    function paint() {
      const shown = open || props.collapsible !== true
      body.hidden = !shown
      toggle.setAttribute('aria-expanded', String(shown))
      root.setAttribute('data-open', String(shown))
    }

    toggle.addEventListener('click', () => {
      if (props.collapsible !== true) return
      open = !open
      // Fade only after the user has toggled, so a panel doesn't fade every section in on open.
      root.setAttribute('data-faded', '')
      paint()
      ctx.emit('toggle', open)
    }, { signal: ctx.signal })

    drawHead()
    paint()

    return {
      el: root,
      slots: { body, actions },
      update(next, prev) {
        props = next
        // Like a selection, `open` follows the prop only when the prop changes.
        if (next.open !== prev.open) open = next.open !== false
        drawHead()
        paint()
      },
    }
  },
}
