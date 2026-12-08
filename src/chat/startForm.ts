// What the user chose on the card for starting chats, and which model a task's tier means.
// Pure, tested in test/startForm.test.ts.

import type { Tier } from '../../shared/startChat'
import type { AgentId } from '../../shared/agents'
import type { EffortLevel, ModelOption } from '../agent/types'
import { parseModelId } from './models'

export interface StartForm {
  /** List the new chats under the asking one. */
  nest: boolean
  /** Send their replies back to it. */
  report: boolean
  /**
   * Start each in a new git worktree beside the project. Only the user sets it, on the
   * card: the agent's request has no say, so no worktree is made without the card.
   */
  worktree: boolean
  /** Extra instructions for all of them. */
  note: string
  /** The chat whose instructions are showing. */
  tab: number
  /** Per chat; null means "as picked for the task". */
  chats: { note: string; model: string | null; effort: EffortLevel | 'default' | null }[]
}

export const newStartForm = (ask: { nest: boolean; report: boolean; chats: unknown[] }): StartForm => ({
  nest: ask.nest,
  report: ask.report,
  worktree: false,
  note: '',
  tab: 0,
  chats: ask.chats.map(() => ({ note: '', model: null, effort: null })),
})

const CLAUDE_FAMILY: Record<Tier, string> = { low: 'haiku', mid: 'sonnet', high: 'opus' }

/** The models the user named for each tier of the other agents ("chat.tierModels"). */
export type TierModels = Partial<Record<AgentId, Partial<Record<Tier, string>>>>

/** The model for a tier; null if there's none to pick (the asking chat's is used then). */
export function tierModel(agent: AgentId, models: ModelOption[], tier: Tier | undefined, saved: TierModels): string | null {
  if (!tier) return null
  if (agent !== 'claude') {
    const named = saved[agent]?.[tier]
    return named && models.some((m) => m.value === named) ? named : null
  }
  const family = CLAUDE_FAMILY[tier]
  const found = models.find((m) => !m.pinned && m.value !== 'default' && (m.value === family || parseModelId(m.resolvedModel ?? m.value)?.family.toLowerCase() === family))
  return found?.value ?? null
}

/** The prompt with what the user added on the card. */
export function withNotes(prompt: string, ...notes: string[]) {
  const added = notes.map((n) => n.trim()).filter(Boolean)
  return added.length ? `${prompt}\n\nAdditional instructions from the user:\n${added.join('\n\n')}` : prompt
}
