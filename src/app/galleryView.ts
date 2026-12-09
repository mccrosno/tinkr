// A gallery in the large viewer: one viewer item per card, each knowing its place, so the
// viewer can draw Back, Next and the thumbnails.

import { h, render } from 'vue'
import type { Previewable, Shown } from '../chat/filePreview'
import SoundList from '../components/SoundList.vue'
import { imageItem, useViewer, type ViewerItem, type ViewerThumb } from '../stores/viewer'
import { fileViewItem } from './fileViews'
import { mountPage, pageDocument, scrollColors } from './pageView'

export type { Previewable, Shown }

const dataUrl = (a: { mediaType: string; data: string }) => `data:${a.mediaType};base64,${a.data}`

function itemFor(a: Previewable): ViewerItem {
  if (a.kind === 'text' || a.kind === 'file') return fileViewItem(a)
  const title = a.title || 'Untitled'
  const base = { title, owner: 'tinkr' }
  if ('later' in a && a.later) return { ...base, size: 'fit', mount: (el) => void (el.textContent = a.later?.failed ? "Couldn't load this" : 'Loading…') }
  if (a.kind === 'image') return imageItem({ src: dataUrl(a), title, ...(a.savedTo ? { note: a.savedTo } : {}) }, 'tinkr')
  if (a.kind === 'html') return { ...base, size: 'fill', mount: (el) => mountPage(el, a.html, title, () => useViewer().close('tinkr')) }
  if (a.kind === 'video') {
    return {
      ...base,
      size: 'fit',
      mount: (el) => {
        const video = el.appendChild(document.createElement('video'))
        Object.assign(video, { src: dataUrl(a), controls: true, autoplay: true, loop: true, muted: true })
        video.style.cssText = 'display:block;max-width:100%;max-height:calc(100vh - 200px);border-radius:var(--tk-radius)'
        return () => el.replaceChildren()
      },
    }
  }
  return {
    ...base,
    size: 'fit',
    mount: (el) => {
      el.style.width = 'min(520px, 100%)'
      render(h(SoundList, { sounds: [a] }), el)
      return () => render(null, el)
    },
  }
}

function thumbFor(a: Previewable): ViewerThumb {
  const thumb = { title: a.title || 'Untitled', kind: a.kind }
  if (a.kind === 'text' || a.kind === 'file' || ('later' in a && a.later)) return thumb
  if (a.kind === 'image') return { ...thumb, src: dataUrl(a) }
  // A moment in, since a recording's very first frame can be blank.
  if (a.kind === 'video') return { ...thumb, video: `${dataUrl(a)}#t=0.1` }
  if (a.kind === 'html') return { ...thumb, page: pageDocument(a.html, scrollColors()) }
  return thumb
}

/** Open the viewer on `cards()[index]`. `onShow` hears each move, so the chat's card follows. */
export function openGallery(cards: () => Previewable[], index: number, onShow?: (index: number) => void) {
  const all = cards()
  const at = Math.max(0, Math.min(all.length - 1, index))
  onShow?.(at)
  useViewer().open({
    ...itemFor(all[at]!),
    set: {
      index: at,
      thumbs: all.map(thumbFor),
      go: (i) => i >= 0 && i < all.length && i !== at && openGallery(cards, i, onShow),
    },
  })
}
