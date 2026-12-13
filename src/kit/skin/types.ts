// What a skin is, and what it is given. A skin draws one target (a control such as
// tk-segmented, or a part of the window such as view:titlebar) from that target's view-model.
// Templates compile into the same interface code skins implement, so the runtime treats both
// alike. See docs/design/skins-3.1.0.md §1.4 and §8.1. Internal while the prototype runs.

import type { BundleEvent, Bundle, IconRef } from '../model/bundle'
import type { h as makeH, svg as makeSvg } from '../h'
import type { Contract } from './contract'
import type { CompiledTemplate } from './template/compile'

export interface SkinInstance<VM> {
  /** The skin's root. */
  readonly el: HTMLElement
  update(vm: VM, prev: VM): void
  dispose?(): void
}

/** Mounts a skin into `host` (appending its root there). */
export interface Mountable<VM> {
  mount(host: HTMLElement, vm: VM): SkinInstance<VM>
}

export interface SkinContext<VM> {
  readonly h: typeof makeH
  readonly svg: typeof makeSvg
  /** Apply a bundle to an element (its attributes now; its handlers run through the root's listeners). */
  bind(el: Element, bundle: Bundle): void
  /** Draw an IconRef as Tinkr's line icon. */
  icon(ref: IconRef, className?: string): SVGElement
  /** A view's port by name: a stable element to place. */
  port(name: string): HTMLElement
  /** The default skin, to draw inside this one (skins with `base: true`). */
  readonly base?: Mountable<VM>
  /** Another skin registered for this target, or null. */
  skin(id: string): Mountable<VM> | null
  /** The ids of the skins registered for this target. */
  skins(): string[]
  readonly signal: AbortSignal
  frame(fn: () => void): () => void
}

export interface SkinDef<VM = unknown> {
  /** "default", or "<provider>.<name>" ("orrery.ring"). */
  readonly id: string
  readonly target: string
  /** Who offers it, for Console lines: "tinkr", "theme user.orrery", "plugin lutrosis-sim". */
  readonly provider: string
  /** What Appearance calls it ("Orrery"); the id when there's none. */
  readonly label?: string
  /** The contract major it was written for. */
  readonly contract?: string
  readonly base?: boolean
  /** Scoped to the skin's root (css.ts), in @layer tinkr-skins. */
  readonly css?: string
  /** `css` already scoped, with the theme's or plugin's own file URLs filled in (define.ts). */
  readonly scopedCss?: string
  readonly variants?: readonly string[]
  readonly template?: CompiledTemplate
  mount?(host: HTMLElement, vm: VM, ctx: SkinContext<VM>): SkinInstance<VM>
  /** A colour-only skin has these and no template or mount (colors.ts). */
  readonly colors?: Readonly<Record<string, string>>
  readonly font?: string
  readonly scheme?: 'light' | 'dark'
}

/** A target skins can draw: its contract, Tinkr's own skin, and the events its bundles use. */
export interface SkinTarget<VM = unknown> {
  readonly contract: Contract<VM>
  readonly defaultSkin: SkinDef<VM>
  readonly events: readonly BundleEvent[]
}
