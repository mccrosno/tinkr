// The skin host: draws one instance of a target (a segmented control, the title bar, Stop)
// with whichever skin the registry picks, and keeps it drawn as the view-model changes.
// docs/design/skins-3.1.0.md §1.4 ("Changes to the runtime") and §3.
//
//  1. Ask the registry which skin (§1.7). Tinkr's own code skin, when nothing else applies,
//     is mounted bare: the same elements as before skins existed.
//  2. Any other skin is mounted inside a scope element, `<div class="tk-skin tk-skin-<id>"
//     data-tk-skin="<id>">` (display: contents), which its scoped CSS hangs from and where
//     the bundles' delegated listeners sit.
//  3. Every mount and update is timed (budget.ts) and checked (conformance.ts). On a failure the
//     instance is drawn again, in the same scope element, by Tinkr's skin; the element says
//     data-tk-skin="default" data-tk-skin-fallback="<check>", the Console says why, and the
//     registry counts a strike (three, and the target goes back to Tinkr's look everywhere).
//  4. Protected targets are armed and watched (protect.ts).

import { h as makeH, svg as makeSvg } from '../h'
import { createBinder, type Binder, type Bundle, type IconRef } from '../model/bundle'
import { frame as nextFrame } from '../shared'
import { colorDeclarations, isColorSkin } from './colors'
import { bundlesOf } from './contract'
import { checkGeometry, checkLayout, checkStructure, pageGeometry, WAITING, type Geometry, type SkinProblem } from './conformance'
import { scopeSkinCss, skinClass, targetClass, useSkinCss } from './css'
import { holdPlainLook, openGuardDialog, type GuardDialog, type PlainLook } from './plain'
import { protect, type Protection } from './protect'
import { DEFAULT_SKIN, ESCAPE_HATCH, type SkinRegistry } from './registry'
import { renderTemplate } from './render'
import type { Mountable, SkinContext, SkinDef, SkinInstance, SkinTarget } from './types'

export interface HostOptions<VM> {
  registry: SkinRegistry
  target: string
  /** The current VM (the model's snapshot). */
  vm(): VM
  binder: Binder
  /** Where the instance lives, for escape hatches (may not be in the page yet). */
  at?: Element | null
  /** The instance's own `skin` request (rule 4). */
  instance?: string | null
  /** A view's ports: runtime-owned elements the skin places. */
  ports?: Readonly<Record<string, HTMLElement>>
  signal: AbortSignal
  /** Always draw inside a scope element, even with Tinkr's skin (views do: their root never changes). */
  scoped?: boolean
  /** Layout readings for geometric checks; tests give a fake. */
  geometry?: Geometry
  frame?(fn: () => void): () => void
  /** Skip conformance on Tinkr's own skins (it's tested): only false in conformance tests. */
  trustDefault?: boolean
  /** How long a protected target's geometric failure must last to count (protect.ts; 0 in tests). */
  settleMs?: number
  /**
   * A preview or a check, not a control (SkinPreview, `api.skins.check`): checked structurally
   * only, its actions never work, and it never acts on the window (no plain look, no dialog).
   */
  offPage?: boolean
}

export interface SkinHost {
  /** What the consumer puts in the page. Never changes for the instance's life. */
  readonly el: HTMLElement
  /** The skin drawing now ("default" after a fallback). */
  readonly skin: string
  /** Why it fell back, if it did. */
  readonly fallback: SkinProblem | null
  /** The VM changed: patch what is drawn. */
  patch(): void
  /** Run the structural checks now (the dev hook's `check`). */
  check(): SkinProblem[]
  /** Protected targets: are the actions live? */
  readonly armed: boolean
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Every instance drawn now, for the dev hook's status (src/kit/skin/devHook.ts). */
export const liveHosts = new Set<{ readonly target: string; readonly host: SkinHost }>()

/** An IconRef as Tinkr's line icon: hidden from screen readers, stroked in the text colour. */
export function drawIcon(ref: IconRef, className?: string): SVGElement {
  const icon = document.createElementNS(SVG_NS, 'svg')
  icon.setAttribute('class', className ? `tk-skin-icon ${className}` : 'tk-skin-icon')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('fill', 'none')
  icon.setAttribute('stroke', 'currentColor')
  icon.setAttribute('stroke-width', '1.6')
  icon.setAttribute('style', 'stroke-width: var(--tk-icon-stroke, 1.6)')
  icon.setAttribute('stroke-linecap', 'round')
  icon.setAttribute('stroke-linejoin', 'round')
  icon.setAttribute('aria-hidden', 'true')
  icon.setAttribute('focusable', 'false')
  const path = document.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', ref.d)
  icon.append(path)
  return icon
}

/** Compiled CSS per skin id (scoping is done once). */
const scopedCss = new Map<SkinDef<any>, string | Error>()
function cssOf(def: SkinDef<any>): string | null {
  if (def.scopedCss !== undefined) return def.scopedCss || null
  if (!def.css) return null
  let made = scopedCss.get(def)
  if (made === undefined) {
    try {
      made = scopeSkinCss(def.css, def.id, undefined, def.target)
    } catch (e) {
      made = e instanceof Error ? e : new Error(String(e))
    }
    scopedCss.set(def, made)
  }
  if (made instanceof Error) throw made
  return made
}

export function hostSkin<VM>(o: HostOptions<VM>): SkinHost {
  const target = o.registry.target<VM>(o.target)
  if (!target) throw new Error(`no skin target "${o.target}"`)
  const contract = target.contract
  const geo = o.geometry ?? pageGeometry
  // happy-dom (bun test) has no layout: region sizes are only checked in a real page or with a fake.
  const hasLayout = !!o.geometry || (typeof navigator !== 'undefined' && !/HappyDOM/i.test(navigator.userAgent))
  const frame = o.frame ?? nextFrame
  const trustDefault = o.trustDefault ?? true
  const resolved = o.registry.resolve<VM>(o.target, { el: o.at, instance: o.instance })

  let def: SkinDef<VM> = resolved.def as SkinDef<VM>
  let inst: SkinInstance<VM> | null = null
  let drawn: VM | null = null
  let fallback: SkinProblem | null = null
  let attempt: AbortController | null = null
  let guard: Protection | null = null
  let releaseCss: (() => void) | null = null
  let toldDefault = false
  let plain: PlainLook | null = null
  let guarded: GuardDialog | null = null
  let dialogCopy: { inst: SkinInstance<VM>; binder: Binder } | null = null
  const bare = def.id === DEFAULT_SKIN && !o.scoped && !!def.mount
  const scope = bare ? null : makeH('div.tk-skin')
  const actionKeys = () => bundlesOf(contract, drawn).filter((f) => f.shape.action).map((f) => f.bundle.key)
  /** The actions the geometric check measures: a disabled one can't be used, and may look faded. */
  const liveActionKeys = () => bundlesOf(contract, drawn).filter((f) => f.shape.action && f.bundle.attrs.disabled == null && f.bundle.attrs['aria-disabled'] !== 'true').map((f) => f.bundle.key)
  /** A protected target's words Tinkr writes outside buttons (the verb, the detail): readable, not hidden. */
  const textKeys = () => bundlesOf(contract, drawn).filter((f) => !f.shape.action && f.bundle.text !== undefined).map((f) => f.bundle.key)

  // ---- skins as something to mount --------------------------------------------------

  function mountable(d: SkinDef<VM>, depth: number, binder: Binder = o.binder): Mountable<VM> {
    if (d.template) {
      return renderTemplate<VM>(d.template, {
        bind: (el, b) => binder.bind(el, b),
        unbind: (el, key) => binder.el(key) === el && binder.drop(key),
        icon: drawIcon,
        port: portOf,
        base: d.base ? mountable(target!.defaultSkin, depth + 1, binder) : undefined,
      })
    }
    // Colour-only: Tinkr's own skin, under the variables the scope element sets (draw()).
    if (!d.mount && isColorSkin(d)) return mountable(target!.defaultSkin, depth, binder)
    if (!d.mount) throw new Error(`skin ${d.id} has neither a template nor mount`)
    return { mount: (host, vm) => d.mount!(host, vm, context(d, depth, binder)) }
  }

  function portOf(name: string): HTMLElement {
    const port = o.ports?.[name]
    if (!port) throw new Error(`${o.target} has no port "${name}"`)
    return port
  }

  function context(d: SkinDef<VM>, depth: number, binder: Binder): SkinContext<VM> {
    return {
      h: makeH,
      svg: makeSvg,
      bind: (el: Element, b: Bundle) => binder.bind(el, b),
      icon: drawIcon,
      port: portOf,
      base: d.base && d.id !== DEFAULT_SKIN ? mountable(target!.defaultSkin, depth + 1, binder) : undefined,
      // A skin can hand an instance to another one, which can't hand it on again.
      skin: (id: string) => {
        if (depth > 0) return null
        const other = o.registry.skin<VM>(o.target, id)
        return other && other !== d ? mountable(other, depth + 1, binder) : null
      },
      skins: () => o.registry.skinIds(o.target),
      signal: attempt?.signal ?? o.signal,
      frame,
    }
  }

  // ---- drawing --------------------------------------------------------------------

  function checks(): SkinProblem[] {
    if (!inst || drawn === null) return []
    if (def.id === DEFAULT_SKIN && trustDefault) return []
    const root = scope ?? inst.el
    const { value, over } = o.registry.timings.time(def.id, o.target, 'check', () => checkStructure(contract, drawn, root, { ports: o.ports, owned: guard?.owned }))
    void over
    return value
  }

  function draw(d: SkinDef<VM>): SkinProblem[] {
    attempt?.abort()
    attempt = new AbortController()
    o.signal.addEventListener('abort', () => attempt?.abort(), { once: true, signal: attempt.signal })
    def = d
    const vm = o.vm()
    drawn = vm
    if (scope) {
      scope.className = `tk-skin ${skinClass(d.id)} ${targetClass(d.target)}`
      scope.setAttribute('data-tk-skin', d.id)
      releaseCss?.()
      releaseCss = null
      const css = cssOf(d)
      if (css) releaseCss = useSkinCss(`${d.target} ${d.id}`, css)
      scope.removeAttribute('style')
      for (const [prop, value] of colorDeclarations(d)) scope.style.setProperty(prop, value)
    }
    const into = scope ?? document.createDocumentFragment()
    const timed = o.registry.timings.time(d.id, o.target, 'mount', () => mountable(d, 0).mount(into as HTMLElement, vm))
    inst = timed.value
    if (!scope && inst.el.parentNode !== into) into.append(inst.el)
    const root = scope ?? inst.el
    o.binder.listen(root, target!.events, attempt.signal, (key) => !actionKeys().includes(key) || (!o.offPage && (!guard || guard.armed(key))))
    if (timed.over && d.id !== DEFAULT_SKIN && d.mount) return [{ check: 'slow', key: null, message: `drawing took ${Math.round(timed.ms)} ms` }]
    guard = null
    if (contract.protected && !o.offPage) {
      guard = protect({
        root,
        keys: actionKeys,
        bundle: (key) => bundlesOf(contract, drawn).find((f) => f.bundle.key === key)?.bundle,
        el: (key) => o.binder.el(key),
        structural: checks,
        geometric: () => checkGeometry(root, liveActionKeys(), geo, textKeys()),
        settleMs: o.settleMs,
        moving: () => geo.moving?.(root) ?? false,
        frame,
        fail: (problems) => failed(problems),
        signal: attempt.signal,
      })
    }
    return checks()
  }

  function disposeInstance() {
    attempt?.abort()
    try {
      inst?.dispose?.()
    } catch {
      // A skin that throws while going away is already being replaced.
    }
    inst = null
    if (scope) scope.replaceChildren()
  }

  /** Draw with Tinkr's skin instead, and say why. */
  function failed(problems: SkinProblem[]) {
    const first = problems[0]!
    if (def.id === DEFAULT_SKIN) {
      // Tinkr's own look failed too: the cause is the theme's or a plugin's CSS, or an overlay.
      // The actions stay inert (protect.ts). A protected card goes on to the plain look, then
      // the top-layer dialog (§3.2 steps 2–3, plain.ts); anything else only says so.
      if (o.offPage) return
      if (contract.protected) return escalate(first)
      if (!toldDefault) o.registry.env.log('tinkr', 'warn', `${o.target}: Tinkr's own look fails its checks here (${first.message}): a theme's or plugin's CSS, or something over it, is in the way`)
      toldDefault = true
      return
    }
    const failedDef = def
    if (first.check !== 'escape-hatch') {
      o.registry.env.log(failedDef.provider, 'warn', `skin ${failedDef.id} (${o.target}) fell back: ${first.message}`)
      o.registry.strike(o.target, failedDef.id)
    }
    fallback = first
    disposeInstance()
    let more: SkinProblem[] = []
    try {
      more = draw(target!.defaultSkin as SkinDef<VM>)
    } catch (e) {
      o.registry.env.log('tinkr', 'error', `${o.target}: Tinkr's skin couldn't be drawn: ${e instanceof Error ? e.message : String(e)}`)
    }
    scope?.setAttribute('data-tk-skin-fallback', first.check)
    if (more.length) failed(more)
  }

  // ---- a protected card that fails even in Tinkr's look (§3.2 steps 2–3) ---------------

  function escalate(problem: SkinProblem) {
    if (!plain) {
      plain = holdPlainLook()
      const whose = plain.whose.length ? plain.whose.join(', ') : 'nothing that could be switched off'
      o.registry.env.log('tinkr', 'warn', `${o.target}: ${problem.message}. While it waits, Tinkr shows the plain look (switched off: ${whose})`)
      o.registry.env.notify(`Tinkr looks plain while it asks you something: ${whose === 'nothing that could be switched off' ? 'something' : whose} made the question hard to see.`)
      guard?.recheck()
      return
    }
    if (guarded || typeof document === 'undefined') return
    o.registry.env.log('tinkr', 'warn', `${o.target}: still ${problem.message} in the plain look (something drawn over it?): shown in a window of its own`)
    guarded = openGuardDialog(contract.target === 'tk-stop' ? 'Stop' : 'Claude is asking')
    const binder = createBinder()
    const dialogAbort = new AbortController()
    o.signal.addEventListener('abort', () => dialogAbort.abort(), { once: true, signal: dialogAbort.signal })
    let armedHere = false
    const keys = () => bundlesOf(contract, drawn).filter((f) => f.shape.action).map((f) => f.bundle.key)
    try {
      const copy = mountable(target!.defaultSkin as SkinDef<VM>, 0, binder).mount(guarded.body, drawn as VM)
      dialogCopy = { inst: copy, binder }
      binder.listen(guarded.body, target!.events, dialogAbort.signal, (key) => armedHere || !keys().includes(key))
      // Armed once it is laid out and its actions can be hit, like any protected card; until
      // then it checks again (a long card scrolled inside the dialog waits to be scrolled to).
      let told = false
      const arm = () => {
        if (dialogAbort.signal.aborted || !guarded) return
        const problems = checkGeometry(guarded.body, liveActionKeys(), geo, textKeys()).filter((p) => !WAITING.has(p.check))
        if (!problems.length) return void (armedHere = true)
        if (!told) o.registry.env.log('tinkr', 'error', `${o.target}: even the window of its own fails (${problems[0]!.message}); its buttons stay off until it passes`)
        told = true
        const t = setTimeout(() => frame(arm), 250)
        dialogAbort.signal.addEventListener('abort', () => clearTimeout(t), { once: true })
      }
      frame(arm)
    } catch (e) {
      o.registry.env.log('tinkr', 'error', `${o.target}: couldn't be drawn in a window of its own: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  function start() {
    let problems: SkinProblem[]
    try {
      problems = draw(def)
    } catch (e) {
      if (def.id === DEFAULT_SKIN) throw e
      problems = [{ check: 'threw', key: null, message: e instanceof Error ? e.message : String(e) }]
    }
    if (problems.length) failed(problems)
    // In the page, after layout: region bundles need a box; an escape hatch may only be known now.
    frame(() => {
      if (o.signal.aborted || def.id === DEFAULT_SKIN || !scope) return
      if (scope.closest(ESCAPE_HATCH)) return failed([{ check: 'escape-hatch', key: null, message: 'inside an escape hatch' }])
      if (hasLayout && scope.isConnected) {
        const laidOut = checkLayout(contract, drawn, scope, geo)
        if (laidOut.length) failed(laidOut)
      }
    })
  }

  start()
  o.signal.addEventListener('abort', () => {
    // Answered (or gone): the plain look and the dialog end with it.
    dialogCopy?.inst.dispose?.()
    guarded?.close()
    plain?.release()
    disposeInstance()
    releaseCss?.()
  }, { once: true })

  const made: SkinHost = {
    el: scope ?? inst!.el,
    get skin() {
      return def.id
    },
    get fallback() {
      return fallback
    },
    get armed() {
      // An off-page host (a preview, `check`) never lets a protected action work, so it never says armed.
      if (o.offPage && contract.protected) return false
      return guard ? guard.isArmed : true
    },
    patch() {
      if (!inst || o.signal.aborted) return
      const next = o.vm()
      if (next === drawn) return
      const prev = drawn as VM
      drawn = next
      let problems: SkinProblem[] = []
      try {
        const timed = o.registry.timings.time(def.id, o.target, 'update', () => inst!.update(next, prev))
        if (timed.over && def.id !== DEFAULT_SKIN && def.mount) problems = [{ check: 'slow', key: null, message: `an update took ${Math.round(timed.ms)} ms` }]
      } catch (e) {
        if (def.id === DEFAULT_SKIN) throw e
        problems = [{ check: 'threw', key: null, message: e instanceof Error ? e.message : String(e) }]
      }
      guard?.ownWrites()
      // The copy in the dialog shows the same card.
      dialogCopy?.inst.update(next, prev)
      if (!problems.length) problems = checks()
      if (problems.length) failed(problems)
    },
    check: () => checks(),
  }
  const live = { target: o.target, host: made }
  liveHosts.add(live)
  o.signal.addEventListener('abort', () => liveHosts.delete(live), { once: true })
  return made
}

/** For a target, whether a skin other than Tinkr's would draw this instance (cheap; no mounting). */
export function wouldSkin(registry: SkinRegistry, t: SkinTarget<any>, at?: Element | null, instance?: string | null): boolean {
  return registry.resolve(t.contract.target, { el: at, instance }).def.id !== DEFAULT_SKIN
}
