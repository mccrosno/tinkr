// The agent's state in words and as a color, for the chat on screen: for Claude, which
// Claude Code is in use, how it's signed in, and whether anything needs attention; for
// another agent, whether it's installed. Shown by the agent status dot.

import { computed, watch } from 'vue'
import { useAgentAccounts } from '../stores/agentAccounts'
import { useChat } from '../stores/chat'

export type AgentTone = 'ok' | 'pending' | 'warn' | 'bad'

export function useAgentStatus() {
  const chat = useChat()

  const other = computed(() => chat.agentId !== 'claude')
  const info = computed(() => chat.agents?.find((a) => a.id === chat.agentId))
  watch(
    () => other.value && chat.connection === 'connected' && !chat.agents,
    (needed) => needed && void chat.loadAgents(),
    { immediate: true },
  )

  const accounts = useAgentAccounts()
  const account = computed(() => accounts.states[chat.agentId]?.account)
  watch(
    () => (other.value && info.value?.installed ? chat.agentId : null),
    (id) => id && void accounts.load(id),
    { immediate: true },
  )

  const agent = computed(() => {
    if (chat.connection === 'connecting') return 'Starting agent…'
    if (chat.connection === 'disconnected') return 'Agent stopped'
    if (other.value) return info.value?.installed === false ? `${chat.agentLabel} not found` : chat.agentLabel
    const cli = chat.cli
    if (!cli) return 'Checking Claude Code…'
    if (cli.state === 'missing') return 'Claude Code not found'
    if (cli.state === 'outdated') return `Claude Code ${cli.version} (update needed)`
    if (cli.state === 'error') return 'Claude Code error'
    return `Claude Code ${cli.version}`
  })

  const auth = computed(() => {
    // Never Claude's login in another agent's chat. Nothing is said until it's known.
    if (other.value) {
      const a = account.value
      if (!a || a.loggedIn === null) return ''
      return a.loggedIn ? (a.plan ?? 'Signed in') : 'Not signed in'
    }
    const a = chat.auth
    // Login only means something once a working CLI was found.
    if (!a || chat.cli?.state !== 'ok') return ''
    switch (a.state) {
      case 'subscription':
        return a.plan
      case 'apiKey':
        return `API key (${a.source})`
      case 'signedOut':
        return 'Not signed in'
      case 'unknown':
        return 'Login unknown'
    }
  })

  const tone = computed<AgentTone>(() => {
    if (other.value && chat.connection === 'connected') return !info.value ? 'pending' : !info.value.installed ? 'bad' : account.value?.loggedIn === false ? 'warn' : 'ok'
    if (chat.connection === 'disconnected' || chat.cli?.state === 'error' || chat.cli?.state === 'missing') return 'bad'
    if (chat.connection === 'connecting' || !chat.cli || !chat.auth) return 'pending'
    if (chat.cli.state !== 'ok' || chat.auth.state === 'signedOut' || chat.auth.state === 'unknown') return 'warn'
    return 'ok'
  })

  return { agent, auth, tone }
}
