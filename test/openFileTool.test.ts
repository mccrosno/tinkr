import { describe, expect, test } from 'bun:test'
import { openFileTool } from '../src/app/openFileTool'

const opened: [string, number | null][] = []
const open = (ok = true) => async (path: string, line: number | null) => (opened.push([path, line]), ok)
const ROOT = 'C:\\code\\game'

describe('open_file', () => {
  test('a path relative to the open folder opens, at a line', async () => {
    opened.length = 0
    const r = await openFileTool({ path: 'src\\main.gd', line: 12 }, ROOT, open())
    expect(r).toEqual({ text: 'Opened C:\\code\\game\\src\\main.gd at line 12 in the editor.', isError: false })
    expect(opened).toEqual([['C:\\code\\game\\src\\main.gd', 12]])
  })

  test('a full path inside the folder opens too', async () => {
    expect((await openFileTool({ path: 'C:\\code\\game\\README.md' }, ROOT, open())).isError).toBe(false)
  })

  test('outside the folder is refused, including by climbing out with ..', async () => {
    opened.length = 0
    for (const path of ['C:\\Users\\me\\secrets.txt', '..\\other\\a.txt', 'src\\..\\..\\x.txt', 'C:\\code\\game-two\\a.txt']) {
      expect((await openFileTool({ path }, ROOT, open())).text).toContain('isn’t inside the open folder')
    }
    expect(opened).toEqual([])
  })

  test('no folder, no path, and a file the editor could not open', async () => {
    expect((await openFileTool({ path: 'a.txt' }, null, open())).text).toContain('No folder is open')
    expect((await openFileTool({ path: ' ' }, ROOT, open())).text).toContain('Give the `path`')
    expect((await openFileTool({ path: 'gone.txt' }, ROOT, open(false))).text).toContain('couldn’t open')
  })

  test('a line that is not a positive whole number is ignored', async () => {
    opened.length = 0
    await openFileTool({ path: 'a.txt', line: -3 }, ROOT, open())
    expect(opened[0]![1]).toBeNull()
  })
})
