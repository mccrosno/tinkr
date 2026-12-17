import { describe, expect, test } from 'bun:test'
import { ErrorCodes, LspError } from '../src/editor/lsp/connection'
import { encodeMessage, MessageReader } from '../src/editor/lsp/framing'
import { isUntitledPath, pathToUri, uriToPath } from '../src/editor/lsp/uri'
import { connect, settle } from './fakeLsp'

describe('framing', () => {
  const text = (b: Uint8Array) => new TextDecoder().decode(b)

  test('a message is its JSON preceded by the byte length, not the character count', () => {
    const bytes = encodeMessage({ a: 'é€😀' })
    const body = JSON.stringify({ a: 'é€😀' })
    expect(text(bytes)).toBe(`Content-Length: ${new TextEncoder().encode(body).length}\r\n\r\n${body}`)
    expect(new TextEncoder().encode(body).length).toBeGreaterThan(body.length)
  })

  test('reads one message, two in one piece, and one cut into single bytes', () => {
    const a = encodeMessage({ n: 1 })
    const b = encodeMessage({ n: 2, text: 'ü€😀' })
    const together = new Uint8Array([...a, ...b])
    expect(new MessageReader().push(together)).toEqual([{ n: 1 }, { n: 2, text: 'ü€😀' }])
    const reader = new MessageReader()
    const seen: unknown[] = []
    for (const byte of together) seen.push(...reader.push(new Uint8Array([byte])))
    expect(seen).toEqual([{ n: 1 }, { n: 2, text: 'ü€😀' }])
  })

  test('a header without a length, and a body that is not JSON, are skipped and reported', () => {
    const reader = new MessageReader()
    const bad = new TextEncoder().encode('Foo: 1\r\n\r\n')
    const notJson = new TextEncoder().encode('Content-Length: 4\r\n\r\n{oop')
    expect(reader.push(new Uint8Array([...bad, ...notJson, ...encodeMessage({ ok: true })]))).toEqual([{ ok: true }])
    expect(reader.problems).toHaveLength(2)
  })

  test('other headers are allowed and the name is not case sensitive', () => {
    const raw = new TextEncoder().encode('content-type: application/vscode-jsonrpc; charset=utf-8\r\ncontent-length: 2\r\n\r\n{}')
    expect(new MessageReader().push(raw)).toEqual([{}])
  })
})

describe('uri', () => {
  test('Windows paths get the lower-case drive letter and the escaped colon VS Code writes', () => {
    expect(pathToUri('C:\\Users\\me\\a b.ts')).toBe('file:///c%3A/Users/me/a%20b.ts')
    expect(pathToUri('c:/Users/me/x#1.ts')).toBe('file:///c%3A/Users/me/x%231.ts')
    expect(pathToUri('C:\\')).toBe('file:///c%3A/')
  })

  test('other systems, and shares', () => {
    expect(pathToUri('/home/me/ü.ts')).toBe('file:///home/me/%C3%BC.ts')
    expect(pathToUri('\\\\Server\\Share\\a.ts')).toBe('file://server/Share/a.ts')
  })

  test('a path survives the trip there and back', () => {
    for (const p of ['C:\\Users\\me\\a b\\100%.ts', '/home/me/a b/ü€.ts', '\\\\server\\share\\dir\\f.ts', 'D:\\x\\#hash\\it\'s (1).js']) {
      expect(uriToPath(pathToUri(p)), p).toBe(p.startsWith('\\\\') ? '\\\\server' + p.slice('\\\\server'.length) : p)
    }
  })

  test('a drive letter written either way is the same file, and non-file URIs are not paths', () => {
    expect(uriToPath('file:///C:/a/b.ts')).toBe('C:\\a\\b.ts')
    expect(uriToPath('file:///c%3A/a/b.ts')).toBe('C:\\a\\b.ts')
    expect(uriToPath('https://example.com/a.ts')).toBeNull()
    expect(uriToPath('file:///bad%zz')).toBeNull()
  })

  test('a new file keeps its stand-in name', () => {
    expect(isUntitledPath('untitled:3')).toBe(true)
    expect(pathToUri('untitled:3')).toBe('untitled:3')
    expect(uriToPath('untitled:3')).toBe('untitled:3')
  })
})

describe('connection', () => {
  test('a request gets the answer for its id, even when answers come back out of order', async () => {
    const { server, connection } = connect()
    const first = connection.request('a', 1)
    const second = connection.request('b', 2)
    await settle()
    const [one, two] = server.received
    server.reply(two.id, 'second')
    server.reply(one.id, 'first')
    expect(await first).toBe('first')
    expect(await second).toBe('second')
  })

  test('an error answer rejects with the server\'s code and message', async () => {
    const { server, connection } = connect()
    const result = connection.request('a', null)
    await settle()
    server.fail(server.received[0].id, -32801, 'content modified')
    const e = (await result.catch((x) => x)) as LspError
    expect(e).toBeInstanceOf(LspError)
    expect([e.code, e.message]).toEqual([ErrorCodes.ContentModified, 'content modified'])
  })

  test('a request that is not answered in time is given up on, and the server is told', async () => {
    const { server, connection } = connect()
    const result = connection.request('slow', null, { timeoutMs: 20 })
    await expect(result).rejects.toThrow(/took longer than/)
    expect(server.sent('$/cancelRequest')).toHaveLength(1)
    server.reply(server.received[0].id, 'late') // an answer after giving up is ignored
  })

  test('aborting a request cancels it at the server', async () => {
    const { server, connection } = connect()
    const abort = new AbortController()
    const result = connection.request('x', null, { signal: abort.signal })
    await settle()
    abort.abort()
    await expect(result).rejects.toMatchObject({ code: ErrorCodes.RequestCancelled })
    expect(server.sent('$/cancelRequest')[0].params).toEqual({ id: server.received[0].id })
  })

  test('notifications arrive for every handler; one that throws does not stop the rest', async () => {
    const logged: string[] = []
    const { server, connection } = connect(undefined, (l) => logged.push(l))
    const seen: unknown[] = []
    connection.onNotification('window/x', () => { throw new Error('boom') })
    connection.onNotification('window/x', (p) => seen.push(p))
    server.notify('window/x', { n: 1 })
    expect(seen).toEqual([{ n: 1 }])
    expect(logged.join()).toMatch(/boom/)
  })

  test('the server\'s requests are answered by a handler, or refused when there is none', async () => {
    const { server, connection } = connect()
    connection.onRequest('workspace/configuration', (p: any) => p.items.map(() => null))
    connection.onRequest('boom', () => { throw new Error('no') })
    server.request(7, 'workspace/configuration', { items: [{}, {}] })
    server.request(8, 'unknown/thing')
    server.request('s9', 'boom')
    await settle()
    const answer = (id: number | string) => server.received.find((m) => m.id === id)!
    expect(answer(7).result).toEqual([null, null])
    expect(answer(8).error.code).toBe(ErrorCodes.MethodNotFound)
    expect(answer('s9').error.message).toBe('no')
  })

  test('messages written one after another reach the server in that order', async () => {
    const { server, connection } = connect()
    for (let i = 0; i < 20; i++) connection.notify('n', { i })
    await settle()
    expect(server.sent('n').map((m) => m.params.i)).toEqual(Array.from({ length: 20 }, (_, i) => i))
  })

  test('when the server ends, waiting requests fail and later ones fail at once', async () => {
    const { server, connection } = connect()
    const closed: unknown[] = []
    connection.onClose((i) => closed.push(i))
    const waiting = connection.request('a', null)
    await settle()
    server.close(1)
    await expect(waiting).rejects.toThrow(/stopped before answering/)
    await expect(connection.request('b', null)).rejects.toThrow(/has stopped/)
    expect(closed).toEqual([{ code: 1, error: undefined }])
    expect(connection.closed).toBe(true)
  })

  test('shutdown asks politely first, then stops a server that does not answer', async () => {
    const polite = connect()
    polite.server.answers.set('shutdown', null)
    await polite.connection.shutdown(100)
    expect(polite.server.sent('exit')).toHaveLength(1)
    expect(polite.server.stopped).toBe(true)
    const stubborn = connect()
    await stubborn.connection.shutdown(30)
    expect(stubborn.server.sent('exit')).toHaveLength(0)
    expect(stubborn.server.stopped).toBe(true)
  })

  test('the server\'s own log is passed on line by line', () => {
    const lines: string[] = []
    const { server } = connect(undefined, (l) => lines.push(l))
    server.log('one\ntwo\r\n\nthree')
    expect(lines).toEqual(['one', 'two', 'three'])
  })
})
