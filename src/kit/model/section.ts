// tk-section's headless part: whether it is open, what the heading shows, and the attributes
// that tie the toggle, the title and the body together. It draws nothing;
// src/kit/skin/targets/section.ts is Tinkr's skin for it. Contract `tk-section@1`.
// The consumer's content goes in two ports (`body` and `actions`) that a skin only places.

import { onIconsChange } from '../icons'
import { makeBundle, sameAttrs, type Bundle, type IconRef } from './bundle'
import type { ModelContext, ModelInstance } from './context'
import { iconRef } from './items'

/** A count prop → its text, or null for none. Numbers and non-empty text are shown. */
export function countText(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw)
  if (typeof raw === 'string' && raw !== '') return raw
  return null
}

export interface SectionVM {
  /**
   * role=group, aria-labelledby (the title, when there is one), data-bare, data-collapsible,
   * data-density, data-open, data-faded (after the first toggle) and the root part.
   */
  readonly root: Bundle
  /** role=heading, aria-level, hidden when there is nothing to show in it, and the heading part. */
  readonly heading: Bundle
  /** The title's words. Its bundle carries the id the root and the heading are named by, and the title part. */
  readonly title: { readonly text: string; readonly bundle: Bundle }
  readonly subtitle: string | null
  readonly count: string | null
  readonly icon: IconRef | null
  readonly collapsible: boolean
  /** Whether the body shows (always, when the section can't collapse). */
  readonly open: boolean
  readonly density: 'normal' | 'compact'
  /** The heading level screen readers announce (1 to 6). */
  readonly level: number
  /** Nothing to show in the head: no heading and no subtitle. Actions may still be. */
  readonly bare: boolean
  /** Only while collapsible. Needs a <button>: aria-controls, aria-expanded, aria-label with no title, and the toggle part; click. */
  readonly toggle: null | { readonly button: Bundle }
  /** The content's place: id, hidden while closed and the body part. A skin puts the `body` port in it (or on it). */
  readonly body: Bundle
}

/** The bundle keys. */
export const SECTION_ROOT = 'root'
export const SECTION_HEADING = 'heading'
export const SECTION_TITLE = 'title'
export const SECTION_TOGGLE = 'toggle'
export const SECTION_BODY = 'body'

// Ids for aria-controls and aria-labelledby, unique in the page.
let seq = 0

export function sectionModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<SectionVM> {
  let props = initial
  const n = ++seq
  const titleId = `tk-section-${n}-title`
  const bodyId = `tk-section-${n}-body`
  let open = props.open !== false
  // Fade only after the user has toggled, so a panel doesn't fade every section in on open.
  let faded = false
  let vm: SectionVM

  function onToggle() {
    if (props.collapsible !== true) return
    open = !open
    faded = true
    refresh()
    ctx.emit('toggle', open)
  }

  const keep = (old: Bundle | undefined, next: Bundle) => (old && sameAttrs(old, next) ? old : next)

  function build(prev: SectionVM | undefined): SectionVM {
    const text = typeof props.title === 'string' ? props.title : ''
    const count = countText(props.count)
    const sub = typeof props.subtitle === 'string' ? props.subtitle : ''
    const collapsible = props.collapsible === true
    const shown = open || !collapsible
    const icon = iconRef(props.icon)
    const hiddenHeading = !text && count === null && !collapsible && icon === null
    const bare = hiddenHeading && !sub
    const density = props.density === 'compact' ? 'compact' : 'normal'
    const level = Math.round(Number(props.level) || 3)

    const root = keep(prev?.root, makeBundle(SECTION_ROOT, {
      role: 'group',
      'data-tk-part': 'component.tk-section.root',
      'aria-labelledby': text ? titleId : null,
      'data-bare': bare ? '' : null,
      'data-collapsible': String(collapsible),
      'data-density': String(props.density),
      'data-open': String(shown),
      'data-faded': faded ? '' : null,
    }, {}, { needs: 'any' }))
    const heading = keep(prev?.heading, makeBundle(SECTION_HEADING, {
      role: 'heading',
      'aria-level': String(level),
      hidden: hiddenHeading ? '' : null,
      'data-tk-part': 'component.tk-section.heading',
    }, {}, { needs: 'any' }))
    const titleBundle = keep(prev?.title.bundle, makeBundle(SECTION_TITLE, { id: titleId, 'data-tk-part': 'component.tk-section.title' }, {}, { needs: 'any' }))
    const title = prev && prev.title.bundle === titleBundle && prev.title.text === text ? prev.title : Object.freeze({ text, bundle: titleBundle })
    let toggle: SectionVM['toggle'] = null
    if (collapsible) {
      const button = keep(prev?.toggle?.button, makeBundle(SECTION_TOGGLE, {
        'aria-controls': bodyId,
        'aria-expanded': String(shown),
        // A toggle with no title still needs a name.
        'aria-label': text ? null : 'Show or hide',
        'data-tk-part': 'component.tk-section.toggle',
      }, { click: onToggle }, { needs: 'button' }))
      toggle = prev?.toggle?.button === button ? prev.toggle : Object.freeze({ button })
    }
    const body = keep(prev?.body, makeBundle(SECTION_BODY, {
      id: bodyId,
      hidden: shown ? null : '',
      'data-tk-part': 'component.tk-section.body',
    }, {}, { needs: 'any' }))
    const next: SectionVM = Object.freeze({
      root,
      heading,
      title,
      subtitle: sub ? sub : null,
      count,
      icon: prev?.icon && icon && prev.icon.d === icon.d && prev.icon.name === icon.name ? prev.icon : icon,
      collapsible,
      open: shown,
      density,
      level,
      bare,
      toggle,
      body,
    })
    const same = prev && prev.root === root && prev.heading === heading && prev.title === title && prev.subtitle === next.subtitle && prev.count === count && prev.icon === next.icon && prev.collapsible === collapsible && prev.open === shown && prev.density === density && prev.level === level && prev.bare === bare && prev.toggle === toggle && prev.body === body
    return same ? prev : next
  }

  function refresh() {
    const next = build(vm)
    if (next === vm) return
    vm = next
    ctx.changed()
  }

  vm = build(undefined)

  // A plugin or theme redrawing a named icon changes what the heading's icon is.
  const stopIcons = onIconsChange(refresh)
  ctx.signal.addEventListener('abort', stopIcons, { once: true })

  return {
    get vm() {
      return vm
    },
    update(next, prev) {
      props = next
      // Like a selection, `open` follows the prop only when the prop changes.
      if (next.open !== prev.open) open = next.open !== false
      refresh()
    },
  }
}
