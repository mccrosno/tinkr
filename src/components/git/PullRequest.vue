<script setup lang="ts">
// One line about the current branch's pull request, opening to its checks and comments.
// Everything from GitHub is drawn as text. It looks again when the branch or its commits
// change, and on coming back to the window after a while; there is no timer.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { host } from '../../host'
import { UI_ICONS } from '../../builtins/icons'
import { checkMessage, commentMessage, compareUrl, dot, readPr, summary, type PrResult } from '../../git/pr'
import { hostRunner } from '../../plugins/programs'
import { useChat } from '../../stores/chat'
import { useGit } from '../../stores/git'
import { useLayout } from '../../stores/layout'
import AppIcon from '../AppIcon.vue'

const STALE_MS = 60_000
const git = useGit()
const result = ref<PrResult>({ kind: 'hidden' })
const expanded = ref(false)
let asked = 0
let askedAt = 0

const pr = computed(() => (result.value.kind === 'pr' ? result.value.pr : null))
/** The branch's name on the server, if it has been pushed. */
const pushed = computed(() => git.status?.upstream?.replace(/^[^/]+\//, '') ?? null)
/** No offer on the main branch itself. */
const onMain = computed(() => {
  const branch = git.status?.branch
  return !!branch && (git.mainBranch ? git.mainBranch.replace(/^[^/]+\//, '') === branch : branch === 'main' || branch === 'master')
})

async function look() {
  const root = git.repo?.root
  const mine = ++asked
  askedAt = Date.now()
  if (!root || !git.status?.branch) return void (result.value = { kind: 'hidden' })
  const found = await readPr(hostRunner, root)
  if (mine === asked) result.value = found
}
const lookIfStale = () => Date.now() - askedAt > STALE_MS && void look()

watch(
  // One string, not an array: an array is new on every reading, which would close the list.
  () => `${git.repo?.root} ${git.status?.branch}`,
  () => {
    result.value = { kind: 'hidden' }
    expanded.value = false
  },
)
watch(() => [git.repo?.root, git.status?.branch, git.status?.upstream, git.status?.head, git.status?.ahead].join('\0'), () => void look(), { immediate: true })
onMounted(() => window.addEventListener('focus', lookIfStale))
onBeforeUnmount(() => window.removeEventListener('focus', lookIfStale))
defineExpose({ look })

function toggle() {
  expanded.value = !expanded.value
  if (expanded.value) lookIfStale()
}
/** Put a message in the message box, after anything already there. Nothing is sent. */
function draft(text: string) {
  const chat = useChat()
  chat.draft = [chat.draft.trim(), text].filter(Boolean).join('\n\n')
  useLayout().show('chat')
  chat.focusRequests++
}
function create() {
  if (result.value.kind === 'none' && pushed.value) void host.shell.openUrl({ url: compareUrl(result.value.repo, pushed.value) })
}
const open = (url: string | null) => url && void host.shell.openUrl({ url })
const marks = { failed: 'Failed', pending: 'Running', passed: 'Passed', skipped: 'Skipped' }
</script>

<template>
  <div v-if="pr" class="pr" data-testid="pull-request">
    <div class="line">
      <button type="button" class="head" :aria-expanded="expanded" :title="`#${pr.number} ${pr.title}`" @click="toggle">
        <span class="dot" :class="dot(pr)" aria-hidden="true" />
        <span class="number">#{{ pr.number }}</span>
        <span class="title">{{ pr.title }}</span>
        <span class="sum">{{ summary(pr) }}</span>
      </button>
      <button type="button" class="tk-icon-button" title="Open on GitHub" aria-label="Open on GitHub" @click="open(pr.url)">
        <AppIcon :icon="{ path: UI_ICONS.open }" :size="13" />
      </button>
    </div>
    <div v-if="expanded" class="more">
      <div v-for="(c, i) in pr.checks" :key="`check${i}`" class="item">
        <span class="dot" :class="c.state" :title="marks[c.state]" />
        <button type="button" class="text" :title="c.name" :disabled="!c.url" @click="open(c.url)">{{ c.name }}</button>
        <button v-if="c.state === 'failed'" type="button" class="tk-icon-button" title="Put this failed check in the message box" aria-label="Put this failed check in the message box" @click="draft(checkMessage(pr, c))">
          <AppIcon :icon="{ path: UI_ICONS.doHere }" :size="13" />
        </button>
      </div>
      <div v-for="(c, i) in pr.comments" :key="`comment${i}`" class="item comment">
        <span class="text">
          <span class="who">{{ c.author }}<template v-if="c.path"> · {{ c.path }}<template v-if="c.line">:{{ c.line }}</template></template></span>
          <span class="body">{{ c.body }}</span>
        </span>
        <button type="button" class="tk-icon-button" title="Put this comment in the message box" aria-label="Put this comment in the message box" @click="draft(commentMessage(pr, c))">
          <AppIcon :icon="{ path: UI_ICONS.doHere }" :size="13" />
        </button>
      </div>
      <div v-if="!pr.checks.length && !pr.comments.length" class="item none">No checks or comments.</div>
    </div>
  </div>
  <div v-else-if="result.kind === 'none' && !onMain" class="pr" data-testid="pull-request">
    <div class="line">
      <button type="button" class="head create" :disabled="!pushed" :title="pushed ? 'Opens GitHub in your browser' : 'Push the branch first'" @click="create">
        <AppIcon :icon="{ path: UI_ICONS.plus }" :size="12" />
        <span class="title">Create pull request</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.pr { flex: none; display: flex; flex-direction: column; min-height: 0; border-bottom: 1px solid var(--tk-border); font-size: calc(12px * var(--tk-text-scale)); }
.line { display: flex; align-items: center; min-height: 26px; padding-right: 8px; }
.head { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 3px 10px; border: 0; background: none; text-align: left; white-space: nowrap; }
.head:hover:not(:disabled) { background: var(--tk-surface-2); }
.create { color: var(--tk-text-muted); }
.number { flex: none; color: var(--tk-text-muted); }
.title { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.sum { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-text-muted); }
.dot.failed { background: var(--tk-danger); }
.dot.pending { background: var(--tk-warn); }
.dot.passed { background: var(--tk-ok); }
.more { max-height: 220px; overflow: auto; padding-bottom: 4px; }
.item { display: flex; align-items: center; gap: 6px; min-height: 24px; padding: 1px 8px 1px 12px; }
.item:hover { background: var(--tk-surface-2); }
.item.comment { align-items: flex-start; }
.item.none { color: var(--tk-text-muted); }
.text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.text { border: 0; padding: 0; background: none; text-align: left; }
button.text:disabled { color: inherit; }
.who { display: block; overflow: hidden; text-overflow: ellipsis; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.body { display: block; max-height: 80px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.item .tk-icon-button { flex: none; min-width: 22px; height: 22px; }
</style>
