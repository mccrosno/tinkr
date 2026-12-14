// What tauri-plugin-fs answers, behind the scope. Every path goes through `scope.guard` first.
const fs = require('node:fs')
const path = require('node:path')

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
    /** One event per change, in notify's shape: { type, paths, attrs }. The UI only looks at `paths` and skips `access`. */
    watch(paths, recursive, channel) {
      let index = 0
      const rid = nextRid++
      const list = paths.map((root) => fs.watch(scope.guard(root), { recursive }, (kind, name) =>
        send(channel, index++, { type: kind === 'rename' ? { create: { kind: 'any' } } : { modify: { kind: 'any' } }, paths: [path.join(root, name ?? '')], attrs: {} })))
      watchers.set(rid, list)
      return rid
    },
    close(rid) { for (const w of watchers.get(rid) ?? []) w.close(); watchers.delete(rid) },
    closeAll() { for (const rid of [...watchers.keys()]) this.close(rid) },
  }
}
module.exports = { createFsHost, statOf }
