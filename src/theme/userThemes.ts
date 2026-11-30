// The user's own themes: every .json file in ~/.config/tinkr/themes is a theme, in the
// same format as a plugin's theme file (`ThemeFile` in plugins/api.ts), without needing
// a plugin around it. Pictures and CSS files are named relative to that folder. The
// folder is watched, so saving a file restyles Tinkr right away.

import type { Disposable, ThemeDefinition, ThemeFile } from '../plugins/api'
import type { ResolvedTheme } from './apply'

/** The themes folder. Names are plain file names inside it. */
export interface ThemeFolder {
  dir: string
  list(): Promise<string[]>
  readText(name: string): Promise<string>
  readBytes(name: string): Promise<Uint8Array>
  writeText(name: string, text: string): Promise<void>
}

/** A user theme's id is this plus its file name without ".json". */
export const USER_PREFIX = 'user.'

const IMAGE_TYPES: Record<string, string> = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
}
const extensionOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase()
const isUrl = (s: string) => /^(https?|data|blob|tinkr-plugin):/.test(s)

/** A path a theme file names, refused if it could leave the themes folder. */
function inside(path: string) {
  if (/^([a-zA-Z]:|[\\/])/.test(path) || /(^|[\\/])\.\.([\\/]|$)/.test(path)) throw new Error(`"${path}" must be a file inside the themes folder`)
  return path
}

function toDataUrl(bytes: Uint8Array, type: string) {
  let binary = ''
  // In pieces: spreading a whole picture into one call overflows the stack.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${type};base64,${btoa(binary)}`
}

/** One theme file as a definition ready to register. */
async function readTheme(folder: ThemeFolder, file: string): Promise<ThemeDefinition> {
  const parsed = JSON.parse(await folder.readText(file)) as ThemeFile
  if (!parsed || typeof parsed !== 'object') throw new Error('it should hold a JSON object')
  const stem = file.replace(/\.json$/i, '')
  const { cssFile, background, ...def } = parsed
  let picture = background
  if (background?.image && !isUrl(background.image)) {
    const type = IMAGE_TYPES[extensionOf(background.image)]
    if (!type) throw new Error(`"${background.image}" isn't a picture Tinkr can use (PNG, JPEG, WebP, GIF or SVG)`)
    picture = { ...background, image: toDataUrl(await folder.readBytes(inside(background.image)), type) }
  }
  return {
    ...def,
    id: USER_PREFIX + stem,
    name: def.name || stem,
    ...(picture ? { background: picture } : {}),
    ...(cssFile ? { css: await folder.readText(inside(cssFile)) } : {}),
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export class UserThemes {
  private registered: Disposable[] = []
  /** Problems already reported, so an untouched broken file isn't reported on every change. */
  private reported = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Loads run one after another. */
  private queue: Promise<void> = Promise.resolve()

  constructor(
    readonly folder: ThemeFolder,
    private register: (theme: ThemeDefinition) => Disposable,
    private report: (message: string) => void,
    private delayMs = 150,
  ) {}

  /** (Re)read every theme file. */
  load() {
    this.queue = this.queue.then(() => this.reload())
    return this.queue
  }

  /** Something in the folder changed: reload once it's quiet. */
  changed() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.load(), this.delayMs)
  }

  private async reload() {
    const problems = new Set<string>()
    const themes: { file: string; def: ThemeDefinition }[] = []
    try {
      const files = (await this.folder.list()).filter((f) => /\.json$/i.test(f)).sort()
      for (const file of files) {
        try {
          themes.push({ file, def: await readTheme(this.folder, file) })
        } catch (e) {
          problems.add(`theme file ${file}: ${message(e)}`)
        }
      }
    } catch (e) {
      problems.add(`couldn't read the themes folder: ${message(e)}`)
    }
    // Swap with nothing awaited in between, so the theme in use never goes missing for a
    // moment (the app would fall back to "System" and flash).
    for (const d of this.registered) d.dispose()
    this.registered = []
    for (const { file, def } of themes) {
      try {
        this.registered.push(this.register(def))
      } catch (e) {
        problems.add(`theme file ${file}: ${message(e)}`)
      }
    }
    for (const p of problems) if (!this.reported.has(p)) this.report(p)
    this.reported = problems
  }
}

/** The colors a new theme file lists, so there's something to edit. */
const STARTER_TOKENS = [
  'bg', 'surface', 'surface-2', 'border', 'text', 'text-muted', 'accent', 'accent-hover', 'on-accent', 'user-bubble', 'code-bg', 'focus', 'selection',
]

/** The values `tokens.css` gives the starter colors in its dark or light set. */
export function baseTokens(css: string, kind: 'dark' | 'light') {
  const selector = kind === 'dark' ? ':root {' : ":root[data-tk-scheme='light'] {"
  const start = css.indexOf(selector)
  const block = start < 0 ? '' : css.slice(start, css.indexOf('}', start))
  const values: Record<string, string> = {}
  for (const name of STARTER_TOKENS) {
    const found = new RegExp(`--tk-${name}:\\s*([^;]+);`).exec(block)
    if (found) values[name] = found[1].trim()
  }
  return values
}

/**
 * Write a copy of `theme` into the folder as a starting point, and return the new
 * file's name. `base` is `baseTokens` for the theme's kind; `fetchPicture` gets a
 * theme's picture (an SVG is copied beside the file; anything else stays a link).
 */
export async function copyTheme(
  folder: ThemeFolder,
  theme: ResolvedTheme,
  kind: 'dark' | 'light',
  base: Record<string, string>,
  fetchPicture: (url: string) => Promise<{ type: string; text: string }>,
): Promise<string> {
  const taken = new Set((await folder.list()).map((f) => f.toLowerCase()))
  const stem = `my-${theme.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'theme'}`
  let name = stem
  for (let n = 2; ['json', 'svg', 'css'].some((ext) => taken.has(`${name}.${ext}`)); n++) name = `${stem}-${n}`

  const own = Object.fromEntries(Object.entries(theme.tokens).map(([k, v]) => [k.replace(/^--tk-/, ''), v]))
  const file: ThemeFile = { id: name, name: `My ${theme.name}`, kind, tokens: { ...base, ...own } }
  if (theme.background) {
    const { url, ...placement } = theme.background
    const picture = await fetchPicture(url)
    const isSvg = picture.type.startsWith('image/svg')
    if (isSvg) await folder.writeText(`${name}.svg`, picture.text)
    file.background = { image: isSvg ? `${name}.svg` : url, ...placement }
    file.blur = theme.blur
  }
  if (theme.background || theme.backdrop) file.translucency = theme.translucency
  if (theme.backdrop) file.backdrop = theme.backdrop
  if (theme.windowTranslucency !== undefined) file.windowTranslucency = theme.windowTranslucency
  if (theme.panelTranslucency && Object.keys(theme.panelTranslucency).length) file.panelTranslucency = theme.panelTranslucency
  if (theme.css) {
    await folder.writeText(`${name}.css`, theme.css)
    file.cssFile = `${name}.css`
  }
  // Last, so the picture and CSS it names are already there when it's noticed.
  await folder.writeText(`${name}.json`, JSON.stringify(file, null, 2) + '\n')
  return `${name}.json`
}
