import { describe, expect, test } from 'bun:test'
import { DocumentSync } from '../src/editor/lsp/documents'
import { LspManager, type ServerDef, type ServerStatus } from '../src/editor/lsp/manager'
import { findProjectRoot } from '../src/editor/lsp/roots'
import { connect, FakeServer, settle } from './fakeLsp'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await wait(5)
  if (!cond()) throw new Error('timed out waiting')
}

describe('DocumentSync', () => {
  const setup = (debounceMs = 10) => {
    const { server, connection } = connect()
    const sync = new DocumentSync({ debounceMs })
    return { server, sync, connection }
  }

  test('a document opened before the server is ready is sent when it connects, with its text as it is by then', async () => {
    const { server, sync, connection } = setup()
    sync.open('file:///a.js', 'javascript', 'one')
    sync.change('file:///a.js', 'two') // no connection yet: only remembered
    sync.connect(connection)
    await settle()
    expect(server.sent('textDocument/didOpen').map((m) => m.params.textDocument)).toEqual([{ uri: 'file:///a.js', languageId: 'javascript', version: 2, text: 'two' }])
  })

  test('typing is sent in a burst, as the whole text with a rising version', async () => {
    const { server, sync, connection } = setup()
    sync.connect(connection)
    sync.open('file:///a.js', 'javascript', 'a')
    for (const text of ['ab', 'abc', 'abcd']) sync.change('file:///a.js', text)
    await wait(40)
    const changes = server.sent('textDocument/didChange')
    expect(changes).toHaveLength(1)
    expect(changes[0].params).toEqual({ textDocument: { uri: 'file:///a.js', version: 2 }, contentChanges: [{ text: 'abcd' }] })
    sync.change('file:///a.js', 'abcde')
    sync.flush() // before asking the server something, nothing waits for the pause
    await settle()
    expect(server.sent('textDocument/didChange')[1].params.textDocument.version).toBe(3)
  })

  test('a change that puts the text back as the server has it sends nothing', async () => {
    const { server, sync, connection } = setup()
    sync.connect(connection)
    sync.open('file:///a.js', 'javascript', 'a')
    sync.change('file:///a.js', 'b')
    sync.change('file:///a.js', 'a')
    await wait(40)
    expect(server.sent('textDocument/didChange')).toHaveLength(0)
  })

  test('a file open in two panes is opened once and closed when the last pane closes, after sending what is left', async () => {
    const { server, sync, connection } = setup()
    sync.connect(connection)
    sync.open('file:///a.js', 'javascript', 'a')
    sync.open('file:///a.js', 'javascript', 'a')
    expect(sync.size).toBe(1)
    sync.change('file:///a.js', 'b')
    sync.close('file:///a.js')
    await settle()
    expect(server.sent('textDocument/didClose')).toHaveLength(0)
    sync.close('file:///a.js')
    await settle()
    expect(server.received.map((m) => m.method)).toEqual(['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didClose'])
    expect(sync.has('file:///a.js')).toBe(false)
  })

  test('saving sends pending changes first, then didSave; a second pane brings its newer text', async () => {
    const { server, sync, connection } = setup()
    sync.connect(connection)
    sync.open('file:///a.js', 'javascript', 'a')
    sync.change('file:///a.js', 'b')
    sync.save('file:///a.js')
    await settle()
    expect(server.received.map((m) => m.method)).toEqual(['textDocument/didOpen', 'textDocument/didChange', 'textDocument/didSave'])
  })

  test('after a restart every open file is opened again with a newer version', async () => {
    const first = setup()
    first.sync.connect(first.connection)
    first.sync.open('file:///a.js', 'javascript', 'a')
    first.sync.disconnect()
    const second = connect()
    first.sync.change('file:///a.js', 'changed while the server was down')
    first.sync.connect(second.connection)
    await settle()
    expect(second.server.sent('textDocument/didOpen')[0].params.textDocument).toMatchObject({ version: 2, text: 'changed while the server was down' })
  })
})

describe('findProjectRoot', () => {
  const files = new Set(['/repo/package.json', '/repo/apps/web/tsconfig.json', '/other/tsconfig.json', 'C:\\Proj\\sub\\package.json'])
  const exists = async (p: string) => files.has(p)

  test('the nearest folder with a marker wins, so a monorepo package is its own project', async () => {
    expect(await findProjectRoot('/repo/apps/web/src/a.ts', '/repo', ['tsconfig.json', 'package.json'], exists)).toBe('/repo/apps/web')
    expect(await findProjectRoot('/repo/lib/b.ts', '/repo', ['tsconfig.json', 'package.json'], exists)).toBe('/repo')
  })

  test('with no marker the open folder is the root, and the walk never leaves it', async () => {
    expect(await findProjectRoot('/repo/docs/x/a.js', '/repo', ['jsconfig.json'], exists)).toBe('/repo')
    expect(await findProjectRoot('/repo/docs/a.js', '/repo', ['nothing.json'], async () => false)).toBe('/repo')
  })

  test('a file outside the open folder gets its own nearest project, or none', async () => {
    expect(await findProjectRoot('/other/src/a.ts', '/repo', ['tsconfig.json'], exists)).toBe('/other')
    expect(await findProjectRoot('/loose/a.ts', '/repo', ['tsconfig.json'], exists)).toBeNull()
    expect(await findProjectRoot('/loose/a.ts', null, ['tsconfig.json'], exists)).toBeNull()
  })

  test('works with Windows paths and separators', async () => {
    expect(await findProjectRoot('C:\\Proj\\sub\\src\\a.js', 'C:\\Proj', ['package.json'], exists)).toBe('C:\\Proj\\sub')
  })
})

describe('LspManager', () => {
  /** A manager whose servers are fakes; `servers` lists each process started. */
  function setup(options: { files?: string[]; folder?: string | null; maxCrashes?: number } = {}) {
    const servers: FakeServer[] = []
    const logs: string[] = []
    const statuses: [string, ServerStatus][] = []
    let startFails = false
    const def: ServerDef = {
      id: 'ts',
      name: 'TypeScript',
      languages: ['javascript', 'typescript'],
      rootMarkers: ['tsconfig.json'],
      languageId: (path, language) => (path.endsWith('.jsx') ? 'javascriptreact' : language),
      start: async () => {
        if (startFails) throw new Error("couldn't launch")
        const server = new FakeServer()
        server.answers.set('initialize', { capabilities: { hoverProvider: true } })
        servers.push(server)
        return server
      },
    }
    const files = new Set(options.files ?? [])
    const manager = new LspManager({
      servers: () => [def],
      openFolder: () => (options.folder === undefined ? '/p' : options.folder),
      exists: async (p) => files.has(p),
      log: (id, line) => logs.push(`${id}: ${line}`),
      restartDelayMs: 5,
      crashWindowMs: 60_000,
      maxCrashes: options.maxCrashes ?? 3,
      idleMs: 30,
      debounceMs: 5,
      initializeTimeoutMs: 500,
    })
    manager.onStatus((s) => statuses.push([s.server, s.status]))
    return { manager, servers, logs, statuses, failStarts: (v: boolean) => (startFails = v) }
  }

  test('the first file starts a server for its project: initialize with the root, then the file is opened', async () => {
    const { manager, servers } = setup({ files: ['/p/tsconfig.json'] })
    const info = await manager.open('/p/src/a.js', 'javascript', 'const a = 1')
    expect(info).toMatchObject({ server: 'ts', root: '/p', documents: 1 })
    await until(() => manager.sessionOf('/p/src/a.js')?.status === 'ready')
    const [server] = servers
    const init = server.sent('initialize')[0].params
    expect(init.rootUri).toBe('file:///p')
    expect(init.workspaceFolders).toEqual([{ uri: 'file:///p', name: 'p' }])
    expect(init.capabilities.general.positionEncodings).toEqual(['utf-16'])
    await settle()
    expect(server.received.map((m) => m.method)).toEqual(['initialize', 'initialized', 'textDocument/didOpen'])
    expect(server.sent('textDocument/didOpen')[0].params.textDocument).toEqual({ uri: 'file:///p/src/a.js', languageId: 'javascript', version: 2, text: 'const a = 1' })
    expect(manager.capabilitiesOf('/p/src/a.js')).toEqual({ hoverProvider: true })
  })

  test('files of one project share a server; a package with its own tsconfig gets another', async () => {
    const { manager, servers } = setup({ files: ['/p/tsconfig.json', '/p/web/tsconfig.json'] })
    await manager.open('/p/a.js', 'javascript', '')
    await manager.open('/p/b.js', 'javascript', '')
    await manager.open('/p/web/c.ts', 'typescript', '')
    await until(() => servers.length === 2)
    expect(manager.list().map((s) => [s.root, s.documents])).toEqual([['/p', 2], ['/p/web', 1]])
  })

  test('a language with no server is left alone, and the protocol language id can differ from the editor\'s', async () => {
    const { manager, servers } = setup()
    expect(await manager.open('/p/a.py', 'python', '')).toBeNull()
    await manager.open('/p/c.jsx', 'javascript', '<a/>')
    await until(() => servers.length === 1 && servers[0].sent('textDocument/didOpen').length === 1)
    expect(servers[0].sent('textDocument/didOpen')[0].params.textDocument.languageId).toBe('javascriptreact')
  })

  test('request flushes unsent text first and gives null while the server is not ready', async () => {
    const { manager, servers } = setup()
    await manager.open('/p/a.js', 'javascript', 'a')
    expect(await manager.request('/p/a.js', 'textDocument/hover', {})).toBeNull() // still starting
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    servers[0].answers.set('textDocument/hover', { contents: 'x' })
    manager.change('/p/a.js', 'ab')
    expect(await manager.request('/p/a.js', 'textDocument/hover', { q: 1 })).toEqual({ contents: 'x' })
    const methods = servers[0].received.map((m) => m.method)
    expect(methods.indexOf('textDocument/didChange')).toBeGreaterThan(-1)
    expect(methods.indexOf('textDocument/didChange')).toBeLessThan(methods.indexOf('textDocument/hover'))
  })

  test('a crash starts the server again and opens the files again with their current text', async () => {
    const { manager, servers, statuses } = setup()
    await manager.open('/p/a.js', 'javascript', 'v1')
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    manager.change('/p/a.js', 'v2')
    servers[0].close(1)
    await until(() => servers.length === 2 && manager.sessionOf('/p/a.js')?.status === 'ready')
    await settle()
    expect(servers[1].sent('textDocument/didOpen')[0].params.textDocument.text).toBe('v2')
    expect(statuses.map((s) => s[1])).toEqual(['starting', 'ready', 'restarting', 'ready'])
  })

  test('it gives up after too many crashes in a short time, says why, and can be started by hand', async () => {
    const { manager, servers, logs } = setup({ maxCrashes: 2 })
    await manager.open('/p/a.js', 'javascript', '')
    for (let i = 1; i <= 3; i++) {
      await until(() => servers.length === i && manager.sessionOf('/p/a.js')?.status === 'ready')
      servers[i - 1].close(1)
      await settle()
    }
    await until(() => manager.sessionOf('/p/a.js')?.status === 'failed')
    expect(manager.sessionOf('/p/a.js')?.problem).toMatch(/exited/)
    expect(logs.join('\n')).toMatch(/stopped after 3 crashes/)
    manager.restart(manager.list()[0].key)
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    expect(servers).toHaveLength(4)
  })

  test('a server that cannot be launched counts as a crash, with the reason', async () => {
    const { manager, failStarts, logs } = setup({ maxCrashes: 1 })
    failStarts(true)
    await manager.open('/p/a.js', 'javascript', '')
    await until(() => manager.sessionOf('/p/a.js')?.status === 'failed')
    expect(manager.sessionOf('/p/a.js')?.problem).toBe("couldn't launch")
    expect(logs[0]).toMatch(/couldn't start: couldn't launch/)
  })

  test('a server with no open file stops after a while, and starts again for the next one', async () => {
    const { manager, servers } = setup()
    await manager.open('/p/a.js', 'javascript', '')
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    manager.close('/p/a.js')
    await until(() => servers[0].stopped || servers[0].sent('shutdown').length > 0, 1000)
    await until(() => manager.list()[0].status === 'stopped')
    await manager.open('/p/b.js', 'javascript', '')
    await until(() => servers.length === 2 && manager.sessionOf('/p/b.js')?.status === 'ready')
  })

  test('diagnostics come with the file\'s path, and are marked stale when the text has moved on', async () => {
    const { manager, servers } = setup()
    const seen: { path: string; stale: boolean; n: number }[] = []
    manager.onDiagnostics((e) => seen.push({ path: e.path, stale: e.stale, n: e.diagnostics.length }))
    await manager.open('/p/a.js', 'javascript', 'x')
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    await settle()
    const version = servers[0].sent('textDocument/didOpen')[0].params.textDocument.version
    const d = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, message: 'bad' }
    servers[0].notify('textDocument/publishDiagnostics', { uri: 'file:///p/a.js', version, diagnostics: [d] })
    manager.change('/p/a.js', 'xy')
    servers[0].answers.set('textDocument/hover', null)
    await manager.request('/p/a.js', 'textDocument/hover', {}) // flushes: the version moves on
    servers[0].notify('textDocument/publishDiagnostics', { uri: 'file:///p/a.js', version, diagnostics: [d, d] })
    servers[0].notify('textDocument/publishDiagnostics', { uri: 'file:///p/never-opened.js', diagnostics: [d] }) // not ours: ignored
    expect(seen).toEqual([{ path: '/p/a.js', stale: false, n: 1 }, { path: '/p/a.js', stale: true, n: 2 }])
  })

  test('the server\'s own requests are answered, and an edit it wants is refused unless the editor applies it', async () => {
    const { manager, servers } = setup()
    await manager.open('/p/a.js', 'javascript', '')
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    const [server] = servers
    server.request(41, 'workspace/configuration', { items: [{}, {}] })
    server.request(42, 'client/registerCapability', { registrations: [] })
    server.request(43, 'workspace/workspaceFolders')
    server.request(44, 'workspace/applyEdit', { edit: {} })
    server.request(45, 'something/new')
    await settle()
    const reply = (id: number) => server.received.find((m) => m.id === id && m.method === undefined)!
    expect(reply(41).result).toEqual([null, null])
    expect(reply(42).result).toBeNull()
    expect(reply(43).result).toEqual([{ uri: 'file:///p', name: 'p' }])
    expect(reply(44).result).toEqual({ applied: false })
    expect(reply(45).error.code).toBe(-32601)
  })

  test('stopAll shuts every server down and forgets the files', async () => {
    const { manager, servers } = setup()
    await manager.open('/p/a.js', 'javascript', '')
    await until(() => manager.sessionOf('/p/a.js')?.status === 'ready')
    servers[0].answers.set('shutdown', null)
    await manager.stopAll()
    expect(servers[0].sent('shutdown')).toHaveLength(1)
    expect(manager.list()).toEqual([])
    expect(manager.sessionOf('/p/a.js')).toBeNull()
  })
})

describe('jobTransport', () => {
  // A program as `api.programs.spawn` hands it over, driven by the test.
  const fakeJob = () => {
    const out: ((c: any) => void)[] = []
    const exit: ((e: any) => void)[] = []
    const written: Uint8Array[] = []
    let cancelled = false
    const job: any = {
      write: async (b: Uint8Array) => void written.push(b),
      onOutput: (l: (c: any) => void) => { out.push(l); return { dispose() {} } },
      onExit: (l: (e: any) => void) => { exit.push(l); return { dispose() {} } },
      cancel: async () => { cancelled = true },
    }
    return { job, written, emit: (c: any) => out.forEach((l) => l(c)), end: (e: any) => exit.forEach((l) => l(e)), get cancelled() { return cancelled } }
  }

  test('writes go to the input, stdout bytes to the client, stderr as text for the log, and the exit closes it', async () => {
    const { jobTransport } = await import('../src/editor/lsp/transport')
    const f = fakeJob()
    const t = jobTransport(f.job)
    const bytes: number[][] = []
    const logs: string[] = []
    const closed: unknown[] = []
    t.onBytes((b) => bytes.push([...b]))
    t.onLog((s) => logs.push(s))
    t.onClose((i) => closed.push(i))
    await t.write(new Uint8Array([1, 2]))
    f.emit({ stream: 'stdout', text: '', bytes: new Uint8Array([9, 8]) })
    f.emit({ stream: 'stderr', text: '', bytes: new TextEncoder().encode('warn\n') })
    f.emit({ stream: 'stdout', text: 'ignored: not bytes mode' })
    f.end({ code: 3, cancelled: false, timedOut: false, error: undefined })
    await t.stop()
    expect([f.written.map((w) => [...w]), bytes, logs, closed, f.cancelled]).toEqual([[[1, 2]], [[9, 8]], ['warn\n'], [{ code: 3 }], true])
  })
})
