// A skin target's contract: the shape of the view-model (VM) a skin is given, which of its
// bundles a skin must place, and which ports. Templates are checked against it when they
// compile, and every skin against it when it renders (conformance.ts).
// See docs/design/skins-3.1.0.md §1.3, §1.5 and §8.4.

import type { Bundle } from '../model/bundle'

/** What one field of a VM is. */
export type Shape =
  | { readonly kind: 'string'; readonly nullable?: boolean }
  | { readonly kind: 'number' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'enum'; readonly values: readonly string[]; readonly nullable?: boolean }
  /**
   * A bundle. `required` (the default) means a skin that doesn't place it fails. `action` is for
   * protected targets: the element must be a <button> holding only icons, because Tinkr writes its word.
   */
  | { readonly kind: 'bundle'; readonly needs: Bundle['needs']; readonly required?: boolean; readonly action?: boolean }
  | { readonly kind: 'icon'; readonly nullable?: boolean }
  | ObjectShape
  /** Repeated with tk-for, keyed by each item's `key`. */
  | { readonly kind: 'list'; readonly of: ObjectShape }

export interface ObjectShape {
  readonly kind: 'object'
  readonly fields: Readonly<Record<string, Shape>>
  readonly nullable?: boolean
}

export interface Contract<VM = unknown> {
  /** "tk-segmented", "view:titlebar", "tk-stop". */
  readonly target: string
  /** "1", or "0.1" while experimental. A skin written for another major isn't used. */
  readonly version: string
  /** Permission cards and the Stop button: no static text, geometric checks, arming (§3.2). */
  readonly protected?: boolean
  readonly vm: ObjectShape
  /** Elements Tinkr fills that a skin must place, once each. */
  readonly ports?: readonly string[]
  readonly optionalPorts?: readonly string[]
  /**
   * Bundles (canonical paths) that must be at least 24×24 px under any skin, checked once laid
   * out: a close button you can't hit makes Tinkr hard to quit (§9.2's proposal).
   */
  readonly minSize?: readonly string[]
  /** For previews, galleries and conformance tests. */
  readonly example: VM
  /** More fixtures conformance runs every skin on (edge cases). */
  readonly fixtures?: readonly VM[]
}

/** "1.2" → "1". */
export const major = (version: string) => version.split('.')[0]!

/** One bundle found in a VM. */
export interface FoundBundle {
  /** Where the shape says it is: "options[].button", "window.close". */
  readonly canonical: string
  readonly bundle: Bundle
  readonly shape: Extract<Shape, { kind: 'bundle' }>
  /** For a list item's bundle: the list's canonical path and the item's place in it. */
  readonly list: string | null
  readonly index: number
  /** The VM object the bundle is a field of (an option, the window buttons…). */
  readonly owner: Readonly<Record<string, unknown>>
}

/** Every bundle in `vm`, in VM order (lists item by item). Absent (null) parts have none. */
export function bundlesOf(contract: Contract, vm: unknown): FoundBundle[] {
  const out: FoundBundle[] = []
  const walk = (shape: ObjectShape, value: unknown, prefix: string, list: string | null, index: number) => {
    if (!value || typeof value !== 'object') return
    for (const [name, field] of Object.entries(shape.fields)) {
      const v = (value as Record<string, unknown>)[name]
      const canonical = prefix ? `${prefix}.${name}` : name
      if (field.kind === 'bundle') {
        if (v && typeof v === 'object' && 'key' in v) out.push({ canonical, bundle: v as Bundle, shape: field, list, index, owner: value as Record<string, unknown> })
      } else if (field.kind === 'object') {
        walk(field, v, canonical, list, index)
      } else if (field.kind === 'list' && Array.isArray(v)) {
        v.forEach((item, i) => walk(field.of, item, `${canonical}[]`, `${canonical}[]`, i))
      }
    }
  }
  walk(contract.vm, vm, '', null, -1)
  return out
}

/** The lists in a VM's shape, by canonical path ("options[]"), each with its items' label field if it has one. */
export function listsOf(shape: ObjectShape, prefix = ''): string[] {
  const out: string[] = []
  for (const [name, field] of Object.entries(shape.fields)) {
    const canonical = prefix ? `${prefix}.${name}` : name
    if (field.kind === 'list') out.push(`${canonical}[]`, ...listsOf(field.of, `${canonical}[]`))
    else if (field.kind === 'object') out.push(...listsOf(field, canonical))
  }
  return out
}
