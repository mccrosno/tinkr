// Which folder a language server should treat as the project for a file. A monorepo has many `tsconfig.json` files and each belongs to
// its own project, so the open folder alone is the wrong answer: the nearest folder above the file that holds a marker file wins.

import { isInside, joinPath, parentOf, samePath } from '../../workspace/fs'

/** Folders walked up at most, for a file outside the open folder (there is no folder to stop at). */
const MAX_LEVELS = 12

/**
 * The project folder for `path`: the nearest folder (from the file's own up to the open folder) that has one of `markers`; the open folder
 * when none does; for a file outside the open folder, the nearest such folder or null (then the server works on the single file).
 * `exists` says whether a file or folder is there.
 */
export async function findProjectRoot(path: string, openFolder: string | null, markers: string[], exists: (path: string) => Promise<boolean>): Promise<string | null> {
  const inside = !!openFolder && isInside(path, openFolder)
  let dir = parentOf(path)
  for (let level = 0; level < MAX_LEVELS; level++) {
    for (const marker of markers) if (await exists(joinPath(dir, marker))) return dir
    if (inside && samePath(dir, openFolder!)) return openFolder
    const up = parentOf(dir)
    if (up === dir) break
    if (inside && !isInside(up, openFolder!)) break
    dir = up
  }
  return inside ? openFolder : null
}
