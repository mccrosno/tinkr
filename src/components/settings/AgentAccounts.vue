<script setup lang="ts">
// The Account page's cards for the agents besides Claude. Signing in is the agent's own
// command, typed into a terminal for the user to run. Logging out is confirmed, since it
// reaches every use of that agent on this computer, and so is using a free limit reset,
// which can't be undone.
import { computed, onMounted, ref, watch } from 'vue'
import { homeDir } from '@tauri-apps/api/path'
import { openUrl } from '@tauri-apps/plugin-opener'
import { AGENT_LABELS } from '@shared/agents'
import type { AgentId, AgentInfo } from '../../agent/types'
import { formatReset } from '../../chat/slashOutput'
import { agentUsageAction, type UsageAction } from '../../chat/usageLinks'
import { useAgentAccounts } from '../../stores/agentAccounts'
import { useChat } from '../../stores/chat'
import { useLayout } from '../../stores/layout'
import { useTerminal } from '../../stores/terminal'
import { useWorkspace } from '../../stores/workspace'
import { PANEL_ICONS, UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'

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

const more = (a: AgentInfo) => agentUsageAction(a.id, accounts.states[a.id]?.account?.plan)
const getMore = (action: UsageAction) => void ('url' in action ? openUrl(action.url) : toTerminal(action.command))

/** The agent whose free reset is waiting for a yes. */
const resetting = ref<AgentId | null>(null)

const resets = (id: AgentId) => accounts.states[id]?.usage?.resets
const resetsText = (id: AgentId) => {
  const { available, items } = resets(id)!
  const first = items.map((i) => i.expiresAt).filter((at) => at !== null).sort()[0]
  const date = first ? `, ${available > 1 ? 'the first ' : ''}expires ${new Date(first).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : ''
  return `Free limit resets: ${available}${date}`
}
const usedNow = (id: AgentId) =>
  (accounts.states[id]?.usage?.limits ?? []).map((l) => `${l.label} ${l.used === null ? 'unknown' : `${Math.round(l.used)}% used`}`).join(', ')

function useReset(id: AgentId) {
  resetting.value = null
  void accounts.useReset(id)
}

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
        <li v-if="accounts.states[a.id]!.usage!.credits">
          <span>Credits:</span> {{ accounts.states[a.id]!.usage!.credits!.unlimited ? 'unlimited' : (accounts.states[a.id]!.usage!.credits!.balance ?? 'some') }}
        </li>
        <li v-if="resets(a.id)?.available">{{ resetsText(a.id) }}</li>
      </ul>
      <p v-else-if="accounts.states[a.id]?.usageError" class="muted">Couldn't read the usage: {{ accounts.states[a.id]!.usageError }}</p>
      <p v-if="accounts.states[a.id]?.resetNote" role="status">{{ accounts.states[a.id]!.resetNote }}</p>
      <div v-if="resetting === a.id && resets(a.id)?.available" class="actions" role="alert">
        <span>Use a free limit reset? It can't be undone. Now: {{ usedNow(a.id) || 'usage unknown' }}.</span>
        <button type="button" class="tk-button" data-testid="reset-confirm" :disabled="chat.anyRunning" @click="useReset(a.id)">Use one reset</button>
        <button type="button" class="tk-button" @click="resetting = null">Keep it</button>
      </div>
      <div v-else-if="resets(a.id)?.available || more(a)" class="actions">
        <button
          v-if="resets(a.id)?.available"
          type="button"
          class="tk-button"
          :disabled="chat.anyRunning || accounts.states[a.id]?.resetting"
          @click="resetting = a.id"
        >
          {{ accounts.states[a.id]?.resetting ? 'Resetting…' : 'Use a free reset…' }}
        </button>
        <button v-if="more(a)" type="button" class="tk-button" :title="more(a)!.hint" @click="getMore(more(a)!)">{{ more(a)!.label }}</button>
      </div>
    </template>
    <div v-if="confirming === a.id" class="actions">
      <span>This signs {{ AGENT_LABELS[a.id] }} out everywhere on this computer, not only in Tinkr.</span>
      <button type="button" class="tk-button" @click="logOut(a)">Log out</button>
      <button type="button" class="tk-button" @click="confirming = null">Cancel</button>
    </div>
    <div v-else class="actions">
      <button v-if="!signedIn(a.id) || a.id === 'opencode'" type="button" class="tk-button" :title="`Type '${a.signIn}' into a terminal. Press Enter there to run it.`" @click="toTerminal(a.signIn)">
        {{ a.id === 'opencode' ? 'Connect' : 'Sign in' }}
      </button>
      <button v-else type="button" class="tk-icon-button" :title="`Sign in again\nTypes '${a.signIn}' into a terminal`" aria-label="Sign in again" @click="toTerminal(a.signIn)">
        <AppIcon :icon="{ path: PANEL_ICONS.terminal }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" title="Refresh" aria-label="Refresh" @click="accounts.refresh(a.id)"><AppIcon :icon="{ path: UI_ICONS.refresh }" :size="16" /></button>
      <button v-if="signedIn(a.id)" type="button" class="quiet" :disabled="chat.anyRunning" @click="confirming = a.id">Log out…</button>
    </div>
  </div>
  <p v-if="missing.length" class="muted">Not installed: {{ missing.map((a) => AGENT_LABELS[a.id]).join(', ') }}. See Agents.</p>
  <p v-if="installed.length" class="muted">To switch accounts, log out and sign in again. Signing in happens in a terminal; press Refresh afterwards.</p>
</template>

<style scoped>
.agent { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; padding: 8px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); }
.name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; }
.status { min-width: 0; overflow-wrap: anywhere; color: var(--tk-text-muted); }
p { margin: 0; }
.usage { margin: 0; padding: 0; list-style: none; font-size: calc(12.5px * var(--tk-text-scale)); }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.muted { margin: 0; color: var(--tk-text-muted); }
.quiet { margin-left: auto; padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.quiet:hover:enabled { color: var(--tk-text); }
.problem { margin: 0; color: var(--tk-danger); }
</style>
