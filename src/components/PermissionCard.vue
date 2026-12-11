<script setup lang="ts">
// "Claude wants to run: npm install" with Allow / Allow for this chat / Deny.
// Once answered (or the turn stopped) it shrinks to a one-line record, which for an edit
// outside the project keeps the file's path (there's no diff to find it by). A plan (from
// plan mode) is shown as Markdown, stays readable, and has its own answers: approve it,
// send it back with changes, or reject it.
import { computed, nextTick, ref } from 'vue'
import { prefs } from '../app/preferences'
import { useChat, type ChatMessage } from '../stores/chat'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import MessageBody from './MessageBody.vue'
import StartChatCard from './StartChatCard.vue'

const props = defineProps<{ request: NonNullable<ChatMessage['permission']> }>()
const chat = useChat()

/** Longer than this, what's being approved starts shortened. */
const SHORT = 2000
const showAll = ref(false)
const full = computed(() => props.request.detail ?? props.request.summary)
// A memory is shown whole: it is short, and every agent reads it afterwards. So is a
// change to a chat project: no file in a list to be copied in may be out of sight.
const WHOLE = ['mcp__tinkr__memory_', 'mcp__tinkr__change_project']
const isLong = computed(() => full.value.length > SHORT && !WHOLE.some((t) => props.request.toolName.startsWith(t)))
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
    case 'PowerShell':
    // The other agents' names for it (ACP's kinds, and Grok's own tool names).
    case 'execute':
    case 'run_terminal_command':
      return 'run a command'
    case 'edit':
    case 'write':
    case 'search_replace':
      return 'change a file'
    case 'read':
      return 'read a file'
    case 'other':
      return 'use a tool'
    case 'WebFetch':
      return 'fetch a web page'
    case 'WebSearch':
      return 'search the web'
    default:
      return `use ${props.request.toolName}`
  }
})

const allowForChatHint = computed(() => {
  if (props.request.grant) return props.request.grant.note
  if (props.request.appChange) return props.request.appChange.allowHint ?? 'Allow other ordinary setting changes for the rest of the chat'
  if (props.request.pluginEdit) return 'Allow edits to this plugin for the rest of the chat'
  const outside = props.request.outsideEdit
  if (outside) return `Allow edits anywhere in ${outside.folder} for the rest of the chat`
  if (isEdit.value) return "Allow edits to this folder's files for the rest of the chat"
  return 'Also allow requests like this for the rest of the chat'
})

const forChatLabel = computed(() => (props.request.outsideEdit ? 'Allow this folder for this chat' : (props.request.grant?.label ?? 'Allow for this chat')))

const outcome = computed(() => {
  switch (props.request.state) {
    case 'allowed':
      return isPlan.value ? 'Approved' : 'Allowed'
    case 'allowedForChat':
      return isPlan.value ? 'Approved, with edits allowed' : 'Allowed for this chat'
    case 'denied':
      return isPlan.value ? (props.request.revision ? 'Sent back' : 'Rejected') : props.request.doHere ? 'Done here instead' : 'Denied'
    case 'cancelled':
      return 'Not answered (stopped)'
    default:
      return ''
  }
})

// Sending a plan back. What is typed lives on the message, so it survives a redraw.
const box = ref<HTMLTextAreaElement>()
async function openRevise() {
  props.request.revising ??= ''
  await nextTick()
  box.value?.focus()
}
function sendRevision() {
  const note = props.request.revising?.trim()
  if (note) void chat.respondToPermission(props.request.requestId, 'deny', undefined, false, note)
}
/** The send key sends the changes and Esc closes the box; neither can approve anything. */
function onReviseKey(e: KeyboardEvent) {
  if (e.isComposing) return
  const sends = e.key === 'Enter' && (e.ctrlKey || e.metaKey || (prefs.sendKey.get() === 'enter' && !e.shiftKey))
  if (!sends && e.key !== 'Escape') return
  e.preventDefault()
  e.stopPropagation()
  if (sends) sendRevision()
  else props.request.revising = undefined
}

// What was asked about, to show beside the answer: the file or command itself. An edit's
// verb names its file already, and a plan stays readable below.
const subject = computed(() => {
  if (isPlan.value) return ''
  if (props.request.outsideEdit) return props.request.outsideEdit.path
  if (props.request.appChange || (isEdit.value && !props.request.pluginEdit)) return ''
  return props.request.summary
})
</script>

<template>
  <StartChatCard v-if="request.state === 'pending' && request.appChange?.startChat" :request="request" />
  <div v-else-if="request.state === 'pending'" class="card pending" data-testid="permission" data-tk-part="chat.permission" :data-tk-kind="isPlan ? 'plan' : 'permission'" data-tk-state="pending" role="group" :aria-label="`Permission: ${verb}`">
    <!-- Pending card: full detail with actions -->
    <div class="head">
      <span>{{ chat.agentLabel }} wants to <strong>{{ verb }}</strong></span>
    </div>
    <div v-if="request.outsideEdit" class="path">{{ request.outsideEdit.path }}</div>
    <div v-if="isPlan" class="plan">
      <MessageBody v-if="request.plan" :text="request.plan" />
      <p v-else class="note">The plan's text wasn't included; see Claude's reply above.</p>
    </div>
    <pre v-else-if="request.detail || (request.summary && !request.outsideEdit)" class="detail">{{ shownDetail }}</pre>
    <button v-if="isLong && !isPlan" class="tk-button more" @click="showAll = !showAll">
      {{ showAll ? 'Show less' : `Show all ${full.length.toLocaleString()} characters` }}
    </button>
    <p v-if="request.outsideEdit && request.state === 'pending'" class="note">
      Tinkr can't show this change as a diff afterwards, or undo it.
      <template v-if="request.outsideEdit.folder">Allowing it for this chat covers {{ request.outsideEdit.folder }} and what's in it.</template>
    </p>
    <p v-if="request.pluginEdit && request.state === 'pending'" class="note">
      Plugin code runs inside Tinkr, with access to your files, terminals and Claude. A plugin that's on reloads as soon as
      it's saved, before you review the change.
    </p>
    <p v-if="request.grant" class="note">"{{ request.grant.label }}": {{ request.grant.note }}</p>
    <p v-if="request.appChange?.note && request.state === 'pending'" class="note">{{ request.appChange.note }}</p>
    <template v-if="isPlan && request.revising !== undefined">
      <textarea ref="box" v-model="request.revising" class="revise" rows="3" placeholder="What should change?" aria-label="What should change in the plan" @keydown="onReviseKey" />
      <div class="tk-actions send">
        <button type="button" class="quiet" @click="request.revising = undefined">Cancel</button>
        <button type="button" class="tk-button primary" :disabled="!request.revising.trim()" @click="sendRevision">Send changes</button>
      </div>
    </template>
    <div v-else-if="isPlan" class="tk-actions">
      <button v-if="chat.autoAvailable" type="button" class="tk-button primary" title="Approve and use auto mode" @click="chat.respondToPermission(request.requestId, 'allowAuto')">
        Approve (auto)
      </button>
      <button v-else type="button" class="tk-button primary" title="Approve, and let edits through without asking" @click="chat.respondToPermission(request.requestId, 'allowForChat')">
        Approve (edits)
      </button>
      <button type="button" class="tk-icon-button" title="Approve, and ask before each edit" aria-label="Approve, and ask before each edit" @click="chat.respondToPermission(request.requestId, 'allow')">
        <AppIcon :icon="{ path: UI_ICONS.check }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" :title="'Revise\nSay what to change in the plan'" aria-label="Revise" @click="openRevise">
        <AppIcon :icon="{ path: UI_ICONS.rename }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" title="Reject" aria-label="Reject" @click="chat.respondToPermission(request.requestId, 'deny')">
        <AppIcon :icon="{ path: UI_ICONS.close }" :size="16" />
      </button>
    </div>
    <div v-else-if="request.state === 'pending'" class="tk-actions">
      <button class="tk-button primary" @click="chat.respondToPermission(request.requestId, 'allow')">Allow</button>
      <button
        v-if="(chat.features.allModes || request.appChange?.kept || request.grant) && !request.appChange?.once && !(request.outsideEdit && !request.outsideEdit.folder)"
        type="button"
        class="tk-icon-button"
        :title="`${forChatLabel}\n${allowForChatHint}`"
        :aria-label="forChatLabel"
        @click="chat.respondToPermission(request.requestId, 'allowForChat')"
      >
        <AppIcon :icon="{ path: UI_ICONS.always }" :size="16" />
      </button>
      <button
        v-if="request.appChange?.allowPlugin"
        type="button"
        class="tk-icon-button"
        :title="`${request.appChange.allowPlugin}\nIncluding ones with other inputs, until the plugin reloads.`"
        :aria-label="request.appChange.allowPlugin"
        @click="chat.respondToPermission(request.requestId, 'allowPlugin')"
      >
        <AppIcon :icon="{ path: UI_ICONS.plugin }" :size="16" />
      </button>
      <button
        v-if="request.anyFolder"
        type="button"
        class="tk-icon-button"
        :title="'Allow files in any folder for this chat\nStop asking about files in other folders for the rest of the chat. Commands are still asked about, and so are settings folders such as .git, other sensitive files and plugins.'"
        aria-label="Allow files in any folder for this chat"
        @click="chat.respondToPermission(request.requestId, 'allowAnyFolder')"
      >
        <AppIcon :icon="{ path: UI_ICONS.folder }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" title="Deny" aria-label="Deny" @click="chat.respondToPermission(request.requestId, 'deny')">
        <AppIcon :icon="{ path: UI_ICONS.close }" :size="16" />
      </button>
    </div>
  </div>
  <!-- Answered: one line. What was approved can still be opened and read. -->
  <details v-else class="answered" :class="request.state" data-testid="permission" data-tk-part="chat.permission" :data-tk-kind="isPlan ? 'plan' : 'permission'" :open="isPlan">
    <summary>
      <span class="tk-chip outcome">{{ outcome }}</span>
      <span class="what" :title="subject || verb">{{ verb }}<code v-if="subject"> {{ subject }}</code></span>
    </summary>
    <div v-if="isPlan" class="plan">
      <MessageBody v-if="request.plan" :text="request.plan" />
      <p v-else class="note">The plan's text wasn't included; see Claude's reply above.</p>
    </div>
    <pre v-else class="detail">{{ full }}</pre>
    <p v-if="request.revision" class="note changes">Changes asked for: {{ request.revision }}</p>
  </details>
</template>

<style scoped>
.card.pending { border: 1px solid var(--tk-accent); border-radius: var(--tk-radius); padding: 8px 12px; background: var(--tk-surface); display: flex; flex-direction: column; gap: 6px; }
.note { margin: 0; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.path { font-family: var(--tk-font-mono); font-size: calc(12.5px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.head { display: flex; gap: 8px; }
.head span:first-child { flex: 1; }
.detail { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 200px; overflow-y: auto; }
.plan { max-height: 50vh; overflow-y: auto; overflow-wrap: anywhere; }
.more { align-self: flex-start; }
.revise { width: 100%; min-width: 0; padding: 6px 8px; resize: vertical; background: var(--tk-bg); border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); color: var(--tk-text); font: inherit; font-size: calc(13px * var(--tk-text-scale)); }
.send { justify-content: flex-end; }
.quiet { padding: 0 8px; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.quiet:hover { color: var(--tk-text); }
.changes { margin-top: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }

.answered { min-width: 0; font-size: calc(13px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.answered summary { display: flex; align-items: center; gap: 8px; min-width: 0; cursor: pointer; list-style: none; }
.answered summary::-webkit-details-marker { display: none; }
.answered .outcome { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.answered.allowed .outcome, .answered.allowedForChat .outcome { color: var(--tk-ok); }
.answered.denied .outcome { color: var(--tk-danger); }
.answered .what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.answered code { margin-left: 8px; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.answered > .detail, .answered > .plan { margin-top: 6px; }
</style>
