// A theme's `skins`: which skin draws each target while the theme is on. An entry is a skin's
// id (one a plugin offers, or "default"), or a skin written in the theme itself, which is
// compiled and checked when the theme is registered and offered as "<theme id>.<target>"
// (so the user can also pick it in Appearance under another theme).

import type { ThemeDefinition, ThemeFile, ThemeSkin } from '../plugins/api'
import { CARD_TARGET, toSkinDef } from '../kit/skin/api'
import type { SkinRegistry } from '../kit/skin/registry'
import type { SkinDef } from '../kit/skin/types'
import type { RemoteHosts } from './remote'
// The targets have to be known before a theme's skins are checked against them.
import '../kit/skin/targets'

/** What a theme's skins come to: target → skin id, and the skins it wrote itself. */
export interface ThemeSkins {
  choices: Record<string, string>
  defs: SkinDef[]
}

/** "view:titlebar" → "view-titlebar", "card:*" → "card-all": a name a skin id can end in. */
const nameFor = (target: string) => target.replace('*', 'all').replace(/[^a-z0-9-]/g, '-')

/**
 * Read a theme's `skins`. A bad entry is left out and `problem` says why (with a template's
 * line and column), so one mistake doesn't lose the rest of the theme.
 */
export function themeSkins(
  themeId: string,
  skins: ThemeDefinition['skins'],
  o: { registry: SkinRegistry; hosts: RemoteHosts; url(css: string): string; problem(message: string): void; name?: string },
): ThemeSkins {
  const out: ThemeSkins = { choices: {}, defs: [] }
  if (!skins || typeof skins !== 'object' || Array.isArray(skins)) return out
  for (const [target, entry] of Object.entries(skins)) {
    if (!o.registry.target(target) && !CARD_TARGET.test(target)) {
      o.problem(`skins: Tinkr has no skin target "${target}"`)
      continue
    }
    if (typeof entry === 'string') {
      out.choices[target] = entry
      continue
    }
    try {
      if (!entry || typeof entry !== 'object') throw new Error('give a skin id or { template, css } / { colors }')
      // Named after the theme unless it names the skin itself.
      const label = (entry as ThemeSkin).label ?? (typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 40) : undefined)
      const def = toSkinDef({ ...(entry as ThemeSkin), label, target, name: nameFor(target) }, { plugin: themeId, provider: `theme ${themeId}`, registry: o.registry, has: () => false, url: o.url, hosts: o.hosts })
      out.defs.push(def)
      out.choices[target] = def.id
    } catch (e) {
      o.problem(`skins, ${target}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return out
}

/** A theme file's skins with `templateFile` and `cssFile` read in (paths inside its folder). */
export async function readSkinFiles(skins: ThemeFile['skins'], read: (path: string) => Promise<string>): Promise<ThemeDefinition['skins']> {
  if (!skins || typeof skins !== 'object' || Array.isArray(skins)) return undefined
  const out: NonNullable<ThemeDefinition['skins']> = {}
  for (const [target, entry] of Object.entries(skins)) {
    if (!entry || typeof entry !== 'object') {
      out[target] = entry
      continue
    }
    const { templateFile, cssFile, ...rest } = entry
    out[target] = {
      ...rest,
      ...(typeof templateFile === 'string' ? { template: await read(templateFile) } : {}),
      ...(typeof cssFile === 'string' ? { css: await read(cssFile) } : {}),
    }
  }
  return out
}
