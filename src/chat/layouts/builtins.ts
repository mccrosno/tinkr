// Tinkr's own layouts. They register through `api.chat.registerLayout` like a plugin's, so
// a plugin can replace any of them. The agent is told about these in its base instructions
// (sidecar/src/replyBlocks.ts), so they carry no `claude` line. The CSS is in ReplyLayout.vue.

import type { LayoutDefinition } from '../../plugins/api'
import { el } from '../blocks/dom'

const isCard = (child: { kind: string }) => child.kind === 'card'

export const BUILT_IN_LAYOUTS: LayoutDefinition[] = [
  {
    // A card (or several) beside the text that goes with it, lined up with it. Which child is
    // the aside isn't written: the cards are, and the text is what they sit beside.
    name: 'beside',
    props: {
      side: { enum: ['right', 'left'], default: 'right' },
      align: { enum: ['center', 'start', 'end'], default: 'center' },
      width: { number: [120, 480], default: 260 },
    },
    render(host, layout) {
      host.dataset.side = String(layout.props.side)
      host.dataset.align = String(layout.props.align)
      host.style.setProperty('--tk-layout-aside', `${layout.props.width}px`)
      const hasCard = layout.children.some(isCard)
      if (!hasCard) host.dataset.plain = ''
      // The card comes first in the document, so on a narrow chat it stays above the text.
      if (hasCard) layout.mount(host.appendChild(el('div', { class: 'tk-layout-aside' })), isCard)
      layout.mount(host.appendChild(el('div', { class: 'tk-layout-main' })), (child) => !hasCard || !isCard(child))
    },
  },
  {
    // Sections side by side, split in the reply by a line of `---`. With no `---`, the text
    // flows in columns, like a newspaper.
    name: 'columns',
    slots: true,
    props: { count: { number: [2, 4], default: 2 } },
    render(host, layout) {
      const slots = [...new Set(layout.children.map((c) => c.slot))].sort((a, b) => a - b)
      if (slots.length <= 1) {
        host.dataset.flow = ''
        host.style.setProperty('--tk-layout-columns', String(layout.props.count))
        return layout.mount(host.appendChild(el('div', { class: 'tk-layout-col' })))
      }
      host.style.setProperty('--tk-layout-columns', String(Math.min(slots.length, 4)))
      for (const slot of slots) layout.mount(host.appendChild(el('div', { class: 'tk-layout-col' })), (child) => child.slot === slot)
    },
  },
  {
    // Each child in a cell of its own, as many across as fit: a row of cards.
    name: 'row',
    props: {
      min: { number: [140, 400], default: 220 },
      align: { enum: ['stretch', 'start', 'center'], default: 'stretch' },
    },
    render(host, layout) {
      host.dataset.align = String(layout.props.align)
      host.style.setProperty('--tk-layout-min', `${layout.props.min}px`)
      for (const child of layout.children) layout.mount(host.appendChild(el('div', { class: 'tk-layout-cell' })), (c) => c.index === child.index)
    },
  },
]
