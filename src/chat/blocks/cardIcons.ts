// The small set of icons a style line can put in a card (`icon dice`). Drawn as strokes on a
// 16 by 16 grid, in the color of the words beside them.

import { svg } from './dom'

export const CARD_ICONS: Record<string, string> = {
  dice: 'M3 2h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM5.5 5.5h.01M10.5 5.5h.01M8 8h.01M5.5 10.5h.01M10.5 10.5h.01',
  star: 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z',
  skull: 'M8 2a5.5 5.5 0 0 0-3 10.1V14h6v-1.9A5.5 5.5 0 0 0 8 2zM6 7.5h.01M10 7.5h.01M7 14v-1.5M9 14v-1.5',
  flame: 'M8 14.5c2.8 0 4.5-1.8 4.5-4.2 0-3-2.5-4-2.7-6.8C7.5 5 7 7 7.2 8.2 6 7.8 5.5 6.8 5.6 5.8 4.300 7 3.5 8.600 3.5 10.300c0 2.400 1.7 4.200 4.5 4.200z',
  check: 'M3 8.500l3.500 3.500L13 4.500',
  cross: 'M4 4l8 8M12 4l-8 8',
  warning: 'M8 2.500L14.500 13.500h-13zM8 6.500v3M8 11.500h.01',
  info: 'M8 1.800a6.200 6.200 0 1 0 0 12.400 6.200 6.200 0 0 0 0-12.400zM8 7.500v3.500M8 5h.01',
  user: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2.500 14c.6-3 2.900-4 5.500-4s4.900 1 5.500 4',
  heart: 'M8 13.500S2 10 2 6a3 3 0 0 1 6-1 3 3 0 0 1 6 1c0 4-6 7.500-6 7.500z',
  bolt: 'M9 1.500L3.500 9H8l-1 5.500L12.500 7H8z',
  lock: 'M4 7.500h8v6H4zM5.500 7.500V5a2.500 2.500 0 0 1 5 0v2.500',
  coin: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM8 5v6M6.500 6.500h2.500M6.500 9.500H9',
  flag: 'M3.500 14.500V2M3.500 2.500h9l-2 3 2 3h-9',
}

/** The icon with its middle at `x`, `y`, `size` wide; or as an element of its own at 0, 0. */
export function cardIcon(name: string, size: number, x?: number, y?: number) {
  const path = svg('path', { d: CARD_ICONS[name]!, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  if (x === undefined || y === undefined) return svg('svg', { class: 'tkb-icon', width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, path)
  return svg('g', { class: 'tkb-icon', transform: `translate(${x - size / 2} ${y - size / 2}) scale(${size / 16})`, 'aria-hidden': 'true' }, path)
}
