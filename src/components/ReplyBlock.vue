<script setup lang="ts">
// One drawn block of a reply: the card around it (unless the block has no frame) and the
// element its renderer draws into. A block that can't be drawn shows why, above its source.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { COPIED_MS, copyText } from '../chat/copy'
import { blockContext } from '../chat/blocks/context'
import { blockFor } from '../chat/blocks/registry'
import { usePlugins } from '../stores/plugins'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ name: string; title: string; source: string; closed: boolean; streaming?: boolean }>()

const block = computed(() => blockFor(props.name))
const framed = computed(() => block.value?.def.frame !== 'none')
const heading = computed(() => props.title || block.value?.def.title || '')
/** Still being written: nothing to draw yet. */
const waiting = computed(() => !props.closed && !!props.streaming)

const host = ref<HTMLElement>()
const error = ref('')
const showSource = ref(false)
let cleanups: (() => void)[] = []

function clear() {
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
  const el = host.value
  if (!el || !block.value || waiting.value) return
  const context = blockContext(props.name, heading.value, props.source, (cleanup) => cleanups.push(cleanup))
  try {
    const cleanup = block.value.def.render(el, context)
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  } catch (e) {
    el.replaceChildren()
    error.value = e instanceof Error ? e.message : String(e)
    report(e)
  }
}

onMounted(draw)
// Not on every change of the reply: only when this block's own text or renderer changes.
watch(() => [props.name, props.source, waiting.value, block.value?.def], draw, { flush: 'post' })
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
</script>

<template>
  <section class="reply-block" :class="{ framed }" data-tk-part="chat.block" :data-tk-kind="name" :data-tk-state="waiting ? 'drawing' : error ? 'error' : undefined">
    <header v-if="framed">
      <span class="title">{{ heading || name }}</span>
      <span class="spacer" />
      <button type="button" class="tk-button small" :aria-pressed="showSource" @click="showSource = !showSource">Source</button>
      <button type="button" class="tk-button small" :aria-label="copied ? 'Copied' : 'Copy the source'" title="Copy the source" @click="copy">
        <AppIcon :icon="{ path: copied ? UI_ICONS.check : UI_ICONS.copy }" :size="14" />
      </button>
    </header>
    <div class="body">
      <div v-if="waiting" class="note" role="status">Drawing {{ name }}…</div>
      <div v-if="error" class="note error">Couldn't draw this {{ name }} block: {{ error }}</div>
      <div v-show="!waiting && !error" ref="host" class="tkb" />
      <pre v-if="showSource || error"><code>{{ source }}</code></pre>
    </div>
  </section>
</template>

<style scoped>
.reply-block { margin: 0.8em 0; min-width: 0; }
.framed { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; }
header { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 8px; border-bottom: 1px solid var(--tk-border); font-size: 12px; color: var(--tk-text-muted); }
.title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); font-weight: 600; }
.spacer { flex: 1; }
.small { flex: none; min-height: 0; padding: 1px 8px; font-size: 11px; }
.framed .body { padding: 12px; min-width: 0; }
.note { font-size: 12px; color: var(--tk-text-muted); }
.error { color: var(--tk-danger); margin-bottom: 8px; }
pre { margin: 8px 0 0; padding: 10px 12px; overflow-x: auto; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); font-size: 12px; white-space: pre-wrap; }
</style>
