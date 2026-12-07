<script setup lang="ts">
// A merge or rebase that has stopped, and the files still in conflict. The choices for
// each conflict are in the editor.
import { computed } from 'vue'
import { useGit } from '../../stores/git'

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
</script>

<template>
  <div class="conflicts">
    <div class="banner">
      <b>{{ title }}</b>
      <span v-if="git.replaying">At your commit “{{ git.replaying }}”</span>
      <span>{{ conflicts.length ? `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} in conflict` : 'All conflicts resolved' }}</span>
      <div v-if="git.operation" class="buttons">
        <button type="button" class="tk-button" :disabled="git.busy" @click="git.act((r) => r.abort(git.operation!), 'Aborted. Your branch is as it was.')">Abort</button>
        <button v-if="git.operation !== 'merge'" type="button" class="tk-button" title="Leave this commit out" :disabled="git.busy" @click="git.act((r) => r.skip(git.operation!))">Skip</button>
        <button type="button" class="tk-button primary" :disabled="git.busy || !!conflicts.length" @click="git.act((r) => r.proceed(git.operation!), 'Done.')">
          {{ git.operation === 'merge' ? 'Complete merge' : 'Continue' }}
        </button>
      </div>
    </div>

    <template v-for="c in conflicts" :key="c.path">
      <div class="file">
        <button type="button" class="open" :title="c.path" @click="git.openFile(c.path)">{{ name(c.path) }}</button>
        <span class="state">{{ deleted(c.code) ? 'Deleted on one side' : 'Conflict' }}</span>
      </div>
      <div class="buttons under">
        <template v-if="deleted(c.code)">
          <button type="button" class="tk-button" @click="git.act((r) => r.settle(c.path, true))">Keep the file</button>
          <button type="button" class="tk-button" @click="git.act((r) => r.settle(c.path, false))">Delete it</button>
        </template>
        <button v-else type="button" class="tk-button" title="Stage the file as it is saved now" @click="git.resolve(c.path)">Mark resolved</button>
        <button type="button" class="tk-button" @click="git.askClaude(c.path)">Ask Claude</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.conflicts { flex: none; display: flex; flex-direction: column; }
.banner { display: flex; flex-direction: column; gap: 4px; margin: 4px 8px; padding: 8px 10px; border: 1px solid var(--tk-warn); border-radius: var(--tk-radius-sm); font-size: 12px; }
.banner span, small { color: var(--tk-text-muted); }
.buttons { display: flex; flex-wrap: wrap; gap: 5px; }
.buttons .tk-button { padding: 2px 10px; font-size: 12px; }
.file { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 12px; }
.file:hover { background: var(--tk-surface-2); }
.open { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0; border: 0; background: none; text-align: left; }
.state { flex: none; color: var(--tk-warn); font-size: 11.5px; }
.under { padding: 2px 12px 6px; }
</style>
