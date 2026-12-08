import { describe, expect, test } from 'bun:test'
import { chatsToStart } from '../shared/startChat'
import { tierModel } from '../src/chat/startForm'
import type { ModelOption } from '../src/agent/types'

const model = (value: string, resolvedModel: string, pinned = false) => ({ value, resolvedModel, displayName: value, description: '', efforts: [], pinned }) as ModelOption
const claude = [model('default', 'claude-opus-5-5'), model('claude-haiku-4-5', 'claude-haiku-4-5', true), model('haiku', 'claude-haiku-5-5'), model('sonnet', 'claude-sonnet-5-5'), model('opus', 'claude-opus-5-5')]

describe('tierModel', () => {
  test("is the family's current model, never an older version", () => {
    expect(['low', 'mid', 'high'].map((t) => tierModel('claude', claude, t as 'low', {}))).toEqual(['haiku', 'sonnet', 'opus'])
  })

  test('is nothing without a tier, or for another agent with no model named', () => {
    expect(tierModel('claude', claude, undefined, {})).toBeNull()
    expect(tierModel('codex', [model('mini', 'mini')], 'low', {})).toBeNull()
    expect(tierModel('codex', [model('mini', 'mini')], 'low', { codex: { low: 'mini' } })).toBe('mini')
  })
})

describe('chatsToStart', () => {
  test('drops what has no prompt, caps the count and ignores unknown tiers', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ title: `${i}`, prompt: 'p', tier: 'huge' }))
    expect(chatsToStart([{ title: 'none' }, ...many])).toHaveLength(4)
    expect(chatsToStart(many)[0]).toEqual({ title: '0', prompt: 'p' })
    expect(chatsToStart('nope')).toEqual([])
  })
})
