// A chat project's own folder (`home`): what the app and the sidecar both need to agree on.
// Pure. The sidecar checks again against the real files (sidecar/src/chatProject.ts).

/** What the Gallery shows; every other file at the top of the folder is a document. */
export const PROJECT_MEDIA = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg',
  'mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac',
  'mp4', 'webm',
  'html', 'htm',
]

/** Where what is kept from a chat goes. */
export const GALLERY_FOLDER = 'gallery'

/** The most document names a chat is told. */
export const DOCUMENTS_TOLD = 50

export const isProjectMedia = (name: string) => name.includes('.') && PROJECT_MEDIA.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase())

/** Files an agent started in the folder would take as its instructions. */
const INSTRUCTION_FILES = ['claude.md', 'claude.local.md', 'agents.md', 'agents.override.md', 'gemini.md', 'grok.md']

/**
 * A part of a path that makes an edit worth asking about, even in the project folder: a
 * dot-folder or dot-file, a file agents read as instructions, a startup or shell profile
 * folder, and the spellings Windows would read as one of those (a short name like GIT~1,
 * a trailing dot or space, a stream after a colon).
 */
export function isGuardedPart(part: string): boolean {
  const name = part.toLowerCase().replace(/[. ]+$/, '')
  return (
    part.startsWith('.') ||
    part.includes(':') ||
    /~\d/.test(part) ||
    INSTRUCTION_FILES.includes(name) ||
    name === 'startup' ||
    name === 'powershell' ||
    name === 'windowspowershell'
  )
}

/** What Tinkr's own data folders are called, now and before 1.0. */
const APP_FOLDERS = ['io.github.mccrosno.tinkr', 'dev.tinkr.app']

const partsOf = (path: string) => path.split(/[\\/]+/).filter(Boolean)

/**
 * Why a folder can't be a project's folder, or null if it can. Judged on its spelling:
 * `userHome` is the user's home folder.
 */
export function folderProblem(folder: string, userHome: string | null): string | null {
  const windows = /^[a-zA-Z]:[\\/]/.test(folder)
  // "//server" and "/\server" are network paths to Windows.
  if (!windows && !(folder.startsWith('/') && !/^\/[\\/]/.test(folder))) return 'it has to be a full path on this computer'
  const fold = (p: string) => (windows ? p.toLowerCase() : p)
  const parts = partsOf(folder).map(fold)
  if (parts.some((p) => p === '..' || p === '.')) return 'it has to be a full path without ".." in it'
  if (parts.length <= (windows ? 1 : 0)) return "a drive's root is too wide"
  if (partsOf(folder).some((p) => p.startsWith('.'))) return "it can't be a folder whose name starts with a dot, or be inside one"
  // Everything in the folder would count as ordinary, so it can't itself be a place for
  // startup or profile files, or one of Tinkr's own.
  if (partsOf(folder).slice(windows ? 1 : 0).some(isGuardedPart)) return 'it is a folder for settings or startup files'
  if (parts.some((p) => APP_FOLDERS.includes(p.toLowerCase()))) return "it is one of Tinkr's own folders"
  if (userHome) {
    const home = partsOf(userHome).map(fold)
    const under = (path: string[]) => path.length <= parts.length && path.every((p, i) => p === parts[i])
    if (parts.length <= home.length && parts.every((p, i) => p === home[i])) return 'your home folder, or one above it, is too wide'
    // AppData, and Local or Roaming in it, hold every program's settings.
    if (under([...home, fold('AppData')]) && parts.length <= home.length + 2) return 'it holds the settings of your programs, which is too wide'
  }
  return null
}

/** Where "Create folder" puts a new one. */
export function defaultFolder(userHome: string, name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[. ]+|[. ]+$/g, '').slice(0, 60) || 'Project'
  const sep = userHome.includes('\\') ? '\\' : '/'
  return [userHome.replace(/[\\/]+$/, ''), 'Tinkr Projects', safe].join(sep)
}
