import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatGrant, SidecarEvent } from '../../shared/protocol'
import type { Transport } from '../src/acp/connection'
import { candidateFor, claudeCandidate, Grants, grantableFolder, hookCandidate, type PathEnv, editedFiles, openCodeTarget } from '../src/grants'
import { startAcpTurn } from '../src/acp/turn'

/** A Windows machine where nothing is a link, except what `links` says. */
const env = (links: Record<string, string> = {}): PathEnv => ({
  platform: 'win32',
  home: 'C:\\Users\\me',
  exists: () => true,
  real: (p) => Object.entries(links).reduce((at, [from, to]) => (at === from || at.startsWith(`${from}\\`) ? to + at.slice(from.length) : at), p),
})
const folder = 'C:\\work\\app'

/** The options codex-acp offers for a command and for a file change. */
const option = (optionId: string, kind: string) => ({ optionId, kind, name: optionId })
const commandOptions = [option('allow_once', 'allow_once'), option('allow_for_session', 'allow_always'), option('decline', 'reject_once'), option('cancel', 'reject_once')]
const editOptions = [option('allow_once', 'allow_once'), option('allow_for_session', 'allow_always'), option('cancel', 'reject_once')]

const command = (rawInput: object, more: object = {}) => ({ toolCallId: 'c', kind: 'execute', rawInput, ...more })
const run = command({ command: 'bun test', cwd: folder })

const edit = (paths: string[], diffs = paths) => {
  const asked = { toolCallId: 'e', kind: 'edit', locations: paths.map((path) => ({ path })) }
  return [asked, { ...asked, content: diffs.map((path) => ({ type: 'diff', path, oldText: 'a', newText: 'b' })) }] as const
}
const editCandidate = (paths: string[], diffs?: string[], where: string | null = folder, e = env()) => candidateFor('codex', ...edit(paths, diffs), editOptions, where, e)

describe('what can be granted', () => {
  test('one exact command in one folder', () => {
    expect(candidateFor('codex', run, run, commandOptions, folder, env())).toEqual({ kind: 'command', command: 'bun test', cwd: folder })
  })

  test('not a command that asks for the network or more permissions', () => {
    for (const call of [
      command({ command: 'curl x', cwd: folder, url: 'https://x' }),
      command({ command: 'make', cwd: folder, additionalPermissions: {} }),
      command({ command: 'nc x 1', cwd: folder }, { content: [{ type: 'content', content: { type: 'text', text: 'socks5 access to x' } }] }),
      command({ command: 'ls' }),
    ])
      expect(candidateFor('codex', call, call, commandOptions, folder, env())).toBeNull()
  })

  test('not a tool that only looks like a command: its options differ', () => {
    const mcp = [option('allow_once', 'allow_once'), option('allow_session', 'allow_always'), option('cancel', 'reject_once')]
    expect(candidateFor('codex', run, run, mcp, folder, env())).toBeNull()
  })

  test('Codex offering no "for this session" of its own: its commands usually don’t', () => {
    // As codex 0.174.0 sent it.
    const options = [option('allow_once', 'allow_once'), option('accept_execpolicy_amendment', 'allow_always'), option('cancel', 'reject_once')]
    expect(candidateFor('codex', run, run, options, folder, env())).toEqual({ kind: 'command', command: 'bun test', cwd: folder })
  })

  // The requests below are the shapes OpenCode 2.4.4, Grok 1.0.100 sent (SPEC.md).
  const opencodeOptions = [option('once', 'allow_once'), option('always', 'allow_always'), option('reject', 'reject_once')]
  const shell = (rawInput: object) => ({ toolCallId: 'c', name: 'shell', kind: 'execute', rawInput })

  test('an OpenCode command, in whichever folder it names', () => {
    const at = (rawInput: object) => candidateFor('opencode', shell(rawInput), shell(rawInput), opencodeOptions, folder, env())
    expect(at({ command: 'bun test', cwd: folder })).toEqual({ kind: 'command', command: 'bun test', cwd: folder })
    expect(at({ command: 'dir', workdir: 'C:/Windows', timeout: 5000 })).toEqual({ kind: 'command', command: 'dir', cwd: 'C:\\Windows' })
    expect(at({ command: 'bun test' })).toEqual({ kind: 'command', command: 'bun test', cwd: folder })
    expect(at({ command: 'bun test', somethingNew: true })).toBeNull()
    // Its code mode, which can call any tool, is never covered.
    const code = { toolCallId: 'c', name: 'execute', kind: 'other', rawInput: { code: 'return 1' } }
    expect(candidateFor('opencode', code, code, opencodeOptions, folder, env())).toBeNull()
  })

  test('an OpenCode edit inside the folder', () => {
    const path = `${folder}\\notes.txt`
    const call = { toolCallId: 'e', name: 'edit', kind: 'edit', locations: [{ path }], rawInput: { path: 'notes.txt' }, content: [{ type: 'diff', path, oldText: 'a', newText: 'b' }] }
    expect(candidateFor('opencode', call, call, opencodeOptions, folder, env())).toEqual({ kind: 'edits', folder })
    expect(candidateFor('opencode', { ...call, name: 'move' }, call, opencodeOptions, folder, env())).toBeNull()
  })

  test('what Grok’s hook holds', () => {
    const where = { cwd: folder, folder }
    const hook = (tool: string, input: object, more: object = {}) => hookCandidate(tool, input, { ...where, ...more }, env())
    expect(hook('run_terminal_command', { command: 'bun test', description: 'test' })).toEqual({ kind: 'command', command: 'bun test', cwd: folder })
    expect(hook('write', { file_path: `${folder}\\a.txt`, content: 'x' })).toEqual({ kind: 'edits', folder })
    expect(hook('search_replace', { file_path: 'C:\\elsewhere\\a.txt', old_string: 'a', new_string: 'b' })).toBeNull()
    expect(hook('run_terminal_command', { command: 'bun test' }, { truncated: true })).toBeNull()
    expect(hook('run_terminal_command', { command: 'bun test', sandbox: 'off' })).toBeNull()
    expect(hook('image_gen', { prompt: 'x' })).toBeNull()
  })

  test('a Claude command, but not one that leaves the sandbox', () => {
    expect(claudeCandidate('Bash', { command: 'bun test', description: 'test' }, folder)).toEqual({ kind: 'command', command: 'bun test', cwd: folder })
    expect(claudeCandidate('Bash', { command: 'bun test', dangerouslyDisableSandbox: true }, folder)).toBeNull()
    expect(claudeCandidate('WebFetch', { command: 'bun test' }, folder)).toBeNull()
  })

  test('nothing for an agent whose requests haven’t been seen', () => {
    expect(candidateFor('gemini', run, run, commandOptions, folder, env())).toBeNull()
  })

  test('files inside the chat’s folder', () => {
    expect(editCandidate([`${folder}\\src\\a.ts`, `${folder}\\b.ts`])).toEqual({ kind: 'edits', folder })
    expect(editCandidate(['c:\\WORK\\App\\a.ts'])).toEqual({ kind: 'edits', folder })
  })

  test('not files outside it, in a settings folder, or reached through a link that leaves it', () => {
    for (const path of [
      'C:\\work\\other\\a.ts',
      'C:\\work\\app-2\\a.ts',
      `${folder}\\..\\other\\a.ts`,
      `${folder}\\.git\\hooks\\pre-commit`,
      `${folder}\\.GIT.\\config`,
      `${folder}\\sub\\.codex\\config.toml`,
      `${folder}\\a.txt:hidden`,
      'a.ts',
      folder,
    ])
      expect([path, editCandidate([path])]).toEqual([path, null])
    expect(editCandidate([`${folder}\\out\\a.ts`], undefined, folder, env({ [`${folder}\\out`]: 'C:\\Users\\me' }))).toBeNull()
  })

  test('not a move, or a change whose diff is missing', () => {
    // codex-acp names a moved file's old path in `locations` and its new one in the diff.
    expect(editCandidate([`${folder}\\a.ts`], ['C:\\elsewhere\\a.ts'])).toBeNull()
    expect(editCandidate([`${folder}\\a.ts`, `${folder}\\huge.ts`], [`${folder}\\a.ts`])).toBeNull()
    expect(editCandidate([], [])).toBeNull()
  })

  test('never the home folder, anything above it, a settings folder or a chat without a folder', () => {
    for (const where of [null, 'C:\\', 'C:\\Users', 'C:\\Users\\me', 'C:\\Users\\me\\.config\\tinkr\\plugins', 'C:\\Users\\me\\.codex'])
      expect([where, grantableFolder(where, env())]).toEqual([where, null])
    expect(grantableFolder('C:\\Users\\me\\GitHub\\app', env())).toBe('C:\\Users\\me\\GitHub\\app')
  })
})

/** An agent that asks to run each of `commands` in turn, then ends. */
function asking(commands: string[]) {
  const answers: string[] = []
  const queue: string[] = []
  let wake = () => {}
  let dead = false
  let prompt = 0
  const send = (message: object) => {
    queue.push(JSON.stringify(message) + '\n')
    wake()
  }
  const ask = (i: number) =>
    i === commands.length
      ? send({ id: prompt, result: { stopReason: 'end_turn' } })
      : send({ id: 100 + i, method: 'session/request_permission', params: { sessionId: 's1', toolCall: command({ command: commands[i], cwd: folder }, { toolCallId: `c${i}` }), options: commandOptions } })
  const transport: Transport = {
    write(line) {
      const m = JSON.parse(line)
      queueMicrotask(() => {
        if (m.method === 'initialize') send({ id: m.id, result: {} })
        else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
        else if (m.method === 'session/prompt') ((prompt = m.id), ask(0))
        else if (m.id >= 100) (answers.push(m.result.outcome.optionId), ask(m.id - 99))
      })
    },
    output: (async function* () {
      while (!dead) {
        if (queue.length) yield queue.shift()!
        else await new Promise<void>((resolve) => (wake = resolve))
      }
    })(),
    kill() {
      dead = true
      wake()
    },
  }
  return { transport, answers }
}

describe('allowing for the chat', () => {
  async function turnWith(grants: Grants, commands: string[], decide: 'allow' | 'allowForChat' | 'deny') {
    const { transport, answers } = asking(commands)
    const events: SidecarEvent[] = []
    const turn = startAcpTurn({ turnId: 't', sessionId: null, text: 'go', cwd: folder, folder, grants, agent: 'codex' }, transport, (e) => {
      events.push(e)
      if (e.type === 'permissionRequest') turn.respond(e.requestId, decide)
    })
    await turn.done
    return { answers, asked: events.filter((e) => e.type === 'permissionRequest'), auto: events.filter((e) => e.type === 'allowedByGrant') }
  }

  test('the same command isn’t asked about again, in this turn or the next, until taken back', async () => {
    let listed: ChatGrant[] = []
    const grants = new Grants((_id, g) => (listed = g))

    const first = await turnWith(grants, ['bun test', 'bun test', 'rm -rf x'], 'allowForChat')
    expect(first.asked).toHaveLength(2) // the second "bun test" wasn't
    expect(first.asked[0]).toMatchObject({ grant: { label: 'Allow this command for this chat' } })
    expect(first.auto).toHaveLength(1)
    // Codex is only ever told "once", so nothing is remembered on its side.
    expect(first.answers).toEqual(['allow_once', 'allow_once', 'allow_once'])
    expect(listed.map((g) => g.label)).toEqual([`Run bun test in ${folder}`, `Run rm -rf x in ${folder}`])

    const second = await turnWith(grants, ['bun test', 'bun test --watch'], 'deny')
    expect(second.asked).toHaveLength(1)
    expect(second.answers).toEqual(['allow_once', 'decline'])

    grants.revoke('s1', listed[0]!.id)
    const third = await turnWith(grants, ['bun test'], 'deny')
    expect(third.asked).toHaveLength(1)
    expect(third.answers).toEqual(['decline'])

    grants.revoke('s1')
    expect(listed).toEqual([])
  })

  test('allowing once grants nothing', async () => {
    const grants = new Grants(() => {})
    const { asked } = await turnWith(grants, ['bun test', 'bun test'], 'allow')
    expect(asked).toHaveLength(2)
    expect(grants.list('s1')).toEqual([])
  })
})

describe('paths as OpenCode writes them', () => {
  const request = (location: string, diff?: string) => ({
    name: 'write',
    rawInput: { path: location, filePath: location, content: 'x' },
    locations: [{ path: location }],
    ...(diff ? { content: [{ type: 'diff', path: diff }] } : {}),
  })

  test('either slash is the same file', () => {
    const asked = request('C:/work/a.txt', 'C:/work/a.txt'.split('/').join(String.fromCharCode(92)))
    expect(editedFiles(asked, asked)).toEqual(['C:/work/a.txt'])
    const other = request('C:/work/a.txt', 'C:/work/b.txt'.split('/').join(String.fromCharCode(92)))
    expect(editedFiles(other, other)).toBeNull()
  })

  test('the first question about a file outside names it', () => {
    expect(openCodeTarget(request('C:/else/a.txt'))).toEqual(['C:/else/a.txt'])
    expect(openCodeTarget({ ...request('C:/else/a.txt'), name: 'shell' })).toBeNull()
    expect(openCodeTarget({ ...request('C:/else/a.txt'), locations: [{ path: 'C:/else/b.txt' }] })).toBeNull()
  })
})

test("Auto doesn't let an agent edit a file in the home folder written as ~/ without asking", async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'tinkr-auto-'))
  const asked: string[] = []
  const run = async (path: string) => {
    const queue: string[] = []
    let wake = () => {}
    let dead = false
    let prompt = 0
    const send = (message: object) => (queue.push(JSON.stringify(message) + '\n'), wake())
    const transport: Transport = {
      write(line) {
        const m = JSON.parse(line)
        queueMicrotask(() => {
          if (m.method === 'initialize') send({ id: m.id, result: {} })
          else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
          else if (m.method === 'session/prompt') {
            prompt = m.id
            send({ id: 100, method: 'session/request_permission', params: { sessionId: 's1', toolCall: edit([path])[1], options: editOptions } })
          } else if (m.id === 100) send({ id: prompt, result: { stopReason: 'end_turn' } })
        })
      },
      output: (async function* () {
        while (!dead) {
          if (queue.length) yield queue.shift()!
          else await new Promise<void>((resolve) => (wake = resolve))
        }
      })(),
      kill: () => ((dead = true), wake()),
    }
    const turn = startAcpTurn({ turnId: 't', sessionId: null, text: 'go', cwd, folder: cwd, agent: 'codex', auto: () => true }, transport, (e) => {
      if (e.type !== 'permissionRequest') return
      asked.push(path)
      turn.respond(e.requestId, 'deny')
    })
    await turn.done
  }
  try {
    await run(join(cwd, 'a.txt'))
    await run('~/.bashrc')
    expect(asked).toEqual(['~/.bashrc'])
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})
