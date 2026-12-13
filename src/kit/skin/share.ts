// Structural sharing for view-models built from stores: the new VM keeps every part of the old
// one that didn't change, so a skin (and a template's tk-for) can skip what kept its identity.

import { sameAttrs, type Bundle } from '../model/bundle'

const isBundle = (v: unknown): v is Bundle => !!v && typeof v === 'object' && 'key' in v && 'attrs' in v && 'on' in v

/**
 * `next`, frozen, with every part equal to `prev`'s replaced by `prev`'s. Bundles are equal when
 * they'd write the same attributes (their handlers must read state when called, not capture it).
 */
export function share<T>(prev: T | null | undefined, next: T): T {
  if (prev === next || next === null || typeof next !== 'object') return next
  if (isBundle(next)) return (isBundle(prev) && sameAttrs(prev, next) ? prev : Object.isFrozen(next) ? next : Object.freeze(next)) as T
  if (Array.isArray(next)) {
    const p = Array.isArray(prev) ? prev : []
    const out = next.map((v, i) => share(p[i], v))
    // Only an actual earlier list can be kept: an empty `next` would otherwise "match" nothing.
    return (Array.isArray(prev) && p.length === out.length && out.every((v, i) => v === p[i]) ? prev : Object.freeze(out)) as T
  }
  const p = prev && typeof prev === 'object' && !Array.isArray(prev) ? (prev as Record<string, unknown>) : null
  const out: Record<string, unknown> = {}
  let same = !!p && Object.keys(p).length === Object.keys(next).length
  for (const [k, v] of Object.entries(next)) {
    out[k] = share(p?.[k], v)
    if (!p || out[k] !== p[k]) same = false
  }
  return (same ? prev : Object.freeze(out)) as T
}
