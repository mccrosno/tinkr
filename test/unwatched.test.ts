import { describe, expect, test } from 'bun:test'
import { isUnwatched } from '../src/workspace/tree'

describe('folders that are not watched', () => {
  test('what is inside one is unwatched; the folder itself is not', () => {
    expect(isUnwatched('/p', '/p/node_modules/a.js')).toBe(true)
    expect(isUnwatched('/p', '/p/web/.git/objects/ab/cd')).toBe(true)
    expect(isUnwatched('/p', '/p/.claude/worktrees/x')).toBe(true)
    expect(isUnwatched('/p', '/p/node_modules')).toBe(false)
  })
  test('git state and ordinary folders are watched', () => {
    for (const path of ['/p/.git/HEAD', '/p/.git/refs/heads/main', '/p/.claude/settings.json', '/p/build/a', '/p/src/targets/a']) {
      expect(isUnwatched('/p', path)).toBe(false)
    }
  })
  test('only folders below the open one count, so a worktree opened as the project is watched', () => {
    expect(isUnwatched('/p/.claude/worktrees/x', '/p/.claude/worktrees/x/src/a.ts')).toBe(false)
    expect(isUnwatched('/p', '/elsewhere/node_modules/a.js')).toBe(false)
  })
})
