<script setup lang="ts">
// The agents besides Claude: which are installed, how to get the rest, and which one new
// chats start with. Tinkr installs nothing and signs in to nothing itself: it shows each
// vendor's own command, and can type it into a terminal for the user to run.
import { computed, onMounted, watch } from 'vue'
import { homeDir } from '@tauri-apps/api/path'
import { AGENT_IDS, AGENT_LABELS } from '@shared/agents'
import type { AgentId } from '../../agent/types'
import { useChat } from '../../stores/chat'
import { TIERS, type Tier } from '@shared/startChat'
import { modelLabel } from '../../chat/models'
import { useLayout } from '../../stores/layout'
import { useTerminal } from '../../stores/terminal'
import { useWorkspace } from '../../stores/workspace'
import { PANEL_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'
import CopyButton from '../CopyButton.vue'
import SettingRow from './SettingRow.vue'

const chat = useChat()
const localServer = computed(() => chat.localServer)
const setLocalServer = (value: string) => chat.setLocalServer(value)
const terminal = useTerminal()
const layout = useLayout()
const ws = useWorkspace()

onMounted(() => void chat.loadAgents())
// The other agents' models, to name one for each kind of task.
watch(
  () => chat.agents,
  (list) => list?.forEach((a) => a.installed && void chat.loadModels(a.id)),
  { immediate: true },
)
const TIER_LABELS: Record<Tier, string> = { low: 'Simple tasks', mid: 'Ordinary tasks', high: 'High stakes' }

/** Open a terminal with `command` typed in, not run: pressing Enter is the user's. */
async function toTerminal(command: string) {
  const key = terminal.create(ws.root ?? (await homeDir()))
  terminal.write(key, command)
  layout.show('terminal')
}
</script>

<template>
  <div class="group">
    <SettingRow
      v-slot="{ bind }"
      label="Default agent"
      tip="What new chats start with. The picker under the message box changes just that chat."
      :changed="chat.defaultAgent !== 'claude'"
      @reset="chat.setDefaultAgent('claude')"
    >
      <select v-bind="bind" data-testid="default-agent" :value="chat.defaultAgent" @change="chat.setDefaultAgent(($event.target as HTMLSelectElement).value as AgentId)">
        <option v-for="id in AGENT_IDS" :key="id" :value="id">{{ AGENT_LABELS[id] }}</option>
      </select>
    </SettingRow>
  </div>
  <p class="hint" title="Each agent is a separate program with its own account. In their chats they ask before changing files or running commands.">
    Your messages and files go to each agent's maker.
  </p>
  <p class="hint" title="They may keep what you send and train on it (see opencode.ai/docs/zen). Don't use them on code you may not share.">
    OpenCode's free models may train on what you send.
  </p>
  <p v-if="!chat.agents" class="hint">Looking for installed agents…</p>
  <div v-for="a in chat.agents ?? []" :key="a.id" class="agent" :data-agent="a.id">
    <div class="name">
      <strong>{{ AGENT_LABELS[a.id] }}</strong>
      <span class="tk-chip">{{ a.installed ? 'Installed' : 'Not installed' }}</span>
    </div>
    <div v-for="step in a.installed ? [{ what: 'Sign in', command: a.signIn }] : [{ what: 'Install', command: a.install }, { what: 'Then sign in', command: a.signIn }]" :key="step.what" class="step">
      <span class="what">{{ step.what }}</span>
      <code>{{ step.command }}</code>
      <CopyButton :text="step.command" :label="`Copy the ${AGENT_LABELS[a.id]} command`" />
      <button type="button" class="tk-icon-button" title="Type it into a terminal. Press Enter there to run it." aria-label="Type it into a terminal" @click="toTerminal(step.command)">
        <AppIcon :icon="{ path: PANEL_ICONS.terminal }" :size="16" />
      </button>
    </div>
    <div v-if="a.installed && chat.modelsOf(a.id).length" class="tiers">
      <span class="about" title="Left on &quot;Same as the chat&quot; unless you name one.">Models for chats an agent starts.</span>
      <label v-for="tier in TIERS" :key="tier">
        {{ TIER_LABELS[tier] }}
        <select :data-tier="tier" :value="chat.tierModels()[a.id]?.[tier] ?? ''" @change="chat.setTierModel(a.id, tier, ($event.target as HTMLSelectElement).value)">
          <option value="">Same as the chat</option>
          <option v-for="m in chat.modelsOf(a.id)" :key="m.value" :value="m.value">{{ modelLabel(m) }}</option>
        </select>
      </label>
    </div>
  </div>
  <div><button type="button" class="tk-button" @click="chat.loadAgents()">Check again</button></div>

  <div class="group">
    <SettingRow
      v-slot="{ bind }"
      label="Local model server"
      description="For OpenCode. Your files and messages go there."
      tip="The address of a model server with OpenAI's API, such as Ollama (http://localhost:11434/v1) or LM Studio (http://localhost:1234/v1). Its models then appear in an OpenCode chat's model picker, marked (local)."
      :changed="!!localServer"
      @reset="setLocalServer('')"
    >
      <input v-bind="bind" type="url" class="tk-input" data-testid="local-server" placeholder="http://localhost:11434/v1" :value="localServer" @change="setLocalServer(($event.target as HTMLInputElement).value)" />
    </SettingRow>
  </div>
</template>

<style scoped>
.tiers { display: flex; flex-wrap: wrap; gap: 6px 12px; padding-top: 6px; border-top: 1px solid var(--tk-border); }
.tiers .about { flex-basis: 100%; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.tiers label { display: flex; align-items: center; gap: 6px; font-size: calc(12.5px * var(--tk-text-scale)); }
.hint { margin: 8px 0; color: var(--tk-text-muted); }
.agent { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; padding: 8px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); }
.name { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.step { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.what { flex: none; width: 84px; color: var(--tk-text-muted); }
code { flex: 1 1 160px; min-width: 0; padding: 4px 6px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; user-select: all; }
</style>
