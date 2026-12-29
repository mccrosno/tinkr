<script setup lang="ts">
// One drawn block of a reply: the card around it (unless the block has no frame) and the
// element its renderer draws into. A block that can't be drawn shows why, above its source.
// The same card is what a Card panel shows (`pinned`) for a card the user pinned.
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { COPIED_MS, copyText } from '../chat/copy'
import { blockContext } from '../chat/blocks/context'
import { noteCardError } from '../chat/blocks/errorNotes'
import { blockFor } from '../chat/blocks/registry'
import { runBox } from '../chat/blocks/runBox'
import { asideWidthOf, type Place } from '../chat/blocks/split'
import { CARD_SURFACE } from '../chat/cardSurface'
import { replyLink } from '../chat/links'
import { NeedsApproval, sourceTitle } from '../data/gated'
import { gatedFrom } from '../../shared/data/sources'
import { cardRef } from '../chat/refs'
import { blockKey, blockState } from '../chat/blocks/state'
import { adjust, type SavedLooks } from '../chat/blocks/looksMenu'
import { cardSkin, skinNames } from '../chat/blocks/skins'
import { applyStyling, takeStyling, type Styling } from '../chat/blocks/styling'
import type { FrameHost } from '../chat/blocks/nextCard'
import { templateOf } from '../chat/templates/templates'
import { copyCsv, saveCsv, savePicture } from '../app/cardActions'
import { openInEditor, openOutsideFile } from '../app/openFile'
import { openCard } from '../app/cardView'
import { pinCard } from '../app/pinnedCards'
import { useChat } from '../stores/chat'
import { usePlugins } from '../stores/plugins'
import { useWorkspace } from '../stores/workspace'
import AppIcon from './AppIcon.vue'
import CardLooks from './CardLooks.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'

const props = defineProps<{
  name: string
  title: string
  source: string
  closed: boolean
  streaming?: boolean
  /** Floats beside the text instead of sitting between paragraphs (groupBlocks has already checked the block may). */
  place?: Place
  /** One of several in a gallery beside the text (AsideGallery.vue floats the gallery, not this card). */
  stacked?: boolean
  /** The cards of the gallery this one is in (Expand pages through them). */
  siblings?: { name: string; title: string; source: string }[]
  /** In a Card panel: the folder its data is read in, and no card around it. */
  pinned?: { folder: string | null }
  /** Counts up to draw again, when the file it reads has changed. */
  version?: number
}>()

/** Set in a plugin's element: no chat to tell, and no panel or viewer to copy the card to. */
const surface = inject(CARD_SURFACE, undefined)
const block = computed(() => blockFor(props.name))
/** Set when the block is a card template, which draws in a frame of its own. */
const template = computed(() => templateOf(block.value?.def))
const framed = computed(() => block.value?.def.frame !== 'none' && !props.pinned)
const heading = computed(() => props.title || block.value?.def.title || '')
/** Beside the text: only where it makes sense (not in a Card panel). */
const placed = computed(() => (props.pinned ? undefined : props.place))
const asideWidth = computed(() => asideWidthOf(block.value?.def.aside ? block.value.def.aside.width : undefined))
/** Still being written: nothing to draw yet. */
const waiting = computed(() => !props.closed && !!props.streaming)
/** The data file named on the card's own lines. */
const dataFile = computed(() => /^\s*from\s*:\s*([^\s].*\.(csv|tsv|json|jsonl|ndjson))\s*$/im.exec(props.source)?.[1]?.trim() ?? '')

const card = ref<HTMLElement>()
const host = ref<HTMLElement>()
const error = ref('')
/** Something the card's own CSS asked for and didn't get. */
const warning = ref('')
const showSource = ref(false)
/** The table the block says it shows, for the menu's CSV items. */
const data = ref<{ columns: string[]; rows: unknown[][] } | null>(null)
let cleanups: (() => void)[] = []

/** The card's styling lines as written, and what the user chose over them in the looks menu. */
const written = ref<Styling | null>(null)
const saved = ref<SavedLooks | null>(null)
const looksStore = () => blockState(`${props.name}.looks`, props.source)
let undress = () => {}

const frameListeners = new Set<() => void>()
const frameHost: FrameHost = {
  get: () => {
    const looks = adjust(written.value!, saved.value, skinNames())
    // The skin the card wears: its `skin:` line, else the user's or the theme's for cards.
    const skin = cardSkin(props.name, looks.skin, card.value)?.name ?? ''
    return { skin, css: looks.css, params: saved.value?.params ?? {}, muted: !!saved.value?.muted }
  },
  onChange(listener) {
    frameListeners.add(listener)
    return () => void frameListeners.delete(listener)
  },
}

/** Put the looks on, again after the menu changes them: the card isn't redrawn. */
function dress() {
  undress()
  undress = () => {}
  warning.value = ''
  const looks = adjust(written.value!, saved.value, skinNames())
  // A template's `css:` styles the page in its frame, not the card around it.
  undress = applyStyling(template.value ? { ...looks, css: '' } : looks, card.value!, host.value!, (text) => (warning.value = text))
  for (const listener of frameListeners) listener()
}
function changeLooks(next: SavedLooks | null) {
  saved.value = next
  looksStore().set(next)
  dress()
}

/** Counts drawings, so a slow one can't write over a newer one. */
let draws = 0

function clear() {
  draws++
  undress()
  undress = () => {}
  for (const cleanup of cleanups.splice(0)) {
    try {
      cleanup()
    } catch (e) {
      report(e)
    }
  }
  host.value?.replaceChildren()
}

/** A plugin's mistake goes in its log in the Console, as its other errors do. */
function report(e: unknown) {
  const by = block.value
  if (by && !by.builtIn) usePlugins().addLog(by.plugin, 'error', `the "${props.name}" block failed: ${String(e)}`)
}

function draw() {
  clear()
  error.value = ''
  warning.value = ''
  data.value = null
  const el = host.value
  if (!el || !block.value || waiting.value) return
  const drawing = ++draws
  const fail = (e: unknown) => {
    // A load that finished after the block was redrawn or removed has nothing to say.
    if (drawing !== draws) return
    // Not a mistake: a query waiting for the user to run it.
    if (e instanceof NeedsApproval) return void el.replaceChildren(runBox(e, redraw, (cleanup) => cleanups.push(cleanup)))
    el.replaceChildren()
    error.value = e instanceof Error ? e.message : String(e)
    report(e)
    if (!props.pinned && !surface) noteCardError(props.name, heading.value, props.source, error.value)
  }
  let styling: Styling
  try {
    styling = takeStyling(props.source, props.name === 'dashboard')
    written.value = styling
    saved.value = looksStore().get() as SavedLooks | null
    dress()
  } catch (e) {
    return fail(e)
  }
  const context = blockContext(props.name, heading.value, props.source, {
    body: styling.source,
    looks: styling.rules,
    frame: frameHost,
    onCleanup: (cleanup) => cleanups.push(cleanup),
    fail,
    offerData: (table) => {
      if (drawing === draws) data.value = table
    },
    folder: props.pinned ? () => props.pinned!.folder : undefined,
    surface,
  })
  try {
    const cleanup = block.value.def.render(el, context)
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  } catch (e) {
    fail(e)
  }
}

/** `draw`, as a name `draw`'s own handlers can use. */
function redraw() {
  draw()
}

/** What a database card runs on, for its header. */
const runsOn = computed(() => {
  const from = gatedFrom(props.source)
  return from ? sourceTitle(from) : ''
})

onMounted(draw)
// Not on every change of the reply: only when this block's own text or renderer changes.
watch(() => [props.name, props.source, waiting.value, block.value?.def, props.version, props.pinned?.folder, surface?.stateKey()], draw, { flush: 'post' })
onBeforeUnmount(clear)

const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
async function copy() {
  if (!(await copyText(props.source))) return
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), COPIED_MS)
}
onBeforeUnmount(() => clearTimeout(timer))

const menu = ref<{ x: number; y: number; anchor: HTMLElement } | null>(null)
function openMenu(event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const rect = anchor.getBoundingClientRect()
  menu.value = menu.value ? null : { x: rect.right - 200, y: rect.bottom + 4, anchor }
}

const looks = ref<{ x: number; y: number; anchor: HTMLElement } | null>(null)
function openLooks(event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const rect = anchor.getBoundingClientRect()
  looks.value = looks.value ? null : { x: rect.right - 240, y: rect.bottom + 4, anchor }
}

const items = computed<MenuItem[]>(() => {
  const name = heading.value || props.name
  const root = props.pinned ? props.pinned.folder : useWorkspace().root
  const list: MenuItem[] = []
  if (!props.pinned && !surface && !waiting.value && !error.value) list.push({ label: 'Expand', action: 'expand', run: expand })
  list.push({ label: showSource.value ? 'Hide source' : 'Show source', action: 'source', run: () => (showSource.value = !showSource.value) })
  if (dataFile.value && root) list.push({ label: 'Open data file', action: 'open-data', run: () => openData(root) })
  if (!surface) list.push({
    label: 'Tell the agent about this',
    action: 'tell',
    run: () => useChat().addRef(cardRef(blockKey(props.name, props.source), name, `I mean this ${props.name} card${dataFile.value ? ` (from ${dataFile.value})` : ''}.`)),
  })
  // A picture is drawn from the card's elements, which stop at a template's frame.
  if (!template.value) list.push({ label: 'Save as picture', action: 'picture', separator: true, run: () => void savePicture(card.value!, name) })
  else list.push({ label: saved.value?.muted ? 'Unmute sound' : 'Mute sound', action: 'mute', separator: true, run: () => changeLooks({ ...saved.value, muted: !saved.value?.muted }) })
  if (data.value) {
    list.push({ label: 'Copy data as CSV', action: 'copy-csv', run: () => void copyCsv(data.value!) })
    list.push({ label: 'Save data as CSV…', action: 'save-csv', run: () => void saveCsv(data.value!, name) })
  }
  return list
})

// The path is the reply's writing, so it is opened by the rules for a link in a reply.
function openData(root: string) {
  const link = replyLink(dataFile.value, root)
  if (link.kind === 'file') void openInEditor(link.path, null)
  else if (link.kind === 'outside') void openOutsideFile(link.path, null)
}

/** Show the card large over the panels, with the cards it stands with if it is in a gallery. */
function expand() {
  const own = { name: props.name, title: heading.value, source: props.source }
  const all = props.siblings?.length ? props.siblings.map((c) => ({ name: c.name, title: c.title || blockFor(c.name)?.def.title || '', source: c.source })) : [own]
  const at = Math.max(0, all.findIndex((c) => c.source === props.source && c.name === props.name))
  openCard(all, at, useWorkspace().root)
}

const pin = () => pinCard({ name: props.name, title: heading.value || props.name, source: props.source })
defineExpose({ items })
</script>

<template>
  <section
    ref="card"
    class="reply-block"
    :class="[{ framed }, placed && !stacked ? `aside-${placed}` : '', placed && stacked ? 'aside-in-gallery' : '']"
    data-tk-part="chat.block"
    :data-tk-kind="name"
    :data-tk-state="waiting ? 'drawing' : error ? 'error' : undefined"
    :data-tk-place="placed"
    :role="placed ? 'figure' : undefined"
    :aria-label="placed ? heading || name : undefined"
    :style="placed ? { '--tk-aside-width': `${asideWidth}px` } : undefined"
  >
    <header v-if="framed">
      <span class="title">{{ heading || name }}</span>
      <span class="spacer" />
      <span v-if="runsOn" class="runs-on">{{ runsOn }}</span>
      <slot name="nav" />
      <button v-if="!surface" type="button" class="tk-icon-button small" title="Expand" aria-label="Expand" :disabled="waiting || !!error" @click="expand">
        <AppIcon :icon="{ path: UI_ICONS.expand }" :size="14" />
      </button>
      <button type="button" class="tk-icon-button small" title="Card looks" aria-label="Card looks" aria-haspopup="dialog" :aria-expanded="!!looks" :disabled="waiting || !!error || !written" @click="openLooks">
        <AppIcon :icon="{ path: PANEL_ICONS.settings }" :size="14" />
      </button>
      <button v-if="!surface" type="button" class="tk-icon-button small" title="Pin to a panel" aria-label="Pin to a panel" :disabled="waiting || !!error" @click="pin">
        <AppIcon :icon="{ path: UI_ICONS.pin }" :size="14" />
      </button>
      <button type="button" class="tk-icon-button small" :aria-label="copied ? 'Copied' : 'Copy the source'" title="Copy the source" @click="copy">
        <AppIcon :icon="{ path: copied ? UI_ICONS.check : UI_ICONS.copy }" :size="14" />
      </button>
      <button type="button" class="tk-icon-button small" title="More" aria-label="More" aria-haspopup="menu" :aria-expanded="!!menu" @click="openMenu">
        <AppIcon :icon="{ path: UI_ICONS.more }" :size="14" />
      </button>
    </header>
    <div class="body">
      <div v-if="waiting" class="note" role="status">Drawing {{ name }}…</div>
      <div v-if="error" class="note error">Couldn't draw this {{ name }} block: {{ error }}</div>
      <div v-show="!waiting && !error" ref="host" class="tkb" />
      <div v-if="warning && !error" class="note warning">{{ warning }}</div>
      <pre v-if="showSource || error"><code>{{ source }}</code></pre>
    </div>
    <CardLooks v-if="looks && written" :x="looks.x" :y="looks.y" :anchor="looks.anchor" :styling="written" :saved="saved" :template="template" @close="looks = null" @change="changeLooks" />
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="items" @close="menu = null" />
  </section>
</template>

<style scoped>
.reply-block { margin: 0.8em 0; min-width: 0; }
/* The card measures itself: in a narrow column the header keeps its room for the title. */
.reply-block { container: tk-card / inline-size; }
@container tk-card (max-width: 340px) {
  header .small:not([aria-haspopup='menu']) { display: none; }
}
/* Beside the text: the paragraphs after it run past, so it is a float. A table, a code block, a
   heading or another card clears it (MessageBody.vue), so nothing is squeezed into a sliver. */
.aside-left, .aside-right { width: min(var(--tk-aside-width, 260px), 45%); margin-top: 0.3em; margin-bottom: 0.6em; }
.aside-in-gallery { margin: 0; }
.aside-right { float: right; margin-left: 1em; }
.aside-left { float: left; margin-right: 1em; }
/* Room for the heading and the menu only while it floats; the rest is in the menu. */
@container md-reply (min-width: 561px) {
  .aside-left header .tk-icon-button:not([aria-haspopup='menu']), .aside-in-gallery header .tk-icon-button:not([aria-haspopup='menu']), .aside-right header .tk-icon-button:not([aria-haspopup='menu']) { display: none; }
}
/* A narrow chat has no room for a column beside the text: the card goes between the paragraphs. */
@container md-reply (max-width: 560px) {
  .aside-left, .aside-right { float: none; width: auto; margin: 0.8em 0; }
}
.framed { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; }
header { display: flex; align-items: center; gap: 2px; min-width: 0; padding: 2px 4px 2px 10px; border-bottom: 1px solid var(--tk-border); font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); font-weight: 600; }
.title::first-letter { text-transform: uppercase; }
.spacer { flex: 1; }
.runs-on { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 4px; }
.small { min-width: 22px; height: 22px; }
.framed .body { padding: 12px; min-width: 0; }
.note { font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.error { color: var(--tk-danger); margin-bottom: 8px; }
.warning { margin-top: 8px; }
pre { margin: 8px 0 0; padding: 10px 12px; overflow-x: auto; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); font-size: calc(12px * var(--tk-text-scale)); white-space: pre-wrap; }
</style>
