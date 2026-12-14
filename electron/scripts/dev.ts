// The app with hot reload: starts Vite, waits for it, then Electron pointed at it. Extra arguments go to Electron
//   bun run app [--remote-debugging-port=9222]   (set TINKR_CONFIG_DIR to use a copy of the config folder)
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')
const PORT = Number(process.env.TINKR_DEV_PORT ?? 1420) // another copy beside this one needs its own
const vite = Bun.spawn(['bun', 'x', 'vite', '--port', String(PORT), '--strictPort'], { cwd: root, stdout: 'inherit', stderr: 'inherit' })
const stop = () => { vite.kill() }
process.on('SIGINT', () => { stop(); process.exit(130) })

const url = `http://localhost:${PORT}`
for (let i = 0; i < 120; i++) {
  if (await fetch(url).then((r) => r.ok, () => false)) break
  await Bun.sleep(500)
}
const electron = Bun.spawn([join(root, 'electron', 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'), '.', ...process.argv.slice(2)], {
  cwd: join(root, 'electron'), stdout: 'inherit', stderr: 'inherit', env: { ...process.env, TINKR_DEV_URL: url },
})
const code = await electron.exited
stop()
process.exit(code)
