<script setup lang="ts">
// A chat project's overview: what an empty chat in the project shows, above the ordinary
// message box, so a message sent here starts a chat in it.
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { defaultFolder } from '@shared/projectFolder'
import { chatProjects } from '../app/chatProjects'
import { showInFileManager } from '../app/fileManager'
import { openGallery } from '../app/galleryView'
import { openInEditor } from '../app/openFile'
import { documentView, loadProjectFiles, type GalleryItem, type ProjectFile } from '../app/projectGallery'
import { userHome } from '../app/projectFolder'
import { extensionOf, OPENABLE, OPENABLE_IN_FOLDER } from '../chat/filePreview'
import { timeAgo } from '../chat/dates'
import { openFolder, openProjectChat } from '../app/workspace'
import { UI_ICONS } from '../builtins/icons'
import { slotItems } from '../plugins/menuActions'
import { useChat } from '../stores/chat'
import { useMemory, type MemoryEntry } from '../stores/memory'
import { useNotifications } from '../stores/notifications'
import { useProjectSections, type ProjectSectionEntry } from '../stores/projectSections'
import { useWorkspace } from '../stores/workspace'
import { baseName, samePath } from '../workspace/fs'
import AppIcon from './AppIcon.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import MessageBody from './MessageBody.vue'
import { deleteProjectQuestion, projectMenu } from '../chat/rowMenu'
import { mainFolder } from '../chat/projects'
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
const showProjectMenu = (e: MouseEvent) =>
  openMenu(e, [
    ...projectMenu({
      rename: () => void startRename(),
      exportZip: () => void chat.exportSavedProject(props.id),
      remove: () => (deleting.value = true),
    }),
    ...slotItems('project.menu', { kind: 'project', id: props.id, name: project.value!.name }),
  ])

// About: only ever written here. Drawn as Markdown, and folded when it is long.
/** How tall it can be, in lines of its own text size, before it folds: a little more than
 *  the folded height, so "See more" never reveals only a line or two. */
const FOLDS_OVER = 14
const aboutText = ref<HTMLElement>()
const long = ref(false)
const expanded = ref(false)
const sizes = new ResizeObserver(() => {
  const el = aboutText.value
  if (el) long.value = el.offsetHeight > parseFloat(getComputedStyle(el).fontSize) * FOLDS_OVER
})
watch(aboutText, (el) => {
  sizes.disconnect()
  long.value = false
  if (el) sizes.observe(el)
})
onBeforeUnmount(() => sizes.disconnect())
/** A link reached with the keyboard must not stay hidden below the fold. */
function showFocused(e: FocusEvent) {
  if ((e.target as Element).matches(':focus-visible')) expanded.value = true
}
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

// Documents and gallery: the project's own files. Nothing a chat showed is here unless kept.
const FIRST = 8
const ALL = 80
const FIRST_DOCUMENTS = 5
const most = ref(FIRST)
const allDocuments = ref(false)
const documents = ref<ProjectFile[]>([])
const items = ref<GalleryItem[]>([])
const more = ref(false)
/** Bumped to read the files again. */
const changed = ref(0)
let loads = 0
watch(
  // Read again when the project's files or folder change, its chats are active, or Tinkr is returned to.
  () => [props.id, most.value, changed.value, project.value?.home, project.value?.files.join('\n'), newestFirst.value.map((c) => `${c}:${chatOf(c)?.lastModified}:${chat.liveStatus[c]}`).join()],
  async () => {
    if (!project.value) return
    const mine = ++loads
    const found = await loadProjectFiles(project.value, most.value)
    if (mine !== loads) return
    documents.value = found.documents
    items.value = found.gallery
    more.value = found.more
  },
  { immediate: true },
)
const reread = () => changed.value++
window.addEventListener('focus', reread)
onBeforeUnmount(() => window.removeEventListener('focus', reread))
watch(
  () => props.id,
  () => {
    most.value = FIRST
    items.value = []
    documents.value = []
    expanded.value = false
    editing.value = renaming.value = deleting.value = allNotes.value = allChats.value = allDocuments.value = false
    openNote.value = forgetting.value = removing.value = null
    notes.value = []
    menu.value = null
  },
)

const GLYPHS = { image: '▦', html: '</>', audio: '♪', video: '▶', file: '≡' } as const
const srcOf = (item: GalleryItem) => (item.artifact?.kind === 'image' ? `data:${item.artifact.mediaType};base64,${item.artifact.data}` : '')

/** Opens the viewer on this item, from which Back and Next move through the whole gallery shown. */
function openItem(item: GalleryItem) {
  const cards = items.value.flatMap((i) => i.artifact ?? i.view ?? [])
  const card = item.artifact ?? item.view
  if (card) openGallery(() => cards, cards.indexOf(card))
}

/** A document in the folder opens in the editor; an office file in its own program. */
async function openDocument(file: ProjectFile) {
  if (file.inFolder && !OPENABLE.includes(extensionOf(file.name))) return openInEditor(file.path, null)
  if (file.inFolder && !OPENABLE_IN_FOLDER.includes(extensionOf(file.name))) return void showInFileManager(file.path)
  if (file.inFolder) {
    return invoke('open_document', { path: file.path, folder: project.value!.home }).catch((e) => fail(`Couldn't open ${file.name}`, e))
  }
  const view = await documentView(file)
  if (view) openGallery(() => [view], 0)
}

const removing = ref<ProjectFile | null>(null)
async function removeFile() {
  const file = removing.value!
  removing.value = null
  try {
    await chatProjects.removeFile(props.id, file.name, file.inFolder)
  } catch (e) {
    fail("Couldn't delete it", e)
  }
  reread()
}

function fileMenu(e: MouseEvent, file: ProjectFile) {
  openMenu(e, [
    { label: 'Show in file manager', action: 'reveal', run: () => void showInFileManager(file.path) },
    { label: 'Delete file…', action: 'removeFile', danger: true, run: () => (removing.value = file) },
  ])
}

const picker = ref<HTMLInputElement>()
async function addFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const id = props.id
  for (const file of Array.from(input.files ?? [])) {
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('it is larger than 20 MB')
      await chatProjects.addFile(id, file.name, new Uint8Array(await file.arrayBuffer()))
    } catch (error) {
      fail(`Couldn't add ${file.name}`, error)
    }
  }
  input.value = ''
  reread()
}

// The project folder.
const suggested = ref('')
watch(
  () => project.value?.name,
  async (name) => {
    const home = await userHome()
    suggested.value = home && name ? defaultFolder(home, name) : ''
  },
  { immediate: true },
)
async function setHome(folder: string) {
  const id = props.id
  try {
    const left = await chatProjects.setHome(id, folder)
    if (left.length) fail("Some files couldn't be moved and stay where they were", left.join(', '))
  } catch (e) {
    fail("Couldn't use that folder", e)
  }
  reread()
}
async function chooseHome() {
  const picked = await openDialog({ directory: true, multiple: false, title: 'The project folder', defaultPath: project.value?.home || ws.root || undefined })
  if (typeof picked === 'string') await setHome(picked)
}
const folderMenu = (e: MouseEvent) =>
  openMenu(e, [
    { label: 'Show in file manager', action: 'reveal', run: () => void showInFileManager(project.value!.home) },
    { label: 'Change folder…', title: 'Files already in the old folder stay there', action: 'change', run: () => void chooseHome() },
    ...(project.value!.files.length ? [{ label: 'Move the remaining files here', action: 'move', run: () => void setHome(project.value!.home) }] : []),
  ])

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

// Folders. New chats from here start in the main one.
const main = computed(() => (project.value ? mainFolder(project.value) : null))
const isMain = (folder: string) => !!main.value && samePath(main.value, folder)
/** Pressed on the main folder, no folder is: chats start in whichever is open. */
function toggleMain(folder: string) {
  const on = !isMain(folder)
  chatProjects.change(props.id, { main: on ? folder : '' })
  // The chat about to be written here moves there too.
  if (on) void openProjectChat(props.id)
}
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
      <button type="button" class="tk-icon-button" title="Rename, export, delete" aria-label="Project actions" aria-haspopup="menu" @click="showProjectMenu">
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
      <template v-else-if="project.about">
        <div class="prose" :class="{ folded: long && !expanded }" @focusin="showFocused">
          <div ref="aboutText"><MessageBody :text="project.about" own /></div>
        </div>
        <button v-if="long" type="button" class="link more" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? 'See less' : 'See more' }}</button>
      </template>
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

    <section data-tk-part="project.section" data-section="documents">
      <h2>
        Documents
        <span class="links">
          <button type="button" class="link" @click="picker?.click()">Add file</button>
          <button v-if="documents.length > FIRST_DOCUMENTS" type="button" class="link" @click="allDocuments = !allDocuments">{{ allDocuments ? 'See less' : `See all ${documents.length}` }}</button>
        </span>
      </h2>
      <input ref="picker" type="file" multiple hidden @change="addFiles" />
      <div v-for="file in allDocuments ? documents : documents.slice(0, FIRST_DOCUMENTS)" :key="file.path" class="line" @contextmenu.prevent="fileMenu($event, file)">
        <button type="button" class="row" :title="file.path" @click="openDocument(file)">
          <span class="text">{{ file.name }}</span>
          <small>{{ file.modified ? timeAgo(file.modified) : '' }}</small>
        </button>
        <button type="button" class="tk-icon-button" title="Show, delete" :aria-label="`Actions for ${file.name}`" aria-haspopup="menu" @click="fileMenu($event, file)">
          <AppIcon :icon="{ path: UI_ICONS.more }" :size="13" />
        </button>
      </div>
      <p v-if="!documents.length" class="hint">{{ project.home ? 'Notes and documents in the project folder appear here. Its chats can read and update them.' : 'Add a file for the project’s chats to read.' }}</p>
    </section>

    <section data-tk-part="project.section" data-section="gallery">
      <h2>
        Gallery
        <span class="links">
          <button v-if="more && most === FIRST" type="button" class="link" @click="most = ALL">See more</button>
          <button v-else-if="most !== FIRST" type="button" class="link" @click="most = FIRST">See less</button>
        </span>
      </h2>
      <div v-if="items.length" class="gallery">
        <figure v-for="item in items" :key="item.path" data-tk-part="project.gallery.item" :data-tk-kind="item.kind" @contextmenu.prevent="fileMenu($event, item)">
          <button type="button" class="thumb" :title="item.title" @click="openItem(item)">
            <img v-if="srcOf(item)" :src="srcOf(item)" :alt="item.title" loading="lazy" />
            <span v-else aria-hidden="true">{{ GLYPHS[item.kind] }}</span>
          </button>
          <figcaption>
            <span class="text">{{ item.title }}</span>
            <button type="button" class="tk-icon-button" :aria-label="`Actions for ${item.title}`" aria-haspopup="menu" @click="fileMenu($event, item)">
              <AppIcon :icon="{ path: UI_ICONS.more }" :size="13" />
            </button>
          </figcaption>
        </figure>
      </div>
      <p v-else class="hint">Choose “Keep in project” on a picture or page in a chat, or ask a chat to save one here.</p>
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
        <div v-if="openNote === note.id" class="prose note"><MessageBody :text="note.body" own /></div>
      </template>
      <p v-if="!notes.length" class="hint">Notes the chats save for each other appear here.</p>
    </section>

    <section data-tk-part="project.section" data-section="home">
      <h2>Project folder</h2>
      <div v-if="project.home" class="line">
        <button type="button" class="row" :title="`${project.home}\nStart a chat here`" @click="openIn(project.home)">
          <span class="text">{{ baseName(project.home) }}</span>
          <small class="text">{{ project.home }}</small>
        </button>
        <button type="button" class="tk-icon-button pin" :aria-pressed="isMain(project.home)" :title="isMain(project.home) ? 'New chats start here' : 'Start new chats here'" :aria-label="`Start new chats in ${baseName(project.home)}`" @click="toggleMain(project.home)">
          <AppIcon :icon="{ path: UI_ICONS.pin }" :size="12" />
        </button>
        <button type="button" class="tk-icon-button" title="Show, change" aria-label="Project folder actions" aria-haspopup="menu" @click="folderMenu">
          <AppIcon :icon="{ path: UI_ICONS.more }" :size="13" />
        </button>
      </div>
      <template v-else>
        <p class="hint">{{ project.files.length ? 'Move this project’s files to a folder of its own, where its chats can keep them up to date.' : 'A folder for the project’s documents and gallery, which its chats can keep up to date.' }}</p>
        <p v-if="suggested" class="hint path" :title="suggested">{{ suggested }}</p>
        <div class="foot">
          <button type="button" class="tk-button" @click="chooseHome">Choose folder…</button>
          <button v-if="suggested" type="button" class="tk-button" data-testid="create-folder" @click="setHome(suggested)">{{ project.files.length ? 'Move files' : 'Create folder' }}</button>
        </div>
      </template>
    </section>

    <section data-tk-part="project.section" data-section="folders">
      <h2>Folders <button type="button" class="link" title="New chats in an added folder will join this project" @click="addFolder">Add folder</button></h2>
      <div v-for="folder in project.folders" :key="folder" class="line">
        <button type="button" class="row" :title="`${folder}\nStart a chat here`" @click="openIn(folder)">
          <span class="text">{{ baseName(folder) }}</span>
          <small class="text">{{ folder }}</small>
        </button>
        <button type="button" class="tk-icon-button pin" :aria-pressed="isMain(folder)" :title="isMain(folder) ? 'New chats start here' : 'Start new chats here'" :aria-label="`Start new chats in ${baseName(folder)}`" @click="toggleMain(folder)">
          <AppIcon :icon="{ path: UI_ICONS.pin }" :size="12" />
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
    <ConfirmDialog v-if="removing" :title="`Delete “${removing.name}”?`" text="The file is deleted from the project for good." ok-label="Delete" @ok="removeFile" @cancel="removing = null" />
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menu.items" @close="menu = null" />
    <ConfirmDialog v-if="deleting" v-bind="deleteProjectQuestion(project.name)" ok-label="Delete" @ok="remove" @cancel="deleting = false" />
  </div>
</template>

<style scoped>
.overview { display: flex; flex-direction: column; gap: 18px; min-width: 0; font-size: calc(13px * var(--tk-text-scale)); }
header { display: flex; align-items: center; gap: 8px; padding-bottom: 6px; border-bottom: 1px solid var(--tk-border); }
h1 { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(17px * var(--tk-text-scale)); font-weight: 600; }
.name-input { flex: 1; min-width: 0; font-size: calc(15px * var(--tk-text-scale)); }
input, textarea { padding: 4px 8px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); color: var(--tk-text); font-family: inherit; }
textarea { width: 100%; box-sizing: border-box; resize: vertical; font-size: calc(13px * var(--tk-text-scale)); }
h2 { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 6px; font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; color: var(--tk-text-muted); }
.links { display: flex; gap: 12px; }
.link { border: 0; background: none; padding: 0; color: var(--tk-accent); font-size: calc(11px * var(--tk-text-scale)); cursor: pointer; }
.link:hover { text-decoration: underline; }
.foot { display: flex; justify-content: flex-end; gap: 6px; margin-top: 6px; }
.prose { overflow-wrap: anywhere; line-height: 1.55; }
/* Fades out rather than cutting a line in half. */
.prose.folded { max-height: 11em; overflow: hidden; mask-image: linear-gradient(#000 60%, transparent); }
/* Headings stay in scale with the overview's own. */
.prose :deep(h1), .prose :deep(h2), .prose :deep(h3), .prose :deep(h4) { margin: 0.8em 0 0.4em; font-size: 1em; line-height: 1.4; font-weight: 600; }
.prose :deep(h1) { font-size: 1.15em; }
.prose :deep(ul), .prose :deep(ol) { padding-left: 20px; }
.more { margin-top: 4px; }
.hint { margin: 0; color: var(--tk-text-muted); }
.path { margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); font-size: calc(11.5px * var(--tk-text-scale)); }
.line, button.row { margin-inline: -6px; }
.line { display: flex; align-items: center; gap: 4px; }
.line > .row { margin-inline: 0; }
section > .row { width: calc(100% + 12px); }
.row { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: var(--tk-row-padding) 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; text-align: left; }
.row:hover { background: var(--tk-surface-2); }
.text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row > .text:first-of-type { flex: 0 1 auto; max-width: 70%; }
small { flex: 1; min-width: 0; text-align: right; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.pin { opacity: 0.45; }
.pin:hover, .pin:focus-visible { opacity: 1; }
.pin[aria-pressed='true'] { opacity: 1; color: var(--tk-accent); }
.note { margin: 2px 0 8px; color: var(--tk-text-muted); }
.row > small { flex: 1; }
.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
figure { margin: 0; min-width: 0; }
.thumb { width: 100%; height: 76px; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: var(--tk-text-muted); font-size: calc(17px * var(--tk-text-scale)); cursor: pointer; }
.thumb:hover { border-color: var(--tk-accent); }
.thumb img { width: 100%; height: 100%; object-fit: cover; }
figcaption { display: flex; align-items: center; gap: 2px; font-size: calc(11.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
figcaption .text { flex: 1; }
figcaption .tk-icon-button { min-width: 18px; height: 18px; visibility: hidden; }
figure:hover figcaption .tk-icon-button, figure:focus-within figcaption .tk-icon-button { visibility: visible; }
</style>
