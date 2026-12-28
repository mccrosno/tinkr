<script setup lang="ts">
// The row under the message box: attach, the pickers and plugins' buttons on the left, how
// full the context is and Send/Stop on the right. When the left side doesn't fit it isn't
// squeezed: one "…" button takes its place, with all of it in a menu.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AGENT_IDS, AGENT_LABELS } from '@shared/agents'
import { EFFORT_LABELS, modelLabel, modelPickerOptions } from '../chat/models'
import { UI_ICONS } from '../builtins/icons'
import { checkAction, runAction } from '../plugins/actions'
import { CHAT_MODES, offersMode, useChat } from '../stores/chat'
import { useAppearance } from '../stores/appearance'
import { usePlugins } from '../stores/plugins'
import { useSettingsView } from '../stores/settingsView'
import type { AgentId, ChatMode, EffortLevel } from '../agent/types'
import ActionSlot from './ActionSlot.vue'
import AppIcon from './AppIcon.vue'
import IconButton from './IconButton.vue'
import GrantsMenu from './GrantsMenu.vue'
import PickerMenu, { type PickerOption } from './PickerMenu.vue'
import WorktreeToggle from './WorktreeToggle.vue'
import SkinnedView from './SkinnedView'
import { useSkinned } from './skinned'
import { composerVM, type ComposerActions, type ComposerVM } from '../kit/skin/targets/composer'
import { stopVM } from '../kit/skin/targets/stop'
import { composerInput, queueHint } from '../views/composer/input'
import { useWorktrees } from '../stores/worktrees'
import { useVoice } from '../stores/voice'

const props = defineProps<{ canSubmit: boolean; sendKey: string; newLineKey: string }>()
const emit = defineEmits<{ attach: [] }>()
const chat = useChat()
const plugins = usePlugins()
const worktrees = useWorktrees()
const appearance = useAppearance()

const voice = useVoice()
const voiceLabel = computed(() => (voice.active ? 'Stop dictation' : 'Dictate'))
const voiceTitle = computed(() => {
  if (voice.status === 'loading') return voice.progress > 0 && voice.progress < 100 ? `Getting the speech model (${voice.progress}%), once` : 'Starting dictation…'
  if (voice.status === 'listening') return 'Listening. Click to stop.'
  return 'Dictate: speak and the words appear in the message box'
})

const stopSkinned = useSkinned('tk-stop')
// Drawn by a skin only once one is chosen for view:composer; the same state as the markup below.
const skinned = useSkinned('view:composer')
const stopHint = computed(() => (chat.onlyBackground ? 'Stop background tasks' : 'Stop (Esc twice)'))
const stopVm = computed(() => stopVM({ hint: stopHint.value, quiet: props.canSubmit }, () => chat.stop()))

/** What a mode means in this chat: each agent's Manual and Auto work its own way. */
function describeMode(mode: ChatMode): string {
  const claude = CHAT_MODES.find((m) => m.value === mode)!.description
  if (chat.features.allModes || mode === 'bypass') return claude
  if (mode === 'default') return `${chat.agentLabel} asks before changing files or running commands, and may read without asking.`
  if (chat.agentId === 'grok') return "Grok's own reviewer approves or blocks actions. Plugin files and sensitive files are still asked about."
  if (chat.agentId === 'codex') {
    return "Codex works in this chat's folder on its own and asks about what it judges risky; what it changes unasked isn't shown for review. In a chat without a folder it asks as in Manual."
  }
  return `Changes to files in this chat's folder, and ordinary Tinkr settings, happen without asking. ${chat.agentLabel} still asks before running commands.`
}
const modeDescription = computed(() => describeMode(chat.mode))

/** Not a value an agent has: opens Settings, Agents. */
const SET_UP = 'setup'
const agentOptions = computed<PickerOption[]>(() => [
  ...AGENT_IDS.map((id) => {
    const missing = chat.agents?.find((a) => a.id === id)?.installed === false
    return { value: id as string, label: missing ? `${AGENT_LABELS[id]} (not installed)` : AGENT_LABELS[id] }
  }),
  { value: SET_UP, label: 'Set up agents…' },
])
function pickAgent(value: string) {
  if (value !== SET_UP) return chat.setAgent(value as AgentId)
  void plugins.executeCommand('view.account')
  useSettingsView().showSection('Agents')
}

const modeOptions = computed<PickerOption[]>(() =>
  CHAT_MODES.filter((m) => offersMode(m.value, chat.features.allModes)).map((m) => {
    const unavailable = m.value === 'auto' && chat.features.allModes && !chat.autoAvailable
    const description = describeMode(m.value)
    return { value: m.value, label: unavailable ? `${m.label} (not on this model)` : m.label, description, disabled: unavailable, warning: m.value === 'bypass' }
  }),
)
const modeLabel = computed(() => CHAT_MODES.find((m) => m.value === chat.mode)?.label ?? chat.mode)

// Model and effort share one picker. Effort's values carry a prefix to tell them apart.
const EFFORT = 'effort:'
const modelOptions = computed<PickerOption[]>(() => {
  const models: PickerOption[] = chat.chatModels.length ? modelPickerOptions(chat.chatModels, chat.modelOption) : []
  const efforts: PickerOption[] = chat.effortLevels.length
    ? [{ value: '', label: 'Default effort' }, ...chat.effortLevels.map((level) => ({ value: level as string, label: `${EFFORT_LABELS[level]} effort` }))].map((o) => ({
        value: EFFORT + o.value,
        label: o.label,
        checked: (chat.effectiveEffort ?? '') === o.value,
      }))
    : []
  return [
    ...models.map((o, i) => (i ? o : { ...o, heading: 'Model' })),
    ...efforts.map((o, i) => (i ? o : { ...o, heading: 'Effort' })),
  ]
})
const modelText = computed(() => {
  const effort = chat.effectiveEffort
  return [chat.chatModels.length && chat.modelOption ? modelLabel(chat.modelOption) : null, effort ? EFFORT_LABELS[effort] : null].filter(Boolean).join(' · ') || 'Default effort'
})
function pickModel(value: string) {
  if (value.startsWith(EFFORT)) chat.setEffort((value.slice(EFFORT.length) || null) as EffortLevel | null)
  else chat.setModel(value)
}

// The "…" menu: every value says which control it is for.
const prefixed = (prefix: string, options: PickerOption[]): PickerOption[] =>
  options.map((o) => ({ ...o, value: prefix + o.value, children: o.children && prefixed(prefix, o.children) }))
const actions = computed(() => plugins.actionsIn('chat-toolbar').filter((a) => checkAction(a, 'isVisible', true)))
const moreOptions = computed<PickerOption[]>(() => {
  const out: PickerOption[] = [{ value: 'attach', label: 'Attach files', action: true, disabled: !!chat.blocker }]
  if (voice.available) out.push({ value: 'voice', label: voice.active ? 'Stop dictation' : 'Dictate', action: true, disabled: !!chat.blocker || voice.status === 'stopping' })
  const group = (value: string, label: string, children: PickerOption[]) => out.push({ value, label, children, checked: false })
  if (chat.canChangeAgent)
    group('agents', `Agent: ${chat.agentLabel}`, prefixed('agent:', agentOptions.value).map((o) => ({ ...o, checked: o.value === `agent:${chat.agentId}` })))
  group('modes', `Mode: ${modeLabel.value}`, prefixed('mode:', modeOptions.value).map((o) => ({ ...o, checked: o.value === `mode:${chat.mode}` })))
  if (modelOptions.value.length) {
    const picked = `model:${chat.modelOption?.value ?? ''}`
    const tick = (options: PickerOption[]): PickerOption[] =>
      options.map((o) => ({ ...o, children: o.children && tick(o.children), checked: o.children ? undefined : (o.checked ?? o.value === picked) }))
    group(
      'models',
      modelText.value,
      // Effort values keep their own prefix after "model:".
      tick(prefixed('model:', modelOptions.value)),
    )
  }
  if (worktrees.offered) out.push({ value: 'worktree', label: 'New worktree', action: true, checked: worktrees.wanted })
  if (chat.grants.length) {
    group('grants', `Allowed in this chat: ${chat.grants.length}`, [
      ...chat.grants.map((g) => ({ value: `grant:${g.id}`, label: `Take back: ${g.label}`, action: true })),
      ...(chat.grants.length > 1 ? [{ value: 'grants-all', label: 'Take back all', action: true }] : []),
    ])
  }
  for (const a of actions.value) {
    out.push({ value: `action:${a.key}`, label: a.def.title, action: true, disabled: !checkAction(a, 'isEnabled', true), checked: a.def.isActive ? checkAction(a, 'isActive', false) : undefined })
  }
  return out
})
function pickMore(value: string) {
  const rest = value.slice(value.indexOf(':') + 1)
  if (value === 'attach') emit('attach')
  else if (value === 'voice') void voice.toggle()
  else if (value === 'worktree') worktrees.choose(!worktrees.wanted)
  else if (value === 'grants-all') void chat.revokeGrant()
  else if (value.startsWith('agent:')) pickAgent(rest)
  else if (value.startsWith('mode:')) chat.setMode(rest as ChatMode)
  else if (value.startsWith('model:')) pickModel(rest)
  else if (value.startsWith('grant:')) void chat.revokeGrant(rest)
  else if (value.startsWith('action:')) {
    const action = actions.value.find((a) => a.key === rest)
    if (action) void runAction(action)
  }
}

// Whether the controls fit. The slot's width doesn't depend on what is in it, and the
// controls are always laid out at their full width (only hidden), so this can't flicker.
// That holds only while nothing beside the slot depends on `collapsed`: hiding something in
// `.end` when folded widens the slot, the controls fit again, and the row flips forever.
const slotEl = ref<HTMLElement>()
const controls = ref<HTMLElement>()
const collapsed = ref(false)
let watcher: ResizeObserver | undefined
// Both are only there under Tinkr's own markup: a skin draws its own, which doesn't fold.
function observe() {
  watcher?.disconnect()
  if (slotEl.value && controls.value) {
    watcher?.observe(slotEl.value)
    watcher?.observe(controls.value)
  }
}
onMounted(() => {
  watcher = new ResizeObserver(() => {
    // A hidden panel measures 0 and keeps what it had.
    if (slotEl.value?.clientWidth && controls.value) collapsed.value = controls.value.offsetWidth > slotEl.value.clientWidth
  })
  observe()
})
// Tinkr's own markup comes back when the skin is switched off: measure it again.
watch([slotEl, controls], observe, { flush: 'post' })
onBeforeUnmount(() => watcher?.disconnect())

const sendTip = computed(() => `Send (${props.sendKey})\n${props.newLineKey} for a new line`)

// The toolbar as a view-model (kit/skin/targets/composer.ts): made once, each reads when called.
const composerActions: ComposerActions = { attach: () => emit('attach') }
let lastVm: ComposerVM | null = null
const composerVm = computed<ComposerVM | null>(() => {
  if (!skinned.value) return (lastVm = null)
  return (lastVm = composerVM(
    composerInput({
      blocker: chat.blocker,
      busy: chat.busy,
      canSubmit: props.canSubmit,
      agentId: chat.agentId,
      agentLabel: chat.agentLabel,
      canChangeAgent: chat.canChangeAgent,
      steering: !!chat.features.steering,
      contextPercent: chat.contextPercent,
      sendKey: props.sendKey,
      newLineKey: props.newLineKey,
      labels: appearance.controlLabels,
    }),
    composerActions,
    lastVm,
  ))
})
</script>

<template>
  <!-- Drawn by a skin: the buttons are its bundles, the pickers and Stop are teleported into its ports. -->
  <SkinnedView v-if="skinned && composerVm" target="view:composer" :vm="composerVm">
    <template #default="{ ports }">
      <Teleport :to="ports.controls">
        <PickerMenu
          v-if="chat.canChangeAgent"
          label="Agent"
          fixed
          title="Which agent this chat talks to. It can't change after the first message."
          :value="chat.agentId"
          :options="agentOptions"
          @pick="pickAgent"
        />
        <PickerMenu label="Mode" fixed :title="modeDescription" :value="chat.mode" :options="modeOptions" @pick="chat.setMode($event as ChatMode)" />
        <GrantsMenu v-if="chat.grants.length" />
        <PickerMenu
          v-if="modelOptions.length"
          label="Model"
          fixed
          :title="chat.modelOption?.description"
          :text="modelText"
          :value="chat.modelOption?.value ?? ''"
          :options="modelOptions"
          @pick="pickModel"
        />
        <WorktreeToggle />
        <ActionSlot slot-name="chat-toolbar" />
      </Teleport>
      <!-- Stop is its own protected target (tk-stop): this port only holds whatever draws it. -->
      <Teleport :to="ports.stop">
        <SkinnedView v-if="chat.busy && stopSkinned" target="tk-stop" :vm="stopVm" />
        <button v-else-if="chat.busy" type="button" class="round" :class="{ quiet: canSubmit }" aria-label="Stop" :title="stopHint" data-testid="stop" data-tk-part="chat.stop" @click="chat.stop()">
          <AppIcon :icon="{ path: UI_ICONS.stop }" :size="16" />
        </button>
      </Teleport>
    </template>
  </SkinnedView>
  <div v-else class="row" data-tk-part="chat.toolbar">
    <div ref="slotEl" class="slot">
      <div ref="controls" class="controls" :class="{ collapsed }">
        <IconButton :icon="{ path: UI_ICONS.attach }" label="Attach files" title="Attach any file" data-testid="attach" data-tk-part="chat.attach" :disabled="!!chat.blocker" @click="emit('attach')" />
        <IconButton
          v-if="voice.available"
          :icon="{ path: UI_ICONS.mic }"
          :label="voiceLabel"
          :title="voiceTitle"
          command="voice.toggle"
          class="voice"
          :class="{ listening: voice.status === 'listening', loading: voice.status === 'loading' }"
          data-testid="voice"
          data-tk-part="chat.voice"
          :data-tk-state="voice.status"
          :aria-pressed="voice.active"
          :disabled="!!chat.blocker || voice.status === 'stopping'"
          @click="voice.toggle()"
        />
        <PickerMenu
          v-if="chat.canChangeAgent"
          label="Agent"
          fixed
          title="Which agent this chat talks to. It can't change after the first message."
          :value="chat.agentId"
          :options="agentOptions"
          @pick="pickAgent"
        />
        <span v-else-if="chat.agentId !== 'claude'" class="agent-name" data-testid="agent-name">{{ chat.agentLabel }}</span>
        <PickerMenu label="Mode" fixed :title="modeDescription" :value="chat.mode" :options="modeOptions" @pick="chat.setMode($event as ChatMode)" />
        <GrantsMenu v-if="chat.grants.length" />
        <PickerMenu
          v-if="modelOptions.length"
          label="Model"
          fixed
          :title="chat.modelOption?.description"
          :text="modelText"
          :value="chat.modelOption?.value ?? ''"
          :options="modelOptions"
          @pick="pickModel"
        />
        <WorktreeToggle />
        <ActionSlot slot-name="chat-toolbar" />
      </div>
      <PickerMenu
        v-if="collapsed"
        label="More"
        :icon="UI_ICONS.more"
        title="Attach, mode, model and more"
        :warn="chat.mode === 'bypass' ? modeDescription : undefined"
        value=""
        :options="moreOptions"
        @pick="pickMore"
      />
    </div>
    <div class="end">
      <span
        v-if="chat.contextPercent !== null"
        class="context"
        :class="{ full: chat.contextPercent >= 80 }"
        role="img"
        data-testid="context-used"
        :aria-label="`Context ${chat.contextPercent}% full`"
        :title="`Context ${chat.contextPercent}%\nHow close this chat was to being compacted or full after the last reply`"
      >
        <span class="ring" :style="{ '--used': `${chat.contextPercent}%` }" />
      </span>
      <!-- Drawn by a skin when one is chosen for tk-stop (protected: armed only once it is checked visible). -->
      <SkinnedView v-if="chat.busy && stopSkinned" target="tk-stop" :vm="stopVm" />
      <button v-else-if="chat.busy" type="button" class="round" :class="{ quiet: canSubmit }" aria-label="Stop" :title="stopHint" data-testid="stop" data-tk-part="chat.stop" @click="chat.stop()">
        <AppIcon :icon="{ path: UI_ICONS.stop }" :size="16" />
      </button>
      <button
        v-if="chat.busy && canSubmit"
        type="submit"
        class="round"
        aria-label="Queue message"
        :title="queueHint(chat.features.steering, sendKey, chat.agentId)"
        data-testid="queue-add"
      >
        <AppIcon :icon="{ path: UI_ICONS.send }" :size="16" />
      </button>
      <button v-if="!chat.busy" type="submit" class="round" aria-label="Send" :title="sendTip" data-testid="send" data-tk-part="chat.send" :disabled="!canSubmit">
        <AppIcon :icon="{ path: UI_ICONS.send }" :size="16" />
      </button>
    </div>
  </div>
</template>

<style scoped>
/* The microphone: the accent while listening, a slow fade while the speech model starts. */
.voice.listening { color: var(--tk-accent); animation: tk-pulse calc(1.2s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.voice.loading { opacity: 0.6; animation: tk-pulse calc(1.2s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
/* In the narrowest cards the right side moves to a line of its own: nothing overlaps. */
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.slot { position: relative; display: flex; flex: 1 1 0; align-items: center; min-width: 28px; min-height: var(--tk-control-height); overflow: hidden; }
.controls { display: flex; flex: none; align-items: center; gap: 4px; width: max-content; padding: 2px; }
.controls.collapsed { position: absolute; left: 0; visibility: hidden; }
.agent-name { flex: none; padding: 0 6px; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.end { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px; margin-left: auto; }
.context { display: inline-flex; padding: 4px; color: var(--tk-text-muted); }
.context.full { color: var(--tk-warn); }
.ring { width: 14px; height: 14px; border-radius: 50%; background: conic-gradient(currentColor var(--used), var(--tk-surface-2) 0); mask: radial-gradient(transparent 4px, #000 4.5px); }
.round { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--tk-control-height); height: var(--tk-control-height); padding: 0; border: 0; border-radius: var(--tk-radius-control); background: var(--tk-send-bg); color: var(--tk-send-text); }
.round:hover:not(:disabled) { background: var(--tk-send-bg-hover); }
.round:disabled, .round.quiet { background: var(--tk-surface-2); color: var(--tk-text-muted); }
.round.quiet:hover { background: var(--tk-surface-2); color: var(--tk-text); }
</style>
