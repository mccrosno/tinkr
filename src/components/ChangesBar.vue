<script setup lang="ts">
// Above the composer while Claude's edits are waiting for review. One changed file is
// named on the one line; from two on it says "N files", with a list that starts folded.
// The answers of the header and of every file sit in the same two columns.
import { computed, ref } from 'vue'
import { host } from '../host'
import { UI_ICONS } from '../builtins/icons'
import { useEditor } from '../stores/editor'
import { useReview } from '../stores/review'
import AppIcon from './AppIcon.vue'

const review = useReview()
const editor = useEditor()
const expanded = ref(false)
/** The one changed file, if there is only one. */
const only = computed(() => (review.count === 1 ? review.files[0] : undefined))
/** Where the file's name starts in its path. */
const nameStart = (path: string) => path.lastIndexOf('/') + 1

async function rejectAll() {
  const ok = await host.dialog.ask({
    message: `Undo Claude's changes to ${review.count} file(s)? Files Claude created will be deleted.`,
    title: 'Reject all changes',
    kind: 'warning',
    okLabel: 'Reject all',
    cancelLabel: 'Cancel',
  })
  if (ok) await review.rejectAll()
}
</script>

<template>
  <section v-if="review.count" class="changes" data-testid="changes" data-tk-part="chat.changes" aria-label="Changes to review">
    <div class="column">
      <header :data-path="only?.path">
        <button v-if="only" class="file" :title="only.path" @click="editor.open(only.path)">
          <span class="base">{{ only.relPath.slice(nameStart(only.relPath)) }}</span><span v-if="only.baseline === null" class="tag">new</span><span v-if="only.current === null" class="tag">deleted</span>
        </button>
        <button v-else class="toggle" :aria-expanded="expanded" @click="expanded = !expanded">
          <AppIcon :icon="{ path: expanded ? UI_ICONS.chevronDown : UI_ICONS.chevronRight }" :size="12" />
          <span>{{ review.count }} files</span>
        </button>
        <span class="stats">
          <span class="stat add">+{{ review.totals.added }}</span>
          <span class="stat del">−{{ review.totals.removed }}</span>
        </span>
        <span class="answers">
          <span class="yes">
            <button class="tk-button primary accept" :title="only ? 'Accept the changes' : 'Accept all changes'" @click="only ? review.accept(only.path) : review.acceptAll()">Accept</button>
          </span>
          <button
            class="icon bad"
            :title="only ? 'Undo the changes' : 'Undo all changes (asks first)'"
            :aria-label="only ? `Reject ${only.relPath}` : 'Reject all changes'"
            @click="only ? review.reject(only.path) : rejectAll()"
          >
            <AppIcon :icon="{ path: UI_ICONS.rewind }" :size="14" />
          </button>
        </span>
      </header>
      <ul v-if="!only && expanded">
        <li v-for="f in review.files" :key="f.path" :data-path="f.path">
          <button class="file" :title="f.path" @click="editor.open(f.path)">
            <span class="dir">{{ f.relPath.slice(0, nameStart(f.relPath)) }}</span><span class="base">{{ f.relPath.slice(nameStart(f.relPath)) }}</span><span v-if="f.baseline === null" class="tag">new</span><span v-if="f.current === null" class="tag">deleted</span>
          </button>
          <span class="stats">
            <span class="stat add">+{{ f.added }}</span>
            <span class="stat del">−{{ f.removed }}</span>
          </span>
          <span class="answers">
            <span class="yes">
              <button class="icon ok" title="Accept this file's changes" :aria-label="`Accept ${f.relPath}`" @click="review.accept(f.path)"><AppIcon :icon="{ path: UI_ICONS.check }" :size="14" /></button>
            </span>
            <button class="icon bad" title="Undo this file's changes" :aria-label="`Reject ${f.relPath}`" @click="review.reject(f.path)"><AppIcon :icon="{ path: UI_ICONS.rewind }" :size="14" /></button>
          </span>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.changes { border-top: 1px solid var(--tk-border); font-size: calc(13px * var(--tk-text-scale)); padding: 6px 0; margin-bottom: 8px; container-type: inline-size; }
.column { max-width: 780px; margin: 0 auto; padding: 0 10px 0 20px; }
header, li { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
/* The list always keeps room for its scroll bar, and the header leaves the same, so the
   columns of answers line up whether or not it scrolls. */
header { padding-right: 10px; }
.toggle { display: inline-flex; flex: 1 1 60px; align-items: center; gap: 6px; min-width: 0; border: 0; background: none; padding: 0; font-weight: 600; white-space: nowrap; overflow: hidden; }
.stats { display: inline-flex; flex: none; gap: 8px; }
.stat { min-width: 4ch; text-align: right; white-space: nowrap; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.add { color: var(--tk-ok); }
.del { color: var(--tk-danger); }
.answers { display: inline-flex; flex: none; align-items: center; gap: 4px; margin-left: auto; }
.yes { display: inline-flex; justify-content: center; width: 64px; }
.accept { min-height: 0; height: 26px; padding: 0 10px; }
ul { list-style: none; margin: 4px 0 0; padding: 0; max-height: 160px; overflow-y: scroll; }
li { padding: 1px 0 1px 16px; }
.file { display: flex; align-items: center; flex: 1 1 60px; min-width: 0; text-align: left; border: 0; background: none; padding: 0; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); overflow: hidden; white-space: nowrap; }
.file:hover { text-decoration: underline; }
/* The folders are cut short long before the file's name is. */
.dir, .base { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.dir { flex: 0 1000 auto; }
.base { flex: none; max-width: 100%; }
.tag { flex: none; margin-left: 6px; padding: 0 4px; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); color: var(--tk-text-muted); font-family: var(--tk-font); font-size: calc(11px * var(--tk-text-scale)); }
.icon { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 24px; border: 0; background: none; padding: 0; color: var(--tk-text-muted); }
.icon.ok:hover { color: var(--tk-ok); }
.icon.bad:hover { color: var(--tk-danger); }
@container (max-width: 240px) {
  .column { padding: 0 0 0 4px; }
  .stats { display: none; }
  li { padding-left: 4px; }
}
@container (max-width: 130px) {
  .yes { width: 48px; }
  .accept { padding: 0 3px; font-size: calc(12px * var(--tk-text-scale)); }
  .answers { gap: 0; }
}
</style>
