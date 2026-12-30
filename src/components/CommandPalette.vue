<script setup lang="ts">
// The command palette (Ctrl+Shift+P): every command Tinkr and its plugins registered,
// filtered as you type, then matching files of the open folder and past chats. Enter runs or
// opens the highlighted one.
import { isHidden } from '../plugins/hidden'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { listFiles, matchesQuery, matchFiles, RESULT_LIMIT } from '../app/paletteSearch'
import { ui } from '../app/ui'
import { useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useKeybindings } from '../stores/keybindings'
import { useLayout } from '../stores/layout'
import { askSources, usePaletteSources, type PaletteSourceEntry } from '../stores/paletteSources'
import { usePlugins } from '../stores/plugins'
import { useWorkspace } from '../stores/workspace'
import { baseName } from '../workspace/fs'

const chat = useChat()
const editor = useEditor()
const layout = useLayout()
const plugins = usePlugins()
const keys = useKeybindings()
const ws = useWorkspace()
const query = ref('')
const index = ref(0)
const input = ref<HTMLInputElement>()
/** The open folder's files, listed when the palette opens. */
const files = shallowRef<string[]>([])
let opening = 0

interface Item {
  group: string
  /** Set for a plugin's result: which source to run it with. */
  source?: PaletteSourceEntry
  id: string
  title: string
  detail?: string
}

const paletteSources = usePaletteSources()
/** What plugins' searches found for the text typed so far. */
const fromPlugins = shallowRef<Awaited<ReturnType<typeof askSources>>>([])
let asking = 0
watch([query, () => ui.paletteOpen, () => paletteSources.sources], async () => {
  const mine = ++asking
  if (!ui.paletteOpen || !paletteSources.sources.length) {
    fromPlugins.value = []
    return
  }
  // A short wait, so a fast typist doesn't start a search for every key.
  await new Promise((r) => setTimeout(r, 90))
  if (mine !== asking) return
  const found = await askSources(paletteSources.sources, query.value)
  if (mine === asking) fromPlugins.value = found
})

const matches = computed<Item[]>(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  const commands: Item[] = [...plugins.commands.values()]
    .filter((c) => !c.hidden && !isHidden(c.plugin))
    .filter((c) => words.every((w) => `${c.title} ${c.id}`.toLowerCase().includes(w)))
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((c) => ({ group: 'Commands', id: c.id, title: c.title }))
  const found: Item[] = ws.root ? matchFiles(files.value, ws.root, query.value).map((f) => ({ group: 'Files', id: f.path, title: f.name, detail: f.relative })) : []
  const chats: Item[] = chat.chats
    .filter((c) => matchesQuery(c.title, query.value))
    .slice(0, RESULT_LIMIT)
    .map((c) => ({ group: 'Chats', id: c.sessionId, title: c.title, detail: c.folder ? baseName(c.folder) : 'No folder' }))
  const plugged: Item[] = fromPlugins.value.flatMap(({ source, items }) => items.map((i) => ({ group: source.title, source, id: i.id, title: i.title, detail: i.detail })))
  return [...commands, ...found, ...chats, ...plugged]
})

watch(
  () => ui.paletteOpen,
  async (open) => {
    const mine = ++opening
    if (!open) return
    query.value = ''
    index.value = 0
    files.value = []
    if (ws.root) {
      void listFiles(ws.root, ws.fs, () => mine !== opening || !ui.paletteOpen).then((list) => {
        if (mine === opening) files.value = list
      })
    }
    await nextTick()
    input.value?.focus()
  },
)
watch(query, () => (index.value = 0))
// Keyboard moves can go past what's visible.
watch(index, () => void nextTick(() => document.querySelector('[data-testid=palette] [aria-selected=true]')?.scrollIntoView({ block: 'nearest' })))

function close() {
  ui.paletteOpen = false
}

async function runAt(i: number) {
  const item = matches.value[i]
  if (!item) return
  close()
  if (item.source) {
    void item.source.run({ id: item.id, title: item.title, ...(item.detail ? { detail: item.detail } : {}) })
    return
  }
  if (item.group === 'Files') {
    if (await editor.open(item.id)) layout.show('editor')
    return
  }
  const run = item.group === 'Chats' ? plugins.executeCommand('chat.open', item.id) : plugins.executeCommand(item.id)
  run.catch(() => {}) // failures are logged to the Console
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
  else if (e.key === 'ArrowDown') index.value = Math.max(0, Math.min(index.value + 1, matches.value.length - 1))
  else if (e.key === 'ArrowUp') index.value = Math.max(index.value - 1, 0)
  else if (e.key === 'Enter') void runAt(index.value)
  else return
  e.preventDefault()
  e.stopPropagation()
}
</script>

<template>
  <div v-if="ui.paletteOpen" class="backdrop" data-tk-floating data-tk-skins="off" @mousedown.self="close">
    <div class="palette" role="dialog" aria-label="Commands, files and chats" data-testid="palette" data-tk-part="palette">
      <input
        ref="input"
        data-tk-part="palette.input"
        v-model="query"
        :placeholder="ws.root ? 'Search commands, files and chats' : 'Search commands and chats'"
        aria-label="Command"
        @keydown="onKeydown"
      />
      <ul role="listbox">
        <template v-for="(m, i) in matches" :key="`${m.group}:${m.id}`">
          <li v-if="m.group !== matches[i - 1]?.group" class="section" role="presentation">{{ m.group }}</li>
          <li
            role="option"
            class="item"
            data-tk-part="palette.row"
            :data-tk-state="i === index ? 'active' : undefined"
            :aria-selected="i === index"
            :data-command="m.group === 'Commands' ? m.id : undefined"
            :title="m.detail"
            @mousemove="index = i"
            @mousedown.prevent="runAt(i)"
          >
            <span class="title">{{ m.title }}</span>
            <span v-if="m.detail" class="detail">{{ m.detail }}</span>
            <kbd v-if="m.group === 'Commands' && keys.label(m.id)">{{ keys.label(m.id) }}</kbd>
          </li>
        </template>
        <li v-if="!matches.length" class="none">Nothing matches</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh; background: color-mix(in srgb, var(--tk-bg) 40%, transparent); }
.palette { width: min(560px, 90vw); background: var(--tk-popup); border: 1px solid var(--tk-border); border-radius: var(--tk-radius); box-shadow: var(--tk-shadow); overflow: hidden; }
input { width: 100%; padding: 10px 12px; border: 0; border-bottom: 1px solid var(--tk-border); background: var(--tk-bg); outline: none; font-size: calc(14px * var(--tk-text-scale)); }
ul { list-style: none; margin: 0; padding: 4px; max-height: 50vh; overflow: auto; }
.section { padding: 8px 10px 2px; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; }
.item { display: flex; align-items: center; gap: 12px; min-width: 0; padding: var(--tk-row-padding) 10px; border-radius: var(--tk-radius-sm); cursor: pointer; }
.item[aria-selected='true'] { background: var(--tk-selection); }
.title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail { flex: 0 1 auto; max-width: 55%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
kbd { font-family: var(--tk-font-mono); font-size: calc(11.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.none { padding: var(--tk-row-padding) 10px; color: var(--tk-text-muted); }
</style>
