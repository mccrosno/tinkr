// What a hover tip that asked for Markdown or HTML shows. An element opts in with
// `data-tk-tip="markdown"` or `data-tk-tip="html"` beside its `title`; every other title
// stays plain text, since titles hold chat titles, file names and web text.
//
// The result is built from nothing: only the tags listed here are written, never with an
// attribute, and everything else is escaped or dropped. So there are no scripts, handlers,
// links, styles or anything that loads, however the input is written. No DOM here, so it
// is tested in test/tooltip.test.ts.

import MarkdownIt from 'markdown-it'

export type TipFormat = 'markdown' | 'html'

/** A tip is a few lines; this also bounds the work done on one. */
const MAX_SOURCE = 5000

const ALLOWED = new Set('b strong i em u s del mark small sub sup code pre kbd br hr p div span ul ol li h1 h2 h3 h4 h5 h6 blockquote table thead tbody tr th td'.split(' '))
const VOID = new Set(['br', 'hr'])
/** Dropped along with what's inside them. Other tags that aren't allowed keep their words. */
const SKIPPED = new Set('script style iframe object svg math template noscript noembed noframes textarea title select video audio canvas xmp'.split(' '))

// A comment, a doctype and the like, or a tag (its attributes may hold ">" in quotes).
const MARKUP = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?![a-zA-Z0-9-])((?:"[^"]*"|'[^']*'|[^'">])*)>/g

const escapeText = (s: string) => s.replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** For putting text that isn't yours (a file name, a task's title) into an "html" tip. */
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function sanitizeTip(html: string): string {
  let out = ''
  let from = 0
  const open: string[] = []
  let skipping = ''
  let depth = 0
  for (const found of html.matchAll(MARKUP)) {
    const [whole, slash, tag, attributes] = found
    if (!skipping) out += escapeText(html.slice(from, found.index))
    from = found.index + whole.length
    if (!tag) continue
    const name = tag.toLowerCase()
    if (skipping) {
      if (name === skipping) depth += slash ? -1 : 1
      if (!depth) skipping = ''
    } else if (SKIPPED.has(name)) {
      if (!slash && !attributes!.endsWith('/')) {
        skipping = name
        depth = 1
      }
    } else if (!ALLOWED.has(name)) {
      continue
    } else if (VOID.has(name)) {
      out += `<${name}>`
    } else if (!slash) {
      open.push(name)
      out += `<${name}>`
    } else {
      // Closes what was left open inside it too; a stray closing tag is dropped.
      const at = open.lastIndexOf(name)
      if (at >= 0) out += open.splice(at).reverse().map((n) => `</${n}>`).join('')
    }
  }
  if (!skipping) out += escapeText(html.slice(from))
  return out + open.reverse().map((n) => `</${n}>`).join('')
}

// The chat's renderer library, set up for a tip: raw HTML is shown as text, and a picture
// is only its description. (The chat's own instances add buttons and equations.)
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true })
markdown.renderer.rules.image = (tokens, i, options, env, self) => markdown.utils.escapeHtml(self.renderInlineAsText(tokens[i]!.children ?? [], options, env))

/** The HTML that is safe to put in the tip. */
export function renderTip(source: string, format: TipFormat): string {
  const text = source.slice(0, MAX_SOURCE)
  return sanitizeTip(format === 'markdown' ? markdown.render(text) : text).trim()
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ', amp: '&' }

/** The words of a rendered tip, to name an icon button by. */
export function tipText(html: string): string {
  return html
    .replace(/<\/?(?:br|hr|p|div|li|ul|ol|h\d|tr|th|td|pre|blockquote|table)>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_, name: string) => ENTITIES[name]!)
    .replace(/\s+/g, ' ')
    .trim()
}
