// Making elements for the built-in blocks. Text from a reply only ever goes in as text
// (never as HTML), so a block can't put markup of its own in the window.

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
