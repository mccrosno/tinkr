// Turning what a plugin asks for (`Target` in the API) into elements.

import type { Target } from '../plugins/api'
import { PARTS } from './parts'

/** A target checked and ready to look up: an element, or a selector with an optional panel. */
export type Query = { element: HTMLElement } | { selector: string; panel?: string }

const quote = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`

function partName(name: unknown) {
  if (typeof name === 'string' && Object.hasOwn(PARTS, name)) return name
  throw new Error(`there's no part called ${JSON.stringify(name)}; the parts are listed in tinkr-parts.md`)
}

/** Throws for anything that isn't a target, so a typo fails loudly instead of matching nothing. */
export function parseTarget(target: Target): Query {
  if (typeof target === 'string') return { selector: `[data-tk-part~=${quote(partName(target))}]` }
  if (target && typeof target === 'object') {
    if ('getBoundingClientRect' in target) return { element: target }
    const { part, panel, role } = target
    const byRole = role === undefined ? '' : `[data-tk-role=${quote(String(role))}]`
    return { selector: `[data-tk-part~=${quote(partName(part))}]${byRole}`, ...(panel === undefined ? {} : { panel: String(panel) }) }
  }
  throw new Error(`a target is a part name, { part, panel?, role? } or an element, not ${JSON.stringify(target)}`)
}

/** Where to look; `document` in the app. */
export interface QueryRoot {
  querySelectorAll(selector: string): Iterable<Element>
}

/** Every element matching now. `panel` means in (or being) that panel's content, card or tab. */
export function findElements(query: Query, root: QueryRoot): HTMLElement[] {
  if ('element' in query) return query.element.isConnected ? [query.element] : []
  const found = [...root.querySelectorAll(query.selector)] as HTMLElement[]
  const { panel } = query
  if (panel === undefined) return found
  return found.filter((el) => el.closest<HTMLElement>('[data-tk-panel]')?.dataset.tkPanel === panel)
}
