// Which icon each entry of the Files tree gets: Tinkr's own (fileIconArt.ts, drawn in the
// theme's text color) unless a plugin replaces it (`api.fileIcons`). Pure: no page.

import { resolveIcon, type Icon } from '../plugins/icons'
import type { FileIconSet, FileIconSource } from '../plugins/api'
import { artSvg, ICON_ART, svgUrl, type ArtId, type IconArt } from './fileIconArt'

/** `image` is drawn as a picture, with its own colors; the others in the text color. */
export type FileIcon = Icon | { image: string }

const EXTENSIONS = new Map<string, ArtId>()
const NAMES = new Map<string, ArtId>()
const FOLDERS = new Map<string, ArtId>()
const MATCHES: [RegExp, ArtId][] = []
for (const [id, art] of Object.entries(ICON_ART) as [ArtId, IconArt][]) {
  for (const ext of art.ext?.split(' ') ?? []) EXTENSIONS.set(ext, id)
  for (const name of art.names?.split(' ') ?? []) NAMES.set(name, id)
  for (const name of art.folders?.split(' ') ?? []) FOLDERS.set(name, id)
  if (art.match) MATCHES.push([art.match, id])
}

/** Tinkr's icon for a file name (lower case), or null if it has none for it. */
export function builtInFile(lower: string): ArtId | null {
  const exact = NAMES.get(lower) ?? MATCHES.find(([pattern]) => pattern.test(lower))?.[1]
  if (exact) return exact
  for (const ext of endings(lower)) {
    const found = EXTENSIONS.get(ext)
    if (found) return found
  }
  return null
}

/** A plugin's set, with its icon strings resolved and its keys in lower case. */
export interface FileIcons {
  files: Map<string, FileIcon>
  extensions: Map<string, FileIcon>
  folders: Map<string, { closed: FileIcon; open: FileIcon }>
  file: FileIcon | null
  folder: FileIcon | null
  folderOpen: FileIcon | null
}

/** A colored icon's picture. Only SVG, and only from the plugin itself: nothing off the network. */
function imageUrl(image: unknown, url: (path: string) => string) {
  if (typeof image !== 'string') return null
  const text = image.trim()
  if (/^<svg[\s>]/i.test(text)) return svgUrl(text)
  if (text.startsWith('data:image/svg+xml')) return text
  return /\.svg$/i.test(text) && !/^([a-z][\w+.-]*:|\/)/i.test(text) ? url(text) : null
}

/** Check what a plugin gave. `url` is for .svg files in its folder; what can't be used is warned about and left out. */
export function resolveFileIcons(set: FileIconSet, url: (path: string) => string, warn: (message: string) => void): FileIcons {
  if (!set || typeof set !== 'object') throw new Error('api.fileIcons.register needs an object of icons')
  const one = (what: string, value: unknown): FileIcon | null => {
    if (value === undefined) return null
    if (value && typeof value === 'object') {
      const image = imageUrl((value as { image?: unknown }).image, url)
      if (!image) warn(`file icons: ${what} "image" must be the path of an .svg file, or SVG text starting "<svg"`)
      return image ? { image } : null
    }
    const icon = resolveIcon(value, url)
    if (!icon) warn(`file icons: ${what} must be SVG path data (like "M4 6h16") or the path of an .svg file`)
    return icon
  }
  const table = (what: string, from: Record<string, FileIconSource> | undefined, key: (k: string) => string) => {
    const out = new Map<string, FileIcon>()
    for (const [name, value] of Object.entries(from ?? {})) {
      const icon = one(`${what} "${name}"`, value)
      if (icon) out.set(key(name.toLowerCase()), icon)
    }
    return out
  }
  const folders: FileIcons['folders'] = new Map()
  for (const [name, value] of Object.entries(set.folders ?? {})) {
    const pair = typeof value === 'object' && value && 'closed' in value ? value : { closed: value as FileIconSource, open: undefined }
    const closed = one(`folder "${name}"`, pair?.closed)
    if (closed) folders.set(name.toLowerCase(), { closed, open: one(`open folder "${name}"`, pair.open) ?? closed })
  }
  return {
    files: table('file', set.files, (k) => k),
    extensions: table('extension', set.extensions, (k) => k.replace(/^\./, '')),
    folders,
    file: one('"file"', set.file),
    folder: one('"folder"', set.folder),
    folderOpen: one('"folderOpen"', set.folderOpen),
  }
}

/** "a.d.ts" -> ["d.ts", "ts"]: the longest ending first. */
function endings(name: string) {
  const parts = name.split('.')
  return parts.slice(1).map((_, i) => parts.slice(i + 1).join('.'))
}

const urls = new Map<ArtId, Icon>()
function own(id: ArtId): Icon {
  let icon = urls.get(id)
  if (!icon) urls.set(id, (icon = { url: svgUrl(artSvg(id)) }))
  return icon
}

/**
 * The icon for an entry. `sets` is oldest first, and a newer one wins. A plugin's icon for a
 * name or extension beats Tinkr's; its plain `file`/`folder` replaces only Tinkr's plain one.
 */
export function iconOf(name: string, isDir: boolean, open: boolean, sets: readonly FileIcons[]): FileIcon {
  const lower = name.toLowerCase()
  const first = <T>(get: (set: FileIcons) => T | null | undefined) => {
    for (let i = sets.length - 1; i >= 0; i--) {
      const found = get(sets[i])
      if (found) return found
    }
    return null
  }
  if (isDir) {
    const named = first((s) => s.folders.get(lower))
    if (named) return open ? named.open : named.closed
    const plain = open ? (first((s) => s.folderOpen) ?? first((s) => s.folder)) : first((s) => s.folder)
    return plain ?? own(FOLDERS.get(lower) ?? (open ? 'folderOpen' : 'folder'))
  }
  const exact = first((s) => s.files.get(lower))
  if (exact) return exact
  for (const ext of endings(lower)) {
    const found = first((s) => s.extensions.get(ext))
    if (found) return found
  }
  const known = builtInFile(lower)
  return known ? own(known) : (first((s) => s.file) ?? own('file'))
}
