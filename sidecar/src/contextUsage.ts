// How full the chat's context window is, for the message box.
//
// Each of Claude's messages says how many tokens were in its context (what it read, from the
// cache or not, plus what it wrote), and the turn's `result` message says how big each
// model's window is. Sub-agents have windows of their own, so their messages don't count.
//
// Pure: it only looks at messages, so it is unit-tested without running Claude.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

export class ContextUsage {
  /** `model` is null when only a compaction has spoken: its size is measured against the window we know. */
  private last: { model: string | null; tokens: number } | null = null
  private windows: Record<string, number> = {}
  /** The chat was compacted and no message has said how big it is now. */
  private compacted = false

  /** The Autocompact size, when the user set one: the chat is full there, not at the model's window. */
  constructor(private readonly autoCompactWindow?: number) {}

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
      // Claude Code says how big the chat is after compacting, so the ring can show it at once.
      // Older versions don't: then the figure is unknown until Claude reads the chat again.
      const after = m.compact_metadata?.post_tokens
      if (after && after > 0) {
        this.last = { model: this.last?.model ?? null, tokens: after }
        this.compacted = false
      } else {
        this.last = null
        this.compacted = true
      }
    } else if (m.type === 'result') {
      for (const [model, usage] of Object.entries(m.modelUsage ?? {})) this.windows[model] = usage.contextWindow
    }
  }

  /** Tokens in the context at Claude's last message: what each further step reads again. */
  get tokens(): number | undefined {
    return this.last?.tokens
  }

  /**
   * The share of the room in use, 0 to 100. Null means what was known is out of date (a
   * compaction), and undefined that this turn said nothing about it.
   */
  get percent(): number | null | undefined {
    if (!this.last) return this.compacted ? null : undefined
    const { model, tokens } = this.last
    // The window can be listed under a longer name than the message gives (a "[1m]" suffix).
    const window = model
      ? (this.windows[model] ?? Object.entries(this.windows).find(([name]) => name.startsWith(`${model}[`))?.[1])
      : Object.values(this.windows)[0]
    if (!window) return undefined
    const room = Math.min(window, this.autoCompactWindow || window)
    return Math.min(100, Math.round((tokens / room) * 100))
  }
}
