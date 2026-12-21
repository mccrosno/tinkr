<script setup lang="ts">
// A code reference shown as a chip ("Ask · src/a.ts:3-7"). Clicking it opens the file;
// in the composer it also has a remove button. A picked page element has no file to open.
import { refLabel, type CodeRef } from '../chat/refs'
import { useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'

const props = defineProps<{ refData: CodeRef; removable?: boolean }>()
const emit = defineEmits<{ remove: [] }>()
const chat = useChat()
// A picked element takes its picture with it.
function remove() {
  if (props.refData.attachment !== undefined) chat.removeAttachment(props.refData.attachment)
  emit('remove')
}
const editor = useEditor()

const purposeLabel = () => (props.refData.chat ? 'Chat' : props.refData.card ? (props.refData.card.failed ? 'Failed' : 'Card') : props.refData.element ? 'Element' : props.refData.purpose === 'change' ? 'Change' : 'Ask')
const openFile = () => (props.refData.element || props.refData.card || props.refData.chat ? undefined : editor.open(props.refData.path))
</script>

<template>
  <span class="chip" :class="[refData.purpose, { card: refData.card || refData.chat, failed: refData.card?.failed }]" :title="refData.chat ? `${refData.chat.title} (${refData.chat.agent} chat ${refData.chat.id})` : refData.text">
    <span class="purpose">{{ purposeLabel() }}</span>
    <button type="button" class="label" @click="openFile">{{ refLabel(refData) }}</button>
    <button v-if="removable" type="button" class="remove" :aria-label="`Remove ${refLabel(refData)}`" @click="remove">×</button>
  </span>
</template>

<style scoped>
.chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; padding: 1px 4px 1px 6px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); font-size: calc(12px * var(--tk-text-scale)); }
.purpose { color: var(--tk-text-muted); }
.chip.change .purpose { color: var(--tk-accent); }
.label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 0; padding: 0; background: none; font-family: var(--tk-font-mono); font-size: calc(11.5px * var(--tk-text-scale)); }
.label:hover { text-decoration: underline; }
.remove { border: 0; padding: 0 3px; background: none; color: var(--tk-text-muted); font-size: calc(14px * var(--tk-text-scale)); line-height: 1; }
.remove:hover { color: var(--tk-text); }
/* What a card tells is words, not a file to open. */
.card .label { min-width: 0; font-family: var(--tk-font); cursor: default; }
.card .label:hover { text-decoration: none; }
.failed { border-color: var(--tk-danger); }
.failed .purpose { color: var(--tk-danger); }
</style>
