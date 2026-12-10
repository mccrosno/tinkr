<script setup lang="ts">
// Stashes and recent commits, with reset.
import { prefs } from '../../app/preferences'
import { computed, ref, watch } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import { graphRows, type GraphRow } from '../../git/graph'
import { shortWhen, type Commit, type Stash } from '../../git/parse'
import type { Keep } from '../../git/repo'
import { slotItems } from '../../plugins/menuActions'
import { useGit } from '../../stores/git'
import AppIcon from '../AppIcon.vue'
import ContextMenu, { type MenuItem } from '../ContextMenu.vue'

const git = useGit()
const shown = ref({ stashes: prefs.gitHistoryOpen.get(), history: prefs.gitHistoryOpen.get() })
watch(() => prefs.gitHistoryOpen.get(), (open) => (shown.value = { stashes: open, history: open }))
const open = ref<{ id: string; files: string[] } | null>(null)
const resetting = ref<Commit | null>(null)
const keep = ref<Keep>('mixed')
const dropping = ref<string | null>(null)
/** The ⋯ menu of one commit. */
const actions = ref<{ x: number; y: number; title: string; items: MenuItem[] } | null>(null)
const name = (path: string) => path.split('/').pop()
/** The commits a reset to the one being asked about would take off the branch. */
const leaving = ref<string[]>([])
const lost = computed(() => leaving.value.length)

const graph = computed(() => graphRows(git.history))
const ROW = 26
const DOT = 13
const GAP = 16
const CURVE = 8
const x = (lane: number) => 9 + lane * GAP
const color = (lane: number) => `var(--tk-graph-${(lane % 6) + 1})`
const width = computed(() => x(Math.max(0, ...graph.value.flatMap((r) => [r.lane, ...r.below, ...r.through]))) + 9)
/** The lines of one row, each in its branch's color. */
function lines(row: GraphRow) {
  const at = x(row.lane)
  const out = row.through.map((l) => ({ d: `M${x(l)} 0V${row.below.includes(l) ? ROW : DOT}`, color: color(l) }))
  if (row.above) out.push({ d: `M${at} 0V${DOT}`, color: color(row.lane) })
  for (const l of row.joins) {
    const side = x(l) > at ? 1 : -1
    out.push({ d: `M${x(l)} 0V${DOT - CURVE}Q${x(l)} ${DOT} ${x(l) - side * CURVE} ${DOT}H${at}`, color: color(l) })
  }
  for (const l of row.parents) {
    if (l === row.lane) out.push({ d: `M${at} ${DOT}V${ROW}`, color: color(l) })
    else {
      const side = x(l) > at ? 1 : -1
      out.push({ d: `M${at} ${DOT}H${x(l) - side * CURVE}Q${x(l)} ${DOT} ${x(l)} ${DOT + CURVE}V${ROW}`, color: color(l) })
    }
  }
  return out
}
/** The branch and tag names to show beside a commit. */
const labels = (c: Commit) => c.refs.map((r) => r.replace(/^HEAD -> /, '').replace(/^tag: /, '')).filter((r) => r !== 'HEAD' && !r.endsWith('/HEAD'))
const isHead = (c: Commit) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))
/** Everything about a commit that its one line has no room for. */
const tip = (c: Commit) => [c.subject, [c.short, c.author, c.when].join(' · '), labels(c).join(', ')].filter(Boolean).join('\n')
const changes = computed(() => (git.status?.staged.length ?? 0) + (git.status?.unstaged.filter((c) => c.kind !== 'U').length ?? 0))

async function toggle(c: Commit) {
  resetting.value = null
  if (open.value?.id === c.id) return void (open.value = null)
  open.value = { id: c.id, files: [] }
  const files = (await git.repo?.filesOf(c.id).catch(() => [])) ?? []
  if (open.value?.id === c.id) open.value = { id: c.id, files }
}
function offer(e: MouseEvent, c: Commit) {
  const row = (e.currentTarget as HTMLElement).closest('.commit-row')!.getBoundingClientRect()
  actions.value = {
    x: row.right + 6,
    y: row.top,
    title: c.short,
    items: [
      { label: 'Reset my branch to here…', disabled: isHead(c) || !!git.operation || git.busy, title: isHead(c) ? 'The branch is already here' : undefined, run: () => void ask(c) },
      { label: 'Copy commit ID', run: () => void navigator.clipboard.writeText(c.id) },
      ...slotItems('git.commit', { kind: 'commit', id: c.id, short: c.short, subject: c.subject, author: c.author, repository: git.repo!.root }),
    ],
  }
}
async function ask(c: Commit) {
  leaving.value = (await git.repo?.after(c.id).catch(() => [])) ?? []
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
  <div class="git-more" data-tk-part="git.history">
    <template v-if="git.stashes.length">
      <button type="button" class="head" :aria-expanded="shown.stashes" @click="shown.stashes = !shown.stashes">
        <span class="chevron" :class="{ shut: !shown.stashes }"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="12" /></span>
        Stashes <span class="count">{{ git.stashes.length }}</span>
      </button>
      <template v-for="s in shown.stashes ? git.stashes : []" :key="s.id">
        <div class="row" data-tk-part="git.stash">
          <span class="title" :title="`${s.subject}\n${s.when}`">{{ s.subject }}</span>
          <span class="acts">
            <button type="button" class="tk-button apply" title="Bring it back and keep the stash" @click="git.act((r) => r.stashApply(s), 'Applied the stash.')">Apply</button>
            <button type="button" class="tk-icon-button" title="Pop: bring it back and remove the stash" aria-label="Pop" @click="git.act((r) => r.stashPop(s), 'Popped the stash.')"><AppIcon :icon="{ path: UI_ICONS.pop }" :size="14" /></button>
            <button type="button" class="tk-icon-button" title="Drop" aria-label="Drop" @click="dropping = s.id"><AppIcon :icon="{ path: UI_ICONS.trash }" :size="13" /></button>
          </span>
        </div>
        <div v-if="dropping === s.id" class="card danger confirm" role="alert">
          <span>Drop this stash? Its changes are deleted.</span>
          <div class="tk-confirm">
            <button type="button" class="tk-button" @click="dropping = null">Cancel</button>
            <button type="button" class="tk-button danger" @click="drop(s)">Drop</button>
          </div>
        </div>
      </template>
    </template>

    <button type="button" class="head" :aria-expanded="shown.history" @click="shown.history = !shown.history">
      <span class="chevron" :class="{ shut: !shown.history }"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="12" /></span>
      History
    </button>
    <div v-if="git.undo" class="undo" role="status">
      <span class="title">Reset to {{ git.undo.to }}</span>
      <button type="button" class="tk-button" :disabled="git.busy" @click="git.undoReset()">Undo</button>
    </div>
    <template v-if="shown.history">
      <template v-for="(c, i) in git.history" :key="c.id">
        <div class="commit-row" :class="{ open: open?.id === c.id }" data-tk-part="git.history.commit" :data-tk-state="[open?.id === c.id ? 'open' : '', git.unpushed.includes(c.id) ? 'unpushed' : ''].join(' ').trim() || undefined" @contextmenu.prevent="offer($event, c)">
          <button type="button" class="row commit" :title="tip(c)" :aria-expanded="open?.id === c.id" @click="toggle(c)">
            <svg class="graph" :width="width" :height="ROW" aria-hidden="true">
              <path v-for="(l, n) in lines(graph[i]!)" :key="n" :d="l.d" :style="{ stroke: l.color }" />
              <circle v-if="git.unpushed.includes(c.id)" :cx="x(graph[i]!.lane)" :cy="DOT" r="5" :style="{ fill: color(graph[i]!.lane) }" class="filled" />
              <circle v-else :cx="x(graph[i]!.lane)" :cy="DOT" r="3.75" :style="{ stroke: color(graph[i]!.lane) }" class="hollow" />
            </svg>
            <span class="said">{{ c.subject }}</span>
            <span v-for="r in labels(c).slice(0, 2)" :key="r" class="ref" :style="{ borderColor: color(graph[i]!.lane) }">{{ r }}</span>
            <span class="when">{{ shortWhen(c.when) }}</span>
          </button>
          <button type="button" class="tk-icon-button more" title="Commit actions" :aria-label="`Actions for ${c.short}`" aria-haspopup="menu" @click="offer($event, c)">
            <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
          </button>
        </div>
        <div v-if="open?.id === c.id || resetting?.id === c.id" class="under" :style="{ paddingLeft: `${width + 12}px` }">
          <span v-for="l in graph[i]!.below" :key="l" class="carry" :style="{ left: `calc(${x(l)}px - var(--tk-tree-width) / 2)`, background: color(l) }" aria-hidden="true" />
          <div v-if="open?.id === c.id && resetting?.id !== c.id" class="files">
            <span class="about">{{ c.short }} · {{ c.author }} · {{ c.when }}<template v-if="labels(c).length"> · {{ labels(c).join(', ') }}</template></span>
            <span v-for="f in open.files.slice(0, 30)" :key="f" class="path" :title="f">{{ name(f) }}</span>
            <span v-if="open.files.length > 30" class="path">and {{ open.files.length - 30 }} more</span>
          </div>
          <div v-if="resetting?.id === c.id" class="card">
            <b>{{ lost }} newer commit{{ lost === 1 ? '' : 's' }} will leave the branch. Their changes:</b>
            <label><input v-model="keep" type="radio" value="soft" /> Keep, staged (soft)</label>
            <label><input v-model="keep" type="radio" value="mixed" /> Keep, not staged (mixed)</label>
            <label><input v-model="keep" type="radio" value="hard" /> Discard (hard)</label>
            <span v-if="keep === 'hard' && changes" class="warn">Also discards your uncommitted changes to {{ changes }} file{{ changes === 1 ? '' : 's' }}. Undo brings back commits, not those.</span>
            <span v-if="leaving.some((id) => !git.unpushed.includes(id))" class="warn">Some of these are pushed: you would have to force push.</span>
            <div class="tk-confirm">
              <button type="button" class="tk-button" @click="resetting = null">Cancel</button>
              <button type="button" class="tk-button" :class="keep === 'hard' ? 'danger' : 'primary'" :title="keep === 'hard' ? 'Discard the changes and reset' : 'Reset my branch to here'" :disabled="git.busy" @click="go">{{ keep === 'hard' ? 'Discard' : 'Reset' }}</button>
            </div>
          </div>
        </div>
      </template>
    </template>
    <ContextMenu v-if="actions" :x="actions.x" :y="actions.y" :title="actions.title" :items="actions.items" @close="actions = null" />
  </div>
</template>

<style scoped>
.git-more { flex: none; display: flex; flex-direction: column; margin-top: 6px; border-top: 1px solid var(--tk-border); container-type: inline-size; }
.head { display: flex; align-items: center; gap: 4px; padding: 5px 8px 3px; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; text-align: left; }
.chevron { display: flex; }
.chevron.shut { rotate: -90deg; }
.count { margin-left: auto; margin-right: 2px; min-width: 18px; border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-surface-2); text-align: center; }
.row { display: flex; align-items: center; gap: 8px; min-height: 26px; padding: 0 10px 0 24px; border: 0; background: none; text-align: left; }
.row:hover { background: var(--tk-surface-2); }
.commit-row { display: flex; flex: none; align-items: center; height: 26px; padding-right: 6px; }
.commit-row:hover { background: var(--tk-surface-2); }
.commit-row.open { background: var(--tk-selection); }
.commit { flex: 1; min-width: 0; gap: 6px; height: 26px; padding: 0 4px 0 12px; border-radius: 0; white-space: nowrap; }
.commit:hover { background: none; }
.graph { flex: none; overflow: hidden; }
.graph path { fill: none; stroke-width: var(--tk-tree-width); }
.graph .hollow { fill: var(--tk-surface); stroke-width: var(--tk-tree-width); }
.said { flex: 1 1 auto; min-width: 20px; overflow: hidden; text-overflow: ellipsis; }
.ref { flex: 0 1 auto; min-width: 0; max-width: 90px; overflow: hidden; text-overflow: ellipsis; padding: 0 6px; border: 1.5px solid; border-radius: min(999px, var(--tk-radius-control)); font-size: calc(10.5px * var(--tk-text-scale)); line-height: calc(14px * var(--tk-text-scale)); }
.when { flex: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
@container (max-width: 200px) { .ref, .when { display: none; } }
.under { position: relative; }
.carry { position: absolute; top: 0; bottom: 0; width: var(--tk-tree-width); margin-left: 12px; }
.more { display: none; width: 24px; height: 22px; }
.commit-row:hover .more, .commit-row:focus-within .more, .commit-row.open .more { display: inline-flex; }
.files { display: flex; flex-direction: column; padding: 3px 10px 5px 0; font-size: calc(12px * var(--tk-text-scale)); }
.title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.about { color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.acts { flex: none; display: none; gap: 3px; }
.row:hover .acts, .row:focus-within .acts { display: flex; }
.apply { min-height: 22px; padding: 0 8px; font-size: calc(11px * var(--tk-text-scale)); }
.acts .tk-icon-button { min-width: 22px; height: 22px; }
.card { display: flex; flex-direction: column; gap: 6px; margin: 4px 8px; padding: 7px 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font-size: calc(12px * var(--tk-text-scale)); }
.card.danger { border-color: var(--tk-danger); }
.card.confirm { flex-flow: row wrap; align-items: center; justify-content: flex-end; }
.card.confirm > span { flex: 1 1 150px; }
.undo { display: flex; align-items: center; gap: 8px; padding: 2px 8px 2px 24px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.undo .tk-button { min-height: 22px; padding: 0 10px; font-size: calc(11px * var(--tk-text-scale)); }
.path { color: var(--tk-text-muted); overflow-wrap: anywhere; }
input { accent-color: var(--tk-accent); }
.warn { color: var(--tk-danger); }
</style>
