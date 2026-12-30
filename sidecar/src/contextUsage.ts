// How full the chat's context window is, for the message box.
//
// Each of Claude's messages says how many tokens were in its context (what it read, from the
// cache or not, plus what it wrote), and the turn's `result` message says how big each
// model's window is. Sub-agents have windows of their own, so their messages don't count.
//
// A message's `usage` comes before Claude has finished writing it, so what it wrote is taken
// from the stream's `message_delta`, which has the final figure.
//
// Pure: it only looks at messages, so it is unit-tested without running Claude.

import type { SDKControlGetContextUsageResponse, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ContextBreakdown, ContextFigures } from '../../shared/protocol'

export class ContextUsage {
  /** `model` is null when only a compaction has spoken: its size is measured against the window we know. */
  private last: { model: string | null; tokens: number; parts: { input: number; cacheRead: number; cacheWrite: number; output: number } | null } | null = null
  /** The chat was compacted and no message has said how big it is now. */
  private compacted = false

  /** The Autocompact size, when the user set one: the chat is full there, not at the model's window. */
  constructor(
    private readonly autoCompactWindow?: number,
    /** Window sizes seen so far; shared between turns so a later one knows them from the start. */
    private readonly windows: Record<string, number> = {},
  ) {}

  take(m: SDKMessage) {
    if (m.type === 'assistant' && m.parent_tool_use_id === null) {
      const u = m.message.usage
      // Claude Code writes some messages itself (errors, say): they report no tokens.
      const parts = u ? { input: u.input_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, output: u.output_tokens } : null
      const tokens = parts ? parts.input + parts.cacheRead + parts.cacheWrite + parts.output : 0
      if (tokens > 0) {
        this.last = { model: m.message.model, tokens, parts }
        this.compacted = false
      }
    } else if (m.type === 'stream_event' && m.parent_tool_use_id === null && m.event.type === 'message_delta') {
      const output = m.event.usage?.output_tokens
      if (this.last?.parts && output !== undefined) {
        this.last.tokens += output - this.last.parts.output
        this.last.parts.output = output
      }
    } else if (m.type === 'system' && m.subtype === 'compact_boundary') {
      // Claude Code says how big the chat is after compacting, so the ring can show it at once.
      // Older versions don't: then the figure is unknown until Claude reads the chat again.
      const after = m.compact_metadata?.post_tokens
      if (after && after > 0) {
        this.last = { model: this.last?.model ?? null, tokens: after, parts: null }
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

  /** The latest message's figures; null or undefined as for `percent`. */
  get figures(): ContextFigures | null | undefined {
    if (!this.last) return this.compacted ? null : undefined
    const { model, tokens, parts } = this.last
    return { tokens, input: parts?.input ?? null, cacheRead: parts?.cacheRead ?? null, cacheWrite: parts?.cacheWrite ?? null, output: parts?.output ?? null, model, window: this.windowOf(model) ?? null }
  }

  private windowOf(model: string | null): number | undefined {
    if (!model) return Object.values(this.windows)[0]
    // The window can be listed under a longer name than the message gives (a "[1m]" suffix),
    // or a shorter one (without the date in "claude-haiku-4-5-20251001").
    const undated = model.replace(/-\d{8}$/, '')
    return this.windows[model] ?? Object.entries(this.windows).find(([name]) => name.startsWith(`${model}[`))?.[1] ?? this.windows[undated]
  }

  /**
   * The share of the room in use, 0 to 100. Null means what was known is out of date (a
   * compaction), and undefined that this turn said nothing about it.
   */
  get percent(): number | null | undefined {
    if (!this.last) return this.compacted ? null : undefined
    const { model, tokens } = this.last
    const window = this.windowOf(model)
    if (!window) return undefined
    const room = Math.min(window, this.autoCompactWindow || window)
    return Math.min(100, Math.round((tokens / room) * 100))
  }
}

/** Claude Code's `/context` answer in the protocol's shape, without what only its terminal grid needs. */
export function toBreakdown(r: SDKControlGetContextUsageResponse): ContextBreakdown {
  const b = r.messageBreakdown
  return {
    total: r.totalTokens,
    max: r.maxTokens,
    window: r.rawMaxTokens,
    autoCompactAt: r.isAutoCompactEnabled ? (r.autoCompactThreshold ?? null) : null,
    model: r.model,
    categories: r.categories.map((c) => ({ id: c.id ?? null, name: c.name, tokens: c.tokens, kind: c.kind })),
    memoryFiles: (r.memoryFiles ?? []).map((f) => ({ path: f.path, type: f.type, tokens: f.tokens })),
    mcpTools: (r.mcpTools ?? []).map((t) => ({ name: t.name, server: t.serverName, tokens: t.tokens, loaded: t.isLoaded !== false })),
    skills: (r.skills?.skillFrontmatter ?? []).map((s) => ({ name: s.name, source: s.source, tokens: s.tokens })),
    agents: (r.agents ?? []).map((a) => ({ name: a.agentType, source: a.source, tokens: a.tokens })),
    messages: b
      ? {
          toolCalls: b.toolCallTokens,
          toolResults: b.toolResultTokens,
          attachments: b.attachmentTokens,
          assistant: b.assistantMessageTokens,
          user: b.userMessageTokens,
          tools: b.toolCallsByType.map((t) => ({ name: t.name, callTokens: t.callTokens, resultTokens: t.resultTokens })),
        }
      : null,
  }
}
