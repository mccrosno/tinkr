// Pictures named by a block. The same rule as pictures in Markdown (../images.ts): showing a
// reply fetches nothing, so a web picture waits for a press. A file must be a picture inside
// the open folder.

import { joinPath, relativeTo } from '../../workspace/fs'
import { el } from './dom'

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }
const MAX_BYTES = 8 * 1024 * 1024

export type PictureSource =
  | { kind: 'data'; src: string }
  | { kind: 'web'; src: string; host: string }
  | { kind: 'file'; path: string; type: string }
  | { kind: 'refused'; why: string }

/** What a picture's address means, for the open folder `root`. */
export function pictureSource(address: string, root: string | null): PictureSource {
  if (/^data:image\//i.test(address)) return { kind: 'data', src: address }
  if (/^https?:\/\//i.test(address)) {
    try {
      return { kind: 'web', src: address, host: new URL(address).host }
    } catch {
      return { kind: 'refused', why: "isn't a web address" }
    }
  }
  // Anything else with a scheme ("javascript:", "file:"), but not a drive letter.
  if (/^[a-z][a-z0-9+.-]+:/i.test(address)) return { kind: 'refused', why: "isn't a kind of address pictures load from" }
  if (!root) return { kind: 'refused', why: 'needs an open folder' }
  let path = address
  try {
    path = decodeURIComponent(address)
  } catch {
    // A "%" that isn't an escape: the name as written.
  }
  const outside = { kind: 'refused', why: 'is outside the open folder' } as const
  // "a/../../x" starts with the folder but leaves it; refuse ".." outright. A path starting
  // with two slashes is another computer's.
  if (/(^|[\\/])\.\.([\\/]|$)/.test(path) || /^[\\/]{2}/.test(path)) return outside
  const type = TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]
  if (!type) return { kind: 'refused', why: "isn't a png, jpg, gif, webp or svg file" }
  const absolute = /^([a-z]:[\\/]|\/)/i.test(path)
  if (absolute && relativeTo(root, path) === path) return outside
  return { kind: 'file', path: absolute ? path : joinPath(root, path.replace(/^\.[\\/]/, '')), type }
}

interface Files {
  root: string | null
  read: (path: string) => Promise<Uint8Array>
  /** A picture already in the chat that the address names, as a data: URL. */
  shown?: (address: string) => string | null
  /** Show one large. */
  enlarge?: (src: string, alt: string) => void
  /** Is this site one the user lets pictures load from without a press? */
  allowed?: (host: string) => boolean
  /** The user pressed "Always from …": remember the site. */
  remember?: (host: string) => void
}

export function loadPicture(host: HTMLElement, address: string, alt: string, files: Files, onCleanup: (cleanup: () => void) => void) {
  const known = files.shown?.(address)
  const source: PictureSource = known ? { kind: 'data', src: known } : pictureSource(address, files.root)
  const missing = (why: string) => host.replaceChildren(el('div', { class: 'tkb-missing' }, `${alt || 'Picture'}: ${address} ${why}.`))
  const show = (src: string) => {
    const img = el('img', { src, alt })
    img.addEventListener('error', () => missing("couldn't be shown"))
    if (!files.enlarge) return void host.replaceChildren(img)
    const button = el('button', { type: 'button', class: 'tkb-enlarge', title: 'View larger', 'aria-label': `View larger: ${alt || 'picture'}` }, img)
    button.addEventListener('click', () => files.enlarge!(img.src, alt))
    host.replaceChildren(button)
  }
  if (source.kind === 'refused') return void missing(source.why)
  if (source.kind === 'data') return show(source.src)
  if (source.kind === 'web') {
    // A site the user has allowed needs no press; any other waits for one.
    if (files.allowed?.(source.host)) return show(source.src)
    const button = el('button', { type: 'button', title: source.src }, `Load picture from ${source.host}`)
    button.addEventListener('click', () => show(source.src))
    const buttons = [button]
    if (files.remember) {
      const always = el('button', { type: 'button', class: 'tkb-always', title: `Load pictures from ${source.host} without asking from now on. Change it in Settings > Chat.` }, `Always from ${source.host}`)
      always.addEventListener('click', () => {
        files.remember!(source.host)
        show(source.src)
      })
      buttons.push(always)
    }
    return void host.replaceChildren(...buttons)
  }
  let gone = false
  let url = ''
  onCleanup(() => {
    gone = true
    if (url) URL.revokeObjectURL(url)
  })
  files.read(source.path).then(
    (bytes) => {
      if (gone) return
      if (bytes.length > MAX_BYTES) return void missing('is larger than 8 MB')
      url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: source.type }))
      show(url)
    },
    () => gone || missing("couldn't be read"),
  )
}
