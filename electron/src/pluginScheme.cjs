// The `tinkr-plugin://localhost/<plugin>/<version>/<path>` scheme: a port of the rules in
// src-tauri/src/plugins.rs (`resolve`, `resolve_in`, `plugin_name`, `content_type`). Pure: no Electron here, so it is tested alone.
const fs = require('node:fs')
const path = require('node:path')

/** Plugin folder names: letters, digits, `-`, `_`, `.` (not starting with a dot). */
function pluginName(name) {
  return name && !name.startsWith('.') && /^[A-Za-z0-9._-]+$/.test(name) ? name : null
}

function decode(segment) {
  try { return decodeURIComponent(segment) } catch { return null }
}

/** `/<plugin>/<version>/<rest...>` inside `root`, or null for anything that could leave the plugin's folder. */
function resolve(root, urlPath) {
  const parts = urlPath.split('/').slice(1)
  const plugin = parts.length ? decode(parts[0]) : null
  if (plugin === null || pluginName(plugin) === null || parts.length < 2) return null // [1] is the version: only there to make the URL new on each reload
  let out = path.join(root, plugin)
  let any = false
  for (const raw of parts.slice(2)) {
    const segment = decode(raw)
    // Only a plain name is safe: no '', '.', '..', separators (an escaped slash is one bad segment), drive letters.
    if (!segment || segment === '.' || segment === '..' || /[\\/]/.test(segment) || /^[A-Za-z]:/.test(segment) || segment.includes('\0')) return null
    out = path.join(out, segment)
    any = true
  }
  return any ? out : null
}

/** `resolve` in whichever folder holds the plugin: `plugins`, or `themes` if `plugins` has no folder of that name. */
function resolveIn(plugins, themes, urlPath) {
  const name = decode(urlPath.split('/')[1] ?? '')
  if (name === null || pluginName(name) === null) return null
  const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }
  const root = !isDir(path.join(plugins, name)) && isDir(path.join(themes, name)) ? themes : plugins
  return resolve(root, urlPath)
}

const TYPES = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', html: 'text/html', wasm: 'application/wasm' }
const contentType = (file) => TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream'

/** The handler for `protocol.handle('tinkr-plugin', ...)`: a Response, never a throw. */
function serve(pluginsDir, themesDir, requestUrl) {
  const headers = (type) => ({ 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-store' }) // modules need CORS; hot reload needs fresh files
  const file = resolveIn(pluginsDir, themesDir, new URL(requestUrl).pathname)
  if (!file) return new Response('bad plugin path', { status: 400, headers: headers('text/plain') })
  try { return new Response(fs.readFileSync(file), { status: 200, headers: headers(contentType(file)) }) }
  catch { return new Response('not found', { status: 404, headers: headers('text/plain') }) }
}

module.exports = { pluginName, resolve, resolveIn, contentType, serve }
