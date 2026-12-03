// Links in Claude's replies. Claude writes about files all the time, so two things that
// suit a web page don't suit here: "main.rs" must not turn into a website (.rs and .md
// are real country domains), and a link to a file belongs in the editor, not the browser.

import type MarkdownIt from 'markdown-it'
import { joinPath, relativeTo } from '../workspace/fs'

/** Only addresses written in full ("https://…", an email address) become links by themselves. */
export function linkFullAddressesOnly(md: MarkdownIt) {
  md.linkify.set({ fuzzyLink: false })
}

export type ReplyLink =
  | { kind: 'web'; url: string }
  | { kind: 'file'; path: string; line: number | null }
  /** A file that isn't in the open folder, so Tinkr can't read it. */
  | { kind: 'outside' }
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
  if (!root) return { kind: 'outside' }

  if (/^([a-z]:|\/)/i.test(rest)) {
    const inside = relativeTo(root, rest)
    if (inside === rest) return { kind: 'outside' }
    rest = inside
  }
  const parts: string[] = []
  for (const part of rest.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (!parts.pop()) return { kind: 'outside' }
  }
  if (!parts.length) return { kind: 'none' }
  return { kind: 'file', path: parts.reduce(joinPath, root), line }
}
