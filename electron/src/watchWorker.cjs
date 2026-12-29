// One watch, on a thread of its own. On Linux Node watches recursively in JavaScript: it walks the
// whole folder first, and every deleted path loops over everything it tracks, which froze the window
// when that ran on the main thread.
const fs = require('node:fs')
const path = require('node:path')
const { parentPort, workerData } = require('node:worker_threads')

/** How long changes are collected before they're sent together. */
const BATCH_MS = 50

const { roots, recursive, skip } = workerData
const changed = new Set()
let timer

function flush() {
  timer = undefined
  parentPort.postMessage({ paths: [...changed] })
  changed.clear()
}

// Node asks about paths relative to the root, so a root that is itself inside a skipped folder is
// watched. Only what's *in* a skipped folder is left out: the folder coming or going is still seen.
const wanted = skip.map((s) => `/${s}/`)
const ignore = (relative) => {
  const p = `/${relative.replaceAll('\\', '/')}`
  const folders = p.slice(0, p.lastIndexOf('/') + 1)
  return wanted.some((w) => folders.includes(w))
}

try {
  for (const root of roots) {
    const watcher = fs.watch(root, { recursive, ...(skip.length && { ignore }) }, (_kind, name) => {
      changed.add(path.join(root, name ?? ''))
      timer ??= setTimeout(flush, BATCH_MS)
    })
    watcher.on('error', (e) => console.warn(`watching ${root}: ${e.message}`))
  }
  parentPort.postMessage({ ready: true })
} catch (e) {
  parentPort.postMessage({ failed: e.message })
}
