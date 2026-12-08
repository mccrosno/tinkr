// How Claude Code's MCP servers are doing, per chat folder: `/mcp` opens a card listing them
// (`components/McpStatus.vue`), and a small dot under the message box says when one needs
// signing in or has failed. Status only: servers are added and changed in Claude Code
// itself (`claude mcp`). Each Claude turn reports its servers as it starts (`mcpServers`),
// so the dot needs no checks of its own; the card asks the agent afresh.

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { McpServerInfo } from '../agent/types'
import { useChat } from './chat'

/** A folder as a key: one spelling per folder (null = chats without a folder). */
export const folderKey = (folder: string | null) => (folder ? folder.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase() : '')

/** The servers that need the user: signing in, or failed. */
export const problemsOf = (servers: McpServerInfo[]) => servers.filter((s) => s.status === 'failed' || s.status === 'needs-auth')

/** Which problems these are, so the dot stays away until something new goes wrong. */
export const problemKey = (servers: McpServerInfo[]) =>
  problemsOf(servers)
    .map((s) => `${s.name}\u0000${s.status}`)
    .sort()
    .join('\u0001')

/** The dot's colour: red if any failed, amber if one only needs signing in, none if all is well. */
export const dotLevel = (servers: McpServerInfo[]): 'failed' | 'needs-auth' | null => {
  const problems = problemsOf(servers)
  return problems.some((s) => s.status === 'failed') ? 'failed' : problems.length ? 'needs-auth' : null
}

export const STATE_LABELS: Record<McpServerInfo['status'], string> = {
  connected: 'Connected',
  'needs-auth': 'Needs sign-in',
  failed: 'Failed',
  pending: 'Connecting',
  disabled: 'Off',
}

export const useMcp = defineStore('mcp', () => {
  const chat = useChat()
  /** The last answer for each folder. */
  const byFolder = ref<Record<string, McpServerInfo[]>>({})
  /** The problems the user has already seen in the card, per folder. */
  const seen = ref<Record<string, string>>({})
  const open = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)

  const folder = () => chat.currentChat().folder
  const servers = computed(() => byFolder.value[folderKey(folder())] ?? null)
  const isClaude = computed(() => chat.agentId === 'claude')
  const level = computed(() => (isClaude.value && servers.value ? dotLevel(servers.value) : null))
  /** Show the dot: something is wrong that the card hasn't shown yet. */
  const showDot = computed(() => !!level.value && !open.value && seen.value[folderKey(folder())] !== problemKey(servers.value ?? []))

  // The card is about the chat on screen: another chat closes it.
  watch(
    () => chat.currentChat().id,
    () => open.value && close(),
  )

  chat.onAgentEvent((e) => {
    if (e.type === 'mcpServers') byFolder.value = { ...byFolder.value, [folderKey(e.cwd)]: e.servers }
  })

  let asking = 0
  /** Ask the agent afresh (it starts Claude Code for it, which can take a few seconds). */
  async function refresh() {
    const provider = chat.agentProvider()
    if (!provider?.mcpStatus) {
      error.value = 'The agent is not connected.'
      return
    }
    const key = folderKey(folder())
    const mine = ++asking
    loading.value = true
    error.value = null
    try {
      const list = await provider.mcpStatus(folder() ?? undefined)
      byFolder.value = { ...byFolder.value, [key]: list }
    } catch (e) {
      if (mine === asking) error.value = e instanceof Error ? e.message : String(e)
    } finally {
      if (mine === asking) loading.value = false
    }
  }

  /** Open the card (`/mcp`, or the dot) and check again. */
  function show() {
    shownFor = folderKey(folder())
    open.value = true
    void refresh()
  }
  /** The folder the open card is about (the chat on screen may have changed since). */
  let shownFor = ''

  /** Close the card; what it showed counts as seen. */
  function close() {
    open.value = false
    seen.value = { ...seen.value, [shownFor]: problemKey(byFolder.value[shownFor] ?? []) }
  }

  return { byFolder, servers, level, showDot, open, loading, error, isClaude, refresh, show, close }
})
