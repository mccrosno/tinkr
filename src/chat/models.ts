// Names, families and lookup for the model choices. The list comes from the sidecar:
// Claude Code's own entries (aliases such as "opus", meaning that family's current model)
// and the specific versions Tinkr adds (`pinned`). The user can also type any model id
// into /model. Pure, tested in test/models.test.ts.

import type { EffortLevel, ModelOption } from '../agent/types'

export const EFFORT_LABELS: Record<EffortLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

/** "claude-opus-4-8", optionally dated and/or "[1m]". Older "claude-3-5-..." ids don't match. */
const ID = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/

export function parseModelId(id: string): { family: string; version: string } | null {
  const match = ID.exec(id)
  if (!match) return null
  const [, family = '', major = '', minor] = match
  return { family: family.charAt(0).toUpperCase() + family.slice(1), version: minor ? `${major}.${minor}` : major }
}

/** "claude-opus-4-8" -> "Opus 4.8"; null for anything that isn't a versioned id. */
export function versionName(id: string): string | null {
  const parsed = parseModelId(id)
  return parsed ? `${parsed.family} ${parsed.version}` : null
}

/** A full model id typed by hand, as opposed to an alias or part of a name. */
export const isModelId = (text: string) => /^claude-\S*\d\S*$/.test(text)

const withoutContext = (id: string) => id.replace(/\[1m\]$/, '')
const familyOf = (m: ModelOption) => (m.value === 'default' ? null : (parseModelId(m.resolvedModel ?? m.value)?.family ?? null))

/** What a choice is called: "Opus 5.5 (latest)" for an alias, "Opus 4.8" for a version. */
export function modelLabel(m: ModelOption): string {
  if (m.value === 'default' || m.pinned) return m.displayName
  const name = versionName(m.resolvedModel ?? m.value)
  if (!name) return m.displayName
  // Claude Code can offer the same version twice, one of them with the long context.
  return `${name}${m.displayName.includes('1M') ? ' (1M context)' : ''} (latest)`
}

/** The name of the model a turn ran on, from the id it reported. */
export function turnModelName(models: ModelOption[], id: string): string {
  return versionName(id) ?? models.find((m) => m.value === id)?.displayName ?? id
}

/**
 * The choice for a saved pick. A typed model id that isn't listed is kept as it is (if
 * the account can't use it, Claude Code's error says so); any other pick that is no
 * longer offered becomes the default.
 */
export function pickedModel(models: ModelOption[], value: string): ModelOption | null {
  const listed = models.find((m) => m.value === value)
  if (listed) return listed
  if (!isModelId(value)) return models.find((m) => m.value === 'default') ?? null
  // The same model under another spelling tells which effort levels and modes it has.
  const same = models.find((m) => m.value !== 'default' && withoutContext(m.resolvedModel ?? m.value) === withoutContext(value))
  return {
    value,
    resolvedModel: value,
    displayName: versionName(value) ?? value,
    description: value,
    efforts: same?.efforts ?? [],
    supportsAutoMode: same?.supportsAutoMode,
    pinned: true,
  }
}

export interface ModelGroup {
  /** "Opus"; null for a choice that stands alone (Default, or one with no known family). */
  family: string | null
  /** The alias first, then versions newest first (the order the sidecar sends). */
  models: ModelOption[]
}

/** The list by family, in the order Claude Code first names each one. */
export function groupModels(models: ModelOption[]): ModelGroup[] {
  const groups: ModelGroup[] = []
  for (const m of models) {
    const family = familyOf(m)
    const group = family ? groups.find((g) => g.family === family) : undefined
    if (group) group.models.push(m)
    else groups.push({ family, models: [m] })
  }
  for (const g of groups) g.models.sort((a, b) => Number(!!a.pinned) - Number(!!b.pinned)) // stable
  return groups
}

/**
 * The choices for a model picker, in two steps: a family, then one of its versions.
 * "Default", and a family with a single choice, are picked directly.
 */
export function modelPickerOptions(models: ModelOption[], picked: ModelOption | null) {
  const listed = !picked || models.some((m) => m.value === picked.value)
  const option = (m: ModelOption) => ({ value: m.value, label: modelLabel(m), description: m.description })
  return groupModels(listed ? models : [...models, picked]).map(({ family, models }) =>
    family && models.length > 1 ? { value: family, label: family, children: models.map(option) } : option(models[0]!),
  )
}

export type ModelMatch = { found: ModelOption } | { found: null; ambiguous: boolean }

/**
 * What `/model <text>` means: a choice by value or name, else a full model id, else the
 * one choice containing the text. "son" means the Sonnet alias although older Sonnets
 * contain it too.
 */
export function matchModel(models: ModelOption[], text: string): ModelMatch {
  const wanted = text.trim().toLowerCase()
  const names = (m: ModelOption) => [m.value, m.displayName, modelLabel(m)].map((n) => n.toLowerCase())
  const exact = models.find((m) => names(m).includes(wanted))
  if (exact) return { found: exact }
  if (isModelId(wanted)) return { found: pickedModel(models, wanted)! } // never null for an id
  const partial = models.filter((m) => names(m).some((n) => n.includes(wanted)))
  if (partial.length <= 1) return partial[0] ? { found: partial[0] } : { found: null, ambiguous: false }
  const aliases = partial.filter((m) => !m.pinned)
  const [alias] = aliases
  if (aliases.length === 1 && alias && partial.every((m) => familyOf(m) === familyOf(alias))) return { found: alias }
  return { found: null, ambiguous: true }
}
