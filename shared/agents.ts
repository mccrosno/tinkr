// The agents Tinkr can talk to. Both the app and the sidecar import this file.
// Claude goes through the Agent SDK; the others over ACP (sidecar/src/acp/).

export type AgentId = 'claude' | 'codex' | 'gemini' | 'grok' | 'opencode'

export const AGENT_IDS: readonly AgentId[] = ['claude', 'codex', 'gemini', 'grok', 'opencode']

export const AGENT_LABELS: Record<AgentId, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  grok: 'Grok',
  opencode: 'OpenCode',
}

export const isAgentId = (value: unknown): value is AgentId => AGENT_IDS.includes(value as AgentId)

/** What a chat can do with its agent, so the app hides the rest. */
export interface AgentFeatures {
  /** Plan and auto modes, besides manual. */
  allModes: boolean
  attachments: boolean
  /** Messages handed to a running turn. */
  steering: boolean
  /** Forking and rewinding a chat. */
  branching: boolean
  /** `/btw` and `/usage`. */
  sideQuestions: boolean
}

const ALL: AgentFeatures = { allModes: true, attachments: true, steering: true, branching: true, sideQuestions: true }
const NONE: AgentFeatures = { allModes: false, attachments: false, steering: false, branching: false, sideQuestions: false }

/**
 * The other agents take pictures and files as the agent allows (`acp/promptBlocks.ts`), and
 * messages handed to a running turn (they wait for the reply to end). They have no forking,
 * rewinding or side questions, and their modes are their own.
 */
const ACP: AgentFeatures = { ...NONE, attachments: true, steering: true }

export const agentFeatures = (id: AgentId): AgentFeatures => (id === 'claude' ? ALL : ACP)

/**
 * The agents' own slash commands Tinkr lets through. Anything else starting with "/" is
 * sent as ordinary text (`sidecar/src/acp/turn.ts`): some of their commands switch off
 * asking, change accounts or add tools, so only ones that do none of that are listed.
 */
export interface AgentCommand {
  name: string
  description: string
  /**
   * Sent instead of the command, as an ordinary request. Codex's own /review runs under a
   * "never ask" policy, so in Tinkr's read-only mode it can't run Git at all.
   */
  asPrompt?: string
}

export const AGENT_COMMANDS: Record<Exclude<AgentId, 'claude'>, AgentCommand[]> = {
  codex: [
    { name: 'compact', description: 'Summarize the chat so far to free up room' },
    {
      name: 'review',
      description: 'Review the uncommitted changes',
      asPrompt: 'Review the uncommitted changes in this project, including untracked files. Report bugs and risks, most serious first, with file and line. Change nothing.',
    },
  ],
  gemini: [{ name: 'compact', description: 'Summarize the chat so far to free up room' }],
  grok: [
    { name: 'compact', description: 'Summarize the chat so far to free up room' },
    { name: 'review', description: 'Review code changes' },
    { name: 'session-info', description: 'Show details of this session' },
  ],
  opencode: [{ name: 'compact', description: 'Summarize the chat so far to free up room' }],
}

/** One of the other agents, as found on this machine. */
export interface AgentInfo {
  id: Exclude<AgentId, 'claude'>
  installed: boolean
  /** The vendor's own commands, for the user to run. */
  install: string
  signIn: string
}
