// Replacing what the Search panel found. It changes files on disk and there's no undo, so
// it is careful: a file with unsaved edits in the editor is left alone, as is one that
// isn't valid UTF-8 (rewriting it would damage it), and a single replacement is only made
// if its line still reads as it did when it was found. Line endings and a byte order mark
// are kept as they were.

import type { FileSystem } from '../workspace/fs'

export interface ReplaceOptions {
  /** The replacement may use $1, $&, \n and \t. */
  regex?: boolean
  /** Give each replacement the letter case of what it replaces. */
  preserveCase?: boolean
}

/** One occurrence: the line (from 1), which match on it (from 0), and the line as found. */
export interface Occurrence {
  line: number
  index: number
  text: string
}

/** "$1", "$<name>", "$&", "$$" and, as in VS Code, "\n", "\t" and "\\". */
function expand(template: string, match: RegExpExecArray) {
  return template.replace(/\$(\$|&|<([^>]*)>|\d{1,2})|\\([nt\\])/g, (whole: string, ref: string | undefined, name: string | undefined, escaped: string | undefined) => {
    if (escaped) return escaped === 'n' ? '\n' : escaped === 't' ? '\t' : '\\'
    if (ref === '$') return '$'
    if (ref === '&') return match[0]
    if (name !== undefined) return match.groups?.[name] ?? ''
    const n = Number(ref)
    // "$12" with only one group means group 1, then "2".
    if (n > 0 && n < match.length) return match[n] ?? ''
    const first = Number(ref![0])
    if (ref!.length === 2 && first > 0 && first < match.length) return (match[first] ?? '') + ref![1]
    return whole
  })
}

/** ALL CAPS stays all caps, lower stays lower, and a capital first letter is kept. */
export function withCaseOf(found: string, replacement: string) {
  if (!found || found.toLowerCase() === found.toUpperCase()) return replacement
  if (found === found.toUpperCase() && found.length > 1) return replacement.toUpperCase()
  if (found === found.toLowerCase()) return replacement.toLowerCase()
  return found[0] === found[0]!.toUpperCase() ? replacement.slice(0, 1).toUpperCase() + replacement.slice(1) : replacement
}

/** What one match turns into. */
export function replacementFor(match: RegExpExecArray, template: string, options: ReplaceOptions = {}) {
  const text = options.regex ? expand(template, match) : template
  return options.preserveCase ? withCaseOf(match[0], text) : text
}

/** Replace in one line: every match, or only the one numbered `only`. */
function replaceInLine(line: string, pattern: RegExp, template: string, options: ReplaceOptions, only?: number) {
  let out = ''
  let end = 0
  let count = 0
  let index = 0
  for (const match of line.matchAll(pattern)) {
    if (only === undefined || only === index) {
      out += line.slice(end, match.index) + replacementFor(match as RegExpExecArray, template, options)
      end = match.index + match[0].length
      count++
    }
    index++
  }
  return { text: out + line.slice(end), count }
}

/**
 * Replace in a file's text, line by line as the search goes. With `only`, just that
 * occurrence, and null if its line is no longer what it was.
 */
export function replaceInText(text: string, pattern: RegExp, template: string, options: ReplaceOptions = {}, only?: Occurrence) {
  const mark = text.startsWith('﻿') ? '﻿' : ''
  // The capturing group keeps the line endings, at the odd places.
  const pieces = text.slice(mark.length).split(/(\r?\n)/)
  // A final line ending leaves an empty piece after it, which isn't a line.
  const last = pieces.at(-1) === '' ? pieces.length - 1 : pieces.length
  let count = 0
  if (only) {
    const at = (only.line - 1) * 2
    if (at >= last || pieces[at] !== only.text) return null
    const done = replaceInLine(pieces[at]!, pattern, template, options, only.index)
    pieces[at] = done.text
    count = done.count
  } else {
    for (let i = 0; i < last; i += 2) {
      const done = replaceInLine(pieces[i]!, pattern, template, options)
      pieces[i] = done.text
      count += done.count
    }
  }
  return { text: mark + pieces.join(''), count }
}

export interface ReplaceReport {
  /** The files written (or, in a dry run, that would be). */
  changed: { path: string; text: string }[]
  count: number
  skipped: { path: string; why: string }[]
}

export interface ReplaceRequest extends ReplaceOptions {
  fs: Pick<FileSystem, 'readBytes' | 'writeText'>
  paths: string[]
  pattern: RegExp
  template: string
  /** Does the editor hold edits to this file that aren't saved? */
  unsaved(path: string): boolean
  only?: Occurrence
  /** Work out what would change, and write nothing. */
  dryRun?: boolean
}

export async function replaceInFiles(request: ReplaceRequest): Promise<ReplaceReport> {
  const { fs, paths, pattern, template, unsaved, only, dryRun } = request
  const report: ReplaceReport = { changed: [], count: 0, skipped: [] }
  // `fatal`: throw on bytes that aren't UTF-8. `ignoreBOM`: leave the mark in the text.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  for (const path of paths) {
    const skip = (why: string) => report.skipped.push({ path, why })
    if (unsaved(path)) {
      skip('it has unsaved changes')
      continue
    }
    try {
      let text: string
      try {
        text = decoder.decode(await fs.readBytes(path))
      } catch (e) {
        if (e instanceof TypeError) {
          skip("it isn't UTF-8 text")
          continue
        }
        throw e
      }
      if (text.includes('\u0000')) {
        skip('it looks like a binary file')
        continue
      }
      const done = replaceInText(text, pattern, template, request, only)
      if (!done) {
        skip('it changed since the search')
        continue
      }
      if (!done.count || done.text === text) continue
      if (!dryRun) await fs.writeText(path, done.text)
      report.changed.push({ path, text: done.text })
      report.count += done.count
    } catch (e) {
      skip(e instanceof Error ? e.message : String(e))
    }
  }
  return report
}
