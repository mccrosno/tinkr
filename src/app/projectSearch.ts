// Searching the contents of the open folder's files, for the Search panel. `git grep` does
// the finding: it's fast, skips binary files, skips what .gitignore skips unless asked not
// to (as VS Code does), and also works in a folder that isn't a repository (`--no-index`).
// It's run through the plugin API's `api.programs.run`, like any plugin would.

import type { ProgramResult, ProgramsApi } from '../plugins/api'
import { SAFE } from '../plugins/git'
import { joinPath } from '../workspace/fs'
import { matcher, pathArgs, patternArgs, type SearchOptions } from './searchPattern'

/** The most matches shown; past this the user is better off typing more. */
export const MATCH_LIMIT = 500
const TIMEOUT_MS = 20_000
/** How much of a long line is shown before and after the match. */
// Little before, so the match (and its replacement) shows in a narrow sidebar.
const BEFORE = 16
const AFTER = 160

/** Downloaded and built folders, skipped where there's no .gitignore to say so. */
const SKIP = ['node_modules', 'target', 'dist', 'build', '.next', 'bin', 'obj']

/** One occurrence. A line with two has two of these. */
export interface SearchMatch {
  line: number
  /** Which match on its line this is, from 0. */
  index: number
  /** The whole line as found (replacing checks it hasn't changed). */
  text: string
  /** What the expression matched, for working out a replacement. */
  hit: RegExpExecArray
  /** The line around the match, in three pieces so the match can be marked. */
  before: string
  found: string
  after: string
}

export interface SearchFile {
  path: string
  /** The path in the folder, with forward slashes. */
  relative: string
  matches: SearchMatch[]
}

export interface SearchResults {
  files: SearchFile[]
  count: number
  /** There were more matches than are listed. */
  more: boolean
}

/** One occurrence with its line cut to what's worth showing. */
function preview(line: number, index: number, text: string, hit: RegExpExecArray): SearchMatch {
  const from = Math.max(0, hit.index - BEFORE)
  const end = hit.index + hit[0].length
  return {
    line,
    index,
    text,
    hit,
    before: (from ? '…' : '') + text.slice(from, hit.index).trimStart(),
    found: hit[0],
    after: text.slice(end, end + AFTER).trimEnd() + (text.length > end + AFTER ? '…' : ''),
  }
}

/** Git writes forward slashes everywhere; joining piece by piece uses the folder's own. */
const fullPath = (root: string, relative: string) => relative.split('/').reduce(joinPath, root)

/** Read `git grep -z -n` output: each line is `path NUL number NUL text`. */
export function readMatches(root: string, result: Pick<ProgramResult, 'stdout' | 'truncated'>, pattern: RegExp, limit = MATCH_LIMIT): SearchResults {
  const records = result.stdout.split('\n')
  // Cut-off output ends part way through a record.
  if (result.truncated) records.pop()
  const files = new Map<string, SearchFile>()
  let count = 0
  let more = result.truncated
  records: for (const record of records) {
    const [relative, number, ...rest] = record.split('\0')
    if (!relative || !rest.length) continue
    const line = Number(number)
    let text = rest.join('\0').replace(/\r$/, '')
    // A byte order mark isn't part of the first line.
    if (line === 1) text = text.replace(/^﻿/, '')
    let index = 0
    for (const hit of text.matchAll(pattern)) {
      if (count === limit) {
        more = true
        break records
      }
      const file = files.get(relative) ?? { path: fullPath(root, relative), relative, matches: [] }
      files.set(relative, file)
      file.matches.push(preview(line, index++, text, hit as RegExpExecArray))
      count++
    }
  }
  return { files: [...files.values()], count, more }
}

async function grep(run: ProgramsApi['run'], root: string, query: string, options: SearchOptions, output: string[]) {
  const args = (where: string[], skip: string[]) => [
    ...SAFE,
    'grep',
    ...where,
    // NUL between the fields, no binary files.
    ...output, '-z', '-I', '--no-color', '--no-recurse-submodules',
    ...patternArgs(query, options),
    '--', ...pathArgs(options), ...skip,
  ]
  const go = (where: string[], skip: string[] = []) => run('git', args(where, skip), { cwd: root, timeoutMs: TIMEOUT_MS })
  const ignoreFiles = options.ignored ? '--no-exclude-standard' : '--exclude-standard'
  // `--untracked` includes new files that aren't committed yet.
  let result = await go(['--untracked', ignoreFiles])
  // 128: not a repository (or one git won't touch), so search the folder as plain files.
  if (result.code === 128) {
    const skip = options.ignored ? [] : SKIP.map((dir) => `:(exclude,glob)**/${dir}/**`)
    result = await go(['--no-index', ignoreFiles], skip)
  }
  // 1 means "no matches".
  if (result.code !== 0 && result.code !== 1) throw new Error(result.stderr.trim().split('\n')[0] || `git grep failed (exit code ${result.code})`)
  return result
}

export async function searchProject(run: ProgramsApi['run'], root: string, query: string, options: SearchOptions = {}, limit = MATCH_LIMIT): Promise<SearchResults> {
  const pattern = matcher(query, options) // first: it explains a bad expression better than git does
  return readMatches(root, await grep(run, root, query, options, ['-n']), pattern, limit)
}

/** Every file with a match, however many there are: what "Replace All" works through. */
export async function matchingFiles(run: ProgramsApi['run'], root: string, query: string, options: SearchOptions = {}) {
  const result = await grep(run, root, query, options, ['-l'])
  if (result.truncated) throw new Error('too many files match to replace them all at once: narrow it down')
  return result.stdout.split('\0').filter(Boolean).map((relative) => fullPath(root, relative))
}
