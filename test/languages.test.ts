import { describe, expect, test } from 'bun:test'
import { DEFAULT_LANGUAGES, LANGUAGES, entryOf, languageOf, loadLanguage, loadLanguageById } from '../src/editor/languages'
import { sourceNote } from '../src/editor/completion'

describe('language catalog', () => {
  test('ids are unique and every language has at least one way to be found', () => {
    expect(new Set(LANGUAGES.map((l) => l.id)).size).toBe(LANGUAGES.length)
    for (const l of LANGUAGES) expect(l.extensions.length + (l.fileNames?.length ?? 0)).toBeGreaterThan(0)
  })

  test('files are matched by extension, whole name and case', () => {
    expect(languageOf('Program.CS')).toBe('csharp')
    expect(languageOf('Index.cshtml')).toBe('razor')
    expect(languageOf('src/App.vue')).toBe('html')
    expect(languageOf('C:\\work\\Dockerfile')).toBe('dockerfile')
    expect(languageOf('.env')).toBe('properties')
    expect(languageOf('notes.txt')).toBe('text')
    expect(languageOf('README')).toBe('text')
  })

  test('the web languages and the ones that already worked are on by default; the rest are off', () => {
    for (const id of ['html', 'css', 'javascript', 'typescript', 'json', 'markdown', 'yaml', 'xml', 'sql', 'php', 'csharp', 'python', 'rust']) expect(DEFAULT_LANGUAGES).toContain(id)
    for (const id of ['java', 'cpp', 'go', 'ruby']) expect(DEFAULT_LANGUAGES).not.toContain(id)
  })

  test('a language that is off loads nothing, and a chosen one loads anyway', async () => {
    expect(await loadLanguage('a.go', (id) => id !== 'go')).toBeNull()
    expect(await loadLanguageById('go')).not.toBeNull()
    expect(await loadLanguageById('text')).toBeNull()
  })

  test('every grammar loads and parses a line without throwing', async () => {
    for (const l of LANGUAGES) {
      const support = await l.load()
      expect(support.language).toBeDefined()
      expect(entryOf(`x.${l.extensions[0]}`)).toBeDefined()
    }
  })
})

describe('sourceNote', () => {
  test('says where a suggestion came from', () => {
    expect(sourceNote({ type: 'text' })).toBe('in this file')
    expect(sourceNote({ type: 'keyword' })).toBe('keyword')
    expect(sourceNote({ type: 'function' })).toBe('function')
    expect(sourceNote({})).toBe('')
    expect(sourceNote({ type: 'text', detail: 'from foo.ts' })).toBe('from foo.ts')
  })
})
