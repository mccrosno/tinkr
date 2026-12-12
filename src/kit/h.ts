// The one DOM helper components and plugins share: `h('div.card#id', { text, class, style,
// onclick, 'aria-label': … }, ...kids)`. Text only ever goes in as text (`textContent` or a
// string child), so nothing a component is given can become markup. There is no `html` prop.
//
// `chat/blocks/dom.ts` keeps its own `el` for the reply blocks; this one follows the
// shape plugins already wrote by hand (lutrosis-sim's `h`), which reads shortest.

const SVG_NS = 'http://www.w3.org/2000/svg'

type Kid = Node | string | number | null | undefined | false | Kid[]

/** `tag.class.class#id`; the tag defaults to `div`. */
export function parseSpec(spec: string): { tag: string; id: string; classes: string[] } {
  const match = /^([a-zA-Z][a-zA-Z0-9-]*)?((?:[.#][^.#\s]+)*)$/.exec(spec)
  if (!match) throw new Error(`h(): "${spec}" isn't a tag, optionally followed by .classes and #id`)
  const classes: string[] = []
  let id = ''
  for (const part of match[2]!.match(/[.#][^.#]+/g) ?? []) {
    if (part[0] === '#') id = part.slice(1)
    else classes.push(part.slice(1))
  }
  return { tag: match[1] ?? 'div', id, classes }
}

function addKids(node: Element, kids: Kid[]) {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue
    if (Array.isArray(kid)) addKids(node, kid)
    else if (typeof kid === 'string' || typeof kid === 'number') node.append(String(kid))
    else node.append(kid)
  }
}

function setProps(node: Element, props: Record<string, unknown>) {
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key === 'text') node.textContent = String(value)
    else if (key === 'class') node.classList.add(...String(value).split(/\s+/).filter(Boolean))
    else if (key === 'style') {
      if (typeof value === 'string') node.setAttribute('style', value)
      else for (const [name, v] of Object.entries(value as Record<string, unknown>)) {
        if (v === undefined || v === null || v === false) continue
        const style = (node as HTMLElement).style
        if (name.startsWith('--') || name.includes('-')) style.setProperty(name, String(v))
        else (style as unknown as Record<string, string>)[name] = String(v)
      }
    } else if (key.length > 2 && key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
    } else if (key === 'html' || key === 'innerHTML' || key === 'outerHTML') {
      throw new Error(`h(): "${key}" isn't allowed: put text in with "text" or a string child`)
    } else node.setAttribute(key, value === true ? '' : String(value))
  }
}

export function h(spec: string, props?: Record<string, unknown> | null, ...kids: unknown[]): HTMLElement {
  const { tag, id, classes } = parseSpec(spec)
  const node = document.createElement(tag)
  if (id) node.id = id
  if (classes.length) node.classList.add(...classes)
  if (props) setProps(node, props)
  addKids(node, kids as Kid[])
  return node
}

export function svg(tag: string, attrs?: Record<string, unknown> | null, ...kids: unknown[]): SVGElement {
  const node = document.createElementNS(SVG_NS, tag) as SVGElement
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue
      if (key === 'text') node.textContent = String(value)
      else if (key === 'class') node.setAttribute('class', String(value))
      else if (key.length > 2 && key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
      else node.setAttribute(key, value === true ? '' : String(value))
    }
  }
  addKids(node, kids as Kid[])
  return node
}
