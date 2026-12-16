// Small pieces for the bars shown at the top of the editor (find and replace, Go to line),
// drawn with plain DOM because CodeMirror panels are not Vue components.

import { redrawn } from '../kit/icons'

const SVG = 'http://www.w3.org/2000/svg'

export function iconOf(path: string): SVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  for (const [k, v] of Object.entries({ width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v)
  svg.style.strokeWidth = 'var(--tk-icon-stroke, 1.6)'
  const d = document.createElementNS(SVG, 'path')
  d.setAttribute('d', redrawn(path))
  svg.append(d)
  return svg
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = className
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.append(...children)
  return el
}
