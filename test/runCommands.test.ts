import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { cleanCommands, projectCommands, runEntry, runInTerminal, runSetup, saveProjectCommands } from '../src/app/runCommands'
import { useSettings } from '../src/stores/settings'
import { useTerminal } from '../src/stores/terminal'
import type { PtyHost, PtySession } from '../src/terminal/pty'

let written: string[]
let fail: boolean
const pty: PtyHost = {
  async spawn() {
    if (fail) throw new Error('no shell')
    const session: PtySession = {
      id: 1,
      pid: 1,
      shellName: 'pwsh',
      write: async (data) => void written.push(data),
      resize: async () => {},
      kill: async () => {},
    }
    return session
  },
}
const output = { onData: () => {}, onExit: () => {} }
const size = { cols: 80, rows: 24 }

beforeEach(() => {
  setActivePinia(createPinia())
  written = []
  fail = false
  useTerminal().configure({ pty })
})

describe('run commands', () => {
  test('drops empty commands, names unnamed ones and keeps Setup to one line', () => {
    expect(cleanCommands({ setup: ' a\nb ', commands: [{ name: '', command: 'x' }, { name: 'n', command: '  ' }, 5] })).toEqual({
      setup: 'a b',
      commands: [{ name: 'x', command: 'x' }],
    })
    expect(cleanCommands('junk')).toEqual({ setup: '', commands: [] })
  })

  test('are saved by folder, however its path is spelled', () => {
    saveProjectCommands('C:\\Code\\App', { setup: '', commands: [{ name: 'dev', command: 'bun dev' }] })
    expect(projectCommands('c:/code/app/').commands).toEqual([{ name: 'dev', command: 'bun dev' }])
    expect(projectCommands('C:\\Code\\Other').commands).toEqual([])
    saveProjectCommands('c:/code/app', { setup: '', commands: [] })
    expect(useSettings().appValue('run.commands', null)).toBeNull()
  })

  test('the command is typed once the shell has started, in a tab named after it', async () => {
    const terminal = useTerminal()
    const done = runInTerminal('/p', 'dev', 'bun dev')
    const [tab] = terminal.tabs
    expect(tab).toMatchObject({ title: 'dev', cwd: '/p' })
    expect(written).toEqual([])
    await terminal.start(tab!.key, size, output)
    expect(await done).toBe(tab!.key)
    expect(written).toEqual(['bun dev\r'])
    expect(terminal.tabs[0]!.title).toBe('dev')
  })

  test('each line of an entry runs in a tab of its own', async () => {
    expect(cleanCommands({ commands: [{ name: 'all', command: ' api \r\n\n web ' }] }).commands).toEqual([{ name: 'all', command: 'api\nweb' }])
    const terminal = useTerminal()
    const done = runEntry('/p', { name: 'all', command: 'api\nweb' })
    await terminal.start(terminal.tabs[0]!.key, size, output)
    while (terminal.tabs.length < 2) await Promise.resolve()
    await terminal.start(terminal.tabs[1]!.key, size, output)
    await done
    expect(written).toEqual(['api\r', 'web\r'])
    expect(terminal.tabs.map((t) => t.title)).toEqual(['all 1', 'all 2'])
  })

  test('a shell that cannot start rejects', async () => {
    fail = true
    // Not `expect().rejects` yet: Bun waits there, before the shell has been asked to start.
    const done = runInTerminal('/p', 'dev', 'bun dev').then(() => 'ran', () => 'rejected')
    await useTerminal().start(useTerminal().tabs[0]!.key, size, output)
    expect(await done).toBe('rejected')
    expect(written).toEqual([])
  })

  test('a worktree runs the Setup command and shares the commands', async () => {
    saveProjectCommands('/p', { setup: 'bun install', commands: [] })
    const done = runSetup('/p', '/p-tree')
    const [tab] = useTerminal().tabs
    expect(tab).toMatchObject({ title: 'Setup', cwd: '/p-tree' })
    await useTerminal().start(tab!.key, size, output)
    await done
    expect(written).toEqual(['bun install\r'])

    saveProjectCommands('/p-tree', { setup: 'bun i', commands: [] })
    expect(projectCommands('/p').setup).toBe('bun i')
  })

  test('without a Setup command nothing is opened', async () => {
    expect(await runSetup('/p', '/p-tree')).toBeNull()
    expect(useTerminal().tabs).toEqual([])
  })
})
