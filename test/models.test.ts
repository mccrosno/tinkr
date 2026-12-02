import { describe, expect, test } from 'bun:test'
import type { ModelOption } from '../src/agent/types'
import { groupModels, isModelId, matchModel, modelLabel, parseModelId, pickedModel, turnModelName, versionName } from '../src/chat/models'
import { withPinnedModels } from '../sidecar/src/pinnedModels'

// What Claude Code listed on 2026-12-02, with the pinned versions added as the sidecar does.
const alias = (value: string, resolvedModel: string, displayName: string): ModelOption => ({
  value,
  resolvedModel,
  displayName,
  description: '',
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  supportsAutoMode: true,
})
const MODELS = withPinnedModels([
  alias('default', 'claude-opus-5-5', 'Default (recommended)'),
  alias('opus', 'claude-opus-5-5', 'Opus'),
  alias('claude-fable-5-2[1m]', 'claude-fable-5-2', 'Fable'),
  alias('sonnet', 'claude-sonnet-5-5', 'Sonnet'),
  alias('haiku', 'claude-haiku-5-5', 'Haiku'),
])
const byValue = (value: string) => MODELS.find((m) => m.value === value)!
const matched = (text: string) => matchModel(MODELS, text).found?.value ?? null

describe('model ids', () => {
  test('are read into a family and a version', () => {
    expect(parseModelId('claude-opus-4-8')).toEqual({ family: 'Opus', version: '4.8' })
    expect(versionName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
    expect(versionName('claude-fable-5-2[1m]')).toBe('Fable 5.2')
    expect(versionName('claude-sonnet-5')).toBe('Sonnet 5')
    expect(versionName('opus')).toBeNull()
  })

  test('anything starting claude- with a number counts as a typed id', () => {
    expect(isModelId('claude-opus-4-1')).toBe(true)
    expect(isModelId('claude-3-5-haiku-20241022')).toBe(true)
    expect(isModelId('claude-opus')).toBe(false)
    expect(isModelId('opus')).toBe(false)
  })
})

describe('pinned versions', () => {
  test('follow the list, without repeating what an alias already means', () => {
    const pinned = MODELS.filter((m) => m.pinned).map((m) => m.value)
    expect(pinned).toContain('claude-opus-4-8')
    expect(pinned).toContain('claude-haiku-4-5')
    for (const current of ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5']) expect(pinned).not.toContain(current)
  })

  test('show up once an alias moves to a newer model', () => {
    const list = withPinnedModels([alias('opus', 'claude-opus-6', 'Opus')])
    expect(list.map((m) => m.value)).toContain('claude-opus-5-5')
  })

  test('are only added for the families on offer', () => {
    const list = withPinnedModels([alias('haiku', 'claude-haiku-5-5', 'Haiku')])
    expect(list.map((m) => m.value)).toEqual(['haiku', 'claude-haiku-4-5'])
    expect(withPinnedModels([])).toEqual([])
  })

  test('carry their own effort levels', () => {
    expect(byValue('claude-haiku-4-5').efforts).toEqual([])
    expect(byValue('claude-opus-4-6').efforts).not.toContain('xhigh')
  })
})

describe('choices', () => {
  test('are named by version, and an alias says it is the latest', () => {
    expect(modelLabel(byValue('default'))).toBe('Default (recommended)')
    expect(modelLabel(byValue('opus'))).toBe('Opus 5.5 (latest)')
    expect(modelLabel(byValue('claude-fable-5-2[1m]'))).toBe('Fable 5.2 (latest)')
    expect(modelLabel(byValue('claude-opus-4-8'))).toBe('Opus 4.8')
    expect(modelLabel(alias('sonnet[1m]', 'claude-sonnet-5-5', 'Sonnet (1M context)'))).toBe('Sonnet 5.5 (1M context) (latest)')
  })

  test('are grouped by family, the alias first, and Default stands alone', () => {
    const groups = groupModels(MODELS)
    expect(groups.map((g) => g.family)).toEqual([null, 'Opus', 'Fable', 'Sonnet', 'Haiku'])
    expect(groups[1]!.models.slice(0, 3).map((m) => m.value)).toEqual(['opus', 'claude-opus-5', 'claude-opus-4-8'])
  })

  test("name a turn's model by its version", () => {
    expect(turnModelName(MODELS, 'claude-opus-5-5')).toBe('Opus 5.5')
    expect(turnModelName(MODELS, 'claude-opus-4-1-20250805')).toBe('Opus 4.1')
    expect(turnModelName(MODELS, 'something-else')).toBe('something-else')
  })
})

describe('the saved pick', () => {
  test('keeps a typed model id instead of falling back to the default', () => {
    expect(pickedModel(MODELS, 'claude-opus-4-1')).toMatchObject({ value: 'claude-opus-4-1', displayName: 'Opus 4.1', efforts: [] })
    expect(pickedModel([], 'claude-opus-4-1')?.value).toBe('claude-opus-4-1')
  })

  test('takes what it can do from the same model under another name', () => {
    expect(pickedModel(MODELS, 'claude-opus-5-5')).toMatchObject({ value: 'claude-opus-5-5', efforts: byValue('opus').efforts, supportsAutoMode: true })
  })

  test('falls back to the default for a name that is gone', () => {
    expect(pickedModel(MODELS, 'retired-model')?.value).toBe('default')
  })
})

describe('/model <text>', () => {
  test('takes an alias, a version name or a listed id', () => {
    expect(matched('opus')).toBe('opus')
    expect(matched('Opus 4.8')).toBe('claude-opus-4-8')
    expect(matched('opus 5')).toBe('claude-opus-5')
    expect(matched('Opus 5.5 (latest)')).toBe('opus')
    expect(matched('opus 5.5')).toBe('opus')
    expect(matched('claude-sonnet-4-6')).toBe('claude-sonnet-4-6')
    expect(matched('4.7')).toBe('claude-opus-4-7')
  })

  test('takes any claude- id, listed or not', () => {
    expect(matched('claude-opus-4-1')).toBe('claude-opus-4-1')
    expect(matched('claude-opus-5-5')).toBe('claude-opus-5-5') // pinned to it, not the alias
  })

  test('a part of a name means the alias, unless it fits more than one family', () => {
    expect(matched('son')).toBe('sonnet')
    expect(matchModel(MODELS, '5')).toEqual({ found: null, ambiguous: true })
    expect(matchModel(MODELS, 'zzz')).toEqual({ found: null, ambiguous: false })
  })
})
