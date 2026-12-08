import { describe, expect, test } from 'bun:test'
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMeta, savedTask } from '../src/savedTasks'

const msg = (type: 'user' | 'assistant', content: unknown, model?: string) => ({ type, uuid: 'u1', message: { content, model } }) as unknown as SessionMessage

describe("a saved sub-agent", () => {
  test('keeps its prompt, model, words and tool calls with their results', () => {
    const saved = savedTask('a1', [
      msg('user', 'Find the typo.'),
      msg('assistant', [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }], 'claude-haiku-5-5'),
      msg('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'a.md', is_error: true }]),
    ])!
    expect(saved.task).toMatchObject({ id: 'a1', prompt: 'Find the typo.', model: 'claude-haiku-5-5', status: 'completed' })
    expect(saved.steps).toMatchObject([{ kind: 'text', summary: 'Looking.' }, { kind: 'tool', name: 'Bash', input: 'ls', output: 'a.md', status: 'error' }])
  })

  test('an empty transcript is no task', () => {
    expect(savedTask('a1', [])).toBeNull()
  })
})

describe("a saved sub-agent's meta file", () => {
  test('gives the task its name, kind and tool call', () => {
    const saved = savedTask('a1', [msg('user', 'Find the typo.')], undefined, { description: 'Find typo', agentType: 'Explore', toolUseId: 'toolu_1' })!
    expect(saved.task).toMatchObject({ id: 'a1', toolUseId: 'toolu_1', description: 'Find typo', agentType: 'Explore' })
  })

  test('is read from beside the transcript, and may be missing or broken', async () => {
    const projects = await mkdtemp(join(tmpdir(), 'tinkr-meta-'))
    const dir = join(projects, 'a-folder', 's1', 'subagents')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'agent-a1.meta.json'), JSON.stringify({ description: 'Find typo', toolUseId: 'toolu_1' }))
    await writeFile(join(dir, 'agent-a2.meta.json'), 'not json')
    expect(await readMeta('s1', 'a1', projects)).toMatchObject({ description: 'Find typo', toolUseId: 'toolu_1' })
    expect(await readMeta('s1', 'a2', projects)).toEqual({})
    expect(await readMeta('s1', 'a3', projects)).toEqual({})
    expect(await readMeta('../s1', 'a1', projects)).toEqual({})
    await rm(projects, { recursive: true })
  })
})
