// Installers with Electron, beside `bun run release` (Tauri): builds the page and the sidecar, puts the sidecar where the
// package takes it from, and runs electron-builder. Needs `npm ci --prefix electron` first.
//   bun run release:electron [--dir]      (--dir: an unpacked app only, for a quick look)
import { cp, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')
const electron = join(root, 'electron')
const run = async (cmd: string[], cwd = root) => {
  const p = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  if ((await p.exited) !== 0) throw new Error(`${cmd.join(' ')} failed`)
}

await run(['bun', 'x', 'vite', 'build'])
await run(['bun', 'run', 'build:sidecar'])

// The sidecar build names its file for Tauri (tinkr-sidecar-<triple>); the package wants one plain name.
const triple = (await Bun.$`rustc --print host-tuple`.text().catch(() => '')).trim()
const ext = process.platform === 'win32' ? '.exe' : ''
const binaries = join(root, 'src-tauri', 'binaries')
const built = (await readdir(binaries)).find((f) => f === `tinkr-sidecar-${triple}${ext}`) ?? (await readdir(binaries)).find((f) => f.startsWith('tinkr-sidecar-'))
if (!built) throw new Error(`no compiled sidecar in ${binaries}`)
const stage = join(electron, 'stage')
await rm(stage, { recursive: true, force: true })
await mkdir(stage, { recursive: true })
await cp(join(binaries, built), join(stage, `tinkr-sidecar${ext}`))

// The version is the repository's one (package.json), so an installer can't disagree with the app.
const version = (await Bun.file(join(root, 'package.json')).json()).version as string
const args = ['--config', 'electron-builder.yml', `-c.extraMetadata.version=${version}`, ...process.argv.slice(2)]
await run([join(electron, 'node_modules', '.bin', process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder'), ...args], electron)
