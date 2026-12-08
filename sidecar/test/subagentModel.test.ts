import { describe, expect, test } from 'bun:test'
import { subagentModelFor, subagentPrompt } from '../../shared/subagentModel'

describe("sub-agents' model", () => {
  test('is left to Claude on auto, and filled in otherwise', () => {
    expect(subagentModelFor('auto', 'opus')).toBeNull()
    expect(subagentModelFor('haiku', 'opus')).toBe('haiku')
    expect(subagentModelFor('chat', 'claude-sonnet-5-5')).toBe('sonnet')
    expect(subagentModelFor('chat', undefined)).toBeNull()
  })

  test('Claude is told the rules only when the choice is its own', () => {
    expect(subagentPrompt('auto')).toContain('what a mistake would cost')
    expect(subagentPrompt('sonnet')).toContain('set `model` to "sonnet"')
    expect(subagentPrompt('chat', 'claude-opus-5-5')).toContain('set `model` to "opus"')
    expect(subagentPrompt('chat')).toContain('leave `model` out')
  })
})
