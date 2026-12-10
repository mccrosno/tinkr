<script setup lang="ts">
// The bar under the title bar while Tinkr is in safe mode (plugins/safeMode.ts).
import { SAFE_MODE_KEYS, setSafeMode } from '../plugins/safeMode'
import { usePlugins } from '../stores/plugins'

const plugins = usePlugins()
const show = () => void plugins.executeCommand('view.plugins').catch(() => {}) // logged to the Console
</script>

<template>
  <div v-if="plugins.safeMode" class="safe-mode" data-tk-part="safemode" role="status" data-testid="safe-mode">
    <span>
      <strong>Safe mode.</strong>
      {{ plugins.safeMode === 'crashes' ? "Tinkr didn't finish starting twice in a row, so plugins are off." : 'Plugins are off, and the System theme is showing.' }}
      Turn them on one at a time to find a broken one. Close and reopen Tinkr for a completely clean start.
    </span>
    <button type="button" class="tk-button" @click="show">Plugins</button>
    <button type="button" class="tk-button primary" :title="SAFE_MODE_KEYS" @click="setSafeMode(false)">Leave safe mode</button>
  </div>
</template>

<style scoped>
.safe-mode { display: flex; flex: none; align-items: center; gap: 8px; margin: 0 var(--tk-gap) var(--tk-gap); padding: 6px 12px; border: 1px solid var(--tk-warn); border-radius: var(--tk-radius-sm); background: var(--tk-popup); font-size: calc(13px * var(--tk-text-scale)); }
span { flex: 1; min-width: 0; }
</style>
