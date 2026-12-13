// tk-status-pill: a short state as a tinted pill with a dot ("Running", "Failed"). Pure
// CSS: an update only changes attributes and the label's text. The `running` dot pulses,
// timed by --tk-motion-loop, so the user's motion setting at 0 stops it, and it never
// pulses when the system asks for reduced motion.

import type { ComponentDefinition } from '../../plugins/api'
import { ELLIPSIS, TONE_TEXT, TONE_TINT, fontSize, setAttr, setText, toneRules } from './displayShared'

const TONES = ['neutral', 'ok', 'warn', 'danger', 'info', 'running']
const part = (piece: string) => `component.tk-status-pill.${piece}`

export const statusPill: ComponentDefinition = {
  name: 'status-pill',
  version: '1.0.0',
  docs: 'A short state as a tinted pill with a dot, such as "Running" or "Failed". The running tone pulses (unless motion is off).',
  props: {
    label: { type: 'string', default: '', description: 'The state, in a word or two.' },
    tone: { type: 'enum', values: TONES, default: 'neutral', description: 'Its colour; running also pulses the dot.' },
    dot: { type: 'boolean', default: true, description: 'Show the dot.' },
    size: { type: 'enum', values: ['s', 'm'], default: 'm' },
    live: { type: 'boolean', default: false, description: 'Announce changes to screen readers (role="status").' },
  },
  parts: { root: 'The pill (data-tone)', dot: 'The dot', label: 'The text' },
  tokens: {
    '--tk-status-pill-bg': 'Background (a wash of the tone)',
    '--tk-status-pill-text': 'Text colour',
    '--tk-status-pill-dot': 'Dot colour (the tone)',
    '--tk-status-pill-radius': 'Corners',
  },
  example: { label: 'Running', tone: 'running' },
  css: `
.tk-status-pill { --tkc-tone: var(--tk-text-muted); display: inline-flex; align-items: center; gap: 5px; max-width: 100%; min-height: 20px; padding: 0 8px; border: 1px solid color-mix(in srgb, var(--tkc-tone) 28%, transparent); border-radius: var(--tk-status-pill-radius, var(--tk-radius-control)); background: var(--tk-status-pill-bg, ${TONE_TINT}); color: var(--tk-status-pill-text, ${TONE_TEXT}); font-size: ${fontSize(11.5)}; line-height: 1.25; vertical-align: middle; }
${toneRules('tk-status-pill', TONES)}
.tk-status-pill[data-size='s'] { min-height: 16px; gap: 4px; padding: 0 6px; font-size: ${fontSize(10.5)}; }
.tk-status-pill-dot { flex: none; width: 7px; height: 7px; border-radius: min(50%, var(--tk-radius-control)); background: var(--tk-status-pill-dot, var(--tkc-tone)); }
.tk-status-pill[data-size='s'] .tk-status-pill-dot { width: 6px; height: 6px; }
.tk-status-pill[data-dot='false'] .tk-status-pill-dot { display: none; }
.tk-status-pill-label { ${ELLIPSIS} }
.tk-status-pill-label:empty { display: none; }
.tk-status-pill[data-tone='running'] .tk-status-pill-dot { animation: tk-status-pill-pulse calc(1.2s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
@keyframes tk-status-pill-pulse { to { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .tk-status-pill-dot { animation: none; } }
`,
  create(props, ctx) {
    const dot = ctx.h('span.tk-status-pill-dot', { 'aria-hidden': 'true', 'data-tk-part': part('dot') })
    const label = ctx.h('span.tk-status-pill-label', { 'data-tk-part': part('label') })
    const root = ctx.h('span.tk-status-pill', { 'data-tk-part': part('root') }, dot, label)

    function paint(p: Record<string, unknown>) {
      setText(label, String(p.label ?? ''))
      setAttr(root, 'data-tone', String(p.tone))
      setAttr(root, 'data-size', String(p.size))
      setAttr(root, 'data-dot', String(p.dot !== false))
      setAttr(root, 'role', p.live === true ? 'status' : null)
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}
