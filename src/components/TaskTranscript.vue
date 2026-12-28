<script setup lang="ts">
// A sub-agent's conversation, drawn like a chat with nothing to type into: what it was
// asked as the first message, then what it wrote and did, with the chat's own tool lines
// and diffs, and the working dots while it runs.
import { computed, ref } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { conversationOf, stepDiff, stepTail } from '../chat/stepView'
import type { StepEntry } from '../chat/tasks'
import type { ChatMessage } from '../stores/chat'
import { imageItem, useViewer } from '../stores/viewer'
import AppIcon from './AppIcon.vue'
import MessageBody from './MessageBody.vue'
import ToolLine from './ToolLine.vue'
import WorkingIndicator from './WorkingIndicator.vue'

const props = defineProps<{
  prompt?: string
  from: string
  steps: StepEntry[]
  live: boolean
  /** What it is doing now and since when, for the line under its last message. */
  working?: { label: string; since: number; waiting?: boolean }
}>()

/** Each step with what of it shows without opening. A tool line is the chat's, so it takes a chat message. */
const items = computed(() =>
  conversationOf(props.steps).map((s, i) => {
    // A call still "running" in a task that has ended never came back.
    const status = s.status === 'running' && !props.live ? 'error' : (s.status ?? 'done')
    // Ids below zero are no chat row's, so the line offers nothing that acts on one.
    const message: ChatMessage | null = s.kind === 'tool' ? { id: -1 - i, role: 'tool', text: '', tool: { id: s.id, name: s.name ?? '', summary: s.summary, status } } : null
    return { step: s, message, diff: stepDiff(s), tail: stepTail(s) }
  }),
)

const view = (src: string, title: string) => useViewer().open(imageItem({ src, title: title || 'Picture' }, 'tinkr'))

const opened = ref(new Set<string>())
function toggle(id: string) {
  const next = new Set(opened.value)
  if (!next.delete(id)) next.add(id)
  opened.value = next
}
</script>

<template>
  <div class="transcript" data-tk-part="tasks.transcript">
    <div v-if="prompt" class="asked">
      <span v-if="from" class="from">{{ from }}</span>
      <div class="bubble" data-tk-part="chat.bubble"><MessageBody :text="prompt" own /></div>
    </div>
    <template v-for="{ step, message, diff, tail } in items" :key="step.id">
      <MessageBody v-if="!message" :text="step.summary" />
      <div v-else class="call">
        <div class="line">
          <ToolLine :message="message" />
          <button v-if="step.input || step.output" type="button" class="tk-icon-button more" :aria-expanded="opened.has(step.id)" :title="opened.has(step.id) ? 'Hide the details' : 'Show the input and result'" :aria-label="opened.has(step.id) ? 'Hide the details' : 'Show the input and result'" @click="toggle(step.id)">
            <AppIcon class="chevron" :class="{ shut: !opened.has(step.id) }" :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
          </button>
        </div>
        <template v-if="opened.has(step.id)">
          <pre v-if="step.input">{{ step.input }}</pre>
          <pre v-if="step.output" :class="{ failed: step.status === 'error' }">{{ step.output }}</pre>
        </template>
        <template v-else>
          <MessageBody v-if="diff" :text="diff" />
          <pre v-if="tail" :class="{ failed: step.status === 'error' }">{{ tail }}</pre>
        </template>
        <button v-for="(src, i) in step.pictures" :key="i" type="button" class="picture" title="View the picture" aria-label="View the picture" @click="view(src, step.summary)">
          <img :src="src" :alt="step.summary || 'Picture'" />
        </button>
      </div>
    </template>
    <WorkingIndicator v-if="live && working" :activity="{ label: working.label, waiting: !!working.waiting }" :since="working.since" />
    <p v-if="!steps.length && !live" class="label">Nothing was kept of what it did.</p>
  </div>
</template>

<style scoped>
.transcript { display: flex; flex-direction: column; gap: 14px; min-width: 0; user-select: text; overflow-wrap: anywhere; }
.asked { align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; max-width: 90%; min-width: 0; }
.from, .label { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.bubble { max-width: 100%; padding: 8px 12px; background: var(--tk-user-bubble); color: var(--tk-user-bubble-text); border-radius: var(--tk-radius); }
.call { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
/* Calls in a row sit close, as they do in the chat. */
.call + .call { margin-top: -6px; }
.line { display: flex; align-items: center; gap: 4px; min-width: 0; }
.line > :first-child { flex: 1; }
.more { min-width: 22px; height: 18px; }
.chevron.shut { rotate: -90deg; }
pre { max-height: 260px; margin: 0; padding: 6px 8px; overflow: auto; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); color: var(--tk-text); font-size: calc(12px * var(--tk-text-scale)); white-space: pre-wrap; overflow-wrap: anywhere; }
pre.failed { color: var(--tk-danger); }
.picture { align-self: flex-start; max-width: 100%; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); overflow: hidden; background: none; cursor: zoom-in; }
.picture img { display: block; max-width: 100%; max-height: 240px; }
</style>
