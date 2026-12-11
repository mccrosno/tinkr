import { describe, expect, test } from 'bun:test'
import { ContextUsage } from '../src/contextUsage'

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
