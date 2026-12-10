<script setup lang="ts">
// The card for starting chats: one for everything asked for at once. Each chat's
// instructions are on a tab, with the model it will get and room to add to them.
// Settings > Chat can fold the tabs away behind a "Review instructions" button.
import { computed, ref } from 'vue'
import { useChat, type ChatMessage } from '../stores/chat'
import { prefs } from '../app/preferences'
import { newStartForm } from '../chat/startForm'
import { EFFORT_LABELS, modelLabel, modelPickerOptions, pickedModel } from '../chat/models'
import type { EffortLevel } from '../agent/types'
import PickerMenu from './PickerMenu.vue'
import AppIcon from './AppIcon.vue'
import { UI_ICONS } from '../builtins/icons'
import { slugFrom, worktreeNames } from '../git/worktree'
import { useWorktrees } from '../stores/worktrees'

const props = defineProps<{ request: NonNullable<ChatMessage['permission']> }>()
const chat = useChat()

const asked = computed(() => props.request.appChange!.startChat!)
// The choices live on the message, so they survive the card being redrawn.
props.request.start ??= newStartForm(asked.value)
const form = computed(() => props.request.start!)

const several = computed(() => asked.value.chats.length > 1)
const tab = computed(() => Math.min(form.value.tab, asked.value.chats.length - 1))
const wanted = computed(() => asked.value.chats[tab.value]!)
const choice = computed(() => form.value.chats[tab.value]!)

const picks = computed(() => asked.value.chats.map((c) => chat.startModelFor(props.request.requestId, c.tier, asked.value.agent)))
const agent = computed(() => picks.value[tab.value]!.agent)
void chat.loadModels(agent.value)

const models = computed(() => chat.modelsOf(agent.value))
const model = computed(() => pickedModel(models.value, choice.value.model ?? picks.value[tab.value]!.model))
const modelOptions = computed(() => modelPickerOptions(models.value, model.value))
const efforts = computed(() => model.value?.efforts ?? [])
const effort = computed(() => {
  const level = choice.value.effort ?? wanted.value.effort
  return level && level !== 'default' && efforts.value.includes(level) ? level : ''
})
const effortOptions = computed(() => [{ value: '', label: 'Default effort' }, ...efforts.value.map((level) => ({ value: level, label: `${EFFORT_LABELS[level]} effort` }))])

const why = computed(() => {
  if (choice.value.model || choice.value.effort) return 'Your choice'
  const { tier, reason } = wanted.value
  if (!tier) return 'Same as this chat'
  return `${chat.agentLabel} picked this${reason ? `: ${reason}` : ''}`
})
const edited = (i: number) => {
  const c = form.value.chats[i]!
  return !!(c.note.trim() || c.model || c.effort)
}
function useForAll() {
  const { model: m, effort: e } = choice.value
  const value = m ?? model.value?.value ?? null
  for (const c of form.value.chats) Object.assign(c, { model: value, effort: e ?? (effort.value || 'default') })
}

const compact = computed(() => prefs.startCard.get() === 'compact')
const reviewing = ref(false)
const showTabs = computed(() => !compact.value || reviewing.value)

/** Chats approving would also cover; there are none without the replies coming back. */
const followUps = computed(() => (form.value.report ? (props.request.appChange?.followUps ?? []) : []))
const answer = (decision: 'allow' | 'deny' | 'doHere', onlyFirst = false) => void chat.respondToPermission(props.request.requestId, decision, undefined, onlyFirst)
const start = computed(() => {
  if (followUps.value.length) return followUps.value.length === 1 && !several.value ? 'Start both' : 'Start all'
  return several.value ? `Start all ${asked.value.chats.length}` : 'Start'
})
const input = (e: Event) => e.target as HTMLInputElement

// A new worktree per chat, beside this project: offered in a repository's top folder. Only
// this box asks for one; nothing the agent sends can.
const worktrees = useWorktrees()
void worktrees.refreshOffer()
const worktreeTip = computed(() => {
  const o = worktrees.offer
  if (!o) return ''
  const name = worktreeNames(o.repoName, slugFrom(wanted.value.title)).folderName
  return `${several.value ? 'Each chat gets' : 'The chat gets'} a folder beside this one (like ../${name}) on a new branch, from ${o.base.label} as last committed, and the project's Setup command runs there.`
})
</script>

<template>
  <div class="card" data-testid="permission" data-tk-part="chat.permission" data-tk-kind="permission" data-tk-state="pending" role="group" :aria-label="`Permission: ${request.appChange!.verb}`">
    <div class="head">{{ chat.agentLabel }} wants to <strong>{{ request.appChange!.verb }}</strong></div>

    <div v-if="!showTabs" class="compact">
      <span v-for="(c, i) in asked.chats" :key="i" class="tk-chip">{{ c.title }}</span>
      <button type="button" class="tk-button review" data-testid="review-instructions" @click="reviewing = true">Review instructions</button>
    </div>

    <div v-else class="chats" data-tk-part="chat.start">
      <div v-if="several" class="tabs" role="tablist">
        <button
          v-for="(c, i) in asked.chats"
          :key="i"
          type="button"
          role="tab"
          class="tab"
          data-tk-part="chat.start.tab"
          :aria-selected="i === tab"
          :title="edited(i) ? `${c.title} (changed)` : c.title"
          @click="form.tab = i"
        >
          <span class="name">{{ c.title }}</span>
          <span v-if="edited(i)" class="changed" aria-label="changed" />
        </button>
      </div>
      <div class="panel" :role="several ? 'tabpanel' : undefined">
        <div v-if="!several" class="title">{{ wanted.title }}</div>
        <pre class="prompt">{{ wanted.prompt }}</pre>
        <div class="model">
          <PickerMenu v-if="models.length" label="Model" below :value="model?.value ?? ''" :options="modelOptions" :title="model ? modelLabel(model) : undefined" @pick="choice.model = $event" />
          <PickerMenu v-if="efforts.length" label="Effort" below fixed :value="effort" :options="effortOptions" @pick="choice.effort = ($event || 'default') as EffortLevel | 'default'" />
          <span class="why">{{ why }}</span>
          <button v-if="several && (choice.model || choice.effort)" type="button" class="link" @click="useForAll">Use for all {{ asked.chats.length }}</button>
        </div>
        <textarea v-model="choice.note" rows="2" :placeholder="several ? 'Add instructions for this chat (optional)' : 'Add instructions (optional)'" :aria-label="`Instructions to add to ${wanted.title}`" />
      </div>
    </div>

    <textarea v-if="several || !showTabs" v-model="form.note" rows="1" :placeholder="several ? 'Add instructions for all of them (optional)' : 'Add instructions (optional)'" aria-label="Instructions to add to every chat" />

    <div class="options">
      <label><input type="checkbox" :checked="form.nest" @change="form.nest = input($event).checked" /> Nest under this chat</label>
      <label><input type="checkbox" :checked="form.report" @change="form.report = input($event).checked" /> {{ several ? 'Send replies back here, together' : 'Send its reply back here' }}</label>
      <label v-if="worktrees.offer" :title="worktreeTip" data-testid="start-worktree">
        <input type="checkbox" :checked="form.worktree" @change="form.worktree = input($event).checked" /> {{ several ? 'Each in a new worktree' : 'In a new worktree' }}
      </label>
    </div>
    <div v-if="followUps.length" class="then">
      <span class="note">Then, without asking again:</span>
      <div v-for="title in followUps" :key="title" class="step"><span class="tk-status-dot" data-status="planned" />{{ title }}</div>
    </div>
    <p v-if="request.appChange!.note" class="note">{{ request.appChange!.note }}</p>

    <div class="tk-actions">
      <button type="button" class="tk-button primary" @click="answer('allow')">{{ start }}</button>
      <button v-if="followUps.length" type="button" class="tk-icon-button" title="Start only the first" aria-label="Start only the first" @click="answer('allow', true)">
        <AppIcon :icon="{ path: UI_ICONS.first }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" :title="'Do it here\nDon\'t start a chat: do the work in this one'" aria-label="Do it here" @click="answer('doHere')">
        <AppIcon :icon="{ path: UI_ICONS.doHere }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" title="Deny" aria-label="Deny" @click="answer('deny')">
        <AppIcon :icon="{ path: UI_ICONS.close }" :size="16" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.card { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 8px 12px; border: 1px solid var(--tk-accent); border-radius: var(--tk-radius); background: var(--tk-surface); }
.compact { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.review { margin-left: auto; border-color: var(--tk-accent); color: var(--tk-accent); }
.chats { min-width: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.tabs { display: flex; min-width: 0; overflow-x: auto; border-bottom: 1px solid var(--tk-border); }
.tab { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 200px; padding: 6px 10px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); cursor: pointer; }
.tab[aria-selected='true'] { border-bottom-color: var(--tk-accent); color: var(--tk-text); }
.tab .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.changed { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--tk-accent); }
.panel { display: flex; flex-direction: column; gap: 6px; padding: 8px; }
.title { font-weight: 600; }
.prompt { max-height: 140px; margin: 0; padding: 6px 8px; overflow-y: auto; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; }
.model { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.why { min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.link { margin-left: auto; padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-decoration: underline; cursor: pointer; }
.link:hover { color: var(--tk-text); }
textarea { width: 100%; box-sizing: border-box; padding: 6px 8px; resize: vertical; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); color: var(--tk-text); font: inherit; font-size: calc(13px * var(--tk-text-scale)); }
textarea:focus { outline: none; border-color: var(--tk-accent); }
.options { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.options label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.options input { accent-color: var(--tk-accent); }
.then { display: flex; flex-direction: column; gap: 3px; padding-top: 6px; border-top: 1px solid var(--tk-border); }
.step { display: flex; align-items: center; gap: 8px; }
.step .tk-status-dot { margin: 0; }
.note { margin: 0; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
</style>
