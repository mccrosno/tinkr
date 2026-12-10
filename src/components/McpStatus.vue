<script setup lang="ts">
// Under the message box: a small dot when one of Claude Code's MCP servers needs signing in
// (amber) or has failed (red), and the card `/mcp` or the dot opens, listing each server.
// Status only; servers are set up in Claude Code itself. See stores/mcp.ts.
import { computed, nextTick, ref, watch } from 'vue'
import type { McpServerInfo } from '../agent/types'
import { UI_ICONS } from '../builtins/icons'
import { STATE_LABELS, problemsOf, useMcp } from '../stores/mcp'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

const mcp = useMcp()
const anchor = ref<HTMLElement>()
const at = ref({ x: 0, y: 0 })

/** The card opens upwards from just under the message box, at its right. */
function place() {
  const r = anchor.value?.getBoundingClientRect()
  if (r) at.value = { x: r.right - 300, y: r.top - 4 }
}
watch(
  () => mcp.open,
  (open) => open && nextTick(place),
  { immediate: true },
)

const problems = computed(() => problemsOf(mcp.servers ?? []))
const dotTip = computed(() => {
  const n = problems.value.length
  const failed = problems.value.filter((s) => s.status === 'failed').length
  const what = failed ? `${failed} failed` : `${n} need${n === 1 ? 's' : ''} sign-in`
  return `MCP servers: ${what}. Click to see them.`
})

function tip(s: McpServerInfo) {
  if (s.status === 'failed') return s.error ? `Failed: ${s.error}` : 'Failed to connect'
  if (s.status === 'needs-auth') return s.scope === 'claudeai' ? "Connect it in claude.ai's connector settings" : 'Sign in from Claude Code in a terminal: run claude, then /mcp'
  if (s.status === 'connected') return s.tools ? `${s.tools} tool${s.tools === 1 ? '' : 's'}` : 'Connected'
  if (s.status === 'pending') return 'Still connecting'
  return 'Turned off in Claude Code'
}
</script>

<template>
  <div ref="anchor" class="mcp-anchor">
    <button v-if="mcp.showDot" type="button" class="dot-button" :title="dotTip" :aria-label="dotTip" data-testid="mcp-dot" @click="mcp.show()">
      <span class="dot" :class="mcp.level" aria-hidden="true" />MCP
    </button>
  </div>
  <PopupBox v-if="mcp.open && mcp.isClaude" :x="at.x" :y="at.y" above :anchor="anchor" role="dialog" label="MCP servers" class="mcp-card" data-testid="mcp-card" @close="mcp.close()">
    <div class="head">
      <b>MCP servers</b>
      <button type="button" class="icon" :class="{ spinning: mcp.loading }" :disabled="mcp.loading" title="Check again" aria-label="Check again" @click="mcp.refresh()">
        <AppIcon :icon="{ path: UI_ICONS.refresh }" :size="14" />
      </button>
    </div>
    <p v-if="mcp.error" class="bad" role="alert">{{ mcp.error }}</p>
    <p v-else-if="!mcp.servers" class="muted">Checking…</p>
    <p v-else-if="!mcp.servers.length" class="muted">Claude Code has no MCP servers here.</p>
    <ul v-if="mcp.servers?.length" class="list">
      <li v-for="s in mcp.servers" :key="s.name" :title="tip(s)">
        <span class="dot" :class="s.status" aria-hidden="true" />
        <span class="name">{{ s.name }}</span>
        <span class="state">{{ STATE_LABELS[s.status] }}</span>
      </li>
    </ul>
    <p class="muted small">Add or change servers in Claude Code (<code>claude mcp</code>).</p>
  </PopupBox>
</template>

<style scoped>
.mcp-anchor { display: flex; justify-content: flex-end; max-width: 720px; margin: 0 auto; }
.dot-button { display: inline-flex; align-items: center; gap: 4px; margin: 3px 4px -9px 0; padding: 0 4px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); line-height: calc(16px * var(--tk-text-scale)); cursor: pointer; }
.dot-button:hover { background: var(--tk-surface-2); color: var(--tk-text); }
.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-text-muted); }
.dot.connected { background: var(--tk-ok); }
.dot.needs-auth { background: var(--tk-warn); }
.dot.failed { background: var(--tk-danger); }
.dot.pending { background: var(--tk-accent); }
.mcp-card { display: flex; flex-direction: column; gap: 6px; width: min(300px, calc(100vw - 16px)); padding: 8px 10px; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.icon { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); cursor: pointer; }
.icon:hover:not(:disabled) { background: var(--tk-surface-2); color: var(--tk-text); }
.icon.spinning :deep(svg) { animation: spin calc(1s * var(--tk-motion-loop)) linear infinite; }
@keyframes spin { to { rotate: 360deg; } }
@media (prefers-reduced-motion: reduce) { .icon.spinning :deep(svg) { animation: none; } }
p { margin: 0; }
.muted { color: var(--tk-text-muted); }
.small { font-size: calc(11.5px * var(--tk-text-scale)); }
.bad { color: var(--tk-danger); font-size: calc(12.5px * var(--tk-text-scale)); }
.list { display: flex; flex-direction: column; gap: 1px; max-height: 260px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.list li { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 2px 0; font-size: calc(12.5px * var(--tk-text-scale)); }
.name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.state { flex: none; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
</style>
