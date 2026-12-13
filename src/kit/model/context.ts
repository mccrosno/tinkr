// What a control's headless part is given, and what it gives back. The headless part keeps
// state, works out a frozen view-model (VM) with a bundle on every interactive element, and
// never touches the DOM: focus and "which element is this" go through the context.
// See docs/design/skins-3.1.0.md §1.3.

import type { ComponentContext } from '../../plugins/api'
import type { Binder } from './bundle'
import { controlLabelsAt, type ControlLabels } from './items'

export interface ModelContext {
  /** As ComponentContext.emit. */
  emit(event: string, detail?: unknown): void
  /** State changed: the skin reads `vm` again and patches what it drew. (Step 1: at once, not on a microtask.) */
  changed(): void
  /** Focus the element carrying bundle `key`, in whatever skin is drawn. */
  focus(key: string): void
  /** The key of the bound element that has focus, if it is in this control. */
  focused(): string | null
  /** The key of the bound element an event happened in, if it is in this control. */
  keyOf(target: EventTarget | null): string | null
  /** The "Controls show" choice for this control: the nearest [data-tk-controls], else the setting. */
  labels(): ControlLabels
  readonly signal: AbortSignal
}

export interface ModelInstance<VM> {
  /** The current snapshot: frozen, rebuilt on change. */
  readonly vm: VM
  /** New props from the caller (`prev` is what they were). */
  update(next: Record<string, unknown>, prev: Record<string, unknown>): void
}

/** A model context for a built-in control drawn by its default skin. */
export function modelContext(ctx: ComponentContext, binder: Binder, hooks: { changed(): void; focus?(key: string): void; root(): Element | null }): ModelContext {
  return {
    emit: (event, detail) => ctx.emit(event, detail),
    changed: () => hooks.changed(),
    focus(key) {
      if (hooks.focus) hooks.focus(key)
      else binder.el(key)?.focus()
    },
    focused: () => (typeof document === 'undefined' ? null : binder.keyOf(document.activeElement)),
    keyOf: (target) => binder.keyOf(target),
    labels: () => controlLabelsAt(hooks.root()),
    signal: ctx.signal,
  }
}
