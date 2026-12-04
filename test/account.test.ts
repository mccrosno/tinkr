import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { AgentProvider } from '../src/agent/types'
import { useAccount } from '../src/stores/account'
import { useChat } from '../src/stores/chat'

let calls: string[]
let finishSignIn: { resolve(): void; reject(e: Error): void }

beforeEach(() => {
  setActivePinia(createPinia())
  calls = []
  const chat = useChat()
  const provider: Partial<AgentProvider> = {
    getAccount: async () => ({ loggedIn: true, email: 'a@example.com', apiKeyInEnv: false }),
    signIn(email) {
      calls.push(`signIn ${email ?? ''}`.trim())
      const done = new Promise<void>((resolve, reject) => (finishSignIn = { resolve, reject }))
      return { done, sendCode: () => {}, cancel: () => finishSignIn.reject(new Error('Sign-in cancelled.')) }
    },
    logOut: async () => void calls.push('logOut'),
  }
  chat.agentProvider = () => provider as AgentProvider
  chat.restart = async () => void calls.push('restart')
})

const settle = () => new Promise((r) => setTimeout(r, 0))

describe('account', () => {
  test('signing in again fills in the email, then restarts the agent', async () => {
    const account = useAccount()
    await account.load()
    const done = account.signInAgain()
    expect(account.busy).toBe('signingIn')
    finishSignIn.resolve()
    await done
    expect(calls).toEqual(['signIn a@example.com', 'restart'])
    expect(account.busy).toBeNull()
  })

  test('switching logs out first; cancelling still restarts and says why', async () => {
    const account = useAccount()
    const done = account.switchAccount()
    await settle()
    account.cancel()
    await done
    expect(calls).toEqual(['logOut', 'signIn', 'restart'])
    expect(account.error).toBe('Sign-in cancelled.')
  })
})
