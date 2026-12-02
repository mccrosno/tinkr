// Specific model versions, to pick besides Claude Code's own list.
//
// `supportedModels()` mostly returns aliases ("opus", "sonnet"), each meaning that
// family's current model, and nothing lists the earlier ones (the SDK has a list inside
// its minified code but doesn't export it). So this one is kept by hand.
//
// When a model is released, add it at the top of its family. The current versions belong
// here too: they are left out while an alias means them, and show up by themselves once
// the alias moves on. When a model is retired, delete it. `efforts` is what the model
// accepts (empty: no effort setting).

import type { EffortLevel, ModelOption } from '../../shared/protocol'

const ALL: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']
const NO_XHIGH: EffortLevel[] = ['low', 'medium', 'high', 'max']

interface Pinned {
  id: string
  name: string
  efforts: EffortLevel[]
}

/** Newest first within each family. Last checked 2026-12-02. */
export const PINNED_MODELS: Pinned[] = [
  { id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: ALL },
  { id: 'claude-opus-5', name: 'Opus 5', efforts: ALL },
  { id: 'claude-opus-4-8', name: 'Opus 4.8', efforts: ALL },
  { id: 'claude-opus-4-7', name: 'Opus 4.7', efforts: ALL },
  { id: 'claude-opus-4-6', name: 'Opus 4.6', efforts: NO_XHIGH },
  { id: 'claude-opus-4-5', name: 'Opus 4.5', efforts: ['low', 'medium', 'high'] },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', efforts: ALL },
  { id: 'claude-sonnet-5', name: 'Sonnet 5', efforts: ALL },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', efforts: NO_XHIGH },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: ALL },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5', efforts: [] },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', efforts: ALL },
  { id: 'claude-fable-5-1', name: 'Fable 5.1', efforts: ALL },
  { id: 'claude-fable-5', name: 'Fable 5', efforts: ALL },
]

/** "claude-haiku-4-5-20251001[1m]" -> "claude-haiku-4-5": the same model, however it's written. */
const plainId = (id: string) => id.replace(/\[1m\]$/, '').replace(/-\d{8}$/, '')

/** "claude-opus-4-8" -> "opus". */
const familyOf = (id: string) => /^claude-([a-z]+)-/.exec(id)?.[1]

/**
 * Claude Code's list with the pinned versions after it. Only families it offers get any
 * (so the choices still follow the account), and a model it already lists isn't repeated.
 * Whether the account may use an old version isn't known until a message is sent.
 */
export function withPinnedModels(listed: ModelOption[]): ModelOption[] {
  const ids = listed.map((m) => plainId(m.resolvedModel ?? m.value))
  const offered = new Set(ids)
  const families = new Set(ids.map(familyOf))
  const extra = PINNED_MODELS.filter((p) => families.has(familyOf(p.id)) && !offered.has(p.id)).map(
    (p): ModelOption => ({
      value: p.id,
      resolvedModel: p.id,
      displayName: p.name,
      description: p.id,
      efforts: p.efforts,
      // `supportsAutoMode` is left unset: Claude Code decides, and says so if it can't.
      pinned: true,
    }),
  )
  return [...listed, ...extra]
}
