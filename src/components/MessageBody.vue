<script setup lang="ts">
// Renders an assistant reply as Markdown. Raw HTML in the reply is escaped (html: false),
// so model output can't inject markup. Web links open in the Browser panel or the system
// browser (Ctrl or middle click) and links to the folder's files open in the editor; every code block has a button that copies it.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import MarkdownIt from 'markdown-it'
import { UI_ICONS } from '../builtins/icons'
import { COPIED_MS, copyText } from '../chat/copy'
import { linkRemoteImages } from '../chat/images'
import { linkFullAddressesOnly, replyLink } from '../chat/links'
import { openInEditor, openOutsideFile } from '../app/openFile'
import { openWebLink } from '../app/openLink'
import { useNotifications } from '../stores/notifications'
import { useWorkspace } from '../stores/workspace'

const md = new MarkdownIt({ html: false, linkify: true, breaks: false })
// Nothing in a reply is fetched just by showing it.
linkRemoteImages(md)
linkFullAddressesOnly(md)

// The button is part of the rendered HTML (a component can't go inside `v-html`); it
// holds both icons, and CSS shows one.
const icon = (name: 'copy' | 'check') => `<svg class="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${UI_ICONS[name]}"/></svg>`
const BUTTON = `<button type="button" class="code-copy" aria-label="Copy code" title="Copy code">${icon('copy')}${icon('check')}</button>`
// Both kinds of code block: fenced (```) and indented.
for (const kind of ['fence', 'code_block'] as const) {
  const render = md.renderer.rules[kind]!
  md.renderer.rules[kind] = (...args) => `<div class="code-block">${BUTTON}${render(...args)}</div>`
}

const props = defineProps<{ text: string; streaming?: boolean }>()
const html = computed(() => md.render(props.text))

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
watch(html, mark, { flush: 'post' })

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
  if (link.kind === 'file') return openInEditor(link.path, link.line)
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

function onClick(e: MouseEvent) {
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
  <!-- eslint-disable-next-line vue/no-v-html -- safe: markdown-it escapes HTML (html: false) -->
  <div ref="root" class="md" :class="{ streaming }" @click="onClick" @auxclick="onAuxClick" @pointerdown="onPointerDown" @pointerup="onPointerUp" v-html="html" />
</template>

<style scoped>
.md :deep(> :first-child) { margin-top: 0; }
.md :deep(> :last-child) { margin-bottom: 0; }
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
/* A table wider than the panel scrolls sideways instead of squeezing its columns. */
.md :deep(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
/* The message breaks words anywhere (overflow-wrap: anywhere), which would let the table
   shrink each cell to one letter wide; cells break only between words. */
.md :deep(th), .md :deep(td) { border: 1px solid var(--tk-border); padding: 4px 8px; overflow-wrap: normal; word-break: normal; }
/* The typing cursor: after the last thing written, inside it if that's a code block. */
.streaming :deep(> :last-child:not(.code-block))::after,
.streaming :deep(> .code-block:last-child code)::after { content: '▍'; color: var(--tk-accent); animation: blink 1s steps(2) infinite; }
@keyframes blink { 50% { opacity: 0; } }
</style>
