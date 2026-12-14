// End-to-end check of Milestone 11 (plugins from git) in the real window, over
// CDP. Free (no Claude turns) and offline. Launch the app as described in
// e2e/chat.e2e.ts, then:
//   bun e2e/install.e2e.ts
//
// Makes a repository holding a plugin named "e2e-install" in a temporary folder and
// installs it through the Plugins panel into the real plugins folder. The native
// approval dialog can't be driven over CDP, so the loader's question is answered by the
// script while it runs. Covers: installing a tag (and a failed install leaving nothing
// behind), the question naming the source, checking for and applying an update,
// switching version, local changes blocking an update, and removing the plugin.

import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const store = (name: string) => `window.__tinkr.pinia._s.get('${name}')`
const plugins = store('plugins')
const settings = store('settings')
const results: string[] = []
const pass = (s: string) => (results.push('PASS ' + s), console.log('PASS', s))
async function until(label: string, expr: string, timeoutMs = 20_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(100)
  }
  const text = await js<string>(`document.querySelector('[data-testid=plugins-panel]')?.innerText ?? ''`)
  throw new Error(`timed out waiting for: ${label}\n${text.slice(0, 1500)}`)
}

const NAME = 'e2e-install'
const config = join(process.env.TINKR_CONFIG_DIR ?? join(homedir(), '.config', 'tinkr'))
const installed = join(config, 'plugins', NAME)
const staging = join(config, 'staging')
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-install-')))
const repo = join(base, 'repo')
const empty = join(base, 'empty')

// The test's repository, made without the machine's git settings (signing and the like).
writeFileSync(join(base, 'gitconfig'), '')
function git(dir: string, ...args: string[]) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' }
  const r = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: dir, env })
  if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr.toString()}`)
}
function commit(dir: string, message: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', message)
}
const code = (text: string) => `export function activate(api) {
  api.panels.register({ id: 'main', title: 'Installed', location: 'right', mount(el) { el.textContent = '${text}' } })
}
`
const panelText = `${plugins}.panels.get('${NAME}.main')?.el.textContent`

const panel = `document.querySelector('[data-testid=plugins-panel]')`
const item = `document.querySelector('[data-testid=plugins-panel] li[data-plugin="${NAME}"]')`
const click = (action: string) => js(`${item}.querySelector('[data-action=${action}]').click()`)
const type = (selector: string, value: string) =>
  js(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('input')) })()`)
async function install(url: string, version: string) {
  // The form is behind "Install from Git" in the panel's menu.
  if (!(await js<boolean>(`!!document.querySelector('[data-testid=plugin-install]')`))) {
    await js(`${panel}.querySelector('[data-action=plugins-more]').click()`)
    await sleep(100)
    await js(`document.querySelector('.context-menu [data-action=install-git]').click()`)
  }
  await sleep(100)
  await type('[data-testid=plugin-install] input.url', url)
  await type('[data-testid=plugin-install] input.version', version)
  await sleep(100)
  await js(`document.querySelector('[data-testid=plugin-install] [data-action=install]').click()`)
}

try {
  git(base, 'init', '-q', '-b', 'main', repo)
  commit(repo, 'First version', { 'plugin.json': JSON.stringify({ name: NAME, displayName: 'Install check', main: 'index.js' }), 'index.js': code('one') })
  git(repo, 'tag', 'v1')
  git(base, 'init', '-q', '-b', 'main', empty)
  commit(empty, 'No plugin here', { 'readme.txt': 'nothing' })
  if (existsSync(installed)) throw new Error(`${installed} already exists; remove it first`)

  await until('plugins ready', `!!window.__tinkr?.pluginLoader() && ${plugins}?.record('plugins')?.state === 'active'`, 30_000)
  // Answer the loader's question here, and keep what it asked.
  await js(`(() => { const l = window.__tinkr.pluginLoader(); window.__realApprove = l.approve; window.__asked = []
    l.approve = async (manifest, dir, request) => { window.__asked.push({ name: manifest.name, source: request.source }); return true } })()`)
  await js(`${store('layout')}.show('plugins')`)
  await until('panel', `!!${panel}?.offsetParent`)

  // 1. A repository without a plugin is refused and leaves nothing behind.
  await install(empty, '')
  await until('refusal', `${panel}.querySelector('[data-testid=plugin-install] [role=alert]')?.textContent.includes('plugin.json')`)
  if (existsSync(staging) && readdirSync(staging).length) throw new Error('the failed install left files in staging')
  pass('a repository without plugin.json is refused, with nothing left behind')

  // 2. Install a tag: asked about with its source, then running.
  await install(repo, 'v1')
  await until('active', `${plugins}.record('${NAME}')?.state === 'active' && ${panelText} === 'one'`)
  const asked = await js<{ name: string; source?: { url: string; ref: string } }[]>(`JSON.parse(JSON.stringify(window.__asked))`)
  if (asked.length !== 1 || asked[0].source?.url !== repo || asked[0].source.ref !== 'v1') throw new Error('unexpected question: ' + JSON.stringify(asked))
  if (!existsSync(join(installed, '.git')) || readdirSync(staging).length) throw new Error('not moved into place')
  await click('details') // where it came from, and updating it, are in the details
  await until('source shown', `${item}?.innerText.includes('tag v1')`)
  pass('installing a tag asks first (naming the repository), then the plugin runs')

  // 3. A newer version: "Change version" shows what differs; Update reloads the plugin.
  commit(repo, 'Second version', { 'index.js': code('two') })
  git(repo, 'tag', 'v2')
  await click('check')
  await until('pinned', `${item}.innerText.includes('Up to date')`)
  await click('version')
  await sleep(100)
  await type(`[data-testid=plugins-panel] li[data-plugin="${NAME}"] input[aria-label="Tag, branch or commit"]`, 'v2')
  await sleep(100)
  await js(`${item}.querySelector('form button').click()`)
  await until('plan', `!!${item}.querySelector('[data-testid=update-plan]')`)
  const plan = await js<string>(`${item}.querySelector('[data-testid=update-plan]').innerText`)
  if (!plan.includes('Second version') || !plan.includes('M index.js')) throw new Error('unexpected plan:\n' + plan)
  if ((await js(panelText)) !== 'one') throw new Error('the plugin changed before Update was clicked')
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  if (process.env.SCREENSHOT) writeFileSync(process.env.SCREENSHOT, Buffer.from(shot.result.data, 'base64'))
  await click('update')
  await until('updated', `${panelText} === 'two' && ${item}.innerText.includes('tag v2')`)
  pass('changing version lists the commits and files, and Update reloads the plugin')

  // 4. Changes made here block an update.
  writeFileSync(join(installed, 'index.js'), code('mine'))
  await until('reloaded', `${panelText} === 'mine'`)
  await click('check')
  await until('blocked', `${item}.querySelector('[role=alert]')?.textContent.includes('index.js')`)
  pass('local changes are named and not overwritten')

  // 5. Remove: the folder (with git's read-only files), the panel and the record go.
  await click('menu')
  await sleep(100)
  await js(`document.querySelector('.context-menu [data-action=remove]').click()`)
  await until('confirm', `!!${item}.querySelector('[data-action=confirm-remove]')`)
  await click('confirm-remove')
  await until('removed', `!${plugins}.record('${NAME}') && !${plugins}.panels.has('${NAME}.main') && !${settings}.source('${NAME}')`)
  if (existsSync(installed)) throw new Error('the folder is still there')
  if ((await js(`${settings}.approval('${NAME}')`)) !== null) throw new Error('the approval was kept')
  pass('removing deletes the folder and forgets the plugin')

  console.log(`\n${results.length} checks passed.`)
} finally {
  rmSync(installed, { recursive: true, force: true })
  await sleep(600) // let the watcher unload it
  await js(`(() => { const l = window.__tinkr.pluginLoader(); if (window.__realApprove) l.approve = window.__realApprove })()`).catch(() => {})
  await js(`(() => { const s = ${settings}; s.forgetPlugin('${NAME}'); return s.flush() })()`).catch(() => {})
  await js(`${store('layout')}.hide('plugins')`).catch(() => {})
  cdp.close()
  try {
    rmSync(base, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // Windows can keep a fresh folder locked for a while; not a failure.
  }
}
process.exit(0)
