<script setup lang="ts">
// Always there beside the agent dot: shows Settings, or hides it if it's already showing.
import { PANEL_ICONS } from '../builtins/icons'
import { useKeybindings } from '../stores/keybindings'
import { useLayout } from '../stores/layout'
import AppIcon from './AppIcon.vue'

const layout = useLayout()
const keys = useKeybindings()

function toggle() {
  if (layout.shown.settings) layout.hide('settings')
  else layout.show('settings')
}
</script>

<template>
  <button type="button" class="tk-icon-button" :title="keys.hint('Settings', 'view.settings')" aria-label="Settings" :aria-pressed="!!layout.shown.settings" data-testid="settings-button" @click="toggle">
    <AppIcon :icon="{ path: PANEL_ICONS.settings }" />
  </button>
</template>
