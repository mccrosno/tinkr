// Which skin draws each target. Registering a skin offers it; it is used only when one of the
// rules below picks it (docs/design/skins-3.1.0.md §1.7). For each target, the first that applies:
//
//   1. safe mode, or the element is inside an escape hatch ([data-tk-skins="off"])  → default
//   2. this skin failed its checks three times this session on this target          → default
//   3. the skin was written for another contract major                               → default
//   4. the instance asks for a skin by name (a component's `skin` prop)              → that skin
//   5. the user's choice (appearance.skins), which api.skins.use also writes          → that skin
//   6. the theme in effect names one                                                 → that skin
//   7. otherwise                                                                     → default
//
// Rules 1–3 can't be overridden: they are how a broken look gets out of the way.

import { major } from './contract'
import { SkinTimings } from './budget'
import type { SkinDef, SkinTarget } from './types'

export const DEFAULT_SKIN = 'default'
/** Failures of one skin on one target, this session, before the target goes back to Tinkr's look. */
export const STRIKES = 3
export { ESCAPE_HATCH } from '../../ui/protected'
import { ESCAPE_HATCH } from '../../ui/protected'

export interface Resolution {
  readonly def: SkinDef
  /** Which rule (1–7) decided it. */
  readonly rule: number
  /** For a fallback: why ("safe mode", "escape hatch", "3 failures", "contract"). */
  readonly why: string | null
}

export interface SkinEnv {
  log(provider: string, level: 'info' | 'warn' | 'error', message: string): void
  /** A short notice for the user (the three-strikes toast). */
  notify(message: string): void
}

export class SkinRegistry {
  private targets = new Map<string, SkinTarget<any>>()
  private offered = new Map<string, Map<string, SkinDef<any>>>()
  private user: Record<string, string> = {}
  private theme: Record<string, string> = {}
  private safe = false
  private strikes = new Map<string, number>()
  private listeners = new Set<(targets: ReadonlySet<string>) => void>()
  private told = new Set<string>()
  readonly timings = new SkinTimings()

  constructor(public env: SkinEnv = { log: (p, l, m) => console[l === 'info' ? 'log' : l](`[${p}] ${m}`), notify: () => {} }) {}

  // ---- what there is ---------------------------------------------------------------

  addTarget<VM>(target: SkinTarget<VM>): () => void {
    const id = target.contract.target
    this.targets.set(id, target)
    return () => {
      if (this.targets.get(id) === target) this.targets.delete(id)
    }
  }

  target<VM = unknown>(id: string): SkinTarget<VM> | undefined {
    return this.targets.get(id) as SkinTarget<VM> | undefined
  }

  targetIds(): string[] {
    return [...this.targets.keys()]
  }

  /** Offer a skin. A second skin with the same id replaces the first. */
  register<VM>(def: SkinDef<VM>): () => void {
    if (def.id === DEFAULT_SKIN) throw new Error('"default" is Tinkr\'s own skin')
    let forTarget = this.offered.get(def.target)
    if (!forTarget) this.offered.set(def.target, (forTarget = new Map()))
    forTarget.set(def.id, def)
    this.changed([def.target])
    return () => {
      const map = this.offered.get(def.target)
      if (map?.get(def.id) !== def) return
      map.delete(def.id)
      this.changed([def.target])
    }
  }

  /** A skin offered for `target`, or the default for "default". */
  skin<VM = unknown>(target: string, id: string): SkinDef<VM> | undefined {
    if (id === DEFAULT_SKIN) return this.targets.get(target)?.defaultSkin as SkinDef<VM> | undefined
    return this.offered.get(target)?.get(id) as SkinDef<VM> | undefined
  }

  skinIds(target: string): string[] {
    return [...(this.offered.get(target)?.keys() ?? [])]
  }

  // ---- what is chosen -------------------------------------------------------------

  /** The user's choices (appearance.skins): target → skin id, or "default". */
  setUser(choices: Record<string, string>) {
    const before = this.user
    this.user = { ...choices }
    this.changed(diff(before, this.user))
  }

  /** The theme in effect's skins: target → skin id. */
  setTheme(choices: Record<string, string>) {
    const before = this.theme
    this.theme = { ...choices }
    this.changed(diff(before, this.theme))
  }

  setSafeMode(on: boolean) {
    if (on === this.safe) return
    this.safe = on
    this.changed(this.targetIds())
  }

  get safeMode() {
    return this.safe
  }

  /** Which skin draws `target` for an instance at `el` (if known yet), asking for `instance` by name. */
  resolve<VM = unknown>(target: string, at: { el?: Element | null; instance?: string | null } = {}): Resolution {
    const t = this.targets.get(target)
    if (!t) throw new Error(`no skin target "${target}"`)
    const fallback = (rule: number, why: string | null): Resolution => ({ def: t.defaultSkin as SkinDef<VM>, rule, why })
    if (this.safe) return fallback(1, 'safe mode')
    if (at.el?.closest(ESCAPE_HATCH)) return fallback(1, 'escape hatch')
    const pick = (id: string | null | undefined, rule: number): Resolution | null => {
      if (!id) return null
      if (id === DEFAULT_SKIN) return fallback(rule, null)
      const def = this.offered.get(target)?.get(id)
      if (!def) return null // an unknown name is ignored
      if ((this.strikes.get(`${target}\u0000${id}`) ?? 0) >= STRIKES) return fallback(2, `${STRIKES} failures`)
      if (def.contract !== undefined && major(def.contract) !== major(t.contract.version)) {
        const key = `contract\u0000${target}\u0000${id}`
        if (!this.told.has(key)) {
          this.told.add(key)
          this.env.log(def.provider, 'warn', `skin ${id} (${target}) is written for contract ${def.contract}, and Tinkr's is ${t.contract.version}: Tinkr's look is shown`)
        }
        return fallback(3, 'contract')
      }
      return { def, rule, why: null }
    }
    return pick(at.instance, 4) ?? pick(this.user[target], 5) ?? pick(this.theme[target], 6) ?? fallback(7, null)
  }

  /**
   * For targets without a contract (reply cards: ["card:chart", "card:*"], most specific
   * first), which colour-only skin applies, or null for Tinkr's look. Rules 1 and 4–7 as
   * above; a skin isn't looked up in a later target if an earlier one names it.
   * `match(def, name)` lets a short name ("blood", a `skin:` line) find "plugin.blood".
   */
  resolveOpen(targets: readonly string[], at: { el?: Element | null; instance?: string | null } = {}, match: (def: SkinDef, name: string) => boolean = (d, n) => d.id === n): SkinDef | null {
    if (this.safe || at.el?.closest(ESCAPE_HATCH)) return null
    const find = (name: string | null | undefined): SkinDef | null | undefined => {
      if (!name) return undefined
      if (name === DEFAULT_SKIN) return null
      for (const t of targets) for (const def of this.offered.get(t)?.values() ?? []) if (match(def, name)) return def
      return undefined
    }
    const instance = find(at.instance)
    if (instance !== undefined) return instance
    for (const choices of [this.user, this.theme]) {
      for (const t of targets) {
        const picked = find(choices[t])
        if (picked !== undefined) return picked
      }
    }
    return null
  }

  /** Every skin offered, for every target. */
  allSkins(): SkinDef[] {
    return [...this.offered.values()].flatMap((m) => [...m.values()])
  }

  /** What the user and the theme picked for `target` (for Appearance and `list()`). */
  choices(target: string): { user: string | null; theme: string | null } {
    return { user: this.user[target] ?? null, theme: this.theme[target] ?? null }
  }

  // ---- failures ---------------------------------------------------------------------

  /**
   * A skin failed a check on `target`. On the third failure the target uses Tinkr's look
   * everywhere for the rest of the session, and the user is told. Returns the count.
   */
  strike(target: string, id: string): number {
    const key = `${target}\u0000${id}`
    const n = (this.strikes.get(key) ?? 0) + 1
    this.strikes.set(key, n)
    if (n === STRIKES) {
      const def = this.offered.get(target)?.get(id)
      this.env.log(def?.provider ?? 'tinkr', 'warn', `skin ${id} (${target}) failed its checks ${STRIKES} times: Tinkr's look is used for ${target} until Tinkr restarts`)
      this.env.notify(`The ${id} skin for ${target} didn't work, so Tinkr's look is shown.`)
      this.changed([target])
    }
    return n
  }

  failures(target: string, id: string): number {
    return this.strikes.get(`${target}\u0000${id}`) ?? 0
  }

  /** Forget every failure (a new session, or a skin that was fixed and registered again). */
  forgive() {
    const targets = new Set([...this.strikes.keys()].map((k) => k.split('\u0000')[0]!))
    this.strikes.clear()
    this.changed([...targets])
  }

  // ---- changes ----------------------------------------------------------------------

  /** The skin in use may have changed for these targets. */
  onDidChange(listener: (targets: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(targets: Iterable<string>) {
    const set = new Set(targets)
    if (!set.size) return
    for (const listener of [...this.listeners]) listener(set)
  }
}

function diff(a: Record<string, string>, b: Record<string, string>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k])
}

/** The window's one registry. */
export const skinRegistry = new SkinRegistry()
