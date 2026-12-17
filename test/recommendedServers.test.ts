import { describe, expect, test } from 'bun:test'
import { failureNote, installCommand, RECOMMENDED, recommendationFor } from '../src/builtins/recommendedServers'
import { LANGUAGES } from '../src/editor/languages'

describe('recommended language servers', () => {
  test('each one is for a language the editor knows, and has a command to run and a program to start', () => {
    const known = new Set(LANGUAGES.map((l) => l.id))
    for (const r of RECOMMENDED) {
      expect(r.languages.every((l) => known.has(l))).toBe(true)
      expect(r.program).toBeTruthy()
      expect(r.install.args.length).toBeGreaterThan(0)
      expect(r.needs.programs.length).toBeGreaterThan(0)
    }
    expect(new Set(RECOMMENDED.map((r) => r.id)).size).toBe(RECOMMENDED.length)
  })

  test('languages that already have a bundled server are not recommended', () => {
    for (const bundled of ['javascript', 'typescript', 'html', 'css', 'json']) expect(recommendationFor(bundled)).toBeUndefined()
    expect(recommendationFor('csharp')?.program).toBe('csharp-ls')
  })

  test('the notice shows the exact command that will run', () => {
    expect(installCommand(recommendationFor('csharp')!)).toBe('dotnet tool install --global csharp-ls')
    expect(installCommand(recommendationFor('go')!)).toBe('go install golang.org/x/tools/gopls@latest')
  })

  test('a failure is told in its last few lines, cut to fit', () => {
    expect(failureNote('one\ntwo\nthree\nfour', '')).toBe('two three four')
    expect(failureNote('', '')).toBe('it did not say why')
    expect(failureNote('x'.repeat(1000), '').length).toBe(300)
  })
})
