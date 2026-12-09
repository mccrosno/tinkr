// The agent's open_file: show a file of the open folder in Tinkr's editor, as a click on a
// link in the chat does. Only inside the open folder: a file elsewhere is opened by the user,
// who is asked about it (see openFile.ts), and the agent doesn't get to choose that.

import { isInside } from './worktreeRecords'
import { joinPath } from '../workspace/fs'

export interface OpenFileAsk {
  path: string
  line?: number
}

/** Opens the file; false if it couldn't be (the reason is the user's to see in Tinkr). */
export type OpenFile = (path: string, line: number | null) => Promise<boolean>

const SEPARATOR = /[\\/]/
const isAbsolute = (p: string) => /^([a-zA-Z]:[\\/]|[\\/])/.test(p)

export async function openFileTool(ask: OpenFileAsk, root: string | null, open: OpenFile) {
  const given = ask.path.trim()
  if (!root) return { text: 'No folder is open in Tinkr, so there is nothing to open a file from.', isError: true }
  if (!given) return { text: 'Give the `path` of the file.', isError: true }
  // Relative paths are the open folder's. `..` is not followed out of it.
  const path = isAbsolute(given) ? given : joinPath(root, given)
  if (path.split(SEPARATOR).includes('..') || !isInside(path, root)) {
    return { text: `${given} isn’t inside the open folder (${root}). Tinkr only opens files outside it when the user clicks them.`, isError: true }
  }
  const line = Number.isInteger(ask.line) && ask.line! > 0 ? ask.line! : null
  return (await open(path, line))
    ? { text: `Opened ${path}${line ? ` at line ${line}` : ''} in the editor.`, isError: false }
    : { text: `Tinkr couldn’t open ${path}. It may not exist, or may be a file the editor can’t show.`, isError: true }
}
