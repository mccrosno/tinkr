// What plugins and agents get of the Tasks panel (app/tasksTool.ts), and `api.tasks`.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { TASK_LIMITS, checkTaskReport, listTasksReport, readTaskReport, taskSummaries, type TaskSources } from '../src/app/tasksTool'
import { approvalPrompt } from '../src/plugins/approval'
import { createApi } from '../src/plugins/host'
import type { PluginManifest } from '../src/plugins/api'
import { FakeFs } from './fakeFs'

const sources = (): TaskSources => ({
  groups: [
    { key: 'chat-1', title: 'Mine', agent: 'claude', tasks: [{ id: 'a', toolUseId: 'u1', kind: 'local_agent', description: 'Find the loader', prompt: 'SECRET PROMPT', summary: 'SECRET SUMMARY', status: 'completed', background: false, startedAt: 10 }] },
    { key: 'chat-2', title: 'Other', agent: 'codex', tasks: [{ id: 'a', kind: 'local_bash', description: 'Run tests', status: 'running', background: true, startedAt: 5 }] },
  ],
  runs: [{ key: 3, plugin: 'notes', task: 't', title: 'Tidy', about: 'x', prompt: 'SECRET RUN', model: 'haiku', status: 'failed', startedAt: 1, steps: [], error: 'SECRET ERROR' }],
  stepsOf: () => Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, kind: 'tool' as const, name: 'Read', summary: `step ${i}`, output: 'x'.repeat(5000) })),
})

describe('task summaries', () => {
  test('cover every chat and plugin run, running first, with no content', () => {
    const all = taskSummaries(sources())
    expect(all.map((t) => t.id)).toEqual(['chat-2/a', 'chat-1/a', 'plugin/3'])
    expect(JSON.stringify(all)).not.toContain('SECRET')
    expect(listTasksReport(sources(), 'chat-1').text).not.toContain('SECRET')
  })

  test('only the asking chat owns its tasks', () => {
    expect(checkTaskReport(sources(), 'chat-1/a', 'chat-1').task?.own).toBe(true)
    expect(checkTaskReport(sources(), 'chat-2/a', 'chat-1').task?.own).toBe(false)
    expect(checkTaskReport(sources(), 'chat-1/a', null).task?.own).toBe(false)
    expect(checkTaskReport(sources(), 'plugin/3', 'chat-1').task?.own).toBe(false)
    expect(checkTaskReport(sources(), 'chat-1/none', 'chat-1').isError).toBe(true)
    expect(checkTaskReport(sources(), 'a', 'chat-1').isError).toBe(true)
  })

  test('reading one is bounded and keeps the newest steps', () => {
    const { text } = readTaskReport(sources(), 'chat-1/a')
    expect(text.length).toBeLessThan(TASK_LIMITS.read + 200)
    expect(text).toContain('SECRET PROMPT')
    expect(text).toContain('step 199')
    expect(text).not.toContain('step 0\n')
    expect(text).toContain('earlier steps left out')
  })
})

describe('api.tasks', () => {
  beforeEach(() => setActivePinia(createPinia()))
  const apiFor = (permissions: PluginManifest['permissions']) =>
    createApi({ name: 'board', manifest: { name: 'board', permissions }, dir: null, builtIn: false }, new FakeFs({}))

  test('needs the "tasks" permission, which the user is told about', () => {
    expect(() => apiFor([]).api.tasks.list()).toThrow('"tasks"')
    // Other test files leave plugin runs behind, so only the kind of answer is checked.
    expect(Array.isArray(apiFor(['tasks']).api.tasks.list())).toBe(true)
    expect(approvalPrompt({ name: 'board' }, '/p', { permissions: ['tasks'], again: true }).message).toContain('(tasks)')
  })
})
