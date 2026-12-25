// The user's own themes: every .json file in ~/.config/tinkr/themes is a theme, in the
// same format as a plugin's theme file (`ThemeFile` in plugins/api.ts), without needing
// a plugin around it. Pictures (the icon too) and CSS files are named relative to that folder. The
// folder is watched, so saving a file restyles Tinkr right away.

import { readSkinFiles } from './skins'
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
  const { cssFile, skins: skinFiles, background, icon, light, dark, styles, ...def } = parsed
  /** A picture the file names, read in as a data URL. */
  async function read(path: string) {
    if (isUrl(path)) return path
    const type = IMAGE_TYPES[extensionOf(path)]
    if (!type) throw new Error(`"${path}" isn't a picture Tinkr can use (PNG, JPEG, WebP, GIF or SVG)`)
    return toDataUrl(await folder.readBytes(inside(path)), type)
  }
  /** A background with its picture read in. */
  const embed = async <T extends ThemeFile['background']>(bg: T) => (bg?.image ? { ...bg, image: await read(bg.image) } : bg)
  const picture = await embed(background)
  const mark = icon ? await read(icon) : undefined
  const side = async (s: ThemeFile['light']) =>
    s && { ...s, ...(s.background ? { background: await embed(s.background) } : {}), ...(s.icon ? { icon: await read(s.icon) } : {}) }
  const sides = { light: await side(light), dark: await side(dark) }
  /** A style with the files it names read in, as the theme's are. */
  const look = async (s: NonNullable<ThemeFile['styles']>[number]) =>
    s && {
      ...s,
      ...(s.background ? { background: await embed(s.background) } : {}),
      ...(s.icon ? { icon: await read(s.icon) } : {}),
      ...(s.light ? { light: await side(s.light) } : {}),
      ...(s.dark ? { dark: await side(s.dark) } : {}),
      ...(s.cssFile ? { css: await folder.readText(inside(s.cssFile)) } : {}),
    }
  const looks = Array.isArray(styles) ? await Promise.all(styles.map(look)) : styles
  const skins = await readSkinFiles(skinFiles, (path) => folder.readText(inside(path)))
  return {
    ...def,
    id: USER_PREFIX + stem,
    name: def.name || stem,
    ...(picture ? { background: picture } : {}),
    ...(mark ? { icon: mark } : {}),
    ...(sides.light ? { light: sides.light } : {}),
    ...(sides.dark ? { dark: sides.dark } : {}),
    ...(cssFile ? { css: await folder.readText(inside(cssFile)) } : {}),
    ...(skins ? { skins } : {}),
    ...(looks ? { styles: looks } : {}),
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
  const endings = ['.json', '.svg', '-light.svg', '-dark.svg', '-icon.svg', '-light-icon.svg', '-dark-icon.svg', '.css']
  for (let n = 2; endings.some((end) => taken.has(`${name}${end}`)); n++) name = `${stem}-${n}`

  const plain = (tokens: Record<string, string>) => Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k.replace(/^--tk-/, ''), v]))
  /** How the new file names a picture: its own copy of an SVG, or the same link. */
  async function copyImage(url: string, as: string) {
    const picture = await fetchPicture(url)
    if (!picture.type.startsWith('image/svg')) return url
    await folder.writeText(`${as}.svg`, picture.text)
    return `${as}.svg`
  }
  async function copyPicture({ url, ...placement }: NonNullable<ResolvedTheme['background']>, as: string) {
    return { image: await copyImage(url, as), ...placement }
  }
  // A theme with light and dark sides stays one: starter colors would be the same on both.
  const sided = !!(theme.light || theme.dark)
  const file: ThemeFile = {
    id: name,
    name: `My ${theme.name}`,
    kind: sided ? 'system' : kind,
    tokens: { ...(sided ? {} : base), ...plain(theme.tokens) },
  }
  if (theme.background) file.background = await copyPicture(theme.background, name)
  // A sided theme's `icon` here is the side on screen; only the theme's own is copied.
  const ownIcon = sided ? theme.baseIcon : theme.icon
  if (ownIcon) file.icon = await copyImage(ownIcon, `${name}-icon`)
  if (theme.iconPixelated) file.iconPixelated = true
  for (const shade of ['light', 'dark'] as const) {
    const side = theme[shade]
    if (!side) continue
    file[shade] = {
      tokens: plain(side.tokens),
      ...(side.background ? { background: await copyPicture(side.background, `${name}-${shade}`) } : {}),
      ...(side.icon ? { icon: await copyImage(side.icon, `${name}-${shade}-icon`) } : {}),
    }
  }
  const pictured = !!(theme.background || theme.light?.background || theme.dark?.background)
  if (pictured) file.blur = theme.blur
  if (pictured || theme.backdrop) file.translucency = theme.translucency
  if (theme.backdrop) file.backdrop = theme.backdrop
  if (theme.windowTranslucency !== undefined) file.windowTranslucency = theme.windowTranslucency
  if (theme.panelTranslucency && Object.keys(theme.panelTranslucency).length) file.panelTranslucency = theme.panelTranslucency
  // The copy may load what the original did.
  if (theme.remote?.length) file.remote = [...theme.remote]
  if (theme.css) {
    await folder.writeText(`${name}.css`, theme.css)
    file.cssFile = `${name}.css`
  }
  // Last, so the picture and CSS it names are already there when it's noticed.
  await folder.writeText(`${name}.json`, JSON.stringify(file, null, 2) + '\n')
  return `${name}.json`
}
