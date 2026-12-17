// What shows behind the window (`plugin:window|set_effects`), and the choice of a screen to share. The page sends Tauri's payload:
// `{ effects: ['blur' | 'acrylic' | 'mica'] }`, or null to clear.

/**
 * The Windows 11 material for the effects asked for: Electron has "acrylic" and "mica", and no plain blur, so "blur" becomes acrylic
 * (a stronger tint than the Rust build's undocumented blur). Nothing asked for = 'none'.
 */
function materialOf(value) {
  const list = value && Array.isArray(value.effects) ? value.effects : []
  for (const e of list) {
    if (e === 'mica') return 'mica'
    if (e === 'acrylic' || e === 'blur') return 'acrylic'
  }
  return 'none'
}

/** 'dark' | 'light' | null (follow the system), as `nativeTheme.themeSource`. */
function themeSource(value) {
  return value === 'dark' || value === 'light' ? value : 'system'
}

/** The origin of an address as `permits` wants it. `new URL(...).origin` is "null" for a scheme like tinkr-app:, so it is built from the parts. */
function originOf(url) {
  try { const u = new URL(url); return `${u.protocol}//${u.host}` } catch { return '' }
}

/** The permissions the app's own page may be granted. Everything else, and every other page, is refused. */
const APP_PERMISSIONS = ['notifications', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']
/**
 * Is this a microphone and nothing else? Chromium asks for "media" with the kinds wanted (`mediaTypes` when asking, `mediaType` when
 * only checking). A request that also wants the camera, or doesn't say, is refused: dictation needs audio and nothing more.
 */
function audioOnly(details) {
  const kinds = Array.isArray(details?.mediaTypes) ? details.mediaTypes : details?.mediaType ? [details.mediaType] : []
  return kinds.length > 0 && kinds.every((k) => k === 'audio')
}

/** `devOrigin` is the dev server's, when the app is run from one. `details` is Electron's, for the permissions that have kinds (the microphone). */
function permits(permission, origin, devOrigin = null, details = null) {
  origin = String(origin ?? '').replace(/\/$/, '') // Electron gives "tinkr-app://localhost/"
  const app = origin === 'tinkr-app://localhost' || (!!devOrigin && origin === devOrigin)
  if (!app) return false
  if (permission === 'media') return audioOnly(details)
  return APP_PERMISSIONS.includes(permission)
}

/** Is the window solid rather than see-through? See-through (the compositor or the system blurs behind it) unless TINKR_OPAQUE=1. */
function windowIsOpaque(platform, env) {
  return env.TINKR_OPAQUE === '1'
}

module.exports = { windowIsOpaque, materialOf, themeSource, permits, originOf, APP_PERMISSIONS }
