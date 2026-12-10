<script setup lang="ts">
// What the agent may now do in this chat without asking, because of an "Allow for this
// chat" answer, with a way to take each one back. Shown only when there is something.
import { ref } from 'vue'
import { useChat } from '../stores/chat'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

const chat = useChat()
const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)

function toggle() {
  if (at.value) return close()
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.left, y: r.top - 4 }
}
const close = () => (at.value = null)

async function revoke(id?: string) {
  // The button goes away with the last one, so the list must go first.
  if (id === undefined || chat.grants.length === 1) close()
  await chat.revokeGrant(id)
}
</script>

<template>
  <button ref="button" type="button" class="grants" data-testid="grants" data-tk-part="chat.picker" :title="`Allowed in this chat: ${chat.grants.length}\nWhat runs without asking`" :aria-label="`Allowed in this chat: ${chat.grants.length}`" aria-haspopup="menu" :aria-expanded="!!at" @click="toggle">
    <AppIcon :icon="{ path: UI_ICONS.always }" :size="16" />
    {{ chat.grants.length }}
  </button>
  <PopupBox v-if="at" v-bind="at" above label="Allowed in this chat" :anchor="button" @close="close">
    <div class="list">
      <p class="note">Runs without asking in this chat. Click one to take it back.</p>
      <button v-for="g in chat.grants" :key="g.id" type="button" class="tk-menu-item grant" data-tk-part="menu.item" role="menuitem" :title="`Take back: ${g.label}`" @click="revoke(g.id)">
        <span class="name">{{ g.label }}</span>
        <span aria-hidden="true">✕</span>
      </button>
      <button v-if="chat.grants.length > 1" type="button" class="tk-menu-item grant all" data-tk-part="menu.item" role="menuitem" @click="revoke()">Take back all</button>
    </div>
  </PopupBox>
</template>

<style scoped>
.grants { display: inline-flex; flex: none; align-items: center; gap: 3px; height: 28px; padding: 0 6px; background: transparent; border: 0; border-radius: var(--tk-radius-sm); color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.grants:hover, .grants[aria-expanded='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.list { display: flex; flex-direction: column; max-width: 420px; max-height: 40vh; overflow-y: auto; }
.note { margin: 0; padding: 4px 8px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.grant { justify-content: space-between; gap: 12px; text-align: left; }
.name { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.all { border-top: 1px solid var(--tk-border); }
</style>
