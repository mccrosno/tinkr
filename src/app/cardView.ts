// A reply card in the large viewer: the card is drawn again, live, so it still answers to
// clicks, sliders and hovers. Cards that stand together in a gallery page with Back and
// Next and show thumbnails, as a gallery of pictures does (app/galleryView.ts).

import { h, render } from 'vue'
import ReplyBlock from '../components/ReplyBlock.vue'
import { useViewer, type ViewerItem } from '../stores/viewer'
import { mountZoomable } from './zoomView'

export interface ExpandableCard {
  name: string
  title: string
  source: string
}

function itemFor(card: ExpandableCard, folder: string | null): ViewerItem {
  return {
    title: card.title || card.name,
    owner: 'tinkr',
    size: 'fill',
    mount: (el) => {
      // A card of its own, centered at a reading width, that the wheel and dragging zoom and move.
      const frame = document.createElement('div')
      // A flow chart is let wider, since a tall one folds into columns only where it has the room.
      const wide = card.name === 'flow'
      const width = Math.round(wide ? Math.min(1280, Math.max(480, el.clientWidth * 0.85)) : Math.min(960, Math.max(480, el.clientWidth * 0.7)))
      frame.style.cssText =
        `width:${width}px;box-sizing:border-box;padding:16px;background:var(--tk-surface);border:1px solid var(--tk-border);` +
        'border-radius:var(--tk-radius);box-shadow:var(--tk-shadow)'
      // Without `pinned` it would draw its frame again, with a title and buttons the viewer has.
      render(h(ReplyBlock, { name: card.name, title: card.title, source: card.source, closed: true, pinned: { folder } }), frame)
      const stop = mountZoomable(el, frame, () => useViewer().close('tinkr'))
      return () => {
        render(null, frame)
        stop()
      }
    },
  }
}

/** Open the viewer on `cards[index]`. With several, Back, Next and the thumbnails move between them. */
export function openCard(cards: ExpandableCard[], index: number, folder: string | null) {
  const at = Math.max(0, Math.min(cards.length - 1, index))
  const item = itemFor(cards[at]!, folder)
  useViewer().open(
    cards.length < 2
      ? item
      : {
          ...item,
          set: {
            index: at,
            thumbs: cards.map((c) => ({ title: c.title || c.name, kind: c.name })),
            go: (i) => i >= 0 && i < cards.length && i !== at && openCard(cards, i, folder),
          },
        },
  )
}
