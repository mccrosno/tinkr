<script setup lang="ts">
// Renders an assistant reply as Markdown. Raw HTML in the reply is escaped (html: false, see
// chat/markdown.ts), so model output can't inject markup. A fenced block with a registered
// name is drawn (ReplyBlock.vue) instead of shown as code. Web links open in the Browser
// panel or the system browser (Ctrl or middle click) and links to the folder's files open in
// the editor; every code block has a button that copies it, and a table's headings sort it.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { prefs } from '../app/preferences'
import { blockFor } from '../chat/blocks/registry'
import { splitReply } from '../chat/blocks/split'
import { COPIED_MS, copyText } from '../chat/copy'
import { highlightRevision } from '../chat/highlight'
import { replyLink } from '../chat/links'
import { replyMarkdown, userMarkdown } from '../chat/markdown'
import { sortByHeading } from '../chat/tables'
import { openInEditor, openOutsideFile } from '../app/openFile'
import { showInFileManager } from '../app/fileManager'
import { openWebLink } from '../app/openLink'
import { useNotifications } from '../stores/notifications'
import { useWorkspace } from '../stores/workspace'
import ReplyBlock from './ReplyBlock.vue'

/** `own`: the user's message, drawn as Markdown too, but with their line breaks and no reply blocks. */
const props = defineProps<{ text: string; streaming?: boolean; own?: boolean }>()
const parts = computed(() => {
  // Draw again when a language for code colors has loaded.
  void highlightRevision.value
  return splitReply(props.own ? userMarkdown : replyMarkdown, props.text, (name) => !props.own && !!blockFor(name))
})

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
// While a reply streams in, its HTML is replaced again and again: mark the new buttons.
watch(parts, mark, { flush: 'post' })

async function copyBlock(button: HTMLButtonElement) {
  const index = buttons().indexOf(button)
  const code = button.parentElement?.querySelector('code')?.textContent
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
  const link = replyLink(href, useWorkspace().root)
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

const headingAt = (e: Event) => (e.target as Element).closest<HTMLTableCellElement>('.md-part th, .tkb-media-text th')
function onKeydown(e: KeyboardEvent) {
  const heading = (e.key === 'Enter' || e.key === ' ') && headingAt(e)
  if (!heading) return
  e.preventDefault()
  sortByHeading(heading)
}

function onClick(e: MouseEvent) {
  const heading = headingAt(e)
  // A link in a heading is followed, not sorted by.
  if (heading && !linkAt(e)) sortByHeading(heading)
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
  <div ref="root" class="md" :class="{ streaming }" :data-cursor="streaming ? prefs.replyCursor.get() : undefined" @click="onClick" @auxclick="onAuxClick" @pointerdown="onPointerDown" @pointerup="onPointerUp" @keydown="onKeydown">
    <template v-for="(part, i) in parts" :key="i">
      <!-- eslint-disable-next-line vue/no-v-html -- safe: markdown-it escapes HTML (html: false) -->
      <div v-if="part.kind === 'html'" class="md-part" v-html="part.html" />
      <ReplyBlock v-else :name="part.name" :title="part.title" :source="part.source" :closed="part.closed" :streaming="streaming" />
    </template>
  </div>
</template>

<style scoped>
.md > .md-part:first-child :deep(> :first-child), .md > .reply-block:first-child { margin-top: 0; }
.md > .md-part:last-child :deep(> :last-child), .md > .reply-block:last-child { margin-bottom: 0; }
.md :deep(p), .md :deep(ul), .md :deep(ol), .md :deep(.code-block) { margin: 0.6em 0; }
.md :deep(pre) { margin: 0; background: var(--tk-code-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); padding: 10px 12px; overflow-x: auto; }
.md :deep(.code-block) { position: relative; }
/* Over the block's top corner, out of the way until the pointer or the keyboard is there. */
.md :deep(.code-copy) { position: absolute; top: 6px; right: 6px; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-popup); color: var(--tk-text-muted); opacity: 0; cursor: pointer; }
.md :deep(.code-block:hover > .code-copy),
.md :deep(.code-copy:focus-visible),
.md :deep(.code-copy[data-copied]) { opacity: 1; }
.md :deep(.code-copy:hover) { color: var(--tk-text); }
.md :deep(.code-copy svg) { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
.md :deep(.code-copy .check), .md :deep(.code-copy[data-copied] .copy) { display: none; }
.md :deep(.code-copy[data-copied] .check) { display: block; }
.md :deep(:not(pre) > code) { background: var(--tk-code-bg); border-radius: 4px; padding: 1px 5px; }
.md :deep(a) { color: var(--tk-accent); }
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
.streaming > .md-part:last-child :deep(> .code-block:last-child code)::after { content: '▍'; color: var(--tk-accent); animation: blink 1.2s steps(1) infinite; }
/* The other cursor styles (Settings > Chat > Reply cursor); every one keeps the block. */
.streaming[data-cursor='pulse'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='pulse'] > .md-part:last-child :deep(> .code-block:last-child code)::after { animation: blink 1s steps(2) infinite; }
.streaming[data-cursor='smooth'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='smooth'] > .md-part:last-child :deep(> .code-block:last-child code)::after { animation: blink 1.2s ease-in-out infinite; }
.streaming[data-cursor='steady'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='steady'] > .md-part:last-child :deep(> .code-block:last-child code)::after { animation: none; }
.streaming[data-cursor='off'] > .md-part:last-child :deep(> :last-child:not(.code-block))::after,
.streaming[data-cursor='off'] > .md-part:last-child :deep(> .code-block:last-child code)::after { content: none; }
@keyframes blink { 50% { opacity: 0; } }
</style>
