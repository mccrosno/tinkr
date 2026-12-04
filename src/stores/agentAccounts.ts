// Who the agents besides Claude are signed in as, and what they've used. Each answer
// starts the agent's own program for a moment, so it's asked when something wants it
// (the Account page, the status dot, /usage) and then kept. Claude's account is in
// account.ts.

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AgentAccount, AgentId, AgentUsage } from '../agent/types'
import { useChat } from './chat'

export interface AgentAccountState {
  loading: boolean
  account?: AgentAccount
  usage?: AgentUsage
  error?: string
  /** Usage can fail on its own, e.g. when signed out. */
  usageError?: string
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const useAgentAccounts = defineStore('agentAccounts', () => {
  const chat = useChat()
  const states = ref<Partial<Record<AgentId, AgentAccountState>>>({})

  function provider() {
    const found = chat.agentProvider()
    if (!found) throw new Error('The agent is not running.')
    return found
  }

  const set = (id: AgentId, change: Partial<AgentAccountState>) => {
    states.value = { ...states.value, [id]: { loading: false, ...states.value[id], ...change } }
  }

  /** Who is signed in. Asked once, unless `again`. */
  async function load(id: AgentId, again = false) {
    const known = states.value[id]
    if (known?.loading || (!again && (known?.account || known?.error))) return
    set(id, { loading: true, error: undefined })
    try {
      set(id, { loading: false, account: await provider().getAgentAccount(id) })
    } catch (e) {
      set(id, { loading: false, account: undefined, error: message(e) })
    }
  }

  async function loadUsage(id: AgentId) {
    set(id, { usageError: undefined })
    try {
      set(id, { usage: await provider().getAgentUsage(id) })
    } catch (e) {
      set(id, { usage: undefined, usageError: message(e) })
    }
  }

  /** The account and the usage, afresh. */
  const refresh = (id: AgentId) => Promise.all([load(id, true), loadUsage(id)])

  async function logOut(id: AgentId) {
    if (chat.anyRunning) return set(id, { error: 'Wait for the running reply to finish, or stop it, first.' })
    set(id, { loading: true, error: undefined })
    try {
      await provider().logOutAgent(id)
    } catch (e) {
      return set(id, { loading: false, error: message(e) })
    }
    chat.forgetModels(id)
    set(id, { loading: false, account: undefined, usage: undefined })
    await refresh(id)
  }

  return { states, load, loadUsage, refresh, logOut }
})
