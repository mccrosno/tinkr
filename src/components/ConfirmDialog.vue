<script setup lang="ts">
// A question before something that can't be undone, drawn like Tinkr's other dialogs
// (the alert tokens), with an optional choice of how to do it.
import { onMounted, ref } from 'vue'

const props = defineProps<{ title: string; text: string; okLabel: string; items?: string[]; choices?: { value: string; label: string }[] }>()
const emit = defineEmits<{ ok: [choice: string]; cancel: [] }>()
const choice = ref(props.choices?.[0]?.value ?? '')
const cancel = ref<HTMLButtonElement>()
// Cancel has the focus, so Enter by habit deletes nothing.
onMounted(() => cancel.value?.focus())
</script>

<template>
  <Teleport to="body">
    <div class="veil" data-tk-floating data-tk-skins="off" @click.self="emit('cancel')" @keydown.escape.stop="emit('cancel')">
      <div class="box" role="alertdialog" aria-modal="true" :aria-label="title" data-tk-part="confirm dialog">
        <b>{{ title }}</b>
        <p>{{ text }}</p>
        <ul v-if="items?.length">
          <li v-for="item in items" :key="item">{{ item }}</li>
        </ul>
        <label v-for="c in choices" :key="c.value"><input v-model="choice" type="radio" name="tk-confirm" :value="c.value" /> {{ c.label }}</label>
        <div class="foot">
          <button ref="cancel" type="button" class="tk-button" @click="emit('cancel')">Cancel</button>
          <button type="button" class="tk-button danger" data-testid="confirm-ok" @click="emit('ok', choice)">{{ okLabel }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.veil { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: var(--tk-alert-backdrop); }
.box { display: flex; flex-direction: column; gap: 8px; width: min(380px, calc(100vw - 32px)); padding: 16px; background: var(--tk-alert-bg); color: var(--tk-alert-text); border: 1px solid var(--tk-alert-border); border-radius: var(--tk-alert-radius); box-shadow: var(--tk-shadow); font-size: calc(13px * var(--tk-text-scale)); overflow-wrap: anywhere; }
p { margin: 0; color: var(--tk-text-muted); white-space: pre-line; }
ul { margin: 0; padding: 4px 10px; max-height: 180px; overflow: auto; list-style: none; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-bg); color: var(--tk-text); font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); line-height: calc(22px * var(--tk-text-scale)); }
label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
input { margin: 0; accent-color: var(--tk-accent); }
.foot { display: flex; justify-content: flex-end; gap: 6px; margin-top: 6px; }
.danger { background: var(--tk-danger-bg); border-color: var(--tk-danger); color: var(--tk-danger); }
</style>
