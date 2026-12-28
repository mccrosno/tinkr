import { expect, test } from 'bun:test'
import { picturesOf } from '../sidecar/src/savedTasks'
import { conversationOf, stepDiff, stepTail } from '../src/chat/stepView'
import type { StepEntry } from '../src/chat/tasks'

const tool = (name: string, more: Partial<StepEntry> = {}): StepEntry => ({ id: name, kind: 'tool', name, summary: '', status: 'done', ...more })
const edit = (old_string: string, new_string: string) => tool('Edit', { input: JSON.stringify({ file_path: '/p/a.ts', old_string, new_string }) })

test('an edit shows only what changed, with a little around it', () => {
  expect(stepDiff(edit('1\n2\n3\nold\n5', '1\n2\n3\nnew\n5'))).toBe('```diff\n--- a.ts\n+++ a.ts\n 2\n 3\n-old\n+new\n 5\n```')
})

test('backticks in the file cannot close the block', () => {
  expect(stepDiff(edit('x', '```'))).toStartWith('````diff')
})

test('a failed edit and an input cut short are left as they are', () => {
  expect(stepDiff({ ...edit('a', 'b'), status: 'error' })).toBe('')
  expect(stepDiff(tool('Edit', { input: '{"old_str' }))).toBe('')
  expect(stepDiff(tool('Read', { input: '{}' }))).toBe('')
})

test("a command's last lines and any error show without opening", () => {
  const output = Array.from({ length: 12 }, (_, i) => i + 1).join('\n')
  expect(stepTail(tool('Bash', { output }))).toBe('…\n5\n6\n7\n8\n9\n10\n11\n12')
  expect(stepTail(tool('Read', { output }))).toBe('')
  expect(stepTail(tool('Read', { output: 'gone', status: 'error' }))).toBe('gone')
})

test('a report that was handed back reads as the last message', () => {
  const steps: StepEntry[] = [{ id: 't', kind: 'text', summary: 'Looking.' }, tool('SubagentHandback', { input: JSON.stringify({ message: 'All fixed.' }) })]
  expect(conversationOf(steps).map((s) => s.summary)).toEqual(['Looking.', 'All fixed.'])
})

test("a result's pictures are kept as data URLs, and nothing else", () => {
  const image = (media_type: string, type = 'base64') => ({ type: 'image', source: { type, media_type, data: 'AAAA' } })
  expect(picturesOf([{ type: 'text', text: 'x' }, image('image/png'), image('image/svg+xml'), image('image/png', 'url')])).toEqual({ pictures: ['data:image/png;base64,AAAA'] })
  expect(picturesOf('text')).toEqual({})
})
