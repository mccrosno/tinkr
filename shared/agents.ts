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
  /** Model and effort pickers. */
  models: boolean
  attachments: boolean
  /** Messages handed to a running turn. */
  steering: boolean
  /** Saved chats: listed, reopened, renamed, forked and rewound. */
  history: boolean
  /** `/btw` and `/usage`. */
  sideQuestions: boolean
}

const ALL: AgentFeatures = { allModes: true, models: true, attachments: true, steering: true, history: true, sideQuestions: true }
const NONE: AgentFeatures = { allModes: false, models: false, attachments: false, steering: false, history: false, sideQuestions: false }

export const agentFeatures = (id: AgentId): AgentFeatures => (id === 'claude' ? ALL : NONE)

/** One of the other agents, as found on this machine. */
export interface AgentInfo {
  id: Exclude<AgentId, 'claude'>
  installed: boolean
  /** The vendor's own commands, for the user to run. */
  install: string
  signIn: string
}
