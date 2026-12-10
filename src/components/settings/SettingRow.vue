<script lang="ts">
// One setting: its name and a short explanation on the left (a longer one in a hover tip),
// the control on the right (below them in a narrow panel), and a reset button while it
// differs from the default.

/** A counter, not `useId`: each panel is its own Vue app, so those would repeat. */
let rows = 0
</script>

<script setup lang="ts">
import { UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'

defineProps<{ label: string; description?: string; tip?: string; changed?: boolean }>()
defineEmits<{ reset: [] }>()
const id = `tk-setting-${++rows}`
</script>

<template>
  <div class="setting" data-tk-part="settings.row">
    <div class="text" :title="tip">
      <label :for="id">{{ label }}</label>
      <small v-if="description" :id="`${id}-help`">{{ description }}</small>
    </div>
    <div class="control">
      <button v-if="changed" type="button" class="tk-icon-button" title="Reset to the default" :aria-label="`Reset “${label}” to the default`" @click="$emit('reset')">
        <AppIcon :icon="{ path: UI_ICONS.rewind }" :size="14" />
      </button>
      <!-- Put `v-bind="bind"` on the control, so the label and explanation belong to it. -->
      <slot :bind="{ id, 'aria-describedby': description ? `${id}-help` : undefined }" />
    </div>
  </div>
</template>

<style scoped>
.setting { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 16px; padding: 9px 12px; }
.setting + .setting { border-top: 1px solid var(--tk-border); }
.text { flex: 1 1 160px; min-width: 0; }
label { display: block; }
small { display: block; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
/* In a narrow panel the controls wrap and shrink instead of spilling out. */
.control { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; min-width: 0; max-width: 100%; margin-left: auto; }
.control :deep(select) { min-width: 0; max-width: 100%; }
.control :deep(select), .control :deep(input[type='number']), .control :deep(input[type='text']) { height: 28px; padding: 0 6px; background: var(--tk-bg); color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.control :deep(input[type='number']) { width: 90px; }
.control :deep(input[type='text']) { width: 200px; max-width: 100%; }
.control :deep(option) { background: var(--tk-popup); color: var(--tk-text); }
.control :deep(input[type='range']) { width: 150px; min-width: 0; max-width: calc(100% - 42px); margin: 0; accent-color: var(--tk-accent); }
/* A plain checkbox (a plugin's own settings page may have one); switches style themselves. */
.control :deep(input[type='checkbox']:not(.tk-switch)) { width: 16px; height: 16px; margin: 0; accent-color: var(--tk-accent); }
</style>
