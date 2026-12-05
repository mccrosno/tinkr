// Using a free limit reset: one attempt keeps one key until it gets an answer.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { useAgentAccounts } from '../src/stores/agentAccounts'
import { useChat } from '../src/stores/chat'

let keys: string[]
let answer: () => Promise<string>

beforeEach(() => {
  setActivePinia(createPinia())
  keys = []
  const provider = {
    resetAgentLimits: (_id: string, key: string) => (keys.push(key), answer()),
    getAgentUsage: async () => ({ limits: [], notes: [] }),
  }
  useChat().agentProvider = (() => provider) as never
})

describe('using a free limit reset', () => {
  test('a try with no answer is repeated with the same key; the next reset has a new one', async () => {
    const accounts = useAgentAccounts()
    answer = () => Promise.reject(new Error("The agent didn't answer in time."))
    await accounts.useReset('codex')
    expect(accounts.states.codex?.resetNote).toContain("Couldn't confirm")
    answer = async () => 'alreadyRedeemed'
    await accounts.useReset('codex')
    expect(accounts.states.codex?.resetNote).toBe('Your limits were reset.')
    await accounts.useReset('codex')
    expect(keys[1]).toBe(keys[0]!)
    expect(keys[2]).not.toBe(keys[0]!)
    expect(accounts.states.codex?.resetting).toBe(false)
  })

  test('a second click while one is under way does nothing', async () => {
    const accounts = useAgentAccounts()
    let finish = (_: string) => {}
    answer = () => new Promise((resolve) => (finish = resolve))
    const first = accounts.useReset('codex')
    await accounts.useReset('codex')
    finish('reset')
    await first
    expect(keys).toHaveLength(1)
  })
})
