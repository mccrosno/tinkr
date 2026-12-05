// Where to get more of each agent's usage. Tinkr never buys anything itself: this is the
// vendor's page, opened in the system browser (where the user is signed in), or its own
// program in a terminal. Pure, tested in test/usageLinks.test.ts.

import type { AgentId } from '@shared/agents'
import type { AuthStatus } from '@shared/protocol'

export type UsageAction = { label: string; hint: string } & ({ url: string } | { command: string })

const OTHERS: Record<Exclude<AgentId, 'claude'>, UsageAction> = {
  codex: { label: 'Add Codex credits', hint: "Opens Codex's usage page in your browser.", url: 'https://chatgpt.com/codex/settings/usage' },
  // Antigravity sells credits from inside its own program.
  gemini: { label: 'Add AI credits', hint: "Types 'agy' into a terminal. Press Enter there, then type /credits.", command: 'agy' },
  // xAI gives no direct link, only where the page is.
  grok: { label: 'Add Grok credits', hint: 'Opens grok.com in your browser. Credits are under Settings, Usage.', url: 'https://grok.com/' },
  opencode: { label: 'Add OpenCode credits', hint: "Opens OpenCode's console in your browser. This is for OpenCode's own provider, not others you've connected.", url: 'https://opencode.ai/console' },
}

/** For another agent. `plan` is its account's: Codex with an API key is billed elsewhere. */
export function agentUsageAction(id: Exclude<AgentId, 'claude'>, plan?: string): UsageAction | null {
  return id === 'codex' && plan === 'API key' ? null : OTHERS[id]
}

const CLOUD = /bedrock|vertex|foundry|aws|mantle|gateway/i

/** For Claude, by how it's signed in. Null for a cloud provider, or when not known. */
export function claudeUsageAction(auth: AuthStatus | null | undefined): UsageAction | null {
  if (auth?.state === 'subscription') {
    // Anthropic offers free limit resets on this page, not to other programs.
    return { label: 'Free resets and usage credits', hint: 'Opens claude.ai Settings, Usage in your browser. A free reset, if you have one, is used there.', url: 'https://claude.ai/settings/usage' }
  }
  if (auth?.state === 'apiKey' && !CLOUD.test(auth.source)) {
    return { label: 'Add API credits', hint: "Opens the API's billing page in your browser.", url: 'https://platform.claude.com/settings/billing' }
  }
  return null
}
