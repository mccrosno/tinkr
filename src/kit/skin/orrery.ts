// The Orrery example theme's skins (examples/themes/orrery, docs/design/skins-3.1.0.md §9), and
// its deliberately broken variants, built from the example's files. Used by the dev hook
// (devHook.ts) and the conformance tests; themes load their own skins from 3.1.0 step 3 on.

import { templateSkin } from './define'
import type { SkinRegistry } from './registry'
import type { SkinDef } from './types'
import type { StopVM } from './targets/stop'
import type { TitleBarVM } from './targets/titlebar'
import type { SegmentedVM } from '../model/segmented'

/** The example's files by path inside examples/themes/orrery ("ring.html", "broken/stop-covered.css"). */
export type OrreryFiles = Readonly<Record<string, string>>

export interface OrreryVariant {
  readonly skins: SkinDef<any>[]
  /** What the variant's theme would choose, by target. */
  readonly choose: Record<string, string>
}

export const ORRERY_VARIANTS = ['orrery', 'needs-button', 'needs-button-code', 'missing-port', 'missing-port-code', 'small-planets', 'covered-stop', 'late-stop'] as const
export type OrreryVariantName = (typeof ORRERY_VARIANTS)[number]

const PROVIDER = 'theme user.orrery'

function file(files: OrreryFiles, path: string): string {
  const text = files[path]
  if (text === undefined) throw new Error(`examples/themes/orrery/${path} is missing`)
  return text
}

const ring = (registry: SkinRegistry, files: OrreryFiles, template = 'ring.html') =>
  templateSkin(registry, { id: 'orrery.ring', target: 'tk-segmented', provider: PROVIDER, contract: '1', template: file(files, template), file: template, css: file(files, 'ring.css'), base: true })

const horizon = (registry: SkinRegistry, files: OrreryFiles, template = 'horizon.html', css = 'horizon.css') =>
  templateSkin(registry, { id: 'orrery.horizon', target: 'view:titlebar', provider: PROVIDER, contract: '0', template: file(files, template), file: template, css: file(files, css) })

/** A code skin that puts the options on <span>s: it compiles (it's code), and fails when drawn. */
const ringOfSpans: SkinDef<SegmentedVM> = {
  id: 'orrery.ring',
  target: 'tk-segmented',
  provider: PROVIDER,
  contract: '1',
  mount(host, first, ctx) {
    const root = ctx.h('div.orr-ring')
    const draw = (vm: SegmentedVM) => {
      ctx.bind(root, vm.root)
      root.replaceChildren(...vm.options.map((o) => {
        const el = ctx.h('span.orr-opt', null, o.label)
        ctx.bind(el, o.button)
        return el
      }))
    }
    draw(first)
    host.append(root)
    return { el: root, update: (vm) => draw(vm) }
  },
}

/** A code skin that draws Tinkr's title bar and then throws its `end` port away. */
const horizonWithoutEnd: SkinDef<TitleBarVM> = {
  id: 'orrery.horizon',
  target: 'view:titlebar',
  provider: PROVIDER,
  contract: '0',
  base: true,
  mount(host, vm, ctx) {
    const inner = ctx.base!.mount(host, vm)
    host.querySelector('[data-tk-port="end"]')?.remove()
    return { el: host, update: (next, prev) => inner.update(next, prev), dispose: () => inner.dispose?.() }
  },
}

/** A code Stop that renames itself after it has been checked: the pending watch must catch it. */
export const LATE_STOP_DELAY_MS = 300
const lateStop: SkinDef<StopVM> = {
  id: 'orrery.stop',
  target: 'tk-stop',
  provider: PROVIDER,
  contract: '1',
  css: '.orr-stop { inline-size: 30px; block-size: 30px; border-radius: 50%; border: 0; display: grid; place-items: center; background: var(--tk-accent); color: var(--tk-on-accent); }',
  mount(host, vm, ctx) {
    const button = ctx.h('button.orr-stop', { type: 'button' }) as HTMLButtonElement
    ctx.bind(button, vm.stop)
    button.append(ctx.icon(vm.icon))
    host.append(button)
    const timer = setTimeout(() => button.setAttribute('aria-label', 'Send'), LATE_STOP_DELAY_MS)
    ctx.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    return { el: button, update: (next) => ctx.bind(button, next.stop) }
  },
}

/**
 * The skins of one variant, compiled. A variant whose template is refused throws the compile
 * error, as a theme with that template would be refused when it loads.
 */
export function orreryVariant(registry: SkinRegistry, name: OrreryVariantName, files: OrreryFiles): OrreryVariant {
  switch (name) {
    case 'orrery':
      return { skins: [ring(registry, files), horizon(registry, files)], choose: { 'tk-segmented': 'orrery.ring', 'view:titlebar': 'orrery.horizon' } }
    case 'needs-button':
      return { skins: [ring(registry, files, 'broken/ring-span.html')], choose: { 'tk-segmented': 'orrery.ring' } }
    case 'needs-button-code':
      return { skins: [ringOfSpans], choose: { 'tk-segmented': 'orrery.ring' } }
    case 'missing-port':
      return { skins: [horizon(registry, files, 'broken/horizon-no-port.html')], choose: { 'view:titlebar': 'orrery.horizon' } }
    case 'missing-port-code':
      return { skins: [horizonWithoutEnd], choose: { 'view:titlebar': 'orrery.horizon' } }
    case 'small-planets':
      return { skins: [horizon(registry, files, 'horizon.html', 'broken/horizon-small-planets.css')], choose: { 'view:titlebar': 'orrery.horizon' } }
    case 'covered-stop':
      return {
        skins: [templateSkin(registry, { id: 'orrery.stop', target: 'tk-stop', provider: PROVIDER, contract: '1', template: file(files, 'broken/stop-covered.html'), file: 'broken/stop-covered.html', css: file(files, 'broken/stop-covered.css') })],
        choose: { 'tk-stop': 'orrery.stop' },
      }
    case 'late-stop':
      return { skins: [lateStop], choose: { 'tk-stop': 'orrery.stop' } }
  }
}

/** Orrery's colours, as a theme's tokens (from orrery.json). */
export function orreryTokens(files: OrreryFiles): Record<string, string> {
  try {
    const theme = JSON.parse(file(files, 'orrery.json')) as { tokens?: Record<string, string> }
    return theme.tokens ?? {}
  } catch {
    return {}
  }
}
