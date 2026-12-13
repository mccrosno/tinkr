// tk-panel-shell: the frame most panels build by hand. A column that fills the panel, with
// a top bar that stays put (`slot("top")`: tabs, a status line), ONE scrolling body
// (`slot("body")`) and a footer bar (`slot("footer")`). Bars wrap their content on narrow
// panels and take no room while empty; nothing is ever drawn over the body.
//
// It is a size container named tk-shell, so the consumer's CSS can ask
// `@container tk-shell (min-width: 500px)`, and it puts a width class on itself
// (data-w="xs|s|m|l") for code that wants to know, firing `resize` only when the class
// changes, never per pixel.
//
// Very short panels (a 100px strip along the bottom): the body keeps a least height and the
// shell itself scrolls when the bars and that height don't fit, so everything stays
// reachable. At ordinary sizes the body shrinks to fit and the shell never scrolls.

import type { ComponentDefinition } from '../../plugins/api'

export type WidthClass = 'xs' | 's' | 'm' | 'l'

const SIZES: WidthClass[] = ['xs', 's', 'm', 'l']
export const DEFAULT_BREAKPOINTS = [320, 520, 760]

/** Up to three increasing widths from a prop; the default when none are usable. */
export function normalizeBreakpoints(raw: unknown): number[] {
  if (!Array.isArray(raw)) return DEFAULT_BREAKPOINTS
  const nums = raw.filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
  const sorted = [...new Set(nums)].sort((a, b) => a - b).slice(0, 3)
  return sorted.length ? sorted : DEFAULT_BREAKPOINTS
}

/** The width class for `width`: below the first breakpoint is xs, below the second s, and so on. */
export function widthClass(width: number, breakpoints: number[] = DEFAULT_BREAKPOINTS): WidthClass {
  let at = 0
  for (const bp of breakpoints) if (width >= bp) at++
  return SIZES[Math.min(at, SIZES.length - 1)]!
}

export const panelShell: ComponentDefinition = {
  name: 'panel-shell',
  version: '1.0.0',
  docs: 'The frame of a panel: a top bar that stays put (`slot("top")`), one scrolling body (`slot("body")`) and a footer (`slot("footer")`). It fills the panel, works from 200px wide and in a 100px strip, and is the size container `tk-shell` for `@container tk-shell (…)` queries.',
  display: 'contents',
  props: {
    padding: { type: 'enum', values: ['none', 's', 'm'], default: 's', description: 'Space around the body\'s content.' },
    scroll: { type: 'boolean', default: true, description: 'The body scrolls. Off: it is a column that clips, and your content scrolls itself.' },
    footer: { type: 'boolean', default: true, description: 'Show the footer bar (it is hidden while empty anyway).' },
    breakpoints: { type: 'array', default: DEFAULT_BREAKPOINTS, description: 'Up to three widths in px: below the first the shell is xs, then s, m and l (data-w).' },
  },
  events: ['resize'],
  parts: {
    root: 'The shell (data-w="xs|s|m|l", data-scroll, data-padding)',
    top: 'The top bar (hidden while empty)',
    body: 'The scrolling body',
    footer: 'The footer bar (hidden while empty or with footer: false)',
  },
  tokens: {
    '--tk-shell-line': 'The line under the top bar and above the footer',
    '--tk-shell-bar-padding': 'Space inside the top bar and the footer',
    '--tk-shell-body-min': 'The least height of the body before the whole shell scrolls instead',
  },
  example: { padding: 's' },
  // `flex: 1 1 0` fills a panel's column (Tinkr's panel element is one); `height: 100%`
  // fills a block with a height. The width is set, not left to content, because a size
  // container can't take its width from its content.
  css: `
.tk-shell { --tk-shell-pad: 8px; display: flex; flex: 1 1 0; flex-direction: column; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow-x: hidden; overflow-y: auto; container-type: inline-size; container-name: tk-shell; }
.tk-shell[data-padding='m'] { --tk-shell-pad: 12px; }
.tk-shell[data-padding='none'] { --tk-shell-pad: 0px; }
.tk-shell-top, .tk-shell-foot { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; padding: var(--tk-shell-bar-padding, 4px 8px); }
.tk-shell-top { border-bottom: 1px solid var(--tk-shell-line, var(--tk-border)); }
.tk-shell-foot { border-top: 1px solid var(--tk-shell-line, var(--tk-border)); }
.tk-shell-top:empty, .tk-shell-foot:empty, .tk-shell-foot[hidden] { display: none; }
.tk-shell-body { flex: 1 1 auto; min-width: 0; min-height: var(--tk-shell-body-min, 40px); padding: var(--tk-shell-pad); overflow-x: hidden; overflow-y: auto; overflow-wrap: break-word; }
.tk-shell[data-scroll='false'] > .tk-shell-body { display: flex; flex-direction: column; overflow: hidden; }
`,
  create(props, ctx) {
    const top = ctx.h('div.tk-shell-top', { 'data-tk-part': 'component.tk-panel-shell.top' })
    const body = ctx.h('div.tk-shell-body', { 'data-tk-part': 'component.tk-panel-shell.body' })
    const footer = ctx.h('div.tk-shell-foot', { 'data-tk-part': 'component.tk-panel-shell.footer' })
    const root = ctx.h('div.tk-shell', { 'data-tk-part': 'component.tk-panel-shell.root' }, top, body, footer)

    let breakpoints = normalizeBreakpoints(props.breakpoints)
    let size: WidthClass | null = null
    let width = 0
    let height = 0

    function paint() {
      root.setAttribute('data-padding', String(props.padding))
      root.setAttribute('data-scroll', String(props.scroll !== false))
      footer.hidden = props.footer === false
    }

    /** Set the width class for the last measured size, and say so if it changed. */
    function classify() {
      const next = widthClass(width, breakpoints)
      if (next === size) return
      size = next
      root.setAttribute('data-w', next)
      ctx.emit('resize', { width, height, size: next })
    }

    // The shared observer calls this on every size change; only a new class does anything.
    ctx.observeSize(root, (w, h) => {
      // A hidden panel (display: none) measures 0 by 0: that isn't a size to react to.
      if (w === 0 && h === 0) return
      width = w
      height = h
      classify()
    })

    paint()

    return {
      el: root,
      slots: { top, body, footer },
      update(next, prev) {
        props = next
        paint()
        if (next.breakpoints !== prev.breakpoints) {
          breakpoints = normalizeBreakpoints(next.breakpoints)
          if (size !== null) classify()
        }
      },
    }
  },
}
