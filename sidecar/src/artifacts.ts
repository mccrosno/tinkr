// What Claude may show in the chat (`show`) and save (`screenshot`'s `save_to`): which
// files, how big, where. Everything is limited to the open project folder and Tinkr's
// plugins folder, with links followed first, so a path can't lead out of them.
// Pure apart from the file reads and writes; tested in test/artifacts.test.ts.

import { existsSync } from 'node:fs'
import { placeInFolder } from './chatProject'
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Artifact } from '../../shared/protocol'

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MAX_HTML_CHARS = 400_000

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

/** Kept in the chat's card file as base64 like pictures, so a little larger than a picture but not much. */
export const MAX_AUDIO_BYTES = 16 * 1024 * 1024

/** Formats every webview Tinkr runs in (WebView2, WKWebView, WebKitGTK) can play. */
const AUDIO_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
}

/** The folders files may be read from and saved in. Any can be missing. */
export interface Roots {
  project?: string
  pluginsDir?: string
  /** The chat project's own folder. */
  chatFolder?: string
  /** Whether the turn may write there now (not while planning). */
  chatFolderWritable?: () => boolean
}

const rootsOf = (r: Roots) => [r.project, r.pluginsDir, r.chatFolder].filter((x): x is string => !!x)

/** Is `path` the folder `root` or inside it? (Both already real, so compared as they are on this system.) */
function within(path: string, root: string) {
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const rel = relative(norm(root), norm(path))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** The nearest part of `path` that exists, with links followed, and what is left below it. */
async function realParts(path: string): Promise<{ base: string; rest: string[] }> {
  const rest: string[] = []
  let current = resolve(path)
  for (;;) {
    try {
      return { base: await realpath(current), rest }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      const parent = dirname(current)
      if (parent === current) return { base: current, rest }
      rest.unshift(basename(current))
      current = parent
    }
  }
}

/** Where `path` really is (links followed), and whether that is inside the folders files may be read from and saved in. */
export async function locate(path: string, roots: Roots): Promise<{ real: string; inside: boolean }> {
  const places = rootsOf(roots)
  const absolute = isAbsolute(path) ? path : resolve(places[0] ?? process.cwd(), path)
  const { base, rest } = await realParts(absolute)
  const real = join(base, ...rest)
  for (const root of places) {
    const realRoot = await realpath(root).catch(() => resolve(root))
    if (within(real, realRoot)) return { real, inside: true }
  }
  return { real, inside: false }
}

/**
 * The picture or sound file `show` was asked for, if it lies outside the folders above: the
 * user is asked before it is shown. Null for everything else (inside the folders, a page, a
 * file that isn't a picture or sound, or one that doesn't exist, which the tool reports itself).
 */
export async function shownOutside(input: { image_path?: unknown; audio_path?: unknown }, roots: Roots): Promise<string | null> {
  const path = typeof input.image_path === 'string' ? input.image_path : typeof input.audio_path === 'string' ? input.audio_path : null
  if (!path) return null
  const { real, inside } = await locate(path, roots).catch(() => ({ real: '', inside: true }))
  if (inside) return null
  const ext = extname(real).toLowerCase()
  if (!(ext in IMAGE_TYPES) && !(ext in AUDIO_TYPES)) return null
  return (await stat(real).catch(() => null))?.isFile() ? real : null
}

/**
 * Where `path` really is, if that's inside the project or the plugins folder. A relative
 * path is from the project (or the plugins folder when there is no project). The file
 * needn't exist (for saving). Throws an error Claude can read.
 */
export async function resolveInside(path: string, roots: Roots): Promise<string> {
  const places = rootsOf(roots)
  if (!places.length) throw new Error('No project folder is open, so there is nowhere to read or save files for this.')
  const { real, inside } = await locate(path, roots)
  if (inside) return real
  const others = [...(roots.pluginsDir ? ['the plugins folder'] : []), ...(roots.chatFolder ? ["the chat project's folder"] : [])]
  throw new Error(`${path} is outside the project folder${others.map((o) => ` and ${o}`).join('')}. Tinkr only reads and saves files there.`)
}

/** A picture file as an artifact. */
export async function imageArtifact(id: string, path: string, title: string | undefined, roots: Roots, approved?: string): Promise<Artifact> {
  // `approved`: a file outside the folders that the user said yes to (shown to them as this real path).
  const real = approved ?? (await resolveInside(path, roots))
  const mediaType = IMAGE_TYPES[extname(real).toLowerCase()]
  if (!mediaType) throw new Error(`${basename(real)} isn't a picture Tinkr can show. Use .png, .jpg, .gif or .webp.`)
  const info = await stat(real).catch(() => null)
  if (!info?.isFile()) throw new Error(`${path} isn't a file that exists.`)
  if (info.size > MAX_IMAGE_BYTES) throw new Error(`${basename(real)} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`)
  return { id, kind: 'image', title: title ?? basename(real), mediaType, data: (await readFile(real)).toString('base64'), savedTo: displayPath(real, roots) }
}

/** A sound file as an artifact, played in the chat card itself. */
export async function audioArtifact(id: string, path: string, title: string | undefined, roots: Roots, approved?: string): Promise<Artifact> {
  const real = approved ?? (await resolveInside(path, roots))
  const mediaType = AUDIO_TYPES[extname(real).toLowerCase()]
  if (!mediaType) throw new Error(`${basename(real)} isn't a sound file Tinkr can play. Use ${Object.keys(AUDIO_TYPES).join(', ')}.`)
  const info = await stat(real).catch(() => null)
  if (!info?.isFile()) throw new Error(`${path} isn't a file that exists.`)
  if (info.size > MAX_AUDIO_BYTES) throw new Error(`${basename(real)} is larger than ${MAX_AUDIO_BYTES / 1024 / 1024} MB.`)
  return { id, kind: 'audio', title: title ?? basename(real), mediaType, data: (await readFile(real)).toString('base64'), savedTo: displayPath(real, roots) }
}

/** A page, from text or from a file, as an artifact. */
export async function htmlArtifact(id: string, source: { html?: string; path?: string }, title: string | undefined, roots: Roots): Promise<Artifact> {
  let html = source.html
  let name = 'Preview'
  if (html === undefined && source.path) {
    const real = await resolveInside(source.path, roots)
    const info = await stat(real).catch(() => null)
    if (!info?.isFile()) throw new Error(`${source.path} isn't a file that exists.`)
    if (info.size > MAX_HTML_CHARS * 4) throw new Error(`${basename(real)} is too large to show.`)
    html = await readFile(real, 'utf8')
    name = basename(real)
  }
  if (!html?.trim()) throw new Error('There is no HTML to show.')
  if (html.length > MAX_HTML_CHARS) throw new Error(`The page is larger than ${MAX_HTML_CHARS / 1000} thousand characters.`)
  return { id, kind: 'html', title: title ?? name, html }
}

/**
 * Where a picture may be saved: only with the right ending (`.png`, or a
 * recording's format), only inside the project or plugins folder, and
 * never in a ".git" folder. In the chat project's folder, further: not while planning,
 * not a guarded name, and never over a file. Returns the real path. Nothing is written.
 */
export async function checkSavePath(path: string, roots: Roots, ending = '.png'): Promise<string> {
  if (extname(path).toLowerCase() !== ending) throw new Error(`save_to must end in ${ending} (got "${path}").`)
  const real = await resolveInside(path, roots)
  if (real.split(sep).some((part) => part.toLowerCase() === '.git')) throw new Error("Pictures can't be saved inside a .git folder.")
  const place = onlyInChatFolder(real, roots)
  if (place) {
    if (roots.chatFolderWritable && !roots.chatFolderWritable()) throw new Error("This chat is in plan mode: don't save files until the user approves your plan.")
    if (place === 'guarded') throw new Error("Pictures can't be saved there in the chat project's folder.")
    if (existsSync(real)) throw new Error(`${basename(real)} is already in the chat project's folder. Save it under another name.`)
  }
  return real
}

/** Save a picture Claude took (see `checkSavePath`). Returns the path to show: relative to the project when inside it. */
export async function savePicture(path: string, base64: string, roots: Roots, ending = '.png'): Promise<string> {
  const real = await checkSavePath(path, roots, ending)
  await mkdir(dirname(real), { recursive: true })
  // `wx` fails rather than replace, should a file appear in the project folder meanwhile.
  await writeFile(real, Buffer.from(base64, 'base64'), { flag: onlyInChatFolder(real, roots) ? 'wx' : 'w' })
  return displayPath(real, roots)
}

/** Where `real` is in the chat project's folder, when the folder is the only reason it may be written. */
function onlyInChatFolder(real: string, roots: Roots) {
  const ownRoot = [roots.project, roots.pluginsDir].some((root) => !!root && within(real, resolve(root)))
  return !ownRoot && roots.chatFolder ? placeInFolder(real, roots.chatFolder) : null
}

/** A path relative to the project, with forward slashes, when it's inside it. */
function displayPath(real: string, roots: Roots) {
  const rel = roots.project ? relative(roots.project, real) : ''
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : real
}
