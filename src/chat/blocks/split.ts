// A reply as a list of parts: stretches of ordinary Markdown (already HTML) and the fenced
// blocks to draw. Only a fence at the top level counts; one inside a list or a quote stays
// code. Keeping the parts apart means a streaming reply doesn't rebuild a block that has
// already been drawn.

import type MarkdownIt from 'markdown-it'
import type { RenderEnv } from '../inline/rule'

/** Where a block floats, with the text running past it: `name@right` or `name@left`. */
export type Place = 'left' | 'right'

/**
 * A fence's first word is the block's name, optionally followed by `@right` or `@left`:
 * ```chart@right Title. Any other suffix is ignored, so a mistake still draws the block.
 */
export function splitFenceWord(word: string): { name: string; place?: Place } {
  const [name = '', suffix] = word.split('@')
  return suffix === 'right' || suffix === 'left' ? { name, place: suffix } : { name }
}

export type ReplyPart =
  | { kind: 'html'; html: string }
  /** `closed` is false while the block is still being written. `place`: drawn beside the text, not between paragraphs. */
  | { kind: 'block'; name: string; title: string; source: string; closed: boolean; place?: Place }

/** `env` says where the text is drawn (which chat, reply or document), for scoped inline marks. */
export function splitReply(md: MarkdownIt, text: string, isBlock: (name: string) => boolean, env: RenderEnv = {}): ReplyPart[] {
  const tokens = md.parse(text, env)
  const lines = text.split('\n')
  const parts: ReplyPart[] = []
  let from = 0
  const flush = (to: number) => {
    if (to > from) parts.push({ kind: 'html', html: md.renderer.render(tokens.slice(from, to), md.options, env) })
  }
  tokens.forEach((token, i) => {
    if (token.type !== 'fence' || token.level !== 0) return
    const [word = '', ...title] = token.info.trim().split(/\s+/)
    const { name, place } = splitFenceWord(word)
    if (!isBlock(name)) return
    flush(i)
    from = i + 1
    // Closed if the block's last line is a fence at least as long as the one that opened it.
    const last = token.map ? (lines[token.map[1] - 1] ?? '').trim() : ''
    const closed = !!token.map && token.map[1] - token.map[0] > 1 && last.startsWith(token.markup) && [...last].every((c) => c === token.markup[0])
    parts.push({ kind: 'block', name, title: title.join(' '), source: token.content.replace(/\n$/, ''), closed, ...(place ? { place } : {}) })
  })
  flush(tokens.length)
  return parts
}

/** How wide a card beside the text is, in pixels, for the width its block asks for. */
export const ASIDE_WIDTH = { fallback: 260, min: 120, max: 480 }
export const asideWidthOf = (wanted: unknown) =>
  Math.min(ASIDE_WIDTH.max, Math.max(ASIDE_WIDTH.min, typeof wanted === 'number' && Number.isFinite(wanted) ? wanted : ASIDE_WIDTH.fallback))

export type BlockPart = Extract<ReplyPart, { kind: 'block' }>

export type ReplyRow =
  | { kind: 'html'; key: number; html: string }
  | { kind: 'block'; key: number; block: BlockPart }
  /** Framed cards with only blank lines between them: one gallery, even while there is one. */
  | { kind: 'cards'; key: number; cards: BlockPart[] }
  /** Two or more cards placed on the same side with nothing between them: one gallery beside the text. */
  | { kind: 'asides'; key: number; place: Place; blocks: BlockPart[] }

/**
 * Cards next to each other share a gallery, as the cards tools make do (../gallery.ts).
 * `key` is where the row starts, so a gallery isn't rebuilt as cards join it.
 * A block placed beside the text (`place`) is never part of a gallery: it floats, so its
 * neighbours are paragraphs. `floats` says which blocks may; one that may not is drawn
 * between the paragraphs as usual, with its placement dropped.
 */
export function groupBlocks(parts: ReplyPart[], framed: (name: string) => boolean, floats: (name: string) => boolean = () => false): ReplyRow[] {
  const rows: ReplyRow[] = []
  parts.forEach((raw, key) => {
    const part = raw.kind === 'block' && raw.place && !floats(raw.name) ? { ...raw, place: undefined } : raw
    if (part.kind === 'html') return void rows.push({ kind: 'html', key, html: part.html })
    if (part.place) {
      const last = rows.at(-1)
      if (last?.kind === 'asides' && last.place === part.place) return void last.blocks.push(part)
      if (last?.kind === 'block' && last.block.place === part.place) rows[rows.length - 1] = { kind: 'asides', key: last.key, place: part.place, blocks: [last.block, part] }
      else rows.push({ kind: 'block', key, block: part })
      return
    }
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
    // A block placed beside the text isn't a leading card: it belongs to the paragraphs after it.
    if (part?.kind !== 'block' || part.place || token.type !== 'fence' || token.level !== 0 || !token.map) break
    if (lines.slice(end, token.map[0]).some((l) => l.trim())) break
    blocks.push(part)
    end = token.map[1]
  }
  return { blocks, rest: blocks.length ? lines.slice(end).join('\n').trim() : text }
}
