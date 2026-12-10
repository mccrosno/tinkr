<script setup lang="ts">
// The Changes panel, laid out like VS Code's Source Control view: one row at the top (the
// message, Commit and ⋯), then conflicts, staged and unstaged files, stashes and history.
import { prefs } from '../../app/preferences'
import { computed, ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import type { Change } from '../../git/parse'
import { useBranchReview } from '../../stores/branchReview'
import { useGit } from '../../stores/git'
import AppIcon from '../AppIcon.vue'
import ContextMenu, { type MenuItem } from '../ContextMenu.vue'
import BranchReview from './BranchReview.vue'
import Conflicts from './Conflicts.vue'
import History from './History.vue'
import PullRequest from './PullRequest.vue'

const git = useGit()
const review = useBranchReview()
const pull = ref<InstanceType<typeof PullRequest>>()
const message = ref('')
const folded = ref<Record<string, boolean>>({})
const doomed = ref<Change | null>(null)
const forcing = ref(false)
const menu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null)

const status = computed(() => git.status)
const groups = computed(() =>
  [
    { key: 'staged', title: 'Staged changes', files: status.value?.staged ?? [], staged: true },
    { key: 'changes', title: 'Changes', files: status.value?.unstaged ?? [], staged: false },
  ].filter((g) => g.files.length),
)
const anything = computed(() => groups.value.length > 0)
const ready = computed(() => anything.value && (prefs.gitCommitAll.get() || !!status.value?.staged.length) && !!message.value.trim() && !git.busy && !status.value?.conflicts.length)
/** Only a commit that hasn't been pushed may be rewritten from here. */
const unpushed = computed(() => !!status.value?.head && (!status.value.upstream || status.value.ahead > 0))
const syncing = computed(() => !anything.value && !!status.value && (status.value.ahead > 0 || status.value.behind > 0))
const letters = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Untracked' }
const base = (path: string) => path.split('/').pop()
const folder = (path: string) => path.split('/').slice(0, -1).join('/')

/** As VS Code does: commit what is staged, or everything when nothing is. */
async function go(then: '' | 'push' | 'sync' = '') {
  if (!ready.value) return
  const text = message.value.trim()
  const all = status.value!.staged.length || !prefs.gitCommitAll.get() ? [] : status.value!.unstaged.map((c) => c.path)
  const ok = await git.act(async (r) => {
    if (all.length) await r.stage(all)
    await r.commit(text)
    message.value = ''
    if (then === 'sync' && status.value?.upstream) await r.pull()
    if (then) await r.push()
  }, 'Committed.')
  if (ok) git.undo = null
}
async function amend() {
  const text = message.value.trim()
  if (await git.act((r) => r.commit(text, true), 'Amended the last commit.')) message.value = ''
}
const stage = (files: Change[], on: boolean) => {
  // A renamed file is two paths to git.
  const paths = files.flatMap((c) => (c.from ? [c.from, c.path] : [c.path]))
  return git.act((r) => (on ? r.stage(paths) : r.unstage(paths)))
}
async function discard() {
  const change = doomed.value!
  doomed.value = null
  await git.act((r) => r.discard(change), `Discarded ${base(change.path)}.`)
}
const sync = () =>
  git.act(async (r) => {
    if (status.value!.behind) await r.pull()
    if (status.value!.ahead) await r.push()
  }, 'Synced.')

function show(e: MouseEvent, items: MenuItem[]) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  menu.value = { x: r.left, y: r.bottom + 4, items }
}
const commitItems = (): MenuItem[] => [
  { label: 'Commit', hint: 'Ctrl+Enter', disabled: !ready.value, run: () => void go() },
  { label: 'Commit and push', disabled: !ready.value, run: () => void go('push') },
  { label: 'Commit and sync', disabled: !ready.value, run: () => void go('sync') },
  { label: 'Amend last commit', separator: true, disabled: !unpushed.value, title: 'Only before it is pushed', run: () => void amend() },
  { label: 'Undo last commit', disabled: !unpushed.value || git.history.length < 2, title: 'Only before it is pushed', run: () => void git.act((r) => r.undoLastCommit(), 'Undid the last commit. Its changes are staged.') },
]
const moreItems = (): MenuItem[] => [
  { label: 'Pull', run: () => void git.act((r) => r.pull(), 'Pulled.') },
  { label: 'Push', run: () => void git.act((r) => r.push(), 'Pushed.') },
  { label: 'Fetch', run: () => void git.act((r) => r.fetch(prefs.gitPrune.get()), 'Fetched.') },
  { label: 'Force push (with lease)…', disabled: !status.value?.upstream, run: () => (forcing.value = true) },
  { label: 'Stash changes', separator: true, disabled: !anything.value, run: () => void git.act((r) => r.stashPush(message.value.trim()), 'Stashed your changes.') },
  { label: `Compare with ${git.mainBranch?.replace(/^origin\//, '') ?? 'main'}`, separator: true, disabled: !status.value?.head, run: () => void review.start() },
  { label: 'Refresh', run: () => void Promise.all([git.refresh(), pull.value?.look()]) },
]
async function force() {
  forcing.value = false
  await git.act((r) => r.push(true), 'Force pushed.')
}
</script>

<template>
  <div v-if="!status" class="tk-empty">
    <strong>No Git repository</strong>
    <span>Open a folder that is in one to see its changes. Git must be installed.</span>
    <span v-if="git.error">{{ git.error }}</span>
  </div>
  <div v-else class="git-panel" data-testid="git-panel" data-tk-part="git">
    <BranchReview v-if="review.open" />
    <div v-if="!review.open && !git.operation" class="compose">
      <textarea v-model="message" class="tk-input" data-tk-part="git.message" rows="1" placeholder="Message" title="Commit message (Ctrl+Enter)" aria-label="Commit message" @keydown.ctrl.enter="go()" />
      <span class="go">
        <button v-if="syncing" type="button" class="tk-button primary main" data-tk-part="git.commit" title="Sync changes: pull, then push" :disabled="git.busy" @click="sync">
          Sync<span v-if="status.behind">↓{{ status.behind }}</span><span v-if="status.ahead">↑{{ status.ahead }}</span>
        </button>
        <template v-else>
          <button type="button" class="tk-button primary main split" data-tk-part="git.commit" title="Commit (Ctrl+Enter)" aria-label="Commit" :disabled="!ready" @click="go()">
            <span class="word">Commit</span><span class="mark"><AppIcon :icon="{ path: UI_ICONS.check }" :size="14" /></span>
          </button>
          <button type="button" class="tk-button primary arrow" title="More ways to commit" aria-label="More ways to commit" aria-haspopup="menu" @click="show($event, commitItems())">
            <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
          </button>
        </template>
        <button type="button" class="tk-icon-button" title="More Git actions" aria-label="More Git actions" aria-haspopup="menu" @click="show($event, moreItems())">
          <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
        </button>
      </span>
    </div>
    <!-- Kept while comparing, so it isn't asked for again on the way back. -->
    <PullRequest v-if="prefs.gitPullRequest.get()" v-show="!review.open" ref="pull" />
    <div v-if="!review.open && (git.busy || git.error || git.said)" class="said" role="status" :class="{ error: git.error }">{{ git.busy ? 'Working…' : (git.error ?? git.said) }}</div>

    <div v-if="!review.open" class="files">
      <div v-if="forcing" class="confirm" role="alert">
        <span>Replace <b>{{ status.upstream }}</b> with your branch? It is refused if someone else has pushed since your last fetch.</span>
        <span class="tk-confirm">
          <button type="button" class="tk-button" @click="forcing = false">Cancel</button>
          <button type="button" class="tk-button danger" title="Force push (with lease)" @click="force">Push</button>
        </span>
      </div>
      <Conflicts v-if="git.operation || status.conflicts.length">
        <!-- The top row is away while a merge or rebase is stopped: its menu moves here. -->
        <button v-if="git.operation" type="button" class="tk-icon-button" title="More Git actions" aria-label="More Git actions" aria-haspopup="menu" @click="show($event, moreItems())">
          <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
        </button>
      </Conflicts>
      <section v-for="g in groups" :key="g.key">
        <div class="head">
          <button type="button" class="fold" :aria-expanded="!folded[g.key]" @click="folded[g.key] = !folded[g.key]">
            <span class="chevron" :class="{ shut: folded[g.key] }"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="12" /></span>
            {{ g.title }}
          </button>
          <span class="acts">
            <button type="button" class="tk-icon-button" :title="g.staged ? 'Unstage all' : 'Stage all'" :disabled="git.busy" @click="stage(g.files, !g.staged)">
              <AppIcon :icon="{ path: g.staged ? UI_ICONS.minus : UI_ICONS.plus }" :size="14" />
            </button>
          </span>
          <span class="count">{{ g.files.length }}</span>
        </div>
        <template v-for="c in folded[g.key] ? [] : g.files" :key="c.path">
          <div class="file" data-tk-part="git.file" :data-tk-kind="c.kind">
            <button type="button" class="row" :title="c.from ? `${c.from} → ${c.path}` : c.path" @click="git.openChange(c, g.staged)">
              <span class="name" :class="{ gone: c.kind === 'D' }">{{ base(c.path) }}</span>
              <span class="folder">{{ folder(c.path) }}</span>
            </button>
            <span class="acts">
              <button type="button" class="tk-icon-button" title="Open file" :disabled="c.kind === 'D'" @click="git.openFile(c.path)">
                <AppIcon :icon="{ path: UI_ICONS.rename }" :size="13" />
              </button>
              <button v-if="!g.staged" type="button" class="tk-icon-button" title="Discard changes" :disabled="git.busy" @click="doomed = c">
                <AppIcon :icon="{ path: UI_ICONS.rewind }" :size="13" />
              </button>
              <button type="button" class="tk-icon-button" :title="g.staged ? 'Unstage' : 'Stage'" :disabled="git.busy" @click="stage([c], !g.staged)">
                <AppIcon :icon="{ path: g.staged ? UI_ICONS.minus : UI_ICONS.plus }" :size="14" />
              </button>
            </span>
            <span class="letter" :class="c.kind" :title="letters[c.kind]">{{ c.kind }}</span>
          </div>
          <div v-if="!g.staged && doomed?.path === c.path" class="confirm" role="alert">
            <span v-if="c.kind === 'U'">Delete <b>{{ base(c.path) }}</b>? Git has no copy, so this can't be undone.</span>
            <span v-else>Discard your changes to <b>{{ base(c.path) }}</b>? This can't be undone.</span>
            <span class="tk-confirm">
              <button type="button" class="tk-button" @click="doomed = null">Cancel</button>
              <button type="button" class="tk-button danger" @click="discard">{{ c.kind === 'U' ? 'Delete' : 'Discard' }}</button>
            </span>
          </div>
        </template>
      </section>
      <div v-if="!anything && !git.operation" class="tk-empty">
        <strong>Nothing to commit</strong>
        <span>Files you or an agent change show up here.</span>
      </div>
      <History />
    </div>
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" title="Git" :items="menu.items" @close="menu = null" />
  </div>
</template>

<style scoped>
.git-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); min-width: 0; container-type: inline-size; }
.compose { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 4px 8px 6px; }
textarea { flex: 1 1 110px; min-width: 0; resize: none; field-sizing: content; max-height: 140px; padding: 4px 10px; border-radius: var(--tk-radius); background: var(--tk-bg); }
textarea:focus { border-color: var(--tk-accent); outline: none; }
.go { display: flex; align-items: center; margin-left: auto; }
.main { display: flex; align-items: center; justify-content: center; gap: 5px; font-weight: 600; }
.main, .arrow { min-height: 0; height: 28px; padding: 0 12px; font-size: calc(12px * var(--tk-text-scale)); }
.main.split { border-radius: var(--tk-radius-control) 0 0 var(--tk-radius-control); }
.arrow { display: flex; align-items: center; margin: 0 2px 0 1px; padding: 0 5px; border-radius: 0 var(--tk-radius-control) var(--tk-radius-control) 0; }
.mark { display: none; }
@container (max-width: 180px) {
  .word { display: none; }
  .mark { display: flex; }
  .main { padding: 0 8px; }
}
/* Dimmed accent is hard to read on dark themes: a plain button until there is a message. */
.main.primary:disabled { border-color: var(--tk-border); background: var(--tk-surface-2); color: var(--tk-text-muted); opacity: 1; }
.main.split:disabled + .arrow { border-color: var(--tk-border); background: var(--tk-surface-2); color: var(--tk-text); }
.said { flex: none; max-height: 90px; overflow: auto; padding: 0 10px 4px; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); white-space: pre-wrap; overflow-wrap: anywhere; }
.said.error { color: var(--tk-danger); }
.files { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
.head, .file { flex: none; display: flex; align-items: center; min-height: 26px; padding-right: 10px; }
.head { margin-top: 4px; font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; color: var(--tk-text-muted); }
.fold { flex: 1; display: flex; align-items: center; gap: 4px; min-width: 0; padding: 2px 8px; border: 0; background: none; color: inherit; font-weight: 600; text-align: left; }
.chevron { display: flex; }
.chevron.shut { rotate: -90deg; }
.count { min-width: 18px; padding: 0 5px; border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-surface-2); text-align: center; font-size: calc(11px * var(--tk-text-scale)); }
.file:hover, .head:hover { background: var(--tk-surface-2); }
.file.open { background: var(--tk-selection); }
.row { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 6px; padding: 3px 6px 3px 24px; border: 0; background: none; text-align: left; white-space: nowrap; }
.name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.name.gone { text-decoration: line-through; }
.folder { flex: 1 100 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.acts { flex: none; display: none; margin-right: 4px; }
.file:hover .acts, .head:hover .acts, .file:focus-within .acts, .head:focus-within .acts { display: flex; }
.acts .tk-icon-button { min-width: 22px; height: 22px; border-radius: var(--tk-radius-sm); }
.acts .tk-icon-button:hover:not(:disabled) { background: var(--tk-bg); }
.files > section { flex: none; }
.files > .tk-empty { flex: 1 0 auto; }
.letter { flex: none; width: 18px; text-align: center; font: 700 calc(11px * var(--tk-text-scale)) var(--tk-font-mono); }
.letter.M { color: var(--tk-warn); }
.letter.R, .letter.A, .letter.U { color: var(--tk-ok); }
.letter.D { color: var(--tk-danger); }
.confirm { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; margin: 4px 8px; padding: 6px 8px 6px 10px; border: 1px solid var(--tk-danger); border-radius: var(--tk-radius-sm); font-size: calc(12px * var(--tk-text-scale)); }
.confirm > span:first-child { flex: 1 1 150px; min-width: 0; overflow-wrap: anywhere; }
@container (max-width: 180px) { .row { padding-left: 10px; } }
</style>
