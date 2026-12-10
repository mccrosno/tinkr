<script setup lang="ts">
// One alert's content: icon, words, the plugin's own content, a field, buttons, the close
// button and the time bar. `Alerts.vue` puts it in a toast's corner or over a backdrop.
import type { Directive } from 'vue'
import { useNotifications, type Alert, type ToastAction } from '../stores/notifications'

const props = defineProps<{ alert: Alert }>()
const notes = useNotifications()

function press(action: ToastAction) {
  action.run()
  if (!action.keepOpen) notes.dismiss(props.alert.id, 'button')
}

/** Enter in a one-line field presses the confirm button. */
function enter() {
  const confirm = props.alert.actions?.find((a) => a.kind === 'confirm')
  if (confirm) press(confirm)
}

type Content = HTMLElement & { tidy?: () => void }

function draw(el: Content, mount: Alert['mount']) {
  const tidy = mount?.(el)
  el.tidy = typeof tidy === 'function' ? tidy : undefined
}

/**
 * An alert's own content, drawn again only if it's given a different `mount`. The cleanup
 * is left on the element: `Alerts.vue` calls it once the alert has faded out, so the
 * content doesn't vanish first.
 */
const vContent: Directive<Content, Alert['mount']> = {
  mounted: (el, { value }) => draw(el, value),
  updated(el, { value, oldValue }) {
    if (value === oldValue) return
    el.tidy?.()
    el.replaceChildren()
    draw(el, value)
  },
}
</script>

<template>
  <svg v-if="alert.level !== 'none'" class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path v-if="alert.level === 'info'" d="M12 11v6M12 7.5v.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />
    <path v-else-if="alert.level === 'success'" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12.5l2.8 2.8L16.5 9.5" />
    <path v-else-if="alert.level === 'warn'" d="M12 4 2.5 20h19zM12 10v4M12 17v.01" />
    <path v-else-if="alert.level === 'question'" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17v.01" />
    <path v-else d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9l6 6M15 9l-6 6" />
  </svg>
  <div class="body">
    <small v-if="alert.source && alert.title" class="from">{{ alert.source }}</small>
    <strong v-if="alert.title || alert.source">{{ alert.title || alert.source }}</strong>
    <span v-if="alert.text" class="text">{{ alert.text }}</span>
    <div v-if="alert.mount" v-content="alert.mount" class="custom" />
    <label v-if="alert.input" class="field">
      <span v-if="alert.input.label && alert.input.type !== 'checkbox'">{{ alert.input.label }}</span>
      <input v-if="alert.input.type === 'text'" v-model="alert.input.value" type="text" :placeholder="alert.input.placeholder" @keydown.enter.prevent="enter" />
      <textarea v-else-if="alert.input.type === 'textarea'" v-model="(alert.input.value as string)" rows="3" :placeholder="alert.input.placeholder" />
      <select v-else-if="alert.input.type === 'select'" v-model="alert.input.value">
        <option v-for="o in alert.input.options" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
      <span v-else class="check">
        <input v-model="alert.input.value" type="checkbox" />
        {{ alert.input.label }}
      </span>
      <small v-if="alert.input.error" class="error" role="alert">{{ alert.input.error }}</small>
    </label>
    <div v-if="alert.actions?.length" class="actions">
      <button
        v-for="(a, i) in alert.actions"
        :key="i"
        type="button"
        :class="['action', a.kind ?? (i === 0 ? 'confirm' : 'cancel'), a.className]"
        data-tk-part="alert.button"
        @click="press(a)"
      >{{ a.label }}</button>
    </div>
  </div>
  <button type="button" class="close" aria-label="Dismiss" data-tk-part="alert.close" @click="notes.dismiss(alert.id, 'close')">×</button>
  <!-- Keyed by the timer's run, so an alert that's updated gets a full bar again. -->
  <div
    v-if="alert.ms && alert.timerBar !== false"
    :key="alert.run"
    class="timer"
    data-tk-part="alert.timer"
    :style="{ animationDuration: `${alert.ms}ms`, animationPlayState: alert.paused ? 'paused' : 'running' }"
  />
</template>

<style scoped>
.icon { flex: none; width: 22px; height: 22px; fill: none; stroke: var(--level); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
/* Long content scrolls inside the alert instead of running off the window. */
.body { flex: 1; min-width: 0; min-height: 0; align-self: stretch; overflow: auto; display: flex; flex-direction: column; gap: 3px; overflow-wrap: anywhere; }
.from { color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
strong { font-weight: 600; }
.text { white-space: pre-line; }
.custom { min-width: 0; }
.field { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
.field input[type='text'], .field textarea, .field select { box-sizing: border-box; width: 100%; padding: 6px 8px; background: var(--tk-bg); color: var(--tk-text); border: 1px solid var(--tk-alert-border); border-radius: var(--tk-radius-sm); font: inherit; resize: vertical; }
.field input[type='checkbox'] { margin: 0 6px 0 0; accent-color: var(--tk-accent); vertical-align: middle; }
.error { color: var(--tk-danger); }
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
/* Mixed from the alert's own colors, so they show on any theme. */
.action { padding: 4px 12px; border: 1px solid var(--tk-alert-border); border-radius: var(--tk-radius-sm); background: color-mix(in srgb, var(--tk-alert-text) 7%, transparent); color: inherit; font: inherit; font-size: calc(12px * var(--tk-text-scale)); }
.action:hover { background: color-mix(in srgb, var(--tk-alert-text) 14%, transparent); }
.action.confirm { border-color: color-mix(in srgb, var(--level) 60%, transparent); background: color-mix(in srgb, var(--level) 18%, transparent); }
.action.confirm:hover { background: color-mix(in srgb, var(--level) 30%, transparent); }
.action.deny { border-color: color-mix(in srgb, var(--tk-danger) 60%, transparent); color: var(--tk-danger); }
.close { flex: none; width: 20px; height: 20px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(16px * var(--tk-text-scale)); line-height: 1; }
.close:hover { background: color-mix(in srgb, var(--tk-alert-text) 10%, transparent); color: var(--tk-alert-text); }
.timer { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: var(--level); transform-origin: left; animation: drain linear forwards; }
@keyframes drain { to { transform: scaleX(0); } }
</style>
