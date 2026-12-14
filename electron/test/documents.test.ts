// Ported from the tests in the old src-tauri/src/plugins.rs (`opens_only_documents_inside_the_projects_folder`), plus the
// folder rules of `open_document`.
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OPENABLE } from '../../src/chat/filePreview'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import { checkDocument, createOpenDocument, DOCUMENTS } from '../src/documents.cjs'
// @ts-ignore
import { createScope } from '../src/scope.cjs'

function tree() {
  const dir = mkdtempSync(join(tmpdir(), 'tinkr-document-'))
  const projects = join(dir, 'chat-projects')
  mkdirSync(join(projects, 'p'), { recursive: true })
  mkdirSync(join(dir, 'mine'), { recursive: true })
  for (const name of ['chat-projects/p/a.PDF', 'chat-projects/p/run.exe', 'outside.pdf', 'mine/b.docx', 'mine/old.doc']) writeFileSync(join(dir, name), 'x')
  return { dir, projects }
}

describe('what may be opened', () => {
  test('the list is the one the page uses', () => {
    expect([...DOCUMENTS]).toEqual([...OPENABLE])
  })

  test('only documents inside the folder', () => {
    const { dir, projects } = tree()
    try {
      expect(() => checkDocument(join(projects, 'p', 'a.PDF'), projects)).not.toThrow()
      expect(() => checkDocument(join(projects, 'p', 'run.exe'), projects)).toThrow()
      expect(() => checkDocument(join(dir, 'outside.pdf'), projects)).toThrow()
      expect(() => checkDocument(join(projects, 'p', '..', '..', 'outside.pdf'), projects)).toThrow()
      expect(() => checkDocument(join(projects, 'p', 'missing.pdf'), projects)).toThrow()
      expect(() => checkDocument(projects, projects)).toThrow() // the folder itself
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('open_document', () => {
  function setup() {
    const { dir, projects } = tree()
    const opened: string[] = []
    const scope = createScope([join(dir, 'mine')])
    let problem = ''
    const run = createOpenDocument({ scope, projectsDir: projects, open: async (file: string) => (opened.push(file), problem) })
    return { dir, projects, opened, run, fail: (text: string) => (problem = text) }
  }

  test('opens a document from the projects folder', async () => {
    const { dir, projects, opened, run } = setup()
    try {
      await run({ path: join(projects, 'p', 'a.PDF') })
      expect(opened).toEqual([join(projects, 'p', 'a.PDF')])
      await expect(run({ path: join(dir, 'outside.pdf') })).rejects.toMatch(/not a project document/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('opens from a project folder the page was given, but not the old formats', async () => {
    const { dir, opened, run } = setup()
    try {
      const mine = join(dir, 'mine')
      await run({ path: join(mine, 'b.docx'), folder: mine })
      expect(opened).toEqual([join(mine, 'b.docx')])
      await expect(run({ path: join(mine, 'old.doc'), folder: mine })).rejects.toBe('open that one from the file manager')
      await expect(run({ path: join(join(dir, 'chat-projects'), 'p', 'a.PDF'), folder: join(dir, 'chat-projects') })).rejects.toBe("that folder isn't open")
      expect(opened).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("reports the system's refusal", async () => {
    const { dir, projects, run, fail } = setup()
    try {
      fail('no program for that')
      await expect(run({ path: join(projects, 'p', 'a.PDF') })).rejects.toBe('no program for that')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
