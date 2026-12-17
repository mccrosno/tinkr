// Files are named by URI in the protocol, and servers are picky about how: VS Code writes `file:///c%3A/Users/me/a%20b.ts` (a lower
// case drive letter with its colon escaped), and a server that is given another spelling of the same file may treat it as a different
// file, so a file's errors would never show. All conversion between Tinkr's paths and URIs happens here, so there is one spelling.

/** A file that has no place yet (a tab that was never saved): "untitled:3". */
export const isUntitledPath = (path: string) => path.startsWith('untitled:')

const isWindowsPath = (path: string) => /^[a-zA-Z]:/.test(path) || path.startsWith('\\\\') || path.startsWith('//')

/** Escapes each part of a path, keeping the slashes. */
const escapeParts = (parts: string[]) => parts.map((p) => encodeURIComponent(p).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/')

/** The URI of a file: `C:\a b\c.ts` is `file:///c%3A/a%20b/c.ts`, `/home/me/c.ts` is `file:///home/me/c.ts`, `\\server\share\c.ts` is `file://server/share/c.ts`. */
export function pathToUri(path: string): string {
  if (isUntitledPath(path)) return path
  if (!isWindowsPath(path)) return `file://${escapeParts(path.split('/'))}`
  const normal = path.replace(/\\/g, '/')
  const drive = /^([a-zA-Z]):(\/|$)/.exec(normal)
  if (drive) return `file:///${drive[1].toLowerCase()}%3A/${escapeParts(normal.slice(drive[0].length).split('/'))}`
  // \\server\share\file
  const [host, ...rest] = normal.replace(/^\/\//, '').split('/')
  return `file://${host.toLowerCase()}/${escapeParts(rest)}`
}

/**
 * The path a file URI names, the way Windows or the other systems write it (`C:\a\b.ts`, `\\server\share\b.ts` or `/a/b.ts`), or
 * null for a URI that is not a file (`untitled:`, `git:`, `https:`). An `untitled:` URI comes back as it is.
 */
export function uriToPath(uri: string): string | null {
  if (isUntitledPath(uri)) return uri
  if (!uri.startsWith('file://')) return null
  const rest = uri.slice('file://'.length)
  const slash = rest.indexOf('/')
  const host = slash < 0 ? rest : rest.slice(0, slash)
  const pathPart = slash < 0 ? '' : rest.slice(slash)
  let decoded: string
  try {
    decoded = decodeURIComponent(pathPart)
  } catch {
    return null
  }
  const drive = /^\/([a-zA-Z]):(\/|$)/.exec(decoded)
  if (drive) return `${drive[1].toUpperCase()}:${decoded.slice(3).replace(/\//g, '\\') || '\\'}`
  if (host && host !== 'localhost') return `\\\\${host}${decoded.replace(/\//g, '\\')}`
  return decoded
}
