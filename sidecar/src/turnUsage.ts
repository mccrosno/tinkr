// What one turn used: tokens and estimated cost, for `api.usage.chat`.
//
// The SDK's result message has three figures (see its types):
//   - `usage` covers that round of Claude's own loop only, not sub-agents or compaction.
//     A turn with background work has several rounds, so they are added up.
//   - `modelUsage` and `total_cost_usd` are running totals, and a resumed chat carries on
//     from the total Claude Code saved in its transcript (a "cost-state" line). So a
//     turn's own cost is the total less what the chat had cost before it.
// `modelUsage` is left alone: nothing says what its totals were before the turn.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { TokenCount } from '../../shared/protocol'
import { readTranscriptText } from './history'

export class TurnUsage {
  private before = 0
  private total: number | undefined
  private tokens: TokenCount = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

  /** What the chat had cost before this turn. */
  startFrom(cost: number) {
    this.before = cost
  }

  take(m: SDKMessage) {
    if (m.type !== 'result') return
    this.total = m.total_cost_usd
    const u = m.usage
    if (!u) return
    this.tokens.input += u.input_tokens ?? 0
    this.tokens.output += u.output_tokens ?? 0
    this.tokens.cacheRead += u.cache_read_input_tokens ?? 0
    this.tokens.cacheWrite += u.cache_creation_input_tokens ?? 0
  }

  /** The fields of `turnFinished`; a figure the turn gave nothing for is left out. */
  report(): { turnCostUsd?: number; tokens?: TokenCount } {
    const counted = Object.values(this.tokens).some((n) => n > 0)
    // A total below where it started wasn't carried on from there.
    const cost = this.total === undefined ? undefined : this.total >= this.before ? this.total - this.before : this.total
    return { ...(cost === undefined ? {} : { turnCostUsd: cost }), ...(counted ? { tokens: { ...this.tokens } } : {}) }
  }
}

/** The total in the last "cost-state" line of a transcript; 0 if it has none. */
export function costInTranscript(text: string): number {
  const at = text.lastIndexOf('{"type":"cost-state"')
  if (at < 0) return 0
  const end = text.indexOf('\n', at)
  try {
    const total = (JSON.parse(text.slice(at, end < 0 ? undefined : end)) as { totalCostUSD?: unknown }).totalCostUSD
    return typeof total === 'number' && total > 0 ? total : 0
  } catch {
    return 0
  }
}

export const savedCost = async (sessionId: string) => costInTranscript((await readTranscriptText(sessionId).catch(() => null)) ?? '')
