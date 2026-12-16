<script setup lang="ts">
// Settings > Sound, below the sounds: desktop notifications for the same events. Only the
// built-in events have one; plugins make their own sounds, and can send their own toasts.
import { notifyEventPref, prefs } from '../../app/preferences'
import { BUILT_IN_EVENTS } from '../../sound/catalog'
import SettingRow from './SettingRow.vue'

const input = (e: Event) => e.target as HTMLInputElement
const rows = Object.entries(BUILT_IN_EVENTS).map(([id, e]) => ({ id, label: e.title, pref: notifyEventPref(id) }))
</script>

<template>
  <h3>Desktop notifications</h3>
  <div class="group">
    <SettingRow v-slot="{ bind }" label="Send desktop notifications" tip="A system notification when a reply finishes, ends in an error, or Claude is waiting for you." :changed="!prefs.notifyEnabled.isDefault()" @reset="prefs.notifyEnabled.reset()">
      <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="notify-enabled" :checked="prefs.notifyEnabled.get()" @change="prefs.notifyEnabled.set(input($event).checked)" />
    </SettingRow>
    <SettingRow v-slot="{ bind }" label="Only when Tinkr isn’t in front" tip="Stay quiet while you are looking at Tinkr, since its chat and sounds already tell you. On Linux, any showing Tinkr window counts, even one that is not focused." :changed="!prefs.notifyOnlyWhenAway.isDefault()" @reset="prefs.notifyOnlyWhenAway.reset()">
      <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="notify-only-away" :checked="prefs.notifyOnlyWhenAway.get()" @change="prefs.notifyOnlyWhenAway.set(input($event).checked)" />
    </SettingRow>
  </div>
  <div class="group events">
    <SettingRow v-for="row in rows" :key="row.id" v-slot="{ bind }" :label="row.label" :changed="!row.pref.isDefault()" @reset="row.pref.reset()">
      <input v-bind="bind" type="checkbox" class="tk-switch" :data-testid="`notify-event-${row.id}`" :checked="row.pref.get()" :disabled="!prefs.notifyEnabled.get()" @change="row.pref.set(input($event).checked)" />
    </SettingRow>
  </div>
</template>

<style scoped>
h3 { margin: 18px 0 8px; font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; }
.group { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.events { margin-top: 10px; }
</style>
