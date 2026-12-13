// A skin written as data (a theme's `skins` entry): its template compiled and its CSS scoped
// now, so a mistake is refused with its line and column before anything reaches the page
// (docs/design/skins-3.1.0.md §2.1 "Precompiled").

import type { RemoteHosts } from '../../theme/remote'
import { COMPILE_LIMIT_MS, now } from './budget'
import { scopeSkinCss } from './css'
import type { SkinRegistry } from './registry'
import { compileTemplate } from './template/compile'
import type { SkinDef } from './types'

export interface TemplateSkinSource {
  /** "orrery.ring". */
  id: string
  target: string
  /** "theme user.orrery". */
  provider: string
  contract?: string
  template: string
  /** Names the template in errors ("ring.html"). */
  file?: string
  css?: string
  base?: boolean
  variants?: string[]
  /** Hosts the CSS may load from (the theme's `remote`); otherwise only its own files and inline data. */
  hosts?: RemoteHosts
  /** Turns url("./file") in the CSS into the file's URL (a theme's or plugin's folder). */
  url?: (css: string) => string
}

/** Compile a template skin, or throw (TemplateError, SkinCssError, or the compile taking too long). */
export function templateSkin(registry: SkinRegistry, source: TemplateSkinSource): SkinDef {
  const target = registry.target(source.target)
  if (!target) throw new Error(`Tinkr has no skin target "${source.target}"`)
  const start = now()
  const template = compileTemplate(source.template, target.contract, { file: source.file, base: source.base, contract: source.contract })
  const ms = now() - start
  if (ms > COMPILE_LIMIT_MS) throw new Error(`${source.file ?? 'the template'} took ${Math.round(ms)} ms to compile (the limit is ${COMPILE_LIMIT_MS} ms)`)
  return { ...skinCss(source), id: source.id, target: source.target, provider: source.provider, contract: source.contract, base: source.base, variants: source.variants, template }
}

/**
 * A skin's CSS scoped now, so a mistake is refused before anything is drawn: checked as
 * written (its own "./" files and the listed hosts), then its own files' URLs filled in.
 */
export function skinCss(source: { id: string; target: string; css?: string; hosts?: RemoteHosts; url?: (css: string) => string }): { css?: string; scopedCss?: string } {
  if (!source.css) return {}
  const scoped = scopeSkinCss(source.css, source.id, source.hosts, source.target)
  return { css: source.css, scopedCss: source.url ? source.url(scoped) : scoped }
}
