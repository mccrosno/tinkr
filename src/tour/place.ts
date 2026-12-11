// Where a tour's card goes: beside what it is pointing at, inside the window, and never
// over a card where Claude is waiting for an answer or under an open menu. Plain numbers, so it can be tested.

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

const GAP = 14
const MARGIN = 10

const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * The card's top left corner. `target` is what the step points at (null for a step about
 * nothing in particular, which is centered); `avoid` are boxes it mustn't cover.
 */
export function placeCard(target: Box | null, card: Size, area: Size, avoid: Box[] = []): { x: number; y: number } {
  const maxX = Math.max(MARGIN, area.width - card.width - MARGIN)
  const maxY = Math.max(MARGIN, area.height - card.height - MARGIN)
  const inside = (x: number, y: number) => ({ x: Math.min(maxX, Math.max(MARGIN, x)), y: Math.min(maxY, Math.max(MARGIN, y)) })

  const center = inside((area.width - card.width) / 2, (area.height - card.height) / 2)
  const corners = [inside(maxX, maxY), inside(MARGIN, maxY), inside(maxX, MARGIN), inside(MARGIN, MARGIN)]
  let places = [center, ...corners]
  if (target) {
    const middleY = target.y + target.height / 2 - card.height / 2
    const middleX = target.x + target.width / 2 - card.width / 2
    places = [
      inside(target.x + target.width + GAP, middleY),
      inside(target.x - card.width - GAP, middleY),
      inside(middleX, target.y + target.height + GAP),
      inside(middleX, target.y - card.height - GAP),
      ...corners,
      center,
    ]
  }

  const clear = (at: { x: number; y: number }, boxes: Box[]) => !boxes.some((box) => overlaps({ ...at, ...card }, box))
  // Best: covers neither. Next best: at least leaves the waiting card alone.
  return places.find((at) => clear(at, target ? [target, ...avoid] : avoid)) ?? places.find((at) => clear(at, avoid)) ?? places[0]!
}
