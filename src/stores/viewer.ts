// The viewer: one floating view at a time, shown large over the panels. The chat's picture
// cards open it with a picture, and plugins open it with anything they can draw
// (`api.ui.showViewer`, or `api.ui.showImage` for just a picture), such as a graph from a
// panel shown bigger. Drawn by components/ViewerOverlay.vue; this is only what it shows.

import { defineStore } from 'pinia'
import { markRaw, ref } from 'vue'
import { mountPicture } from '../app/pictureView'

export interface ViewerItem {
  title: string
  /** Smaller text beside the title, e.g. where a picture was saved. */
  note?: string
  /** Who opened it: "tinkr" or a plugin's name. A plugin can only close its own. */
  owner: string
  /**
   * "fill": the content's element is the whole area, for a graph or a page.
   * "fit": the element is as big as what's in it (never bigger than the area) and centered.
   */
  size: 'fill' | 'fit'
  /** Set when the content is one picture, which can then be marked up (components/MarkupEditor.vue). */
  picture?: ViewerPicture
  /** Set when this is one of several, which Back and Next move between (app/galleryView.ts). */
  set?: { index: number; thumbs: ViewerThumb[]; go(index: number): void }
  /** Draw into `el`. What it returns is called when the viewer closes or is replaced. */
  mount(el: HTMLElement): void | (() => void)
  /** The viewer closed or was replaced, however that happened. */
  onClose?(): void
}

/** One of a set, small: a picture, a video's first frame or a page's document, else an icon for its kind. */
export interface ViewerThumb {
  title: string
  kind: string
  src?: string
  video?: string
  page?: string
}

export interface ViewerPicture {
  src: string
  name: string
  /** The attachment waiting in the message box this is, which a marked-up copy takes the place of. */
  replace?: number
  /** Open straight into marking it up. */
  marking?: boolean
}

const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/

/**
 * Is this a picture the viewer may load? Only what is already in the window's memory: a
 * `data:` image or a `blob:` URL. Nothing is fetched from the network, a path or a file,
 * so showing a picture can't send anything anywhere.
 */
export function safeImageSource(src: unknown): src is string {
  return typeof src === 'string' && (DATA_IMAGE.test(src) || /^blob:\S+$/.test(src))
}

/**
 * A viewer item that shows one picture, as large as fits with its proportions kept, to be
 * zoomed and moved (`app/pictureView.ts`). Throws if the source isn't allowed.
 */
export function imageItem(image: { src: string; title?: string; note?: string }, owner: string, attachment?: { replace?: number }): ViewerItem {
  if (!image || !safeImageSource(image.src)) {
    throw new Error('A picture needs a data:image/...;base64 or blob: source. Files and web addresses are not loaded.')
  }
  const { src } = image
  const title = typeof image.title === 'string' && image.title ? image.title : 'Picture'
  return {
    title,
    owner,
    size: 'fit',
    // `replace` is a separate argument: a plugin's `image` object can't name an attachment to overwrite.
    picture: { src, name: title, ...(attachment?.replace !== undefined ? { replace: attachment.replace } : {}) },
    ...(typeof image.note === 'string' && image.note ? { note: image.note } : {}),
    // A click on the space around the picture closes the viewer, as around other content.
    mount: (el) => mountPicture(el, src, title, () => useViewer().close(owner)),
  }
}

/**
 * A viewer item for a web picture the user pressed "Load picture from…" on, so that it can
 * be zoomed like any other. Only for that: it is called with the address of a picture already
 * on screen, never one a reply or a plugin names, and it is not offered to plugins. It has no
 * `picture`, so it can't be marked up or attached (the web picture's pixels can't be read
 * back). Throws if the address isn't http or https.
 */
export function webImageItem(image: { src: string; title?: string }, owner: string): ViewerItem {
  if (typeof image?.src !== 'string' || !/^https?:\/\//i.test(image.src)) throw new Error('A web picture needs an http or https address.')
  const { src } = image
  const title = typeof image.title === 'string' && image.title ? image.title : 'Picture'
  return {
    title,
    owner,
    size: 'fit',
    mount: (el) => mountPicture(el, src, title, () => useViewer().close(owner)),
  }
}

/** What is on screen: the item, numbered so a replacement is told apart from what it replaced. */
export type ShownViewer = ViewerItem & { id: number }

export const useViewer = defineStore('viewer', () => {
  const current = ref<ShownViewer | null>(null)
  let serial = 0

  /** Show something, replacing whatever is shown (its `onClose` is called). Returns what `current` is now. */
  function open(item: ViewerItem) {
    const before = current.value
    const shown = markRaw({ ...item, id: ++serial })
    current.value = shown
    before?.onClose?.()
    return shown
  }

  /** Close it; with `owner`, only if that is who opened it. */
  function close(owner?: string) {
    const before = current.value
    if (!before || (owner && before.owner !== owner)) return
    current.value = null
    before.onClose?.()
  }

  return { current, open, close }
})
