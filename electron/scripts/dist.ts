// Installers: builds the page and the sidecar, puts the sidecar where the package takes it from, and runs
// electron-builder. Needs `npm ci --prefix electron` and `npm ci --prefix electron/lsp --ignore-scripts` (the language servers) first.
//   bun run release [--dir]      (--dir: an unpacked app only, for a quick look)
import { cp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')
const electron = join(root, 'electron')
const run = async (cmd: string[], cwd = root) => {
  const p = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  if ((await p.exited) !== 0) throw new Error(`${cmd.join(' ')} failed`)
}

await run(['bun', 'x', 'vite', 'build'])
await run(['bun', 'run', 'build:sidecar'])

const ext = process.platform === 'win32' ? '.exe' : ''
const built = join(root, 'sidecar', 'dist', `tinkr-sidecar${ext}`)
if (!(await Bun.file(built).exists())) throw new Error(`no compiled sidecar at ${built}`)
const stage = join(electron, 'stage')
await rm(stage, { recursive: true, force: true })
await mkdir(stage, { recursive: true })
await cp(built, join(stage, `tinkr-sidecar${ext}`))

// The version is the repository's one (package.json), so an installer can't disagree with the app.
const version = (await Bun.file(join(root, 'package.json')).json()).version as string
const args = ['--config', 'electron-builder.yml', `-c.extraMetadata.version=${version}`, ...process.argv.slice(2)]
await run([join(electron, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'), ...args], electron)
