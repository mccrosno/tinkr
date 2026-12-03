// What Claude may show in the chat (`show`) and save (`screenshot`'s `save_to`): which
// files, how big, where. Everything is limited to the open project folder and Tinkr's
// plugins folder, with links followed first, so a path can't lead out of them.
// Pure apart from the file reads and writes; tested in test/artifacts.test.ts.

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

/** The folders files may be read from and saved in. Either can be missing. */
export interface Roots {
  project?: string
  pluginsDir?: string
}

const rootsOf = (r: Roots) => [r.project, r.pluginsDir].filter((x): x is string => !!x)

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

/**
 * Where `path` really is, if that's inside the project or the plugins folder. A relative
 * path is from the project (or the plugins folder when there is no project). The file
 * needn't exist (for saving). Throws an error Claude can read.
 */
export async function resolveInside(path: string, roots: Roots): Promise<string> {
  const places = rootsOf(roots)
  if (!places.length) throw new Error('No project folder is open, so there is nowhere to read or save files for this.')
  const absolute = isAbsolute(path) ? path : resolve(places[0], path)
  const { base, rest } = await realParts(absolute)
  const real = join(base, ...rest)
  for (const root of places) {
    const realRoot = await realpath(root).catch(() => resolve(root))
    if (within(real, realRoot)) return real
  }
  throw new Error(`${path} is outside the project folder${roots.pluginsDir ? ' and the plugins folder' : ''}. Tinkr only reads and saves files there.`)
}

/** A picture file as an artifact. */
export async function imageArtifact(id: string, path: string, title: string | undefined, roots: Roots): Promise<Artifact> {
  const real = await resolveInside(path, roots)
  const mediaType = IMAGE_TYPES[extname(real).toLowerCase()]
  if (!mediaType) throw new Error(`${basename(real)} isn't a picture Tinkr can show. Use .png, .jpg, .gif or .webp.`)
  const info = await stat(real).catch(() => null)
  if (!info?.isFile()) throw new Error(`${path} isn't a file that exists.`)
  if (info.size > MAX_IMAGE_BYTES) throw new Error(`${basename(real)} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`)
  return { id, kind: 'image', title: title ?? basename(real), mediaType, data: (await readFile(real)).toString('base64'), savedTo: displayPath(real, roots) }
}

/** A sound file as an artifact, played in the chat card itself. */
export async function audioArtifact(id: string, path: string, title: string | undefined, roots: Roots): Promise<Artifact> {
  const real = await resolveInside(path, roots)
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
 * Where a picture may be saved: only with the right ending (`.png`, or `.webp` for a
 * recording), only inside the project or plugins folder, and
 * never in a ".git" folder. Returns the real path. Nothing is written.
 */
export async function checkSavePath(path: string, roots: Roots, ending: '.png' | '.webp' = '.png'): Promise<string> {
  if (extname(path).toLowerCase() !== ending) throw new Error(`save_to must end in ${ending} (got "${path}").`)
  const real = await resolveInside(path, roots)
  if (real.split(sep).some((part) => part.toLowerCase() === '.git')) throw new Error("Pictures can't be saved inside a .git folder.")
  return real
}

/** Save a picture Claude took (see `checkSavePath`). Returns the path to show: relative to the project when inside it. */
export async function savePicture(path: string, base64: string, roots: Roots, ending: '.png' | '.webp' = '.png'): Promise<string> {
  const real = await checkSavePath(path, roots, ending)
  await mkdir(dirname(real), { recursive: true })
  await writeFile(real, Buffer.from(base64, 'base64'))
  return displayPath(real, roots)
}

/** A path relative to the project, with forward slashes, when it's inside it. */
function displayPath(real: string, roots: Roots) {
  const rel = roots.project ? relative(roots.project, real) : ''
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : real
}
