// The small card beside the pointer that cards show values in. One element for every card,
// built-in or a plugin's (`block.hoverCard`), looking like Tinkr's own tips.

import type { HoverContent } from '../../plugins/api'
import { el } from './dom'

const GAP = 12
const EDGE = 6
const MAX_ROWS = 12

export interface Size {
  width: number
  height: number
}

/**
 * Right of and below the point, flipping to the other side where there's no room. Sideways
 * it also flips to stay on the reply card pointed at (`right` is that card's edge), unless
 * the other side would leave the window: then it reaches past the card.
 */
export function placeCard(at: { x: number; y: number }, card: Size, window: Size, right = window.width) {
  const flip = (point: number, size: number, room: number, edge: number) => {
    const after = point + GAP
    const before = point - GAP - size
    const placed = after + size <= edge - EDGE || (before < EDGE && after + size <= room - EDGE) ? after : before
    return Math.max(EDGE, Math.min(placed, room - EDGE - size))
  }
  return { left: flip(at.x, card.width, window.width, Math.min(right, window.width)), top: flip(at.y, card.height, window.height, window.height) }
}

let card: HTMLElement | undefined
/** Which card's `hoverCard` it is up for, so one card going away doesn't hide another's. */
let owner: object | undefined

function hide() {
  card?.remove()
  owner = undefined
  window.removeEventListener('scroll', hide, true)
}

function show(by: object, at: { x: number; y: number }, content: HoverContent) {
  if (!card) {
    card = el('div', { class: 'tk-hover-card', role: 'status' })
    card.dataset.tkPart = 'hovercard'
    // The browser view is cut out around floating things, so the card shows over a page.
    card.dataset.tkFloating = ''
  }
  const rows = content.rows.slice(0, MAX_ROWS).map((row) => {
    const line = el('div', {}, ...(row.color ? [el('i')] : []), el('span', {}, row.label), ...(row.value === undefined ? [] : [el('b', {}, row.value)]))
    if (row.color) line.querySelector('i')!.style.background = row.color
    return line
  })
  if (content.rows.length > MAX_ROWS) rows.push(el('div', {}, el('span', {}, `and ${content.rows.length - MAX_ROWS} more`)))
  card.replaceChildren(...(content.title ? [el('strong', {}, content.title)] : []), ...rows)
  owner = by
  if (!card.isConnected) {
    document.body.append(card)
    // It is fixed to the window, so anything scrolling would leave it behind.
    window.addEventListener('scroll', hide, true)
  }
  const under = document.elementFromPoint(at.x, at.y)?.closest('.tkb-dash-section, .reply-block')
  const place = placeCard(at, { width: card.offsetWidth, height: card.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, under?.getBoundingClientRect().right)
  card.style.left = `${place.left}px`
  card.style.top = `${place.top}px`
}

export function hoverCardFor(onCleanup: (cleanup: () => void) => void) {
  const mine = {}
  const own = {
    show: (at: { x: number; y: number }, content: HoverContent) => show(mine, at, content),
    hide: () => {
      if (owner === mine) hide()
    },
  }
  onCleanup(own.hide)
  return own
}

export type HoverCard = ReturnType<typeof hoverCardFor>
