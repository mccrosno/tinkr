// What tauri-plugin-fs answers, behind the scope. Every path goes through `scope.guard` first.
const fs = require('node:fs')
const path = require('node:path')
const { Worker } = require('node:worker_threads')

const statOf = (p) => {
  const s = fs.statSync(p)
  return { isFile: s.isFile(), isDirectory: s.isDirectory(), isSymlink: false, size: s.size, mtime: s.mtimeMs, atime: s.atimeMs, birthtime: s.birthtimeMs, readonly: false, fileAttributes: null, dev: s.dev, ino: s.ino, mode: s.mode, nlink: s.nlink, uid: s.uid, gid: s.gid, rdev: s.rdev, blksize: s.blksize, blocks: s.blocks }
}

/** Errors reach the page as plain strings, like Tauri's: the UI reads text such as "No such file". */
const wrap = (fn) => (...a) => { try { return fn(...a) } catch (e) { throw typeof e === 'string' ? e : (e && e.message ? e.message : String(e)) } }

function createFsHost(scope, send) {
  const watchers = new Map()
  let nextRid = 1
  return {
    exists: wrap((p) => scope.allowed(p) && fs.existsSync(p)),
    readDir: wrap((p) => fs.readdirSync(scope.guard(p), { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), isSymlink: e.isSymbolicLink() }))),
    read: wrap((p) => fs.readFileSync(scope.guard(p))),
    stat: wrap((p) => statOf(scope.guard(p))),
    mkdir: wrap((p, recursive) => { fs.mkdirSync(scope.guard(p), { recursive: !!recursive }) }),
    remove: wrap((p, recursive) => { fs.rmSync(scope.guard(p), { recursive: !!recursive, force: false }) }),
    rename: wrap((a, b) => { fs.renameSync(scope.guard(a), scope.guard(b)) }),
    /** `createNew`: fail with "EEXIST" instead of replacing a file that is already there (one 'wx' check, so nothing can slip in between). */
    write: wrap((p, bytes, options) => { fs.writeFileSync(scope.guard(p), Buffer.from(bytes), { flag: options?.createNew ? 'wx' : 'w' }) }),
    /**
     * Messages are in notify's shape, { type, paths, attrs }, each with the paths that changed in a short while.
     * Watching runs on a worker thread; `skip` is folders whose contents aren't watched.
     * Resolves once the folders are being watched.
     */
    async watch(paths, recursive, channel, skip = []) {
      const roots = wrap(() => paths.map((p) => scope.guard(p)))()
      const rid = nextRid++
      const worker = new Worker(path.join(__dirname, 'watchWorker.cjs'), { workerData: { roots, recursive: !!recursive, skip } })
      watchers.set(rid, worker)
      let index = 0
      return new Promise((resolve, reject) => {
        const fail = (message) => { this.close(rid); reject(message) }
        worker.on('message', (m) => {
          if (m.ready) resolve(rid)
          else if (m.failed) fail(m.failed)
          else if (watchers.has(rid)) send(channel, index++, { type: { modify: { kind: 'any' } }, paths: m.paths, attrs: {} })
        })
        worker.on('error', (e) => { console.warn(`file watching stopped: ${e.message}`); fail(e.message) })
        worker.on('exit', () => reject('file watching stopped')) // does nothing once resolved
      })
    },
    close(rid) { watchers.get(rid)?.terminate(); watchers.delete(rid) },
    closeAll() { for (const rid of [...watchers.keys()]) this.close(rid) },
  }
}
module.exports = { createFsHost, statOf }
