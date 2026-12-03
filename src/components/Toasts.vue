<script setup lang="ts">
// Short messages in the bottom-right corner (plugins' api.notifications, load errors).
import { useNotifications, type ToastAction } from '../stores/notifications'

const notes = useNotifications()

function press(id: number, action: ToastAction) {
  action.run()
  if (!action.keepOpen) notes.dismiss(id)
}
</script>

<template>
  <div class="toasts" aria-live="polite">
    <div v-for="t in notes.toasts" :key="t.id" :class="['toast', t.level]" role="status" data-testid="toast" data-tk-part="toast" :data-tk-state="t.level">
      <div class="body">
        <strong v-if="t.source">{{ t.source }}</strong>
        <span>{{ t.text }}</span>
        <div v-if="t.actions?.length" class="actions">
          <button v-for="(a, i) in t.actions" :key="i" class="tk-button" @click="press(t.id, a)">{{ a.label }}</button>
        </div>
      </div>
      <button class="close" aria-label="Dismiss" @click="notes.dismiss(t.id)">×</button>
    </div>
  </div>
</template>

<style scoped>
.toasts { position: fixed; right: 12px; bottom: 14px; z-index: 900; display: flex; flex-direction: column; gap: 8px; max-width: min(420px, 80vw); }
.toast { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; background: var(--tk-popup); border: 1px solid var(--tk-border); border-left: 3px solid var(--tk-accent); border-radius: var(--tk-radius-sm); box-shadow: var(--tk-shadow); font-size: 13px; }
.toast.warn { border-left-color: var(--tk-warn); }
.toast.error { border-left-color: var(--tk-danger); }
.actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; overflow-wrap: anywhere; }
.close { border: 0; background: none; color: var(--tk-text-muted); font-size: 15px; line-height: 1; padding: 0 2px; }
.close:hover { color: var(--tk-text); }
</style>
