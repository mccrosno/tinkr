// What happens when the message box is submitted: text starting with a slash is a command
// (run in the app, opening a panel, or handed to Claude Code as typed), anything else is a
// message for Claude, which is handed to the running turn if there is one.

import { parseSlash } from '../chat/slash'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { useSlash } from '../stores/slash'
import { useWorktrees } from '../stores/worktrees'

/** Returns true if the message box should be emptied. */
export async function submitComposer(): Promise<boolean> {
  const chat = useChat()
  const text = chat.draft.trim()
  const parsed = parseSlash(text)
  // A command takes no code references or files: those stay in the box for the next message.
  if (!parsed) {
    // "New worktree" under the box of a new chat: the message goes to a chat there.
    const worktrees = useWorktrees()
    return worktrees.wantedNow ? worktrees.startInNewWorktree() : chat.send(chat.draft)
  }

  const found = useSlash().resolve(parsed.name)
  if (!found) {
    chat.addLocal(`There's no command called \`/${parsed.name}\`. Type \`/\` to see the list, or \`/help\`.`, text)
    return false // what was typed stays, so it can be fixed
  }
  if (found.kind === 'claude') return chat.send(chat.draft) // Claude Code expands its own skills and commands

  if (found.kind === 'panel') {
    useLayout().show(found.id)
    return true
  }

  const { command } = found
  const reply = (markdown: string) => void chat.addLocal(markdown, text)
  if (command.prompt) {
    let prompt: string
    try {
      prompt = command.prompt(parsed.args)
    } catch (e) {
      reply(`/${command.name} failed: ${e instanceof Error ? e.message : String(e)}`)
      return true
    }
    return chat.send(prompt)
  }
  // Empty the box first: a command that takes a while shouldn't leave its text there.
  chat.draft = ''
  try {
    const result = await command.run!(parsed.args, { reply })
    if (typeof result === 'string' && result) reply(result)
  } catch (e) {
    reply(`/${command.name} failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  return true
}

/** Load Claude Code's commands for the open folder into the list (quietly: the list just stays as it was if it fails). */
export async function refreshClaudeCommands() {
  const chat = useChat()
  if (chat.blocker) return
  try {
    useSlash().setClaudeCommands(await chat.claudeCommands())
  } catch {
    /* Claude Code's commands are a bonus: Tinkr's own work without them */
  }
}
