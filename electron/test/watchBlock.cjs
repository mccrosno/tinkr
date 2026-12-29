// Run by watch.test.ts with Electron as Node, so the watcher is the one the app has: deletes 2,000 of
// 80,000 watched files and prints how long the main thread was held up, as one line of JSON.
//   watchBlock.cjs <ignored|normal> [fsHost.cjs]
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const kind = process.argv[2]
const { createFsHost } = require(process.argv[3] ?? path.join(__dirname, '../src/fsHost.cjs'))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tinkr-watch-'))
const top = path.join(root, kind === 'ignored' ? 'node_modules' : 'src')
const folder = (i) => path.join(top, `d${i}`)

async function main() {
  for (let d = 0; d < 400; d++) {
    fs.mkdirSync(folder(d), { recursive: true })
    for (let f = 0; f < 200; f++) fs.closeSync(fs.openSync(path.join(folder(d), `f${f}`), 'w'))
  }
  const doomed = Array.from({ length: 10 }, (_, d) => folder(d))
  const seen = new Set()
  const host = createFsHost({ guard: (p) => p }, (_channel, _index, event) => event.paths.forEach((p) => seen.add(p)))

  let worst = 0
  let last = performance.now()
  const tick = setInterval(() => {
    const now = performance.now()
    worst = Math.max(worst, now - last)
    last = now
  }, 5)
  const until = async (done) => { while (!done()) await new Promise((r) => setTimeout(r, 50)) }

  await host.watch([root], true, 1, ['node_modules'])
  // Another process deletes, so only the watching is timed here.
  await new Promise((r) => spawn('rm', ['-rf', ...doomed]).on('exit', r))
  // A file made afterwards is reported once the watcher has caught up.
  const marker = path.join(root, 'done')
  fs.writeFileSync(marker, '')
  await until(() => seen.has(marker))
  clearInterval(tick)
  host.closeAll()
  console.log(JSON.stringify({ worst: Math.round(worst), deleted: [...seen].filter((p) => doomed.some((d) => p.startsWith(d + path.sep))).length }))
}

main().finally(() => fs.rmSync(root, { recursive: true, force: true }))
