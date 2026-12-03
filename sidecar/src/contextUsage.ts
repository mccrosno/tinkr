// How full the chat's context window is, for the message box.
//
// Each of Claude's messages says how many tokens were in its context (what it read, from the
// cache or not, plus what it wrote), and the turn's `result` message says how big each
// model's window is. Sub-agents have windows of their own, so their messages don't count.
//
// Pure: it only looks at messages, so it is unit-tested without running Claude.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

export class ContextUsage {
  private last: { model: string; tokens: number } | null = null
  private windows: Record<string, number> = {}
  /** The chat was compacted and no message has said how big it is now. */
  private compacted = false

  take(m: SDKMessage) {
    if (m.type === 'assistant' && m.parent_tool_use_id === null) {
      const u = m.message.usage
      // Claude Code writes some messages itself (errors, say): they report no tokens.
      const tokens = u ? u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + u.output_tokens : 0
      if (tokens > 0) {
        this.last = { model: m.message.model, tokens }
        this.compacted = false
      }
    } else if (m.type === 'system' && m.subtype === 'compact_boundary') {
      this.last = null
      this.compacted = true
    } else if (m.type === 'result') {
      for (const [model, usage] of Object.entries(m.modelUsage ?? {})) this.windows[model] = usage.contextWindow
    }
  }

  /**
   * The share of the window in use, 0 to 100. Null means what was known is out of date (a
   * compaction), and undefined that this turn said nothing about it.
   */
  get percent(): number | null | undefined {
    if (!this.last) return this.compacted ? null : undefined
    const { model, tokens } = this.last
    // The window can be listed under a longer name than the message gives (a "[1m]" suffix).
    const window = this.windows[model] ?? Object.entries(this.windows).find(([name]) => name.startsWith(`${model}[`))?.[1]
    return window ? Math.min(100, Math.round((tokens / window) * 100)) : undefined
  }
}
