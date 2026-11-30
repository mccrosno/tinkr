// Panels with their own amount of see-through. Colors are CSS variables, so such a
// panel gets its own values for the see-through ones, set in two places: on the panel's
// content (which keeps them wherever the dock moves it) and on the card it's in front
// of, whose background and header they also color.

import { SEE_THROUGH_TOKENS } from '../theme/apply'

export type PanelColors = Record<string, Record<string, string>>

/** The elements given colors, so only those are cleared again. */
const painted = new WeakSet<HTMLElement>()

function paint(el: HTMLElement, vars: Record<string, string> | undefined) {
  if (!vars && !painted.has(el)) return
  for (const name of SEE_THROUGH_TOKENS) {
    const value = vars?.[name]
    if (value) el.style.setProperty(name, value)
    else el.style.removeProperty(name)
  }
  if (vars) painted.add(el)
  else painted.delete(el)
}

/** `panels` are the content elements by panel id; `cards` each card with its front panel. */
export function paintPanels(
  colors: PanelColors,
  panels: Iterable<{ id: string; el: HTMLElement }>,
  cards: Iterable<{ front: string | undefined; el: HTMLElement }>,
) {
  for (const p of panels) paint(p.el, colors[p.id])
  for (const c of cards) paint(c.el, c.front === undefined ? undefined : colors[c.front])
}
