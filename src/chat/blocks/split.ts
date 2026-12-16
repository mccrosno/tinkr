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

/**
 * A reply part: text, a card, or a layout container (`:::name` … `:::`) holding more parts.
 * `slot` is set on the children of a layout that takes slots: which `---`-separated section
 * of the container each is from.
 */
export type ReplyPart =
  | { kind: 'html'; html: string; slot?: number }
  /** `closed` is false while the block is still being written. `place`: drawn beside the text, not between paragraphs. */
  | { kind: 'block'; name: string; title: string; source: string; closed: boolean; place?: Place; slot?: number }
  /** `props` is what followed the name on the opening line, as written (`layouts.ts` reads it). `closed` is false until the closing line is there. */
  | LayoutPart

export interface LayoutPart {
  kind: 'layout'
  name: string
  props: string
  children: ReplyPart[]
  closed: boolean
  slot?: number
}

/** Which layout containers a reply may use (`chat/layouts/registry.ts` knows). */
export interface LayoutRules {
  has(name: string): boolean
  /** Whether the layout takes sections, split by a line of `---`. */
  slots(name: string): boolean
}

/** Containers inside containers go this deep, and a reply has this many in all: the rest are plain text. */
export const MAX_LAYOUT_DEPTH = 4
export const MAX_LAYOUTS = 40

/**
 * `env` says where the text is drawn (which chat, reply or document), for scoped inline marks.
 * With `layouts`, `:::name` containers are found too and become parts holding parts; without
 * it a `:::` line is only text, as in a file being previewed.
 */
export function splitReply(md: MarkdownIt, text: string, isBlock: (name: string) => boolean, env: RenderEnv = {}, layouts?: LayoutRules): ReplyPart[] {
  return layouts ? splitLayouts(md, text, isBlock, env, layouts, 0, { left: MAX_LAYOUTS }) : splitMarkdown(md, text, isBlock, env)
}

const OPEN = /^ {0,3}(:{3,})[ \t]*([a-z][a-z0-9-]{0,39})(.*)$/
const CLOSE = /^ {0,3}(:{3,})[ \t]*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const SLOT_BREAK = /^ {0,3}-{3,}[ \t]*$/

/** Where code fences are, line by line: the fence a line leaves open (null = none). A container line inside one is code. */
function nextFence(line: string, fence: { char: string; len: number } | null) {
  const m = FENCE.exec(line)
  if (fence) return m && m[1]![0] === fence.char && m[1]!.length >= fence.len && !m[2]!.trim() ? null : fence
  if (m && !(m[1]![0] === '`' && m[2]!.includes('`'))) return { char: m[1]![0]!, len: m[1]!.length }
  return null
}

/** The line that closes the container opened with `colons` colons just before `from`, or -1 if it isn't closed yet. */
function findEnd(lines: string[], from: number, colons: number): number {
  const open = [colons]
  let fence: { char: string; len: number } | null = null
  for (let j = from; j < lines.length; j++) {
    const line = lines[j]!
    const was = fence
    fence = nextFence(line, fence)
    if (was || fence) continue
    const close = CLOSE.exec(line)
    if (close) {
      if (close[1]!.length >= open.at(-1)!) {
        open.pop()
        if (!open.length) return j
      }
    } else {
      const inner = OPEN.exec(line)
      if (inner) open.push(inner[1]!.length)
    }
  }
  return -1
}

/** A container's lines in sections: a line of `---` with a blank line (or nothing) before it, outside code and inside containers. */
function sections(body: string[]): string[][] {
  const out: string[][] = [[]]
  let fence: { char: string; len: number } | null = null
  let inner = 0
  body.forEach((line, i) => {
    const was = fence
    fence = nextFence(line, fence)
    if (!was && !fence) {
      if (CLOSE.test(line)) inner = Math.max(0, inner - 1)
      else if (OPEN.test(line)) inner++
      else if (!inner && SLOT_BREAK.test(line) && (i === 0 || !body[i - 1]!.trim())) return void out.push([])
    }
    out.at(-1)!.push(line)
  })
  return out
}

function splitLayouts(md: MarkdownIt, text: string, isBlock: (name: string) => boolean, env: RenderEnv, rules: LayoutRules, depth: number, count: { left: number }): ReplyPart[] {
  const lines = text.split('\n')
  const parts: ReplyPart[] = []
  let plain: string[] = []
  const flush = () => {
    if (plain.some((l) => l.trim())) parts.push(...splitMarkdown(md, plain.join('\n'), isBlock, env))
    plain = []
  }
  let fence: { char: string; len: number } | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const was = fence
    fence = nextFence(line, fence)
    const open = was || fence ? null : OPEN.exec(line)
    if (!open) {
      plain.push(line)
      continue
    }
    const end = findEnd(lines, i + 1, open[1]!.length)
    const closed = end >= 0
    const body = lines.slice(i + 1, closed ? end : lines.length)
    flush()
    i = closed ? end : lines.length
    const name = open[2]!
    if (!rules.has(name) || depth >= MAX_LAYOUT_DEPTH || count.left <= 0) {
      // Not a layout we know (or too deep): what's inside is still the reply's.
      parts.push(...splitLayouts(md, body.join('\n'), isBlock, env, rules, depth, count))
      continue
    }
    count.left--
    const children = rules.slots(name)
      ? sections(body).flatMap((lines, slot) => splitLayouts(md, lines.join('\n'), isBlock, env, rules, depth + 1, count).map((p) => ({ ...p, slot })))
      : splitLayouts(md, body.join('\n'), isBlock, env, rules, depth + 1, count)
    parts.push({ kind: 'layout', name, props: open[3]!.trim(), children, closed })
  }
  flush()
  return parts
}

function splitMarkdown(md: MarkdownIt, text: string, isBlock: (name: string) => boolean, env: RenderEnv = {}): ReplyPart[] {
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
  | LayoutRow

/**
 * A layout container: its children as rows, with the section of each (0 when the layout has
 * none). Inside one, cards are never paged into a gallery nor floated: the layout places them.
 */
export interface LayoutRow {
  kind: 'layout'
  key: number
  name: string
  props: string
  closed: boolean
  children: { slot: number; row: ReplyRow }[]
}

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
    if (raw.kind === 'layout') {
      const slots = [...new Set(raw.children.map((c) => c.slot ?? 0))].sort((a, b) => a - b)
      const children = slots.flatMap((slot) =>
        groupBlocks(raw.children.filter((c) => (c.slot ?? 0) === slot), () => false, () => false).map((row) => ({ slot, row: { ...row, key: slot * 10_000 + row.key } as ReplyRow })),
      )
      return void rows.push({ kind: 'layout', key, name: raw.name, props: raw.props, closed: raw.closed, children })
    }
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
