// tk-icon-label: a field's label with an optional "?" whose help shows in Tinkr's own
// tooltip. Nothing here draws a tip: the icon carries the help as its `title`, which
// Tinkr's tooltip (ui/tooltip.ts) shows on hover and on keyboard focus for any element,
// and `data-tk-tip="markdown"` asks it to render Markdown. With `for`, the label is a real
// <label for>, so pressing it focuses the control.

import type { ComponentDefinition } from '../../plugins/api'
import { ELLIPSIS, FOCUS_RING, fontSize, hiddenRule, lineIcon, setAttr, setHidden } from './displayShared'

const part = (piece: string) => `component.tk-icon-label.${piece}`

/** A circle with a question mark, on the 24x24 icon grid. */
const HELP_ICON = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M9.6 9.4a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.5M12 16.8v.1'

/**
 * Markdown help as plain words for screen readers: emphasis, code marks, headings and
 * quotes dropped, links kept as their text. Not a renderer, only enough to be read aloud.
 */
export function plainHelp(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export const iconLabel: ComponentDefinition = {
  name: 'icon-label',
  version: '1.0.0',
  docs: 'A field label with an optional "?" whose help shows in Tinkr\'s own tooltip (plain text or Markdown); with `for`, a real <label for>.',
  props: {
    label: { type: 'string', default: '', description: 'The label.' },
    help: { type: 'string', default: '', description: 'Help shown when the "?" is hovered or focused; no icon when empty.' },
    helpFormat: { type: 'enum', values: ['text', 'markdown'], default: 'text', description: 'How the help is written.' },
    required: { type: 'boolean', default: false, description: 'Mark the field as required.' },
    for: { type: 'string', default: '', description: 'The id of the control it labels.' },
  },
  parts: { root: 'The whole', text: 'The label (a <label> with `for`)', required: 'The required mark', help: 'The "?" (focusable)', 'help-icon': 'The drawing inside the "?"' },
  tokens: {
    '--tk-icon-label-text': 'Label colour',
    '--tk-icon-label-help': 'Colour of the "?"',
    '--tk-icon-label-required': 'Colour of the required mark (--tk-danger)',
  },
  example: { label: 'Retries', help: 'How many times a failed step runs again before the run stops.', required: true },
  css: `
.tk-icon-label { position: relative; display: inline-flex; align-items: center; gap: 4px; max-width: 100%; color: var(--tk-icon-label-text, var(--tk-text)); font-size: ${fontSize(12)}; line-height: 1.4; vertical-align: middle; }
${hiddenRule('tk-icon-label')}
.tk-icon-label-text { ${ELLIPSIS} }
.tk-icon-label-req { margin-inline-start: 2px; color: var(--tk-icon-label-required, var(--tk-danger)); }
.tk-icon-label-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.tk-icon-label-help { flex: none; display: inline-flex; width: 14px; height: 14px; border-radius: min(50%, var(--tk-radius-control)); color: var(--tk-icon-label-help, var(--tk-text-muted)); cursor: help; }
.tk-icon-label-help:hover { color: var(--tk-text); }
.tk-icon-label-help:focus-visible { ${FOCUS_RING} }
.tk-icon-label-help > svg { width: 100%; height: 100%; }
`,
  create(props, ctx) {
    const words = document.createTextNode('')
    const required = ctx.h('span.tk-icon-label-req', { 'data-tk-part': part('required') },
      ctx.h('span', { 'aria-hidden': 'true', text: '*' }),
      ctx.h('span.tk-icon-label-sr', { text: ' (required)' }))
    const { icon } = lineIcon(ctx.svg, HELP_ICON, 'tk-icon-label-glyph', part('help-icon'))
    const help = ctx.h('span.tk-icon-label-help', { tabindex: '0', role: 'img', 'data-tk-part': part('help') }, icon)
    const root = ctx.h('span.tk-icon-label', { 'data-tk-part': part('root') })
    /** A <label> when it labels a control, a <span> otherwise: swapped only when `for` comes or goes. */
    let text: HTMLElement | null = null

    function textElement(forId: string): HTMLElement {
      const want = forId ? 'LABEL' : 'SPAN'
      if (text?.tagName === want) return text
      const next = ctx.h(forId ? 'label.tk-icon-label-text' : 'span.tk-icon-label-text', { 'data-tk-part': part('text') }, words, required)
      if (text) text.replaceWith(next)
      else root.append(next, help)
      text = next
      return next
    }

    function paint(p: Record<string, unknown>) {
      const forId = String(p.for ?? '')
      const el = textElement(forId)
      setAttr(el, 'for', forId || null)
      const label = String(p.label ?? '')
      if (words.data !== label) words.data = label
      setHidden(required, p.required !== true)

      const helpText = String(p.help ?? '').trim()
      const markdown = p.helpFormat === 'markdown'
      setHidden(help, !helpText)
      // Tinkr's tooltip takes `title` (and data-tk-tip) from whatever is hovered or focused.
      setAttr(help, 'title', helpText || null)
      setAttr(help, 'data-tk-tip', helpText && markdown ? 'markdown' : null)
      // Read as the help itself; Markdown is read as plain words, with a short name.
      setAttr(help, 'aria-label', helpText ? (markdown ? `Help for ${label || 'this field'}` : helpText) : null)
      setAttr(help, 'aria-description', helpText && markdown ? plainHelp(helpText) : null)
      setAttr(help, 'tabindex', helpText ? '0' : null)
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}
