// Named icons: what `icon: "rewind"` stands for in a component or a card's button.
//
// A name is looked up in the sets plugins and themes registered (`api.icons.register`, a
// theme's `icons`), newest first, and then in Tinkr's own (builtins/icons.ts). So one
// plugin or theme can redraw an icon everywhere it is used by name, and what it leaves out
// stays Tinkr's. Path data (SVG path data on a 24x24 grid, "M4 6h16M4 12h16") is also
// accepted wherever a name is, and is used as written.
//
// Only path data is ever accepted from a plugin: it is drawn as a line in the text color,
// so nothing loads and nothing runs. Pure: no page, so it is tested without one.

import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'

/** SVG path data, as a plugin's `icon` gives it: a "move to" then a number, and only path characters. */
const PATH_DATA = /^\s*[Mm]\s*[-+.\d][-+.\deE,\sMmLlHhVvCcSsQqTtAaZz]*$/

/** Is `d` path data for a 24x24 line icon? Anything else (a URL, markup) is refused. */
export const isPathData = (d: unknown): d is string => typeof d === 'string' && d.length <= 4000 && PATH_DATA.test(d)

/** What a name looks like: letters, digits and dashes, starting with a letter. Path data never matches (it has a space or starts "M" and a number). */
export const ICON_NAME = /^[a-z][a-z0-9-]{0,39}$/i

/** Tinkr's own icons by name. A name in `UI_ICONS` beats the same name in `PANEL_ICONS`. */
const BUILT_IN: Readonly<Record<string, string>> = { ...PANEL_ICONS, ...UI_ICONS }

interface IconSet {
  id: string
  icons: Map<string, string>
}

/** Oldest first; a newer set wins. */
let sets: IconSet[] = []
const listeners = new Set<() => void>()

function changed() {
  for (const listener of [...listeners]) listener()
}

/**
 * Add a set of icons by name. `owner` names the plugin or theme (for warnings). A name or
 * path that can't be used is warned about and left out. Returns what removes the set.
 */
export function registerIcons(owner: string, raw: unknown, warn: (message: string) => void = () => {}): () => void {
  const icons = new Map<string, string>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warn(`icons: ${owner} must give an object of icons, like { "rewind": "M9 5L4 10l5 5" }`)
  } else {
    for (const [name, path] of Object.entries(raw)) {
      if (!ICON_NAME.test(name)) warn(`icons: "${name}" isn't a usable name (letters, digits and dashes, starting with a letter)`)
      else if (!isPathData(path)) warn(`icons: "${name}" must be SVG path data on a 24x24 grid (like "M4 6h16"), not a file or markup`)
      else icons.set(name.toLowerCase(), path)
    }
  }
  const set: IconSet = { id: owner, icons }
  sets = [...sets, set]
  changed()
  return () => {
    if (!sets.includes(set)) return
    sets = sets.filter((s) => s !== set)
    changed()
  }
}

/**
 * The path data for an icon: path data stands for itself, a name is looked up (newest set
 * first, then Tinkr's own). Undefined when it is neither, so a caller can leave the icon out.
 */
export function iconPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const isPath: boolean = isPathData(value)
  if (isPath) return value
  if (!ICON_NAME.test(value)) return undefined
  const name = value.toLowerCase()
  for (let i = sets.length - 1; i >= 0; i--) {
    const found = sets[i]!.icons.get(name)
    if (found) return found
  }
  return BUILT_IN[value] ?? BUILT_IN[name]
}

/** Tinkr's own icons by their path, to find the name an icon in the window was drawn from. UI_ICONS first, as in BUILT_IN. */
const NAME_OF = new Map<string, string>()
for (const [name, path] of Object.entries(BUILT_IN)) if (!NAME_OF.has(path)) NAME_OF.set(path, name)

/**
 * What to draw in place of one of Tinkr's own icons (`path` as the window has it): the
 * drawing a plugin or theme registered for its name, else `path` itself. This is how the
 * window's own icons (AppIcon) follow `api.icons.register` and a theme's `icons`.
 */
export function redrawn(path: string): string {
  const name = NAME_OF.get(path)
  if (name === undefined) return path
  for (let i = sets.length - 1; i >= 0; i--) {
    const found = sets[i]!.icons.get(name.toLowerCase())
    if (found) return found
  }
  return path
}

/** Every name there is an icon for, sorted: Tinkr's and the registered ones. */
export function iconNames(): string[] {
  const names = new Set(Object.keys(BUILT_IN).map((n) => n.toLowerCase()))
  for (const set of sets) for (const name of set.icons.keys()) names.add(name)
  return [...names].sort()
}

/** Call `listener` after any set comes or goes, so a drawn icon can be drawn again. Returns what stops it. */
export function onIconsChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Forget every registered set (tests). */
export function resetIcons() {
  sets = []
  changed()
}
