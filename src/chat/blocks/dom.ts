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

/** Draw into `host` at its width, and again whenever that changes. Returns the cleanup. */
export function atWidth(host: HTMLElement, draw: (width: number) => Node[]) {
  let drawn = 0
  const run = () => {
    // Hidden panels have no width; draw at a guess, then properly once it's on screen.
    const width = Math.floor(host.clientWidth) || drawn || 600
    if (width === drawn) return
    drawn = width
    host.replaceChildren(...draw(width))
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
