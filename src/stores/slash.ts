// The slash commands the message box offers. Four sources, in the order they win a name:
//   1. commands Tinkr and plugins register (`api.slashCommands`): they run code in the app,
//      or turn into a prompt for Claude;
//   2. panels: every panel is a command that opens it (`/files`, `/notes.notes`);
//   3. Claude Code's own: skills and commands the CLI says it can run, which go to Claude
//      as typed (Claude Code expands a skill itself).
// Nothing here talks to Claude except by sending the text of a Claude Code command.

import { AGENT_COMMANDS, type AgentId } from '@shared/agents'
import { defineStore } from 'pinia'
import { computed, markRaw, ref } from 'vue'
import type { SlashCommandInfo } from '../agent/types'
import { isCommandName, visibleClaudeCommands, type SlashEntry } from '../chat/slash'
import { useChat } from './chat'
import { usePlugins } from './plugins'

/** What a command's `run` can do besides its own work. */
export interface SlashContext {
  /** Show text (Markdown) in the chat as this command's output. It is never sent to Claude. */
  reply(markdown: string): void
}

export interface SlashCommandDefinition {
  /**
   * Set on Tinkr's own commands that only report something: other plugins may run them
   * (`api.slashCommands.run`), with that permission, or none for null.
   */
  pluginAccess?: 'usage' | null
  /** No agent may have it run (the run_command tool): always, or for these arguments. */
  userOnly?: boolean | ((args: string) => boolean)
  /** Without the slash: letters, digits and `_ - . :`. */
  name: string
  description?: string
  /** What follows the name, e.g. "<question>". Shown in the list. */
  argumentHint?: string
  /** Other names that run the same command. */
  aliases?: string[]
  /** Runs in the app, with what was typed after the name. Its output goes through `ctx.reply`. */
  run?(args: string, ctx: SlashContext): unknown
  /** Instead of running: the prompt to send to Claude for this command (needs the "agent" permission). */
  prompt?(args: string): string
}

export interface SlashCommand extends SlashCommandDefinition {
  plugin: string
  source: 'tinkr' | 'plugin'
}

export type Resolved = { kind: 'local'; command: SlashCommand } | { kind: 'panel'; id: string } | { kind: 'claude'; info: SlashCommandInfo }

export const useSlash = defineStore('slash', () => {
  const local = ref<SlashCommand[]>([])
  /** Claude Code's commands for the open folder; refreshed when the agent connects or the folder changes. */
  const claude = ref<SlashCommandInfo[]>([])

  const namesOf = (c: { name: string; aliases?: string[] }) => [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase())

  /** Add a command. Throws if the name is wrong or taken, so a plugin's mistake is reported in the Console. */
  function register(plugin: string, builtIn: boolean, def: SlashCommandDefinition) {
    for (const n of [def.name, ...(def.aliases ?? [])]) {
      if (!isCommandName(n)) throw new Error(`"${n}" isn't a command name: use letters, digits and _ - . :`)
    }
    if (!def.run === !def.prompt) throw new Error(`slash command "${def.name}" needs either run or prompt (not both, not neither)`)
    const taken = new Set(local.value.flatMap(namesOf))
    for (const n of namesOf(def)) if (taken.has(n)) throw new Error(`a slash command named "/${n}" already exists`)
    const command: SlashCommand = markRaw({ ...def, plugin, source: builtIn ? 'tinkr' : 'plugin' })
    local.value.push(command)
    return { dispose: () => (local.value = local.value.filter((c) => c !== command)) }
  }

  function setClaudeCommands(list: SlashCommandInfo[]) {
    claude.value = visibleClaudeCommands(list)
  }

  /** The chat's agent's own commands: Claude Code's, or the listed ones of another agent. */
  const offered = (id = useChat().agentId): SlashCommandInfo[] => {
    return id === 'claude' ? claude.value : AGENT_COMMANDS[id].map((c) => ({ ...c, argumentHint: '', aliases: [] }))
  }

  /** Every command, for the list. Earlier sources hide later ones with the same name. */
  const entries = computed<SlashEntry[]>(() => {
    const out: SlashEntry[] = []
    const seen = new Set<string>()
    const add = (e: SlashEntry) => {
      const names = namesOf(e)
      if (names.some((n) => seen.has(n))) return
      for (const n of names) seen.add(n)
      out.push(e)
    }
    for (const c of local.value) add({ name: c.name, description: c.description ?? '', argumentHint: c.argumentHint ?? '', aliases: c.aliases ?? [], source: c.source })
    for (const p of usePlugins().panels.values()) {
      if (isCommandName(p.id)) add({ name: p.id, description: `Open the ${p.title} panel`, argumentHint: '', aliases: [], source: 'panel' })
    }
    const source = useChat().agentId === 'claude' ? 'claude' : 'agent'
    for (const c of offered()) add({ name: c.name, description: c.description, argumentHint: c.argumentHint, aliases: c.aliases, source })
    return out
  })

  /** What `/name` runs in a chat of `agent` (the one on screen), or null if nothing has that name. */
  function resolve(name: string, agent?: AgentId): Resolved | null {
    const n = name.toLowerCase()
    const command = local.value.find((c) => namesOf(c).includes(n))
    if (command) return { kind: 'local', command }
    const panel = [...usePlugins().panels.keys()].find((id) => id.toLowerCase() === n)
    if (panel) return { kind: 'panel', id: panel }
    const info = offered(agent).find((c) => namesOf(c).includes(n))
    return info ? { kind: 'claude', info } : null
  }

  return { local, claude, entries, register, resolve, setClaudeCommands }
})
