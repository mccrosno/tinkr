// tk-empty-state: what a panel shows when it has nothing yet: an icon, a title, a line of
// text and one action. Centred, it wraps and stays readable down to about 100px wide.
// The icon is SVG path data on a 24x24 grid, drawn as Tinkr draws a panel's icon (a line
// in the text colour); anything that isn't path data is ignored, so it can't load anything.
// (Tinkr's own panels use a global `.tk-empty` class; this component's classes are its own.)

import type { ComponentDefinition } from '../../plugins/api'
import { FOCUS_RING, fontSize, hiddenRule, isPathData, lineIcon, setAttr, setHidden, setText } from './displayShared'

const part = (piece: string) => `component.tk-empty-state.${piece}`

export const emptyState: ComponentDefinition = {
  name: 'empty-state',
  version: '1.0.0',
  docs: 'What a panel shows when it has nothing yet: an icon, a title, a line of text and one action button.',
  props: {
    title: { type: 'string', default: '', description: 'What is empty ("No results").' },
    text: { type: 'string', default: '', description: 'What to do about it.' },
    icon: { type: 'string', default: '', description: 'SVG path data on a 24x24 grid ("M4 6h16M4 12h16"), drawn as a line icon.' },
    action: { type: 'string', default: '', description: 'A button\'s label; pressing it fires "action".' },
  },
  events: ['action'],
  parts: { root: 'The whole', icon: 'The icon', title: 'The title', text: 'The text', action: 'The button' },
  tokens: {
    '--tk-empty-state-padding': 'Space around it',
    '--tk-empty-state-icon-size': 'The icon\'s size (28px)',
    '--tk-empty-state-icon': 'The icon\'s colour',
  },
  example: { icon: 'M4 7h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 7l2-3h12l2 3M9 11h6', title: 'Nothing here yet', text: 'Runs you start appear in this list.', action: 'Start a run' },
  css: `
.tk-empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: var(--tk-empty-state-padding, 20px 12px); color: var(--tk-text-muted); text-align: center; }
${hiddenRule('tk-empty-state')}
.tk-empty-state-icon { flex: none; width: var(--tk-empty-state-icon-size, 28px); height: var(--tk-empty-state-icon-size, 28px); color: var(--tk-empty-state-icon, var(--tk-text-muted)); }
.tk-empty-state-title { max-width: 100%; color: var(--tk-text); font-size: ${fontSize(13)}; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
.tk-empty-state-text { max-width: min(100%, 44ch); font-size: ${fontSize(12)}; line-height: 1.45; overflow-wrap: anywhere; }
.tk-empty-state-action { max-width: 100%; min-height: calc(var(--tk-control-height) - 4px); margin-top: 4px; padding: 2px 14px; overflow: hidden; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface-2); color: var(--tk-text); font: inherit; font-size: ${fontSize(12)}; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.tk-empty-state-action:hover { border-color: var(--tk-text-muted); }
.tk-empty-state-action:focus-visible { ${FOCUS_RING} }
`,
  create(props, ctx) {
    const { icon, path } = lineIcon(ctx.svg, 'M0 0', 'tk-empty-state-icon', part('icon'))
    const title = ctx.h('div.tk-empty-state-title', { 'data-tk-part': part('title') })
    const text = ctx.h('div.tk-empty-state-text', { 'data-tk-part': part('text') })
    const action = ctx.h('button.tk-empty-state-action', { type: 'button', 'data-tk-part': part('action') })
    const root = ctx.h('div.tk-empty-state', { role: 'status', 'data-tk-part': part('root') }, icon, title, text, action)

    // The root's one click listener (there is one button, but the pattern stays the same).
    root.addEventListener('click', (e) => {
      if ((e.target as Element).closest('.tk-empty-state-action') === action) ctx.emit('action')
    }, { signal: ctx.signal })

    function paint(p: Record<string, unknown>) {
      const d = isPathData(p.icon) ? p.icon : ''
      if (d) setAttr(path, 'd', d)
      setHidden(icon, !d)
      for (const [el, value] of [[title, p.title], [text, p.text], [action, p.action]] as const) {
        const s = String(value ?? '')
        setText(el, s)
        setHidden(el, !s)
      }
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}
