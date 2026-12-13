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

module.exports = { appimageFixes, childEnv }
