<script setup lang="ts">
// The card for starting chats: one for everything asked for at once. What Claude wants to do,
// the form with each chat's instructions (StartChatForm.vue), and the answers. Drawn by a
// skin only while one other than Tinkr's draws view:permission, with the form in its `form` port.
import { computed } from 'vue'
import { useChat, type ChatMessage } from '../stores/chat'
import { newStartForm } from '../chat/startForm'
import AppIcon from './AppIcon.vue'
import { UI_ICONS } from '../builtins/icons'
import { permissionVM, type PermissionActionKind, type PermissionActions, type PermissionVM } from '../kit/skin/targets/permission'
import { permissionDecision, startChatInput, startLabel } from '../views/permission/input'
import SkinnedView from './SkinnedView'
import StartChatForm from './StartChatForm.vue'
import { useSkinned } from './skinned'

const props = defineProps<{ request: NonNullable<ChatMessage['permission']> }>()
const chat = useChat()

const asked = computed(() => props.request.appChange!.startChat!)
// The choices live on the message, so they survive the card being redrawn.
props.request.start ??= newStartForm(asked.value)
const form = computed(() => props.request.start!)

/** Chats approving would also cover; there are none without the replies coming back. */
const followUps = computed(() => (form.value.report ? (props.request.appChange?.followUps ?? []) : []))
const answer = (decision: 'allow' | 'deny' | 'doHere', onlyFirst = false) => void chat.respondToPermission(props.request.requestId, decision, undefined, onlyFirst)
const start = computed(() => startLabel(asked.value.chats.length, followUps.value.length))

// ---- drawn by a skin: only while one other than Tinkr's draws view:permission ------------
const skinned = useSkinned('view:permission')
const skinActions: PermissionActions = {
  answer(kind: PermissionActionKind) {
    const made = permissionDecision(kind)
    if (made && (made.decision === 'allow' || made.decision === 'deny' || made.decision === 'doHere')) answer(made.decision, made.onlyFirst)
  },
  toggleMore() {},
}
let lastVm: PermissionVM | null = null
const skinVm = computed<PermissionVM | null>(() => {
  if (!skinned.value) return (lastVm = null)
  const input = startChatInput(props.request, { agentLabel: chat.agentLabel, chats: asked.value.chats.length, followUps: followUps.value.length })
  return (lastVm = permissionVM(input, skinActions, lastVm))
})
</script>

<template>
  <!-- Drawn by a skin: the same card, the form teleported into its port. -->
  <SkinnedView v-if="skinned && skinVm" target="view:permission" :vm="skinVm">
    <template #default="{ ports }">
      <Teleport :to="ports.form"><StartChatForm :request="request" /></Teleport>
    </template>
  </SkinnedView>
  <div v-else class="card" data-testid="permission" data-tk-part="chat.permission" data-tk-kind="permission" data-tk-state="pending" role="group" :aria-label="`Permission: ${request.appChange!.verb}`">
    <div class="head">{{ chat.agentLabel }} wants to <strong>{{ request.appChange!.verb }}</strong></div>

    <StartChatForm :request="request" />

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
.note { margin: 0; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
</style>
