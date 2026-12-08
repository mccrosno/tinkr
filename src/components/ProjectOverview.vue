<script setup lang="ts">
// A chat project's overview: what an empty chat in the project shows, above the ordinary
// message box, so a message sent here starts a chat in it.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { chatProjects } from '../app/chatProjects'
import { bytesOf, loadGallery, type GalleryItem } from '../app/projectGallery'
import { mountPage } from '../app/pageView'
import { timeAgo } from '../chat/dates'
import { openFolder } from '../app/workspace'
import { UI_ICONS } from '../builtins/icons'
import { slotItems } from '../plugins/menuActions'
import { useChat } from '../stores/chat'
import { useMemory, type MemoryEntry } from '../stores/memory'
import { useNotifications } from '../stores/notifications'
import { useProjectSections, type ProjectSectionEntry } from '../stores/projectSections'
import { imageItem, useViewer } from '../stores/viewer'
import { useWorkspace } from '../stores/workspace'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'

const props = defineProps<{ id: string }>()
const chat = useChat()
const ws = useWorkspace()
const sections = useProjectSections()
const project = computed(() => chatProjects.get(props.id))

const fail = (what: string, e: unknown) => useNotifications().show({ level: 'error', text: `${what}: ${e instanceof Error ? e.message : String(e)}` })

// The project's chats, newest first.
const members = computed(() => {
  const map = chatProjects.members()
  return Object.keys(map).filter((c) => map[c] === props.id)
})
const listed = computed(() => [...chat.liveChats, ...chat.chats, ...chat.projectChats])
const chatOf = (id: string) => listed.value.find((c) => c.sessionId === id)
const newestFirst = computed(() => [...members.value].sort((a, b) => (chatOf(b)?.lastModified ?? 0) - (chatOf(a)?.lastModified ?? 0)))
// Every chat of the project: the ones running or waiting first, then the newest.
const allChats = ref(false)
const chats = computed(() =>
  newestFirst.value
    .flatMap((id) => {
      const found = chatOf(id)
      return found ? [{ id, title: found.title, status: chat.liveStatus[id], when: found.lastModified }] : []
    })
    .sort((a, b) => Number(!!b.status) - Number(!!a.status)),
)
const SAYS = { running: 'Running…', waiting: 'Needs your answer', unseen: 'Finished' } as const

async function openChat(id: string) {
  const folder = chatOf(id)?.folder ?? null
  if (!chat.isHere(folder)) return (await import('../app/workspace')).openChatIn(folder, id)
  await chat.openChat(id)
}

// Name and ⋯.
const renaming = ref(false)
const name = ref('')
const nameInput = ref<HTMLInputElement>()
async function startRename() {
  renaming.value = true
  name.value = project.value!.name
  await nextTick()
  nameInput.value?.select()
}
function finishRename(save: boolean) {
  if (renaming.value && save && name.value.trim()) chatProjects.change(props.id, { name: name.value.trim() })
  renaming.value = false
}
const deleting = ref(false)
async function remove() {
  deleting.value = false
  try {
    await chatProjects.delete(props.id)
  } catch (e) {
    return fail("Couldn't delete the project", e)
  }
  chat.newChat()
}

const menu = ref<{ x: number; y: number; items: MenuItem[]; anchor: HTMLElement | null } | null>(null)
function openMenu(e: MouseEvent, items: MenuItem[]) {
  if (menu.value) return void (menu.value = null)
  const anchor = (e.currentTarget as HTMLElement).closest('button')
  const box = anchor?.getBoundingClientRect()
  menu.value = box ? { x: box.right - 200, y: box.bottom + 4, items, anchor: anchor! } : { x: e.clientX, y: e.clientY, items, anchor: null }
}
const projectMenu = (e: MouseEvent) =>
  openMenu(e, [
    { label: 'Rename', action: 'rename', run: () => void startRename() },
    { label: 'Delete project…', action: 'delete', danger: true, run: () => (deleting.value = true) },
    ...slotItems('project.menu', { kind: 'project', id: props.id, name: project.value!.name }),
  ])

// About: only ever written here.
const editing = ref(false)
const about = ref('')
const aboutInput = ref<HTMLTextAreaElement>()
async function editAbout() {
  editing.value = true
  about.value = project.value!.about
  await nextTick()
  aboutInput.value?.focus()
}
function saveAbout() {
  chatProjects.change(props.id, { about: about.value.trim() })
  editing.value = false
}

// Gallery.
const FIRST = 8
const ALL = 80
const most = ref(FIRST)
const items = ref<GalleryItem[]>([])
const more = ref(false)
let loads = 0
watch(
  // Reloaded when the chats, their last activity or the added files change.
  () => [props.id, most.value, project.value?.files.join('\n'), newestFirst.value.map((c) => `${c}:${chatOf(c)?.lastModified}`).join()],
  async () => {
    if (!project.value) return
    const mine = ++loads
    const found = await loadGallery(project.value, newestFirst.value, most.value)
    if (mine !== loads) return
    items.value = found.items
    more.value = found.more
  },
  { immediate: true },
)
watch(
  () => props.id,
  () => {
    most.value = FIRST
    items.value = []
    editing.value = renaming.value = deleting.value = allNotes.value = allChats.value = false
    openNote.value = forgetting.value = null
    notes.value = []
    menu.value = null
  },
)

const GLYPHS = { image: '▦', html: '</>', audio: '♪', video: '▶', file: '≡' } as const
const srcOf = (item: GalleryItem) => (item.artifact?.kind === 'image' ? `data:${item.artifact.mediaType};base64,${item.artifact.data}` : '')

function openItem(item: GalleryItem) {
  const a = item.artifact
  if (a?.kind === 'image') return useViewer().open(imageItem({ src: srcOf(item), title: item.title }, 'tinkr'))
  if (a?.kind === 'html') {
    return useViewer().open({ title: item.title, owner: 'tinkr', size: 'fill', mount: (el) => mountPage(el, a.html, item.title, () => useViewer().close('tinkr')) })
  }
  // A sound or video plays in its chat.
  if (item.chat) void openChat(item.chat)
}

async function keep(item: GalleryItem) {
  const a = item.artifact
  if (!a) return
  try {
    const ext = a.kind === 'html' ? 'html' : (a.mediaType.split('/')[1] ?? 'bin').replace(/[^a-z0-9]/gi, '')
    const bytes = a.kind === 'html' ? new TextEncoder().encode(a.html) : bytesOf(a.data)
    await chatProjects.addFile(props.id, `${item.title.slice(0, 60)}.${ext}`, bytes)
  } catch (e) {
    fail("Couldn't keep it in the project", e)
  }
}

function itemMenu(e: MouseEvent, item: GalleryItem) {
  openMenu(e, [
    ...(item.chat ? [{ label: 'Go to the chat', action: 'chat', run: () => void openChat(item.chat!) }] : []),
    ...(item.chat && item.artifact ? [{ label: 'Keep in project', title: 'Save a copy that stays if the chat is deleted', action: 'keep', run: () => void keep(item) }] : []),
    ...(item.file ? [{ label: 'Remove from project', action: 'removeFile', danger: true, run: () => void chatProjects.removeFile(props.id, item.file!) }] : []),
  ])
}

const picker = ref<HTMLInputElement>()
async function addFiles(e: Event) {
  const input = e.target as HTMLInputElement
  for (const file of Array.from(input.files ?? [])) {
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('it is larger than 20 MB')
      await chatProjects.addFile(props.id, file.name, new Uint8Array(await file.arrayBuffer()))
    } catch (error) {
      fail(`Couldn't add ${file.name}`, error)
    }
  }
  input.value = ''
}

// Memory the project's chats saved. Read again when one of them is active.
const memory = useMemory()
const notes = ref<MemoryEntry[]>([])
const openNote = ref<string | null>(null)
const allNotes = ref(false)
const forgetting = ref<MemoryEntry | null>(null)
async function loadNotes() {
  const id = props.id
  const found = await memory.listChatProjectMemories(id).catch(() => [])
  if (id === props.id) notes.value = found
}
watch(
  () => [props.id, newestFirst.value.map((c) => `${c}:${chatOf(c)?.lastModified}:${chat.liveStatus[c]}`).join()],
  () => void loadNotes(),
  { immediate: true },
)
async function forget() {
  const note = forgetting.value!
  forgetting.value = null
  try {
    await memory.deleteChatProjectMemory(props.id, note.id)
  } catch (e) {
    fail("Couldn't delete it", e)
  }
  await loadNotes()
}

// Folders.
async function addFolder() {
  const id = props.id
  const picked = await openDialog({ directory: true, multiple: false, title: 'Add a folder to the project', defaultPath: ws.root ?? undefined })
  if (typeof picked === 'string') chatProjects.addFolder(id, picked)
}
async function openIn(folder: string) {
  const id = props.id
  if (!chat.isHere(folder)) await openFolder(folder, { showFiles: false })
  chat.openProject(id)
}

// Plugins' sections.
const mounted = new Map<string, () => void>()
function unmount(key: string) {
  mounted.get(key)?.()
  mounted.delete(key)
}
function place(entry: ProjectSectionEntry, el: unknown) {
  const key = `${props.id}/${entry.key}`
  if (!(el instanceof HTMLElement) || mounted.has(key) || !project.value) return
  mounted.set(key, entry.mount(el, { id: project.value.id, name: project.value.name }))
}
watch(
  () => [props.id, sections.entries] as const,
  () => {
    const wanted = new Set(sections.entries.map((s) => `${props.id}/${s.key}`))
    for (const key of [...mounted.keys()]) if (!wanted.has(key)) unmount(key)
  },
)
onBeforeUnmount(() => [...mounted.keys()].forEach(unmount))
</script>

<template>
  <div v-if="project" class="overview" data-tk-part="project">
    <header data-tk-part="project.header">
      <input
        v-if="renaming"
        ref="nameInput"
        v-model="name"
        class="name-input"
        maxlength="60"
        aria-label="Project name"
        @keydown.enter.prevent="finishRename(true)"
        @keydown.escape.prevent="finishRename(false)"
        @blur="finishRename(true)"
      />
      <h1 v-else>{{ project.name }}</h1>
      <button type="button" class="tk-icon-button" title="Rename, delete" aria-label="Project actions" aria-haspopup="menu" @click="projectMenu">
        <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
      </button>
    </header>

    <section data-tk-part="project.section" data-section="about">
      <h2>About <button v-if="!editing" type="button" class="link" data-testid="edit-about" @click="editAbout">Edit</button></h2>
      <template v-if="editing">
        <textarea ref="aboutInput" v-model="about" rows="5" maxlength="4000" aria-label="About this project" @keydown.escape.prevent="editing = false" />
        <div class="foot">
          <button type="button" class="tk-button" @click="editing = false">Cancel</button>
          <button type="button" class="tk-button" @click="saveAbout">Save</button>
        </div>
      </template>
      <p v-else-if="project.about" class="about">{{ project.about }}</p>
      <p v-else class="hint">Say what this project is. Every chat in it is told.</p>
    </section>

    <section data-tk-part="project.section" data-section="chats">
      <h2>Chats <button v-if="chats.length > 6" type="button" class="link" @click="allChats = !allChats">{{ allChats ? 'See less' : `See all ${chats.length}` }}</button></h2>
      <button v-for="c in allChats ? chats : chats.slice(0, 6)" :key="c.id" type="button" class="row" :title="c.title" @click="openChat(c.id)">
        <span class="tk-status-dot" :data-status="c.status ?? 'idle'" />
        <span class="text">{{ c.title }}</span>
        <small>{{ c.status ? SAYS[c.status] : timeAgo(c.when) }}</small>
      </button>
      <p v-if="!chats.length" class="hint">No chats yet. Start one below, or drag one onto the project in the list.</p>
    </section>

    <section data-tk-part="project.section" data-section="gallery">
      <h2>
        Gallery
        <span class="links">
          <button type="button" class="link" @click="picker?.click()">Add file</button>
          <button v-if="more && most === FIRST" type="button" class="link" @click="most = ALL">See more</button>
          <button v-else-if="most !== FIRST" type="button" class="link" @click="most = FIRST">See less</button>
        </span>
      </h2>
      <input ref="picker" type="file" multiple hidden @change="addFiles" />
      <div v-if="items.length" class="gallery">
        <figure v-for="item in items" :key="item.key" data-tk-part="project.gallery.item" :data-tk-kind="item.kind" @contextmenu.prevent="itemMenu($event, item)">
          <button type="button" class="thumb" :title="item.title" @click="openItem(item)">
            <img v-if="srcOf(item)" :src="srcOf(item)" :alt="item.title" loading="lazy" />
            <span v-else aria-hidden="true">{{ GLYPHS[item.kind] }}</span>
          </button>
          <figcaption>
            <span class="text">{{ item.title }}</span>
            <button type="button" class="tk-icon-button" :aria-label="`Actions for ${item.title}`" aria-haspopup="menu" @click="itemMenu($event, item)">
              <AppIcon :icon="{ path: UI_ICONS.more }" :size="13" />
            </button>
          </figcaption>
        </figure>
      </div>
      <p v-else class="hint">Pictures and pages shown in this project's chats appear here.</p>
    </section>

    <section data-tk-part="project.section" data-section="memory">
      <h2>Project memory <button v-if="notes.length > 5" type="button" class="link" @click="allNotes = !allNotes">{{ allNotes ? 'See less' : `See all ${notes.length}` }}</button></h2>
      <template v-for="note in allNotes ? notes : notes.slice(0, 5)" :key="note.id">
        <div class="line">
          <button type="button" class="row" :aria-expanded="openNote === note.id" :title="note.description" @click="openNote = openNote === note.id ? null : note.id">
            <span class="text">{{ note.title }}</span>
            <small>{{ timeAgo(Date.parse(note.updated) || 0) }}</small>
          </button>
          <button type="button" class="tk-icon-button" title="Delete this note" :aria-label="`Delete ${note.title}`" @click="forgetting = note">
            <AppIcon :icon="{ path: UI_ICONS.close }" :size="12" />
          </button>
        </div>
        <p v-if="openNote === note.id" class="about note">{{ note.body }}</p>
      </template>
      <p v-if="!notes.length" class="hint">Notes the chats save for each other appear here.</p>
    </section>

    <section data-tk-part="project.section" data-section="folders">
      <h2>Folders <button type="button" class="link" title="New chats in an added folder will join this project" @click="addFolder">Add folder</button></h2>
      <div v-for="folder in project.folders" :key="folder" class="line">
        <button type="button" class="row" :title="`${folder}\nStart a chat here`" @click="openIn(folder)">
          <span class="text">{{ baseName(folder) }}</span>
          <small class="text">{{ folder }}</small>
        </button>
        <button type="button" class="tk-icon-button" title="Remove from the project" :aria-label="`Remove ${baseName(folder)}`" @click="chatProjects.removeFolder(id, folder)">
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="12" />
        </button>
      </div>
      <p v-if="!project.folders.length" class="hint">New chats in an added folder join the project.</p>
    </section>

    <section v-for="s in sections.entries" :key="`${id}/${s.key}`" data-tk-part="project.section" :data-section="s.key">
      <h2>{{ s.section.title }}</h2>
      <div :ref="(el) => place(s, el)" />
    </section>

    <ConfirmDialog v-if="forgetting" :title="`Delete “${forgetting.title}”?`" text="The project's chats will no longer have it." ok-label="Delete" @ok="forget" @cancel="forgetting = null" />
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menu.items" @close="menu = null" />
    <ConfirmDialog v-if="deleting" :title="`Delete the project “${project.name}”?`" text="Its memories and added files (including kept pictures) are deleted for good. Its chats are kept and go back to the ordinary list, and your folders aren't touched." ok-label="Delete" @ok="remove" @cancel="deleting = false" />
  </div>
</template>

<style scoped>
.overview { display: flex; flex-direction: column; gap: 18px; min-width: 0; font-size: 13px; }
header { display: flex; align-items: center; gap: 8px; padding-bottom: 6px; border-bottom: 1px solid var(--tk-border); }
h1 { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 17px; font-weight: 600; }
.name-input { flex: 1; min-width: 0; font-size: 15px; }
input, textarea { padding: 4px 8px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); color: var(--tk-text); font-family: inherit; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; font-size: 13px; }
h2 { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 6px; font-size: 11px; font-weight: 600; color: var(--tk-text-muted); }
.links { display: flex; gap: 12px; }
.link { border: 0; background: none; padding: 0; color: var(--tk-accent); font-size: 11px; cursor: pointer; }
.link:hover { text-decoration: underline; }
.foot { display: flex; justify-content: flex-end; gap: 6px; margin-top: 6px; }
.about { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; }
.hint { margin: 0; color: var(--tk-text-muted); }
.line, button.row { margin-inline: -6px; }
.line { display: flex; align-items: center; gap: 4px; }
.line > .row { margin-inline: 0; }
section > .row { width: calc(100% + 12px); }
.row { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: var(--tk-row-padding) 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; text-align: left; }
.row:hover { background: var(--tk-surface-2); }
.text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row > .text:first-of-type { flex: 0 1 auto; max-width: 70%; }
small { flex: 1; min-width: 0; text-align: right; color: var(--tk-text-muted); font-size: 11.5px; }
.note { margin: 2px 0 8px; color: var(--tk-text-muted); }
.row > small { flex: 1; }
.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
figure { margin: 0; min-width: 0; }
.thumb { width: 100%; height: 76px; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: var(--tk-text-muted); font-size: 17px; cursor: pointer; }
.thumb:hover { border-color: var(--tk-accent); }
.thumb img { width: 100%; height: 100%; object-fit: cover; }
figcaption { display: flex; align-items: center; gap: 2px; font-size: 11.5px; color: var(--tk-text-muted); }
figcaption .text { flex: 1; }
figcaption .tk-icon-button { min-width: 18px; height: 18px; visibility: hidden; }
figure:hover figcaption .tk-icon-button, figure:focus-within figcaption .tk-icon-button { visibility: visible; }
</style>
