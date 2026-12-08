import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RewindFilesResult } from '@anthropic-ai/claude-agent-sdk'
import { backupName, carryLedger, classify, hashFile, ledgerDir, noteEdit, pathKey, readLedger, rewindError, rewindWith, sameFiles, updateLedger, type RewindCall } from '../src/checkpoints'

describe('telling Claude’s files from changed ones', () => {
  const hashes = new Map<string, string | null>([
    ['/p/a.ts', 'h1'],
    ['/p/b.ts', 'other'],
    ['/p/c.ts', null],
    ['/p/d.ts', 'h4'],
  ])
  const ledger = { [pathKey('/p/a.ts', false)]: 'h1', [pathKey('/p/b.ts', false)]: 'h2', [pathKey('/p/c.ts', false)]: 'h3' }

  test('as Claude left it, changed since (or gone), or not known', () => {
    expect(classify(['/p/a.ts', '/p/b.ts', '/p/c.ts', '/p/d.ts'], ledger, hashes, false)).toEqual([
      { path: '/p/a.ts', state: 'claude' },
      { path: '/p/b.ts', state: 'changed' },
      { path: '/p/c.ts', state: 'changed' },
      { path: '/p/d.ts', state: 'unknown' },
    ])
  })

  test('on Windows a path matches whatever its case', () => {
    expect(pathKey('C:\\Work\\A.ts', true)).toBe(pathKey('c:\\work\\a.ts', true))
    expect(sameFiles([{ path: 'C:\\W\\a.ts', state: 'claude' }], [{ path: 'c:\\w\\A.ts', state: 'claude' }], true)).toBe(true)
  })

  test('what the user saw must still hold: the same files in the same states', () => {
    const seen = [{ path: '/p/a.ts', state: 'claude' as const }, { path: '/p/b.ts', state: 'claude' as const }]
    expect(sameFiles(seen, [...seen].reverse(), false)).toBe(true)
    expect(sameFiles(seen, [seen[0]!, { path: '/p/b.ts', state: 'changed' }], false)).toBe(false)
    expect(sameFiles(seen, [seen[0]!], false)).toBe(false)
    expect(sameFiles(seen, [...seen, { path: '/p/c.ts', state: 'claude' }], false)).toBe(false)
  })

  test('Claude Code’s "no checkpoint" is said in Tinkr’s words; other errors pass through', () => {
    expect(rewindError('No file checkpoint found for this message.')).toContain('no record of the files')
    expect(rewindError('disk full')).toBe('disk full')
    expect(rewindError(undefined)).toContain("couldn't")
  })

  test('backup folders are named by time and chat', () => {
    expect(backupName('4f1c2a9e-1111-2222', new Date('2026-12-08T09:05:07Z'))).toBe('20261208-090507-4f1c2a9e')
  })
})

describe('the record and a rewind, on disk', () => {
  let root: string
  let config: string
  let project: string
  const before = process.env.TINKR_CONFIG_DIR
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'tinkr-checkpoints-'))
    config = join(root, 'config')
    project = join(root, 'project')
    mkdirSync(project, { recursive: true })
    process.env.TINKR_CONFIG_DIR = config
  })
  afterEach(() => {
    if (before === undefined) delete process.env.TINKR_CONFIG_DIR
    else process.env.TINKR_CONFIG_DIR = before
    rmSync(root, { recursive: true, force: true })
  })

  test('an edit is noted with its hash; a chat under a new id keeps the record; odd ids are ignored', async () => {
    const a = join(project, 'a.txt')
    writeFileSync(a, 'two')
    await noteEdit(config, 's1', a)
    expect((await readLedger(config, 's1'))[pathKey(a)]).toBe((await hashFile(a))!)
    await carryLedger(config, 's1', 's2')
    expect(await readLedger(config, 's2')).toEqual(await readLedger(config, 's1'))
    await noteEdit(config, '../escape', a)
    expect(readdirSync(ledgerDir(config)).sort()).toEqual(['s1.json', 's2.json'])
    await updateLedger(config, 's1', { [a]: null })
    expect(await readLedger(config, 's1')).toEqual({})
  })

  /** A stand-in for Claude Code: it "restores" a.txt to "one" and removes b.txt. */
  function fakeCli(result: Partial<RewindFilesResult> = {}) {
    const calls: { dryRun: boolean }[] = []
    const call: RewindCall = async (_id, { dryRun }) => {
      calls.push({ dryRun })
      if (result.canRewind === false) return { canRewind: false, ...result }
      const files = [join(project, 'a.txt'), join(project, 'b.txt')]
      if (!dryRun) {
        writeFileSync(files[0]!, 'one')
        rmSync(files[1]!, { force: true })
        return { canRewind: true, skippedLinks: 0 }
      }
      return { canRewind: true, filesChanged: files, insertions: 1, deletions: 2 }
    }
    return { call, calls }
  }

  async function claudeWrote() {
    writeFileSync(join(project, 'a.txt'), 'two')
    writeFileSync(join(project, 'b.txt'), 'new')
    await noteEdit(config, 's1', join(project, 'a.txt'))
    await noteEdit(config, 's1', join(project, 'b.txt'))
  }

  test('a dry run changes nothing and says which files changed since Claude', async () => {
    await claudeWrote()
    writeFileSync(join(project, 'b.txt'), 'user')
    const { call, calls } = fakeCli()
    const r = await rewindWith(call, { sessionId: 's1', messageId: 'm1', dryRun: true })
    expect(r).toMatchObject({ canRewind: true, insertions: 1, deletions: 2 })
    expect(r.files.map((f) => f.state)).toEqual(['claude', 'changed'])
    expect(calls).toEqual([{ dryRun: true }])
    expect(readFileSync(join(project, 'a.txt'), 'utf8')).toBe('two')
  })

  test('a real one is refused if the files are no longer as the user saw them', async () => {
    await claudeWrote()
    const { call } = fakeCli()
    const seen = (await rewindWith(call, { sessionId: 's1', messageId: 'm1', dryRun: true })).files
    writeFileSync(join(project, 'a.txt'), 'user')
    const r = await rewindWith(call, { sessionId: 's1', messageId: 'm1', dryRun: false, expect: seen })
    expect(r.canRewind).toBe(false)
    expect(r.error).toContain('changed since you looked')
    expect(r.files.map((f) => f.state)).toEqual(['changed', 'claude'])
    expect(readFileSync(join(project, 'a.txt'), 'utf8')).toBe('user')
    // And without what the user saw at all.
    expect((await rewindWith(call, { sessionId: 's1', messageId: 'm1', dryRun: false })).canRewind).toBe(false)
  })

  test('a real one copies the files first, then puts them back and notes them as Claude’s', async () => {
    await claudeWrote()
    writeFileSync(join(project, 'a.txt'), 'user')
    const { call, calls } = fakeCli()
    const seen = (await rewindWith(call, { sessionId: 's1', messageId: 'm1', dryRun: true })).files
    const r = await rewindWith(call, { sessionId: 's1', messageId: 'm1', dryRun: false, expect: seen })
    expect(r.canRewind).toBe(true)
    expect(calls.map((c) => c.dryRun)).toEqual([true, true, false])
    expect(readFileSync(join(project, 'a.txt'), 'utf8')).toBe('one')
    expect(existsSync(join(project, 'b.txt'))).toBe(false)
    expect(r.backupDir?.startsWith(join(config, 'rewound'))).toBe(true)
    expect(readFileSync(join(r.backupDir!, '1-a.txt'), 'utf8')).toBe('user')
    expect(readFileSync(join(r.backupDir!, '2-b.txt'), 'utf8')).toBe('new')
    const list = JSON.parse(readFileSync(join(r.backupDir!, 'files.json'), 'utf8'))
    expect(list.files.map((f: { path: string }) => f.path)).toEqual([join(project, 'a.txt'), join(project, 'b.txt')])
    // a.txt as it is now is Tinkr's doing; b.txt is gone, so it's no longer in the record.
    const ledger = await readLedger(config, 's1')
    expect(ledger[pathKey(join(project, 'a.txt'))]).toBe((await hashFile(join(project, 'a.txt')))!)
    expect(ledger[pathKey(join(project, 'b.txt'))]).toBeUndefined()
  })

  test('a message without a checkpoint can’t be rewound, and nothing is copied', async () => {
    const { call, calls } = fakeCli({ canRewind: false, error: 'No file checkpoint found for this message.' })
    const r = await rewindWith(call, { sessionId: 's1', messageId: 'old', dryRun: false, expect: [] })
    expect(r).toMatchObject({ canRewind: false, files: [] })
    expect(r.error).toContain('no record')
    expect(calls).toEqual([{ dryRun: true }])
    expect(existsSync(join(config, 'rewound'))).toBe(false)
  })
})
