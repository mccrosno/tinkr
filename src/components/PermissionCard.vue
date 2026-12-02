<script setup lang="ts">
// "Claude wants to run: npm install" with Allow / Allow for this chat / Deny.
// Once answered (or the turn stopped) it shrinks to a one-line record, which for an edit
// outside the project keeps the file's path (there's no diff to find it by). A plan (from
// plan mode) is shown as Markdown, stays readable, and has its own answers.
import { computed, ref } from 'vue'
import { useChat, type ChatMessage } from '../stores/chat'
import MessageBody from './MessageBody.vue'

const props = defineProps<{ request: NonNullable<ChatMessage['permission']> }>()
const chat = useChat()

/** Longer than this, what's being approved starts shortened. */
const SHORT = 2000
const showAll = ref(false)
const full = computed(() => props.request.detail ?? props.request.summary)
const isLong = computed(() => full.value.length > SHORT)
const shownDetail = computed(() => (isLong.value && !showAll.value ? `${full.value.slice(0, SHORT)}…` : full.value))

const isPlan = computed(() => props.request.plan !== undefined)
const isEdit = computed(() => ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(props.request.toolName))

const verb = computed(() => {
  if (props.request.appChange) return props.request.appChange.verb
  const edit = props.request.pluginEdit
  if (edit) return edit.plugin ? `edit the plugin ${edit.plugin}` : "edit a file in Tinkr's plugins folder"
  if (isPlan.value) return 'carry out this plan'
  if (props.request.outsideEdit) return 'edit a file outside this project'
  if (isEdit.value) return `edit ${props.request.summary}`
  switch (props.request.toolName) {
    case 'Bash':
      return 'run a command'
    case 'WebFetch':
      return 'fetch a web page'
    case 'WebSearch':
      return 'search the web'
    default:
      return `use ${props.request.toolName}`
  }
})

const allowForChatHint = computed(() => {
  if (props.request.appChange) return props.request.appChange.allowHint ?? 'Allow other ordinary setting changes for the rest of the chat'
  if (props.request.pluginEdit) return 'Allow edits to this plugin for the rest of the chat'
  const outside = props.request.outsideEdit
  if (outside) return `Allow edits anywhere in ${outside.folder} for the rest of the chat`
  if (isEdit.value) return "Allow edits to this folder's files for the rest of the chat"
  return 'Also allow requests like this for the rest of the chat'
})

const outcome = computed(() => {
  switch (props.request.state) {
    case 'allowed':
      return isPlan.value ? 'Approved' : 'Allowed'
    case 'allowedForChat':
      return isPlan.value ? 'Approved, with edits allowed' : 'Allowed for this chat'
    case 'denied':
      return isPlan.value ? 'Kept planning' : 'Denied'
    case 'cancelled':
      return 'Not answered (stopped)'
    default:
      return ''
  }
})
</script>

<template>
  <div class="card" :class="request.state" data-testid="permission" data-tk-part="chat.permission" :data-tk-state="request.state === 'pending' ? 'pending' : undefined" role="group" :aria-label="`Permission: ${verb}`">
    <div class="head">
      <span>Claude wants to <strong>{{ verb }}</strong></span>
      <span v-if="request.state !== 'pending'" class="outcome">{{ outcome }}</span>
    </div>
    <div v-if="request.outsideEdit" class="path">{{ request.outsideEdit.path }}</div>
    <div v-if="isPlan" class="plan">
      <MessageBody v-if="request.plan" :text="request.plan" />
      <p v-else class="note">The plan's text wasn't included; see Claude's reply above.</p>
    </div>
    <pre v-else-if="request.detail || (request.summary && !request.outsideEdit)" class="detail">{{ shownDetail }}</pre>
    <button v-if="isLong && !isPlan && request.state === 'pending'" class="tk-button more" @click="showAll = !showAll">
      {{ showAll ? 'Show less' : `Show all ${full.length.toLocaleString()} characters` }}
    </button>
    <p v-if="request.outsideEdit && request.state === 'pending'" class="note">
      Tinkr can't show this change as a diff afterwards, or undo it.
      <template v-if="request.outsideEdit.folder">"Allow this folder" covers {{ request.outsideEdit.folder }} and what's in it.</template>
    </p>
    <p v-if="request.pluginEdit && request.state === 'pending'" class="note">
      Plugin code runs inside Tinkr, with access to your files, terminals and Claude. A plugin that's on reloads as soon as
      it's saved, before you review the change.
    </p>
    <p v-if="request.appChange?.note && request.state === 'pending'" class="note">{{ request.appChange.note }}</p>
    <div v-if="isPlan && request.state === 'pending'" class="actions">
      <button v-if="chat.autoAvailable" class="tk-button primary" @click="chat.respondToPermission(request.requestId, 'allowAuto')">
        Approve and use auto mode
      </button>
      <button v-else class="tk-button primary" @click="chat.respondToPermission(request.requestId, 'allowForChat')">
        Approve and allow edits
      </button>
      <button class="tk-button" @click="chat.respondToPermission(request.requestId, 'allow')">Approve and ask before each edit</button>
      <button class="tk-button" @click="chat.respondToPermission(request.requestId, 'deny')">Keep planning</button>
    </div>
    <div v-else-if="request.state === 'pending'" class="actions">
      <button class="tk-button primary" @click="chat.respondToPermission(request.requestId, 'allow')">Allow</button>
      <button
        v-if="!request.appChange?.once && !(request.outsideEdit && !request.outsideEdit.folder)"
        class="tk-button"
        :title="allowForChatHint"
        @click="chat.respondToPermission(request.requestId, 'allowForChat')"
      >
        {{ request.outsideEdit ? 'Allow this folder for this chat' : 'Allow for this chat' }}
      </button>
      <button class="tk-button" @click="chat.respondToPermission(request.requestId, 'deny')">Deny</button>
    </div>
  </div>
</template>

<style scoped>
.card { border: 1px solid var(--tk-accent); border-radius: var(--tk-radius); padding: 8px 12px; background: var(--tk-surface); display: flex; flex-direction: column; gap: 6px; }
.card:not(.pending) { border-color: var(--tk-border); padding: 5px 10px; font-size: 13px; color: var(--tk-text-muted); }
.card:not(.pending) .detail { display: none; }
.note { margin: 0; font-size: 12.5px; color: var(--tk-text-muted); }
.path { font-family: var(--tk-font-mono); font-size: 12.5px; overflow-wrap: anywhere; }
.head { display: flex; gap: 8px; }
.head span:first-child { flex: 1; }
.outcome { font-size: 12px; }
.card.denied .outcome { color: var(--tk-danger); }
.card.allowed .outcome, .card.allowedForChat .outcome { color: var(--tk-ok); }
.detail { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 200px; overflow-y: auto; }
.plan { max-height: 50vh; overflow-y: auto; overflow-wrap: anywhere; }
.more { align-self: flex-start; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
</style>
