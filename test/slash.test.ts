import { describe, expect, test } from 'bun:test'
import { matchCommands, parseSlash, typedName, type SlashEntry } from '../src/chat/slash'
import { formatAgentUsage, formatHelp, formatModels, formatReset, formatUsage } from '../src/chat/slashOutput'

const entry = (name: string, description = '', over: Partial<SlashEntry> = {}): SlashEntry => ({ name, description, argumentHint: '', aliases: [], source: 'tinkr', ...over })

describe('telling a command from text', () => {
  test('a slash and a name, then arguments', () => {
    expect(parseSlash('/model opus')).toEqual({ name: 'model', args: 'opus' })
    expect(parseSlash('  /clear  ')).toEqual({ name: 'clear', args: '' })
    expect(parseSlash('/btw what is\na monad?')).toEqual({ name: 'btw', args: 'what is\na monad?' })
    expect(parseSlash('/plugin:skill go')).toEqual({ name: 'plugin:skill', args: 'go' })
  })

  test('paths and plain text are not commands', () => {
    expect(parseSlash('/usr/bin/env')).toBeNull()
    expect(parseSlash('/')).toBeNull()
    expect(parseSlash('hello /model')).toBeNull()
    expect(parseSlash('//comment')).toBeNull()
  })

  test('the name being typed is what follows the slash, until the first space', () => {
    expect(typedName('/')).toBe('')
    expect(typedName('/mo')).toBe('mo')
    expect(typedName('/model ')).toBeNull()
    expect(typedName('/usr/bin')).toBeNull()
    expect(typedName('model')).toBeNull()
  })
})

describe('finding a command', () => {
  const all = [entry('model', 'Show or change the model'), entry('mode', 'Change the mode'), entry('clear', 'Start over', { aliases: ['new'] }), entry('help', 'List the model commands')]

  test('everything, in order, for an empty query', () => {
    expect(matchCommands(all, '').map((e) => e.name)).toEqual(['clear', 'help', 'mode', 'model'])
  })

  test('names that start with it come first, then an alias, then names and descriptions that contain it', () => {
    expect(matchCommands(all, 'mod').map((e) => e.name)).toEqual(['mode', 'model', 'help'])
    expect(matchCommands(all, 'new').map((e) => e.name)).toEqual(['clear'])
    expect(matchCommands(all, 'LEAR').map((e) => e.name)).toEqual(['clear'])
    expect(matchCommands(all, 'zzz')).toEqual([])
  })
})

describe('command output', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')

  test('how far off a reset is', () => {
    expect(formatReset('2026-12-01T15:20:00Z', now)).toBe('in 3 h 20 m')
    expect(formatReset('2026-12-01T12:12:00Z', now)).toBe('in 12 m')
    expect(formatReset('2026-12-03T14:00:00Z', now)).toBe('in 2 d 2 h')
    expect(formatReset('2026-12-01T11:00:00Z', now)).toBe('now')
    expect(formatReset(null, now)).toBeNull()
    expect(formatReset('soon', now)).toBeNull()
  })

  test('usage lists each window, and the chat cost', () => {
    const text = formatUsage(
      { plan: 'max', limitsAvailable: true, windows: [{ label: 'Current session (5 hours)', used: 12.4, resetsAt: '2026-12-01T15:20:00Z' }, { label: 'Current week', used: null, resetsAt: null }] },
      0.4321,
      now,
    )
    expect(text).toContain('**Plan:** max')
    expect(text).toContain('- **Current session (5 hours):** 12% used, resets in 3 h 20 m')
    expect(text).toContain('- **Current week:** unknown')
    expect(text).toContain('$0.4321')
  })

  test('usage says when there are no plan limits', () => {
    expect(formatUsage({ plan: null, limitsAvailable: false, windows: [] }, null)).toContain("aren't available")
  })

  test('usage says where to get more, and counts free resets', () => {
    expect(formatUsage({ plan: 'max', limitsAvailable: true, windows: [] }, null)).toContain('Settings, Account')
    expect(formatAgentUsage('Grok', { limits: [], notes: [] })).toContain('To add usage credits')
    const codex = formatAgentUsage('Codex', { limits: [], notes: [], credits: { unlimited: false, balance: '5' }, resets: { available: 2, items: [] } })
    expect(codex).toContain('- **Credits:** 5')
    expect(codex).toContain('**2 free limit resets** waiting')
  })

  test('the model list marks the current one', () => {
    const models = [
      { value: 'default', displayName: 'Default', description: '', efforts: [] },
      { value: 'opus', displayName: 'Opus 5.5', description: 'The big one', efforts: [] },
    ]
    expect(formatModels(models, 'opus')).toContain('`opus` (current): Opus 5.5, The big one')
    expect(formatModels([], 'default')).toContain("isn't loaded")
  })

  test('help groups commands by where they come from', () => {
    const text = formatHelp([entry('clear', 'Start over'), entry('files', 'Open the Files panel', { source: 'panel' }), entry('review', 'Review', { source: 'claude', argumentHint: '[pr]' })])
    expect(text).toContain('**Tinkr and plugins**')
    expect(text).toContain('- `/clear`: Start over')
    expect(text).toContain('**Open a panel**')
    expect(text).toContain('- `/review [pr]` (Claude Code): Review')
  })
})

describe('commands that make no sense in Tinkr', () => {
  test('are left out of the list from Claude Code, and the rest stay', async () => {
    const { useSlash } = await import('../src/stores/slash')
    const { setActivePinia, createPinia } = await import('pinia')
    setActivePinia(createPinia())
    const slash = useSlash()
    const info = (name: string) => ({ name, description: '', argumentHint: '', aliases: [] })
    slash.setClaudeCommands(['color', 'mcp', 'Computer-Use', 'morning', 'compact'].map(info))
    expect(slash.claude.map((c) => c.name)).toEqual(['morning', 'compact'])
    expect(slash.resolve('color')).toBeNull()
  })
})
