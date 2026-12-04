// The Account page: who is signed in to Claude Code, and signing in, switching and
// logging out. After any of those the agent is restarted, so nothing from the old
// account (its models, its usage limits) stays around.

import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { AccountDetails, SignIn } from '../agent/types'
import { useChat } from './chat'

export type AccountBusy = 'loading' | 'signingIn' | 'loggingOut'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const useAccount = defineStore('account', () => {
  const chat = useChat()
  const details = ref<AccountDetails | null>(null)
  const busy = ref<AccountBusy | null>(null)
  const error = ref('')
  /** Where to sign in, while waiting and if no browser opened. */
  const url = ref('')
  const waiting = shallowRef<SignIn | null>(null)

  /** Changing the account would pull it out from under a running turn. */
  const blocked = computed(() => (chat.anyRunning ? 'Wait for Claude to finish, or stop it, first.' : ''))

  function agent() {
    const provider = chat.agentProvider()
    if (!provider) throw new Error('The agent is not running.')
    return provider
  }

  async function read() {
    try {
      details.value = await agent().getAccount()
    } catch (e) {
      details.value = null
      error.value = message(e)
    }
  }

  async function load() {
    if (busy.value) return
    busy.value = 'loading'
    error.value = ''
    await read()
    busy.value = null
  }

  /** Run a change of account, then start the agent afresh and read who it is now. */
  async function change(work: () => Promise<void>) {
    if (busy.value || blocked.value) return
    error.value = ''
    try {
      await work()
    } catch (e) {
      error.value = message(e)
    }
    waiting.value = null
    url.value = ''
    // Also after a failure: a switch may have logged out before the sign-in was cancelled.
    busy.value = 'loading'
    await chat.restart()
    await read()
    busy.value = null
  }

  async function waitForSignIn(email?: string) {
    busy.value = 'signingIn'
    const signIn = agent().signIn(email, (link) => (url.value = link))
    waiting.value = signIn
    await signIn.done
  }

  async function logOutNow() {
    busy.value = 'loggingOut'
    await agent().logOut()
  }

  return {
    details,
    busy,
    error,
    url,
    blocked,
    load,
    /** With the current account's email filled in on the sign-in page. */
    signInAgain: () => change(() => waitForSignIn(details.value?.email)),
    switchAccount: () =>
      change(async () => {
        await logOutNow()
        await waitForSignIn()
      }),
    logOut: () => change(logOutNow),
    sendCode: (code: string) => waiting.value?.sendCode(code),
    cancel: () => waiting.value?.cancel(),
  }
})
