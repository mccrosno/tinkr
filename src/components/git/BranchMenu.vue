<script setup lang="ts">
// The branch menu under the title bar's branch name: switch, create, merge and rebase.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import { branchProblem, type Branch, type Commit } from '../../git/parse'
import { useChat } from '../../stores/chat'
import { slotItems } from '../../plugins/menuActions'
import { useGit } from '../../stores/git'
import AppIcon from '../AppIcon.vue'
import ContextMenu, { type MenuItem } from '../ContextMenu.vue'

const props = defineProps<{ x: number; y: number; anchor?: HTMLElement }>()
const emit = defineEmits<{ close: [] }>()

const git = useGit()
const chat = useChat()
const root = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const query = ref('')
const from = ref<'current' | 'main'>('main')
const naming = ref(false)
/** The small menu of one branch, and then the merge or rebase waiting to be confirmed. */
const actions = ref<{ x: number; y: number; branch: string; items: MenuItem[] } | null>(null)
const plan = ref<{ how: 'merge' | 'rebase'; branch: string; commits: Commit[] } | null>(null)

const current = computed(() => git.status?.branch ?? null)
const matches = (name: string) => name.toLowerCase().includes(query.value.trim().toLowerCase())
/** Local branches, the server's main (to bring into yours even when a local copy exists), then those only on a server. */
const listed = computed(() => {
  const all = [...git.branches]
  const main = git.mainBranch
  if (main && !all.some((b) => b.name === main)) all.splice(all.filter((b) => !b.remote).length, 0, { name: main, remote: true, current: false, subject: '', when: '', upstream: null, ahead: 0, behind: 0 })
  return all.filter((b) => matches(b.name))
})
const newName = computed(() => query.value.trim().replace(/\s+/g, '-'))
const canCreate = computed(() => !!newName.value && !branchProblem(newName.value) && !git.branches.some((b) => b.name === newName.value))
const start = computed(() => (from.value === 'main' && git.mainBranch ? git.mainBranch : (current.value ?? git.status?.head ?? null)))

async function choose(b: Branch) {
  if (b.current) return emit('close')
  // A server branch you already have a copy of: switch to the copy.
  const copy = b.remote ? b.name.slice(b.name.indexOf('/') + 1) : null
  const have = !!copy && git.branches.some((x) => !x.remote && x.name === copy)
  const ok = await git.act((r) => (have ? r.switchTo(copy!) : b.remote ? r.track(b.name) : r.switchTo(b.name)), `Switched to ${copy ?? b.name}.`)
  if (ok) emit('close') // a refusal stays on screen with git's reason
}
async function create() {
  const base = start.value
  if (!canCreate.value || !base) return
  if (await git.act((r) => r.create(newName.value, base), `Created ${newName.value}.`)) emit('close')
}
function name(where: 'current' | 'main') {
  from.value = where
  naming.value = true
  search.value!.focus()
}
function enter() {
  if (naming.value) return void create()
  const first = listed.value[0]
  if (query.value && first) void choose(first)
  else void create()
}
async function prepare(how: 'merge' | 'rebase', branch: string) {
  const commits = how === 'rebase' ? ((await git.repo?.moving(branch).catch(() => [])) ?? []) : []
  plan.value = { how, branch, commits }
}
function begin() {
  const { how, branch } = plan.value!
  emit('close')
  void git.combine(how, branch)
}
function offer(e: MouseEvent, b: Branch) {
  const combinable = !b.current && !!current.value && !git.busy && !git.operation
  const row = (e.currentTarget as HTMLElement).closest('.branch-row')!.getBoundingClientRect()
  actions.value = {
    // Beside the row that was asked about.
    x: row.right + 6,
    y: row.top,
    branch: b.name,
    items: [
      { label: `Merge into ${current.value}…`, disabled: !combinable, run: () => void prepare('merge', b.name) },
      { label: `Rebase ${current.value} onto this…`, disabled: !combinable, run: () => void prepare('rebase', b.name) },
      ...slotItems('git.branch', { kind: 'branch', name: b.name, remote: !!b.remote, current: !!b.current, repository: git.repo!.root }),
    ],
  }
}
function back() {
  plan.value = null
  search.value?.focus()
}

const outside = (e: MouseEvent) => {
  const t = e.target as Node
  // A branch's small menu is drawn outside this box, but belongs to it.
  const floating = !!(t as Element).closest?.('[data-tk-floating]')
  if (!floating && !root.value?.contains(t) && !props.anchor?.contains(t)) emit('close')
}
onMounted(() => {
  window.addEventListener('mousedown', outside, true)
  search.value?.focus()
  git.error = null
  void git.refresh()
})
onBeforeUnmount(() => window.removeEventListener('mousedown', outside, true))
</script>

<template>
  <Teleport to="body">
    <div ref="root" class="branch-menu tk-menu" :style="{ left: `${x}px`, top: `${y}px` }" role="dialog" aria-label="Branches" data-tk-part="git.branches" @keydown.esc="plan ? back() : emit('close')">
      <div v-if="plan" class="confirm">
        <div class="tk-menu-title">{{ plan.how === 'merge' ? 'Merge' : 'Rebase' }}</div>
        <p v-if="plan.how === 'merge'">Bring the commits of <b>{{ plan.branch }}</b> into <b>{{ current }}</b>.</p>
        <template v-else>
          <p>Move {{ plan.commits.length }} commit{{ plan.commits.length === 1 ? '' : 's' }} of <b>{{ current }}</b> on top of <b>{{ plan.branch }}</b>.</p>
          <ul v-if="plan.commits.length">
            <li v-for="c in plan.commits.slice(0, 5)" :key="c.id"><code>{{ c.short }}</code> {{ c.subject }}</li>
            <li v-if="plan.commits.length > 5">and {{ plan.commits.length - 5 }} more</li>
          </ul>
          <p class="note">This rewrites them. If they are pushed you'll need a force push.</p>
        </template>
        <p v-if="git.changed" class="note">Your uncommitted changes are put aside and brought back afterwards.</p>
        <div class="buttons">
          <button type="button" class="tk-button" @click="back">Cancel</button>
          <button type="button" class="tk-button primary" :disabled="git.busy" @click="begin">{{ plan.how === 'merge' ? 'Merge' : 'Rebase' }}</button>
        </div>
      </div>
      <input v-show="!plan" ref="search" v-model="query" class="tk-input" :placeholder="naming ? 'Name the new branch, then press Enter' : 'Find or name a branch'" spellcheck="false" @keydown.enter="enter" />
      <p v-if="chat.busy" class="warn">A chat is still working in this folder. Switching changes the files under it.</p>
      <template v-if="!plan">
      <p v-if="git.error" class="warn error" role="alert">{{ git.error }}</p>
      <template v-if="!query">
        <button type="button" class="tk-menu-item act" @click="name('current')">+ Create new branch…</button>
        <button v-if="git.mainBranch" type="button" class="tk-menu-item act" @click="name('main')">+ Create new branch from {{ git.mainBranch }}…</button>
        <div class="tk-menu-sep" />
      </template>
      <div class="list">
        <template v-for="b in listed" :key="b.name">
          <div class="branch-row" data-tk-part="git.branch" :data-tk-state="b.current ? 'active' : undefined" @contextmenu.prevent="offer($event, b)">
            <button type="button" class="tk-menu-item" :class="{ on: b.current }" :disabled="git.busy || !!git.operation" @click="choose(b)">
              <span class="tick">{{ b.current ? '✓' : '' }}</span>
              <span class="name">{{ b.name }}<small>{{ b.subject || (b.remote ? 'On the server' : '') }}</small></span>
              <span v-if="b.ahead" class="count" title="Commits not pushed">↑{{ b.ahead }}</span>
              <span v-if="b.behind" class="count" title="Commits to pull">↓{{ b.behind }}</span>
              <span class="when">{{ b.when }}</span>
            </button>
            <button type="button" class="tk-icon-button more" title="Branch actions" :aria-label="`Actions for ${b.name}`" aria-haspopup="menu" @click="offer($event, b)">
              <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
            </button>
          </div>
        </template>
        <p v-if="!listed.length" class="none">No branch matches.</p>
      </div>
      <div v-if="canCreate && start" class="create">
        <button type="button" class="tk-button primary" :disabled="git.busy" @click="create">Create <b>{{ newName }}</b></button>
        <label>from <select v-model="from"><option v-if="git.mainBranch" value="main">{{ git.mainBranch }}</option><option value="current">{{ current ?? 'here' }}</option></select></label>
      </div>
      <div class="tk-menu-sep" />
      <div class="foot">
        <button type="button" class="tk-button" :disabled="git.busy" @click="git.act((r) => r.fetch(), 'Fetched.')">Fetch</button>
        <button type="button" class="tk-button" :disabled="git.busy || !git.status?.behind" @click="git.act((r) => r.pull(), 'Pulled.')">Pull{{ git.status?.behind ? ` ↓${git.status.behind}` : '' }}</button>
        <span class="said">{{ git.busy ? 'Working…' : git.said }}</span>
      </div>
      </template>
      <ContextMenu v-if="actions" :x="actions.x" :y="actions.y" :title="actions.branch" :items="actions.items" @close="actions = null" />
    </div>
  </Teleport>
</template>

<style scoped>
.branch-menu { position: fixed; z-index: 1000; width: 330px; display: flex; flex-direction: column; gap: 4px; color: var(--tk-text); }
input { margin: 3px 3px 2px; background: var(--tk-bg); }
input:focus { border-color: var(--tk-accent); outline: none; }
.list { max-height: min(360px, 52vh); overflow: auto; }
.list .tk-menu-item { justify-content: flex-start; gap: 6px; }
.tick { flex: none; width: 12px; color: var(--tk-accent); }
.act { justify-content: flex-start; flex: none; }
small { display: block; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: 11px; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* The current branch keeps its tint under the pointer, rather than taking the rows' hover color. */
.list button.on, .list button.on:hover { background: var(--tk-selection); }
.count, .when, .hint, .said, .none, label { color: var(--tk-text-muted); font-size: 11.5px; }
.hint, .none { margin: 0; padding: 2px 10px; }
.warn { margin: 0 3px; padding: 7px 10px; border: 1px solid var(--tk-warn); border-radius: var(--tk-radius-sm); font-size: 12px; }
.create { display: flex; align-items: center; gap: 8px; padding: 2px 3px; }
.create .tk-button { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.foot { display: flex; align-items: center; gap: 6px; padding: 2px 3px; }
.said { flex: 1; text-align: right; padding-right: 6px; }
.branch-row { display: flex; align-items: center; gap: 2px; }
.branch-row .tk-menu-item { flex: 1; min-width: 0; }
.more { flex: none; width: 28px; }
.confirm { display: flex; flex-direction: column; gap: 8px; padding: 2px 6px 4px; font-size: 12.5px; }
.confirm .tk-menu-title { padding: 0; }
.confirm p, .confirm ul { margin: 0; }
.confirm ul { padding: 6px 10px; list-style: none; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-bg); font-size: 12px; }
.confirm li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.confirm code { color: var(--tk-text-muted); }
.buttons { display: flex; justify-content: flex-end; gap: 6px; }
.note { color: var(--tk-warn); }
.error { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 140px; overflow: auto; }
</style>
