<script setup lang="ts">
// The Settings panel: how Tinkr behaves. (Themes and effects are in Appearance.)
import { OPEN_ON_CHANGE, openOnChange, setOpenOnChange, type OpenOnChange } from '../app/preferences'
import type { ChatMode } from '../agent/types'
import { CHAT_MODES, KEY_DEFAULT_MODE, useChat } from '../stores/chat'
import { useSettings } from '../stores/settings'

const chat = useChat()
const settings = useSettings()

const value = (e: Event) => (e.target as HTMLSelectElement).value
</script>

<template>
  <section class="settings" data-testid="settings">
    <div class="scroll">
      <p v-if="settings.error" class="error" role="alert">{{ settings.error }}</p>

      <h2>Chat</h2>
      <label class="option">
        <span>Default mode</span>
        <select
          data-testid="default-mode"
          :value="chat.defaultMode"
          @change="settings.setAppValue(KEY_DEFAULT_MODE, value($event) as ChatMode)"
        >
          <option v-for="m in CHAT_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
      </label>
      <p class="hint">
        What new chats start in. Each chat keeps its own mode, which you change in the message box.
      </p>
      <dl>
        <template v-for="m in CHAT_MODES" :key="m.value">
          <dt>{{ m.label }}</dt>
          <dd>{{ m.description }}</dd>
        </template>
      </dl>

      <h2>Editor</h2>
      <label class="option">
        <span>Open the editor when Claude changes a file</span>
        <select data-testid="open-on-change" :value="openOnChange()" @change="setOpenOnChange(value($event) as OpenOnChange)">
          <option v-for="o in OPEN_ON_CHANGE" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
      </label>
      <p class="hint">Changed files are always listed above the message box, where you can open and review them.</p>
    </div>
  </section>
</template>

<style scoped>
.settings { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: 13px; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 4px 12px 16px; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 14px 0 8px; }
.option { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.option select { padding: 3px 6px; background: var(--tk-surface); color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.option option { background: var(--tk-popup); color: var(--tk-text); }
.hint, dd { color: var(--tk-text-muted); font-size: 12px; }
.hint { margin: 6px 0 0; }
dl { margin: 8px 0 0; font-size: 12px; }
dt { font-weight: 600; }
dd { margin: 0 0 6px; }
.error { color: var(--tk-danger); }
</style>
