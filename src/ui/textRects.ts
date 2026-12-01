// Where the visible text is, for `overlay.textRects`. Reading it never changes the page.
//
// The page is walked from the elements asked about, skipping whole branches that are out
// of view, so the cost depends on what's on screen and not on how long the chat is.
// Words are measured one by one with a Range; lines are those words put together again.

import type { Rect, TextBox } from '../plugins/api'
import { intersect, union } from './geometry'
import { clips, toRect } from './visible'

/** A measured word. `block` is whatever holds its paragraph; words only join within one. */
export interface Word extends TextBox {
  block: unknown
  /** There was a space before it in the text. */
  spaced: boolean
  /** Where it is in the page, for `overlay.grab`. */
  node?: Text
  start?: number
  /** A grabbed word was left out just before it, so it starts a new line box. */
  afterGap?: boolean
}

/** Do the two sit on the same line? More than half of the shorter one overlaps vertically. */
function sameLine(a: Rect, b: Rect) {
  const overlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return overlap > Math.min(a.height, b.height) / 2
}

/** Words in reading order, joined into one box per line of each block. */
export function toLines(words: Word[]): TextBox[] {
  const lines: Word[] = []
  for (const word of words) {
    const line = lines.at(-1)
    // `x` going back means it wrapped, or jumped to another column.
    if (line && !word.afterGap && line.block === word.block && sameLine(line, word) && word.x >= line.x) {
      Object.assign(line, union(line, word), { text: line.text + (word.spaced ? ' ' : '') + word.text })
    } else lines.push({ ...word })
  }
  return lines.map(({ x, y, width, height, text }) => ({ x, y, width, height, text }))
}

export const toWords = (words: Word[]): TextBox[] => words.map(({ x, y, width, height, text }) => ({ x, y, width, height, text }))

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'SELECT', 'OPTION', 'NOSCRIPT', 'TEMPLATE'])

/** Fully see-through text ("transparent", or any color with an alpha of 0). */
export const seeThrough = (color: string) => color === 'transparent' || /^rgba\([^)]*,\s*0\)$|\/\s*0\)$/.test(color)

/**
 * Add the visible words inside `el` (whose visible area is `area`) to `out`, in window
 * coordinates. `taken` words (grabbed ones, which can't be seen) are left out.
 */
export function readWords(el: Element, area: Rect, out: Word[], taken: (node: Text, start: number) => boolean = () => false) {
  const range = document.createRange()
  /** The text so far ended in a space (which may be in another element than the next word). */
  let gap = false
  /** A word was just left out. */
  let skipped = false

  function text(node: Text, block: Element, clip: Rect) {
    const content = node.data
    range.selectNodeContents(node)
    // Skip text that's out of view before measuring each of its words.
    if (!intersect(toRect(range.getBoundingClientRect()), clip)) return
    for (const match of content.matchAll(/\S+/g)) {
      if (taken(node, match.index)) {
        skipped = true
        continue
      }
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      // More than one rectangle: a long word broken over lines.
      for (const r of range.getClientRects()) {
        const seen = intersect(toRect(r), clip)
        if (!seen) continue
        out.push({ ...seen, text: match[0], block, spaced: match.index > 0 || gap, node, start: match.index, afterGap: skipped })
        skipped = false
      }
    }
  }

  function walk(el: Element, block: Element, clip: Rect, style: CSSStyleDeclaration) {
    const show = style.visibility !== 'hidden' && !seeThrough(style.color)
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.TEXT_NODE) {
        const { data } = node as Text
        gap ||= /^\s/.test(data)
        if (!/\S/.test(data)) continue
        if (show) text(node as Text, block, clip)
        gap = /\s$/.test(data)
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const child = node as Element
      if (SKIP.has(child.tagName.toUpperCase()) || child.hasAttribute('data-tk-overlay')) continue
      const rect = toRect(child.getBoundingClientRect())
      // An element with no box of its own (`display: contents`) says nothing about its text.
      const boxed = rect.width > 0 || rect.height > 0
      const seen = boxed ? intersect(rect, clip) : null
      // Out of view: skipped before its styles are looked up, so a long chat doesn't
      // mean a lookup for every message in it.
      if (boxed && !seen) continue
      const childStyle = getComputedStyle(child)
      if (childStyle.display === 'none' || childStyle.opacity === '0') continue
      const inline = childStyle.display.startsWith('inline') || childStyle.display === 'contents'
      walk(child, inline ? block : child, seen && clips(childStyle) ? seen : clip, childStyle)
    }
  }

  walk(el, el, area, getComputedStyle(el))
}
