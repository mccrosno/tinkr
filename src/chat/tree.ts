// Chats nested under the chat that started them. A link says which chat is above which
// (by session id); everything here is worked out from the links, so a chat whose parent
// isn't listed simply stands on its own.

import type { ChatSummary } from '../agent/types'
import { applyOrder } from './order'

/** Child session id → parent session id. */
export type Links = Readonly<Record<string, string>>

export interface ChatNode {
  chat: ChatSummary
  children: ChatNode[]
}

/** The chats above `id`, nearest first. Stops if the links go round in a circle. */
export function ancestors(links: Links, id: string): string[] {
  const out: string[] = []
  for (let at = links[id]; at && at !== id && !out.includes(at); at = links[at]) out.push(at)
  return out
}

export const depthOf = (links: Links, id: string) => ancestors(links, id).length

/** How many levels there are under `id`. */
export function heightOf(links: Links, id: string): number {
  return Object.keys(links).reduce((most, child) => {
    const above = ancestors(links, child).indexOf(id)
    return Math.max(most, above + 1)
  }, 0)
}

/** Why `id` can't go under `parent`, or null if it can. */
export function cantMove(links: Links, id: string, parent: string | null, maxDepth: number): string | null {
  if (parent === null) return null
  if (parent === id || ancestors(links, parent).includes(id)) return "A chat can't go inside itself."
  if (depthOf(links, parent) + 1 + heightOf(links, id) > maxDepth) return `That would nest deeper than ${maxDepth}, the limit in Settings.`
  return null
}

export function setParent(links: Links, id: string, parent: string | null): Record<string, string> {
  const next = { ...links }
  if (parent) next[id] = parent
  else delete next[id]
  return next
}

/** The links once `id` is deleted and its chats move up to where it was. */
export function lift(links: Links, id: string): Record<string, string> {
  let next = setParent(links, id, null)
  for (const [child, parent] of Object.entries(links)) if (parent === id) next = setParent(next, child, links[id] ?? null)
  return next
}

/** Every chat under `node`, in the order they're shown. */
export const inside = (node: ChatNode): ChatNode[] => node.children.flatMap((c) => [c, ...inside(c)])

export type LiveStatus = 'waiting' | 'running' | 'unseen'
/** Most urgent first. */
const URGENCY: readonly LiveStatus[] = ['waiting', 'running', 'unseen']

/**
 * What a folded row says about the chats inside it. `status` is the most urgent among them,
 * `says` the line to show in place of the row's own (null: the row's own comes first), and
 * `breakdown` all of them, for the count's tip. A chat waiting for you inside beats a row
 * that is only running; otherwise the row's own status wins over the same one inside.
 */
export function foldedStatus(own: LiveStatus | undefined, hidden: readonly (LiveStatus | undefined)[]) {
  const count = (s: LiveStatus | undefined) => hidden.filter((h) => h === s).length
  const words = (s: LiveStatus, n: number) =>
    s === 'waiting' ? `${n} need${n === 1 ? 's' : ''} you` : s === 'running' ? `${n} running` : `${n} finished`
  const status = URGENCY.find((s) => count(s))
  const rank = (s: LiveStatus | undefined) => (s ? URGENCY.indexOf(s) : URGENCY.length)
  const idle = count(undefined)
  return {
    status,
    says: status && rank(status) < rank(own) ? words(status, count(status)) : null,
    breakdown: [...URGENCY.filter((s) => count(s)).map((s) => words(s, count(s))), ...(idle ? [`${idle} idle`] : [])].join(', '),
  }
}

/** When anything in the tree last changed: a tree is listed under that day. */
export const newest = (node: ChatNode) => Math.max(node.chat.lastModified, ...inside(node).map((n) => n.chat.lastModified))

/**
 * The trees to list. A pinned chat is taken out with everything under it and listed on its
 * own (in the order of `pins`), so no chat shows twice and its parent stays put.
 */
export function buildTrees(chats: readonly ChatSummary[], links: Links, pins: readonly string[], childOrder: readonly string[]) {
  const nodes = new Map<string, ChatNode>(chats.map((chat) => [chat.sessionId, { chat, children: [] }]))
  const roots: ChatNode[] = []
  for (const [id, node] of nodes) {
    const parent = links[id] ? nodes.get(links[id]) : undefined
    if (pins.includes(id)) continue
    // A circle of links would hide its chats, so they stand on their own instead.
    if (parent && !ancestors(links, links[id]).includes(id) && links[id] !== id) parent.children.push(node)
    else roots.push(node)
  }
  for (const node of nodes.values()) {
    // Newest last under a parent, as they were started, until the user says otherwise.
    const byAge = [...node.children].sort((a, b) => a.chat.lastModified - b.chat.lastModified)
    const order = applyOrder(byAge.map((n) => n.chat), childOrder).map((c) => c.sessionId)
    node.children = order.map((id) => nodes.get(id)!)
  }
  return { pinned: pins.flatMap((id) => nodes.get(id) ?? []), roots }
}
