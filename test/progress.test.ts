import { describe, expect, test } from 'bun:test'
import { groupRuns, progressLabel, summarizeTools, thinkingSnippet } from '../src/chat/progress'
import { applyStep, formatCompaction, formatDuration, formatTokens, formatTurnTime, isLive, taskDoing, taskKind, taskTitle, upsertTask, MAX_STEPS, type StepEntry } from '../src/chat/tasks'
import type { TaskInfo } from '../src/agent/types'

describe('progress labels', () => {
  test('say what the tool is doing to its target', () => {
    expect(progressLabel('Read', 'src/a.ts')).toBe('Reading src/a.ts')
    expect(progressLabel('Bash', 'bun test')).toBe('Running bun test')
    expect(progressLabel('Grep', 'loadConfig')).toBe('Searching for loadConfig')
    expect(progressLabel('Agent', 'find the loader')).toBe('Sub-agent: find the loader')
  })

  test('are null when there is nothing to name, so the plain label is used', () => {
    expect(progressLabel('Read', '  ')).toBeNull()
    expect(progressLabel('mcp__x__thing', 'target')).toBeNull()
  })
})

describe('shared memory and past chats', () => {
  test('are labelled with or without the Claude Code prefix', () => {
    expect(progressLabel('mcp__tinkr__memory_search', 'build steps')).toBe('Searching memory for build steps')
    expect(progressLabel('memory_save', 'Release checklist')).toBe('Saving memory Release checklist')
    expect(progressLabel('mcp__tinkr__memory_read', 'release')).toBe('Reading memory release')
    expect(progressLabel('mcp__tinkr__memory_delete', 'release')).toBe('Deleting memory release')
    expect(progressLabel('mcp__tinkr__chats_search', 'dock')).toBe('Searching past chats for dock')
    expect(progressLabel('mcp__tinkr__chats_read', 'abc')).toBe('Reading past chat abc')
  })

  test('still say what they are doing with nothing to name', () => {
    expect(progressLabel('mcp__tinkr__memory_search', '')).toBe('Searching memory')
    expect(progressLabel('mcp__tinkr__chats_read', ' ')).toBe('Reading a past chat')
  })

  test('are counted in a run of tool calls', () => {
    expect(summarizeTools(['mcp__tinkr__memory_search', 'mcp__tinkr__memory_read', 'mcp__tinkr__chats_search', 'Read'])).toBe(
      'Read 1 file, used memory 2 times, looked through past chats 1 time',
    )
  })
})

describe('summarizing a run of tool calls', () => {
  test('counts by kind, in a fixed order', () => {
    expect(summarizeTools(['Bash', 'Read', 'Read', 'Read', 'Grep', 'Edit'])).toBe('Read 3 files, searched 1 time, edited 1 file, ran 1 command')
  })

  test('puts other tools last', () => {
    expect(summarizeTools(['mcp__a__b', 'Read'])).toBe('Read 1 file, used 1 other tool')
  })
})

describe('the end of the thinking', () => {
  test('short text is kept whole, with its spaces tidied', () => {
    expect(thinkingSnippet('  first\n\nthen   second ')).toBe('first then second')
  })

  test('long text keeps its newest words, starting at a word', () => {
    const text = 'alpha '.repeat(100) + 'omega'
    const out = thinkingSnippet(text, 40)
    expect(out.startsWith('…')).toBe(true)
    expect(out.endsWith('omega')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(41)
    expect(out.slice(1).startsWith('alpha')).toBe(true)
  })

  test('is empty for nothing', () => {
    expect(thinkingSnippet('  ')).toBe('')
  })
})

describe('grouping tool calls', () => {
  const m = (id: number, tool: boolean) => ({ id, tool })
  const rows = (list: ReturnType<typeof m>[]) =>
    groupRuns(list, (x) => x.tool, (x) => x.id).map((r) => (r.kind === 'tools' ? `group:${r.tools.map((t) => t.id).join(',')}` : `m${r.message.id}`))

  test('two or more in a row become one group, named by the first', () => {
    const list = [m(1, false), m(2, true), m(3, true), m(4, true), m(5, false)]
    expect(rows(list)).toEqual(['m1', 'group:2,3,4', 'm5'])
    expect(groupRuns(list, (x) => x.tool, (x) => x.id)[1]).toMatchObject({ id: 2 })
  })

  test('a single call stays as it is', () => {
    expect(rows([m(1, true), m(2, false), m(3, true)])).toEqual(['m1', 'm2', 'm3'])
  })

  test('a group at the end is kept, and the id does not change as it grows', () => {
    expect(rows([m(1, false), m(2, true), m(3, true)])).toEqual(['m1', 'group:2,3'])
    const grown = groupRuns([m(1, false), m(2, true), m(3, true), m(4, true)], (x) => x.tool, (x) => x.id)
    expect(grown[1]).toMatchObject({ id: 2 })
  })
})

describe('task updates', () => {
  const task = (over: Partial<TaskInfo> = {}): TaskInfo => ({ id: 'a', kind: 'local_agent', description: 'd', status: 'running', background: false, startedAt: 0, ...over })

  test('a known task is replaced where it is, a new one is added', () => {
    const list = upsertTask(upsertTask([], task({ id: 'a' })), task({ id: 'b' }))
    expect(upsertTask(list, task({ id: 'a', status: 'completed' })).map((t) => `${t.id}:${t.status}`)).toEqual(['a:completed', 'b:running'])
  })

  test('a step is added, then changed by its result, which names only what changed', () => {
    let steps = applyStep(undefined, { id: 't', kind: 'tool', name: 'Read', summary: 'a.ts', status: 'running' })
    steps = applyStep(steps, { id: 't', status: 'error' })
    expect(steps).toEqual([{ id: 't', kind: 'tool', name: 'Read', summary: 'a.ts', status: 'error' }])
  })

  test('a result for a step never seen is ignored', () => {
    expect(applyStep([], { id: 'zzz', status: 'done' })).toEqual([])
  })

  test('only the newest steps are kept', () => {
    let steps: StepEntry[] = []
    for (let i = 0; i < MAX_STEPS + 5; i++) steps = applyStep(steps, { id: `s${i}`, kind: 'text', summary: String(i) })
    expect(steps).toHaveLength(MAX_STEPS)
    expect(steps.at(-1)?.id).toBe(`s${MAX_STEPS + 4}`)
    expect(steps[0].id).toBe('s5')
  })

  test('words for a task', () => {
    expect(taskTitle(task({ agentType: 'Explore', description: 'find it' }))).toBe('Explore: find it')
    expect(taskKind(task())).toBe('Sub-agent')
    expect(taskTitle(task({ agentType: 'general-purpose', description: 'find it' }))).toBe('find it')
    expect(taskKind(task({ kind: 'local_bash', background: true }))).toBe('Background command')
    expect(taskKind(task({ kind: 'local_bash', background: false }))).toBe('Command')
    expect(taskDoing(task({ kind: 'local_bash', status: 'running' }))).toBe('Running')
    expect(taskDoing(task({ status: 'running', activity: 'Reading a.md', lastTool: 'Read' }))).toBe('Reading a.md')
    expect(taskDoing(task({ status: 'running', lastTool: 'SubagentHandback' }))).toBe('Finishing')
    expect(taskDoing(task({ status: 'completed', description: 'same', summary: 'same' }))).toBe('Done')
    expect(isLive(task({ status: 'stopped' }))).toBe(false)
    expect(formatDuration(-200)).toBe('0 s')
    expect(formatDuration(8900)).toBe('8 s')
    expect(formatDuration(65_000)).toBe('1 min 05 s')
    expect(formatDuration(2_311_900)).toBe('38 min 31 s')
    expect(formatDuration(4_320_000)).toBe('1 h 12 min')
    expect(formatTurnTime(42_340)).toBe('42.3 s')
    expect(formatTurnTime(59_970)).toBe('1 min 00 s')
    expect(formatTurnTime(2_311_900)).toBe('38 min 31 s')
    expect(formatTokens(840)).toBe('840 tokens')
    expect(formatTokens(12_345)).toBe('12k tokens')
    expect(formatTokens(1234)).toBe('1.2k tokens')
  })
})

describe('formatCompaction', () => {
  test('says what was saved', () => {
    expect(formatCompaction({ trigger: 'auto', preTokens: 412_000, postTokens: 38_000, durationMs: 14_000 })).toBe('Chat compacted automatically: 412k tokens → 38k tokens, 374k tokens saved (91%), in 14 s')
  })
  test('copes with an unknown size after', () => {
    expect(formatCompaction({ trigger: 'manual', preTokens: 9_500 })).toBe('Chat compacted by request: was 9.5k tokens')
  })
})
