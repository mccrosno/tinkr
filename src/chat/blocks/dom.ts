// Making elements for the built-in blocks. Text from a reply only ever goes in as text
// (never as HTML), so a block can't put markup of its own in the window.

import { iconPath } from '../../kit/icons'

type Attrs = Record<string, string | number | boolean | undefined>

function fill(node: Element, attrs: Attrs, kids: (Node | string)[]) {
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : String(value))
  node.append(...kids)
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  fill(node, attrs, kids)
  return node
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  fill(node, attrs, kids)
  return node
}

/**
 * A small line icon in the color of the words beside it. `path` is an icon's name ("rewind";
 * a plugin or theme may have redrawn it) or path data on a 24x24 grid. Its weight follows
 * `--tk-icon-stroke`, like every icon of the component library.
 */
export function icon(path: string) {
  const mark = svg('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: iconPath(path) ?? path }))
  mark.classList.add('tkb-icon')
  mark.style.strokeWidth = 'var(--tk-icon-stroke, 2)'
  return mark
}

/**
 * An icon button for a card's own control: the label is its tooltip and its name for screen
 * readers, and shows beside the icon when the user asks for names ("controls show").
 * A theme styles it as the `chat.block.action` part.
 */
export function iconButton(label: string, path: string, className = '') {
  const button = el('button', { type: 'button', class: `tk-icon-button ${className}`.trim(), title: label, 'aria-label': label }, icon(path), el('span', { class: 'tkb-action-label', text: label }))
  button.dataset.tkPart = 'chat.block.action'
  return button
}

/** Sent to a drawing whose `data-grow` changed: how many pixels taller to draw it. */
export const GROW = 'tk-grow'

/**
 * Draw into `host` at its width, and again whenever that changes. Returns the cleanup. With
 * `grows`, a dashboard may also ask for it taller, and `draw` is given by how much.
 */
export function atWidth(host: HTMLElement, draw: (width: number, grow: number) => Node[], grows = false) {
  let drawn = 0
  let grown = 0
  const run = () => {
    // Hidden panels have no width; draw at a guess, then properly once it's on screen.
    const width = Math.floor(host.clientWidth) || drawn || 600
    const grow = Number(host.dataset.grow) || 0
    if (width === drawn && grow === grown) return
    drawn = width
    grown = grow
    host.replaceChildren(...draw(width, grow))
  }
  if (grows) {
    host.dataset.grows = ''
    host.addEventListener(GROW, run)
  }
  run()
  const observer = new ResizeObserver(run)
  observer.observe(host)
  return () => observer.disconnect()
}

/** Text cut to roughly `width` pixels at the blocks' 12px, for SVG, which can't ellipsize. */
export function clipText(text: string, width: number) {
  const room = Math.max(2, Math.floor(width / 6.8))
  return text.length > room ? `${text.slice(0, room - 1)}…` : text
}

/** Run a number up from zero to what is written (`style card: count up`), keeping what is around it. */
export function countUp(element: Element) {
  const text = element.textContent ?? ''
  const found = /-?\d[\d,]*(\.\d+)?/.exec(text)
  if (!found || typeof requestAnimationFrame === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const target = Number(found[0].replaceAll(',', ''))
  const decimals = found[1] ? found[1].length - 1 : 0
  const grouped = found[0].includes(',')
  let start: number | null = null
  const step = (now: number) => {
    start ??= now
    const done = Math.min(1, (now - start) / 700)
    const value = (target * (1 - (1 - done) ** 3)).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped })
    element.textContent = done === 1 ? text : text.slice(0, found.index) + value + text.slice(found.index + found[0].length)
    if (done < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
