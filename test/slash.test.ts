import { describe, expect, test } from 'bun:test'
import { applySlash, commandsFor, matchCommands, parseSlash, slashAt, typedName, type SlashEntry } from '../src/chat/slash'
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

describe('a "/" word in the middle of a message', () => {
  const entry = (name: string, source: SlashEntry['source']): SlashEntry => ({ name, description: '', argumentHint: '', aliases: [], source })

  test('a command at the start is found as before', () => {
    expect(slashAt('/mo', 3)).toEqual({ start: 0, end: 3, query: 'mo', atStart: true })
    expect(slashAt('/', 1)).toEqual({ start: 0, end: 1, query: '', atStart: true })
  })

  test('a "/" that starts a word is found wherever it is, up to the caret', () => {
    expect(slashAt('use /git', 8)).toEqual({ start: 4, end: 8, query: 'git', atStart: false })
    expect(slashAt('first line\n/re', 14)).toEqual({ start: 11, end: 14, query: 're', atStart: false })
    // The word goes on past the caret.
    expect(slashAt('use /gitconv', 8)).toEqual({ start: 4, end: 12, query: 'git', atStart: false })
  })

  test('paths, addresses and a slash inside a word are not commands', () => {
    expect(slashAt('open src/app', 12)).toBeNull()
    expect(slashAt('see https://x.com', 17)).toBeNull()
    expect(slashAt('a/b', 3)).toBeNull()
    expect(slashAt('and /usr/bin', 12)).toBeNull()
  })

  test('only once the caret is in the word, and not for a command followed by its arguments', () => {
    expect(slashAt('use /git then more', 18)).toBeNull()
    expect(slashAt('/model opus', 11)).toBeNull()
    expect(slashAt('/model opus', 3)).toBeNull()
    expect(slashAt(' /model', 7)).toBeNull()
  })

  test('only skills are offered in the middle of a message, everything at the start', () => {
    const entries = [entry('model', 'tinkr'), entry('git-conventions', 'claude'), entry('compact', 'agent')]
    expect(commandsFor(entries, slashAt('/m', 2)!).map((e) => e.name)).toEqual(['model', 'git-conventions', 'compact'])
    expect(commandsFor(entries, slashAt('use /g', 6)!).map((e) => e.name)).toEqual(['git-conventions'])
  })

  test('picking puts the name in the word and keeps the rest of the message', () => {
    expect(applySlash('use /gi and more', slashAt('use /gi and more', 7)!, 'git-conventions')).toEqual({ text: 'use /git-conventions and more', caret: 21 })
    expect(applySlash('use /gi', slashAt('use /gi', 7)!, 'git-conventions')).toEqual({ text: 'use /git-conventions ', caret: 21 })
  })
})
