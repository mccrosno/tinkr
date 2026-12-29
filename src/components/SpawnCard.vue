<script setup lang="ts">
// A chat started from this one: what it is doing, what it last said, and its questions,
// answerable here. It stays after the chat finishes, folded.
import { computed } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { useChat, type ChatMessage } from '../stores/chat'
import AppIcon from './AppIcon.vue'
import MessageBody from './MessageBody.vue'
import PermissionCard from './PermissionCard.vue'
import QuestionCard from './QuestionCard.vue'

const props = defineProps<{ spawn: NonNullable<ChatMessage['spawn']> }>()
const chat = useChat()
const child = computed(() => chat.startedChat(props.spawn.key))
const asking = computed(() => (child.value?.messages ?? []).filter((m) => m.permission?.state === 'pending'))
const status = computed(() => {
  if (asking.value.length) return 'waiting'
  if (child.value?.activeTurnId) return 'running'
  return 'done'
})
const STATUS = { waiting: 'Needs your answer', running: 'Running…', finished: 'Finished', failed: 'Failed', stopped: 'Stopped' } as const
const label = computed(() => (status.value === 'done' ? STATUS[props.spawn.done ?? 'finished'] : STATUS[status.value]))
const last = computed(() => child.value?.messages.findLast((m) => m.role === 'assistant' && m.text)?.text ?? props.spawn.reply)
const id = computed(() => child.value?.sessionId ?? props.spawn.sessionId)
const waiting = computed(() => props.spawn.then?.filter((s) => s.state === 'waiting') ?? [])
</script>

<template>
  <div v-if="spawn.handOff" class="handed" data-tk-part="chat.handoff">
    <AppIcon :icon="{ path: UI_ICONS.open }" :size="15" />
    <span class="state">{{ spawn.handOff === 'to' ? 'Handed off to' : spawn.handOff === 'next' ? 'Your next message starts a new, shorter chat' : 'Carried on from' }}</span>
    <b v-if="spawn.handOff !== 'next'" :title="spawn.title">{{ spawn.title }}</b>
    <button v-if="id" type="button" class="tk-icon-button end" title="Open chat" aria-label="Open chat" @click="chat.openChat(id)">
      <AppIcon :icon="{ path: UI_ICONS.open }" :size="15" />
    </button>
  </div>
  <div v-else class="spawned">
  <details class="spawn" :class="status" data-tk-part="chat.spawn" :data-tk-state="status" :open="status !== 'done'">
    <summary>
      <span class="tk-status-dot" :data-status="status === 'done' ? 'idle' : status" />
      <b>{{ spawn.title }}</b>
      <span class="state">{{ label }}<template v-if="spawn.helper"> · replies here</template></span>
      <!-- In the row, so it works folded too; the click must not fold or unfold the card. -->
      <button v-if="id" type="button" class="tk-icon-button end" title="Open chat" aria-label="Open chat" @click.stop.prevent="chat.openChat(id)">
        <AppIcon :icon="{ path: UI_ICONS.open }" :size="15" />
      </button>
    </summary>
    <div class="body">
      <div v-if="last" class="last"><MessageBody :text="last" /></div>
      <template v-for="m in asking" :key="m.id">
        <QuestionCard v-if="m.permission!.questions" :request="m.permission!" />
        <PermissionCard v-else :request="m.permission!" />
      </template>
    </div>
  </details>
  <div v-for="step in waiting" :key="step.title" class="next" data-tk-part="chat.spawn.next">
    <span class="tk-status-dot" data-status="planned" />
    <b>{{ step.title }}</b>
    <span class="state">{{ spawn.done ? 'Starts next' : 'Starts when this finishes' }}</span>
    <button type="button" class="tk-icon-button end" title="Cancel" :aria-label="`Cancel ${step.title}`" @click="step.state = 'dropped'">
      <AppIcon :icon="{ path: UI_ICONS.close }" :size="15" />
    </button>
  </div>
  </div>
</template>

<style scoped>
.handed { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 32px; padding: 3px 8px 3px 12px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); }
.handed .state { flex: 0 1 auto; white-space: normal; }
.handed b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spawned { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.next { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 3px 8px 3px 12px; border: 1px dashed var(--tk-border); border-radius: var(--tk-radius); }
.next .tk-status-dot { margin: 0; }
.next b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.end { height: 24px; min-width: 24px; margin-left: auto; }
.spawn { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); }
.spawn.waiting { border-color: var(--tk-accent); }
summary { display: flex; align-items: center; gap: 8px; padding: 3px 8px 3px 12px; min-height: 32px; cursor: pointer; list-style: none; min-width: 0; }
summary::-webkit-details-marker { display: none; }
summary .tk-status-dot { margin: 0; }
summary b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.state { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.body { display: flex; flex-direction: column; gap: 8px; padding: 0 12px 10px 30px; }
.last { max-height: 220px; overflow: auto; }
</style>
