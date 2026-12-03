// Plugins that use other plugins: plugin.json's "dependencies" (required) and
// "optionalDependencies". This file only reads and orders declarations; the loader
// (loader.ts) starts, stops and restarts plugins to match them.

import type { PluginManifest } from './api'
import { isVersion } from './version'

const VALID_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/
/** Can a plugin folder be called this? (Letters, digits, `-`, `_`, `.`, not starting with a dot.) */
export const isPluginName = (name: string) => VALID_NAME.test(name)

export interface DependencyDeclaration {
  name: string
  /** The oldest version that will do; null for any. */
  minVersion: string | null
  optional: boolean
}

export interface Declared {
  dependencies: DependencyDeclaration[]
  /** What's wrong with the declarations; the plugin isn't run while there's a problem. */
  problem: string | null
}

/**
 * What a manifest depends on (plugin.json is written by hand: check what's there). A
 * name in both lists counts as required.
 */
export function declaredDependencies(manifest: PluginManifest): Declared {
  const found = new Map<string, DependencyDeclaration>()
  for (const [key, optional] of [['dependencies', false], ['optionalDependencies', true]] as const) {
    const listed: unknown = manifest[key]
    if (listed === undefined) continue
    const bad = (why: string): Declared => ({ dependencies: [], problem: `"${key}" in plugin.json ${why}` })
    if (!listed || typeof listed !== 'object' || Array.isArray(listed)) return bad('should look like { "other-plugin": "*" }')
    for (const [name, wanted] of Object.entries(listed)) {
      if (!isPluginName(name)) return bad(`names "${name}", which can't be a plugin's name`)
      if (name === manifest.name) return bad('names the plugin itself')
      const version = typeof wanted === 'string' ? wanted.trim().replace(/^>=\s*/, '') : null
      if (version === null || (version !== '*' && !isVersion(version))) {
        return bad(`should give "${name}" either "*" or the oldest version that will do, like "1.2.0", not ${JSON.stringify(wanted)}`)
      }
      if (!found.has(name)) found.set(name, { name, minVersion: version === '*' ? null : version, optional })
    }
  }
  return { dependencies: [...found.values()], problem: null }
}

type ManifestOf = (name: string) => PluginManifest | undefined

const namesOf = (manifest: PluginManifest | undefined) => (manifest ? declaredDependencies(manifest).dependencies.map((d) => d.name) : [])

/**
 * The circle `start` is part of, as ["a", "b", "a"], or null. Optional dependencies
 * count too: each side would restart the other forever.
 */
export function findCycle(start: string, manifestOf: ManifestOf): string[] | null {
  const seen = new Set<string>()
  function walk(name: string, path: string[]): string[] | null {
    for (const next of namesOf(manifestOf(name))) {
      if (next === start) return [...path, start]
      if (seen.has(next)) continue
      seen.add(next)
      const found = walk(next, [...path, next])
      if (found) return found
    }
    return null
  }
  return walk(start, [start])
}

/** `names` in the order to start them: each after the ones it depends on, otherwise as given. */
export function loadOrder(names: string[], manifestOf: ManifestOf): string[] {
  const wanted = new Set(names)
  const seen = new Set<string>()
  const order: string[] = []
  function visit(name: string) {
    if (seen.has(name)) return
    seen.add(name) // before the dependencies, so a circle ends here
    for (const next of namesOf(manifestOf(name))) if (wanted.has(next)) visit(next)
    order.push(name)
  }
  names.forEach(visit)
  return order
}
