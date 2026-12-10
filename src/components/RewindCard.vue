<script setup lang="ts">
// The card a Claude chat's Rewind button opens: rewind the chat and put back the files
// Claude's edits changed since that message, or the chat only. See stores/rewind.ts.
import { computed, ref } from 'vue'
import { useRewind } from '../stores/rewind'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

const FILE_ICON = 'M6 3h8l5 5v13H6zM14 3v5h5'

const rewind = useRewind()
const a = computed(() => rewind.asking!)
const plan = computed(() => rewind.plan)
/** Put the files back too (it can't while something blocks it). */
const restoreWanted = ref(true)
const restore = computed(() => !!plan.value?.files && !plan.value.blocked && restoreWanted.value)
const go = () => (restore.value ? rewind.chatAndFiles() : rewind.chatOnly())
const aboutRestore = computed(
  () => `Put back the files Claude changed since this message.\nChanges made by shell commands are not undone.${plan.value?.overwrites ? ' Copies of the replaced files are kept.' : ''}`,
)
/** At most this many files are named; the rest are counted. */
const SHOWN = 6
const rows = computed(() => plan.value?.rows.slice(0, SHOWN) ?? [])
const more = computed(() => Math.max(0, (plan.value?.rows.length ?? 0) - SHOWN))
const n = computed(() => plan.value?.rows.length ?? 0)
const filesWord = computed(() => `${n.value} file${n.value === 1 ? '' : 's'}`)

function tag(r: NonNullable<typeof plan.value>['rows'][number]) {
  if (r.unsaved) return { text: 'unsaved', tip: 'Open in the editor with unsaved changes', kind: 'bad' }
  if (r.changed === 'yes') return { text: 'changed since', tip: "Changed since Claude's last edit (by you, a command, another chat or program). Putting it back loses that change; a copy is kept.", kind: 'warn' }
  if (r.changed === 'unknown') return { text: 'not sure', tip: "Tinkr has no record of Claude's edit, so it can't tell whether something else changed it. A copy is kept.", kind: 'warn' }
  if (r.inReview) return { text: 'in review', tip: 'Its changes are waiting for review; the review is updated', kind: '' }
  return null
}
</script>

<template>
  <PopupBox :x="a.x" :y="a.y" role="dialog" label="Rewind" data-testid="rewind-card" @close="rewind.close()">
    <div class="rewind-card" data-tk-part="chat.rewind">
      <b class="title">Rewind to this message</b>
      <p v-if="!a.preview" class="muted">Checking the files Claude changed…</p>
      <template v-else-if="plan">
        <template v-if="plan.files">
          <label class="option" :title="aboutRestore">
            <span>Restore {{ filesWord }}</span>
            <input type="checkbox" class="tk-switch" :checked="restore" :disabled="!!plan.blocked || a.working" data-testid="rewind-restore" @change="restoreWanted = ($event.target as HTMLInputElement).checked" />
          </label>
          <ul class="files" :class="{ off: !restore }">
            <li v-for="r in rows" :key="r.path" :title="r.path">
              <AppIcon :icon="{ path: FILE_ICON }" :size="14" />
              <span class="name">{{ r.label }}</span>
              <span v-if="tag(r)" class="tag" :class="tag(r)!.kind" :title="tag(r)!.tip">{{ tag(r)!.text }}</span>
            </li>
            <li v-if="more" class="muted">and {{ more }} more</li>
          </ul>
        </template>
        <p v-else-if="plan.unavailable" class="muted">Only the chat can be rewound. {{ plan.unavailable }}</p>
        <p v-if="plan.blocked" class="note" role="status">{{ plan.blocked }}</p>
      </template>
      <p v-if="a.error" class="note" role="alert">{{ a.error }}</p>
      <div class="tk-confirm">
        <button type="button" class="tk-button" @click="rewind.close()">Cancel</button>
        <button
          type="button"
          class="tk-button"
          :class="restore && plan?.overwrites ? 'danger' : 'primary'"
          :disabled="!a.preview || a.working"
          data-autofocus="true"
          :data-testid="restore ? 'rewind-with-files' : 'rewind-chat-only'"
          @click="go"
        >
          {{ a.working ? 'Rewinding…' : 'Rewind' }}
        </button>
      </div>
    </div>
  </PopupBox>
</template>

<style scoped>
.rewind-card { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; width: min(320px, calc(100vw - 24px)); padding: 7px; overflow-wrap: anywhere; }
.title { font-weight: 600; }
p { margin: 0; }
.muted { color: var(--tk-text-muted); }
.option { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 24px; cursor: pointer; }
.files { display: flex; flex-direction: column; margin: 0; padding: 2px 0; list-style: none; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-bg); }
.files.off { opacity: 0.45; }
.files li { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 26px; padding: 0 8px; }
.files svg { flex: none; color: var(--tk-text-muted); }
.name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.tag { flex: none; padding: 0 6px; border-radius: min(5px, var(--tk-radius-control)); background: var(--tk-surface-2); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); line-height: calc(18px * var(--tk-text-scale)); }
.tag.warn { color: var(--tk-warn); }
.tag.bad { color: var(--tk-danger); }
.note { color: var(--tk-danger); font-size: calc(12.5px * var(--tk-text-scale)); }
.tk-confirm { gap: 8px; margin-top: 4px; }
.tk-confirm .tk-button { min-width: 72px; }
</style>
