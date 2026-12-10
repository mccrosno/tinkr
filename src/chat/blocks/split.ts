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

export type BlockPart = Extract<ReplyPart, { kind: 'block' }>

export type ReplyRow =
  | { kind: 'html'; key: number; html: string }
  | { kind: 'block'; key: number; block: BlockPart }
  /** Framed cards with only blank lines between them: one gallery, even while there is one. */
  | { kind: 'cards'; key: number; cards: BlockPart[] }

/**
 * Cards next to each other share a gallery, as the cards tools make do (../gallery.ts).
 * `key` is where the row starts, so a gallery isn't rebuilt as cards join it.
 */
export function groupBlocks(parts: ReplyPart[], framed: (name: string) => boolean): ReplyRow[] {
  const rows: ReplyRow[] = []
  parts.forEach((part, key) => {
    if (part.kind === 'html') return void rows.push({ kind: 'html', key, html: part.html })
    if (!framed(part.name)) return void rows.push({ kind: 'block', key, block: part })
    const last = rows.at(-1)
    if (last?.kind === 'cards') last.cards.push(part)
    else rows.push({ kind: 'cards', key, cards: [part] })
  })
  return rows
}

/** The framed cards a reply starts with (only blank lines before each), and what is left of it. */
export function leadingBlocks(md: MarkdownIt, text: string, framed: (name: string) => boolean): { blocks: BlockPart[]; rest: string } {
  const lines = text.split('\n')
  const parts = splitReply(md, text, framed)
  const blocks: BlockPart[] = []
  let end = 0
  for (const token of md.parse(text, {})) {
    const part = parts[blocks.length]
    if (part?.kind !== 'block' || token.type !== 'fence' || token.level !== 0 || !token.map) break
    if (lines.slice(end, token.map[0]).some((l) => l.trim())) break
    blocks.push(part)
    end = token.map[1]
  }
  return { blocks, rest: blocks.length ? lines.slice(end).join('\n').trim() : text }
}
