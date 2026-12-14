<script setup lang="ts">
// The Search panel: find, and replace, text in the files of the open folder, with the
// options VS Code has (app/projectSearch.ts, app/projectReplace.ts). Results are grouped
// by file; picking one opens the file at that line. It searches what's saved on disk, when
// the query or an option changes or Enter is pressed.
import { prefs } from '../app/preferences'
import { host } from '../host'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { replaceInFiles, replacementFor, type Occurrence, type ReplaceReport } from '../app/projectReplace'
import { matchingFiles, searchProject, type SearchFile, type SearchMatch, type SearchResults } from '../app/projectSearch'
import { matcher, type SearchOptions } from '../app/searchPattern'
import { ui } from '../app/ui'
import { UI_ICONS } from '../builtins/icons'
import type { ProgramsApi } from '../plugins/api'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { useReview } from '../stores/review'
import { useWorkspace } from '../stores/workspace'
import { baseName, relativeTo, samePath } from '../workspace/fs'
import ActionSlot from './ActionSlot.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ run: ProgramsApi['run'] }>()

const ws = useWorkspace()
const editor = useEditor()
const layout = useLayout()
const review = useReview()

const query = ref('')
const replacement = ref('')
const DEFAULTS = { matchCase: prefs.searchMatchCase, wholeWord: prefs.searchWholeWord, regex: prefs.searchRegex, include: prefs.searchInclude, exclude: prefs.searchExclude, ignored: prefs.searchIgnored }
const options = reactive({ matchCase: false, wholeWord: false, regex: false, include: '', exclude: '', ignored: false })
const preserveCase = ref(false)
// Each box starts from its setting, and follows it when the setting is changed.
for (const [key, pref] of Object.entries(DEFAULTS)) watch(() => pref.get(), (v) => Object.assign(options, { [key]: v }), { immediate: true })
watch(() => prefs.searchPreserveCase.get(), (v) => (preserveCase.value = v), { immediate: true })
const replacing = ref(false)
const filtering = ref(false)
const results = shallowRef<SearchResults | null>(null)
/** What `results` are the results of: replacing uses this, not what's in the boxes now. */
const searched = shallowRef<{ query: string; options: SearchOptions } | null>(null)
const closed = ref(new Set<string>())
const searching = ref(false)
/** Files are being rewritten, or counted before asking. */
const busy = ref(false)
const error = ref('')
/** What the last replacement did. */
const done = ref('')
const input = ref<HTMLInputElement>()

/** Typing waits this long before searching. */
const WAIT_MS = 300
/** One letter matches nearly every line: wait for a second (Enter searches anyway). */
const MIN_LENGTH = 2
let timer: ReturnType<typeof setTimeout> | undefined
/** Only the newest search may show its results. */
let latest = 0

function reset() {
  clearTimeout(timer)
  latest++
  results.value = null
  searched.value = null
  searching.value = false
  error.value = ''
}

async function search() {
  clearTimeout(timer)
  const root = ws.root
  if (!root || !query.value) return reset()
  const mine = ++latest
  const asked = { query: query.value, options: { ...options } }
  error.value = ''
  searching.value = true
  try {
    const found = await searchProject(props.run, root, asked.query, asked.options, prefs.searchLimit.get())
    if (mine !== latest) return
    results.value = found
    searched.value = asked
  } catch (e) {
    if (mine !== latest) return
    results.value = null
    searched.value = null
    error.value = e instanceof Error ? e.message : String(e)
  }
  searching.value = false
}

/** The boxes have moved on from the results shown. */
const stale = computed(() => !searched.value || searched.value.query !== query.value || JSON.stringify(searched.value.options) !== JSON.stringify(options))

watch([query, options], () => {
  done.value = ''
  clearTimeout(timer)
  // A short regular expression (\d) says enough; two letters of plain text barely do.
  if (!query.value || (query.value.length < MIN_LENGTH && !options.regex)) reset()
  else if (prefs.searchAsYouType.get()) timer = setTimeout(() => void search(), WAIT_MS)
})
// Another folder: what was found belongs to the old one.
watch(
  () => ws.root,
  () => {
    query.value = ''
    replacement.value = ''
    done.value = ''
    closed.value = new Set()
    reset()
  },
)
onBeforeUnmount(() => clearTimeout(timer))

// Ctrl+Shift+F and Ctrl+Shift+H: put the cursor in the box, with the last query selected.
// The commands can also bring something to search for (a plugin passing it as the argument).
function focus() {
  const asked = ui.searchQuery
  ui.searchQuery = null
  if (ui.searchReplace) replacing.value = true
  ui.searchReplace = false
  if (asked !== null) {
    query.value = asked
    void search()
  }
  void nextTick(() => {
    input.value?.focus()
    input.value?.select()
  })
}
watch(() => ui.searchFocus, focus)
onMounted(() => {
  if (ui.searchFocus) focus()
})

/** Alt+C, Alt+W and Alt+R turn the options on and off, as in VS Code. */
function onKeydown(e: KeyboardEvent) {
  if (!e.altKey || e.ctrlKey || e.metaKey) return
  const option = ({ KeyC: 'matchCase', KeyW: 'wholeWord', KeyR: 'regex' } as const)[e.code as 'KeyC']
  if (!option) return
  e.preventDefault()
  e.stopPropagation()
  options[option] = !options[option]
}

const OPTIONS = [
  { key: 'matchCase', label: 'Aa', title: 'Match case (Alt+C)' },
  { key: 'wholeWord', label: 'ab', title: 'Match whole word (Alt+W)' },
  { key: 'regex', label: '.*', title: 'Use regular expression (Alt+R)' },
] as const

function toggleFile(relative: string) {
  const next = new Set(closed.value)
  if (!next.delete(relative)) next.add(relative)
  closed.value = next
}

async function openAt(path: string, line: number) {
  if (await editor.open(path, line)) layout.show('editor')
}

const newText = (m: SearchMatch) => replacementFor(m.hit, replacement.value, { regex: searched.value?.options.regex, preserveCase: preserveCase.value })

const unsaved = (path: string) => editor.tabs.some((t) => samePath(t.path, path) && editor.isDirty(t))

function replace(paths: string[], { only, dryRun }: { only?: Occurrence; dryRun?: boolean } = {}) {
  const { query, options } = searched.value!
  return replaceInFiles({
    fs: ws.fs,
    paths,
    pattern: matcher(query, options),
    template: replacement.value,
    regex: options.regex,
    preserveCase: preserveCase.value,
    unsaved,
    only,
    dryRun,
  })
}

const count = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`

/** Bring the editor and the review up to date, say what happened, and search again. */
async function finish(report: ReplaceReport) {
  await editor.onDiskChange(report.changed.map((f) => f.path))
  for (const f of report.changed) review.noteText(f.path, f.text)
  const left = report.skipped.map((s) => `${relativeTo(ws.root, s.path)} (${s.why})`).join(', ')
  done.value = `Replaced ${count(report.count, 'match', 'matches')} in ${count(report.changed.length, 'file')}.${left ? ` Left alone: ${left}.` : ''}`
  await search()
}

/** Run one replacing job at a time, and show what goes wrong. */
async function job(work: () => Promise<void>) {
  if (busy.value || stale.value) return
  busy.value = true
  done.value = ''
  try {
    await work()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
  busy.value = false
}

const replaceOne = (file: SearchFile, m: SearchMatch) => job(async () => finish(await replace([file.path], { only: { line: m.line, index: m.index, text: m.text } })))
const replaceFile = (file: SearchFile) => job(async () => finish(await replace([file.path])))

const replaceAll = () =>
  job(async () => {
    const root = ws.root
    if (!root) return
    const paths = await matchingFiles(props.run, root, searched.value!.query, searched.value!.options)
    // Counted first, so the question says what will really happen.
    const plan = await replace(paths, { dryRun: true })
    if (!plan.count) return finish(plan)
    const what = `${count(plan.count, 'match', 'matches')} in ${count(plan.changed.length, 'file')}`
    const ignored = searched.value!.options.ignored ? ' This includes files that git ignores, which git cannot bring back either.' : ''
    const sure = await host.dialog.ask({
      message: `Replace ${what} with “${replacement.value}”?\n\nThe files are changed on disk, and Tinkr can't undo it.${ignored}`,
      title: 'Replace all',
      kind: 'warning',
      okLabel: 'Replace',
      cancelLabel: 'Cancel',
    })
    // The folder or the boxes may have changed while the question was up.
    if (!sure || ws.root !== root || stale.value) return
    await finish(await replace(plan.changed.map((f) => f.path)))
  })

const folderOf = (relative: string) => relative.slice(0, Math.max(0, relative.lastIndexOf('/')))
</script>

<template>
  <section class="search-panel" data-tk-part="search" data-testid="search" @keydown="onKeydown">
    <p v-if="!ws.root" class="note">Open a folder to search its files.</p>
    <template v-else>
      <div class="top">
        <button type="button" class="expand" :aria-expanded="replacing" title="Show or hide Replace" aria-label="Show or hide Replace" data-testid="toggle-replace" @click="replacing = !replacing">{{ replacing ? '▾' : '▸' }}</button>
        <div class="fields">
          <form class="box" role="search" @submit.prevent="search">
            <input ref="input" v-model="query" type="search" placeholder="Search" aria-label="Search in files" spellcheck="false" data-tk-part="search.input" data-testid="search-input" />
            <span class="toggles">
              <button
                v-for="o in OPTIONS"
                :key="o.key"
                type="button"
                class="toggle"
                :class="o.key"
                :aria-pressed="options[o.key]"
                :title="o.title"
                :aria-label="o.title"
                data-tk-part="search.option"
                :data-tk-state="options[o.key] ? 'active' : undefined"
                :data-testid="`search-${o.key}`"
                @click="options[o.key] = !options[o.key]"
              >{{ o.label }}</button>
            </span>
          </form>
          <form v-if="replacing" class="box" @submit.prevent>
            <input v-model="replacement" type="text" placeholder="Replace" aria-label="Replace with" spellcheck="false" data-tk-part="search.replace" data-testid="replace-input" />
            <span class="toggles">
              <button
                type="button"
                class="toggle"
                :aria-pressed="preserveCase"
                title="Preserve case"
                aria-label="Preserve case"
                data-tk-part="search.option"
                :data-tk-state="preserveCase ? 'active' : undefined"
                data-testid="preserve-case"
                @click="preserveCase = !preserveCase"
              >AB</button>
            </span>
          </form>
          <div v-if="filtering" class="filters" data-tk-part="search.filters">
            <div class="box">
              <input v-model="options.include" type="text" placeholder="Include, e.g. src, *.ts" aria-label="Files to include" spellcheck="false" data-testid="search-include" @keydown.enter="search" />
            </div>
            <div class="box">
              <input v-model="options.exclude" type="text" placeholder="Exclude, e.g. *.test.ts" aria-label="Files to exclude" spellcheck="false" data-testid="search-exclude" @keydown.enter="search" />
              <span class="toggles">
                <button
                  type="button"
                  class="toggle"
                  :aria-pressed="options.ignored"
                  title="Also search files git ignores (.env, node_modules…)"
                  aria-label="Also search files git ignores"
                  data-tk-part="search.option"
                  :data-tk-state="options.ignored ? 'active' : undefined"
                  data-testid="search-ignored"
                  @click="options.ignored = !options.ignored"
                ><AppIcon :icon="{ path: UI_ICONS.ignored }" /></button>
              </span>
            </div>
          </div>
        </div>
        <!-- A column beside the boxes; in a narrow card, a centred row under them. -->
        <div class="side">
          <button type="button" class="tk-icon-button" :aria-expanded="filtering" title="Files to include or exclude" aria-label="Files to include or exclude" data-testid="toggle-filters" @click="filtering = !filtering">
            <AppIcon :icon="{ path: UI_ICONS.filter }" />
            <span v-if="!filtering && (options.include || options.exclude || options.ignored)" class="dot" />
          </button>
          <button v-if="replacing" type="button" class="tk-icon-button" data-tk-part="search.action" data-testid="replace-all" :disabled="stale || busy || !results?.count" title="Replace every match" aria-label="Replace every match" @click="replaceAll">
            <AppIcon :icon="{ path: UI_ICONS.replaceAll }" />
          </button>
          <ActionSlot slot-name="search.toolbar" />
        </div>
      </div>
      <p v-if="done" class="note" role="status" data-testid="replace-summary">{{ done }}</p>
      <p v-if="error" class="note error" role="alert">{{ error }}</p>
      <p v-else-if="searching" class="note" role="status">Searching…</p>
      <p v-else-if="results" class="note" role="status" data-testid="search-summary">
        <template v-if="!results.count">Nothing found.</template>
        <template v-else-if="results.more">Showing the first {{ results.count }} matches. Type more to narrow it down.</template>
        <template v-else>{{ count(results.count, 'match', 'matches') }} in {{ count(results.files.length, 'file') }}</template>
      </p>
      <p v-else class="note">{{ options.ignored ? 'Searching every file, ignored ones included.' : "Ignored files aren't searched." }}</p>
      <div class="results">
        <section v-for="f in results?.files ?? []" :key="f.relative" data-tk-part="search.file">
          <div class="head">
            <button type="button" class="name-button" :aria-expanded="!closed.has(f.relative)" :title="f.relative" @click="toggleFile(f.relative)">
              <span class="chevron" aria-hidden="true">{{ closed.has(f.relative) ? '▸' : '▾' }}</span>
              <span class="name">{{ baseName(f.path) }}</span>
              <span class="folder">{{ folderOf(f.relative) }}</span>
              <span class="badge">{{ f.matches.length }}</span>
            </button>
            <button v-if="replacing" type="button" class="act" data-tk-part="search.action" title="Replace all in this file" :disabled="stale || busy" @click="replaceFile(f)" aria-label="Replace all in this file"><AppIcon :icon="{ path: UI_ICONS.replaceAll }" /></button>
          </div>
          <template v-if="!closed.has(f.relative)">
            <div v-for="m in f.matches" :key="`${m.line}:${m.index}`" class="match" data-tk-part="search.match">
              <button type="button" class="open" :title="`Open at line ${m.line}`" @click="openAt(f.path, m.line)">
                <span class="line">{{ m.line }}</span>
                <span class="text"><span class="before"><span>{{ m.before }}</span></span><template v-if="replacing"><del>{{ m.found }}</del><ins>{{ newText(m) }}</ins></template><mark v-else>{{ m.found }}</mark><span class="after">{{ m.after }}</span></span>
              </button>
              <button v-if="replacing" type="button" class="act" data-tk-part="search.action" title="Replace this one" :aria-label="`Replace on line ${m.line}`" :disabled="stale || busy" @click="replaceOne(f, m)"><AppIcon :icon="{ path: UI_ICONS.replace }" /></button>
            </div>
          </template>
        </section>
      </div>
    </template>
  </section>
</template>

<style scoped>
.search-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: calc(12.5px * var(--tk-text-scale)); container-type: inline-size; }
.top { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 2px; padding: 8px 6px 4px 2px; }
.expand { flex: none; width: 18px; height: var(--tk-control-height); padding: 0; border: 0; background: none; color: var(--tk-text-muted); }
.fields, .filters { display: flex; flex-direction: column; gap: 4px; }
.fields { flex: 1; min-width: 0; }
/* A box looks like one field, with its switches inside; they wrap under the text if need be. */
.box { display: flex; flex-wrap: wrap; align-items: center; min-width: 0; min-height: var(--tk-control-height); padding: 0 3px 0 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface); }
.box:focus-within { border-color: var(--tk-accent); }
.box input { flex: 1 1 60px; width: 0; min-width: 0; padding: 3px 4px 3px 10px; border: 0; outline: none; background: none; color: var(--tk-text); }
.box input::placeholder { color: var(--tk-text-muted); }
.toggles { display: flex; margin-left: auto; }
.toggle { display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 3px; border: 1px solid transparent; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.toggle.wholeWord { text-decoration: underline; }
.toggle:hover { color: var(--tk-text); }
.toggle[aria-pressed='true'] { border-color: var(--tk-accent); background: var(--tk-surface-2); color: var(--tk-text); }
.side { flex: none; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.side > :deep(button) { position: relative; flex: none; width: var(--tk-control-height); height: var(--tk-control-height); }
.dot { position: absolute; top: 4px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: var(--tk-accent); }
@container (max-width: 240px) {
  .top { padding-right: 4px; }
  .side { flex: 0 0 100%; flex-direction: row; flex-wrap: wrap; justify-content: center; }
}
.note { margin: 0; padding: 2px 10px 6px; color: var(--tk-text-muted); overflow-wrap: anywhere; }
.error { color: var(--tk-danger); }
.results { flex: 1; min-height: 0; overflow: auto; padding-bottom: 8px; }
.head, .match { display: flex; align-items: center; min-width: 0; }
.head { padding-top: 4px; }
.match:hover, .head:hover { background: var(--tk-surface-2); }
.name-button, .open { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; border: 0; background: none; color: var(--tk-text); text-align: left; cursor: pointer; }
.name-button { padding: var(--tk-row-padding) 8px; }
.open { align-items: center; padding: var(--tk-row-padding) 8px var(--tk-row-padding) 18px; }
.chevron { flex: none; width: 8px; color: var(--tk-text-muted); }
.name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.folder { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.badge { flex: none; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.line { flex: none; min-width: 3ch; text-align: right; color: var(--tk-text-muted); font-family: var(--tk-font-mono); }
/* The match must stay in sight however narrow the card: the text before it gives way
   first, losing its left end, then the text after it. */
.text { flex: 1; min-width: 0; display: flex; overflow: hidden; white-space: pre; font-family: var(--tk-font-mono); }
.before { flex: 0 1000 auto; display: flex; justify-content: flex-end; min-width: 0; overflow: hidden; }
.before > span { flex: none; }
mark, del, ins { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.after { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
mark { background: var(--tk-selection); color: inherit; border-radius: min(2px, var(--tk-radius-sm)); }
del { background: var(--tk-diff-removed-strong); border-radius: min(2px, var(--tk-radius-sm)); }
ins { background: var(--tk-diff-added-strong); border-radius: min(2px, var(--tk-radius-sm)); text-decoration: none; }
/* Room is kept for the button, so rows don't move when the pointer arrives. */
.act { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 20px; margin-right: 4px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text); opacity: 0; }
.act:hover:not(:disabled) { background: var(--tk-surface); }
.head:hover .act, .match:hover .act, .act:focus-visible { opacity: 1; }
.head:hover .act:disabled, .match:hover .act:disabled { opacity: 0.5; }
</style>
