<script setup lang="ts">
// The ⋯ menu on something a chat in a project showed: keep a copy in the project, or save
// it elsewhere. Nothing reaches a project's gallery without this, or an agent being asked.
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { writeFile } from '@tauri-apps/plugin-fs'
import { computed, ref, watch } from 'vue'
import type { Shown } from '../chat/filePreview'
import { fileNameFor, bytesOfArtifact } from '../chat/keepFile'
import { chatProjects } from '../app/chatProjects'
import { UI_ICONS } from '../builtins/icons'
import { useChat } from '../stores/chat'
import { useNotifications } from '../stores/notifications'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'

const props = defineProps<{ artifact: Shown }>()
const chat = useChat()

// Not for a file already in the project (the overview previews those), or one still loading.
const project = computed(() =>
  props.artifact.id.startsWith('file:') || ('later' in props.artifact && props.artifact.later) ? undefined : chatProjects.get(chat.currentProject),
)
const kept = ref('')
watch(
  () => props.artifact.id,
  () => (kept.value = ''),
)

const fail = (what: string, e: unknown) => useNotifications().show({ level: 'error', text: `${what}: ${e instanceof Error ? e.message : String(e)}` })

async function keep() {
  const target = project.value
  if (!target) return
  const artifact = props.artifact
  try {
    const name = await chatProjects.addFile(target.id, fileNameFor(artifact), bytesOfArtifact(artifact))
    if (artifact.id === props.artifact.id) kept.value = `Kept in ${target.name}${name.includes('/') ? ' › gallery' : ''}`
  } catch (e) {
    fail("Couldn't keep it in the project", e)
  }
}

async function saveAs() {
  const artifact = props.artifact
  try {
    const path = await saveDialog({ title: 'Save as', defaultPath: fileNameFor(artifact) })
    if (path) await writeFile(path, bytesOfArtifact(artifact))
  } catch (e) {
    fail("Couldn't save it", e)
  }
}

const menu = ref<{ x: number; y: number; items: MenuItem[]; anchor: HTMLElement } | null>(null)
function toggle(e: MouseEvent) {
  if (menu.value) return void (menu.value = null)
  const anchor = e.currentTarget as HTMLElement
  const box = anchor.getBoundingClientRect()
  menu.value = {
    x: box.right - 200,
    y: box.bottom + 4,
    anchor,
    items: [
      { label: 'Keep in project', title: `Save a copy in “${project.value!.name}”`, action: 'keep', run: () => void keep() },
      { label: 'Save as…', action: 'saveAs', run: () => void saveAs() },
    ],
  }
}
</script>

<template>
  <template v-if="project">
    <span v-if="kept" class="kept" role="status" :title="kept">{{ kept }}</span>
    <button type="button" class="tk-icon-button keep" title="Keep in project, save as" aria-label="Actions" aria-haspopup="menu" data-testid="keep-menu" @click="toggle">
      <AppIcon :icon="{ path: UI_ICONS.more }" :size="14" />
    </button>
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menu.items" @close="menu = null" />
  </template>
</template>

<style scoped>
.keep { flex: none; min-width: 24px; height: 24px; }
.kept { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(11.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
</style>
