// What a chat's or project's ⋯ and right-click menu offers, and the question before deleting one.
// Nested chats (started by other chats) are counted at every depth. Pure.

import { ancestors, type Links } from './tree'

/** `worktree`: the chat works in a worktree Tinkr made, which the menu offers to remove. */
export function chatMenu(
  chat: { pinned: boolean; running: boolean; worktree?: boolean; project?: string | null; kept?: boolean },
  run: { pin(): void; rename(): void; remove(): void; reference?(): void; handOff?(): void; keep?(): void; exportZip?(): void; removeWorktree?(): void; moveToProject?(project: string | null): void; moveToFolder?(): void },
  projects: readonly { id: string; name: string }[] = [],
) {
  type Item = { label: string; action: string; run(): void; separator?: boolean; danger?: boolean; disabled?: boolean }
  const move = run.moveToProject
  const moves: Item[] = move
    ? [
        ...projects.filter((p) => p.id !== chat.project).map((p) => ({ label: `Move to ${p.name}`, action: `project:${p.id}`, run: () => move(p.id) })),
        ...(chat.project ? [{ label: 'Remove from project', action: 'leaveProject', run: () => move(null) }] : []),
      ]
    : []
  const items: Item[] = [
    { label: chat.pinned ? 'Unpin' : 'Pin to the top', action: 'pin', run: run.pin },
    { label: 'Rename', action: 'rename', run: run.rename },
    // Puts a chip for this chat in the message box, so another chat can be told to read it.
    ...(run.reference ? [{ label: 'Reference…', action: 'reference', run: run.reference }] : []),
    ...(run.handOff ? [{ label: 'Hand off', action: 'handOff', run: run.handOff }] : []),
    ...(run.keep ? [{ label: chat.kept ? 'Let it hand off' : 'Keep this chat', action: 'keep', run: run.keep }] : []),
    ...(run.exportZip ? [{ label: 'Export…', action: 'export', run: run.exportZip }] : []),
    ...moves.map((m, i) => ({ ...m, separator: i === 0 })),
    // Its saved file moves, so not while it is being written.
    ...(run.moveToFolder ? [{ label: 'Move to folder…', action: 'moveFolder', separator: !moves.length, disabled: chat.running, run: run.moveToFolder }] : []),
    ...(chat.worktree && run.removeWorktree ? [{ label: 'Remove worktree…', action: 'removeWorktree', separator: true, run: () => run.removeWorktree!() }] : []),
    // A running chat can be deleted: it is stopped first (the question says so).
    { label: 'Delete…', action: 'delete', separator: true, danger: true, run: run.remove },
  ]
  return items
}

/** A project's menu, in the chat list and on its overview. */
export function projectMenu(run: { rename(): void; exportZip(): void; remove(): void }) {
  return [
    { label: 'Rename', action: 'rename', run: run.rename },
    { label: 'Export…', action: 'export', run: run.exportZip },
    { label: 'Delete project…', action: 'delete', separator: true, danger: true, run: run.remove },
  ]
}

export function deleteProjectQuestion(name: string) {
  return {
    title: `Delete the project “${name}”?`,
    text: "Its memories are deleted for good, and so are added files that aren't in a project folder. Its chats are kept and go back to the ordinary list. Its project folder and your other folders aren't touched.",
  }
}

/** `agent` is the other agent's name, if the chat isn't Claude's. `running`: it, or a chat inside it, is replying. */
export function deleteQuestion(links: Links, id: string, title: string, agent?: string, running = false) {
  const from = agent ? `This removes it from Tinkr; ${agent} may keep its own copy.` : 'This removes the conversation from Claude Code too.'
  const count = Object.keys(links).filter((c) => ancestors(links, c).includes(id)).length
  const inside = count === 1 ? 'chat' : `${count} chats`
  return {
    id,
    title: `Delete “${title}”?`,
    text: `${running ? 'It is still working, so it is stopped first. ' : ''}${from} It can't be undone.`,
    choices: count
      ? [
          { value: 'keep', label: `Keep the ${inside} inside, moved up a level` },
          { value: 'delete', label: `Delete the ${inside} inside too` },
        ]
      : undefined,
  }
}
