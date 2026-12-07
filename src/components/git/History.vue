<script setup lang="ts">
// Stashes and recent commits, with reset.
import { computed, ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import type { Commit, Stash } from '../../git/parse'
import type { Keep } from '../../git/repo'
import { useGit } from '../../stores/git'
import AppIcon from '../AppIcon.vue'

const git = useGit()
const shown = ref({ stashes: false, history: false })
const open = ref<{ id: string; files: string[] } | null>(null)
const resetting = ref<Commit | null>(null)
const keep = ref<Keep>('mixed')
const dropping = ref<string | null>(null)
const name = (path: string) => path.split('/').pop()
const lost = computed(() => git.history.findIndex((c) => c.id === resetting.value?.id))
const changes = computed(() => (git.status?.staged.length ?? 0) + (git.status?.unstaged.filter((c) => c.kind !== 'U').length ?? 0))

async function toggle(c: Commit) {
  resetting.value = null
  if (open.value?.id === c.id) return void (open.value = null)
  open.value = { id: c.id, files: [] }
  const files = (await git.repo?.filesOf(c.id).catch(() => [])) ?? []
  if (open.value?.id === c.id) open.value = { id: c.id, files }
}
function ask(c: Commit) {
  resetting.value = c
  keep.value = 'mixed'
}
async function go() {
  const to = resetting.value!
  resetting.value = open.value = null
  await git.reset(to, keep.value)
}
async function drop(s: Stash) {
  dropping.value = null
  await git.act((r) => r.stashDrop(s), 'Dropped the stash.')
}
</script>

<template>
  <div class="git-more">
    <button type="button" class="head" :aria-expanded="shown.stashes" @click="shown.stashes = !shown.stashes">
      <span class="chevron" :class="{ shut: !shown.stashes }"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="12" /></span>
      Stashes <span class="count">{{ git.stashes.length }}</span>
    </button>
    <template v-if="shown.stashes">
      <template v-for="s in git.stashes" :key="s.id">
        <div class="row">
          <span class="title" :title="s.subject">{{ s.subject }}<small>{{ s.when }}</small></span>
          <span class="acts">
            <button type="button" class="tk-button" title="Bring it back and keep the stash" @click="git.act((r) => r.stashApply(s), 'Applied the stash.')">Apply</button>
            <button type="button" class="tk-button" title="Bring it back and remove the stash" @click="git.act((r) => r.stashPop(s), 'Popped the stash.')">Pop</button>
            <button type="button" class="tk-icon-button" title="Drop" @click="dropping = s.id"><AppIcon :icon="{ path: UI_ICONS.trash }" :size="13" /></button>
          </span>
        </div>
        <div v-if="dropping === s.id" class="card danger">
          <span>Drop this stash? Its changes are deleted.</span>
          <div class="buttons">
            <button type="button" class="tk-button" @click="dropping = null">Cancel</button>
            <button type="button" class="tk-button warn" @click="drop(s)">Drop</button>
          </div>
        </div>
      </template>
      <p v-if="!git.stashes.length" class="none">No stashes.</p>
    </template>

    <button type="button" class="head" :aria-expanded="shown.history" @click="shown.history = !shown.history">
      <span class="chevron" :class="{ shut: !shown.history }"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="12" /></span>
      History
    </button>
    <div v-if="git.undo" class="card">
      <div class="buttons"><button type="button" class="tk-button" @click="git.undoReset()">Undo reset</button></div>
    </div>
    <template v-if="shown.history">
      <template v-for="(c, i) in git.history" :key="c.id">
        <button type="button" class="row commit" :class="{ open: open?.id === c.id }" :title="`${c.subject}\n${c.author}`" @click="toggle(c)">
          <span class="dot" :class="{ unpushed: i < (git.status?.ahead ?? 0) }" />
          <span class="title">{{ c.subject }}<small>{{ c.short }} · {{ c.when }}</small></span>
        </button>
        <div v-if="open?.id === c.id" class="card">
          <span v-for="f in open.files.slice(0, 30)" :key="f" class="path" :title="f">{{ name(f) }}</span>
          <span v-if="open.files.length > 30" class="path">and {{ open.files.length - 30 }} more</span>
          <div v-if="i > 0 && resetting?.id !== c.id && !git.operation" class="buttons">
            <button type="button" class="tk-button" @click="ask(c)">Reset my branch to here…</button>
          </div>
          <template v-if="resetting?.id === c.id">
            <b>{{ lost }} newer commit{{ lost === 1 ? '' : 's' }} will leave the branch. Their changes:</b>
            <label><input v-model="keep" type="radio" value="soft" /> Keep, staged (soft)</label>
            <label><input v-model="keep" type="radio" value="mixed" /> Keep, not staged (mixed)</label>
            <label><input v-model="keep" type="radio" value="hard" /> Discard (hard)</label>
            <span v-if="keep === 'hard' && changes" class="warn">Also discards your uncommitted changes to {{ changes }} file{{ changes === 1 ? '' : 's' }}. Undo brings back commits, not those.</span>
            <span v-if="git.status?.upstream && lost > git.status.ahead" class="warn">Some of these are pushed: you would have to force push.</span>
            <div class="buttons">
              <button type="button" class="tk-button" @click="resetting = null">Cancel</button>
              <button type="button" class="tk-button" :class="keep === 'hard' ? 'warn' : 'primary'" :disabled="git.busy" @click="go">{{ keep === 'hard' ? 'Discard and reset' : 'Reset' }}</button>
            </div>
          </template>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.git-more { flex: none; display: flex; flex-direction: column; margin-top: 6px; border-top: 1px solid var(--tk-border); }
.head { display: flex; align-items: center; gap: 4px; padding: 5px 8px 3px; border: 0; background: none; color: var(--tk-text-muted); font-size: 11px; font-weight: 600; text-align: left; }
.chevron { display: flex; }
.chevron.shut { rotate: -90deg; }
.count { margin-left: auto; margin-right: 2px; min-width: 18px; border-radius: 999px; background: var(--tk-surface-2); text-align: center; }
.row { display: flex; align-items: center; gap: 8px; padding: 3px 10px 3px 24px; border: 0; background: none; text-align: left; }
.row:hover { background: var(--tk-surface-2); }
.row.open { background: var(--tk-selection); }
.commit { padding-left: 12px; }
.dot { flex: none; width: 7px; height: 7px; border: 1.5px solid var(--tk-text-muted); border-radius: 50%; }
.dot.unpushed { border-color: var(--tk-accent); background: var(--tk-accent); }
.title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
small { display: block; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: 11px; }
.acts { flex: none; display: none; gap: 3px; }
.row:hover .acts, .row:focus-within .acts { display: flex; }
.acts .tk-button { min-height: 22px; padding: 0 8px; font-size: 11px; }
.acts .tk-icon-button { min-width: 22px; height: 22px; }
.card { display: flex; flex-direction: column; gap: 6px; margin: 4px 8px; padding: 7px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font-size: 12px; }
.card.danger { border-color: var(--tk-danger); }
.buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 5px; }
.path { color: var(--tk-text-muted); overflow-wrap: anywhere; }
input { accent-color: var(--tk-accent); }
.warn { color: var(--tk-danger); }
.none { margin: 0; padding: 3px 24px; color: var(--tk-text-muted); font-size: 12px; }
</style>
