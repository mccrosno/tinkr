// Suggesting the open folder's files while "@" is being typed in the message box. Picking
// one puts `@path` in the message, which tells Claude which file is meant.

import { matchFiles, RESULT_LIMIT } from '../app/paletteSearch'
import { baseName, relativeTo } from '../workspace/fs'

export interface Mention {
  /** Where the "@" is, and where the word it starts ends. */
  start: number
  end: number
  /** What has been typed after the "@", up to the cursor. */
  query: string
}

export interface FileSuggestion {
  name: string
  /** The path in the folder, with forward slashes: what goes in the message. */
  relative: string
}

/**
 * The "@" word the cursor is in, if any. The "@" must start a word, so an email address
 * doesn't count.
 */
export function mentionAt(text: string, caret: number): Mention | null {
  const typed = /(?:^|\s)@([^\s@"]*)$/.exec(text.slice(0, caret))
  if (!typed) return null
  const query = typed[1]!
  const rest = /^[^\s]*/.exec(text.slice(caret))![0]
  return { start: caret - query.length - 1, end: caret + rest.length, query }
}

/** The files to offer. With nothing typed yet, the ones nearest the top of the folder. */
export function suggestFiles(files: string[], root: string, query: string, limit = RESULT_LIMIT): FileSuggestion[] {
  if (!query) return files.slice(0, limit).map((path) => ({ name: baseName(path), relative: relativeTo(root, path) }))
  return matchFiles(files, root, query.replaceAll('\\', '/'), limit)
}

/** The message with the "@" word replaced by the file, and where the cursor goes. */
export function applyMention(text: string, mention: Mention, relative: string) {
  // A path with a space needs quotes, or it would end at the space.
  const word = /\s/.test(relative) ? `@"${relative}"` : `@${relative}`
  const after = text.slice(mention.end)
  const space = /^\s/.test(after) ? '' : ' '
  return { text: text.slice(0, mention.start) + word + space + after, caret: mention.start + word.length + 1 }
}
