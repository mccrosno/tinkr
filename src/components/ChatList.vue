<script setup lang="ts">
// Past chats in the current folder (or the chats without a folder), grouped by day, or
// with "All folders" every chat Claude Code has stored: from Tinkr, the CLI and
// Desktop's Code tab alike. Click one to show it and continue it (a chat of another
// folder asks the app to open that folder first); rename or delete it from its row.
import { AGENT_LABELS } from '@shared/agents'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import type { ChatSummary } from '../agent/types'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { chatOrder, pinnedChats } from '../app/pinnedChats'
import { groupByDay, timeAgo } from '../chat/dates'
import { applyOrder, MAX_ORDER, nudgePin, placePin, unpin } from '../chat/order'
import { chatMenu, deleteQuestion } from '../chat/rowMenu'
import { buildTrees, inside, newest, type ChatNode } from '../chat/tree'
import { chatLinks, childOrder, closedChats } from '../app/chatTree'
import { useChat } from '../stores/chat'
import { useKeybindings } from '../stores/keybindings'
import { useWorkspace } from '../stores/workspace'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import ContextMenu from './ContextMenu.vue'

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
const order = computed(() => chatOrder.get())
const links = computed(() => chatLinks.get())
const closed = computed(() => closedChats.get())
const searching = computed(() => !!filter.value.trim())
/** Searching lists what matches flat; otherwise chats are nested under the ones that started them. */
const trees = computed(() => buildTrees(shown.value, searching.value ? {} : links.value, pins.value, childOrder.get()))
const rootChats = computed(() => {
  const roots = trees.value.roots
  // A tree is listed by whatever in it changed last.
  const dated = roots.map((n) => ({ ...n.chat, lastModified: newest(n) }))
  return order.value.length ? applyOrder(dated, order.value) : dated.sort((a, b) => b.lastModified - a.lastModified)
})
const restIds = computed(() => rootChats.value.map((c) => c.sessionId))

interface Row {
  chat: ChatSummary
  depth: number
  /** For each level above: does a line carry on down past this row? */
  rails: boolean[]
  last: boolean
  nested: boolean
  open: boolean
  /** The chats folded away under this row. */
  hidden: ChatNode[]
  /** For a pinned chat taken out of its tree: the chat it belongs to. */
  from?: string
}

function rowsOf(node: ChatNode, depth = 0, rails: boolean[] = [], last = true): Row[] {
  const open = !closed.value.includes(node.chat.sessionId)
  const parent = depth === 0 ? links.value[node.chat.sessionId] : undefined
  const row: Row = {
    chat: node.chat,
    depth,
    rails,
    last,
    nested: node.children.length > 0,
    open,
    hidden: open ? [] : inside(node),
    from: parent && pins.value.includes(node.chat.sessionId) ? everything.value.find((c) => c.sessionId === parent)?.title : undefined,
  }
  if (!open) return [row]
  const below = depth ? [...rails, !last] : []
  return [row, ...node.children.flatMap((c, i) => rowsOf(c, depth + 1, below, i === node.children.length - 1))]
}

const groups = computed(() => {
  const days: { label: string; chats: ChatSummary[]; manual?: boolean }[] = order.value.length
    ? [{ label: 'Chats', chats: rootChats.value, manual: true }]
    : groupByDay(rootChats.value)
  const byId = new Map(trees.value.roots.map((n) => [n.chat.sessionId, n]))
  const listed = days.map((g) => ({ label: g.label, manual: g.manual, pinned: false, rows: g.chats.flatMap((c) => rowsOf(byId.get(c.sessionId)!)) }))
  // While a chat is dragged the Pinned group is there even if empty, as a place to drop it.
  const pinned = trees.value.pinned.flatMap((n) => rowsOf(n))
  return pinned.length || dragging.value ? [{ label: 'Pinned', manual: false, pinned: true, rows: pinned }, ...listed] : listed
})

const statusOf = (id: string) => chat.liveStatus[id] ?? 'idle'
function fold(id: string) {
  closedChats.set(closed.value.includes(id) ? closed.value.filter((c) => c !== id) : [...closed.value, id])
}
/** The chats next to `id` under the same parent, as shown. */
function siblings(id: string) {
  const parent = links.value[id]
  const rows = groups.value.flatMap((g) => g.rows)
  const under = rows.find((r) => r.chat.sessionId === parent)
  return under ? rows.filter((r) => links.value[r.chat.sessionId] === parent && !pins.value.includes(r.chat.sessionId)).map((r) => r.chat.sessionId) : []
}

// Rearranging: drag a row to a place among the pinned ones to pin and order it, or out of
// them to unpin it. Alt+Up and Alt+Down do the same from the keyboard.
// Done with the pointer, not the browser's drag and drop, which the window doesn't give us.
const dragging = ref<string | null>(null)
/** Where a drop would land: before, into or after a row, or (id: null) at the end of a section. */
type Place = { id: string | null; how: 'before' | 'into' | 'after'; section: 'pinned' | 'rest' }
const over = ref<Place | null>(null)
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

/** What is under the pointer: the top or bottom of a row, its middle, or a whole section. */
function placeAt(x: number, y: number): Place | null {
  const target = document.elementFromPoint(x, y)
  const section = target?.closest<HTMLElement>('section[data-section]')
  if (!section || !target?.closest('.list')) return null
  const which = section.dataset.section === 'pinned' ? 'pinned' : 'rest'
  const row = target.closest<HTMLElement>('li[data-session]')
  if (!row) return { id: null, how: 'after', section: which }
  const box = row.getBoundingClientRect()
  const at = (y - box.top) / box.height
  return { id: row.dataset.session!, how: at < 0.3 ? 'before' : at > 0.7 ? 'after' : 'into', section: which }
}

/** Put the dragged chat where it was dropped. */
function place(id: string, to: Place) {
  const pinnedRoot = to.section === 'pinned' && (to.id === null || !links.value[to.id] || pins.value.includes(to.id))
  if (pinnedRoot && (to.how !== 'into' || to.id === null)) {
    const next = to.how === 'after' && to.id ? (pins.value[pins.value.indexOf(to.id) + 1] ?? null) : to.id
    pinnedChats.set(placePin(pins.value, id, next))
    return
  }
  if (to.id === id) return
  if (to.id && to.how === 'into') {
    const refused = chat.moveChat(id, to.id)
    if (refused) return void (chat.chatsError = refused)
    pinnedChats.set(unpin(pins.value, id))
    return
  }
  const parent = to.id ? (links.value[to.id] ?? null) : null
  const peers = parent ? siblings(to.id!) : restIds.value
  const before = to.id === null ? null : to.how === 'before' ? to.id : (peers[peers.indexOf(to.id) + 1] ?? null)
  const wasRoot = !links.value[id]
  const refused = chat.moveChat(id, parent, before)
  if (refused) return void (chat.chatsError = refused)
  pinnedChats.set(unpin(pins.value, id))
  // The first move at the top level fixes the order they're in now, so only that one chat
  // changes place. Dropping a nested chat at the end just brings it out.
  if (!parent && (to.id !== null || wasRoot)) chatOrder.set(placePin(restIds.value, id, before, MAX_ORDER))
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
  if (target) place(id, target)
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

/** Alt+Up and Down reorder among neighbours; Alt+Right nests under the one above, Alt+Left brings it out. */
async function nudge(e: KeyboardEvent, id: string, by: -1 | 1) {
  if (!e.altKey) return
  e.preventDefault()
  if (pins.value.includes(id)) pinnedChats.set(nudgePin(pins.value, id, by))
  else if (links.value[id]) {
    const peers = siblings(id)
    childOrder.set([...childOrder.get().filter((c) => !peers.includes(c)), ...nudgePin(peers, id, by)])
  } else chatOrder.set(nudgePin(restIds.value, id, by))
  await refocus(id)
}

async function indent(e: KeyboardEvent, id: string, by: -1 | 1) {
  if (!e.altKey) return
  e.preventDefault()
  const parent = links.value[id]
  if (by === -1) {
    if (parent) chat.moveChat(id, links.value[parent] ?? null)
  } else {
    const peers = parent ? siblings(id) : restIds.value
    const above = peers[peers.indexOf(id) - 1]
    const refused = above ? chat.moveChat(id, above) : null
    if (refused) chat.chatsError = refused
  }
  await refocus(id)
}

/** The row is redrawn in its new place: keep the keyboard on it. */
async function refocus(id: string) {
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

/** The chat being asked about before it's deleted. */
const deleting = ref<{ id: string; title: string; text: string; choices?: { value: string; label: string }[] } | null>(null)

function remove(id: string, title: string) {
  const agent = everything.value.find((c) => c.sessionId === id)?.agent
  deleting.value = deleteQuestion(links.value, id, title, agent ? AGENT_LABELS[agent] : undefined)
}

async function confirmDelete(choice: string) {
  const id = deleting.value!.id
  deleting.value = null
  await chat.deleteChat(id, choice === 'delete' ? 'delete' : 'keep')
}

/** The row menu: from its ⋯ button or a right click. */
const menu = ref<{ x: number; y: number; id: string; title: string; anchor: HTMLElement | null } | null>(null)
function openMenu(e: MouseEvent, c: ChatSummary) {
  if (renaming.value === c.sessionId || dragging.value) return
  const anchor = (e.currentTarget as HTMLElement).closest('button')
  if (anchor) {
    if (menu.value?.id === c.sessionId) return void (menu.value = null)
    const box = anchor.getBoundingClientRect()
    menu.value = { x: box.left, y: box.bottom + 2, id: c.sessionId, title: c.title, anchor }
  } else menu.value = { x: e.clientX, y: e.clientY, id: c.sessionId, title: c.title, anchor: null }
}
const menuItems = computed(() => {
  const m = menu.value
  if (!m) return []
  return chatMenu(
    { pinned: pins.value.includes(m.id), running: chat.liveStatus[m.id] === 'running' },
    { pin: () => togglePin(m.id), rename: () => void startRename(m.id, m.title), remove: () => remove(m.id, m.title) },
  )
})

/** The search field is behind a button until it's wanted. */
const searchOpen = ref(false)
const searchInput = ref<HTMLInputElement>()
async function toggleSearch() {
  if (searchOpen.value) return closeSearch()
  searchOpen.value = true
  await nextTick()
  searchInput.value?.focus()
}
function closeSearch() {
  searchOpen.value = false
  filter.value = ''
}

/** What a chat that is running, waiting for you, or finished unseen says in its row. */
const STATUS_TEXT = { running: 'Running…', waiting: 'Needs your answer', unseen: 'Finished' } as const
</script>

<template>
  <nav class="chats" data-tk-part="chat.list" aria-label="Chats">
    <div class="top">
    <div class="scope" role="group" aria-label="Which chats to list">
      <button
        type="button"
        :aria-pressed="!chat.allFolders"
        :title="ws.root ?? 'Chats without a folder'"
        data-testid="this-folder"
        @click="chat.setAllFolders(false)"
      >
        <AppIcon class="scope-icon" :icon="{ path: PANEL_ICONS.files }" :size="15" />
        <span class="scope-text">{{ ws.root ? 'This folder' : 'No folder' }}</span>
      </button>
      <button
        type="button"
        :aria-pressed="chat.allFolders"
        title="Chats from every folder, including ones started in the Claude Code CLI or Claude Desktop's Code tab"
        data-testid="all-folders"
        @click="chat.setAllFolders(true)"
      >
        <AppIcon class="scope-icon" :icon="{ path: UI_ICONS.allFolders }" :size="15" />
        <span class="scope-text">All folders</span>
      </button>
    </div>
      <button v-if="everything.length > 6 || searchOpen" type="button" class="tk-icon-button search-chats" title="Search chats" aria-label="Search chats" :aria-pressed="searchOpen" @click="toggleSearch">
        <AppIcon :icon="{ path: PANEL_ICONS.search }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button new-chat" :title="keys.hint('New chat', 'chat.new')" aria-label="New chat" data-testid="new-chat" @click="emit('new-chat')">
        <AppIcon :icon="{ path: UI_ICONS.plus }" :size="18" />
      </button>
    </div>
    <div v-if="searchOpen" class="filter">
      <input ref="searchInput" v-model="filter" type="text" placeholder="Search chats" aria-label="Search chats" @keydown.escape.prevent.stop="closeSearch" />
      <button type="button" class="tk-icon-button" title="Close search (Esc)" aria-label="Close search" @click="closeSearch">
        <AppIcon :icon="{ path: UI_ICONS.close }" :size="13" />
      </button>
    </div>
    <p v-if="chat.chatsError" class="error" role="alert">{{ chat.chatsError }}</p>
    <div class="list" :class="{ 'is-dragging': dragging }">
      <section
        v-for="group in groups"
        :key="group.label"
        :aria-label="group.label"
        :data-section="group.pinned ? 'pinned' : 'rest'"
        :class="{ 'drop-end': dragging && over?.section === (group.pinned ? 'pinned' : 'rest') && over.id === null, floating: group.pinned && !group.rows.length }"
      >
        <h3 v-if="!(group.pinned && !group.rows.length)">
          {{ group.label }}
          <button v-if="group.manual" type="button" class="by-date" title="Go back to listing chats by day" @click="chatOrder.set([])">Sort by date</button>
        </h3>
        <p v-if="group.pinned && !group.rows.length" class="drop-hint" :class="{ over: over?.section === 'pinned' }">Drop here to pin</p>
        <ul>
          <li
            v-for="{ chat: c, ...row } in group.rows"
            :key="c.sessionId"
            :class="{ 'menu-open': menu?.id === c.sessionId, active: c.sessionId === chat.sessionId, dragged: c.sessionId === dragging, [`drop-${over?.how}`]: dragging && over?.id === c.sessionId && c.sessionId !== dragging }"
            :style="{ '--depth': row.depth }"
            :data-status="chat.liveStatus[c.sessionId]"
            :data-depth="row.depth"
            :aria-current="c.sessionId === chat.sessionId ? 'true' : undefined"
            :data-session="c.sessionId"
            data-tk-part="chat.list.chat"
            @pointerdown="pressRow($event, c.sessionId)"
            @contextmenu.prevent="openMenu($event, c)"
          >
            <template v-for="(carries, i) in row.rails" :key="i"><span v-if="carries" class="tree-rail" :style="{ '--at': i }" aria-hidden="true" /></template>
            <span v-if="row.depth" class="tree-elbow" :style="{ '--at': row.depth - 1 }" aria-hidden="true" />
            <span v-if="row.depth && !row.last" class="tree-rail" :style="{ '--at': row.depth - 1 }" aria-hidden="true" />
            <span v-if="row.nested && row.open" class="tree-stem" :style="{ '--at': row.depth }" aria-hidden="true" />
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
              @keydown.left="indent($event, c.sessionId, -1)"
              @keydown.right="indent($event, c.sessionId, 1)"
            >
              <span class="tk-status-dot" :data-status="statusOf(c.sessionId)" />
              <span class="words">
                <span class="name">{{ c.title }}</span>
                <span class="when">
                  <template v-if="showsFolder(c)"><span class="folder">{{ folderLabel(c) }}</span><span aria-hidden="true">·</span></template>
                  <span v-if="chat.liveStatus[c.sessionId]" class="status" :data-status="chat.liveStatus[c.sessionId]">{{ STATUS_TEXT[chat.liveStatus[c.sessionId]!] }}</span>
                  <span v-else class="ago">{{ timeAgo(c.lastModified) }}</span>
                  <template v-if="c.agent"><span aria-hidden="true">·</span><span>{{ AGENT_LABELS[c.agent] }}</span></template>
                  <template v-if="row.from"><span aria-hidden="true">·</span><span class="from">from {{ row.from }}</span></template>
                </span>
              </span>
            </button>
            <span v-if="renaming !== c.sessionId" class="actions">
              <button type="button" class="tk-icon-button" title="Pin, rename, delete" :aria-label="`Actions for ${c.title}`" aria-haspopup="menu" :aria-expanded="menu?.id === c.sessionId" @click.stop="openMenu($event, c)">
                <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
              </button>
            </span>
            <span v-if="row.hidden.length" class="inside" :title="`${row.hidden.length} inside`">
              <span v-for="n in row.hidden.slice(0, 5)" :key="n.chat.sessionId" class="tk-status-dot small" :data-status="statusOf(n.chat.sessionId)" />
              {{ row.hidden.length }}
            </span>
            <button v-if="row.nested" type="button" class="caret" :class="{ shut: !row.open }" :aria-expanded="row.open" :aria-label="`${row.open ? 'Hide' : 'Show'} the chats inside ${c.title}`" @click="fold(c.sessionId)">
              <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
            </button>
          </li>
        </ul>
      </section>
    </div>
    <p v-if="!everything.length && !chat.chatsError" class="empty">
      {{ chat.allFolders ? 'No chats yet.' : ws.root ? 'No chats in this folder yet.' : 'No chats without a folder yet.' }}
    </p>
    <p v-else-if="!shown.length" class="empty">No chat matches “{{ filter }}”.</p>
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
    <ConfirmDialog v-if="deleting" :title="deleting.title" :text="deleting.text" :choices="deleting.choices" ok-label="Delete" @ok="confirmDelete" @cancel="deleting = null" />
  </nav>
</template>

<style scoped>
.chats { height: 100%; display: flex; flex-direction: column; gap: 8px; padding-top: 4px; font-size: 13px; min-width: 0; container-type: inline-size; }
.top { flex: none; display: flex; align-items: center; gap: 2px; margin: 0 8px; min-width: 0; }
.new-chat { color: var(--tk-accent); }
.scope { flex: 1; min-width: 0; display: flex; gap: 2px; padding: 2px; border-radius: var(--tk-radius); background: var(--tk-surface); }
.scope button { flex: 1; min-width: 0; height: 24px; overflow: hidden; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.scope button[aria-pressed='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.scope-icon { display: none; }
.scope-text { display: block; overflow: hidden; text-overflow: ellipsis; }
.folder { color: var(--tk-text); }
.filter { flex: none; display: flex; align-items: center; margin: 0 8px; padding-right: 2px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.filter:focus-within { border-color: var(--tk-accent); }
.filter input { flex: 1; min-width: 0; padding: 4px 8px; background: none; border: 0; outline: none; }
.filter .tk-icon-button { min-width: 22px; height: 22px; }
.list { flex: 1; overflow: auto; padding-bottom: 4px; }
h3 { display: flex; align-items: center; justify-content: space-between; margin: 0; padding: 6px 12px 2px; font-size: 11px; font-weight: 600; color: var(--tk-text-muted); }
ul { list-style: none; margin: 0; padding: 0; }
li { position: relative; display: flex; align-items: center; padding-left: calc(12px + var(--depth, 0) * var(--indent)); }
ul { --indent: 22px; --dot-y: calc(var(--tk-row-padding) + 9px); --line: var(--tk-tree-width); }
/* The connectors: from a chat's dot down, curving into the dot of each chat under it.
   Drawn over the row's highlight, so a line is never cut by it. */
.tree-rail, .tree-stem, .tree-elbow { position: absolute; z-index: 1; left: calc(17px + var(--at) * var(--indent) - var(--line) / 2); pointer-events: none; }
.tree-rail, .tree-stem { width: var(--line); bottom: 0; background: var(--tk-tree-line); }
.tree-rail { top: 0; }
.tree-stem { top: calc(var(--dot-y) + 5px); }
.tree-elbow { top: 0; width: calc(var(--indent) - 5px + var(--line) / 2); height: calc(var(--dot-y) + var(--line) / 2); border-left: var(--line) solid var(--tk-tree-line); border-bottom: var(--line) solid var(--tk-tree-line); border-bottom-left-radius: 10px; box-sizing: border-box; }
li:hover, li:focus-within { background: var(--tk-surface-2); }
li.active { background: var(--tk-selection); }
.open { flex: 1; min-width: 0; display: flex; align-items: flex-start; gap: 8px; padding: var(--tk-row-padding) 12px var(--tk-row-padding) 0; border: 0; border-radius: 0; background: none; text-align: left; }
.open .tk-status-dot { position: relative; z-index: 2; margin-top: 4px; }
.words { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; }
.inside { flex: none; display: flex; align-items: center; gap: 4px; margin-right: 4px; padding: 1px 7px; border: 1px solid var(--tk-border); border-radius: 999px; color: var(--tk-text-muted); font-size: 11px; }
.caret { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-right: 6px; padding: 0; border: 0; background: none; color: var(--tk-text-muted); }
.caret:hover { color: var(--tk-text); }
.caret.shut { rotate: -90deg; }
.from { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* A chat that is running or wants you is picked out by its status text, not by color alone. */
.status { flex: none; font-weight: 600; }
.status[data-status='running'] { color: var(--tk-status-running); }
.status[data-status='waiting'] { color: var(--tk-status-waiting); }
.status[data-status='unseen'] { color: var(--tk-text); }
.name { line-height: 18px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* One line, so a row keeps its height: a long folder name is cut short, the time isn't. */
.when { display: flex; gap: 4px; max-width: 100%; font-size: 11.5px; color: var(--tk-text-muted); white-space: nowrap; }
.when .folder { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.ago { flex: none; }
/* Row buttons appear on hover or keyboard focus, so long titles get the full width
   otherwise. They take their own room beside the title, never lying over it. */
.actions { flex: none; display: none; padding-right: 4px; }
li:hover .actions, li:focus-within .actions, li.menu-open .actions { display: flex; }
li:hover .open, li:focus-within .open, li.menu-open .open { padding-right: 4px; }
.actions .tk-icon-button { min-width: 24px; height: 24px; border-radius: var(--tk-radius-sm); }
.actions .tk-icon-button:hover:not(:disabled) { background: var(--tk-bg); }
.rename { flex: 1; margin: 3px 8px; padding: 3px 6px; background: var(--tk-bg); border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); outline: none; }
li.dragged { opacity: 0.4; }
.by-date { border: 0; background: none; padding: 0 2px; color: var(--tk-accent); font-size: 11px; cursor: pointer; }
.by-date:hover { text-decoration: underline; }
.list.is-dragging, .list.is-dragging * { cursor: grabbing; user-select: none; }
/* Where a dropped chat will land: a line above that row, or under the last one. */
li.drop-before { box-shadow: inset 0 2px 0 var(--tk-accent); }
li.drop-after { box-shadow: inset 0 -2px 0 var(--tk-accent); }
li.drop-into { box-shadow: inset 0 0 0 2px var(--tk-accent); }
section.drop-end ul { box-shadow: inset 0 -2px 0 var(--tk-accent); }
/* With nothing pinned yet, the place to drop a chat to pin it floats over the top of the list, so nothing moves under the pointer. */
section.floating { position: sticky; top: 0; z-index: 2; height: 0; }
.drop-hint { position: absolute; inset: 2px 8px auto; height: 32px; display: flex; align-items: center; justify-content: center; margin: 0; font-size: 12px; color: var(--tk-text-muted); background: var(--tk-surface); border: 1px dashed var(--tk-border); border-radius: var(--tk-radius-sm); }
.drop-hint.over { color: var(--tk-text); border-color: var(--tk-accent); }
.error, .empty { padding: 8px 12px; color: var(--tk-text-muted); margin: 0; }
.error { color: var(--tk-danger); }
/* Narrow: the folder choice turns into icons on its own line, and nesting takes less room. */
@container (max-width: 179px) {
  .top { flex-wrap: wrap; justify-content: space-between; margin: 0 4px; }
  .scope { flex-basis: 100%; }
  .scope button { display: flex; align-items: center; justify-content: center; }
  .scope-icon { display: block; }
  .scope-text { display: none; }
  ul { --indent: 15px; }
  .inside { gap: 0; padding: 1px 5px; }
  .inside .tk-status-dot { display: none; }
  .caret { width: 18px; margin-right: 2px; }
}
</style>
