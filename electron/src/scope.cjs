// What tauri-plugin-fs's scope does: the page may only touch the config folder, folders opened with
// `open_project` / `allow_folder`, and single files allowed with `allow_file` (until the app closes).
const path = require('node:path')

function createScope(initialDirs) {
  const dirs = initialDirs.map((d) => path.resolve(d))
  const files = new Set()
  const inside = (root, p) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
  return {
    allowDir: (d) => { dirs.push(path.resolve(d)) },
    allowFile: (f) => { files.add(path.resolve(f)) },
    allowed(p) { const abs = path.resolve(p); return dirs.some((d) => inside(d, abs)) || files.has(abs) },
    /** Returns `p` if the page may use it, else throws the string the UI will see. */
    guard(p) { if (!this.allowed(p)) throw `forbidden path: ${p}`; return p },
    inside,
  }
}
module.exports = { createScope }
