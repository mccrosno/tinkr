// The git branch of the open folder, for the title bar. Read from `.git/HEAD` with the app's
// ordinary file access, so anything outside the opened folder is refused and shows nothing
// (a worktree whose git folder is elsewhere, for one).

import { joinPath, type FileSystem } from '../workspace/fs'

/** The branch name, a short commit id when none is checked out, or null if it can't be told. */
export async function readGitBranch(root: string, fs: Pick<FileSystem, 'readText'>): Promise<string | null> {
  const dot = joinPath(root, '.git')
  const read = (path: string) => fs.readText(path).catch(() => null)
  let head = await read(joinPath(dot, 'HEAD'))
  if (head === null) {
    // In a worktree or submodule `.git` is a file saying where the git folder is.
    const dir = (await read(dot))?.match(/^gitdir:\s*(.+?)\s*$/m)?.[1]
    if (dir) head = await read(joinPath(/^([a-zA-Z]:|[\\/])/.test(dir) ? dir : joinPath(root, dir), 'HEAD'))
  }
  const text = head?.trim() ?? ''
  const branch = text.match(/^ref:\s*refs\/heads\/(.+)$/)?.[1]
  if (branch) return branch
  return /^[0-9a-f]{40,}$/i.test(text) ? text.slice(0, 8) : null
}

/** Is a changed path the open folder's HEAD (a branch was switched)? */
export const isHeadFile = (path: string) => /[\\/]\.git([\\/]HEAD)?$/.test(path)
