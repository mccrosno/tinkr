import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { folderKey, inFolder, moveChatFolder } from '../src/moveChat'

const ID = 'abc-123'
let root = ''
let projects = ''
let work = ''

beforeEach(() => {
  // `.native`, as the code under test does: it turns a shortened Windows name (RUNNER~1, as
  // on GitHub's runners) into the full one, which plain realpathSync leaves alone.
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-move-')))
  projects = join(root, 'projects')
  work = join(root, 'new folder')
  mkdirSync(join(projects, 'old', ID, 'subagents'), { recursive: true })
  mkdirSync(work)
  writeFileSync(join(projects, 'old', `${ID}.jsonl`), [
    JSON.stringify({ type: 'user', cwd: '/old', uuid: '1' }),
    JSON.stringify({ type: 'file-history-snapshot', snapshot: {} }),
    JSON.stringify({ type: 'ai-title', aiTitle: 't' }),
    '',
  ].join('\n'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('moving a chat to another folder', () => {
  test('the transcript and what is beside it move, with the new folder written in', async () => {
    await moveChatFolder(ID, work, projects)
    const to = join(projects, folderKey(work))
    const entries = readFileSync(join(to, `${ID}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(entries.map((e) => e.type)).toEqual(['user', 'ai-title'])
    expect(entries[0].cwd).toBe(work)
    expect(existsSync(join(to, ID, 'subagents'))).toBe(true)
    expect(existsSync(join(projects, 'old', `${ID}.jsonl`))).toBe(false)
  })

  test('refuses a missing folder, a chat that is not there, and the folder it is in', async () => {
    await expect(moveChatFolder(ID, join(root, 'nope'), projects)).rejects.toThrow("isn't a folder")
    await expect(moveChatFolder('other', work, projects)).rejects.toThrow("can't be found")
    await expect(moveChatFolder('../x', work, projects)).rejects.toThrow('chat')
    await moveChatFolder(ID, work, projects)
    await expect(moveChatFolder(ID, work, projects)).rejects.toThrow('already')
  })

  test('names directories as Claude Code does, and keeps a cut-off line', () => {
    expect(folderKey(String.raw`C:\Users\me\.config\a b`)).toBe('C--Users-me--config-a-b')
    expect(() => folderKey('/a'.repeat(120))).toThrow('too long')
    expect(inFolder('{"type":"us', '/w')).toBe('{"type":"us')
  })
})
