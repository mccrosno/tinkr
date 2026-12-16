// Plugins' `api.chat.onReplyTree` hooks: they get a reply as a tree after it is read and
// before it is drawn, and hand back a reshaped one (wrapped in a layout, moved, trimmed).
// They can't make text up: an `html` part has to be one they were given, so a plugin can
// arrange what the reply said but not slip markup into it. What comes back is checked
// against what is registered, and limited in depth and size. A hook that throws, or
// returns something that doesn't check out, is skipped. Pure apart from the hook list;
// tested in test/layoutsTree.test.ts.

import { shallowRef } from 'vue'
import type { ChatContext, ReplyNode } from '../../plugins/api'
import { MAX_LAYOUT_DEPTH, MAX_LAYOUTS, type ReplyPart } from '../blocks/split'

type Hook = (tree: readonly ReplyNode[], chat: ChatContext | null) => readonly ReplyNode[] | void

const hooks = new Map<object, { plugin: string; run: Hook }>()
const revision = shallowRef(0)
/** Replies read this, so they are drawn again when a hook comes or goes. */
export const treeRevision = () => revision.value

export function addReplyTreeHook(plugin: string, run: Hook) {
  if (typeof run !== 'function') throw new Error('api.chat.onReplyTree takes a function')
  const token = {}
  hooks.set(token, { plugin, run })
  revision.value++
  return {
    dispose() {
      hooks.delete(token)
      revision.value++
    },
  }
}

/** Most parts a hook may hand back, all levels together. */
export const MAX_TREE_NODES = 400
const MAX_SOURCE = 200_000

export interface TreeRules {
  isBlock(name: string): boolean
  isLayout(name: string): boolean
}

/** What a hook is shown: frozen copies, each remembered with the part it stands for. */
function show(parts: readonly ReplyPart[], originals: WeakMap<object, ReplyPart>): ReplyNode[] {
  return parts.map((part) => {
    const node: ReplyNode =
      part.kind === 'html'
        ? { kind: 'html', html: part.html }
        : part.kind === 'block'
          ? { kind: 'block', name: part.name, title: part.title, source: part.source, closed: part.closed }
          : { kind: 'layout', name: part.name, props: part.props, closed: part.closed, children: show(part.children, originals) }
    originals.set(node, part)
    return Object.freeze(node)
  })
}

/** The hook's answer as parts, or null if any of it is not allowed. */
function take(nodes: readonly ReplyNode[], originals: WeakMap<object, ReplyPart>, rules: TreeRules, depth: number, left: { n: number; layouts: number }): ReplyPart[] | null {
  if (!Array.isArray(nodes)) return null
  const out: ReplyPart[] = []
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || --left.n < 0) return null
    const original = originals.get(node)
    if (node.kind === 'html') {
      // Text is only ever what the reply said.
      if (original?.kind !== 'html') return null
      out.push(original)
    } else if (node.kind === 'block') {
      if (original?.kind === 'block') out.push(original)
      else if (typeof node.name === 'string' && rules.isBlock(node.name) && typeof node.source === 'string') {
        out.push({ kind: 'block', name: node.name, title: typeof node.title === 'string' ? node.title.slice(0, 200) : '', source: node.source.slice(0, MAX_SOURCE), closed: node.closed !== false })
      } else return null
    } else if (node.kind === 'layout') {
      if (typeof node.name !== 'string' || !rules.isLayout(node.name) || depth >= MAX_LAYOUT_DEPTH || --left.layouts < 0) return null
      const children = take(node.children, originals, rules, depth + 1, left)
      if (!children) return null
      out.push({ kind: 'layout', name: node.name, props: typeof node.props === 'string' ? node.props.slice(0, 400) : '', closed: node.closed !== false, children })
    } else return null
  }
  return out
}

/** The reply after every hook has had its turn, in the order they were added. */
export function applyReplyTree(parts: ReplyPart[], chat: ChatContext | null, rules: TreeRules): ReplyPart[] {
  let current = parts
  for (const { run } of hooks.values()) {
    const originals = new WeakMap<object, ReplyPart>()
    try {
      const answer = run(show(current, originals), chat)
      if (!answer) continue
      const next = take(answer, originals, rules, 0, { n: MAX_TREE_NODES, layouts: MAX_LAYOUTS })
      if (next) current = next
    } catch {
      // A hook that fails changes nothing.
    }
  }
  return current
}
