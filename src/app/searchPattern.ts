// What a search means: the options as in VS Code (match case, whole word, regular
// expression, files to include and exclude), and what each one is to JavaScript and to
// git. Both searching (projectSearch.ts) and replacing (projectReplace.ts) use these, so
// what's replaced is exactly what was shown.

export interface SearchOptions {
  matchCase?: boolean
  wholeWord?: boolean
  regex?: boolean
  /** Comma-separated files or folders to search in ("src, *.ts"); empty = all. */
  include?: string
  /** Comma-separated files or folders to leave out. */
  exclude?: string
  /** Also search what .gitignore leaves out (.env files, node_modules, build output). */
  ignored?: boolean
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The search as a JavaScript expression that finds every occurrence in a line. Throws
 * (with the engine's explanation) if a regular expression isn't one.
 */
export function matcher(query: string, { matchCase, wholeWord, regex }: SearchOptions = {}) {
  let source = regex ? query : escape(query)
  // "Word" as `git grep -w` has it: no letter, digit or _ just before or after.
  if (wholeWord) source = `(?<![A-Za-z0-9_])(?:${source})(?![A-Za-z0-9_])`
  return new RegExp(source, matchCase ? 'g' : 'gi')
}

/**
 * Git sees the "\r" of a Windows line ending as part of the line, so a bare "$" would
 * never match in such a file. Make each one that means "end of line" allow it.
 */
export function endOfLineForGit(pattern: string) {
  let out = ''
  let inClass = false
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    if (c === '\\') {
      out += c + (pattern[++i] ?? '')
      continue
    }
    if (c === '[') inClass = true
    else if (c === ']') inClass = false
    out += c === '$' && !inClass ? '(?=\\r?$)' : c
  }
  return out
}

/** How `git grep` is told what to look for. */
export function patternArgs(query: string, { matchCase, wholeWord, regex }: SearchOptions) {
  return [
    // `-P` is Perl-style expressions, the nearest git has to JavaScript's.
    regex ? '-P' : '-F',
    ...(wholeWord ? ['-w'] : []),
    ...(matchCase ? [] : ['-i']),
    '-e',
    regex ? endOfLineForGit(query) : query,
  ]
}

/**
 * "src, *.ts" as git pathspecs. As in VS Code, a name without a "/" matches at any depth,
 * and naming a folder takes everything in it.
 */
function globs(list: string | undefined, magic: string) {
  return (list ?? '')
    .split(',')
    .map((t) => t.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter(Boolean)
    .flatMap((t) => {
      const base = t.includes('/') ? t : `**/${t}`
      return [`${magic}${base}`, `${magic}${base}/**`]
    })
}

export function pathArgs({ include, exclude }: SearchOptions) {
  const wanted = globs(include, ':(glob)')
  return [...(wanted.length ? wanted : ['.']), ...globs(exclude, ':(exclude,glob)')]
}
