// tk-card: a surface with an optional title row and footer. The consumer fills the `body`,
// `actions` (beside the title) and `footer` slots; parts that are empty take no room.
//
// Class names are `tk-cardbox*`, not `tk-card*`: `.tk-card` is the dock's panel card
// (src/styles/dock.css), positioned absolutely and looked up by the dock's own code.

import type { ComponentDefinition } from '../../plugins/api'

/** What counts as a control of its own inside an interactive card: pressing it isn't pressing the card. */
const CONTROLS = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [contenteditable=""], [contenteditable="true"]'

/** Was a click on `target` a press of the card itself (not of a button or link inside it)? */
export function pressesCard(root: Element, target: Element | null): boolean {
  if (!target || !root.contains(target)) return false
  const control = target.closest(CONTROLS)
  return !control || control === root || !root.contains(control)
}

// Ids for aria-labelledby, unique in the page.
let seq = 0

export const card: ComponentDefinition = {
  name: 'card',
  version: '1.0.0',
  docs: 'A surface for one item or group: an optional title and subtitle, buttons beside them (`slot("actions")`), the content (`slot("body")`) and a footer (`slot("footer")`). Interactive cards show hover and focus, and Enter or Space clicks them.',
  props: {
    title: { type: 'string', description: 'The title.' },
    subtitle: { type: 'string', description: 'A line under the title.' },
    tone: { type: 'enum', values: ['default', 'accent', 'warn', 'danger'], default: 'default', description: 'Tints the border and background, with a stripe at the start.' },
    padding: { type: 'enum', values: ['none', 's', 'm'], default: 'm', description: 'Space inside the card. With none, the body reaches the edges (the title and footer keep a little).' },
    interactive: { type: 'boolean', default: false, description: 'The whole card is a button: hover and focus show, it takes focus, and Enter or Space clicks it. Listen to `activate` (or click).' },
  },
  events: ['activate'],
  parts: {
    root: 'The card (data-tone, data-padding, data-interactive)',
    head: 'The row with the title and the actions',
    title: 'The title',
    subtitle: 'The line under the title',
    actions: 'Where the actions slot\'s buttons go',
    body: 'The content',
    footer: 'The footer row (hidden while empty)',
  },
  tokens: {
    '--tk-card-bg': 'Background (the surface color by default)',
    '--tk-card-border': 'Border color (shared with the panel cards)',
    '--tk-radius-card': 'Corners (shared with the panel cards)',
  },
  example: { title: 'Nightly build', subtitle: 'main · 2 minutes ago', tone: 'default', padding: 'm' },
  // The surface is two internal variables, so a tone and the hover each change one thing:
  // a tone sets the line and fill; hover lays a tint over whatever fill there is.
  css: `
.tk-cardbox { --tk-cardbox-pad: 12px; --tk-cardbox-line: var(--tk-card-border); --tk-cardbox-fill: var(--tk-card-bg, var(--tk-surface)); display: flex; flex-direction: column; gap: calc(var(--tk-cardbox-pad) * 0.75); min-width: 0; padding: var(--tk-cardbox-pad); overflow: hidden; border: 1px solid var(--tk-cardbox-line); border-radius: var(--tk-radius-card); background: var(--tk-cardbox-fill); color: var(--tk-text); }
.tk-cardbox[data-padding='s'] { --tk-cardbox-pad: 8px; }
.tk-cardbox[data-padding='none'] { --tk-cardbox-pad: 0px; }
.tk-cardbox[data-tone='accent'] { --tk-cardbox-tone: var(--tk-accent); }
.tk-cardbox[data-tone='warn'] { --tk-cardbox-tone: var(--tk-warn); }
.tk-cardbox[data-tone='danger'] { --tk-cardbox-tone: var(--tk-danger); }
.tk-cardbox:is([data-tone='accent'], [data-tone='warn'], [data-tone='danger']) { --tk-cardbox-line: color-mix(in srgb, var(--tk-cardbox-tone) 55%, var(--tk-card-border)); --tk-cardbox-fill: color-mix(in srgb, var(--tk-cardbox-tone) 7%, var(--tk-card-bg, var(--tk-surface))); box-shadow: inset 3px 0 var(--tk-cardbox-tone); }
.tk-cardbox-head { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px 8px; min-width: 0; }
.tk-cardbox[data-untitled] > .tk-cardbox-head:has(> .tk-cardbox-actions:empty) { display: none; }
.tk-cardbox-main { display: flex; flex: 1 1 10em; flex-direction: column; gap: 1px; min-width: 0; }
.tk-cardbox-main[hidden], .tk-cardbox-title[hidden], .tk-cardbox-subtitle[hidden] { display: none; }
.tk-cardbox-title { min-width: 0; font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
.tk-cardbox-subtitle { min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); line-height: 1.35; overflow-wrap: anywhere; }
.tk-cardbox-actions { display: flex; flex: 0 1 auto; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; margin-left: auto; }
.tk-cardbox-actions:empty, .tk-cardbox-body:empty, .tk-cardbox-foot:empty { display: none; }
.tk-cardbox-body { min-width: 0; }
.tk-cardbox-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; margin: 0 calc(-1 * var(--tk-cardbox-pad)) calc(-1 * var(--tk-cardbox-pad)); padding: 8px var(--tk-cardbox-pad); border-top: 1px solid var(--tk-cardbox-line); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.tk-cardbox[data-padding='none'] > .tk-cardbox-head { padding: 8px 10px; }
.tk-cardbox[data-padding='none'] > .tk-cardbox-foot { padding: 8px 10px; }
.tk-cardbox[data-interactive] { cursor: pointer; transition: border-color calc(0.1s * var(--tk-motion)); }
.tk-cardbox[data-interactive]:hover { border-color: color-mix(in srgb, var(--tk-text-muted) 50%, var(--tk-cardbox-line)); background-image: linear-gradient(color-mix(in srgb, var(--tk-text) 4%, transparent), color-mix(in srgb, var(--tk-text) 4%, transparent)); }
.tk-cardbox[data-interactive]:active { background-image: linear-gradient(color-mix(in srgb, var(--tk-text) 8%, transparent), color-mix(in srgb, var(--tk-text) 8%, transparent)); }
.tk-cardbox[data-interactive]:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
`,
  create(props, ctx) {
    const title = ctx.h('div.tk-cardbox-title', { 'data-tk-part': 'component.tk-card.title' })
    const subtitle = ctx.h('div.tk-cardbox-subtitle', { 'data-tk-part': 'component.tk-card.subtitle' })
    const main = ctx.h('div.tk-cardbox-main', null, title, subtitle)
    const actions = ctx.h('div.tk-cardbox-actions', { 'data-tk-part': 'component.tk-card.actions' })
    const head = ctx.h('div.tk-cardbox-head', { 'data-tk-part': 'component.tk-card.head' }, main, actions)
    const body = ctx.h('div.tk-cardbox-body', { 'data-tk-part': 'component.tk-card.body' })
    const footer = ctx.h('div.tk-cardbox-foot', { 'data-tk-part': 'component.tk-card.footer' })
    const root = ctx.h('div.tk-cardbox', { 'data-tk-part': 'component.tk-card.root' }, head, body, footer)
    // An id for aria-labelledby, made only if there is a title to point at.
    let titleId = ''

    function paint() {
      const t = typeof props.title === 'string' ? props.title : ''
      const s = typeof props.subtitle === 'string' ? props.subtitle : ''
      if (title.textContent !== t) title.textContent = t
      if (subtitle.textContent !== s) subtitle.textContent = s
      title.hidden = !t
      subtitle.hidden = !s
      main.hidden = !t && !s
      root.toggleAttribute('data-untitled', main.hidden)
      root.setAttribute('data-tone', String(props.tone))
      root.setAttribute('data-padding', String(props.padding))

      const interactive = props.interactive === true
      root.toggleAttribute('data-interactive', interactive)
      root.setAttribute('role', interactive ? 'button' : 'group')
      if (interactive) root.tabIndex = 0
      else root.removeAttribute('tabindex')
      if (t) {
        titleId ||= `tk-card-${++seq}-title`
        title.id = titleId
        root.setAttribute('aria-labelledby', titleId)
      } else root.removeAttribute('aria-labelledby')
    }

    // Clicks anywhere in the card, except on its own buttons and links, are the card's.
    root.addEventListener('click', (e) => {
      if (props.interactive === true && pressesCard(root, e.target as Element)) ctx.emit('activate')
    }, { signal: ctx.signal })
    // Enter or Space on the focused card clicks it, so a consumer's own click listener
    // works from the keyboard too. Keys from controls inside the card are theirs.
    root.addEventListener('keydown', (e: Event) => {
      const event = e as KeyboardEvent
      if (props.interactive !== true || event.target !== root || (event.key !== 'Enter' && event.key !== ' ')) return
      event.preventDefault()
      root.click()
    }, { signal: ctx.signal })

    paint()

    return {
      el: root,
      slots: { body, actions, footer },
      update(next) {
        props = next
        paint()
      },
    }
  },
}
