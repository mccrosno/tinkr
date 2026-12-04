<script setup lang="ts">
// The Account page's cards for the agents besides Claude. Signing in is the agent's own
// command, typed into a terminal for the user to run. Logging out is confirmed, since it
// reaches every use of that agent on this computer.
import { computed, onMounted, ref, watch } from 'vue'
import { homeDir } from '@tauri-apps/api/path'
import { AGENT_LABELS } from '@shared/agents'
import type { AgentId, AgentInfo } from '../../agent/types'
import { formatReset } from '../../chat/slashOutput'
import { useAgentAccounts } from '../../stores/agentAccounts'
import { useChat } from '../../stores/chat'
import { useLayout } from '../../stores/layout'
import { useTerminal } from '../../stores/terminal'
import { useWorkspace } from '../../stores/workspace'

const chat = useChat()
const accounts = useAgentAccounts()
const terminal = useTerminal()
const layout = useLayout()
const ws = useWorkspace()

const confirming = ref<AgentId | null>(null)
const installed = computed(() => (chat.agents ?? []).filter((a) => a.installed))
const missing = computed(() => (chat.agents ?? []).filter((a) => !a.installed))

onMounted(() => void chat.loadAgents())
watch(installed, (list) => list.forEach((a) => !accounts.states[a.id] && void accounts.refresh(a.id)), { immediate: true })

/** Open a terminal with `command` typed in, not run: pressing Enter is the user's. */
async function toTerminal(command: string) {
  const key = terminal.create(ws.root ?? (await homeDir()))
  terminal.write(key, command)
  layout.show('terminal')
}

function status(id: AgentId) {
  const state = accounts.states[id]
  if (!state || state.loading) return 'Checking…'
  const a = state.account
  if (!a) return ''
  if (a.loggedIn === null) return "Couldn't tell whether it's signed in."
  if (!a.loggedIn) return 'Not signed in.'
  if (a.providers) return `Connected: ${a.providers.join(', ')}`
  return ['Signed in', a.email && `as ${a.email}`, a.plan && `(${a.plan})`].filter(Boolean).join(' ')
}

const limitText = (used: number | null, resetsAt: string | null) => {
  const reset = formatReset(resetsAt, Date.now())
  return [used === null ? 'used: unknown' : `${Math.round(used)}% used`, reset && `resets ${reset}`].filter(Boolean).join(', ')
}

const signedIn = (id: AgentId) => accounts.states[id]?.account?.loggedIn !== false

function logOut(a: AgentInfo) {
  confirming.value = null
  // OpenCode asks which provider, so only the user can answer it.
  if (a.id === 'opencode') void toTerminal('opencode auth logout')
  else void accounts.logOut(a.id)
}
</script>

<template>
  <div v-for="a in installed" :key="a.id" class="agent" :data-account="a.id">
    <div class="name">
      <strong>{{ AGENT_LABELS[a.id] }}</strong>
      <span class="status">{{ status(a.id) }}</span>
    </div>
    <p v-if="accounts.states[a.id]?.error" class="problem" role="alert">{{ accounts.states[a.id]!.error }}</p>
    <p v-if="accounts.states[a.id]?.account?.note" class="muted">{{ accounts.states[a.id]!.account!.note }}</p>
    <template v-if="signedIn(a.id)">
      <ul v-if="accounts.states[a.id]?.usage" class="usage">
        <li v-for="l in accounts.states[a.id]!.usage!.limits" :key="l.label">
          <span>{{ l.label }}:</span> {{ limitText(l.used, l.resetsAt) }}
        </li>
        <li v-for="note in accounts.states[a.id]!.usage!.notes" :key="note" class="muted">{{ note }}</li>
      </ul>
      <p v-else-if="accounts.states[a.id]?.usageError" class="muted">Couldn't read the usage: {{ accounts.states[a.id]!.usageError }}</p>
    </template>
    <div v-if="confirming === a.id" class="actions">
      <span>This signs {{ AGENT_LABELS[a.id] }} out everywhere on this computer, not only in Tinkr.</span>
      <button type="button" class="tk-button" @click="logOut(a)">Log out</button>
      <button type="button" class="tk-button" @click="confirming = null">Cancel</button>
    </div>
    <div v-else class="actions">
      <button type="button" class="tk-button" :title="`Type '${a.signIn}' into a terminal. Press Enter there to run it.`" @click="toTerminal(a.signIn)">
        {{ a.id === 'opencode' ? 'Connect a provider' : signedIn(a.id) ? 'Sign in again' : 'Sign in' }}
      </button>
      <button v-if="signedIn(a.id)" type="button" class="tk-button" :disabled="chat.anyRunning" @click="confirming = a.id">Log out…</button>
      <button type="button" class="tk-button" @click="accounts.refresh(a.id)">Refresh</button>
    </div>
  </div>
  <p v-if="missing.length" class="muted">Not installed: {{ missing.map((a) => AGENT_LABELS[a.id]).join(', ') }}. See Agents.</p>
  <p v-if="installed.length" class="muted">To switch accounts, log out and sign in again. Signing in happens in a terminal; press Refresh afterwards.</p>
</template>

<style scoped>
.agent { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; padding: 8px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); }
.name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; }
.status { min-width: 0; overflow-wrap: anywhere; color: var(--tk-text-muted); }
.usage { margin: 0; padding: 0; list-style: none; font-size: 12.5px; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.muted { margin: 0; color: var(--tk-text-muted); }
.problem { margin: 0; color: var(--tk-danger); }
</style>
