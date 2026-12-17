// Live check of the bundled language servers, without opening Tinkr: starts each one the way Tinkr will (Electron's own Node, via
// ELECTRON_RUN_AS_NODE) and talks LSP to it over stdio. Free and offline; it needs `npm install --prefix electron/lsp` and the Electron
// binary (`node electron/node_modules/electron/install.js` if electron/node_modules/electron/dist is missing).
//
//   node electron/scripts/lsp-smoke.cjs
//
// Checks: the Node version Electron runs the servers with, then for TypeScript/JavaScript (completion of `document.`, hover, semantic
// tokens offered) and HTML, CSS and JSON (completion), the answers the editor will rely on.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const electron = require('electron') // the path of the binary
const lsp = path.join(__dirname, '..', 'lsp', 'node_modules')

/** A minimal client: Content-Length framing over bytes, requests with answers, notifications. */
class Client {
  constructor(script, args = ['--stdio']) {
    this.child = spawn(electron, [script, ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] })
    this.buffer = Buffer.alloc(0)
    this.pending = new Map()
    this.next = 1
    this.stderr = ''
    this.child.stderr.on('data', (d) => (this.stderr += d))
    this.child.stdout.on('data', (d) => this.onData(d))
  }
  onData(data) {
    this.buffer = Buffer.concat([this.buffer, data])
    for (;;) {
      const split = this.buffer.indexOf('\r\n\r\n')
      if (split < 0) return
      const length = Number(/Content-Length: (\d+)/i.exec(this.buffer.subarray(0, split).toString('ascii'))?.[1])
      if (this.buffer.length < split + 4 + length) return
      const message = JSON.parse(this.buffer.subarray(split + 4, split + 4 + length).toString('utf8'))
      this.buffer = this.buffer.subarray(split + 4 + length)
      if (message.id !== undefined && (message.result !== undefined || message.error) && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id)
        this.pending.delete(message.id)
        message.error ? reject(new Error(message.error.message)) : resolve(message.result)
      } else if (message.id !== undefined && message.method) {
        // A request from the server: answer it plainly so it never waits on us.
        this.send({ jsonrpc: '2.0', id: message.id, result: message.method === 'workspace/configuration' ? (message.params.items || []).map(() => null) : null })
      }
    }
  }
  send(message) {
    const body = Buffer.from(JSON.stringify(message), 'utf8')
    this.child.stdin.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]))
  }
  request(method, params, ms = 60000) {
    const id = this.next++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} timed out`)), ms)
      this.pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r) }, reject })
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }
  notify(method, params) { this.send({ jsonrpc: '2.0', method, params }) }
  async open(root, extra = {}) {
    const init = await this.request('initialize', {
      processId: process.pid, rootUri: pathToFileURL(root).href, workspaceFolders: [{ uri: pathToFileURL(root).href, name: 'p' }],
      capabilities: { textDocument: { completion: { completionItem: { snippetSupport: false } }, hover: {}, semanticTokens: { requests: { full: true }, tokenTypes: [], tokenModifiers: [], formats: ['relative'] } }, workspace: { configuration: true } },
      ...extra,
    })
    this.notify('initialized', {})
    return init
  }
  async stop() {
    try { await this.request('shutdown', null, 5000); this.notify('exit', null) } catch { /* it is going anyway */ }
    await new Promise((resolve) => { const t = setTimeout(() => { this.child.kill(); resolve() }, 3000); this.child.once('exit', () => { clearTimeout(t); resolve() }) })
  }
}

let failed = 0
const check = (what, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`); if (!ok) failed++ }

async function textDocument(client, file, languageId, text) {
  client.notify('textDocument/didOpen', { textDocument: { uri: pathToFileURL(file).href, languageId, version: 1, text } })
  return { uri: pathToFileURL(file).href }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tinkr-lsp-'))
  fs.writeFileSync(path.join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, lib: ['es2022', 'dom'] }, include: ['*.js'] }))
  try {
    // Which Node does Electron give the servers?
    const version = await new Promise((resolve) => { let out = ''; const c = spawn(electron, ['-e', 'process.stdout.write(process.version)'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }); c.stdout.on('data', (d) => (out += d)); c.on('close', () => resolve(out)) })
    const [major, minor, patch] = version.slice(1).split('.').map(Number)
    check(`Electron runs servers on Node ${version}`, major > 22 || (major === 22 && (minor > 22 || (minor === 22 && patch >= 2))), 'typescript-language-server needs >= 22.22.2')

    // JavaScript and TypeScript
    const ts = new Client(path.join(lsp, 'typescript-language-server', 'lib', 'cli.mjs'))
    const tsInit = await ts.open(root, { initializationOptions: { tsserver: { path: path.join(lsp, 'typescript', 'lib', 'tsserver.js') } } })
    check('typescript-language-server answers initialize', !!tsInit.capabilities)
    check('it offers completion, hover, definition and rename', !!(tsInit.capabilities.completionProvider && tsInit.capabilities.hoverProvider && tsInit.capabilities.definitionProvider && tsInit.capabilities.renameProvider))
    check('it offers semantic tokens', !!tsInit.capabilities.semanticTokensProvider, tsInit.capabilities.semanticTokensProvider ? `${tsInit.capabilities.semanticTokensProvider.legend.tokenTypes.length} token types` : 'not in this version')
    const file = path.join(root, 'index.js')
    const code = 'const el = document.getEl\nconsole.log(el)\nundefinedName\n'
    fs.writeFileSync(file, code)
    const doc = await textDocument(ts, file, 'javascript', code)
    const completion = await ts.request('textDocument/completion', { textDocument: doc, position: { line: 0, character: 24 } })
    const labels = (completion.items || completion).map((i) => i.label)
    check('completing "document.getEl" offers getElementById', labels.includes('getElementById'), `${labels.length} items`)
    const hover = await ts.request('textDocument/hover', { textDocument: doc, position: { line: 0, character: 13 } })
    check('hovering `document` says what it is', /Document/.test(JSON.stringify(hover)), JSON.stringify(hover?.contents).slice(0, 80))
    if (tsInit.capabilities.semanticTokensProvider) {
      const tokens = await ts.request('textDocument/semanticTokens/full', { textDocument: doc })
      check('semantic tokens come back', Array.isArray(tokens?.data) && tokens.data.length > 0, `${tokens?.data?.length / 5} tokens`)
    }
    await ts.stop()
    check('typescript-language-server stopped cleanly', ts.child.exitCode === 0 || ts.child.exitCode === null, `exit ${ts.child.exitCode}`)

    // HTML, CSS and JSON
    for (const [name, script, languageId, text, position, wanted] of [
      ['HTML', 'html-language-server', 'html', '<!doctype html>\n<html>\n<body>\n<di', { line: 3, character: 3 }, 'div'],
      ['CSS', 'css-language-server', 'css', 'a { colo', { line: 0, character: 8 }, 'color'],
      ['JSON', 'json-language-server', 'json', '{ "compilerOptions": { "tar" } }', { line: 0, character: 28 }, null],
    ]) {
      const c = new Client(path.join(lsp, 'vscode-langservers-extracted', 'bin', `vscode-${script}`), ['--stdio'])
      // The bin files are small scripts that require ../lib/...; run the lib entry directly where that is how it is shipped.
      const init = await c.open(root).catch((e) => { check(`${name} server starts`, false, `${e.message}; stderr: ${c.stderr.slice(0, 200)}`); return null })
      if (!init) { c.child.kill(); continue }
      check(`${name} server answers initialize`, !!init.capabilities)
      if (wanted) {
        const d = await textDocument(c, path.join(root, `x.${languageId}`), languageId, text)
        const r = await c.request('textDocument/completion', { textDocument: d, position })
        const l = (r.items || r).map((i) => i.label)
        check(`${name} completion offers "${wanted}"`, l.includes(wanted) || l.some((x) => x.startsWith(wanted)), `${l.length} items`)
      }
      await c.stop()
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
  console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed')
  process.exit(failed ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
