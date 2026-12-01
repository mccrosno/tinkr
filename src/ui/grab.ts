// `overlay.grab`: take one word of text "off the page". The real word is only painted
// over with nothing (the CSS Custom Highlight API, so Tinkr's elements aren't touched),
// and the plugin gets a copy in its overlay to move around.
//
// A word stays grabbed while it's still there. Chat messages are redrawn from scratch
// when their text changes, so there it's looked for again at the same place in the same
// message; anywhere else, and if it has changed, it's let go.

import type { Disposable, Grab, Rect, TextBox } from '../plugins/api'
import { OURS } from './changes'
import { relativeTo } from './geometry'
import { CARDS } from './modify'
import { toRect } from './visible'

/** Where a word is in the page: `text` starts at `start` in `node`. */
export interface Source {
  node: Text
  start: number
  text: string
}

/** The boxes `textRects` gave by word, so one handed back to `grab` can be traced. */
const sources = new WeakMap<TextBox, Source>()
export const rememberWord = (box: TextBox, source: Source) => void sources.set(box, source)

/** Is `word` at `start`, as a whole word (nothing but space on either side)? */
export function isWord(data: string, start: number, word: string) {
  return data.slice(start, start + word.length) === word && !/\S/.test(data.charAt(start - 1)) && !/\S/.test(data.charAt(start + word.length))
}

/** How far into the text of `nodes` (in reading order) `start` of `node` is. */
export function offsetIn<N extends { data: string }>(nodes: Iterable<N>, node: N, start: number) {
  let before = 0
  for (const next of nodes) {
    if (next === node) return before + start
    before += next.data.length
  }
  return null
}

/** The node and place holding `word` at that offset, if it's still there. */
export function wordAt<N extends { data: string }>(nodes: Iterable<N>, offset: number, word: string) {
  let before = 0
  for (const node of nodes) {
    const start = offset - before
    if (start < node.data.length) return isWord(node.data, start, word) ? { node, start } : null
    before += node.data.length
  }
  return null
}

/** Words one plugin may hold at once. */
export const MAX_GRABS = 100

const NAME = 'tk-grabbed'
const MESSAGE = '[data-tk-part~="chat.message"][data-tk-key]'
/** What makes the copy look like the word, read from the element around the real one. */
const COPIED = ['font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-feature-settings', 'letter-spacing', 'text-transform', 'text-shadow', 'text-decoration', 'color', 'direction']

function* textNodes(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) yield walker.currentNode as Text
}

/** A word's place in a chat message, which outlives the message being redrawn. */
function anchorOf({ node, start }: Source) {
  const message = node.parentElement?.closest(MESSAGE)
  const key = message?.getAttribute('data-tk-key')
  const offset = message ? offsetIn(textNodes(message), node, start) : null
  return key == null || offset === null ? null : { key, offset }
}

function findAgain(anchor: { key: string; offset: number }, word: string) {
  for (const message of document.querySelectorAll(`[data-tk-part~="chat.message"][data-tk-key="${CSS.escape(anchor.key)}"]`)) {
    const found = wordAt(textNodes(message), anchor.offset, word)
    if (found) return found
  }
  return null
}

/** What a grab needs of the overlay it belongs to. */
export interface GrabOwner {
  readonly plugin: string
  /** Where the copy goes. */
  readonly el: HTMLElement
  /** The overlay's rectangle in the window, or null while it isn't visible. */
  shownAt(): Rect | null
  readonly callbacks: {
    guard(what: string, fn: () => unknown): () => void
    warn(message: string): void
  }
}

interface Held {
  owner: GrabOwner
  source: Source
  anchor: { key: string; offset: number } | null
  /** Covers the real word; it's what the highlight hides. */
  range: Range
  copy: HTMLElement
  home: Rect
  listeners: Set<() => void>
}

export class Grabs {
  private held = new Set<Held>()
  private highlight: Highlight | null = null
  private warned = new Set<string>()

  /** `changed` is told after a word is taken or comes back. */
  constructor(private changed: () => void) {}

  /** Is the word at this place grabbed? `textRects` leaves those out. */
  taken = (node: Text, start: number) => {
    for (const { source } of this.held) if (source.node === node && source.start === start) return true
    return false
  }

  countOf(owner: GrabOwner) {
    let n = 0
    for (const held of this.held) if (held.owner === owner) n++
    return n
  }

  /** The highlight that hides words, made on first use; null where there's no such thing. */
  private hider() {
    if (this.highlight) return this.highlight
    if (typeof Highlight === 'undefined' || !CSS.highlights) return null
    const style = document.createElement('style')
    style.textContent = `::highlight(${NAME}) { color: transparent; -webkit-text-fill-color: transparent; text-shadow: none; text-decoration-color: transparent; }`
    document.head.append(style)
    this.highlight = new Highlight()
    CSS.highlights.set(NAME, this.highlight)
    return this.highlight
  }

  private warnOnce(owner: GrabOwner, message: string) {
    const key = `${owner.plugin} ${message}`
    if (this.warned.has(key)) return
    this.warned.add(key)
    owner.callbacks.warn(message)
  }

  take(owner: GrabOwner, box: TextBox): Grab | null {
    const source = sources.get(box)
    if (!source) throw new Error("overlay.grab takes a box that textRects(target, { by: 'word' }) gave, the object itself")
    const highlight = this.hider()
    if (!highlight) {
      this.warnOnce(owner, "overlay.grab can't hide words on this system, so it gives null")
      return null
    }
    let ofPlugin = 0
    for (const held of this.held) if (held.owner.plugin === owner.plugin) ofPlugin++
    if (ofPlugin >= MAX_GRABS) {
      this.warnOnce(owner, `overlay.grab: ${MAX_GRABS} words at once is the limit; dispose some`)
      return null
    }
    const { node, start, text } = source
    const parent = node.parentElement
    if (!node.isConnected || !parent || !isWord(node.data, start, text) || this.taken(node, start)) return null
    if (parent.closest(CARDS) || parent.closest(OURS)) return null

    const copy = document.createElement('span')
    copy.setAttribute('data-tk-grab', '')
    copy.textContent = text
    copy.style.cssText = 'position: absolute; display: block; margin: 0; padding: 0; white-space: pre; pointer-events: none;'
    const style = getComputedStyle(parent)
    for (const name of COPIED) copy.style.setProperty(name, style.getPropertyValue(name))

    const held: Held = { owner, source, anchor: anchorOf(source), range: document.createRange(), copy, home: { x: 0, y: 0, width: 0, height: 0 }, listeners: new Set() }
    owner.el.append(copy)
    if (!this.locate(held)) {
      copy.remove()
      return null
    }
    this.held.add(held)
    highlight.add(held.range)
    this.changed()

    const grabs = this
    return {
      el: copy,
      get home() {
        if (grabs.held.has(held)) grabs.locate(held)
        return { ...held.home }
      },
      onDidRelease: (listener): Disposable => {
        const wrapped = owner.callbacks.guard('a grab.onDidRelease listener', () => listener())
        if (grabs.held.has(held)) held.listeners.add(wrapped)
        return { dispose: () => held.listeners.delete(wrapped) }
      },
      dispose: () => grabs.release(held, false),
    }
  }

  /**
   * Find the word and put the copy's home on it. False if it can't be kept: the word is
   * gone or changed or not drawn, the copy was removed, or the overlay isn't visible
   * (a word must never be hidden with nothing showing in its place).
   */
  private locate(held: Held) {
    let { node, start } = held.source
    const { text } = held.source
    if (!node.isConnected || !isWord(node.data, start, text)) {
      const again = held.anchor && findAgain(held.anchor, text)
      if (!again) return false
      ;({ node, start } = again)
      held.source = { node, start, text }
    }
    const { range, copy } = held
    if (range.startContainer !== node || range.startOffset !== start || range.endContainer !== node || range.endOffset !== start + text.length) {
      range.setStart(node, start)
      range.setEnd(node, start + text.length)
    }
    // One rectangle: a word broken over two lines can't be copied as one.
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
    const area = held.owner.shownAt()
    if (rects.length !== 1 || !area || !copy.isConnected) return false
    held.home = relativeTo(toRect(rects[0]), area)
    // The line height of the text's own box, so the copy's letters sit where the word's do.
    Object.assign(copy.style, { left: `${held.home.x}px`, top: `${held.home.y}px`, lineHeight: `${held.home.height}px` })
    return true
  }

  /** Follow the words (scrolling, redraws), and let go of those that can't be kept. */
  refresh(owner?: GrabOwner) {
    for (const held of [...this.held]) {
      if ((!owner || held.owner === owner) && !this.locate(held)) this.release(held, true)
    }
  }

  releaseAll(owner: GrabOwner) {
    for (const held of [...this.held]) if (held.owner === owner) this.release(held, false)
  }

  /** `tell`: Tinkr is letting go, rather than the plugin. */
  private release(held: Held, tell: boolean) {
    if (!this.held.delete(held)) return
    this.highlight?.delete(held.range)
    held.copy.remove()
    if (tell) for (const listener of held.listeners) listener()
    held.listeners.clear()
    this.changed()
  }
}
