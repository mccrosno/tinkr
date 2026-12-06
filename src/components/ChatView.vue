<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { AGENT_IDS, AGENT_LABELS } from '@shared/agents'
import { listFiles } from '../app/paletteSearch'
import { prefs } from '../app/preferences'
import { submitComposer, refreshClaudeCommands } from '../app/composer'
import { replyTexts } from '../chat/copy'
import { applyMention, mentionAt, suggestFiles, type FileSuggestion } from '../chat/mention'
import { groupModels, modelLabel, turnModelName } from '../chat/models'
import { groupRuns, summarizeTools } from '../chat/progress'
import { matchCommands, typedName, type SlashEntry } from '../chat/slash'
import { useAccount } from '../stores/account'
import { CHAT_MODES, useChat, type ChatMessage, offersMode } from '../stores/chat'
import { usePlugins } from '../stores/plugins'
import { useKeybindings } from '../stores/keybindings'
import { useSettingsView } from '../stores/settingsView'
import { useSlash } from '../stores/slash'
import { useWorkspace } from '../stores/workspace'
import type { AgentId, ChatMode, EffortLevel } from '../agent/types'
import { UI_ICONS } from '../builtins/icons'
import ActionSlot from './ActionSlot.vue'
import AppIcon from './AppIcon.vue'
import { placedPictures } from '../chat/blocks/shown'
import ArtifactCard from './ArtifactCard.vue'
import AttachmentChip from './AttachmentChip.vue'
import ChangesBar from './ChangesBar.vue'
import CopyButton from './CopyButton.vue'
import FileMenu from './FileMenu.vue'
import MemoryLine from './MemoryLine.vue'
import MessageBody from './MessageBody.vue'
import PermissionCard from './PermissionCard.vue'
import GrantsMenu from './GrantsMenu.vue'
import PickerMenu from './PickerMenu.vue'
import PluginSlot from './PluginSlot.vue'
import QuestionCard from './QuestionCard.vue'
import RefChip from './RefChip.vue'
import SetupNotice from './SetupNotice.vue'
import SlashMenu from './SlashMenu.vue'
import TodoCard from './TodoCard.vue'
import { composerHtml, continueList } from '../chat/composerMarkdown'
import ToolLine from './ToolLine.vue'
import WorkingIndicator from './WorkingIndicator.vue'
import { formatTurnTime } from '../chat/tasks'

const chat = useChat()
/** Opens the Account page and starts the sign-in there. */
function signInAgain() {
  void usePlugins().executeCommand('view.account')
  void useAccount().signInAgain()
}
const slash = useSlash()
const ws = useWorkspace()
const keys = useKeybindings()
const scroller = ref<HTMLElement>()
const input = ref<HTMLTextAreaElement>()
const root = ref<HTMLElement>()
const filePicker = ref<HTMLInputElement>()
/** Files are being dragged over the chat (shows the drop hint). */
const dragging = ref(false)

// Attachments: pasted images or files, files dropped anywhere on the chat, or the
// Attach button. All arrive as browser File objects (Tauri's own drag-and-drop is
// turned off in tauri.conf.json so the webview gets the drop).
function onPaste(e: ClipboardEvent) {
  const files = [...(e.clipboardData?.files ?? [])]
  if (!files.length) return // plain text: let the textarea paste it
  e.preventDefault()
  chat.addAttachments(files)
}

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')
function onDragOver(e: DragEvent) {
  if (!hasFiles(e) || chat.blocker) return
  e.preventDefault() // allows the drop
  dragging.value = true
}
function onDragLeave(e: DragEvent) {
  // dragleave also fires when moving onto a child element; only the chat's own edge counts.
  if (!root.value?.contains(e.relatedTarget as Node | null)) dragging.value = false
}
function onDrop(e: DragEvent) {
  dragging.value = false
  if (!hasFiles(e) || chat.blocker) return
  e.preventDefault()
  chat.addAttachments([...(e.dataTransfer?.files ?? [])])
}
function onPicked() {
  const input = filePicker.value
  if (input?.files?.length) chat.addAttachments([...input.files])
  if (input) input.value = '' // so picking the same file again still fires `change`
}

/** Finished replies, by the row that gets their Copy button. */
const replies = computed(() => replyTexts(chat.messages, chat.activeTurnId))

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
const agentOptions = computed(() => [
  ...AGENT_IDS.map((id) => {
    const missing = chat.agents?.find((a) => a.id === id)?.installed === false
    return { value: id as string, label: missing ? `${AGENT_LABELS[id]} (not installed)` : AGENT_LABELS[id] }
  }),
  { value: SET_UP, label: 'Set up agents…' },
])
function setUpAgents() {
  void usePlugins().executeCommand('view.account')
  useSettingsView().showSection('Agents')
}
const pickAgent = (value: string) => (value === SET_UP ? setUpAgents() : chat.setAgent(value as AgentId))

const EFFORT_LABELS: Record<EffortLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

const modeOptions = computed(() =>
  CHAT_MODES.filter((m) => offersMode(m.value, chat.features.allModes)).map((m) => {
    const unavailable = m.value === 'auto' && chat.features.allModes && !chat.autoAvailable
    const description = describeMode(m.value)
    return { value: m.value, label: unavailable ? `${m.label} (not on this model)` : m.label, description, disabled: unavailable, warning: m.value === 'bypass' }
  }),
)
// Two steps: a family, then one of its versions. "Default", and a family with a single
// choice, are picked directly.
const modelOptions = computed(() => {
  const picked = chat.modelOption
  const listed = !picked || chat.chatModels.some((m) => m.value === picked.value)
  const option = (m: (typeof chat.chatModels)[number]) => ({ value: m.value, label: modelLabel(m), description: m.description })
  return groupModels(listed ? chat.chatModels : [...chat.chatModels, picked]).map(({ family, models }) =>
    family && models.length > 1 ? { value: family, label: family, children: models.map(option) } : option(models[0]!),
  )
})
const effortOptions = computed(() => [
  { value: '', label: 'Default effort' },
  ...chat.effortLevels.map((level) => ({ value: level, label: `${EFFORT_LABELS[level]} effort` })),
])

// A message can be written while Claude replies: it is handed to the turn, and Claude
// reads it at its next step. "Send now" on it interrupts instead.
const hasContent = computed(() => !!(chat.draft.trim() || chat.draftRefs.length || chat.draftAttachments.length))
const canSubmit = computed(() => !chat.blocker && !chat.openingChat && hasContent.value)

async function submit() {
  if (await submitComposer()) chat.draft = ''
}

// Slash commands: typing "/" at the start opens a list; the arrows, Tab and Enter pick from it.
const typed = computed(() => typedName(chat.draft))
const menuItems = computed(() => (typed.value === null ? [] : matchCommands(slash.entries, typed.value).slice(0, 60)))
const menuIndex = ref(0)
/** Esc closes the list until the text changes. */
const menuDismissed = ref(false)
const menuOpen = computed(() => menuItems.value.length > 0 && !menuDismissed.value)
let lastRefresh = 0
watch(typed, (now, before) => {
  menuIndex.value = 0
  menuDismissed.value = false
  // Skills can be added while Tinkr runs: look again when the list opens, at most every 30 s.
  if (now !== null && before === null && Date.now() - lastRefresh > 30_000) {
    lastRefresh = Date.now()
    void refreshClaudeCommands()
  }
})

/** Put the picked command in the box, ready for its arguments. */
function pickCommand(e: SlashEntry) {
  chat.draft = `/${e.name} `
  nextTick(() => input.value?.focus())
}

// Files: typing "@" offers the open folder's files, picked with the same keys.
const caret = ref(0)
const focused = ref(false)
function noteCaret() {
  caret.value = input.value?.selectionStart ?? 0
}
const mention = computed(() => (ws.root && focused.value ? mentionAt(chat.draft, caret.value) : null))
/** The folder's files, listed again each time the list opens. */
const folderFiles = shallowRef<string[]>([])
let listing = 0
watch(
  () => mention.value?.start ?? null,
  async (start) => {
    const mine = ++listing
    const folder = ws.root
    if (start === null || !folder) return
    const found = await listFiles(folder, ws.fs, () => mine !== listing)
    if (mine === listing) folderFiles.value = found
  },
)
watch(() => ws.root, () => (folderFiles.value = []))
const fileItems = computed(() => (mention.value && ws.root ? suggestFiles(folderFiles.value, ws.root, mention.value.query) : []))
const fileIndex = ref(0)
/** Esc closes the list until the "@" word changes. */
const filesDismissed = ref(false)
watch(
  () => `${mention.value?.start}:${mention.value?.query}`,
  () => {
    fileIndex.value = 0
    filesDismissed.value = false
  },
)
const filesOpen = computed(() => fileItems.value.length > 0 && !filesDismissed.value)

function pickFile(file: FileSuggestion) {
  if (!mention.value) return
  const next = applyMention(chat.draft, mention.value, file.relative)
  chat.draft = next.text
  caret.value = next.caret
  nextTick(() => {
    input.value?.focus()
    input.value?.setSelectionRange(next.caret, next.caret)
  })
}

// Markdown in the box: the layer behind the textarea, and lists that go on by themselves.
const mirror = ref<HTMLDivElement>()
const draftHtml = computed(() => composerHtml(chat.draft))
function syncMirror() {
  if (mirror.value && input.value) mirror.value.scrollTop = input.value.scrollTop
}
// The text can grow (and scroll) without a scroll event: keep the layer level with it.
watch(draftHtml, () => nextTick(syncMirror))

/** Handle the new-line key inside a list item. False if it isn't one (or text is selected). */
function continueListAtCaret(): boolean {
  const box = input.value
  if (!box || box.selectionStart !== box.selectionEnd) return false
  const edit = continueList(chat.draft, box.selectionStart)
  if (!edit) return false
  chat.draft = edit.text
  caret.value = edit.caret
  nextTick(() => {
    box.setSelectionRange(edit.caret, edit.caret)
    box.scrollTop = box.scrollHeight
    syncMirror()
  })
  return true
}

/** The key that sends, as Settings has it. */
const sendKey = computed(() => (prefs.sendKey.get() === 'enter' ? 'Enter' : 'Ctrl+Enter'))

function onKeydown(e: KeyboardEvent) {
  // Ctrl+Enter sends either way; plain Enter only if Settings says so (else it's a new line).
  const sends = e.ctrlKey || e.metaKey || (prefs.sendKey.get() === 'enter' && !e.shiftKey)
  if (filesOpen.value && !e.isComposing) {
    const n = fileItems.value.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      fileIndex.value = (fileIndex.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
      return
    }
    const chosen = fileItems.value[fileIndex.value]
    // Tab or plain Enter takes the highlighted file; once it's all typed, Enter sends as usual.
    const takes = e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !(sends && chosen?.relative === mention.value?.query)
    if ((e.key === 'Tab' && !e.shiftKey) || takes) {
      e.preventDefault()
      if (chosen) pickFile(chosen)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      filesDismissed.value = true
      return
    }
  }
  if (menuOpen.value && !e.isComposing) {
    const n = menuItems.value.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      menuIndex.value = (menuIndex.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
      return
    }
    const chosen = menuItems.value[menuIndex.value]
    // Enter completes the highlighted command; once the name is complete it sends, as usual.
    if (e.key === 'Tab' || (e.key === 'Enter' && sends && chosen && chosen.name !== typed.value)) {
      e.preventDefault()
      if (chosen) pickCommand(chosen)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      menuDismissed.value = true
      return
    }
  }
  if (e.key === 'Enter' && sends && !e.isComposing) {
    e.preventDefault()
    submit()
  } else if (e.key === 'Enter' && !e.isComposing && !e.altKey && continueListAtCaret()) {
    // A new line inside a list carries the list on (1. gives 2., - gives -).
    e.preventDefault()
  } else if (e.key === 'Escape' && chat.busy) {
    chat.stop()
  }
}

// Follow the newest text while it streams, unless the user scrolled up to read.
watch(
  () => chat.messages.reduce((n, m) => n + m.text.length, chat.messages.length),
  async () => {
    const el = scroller.value
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    await nextTick()
    if (nearBottom) el.scrollTop = el.scrollHeight
  },
)

// Another chat (or a loaded one) has its own list of messages: start at its end. The watcher
// above can't do this, since it judges "near the bottom" by the chat that was on screen, and
// only runs when the amount of text changes. Pictures, blocks and Markdown settle a moment
// after the rows exist, so the jump is repeated until the layout has.
function toEnd() {
  const el = scroller.value
  if (el) el.scrollTop = el.scrollHeight
}
let settleTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => chat.messages,
  async () => {
    clearTimeout(settleTimer)
    await nextTick()
    toEnd()
    requestAnimationFrame(toEnd)
    settleTimer = setTimeout(toEnd, 250)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => clearTimeout(settleTimer))

// "Ask Claude" / "Request changes" in the editor: jump to the composer.
watch(() => chat.focusRequests, () => nextTick(() => input.value?.focus()))

const placeholder = computed(() => {
  if (chat.blocker) return chat.blocker
  const last = chat.draftRefs.at(-1)
  if (last?.purpose === 'change') return `Describe the change you want (${sendKey.value} to send)`
  if (last) return `Ask about the selected code (${sendKey.value} to send)`
  if (chat.draftAttachments.length) return `Ask about the attached files (${sendKey.value} to send)`
  if (chat.busy)
    return chat.features.steering
      ? `Claude is working: ${sendKey.value} adds this at its next step, or type / for a command`
      : `${chat.agentLabel} is working: ${sendKey.value} queues this for after its reply`
  const files = ws.root ? ', @ for files' : ''
  return `Message ${chat.agentLabel} (${sendKey.value} to send, ${prefs.sendKey.get() === 'enter' ? 'Shift+Enter' : 'Enter'} for a new line, / for commands${files})`
})

// With step-by-step progress on, two or more tool calls in a row fold into one line.
// `opened` holds the groups the user unfolded (by the id of their first call).
// A picture a reply shows in its own layout has no card as well.
const shownMessages = computed(() => {
  const placed = placedPictures(chat.messages)
  return placed.size ? chat.messages.filter((m) => !placed.has(m.id)) : chat.messages
})
const rows = computed(() =>
  prefs.progressDetail.get()
    ? groupRuns<ChatMessage>(shownMessages.value, (m) => m.role === 'tool' && !!m.tool, (m) => m.id)
    : shownMessages.value.map((message) => ({ kind: 'message' as const, message })),
)
const opened = ref(new Set<number>())
function toggleGroup(id: number) {
  const next = new Set(opened.value)
  if (!next.delete(id)) next.add(id)
  opened.value = next
}
const groupState = (tools: ChatMessage[]) => (tools.some((t) => t.tool?.status === 'running') ? 'running' : tools.some((t) => t.tool?.status === 'error') ? 'error' : 'done')

// Put the cursor back in the box when a turn ends, but only if the user is still in
// the chat (or nowhere). If they moved to the editor or a terminal meanwhile, taking
// the focus would send their next keystrokes to the wrong place.
watch(
  () => chat.busy,
  (busy) => {
    const focused = document.activeElement
    const inChat = !focused || focused === document.body || root.value?.contains(focused)
    if (!busy && inChat) input.value?.focus()
  },
)

const formatMeta = (d: NonNullable<(typeof chat.messages)[number]['done']>) =>
  [
    d.outcome === 'aborted' ? 'stopped' : null,
    d.model ? turnModelName(chat.models, d.model) : null,
    formatTurnTime(d.durationMs),
    d.costUsd !== undefined && prefs.showCost.get() ? `~$${d.costUsd.toFixed(4)} est.` : null,
  ]
    .filter(Boolean)
    .join(' · ')
</script>

<template>
  <div ref="root" class="chat" data-tk-part="chat" :style="{ '--tk-chat-font-size': `${prefs.chatFontSize.get()}px` }" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <div v-if="dragging" class="drop-hint" aria-hidden="true">Drop files to attach them</div>
    <div ref="scroller" class="scroller" data-tk-part="chat.messages">
      <div class="column">
        <SetupNotice />
        <div v-if="chat.openingChat" class="thinking">Opening chat…</div>
        <div v-else-if="!chat.messages.length && !chat.blocker" class="empty">
          <h1>What are we building?</h1>
          <p v-if="chat.agentId !== 'claude'">
            {{ chat.agentLabel }} <template v-if="ws.root">works in <strong>{{ ws.name }}</strong></template><template v-else>chats without a folder</template>.
            It asks before changing files or running commands. Its changes aren't shown as diffs.
          </p>
          <p v-else-if="ws.root">
            Claude works in <strong>{{ ws.name }}</strong>. Its edits show up as diffs you accept or reject. Select code in
            the editor to ask about it<template v-if="keys.label('editor.askClaude')"> ({{ keys.label('editor.askClaude') }})</template>.
          </p>
          <p v-else>
            Chat with Claude, and paste or drop images and files to ask about them. Open a folder to let it read and edit
            your code.
          </p>
        </div>
        <!-- While a chat is opening, the old one is put away so that line can be seen. -->
        <template v-for="row in chat.openingChat ? [] : rows" :key="row.kind === 'tools' ? `group-${row.id}` : row.message.id">
          <div
            v-if="row.kind === 'tools'"
            class="tool-group"
            data-tk-part="chat.toolGroup"
            :data-tk-state="groupState(row.tools) === 'done' ? undefined : groupState(row.tools)"
          >
            <button class="group-head" :aria-expanded="opened.has(row.id)" @click="toggleGroup(row.id)">
              <span class="chevron" aria-hidden="true">{{ opened.has(row.id) ? '▾' : '▸' }}</span>
              <span class="status" :class="groupState(row.tools)" aria-hidden="true" />
              {{ summarizeTools(row.tools.map((t) => t.tool!.name)) }}
            </button>
            <div v-if="opened.has(row.id)" class="group-body">
              <ToolLine v-for="t in row.tools" :key="t.id" :message="t" />
            </div>
            <ToolLine v-else-if="groupState(row.tools) === 'running'" :message="row.tools.findLast((t) => t.tool?.status === 'running')!" />
          </div>
          <template v-else>
          <article
            v-for="m in [row.message]"
            :key="m.id"
          :class="['msg', m.role]"
          :data-outcome="m.done?.outcome"
          data-tk-part="chat.message"
          :data-tk-role="m.role"
          :data-tk-key="m.id"
          :data-tk-state="m.id === chat.streamingId ? 'streaming' : undefined"
        >
          <template v-if="m.role === 'user'">
            <div v-if="m.attachments" class="refs"><AttachmentChip v-for="(a, i) in m.attachments" :key="i" :file="a" /></div>
            <div v-if="m.refs" class="refs"><RefChip v-for="(r, i) in m.refs" :key="i" :ref-data="r" /></div>
            <div v-if="m.text" class="bubble" data-tk-part="chat.bubble">{{ m.text }}</div>
            <div class="actions">
              <CopyButton v-if="m.text" :text="m.text" label="Copy message" />
              <template v-if="m.messageId && chat.sessionId">
                <button
                  type="button"
                  class="action"
                  aria-label="Fork from here"
                  title="Fork: start a new chat from just before this message"
                  data-testid="fork"
                  :disabled="chat.branching"
                  @click="chat.branchAt(m.id, 'fork')"
                >
                  <AppIcon :icon="{ path: UI_ICONS.fork }" :size="14" />
                </button>
                <button
                  v-if="!chat.busy"
                  type="button"
                  class="action"
                  aria-label="Rewind to here"
                  title="Rewind: drop this message and everything after it (files stay as they are)"
                  data-testid="rewind"
                  :disabled="chat.branching"
                  @click="chat.branchAt(m.id, 'rewind')"
                >
                  <AppIcon :icon="{ path: UI_ICONS.rewind }" :size="14" />
                </button>
              </template>
            </div>
          </template>
          <template v-else-if="m.role === 'assistant'">
            <MessageBody v-if="m.text" :text="m.text" :streaming="m.id === chat.streamingId" />
            <div v-if="m.done || replies.has(m.id)" class="meta">
              <CopyButton v-if="replies.has(m.id)" :text="replies.get(m.id)!" label="Copy reply" />
              <span v-if="m.done">{{ formatMeta(m.done) }}</span>
            </div>
          </template>
          <ToolLine v-else-if="m.role === 'tool' && m.tool" :message="m" />
          <QuestionCard v-else-if="m.role === 'permission' && m.permission?.questions" :request="m.permission" />
          <PermissionCard v-else-if="m.role === 'permission' && m.permission" :request="m.permission" />
          <div v-else-if="m.role === 'notice'" class="meta" role="status">{{ m.text }}</div>
          <MemoryLine v-else-if="m.role === 'artifact' && m.artifact?.kind === 'memory'" :artifact="m.artifact" />
          <ArtifactCard v-else-if="m.role === 'artifact' && m.artifact && m.artifact.kind !== 'memory'" :artifact="m.artifact" />
          <div v-else-if="m.role === 'local'" class="local" data-tk-part="chat.local">
            <div v-if="m.command" class="command">{{ m.command }}</div>
            <MessageBody v-if="m.text" :text="m.text" :streaming="false" />
            <div v-else-if="m.pending" class="meta">Thinking…</div>
          </div>
          <div v-else class="error-box">
            {{ m.text }}
            <div v-if="m.signIn"><button type="button" class="tk-button" data-testid="sign-in-again" @click="signInAgain">Sign in again…</button></div>
          </div>
          </article>
          </template>
        </template>
        <TodoCard v-if="chat.activity" :items="chat.todos" />
        <WorkingIndicator v-if="chat.activity" :activity="chat.activity" :since="chat.turnStartedAt" :detail="chat.activityDetail" />
      </div>
    </div>

    <ChangesBar />
    <PluginSlot name="chat.aboveComposer" />
    <form class="composer" @submit.prevent="submit">
      <SlashMenu v-if="menuOpen" :entries="menuItems" :active="menuIndex" @pick="pickCommand" />
      <FileMenu v-else-if="filesOpen" :files="fileItems" :active="fileIndex" @pick="pickFile" />
      <div v-if="chat.queue.length" class="queue" data-tk-part="chat.queue" data-testid="queue">
        <div v-for="q in chat.queue" :key="q.id" class="queued">
          <span class="label">{{ q.sent ? 'Next step' : chat.busy ? 'Queued' : 'Waiting' }}</span>
          <span class="text">{{ q.text || (q.files.length ? `${q.files.length} file${q.files.length === 1 ? '' : 's'}` : 'Code references') }}</span>
          <button
            type="button"
            class="action"
            aria-label="Send now"
            data-testid="queue-send"
            :title="chat.busy ? 'Send now: interrupt Claude and send this (its background tasks stop too)' : 'Send now'"
            @click="chat.sendQueuedNow(q.id)"
          >
            <AppIcon :icon="{ path: UI_ICONS.send }" :size="14" />
          </button>
          <button type="button" class="action" aria-label="Edit" title="Edit: take it back into the message box" @click="chat.unqueue(q.id)">
            <AppIcon :icon="{ path: UI_ICONS.rename }" :size="14" />
          </button>
          <button type="button" class="action" aria-label="Remove" title="Remove" @click="chat.dropQueued(q.id)">
            <AppIcon :icon="{ path: UI_ICONS.trash }" :size="14" />
          </button>
        </div>
        <div v-if="!chat.busy" class="queued-actions">
          <button type="button" class="action" aria-label="Clear all" title="Clear all waiting messages" @click="chat.clearQueue()">
            <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
          </button>
        </div>
      </div>
      <div class="box" data-tk-part="chat.composer" :data-tk-state="chat.busy ? 'busy' : undefined">
        <div v-if="chat.draftRefs.length" class="refs" data-testid="draft-refs">
          <RefChip v-for="(r, i) in chat.draftRefs" :key="`${r.path}:${r.fromLine}-${r.toLine}`" :ref-data="r" removable @remove="chat.removeRef(i)" />
        </div>
        <div v-if="chat.draftAttachments.length" class="refs" data-testid="draft-attachments">
          <AttachmentChip v-for="a in chat.draftAttachments" :key="a.id" :file="a" removable @remove="chat.removeAttachment(a.id)" />
        </div>
        <p v-if="chat.attachError" class="attach-error" role="alert">{{ chat.attachError }}</p>
        <div class="editor">
          <!-- The same text drawn with its Markdown styled; the textarea on top holds the real text. -->
          <!-- eslint-disable-next-line vue/no-v-html -- safe: composerHtml escapes the text -->
          <div ref="mirror" class="mirror" aria-hidden="true" data-tk-part="chat.inputMirror" v-html="draftHtml" />
          <textarea
            ref="input"
            v-model="chat.draft"
            rows="2"
            :placeholder="placeholder"
            :disabled="!!chat.blocker"
            aria-label="Message"
            data-tk-part="chat.input"
            @keydown="onKeydown"
            @keyup="noteCaret"
            @input="noteCaret"
            @scroll="syncMirror"
            @click="noteCaret"
            @focus="focused = true; noteCaret()"
            @blur="focused = false"
            @paste="onPaste"
          />
        </div>
        <div class="row" data-tk-part="chat.toolbar">
          <input ref="filePicker" type="file" multiple hidden data-testid="file-picker" @change="onPicked" />
          <button
            type="button"
            class="tk-icon-button"
            aria-label="Attach files"
            title="Attach any file"
            data-testid="attach"
            data-tk-part="chat.attach"
            :disabled="!!chat.blocker"
            @click="filePicker?.click()"
          >
            <AppIcon :icon="{ path: UI_ICONS.attach }" />
          </button>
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
          <PickerMenu
            label="Mode"
            fixed
            :title="modeDescription"
            :value="chat.mode"
            :options="modeOptions"
            @pick="chat.setMode($event as ChatMode)"
          />
          <GrantsMenu v-if="chat.grants.length" />
          <PickerMenu
            v-if="chat.chatModels.length"
            label="Model"
            :title="chat.modelOption?.description"
            :value="chat.modelOption?.value ?? ''"
            :options="modelOptions"
            @pick="chat.setModel($event)"
          />
          <PickerMenu
            v-if="chat.effortLevels.length"
            label="Effort"
            fixed
            title="How much Claude thinks before answering"
            :value="chat.effectiveEffort ?? ''"
            :options="effortOptions"
            @pick="chat.setEffort(($event || null) as EffortLevel | null)"
          />
          <ActionSlot slot-name="chat-toolbar" />
          <span class="spacer" />
          <span
            v-if="chat.contextPercent !== null"
            class="context"
            data-testid="context-used"
            title="How full this chat's context window was after the last reply"
          >
            Context {{ chat.contextPercent }}%
          </span>
          <button
            v-if="chat.busy && canSubmit"
            type="submit"
            class="round queue-button"
            aria-label="Queue message"
            :title="chat.features.steering ? `Add at Claude's next step (${sendKey})` : `Send after this reply (${sendKey})`"
            data-testid="queue-add"
          >
            <AppIcon :icon="{ path: UI_ICONS.send }" :size="16" />
          </button>
          <button v-if="chat.busy" type="button" class="round" aria-label="Stop" title="Stop (Esc)" data-testid="stop" data-tk-part="chat.stop" @click="chat.stop()">
            <AppIcon :icon="{ path: UI_ICONS.stop }" :size="16" />
          </button>
          <button v-else type="submit" class="round" aria-label="Send" :title="`Send (${sendKey})`" data-testid="send" data-tk-part="chat.send" :disabled="!canSubmit">
            <AppIcon :icon="{ path: UI_ICONS.send }" :size="16" />
          </button>
        </div>
      </div>
    </form>
  </div>
</template>

<style scoped>
.agent-name { flex: none; padding: 0 6px; color: var(--tk-text-muted); font-size: 12.5px; }
.chat { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
.drop-hint { position: absolute; inset: 8px; z-index: 5; display: flex; align-items: center; justify-content: center; border: 2px dashed var(--tk-accent); border-radius: var(--tk-radius); background: var(--tk-surface); color: var(--tk-text); font-size: 15px; opacity: 0.92; pointer-events: none; }
.attach-error { margin: 0; color: var(--tk-danger); font-size: 12.5px; }
.scroller { flex: 1; overflow-y: auto; }
.column { max-width: 780px; margin: 0 auto; padding: 0 20px; }
.scroller .column { padding-top: 16px; padding-bottom: 24px; display: flex; flex-direction: column; gap: 14px; font-size: var(--tk-chat-font-size); }
.composer textarea, .composer .mirror { font-size: var(--tk-chat-font-size); }
.empty { text-align: center; margin-top: 18vh; color: var(--tk-text-muted); }
.empty h1 { color: var(--tk-text); font-size: 22px; font-weight: 600; margin: 0 0 6px; }
.msg.user { align-self: flex-end; max-width: 80%; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.refs { display: flex; flex-wrap: wrap; gap: 4px; }
.msg.tool, .msg.permission { margin-top: -6px; }
.msg.artifact { max-width: 100%; }
/* Tool group: a bordered list of tool calls. */
.tool-group { margin-top: -6px; display: flex; flex-direction: column; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); font-size: 12.5px; color: var(--tk-text-muted); }
.tool-group .group-head { display: flex; align-items: center; gap: 8px; align-self: stretch; padding: var(--tk-row-padding) 10px; border: 0; background: none; color: inherit; font-size: inherit; text-align: left; cursor: pointer; }
.tool-group .group-head:hover { color: var(--tk-text); }
.tool-group .chevron { width: 10px; flex: none; }
.tool-group .status { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-ok); }
.tool-group .status.running { background: var(--tk-accent); animation: pulse 1s ease-in-out infinite alternate; }
.tool-group .status.error { background: var(--tk-danger); }
.tool-group .group-body { display: flex; flex-direction: column; border-top: 1px solid var(--tk-border); }
.tool-group .group-body > * + * { border-top: 1px solid var(--tk-border); }
.tool-group .group-body .tool, .tool-group > .tool { padding: var(--tk-row-padding) 10px; }
.tool-group > .tool { border-top: 1px solid var(--tk-border); }
@keyframes pulse { to { opacity: 0.3; } }
.local { border-left: 2px solid var(--tk-border); padding-left: 10px; overflow-wrap: anywhere; }
.local .command { font-family: var(--tk-font-mono); font-size: 12px; color: var(--tk-text-muted); margin-bottom: 2px; }
.queue { display: flex; flex-direction: column; gap: 2px; max-width: 720px; margin: 0 auto 6px; padding: 0 6px; font-size: 12.5px; color: var(--tk-text-muted); }
.queued { display: flex; align-items: center; gap: 8px; min-width: 0; }
.queued .label { flex: none; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; }
.queued .text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.queued-actions { display: flex; justify-content: flex-end; }
.action { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); cursor: pointer; }
.action:hover:not(:disabled) { background: var(--tk-surface-2); color: var(--tk-text); }
/* Under a message of the user's: there all along, so showing them moves nothing. */
.msg.user .actions { display: flex; gap: 2px; margin-bottom: -10px; opacity: 0; }
.msg.user:hover .actions, .msg.user .actions:focus-within { opacity: 1; }
.queue-button { margin-left: auto; }
.queue-button + .round { margin-left: 0; }
.bubble { background: var(--tk-user-bubble); color: var(--tk-user-bubble-text); border-radius: var(--tk-radius); padding: 8px 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.msg.assistant { overflow-wrap: anywhere; }
.meta { margin-top: 4px; font-size: 12px; color: var(--tk-text-muted); }
/* The icon, not its button, lines up with the reply's left edge. */
.msg.assistant .meta { display: flex; align-items: center; gap: 4px; margin-left: -5px; }
.error-box { background: var(--tk-danger-bg); color: var(--tk-danger); border-radius: var(--tk-radius-sm); padding: 8px 12px; white-space: pre-wrap; }
.thinking { color: var(--tk-text-muted); font-style: italic; }
.composer { position: relative; padding: 0 12px 12px; }
.box { display: flex; flex-direction: column; gap: 6px; max-width: 720px; margin: 0 auto; padding: 8px 8px 8px 10px; background: var(--tk-surface); border: 1px solid var(--tk-composer-border); border-radius: var(--tk-radius-card); }
.box:focus-within { border-color: var(--tk-composer-border-focus); }
/* Two lines, growing with the text where the webview supports `field-sizing`. */
.editor { display: grid; width: 100%; }
/* The layer and the textarea share one cell and the same type, so the text lines up exactly. */
.editor > * { grid-area: 1 / 1; font: inherit; line-height: inherit; letter-spacing: inherit; padding: 2px 2px 0; margin: 0; border: 0; white-space: pre-wrap; overflow-wrap: break-word; word-break: normal; tab-size: 4; max-height: 40vh; }
.mirror { overflow: hidden; pointer-events: none; color: var(--tk-text); }
.editor textarea { position: relative; color: transparent; caret-color: var(--tk-text); }
.editor textarea::placeholder { color: var(--tk-text-muted); }
.editor textarea::selection { background: var(--tk-selection, rgba(120, 160, 255, 0.35)); }
.mirror :deep(.m) { color: var(--tk-text-muted); }
.mirror :deep(.l) { color: var(--tk-accent); }
.mirror :deep(.q) { color: var(--tk-text-muted); }
/* Bold without a bolder face, which is wider: a stroke thickens the same letters. */
.mirror :deep(b) { font-weight: inherit; -webkit-text-stroke: 0.6px currentColor; }
.mirror :deep(i) { display: inline-block; font-style: normal; transform: skewX(-12deg); }
.mirror :deep(s) { text-decoration: line-through; }
.mirror :deep(code) { font-family: inherit; color: var(--tk-accent); }
textarea { width: 100%; max-height: 40vh; resize: none; field-sizing: content; background: transparent; outline: none; }
/* In a narrow card the pickers wrap onto more lines, and Send stays at the right. */
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.spacer { flex: 1; }
.context { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; color: var(--tk-text-muted); }
.round { flex: none; margin-left: auto; display: inline-flex; align-items: center; justify-content: center; width: var(--tk-control-height); height: var(--tk-control-height); padding: 0; border: 0; border-radius: var(--tk-radius-control); background: var(--tk-send-bg); color: var(--tk-send-text); }
.round:hover:not(:disabled) { background: var(--tk-send-bg-hover); }
.round:disabled { background: var(--tk-surface-2); color: var(--tk-text-muted); }
</style>
