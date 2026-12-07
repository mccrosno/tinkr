// The run_command tool: a slash command the user asked an agent to run. The sidecar puts
// the exact line on a card first; the command then runs once the reply is over, since
// something like /compact can't run in the middle of one.

import type { AgentId } from '@shared/agents'
import { parseSlash } from '../chat/slash'
import { useSlash } from '../stores/slash'

/** The agents' own commands that sign in or out, or change what an agent may do or reach. */
const USER_ONLY = new Set(['login', 'logout', 'permissions', 'allowed-tools', 'config', 'hooks', 'add-dir', 'mcp', 'privacy-settings'])

/** Why an agent may not have `line` run, or null if it may. */
export function refusedCommand(line: string, agent: AgentId): string | null {
  const parsed = parseSlash(line)
  if (!parsed) return `"${line}" isn't a slash command. Give it as the user would type it, e.g. "/compact".`
  const found = useSlash().resolve(parsed.name, agent)
  if (!found) return `There's no command called /${parsed.name} in this chat.`
  const userOnly =
    found.kind === 'local'
      ? typeof found.command.userOnly === 'function'
        ? found.command.userOnly(parsed.args)
        : !!found.command.userOnly
      : found.kind === 'claude' && USER_ONLY.has(found.info.name.toLowerCase())
  return userOnly ? `/${parsed.name}${parsed.args ? ` ${parsed.args}` : ''} is only for the user to run. Ask them to type it.` : null
}
