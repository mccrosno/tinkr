// A reply as a list of parts: stretches of ordinary Markdown (already HTML) and the fenced
// blocks to draw. Only a fence at the top level counts; one inside a list or a quote stays
// code. Keeping the parts apart means a streaming reply doesn't rebuild a block that has
// already been drawn.

import type MarkdownIt from 'markdown-it'

export type ReplyPart =
  | { kind: 'html'; html: string }
  /** `closed` is false while the block is still being written. */
  | { kind: 'block'; name: string; title: string; source: string; closed: boolean }

export function splitReply(md: MarkdownIt, text: string, isBlock: (name: string) => boolean): ReplyPart[] {
  const env = {}
  const tokens = md.parse(text, env)
  const lines = text.split('\n')
  const parts: ReplyPart[] = []
  let from = 0
  const flush = (to: number) => {
    if (to > from) parts.push({ kind: 'html', html: md.renderer.render(tokens.slice(from, to), md.options, env) })
  }
  tokens.forEach((token, i) => {
    if (token.type !== 'fence' || token.level !== 0) return
    const [name = '', ...title] = token.info.trim().split(/\s+/)
    if (!isBlock(name)) return
    flush(i)
    from = i + 1
    // Closed if the block's last line is a fence at least as long as the one that opened it.
    const last = token.map ? (lines[token.map[1] - 1] ?? '').trim() : ''
    const closed = !!token.map && token.map[1] - token.map[0] > 1 && last.startsWith(token.markup) && [...last].every((c) => c === token.markup[0])
    parts.push({ kind: 'block', name, title: title.join(' '), source: token.content.replace(/\n$/, ''), closed })
  })
  flush(tokens.length)
  return parts
}
