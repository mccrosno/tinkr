<script setup lang="ts">
// A merge or rebase that has stopped, and the files still in conflict. The choices for
// each conflict are in the editor. The slot is for the panel's menu.
import { computed, ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import { useGit } from '../../stores/git'
import AppIcon from '../AppIcon.vue'

const git = useGit()
const conflicts = computed(() => git.status?.conflicts ?? [])
const name = (path: string) => path.split('/').pop()
const title = computed(() => {
  const mine = git.status?.branch
  if (git.operation === 'rebase') return git.other ? `Rebasing onto ${git.other}` : 'Rebasing'
  if (git.operation === 'merge') return `Merging ${git.other ?? 'a branch'}${mine ? ` into ${mine}` : ''}`
  return git.operation ? `A ${git.operation} has stopped` : 'Conflicts'
})
const deleted = (code: string) => code.includes('D')
/** Aborting loses the resolutions made so far, and an X is easily taken for "close": ask. */
const aborting = ref(false)
function abort() {
  aborting.value = false
  void git.act((r) => r.abort(git.operation!), 'Aborted. Your branch is as it was.')
}
</script>

<template>
  <div class="conflicts">
    <div class="banner">
      <span class="what">
        <b>{{ title }}</b>
        <span v-if="git.replaying">At your commit “{{ git.replaying }}”</span>
        <span>{{ conflicts.length ? `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} in conflict` : 'All conflicts resolved' }}</span>
      </span>
      <span v-if="git.operation" class="tk-actions">
        <button type="button" class="tk-button primary" :title="git.operation === 'merge' ? 'Complete the merge' : `Continue the ${git.operation}`" :disabled="git.busy || !!conflicts.length" @click="git.act((r) => r.proceed(git.operation!), 'Done.')">Continue</button>
        <button v-if="git.operation !== 'merge'" type="button" class="tk-icon-button" title="Skip: leave this commit out" aria-label="Skip" :disabled="git.busy" @click="git.act((r) => r.skip(git.operation!))"><AppIcon :icon="{ path: UI_ICONS.skip }" /></button>
        <button type="button" class="tk-icon-button" :title="`Abort the ${git.operation}`" aria-label="Abort" :disabled="git.busy" @click="aborting = true"><AppIcon :icon="{ path: UI_ICONS.close }" /></button>
        <slot />
      </span>
    </div>
    <div v-if="aborting && git.operation" class="banner danger" role="alert">
      <span class="what">Abort the {{ git.operation }}? Your branch goes back as it was.</span>
      <span class="tk-confirm">
        <button type="button" class="tk-button" @click="aborting = false">Cancel</button>
        <button type="button" class="tk-button danger" :disabled="git.busy" @click="abort">Abort</button>
      </span>
    </div>

    <div v-for="c in conflicts" :key="c.path" class="file">
      <button type="button" class="open" :title="c.path" @click="git.openFile(c.path)">{{ name(c.path) }}</button>
      <span class="state">{{ deleted(c.code) ? 'Deleted on one side' : 'Conflict' }}</span>
      <span class="acts">
        <template v-if="deleted(c.code)">
          <button type="button" class="tk-icon-button" title="Keep the file" aria-label="Keep the file" @click="git.act((r) => r.settle(c.path, true))"><AppIcon :icon="{ path: UI_ICONS.check }" :size="16" /></button>
          <button type="button" class="tk-icon-button" title="Delete the file" aria-label="Delete the file" @click="git.act((r) => r.settle(c.path, false))"><AppIcon :icon="{ path: UI_ICONS.trash }" :size="14" /></button>
        </template>
        <button v-else type="button" class="tk-icon-button" title="Mark resolved: stage the file as it is saved now" aria-label="Mark resolved" @click="git.resolve(c.path)"><AppIcon :icon="{ path: UI_ICONS.check }" :size="16" /></button>
        <button type="button" class="ask" title="Put a question about this conflict in the message box" @click="git.askClaude(c.path)">Ask Claude</button>
      </span>
    </div>
  </div>
</template>

<style scoped>
.conflicts { flex: none; display: flex; flex-direction: column; }
.banner { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 8px; padding: 6px 6px 6px 10px; border: 1px solid var(--tk-warn); border-radius: var(--tk-radius-sm); font-size: calc(12px * var(--tk-text-scale)); }
.banner.danger { border-color: var(--tk-danger); }
.what { flex: 1 1 130px; min-width: 0; display: flex; flex-direction: column; overflow-wrap: anywhere; }
.what > span { color: var(--tk-text-muted); }
.file { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; min-height: 28px; padding: 0 8px 0 12px; }
.file:hover { background: var(--tk-surface-2); }
.open { flex: 1 1 60px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0; border: 0; background: none; text-align: left; }
.state { flex: none; color: var(--tk-warn); font-size: calc(11.5px * var(--tk-text-scale)); }
.acts { display: flex; flex: none; align-items: center; gap: 2px; margin-left: auto; }
.acts .tk-icon-button { min-width: 24px; height: 24px; }
.ask { padding: 2px 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); white-space: nowrap; }
.ask:hover { background: var(--tk-bg); color: var(--tk-text); }
</style>
