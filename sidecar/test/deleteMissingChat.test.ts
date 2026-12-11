import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteChat } from '../src/history'

const saved = process.env.CLAUDE_CONFIG_DIR
const id = '00000000-0000-4000-8000-000000000001'
let root: string

beforeAll(async () => {
  root = realpathSync.native(await mkdtemp(join(tmpdir(), 'tinkr-delete-')))
  await mkdir(join(root, 'project'))
  await mkdir(join(root, 'claude', 'projects', 'somewhere-else'), { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
})

afterAll(async () => {
  if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = saved
  await rm(root, { recursive: true, force: true })
})

const remove = () => deleteChat(id, join(root, 'project'), join(root, 'artifacts'))

test('a chat saved under another folder is still deleted', async () => {
  const file = join(root, 'claude', 'projects', 'somewhere-else', `${id}.jsonl`)
  await writeFile(file, '{"type":"user"}\n')
  await remove()
  expect(existsSync(file)).toBe(false)
})

test('a chat whose transcript is already gone counts as deleted', async () => {
  await remove()
})

test('other failures are still reported', async () => {
  await expect(deleteChat('not-an-id', join(root, 'project'), join(root, 'artifacts'))).rejects.toThrow()
})
