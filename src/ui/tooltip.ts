// Tinkr's own hover tip, in place of the browser's. Anything with a `title` gets it,
// plugins' elements too, so nothing has to be written differently: while an element is
// hovered or focused its titles are taken off (which is what stops the native tip) and
// put back afterwards. The text is held here, never in an attribute (`inspect_ui` must not
// be able to read what is on screen). A title is plain text unless its element opts in with
// `data-tk-tip` (richTip.ts). The parts that need no page are tested in
// test/tooltip.test.ts.

import { type TipFormat, renderTip, tipText } from './richTip'

/** Waiting before the first tip; moving on to another control shows its tip at once. */
const DELAY_MS = 350
const WARM_MS = 400
const GAP = 7
const EDGE = 6

/** "New chat (Ctrl+N)" is shown as the words, with the shortcut set apart. */
export function splitShortcut(title: string): { text: string; keys: string } {
  const found = /^([^\n]*) \(((?:Ctrl|Alt|Shift|Meta|Cmd|Esc|Enter|F\d|⌘|⌥|⇧|⌃)[^()\n]{0,20})\)$/.exec(title)
  return found ? { text: found[1]!, keys: found[2]! } : { text: title, keys: '' }
}

/** How the element asked for its title to be read; null (the usual) is plain text. */
export function tipFormat(el: { getAttribute(name: string): string | null }): TipFormat | null {
  const value = el.getAttribute('data-tk-tip')
  return value === 'markdown' || value === 'html' ? value : null
}

type Box = { left: number; top: number; width: number; height: number }

/** Under the element and centred on it; above it if there is no room, and never off the window. */
export function placeTip(anchor: Box, tip: { width: number; height: number }, win: { width: number; height: number }) {
  const left = Math.max(EDGE, Math.min(anchor.left + anchor.width / 2 - tip.width / 2, win.width - tip.width - EDGE))
  const below = anchor.top + anchor.height + GAP
  const top = below + tip.height + EDGE <= win.height ? below : Math.max(EDGE, anchor.top - GAP - tip.height)
  return { left: Math.round(left), top: Math.round(top) }
}

export function startTooltips(doc: Document = document) {
  const win = doc.defaultView!
  const tip = doc.createElement('div')
  tip.className = 'tk-tooltip'
  tip.dataset.tkPart = 'tooltip'
  tip.setAttribute('role', 'tooltip')
  const words = doc.createElement('span')
  const keys = doc.createElement('kbd')
  tip.append(words, keys)

  let anchor: Element | null = null
  /** The titles taken off, innermost first: the anchor's and its ancestors'. */
  let taken: { el: Element; title: string; labelled: boolean }[] = []
  let timer = 0
  let watch = 0
  let hiddenAt = 0

  // A title set while hovered (a button that changes what it does) is taken too.
  const changes = new win.MutationObserver((records) => {
    for (const { target } of records) {
      const held = taken.find((t) => t.el === target)
      const title = (target as Element).getAttribute('title')
      if (!held || title === null) continue
      held.title = title
      ;(target as Element).removeAttribute('title')
    }
    if (tip.isConnected) show()
  })

  function hide() {
    win.clearTimeout(timer)
    win.clearInterval(watch)
    if (!tip.isConnected) return
    hiddenAt = Date.now()
    tip.remove()
  }

  /** Hide, and give the titles back. */
  function release() {
    hide()
    changes.disconnect()
    for (const { el, title, labelled } of taken) {
      if (!el.hasAttribute('title')) el.setAttribute('title', title)
      if (labelled) el.removeAttribute('aria-label')
    }
    taken = []
    anchor = null
  }

  function show() {
    const held = taken.find((t) => t.title)
    if (!anchor?.isConnected || !held) return hide()
    const parts = splitShortcut(held.title)
    // Only the element that holds the title says how it is read, never one around it.
    const format = tipFormat(held.el)
    words.className = format ? 'tk-rich' : ''
    if (format) {
      const html = renderTip(parts.text, format)
      if (!html) return hide()
      words.innerHTML = html
    } else words.textContent = parts.text
    keys.textContent = parts.keys
    keys.hidden = !parts.keys
    // The browser view is cut out around floating things, so the tip shows over a page.
    tip.setAttribute('data-tk-floating', '')
    doc.body.append(tip)
    tip.style.left = tip.style.top = '0px'
    const at = placeTip(anchor.getBoundingClientRect(), { width: tip.offsetWidth, height: tip.offsetHeight }, { width: win.innerWidth, height: win.innerHeight })
    tip.style.left = `${at.left}px`
    tip.style.top = `${at.top}px`
    win.clearInterval(watch)
    // What it points at can be taken away under the mouse (a menu closing, a redraw).
    watch = win.setInterval(() => !anchor?.isConnected && release(), 200)
  }

  function point(target: Element) {
    const found = target.closest('[title]')
    // Still inside the same control: nothing to do.
    if (anchor?.contains(target) && (!found || !anchor.contains(found) || found === anchor)) return
    release()
    if (!found || found.tagName === 'IFRAME') return
    anchor = found
    for (let el: Element | null = found; el; el = el.parentElement?.closest('[title]') ?? null) {
      const title = el.getAttribute('title')!
      // The title was an icon button's name; keep it one while the title is away.
      const labelled = !!title && !el.hasAttribute('aria-label') && !el.textContent?.trim()
      const format = tipFormat(el)
      if (labelled) el.setAttribute('aria-label', format ? tipText(renderTip(title, format)) : title)
      el.removeAttribute('title')
      changes.observe(el, { attributes: true, attributeFilter: ['title', 'data-tk-tip'] })
      taken.push({ el, title, labelled })
    }
    timer = win.setTimeout(show, Date.now() - hiddenAt < WARM_MS ? 0 : DELAY_MS)
  }

  doc.addEventListener('pointerover', (e) => e.target instanceof win.Element && point(e.target), true)
  doc.documentElement.addEventListener('pointerleave', release)
  doc.addEventListener('focusin', (e) => e.target instanceof win.Element && e.target.matches(':focus-visible') && point(e.target), true)
  doc.addEventListener('focusout', release, true)
  // Out of the way once something is being done. The titles stay off until the mouse leaves.
  for (const type of ['pointerdown', 'keydown', 'wheel', 'dragstart']) doc.addEventListener(type, hide, { capture: true, passive: true })
  win.addEventListener('blur', release)
}
