// Who the agents besides Claude are signed in as, and what they've used. Each answer
// starts the agent's own program for a moment, so it's asked when something wants it
// (the Account page, the status dot, /usage) and then kept. Claude's account is in
// account.ts.

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AgentAccount, AgentId, AgentUsage, ResetOutcome } from '../agent/types'
import { useChat } from './chat'

export interface AgentAccountState {
  loading: boolean
  account?: AgentAccount
  usage?: AgentUsage
  error?: string
  /** Usage can fail on its own, e.g. when signed out. */
  usageError?: string
  /** A free limit reset is being used, and how the last try went. */
  resetting?: boolean
  resetNote?: string
}

const RESET_NOTES: Record<ResetOutcome, string> = {
  reset: 'Your limits were reset.',
  alreadyRedeemed: 'Your limits were reset.',
  nothingToReset: 'There was nothing to reset, so no free reset was used.',
  noCredit: 'There is no free reset left to use.',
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

  /**
   * The key of an attempt that got no answer. Trying again sends the same one, so a reset
   * that did go through isn't followed by a second.
   */
  const unanswered = new Map<AgentId, string>()

  /** Use one of the agent's free limit resets. Only for a click the user confirmed. */
  async function useReset(id: AgentId) {
    if (states.value[id]?.resetting) return
    if (chat.anyRunning) return set(id, { resetNote: 'Wait for the running reply to finish, or stop it, first.' })
    const key = unanswered.get(id) ?? crypto.randomUUID()
    unanswered.set(id, key)
    set(id, { resetting: true, resetNote: undefined })
    let note: string
    try {
      note = RESET_NOTES[await provider().resetAgentLimits(id, key)]
      unanswered.delete(id)
    } catch (e) {
      note = `Couldn't confirm the reset: ${message(e)} Check the usage here before trying again.`
    }
    chat.forgetAgentUsage(id)
    await loadUsage(id)
    set(id, { resetting: false, resetNote: note })
  }

  async function logOut(id: AgentId) {
    if (chat.anyRunning) return set(id, { error: 'Wait for the running reply to finish, or stop it, first.' })
    set(id, { loading: true, error: undefined })
    try {
      await provider().logOutAgent(id)
    } catch (e) {
      return set(id, { loading: false, error: message(e) })
    }
    chat.forgetModels(id)
    unanswered.delete(id)
    chat.forgetAgentUsage(id)
    set(id, { loading: false, account: undefined, usage: undefined, resetNote: undefined })
    await refresh(id)
  }

  return { states, load, loadUsage, refresh, useReset, logOut }
})
