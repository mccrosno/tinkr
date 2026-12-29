<script setup lang="ts">
// Renders an assistant reply as Markdown. Raw HTML in the reply is escaped (html: false, see
// chat/markdown.ts), so model output can't inject markup. A fenced block with a registered
// name is drawn (ReplyBlock.vue) instead of shown as code. Web links open in the Browser
// panel or the system browser (Ctrl or middle click) and links to the folder's files open in
// the editor; every code block has a button that copies it, and a table's headings sort it.
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { prefs } from '../app/preferences'
import { blockFor } from '../chat/blocks/registry'
import { flowLook } from '../chat/blocks/flowLayout'
import { hoverCardFor } from '../chat/blocks/hover'
import { ask, type RenderEnv } from '../chat/inline/rule'
import { inlineFor, inlineRevision } from '../chat/inline/registry'
import { CARD_SURFACE } from '../chat/cardSurface'
import { CHAT_SCOPE } from '../chat/renderScope'
import { groupBlocks, splitReply } from '../chat/blocks/split'
import { layoutRevision, layoutRules, layoutFor } from '../chat/layouts/registry'
import { applyReplyTree, treeRevision } from '../chat/layouts/tree'
import { COPIED_MS, copyText } from '../chat/copy'
import { highlightRevision } from '../chat/highlight'
import { replyLink } from '../chat/links'
import { documentMarkdown, replyMarkdown, userMarkdown } from '../chat/markdown'
import { drawPicture } from '../chat/blocks/context'
import { fromFolder } from '../chat/documentLinks'
import { sortByHeading } from '../chat/tables'
import { openInEditor, openOutsideFile } from '../app/openFile'
import { showInFileManager } from '../app/fileManager'
import { openWebLink } from '../app/openLink'
import { useNotifications } from '../stores/notifications'
import { useWorkspace } from '../stores/workspace'
import AsideGallery from './AsideGallery.vue'
import CardGallery from './CardGallery.vue'
import ReplyBlock from './ReplyBlock.vue'
import ReplyLayout from './ReplyLayout.vue'

/**
 * `own`: the user's message, drawn as Markdown too, but with their line breaks and no reply
 * blocks. `base`: a Markdown file being previewed, in this folder: no reply blocks, links
 * and pictures start from there.
 */
const props = defineProps<{ text: string; streaming?: boolean; own?: boolean; base?: string }>()
/** The chat these messages are in, when there is one (ChatView provides it). */
const scope = inject(CHAT_SCOPE, null)
/** Set when a plugin draws a reply in its own element (`api.chat.render`). */
const surface = inject(CARD_SURFACE, undefined)
// Flow charts draw their crossings the way the setting says (set before any card is drawn).
watch(() => prefs.flowCrossing.get(), (crossing) => (flowLook.crossing = crossing), { immediate: true })
const parts = computed(() => {
  // Draw again when a language for code colors has loaded, or a plugin's inline mark came or went.
  void highlightRevision.value
  void inlineRevision()
  const md = props.base !== undefined ? documentMarkdown : props.own ? userMarkdown : replyMarkdown
  const env: RenderEnv = { chat: scope?.value ?? null, surface: props.base !== undefined ? 'document' : props.own ? 'user' : 'reply' }
  // Only a reply's own text has layouts: not what the user wrote, nor a file being previewed.
  const reply = !props.own && props.base === undefined
  void layoutRevision()
  void treeRevision()
  const isBlock = (name: string) => reply && !!blockFor(name)
  const found = splitReply(md, props.text, isBlock, env, reply ? layoutRules : undefined)
  return reply ? applyReplyTree(found, scope?.value ?? null, { isBlock, isLayout: (name) => !!layoutFor(name) }) : found
})

const rows = computed(() =>
  groupBlocks(
    parts.value,
    (name) => blockFor(name)?.def.frame !== 'none',
    // A block with no frame is part of the text already; a few others need the whole width.
    (name) => blockFor(name)?.def.frame !== 'none' && blockFor(name)?.def.aside !== false,
  ),
)

const root = ref<HTMLElement>()
/** Which code block was just copied, counting from the top. */
let copied: number | null = null
let timer: ReturnType<typeof setTimeout> | undefined

const buttons = () => [...(root.value?.querySelectorAll<HTMLButtonElement>('.code-copy') ?? [])]
function mark() {
  buttons().forEach((button, i) => {
    const done = i === copied
    button.toggleAttribute('data-copied', done)
    button.ariaLabel = button.title = done ? 'Copied' : 'Copy code'
  })
}

/** The Markdown blocks being read as documents, counting from the top. */
const previewed = new Set<number>()
const markdownBlocks = () => [...(root.value?.querySelectorAll<HTMLElement>('.code-block[data-markdown]') ?? [])].filter((b) => !b.closest('.md-preview'))

function showPreviews() {
  markdownBlocks().forEach((block, i) => {
    const on = previewed.has(i)
    const button = block.querySelector<HTMLButtonElement>(':scope > .code-preview')!
    button.setAttribute('aria-pressed', String(on))
    button.ariaLabel = button.title = on ? 'Show the source' : 'Preview this Markdown'
    block.querySelector<HTMLElement>(':scope > pre')!.hidden = on
    const shown = block.querySelector(':scope > .md-preview')
    if (!on) return shown?.remove()
    if (shown) return
    const preview = document.createElement('div')
    preview.className = 'md-preview'
    // Safe as HTML: this renderer escapes any in the text. Card fences in it stay code.
    preview.innerHTML = replyMarkdown.render(block.querySelector(':scope > pre code')?.textContent ?? '')
    block.append(preview)
  })
}
function togglePreview(button: HTMLElement) {
  const i = markdownBlocks().indexOf(button.parentElement!)
  if (i < 0) return
  if (!previewed.delete(i)) previewed.add(i)
  showPreviews()
}

let pictures: (() => void)[] = []
const dropPictures = () => pictures.splice(0).forEach((cleanup) => cleanup())
/** Fill the places a previewed file has for its pictures. */
function showPictures() {
  if (props.base === undefined) return
  dropPictures()
  for (const place of root.value?.querySelectorAll<HTMLElement>('.md-picture') ?? []) {
    drawPicture(place, fromFolder(props.base, place.dataset.src ?? ''), place.dataset.alt ?? '', (cleanup) => pictures.push(cleanup), surface)
  }
}

// While a reply streams in, its HTML is replaced again and again: mark the new buttons.
watch(parts, () => {
  mark()
  showPreviews()
}, { flush: 'post' })
// Only when the document's HTML really changed: drawing the same places twice would drop pictures still shown.
watch(() => parts.value.map((p) => (p.kind === 'html' ? p.html : '')).join(''), showPictures, { flush: 'post' })
onMounted(showPictures)
onBeforeUnmount(dropPictures)

async function copyBlock(button: HTMLButtonElement) {
  const index = buttons().indexOf(button)
  const code = button.parentElement?.querySelector(':scope > pre code')?.textContent
  // Markdown ends a block with a line break, which pasting into a terminal would run.
  if (code === undefined || code === null || !(await copyText(code.replace(/\n$/, '')))) return
  copied = index
  mark()
  clearTimeout(timer)
  timer = setTimeout(() => {
    copied = null
    mark()
  }, COPIED_MS)
}
onBeforeUnmount(() => clearTimeout(timer))

async function followLink(href: string, outside = false) {
  const link = replyLink(props.base === undefined ? href : fromFolder(props.base, href), useWorkspace().root)
  const say = (text: string) => useNotifications().show({ level: 'warn', text })
  if (link.kind === 'web') return openWebLink(link.url, { outside }).catch(() => say(`Couldn't open ${link.url}`))
  if (link.kind === 'outside') return openOutsideFile(link.path, link.line)
  if (link.kind === 'file') return outside ? void showInFileManager(link.path) : openInEditor(link.path, link.line)
}

const buttonAt = (e: Event) => (e.target as Element).closest<HTMLButtonElement>('.code-copy')

// With the mouse, a button works on press and release, not on `click`: if the HTML is
// replaced in between (a streaming reply), the two land on different elements and there
// is no click.
let pressed = false
function onPointerDown(e: PointerEvent) {
  pressed = e.button === 0 && !!buttonAt(e)
}
function onPointerUp(e: PointerEvent) {
  const button = pressed && buttonAt(e)
  pressed = false
  if (button) void copyBlock(button)
}

// A plugin's inline marks (`tag:Fire`) are drawn as plain elements that carry no handlers, since
// the HTML is replaced as a reply streams in. Hovering or pressing one is handled here for all
// of them, and asks the plugin that registered the mark.
const markAt = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>('[data-tk-part~="chat.inline"]') ?? null
const markOf = (mark: HTMLElement) => {
  const entry = inlineFor(mark.dataset.tkInline ?? '')
  const value = mark.dataset.tkValue
  return entry && value !== undefined ? { def: entry.def, value } : null
}
const markHover = hoverCardFor((cleanup) => onBeforeUnmount(cleanup))
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')
function showMark(e: Event) {
  const mark = markAt(e)
  const found = mark && markOf(mark)
  if (!mark || !found?.def.hover) return
  const content = ask(() => found.def.hover!(found.value, scope?.value ?? null))
  if (!content || !Array.isArray(content.rows)) return markHover.hide()
  const box = mark.getBoundingClientRect()
  markHover.show(
    { x: box.left, y: box.bottom + 4 },
    {
      title: text(content.title, 120) || undefined,
      rows: content.rows.slice(0, 20).map((row) => ({ label: text(row?.label, 120), value: row?.value === undefined ? undefined : text(row.value, 200), color: typeof row?.color === 'string' ? row.color : undefined })),
    },
  )
}
function hideMark(e: Event) {
  const mark = markAt(e)
  // Moving within the same mark doesn't hide it.
  if (mark && !((e as MouseEvent).relatedTarget instanceof Node && mark.contains((e as MouseEvent).relatedTarget as Node))) markHover.hide()
}
function pressMark(mark: HTMLElement) {
  const found = markOf(mark)
  if (found?.def.onClick) ask(() => found.def.onClick!(found.value, scope?.value ?? null))
}

const headingAt = (e: Event) => (e.target as Element).closest<HTMLTableCellElement>('.md-part th, .tkb-media-text th')
function onKeydown(e: KeyboardEvent) {
  const mark = (e.key === 'Enter' || e.key === ' ') && markAt(e)
  if (mark && markOf(mark)?.def.onClick) {
    e.preventDefault()
    return pressMark(mark)
  }
  const heading = (e.key === 'Enter' || e.key === ' ') && headingAt(e)
  if (!heading) return
  e.preventDefault()
  sortByHeading(heading)
}

function onClick(e: MouseEvent) {
  const mark = markAt(e)
  if (mark && markOf(mark)?.def.onClick) return pressMark(mark)
  const heading = headingAt(e)
  // A link in a heading is followed, not sorted by.
  if (heading && !linkAt(e)) sortByHeading(heading)
  const preview = (e.target as Element).closest<HTMLElement>('.code-preview')
  if (preview) return togglePreview(preview)
  const button = buttonAt(e)
  // `detail` 0: pressed with the keyboard, so no pointer events came before it.
  if (button && e.detail === 0) void copyBlock(button)
  const a = linkAt(e)
  if (!a) return
  e.preventDefault()
  // The address as written: `a.href` puts the app's own address before a relative path.
  void followLink(a.getAttribute('href') ?? '', e.ctrlKey || e.metaKey)
}
const linkAt = (e: Event) => (e.target as Element).closest('a')
// A middle click would otherwise open the address in a window of its own.
function onAuxClick(e: MouseEvent) {
  const a = linkAt(e)
  if (!a) return
  e.preventDefault()
  // Middle click: the system browser.
  if (e.button === 1) void followLink(a.getAttribute('href') ?? '', true)
}
</script>

<template>
  <div ref="root" class="md" :class="{ streaming, replies: !own && base === undefined }" :data-cursor="streaming ? prefs.replyCursor.get() : undefined" @click="onClick" @auxclick="onAuxClick" @pointerdown="onPointerDown" @pointerup="onPointerUp" @keydown="onKeydown" @pointerover="showMark" @pointerout="hideMark" @focusin="showMark" @focusout="hideMark">
    <template v-for="row in rows" :key="row.key">
      <!-- eslint-disable-next-line vue/no-v-html -- safe: markdown-it escapes HTML (html: false) -->
      <div v-if="row.kind === 'html'" class="md-part" v-html="row.html" />
      <CardGallery v-else-if="row.kind === 'cards'" :cards="row.cards" :streaming="streaming" />
      <AsideGallery v-else-if="row.kind === 'asides'" :blocks="row.blocks" :streaming="streaming" />
      <ReplyLayout v-else-if="row.kind === 'layout'" :row="row" :streaming="streaming" />
      <ReplyBlock v-else v-bind="row.block" :streaming="streaming" />
    </template>
  </div>
</template>

<style scoped>
/* A reply can place a card beside its text (a float), and the chat's width decides whether
   that has room (ReplyBlock.vue asks this box). Not the user's own bubbles, which shrink to
   fit their text: this containment would give them no width. The box contains its floats. */
.md.replies { container: md-reply / inline-size; }
/* What a card beside the text must not be squeezed against: it clears it. A list is its own
   block, so its bullets stay beside the text and not under the card. */
.md.replies :deep(h1), .md.replies :deep(h2), .md.replies :deep(h3), .md.replies :deep(h4), .md.replies :deep(h5), .md.replies :deep(h6),
.md.replies :deep(hr), .md.replies :deep(table), .md.replies :deep(.code-block), .md.replies :deep(.math-block) { clear: both; }
.md.replies :deep(ul), .md.replies :deep(ol) { display: flow-root; }
.md.replies > .card-gallery, .md.replies > .reply-block:not(.aside-left):not(.aside-right) { clear: both; }
.md > .md-part:first-child :deep(> :first-child), .md > .reply-block:first-child, .md > .card-gallery:first-child { margin-top: 0; }
.md > .md-part:last-child :deep(> :last-child), .md > .reply-block:last-child, .md > .card-gallery:last-child { margin-bottom: 0; }
.md :deep(p), .md :deep(ul), .md :deep(ol), .md :deep(.code-block) { margin: 0.6em 0; }
.md :deep(pre) { margin: 0; background: var(--tk-code-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); padding: 10px 12px; overflow-x: auto; }
.md :deep(.code-block) { position: relative; }
/* Over the block's top corner, out of the way until the pointer or the keyboard is there. */
.md :deep(.code-copy) { position: absolute; top: 6px; right: 6px; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-popup); color: var(--tk-text-muted); opacity: 0; cursor: pointer; }
.md :deep(.code-block:hover > .code-copy),
.md :deep(.code-copy:focus-visible),
.md :deep(.code-copy[data-copied]) { opacity: 1; }
.md :deep(.code-copy:hover) { color: var(--tk-text); }
/* The preview button sits beside the copy button and looks like it. */
.md :deep(.code-preview) { position: absolute; z-index: 1; top: 6px; right: 38px; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-popup); color: var(--tk-text-muted); opacity: 0; cursor: pointer; }
.md :deep(.code-block:hover > .code-preview),
.md :deep(.code-preview:focus-visible),
.md :deep(.code-preview[aria-pressed='true']) { opacity: 1; }
.md :deep(.code-preview:hover) { color: var(--tk-text); }
.md :deep(.code-preview svg) { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
.md :deep(.code-preview svg.code), .md :deep(.code-preview[aria-pressed='true'] svg.preview) { display: none; }
.md :deep(.code-preview[aria-pressed='true'] svg.code) { display: block; }
.md :deep(.md-preview) { min-width: 0; padding: 4px 14px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); }
.md :deep(.md-preview > .code-block:first-child), .md :deep(.md-preview > :first-child) { margin-top: 0.6em; }
/* Not while it is still being written. */
.streaming > .md-part:last-child :deep(> .code-block:last-child > .code-preview) { display: none; }
.md :deep(.md-picture img) { max-width: 100%; vertical-align: middle; }
.md :deep(.code-copy svg) { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
.md :deep(.code-copy .check), .md :deep(.code-copy[data-copied] .copy) { display: none; }
.md :deep(.code-copy[data-copied] .check) { display: block; }
.md :deep(:not(pre) > code) { background: var(--tk-code-bg); border-radius: min(4px, var(--tk-radius-sm)); padding: 1px 5px; }
.md :deep(a) { color: var(--tk-accent); }
/* A plugin's inline mark: it styles it (data-tk-part="chat.inline"); one with something to do is reachable. */
.md :deep([data-tk-part~='chat.inline'][tabindex]) { cursor: pointer; }
.md :deep([data-tk-part~='chat.inline']:focus-visible) { outline: 2px solid var(--tk-accent); outline-offset: 1px; border-radius: 3px; }
.md :deep(blockquote) { margin: 0.6em 0; padding-left: 12px; border-left: 3px solid var(--tk-border); color: var(--tk-text-muted); }
/* A table is a card like a reply block. Wider than the panel, it scrolls sideways instead
   of squeezing its columns. */
.md :deep(table) { display: block; width: fit-content; max-width: 100%; margin: 0.8em 0; overflow-x: auto; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); border-spacing: 0; background: var(--tk-surface); }
/* The message breaks words anywhere (overflow-wrap: anywhere), which would let the table
   shrink each cell to one letter wide; cells break only between words. */
.md :deep(th), .md :deep(td) { border-bottom: 1px solid var(--tk-border); padding: 6px 12px; text-align: left; overflow-wrap: normal; word-break: normal; }
.md :deep(tbody tr:last-child td) { border-bottom: 0; }
.md :deep(th) { cursor: pointer; user-select: none; }
.md :deep(th:hover) { background: var(--tk-surface-2); }
.md :deep(th[aria-sort='ascending'])::after { content: ' ↑'; color: var(--tk-accent); }
.md :deep(th[aria-sort='descending'])::after { content: ' ↓'; color: var(--tk-accent); }
.md :deep(.math-block) { margin: 0.8em 0; overflow-x: auto; overflow-y: hidden; }
/* The typing cursor: after the last thing written, inside it if that's a code block. A
   block being written says so itself. */
.streaming > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming > .md-part:last-child :deep(> .code-block:last-child code)::after { content: '▍'; color: var(--tk-accent); animation: blink calc(1.2s * var(--tk-motion-loop)) steps(1) infinite; }
/* The other cursor styles (Settings > Chat > Reply cursor); every one keeps the block. */
.streaming[data-cursor='pulse'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='pulse'] > .md-part:last-child :deep(> .code-block:last-child code)::after { animation: blink calc(1s * var(--tk-motion-loop)) steps(2) infinite; }
.streaming[data-cursor='smooth'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='smooth'] > .md-part:last-child :deep(> .code-block:last-child code)::after { animation: blink calc(1.2s * var(--tk-motion-loop)) ease-in-out infinite; }
.streaming[data-cursor='steady'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='steady'] > .md-part:last-child :deep(> .code-block:last-child code)::after { animation: none; }
.streaming[data-cursor='off'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='off'] > .md-part:last-child :deep(> .code-block:last-child code)::after { content: none; }
@keyframes blink { 50% { opacity: 0; } }
</style>
