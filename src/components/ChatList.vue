<script setup lang="ts">
// Past chats in the current folder (or the chats without a folder), grouped by day, or
// with "All folders" every chat Claude Code has stored: from Tinkr, the CLI and
// Desktop's Code tab alike. Click one to show it and continue it (a chat of another
// folder asks the app to open that folder first); rename or delete it from its row.
import { prefs } from '../app/preferences'
import { AGENT_LABELS } from '@shared/agents'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import type { ChatSummary } from '../agent/types'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { chatOrder, pinnedChats } from '../app/pinnedChats'
import { groupByDay, timeAgo } from '../chat/dates'
import { applyOrder, MAX_ORDER, nudgePin, placePin, unpin } from '../chat/order'
import { chatRef } from '../chat/refs'
import { chatMenu, deleteProjectQuestion, deleteQuestion, projectMenu } from '../chat/rowMenu'
import { slotItems } from '../plugins/menuActions'
import { chatProjects } from '../app/chatProjects'
import { openProjectChat } from '../app/workspace'
import { host } from '../host'
import type { ChatProject } from '../chat/projects'
import { ancestors, buildTrees, foldedStatus, inside, newest, type ChatNode } from '../chat/tree'
import { chatLinks, childOrder, closedChats } from '../app/chatTree'
import { useChat } from '../stores/chat'
import { useWorkspace } from '../stores/workspace'
import { describeRemoval, useWorktrees, type RemovalPlan } from '../stores/worktrees'
import { useNotifications } from '../stores/notifications'
import { recordFor } from '../app/worktreeRecords'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'
import IconButton from './IconButton.vue'
import TreeLines from './TreeLines.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import ContextMenu from './ContextMenu.vue'
import PluginSlot from './PluginSlot.vue'

const chat = useChat()
const ws = useWorkspace()
const worktrees = useWorktrees()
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
const everything = computed(() => {
  const listed = [...chat.chats, ...chat.projectChats.filter((e) => !chat.chats.some((c) => c.sessionId === e.sessionId))]
  return [...chat.liveChats.filter((e) => !listed.some((c) => c.sessionId === e.sessionId)), ...listed]
})
const projects = computed(() => chatProjects.all())
const members = computed(() => chatProjects.members())
const projectOf = (id: string) => (projects.value.some((p) => p.id === members.value[id]) ? members.value[id]! : null)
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
const trees = computed(() => {
  // A chat is only drawn under one of the same project.
  const same = Object.fromEntries(Object.entries(links.value).filter(([child, parent]) => projectOf(child) === projectOf(parent)))
  return buildTrees(shown.value, searching.value ? {} : same, pins.value, childOrder.get())
})
/** Searching lists every match together; otherwise a project's chats are under it. */
const inProject = (id: string) => (searching.value ? null : projectOf(id))
/** Newest first; the chats the user has placed (`chatOrder`) then go in their order, below any they haven't. */
const inOrder = <T extends { sessionId: string; lastModified: number }>(chats: T[]) => applyOrder(chats.sort((a, b) => b.lastModified - a.lastModified), order.value)
const rootChats = computed(() => {
  const roots = trees.value.roots.filter((n) => !inProject(n.chat.sessionId))
  // A tree is listed by whatever in it changed last.
  return inOrder(roots.map((n) => ({ ...n.chat, lastModified: newest(n) })))
})
const restIds = computed(() => rootChats.value.map((c) => c.sessionId))
/** The ordinary chats are in the user's own order (not by day). A project's chats have theirs in the same list. */
const restManual = computed(() => restIds.value.some((id) => order.value.includes(id)))

interface ProjectGroup {
  /** Chats held back by the limit, and whether the limit applies at all (so "Show fewer" can be offered). */
  more: number
  limited: boolean
  project: ChatProject
  /** Its top-level chats, in the order shown. */
  ids: string[]
  rows: Row[]
  open: boolean
  count: number
  says: string
  status: 'waiting' | 'running' | 'idle'
}
/** Projects whose chats are all shown, past the limit in Settings. */
const allShown = ref<string[]>([])
function toggleShown(id: string) {
  allShown.value = allShown.value.includes(id) ? allShown.value.filter((p) => p !== id) : [...allShown.value, id]
}

const projectGroups = computed<ProjectGroup[]>(() => {
  if (searching.value) return []
  return projects.value.map((project) => {
    const nodes = trees.value.roots.filter((n) => projectOf(n.chat.sessionId) === project.id)
    const ordered = inOrder(nodes.map((n) => ({ ...n.chat, lastModified: newest(n) })))
    const byId = new Map(nodes.map((n) => [n.chat.sessionId, n]))
    const all = nodes.flatMap((n) => [n, ...inside(n)])
    const waiting = all.filter((n) => chat.liveStatus[n.chat.sessionId] === 'waiting').length
    const running = all.filter((n) => chat.liveStatus[n.chat.sessionId] === 'running').length
    // Its chats are one level in from the project's row.
    // Past the limit only the open chat and chats that need you stay in view; "Show more" reveals the rest.
    const limit = prefs.projectChats.get()
    const cut = limit > 0 && !allShown.value.includes(project.id)
    const urgent = (n: ChatNode) => [n, ...inside(n)].some((x) => x.chat.sessionId === chat.sessionId || chat.liveStatus[x.chat.sessionId] === 'waiting')
    const visible = cut ? ordered.filter((c, i) => i < limit || urgent(byId.get(c.sessionId)!)) : ordered
    const more = ordered.length - visible.length
    const rows = project.closed ? [] : visible.flatMap((c, i) => rowsOf(byId.get(c.sessionId)!, 1, [], i === visible.length - 1 && !more))
    return {
      project,
      ids: ordered.map((c) => c.sessionId),
      rows,
      open: !project.closed,
      more: project.closed ? 0 : more,
      limited: limit > 0 && ordered.length > limit && !project.closed,
      count: all.length,
      status: waiting ? ('waiting' as const) : running ? ('running' as const) : ('idle' as const),
      says: waiting ? `${waiting} needs you` : running ? `${running} running` : all.length === 1 ? '1 chat' : `${all.length} chats`,
    }
  })
})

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
  const days: { label: string; chats: ChatSummary[]; manual?: boolean }[] = restManual.value
    ? [{ label: 'Chats', chats: rootChats.value, manual: true }]
    : prefs.chatsGroupByDay.get()
      ? groupByDay(rootChats.value)
      : [{ label: 'Chats', chats: rootChats.value }]
  const byId = new Map(trees.value.roots.map((n) => [n.chat.sessionId, n]))
  const listed = days.filter((g) => g.chats.length).map((g) => ({ label: g.label, manual: g.manual, pinned: false, rows: g.chats.flatMap((c) => rowsOf(byId.get(c.sessionId)!)) }))
  // While a chat is dragged the Pinned group is there even if empty, as a place to drop it.
  const pinned = trees.value.pinned.flatMap((n) => rowsOf(n))
  return pinned.length || dragging.value ? [{ label: 'Pinned', manual: false, pinned: true, rows: pinned }, ...listed] : listed
})

/** The list as drawn: pinned, the projects (a list each), then the other chats by day. */
const sections = computed(() => {
  const plain = groups.value.map((g) => ({ ...g, key: g.label, kind: g.pinned ? ('pinned' as const) : ('rest' as const), parts: [{ project: null as ProjectGroup | null, rows: g.rows }] }))
  if (searching.value) return plain
  const own = {
    key: 'tk-projects', label: 'Projects', manual: false, pinned: false, kind: 'projects' as const, rows: [] as Row[],
    parts: projectGroups.value.map((p) => ({ project: p as ProjectGroup | null, rows: p.rows })),
  }
  const at = plain[0]?.pinned ? 1 : 0
  return [...plain.slice(0, at), own, ...plain.slice(at)]
})

const statusOf = (id: string) => chat.liveStatus[id] ?? 'idle'
/** For each folded row, what it says about the chats inside. */
const folded = computed(() =>
  Object.fromEntries(
    [...groups.value, ...projectGroups.value]
      .flatMap((g) => g.rows)
      .filter((r) => r.hidden.length)
      .map((r) => [r.chat.sessionId, foldedStatus(chat.liveStatus[r.chat.sessionId], r.hidden.map((n) => chat.liveStatus[n.chat.sessionId]))]),
  ),
)
function fold(id: string) {
  closedChats.set(closed.value.includes(id) ? closed.value.filter((c) => c !== id) : [...closed.value, id])
}
/** The chats next to `id` under the same parent, as shown. */
function siblings(id: string) {
  const parent = links.value[id]
  const rows = [...groups.value, ...projectGroups.value].flatMap((g) => g.rows)
  const under = rows.find((r) => r.chat.sessionId === parent)
  return under ? rows.filter((r) => links.value[r.chat.sessionId] === parent && !pins.value.includes(r.chat.sessionId)).map((r) => r.chat.sessionId) : []
}
/** The top-level chats listed with `id`, as shown: its project's, or the ordinary ones. */
function rootPeers(id: string): string[] {
  const project = inProject(id)
  return project ? (projectGroups.value.find((g) => g.project.id === project)?.ids ?? []) : restIds.value
}
/** Save `ids` as the order of the list that held `peers`, leaving every other list's order alone. */
function saveOrder(peers: readonly string[], ids: readonly string[]) {
  chatOrder.set([...order.value.filter((c) => !peers.includes(c) && !ids.includes(c)), ...ids].slice(-MAX_ORDER))
}

// Rearranging: drag a row to a place among the pinned ones to pin and order it, or out of
// them to unpin it. Alt+Up and Alt+Down do the same from the keyboard.
// Done with the pointer, not the browser's drag and drop, which the window doesn't give us.
const dragging = ref<string | null>(null)
/** Where a drop would land: before, into or after a row, or (id: null) at the end of a section. */
type Place = { id: string | null; how: 'before' | 'into' | 'after'; section: 'pinned' | 'rest' | 'projects'; project?: string }
const over = ref<Place | null>(null)
/** The press that may become a drag, until the pointer has moved far enough. `project`: a project's row. */
let press: { id: string; x: number; y: number; project?: boolean } | null = null
/** Set when a drag ended over its own row, so the click that follows doesn't open the chat. */
let swallowClick = false
const DRAG_DISTANCE = 5

// Projects are dragged the same way, among themselves.
const draggingProject = ref<string | null>(null)
/** Where the dragged project would go: before this project, or last (null). */
const overProject = ref<{ before: string | null } | null>(null)

function pressRow(e: PointerEvent, id: string) {
  if (e.button !== 0 || renaming.value || (e.target as Element).closest('.actions')) return
  press = { id, x: e.clientX, y: e.clientY }
  listen()
}

function pressProject(e: PointerEvent, id: string) {
  if (e.button !== 0 || renamingProject.value || (e.target as Element).closest('.actions, .caret')) return
  press = { id, x: e.clientX, y: e.clientY, project: true }
  listen()
}

function listen() {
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
  if (!dragging.value && !draggingProject.value) {
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_DISTANCE) return
    if (press.project) draggingProject.value = press.id
    else dragging.value = press.id
  }
  e.preventDefault()
  // Only a new place redraws the list: with many chats, redrawing on every move is slow.
  if (draggingProject.value) {
    const next = projectPlaceAt(e.clientX, e.clientY)
    if (JSON.stringify(next) !== JSON.stringify(overProject.value)) overProject.value = next
  } else {
    const next = placeAt(e.clientX, e.clientY)
    if (JSON.stringify(next) !== JSON.stringify(over.value)) over.value = next
  }
}

/**
 * Where a dragged project would go: before the project whose row is under the pointer, or
 * (over a project's chats) before the next one; `before: null` is last. Null outside Projects.
 */
function projectPlaceAt(x: number, y: number): { before: string | null } | null {
  const target = document.elementFromPoint(x, y)
  if (!target?.closest('section[data-section="projects"]')) return null
  const ids = projects.value.map((p) => p.id)
  const after = (id: string) => ({ before: ids[ids.indexOf(id) + 1] ?? null })
  const row = target.closest<HTMLElement>('li[data-project-row]')
  if (row) {
    const id = row.dataset.projectRow!
    // The lower half of a project with no chats showing under it means after it.
    const bare = !projectGroups.value.find((g) => g.project.id === id)?.rows.length
    const box = row.getBoundingClientRect()
    return bare && y > box.top + box.height / 2 ? after(id) : { before: id }
  }
  const inside = target.closest<HTMLElement>('li[data-project]')?.dataset.project
  return inside ? after(inside) : { before: null }
}

/** What is under the pointer: the top or bottom of a row, its middle, or a whole section. */
function placeAt(x: number, y: number): Place | null {
  const target = document.elementFromPoint(x, y)
  const section = target?.closest<HTMLElement>('section[data-section]')
  if (!section || !target?.closest('.list')) return null
  if (section.dataset.section === 'projects') {
    const onProject = target.closest<HTMLElement>('li[data-project-row]')
    if (onProject) return { id: null, how: 'into', section: 'projects', project: onProject.dataset.projectRow }
    if (!target.closest('li[data-session]')) return null
  }
  const which = section.dataset.section === 'pinned' ? 'pinned' : 'rest'
  const row = target.closest<HTMLElement>('li[data-session]')
  if (!row) return { id: null, how: 'after', section: which }
  const box = row.getBoundingClientRect()
  const at = (y - box.top) / box.height
  return { id: row.dataset.session!, how: at < 0.3 ? 'before' : at > 0.7 ? 'after' : 'into', section: which }
}

/** Put the dragged chat where it was dropped. */
function place(id: string, to: Place) {
  if (to.project) {
    chat.moveToProject(id, to.project)
    pinnedChats.set(unpin(pins.value, id))
    return
  }
  // Dropped among another project's chats, or out of them all, it goes there first.
  if (to.section !== 'pinned' && to.how !== 'into' && to.id !== id) {
    const target = to.id ? projectOf(to.id) : null
    if (target !== projectOf(id)) chat.moveToProject(id, target)
  }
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
  const peers = parent ? siblings(to.id!) : to.id ? rootPeers(to.id) : restIds.value
  const before = to.id === null ? null : to.how === 'before' ? to.id : (peers[peers.indexOf(to.id) + 1] ?? null)
  const wasRoot = !links.value[id]
  const refused = chat.moveChat(id, parent, before)
  if (refused) return void (chat.chatsError = refused)
  pinnedChats.set(unpin(pins.value, id))
  // The first move at the top level (of the ordinary chats, or of a project's) fixes the order
  // they're in now, so only that one chat changes place. Dropping a nested chat at the end just brings it out.
  if (!parent && (to.id !== null || wasRoot)) saveOrder(peers, placePin(peers, id, before, MAX_ORDER))
}

function endDrag() {
  const id = dragging.value
  const target = over.value
  const project = draggingProject.value
  const projectTarget = overProject.value
  const was = press
  cancelDrag()
  if (!(id || project) || !was) return
  // A drag isn't a click: the one that follows the release is ignored.
  swallowClick = true
  setTimeout(() => (swallowClick = false), 0)
  if (project && projectTarget) chatProjects.moveBefore(project, projectTarget.before)
  else if (id && target) place(id, target)
}

function cancelDrag() {
  stopListening()
  dragging.value = null
  over.value = null
  draggingProject.value = null
  overProject.value = null
}

function escapeDrag(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !(dragging.value || draggingProject.value)) return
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
  } else {
    const peers = rootPeers(id)
    saveOrder(peers, nudgePin(peers, id, by))
  }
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
  const busy = (c: string) => chat.liveStatus[c] === 'running'
  const running = busy(id) || Object.keys(links.value).some((c) => ancestors(links.value, c).includes(id) && busy(c))
  deleting.value = deleteQuestion(links.value, id, title, agent ? AGENT_LABELS[agent] : undefined, running)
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
async function pickFolder(id: string, from: string | null) {
  const picked = await host.dialog.open({ directory: true, multiple: false, title: 'Move the chat to a folder', defaultPath: from ?? undefined })
  if (typeof picked === 'string') await chat.moveChatToFolder(id, picked)
}
/** Opens the chat and asks it to hand itself off. */
async function handOff(id: string) {
  if (id !== chat.sessionId) await chat.openChat(id)
  emit('show-chat')
  if (chat.sessionId !== id) return
  const why = await chat.handOff()
  if (why) useNotifications().show({ level: 'info', text: why })
}
const menuItems = computed(() => {
  const m = menu.value
  if (!m) return []
  const found = everything.value.find((c) => c.sessionId === m.id)
  const folder = found?.folder ?? null
  return [
    ...chatMenu(
      { pinned: pins.value.includes(m.id), running: chat.liveStatus[m.id] === 'running', worktree: !!worktreeOf(folder), project: projectOf(m.id), kept: chat.isKept(m.id) },
      {
        pin: () => togglePin(m.id),
        rename: () => void startRename(m.id, m.title),
        reference: () => {
          chat.addRef(chatRef(m.id, m.title, found?.agent ?? 'claude'))
          emit('show-chat')
        },
        remove: () => remove(m.id, m.title),
        handOff: () => void handOff(m.id),
        // Only Claude chats hand off by themselves.
        keep: (found?.agent ?? 'claude') === 'claude' ? () => chat.toggleKept(m.id) : undefined,
        exportZip: () => void chat.exportSavedChat(m.id),
        removeWorktree: () => void askRemoveWorktree(folder!),
        moveToProject: (project) => chat.moveToProject(m.id, project),
        moveToFolder: (found?.agent ?? 'claude') === 'claude' ? () => void pickFolder(m.id, folder) : undefined,
      },
      projects.value,
    ),
    ...slotItems('chat.list.menu', { kind: 'chat', sessionId: m.id, title: m.title, folder, agent: found?.agent ?? 'claude' }),
  ]
})

// Projects: made from the section's +, opened by their name, folded by their caret.
const naming = ref(false)
const newName = ref('')
// In a v-for, so Vue gives an array (as for renameInput and projectInput).
const newInput = ref<HTMLInputElement[]>()
async function startProject() {
  naming.value = true
  newName.value = ''
  await nextTick()
  newInput.value?.[0]?.focus()
}
function finishProject(save: boolean) {
  if (!naming.value) return
  naming.value = false
  const made = save ? chatProjects.create(newName.value) : null
  if (made) openProject(made.id)
}
function openProject(id: string) {
  if (swallowClick) return
  emit('show-chat')
  void openProjectChat(id)
}
const foldProject = (p: ChatProject) => chatProjects.change(p.id, { closed: !p.closed })

// A project's ⋯ and right-click menu: the same as on its overview.
const projectMenuAt = ref<{ x: number; y: number; id: string; anchor: HTMLElement | null } | null>(null)
function openProjectMenu(e: MouseEvent, id: string) {
  if (renamingProject.value === id || dragging.value) return
  const anchor = (e.currentTarget as HTMLElement).closest('button')
  if (anchor) {
    if (projectMenuAt.value?.id === id) return void (projectMenuAt.value = null)
    const box = anchor.getBoundingClientRect()
    projectMenuAt.value = { x: box.left, y: box.bottom + 2, id, anchor }
  } else projectMenuAt.value = { x: e.clientX, y: e.clientY, id, anchor: null }
}
const projectItems = computed(() => {
  const m = projectMenuAt.value
  const project = m && projects.value.find((p) => p.id === m.id)
  if (!project) return []
  return [
    ...projectMenu({
      rename: () => void startProjectRename(project),
      exportZip: () => void chat.exportSavedProject(project.id),
      remove: () => (deletingProject.value = { id: project.id, ...deleteProjectQuestion(project.name) }),
    }),
    ...slotItems('project.menu', { kind: 'project', id: project.id, name: project.name }),
  ]
})

const renamingProject = ref<string | null>(null)
const projectName = ref('')
const projectInput = ref<HTMLInputElement[]>()
async function startProjectRename(project: ChatProject) {
  renamingProject.value = project.id
  projectName.value = project.name
  await nextTick()
  projectInput.value?.[0]?.select()
}
function finishProjectRename(save: boolean) {
  const id = renamingProject.value
  renamingProject.value = null
  if (save && id && projectName.value.trim()) chatProjects.change(id, { name: projectName.value.trim() })
}

const deletingProject = ref<{ id: string; title: string; text: string } | null>(null)
async function confirmDeleteProject() {
  const { id } = deletingProject.value!
  deletingProject.value = null
  const showing = chat.currentProject === id && !chat.sessionId
  try {
    await chatProjects.delete(id)
  } catch (e) {
    useNotifications().show({ level: 'error', text: `Couldn't delete the project: ${e instanceof Error ? e.message : String(e)}` })
    return
  }
  if (showing) chat.newChat()
}

// Worktrees Tinkr made for chats: marked with ⑂, and removable from the menu after every
// check in stores/worktrees.ts, with the ignored files that would go named in the question.
const worktreeOf = (folder: string | null) => recordFor(folder)
const worktreeTip = (folder: string | null) => {
  const r = worktreeOf(folder)
  return r ? `In a worktree of ${baseName(r.source)}: ${r.path}, branch ${r.branch}` : ''
}
const removing = ref<{ plan: RemovalPlan; title: string; text: string; items: string[] } | null>(null)
async function askRemoveWorktree(folder: string) {
  chat.chatsError = ''
  try {
    const plan = await worktrees.planRemoval(folder)
    removing.value = { plan, ...describeRemoval(plan) }
  } catch (e) {
    chat.chatsError = `Not removed: ${e instanceof Error ? e.message : String(e)}`
  }
}
async function confirmRemoveWorktree() {
  const plan = removing.value!.plan
  removing.value = null
  try {
    useNotifications().show({ level: 'info', text: await worktrees.remove(plan) })
  } catch (e) {
    chat.chatsError = `Not removed: ${e instanceof Error ? e.message : String(e)}`
  }
}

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
  <nav class="chats" :class="{ 'two-line': prefs.chatsTwoLineTitles.get() }" data-tk-part="chat.list" aria-label="Chats">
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
      <IconButton v-if="everything.length > 6 || searchOpen" class="search-chats" :icon="{ path: PANEL_ICONS.search }" :size="16" label="Search chats" show-label="always" :pressed="searchOpen" @click="toggleSearch" />
      <IconButton class="new-chat" :icon="{ path: UI_ICONS.plus }" label="New chat" command="chat.new" show-label="always" data-testid="new-chat" @click="emit('new-chat')" />
    </div>
    <div v-if="searchOpen" class="filter">
      <input ref="searchInput" v-model="filter" type="text" placeholder="Search chats" aria-label="Search chats" @keydown.escape.prevent.stop="closeSearch" />
      <IconButton :icon="{ path: UI_ICONS.close }" :size="13" label="Close search" title="Close search (Esc)" @click="closeSearch" />
    </div>
    <p v-if="chat.chatsError" class="error" role="alert">{{ chat.chatsError }}</p>
    <div class="list" :class="{ 'is-dragging': dragging || draggingProject }">
      <section
        v-for="group in sections"
        :key="group.key"
        :aria-label="group.label"
        :data-section="group.kind"
        :class="{
          'drop-end': (dragging && over?.section === group.kind && over.id === null && !over.project) || (group.kind === 'projects' && overProject?.before === null),
          floating: group.pinned && !group.rows.length,
        }"
      >
        <h3 v-if="group.kind === 'projects'">
          Projects
          <IconButton class="add-project" :icon="{ path: UI_ICONS.plus }" :size="14" label="New project" show-label="always" data-testid="new-project" @click="startProject" />
        </h3>
        <h3 v-else-if="!(group.pinned && !group.rows.length)">
          {{ group.label }}
          <button v-if="group.manual" type="button" class="by-date" title="Go back to listing chats by day" @click="saveOrder(restIds, [])">Sort by date</button>
        </h3>
        <p v-if="group.pinned && !group.rows.length" class="drop-hint" :class="{ over: over?.section === 'pinned' }">Drop here to pin</p>
        <input
          v-if="group.kind === 'projects' && naming"
          ref="newInput"
          v-model="newName"
          class="rename new-name"
          placeholder="Project name"
          aria-label="Project name"
          maxlength="60"
          @keydown.enter.prevent="finishProject(true)"
          @keydown.escape.prevent="finishProject(false)"
          @blur="finishProject(true)"
        />
        <ul v-for="part in group.parts" :key="part.project?.project.id ?? 'chats'">
          <li
            v-if="part.project"
            class="project"
            :class="{
              'menu-open': projectMenuAt?.id === part.project.project.id,
              active: chat.currentProject === part.project.project.id && !chat.sessionId,
              'drop-into': dragging && over?.project === part.project.project.id,
              dragged: draggingProject === part.project.project.id,
              'drop-before': overProject?.before === part.project.project.id && draggingProject !== part.project.project.id,
            }"
            :style="{ '--depth': 0 }"
            :data-project-row="part.project.project.id"
            data-tk-part="chat.list.project"
            :data-status="part.project.status"
            @pointerdown="pressProject($event, part.project.project.id)"
            @contextmenu.prevent="openProjectMenu($event, part.project.project.id)"
          >
            <TreeLines :depth="0" :last="true" :rails="[]" :nested="part.project.count > 0" :open="part.project.open" />
            <input
              v-if="renamingProject === part.project.project.id"
              ref="projectInput"
              v-model="projectName"
              class="rename"
              aria-label="Project name"
              maxlength="60"
              @keydown.enter.prevent="finishProjectRename(true)"
              @keydown.escape.prevent="finishProjectRename(false)"
              @blur="finishProjectRename(true)"
            />
            <button v-else type="button" class="open" :title="part.project.project.name" @click="openProject(part.project.project.id)">
              <span class="project-mark" aria-hidden="true" />
              <span class="words">
                <span class="name">{{ part.project.project.name }}</span>
                <span class="when"><span :class="{ status: part.project.status !== 'idle' }" :data-status="part.project.status">{{ part.project.says }}</span></span>
              </span>
            </button>
            <span v-if="renamingProject !== part.project.project.id" class="actions">
              <button type="button" class="tk-icon-button" title="Rename, export, delete" :aria-label="`Actions for the project ${part.project.project.name}`" aria-haspopup="menu" :aria-expanded="projectMenuAt?.id === part.project.project.id" @click.stop="openProjectMenu($event, part.project.project.id)">
                <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
              </button>
            </span>
            <button v-if="part.project.count" type="button" class="caret" :class="{ shut: !part.project.open }" :aria-expanded="part.project.open" :aria-label="`${part.project.open ? 'Hide' : 'Show'} the chats of ${part.project.project.name}`" @click="foldProject(part.project.project)">
              <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
            </button>
          </li>
          <li
            v-for="{ chat: c, ...row } in part.rows"
            :key="c.sessionId"
            :class="{ 'menu-open': menu?.id === c.sessionId, active: c.sessionId === chat.sessionId, dragged: c.sessionId === dragging, [`drop-${over?.how}`]: dragging && over?.id === c.sessionId && c.sessionId !== dragging }"
            :style="{ '--depth': row.depth }"
            :data-status="chat.liveStatus[c.sessionId]"
            :data-depth="row.depth - (group.kind === 'projects' ? 1 : 0)"
            :data-project="projectOf(c.sessionId) ?? undefined"
            :aria-current="c.sessionId === chat.sessionId ? 'true' : undefined"
            :data-session="c.sessionId"
            data-tk-part="chat.list.chat"
            @pointerdown="pressRow($event, c.sessionId)"
            @contextmenu.prevent="openMenu($event, c)"
          >
            <TreeLines :depth="row.depth" :last="row.last" :rails="row.rails" :nested="row.nested" :open="row.open" />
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
              <span class="tk-status-dot" :data-status="statusOf(c.sessionId)" data-tk-part="chat.list.chat.status" />
              <span class="words">
                <span class="name">{{ c.title }}</span>
                <span class="when">
                  <span v-if="worktreeOf(c.folder)" class="worktree" :title="worktreeTip(c.folder)" aria-label="In a worktree" data-tk-part="chat.list.worktree">⑂</span>
                  <template v-if="showsFolder(c)"><span class="folder">{{ folderLabel(c) }}</span><span aria-hidden="true">·</span></template>
                  <span v-if="folded[c.sessionId]?.says" class="status" :data-status="folded[c.sessionId]!.status">{{ folded[c.sessionId]!.says }}</span>
                  <span v-else-if="chat.liveStatus[c.sessionId]" class="status" :data-status="chat.liveStatus[c.sessionId]">{{ STATUS_TEXT[chat.liveStatus[c.sessionId]!] }}</span>
                  <span v-else-if="prefs.chatsShowTime.get()" class="ago">{{ timeAgo(c.lastModified) }}</span>
                  <template v-if="c.agent && prefs.chatsShowAgent.get()"><span aria-hidden="true">·</span><span>{{ AGENT_LABELS[c.agent] }}</span></template>
                  <template v-if="row.from"><span aria-hidden="true">·</span><span class="from">from {{ row.from }}</span></template>
                </span>
              </span>
            </button>
            <span v-if="renaming !== c.sessionId" class="actions">
              <button type="button" class="tk-icon-button" title="Pin, rename, export, delete" :aria-label="`Actions for ${c.title}`" aria-haspopup="menu" :aria-expanded="menu?.id === c.sessionId" @click.stop="openMenu($event, c)">
                <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
              </button>
            </span>
            <span v-if="row.hidden.length" class="inside" data-tk-part="chat.list.inside" :data-status="folded[c.sessionId]?.status" :title="`${row.hidden.length} inside: ${folded[c.sessionId]?.breakdown}`">
              <span v-for="n in row.hidden.slice(0, 5)" :key="n.chat.sessionId" class="tk-status-dot small" :data-status="statusOf(n.chat.sessionId)" />
              {{ row.hidden.length }}
            </span>
            <button v-if="row.nested" type="button" class="caret" :class="{ shut: !row.open }" :aria-expanded="row.open" :aria-label="`${row.open ? 'Hide' : 'Show'} the chats inside ${c.title}`" @click="fold(c.sessionId)">
              <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
            </button>
          </li>
          <li v-if="part.project && part.project.limited" class="more" :style="{ '--depth': 1 }" data-tk-part="chat.list.more">
            <button type="button" :aria-expanded="!part.project.more" @click="toggleShown(part.project.project.id)">
              {{ part.project.more ? `Show ${part.project.more} more…` : 'Show fewer' }}
            </button>
          </li>
        </ul>
      </section>
    </div>
    <p v-if="!everything.length && !projects.length && !chat.chatsError" class="empty">
      {{ chat.allFolders ? 'No chats yet.' : ws.root ? 'No chats in this folder yet.' : 'No chats without a folder yet.' }}
    </p>
    <p v-else-if="searching && !shown.length" class="empty">No chat matches “{{ filter }}”.</p>
    <PluginSlot name="chat.list.bottom" />
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
    <ConfirmDialog v-if="deleting" :title="deleting.title" :text="deleting.text" :choices="deleting.choices" ok-label="Delete" @ok="confirmDelete" @cancel="deleting = null" />
    <ContextMenu v-if="projectMenuAt" :x="projectMenuAt.x" :y="projectMenuAt.y" :anchor="projectMenuAt.anchor" :items="projectItems" @close="projectMenuAt = null" />
    <ConfirmDialog v-if="deletingProject" :title="deletingProject.title" :text="deletingProject.text" ok-label="Delete" @ok="confirmDeleteProject" @cancel="deletingProject = null" />
    <ConfirmDialog v-if="removing" :title="removing.title" :text="removing.text" :items="removing.items" ok-label="Remove" @ok="confirmRemoveWorktree" @cancel="removing = null" />
  </nav>
</template>

<style scoped>
.chats { height: 100%; display: flex; flex-direction: column; gap: 8px; padding-top: 4px; font-size: calc(13px * var(--tk-text-scale)); min-width: 0; container-type: inline-size; }
.top { flex: none; display: flex; align-items: center; gap: 2px; margin: 0 8px; min-width: 0; }
.new-chat { color: var(--tk-accent); }
.scope { flex: 1; min-width: 0; display: flex; gap: 2px; padding: 2px; border-radius: var(--tk-radius); background: var(--tk-surface); }
.scope button { flex: 1; min-width: 0; height: 24px; overflow: hidden; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; }
.scope button[aria-pressed='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.scope-icon { display: none; }
.scope-text { display: block; overflow: hidden; text-overflow: ellipsis; }
.folder { color: var(--tk-text); }
.worktree { flex: none; color: var(--tk-accent); }
.filter { flex: none; display: flex; align-items: center; margin: 0 8px; padding-right: 2px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.filter:focus-within { border-color: var(--tk-accent); }
.filter input { flex: 1; min-width: 0; padding: 4px 8px; background: none; border: 0; outline: none; }
.filter .tk-icon-button { min-width: 22px; height: 22px; }
.list { flex: 1; overflow: auto; padding-bottom: 4px; }
h3 { display: flex; align-items: center; justify-content: space-between; margin: 0; padding: 6px 12px 2px; font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; color: var(--tk-text-muted); }
ul { list-style: none; margin: 0; padding: 0; }
li { position: relative; display: flex; align-items: center; padding-left: calc(12px + var(--depth, 0) * var(--indent)); }
ul { --indent: 22px; --dot-y: 50%; --line: var(--tk-tree-width); }
li:hover, li:focus-within { background: var(--tk-surface-2); }
li.active { background: var(--tk-selection); }
.open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: var(--tk-row-padding) 12px var(--tk-row-padding) 0; border: 0; border-radius: 0; background: none; text-align: left; }
.open .tk-status-dot { position: relative; z-index: 2; }
.words { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; }
.inside { flex: none; display: flex; align-items: center; gap: 4px; margin-right: 4px; padding: 1px 7px; border: 1px solid var(--tk-border); border-radius: min(999px, var(--tk-radius-control)); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.inside[data-status='waiting'] { border-color: var(--tk-status-waiting); color: var(--tk-status-waiting); font-weight: 600; }
.inside[data-status='running'] { border-color: var(--tk-status-running); color: var(--tk-status-running); font-weight: 600; }
.inside[data-status='unseen'] { border-color: var(--tk-status-unseen); color: var(--tk-status-unseen); }
.caret { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-right: 6px; padding: 0; border: 0; background: none; color: var(--tk-text-muted); }
.caret:hover { color: var(--tk-text); }
.caret.shut { rotate: -90deg; }
.more button { margin: 2px 0 4px 22px; padding: 2px 6px; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.more button:hover { color: var(--tk-text); }
/* A project's mark sits where a chat's status dot does, so the tree lines meet it. */
.project-mark { flex: none; position: relative; z-index: 2; width: 10px; height: 10px; border-radius: min(3px, var(--tk-radius-sm)); background: var(--tk-accent); }
.project .name { font-weight: 600; }
.status[data-status='idle'] { font-weight: inherit; }
.add-project { min-width: 22px; height: 18px; }
.rename.new-name { display: block; width: calc(100% - 16px); box-sizing: border-box; }
.from { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* A chat that is running or wants you is picked out by its status text, not by color alone. */
.status { flex: none; font-weight: 600; }
.status[data-status='running'] { color: var(--tk-status-running); }
.status[data-status='waiting'] { color: var(--tk-status-waiting); }
.status[data-status='unseen'] { color: var(--tk-text); }
.name { line-height: calc(18px * var(--tk-text-scale)); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* One line, so a row keeps its height: a long folder name is cut short, the time isn't. */
.when { display: flex; gap: 4px; max-width: 100%; font-size: calc(11.5px * var(--tk-text-scale)); color: var(--tk-text-muted); white-space: nowrap; }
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
.by-date { border: 0; background: none; padding: 0 2px; color: var(--tk-accent); font-size: calc(11px * var(--tk-text-scale)); cursor: pointer; }
.by-date:hover { text-decoration: underline; }
.list.is-dragging, .list.is-dragging * { cursor: grabbing; user-select: none; }
/* Where a dropped chat will land: a line above that row, or under the last one. */
li.drop-before { box-shadow: inset 0 2px 0 var(--tk-accent); }
li.drop-after { box-shadow: inset 0 -2px 0 var(--tk-accent); }
li.drop-into { box-shadow: inset 0 0 0 2px var(--tk-accent); }
section.drop-end ul { box-shadow: inset 0 -2px 0 var(--tk-accent); }
/* With nothing pinned yet, the place to drop a chat to pin it floats over the top of the list, so nothing moves under the pointer. */
section.floating { position: sticky; top: 0; z-index: 2; height: 0; }
.drop-hint { position: absolute; inset: 2px 8px auto; height: 32px; display: flex; align-items: center; justify-content: center; margin: 0; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); background: var(--tk-surface); border: 1px dashed var(--tk-border); border-radius: var(--tk-radius-sm); }
.drop-hint.over { color: var(--tk-text); border-color: var(--tk-accent); }
.error, .empty { padding: 8px 12px; color: var(--tk-text-muted); margin: 0; }
.error { color: var(--tk-danger); }
/* Narrow: the folder choice turns into icons, titles may take two lines, and the count and
   nesting take less room. */
@container (max-width: 229px) {
  .top { margin: 0 6px; }
  .scope button { display: flex; align-items: center; justify-content: center; }
  .scope-icon { display: block; }
  .scope-text { display: none; }
  .top .tk-icon-button { min-width: 26px; }
  /* The dot's middle: row padding (10px) plus half the dot (5px), so the tree lines leave from its centre. */
  ul { --indent: 15px; --tree-x: 15px; }
  h3 { padding-inline: 10px; }
  li { padding-left: calc(10px + var(--depth, 0) * var(--indent)); }
  .open { padding-right: 6px; }
  .two-line .name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; white-space: normal; overflow-wrap: anywhere; }
  .inside { gap: 0; margin-right: 2px; padding: 1px 6px; }
  .inside .tk-status-dot { display: none; }
  .caret { width: 18px; margin-right: 2px; }
}
/* Too narrow for one row: the folder choice takes its own. */
@container (max-width: 129px) {
  .top { flex-wrap: wrap; justify-content: space-between; }
  .scope { flex-basis: 100%; }
}
</style>
