<script setup lang="ts">
// One terminal tab: an xterm.js instance wired to its shell through the terminal store.
// xterm.js does the terminal emulation (escape codes, colors, cursor, scrollback); the
// shell's bytes just pass through Rust.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { openWebLink } from '../app/openLink'
import { prefs } from '../app/preferences'
import { useAppearance } from '../stores/appearance'
import { useKeybindings } from '../stores/keybindings'
import { useTerminal } from '../stores/terminal'
import { linksIn } from '../terminal/links'
import { terminalColors, terminalFont } from '../terminal/theme'

const props = defineProps<{ tabKey: number; active: boolean }>()
const store = useTerminal()
const host = ref<HTMLElement>()

let term: Terminal | null = null
let fit: FitAddon | null = null
const cleanups: (() => void)[] = []

/** Fit the terminal to its box. Skipped while hidden (a hidden box has no size). */
function refit() {
  const el = host.value
  if (!term || !fit || !el || !el.clientWidth || !el.clientHeight) return
  fit.fit() // changes cols/rows if needed, which fires onResize below
}

/**
 * Keys xterm.js should not turn into terminal input. Returning false makes xterm
 * ignore the event, so the browser (and Tinkr's own shortcuts) still see it.
 */
function onKey(e: KeyboardEvent) {
  if (e.type !== 'keydown' || !term) return true
  const mod = e.ctrlKey || e.metaKey
  const k = e.key.toLowerCase()
  // Copy: Ctrl+Shift+C, or Ctrl+C while text is selected (as in Windows Terminal).
  // Without a selection, plain Ctrl+C still interrupts the running program.
  if (mod && k === 'c' && (e.shiftKey || term.hasSelection())) {
    if (term.hasSelection()) navigator.clipboard.writeText(term.getSelection()).catch(() => {})
    term.clearSelection()
    e.preventDefault()
    return false
  }
  // Paste: let the browser's paste event happen; xterm.js reads it from there.
  if (mod && k === 'v') return false
  // App shortcuts go to Tinkr: whatever toggles the terminal or opens a folder, and any
  // command bound with Shift or Alt (e.g. Ctrl+Shift+P) or to a function key. Other
  // Ctrl+<letter> keys stay with the shell, where readline and editors use them
  // (Ctrl+B, Ctrl+N, ...).
  const command = useKeybindings().commandForKey(e)
  if (!command) return true
  const always = command.id === 'terminal.toggle' || command.id === 'workspace.openFolder'
  const functionKey = /^F\d+$/.test(e.key)
  return !(always || functionKey || (mod && e.shiftKey) || e.altKey)
}

onMounted(async () => {
  const t = new Terminal({
    fontFamily: terminalFont(),
    fontSize: prefs.terminalFontSize.get(),
    lineHeight: 1.15,
    cursorBlink: prefs.cursorBlink.get(),
    scrollback: prefs.terminalScrollback.get(),
    theme: terminalColors(host.value),
    // A see-through theme gives the terminal a translucent background.
    allowTransparency: true,
  })
  term = t
  fit = new FitAddon()
  t.loadAddon(fit)
  // Ctrl/Cmd+click a URL to open it where Settings says links open.
  t.loadAddon(new WebLinksAddon((_event, uri) => openWebLink(uri).catch(() => {})))
  t.attachCustomKeyEventHandler(onKey)
  t.open(host.value!)
  // Links plugins asked for. The registry is read on every line, so a plugin added later works too.
  const linker = t.registerLinkProvider({
    provideLinks(y, done) {
      const line = t.buffer.active.getLine(y - 1)
      const found = line ? linksIn(line.translateToString(true)) : []
      done(
        found.length
          ? found.map((l) => ({
              range: { start: { x: l.from + 1, y }, end: { x: l.to, y } },
              text: l.text,
              decorations: { pointerCursor: true, underline: true },
              hover: (_e: MouseEvent, _text: string) => {},
              // Like web links, only with Ctrl or Cmd held.
              activate: (e: MouseEvent) => (e.ctrlKey || e.metaKey) && l.click(),
            }))
          : undefined,
      )
    },
  })
  cleanups.push(() => linker.dispose())

  // Keystrokes and pastes go to the shell; size changes tell the shell to redraw.
  const input = t.onData((data) => store.write(props.tabKey, data))
  const resized = t.onResize(({ cols, rows }) => store.resize(props.tabKey, cols, rows))
  cleanups.push(() => input.dispose(), () => resized.dispose())

  // Refit whenever the box changes size (panel resized, window resized, tab shown).
  // `requestAnimationFrame` batches a burst of resize notifications into one fit.
  let frame = 0
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(refit)
  })
  observer.observe(host.value!)
  cleanups.push(() => observer.disconnect())

  // Follow the system light/dark switch.
  const scheme = matchMedia('(prefers-color-scheme: light)')
  const recolor = () => {
    t.options.theme = terminalColors(host.value)
    const font = terminalFont()
    if (t.options.fontFamily === font) return
    t.options.fontFamily = font
    refit() // other letter widths: another number of columns
  }
  scheme.addEventListener('change', recolor)
  cleanups.push(() => scheme.removeEventListener('change', recolor))
  // ...and the theme (Appearance panel).
  cleanups.push(watch(() => useAppearance().revision, recolor))

  // ...and Settings. A new font size changes how many columns fit.
  cleanups.push(
    watch(
      () => [prefs.terminalFontSize.get(), prefs.cursorBlink.get(), prefs.terminalScrollback.get()] as const,
      ([fontSize, cursorBlink, scrollback]) => {
        Object.assign(t.options, { fontSize, cursorBlink, scrollback })
        refit()
      },
    ),
  )

  // Size the terminal to its box before starting the shell, so the first prompt is
  // drawn at the right width.
  await nextTick()
  refit()
  if (props.active) t.focus()
  await store.start(
    props.tabKey,
    { cols: t.cols, rows: t.rows },
    {
      onData: (bytes) => term?.write(bytes),
      onExit: (code) => term?.write(`\r\n\x1b[2m[Process exited with code ${code}]\x1b[0m\r\n`),
    },
  )
})

// When this tab becomes the visible one, fit it (it may have been resized while
// hidden) and put the keyboard focus in it.
watch(
  () => props.active,
  async (active) => {
    if (!active) return
    await nextTick()
    refit()
    // It may now be somewhere with other colors.
    if (term) term.options.theme = terminalColors(host.value)
    term?.focus()
  },
)

onBeforeUnmount(() => {
  for (const c of cleanups) c()
  term?.dispose()
  term = null
  fit = null
})

defineExpose({ focus: () => term?.focus() })
</script>

<template>
  <div class="terminal-view">
    <div ref="host" class="host" :data-testid="`terminal-${tabKey}`" />
  </div>
</template>

<style scoped>
.terminal-view { height: 100%; padding: 4px 0 0 10px; background: var(--tk-bg); }
.host { height: 100%; }
/* xterm.js draws its own scrollbar area; match the panel background. */
.host :deep(.xterm-viewport) { background-color: var(--tk-bg) !important; }
/* Its slider fills a 14px lane; clip it to the 6px pill the other scrollbars show.
   (Its colors come from the terminal theme, terminal/theme.ts.) */
.host :deep(.xterm-scrollable-element > .scrollbar.vertical > .slider) { clip-path: inset(0 4px round 999px); }
</style>
