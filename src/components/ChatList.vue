<script setup lang="ts">
// Past chats in the current folder (or the chats without a folder), grouped by day, or
// with "All folders" every chat Claude Code has stored: from Tinkr, the CLI and
// Desktop's Code tab alike. Click one to show it and continue it (a chat of another
// folder asks the app to open that folder first); rename or delete it from its row.
import { AGENT_LABELS } from '@shared/agents'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { ask } from '@tauri-apps/plugin-dialog'
import type { ChatSummary } from '../agent/types'
import { UI_ICONS } from '../builtins/icons'
import { chatOrder, pinnedChats } from '../app/pinnedChats'
import { groupByDay, timeAgo } from '../chat/dates'
import { applyOrder, MAX_ORDER, nudgePin, placePin, splitPinned, unpin } from '../chat/order'
import { useChat } from '../stores/chat'
import { useKeybindings } from '../stores/keybindings'
import { useWorkspace } from '../stores/workspace'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'

const chat = useChat()
const keys = useKeybindings()
const ws = useWorkspace()
const emit = defineEmits<{
  'new-chat': []
  /** A chat of this folder was picked: the Chat panel should be on screen. */
  'show-chat': []
  'open-elsewhere': [folder: string | null, sessionId: string]
}>()
const filter = ref('')
/** The chat whose name is being edited, and the text in its box. */
const renaming = ref<string | null>(null)
const renameText = ref('')
const renameInput = ref<HTMLInputElement[]>()

/**
 * The listed chats, plus any open ones the list doesn't have: a new chat not saved yet, or
 * one running in another folder. They go first, being the most recent.
 */
const everything = computed(() => [...chat.liveChats.filter((e) => !chat.chats.some((c) => c.sessionId === e.sessionId)), ...chat.chats])
const showsFolder = (c: ChatSummary) => chat.allFolders || !chat.isHere(c.folder)
const shown = computed(() => {
  const q = filter.value.trim().toLowerCase()
  if (!q) return everything.value
  return everything.value.filter((c) => c.title.toLowerCase().includes(q) || (showsFolder(c) && folderLabel(c).toLowerCase().includes(q)))
})

const folderLabel = (c: ChatSummary) => (c.folder ? baseName(c.folder) : 'No folder')
const pins = computed(() => pinnedChats.get())
/** Pinned chats first (in the user's order), then the rest by day. */
const order = computed(() => chatOrder.get())
/** The chats that aren't pinned, as shown: by day, or all in the order the user gave them. */
const rest = computed(() => splitPinned(shown.value, pins.value).rest)
const restIds = computed(() => (order.value.length ? applyOrder(rest.value, order.value) : rest.value).map((c) => c.sessionId))
const groups = computed(() => {
  const { pinned } = splitPinned(shown.value, pins.value)
  const days: { label: string; chats: ChatSummary[]; pinned?: boolean; manual?: boolean }[] = order.value.length
    ? [{ label: 'Chats', chats: applyOrder(rest.value, order.value), manual: true }]
    : groupByDay(rest.value)
  // While a chat is dragged the Pinned group is there even if empty, as a place to drop it.
  return pinned.length || dragging.value ? [{ label: 'Pinned', chats: pinned, pinned: true }, ...days] : days
})

// Rearranging: drag a row to a place among the pinned ones to pin and order it, or out of
// them to unpin it. Alt+Up and Alt+Down do the same from the keyboard.
// Done with the pointer, not the browser's drag and drop, which the window doesn't give us.
const dragging = ref<string | null>(null)
/** Where a drop would land: before this chat, or (id: null) at the end of that section. */
const over = ref<{ id: string | null; section: 'pinned' | 'rest' } | null>(null)
/** The press that may become a drag, until the pointer has moved far enough. */
let press: { id: string; x: number; y: number } | null = null
/** Set when a drag ended over its own row, so the click that follows doesn't open the chat. */
let swallowClick = false
const DRAG_DISTANCE = 5

function pressRow(e: PointerEvent, id: string) {
  if (e.button !== 0 || renaming.value || (e.target as Element).closest('.actions')) return
  press = { id, x: e.clientX, y: e.clientY }
  window.addEventListener('pointermove', moveDrag)
  window.addEventListener('pointerup', endDrag)
  window.addEventListener('pointercancel', cancelDrag)
  window.addEventListener('keydown', escapeDrag, true)
}

function stopListening() {
  press = null
  window.removeEventListener('pointermove', moveDrag)
  window.removeEventListener('pointerup', endDrag)
  window.removeEventListener('pointercancel', cancelDrag)
  window.removeEventListener('keydown', escapeDrag, true)
}

function moveDrag(e: PointerEvent) {
  if (!press) return
  if (!dragging.value) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_DISTANCE) return
    dragging.value = press.id
  }
  e.preventDefault()
  over.value = placeAt(e.clientX, e.clientY)
}

/** What is under the pointer: a pinned row (before it, or before the next in its lower half), or a whole section. */
function placeAt(x: number, y: number): { id: string | null; section: 'pinned' | 'rest' } | null {
  const target = document.elementFromPoint(x, y)
  const section = target?.closest<HTMLElement>('section[data-section]')
  if (!section || !target?.closest('.list')) return null
  const which = section.dataset.section === 'pinned' ? 'pinned' : 'rest'
  const row = target.closest<HTMLElement>('li[data-session]')
  // The rows in the order they're shown (the unpinned ones run on across the day groups).
  const ids = which === 'pinned' ? (groups.value.find((g) => g.pinned)?.chats.map((c) => c.sessionId) ?? []) : restIds.value
  if (!row) return { id: null, section: which }
  const id = row.dataset.session!
  const box = row.getBoundingClientRect()
  return { id: y < box.top + box.height / 2 ? id : (ids[ids.indexOf(id) + 1] ?? null), section: which }
}

function endDrag() {
  const id = dragging.value
  const target = over.value
  const was = press
  stopListening()
  dragging.value = null
  over.value = null
  if (!id || !was) return
  // A drag isn't a click: the one that follows the release is ignored.
  swallowClick = true
  setTimeout(() => (swallowClick = false), 0)
  if (!target) return
  if (target.section === 'pinned') {
    pinnedChats.set(placePin(pins.value, id, target.id))
    return
  }
  // Among the others: unpinned if it was pinned, and put where it was dropped. The first move
  // fixes the order they're in now, so only that one chat changes place.
  pinnedChats.set(unpin(pins.value, id))
  chatOrder.set(placePin(restIds.value, id, target.id, MAX_ORDER))
}

function cancelDrag() {
  stopListening()
  dragging.value = null
  over.value = null
}

function escapeDrag(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !dragging.value) return
  e.stopPropagation()
  cancelDrag()
  swallowClick = true
  setTimeout(() => (swallowClick = false), 0)
}

onBeforeUnmount(stopListening)

function togglePin(id: string) {
  pinnedChats.set(pins.value.includes(id) ? unpin(pins.value, id) : placePin(pins.value, id, null))
}

async function nudge(e: KeyboardEvent, id: string, by: -1 | 1) {
  if (!e.altKey) return
  e.preventDefault()
  if (pins.value.includes(id)) pinnedChats.set(nudgePin(pins.value, id, by))
  else chatOrder.set(nudgePin(restIds.value, id, by))
  // The row is redrawn in its new place: keep the keyboard on it.
  await nextTick()
  document.querySelector<HTMLElement>(`[data-session="${CSS.escape(id)}"] .open`)?.focus()
}

function open(c: ChatSummary) {
  if (swallowClick) return
  if (!chat.isHere(c.folder)) return emit('open-elsewhere', c.folder, c.sessionId)
  emit('show-chat')
  // The current chat only needs showing; loading it again would lose its place.
  if (c.sessionId !== chat.sessionId) chat.openChat(c.sessionId)
}

async function startRename(id: string, title: string) {
  renaming.value = id
  renameText.value = title
  await nextTick()
  renameInput.value?.[0]?.select()
}

async function finishRename(save: boolean) {
  const id = renaming.value
  renaming.value = null
  if (save && id) await chat.renameChat(id, renameText.value)
}

async function remove(id: string, title: string) {
  const agent = everything.value.find((c) => c.sessionId === id)?.agent
  const from = agent
    ? ` This removes it from Tinkr; ${AGENT_LABELS[agent]} may keep its own copy.`
    : ' This removes the conversation from Claude Code too.'
  const ok = await ask(`Delete “${title}”?${from} It can't be undone.`, {
    title: 'Delete chat',
    kind: 'warning',
    okLabel: 'Delete',
    cancelLabel: 'Cancel',
  })
  if (ok) await chat.deleteChat(id)
}

/** What a chat that is running, waiting for you, or finished unseen says in its row. */
const STATUS_TEXT = { running: 'Running…', waiting: 'Needs your answer', unseen: 'Finished' } as const
</script>

<template>
  <nav class="chats" data-tk-part="chat.list" aria-label="Chats">
    <button type="button" class="new-chat primary" :title="keys.hint('New chat', 'chat.new')" data-testid="new-chat" @click="emit('new-chat')">
      <AppIcon :icon="{ path: UI_ICONS.plus }" :size="16" />
      New chat
    </button>
    <div class="scope" role="group" aria-label="Which chats to list">
      <button
        type="button"
        :aria-pressed="!chat.allFolders"
        :title="ws.root ?? 'Chats without a folder'"
        data-testid="this-folder"
        @click="chat.setAllFolders(false)"
      >
        {{ ws.root ? 'This folder' : 'No folder' }}
      </button>
      <button
        type="button"
        :aria-pressed="chat.allFolders"
        title="Chats from every folder, including ones started in the Claude Code CLI or Claude Desktop's Code tab"
        data-testid="all-folders"
        @click="chat.setAllFolders(true)"
      >
        All folders
      </button>
    </div>
    <input v-if="everything.length > 6" v-model="filter" class="filter" type="search" placeholder="Search chats" aria-label="Search chats" />
    <p v-if="chat.chatsError" class="error" role="alert">{{ chat.chatsError }}</p>
    <div class="list" :class="{ 'is-dragging': dragging }">
      <section
        v-for="group in groups"
        :key="group.label"
        :aria-label="group.label"
        :data-section="group.pinned ? 'pinned' : 'rest'"
        :class="{ 'drop-end': dragging && over?.section === (group.pinned ? 'pinned' : 'rest') && over.id === null, floating: group.pinned && !group.chats.length }"
      >
        <h3 v-if="!(group.pinned && !group.chats.length)">
          {{ group.label }}
          <button v-if="group.manual" type="button" class="by-date" title="Go back to listing chats by day" @click="chatOrder.set([])">Sort by date</button>
        </h3>
        <p v-if="group.pinned && !group.chats.length" class="drop-hint" :class="{ over: over?.section === 'pinned' }">Drop here to pin</p>
        <ul>
          <li
            v-for="c in group.chats"
            :key="c.sessionId"
            :class="{ active: c.sessionId === chat.sessionId, dragged: c.sessionId === dragging, 'drop-before': over?.section === (group.pinned ? 'pinned' : 'rest') && over.id === c.sessionId && c.sessionId !== dragging }"
            :data-status="chat.liveStatus[c.sessionId]"
            :aria-current="c.sessionId === chat.sessionId ? 'true' : undefined"
            :data-session="c.sessionId"
            @pointerdown="pressRow($event, c.sessionId)"
          >
            <input
              v-if="renaming === c.sessionId"
              ref="renameInput"
              v-model="renameText"
              class="rename"
              aria-label="Chat name"
              @keydown.enter.prevent="finishRename(true)"
              @keydown.escape.prevent="finishRename(false)"
              @blur="finishRename(true)"
            />
            <button
              v-else
              class="open"
              :title="[c.title, c.folder].filter(Boolean).join('\n')"
              @click="open(c)"
              @dblclick="startRename(c.sessionId, c.title)"
              @keydown.up="nudge($event, c.sessionId, -1)"
              @keydown.down="nudge($event, c.sessionId, 1)"
            >
              <span class="name">{{ c.title }}</span>
              <span class="when">
                <template v-if="showsFolder(c)"><span class="folder">{{ folderLabel(c) }}</span><span aria-hidden="true">·</span></template>
                <span v-if="chat.liveStatus[c.sessionId]" class="status" :data-status="chat.liveStatus[c.sessionId]">{{ STATUS_TEXT[chat.liveStatus[c.sessionId]!] }}</span>
                <span v-else class="ago">{{ timeAgo(c.lastModified) }}</span>
                <template v-if="c.agent"><span aria-hidden="true">·</span><span>{{ AGENT_LABELS[c.agent] }}</span></template>
              </span>
            </button>
            <span v-if="renaming !== c.sessionId" class="actions">
              <button
                type="button"
                class="tk-icon-button"
                :title="pins.includes(c.sessionId) ? 'Unpin (drag, or Alt+Up and Down, to reorder)' : 'Pin to the top'"
                :aria-label="`${pins.includes(c.sessionId) ? 'Unpin' : 'Pin'} ${c.title}`"
                :aria-pressed="pins.includes(c.sessionId)"
                @click="togglePin(c.sessionId)"
              >
                <AppIcon :icon="{ path: UI_ICONS.pin }" :size="14" />
              </button>
              <button type="button" class="tk-icon-button" title="Rename" :aria-label="`Rename ${c.title}`" @click="startRename(c.sessionId, c.title)">
                <AppIcon :icon="{ path: UI_ICONS.rename }" :size="14" />
              </button>
              <button
                type="button"
                class="tk-icon-button"
                :title="chat.liveStatus[c.sessionId] === 'running' ? 'Stop it first' : 'Delete'"
                :aria-label="`Delete ${c.title}`"
                :disabled="chat.liveStatus[c.sessionId] === 'running'"
                @click="remove(c.sessionId, c.title)"
              >
                <AppIcon :icon="{ path: UI_ICONS.trash }" :size="14" />
              </button>
            </span>
          </li>
        </ul>
      </section>
    </div>
    <p v-if="!everything.length && !chat.chatsError" class="empty">
      {{ chat.allFolders ? 'No chats yet.' : ws.root ? 'No chats in this folder yet.' : 'No chats without a folder yet.' }}
    </p>
    <p v-else-if="!shown.length" class="empty">No chat matches “{{ filter }}”.</p>
  </nav>
</template>

<style scoped>
.chats { height: 100%; display: flex; flex-direction: column; gap: 8px; padding-top: 4px; font-size: 13px; min-width: 0; }
.new-chat { flex: none; display: flex; align-items: center; justify-content: center; gap: 6px; height: var(--tk-control-height); margin: 0 8px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface-2); font-weight: 600; white-space: nowrap; }
.new-chat:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.new-chat.primary { background: var(--tk-accent); border-color: var(--tk-accent); color: var(--tk-on-accent); }
.new-chat.primary:hover:not(:disabled) { background: var(--tk-accent-hover); }
.new-chat:disabled { opacity: 0.5; }
.scope { flex: none; display: flex; gap: 2px; margin: 0 8px; padding: 2px; border-radius: var(--tk-radius); background: var(--tk-surface); }
.scope button { flex: 1; min-width: 0; height: 24px; overflow: hidden; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.scope button[aria-pressed='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.folder { color: var(--tk-text); }
.filter { flex: none; margin: 0 8px; padding: 4px 8px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.filter:focus { border-color: var(--tk-accent); outline: none; }
.list { flex: 1; overflow: auto; padding-bottom: 4px; }
h3 { display: flex; align-items: center; justify-content: space-between; margin: 0; padding: 6px 12px 2px; font-size: 11px; font-weight: 600; color: var(--tk-text-muted); }
ul { list-style: none; margin: 0; padding: 0; }
li { display: flex; align-items: center; }
li:hover, li:focus-within { background: var(--tk-surface-2); }
li.active { background: var(--tk-selection); }
.open { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: var(--tk-row-padding) 12px; border: 0; background: none; text-align: left; }
/* A chat that is running or wants you is picked out by its status text, not by color alone. */
.status { flex: none; font-weight: 600; }
.status[data-status='running'] { color: var(--tk-accent); }
.status[data-status='waiting'] { color: var(--tk-warn); }
.status[data-status='unseen'] { color: var(--tk-text); }
.name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* One line, so a row keeps its height: a long folder name is cut short, the time isn't. */
.when { display: flex; gap: 4px; max-width: 100%; font-size: 11.5px; color: var(--tk-text-muted); white-space: nowrap; }
.when .folder { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ago { flex: none; }
/* Row buttons appear on hover or keyboard focus, so long titles get the full width
   otherwise. They take their own room beside the title, never lying over it. */
.actions { flex: none; display: none; padding-right: 4px; }
li:hover .actions, li:focus-within .actions { display: flex; }
li:hover .open, li:focus-within .open { padding-right: 4px; }
.actions .tk-icon-button { min-width: 24px; height: 24px; border-radius: var(--tk-radius-sm); }
.actions .tk-icon-button:hover:not(:disabled) { background: var(--tk-bg); }
.rename { flex: 1; margin: 3px 8px; padding: 3px 6px; background: var(--tk-bg); border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); outline: none; }
li.dragged { opacity: 0.4; }
.by-date { border: 0; background: none; padding: 0 2px; color: var(--tk-accent); font-size: 11px; cursor: pointer; }
.by-date:hover { text-decoration: underline; }
.list.is-dragging, .list.is-dragging * { cursor: grabbing; user-select: none; }
/* Where a dropped chat will land: a line above that row, or under the last one. */
li.drop-before { box-shadow: inset 0 2px 0 var(--tk-accent); }
section.drop-end ul { box-shadow: inset 0 -2px 0 var(--tk-accent); }
/* With nothing pinned yet, the place to drop a chat to pin it floats over the top of the list, so nothing moves under the pointer. */
section.floating { position: sticky; top: 0; z-index: 2; height: 0; }
.drop-hint { position: absolute; inset: 2px 8px auto; height: 32px; display: flex; align-items: center; justify-content: center; margin: 0; font-size: 12px; color: var(--tk-text-muted); background: var(--tk-surface); border: 1px dashed var(--tk-border); border-radius: var(--tk-radius-sm); }
.drop-hint.over { color: var(--tk-text); border-color: var(--tk-accent); }
.actions .tk-icon-button[aria-pressed='true'] { color: var(--tk-accent); }
.error, .empty { padding: 8px 12px; color: var(--tk-text-muted); margin: 0; }
.error { color: var(--tk-danger); }
</style>
