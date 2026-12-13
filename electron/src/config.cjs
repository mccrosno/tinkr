// config.json (last and recent projects; port of the parts of src-tauri/src/config.rs the page uses).
const fs = require('node:fs')
const path = require('node:path')

const MAX_RECENT = 10
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
const key = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)

function createConfig(appConfigDir) {
  const file = path.join(appConfigDir, 'config.json')
  const load = () => {
    try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); return { lastProject: c.lastProject ?? null, recentProjects: [...new Map((c.recentProjects ?? []).map((p) => [key(p), p])).values()] } }
    catch { return { lastProject: null, recentProjects: [] } }
  }
  return {
    /** Folders that no longer exist are left out. */
    get() { const c = load(); return { lastProject: c.lastProject && isDir(c.lastProject) ? c.lastProject : null, recentProjects: c.recentProjects.filter(isDir) } },
    /** Remember `p` as the last and most recent project, without duplicates. */
    remember(p) {
      const c = load()
      c.lastProject = p
      c.recentProjects = [p, ...c.recentProjects.filter((r) => key(r) !== key(p))].slice(0, MAX_RECENT)
      fs.mkdirSync(appConfigDir, { recursive: true })
      fs.writeFileSync(file, JSON.stringify(c, null, 2))
    },
    /** `close_project`: forget the last project; it stays in the recent list. */
    forget() {
      const c = load()
      c.lastProject = null
      fs.mkdirSync(appConfigDir, { recursive: true })
      fs.writeFileSync(file, JSON.stringify(c, null, 2))
    },
  }
}
module.exports = { createConfig, isDir }
