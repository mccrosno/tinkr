<script setup lang="ts">
// The bottom panel: a tab per terminal, plus new/close/hide buttons. Every tab's view
// stays mounted (hidden with v-show), so switching tabs or hiding the panel keeps
// each shell's screen and scrollback.
import { terminalFolder } from '../app/terminalFolder'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { useKeybindings } from '../stores/keybindings'
import { useTerminal } from '../stores/terminal'
import { useWorkspace } from '../stores/workspace'
import AppIcon from './AppIcon.vue'
import TerminalView from './TerminalView.vue'

const term = useTerminal()
const keys = useKeybindings()
const ws = useWorkspace()

async function newTerminal() {
  term.create(await terminalFolder(ws.root))
}
</script>

<template>
  <section class="terminal-panel" data-testid="terminal-panel" data-tk-part="terminal">
    <header class="bar">
      <div class="tabs tk-thin-scrollbar" role="tablist" aria-label="Terminals">
        <div
          v-for="t in term.tabs"
          :key="t.key"
          class="tab"
          role="tab"
          :aria-selected="t.key === term.activeKey"
          :title="t.pid ? `${t.cwd} (process ${t.pid})` : t.cwd"
          :data-key="t.key"
          @click="term.activeKey = t.key"
        >
          <span class="name">{{ t.title }}</span>
          <span v-if="t.status === 'exited'" class="badge" :title="`Exited with code ${t.exitCode}`">exited</span>
          <span v-else-if="t.status === 'failed'" class="badge bad">failed</span>
          <button class="close" :aria-label="`Close ${t.title}`" title="Close (kills the shell)" @click.stop="term.close(t.key)">
            <AppIcon :icon="{ path: UI_ICONS.close }" :size="12" />
          </button>
        </div>
      </div>
      <button class="tk-icon-button" title="New terminal" aria-label="New terminal" @click="newTerminal">
        <AppIcon :icon="{ path: UI_ICONS.plus }" />
      </button>
      <span class="spacer" />
      <button class="tk-icon-button" :title="keys.hint('Hide terminal', 'terminal.toggle')" aria-label="Hide terminal" @click="term.visible = false">
        <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="16" />
      </button>
    </header>
    <div class="views">
      <div v-if="!term.tabs.length" class="tk-empty">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path :d="PANEL_ICONS.terminal" />
        </svg>
        <strong>No terminal running</strong>
        <button class="tk-button primary" @click="newTerminal">New terminal</button>
      </div>
      <template v-else v-for="t in term.tabs" :key="t.key">
        <p v-if="t.status === 'failed'" v-show="t.key === term.activeKey" class="error" role="alert">
          Couldn't start a shell: {{ t.error }}
        </p>
        <TerminalView v-else v-show="t.key === term.activeKey" :tab-key="t.key" :active="term.visible && t.key === term.activeKey" />
      </template>
    </div>
  </section>
</template>

<style scoped>
.terminal-panel { display: flex; flex-direction: column; min-height: 0; }
.bar { display: flex; align-items: stretch; gap: 2px; min-height: 34px; padding: 0 6px; border-bottom: 1px solid var(--tk-border); font-size: calc(12.5px * var(--tk-text-scale)); }
.tabs { display: flex; min-width: 0; overflow-x: auto; }
.tab { display: flex; align-items: center; gap: 6px; padding: 4px 6px 4px 10px; color: var(--tk-text-muted); border-bottom: 2px solid transparent; cursor: pointer; white-space: nowrap; }
.tab[aria-selected='true'] { color: var(--tk-text); border-bottom-color: var(--tk-accent); }
.badge { font-size: calc(11px * var(--tk-text-scale)); padding: 0 5px; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); color: var(--tk-text-muted); }
.badge.bad { color: var(--tk-danger); background: var(--tk-danger-bg); }
.close { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: min(4px, var(--tk-radius-control)); background: none; color: var(--tk-text-muted); opacity: 0; }
.tab[aria-selected='true'] .close, .tab:hover .close, .close:focus-visible { opacity: 1; }
.close:hover { background: var(--tk-surface-2); color: var(--tk-text); }
.bar > .tk-icon-button { align-self: center; }
.spacer { flex: 1; }
.views { flex: 1; min-height: 0; }
.error { margin: 0; padding: 10px 12px; color: var(--tk-danger); font-size: calc(13px * var(--tk-text-scale)); }
.tk-empty svg { width: 40px; height: 40px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; color: var(--tk-text-muted); }
</style>
