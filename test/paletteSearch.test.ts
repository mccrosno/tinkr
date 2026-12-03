import { describe, expect, test } from 'bun:test'
import { isHeadFile, readGitBranch } from '../src/app/gitBranch'
import { listFiles, matchFiles } from '../src/app/paletteSearch'

const folder = (tree: Record<string, [string, boolean][]>) => ({
  readDir: async (dir: string) => (tree[dir] ?? []).map(([name, isDir]) => ({ name, isDir, path: `${dir}/${name}` })),
})
const texts = (files: Record<string, string>) => ({
  readText: async (path: string) => {
    if (!(path in files)) throw new Error('forbidden path')
    return files[path]
  },
})

describe('palette file search', () => {
  const fs = folder({
    '/p': [['src', true], ['node_modules', true], ['readme.md', false]],
    '/p/src': [['main.ts', false], ['domain.ts', false]],
    '/p/node_modules': [['main.js', false]],
  })

  test('walks the project, nearest files first, leaving out downloaded folders', async () => {
    expect(await listFiles('/p', fs)).toEqual(['/p/readme.md', '/p/src/main.ts', '/p/src/domain.ts'])
    expect(await listFiles('/p', fs, () => false, 1)).toEqual(['/p/readme.md'])
    expect(await listFiles('/p', fs, () => true)).toEqual([])
  })

  test('matches every word against the path, name matches first', async () => {
    const files = await listFiles('/p', fs)
    expect(matchFiles(files, '/p', 'main').map((f) => f.relative)).toEqual(['src/main.ts', 'src/domain.ts'])
    expect(matchFiles(files, '/p', 'src dom').map((f) => f.name)).toEqual(['domain.ts'])
    expect(matchFiles(files, '/p', '  ')).toEqual([])
  })
})

describe('git branch', () => {
  test('keeps the whole name of a branch with slashes', async () => {
    expect(await readGitBranch('/p', texts({ '/p/.git/HEAD': 'ref: refs/heads/feature/x\n' }))).toBe('feature/x')
  })

  test('shortens a detached commit', async () => {
    expect(await readGitBranch('/p', texts({ '/p/.git/HEAD': `${'a1'.repeat(20)}\n` }))).toBe('a1a1a1a1')
  })

  test('follows a worktree’s .git file, and says nothing when that is refused', async () => {
    const dot = { '/p/.git': 'gitdir: /repo/.git/worktrees/p\n' }
    expect(await readGitBranch('/p', texts({ ...dot, '/repo/.git/worktrees/p/HEAD': 'ref: refs/heads/redesign' }))).toBe('redesign')
    expect(await readGitBranch('/p', texts(dot))).toBeNull()
    expect(await readGitBranch('/p', texts({}))).toBeNull()
  })

  test('notices a branch switch, on either kind of path', () => {
    expect(isHeadFile('C:\\p\\.git\\HEAD')).toBe(true)
    expect(isHeadFile('/p/.git/HEAD')).toBe(true)
    expect(isHeadFile('/p/src/HEAD')).toBe(false)
  })
})
