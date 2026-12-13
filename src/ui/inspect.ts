// Describing what's on screen for Claude (the `inspect_ui` and `reload_plugin` tools) as
// text. No DOM here, so it can be tested; inspectPage.ts reads the real page.
//
// **Redacted.** Nothing here reads an element's text, and only the attributes and styles
// listed below are ever asked for, so file names, chat titles and replies can't get out:
// they're in text, `title`, `aria-label`, `value`, `href`, `src` and the like. Keep it
// that way: add to these lists only things that can't hold what the user typed or opened.

import type { Rect, Target } from '../plugins/api'
import type { FrameStats } from './frame'
import type { ModificationState } from './modify'

/** The attributes an element is described by. Anything else is never read. */
export const ATTRIBUTES = [
  'data-tk-part',
  'data-tk-state',
  'data-tk-panel',
  'data-tk-role',
  'data-tk-key',
  'data-tk-picker',
  'data-tk-slot',
  // Marks the copy of a grabbed word (its text isn't read).
  'data-tk-grab',
  // Which skin draws it, and why Tinkr's look is shown instead (kit/skin/host.ts).
  'data-tk-skin',
  'data-tk-skin-fallback',
  'role',
  'type',
  'disabled',
  'hidden',
  'aria-checked',
  'aria-disabled',
  'aria-expanded',
  'aria-hidden',
  'aria-pressed',
  'aria-selected',
] as const

const MAX_VALUE = 120
const MAX_CLASSES = 8

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s)

/** What of an element is read. A real Element fits; tests pass plain objects. */
export interface Inspected<E> {
  tagName: string
  getAttribute(name: string): string | null
  children: ArrayLike<E>
}

/** The element's class names that are plain names. */
export function classesOf(el: { getAttribute(name: string): string | null }) {
  const names = (el.getAttribute('class') ?? '').split(/\s+/).filter((c) => /^[\p{L}\p{N}_-]{1,40}$/u.test(c))
  // A reply's code block gets "language-<whatever was typed after the ```>".
  const safe = names.map((c) => (c.startsWith('language-') ? 'language-…' : c))
  return safe.length > MAX_CLASSES ? [...safe.slice(0, MAX_CLASSES), '…'] : safe
}

/** The allowed attributes the element has, as `name="value"`. */
export function attributesOf(el: { getAttribute(name: string): string | null }, skip: readonly string[] = []) {
  return ATTRIBUTES.flatMap((name) => {
    const value = skip.includes(name) ? null : el.getAttribute(name)
    if (value === null) return []
    return [value === '' ? name : `${name}="${clip(value.replace(/["\r\n]/g, ' '), 60)}"`]
  })
}

/** A style value without any address in it (a `url()` can be a file's path, or the file itself). */
export function cleanValue(value: string) {
  return clip(value.replace(/url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)/gi, 'url(…)'), MAX_VALUE)
}

interface Property {
  name: string
  /** Is this the value an element has when nothing sets it? Then it isn't worth a line. */
  plain: (value: string) => boolean
  /** Passed down to children, so only worth repeating when a child's differs. */
  inherited?: boolean
}

const is = (...values: string[]) => (v: string) => values.includes(v)
const prop = (name: string, plain: Property['plain'] = () => false): Property => ({ name, plain })
const passedOn = (name: string, plain: Property['plain'] = () => false): Property => ({ name, plain, inherited: true })
const noLine = (v: string) => v.startsWith('0px') || /\bnone\b/.test(v)

/** The computed styles that are reported. None of them holds text (`content` does, so it's left out). */
const PROPERTIES: Property[] = [
  prop('display', is('block', 'inline')),
  prop('position', is('static')),
  prop('z-index', is('auto')),
  prop('flex-direction', is('row')),
  prop('gap', is('normal', 'normal normal')),
  prop('margin', is('0px')),
  prop('padding', is('0px')),
  // "clip" is what a canvas or picture has by itself.
  prop('overflow', is('visible', 'clip')),
  prop('opacity', is('1')),
  passedOn('visibility', is('visible')),
  passedOn('color'),
  prop('background-color', is('rgba(0, 0, 0, 0)', 'transparent')),
  prop('background-image', is('none')),
  prop('border-top', noLine),
  prop('border-right', noLine),
  prop('border-bottom', noLine),
  prop('border-left', noLine),
  prop('border-radius', is('0px')),
  prop('outline', noLine),
  prop('box-shadow', is('none')),
  passedOn('font-family'),
  passedOn('font-size'),
  passedOn('font-weight', is('400')),
  passedOn('line-height', is('normal')),
  passedOn('text-shadow', is('none')),
  prop('transform', is('none')),
  prop('translate', is('none')),
  prop('rotate', is('none')),
  prop('scale', is('none')),
  prop('filter', is('none')),
  prop('backdrop-filter', is('none')),
  prop('animation-name', is('none')),
  passedOn('pointer-events', is('auto')),
  passedOn('cursor', is('auto')),
]

type Style = (property: string) => string

/** "display: flex; color: rgb(1, 2, 3)", leaving out what's plain or the same as the parent's. */
export function stylesOf(style: Style, parent?: Style) {
  const found = new Map<string, string>()
  for (const p of PROPERTIES) {
    const value = style(p.name)
    if (!value) continue
    if (p.inherited && parent ? parent(p.name) === value : p.plain(value)) continue
    if (p.name === 'flex-direction' && !style('display').includes('flex')) continue
    found.set(p.name, cleanValue(value))
  }
  // Four equal sides are one border.
  const sides = ['border-top', 'border-right', 'border-bottom', 'border-left']
  const values = sides.map((s) => found.get(s))
  if (values[0] && values.every((v) => v === values[0])) {
    const entries = [...found].flatMap(([k, v]): [string, string][] => (k === 'border-top' ? [['border', v]] : sides.includes(k) ? [] : [[k, v]]))
    return entries.map(([k, v]) => `${k}: ${v}`).join('; ')
  }
  return [...found].map(([k, v]) => `${k}: ${v}`).join('; ')
}

const round = Math.round

/** "12,640 744×96": left, top, width and height in whole pixels. */
export const rectText = (r: Rect) => `${round(r.x)},${round(r.y)} ${round(r.width)}×${round(r.height)}`

/** How an element is measured; inspectPage.ts asks the page. */
export interface Measure<E> {
  /** `seen`: the part on screen, in window coordinates. `empty`: its own box has no size. */
  box(el: E): { seen: Rect | null; empty: boolean }
  /** Its computed styles. */
  style(el: E): Style
  /** More to say about it (what's drawn on a canvas, say). */
  note?(el: E): string | null
}

export interface TreeOptions {
  /** Subtracted from the positions, to give them in an overlay's coordinates. */
  origin?: { x: number; y: number }
  /** How many elements to describe at most. */
  budget?: number
  /** The styles around them, so that what they merely inherit isn't repeated. */
  parent?: (property: string) => string
}

const MAX_DEPTH = 8
/** Of several siblings that look alike, how many are described. */
const ALIKE_SHOWN = 2

/**
 * The elements and what's inside them, one line each (and one for its styles). Siblings
 * that look alike are described twice and then counted.
 */
export function describeTree<E extends Inspected<E>>(roots: E[], measure: Measure<E>, { origin, budget = 60, parent }: TreeOptions = {}) {
  const lines: string[] = []
  let left = budget
  let cut = false

  function siblings(elements: E[], depth: number, parent?: Style) {
    const entries = elements.map((el) => {
      const tag = el.tagName.toLowerCase()
      // The key differs between entries that otherwise look the same.
      const alike = [tag, ...classesOf(el), ...attributesOf(el, ['data-tk-key'])].join(' ')
      return { el, tag, alike, box: measure.box(el) }
    })
    // (Not `Map.groupBy`: older WebKit doesn't have it.)
    const groups = new Map<string, typeof entries>()
    for (const entry of entries) groups.set(entry.alike, [...(groups.get(entry.alike) ?? []), entry])
    const shown = new Set<(typeof entries)[number]>()
    /** After which entry to say how many more there are. */
    const more = new Map<(typeof entries)[number], string>()
    for (const group of groups.values()) {
      // The ones on screen are the ones worth describing.
      const picked = [...group.filter((e) => e.box.seen), ...group.filter((e) => !e.box.seen)].slice(0, ALIKE_SHOWN)
      for (const e of picked) shown.add(e)
      const rest = group.filter((e) => !picked.includes(e))
      const last = entries.findLast((e) => picked.includes(e))!
      if (rest.length) more.set(last, `… ${rest.length} more like ${picked.length > 1 ? 'these' : 'this'} (${rest.filter((e) => e.box.seen).length} on screen)`)
    }
    const indent = '  '.repeat(depth)
    for (const entry of entries) {
      if (!shown.has(entry)) continue
      if (left <= 0) {
        cut = true
        return
      }
      left--
      element(entry, indent, depth, parent)
      const rest = more.get(entry)
      if (rest) lines.push(indent + rest)
    }
  }

  function element({ el, tag, box }: { el: E; tag: string; box: ReturnType<Measure<E>['box']> }, indent: string, depth: number, parent?: Style) {
    const style = measure.style(el)
    const classes = classesOf(el)
    const where = box.seen
      ? rectText(origin ? { ...box.seen, x: box.seen.x - origin.x, y: box.seen.y - origin.y } : box.seen)
      : style('display') === 'none'
        ? 'display: none'
        : box.empty
          ? 'no size of its own'
          : 'not on screen'
    const note = measure.note?.(el)
    lines.push(`${indent}${[tag, ...attributesOf(el), ...classes.map((c) => `.${c}`)].join(' ')}  [${where}]${note ? ` ${note}` : ''}`)
    if (box.seen) {
      const styles = stylesOf(style, parent)
      if (styles) lines.push(`${indent}    ${styles}`)
    }
    // Nothing inside something out of view is described, unless its box is empty and
    // what's inside may stick out of it. A drawing's shapes are too much detail.
    if (style('display') === 'none' || (!box.seen && !box.empty && style('display') !== 'contents') || tag === 'svg') return
    const children = Array.from(el.children)
    if (!children.length) return
    if (depth + 1 >= MAX_DEPTH) {
      lines.push(`${indent}  … ${children.length} inside, too deep to list`)
      return
    }
    siblings(children, depth + 1, style)
  }

  siblings(roots, 0, parent)
  if (cut) lines.push('… cut off here: inspect a smaller part to see the rest.')
  return lines
}

/** Of several matches of one part, how many the overview gives a position for. */
const PART_SHOWN = 4

/** The overview: each named part on screen with where it is and its attributes. */
export function describeParts<E extends Inspected<E>>(names: string[], find: (part: string) => E[], measure: Measure<E>) {
  const lines: string[] = []
  const absent: string[] = []
  for (const name of names) {
    const seen = find(name).flatMap((el) => {
      const area = measure.box(el).seen
      return area ? [{ el, area }] : []
    })
    if (!seen.length) {
      absent.push(name)
      continue
    }
    lines.push(`- ${name}${seen.length > 1 ? ` (${seen.length})` : ''}`)
    for (const { el, area } of seen.slice(0, PART_SHOWN)) {
      lines.push(`    ${[rectText(area), ...attributesOf(el, ['data-tk-part'])].join(' ')}`)
    }
    if (seen.length > PART_SHOWN) lines.push(`    … ${seen.length - PART_SHOWN} more`)
  }
  return [...lines, ...(absent.length ? [`Not on screen now: ${absent.join(', ')}`] : [])]
}

/**
 * The rectangle holding every pixel that isn't fully transparent, in the image's own
 * pixels, or null if there's none. `data` is RGBA, as `getImageData` gives it.
 */
export function drawnArea(data: ArrayLike<number>, width: number, height: number): Rect | null {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!data[(y * width + x) * 4 + 3]) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = y
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** "1 selector", "3 selectors". */
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/**
 * The styles a plugin set, as it wrote them. A custom property's value and anything in
 * quotes are left out: a plugin could have put text from the screen there.
 */
function stylesText(styles: [string, string][]) {
  return styles.map(([name, value]) => (name.startsWith('--') ? name : `${name}: ${cleanValue(value.replace(/"[^"]*"|'[^']*'/g, '"…"'))}`)).join('; ')
}

export function modificationText({ target, styles, elements, leftAlone }: ModificationState) {
  const on = elements ? `on ${count(elements, 'element')}` : 'on no element right now'
  const alone = leftAlone ? ` (${leftAlone} left alone: a card where Claude asks the user, or what holds a waiting one)` : ''
  return `${targetText(target)}: ${on}${alone}; ${stylesText(styles) || 'no styles'}`
}

/** One `onFrame` listener: how often it has run, how long it takes and whether it fails. */
export function framesText({ frames, totalMs, worstMs, failures, lastError, stopped }: FrameStats) {
  if (!frames) return "onFrame: hasn't run yet (frames run only while the overlay and the window are visible)"
  const worked = frames - failures
  const timing = worked ? `, ${(totalMs / worked).toFixed(1)} ms on average, worst ${worstMs.toFixed(1)} ms` : ''
  const failed = failures ? `; failed ${count(failures, 'time')}, last with "${clip(lastError ?? '', 300)}"` : ''
  return `onFrame: ran ${count(frames, 'frame')}${timing}${failed}${stopped ? ' (stopped: it kept failing)' : ''}`
}

/** What an overlay covers, as the plugin asked for it. */
export function targetText(target: Target | undefined) {
  if (target === undefined) return 'the whole window'
  if (typeof target === 'string') return target
  if ('getBoundingClientRect' in target) return 'an element it chose'
  const part = target.panel === undefined ? target.part : target.part === 'panel' ? `panel "${target.panel}"` : `${target.part} in panel "${target.panel}"`
  return target.role === undefined ? part : `${part}, role ${target.role}`
}
