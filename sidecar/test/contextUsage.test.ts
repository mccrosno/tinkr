import { describe, expect, test } from 'bun:test'
import { ContextUsage, toBreakdown } from '../src/contextUsage'

const reply = (tokens: number, model = 'claude-x', parent: string | null = null) =>
  ({
    type: 'assistant',
    parent_tool_use_id: parent,
    message: { model, content: [], usage: { input_tokens: 10, cache_read_input_tokens: tokens - 20, cache_creation_input_tokens: 5, output_tokens: 5 } },
  }) as any
const result = (windows: Record<string, number>) =>
  ({ type: 'result', modelUsage: Object.fromEntries(Object.entries(windows).map(([m, contextWindow]) => [m, { contextWindow }])) }) as any

const percentAfter = (...messages: any[]) => {
  const usage = new ContextUsage()
  for (const m of messages) usage.take(m)
  return usage.percent
}

describe('context usage', () => {
  test("is the latest message's tokens against its model's window", () => {
    expect(percentAfter(reply(20_000), reply(36_000), result({ 'claude-x': 200_000, other: 1000 }))).toBe(18)
  })

  test("a sub-agent's messages don't count", () => {
    expect(percentAfter(reply(20_000), reply(150_000, 'claude-x', 'tool-1'), result({ 'claude-x': 200_000 }))).toBe(10)
  })

  test('measures against the autocompact size when one is set', () => {
    const percentWith = (size: number) => {
      const usage = new ContextUsage(size)
      for (const m of [reply(150_000), result({ 'claude-x[1m]': 1_000_000 })]) usage.take(m)
      return usage.percent
    }
    expect(percentWith(200_000)).toBe(75)
    // A size above the model's window changes nothing, and past the size it is simply full.
    expect(percentWith(2_000_000)).toBe(15)
    expect(percentWith(100_000)).toBe(100)
  })

  test('finds a window listed with a suffix', () => {
    expect(percentAfter(reply(100_000), result({ 'claude-x[1m]': 1_000_000 }))).toBe(10)
  })

  test('finds a window listed without the date', () => {
    expect(percentAfter(reply(20_000, 'claude-x-20251001'), result({ 'claude-x': 200_000 }))).toBe(10)
  })

  test('says nothing without a message or without a window', () => {
    expect(percentAfter(result({ 'claude-x': 200_000 }))).toBeUndefined()
    expect(percentAfter(reply(20_000), result({ other: 200_000 }))).toBeUndefined()
  })

  test('a compaction makes the old figure unknown until Claude reads the chat again', () => {
    const compact = { type: 'system', subtype: 'compact_boundary' } as any
    expect(percentAfter(reply(150_000), compact, result({ 'claude-x': 200_000 }))).toBeNull()
    expect(percentAfter(reply(150_000), compact, reply(40_000), result({ 'claude-x': 200_000 }))).toBe(20)
  })

  test('a compaction that reports its new size shows it at once, even in a turn with no reply', () => {
    const compact = { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'manual', pre_tokens: 150_000, post_tokens: 30_000 } } as any
    expect(percentAfter(reply(150_000), compact, result({ 'claude-x': 200_000 }))).toBe(15)
    expect(percentAfter(compact, result({ 'claude-x': 200_000 }))).toBe(15)
  })
})

describe('exact figures', () => {
  const delta = (output_tokens: number, parent: string | null = null) => ({ type: 'stream_event', parent_tool_use_id: parent, event: { type: 'message_delta', usage: { output_tokens } } }) as any

  test("take what Claude wrote from the stream's final count, not a sub-agent's", () => {
    const usage = new ContextUsage()
    for (const m of [reply(20_000), delta(143), delta(999, 'tool-1')]) usage.take(m)
    expect(usage.figures).toEqual({ tokens: 20_138, input: 10, cacheRead: 19_980, cacheWrite: 5, output: 143, model: 'claude-x', window: null })
    expect(usage.tokens).toBe(20_138)
  })

  test('know the window from an earlier turn', () => {
    const windows = {}
    new ContextUsage(undefined, windows).take(result({ 'claude-x': 200_000 }))
    const next = new ContextUsage(undefined, windows)
    next.take(reply(20_000))
    expect(next.figures?.window).toBe(200_000)
  })

  test('have only a total after a compaction', () => {
    const usage = new ContextUsage()
    usage.take({ type: 'system', subtype: 'compact_boundary', compact_metadata: { post_tokens: 30_000 } } as any)
    expect(usage.figures).toMatchObject({ tokens: 30_000, input: null, output: null })
  })

  test('the breakdown keeps what /context counts', () => {
    const got = toBreakdown({
      totalTokens: 100, maxTokens: 200, rawMaxTokens: 300, isAutoCompactEnabled: false, autoCompactThreshold: 150, model: 'claude-x',
      categories: [{ name: 'Messages', tokens: 100, color: 'x', kind: 'used' }],
      memoryFiles: [], mcpTools: [{ name: 't', serverName: 's', tokens: 1 }], agents: [{ agentType: 'a', source: 'user', tokens: 2 }], gridRows: [], percentage: 50,
    } as any)
    expect(got).toMatchObject({ total: 100, max: 200, window: 300, autoCompactAt: null, messages: null, skills: [] })
    expect(got.categories).toEqual([{ id: null, name: 'Messages', tokens: 100, kind: 'used' }])
    expect(got.mcpTools).toEqual([{ name: 't', server: 's', tokens: 1, loaded: true }])
    expect(got.agents).toEqual([{ name: 'a', source: 'user', tokens: 2 }])
  })
})
