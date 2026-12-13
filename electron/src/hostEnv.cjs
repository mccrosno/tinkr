// Undo an AppImage's own environment before starting terminals and programs: a port of `appimage_fixes`
// in src-tauri/src/programs.rs. A fix is [name, newValue | null]; null removes the variable.

/** The changes for an AppImage mounted at `appdir`, given the current variables (an object). */
function appimageFixes(appdir, vars) {
  appdir = appdir.replace(/\/+$/, '')
  if (!appdir.startsWith('/') || appdir.length < 2) return [] // "/" or a relative path would match everything
  const inside = (e) => e === appdir || e.startsWith(appdir + '/')
  const fixes = []
  for (const [name, value] of Object.entries(vars)) {
    if (value === undefined) continue
    if (['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD'].includes(name)) { fixes.push([name, null]); continue }
    // linuxdeploy's GTK script forces Adwaita whatever the user's theme is.
    if (name === 'GTK_THEME' && (value === 'Adwaita:dark' || value === 'Adwaita:light')) { fixes.push([name, null]); continue }
    if (!value.includes(appdir)) continue
    const kept = []
    for (const entry of value.split(':')) if (entry && !inside(entry) && !kept.includes(entry)) kept.push(entry)
    const cleaned = kept.join(':')
    if (cleaned !== value) fixes.push([name, cleaned === '' ? null : cleaned])
  }
  return fixes
}

/** The environment a child should get: `process.env` with the AppImage's changes undone, then `extra` on top. */
function childEnv(extra = {}, base = process.env) {
  const env = { ...base }
  if (base.APPDIR) for (const [name, value] of appimageFixes(base.APPDIR, base)) { if (value === null) delete env[name]; else env[name] = value }
  return { ...env, ...extra }
}

// macOS: an app opened from the Dock or Finder gets a short PATH, without Homebrew, npm or bun folders, so `gh` or `node` are not found.
// The login shell's PATH goes first instead (port of `login_shell_path` and `merge_paths`).
const PATH_MARK = '__TINKR_PATH__'

/** The PATH `shell` sets up as a login, interactive shell (the profile and rc files, where Homebrew, nvm and the like add their folders), or null if it could not be read within 5 seconds. */
function loginShellPath(shell, start = require('node:child_process').spawn) {
  return new Promise((resolve) => {
    let child
    try { child = start(shell, ['-l', '-i', '-c', `echo ${PATH_MARK}; printenv PATH; echo ${PATH_MARK}`], { stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return resolve(null) }
    let out = ''
    // A profile that waits for something would hold Tinkr's programs up: stop it.
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } resolve(null) }, 5000)
    child.stdout.on('data', (d) => { out += d })
    child.on('error', () => { clearTimeout(timer); resolve(null) })
    child.on('close', () => {
      clearTimeout(timer)
      // Profile scripts may print other things around it, so only what is between the marks counts.
      const inside = out.split(PATH_MARK)[1]?.trim()
      resolve(out.split(PATH_MARK).length >= 3 && inside ? inside : null)
    })
  })
}

/** `first`'s folders, then those of `then` that are not in it, as one PATH. */
function mergePaths(first, then) {
  const kept = []
  for (const entry of `${first}:${then}`.split(':')) if (entry && !kept.includes(entry)) kept.push(entry)
  return kept.join(':')
}

module.exports = { appimageFixes, childEnv, loginShellPath, mergePaths }
