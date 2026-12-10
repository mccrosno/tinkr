<script setup lang="ts">
// The branch menu under the title bar's branch name: switch, create, merge and rebase.
import { prefs } from '../../app/preferences'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import { branchProblem, shortWhen, type Branch, type Commit } from '../../git/parse'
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
/** The + button's menu: where a new branch starts. */
const creating = ref<{ x: number; y: number; anchor: HTMLElement; items: MenuItem[] } | null>(null)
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
const tip = (b: Branch) => [b.name, b.subject || (b.remote ? 'On the server' : ''), b.when].filter(Boolean).join('\n')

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
function newBranch(e: MouseEvent) {
  if (creating.value) return void (creating.value = null)
  if (!git.mainBranch) return name('current')
  const anchor = e.currentTarget as HTMLElement
  const r = anchor.getBoundingClientRect()
  creating.value = {
    x: r.left,
    y: r.bottom + 4,
    anchor,
    items: [
      { label: `From ${current.value ?? 'here'}`, run: () => name('current') },
      { label: `From ${git.mainBranch}`, run: () => name('main') },
    ],
  }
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
    <div ref="root" class="branch-menu tk-menu" :style="{ left: `${x}px`, top: `${y}px` }" role="dialog" aria-label="Branches" data-tk-part="git.branches" data-tk-floating @keydown.esc="plan ? back() : emit('close')">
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
        <div class="tk-confirm">
          <button type="button" class="tk-button" @click="back">Cancel</button>
          <button type="button" class="tk-button primary" :disabled="git.busy" @click="begin">{{ plan.how === 'merge' ? 'Merge' : 'Rebase' }}</button>
        </div>
      </div>
      <div v-show="!plan" class="top">
        <input ref="search" v-model="query" class="tk-input" :placeholder="naming ? 'Name it, then press Enter' : 'Find or name a branch'" spellcheck="false" @keydown.enter="enter" />
        <button type="button" class="tk-icon-button" title="New branch" aria-label="New branch" aria-haspopup="menu" @click="newBranch"><AppIcon :icon="{ path: UI_ICONS.plus }" :size="16" /></button>
        <button type="button" class="tk-icon-button" title="Fetch" aria-label="Fetch" :disabled="git.busy" @click="git.act((r) => r.fetch(prefs.gitPrune.get()), 'Fetched.')"><AppIcon :icon="{ path: UI_ICONS.refresh }" :size="15" /></button>
        <button type="button" class="tk-icon-button pull" title="Pull" aria-label="Pull" :disabled="git.busy || !git.status?.behind" @click="git.act((r) => r.pull(), 'Pulled.')"><AppIcon :icon="{ path: UI_ICONS.pull }" :size="15" /><span v-if="git.status?.behind">{{ git.status.behind }}</span></button>
      </div>
      <p v-if="chat.busy" class="warn">A chat is still working in this folder. Switching changes the files under it.</p>
      <template v-if="!plan">
        <p v-if="git.error" class="warn error" role="alert">{{ git.error }}</p>
        <p v-if="git.busy || git.said" class="said" role="status">{{ git.busy ? 'Working…' : git.said }}</p>
        <div class="list">
          <div v-for="b in listed" :key="b.name" class="branch-row" data-tk-part="git.branch" :data-tk-state="b.current ? 'active' : undefined" @contextmenu.prevent="offer($event, b)">
            <button type="button" class="tk-menu-item" data-tk-part="menu.item" :class="{ on: b.current }" :title="tip(b)" :disabled="git.busy || !!git.operation" @click="choose(b)">
              <span class="tick">{{ b.current ? '✓' : '' }}</span>
              <span class="name">{{ b.name }}</span>
              <span v-if="b.ahead" class="count" title="Commits not pushed">↑{{ b.ahead }}</span>
              <span v-if="b.behind" class="count" title="Commits to pull">↓{{ b.behind }}</span>
              <span class="when">{{ b.when ? shortWhen(b.when) : b.remote ? 'server' : '' }}</span>
            </button>
            <button type="button" class="tk-icon-button more" title="Branch actions" :aria-label="`Actions for ${b.name}`" aria-haspopup="menu" @click="offer($event, b)">
              <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
            </button>
          </div>
          <p v-if="!listed.length" class="none">No branch matches.</p>
        </div>
        <div v-if="canCreate && start" class="create">
          <button type="button" class="tk-button primary" :title="`Create ${newName}`" :disabled="git.busy" @click="create">Create</button>
          <b>{{ newName }}</b>
          <label>from <select v-model="from"><option v-if="git.mainBranch" value="main">{{ git.mainBranch }}</option><option value="current">{{ current ?? 'here' }}</option></select></label>
        </div>
      </template>
      <ContextMenu v-if="creating" :x="creating.x" :y="creating.y" :anchor="creating.anchor" title="New branch" :items="creating.items" @close="creating = null" />
      <ContextMenu v-if="actions" :x="actions.x" :y="actions.y" :title="actions.branch" :items="actions.items" @close="actions = null" />
    </div>
  </Teleport>
</template>

<style scoped>
.branch-menu { position: fixed; z-index: 1000; width: 330px; display: flex; flex-direction: column; gap: 4px; color: var(--tk-text); }
.top { display: flex; align-items: center; gap: 2px; padding: 2px 1px; }
.top input { flex: 1; margin-right: 2px; background: var(--tk-bg); }
input:focus { border-color: var(--tk-accent); outline: none; }
.pull { gap: 2px; padding: 0 4px; font-size: calc(11px * var(--tk-text-scale)); }
.list { max-height: min(360px, 52vh); overflow: auto; }
.list .tk-menu-item { justify-content: flex-start; gap: 6px; }
.tick { flex: none; width: 12px; color: var(--tk-accent); }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
/* The current branch keeps its tint under the pointer, rather than taking the rows' hover color. */
.list button.on, .list button.on:hover { background: var(--tk-selection); }
.count, .when, .said, .none, label { color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.said, .none { margin: 0; padding: 2px 10px; }
.warn { margin: 0 3px; padding: 7px 10px; border: 1px solid var(--tk-warn); border-radius: var(--tk-radius-sm); font-size: calc(12px * var(--tk-text-scale)); }
.create { display: flex; align-items: center; gap: 8px; padding: 6px 3px 2px; border-top: 1px solid var(--tk-border); }
.create .tk-button { flex: none; min-height: 0; height: 28px; }
.create b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.branch-row { display: flex; align-items: center; gap: 2px; }
.branch-row .tk-menu-item { flex: 1; min-width: 0; }
.more { flex: none; width: 28px; }
.confirm { display: flex; flex-direction: column; gap: 8px; padding: 2px 6px 4px; font-size: calc(12.5px * var(--tk-text-scale)); }
.confirm .tk-menu-title { padding: 0; }
.confirm p, .confirm ul { margin: 0; }
.confirm ul { padding: 6px 10px; list-style: none; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-bg); font-size: calc(12px * var(--tk-text-scale)); }
.confirm li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.confirm code { color: var(--tk-text-muted); }
.note { color: var(--tk-warn); }
.error { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 140px; overflow: auto; }
</style>
