// Links in Claude's replies. Claude writes about files all the time, so two things that
// suit a web page don't suit here: "main.rs" must not turn into a website (.rs and .md
// are real country domains), and a link to a file belongs in the editor, not the browser.

import type MarkdownIt from 'markdown-it'
import { joinPath, relativeTo, samePath } from '../workspace/fs'

/** Only addresses written in full ("https://…", an email address) become links by themselves. */
export function linkFullAddressesOnly(md: MarkdownIt) {
  md.linkify.set({ fuzzyLink: false })
}

export type ReplyLink =
  | { kind: 'web'; url: string }
  | { kind: 'file'; path: string; line: number | null }
  /**
   * A file that isn't in the open folder: opening it needs the user's permission. `path` is
   * null for a relative path with no folder open, since there's nothing to start from.
   */
  | { kind: 'outside'; path: string | null; line: number | null }
  | { kind: 'none' }

/**
 * What a link in a reply points to. `href` is the address as written in the page (not the
 * browser's resolved one, which would put the app's own address in front of a relative path).
 * `root` is the open folder. A line can be given as `a.ts:12` or `a.ts#L12`.
 */
export function replyLink(href: string, root: string | null): ReplyLink {
  if (/^(https?|mailto):/i.test(href)) return { kind: 'web', url: href }
  if (href.startsWith('//')) return { kind: 'web', url: `https:${href}` }

  let rest = href
  let line: number | null = null
  const hash = rest.indexOf('#')
  if (hash >= 0) {
    const anchor = /^#L(\d+)/.exec(rest.slice(hash))
    if (anchor) line = Number(anchor[1])
    rest = rest.slice(0, hash)
  }
  // ":12", ":12:5" or ":12-20" at the end.
  const suffix = /:(\d+)(?:[:-]\d+)?$/.exec(rest)
  if (suffix) {
    line = Number(suffix[1])
    rest = rest.slice(0, suffix.index)
  }
  try {
    rest = decodeURIComponent(rest)
  } catch {
    // A lone "%" in a name: take it as written.
  }
  rest = rest.replaceAll('\\', '/')

  // A scheme has two characters or more; one is a Windows drive letter.
  if (!rest || /^[a-z][a-z0-9+.-]+:/i.test(rest)) return { kind: 'none' }
  const absolute = /^([a-z]:|\/)/i.test(rest)
  if (!absolute && !root) return { kind: 'outside', path: null, line }
  const path = resolveDots(absolute ? rest : `${root!.replace(/[\\/]+$/, '')}/${rest}`)
  if (root && samePath(path, root)) return { kind: 'none' }
  const inside = relativeTo(root, path)
  if (inside === path) return { kind: 'outside', path, line }
  // Joined onto the folder, so the path is spelled the way the folder is.
  return { kind: 'file', path: inside.split('/').reduce(joinPath, root!), line }
}

/**
 * An absolute path with its "." and ".." parts worked out, so that what is compared with
 * the folder, and shown to the user, is the file that would really be opened.
 */
function resolveDots(path: string) {
  const slashed = path.replaceAll('\\', '/')
  const start = /^([a-z]:|\/\/|\/)/i.exec(slashed)?.[0] ?? ''
  const parts: string[] = []
  for (const part of slashed.slice(start.length).split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }
  // A drive letter makes it a Windows path, which is written with backslashes.
  if (start.endsWith(':')) return `${start}\\${parts.join('\\')}`
  return start + parts.join('/')
}
