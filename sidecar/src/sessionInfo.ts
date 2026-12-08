// Things the app asks the CLI about outside a chat turn: which slash commands exist, what
// `/usage` would show, and quick side questions (`/btw`). Each starts a short-lived CLI
// process, like `readAccount` does, and stops it when it has the answer.

import { query, type SDKControlGetUsageResponse, type SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { McpServerInfo, SlashCommandInfo, UsageReport } from '../../shared/protocol'
import { baseOptions, chatFolder } from './agent'
import { anyPending, toMcpList } from './mcpStatus'
import { latestRateLimits, type RateLimitReading } from './rateLimits'

/** A prompt stream that never yields: the CLI starts and initializes, but no message is sent. */
const idleInput = () =>
  (async function* () {
    await new Promise<never>(() => {})
  })()

/** Run `ask` against a CLI that is started only for it, and stop the CLI afterwards. */
async function withIdleCli<T>(cliPath: string, cwd: string | undefined, ask: (q: ReturnType<typeof query>) => Promise<T>): Promise<T> {
  const abortController = new AbortController()
  // The user's, the project's and the local settings are read, as in a chat: that is where skills come from.
  const q = query({ prompt: idleInput(), options: { ...baseOptions(cliPath, chatFolder(cwd)), settingSources: ['user', 'project', 'local'], abortController } })
  try {
    return await ask(q)
  } finally {
    abortController.abort()
  }
}

export function toCommandInfo(c: SlashCommand): SlashCommandInfo {
  return { name: c.name, description: c.description, argumentHint: c.argumentHint ?? '', aliases: c.aliases ?? [] }
}

/** The slash commands usable in a chat in `cwd`, sorted by name. */
export function readCommands(cliPath: string, cwd?: string): Promise<SlashCommandInfo[]> {
  return withIdleCli(cliPath, cwd, async (q) => (await q.supportedCommands()).map(toCommandInfo).sort((a, b) => a.name.localeCompare(b.name)))
}

const WINDOW_LABELS: Record<string, string> = {
  five_hour: 'Current session (5 hours)',
  seven_day: 'Current week',
  seven_day_opus: 'Current week (Opus)',
  seven_day_sonnet: 'Current week (Sonnet)',
  seven_day_oauth_apps: 'Current week (apps)',
}

/**
 * The CLI's usage answer in the protocol's shape: just the limits, as percentages. If the
 * answer has no windows, they come from `seen` (the last chat turn's rate limit event).
 */
export function toUsageReport(r: SDKControlGetUsageResponse, seen: RateLimitReading | null = null): UsageReport {
  let windows: UsageReport['windows'] = []
  const limits = r.rate_limits
  if (limits) {
    for (const [key, label] of Object.entries(WINDOW_LABELS)) {
      const w = (limits as Record<string, { utilization: number | null; resets_at: string | null } | null | undefined>)[key]
      if (w) windows.push({ label, used: w.utilization, resetsAt: w.resets_at })
    }
    for (const w of limits.model_scoped ?? []) windows.push({ label: `Current week (${w.display_name})`, used: w.utilization, resetsAt: w.resets_at })
  }
  let asOf: string | undefined
  if (!windows.length && seen) {
    windows = Object.entries(WINDOW_LABELS).flatMap(([key, label]) => {
      const w = seen.windows[key]
      return w ? [{ label, ...w }] : []
    })
    if (windows.length) asOf = seen.asOf
  }
  const extra = limits?.extra_usage
  return {
    plan: r.subscription_type,
    // An event with windows shows there are limits, whatever the usage answer says.
    limitsAvailable: r.rate_limits_available || asOf !== undefined,
    windows,
    ...(asOf ? { asOf } : {}),
    ...(extra?.is_enabled ? { extra: { used: extra.used_credits, limit: extra.monthly_limit, ...(extra.currency ? { currency: extra.currency } : {}) } } : {}),
  }
}

/**
 * How the MCP servers a chat in `cwd` would get are doing. Servers connect after the CLI
 * starts, so it asks again each second while any is still connecting, up to `waitMs`.
 */
export function readMcpStatus(cliPath: string, cwd?: string, waitMs = 10_000): Promise<McpServerInfo[]> {
  return withIdleCli(cliPath, cwd, async (q) => {
    const until = Date.now() + waitMs
    for (;;) {
      const list = toMcpList(await q.mcpServerStatus())
      if (!anyPending(list) || Date.now() >= until) return list
      await new Promise((r) => setTimeout(r, 1000))
    }
  })
}

export function readUsage(cliPath: string, cwd?: string): Promise<UsageReport> {
  // `skipBehaviors`: the scan of local transcripts that fills "what's using your limits" isn't shown.
  return withIdleCli(cliPath, cwd, async (q) => {
    const answer = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })
    // Read after the answer, so an event that arrived while the CLI started counts.
    return toUsageReport(answer, latestRateLimits())
  })
}

const SIDE_PROMPT = `The user is asking a quick side question while the main conversation carries on. Answer it briefly from what you already know of the conversation. You have no tools here, so don't offer to look things up or change anything.`

/**
 * Answer a question about a chat without touching it: the question goes to a copy of the
 * chat (`forkSession`, never saved), with no tools and one round only. Without a chat yet
 * it's just a question.
 */
export async function askSideQuestion(cliPath: string, input: { text: string; sessionId: string | null; cwd?: string; model?: string }): Promise<string> {
  const abortController = new AbortController()
  const q = query({
    prompt: input.text,
    options: {
      ...baseOptions(cliPath, chatFolder(input.cwd)),
      abortController,
      maxTurns: 1,
      persistSession: false,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: SIDE_PROMPT },
      ...(input.model && input.model !== 'default' ? { model: input.model } : {}),
      ...(input.sessionId ? { resume: input.sessionId, forkSession: true } : {}),
    },
  })
  let text = ''
  try {
    for await (const m of q) {
      if (m.type === 'assistant' && m.parent_tool_use_id === null) {
        for (const block of m.message.content) if (block.type === 'text') text += block.text
      } else if (m.type === 'result') {
        if (m.subtype !== 'success' || m.is_error) throw new Error(m.subtype === 'success' ? m.result : m.errors.join('\n') || m.subtype)
        break
      }
    }
  } finally {
    abortController.abort()
  }
  return text.trim() || 'Claude had nothing to add.'
}
