// Moving a Claude chat to another working folder. Claude Code keeps each chat's transcript in
// a directory named after the folder, and resumes one only from there. Its own `/cd` works
// only in a terminal, so Tinkr moves the file itself.

import { readdir, readFile, realpath, rename, rm, stat, utimes, writeFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const claudeProjects = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects')

/** The directory name Claude Code gives a folder. Longer ones get a hash Tinkr doesn't copy. */
export function folderKey(folder: string): string {
  const key = folder.replace(/[^a-zA-Z0-9]/g, '-')
  if (key.length > 200) throw new Error("that folder's path is too long to move a chat to")
  return key
}

/**
 * The transcript as it should read in `folder`. File checkpoints are left out: they name
 * files relative to the old folder, so a later rewind would write them into the new one.
 */
export function inFolder(transcript: string, folder: string): string {
  return transcript
    .split('\n')
    .flatMap((line) => {
      let entry: Record<string, unknown>
      try {
        entry = JSON.parse(line)
      } catch {
        return [line] // the last line's end, or one cut off: kept as it is
      }
      if (entry.type === 'file-history-snapshot') return []
      return [typeof entry.cwd === 'string' ? JSON.stringify({ ...entry, cwd: folder }) : line]
    })
    .join('\n')
}

export async function moveChatFolder(sessionId: string, to: string, projects = claudeProjects()) {
  if (!/^[\w-]+$/.test(sessionId)) throw new Error("that isn't a chat's id") // it becomes a file name
  // As the CLI sees it: links followed, and it must be there.
  const folder = await realpath(to).catch(() => null)
  if (!folder || !(await stat(folder)).isDirectory()) throw new Error(`${to} isn't a folder`)

  let from: string | null = null
  for (const dir of await readdir(projects).catch(() => [])) {
    if (await stat(join(projects, dir, `${sessionId}.jsonl`)).catch(() => null)) {
      from = join(projects, dir)
      break
    }
  }
  if (!from) throw new Error("that chat's saved file can't be found")
  const target = join(projects, folderKey(folder))
  // Windows ignores case, and so does the same directory spelled two ways.
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)
  if (same(from, target)) throw new Error('the chat is already in that folder')

  const source = join(from, `${sessionId}.jsonl`)
  const before = await stat(source)
  await mkdir(target, { recursive: true })
  // `wx`: never over a chat that is already there.
  const destination = join(target, `${sessionId}.jsonl`)
  await writeFile(destination, inFolder(await readFile(source, 'utf8'), folder), { flag: 'wx' })
  // The same place in the chat list as before.
  await utimes(destination, before.atime, before.mtime)
  // Sub-agents' transcripts and long tool results live beside it, in a directory of its name.
  if (await stat(join(from, sessionId)).catch(() => null)) await rename(join(from, sessionId), join(target, sessionId))
  await rm(source)
}
