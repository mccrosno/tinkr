<script setup lang="ts">
// The Changes panel while comparing with the main branch: one row on top, then the files
// and the comments on them. Read only.
import { ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import type { ReviewComment, ReviewedFile } from '../../git/review'
import { useBranchReview } from '../../stores/branchReview'
import AppIcon from '../AppIcon.vue'
import ContextMenu, { type MenuItem } from '../ContextMenu.vue'
import CommentBox from './CommentBox.vue'

const review = useBranchReview()
const letters = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', U: 'Untracked' }
const base = (path: string) => path.split('/').pop()
const folder = (path: string) => path.split('/').slice(0, -1).join('/')
const commentsOn = (path: string) => review.comments.filter((c) => c.path === path)
const menu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null)
const writing = ref<{ x: number; y: number; path: string; line: number | null; code: string } | null>(null)

function showMenu(e: MouseEvent) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  menu.value = {
    x: r.left,
    y: r.bottom + 4,
    items: [
      { label: 'Refresh', run: () => void review.load() },
      { label: 'Discard comments', danger: true, disabled: !review.comments.length, run: () => (review.comments = []) },
      { label: 'Back to changes', separator: true, run: () => review.close() },
    ],
  }
}
function write(e: MouseEvent, path: string, line: number | null = null, code = '') {
  writing.value = { x: e.clientX, y: e.clientY, path, line, code }
}
const edit = (e: MouseEvent, c: ReviewComment) => write(e, c.path, c.line, c.code)
const title = (f: ReviewedFile) => (f.from ? `${f.from} → ${f.path}` : f.path)
</script>

<template>
  <div class="bar" data-testid="branch-review">
    <button type="button" class="tk-icon-button" title="Back to changes" aria-label="Back to changes" @click="review.close()">
      <AppIcon :icon="{ path: UI_ICONS.back }" :size="15" />
    </button>
    <span class="what" :title="`Everything this branch changes since it left ${review.base?.name ?? 'the main branch'}, uncommitted work included`">
      Compared with {{ review.base?.name ?? '…' }}
    </span>
    <button v-if="review.comments.length" type="button" class="tk-button primary send" title="Put the comments in the message box (nothing is sent)" @click="review.putInMessageBox()">
      Send {{ review.comments.length }} {{ review.comments.length === 1 ? 'comment' : 'comments' }}
    </button>
    <button type="button" class="tk-icon-button" title="More" aria-label="More" aria-haspopup="menu" @click="showMenu">
      <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
    </button>
  </div>
  <div v-if="review.note" class="note" role="status">{{ review.note }}</div>

  <div class="files">
    <template v-for="f in review.files" :key="f.path">
      <div class="file" data-tk-part="git.file" :data-tk-kind="f.kind">
        <button type="button" class="row" :title="title(f)" @click="review.openDiff(f)">
          <span class="name" :class="{ gone: f.kind === 'D' }">{{ base(f.path) }}</span>
          <span class="folder">{{ folder(f.path) }}</span>
        </button>
        <button type="button" class="tk-icon-button act" title="Comment on this file" :aria-label="`Comment on ${f.path}`" @click="write($event, f.path)">
          <AppIcon :icon="{ path: UI_ICONS.plus }" :size="13" />
        </button>
        <span v-if="f.binary" class="stat">binary</span>
        <span v-else-if="f.added !== undefined" class="stat"><span class="add">+{{ f.added }}</span> <span class="del">-{{ f.removed }}</span></span>
        <span class="letter" :class="f.kind" :title="letters[f.kind]">{{ f.kind }}</span>
      </div>
      <pre v-if="review.preview?.path === f.path" class="old">{{ review.preview.text }}</pre>
      <div v-for="c in commentsOn(f.path)" :key="`${c.line}`" class="comment">
        <button type="button" class="where" :title="c.line === null ? 'The whole file' : c.code" @click="c.line === null ? edit($event, c) : review.openDiff(f, c.line)">
          {{ c.line === null ? 'File' : c.line }}
        </button>
        <button type="button" class="said" title="Edit comment" @click="edit($event, c)">{{ c.text }}</button>
      </div>
    </template>
    <div v-if="!review.files.length" class="tk-empty">
      <strong>{{ review.loading ? 'Comparing…' : 'No differences' }}</strong>
    </div>
  </div>
  <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" title="Compare" :items="menu.items" @close="menu = null" />
  <CommentBox v-if="writing" v-bind="writing" @close="writing = null" />
</template>

<style scoped>
.bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 4px 8px 6px; }
.what { flex: 1 1 80px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(12px * var(--tk-text-scale)); font-weight: 600; }
.send { min-height: 0; height: 26px; padding: 0 10px; font-size: calc(12px * var(--tk-text-scale)); }
.note { flex: none; padding: 0 10px 4px; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.files { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
.files > .tk-empty { flex: 1 0 auto; }
.file { flex: none; display: flex; align-items: center; min-height: 26px; padding-right: 10px; }
.file:hover { background: var(--tk-surface-2); }
.row { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 6px; padding: 3px 6px 3px 12px; border: 0; background: none; text-align: left; white-space: nowrap; }
.name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.name.gone { text-decoration: line-through; }
.folder { flex: 1 100 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.act { flex: none; min-width: 22px; height: 22px; visibility: hidden; }
.file:hover .act, .file:focus-within .act { visibility: visible; }
.stat { flex: none; margin: 0 4px; font: calc(11px * var(--tk-text-scale)) var(--tk-font-mono); color: var(--tk-text-muted); }
.add { color: var(--tk-ok); }
.del { color: var(--tk-danger); }
.letter { flex: none; width: 18px; text-align: center; font: 700 calc(11px * var(--tk-text-scale)) var(--tk-font-mono); }
.letter.M { color: var(--tk-warn); }
.letter.R, .letter.A, .letter.U { color: var(--tk-ok); }
.letter.D { color: var(--tk-danger); }
.old { flex: none; max-height: 220px; margin: 2px 8px 6px; padding: 6px 8px; overflow: auto; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font: calc(11.5px * var(--tk-text-scale)) var(--tk-font-mono); color: var(--tk-text-muted); }
.comment { flex: none; display: flex; align-items: baseline; gap: 6px; padding: 1px 10px 1px 24px; font-size: calc(12px * var(--tk-text-scale)); }
.comment button { border: 0; padding: 1px 0; background: none; text-align: left; }
.where { flex: none; color: var(--tk-accent); font: calc(11px * var(--tk-text-scale)) var(--tk-font-mono); }
.said { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
