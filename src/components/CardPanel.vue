<script setup lang="ts">
// A pinned card in a panel. It draws the card again when its data file changes.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { pinOf, unpinCard } from '../app/pinnedCards'
import { openFolder } from '../app/workspace'
import { useWorkspace } from '../stores/workspace'
import { relativeTo, samePath } from '../workspace/fs'
import type { PanelContext } from '../plugins/api'
import AppIcon from './AppIcon.vue'
import ContextMenu from './ContextMenu.vue'
import ReplyBlock from './ReplyBlock.vue'

const props = defineProps<{ ctx: PanelContext }>()
const workspace = useWorkspace()
const pin = computed(() => pinOf(props.ctx.id))
/** The data files named in it (a dashboard may name several). */
const files = computed(() => [...(pin.value?.source.matchAll(/^\s*from\s*:\s*(.+?\.(?:csv|tsv|json|jsonl|ndjson))\s*$/gim) ?? [])].map((m) => m[1]!.replace(/\\/g, '/').replace(/^\.\//, '')))
const elsewhere = computed(() => !!files.value.length && !!pin.value?.folder && (!workspace.root || !samePath(workspace.root, pin.value.folder)))
const folderName = computed(() => pin.value?.folder?.split(/[\\/]/).filter(Boolean).at(-1) ?? '')

watch(() => pin.value?.title, (title) => props.ctx.setTitle(title || 'Card'), { immediate: true })

const version = ref(0)
onBeforeUnmount(
  workspace.onFilesChanged((paths) => {
    const root = workspace.root
    if (!root || !files.value.length) return
    const changed = paths.map((p) => relativeTo(root, p).replace(/\\/g, '/').toLowerCase())
    if (files.value.some((f) => changed.includes(f.toLowerCase()))) version.value++
  }),
)

const card = ref<InstanceType<typeof ReplyBlock>>()
const menu = ref<{ x: number; y: number; anchor: HTMLElement } | null>(null)
function openMenu(event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const rect = anchor.getBoundingClientRect()
  menu.value = menu.value ? null : { x: rect.right - 200, y: rect.bottom + 4, anchor }
}
</script>

<template>
  <div class="card-panel md">
    <div v-if="!pin" class="tk-empty">
      <strong>Nothing pinned</strong>
      <span>Press the pin on a card in a reply to keep it here.</span>
    </div>
    <template v-else>
      <div class="bar">
        <span class="name">{{ pin.title }}</span>
        <button v-if="!elsewhere" type="button" class="tk-icon-button" title="More" aria-label="More" aria-haspopup="menu" :aria-expanded="!!menu" @click="openMenu">
          <AppIcon :icon="{ path: UI_ICONS.more }" :size="15" />
        </button>
        <button type="button" class="tk-icon-button" title="Unpin" aria-label="Unpin" @click="unpinCard(ctx.id)">
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="15" />
        </button>
      </div>
      <div v-if="elsewhere" class="tk-empty">
        <span>This card reads from <strong>{{ folderName }}</strong>, which isn't open.</span>
        <button type="button" class="tk-button" @click="openFolder(pin.folder!, { showFiles: false })">Open folder</button>
      </div>
      <div v-else class="body">
        <ReplyBlock ref="card" :key="`${pin.name}:${pin.source}`" :name="pin.name" :title="pin.title" :source="pin.source" closed :pinned="{ folder: pin.folder }" :version="version" />
      </div>
      <ContextMenu v-if="menu && card" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="card.items" @close="menu = null" />
    </template>
  </div>
</template>

<style scoped>
.card-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.bar { display: flex; flex: none; align-items: center; gap: 2px; min-width: 0; padding: 0 6px 0 12px; font-size: calc(12px * var(--tk-text-scale)); font-weight: 600; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.body { flex: 1; min-height: 0; overflow: auto; padding: 4px 12px 12px; user-select: text; }
.body :deep(.reply-block) { margin: 0; }
</style>
