<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { CHAT_SCOPE } from '../chat/renderScope'
import { listFiles } from '../app/paletteSearch'
import { followAfterFold, followAfterScroll } from '../chat/follow'
import { prefs } from '../app/preferences'
import { submitComposer, refreshClaudeCommands } from '../app/composer'
import { replyTexts } from '../chat/copy'
import { applyMention, mentionAt, suggestFiles, type FileSuggestion } from '../chat/mention'
import { applyCompletion, completionsFor, typingAt } from '../chat/completions'
import type { CompletionItem } from '../plugins/api'
import { turnModelName } from '../chat/models'
import { groupRuns, summarizeTools } from '../chat/progress'
import { escapeStop } from '../chat/escapeStop'
import { applySlash, commandsFor, matchCommands, slashAt, type SlashEntry } from '../chat/slash'
import { useAccount } from '../stores/account'
import { useChat, type ChatMessage } from '../stores/chat'
import { useVoice, type VoiceTarget } from '../stores/voice'
import { usePlugins } from '../stores/plugins'
import { useKeybindings } from '../stores/keybindings'
import { useSlash } from '../stores/slash'
import { useWorkspace } from '../stores/workspace'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import { placedPictures } from '../chat/blocks/shown'
import ArtifactCard from './ArtifactCard.vue'
import GalleryCard from './GalleryCard.vue'
import type { Shown } from '../app/galleryView'
import { groupGalleries, joinReplyCards, type GalleryRow } from '../chat/gallery'
import { blockFor } from '../chat/blocks/registry'
import { leadingBlocks } from '../chat/blocks/split'
import { replyMarkdown } from '../chat/markdown'
import MixedGallery from './MixedGallery.vue'
import AttachmentChip from './AttachmentChip.vue'
import ChangesBar from './ChangesBar.vue'
import CopyButton from './CopyButton.vue'
import FileMenu from './FileMenu.vue'
import CompletionMenu from './CompletionMenu.vue'
import MemoryLine from './MemoryLine.vue'
import MessageBody from './MessageBody.vue'
import PermissionCard from './PermissionCard.vue'
import ComposerToolbar from './ComposerToolbar.vue'
import PluginSlot from './PluginSlot.vue'
import QuestionCard from './QuestionCard.vue'
import RefChip from './RefChip.vue'
import McpStatus from './McpStatus.vue'
import WorktreePicker from './WorktreePicker.vue'
import ProjectOverview from './ProjectOverview.vue'
import { chatProjects } from '../app/chatProjects'
import { useWorktrees } from '../stores/worktrees'
import RewindCard from './RewindCard.vue'
import { useRewind } from '../stores/rewind'
import SetupNotice from './SetupNotice.vue'
import SlashMenu from './SlashMenu.vue'
import SpawnCard from './SpawnCard.vue'
import { parseHelperReplies } from '../chat/helperReply'
import TaskBlock from './TaskBlock.vue'
import TodoCard from './TodoCard.vue'
import { continueList } from '../chat/composerMarkdown'
import ComposerInput from './ComposerInput.vue'
import ToolLine from './ToolLine.vue'
import WorkingIndicator from './WorkingIndicator.vue'
import { formatTurnTime } from '../chat/tasks'
import { copyText } from '../chat/copy'
import { leavesMenuAlone, messageMenu } from '../chat/messageMenu'
import { useUiSlots } from '../stores/uiSlots'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import ChatRow from './ChatRow.vue'
import SkinnedView from './SkinnedView'
import { useSkinned } from './skinned'
import { chatLogVM, type ChatLogVM } from '../kit/skin/targets/chatlog'
import type { MessageActions } from '../kit/skin/targets/message'
import { chatLogInput } from '../views/chatlog/input'
import { createRowMemo, rowItems, rowKey, type LogRow, type RowContext, type RowItem } from '../views/message/input'

const chat = useChat()
// The messages below tell inline marks which chat they are in (a plugin may limit a mark to some chats).
provide(CHAT_SCOPE, computed(() => chat.currentChat()))
const uiSlots = useUiSlots()
/** Asked once for the whole list: with no plugin using it, messages get nothing extra. */
const belowMessages = computed(() => uiSlots.used('chat.belowMessage'))

/** A message's right-click menu: only there when a plugin has an item for it. */
const rowMenu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null)
function openMessageMenu(e: MouseEvent, m: ChatMessage) {
  if (m.role !== 'user' && m.role !== 'assistant') return
  if (leavesMenuAlone(e, window.getSelection()?.toString() ?? '')) return
  const items = messageMenu({ kind: 'message', key: String(m.id), role: m.role, text: m.text, chatId: chat.currentChat().id }, (text) => void copyText(text))
  if (!items) return
  e.preventDefault()
  rowMenu.value = { x: e.clientX, y: e.clientY, items }
}
const rewind = useRewind()
const worktrees = useWorktrees()
/** Opens the Account page and starts the sign-in there. */
function signInAgain() {
  void usePlugins().executeCommand('view.account')
  void useAccount().signInAgain()
}
const slash = useSlash()
const ws = useWorkspace()
const keys = useKeybindings()
const scroller = ref<HTMLElement>()
const input = ref<InstanceType<typeof ComposerInput>>()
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

/** One line for this chat's tasks; the Tasks panel has the rest. */
/** To the first unanswered question of these sub-agents. */
function showQuestion(taskIds: string[]) {
  const asked = chat.messages.find((m) => m.permission?.state === 'pending' && taskIds.includes(m.permission.agentId ?? ''))
  if (asked) document.querySelector(`[data-request="${CSS.escape(asked.permission!.requestId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}
// A message can be written while Claude replies: it is handed to the turn, and Claude
// reads it at its next step. "Send now" on it interrupts instead.
const hasContent = computed(() => !!(chat.draft.trim() || chat.draftRefs.length || chat.draftAttachments.length))
const canSubmit = computed(() => !chat.blocker && !chat.openingChat && hasContent.value)

async function submit() {
  if (worktrees.creating) return // the message is on its way to a new worktree
  if (await submitComposer()) {
    // The box is emptied next: words still being read must not land in the next message.
    if (voice.active) void voice.stop(false)
    chat.draft = ''
  }
}

// Dictation (stores/voice.ts) types into this box. Dictated words that may still change are a styled
// range of real text (chat/styledRanges.ts), so they can be edited, selected and sent like any other.
const voice = useVoice()
const VOICE = 'voice'
const voiceTarget: VoiceTarget = {
  interim: (text) => input.value?.setStyled(VOICE, text, 'interim'),
  // Final words: put them in place of the guess, then let go of the styling so they are ordinary text.
  commit: (text) => {
    input.value?.setStyled(VOICE, text, 'interim')
    input.value?.clearStyled(VOICE)
  },
  focus: () => input.value?.focus(),
}
voice.setTarget(voiceTarget)
onBeforeUnmount(() => voice.clearTarget(voiceTarget))
/** With several message boxes open, dictation goes to the one you last clicked into. */
function onComposerFocus() {
  focused.value = true
  voice.setTarget(voiceTarget)
}

const caret = ref(0)
const focused = ref(false)

// Slash commands: typing "/" at the start of a message, or at the start of a word in it, opens a
// list; the arrows, Tab and Enter pick from it.
const slashWord = computed(() => {
  const word = slashAt(chat.draft, caret.value)
  // In the middle of a message the caret must be there to be in the word.
  return word && (word.atStart || focused.value) ? word : null
})
const typed = computed(() => slashWord.value?.query ?? null)
const menuItems = computed(() => (slashWord.value ? matchCommands(commandsFor(slash.entries, slashWord.value), slashWord.value.query).slice(0, 60) : []))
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
  const word = slashWord.value
  const next = word && !word.atStart ? applySlash(chat.draft, word, e.name) : { text: `/${e.name} `, caret: e.name.length + 2 }
  chat.draft = next.text
  caret.value = next.caret
  nextTick(() => {
    input.value?.focus()
    input.value?.setSelection(next.caret)
  })
}

// Files: typing "@" offers the open folder's files, picked with the same keys.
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
    input.value?.setSelection(next.caret)
  })
}

// Plugin completions: a trigger character a plugin registered, typed at the start of a word.
const typing = computed(() => (focused.value && !mention.value ? typingAt(chat.draft, caret.value) : null))
const completionItems = computed(() => (typing.value ? completionsFor(typing.value, chat.currentChat()) : []))
const completionIndex = ref(0)
const completionsDismissed = ref(false)
watch(
  () => `${typing.value?.start}:${typing.value?.query}`,
  () => {
    completionIndex.value = 0
    completionsDismissed.value = false
  },
)
const completionsOpen = computed(() => completionItems.value.length > 0 && !completionsDismissed.value)

function pickCompletion(item: CompletionItem) {
  if (!typing.value) return
  const next = applyCompletion(chat.draft, typing.value, item.insert ?? item.label)
  chat.draft = next.text
  caret.value = next.caret
  nextTick(() => {
    input.value?.focus()
    input.value?.setSelection(next.caret)
  })
}

/** Handle the new-line key inside a list item. False if it isn't one (or text is selected). */
function continueListAtCaret(): boolean {
  const box = input.value
  const sel = box?.selection()
  if (!box || !sel || sel.from !== sel.to) return false
  const edit = continueList(chat.draft, sel.from)
  if (!edit) return false
  box.replace(edit.text, edit.caret)
  return true
}

/** The key that sends, as Settings has it. */
const sendKey = computed(() => (prefs.sendKey.get() === 'enter' ? 'Enter' : 'Ctrl+Enter'))

function onKeydown(e: KeyboardEvent) {
  // Ctrl+Enter sends either way; plain Enter only if Settings says so (else it's a new line).
  const sends = e.ctrlKey || e.metaKey || (prefs.sendKey.get() === 'enter' && !e.shiftKey)
  if (completionsOpen.value && !e.isComposing) {
    const n = completionItems.value.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      completionIndex.value = (completionIndex.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n
      return
    }
    if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey)) {
      e.preventDefault()
      const chosen = completionItems.value[completionIndex.value]
      if (chosen) pickCompletion(chosen)
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      completionsDismissed.value = true
      return
    }
  }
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
  } else if (e.key === 'Escape' && !e.shiftKey && chat.busy && !chat.onlyBackground) {
    // A held key is one press, not two.
    if (!e.repeat) escapeKey.press()
  }
}

const escapeKey = escapeStop(() => void chat.stop())
const escapeArmed = escapeKey.armed
// A first press is about the reply that was running, in the chat that was on screen.
watch([() => chat.busy, () => chat.onlyBackground, () => chat.messages], escapeKey.disarm)
onBeforeUnmount(escapeKey.disarm)

// Stay at the end while the user is there. Watching the height, not the messages, covers all
// that makes the chat taller or the room for it smaller: text, tool lines and cards, pictures
// drawn a moment late, the task list, the message box growing and the panel being resized.
const column = ref<HTMLElement>()
let following = true
let lastTop = 0
let foldFrame = 0

function toEnd() {
  const el = scroller.value
  if (el && following) el.scrollTop = el.scrollHeight
}

function onScroll() {
  const el = scroller.value
  // A panel that is off screen has no size, which says nothing about the user.
  if (!el?.clientHeight) return
  following = followAfterScroll(following, el, lastTop)
  lastTop = el.scrollTop
}

// Opening something folded must leave it where it was clicked, not push it up out of view.
function onFold(e: Event) {
  if (!(e.target as Element).closest('[aria-expanded], summary')) return
  following = false
  cancelAnimationFrame(foldFrame)
  foldFrame = requestAnimationFrame(() => {
    foldFrame = requestAnimationFrame(() => {
      if (scroller.value) following = followAfterFold(scroller.value)
    })
  })
}

const grown = new ResizeObserver(toEnd)
function followSizes() {
  grown.disconnect()
  if (scroller.value) grown.observe(scroller.value)
  if (column.value) grown.observe(column.value)
}
onMounted(followSizes)
// A skin draws its own scroller and column, and Tinkr's come back when it is switched off.
watch([scroller, column], followSizes, { flush: 'post' })

// Another chat (or a loaded one) starts at its end.
watch(
  () => chat.messages,
  () => {
    following = true
    toEnd()
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  grown.disconnect()
  adopted?.abort()
  cancelAnimationFrame(foldFrame)
})

// "Ask Claude" / "Request changes" in the editor: jump to the composer.
watch(() => chat.focusRequests, () => nextTick(() => input.value?.focus()))

/** The key that starts a new line, for Send's tip. */
const newLineKey = computed(() => (prefs.sendKey.get() === 'enter' ? 'Shift+Enter' : 'Enter'))

// Short: the keys are in Send's tip, and a long one wraps in a narrow card.
const placeholder = computed(() => {
  if (chat.blocker) return chat.blocker
  const last = chat.draftRefs.at(-1)
  if (last?.purpose === 'change') return 'Describe the change you want'
  if (last) return last.element ? 'Ask about the picked element' : 'Ask about the selected code'
  if (chat.currentProject && !chat.sessionId && !chat.messages.length) return `Start a new chat in ${chatProjects.get(chat.currentProject)?.name}`
  if (chat.draftAttachments.length) return 'Ask about the attached files'
  if (chat.busy) return chat.features.steering && chat.agentId === 'claude' ? "Add to Claude's next step" : 'Queue for after this reply'
  return `Message ${chat.agentLabel} · / commands${ws.root ? ' · @ files' : ''}`
})

// With step-by-step progress on, two or more tool calls in a row fold into one line.
// `opened` holds the groups the user unfolded (by the id of their first call).
// A picture a reply shows in its own layout has no card as well.
const shownMessages = computed(() => {
  const placed = placedPictures(chat.messages)
  return placed.size ? chat.messages.filter((m) => !placed.has(m.id)) : chat.messages
})
// Cards that belong together are one gallery, and the tool lines left side by side fold.
// Cards a reply starts with join the gallery of the screenshot (or picture) just before it.
const joined = computed(() => joinReplyCards(groupGalleries(shownMessages.value), (text) => leadingBlocks(replyMarkdown, text, (name) => !!blockFor(name) && blockFor(name)!.def.frame !== 'none')))
const replyText = (m: ChatMessage) => joined.value.rest.get(m.id) ?? m.text
const rows = computed<LogRow[]>(() => {
  const items = joined.value.rows
  if (!prefs.progressDetail.get()) return items
  const folded = groupRuns<GalleryRow>(items, (r) => r.kind === 'message' && r.message.role === 'tool' && !!r.message.tool, (r) => (r.kind === 'message' ? r.message.id : r.id))
  return folded.map((row) => (row.kind === 'message' ? row.message : { kind: 'tools' as const, id: row.id, tools: row.tools.map((r) => (r as Extract<GalleryRow, { kind: 'message' }>).message) }))
})
const cardsOf = (cards: ChatMessage[]) => cards.map((c) => c.artifact as Shown)
const opened = ref(new Set<number>())
function toggleGroup(id: number) {
  const next = new Set(opened.value)
  if (!next.delete(id)) next.add(id)
  opened.value = next
}
const groupState = (tools: ChatMessage[]) => (tools.some((t) => t.tool?.status === 'running') ? 'running' : tools.some((t) => t.tool?.status === 'error') ? 'error' : 'done')

// --- Drawn by a skin (only once one is chosen for view:chatlog or view:message) -------------
// The log's frame and each row are view-models (kit/skin/targets/chatlog.ts and message.ts), built
// from the same state as the markup below, which stays Tinkr's own look. Each row's VM is kept
// while its message is unchanged, so streaming a reply's text touches no row's VM at all.
const logSkinned = useSkinned('view:chatlog')
const rowsSkinned = useSkinned('view:message')
const rowMemo = createRowMemo()
// Made once: each reads the stores when called, so the rows' bundles can be kept between VMs.
const rowActions: MessageActions = {
  contextMenu: (id, e) => {
    const m = chat.messages.find((x) => x.id === id)
    if (m) openMessageMenu(e, m)
  },
  toggleGroup,
  fork: (id) => void chat.branchAt(id, 'fork'),
  rewind: (id, anchor) => rewind.start(id, anchor),
  signIn: signInAgain,
}
const rowContext = computed<RowContext>(() => ({
  streamingId: chat.streamingId,
  replies: replies.value,
  opened: opened.value,
  hasSession: !!chat.sessionId,
  busy: chat.busy,
  branching: chat.branching,
  rewindAsking: !!rewind.asking,
  agentId: chat.agentId,
  formatMeta: (d) => formatMeta(d),
}))
const skinRows = computed<RowItem[]>(() => (logSkinned.value || rowsSkinned.value) && !chat.openingChat ? rowItems(rows.value, rowContext.value, rowActions, rowMemo) : [])
const skinRowByKey = computed(() => new Map(skinRows.value.map((i) => [i.key, i.vm])))
/** What a row's Vue content needs besides its view-model. */
function rowProps(row: LogRow) {
  return {
    replyText: row.kind === 'message' ? replyText(row.message) : '',
    copy: row.kind === 'message' ? (replies.value.get(row.message.id) ?? null) : null,
    galleryReplies: row.kind === 'gallery' ? (joined.value.replies.get(row.id) ?? null) : null,
    live: chat.busy,
    belowMessages: belowMessages.value,
  }
}
let lastLog: ChatLogVM | null = null
const logVm = computed<ChatLogVM | null>(() => {
  if (!logSkinned.value) return (lastLog = null)
  return (lastLog = chatLogVM(
    chatLogInput({
      openingChat: chat.openingChat,
      messages: chat.messages.length,
      sessionId: chat.sessionId,
      currentProject: chat.currentProject,
      blocker: chat.blocker,
      agentId: chat.agentId,
      agentLabel: chat.agentLabel,
      folderName: ws.root ? ws.name : null,
      askKey: keys.label('editor.askClaude') || null,
      rows: skinRows.value.length,
    }),
    lastLog,
  ))
})
// The skin's scroller and column are found in what it drew (their bundle keys), and followed like our own.
let adopted: AbortController | null = null
function adoptLog(host: { el: HTMLElement }) {
  adopted?.abort()
  const mine = (adopted = new AbortController())
  const el = host.el.querySelector<HTMLElement>('[data-tk-key="scroller"]')
  scroller.value = el ?? undefined
  column.value = host.el.querySelector<HTMLElement>('[data-tk-key="column"]') ?? undefined
  following = true
  if (!el) return
  el.addEventListener('scroll', onScroll, { passive: true, signal: mine.signal })
  el.addEventListener('click', onFold, { capture: true, signal: mine.signal })
}
watch(logSkinned, (on) => {
  if (on) return
  adopted?.abort()
  adopted = null
})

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
  <div ref="root" class="chat" data-tk-part="chat" :style="{ '--tk-chat-font-size': `${prefs.chatFontSize.get()}px`, '--tk-chat-width': `${prefs.chatWidth.get()}px` }" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <div v-if="dragging" class="drop-hint" aria-hidden="true">Drop files to attach them</div>
    <!-- Drawn by a skin: the frame is its bundles, and the setup notice, overview, rows (one skinned row each) and cards are teleported into its ports. -->
    <SkinnedView v-if="logSkinned && logVm" target="view:chatlog" :vm="logVm" @drawn="adoptLog">
      <template #default="{ ports }">
        <Teleport :to="ports.setup"><SetupNotice /></Teleport>
        <Teleport :to="ports.overview"><ProjectOverview v-if="logVm.state === 'project' && chat.currentProject" :id="chat.currentProject" /></Teleport>
        <Teleport :to="ports.rows">
          <ChatRow v-for="item in skinRows" :key="item.key" :row="item.row" :vm="item.vm" v-bind="rowProps(item.row)" />
        </Teleport>
        <Teleport :to="ports.todos"><TodoCard v-if="chat.todos.length" :items="chat.todos" /></Teleport>
        <Teleport :to="ports.tasks"><TaskBlock @answer="showQuestion" /></Teleport>
        <Teleport :to="ports.working"><WorkingIndicator v-if="chat.activity" :activity="chat.activity" :since="chat.turnStartedAt" :detail="chat.activityDetail" /></Teleport>
      </template>
    </SkinnedView>
    <div v-else ref="scroller" class="scroller" data-tk-part="chat.messages" @scroll.passive="onScroll" @click.capture="onFold">
      <div ref="column" class="column">
        <SetupNotice />
        <div v-if="chat.openingChat" class="thinking">Opening chat…</div>
        <ProjectOverview v-else-if="!chat.messages.length && !chat.sessionId && chat.currentProject" :id="chat.currentProject" />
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
        <template v-for="row in chat.openingChat ? [] : rows" :key="row.kind === 'message' ? row.message.id : `${row.kind}-${row.id}`">
          <!-- Only while a skin is chosen for view:message: its row, with the same content teleported in. -->
          <ChatRow v-if="rowsSkinned && skinRowByKey.get(rowKey(row))" :row="row" :vm="skinRowByKey.get(rowKey(row))!" v-bind="rowProps(row)" />
          <div
            v-else-if="row.kind === 'tools'"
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
          <article v-else-if="row.kind === 'gallery'" class="msg artifact" data-tk-part="chat.message" data-tk-role="artifact" :data-tk-key="row.id">
            <MixedGallery v-if="joined.replies.has(row.id)" :cards="cardsOf(row.cards)" :replies="joined.replies.get(row.id)!" :live="chat.busy" />
            <GalleryCard v-else :cards="cardsOf(row.cards)" :live="chat.busy" />
          </article>
          <template v-else>
          <article
            v-for="m in [row.message]"
            :key="m.id"
          :class="['msg', m.role]"
          :data-outcome="m.done?.outcome"
          :data-request="m.permission?.requestId"
          data-tk-part="chat.message"
          :data-tk-role="m.role"
          :data-tk-key="m.id"
          :data-tk-state="m.id === chat.streamingId ? 'streaming' : undefined"
          @contextmenu="openMessageMenu($event, m)"
        >
          <template v-if="m.role === 'user' && parseHelperReplies(m.text).length">
            <details v-for="(reply, i) in parseHelperReplies(m.text)" :key="i" class="helper-reply" data-tk-part="chat.helperReply">
              <summary>{{ reply.message ? "Message from" : "Reply from" }} the chat <b>{{ reply.title }}</b></summary>
              <MessageBody :text="reply.text" />
            </details>
          </template>
          <template v-else-if="m.role === 'user'">
            <div v-if="m.attachments" class="refs"><AttachmentChip v-for="(a, i) in m.attachments" :key="i" :file="a" /></div>
            <div v-if="m.refs" class="refs"><RefChip v-for="(r, i) in m.refs" :key="i" :ref-data="r" /></div>
            <div v-if="m.text" class="bubble" data-tk-part="chat.bubble"><MessageBody :text="m.text" own /></div>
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
                  :title="chat.agentId === 'claude' ? 'Rewind: drop this message and everything after it, and choose whether to put back the files Claude changed' : 'Rewind: drop this message and everything after it (files stay as they are)'"
                  data-testid="rewind"
                  :disabled="chat.branching || !!rewind.asking"
                  @click="rewind.start(m.id, $event.currentTarget as HTMLElement)"
                >
                  <AppIcon :icon="{ path: UI_ICONS.rewind }" :size="14" />
                </button>
              </template>
            </div>
          </template>
          <template v-else-if="m.role === 'assistant'">
            <MessageBody v-if="replyText(m)" :text="replyText(m)" :streaming="m.id === chat.streamingId" />
            <div v-if="m.done || replies.has(m.id)" class="meta">
              <CopyButton v-if="replies.has(m.id)" :text="replies.get(m.id)!" label="Copy reply" />
              <span v-if="m.done">{{ formatMeta(m.done) }}</span>
            </div>
          </template>
          <ToolLine v-else-if="m.role === 'tool' && m.tool" :message="m" />
          <QuestionCard v-else-if="m.role === 'permission' && m.permission?.questions" :request="m.permission" />
          <PermissionCard v-else-if="m.role === 'permission' && m.permission" :request="m.permission" />
          <SpawnCard v-else-if="m.role === 'spawn' && m.spawn" :spawn="m.spawn" />
          <div v-else-if="m.role === 'notice' && m.handOff" class="carried" role="separator" data-tk-part="chat.handoff">{{ m.text }}</div>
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
          <PluginSlot v-if="belowMessages && (m.role === 'user' || m.role === 'assistant')" name="chat.belowMessage" :message="{ key: String(m.id), role: m.role }" />
          </article>
          </template>
        </template>
        <TodoCard v-if="chat.todos.length" :items="chat.todos" />
        <TaskBlock @answer="showQuestion" />
        <WorkingIndicator v-if="chat.activity" :activity="chat.activity" :since="chat.turnStartedAt" :detail="chat.activityDetail" />
      </div>
    </div>

    <ChangesBar />
    <PluginSlot name="chat.aboveComposer" />
    <form class="composer" :class="{ blocked: !!chat.blocker }" @submit.prevent="submit">
      <SlashMenu v-if="menuOpen" :entries="menuItems" :active="menuIndex" @pick="pickCommand" />
      <FileMenu v-else-if="filesOpen" :files="fileItems" :active="fileIndex" @pick="pickFile" />
      <CompletionMenu v-else-if="completionsOpen" :items="completionItems" :active="completionIndex" @pick="pickCompletion" />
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
        <!-- Not while a turn runs: a message already handed to it can't be dropped this way. -->
        <div v-if="!chat.busy && chat.queue.length > 1" class="queued-actions">
          <button type="button" class="clear" title="Clear all waiting messages" @click="chat.clearQueue()">Clear all</button>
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
        <p v-if="voice.error" class="attach-error" role="alert" data-testid="voice-error">{{ voice.error }}</p>
        <p v-if="escapeArmed" class="escape-warning" role="alert" data-tk-part="chat.escapeWarning">
          Press Esc again to stop {{ chat.agentLabel }}'s reply. Background tasks keep going.
        </p>
        <ComposerInput
          ref="input"
          v-model="chat.draft"
          :placeholder="placeholder"
          :disabled="!!chat.blocker"
          @keydown="onKeydown"
          @caret="caret = $event"
          @focus="onComposerFocus"
          @blur="focused = false"
          @paste="onPaste"
        />
        <input ref="filePicker" type="file" multiple hidden data-testid="file-picker" @change="onPicked" />
        <ComposerToolbar :can-submit="canSubmit && !worktrees.creating" :send-key="sendKey" :new-line-key="newLineKey" @attach="filePicker?.click()" />
      </div>
      <WorktreePicker />
      <McpStatus />
    </form>
    <!-- Outside the form, so a plugin's button can't send the message. -->
    <PluginSlot name="chat.belowComposer" />
    <ContextMenu v-if="rowMenu" :x="rowMenu.x" :y="rowMenu.y" :items="rowMenu.items" @close="rowMenu = null" />
    <RewindCard v-if="rewind.asking" />
  </div>
</template>

<style scoped>
.carried { display: flex; align-items: center; gap: 10px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.carried::before, .carried::after { content: ''; flex: 1; border-top: 1px solid var(--tk-border); }
.helper-reply { padding: 8px 12px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); }
.helper-reply summary { cursor: pointer; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.chat { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
.drop-hint { position: absolute; inset: 8px; z-index: 5; display: flex; align-items: center; justify-content: center; border: 2px dashed var(--tk-accent); border-radius: var(--tk-radius); background: var(--tk-surface); color: var(--tk-text); font-size: calc(15px * var(--tk-text-scale)); opacity: 0.92; pointer-events: none; }
.attach-error { margin: 0; color: var(--tk-danger); font-size: calc(12.5px * var(--tk-text-scale)); }
.escape-warning { margin: 0; color: var(--tk-warn); font-size: calc(12.5px * var(--tk-text-scale)); }
.scroller { flex: 1; overflow-y: auto; }
.column { max-width: var(--tk-chat-width, 780px); margin: 0 auto; padding: 0 20px; }
.scroller .column { padding-top: 16px; padding-bottom: 24px; display: flex; flex-direction: column; gap: 14px; font-size: var(--tk-chat-font-size); }
.composer :deep(.composer-input) { font-size: var(--tk-chat-font-size); }
.empty { text-align: center; margin-top: 18vh; color: var(--tk-text-muted); }
.empty h1 { color: var(--tk-text); font-size: calc(22px * var(--tk-text-scale)); font-weight: 600; margin: 0 0 6px; }
.msg.user { align-self: flex-end; max-width: 80%; display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.refs { display: flex; flex-wrap: wrap; gap: 4px; }
.msg.tool, .msg.permission { margin-top: -6px; }
.msg.artifact { max-width: 100%; }
/* Tool group: a bordered list of tool calls. */
.tool-group { margin-top: -6px; display: flex; flex-direction: column; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.tool-group .group-head { display: flex; align-items: center; gap: 8px; align-self: stretch; padding: var(--tk-row-padding) 10px; border: 0; background: none; color: inherit; font-size: inherit; text-align: left; cursor: pointer; }
.tool-group .group-head:hover { color: var(--tk-text); }
.tool-group .chevron { width: 10px; flex: none; }
.tool-group .status { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-ok); }
.tool-group .status.running { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.tool-group .status.error { background: var(--tk-danger); }
.tool-group .group-body { display: flex; flex-direction: column; border-top: 1px solid var(--tk-border); }
.tool-group .group-body > * + * { border-top: 1px solid var(--tk-border); }
.tool-group .group-body .tool, .tool-group > .tool { padding: var(--tk-row-padding) 10px; }
.tool-group > .tool { border-top: 1px solid var(--tk-border); }
@keyframes pulse { to { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .tool-group .status.running { animation: none; } }
.local { border-left: 2px solid var(--tk-border); padding-left: 10px; overflow-wrap: anywhere; }
.local .command { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); margin-bottom: 2px; }
.queue { display: flex; flex-direction: column; gap: 2px; max-width: calc(var(--tk-chat-width, 780px) - 60px); margin: 0 auto 6px; padding: 0 6px; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.queued { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 2px 8px; min-width: 0; }
.queued .label { flex: none; font-size: calc(11.5px * var(--tk-text-scale)); }
.queued .text { flex: 1 1 60px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.queued-actions { display: flex; justify-content: flex-end; }
.clear { padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.clear:hover { color: var(--tk-text); }
.action { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); cursor: pointer; }
.action:hover:not(:disabled) { background: var(--tk-surface-2); color: var(--tk-text); }
/* Under a message of the user's: there all along, so showing them moves nothing. */
.msg.user .actions { display: flex; gap: 2px; margin-bottom: -10px; opacity: 0; }
.msg.user:hover .actions, .msg.user .actions:focus-within { opacity: 1; }
/* Clear of the buttons above, which reach into the gap below the message. */
.msg.user .actions + .plugin-slot { margin-top: 14px; }
.bubble { background: var(--tk-user-bubble); color: var(--tk-user-bubble-text); border-radius: var(--tk-radius); padding: 8px 12px; overflow-wrap: anywhere; text-align: left; }
.bubble :deep(ol), .bubble :deep(ul) { padding-left: 1.4em; }
.msg.assistant { overflow-wrap: anywhere; }
.meta { margin-top: 4px; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
/* The icon, not its button, lines up with the reply's left edge. */
.msg.assistant .meta { display: flex; align-items: center; gap: 4px; margin-left: -5px; }
.error-box { background: var(--tk-danger-bg); color: var(--tk-danger); border-radius: var(--tk-radius-sm); padding: 8px 12px; white-space: pre-wrap; }
.thinking { color: var(--tk-text-muted); font-style: italic; }
.composer { position: relative; padding: 0 12px 12px; container-type: inline-size; }
.box { display: flex; flex-direction: column; gap: 6px; max-width: calc(var(--tk-chat-width, 780px) - 60px); margin: 0 auto; padding: 8px 8px 8px 10px; background: var(--tk-surface); border: 1px solid var(--tk-composer-border); border-radius: var(--tk-radius-card); }
.box:focus-within { border-color: var(--tk-composer-border-focus); }
/* The hint stays on one line; the reason a chat can't be used is shown whole. */
.composer:not(.blocked) :deep(.cm-placeholder) { display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: top; }
/* Without this the one-line hint sets the text area's width and the box scrolls sideways. */
.composer :deep(.cm-content) { min-width: 0; }
@container (max-width: 180px) {
  .box { margin: 0 -8px; padding: 6px 4px; }
  .queue { padding: 0; }
  .queued .label { display: none; }
}
</style>
