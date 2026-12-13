<script setup lang="ts">
// The middle of the card for starting chats: each chat's instructions on a tab, with the model
// it will get and room to add to them, then the options. Settings > Chat can fold the tabs
// away behind a "Review instructions" button. StartChatCard.vue holds the rest (what Claude
// wants to do, and the answers) and puts this where Tinkr's own look or a skin's `form` port
// has room for it.
import { computed, ref } from 'vue'
import { useChat, type ChatMessage } from '../stores/chat'
import { prefs } from '../app/preferences'
import { EFFORT_LABELS, modelLabel, modelPickerOptions, pickedModel } from '../chat/models'
import type { EffortLevel } from '../agent/types'
import PickerMenu from './PickerMenu.vue'
import { slugFrom, worktreeNames } from '../git/worktree'
import { useWorktrees } from '../stores/worktrees'

const props = defineProps<{ request: NonNullable<ChatMessage['permission']> }>()
const chat = useChat()

const asked = computed(() => props.request.appChange!.startChat!)
// The choices live on the message (StartChatCard.vue makes them), so they survive the card being redrawn.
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
</template>

<style scoped>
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
